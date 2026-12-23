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
  if (state === "none") return <span className="hidden text-xs text-slate-500 md:inline">No wallet extension detected. 1-click Demo Mode is ready.</span>;
  if (state === "checking") return null;
  return (
    <span className="flex items-center gap-2">
      {err && <span className="text-xs text-rose-300">{err}</span>}
      <button
        type="button"
        className="inline-flex h-8 items-center rounded-lg bg-slate-800/80 px-3 text-xs font-semibold text-slate-100 ring-1 ring-inset ring-slate-700 transition-colors hover:bg-slate-700/80"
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
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only rounded-md bg-emerald-500 px-3 py-2 text-sm font-semibold text-slate-950 focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50">
        Skip to content
      </a>
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/90 backdrop-blur supports-[backdrop-filter]:bg-slate-950/75">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
          <div className="flex items-center gap-3">
            <h1 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-slate-50">
              <BrandMark />
              <span>
                Memo<span className="text-emerald-400">Outbox</span>
              </span>
            </h1>
            <Pill tone="slate">Testnet · Protocol 30</Pill>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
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
        <nav aria-label="Sections" className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 [scrollbar-width:none]">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              aria-current={tab === t.key ? "page" : undefined}
              className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors duration-150 ${tab === t.key ? "border-emerald-400 text-slate-50" : "border-transparent text-slate-400 hover:border-slate-700 hover:text-slate-200"}`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 focus:outline-none">
        {tab === "withdraw" && (
          <p className="mb-4 max-w-3xl text-sm leading-relaxed text-slate-400">
            Smart accounts (<code className="font-mono text-slate-300">C…</code>) can't attach Classic memos. MemoOutbox escrows on Soroban and a relayer pays the exchange <em>with</em> your memo, after a local ClearShield check.
          </p>
        )}
        {tab === "withdraw" && <WithdrawTab demoCfg={demo} wallet={wallet} />}
        {tab === "shield" && <ClearShieldTab />}
        {tab === "proofs" && <ProofsTab />}
      </main>

      <footer className="mx-auto w-full max-w-6xl border-t border-slate-800/70 px-4 pb-8 pt-4 text-xs text-slate-500">
        Stellar Hacks: Full Orbit · Testnet only · demo_smart_account is unaudited demo code · No secrets in this bundle.
      </footer>
    </div>
  );
}

/** Shield + check mark: the product is a pre-flight guard. Decorative next to the visible name. */
function BrandMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 text-emerald-400" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.3 7.5 9.5 4.4-1.2 7.5-4.9 7.5-9.5V6L12 3Z" />
      <path d="m8.75 12.25 2.25 2.25 4.25-4.5" />
    </svg>
  );
}
