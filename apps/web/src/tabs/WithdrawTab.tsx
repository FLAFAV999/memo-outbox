import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  resolveDestination,
  validateMemo,
  utf8ByteLength,
  checkSep29MemoRequired,
  explainWithdrawal,
  encodeMuxed,
  decodeMuxed,
  encodeMuxedContract,
  decodeMuxedContract,
  type Sep29Result,
} from "@memo-outbox/guard-sdk";
import { Button, Card, CheckRow, Chip, ExtLink, Field, Mono, Pill, SectionLabel, Spinner, inputCls } from "../components/ui";
import { HORIZON_URL, IDS, DEADLINE_OFFSET, expertTx } from "../config";
import { fmtMs, fmtXlm, memoTypeLabel, parseAmount, routeLabel, timeIt, type MemoUiKind } from "../lib/format";
import { BalanceValue } from "../components/Account";
import { spendable, type Balance } from "../lib/useBalance";
import { horizonMemo, relay, type DemoConfig, type WithdrawalView } from "../lib/relay";

const M_EXAMPLE = encodeMuxed(IDS.cexDest, 987654321012345n);

interface Scenario {
  key: string;
  title: string;
  blurb: string;
  dest: string;
  memoKind: MemoUiKind;
  memoValue: string;
  amount: string;
  asset?: Asset;
}

type Asset = "XLM" | "USDC";
const ASSETS: Asset[] = ["XLM", "USDC"];
const assetIssuer = (a: Asset) => (a === "USDC" ? IDS.usdcIssuer : null);
const assetToken = (a: Asset) => (a === "USDC" ? IDS.usdcSac : IDS.xlmSac);

const SCENARIOS: Scenario[] = [
  {
    key: "d1",
    title: "Demo 1 · Smart Account C… → CEX memo",
    blurb: "C… accounts can't attach a Classic memo. MemoOutbox escrows on Soroban; the relayer pays the exchange with your memo.",
    dest: IDS.cexDest,
    memoKind: "id",
    memoValue: "987654321012345",
    amount: "1",
  },
  {
    key: "d4",
    title: "Demo 4 · USDC from C… → CEX memo",
    blurb: "Same memo-safe route with Circle's Testnet USDC: the escrow holds USDC and the relayer pays USDC with your memo.",
    dest: IDS.cexDest,
    memoKind: "text",
    memoValue: "usdc-demo",
    amount: "1",
    asset: "USDC",
  },
  {
    key: "d2",
    title: "Demo 2 · Missing memo blocked (live SEP-29)",
    blurb: "memo-cex-dest sets config.memo_required = \"MQ==\" on Testnet. ClearShield reads it live and blocks instantly.",
    dest: IDS.cexDest,
    memoKind: "none",
    memoValue: "",
    amount: "1",
  },
  {
    key: "d3",
    title: "Demo 3 · Muxed M… / W… routing",
    blurb: "The sub-ID lives inside the address, so no memo and no relay are needed: a direct transfer works.",
    dest: M_EXAMPLE,
    memoKind: "none",
    memoValue: "",
    amount: "1",
  },
];

type Sep29State = { phase: "idle" } | { phase: "checking" } | { phase: "done"; result: Sep29Result };

export function WithdrawTab({
  demoCfg,
  wallet,
  onActivity,
  balances,
}: {
  demoCfg: DemoConfig | null;
  wallet: string | null;
  onActivity?: () => void;
  /** Live balances of the sending account, used to show what is available and stop overspends. */
  balances?: Partial<Record<Asset, Balance>>;
}) {
  // Called when a withdrawal is created or settles, so the shell re-reads balance and activity.
  const activityCb = useRef(onActivity);
  activityCb.current = onActivity;
  const bumpActivity = useCallback(() => activityCb.current?.(), []);
  const [scenario, setScenario] = useState<string>("d1");
  const [dest, setDest] = useState(SCENARIOS[0]!.dest);
  const [memoKind, setMemoKind] = useState<MemoUiKind>("id");
  const [memoValue, setMemoValue] = useState(SCENARIOS[0]!.memoValue);
  const [amount, setAmount] = useState("1");
  const [asset, setAsset] = useState<Asset>("XLM");
  const [sep29, setSep29] = useState<Sep29State>({ phase: "idle" });
  const [showJson, setShowJson] = useState(false);
  const [run, setRun] = useState<{ id: string; createTxHash: string; preflightMs: number; senderKind: string; sender: string; deadlineLedger?: number } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = (s: Scenario) => {
    setScenario(s.key);
    setDest(s.dest);
    setMemoKind(s.memoKind);
    setMemoValue(s.memoValue);
    setAmount(s.amount);
    setAsset(s.asset ?? "XLM");
    setRun(null);
    setError(null);
  };

  const resolved = useMemo(() => resolveDestination(dest), [dest]);

  // Live SEP-29 lookup for G... destinations (debounced, stale-safe).
  useEffect(() => {
    if (!resolved.ok || resolved.kind !== "account") {
      setSep29({ phase: "idle" });
      return;
    }
    let live = true;
    setSep29({ phase: "checking" });
    const t = setTimeout(() => {
      void checkSep29MemoRequired(resolved.baseAddress, { horizonUrl: HORIZON_URL }).then((result) => live && setSep29({ phase: "done", result }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [resolved]);

  const source = wallet ?? demoCfg?.demoSender ?? IDS.demoSmartAccount;
  const memoArg = memoKind === "none" ? undefined : memoValue;

  const { value: receipt, ms: guardMs } = useMemo(
    () =>
      timeIt(() =>
        explainWithdrawal({
          source,
          destination: dest,
          asset: { code: asset, issuer: assetIssuer(asset) },
          amount,
          memo: { type: memoKind, value: memoArg ?? null },
          network: "testnet",
          ...(sep29.phase === "done" ? { sep29: sep29.result } : {}),
          deadlineLedger: undefined,
        }),
      ),
    [source, dest, asset, amount, memoKind, memoArg, sep29],
  );
  const r = receipt.json;

  const memoInfo = useMemo(() => {
    if (memoKind === "text") return `${utf8ByteLength(memoValue)} / 28 bytes`;
    if (memoKind === "id") {
      const v = validateMemo("id", memoValue);
      return v.ok ? "u64 ✓" : "u64 ✕";
    }
    if (memoKind === "hash" || memoKind === "return") return `${memoValue.replace(/^0x/i, "").length} / 64 hex`;
    return "";
  }, [memoKind, memoValue]);

  const amt = parseAmount(amount);
  const relayRoute = r.route === "memo_outbox_relay";
  // An older relay without USDC support simply doesn't offer it.
  const demoReady = Boolean(demoCfg?.enabled) && (asset === "XLM" || Boolean(demoCfg?.usdcSacId));
  const avail = balances?.[asset];
  const have = avail ? spendable(avail.state) : null;
  const overBalance = amt.ok && have !== null && amt.stroops > have;
  const sendDisabled = r.verdict === "block" || submitting || !amt.ok || overBalance || (amt.ok && amt.stroops > 20_000_000n && !wallet);

  async function sendDemo() {
    setSubmitting(true);
    setError(null);
    setRun(null);
    try {
      const res = await relay.demoWithdraw({ dest: resolved.ok ? resolved.baseAddress : dest, memoKind, memoValue, amountXlm: amount, asset });
      setRun({ id: res.withdrawalId, createTxHash: res.createTxHash, preflightMs: guardMs, senderKind: res.senderKind, sender: res.senderAddress, deadlineLedger: res.deadlineLedger });
      bumpActivity();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function sendWallet() {
    if (!wallet || !amt.ok || memoKind === "none") return;
    setSubmitting(true);
    setError(null);
    setRun(null);
    try {
      const { walletCreateWithdrawal } = await import("../lib/wallet");
      const res = await walletCreateWithdrawal({ address: wallet, dest: resolved.ok ? resolved.baseAddress : dest, memoKind, memoValue, amountStroops: amt.stroops, token: assetToken(asset) });
      setRun({ id: res.withdrawalId, createTxHash: res.txHash, preflightMs: guardMs, senderKind: "classic_G", sender: wallet });
      bumpActivity();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* 1-click scenarios */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {SCENARIOS.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => apply(s)}
            aria-pressed={scenario === s.key}
            className={`group rounded-xl border px-4 py-3 text-left transition-colors duration-150 ${scenario === s.key ? "border-emerald-500/50 bg-emerald-500/[0.06]" : "border-slate-800 bg-slate-900/50 hover:border-slate-700 hover:bg-slate-900"}`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="text-sm font-semibold text-slate-100">{s.title}</div>
              <span aria-hidden="true" className={`mt-1 h-2 w-2 shrink-0 rounded-full transition-colors ${scenario === s.key ? "bg-emerald-400" : "bg-slate-700 group-hover:bg-slate-600"}`} />
            </div>
            <p className="mt-1 text-xs leading-snug text-slate-400">{s.blurb}</p>
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Form */}
        <Card title="Withdrawal" subtitle={<>Sender: <Mono value={source} n={5} /> {wallet ? <Pill tone="sky">Freighter G…</Pill> : <Pill tone="violet">Demo smart account C…</Pill>}</>}>
          <div className="space-y-4">
            <Field
              label="Destination"
              hint={
                resolved.ok ? (
                  <Pill tone="green">{resolved.kind}{resolved.muxedId !== undefined ? ` · id ${resolved.muxedId}` : ""}</Pill>
                ) : dest ? (
                  <Pill tone="red">invalid</Pill>
                ) : null
              }
            >
              <input className={inputCls} value={dest} onChange={(e) => setDest(e.target.value)} placeholder="G… / M… / C… / W…" spellCheck={false} />
            </Field>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium text-slate-500">SEP-29</span>
              {sep29.phase === "idle" && <Pill>n/a for this address type</Pill>}
              {sep29.phase === "checking" && (
                <Pill tone="sky">
                  <Spinner className="h-3 w-3" /> checking Horizon…
                </Pill>
              )}
              {sep29.phase === "done" && sep29.result.status === "required" && <Pill tone="amber" dot>memo required (config.memo_required = "MQ==")</Pill>}
              {sep29.phase === "done" && sep29.result.status === "not_required" && <Pill tone="green">memo not required</Pill>}
              {sep29.phase === "done" && sep29.result.status === "account_not_found" && <Pill tone="amber">account not found</Pill>}
              {sep29.phase === "done" && sep29.result.status === "unknown" && <Pill tone="amber">unknown: fail-safe, treat as required</Pill>}
            </div>

            <div>
              <SectionLabel>Memo type</SectionLabel>
            <div role="group" aria-label="Memo type" className="mt-1.5 grid grid-cols-5 gap-1 rounded-lg bg-slate-950 p-1 ring-1 ring-inset ring-slate-800">
              {(Object.keys(memoTypeLabel) as MemoUiKind[]).map((k) => (
                <button key={k} type="button" onClick={() => setMemoKind(k)} aria-pressed={memoKind === k} className={`rounded-md py-1.5 text-xs font-medium transition-colors duration-150 ${memoKind === k ? "bg-slate-800 text-slate-50 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]" : "text-slate-400 hover:text-slate-200"}`}>
                  {memoTypeLabel[k]}
                </button>
              ))}
            </div>
            </div>
            {memoKind !== "none" && (
              <Field label={`Memo (${memoTypeLabel[memoKind]})`} hint={<span className="font-mono">{memoInfo}</span>}>
                <input className={inputCls} value={memoValue} onChange={(e) => setMemoValue(e.target.value)} spellCheck={false} placeholder={memoKind === "id" ? "e.g. 987654321012345" : memoKind === "text" ? "≤ 28 UTF-8 bytes" : "64 hex chars"} />
              </Field>
            )}

            <div>
              <SectionLabel>Asset</SectionLabel>
              <div role="group" aria-label="Asset" className="mt-1.5 grid grid-cols-2 gap-1 rounded-lg bg-slate-950 p-1 ring-1 ring-inset ring-slate-800 sm:max-w-xs">
                {ASSETS.map((a) => (
                  <button key={a} type="button" onClick={() => setAsset(a)} aria-pressed={asset === a} className={`rounded-md py-1.5 text-xs font-medium transition-colors duration-150 ${asset === a ? "bg-slate-800 text-slate-50 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]" : "text-slate-400 hover:text-slate-200"}`}>
                    {a}
                  </button>
                ))}
              </div>
              {asset === "USDC" && (
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Circle Testnet issuer <code className="font-mono text-slate-400">{`${IDS.usdcIssuer.slice(0, 4)}…${IDS.usdcIssuer.slice(-4)}`}</code>. The receiving account needs a USDC trustline.
                </p>
              )}
            </div>

            <Field label={`Amount (${asset})`} hint={!amt.ok ? <span className="text-rose-400">{amt.error}</span> : <span className="font-mono">{`${amt.stroops.toString()} base units`}</span>}>
              <input className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
            </Field>
            {avail && (
              <div className="-mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                Available <BalanceValue state={avail.state} size="sm" unit={asset} />
                {have !== null && have > 0n && (
                  <button type="button" onClick={() => setAmount(fmtXlm(have < 20_000_000n || wallet ? have : 20_000_000n))} className="rounded px-1.5 py-0.5 font-medium text-emerald-300 transition-colors hover:bg-emerald-500/10">
                    {wallet || have <= 20_000_000n ? "Max" : "Max (demo cap 2)"}
                  </button>
                )}
              </div>
            )}
            {overBalance && (
              <p role="alert" className="-mt-2 text-xs text-amber-300">
                {`Not enough ${asset}: the sender holds ${have === null ? "?" : fmtXlm(have)} ${asset}.`}
              </p>
            )}
          </div>
        </Card>

        {/* Receipt */}
        <Card
          title="Pre-sign receipt"
          subtitle="explainWithdrawal() from guard-sdk, running in your browser"
          right={<Pill tone="slate">{fmtMs(guardMs)}</Pill>}
        >
          <div className={`rounded-lg border-l-2 px-3 py-2.5 ${VERDICT_STYLE[r.verdict]}`}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex items-center gap-2 text-base font-semibold tracking-tight">
                <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center rounded-full bg-current/15 text-[11px]">
                  {r.verdict === "ok" ? "✓" : r.verdict === "review" ? "!" : "✕"}
                </span>
                {r.verdict === "ok" ? "OK to sign" : r.verdict === "review" ? "Review" : "Blocked"}
              </span>
              <span className="text-sm text-slate-200">{routeLabel[r.route] ?? r.route}</span>
              <code className="font-mono text-[11px] text-slate-500">{r.route}</code>
            </div>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-300">{summary(r)}</p>
          </div>
          <div className="mt-4">
            <SectionLabel>Checks</SectionLabel>
          </div>
          <ul className="mt-1 divide-y divide-slate-800/70">
            {r.checks.map((c) => (
              <CheckRow key={c.id} status={c.status} label={c.id} message={c.message} />
            ))}
          </ul>

          <div className="mt-4 space-y-3 border-t border-slate-800 pt-4">
            {r.verdict === "block" ? (
              <div className="rounded-lg bg-rose-500/10 p-3 text-sm text-rose-200 ring-1 ring-rose-500/30">
                <strong>Sending disabled.</strong> {r.blockers[0]}
              </div>
            ) : relayRoute ? (
              <div className="flex flex-wrap gap-2">
                {demoReady && (
                  <Button onClick={sendDemo} disabled={sendDisabled}>
                    {submitting ? (
                      <>
                        <Spinner /> Submitting…
                      </>
                    ) : (
                      "Send via Demo Smart Account (C…) · Live Testnet"
                    )}
                  </Button>
                )}
                {wallet && (
                  <Button tone="ghost" onClick={sendWallet} disabled={sendDisabled}>
                    Sign with Freighter (G… sender)
                  </Button>
                )}
                {!demoReady && !wallet && demoCfg?.enabled && asset === "USDC" && (
                  <p className="text-sm text-slate-400">This relay doesn't offer USDC in the demo trigger. Restart it from this version, or switch the asset to XLM.</p>
                )}
                {!demoReady && !wallet && !(demoCfg?.enabled && asset === "USDC") && (
                  <p className="text-sm text-slate-400">
                    Live sending is off{demoCfg?.reason ? ` (${demoCfg.reason})` : demoCfg ? "" : " (relay offline)"}. The guard above still runs locally. Connect Freighter, or run <code className="font-mono text-slate-300">npm run demo</code> with the Testnet demo identities.
                  </p>
                )}
              </div>
            ) : (
              <div className="rounded-lg bg-sky-500/10 p-3 text-sm text-sky-200 ring-1 ring-sky-500/30">
                <strong>No relay needed.</strong> This destination doesn't depend on a Classic memo, so send a normal token transfer from your wallet.
              </div>
            )}
            {relayRoute && r.verdict !== "block" && (
              <p className="text-xs text-slate-500">
                Deadline: current ledger + {DEADLINE_OFFSET} (≈5 min). If it isn't fulfilled by then, anyone can trigger a 100% refund to the sender.{" "}
                <span title="A pre-deadline cancel() would let a sender race the relayer: cancel right after the Classic payment lands and get paid twice. Locking until the deadline removes that race.">
                  Why no cancel()? <span className="underline decoration-dotted">ⓘ</span>
                </span>
              </p>
            )}
            {amt.ok && amt.stroops > 20_000_000n && demoReady && !wallet && <p className="text-xs text-amber-300">{`Demo mode is capped at 2 ${asset}.`}</p>}
            {error && <p role="alert" className="text-sm text-rose-300">✕ {error}</p>}
          </div>

          <button type="button" onClick={() => setShowJson((v) => !v)} aria-expanded={showJson} className="mt-4 text-xs font-medium text-slate-400 transition-colors hover:text-slate-200">
            {showJson ? "▾" : "▸"} JSON (AI-agent friendly)
          </button>
          {showJson && <pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-300 ring-1 ring-inset ring-slate-800">{JSON.stringify(r, null, 2)}</pre>}
        </Card>
      </div>

      {run && <Timeline run={run} expectedMemo={memoKind === "none" ? null : memoValue} onSettled={bumpActivity} />}

      <MatrixCard />
    </div>
  );
}

const VERDICT_STYLE = {
  ok: "border-emerald-400 bg-emerald-500/[0.07] text-emerald-300",
  review: "border-amber-400 bg-amber-500/[0.07] text-amber-300",
  block: "border-rose-400 bg-rose-500/[0.08] text-rose-300",
} as const;

function summary(r: ReturnType<typeof explainWithdrawal>["json"]): string {
  const memo = r.memo.type === "none" ? "no memo" : `${r.memo.type.toUpperCase()} memo ${r.memo.value ?? ""}`;
  if (r.verdict === "block") return `Blocked: ${r.blockers[0] ?? "a check failed."}`;
  const a = r.asset.code;
  if (r.route === "memo_outbox_relay") return `Send ${r.amount} ${a} to ${r.destination.input.slice(0, 6)}… with ${memo} via MemoOutbox escrow and the relayer's Classic payment.`;
  if (r.route === "direct_transfer") return `Send ${r.amount} ${a} directly. The destination already identifies the recipient.`;
  return `Send ${r.amount} ${a} as a normal Classic payment with ${memo}.`;
}

function Timeline({
  run,
  expectedMemo,
  onSettled,
}: {
  run: { id: string; createTxHash: string; preflightMs: number; senderKind: string; sender: string; deadlineLedger?: number };
  expectedMemo: string | null;
  /** Called once when the on-chain status leaves Pending (Fulfilled or Refunded). */
  onSettled?: () => void;
}) {
  const [view, setView] = useState<WithdrawalView | null>(null);
  const [memoProof, setMemoProof] = useState<{ ok: boolean; text: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const polls = useRef(0);
  const settledCb = useRef(onSettled);
  settledCb.current = onSettled;

  useEffect(() => {
    let stop = false;
    polls.current = 0;
    const tick = async () => {
      if (stop) return;
      polls.current++;
      try {
        const v = await relay.withdrawal(run.id);
        if (stop) return;
        setView(v);
        setErr(null);
        if (v.onChain && v.onChain.status !== "Pending") {
          settledCb.current?.();
          return;
        }
      } catch (e) {
        setErr((e as Error).message);
      }
      if (polls.current < 90) setTimeout(tick, 2000);
    };
    void tick();
    return () => {
      stop = true;
    };
  }, [run.id]);

  const classic = view?.onChain?.classicTxHash ?? view?.relay?.classicTxHash ?? null;
  useEffect(() => {
    if (!classic) return;
    void horizonMemo(classic)
      .then((h) => setMemoProof({ ok: h.successful && (expectedMemo === null || h.memo === expectedMemo.trim()), text: `${h.memoType}: ${h.memo ?? "—"}` }))
      .catch(() => setMemoProof(null));
  }, [classic, expectedMemo]);

  const fulfilled = view?.onChain?.status === "Fulfilled";
  const steps = [
    { done: true, title: `Pre-flight guard passed (${fmtMs(run.preflightMs)})`, body: <span className="text-xs text-slate-400">ClearShield ran locally before anything was signed.</span> },
    {
      done: true,
      title: "Escrowed in MemoOutbox",
      body: (
        <span className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          withdrawal #{run.id} from <Mono value={run.sender} n={5} /> <Pill tone={run.senderKind === "smart_account_C" ? "violet" : "sky"}>{run.senderKind}</Pill>
          <ExtLink href={expertTx(run.createTxHash)}>create tx</ExtLink>
        </span>
      ),
    },
    {
      done: Boolean(classic),
      title: "Classic payment + memo sent",
      body: classic ? (
        <span className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <Mono value={classic} n={6} />
          {memoProof && <Pill tone={memoProof.ok ? "green" : "amber"}>Horizon memo {memoProof.text}{memoProof.ok ? " ✓" : ""}</Pill>}
          <ExtLink href={expertTx(classic)}>payment tx</ExtLink>
        </span>
      ) : (
        <span className="flex items-center gap-2 text-xs text-slate-500">
          <Spinner className="h-3 w-3" /> waiting for relayer…
        </span>
      ),
    },
    {
      done: fulfilled,
      title: "Fulfilled & reimbursed",
      body: view?.relay?.fulfillTxHash ? (
        <span className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <Mono value={view.relay.fulfillTxHash} n={6} /> <ExtLink href={expertTx(view.relay.fulfillTxHash)}>mark_fulfilled tx</ExtLink>
        </span>
      ) : fulfilled ? (
        <span className="text-xs text-slate-400">on-chain status: Fulfilled</span>
      ) : (
        <span className="flex items-center gap-2 text-xs text-slate-500">
          {classic && <Spinner className="h-3 w-3" />} pending…
        </span>
      ),
    },
  ];

  return (
    <Card title={`Live timeline · withdrawal #${run.id}`} subtitle={run.deadlineLedger ? `Refund-safe: deadline ledger ${run.deadlineLedger}` : "Polling relay every 2 s"} right={<Pill tone={fulfilled ? "green" : "sky"} dot>{view?.onChain?.status ?? "submitted"}</Pill>}>
      <p className="sr-only" aria-live="polite">
        {`Withdrawal ${run.id}: ${view?.onChain?.status ?? "submitted"}${classic ? ", Classic payment sent" : ""}`}
      </p>
      <ol>
        {steps.map((s, i) => {
          const current = !s.done && steps.slice(0, i).every((p) => p.done);
          const last = i === steps.length - 1;
          return (
            <li key={i} className="relative flex gap-3 pb-5 last:pb-0" aria-current={current ? "step" : undefined}>
              {!last && <span aria-hidden="true" className={`absolute left-3 top-7 bottom-1 w-px -translate-x-1/2 ${s.done ? "bg-emerald-500/50" : "bg-slate-800"}`} />}
              <span
                aria-hidden="true"
                className={`relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                  s.done ? "bg-emerald-500 text-slate-950" : current ? "bg-slate-950 text-sky-300 ring-2 ring-sky-400/60 motion-safe:animate-pulse" : "bg-slate-900 text-slate-500 ring-1 ring-slate-700"
                }`}
              >
                {s.done ? "✓" : i + 1}
              </span>
              <div className="min-w-0 pt-0.5">
                <div className={`text-sm font-medium ${s.done ? "text-slate-100" : current ? "text-slate-200" : "text-slate-500"}`}>{s.title}</div>
                <div className="mt-1">{s.body}</div>
              </div>
            </li>
          );
        })}
      </ol>
      {err && <p className="mt-3 text-xs text-amber-300">Relay: {err}</p>}
    </Card>
  );
}

function MatrixCard() {
  const [g, setG] = useState<string>(IDS.cexDest);
  const [gid, setGid] = useState("987654321012345");
  const [c, setC] = useState<string>(IDS.demoSmartAccount);
  const [cid, setCid] = useState("42");
  const [paste, setPaste] = useState("");

  const m = safe(() => encodeMuxed(g.trim(), gid.trim()));
  const w = safe(() => encodeMuxedContract(c.trim(), cid.trim()));
  const decoded = useMemo(() => {
    const t = paste.trim();
    if (t.startsWith("M")) return safe(() => decodeMuxed(t));
    if (t.startsWith("W")) return safe(() => decodeMuxedContract(t));
    return null;
  }, [paste]);

  return (
    <Card title="Smart Destination Matrix" subtitle="Muxed addresses carry the sub-ID inside the address, so no memo is needed." right={<Pill tone="violet">Protocol 30 · CAP-84</Pill>}>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2 rounded-lg bg-slate-950/60 p-3 ring-1 ring-inset ring-slate-800">
          <div className="text-xs font-semibold text-slate-200">G… + memo ID → M… (SEP-23)</div>
          <input className={inputCls} value={g} onChange={(e) => setG(e.target.value)} spellCheck={false} />
          <input className={inputCls} value={gid} onChange={(e) => setGid(e.target.value)} placeholder="u64 id" />
          <Out v={m} />
        </div>
        <div className="space-y-2 rounded-lg bg-slate-950/60 p-3 ring-1 ring-inset ring-slate-800">
          <div className="text-xs font-semibold text-slate-200">C… + sub-ID → W… (CAP-84 muxed contract)</div>
          <input className={inputCls} value={c} onChange={(e) => setC(e.target.value)} spellCheck={false} />
          <input className={inputCls} value={cid} onChange={(e) => setCid(e.target.value)} placeholder="u64 id" />
          <Out v={w} />
          <p className="text-[11px] text-slate-500">Routes straight to a contract and needs no relay, when the receiver supports W… addresses.</p>
        </div>
      </div>
      <div className="mt-4">
        <Field label="Decode an M… or W… address">
          <input className={inputCls} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="paste M… or W…" spellCheck={false} />
        </Field>
        {decoded && (
          <div className="mt-2 text-xs text-slate-300">
            {"error" in decoded ? <span className="text-rose-300">{decoded.error}</span> : <>base <Mono value={decoded.value.baseAddress} n={6} /> · id <code className="font-mono">{decoded.value.id.toString()}</code></>}
          </div>
        )}
      </div>
    </Card>
  );
}

function safe<T>(fn: () => T): { value: T } | { error: string } {
  try {
    return { value: fn() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

function Out({ v }: { v: { value: string } | { error: string } }) {
  return "error" in v ? <p className="text-xs text-rose-300">{v.error}</p> : <div className="rounded-md bg-slate-900 px-2.5 py-2 ring-1 ring-inset ring-slate-800"><Mono value={v.value} full /></div>;
}
