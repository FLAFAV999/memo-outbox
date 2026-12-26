import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { PageHeader, Pill } from "./components/ui";
import { AccountCard, BalanceChip } from "./components/Account";
import { ActivityIcon, HomeIcon, ProofIcon, SendIcon, ShieldIcon } from "./components/icons";
import { ActivityScreen } from "./screens/Activity";
import { relay, type DemoConfig, type Health } from "./lib/relay";
import { short } from "./lib/format";
import { useTokenBalance, useXlmBalance } from "./lib/useBalance";
import { IDS } from "./config";
import { Home } from "./screens/Home";
import { WithdrawTab } from "./tabs/WithdrawTab";
import { ClearShieldTab } from "./tabs/ClearShieldTab";
import { ProofsTab } from "./tabs/ProofsTab";

type Route = "home" | "send" | "shield" | "activity" | "proofs";

/** Five top-level destinations (bottom bar on phones, sidebar on desktop). `short` labels fit a 375 px tab bar. */
const NAV: { key: Route; label: string; short: string; icon: (p: { className?: string }) => ReactNode }[] = [
  { key: "home", label: "Home", short: "Home", icon: HomeIcon },
  { key: "send", label: "Send", short: "Send", icon: SendIcon },
  { key: "shield", label: "ClearShield", short: "Shield", icon: ShieldIcon },
  { key: "activity", label: "Activity", short: "Activity", icon: ActivityIcon },
  { key: "proofs", label: "Proofs & Why", short: "Proofs", icon: ProofIcon },
];

export function parseRoute(hash: string): Route {
  const k = hash.replace(/^#\/?/, "");
  return NAV.some((n) => n.key === k) ? (k as Route) : "home";
}

/** Hash routes (#/send …): deep-linkable, back/forward work, no router dependency. */
function useRoute(): Route {
  const [route, setRoute] = useState<Route>("home");
  useEffect(() => {
    // Only "#/…" (or no hash) is a route; "#main" from the skip link must not navigate.
    const sync = () => {
      const h = window.location.hash;
      if (h === "" || h.startsWith("#/")) setRoute(parseRoute(h));
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  return route;
}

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
  if (state === "none") return <span className="hidden text-xs text-slate-500 xl:inline">No wallet extension detected. 1-click Demo Mode is ready.</span>;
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

function RelayPill({ health }: { health: Health | null }) {
  if (!health) return <Pill tone="amber" dot>Offline: local guard mode</Pill>;
  if (health.mode === "readOnly") return <Pill tone="sky" dot>Relay online · read-only</Pill>;
  return <Pill tone="green" dot>Relay online{health.lastLedger ? ` · ledger ${health.lastLedger}` : ""}</Pill>;
}

export default function App() {
  const route = useRoute();
  const [wallet, setWallet] = useState<string | null>(null);
  const { health, demo } = useRelay();
  const [activityTick, setActivityTick] = useState(0);
  const bumpActivity = useCallback(() => setActivityTick((n) => n + 1), []);

  const address = wallet ?? demo?.demoSender ?? IDS.demoSmartAccount;
  const balance = useXlmBalance(address, activityTick);
  const usdc = useTokenBalance(address, "USDC", activityTick);

  // Route change: start at the top and move focus to the new screen (not on first load).
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo({ top: 0, behavior: "instant" });
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [route]);

  return (
    <div className="min-h-dvh lg:pl-64">
      <a href="#main" className="sr-only rounded-md bg-emerald-500 px-3 py-2 text-sm font-semibold text-slate-950 focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50">
        Skip to content
      </a>

      {/* Sidebar (desktop) / bottom tab bar (phones). One nav landmark for both. */}
      <aside className="lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-64 lg:flex-col lg:border-r lg:border-slate-800 lg:bg-slate-950">
        <div className="hidden px-5 pb-4 pt-5 lg:block">
          <Brand />
          <div className="mt-3">
            <Pill tone="slate">Testnet · Protocol 30</Pill>
          </div>
        </div>
        <div className="hidden px-3 lg:block">
          <AccountCard address={address} connected={Boolean(wallet)} balance={balance} usdc={usdc} />
        </div>
        <nav
          aria-label="Wallet"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-800 bg-slate-950/95 pb-[env(safe-area-inset-bottom)] backdrop-blur supports-[backdrop-filter]:bg-slate-950/80 lg:static lg:mt-4 lg:border-0 lg:bg-transparent lg:px-3 lg:pb-0 lg:backdrop-blur-none"
        >
          <ul className="grid grid-cols-5 lg:flex lg:flex-col lg:gap-0.5">
            {NAV.map((n) => {
              const active = route === n.key;
              const Icon = n.icon;
              return (
                <li key={n.key}>
                  <a
                    href={`#/${n.key}`}
                    aria-current={active ? "page" : undefined}
                    className={`relative flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors duration-150 lg:h-10 lg:flex-row lg:justify-start lg:gap-3 lg:rounded-lg lg:px-3 lg:text-sm ${
                      active ? "text-slate-50 lg:bg-slate-800/70" : "text-slate-400 hover:text-slate-200 lg:hover:bg-slate-900"
                    }`}
                  >
                    {active && <span aria-hidden="true" className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-emerald-400 lg:inset-x-auto lg:inset-y-2 lg:left-0 lg:h-auto lg:w-0.5" />}
                    <Icon className={`h-5 w-5 ${active ? "text-emerald-400" : ""}`} />
                    <span className="lg:hidden">{n.short}</span>
                    <span className="hidden lg:inline">{n.label}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="mt-auto hidden space-y-2 px-5 pb-5 pt-4 text-[11px] leading-relaxed text-slate-500 lg:block">
          <RelayPill health={health} />
          <p>Reference client: holds no keys. demo_smart_account is unaudited demo code.</p>
        </div>
      </aside>

      {/* Top bar: brand on phones; status + wallet everywhere. */}
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/90 backdrop-blur supports-[backdrop-filter]:bg-slate-950/75">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 lg:px-8">
          <div className="lg:hidden">
            <Brand />
          </div>
          <div className="hidden text-sm text-slate-500 lg:block">{NAV.find((n) => n.key === route)?.label}</div>
          <div className="flex min-w-0 items-center gap-2">
            <span className="hidden sm:inline-flex lg:hidden">
              <Pill tone="slate">Testnet</Pill>
            </span>
            <span className="hidden sm:inline-flex lg:hidden xl:inline-flex">
              <RelayPill health={health} />
            </span>
            <span className="sm:hidden">
              <Pill tone={health ? "green" : "amber"} dot>
                {health ? "Relay" : "Offline"}
              </Pill>
            </span>
            <WalletButton wallet={wallet} setWallet={setWallet} />
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl px-4 pb-28 pt-6 focus:outline-none lg:px-8 lg:pb-12">
        {route === "home" && <Home address={address} connected={Boolean(wallet)} balance={balance} usdc={usdc} health={health} demo={demo} activityTick={activityTick} />}
        {route === "send" && (
          <>
            <PageHeader title="Send" right={<BalanceChip balance={balance} usdc={usdc} />}>
              Smart accounts (<code className="font-mono text-slate-300">C…</code>) can't attach Classic memos. MemoOutbox escrows on Soroban and a relayer pays the exchange <em>with</em> your memo, after a local ClearShield check.
            </PageHeader>
            <WithdrawTab demoCfg={demo} wallet={wallet} onActivity={bumpActivity} balances={{ XLM: balance, USDC: usdc }} />
          </>
        )}
        {route === "shield" && (
          <>
            <PageHeader title="ClearShield">Spam inbox, asset impersonator checker and address-poisoning detection.</PageHeader>
            <ClearShieldTab />
          </>
        )}
        {route === "activity" && (
          <>
            <PageHeader title="Activity">Your account card and every withdrawal the relay has seen, with live on-chain status and Stellar Expert links.</PageHeader>
            <ActivityScreen address={address} connected={Boolean(wallet)} balance={balance} usdc={usdc} refreshKey={activityTick} />
          </>
        )}
        {route === "proofs" && (
          <>
            <PageHeader title="Proofs & Why">Verified Testnet transactions and the honest trust model.</PageHeader>
            <ProofsTab />
          </>
        )}

        <footer className="mt-10 border-t border-slate-800/70 pt-4 text-xs text-slate-500">
          Stellar Hacks: Full Orbit · Testnet only · demo_smart_account is unaudited demo code · No secrets in this bundle.
        </footer>
      </main>
    </div>
  );
}

function Brand() {
  return (
    <h1 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-slate-50">
      <BrandMark />
      <span>
        Memo<span className="text-emerald-400">Outbox</span>
      </span>
    </h1>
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
