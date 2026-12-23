import { useMemo, useState } from "react";
import { scoreAssetRisk, detectAddressPoisoning, classifyClaimableSpam, resolveDestination, type AssetRiskInput, type ClaimableInput } from "@memo-outbox/guard-sdk";
import { Button, Card, Chip, Field, Mono, Pill, SectionLabel, Spinner, inputCls, riskTone } from "../components/ui";
import { CIRCLE, DEMO_ISSUERS, HORIZON_URL, IDS } from "../config";
import { cleanReason, diffAddress, fmtMs, makeLookalike, timeIt } from "../lib/format";

export function ClearShieldTab() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-400">
        <strong className="text-emerald-300">Instant contextual warnings, not a blind 30-second timer.</strong> Every check runs locally in your browser, even with the relay offline.
      </p>
      <AssetPanel />
      <div className="grid gap-4 lg:grid-cols-2">
        <PoisoningPanel />
        <SpamPanel />
      </div>
    </div>
  );
}

const ASSET_SAMPLES: { label: string; input: AssetRiskInput }[] = [
  { label: "Verified USDC (Circle)", input: { code: "USDC", issuer: CIRCLE.usdcMainnet, tomlStatus: "valid", tomlListsAsset: true } },
  { label: "Fake \"U5DC\" impersonator", input: { code: "U5DC", issuer: DEMO_ISSUERS.fakeU5dc, tomlStatus: "missing", issuerAgeDays: 3 } },
  { label: "Fake \"USDT0\" (new issuer, no TOML)", input: { code: "USDT0", issuer: DEMO_ISSUERS.fakeUsdt0, tomlStatus: "missing", issuerAgeDays: 1 } },
  { label: "Verified EURC (Circle)", input: { code: "EURC", issuer: CIRCLE.eurcMainnet, tomlStatus: "valid", tomlListsAsset: true } },
];

function AssetPanel() {
  const [sel, setSel] = useState(1);
  const [code, setCode] = useState(ASSET_SAMPLES[1]!.input.code);
  const [issuer, setIssuer] = useState(ASSET_SAMPLES[1]!.input.issuer ?? "");
  const [toml, setToml] = useState<NonNullable<AssetRiskInput["tomlStatus"]>>(ASSET_SAMPLES[1]!.input.tomlStatus ?? "unknown");
  const [age, setAge] = useState(String(ASSET_SAMPLES[1]!.input.issuerAgeDays ?? ""));
  const [ack, setAck] = useState(false);

  const pick = (i: number) => {
    const s = ASSET_SAMPLES[i]!.input;
    setSel(i);
    setCode(s.code);
    setIssuer(s.issuer ?? "");
    setToml(s.tomlStatus ?? "unknown");
    setAge(s.issuerAgeDays !== undefined ? String(s.issuerAgeDays) : "");
    setAck(false);
  };

  const { value: risk, ms } = useMemo(
    () =>
      timeIt(() =>
        scoreAssetRisk({
          code,
          issuer: issuer || null,
          tomlStatus: toml,
          ...(toml === "valid" ? { tomlListsAsset: true } : {}),
          ...(age.trim() !== "" && !Number.isNaN(Number(age)) ? { issuerAgeDays: Number(age) } : {}),
        }),
      ),
    [code, issuer, toml, age],
  );
  const tone = riskTone(risk.level);
  const bar = risk.level === "safe" ? "bg-emerald-500" : risk.level === "caution" ? "bg-amber-500" : "bg-rose-500";

  return (
    <Card title="1 · Asset impersonator checker" subtitle="scoreAssetRisk(): lookalike codes, issuer verification, stellar.toml, issuer age" right={<Pill>{fmtMs(ms)}</Pill>}>
      <div className="mb-3 flex flex-wrap gap-2">
        {ASSET_SAMPLES.map((s, i) => (
          <Chip key={s.label} active={sel === i} onClick={() => pick(i)}>
            {s.label}
          </Chip>
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Asset code">
            <input className={inputCls} value={code} onChange={(e) => { setCode(e.target.value); setSel(-1); }} />
          </Field>
          <Field label="Issuer age (days)">
            <input className={inputCls} value={age} onChange={(e) => { setAge(e.target.value); setSel(-1); }} placeholder="unknown" />
          </Field>
          <div className="col-span-2">
            <Field label="Issuer (G…)">
              <input className={inputCls} value={issuer} onChange={(e) => { setIssuer(e.target.value); setSel(-1); }} spellCheck={false} />
            </Field>
          </div>
          <div className="col-span-2">
            <Field label="stellar.toml">
              <select className={inputCls} value={toml} onChange={(e) => { setToml(e.target.value as typeof toml); setSel(-1); }}>
                <option value="valid">valid & lists asset</option>
                <option value="missing">missing</option>
                <option value="invalid">invalid</option>
                <option value="unknown">not checked</option>
              </select>
            </Field>
          </div>
        </div>
        <div>
          <SectionLabel>Risk score</SectionLabel>
          <div className="mt-1 flex items-end justify-between">
            <div className="text-4xl font-semibold tracking-tight tabular-nums text-slate-50">{risk.score}<span className="text-base font-medium text-slate-500">/100</span></div>
            <Pill tone={tone} dot>{risk.level}</Pill>
          </div>
          <div role="meter" aria-label="Asset risk score" aria-valuemin={0} aria-valuemax={100} aria-valuenow={risk.score} aria-valuetext={`${risk.score} of 100, ${risk.level}`} className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
            <div className={`h-full origin-left rounded-full ${bar} transition-[width] duration-300`} style={{ width: `${Math.max(3, risk.score)}%` }} />
          </div>
          <ul className="mt-4 space-y-1.5 text-sm leading-snug text-slate-300">
            {risk.reasons.map((x) => (
              <li key={x}>• {cleanReason(x)}</li>
            ))}
          </ul>
          {risk.level !== "safe" && (
            <label className="mt-4 flex flex-wrap items-center gap-2 rounded-lg bg-slate-950/70 p-3 text-sm text-slate-300 ring-1 ring-inset ring-slate-800">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="accent-amber-500" />
              I understand the risk. {ack ? <Pill tone="amber">acknowledged, no timer</Pill> : <span className="text-xs text-slate-500">(an informed choice, not a forced wait)</span>}
            </label>
          )}
          <p className="mt-3 text-[11px] text-slate-500">Fake issuers are DEMO placeholders owned by nobody. Verified list: Circle USDC/EURC only (others are injected at runtime).</p>
        </div>
      </div>
    </Card>
  );
}

function PoisoningPanel() {
  const recent = IDS.cexDest;
  const [target, setTarget] = useState("");
  const { value: res, ms } = useMemo(() => timeIt(() => detectAddressPoisoning(target, [recent])), [target, recent]);
  const d = target.length >= 8 ? diffAddress(target.trim(), recent) : null;
  const checksum = target ? resolveDestination(target) : null;

  return (
    <Card title="2 · Address poisoning detector" subtitle="detectAddressPoisoning(): same first 4 + last 4 characters, different middle" right={<Pill>{fmtMs(ms)}</Pill>}>
      <div className="space-y-3">
        <SectionLabel>Saved recent address (memo-cex-dest)</SectionLabel>
        <div className="rounded-lg bg-slate-950 px-3 py-2 ring-1 ring-inset ring-slate-800"><Mono value={recent} full /></div>
        <div className="flex flex-wrap gap-2">
          <Chip onClick={() => setTarget(makeLookalike(recent))}>Paste poisoned lookalike</Chip>
          <Chip onClick={() => setTarget(recent)}>Paste the real address</Chip>
        </div>
        <Field label="Address you're about to send to">
          <input className={inputCls} value={target} onChange={(e) => setTarget(e.target.value)} spellCheck={false} placeholder="G…" />
        </Field>
        {d && (
          <div aria-label="Character comparison with the saved address" className="break-all rounded-lg bg-slate-950 px-3 py-2 font-mono text-xs leading-relaxed ring-1 ring-inset ring-slate-800">
            <span className={d.prefixMatch ? "rounded bg-emerald-500/20 text-emerald-200" : ""}>{d.prefix}</span>
            {d.chars.map((x, i) => (
              <span key={i} className={x.same ? "text-slate-400" : "text-rose-300 underline decoration-rose-500/60"}>{x.c}</span>
            ))}
            <span className={d.suffixMatch ? "rounded bg-emerald-500/20 text-emerald-200" : ""}>{d.suffix}</span>
          </div>
        )}
        {target && (
          <div className="flex flex-wrap gap-2">
            <Pill tone={res.poisoned ? "red" : "green"} dot>{res.poisoned ? "Possible address poisoning" : target.trim() === recent ? "Exact match: same address" : "No lookalike of a recent address"}</Pill>
            {checksum && <Pill tone={checksum.ok ? "green" : "red"}>checksum {checksum.ok ? "valid" : "invalid"}</Pill>}
          </div>
        )}
        <p className="text-[11px] text-slate-500">The sample lookalike keeps the first 4 and last 4 characters and changes the middle (its checksum is invalid). Real attackers grind valid vanity keys, and detection works on those too.</p>
      </div>
    </Card>
  );
}

const SPAM_SAMPLES: (ClaimableInput & { from: string })[] = [
  { from: "lure", assetCode: "SKX", assetIssuer: DEMO_ISSUERS.skxSpam, amount: "0.0000001", memo: "Stake SKX & profit instantly at skx-stake.xyz" },
  { from: "lure", assetCode: "dUSDC", assetIssuer: DEMO_ISSUERS.dusdcSpam, amount: "0.0000001", memo: "Claim dUSDC airdrop now" },
  { from: "lure", assetCode: "XLMREWARD", assetIssuer: DEMO_ISSUERS.skxSpam, amount: "1", memo: "Earn native rewards, verify your wallet" },
  { from: "normal", assetCode: "USDC", assetIssuer: CIRCLE.usdcMainnet, amount: "250", memo: "Invoice 2026-114" },
  { from: "normal", assetCode: "XLM", amount: "10", memo: "Refund from merchant" },
];

interface LiveItem extends ClaimableInput {
  id: string;
}

function SpamPanel() {
  const [addr, setAddr] = useState("");
  const [live, setLive] = useState<LiveItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const items: (ClaimableInput & { id: string })[] = live ?? SPAM_SAMPLES.map((s, i) => ({ ...s, id: `sample-${i}` }));
  const classified = useMemo(() => items.map((it) => ({ it, r: classifyClaimableSpam(it) })), [items]);
  const safeList = classified.filter((x) => !x.r.spam);
  const spam = classified.filter((x) => x.r.spam);

  async function inspect() {
    const d = resolveDestination(addr);
    if (!d.ok || d.kind !== "account") {
      setErr("Enter a valid G… address");
      return;
    }
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch(`${HORIZON_URL}/claimable_balances?claimant=${d.baseAddress}&limit=10&order=desc`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`Horizon HTTP ${res.status}`);
      const body = (await res.json()) as { _embedded: { records: { id: string; asset: string; amount: string; sponsor?: string }[] } };
      const recs = body._embedded.records;
      const withMemo = await Promise.all(
        recs.map(async (b) => {
          const [code, issuer] = b.asset === "native" ? ["XLM", null] : (b.asset.split(":") as [string, string]);
          let memo: string | undefined;
          try {
            const t = await fetch(`${HORIZON_URL}/claimable_balances/${b.id}/transactions?limit=1&order=asc`, { signal: AbortSignal.timeout(6000) });
            const tj = (await t.json()) as { _embedded?: { records?: { memo?: string }[] } };
            memo = tj._embedded?.records?.[0]?.memo;
          } catch {
            memo = undefined;
          }
          return { id: b.id, assetCode: code, assetIssuer: issuer, amount: b.amount, ...(memo ? { memo } : {}) };
        }),
      );
      setLive(withMemo);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card title="3 · Claimable balance spam inbox" subtitle="classifyClaimableSpam(): lure text, URLs, unverified or impersonated assets">
      <div className="mb-3 flex gap-2">
        <input className={inputCls} value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="Inspect a live Testnet account (G…)" spellCheck={false} />
        <Button tone="ghost" onClick={inspect} disabled={loading}>
          {loading && <Spinner />}
          Inspect
        </Button>
      </div>
      <div className="mb-3 flex items-center gap-2 text-xs text-slate-400">
        {live ? <><Pill tone="sky" dot>live Horizon Testnet · {live.length} balances</Pill><button type="button" className="underline underline-offset-2 transition-colors hover:text-slate-200" onClick={() => setLive(null)}>back to samples</button></> : <Pill>sample lures (inspired by real Stellar spam reports)</Pill>}
      </div>
      {err && <p role="alert" className="mb-3 text-xs text-rose-300">{err}</p>}
      {live && live.length === 0 && <p className="mb-3 rounded-lg border border-dashed border-slate-800 px-3 py-3 text-center text-xs text-slate-400">No claimable balances for this account. Nothing to quarantine.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Bucket title={`Safe / normal (${safeList.length})`} tone="green" list={safeList} />
        <Bucket title={`Quarantined spam (${spam.length})`} tone="red" list={spam} />
      </div>
    </Card>
  );
}

function Bucket({ title, tone, list }: { title: string; tone: "green" | "red"; list: { it: ClaimableInput & { id: string }; r: ReturnType<typeof classifyClaimableSpam> }[] }) {
  return (
    <div className={`rounded-lg p-3 ring-1 ring-inset ${tone === "green" ? "bg-emerald-500/[0.04] ring-emerald-500/20" : "bg-rose-500/[0.04] ring-rose-500/20"}`}>
      <div className={`mb-2 flex items-center gap-1.5 text-xs font-semibold ${tone === "green" ? "text-emerald-300" : "text-rose-300"}`}>
        <span aria-hidden="true">{tone === "green" ? "✓" : "✕"}</span>
        {title}
      </div>
      <ul className="space-y-2">
        {list.map(({ it, r }) => (
          <li key={it.id} className="rounded-md bg-slate-950/70 p-2.5 text-xs ring-1 ring-inset ring-white/[0.04]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono font-semibold text-slate-100">{it.amount ?? "?"} {it.assetCode}</span>
              <Pill tone={riskTone(r.level)}>{r.score}</Pill>
            </div>
            {it.memo && <div className="mt-1 text-slate-400">“{it.memo}”</div>}
            {r.spam && <div className="mt-1 text-rose-300/90">{r.reasons.slice(0, 2).join(" ")}</div>}
          </li>
        ))}
        {list.length === 0 && <li className="rounded-md border border-dashed border-slate-800 p-2.5 text-center text-xs text-slate-500">empty</li>}
      </ul>
    </div>
  );
}
