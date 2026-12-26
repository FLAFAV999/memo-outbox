import { useState } from "react";
import { Button, Card, Chip, EmptyState, ExtLink, Mono, Pill, Skeleton, Spinner, inputCls } from "../components/ui";
import { IDS, PROOF_TXS, expertAccount, expertContract, expertTx, type ProofFlow } from "../config";
import { stroopsToXlm } from "../lib/format";
import { horizonMemo, relay, type WithdrawalView } from "../lib/relay";

export function ProofsTab() {
  return (
    <div className="space-y-4">
      <LookupCard />
      <EvidenceCard />
      <div className="grid gap-4 lg:grid-cols-2">
        <WhyCard />
        <TrustCard />
      </div>
    </div>
  );
}

const QUICK = [
  { id: "1", label: "#1 Fulfilled (G…)" },
  { id: "2", label: "#2 Refunded (3rd-party)" },
  { id: "3", label: "#3 Fulfilled (C… Smart Acct)" },
];

function LookupCard() {
  const [id, setId] = useState("3");
  const [view, setView] = useState<WithdrawalView | null>(null);
  const [memo, setMemo] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function load(x: string) {
    setId(x);
    setLoading(true);
    setErr(null);
    setView(null);
    setMemo(null);
    try {
      const v = await relay.withdrawal(x.trim());
      setView(v);
      if (v.onChain?.classicTxHash) {
        const h = await horizonMemo(v.onChain.classicTxHash).catch(() => null);
        if (h) setMemo(`${h.memoType}: ${h.memo ?? "—"}${h.successful ? " ✓" : ""}`);
      }
    } catch (e) {
      setErr(`${(e as Error).message}. If the relay is offline, use the Stellar Expert links below.`);
    } finally {
      setLoading(false);
    }
  }

  const w = view?.onChain;
  return (
    <Card title="Live on-chain withdrawal lookup" subtitle="Reads get_withdrawal(id) on Testnet through the relay, and checks the memo on Horizon">
      <div className="flex flex-wrap items-center gap-2">
        {QUICK.map((q) => (
          <Chip key={q.id} active={id === q.id && !!view} onClick={() => void load(q.id)}>
            {q.label}
          </Chip>
        ))}
        <div className="flex shrink-0 items-center gap-2">
          <input className={`${inputCls.replace("w-full ", "")} w-24`} value={id} onChange={(e) => setId(e.target.value)} inputMode="numeric" aria-label="Withdrawal id" />
          <Button tone="ghost" onClick={() => void load(id)} disabled={loading}>
            {loading && <Spinner />}
            Look up
          </Button>
        </div>
      </div>
      <div aria-live="polite" aria-busy={loading}>
      {err && <p role="alert" className="mt-4 rounded-lg bg-amber-500/[0.07] px-3 py-2 text-sm text-amber-200 ring-1 ring-inset ring-amber-500/25">{err}</p>}
      {loading && (
        <div className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="flex items-center justify-between gap-3 border-b border-slate-800/70 py-1.5">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-3 w-28" />
            </div>
          ))}
        </div>
      )}
      {!loading && !err && !w && (
        <div className="mt-4">
          <EmptyState title="No withdrawal loaded yet">Pick #1, #2 or #3 above, or enter an id, to read its record live from the Testnet contract.</EmptyState>
        </div>
      )}
      {w && (
        <dl className="mt-4 grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
          <Row k="Status"><Pill tone={w.status === "Fulfilled" ? "green" : w.status === "Refunded" ? "amber" : "sky"} dot>{w.status}</Pill></Row>
          <Row k="Amount"><span className="font-mono">{stroopsToXlm(w.amount)} XLM</span></Row>
          <Row k="Sender"><Mono value={w.sender} n={6} /> {w.sender.startsWith("C") && <Pill tone="violet">smart account</Pill>}</Row>
          <Row k="Destination"><Mono value={w.destG} n={6} /></Row>
          <Row k="Memo (contract)"><span className="font-mono">{w.memo.kind}{w.memo.value !== undefined ? ` ${w.memo.value}` : ""}</span></Row>
          <Row k="Memo (Horizon)"><span className="font-mono">{memo ?? "—"}</span></Row>
          <Row k="Deadline ledger"><span className="font-mono">{w.deadlineLedger}</span></Row>
          <Row k="classic_tx_hash">{w.classicTxHash ? <Mono value={w.classicTxHash} n={8} /> : <span className="text-slate-500">none (not paid)</span>}</Row>
          <div className="col-span-full flex flex-wrap gap-4 pt-3">
            {view.links.classicPayment && <ExtLink href={view.links.classicPayment}>Classic payment</ExtLink>}
            {view.links.markFulfilled && <ExtLink href={view.links.markFulfilled}>mark_fulfilled</ExtLink>}
            <ExtLink href={view.links.contract}>MemoOutbox contract</ExtLink>
          </div>
        </dl>
      )}
      </div>
    </Card>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 border-b border-slate-800/70 py-2">
      <dt className="shrink-0 text-xs text-slate-500">{k}</dt>
      <dd className="flex min-w-0 items-center justify-end gap-2 text-right tabular-nums">{children}</dd>
    </div>
  );
}

const FLOW_TONE: Record<ProofFlow, "slate" | "green" | "amber" | "violet" | "sky"> = {
  Deploy: "slate",
  "Happy G…": "green",
  Refund: "amber",
  "Smart Acct C…": "violet",
  "Demo Trigger": "sky",
  "USDC C…": "violet",
};

function EvidenceCard() {
  const contracts = [
    { label: "memo_outbox", id: IDS.memoOutbox },
    { label: "memo_outbox_xlm_sac (native XLM)", id: IDS.xlmSac },
    { label: "demo_smart_account (DEMO, unaudited)", id: IDS.demoSmartAccount },
  ];
  const accounts = [
    { label: "memo-relayer", id: IDS.relayer },
    { label: "memo-cex-dest (SEP-29 memo required)", id: IDS.cexDest },
  ];
  return (
    <Card title="Verified Testnet evidence" subtitle="Every hash below was confirmed successful on Horizon">
      <div className="grid gap-4 md:grid-cols-2">
        <ul className="space-y-2 text-sm">
          {contracts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-300">{c.label}</span>
              <span className="flex items-center gap-2"><Mono value={c.id} n={5} /><ExtLink href={expertContract(c.id)}>view</ExtLink></span>
            </li>
          ))}
        </ul>
        <ul className="space-y-2 text-sm">
          {accounts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-300">{c.label}</span>
              <span className="flex items-center gap-2"><Mono value={c.id} n={5} /><ExtLink href={expertAccount(c.id)}>view</ExtLink></span>
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-[11px] uppercase tracking-[0.08em] text-slate-500">
            <tr>
              <th scope="col" className="py-2 pr-3 font-semibold">Flow</th>
              <th scope="col" className="py-2 pr-3 font-semibold">Step</th>
              <th scope="col" className="py-2 font-semibold">Tx</th>
            </tr>
          </thead>
          <tbody>
            {PROOF_TXS.map((t) => (
              <tr key={t.hash} className="border-t border-slate-800/70 transition-colors hover:bg-white/[0.02]">
                <td className="py-1.5 pr-3 whitespace-nowrap"><Pill tone={FLOW_TONE[t.group]}>{t.group}</Pill></td>
                <td className="py-1.5 pr-3 text-slate-200">{t.label}</td>
                <td className="py-1.5 whitespace-nowrap"><a href={expertTx(t.hash)} target="_blank" rel="noreferrer" className="font-mono text-xs text-sky-300 underline-offset-2 hover:text-sky-200 hover:underline">{t.hash.slice(0, 10)}…{t.hash.slice(-6)} <span aria-hidden="true">↗</span><span className="sr-only"> (opens Stellar Expert in a new tab)</span></a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function WhyCard() {
  const gh = [
    { ref: "freighter#1794", title: "Create `Pending Transactions` UX for claiming balances", url: "https://github.com/stellar/freighter/issues/1794" },
    { ref: "freighter#3158", title: "Improve recipient address clarity when pasting a public key", url: "https://github.com/stellar/freighter/issues/3158" },
    { ref: "freighter-mobile#998", title: "WalletConnect: unattested verifyContext.origin drives dApp identity; validation and isScam never read", url: "https://github.com/stellar/freighter-mobile/issues/998" },
  ];
  return (
    <Card title="Why we built this" subtitle="Pain points from our multi-platform research">
      <ul className="space-y-2 text-sm text-slate-300">
        <li>• <strong>Smart accounts (C…) can't attach Classic memos</strong>, so withdrawing straight to a CEX deposit address loses the customer reference. MemoOutbox closes this, proven live in withdrawal #3.</li>
        <li>• <strong>Missing or wrong exchange memos</strong> are a recurring support topic: our notes count 253+ memo-related Discord threads.</li>
        <li>• <strong>Sweeper / phishing campaigns</strong> (e.g. the "Periquito" sweeper campaign), lookalike tokens, claimable-balance spam and address poisoning.</li>
        <li>• <strong>Users dislike blind delays:</strong> Play Store feedback with 👍100 against a 30-second anti-scam timer, and 👍19 asking for better history and memo handling.</li>
        <li>• Stellar Stack Exchange questions <ExtLink href="https://stellar.stackexchange.com/questions/6436">#6436</ExtLink> and <ExtLink href="https://stellar.stackexchange.com/questions/6434">#6434</ExtLink>.</li>
      </ul>
      <div className="mt-5 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">Open GitHub issues (titles verified)</div>
      <ul className="mt-2 space-y-1.5 text-sm">
        {gh.map((g) => (
          <li key={g.ref}><ExtLink href={g.url}>{g.ref}</ExtLink> <span className="text-slate-400">· {g.title}</span></li>
        ))}
      </ul>
      <p className="mt-4 text-[11px] leading-relaxed text-slate-500">
        Discord, Play Store and campaign figures come from team research notes (Dec 2026) and were not re-verified by tooling. Stack Exchange links could not be fetched automatically. <code>SAMPLE_CEX_DIRECTORY</code> holds DEMO placeholder addresses, and <code>demo_smart_account</code> is unaudited demo code.
      </p>
    </Card>
  );
}

function TrustCard() {
  const cols = [
    {
      title: "Live on Testnet",
      tone: "green" as const,
      items: [
        "MemoOutbox escrow, mark_fulfilled, permissionless refund",
        "Relayer: Classic payment with the exact memo",
        "Demo smart account C… signing via __check_auth",
        "SEP-29 config.memo_required on memo-cex-dest",
      ],
    },
    {
      title: "Client-side local (< 0.1 ms typical)",
      tone: "sky" as const,
      items: ["StrKey checksums: G / M / C / W", "Memo rules (28-byte UTF-8, u64)", "Asset impersonation scoring", "Address poisoning and claimable spam", "Pre-sign receipt + JSON"],
    },
    {
      title: "Demo-only / roadmap",
      tone: "amber" as const,
      items: ["Relayer is admin-chosen and trusted to pay", "Roadmap: bonded/decentralized relayers", "Roadmap: ZK / inclusion proofs of the Classic payment", "1-click demo trigger: Testnet only, ≤ 2 XLM, 15 s cooldown"],
    },
  ];
  return (
    <Card title="Honest trust model" subtitle="What is real, what is local, what is next">
      <div className="space-y-3">
        {cols.map((c) => (
          <div key={c.title} className="rounded-lg bg-slate-950/60 p-3 ring-1 ring-inset ring-slate-800">
            <Pill tone={c.tone} dot>{c.title}</Pill>
            <ul className="mt-2 space-y-1 text-sm text-slate-300">
              {c.items.map((i) => <li key={i}>• {i}</li>)}
            </ul>
          </div>
        ))}
        <p className="text-xs text-slate-500">The contract can't see Classic payments. Every fulfillment stores classic_tx_hash, so anyone can check the memo, amount and destination on Horizon, as the lookup above does.</p>
      </div>
    </Card>
  );
}
