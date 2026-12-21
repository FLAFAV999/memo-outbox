import { useEffect, useMemo, useRef, useState } from "react";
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
import { Button, Card, CheckRow, Chip, ExtLink, Field, Mono, Pill, inputCls } from "../components/ui";
import { HORIZON_URL, IDS, DEADLINE_OFFSET, expertTx } from "../config";
import { fmtMs, memoTypeLabel, parseAmount, routeLabel, timeIt, type MemoUiKind } from "../lib/format";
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
}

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

export function WithdrawTab({ demoCfg, wallet }: { demoCfg: DemoConfig | null; wallet: string | null }) {
  const [scenario, setScenario] = useState<string>("d1");
  const [dest, setDest] = useState(SCENARIOS[0]!.dest);
  const [memoKind, setMemoKind] = useState<MemoUiKind>("id");
  const [memoValue, setMemoValue] = useState(SCENARIOS[0]!.memoValue);
  const [amount, setAmount] = useState("1");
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
          asset: { code: "XLM" },
          amount,
          memo: { type: memoKind, value: memoArg ?? null },
          network: "testnet",
          ...(sep29.phase === "done" ? { sep29: sep29.result } : {}),
          deadlineLedger: undefined,
        }),
      ),
    [source, dest, amount, memoKind, memoArg, sep29],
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
  const demoReady = Boolean(demoCfg?.enabled);
  const sendDisabled = r.verdict === "block" || submitting || !amt.ok || (amt.ok && amt.stroops > 20_000_000n && !wallet);

  async function sendDemo() {
    setSubmitting(true);
    setError(null);
    setRun(null);
    try {
      const res = await relay.demoWithdraw({ dest: resolved.ok ? resolved.baseAddress : dest, memoKind, memoValue, amountXlm: amount });
      setRun({ id: res.withdrawalId, createTxHash: res.createTxHash, preflightMs: guardMs, senderKind: res.senderKind, sender: res.senderAddress, deadlineLedger: res.deadlineLedger });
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
      const res = await walletCreateWithdrawal({ address: wallet, dest: resolved.ok ? resolved.baseAddress : dest, memoKind, memoValue, amountStroops: amt.stroops });
      setRun({ id: res.withdrawalId, createTxHash: res.txHash, preflightMs: guardMs, senderKind: "classic_G", sender: wallet });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* 1-click scenarios */}
      <div className="grid gap-3 md:grid-cols-3">
        {SCENARIOS.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => apply(s)}
            className={`rounded-2xl border px-4 py-3 text-left transition ${scenario === s.key ? "border-emerald-500/60 bg-emerald-500/5" : "border-slate-800 bg-slate-900/60 hover:border-slate-600"}`}
          >
            <div className="text-sm font-semibold text-slate-100">{s.title}</div>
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
              <span className="text-slate-500">SEP-29:</span>
              {sep29.phase === "idle" && <Pill>n/a for this address type</Pill>}
              {sep29.phase === "checking" && <Pill tone="sky">checking Horizon…</Pill>}
              {sep29.phase === "done" && sep29.result.status === "required" && <Pill tone="amber" dot>memo required (config.memo_required = "MQ==")</Pill>}
              {sep29.phase === "done" && sep29.result.status === "not_required" && <Pill tone="green">memo not required</Pill>}
              {sep29.phase === "done" && sep29.result.status === "account_not_found" && <Pill tone="amber">account not found</Pill>}
              {sep29.phase === "done" && sep29.result.status === "unknown" && <Pill tone="amber">unknown: fail-safe, treat as required</Pill>}
            </div>

            <div className="grid grid-cols-5 gap-1 rounded-lg bg-slate-950 p-1 ring-1 ring-slate-800">
              {(Object.keys(memoTypeLabel) as MemoUiKind[]).map((k) => (
                <button key={k} type="button" onClick={() => setMemoKind(k)} className={`rounded-md py-1.5 text-xs font-medium ${memoKind === k ? "bg-slate-700 text-white" : "text-slate-400 hover:text-slate-200"}`}>
                  {memoTypeLabel[k]}
                </button>
              ))}
            </div>
            {memoKind !== "none" && (
              <Field label={`Memo (${memoTypeLabel[memoKind]})`} hint={<span className="font-mono">{memoInfo}</span>}>
                <input className={inputCls} value={memoValue} onChange={(e) => setMemoValue(e.target.value)} spellCheck={false} placeholder={memoKind === "id" ? "e.g. 987654321012345" : memoKind === "text" ? "≤ 28 UTF-8 bytes" : "64 hex chars"} />
              </Field>
            )}

            <Field label="Amount (XLM)" hint={!amt.ok ? <span className="text-rose-400">{amt.error}</span> : <span className="font-mono">{amt.stroops.toString()} stroops</span>}>
              <input className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
            </Field>
          </div>
        </Card>

        {/* Receipt */}
        <Card
          title="Pre-sign receipt"
          subtitle="explainWithdrawal() from guard-sdk, running in your browser"
          right={<Pill tone="slate">{fmtMs(guardMs)}</Pill>}
        >
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={r.verdict === "ok" ? "green" : r.verdict === "review" ? "amber" : "red"} dot>
              {r.verdict === "ok" ? "OK to sign" : r.verdict === "review" ? "Review" : "Blocked"}
            </Pill>
            <span className="text-sm text-slate-200">{routeLabel[r.route] ?? r.route}</span>
            <code className="font-mono text-[11px] text-slate-500">{r.route}</code>
          </div>
          <p className="mt-3 text-sm text-slate-300">{summary(r)}</p>
          <ul className="mt-3 divide-y divide-slate-800/80">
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
                    {submitting ? "Submitting…" : `Send via Demo Smart Account (C…) · Live Testnet`}
                  </Button>
                )}
                {wallet && (
                  <Button tone="ghost" onClick={sendWallet} disabled={sendDisabled}>
                    Sign with Freighter (G… sender)
                  </Button>
                )}
                {!demoReady && !wallet && (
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
            {amt.ok && amt.stroops > 20_000_000n && demoReady && !wallet && <p className="text-xs text-amber-300">Demo mode is capped at 2 XLM.</p>}
            {error && <p className="text-sm text-rose-300">✕ {error}</p>}
          </div>

          <button type="button" onClick={() => setShowJson((v) => !v)} className="mt-4 text-xs font-medium text-slate-400 hover:text-slate-200">
            {showJson ? "▾" : "▸"} JSON (AI-agent friendly)
          </button>
          {showJson && <pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-300 ring-1 ring-slate-800">{JSON.stringify(r, null, 2)}</pre>}
        </Card>
      </div>

      {run && <Timeline run={run} expectedMemo={memoKind === "none" ? null : memoValue} />}

      <MatrixCard />
    </div>
  );
}

function summary(r: ReturnType<typeof explainWithdrawal>["json"]): string {
  const memo = r.memo.type === "none" ? "no memo" : `${r.memo.type.toUpperCase()} memo ${r.memo.value ?? ""}`;
  if (r.verdict === "block") return `Blocked: ${r.blockers[0] ?? "a check failed."}`;
  if (r.route === "memo_outbox_relay") return `Send ${r.amount} XLM to ${r.destination.input.slice(0, 6)}… with ${memo} via MemoOutbox escrow and the relayer's Classic payment.`;
  if (r.route === "direct_transfer") return `Send ${r.amount} XLM directly. The destination already identifies the recipient.`;
  return `Send ${r.amount} XLM as a normal Classic payment with ${memo}.`;
}

function Timeline({ run, expectedMemo }: { run: { id: string; createTxHash: string; preflightMs: number; senderKind: string; sender: string; deadlineLedger?: number }; expectedMemo: string | null }) {
  const [view, setView] = useState<WithdrawalView | null>(null);
  const [memoProof, setMemoProof] = useState<{ ok: boolean; text: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const polls = useRef(0);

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
        if (v.onChain && v.onChain.status !== "Pending") return;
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
        <span className="text-xs text-slate-500">waiting for relayer…</span>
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
        <span className="text-xs text-slate-500">pending…</span>
      ),
    },
  ];

  return (
    <Card title={`Live timeline · withdrawal #${run.id}`} subtitle={run.deadlineLedger ? `Refund-safe: deadline ledger ${run.deadlineLedger}` : "Polling relay every 2 s"} right={<Pill tone={fulfilled ? "green" : "sky"} dot>{view?.onChain?.status ?? "submitted"}</Pill>}>
      <ol className="space-y-4">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-3">
            <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${s.done ? "bg-emerald-500 text-slate-950" : "bg-slate-800 text-slate-400"}`}>{s.done ? "✓" : i + 1}</span>
            <div>
              <div className={`text-sm font-medium ${s.done ? "text-slate-100" : "text-slate-400"}`}>{s.title}</div>
              <div className="mt-0.5">{s.body}</div>
            </div>
          </li>
        ))}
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
        <div className="space-y-2 rounded-xl bg-slate-950/60 p-3 ring-1 ring-slate-800">
          <div className="text-xs font-semibold text-slate-300">G… + memo ID → M… (SEP-23)</div>
          <input className={inputCls} value={g} onChange={(e) => setG(e.target.value)} spellCheck={false} />
          <input className={inputCls} value={gid} onChange={(e) => setGid(e.target.value)} placeholder="u64 id" />
          <Out v={m} />
        </div>
        <div className="space-y-2 rounded-xl bg-slate-950/60 p-3 ring-1 ring-slate-800">
          <div className="text-xs font-semibold text-slate-300">C… + sub-ID → W… (CAP-84 muxed contract)</div>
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
  return "error" in v ? <p className="text-xs text-rose-300">{v.error}</p> : <div className="rounded-lg bg-slate-900 px-2 py-1.5"><Mono value={v.value} full /></div>;
}
