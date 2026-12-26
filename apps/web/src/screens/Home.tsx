import type { ReactNode } from "react";
import { AccountHero } from "../components/Account";
import { RecentActivity } from "../components/RecentActivity";
import { Card, Pill } from "../components/ui";
import { ChevronRight, LockIcon, RelayIcon, SendIcon, ShieldIcon } from "../components/icons";
import type { DemoConfig, Health } from "../lib/relay";
import type { Balance } from "../lib/useBalance";

/**
 * Wallet home. Every value is read live (balance, relay health, demo config, activity)
 * or describes what the code does. No counters, no scores, no timers.
 */
export function Home({
  address,
  connected,
  balance,
  usdc,
  health,
  demo,
  activityTick,
}: {
  address: string;
  connected: boolean;
  balance: Balance;
  usdc?: Balance;
  health: Health | null;
  demo: DemoConfig | null;
  activityTick: number;
}) {
  return (
    <div className="space-y-4">
      <AccountHero address={address} connected={connected} balance={balance} usdc={usdc} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <RecentActivity refreshKey={activityTick} limit={4} viewAllHref="#/activity" />
        <Card title="Protection" subtitle="What runs before and after you sign">
          <ul className="-my-1 divide-y divide-slate-800/70">
            <Feature href="#/send" icon={<SendIcon className="h-4 w-4" />} title="Memo-safe sends from C…" status={<SendStatus demo={demo} health={health} />}>
              MemoOutbox escrows on Soroban; a relayer pays the exchange with your memo.
            </Feature>
            <Feature href="#/shield" icon={<ShieldIcon className="h-4 w-4" />} title="ClearShield pre-flight" status={<Pill tone="green">in your browser</Pill>}>
              Address, memo and live SEP-29 checks, impersonator scoring, poisoning and spam detection. Instant, no blind timer.
            </Feature>
            <Feature href="#/proofs" icon={<LockIcon className="h-4 w-4" />} title="Refund-safe escrow" status={<Pill tone="slate">no cancel()</Pill>}>
              Unpaid withdrawals become refundable by anyone after their deadline ledger.
            </Feature>
            <Feature href="#/activity" icon={<RelayIcon className="h-4 w-4" />} title="Relay" status={<RelayStatus health={health} />}>
              {health ? `Watching ${health.contractId.slice(0, 4)}…${health.contractId.slice(-4)} on ${health.network}.` : "Unreachable. The guard still runs locally."}
            </Feature>
          </ul>
        </Card>
      </div>
    </div>
  );
}

function Feature({ href, icon, title, status, children }: { href: string; icon: ReactNode; title: string; status: ReactNode; children: ReactNode }) {
  return (
    <li>
      <a href={href} className="group -mx-2 flex gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-slate-800/40">
        <span aria-hidden="true" className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-800/80 text-emerald-300 ring-1 ring-inset ring-slate-700">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-slate-100">
            {title} {status}
          </span>
          <span className="mt-0.5 block text-xs leading-relaxed text-slate-400">{children}</span>
        </span>
        <ChevronRight className="mt-2 h-4 w-4 text-slate-600 transition-colors group-hover:text-slate-300" />
      </a>
    </li>
  );
}

function SendStatus({ demo, health }: { demo: DemoConfig | null; health: Health | null }) {
  if (demo?.enabled) return <Pill tone="green" dot>{demo.usdcSacId ? "live · Testnet ≤ 2 XLM / USDC" : "live · Testnet ≤ 2 XLM"}</Pill>;
  if (!health) return <Pill tone="amber">relay offline</Pill>;
  return <Pill tone="slate">guard only</Pill>;
}

function RelayStatus({ health }: { health: Health | null }) {
  if (!health) return <Pill tone="amber" dot>offline</Pill>;
  if (health.mode === "readOnly") return <Pill tone="sky" dot>read-only</Pill>;
  return <Pill tone="green" dot>{health.lastLedger ? `ledger ${health.lastLedger}` : "online"}</Pill>;
}
