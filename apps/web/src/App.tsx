import { useEffect, useState } from "react";
import { Pill } from "./components/ui";
import { relay, type DemoConfig, type Health } from "./lib/relay";
import { short } from "./lib/format";
import { WithdrawTab } from "./tabs/WithdrawTab";
import { ClearShieldTab } from "./tabs/ClearShieldTab";
import { ProofsTab } from "./tabs/ProofsTab";

type Tab = "withdraw" | "shield" | "proofs";
const TABS: { key: Tab; label: string }[] = [
  { key: "withdraw", label: "Withdraw" },
  { key: "shield", label: "ClearShield" },
  { key: "proofs", label: "Proofs & Why" },
];

function useRelay() {
  const [health, setHealth] = useState<Health | null>(null);
  const [demo, setDemo] = useState<DemoConfig | null>(null);
  useEffect(() => {
    let live = true;
    const tick = async () => {
      try {
        const h = await relay.health();
        if (!live) return;
        setHealth(h);
        const d = await relay.demoConfig().catch(() => null);
        if (live) setDemo(d);
      } catch {
        if (live) {
          setHealth(null);
          setDemo(null);
        }
      }
    };
    void tick();
    const t = setInterval(tick, 10_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return { health, demo };
}

function WalletButton({ wallet, setWallet }: { wallet: string | null; setWallet: (a: string | null) => void }) {
  const [state, setState] = useState<"checking" | "none" | "ready">("checking");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    void import("./lib/wallet").then((w) => w.freighterAvailable()).then((ok) => setState(ok ? "ready" : "none"));
  }, []);
  if (wallet) return <Pill tone="sky" dot>Freighter {short(wallet, 4)}</Pill>;
  if (state === "none") return <span className="hidden text-xs text-slate-500 sm:inline">No wallet extension detected. 1-click Demo Mode is ready.</span>;
  if (state === "checking") return null;
  return (
    <span className="flex items-center gap-2">
      {err && <span className="text-xs text-rose-300">{err}</span>}
      <button
        type="button"
        className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700"
        onClick={() => {
          setErr(null);
          void import("./lib/wallet")
            .then((w) => w.connectFreighter())
            .then(setWallet)
            .catch((e: Error) => setErr(e.message));
        }}
      >
        Connect Wallet
      </button>
    </span>
  );
}

export default function App() {
  const [tab, setTab] = useState<Tab>("withdraw");
  const [wallet, setWallet] = useState<string | null>(null);
  const { health, demo } = useRelay();

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="text-lg font-bold tracking-tight">
              Memo<span className="text-emerald-400">Outbox</span>
            </span>
            <Pill tone="violet">Testnet · Protocol 30</Pill>
          </div>
          <div className="flex items-center gap-3">
            {health ? (
              health.mode === "readOnly" ? (
                <Pill tone="sky" dot>Relay online · read-only</Pill>
              ) : (
                <Pill tone="green" dot>Relay online{health.lastLedger ? ` · ledger ${health.lastLedger}` : ""}</Pill>
              )
            ) : (
              <Pill tone="amber" dot>Offline: local guard mode</Pill>
            )}
            <WalletButton wallet={wallet} setWallet={setWallet} />
          </div>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 px-4">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`border-b-2 px-3 py-2 text-sm font-medium transition ${tab === t.key ? "border-emerald-400 text-white" : "border-transparent text-slate-400 hover:text-slate-200"}`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-4">
        {tab === "withdraw" && (
          <p className="mb-4 text-sm text-slate-400">
            Smart accounts (<code className="font-mono text-slate-300">C…</code>) can't attach Classic memos. MemoOutbox escrows on Soroban and a relayer pays the exchange <em>with</em> your memo, after a local ClearShield check.
          </p>
        )}
        {tab === "withdraw" && <WithdrawTab demoCfg={demo} wallet={wallet} />}
        {tab === "shield" && <ClearShieldTab />}
        {tab === "proofs" && <ProofsTab />}
      </main>

      <footer className="mx-auto max-w-6xl px-4 pb-10 pt-4 text-xs text-slate-600">
        Stellar Hacks: Full Orbit · Testnet only · demo_smart_account is unaudited demo code · No secrets in this bundle.
      </footer>
    </div>
  );
}
