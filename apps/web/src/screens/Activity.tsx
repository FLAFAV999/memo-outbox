import { useState } from "react";
import { BalanceCard } from "../components/Account";
import { ActivityBody, ActivityList, RefreshListButton } from "../components/RecentActivity";
import { EmptyState } from "../components/ui";
import { countByStatus, filterRows, sumByAsset, type ActivityFilter, type ActivityRow } from "../lib/activity";
import { fmtXlm } from "../lib/format";
import { useActivity } from "../lib/useActivity";
import type { Balance } from "../lib/useBalance";

const FILTERS: { key: ActivityFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "Fulfilled", label: "Sent" },
  { key: "Pending", label: "Pending" },
  { key: "Refunded", label: "Refunded" },
];

/**
 * Activity: a banking-app layout.
 *  phone   → card, then the transaction list as a rounded "sheet"
 *  tablet  → card + summary side by side, list below
 *  desktop → card and summary in a sticky left column, list on the right
 */
export function ActivityScreen({ address, connected, balance, usdc, refreshKey }: { address: string; connected: boolean; balance: Balance; usdc?: Balance; refreshKey: number }) {
  const { state, refreshing, refresh } = useActivity(refreshKey, 25);
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const rows = state.phase === "done" ? state.rows : [];

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:items-start xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <div className="grid gap-4 md:grid-cols-2 lg:sticky lg:top-20 lg:grid-cols-1">
        <BalanceCard address={address} connected={connected} balance={balance} usdc={usdc} />
        <Summary rows={rows} total={state.phase === "done" ? state.total : null} />
      </div>

      <section aria-labelledby="tx-list-title" className="rounded-3xl border border-slate-800 bg-slate-900/50 px-4 pb-4 pt-3 sm:px-5 sm:pb-5">
        <span aria-hidden="true" className="mx-auto mb-3 block h-1 w-10 rounded-full bg-slate-700 lg:hidden" />
        <header className="flex items-center justify-between gap-3 lg:pt-2">
          <div className="min-w-0">
            <h3 id="tx-list-title" className="text-base font-semibold tracking-tight text-slate-50">
              Transaction list
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">Withdrawals this relay has seen, with on-chain status. Tap a row for details.</p>
          </div>
          <RefreshListButton refreshing={refreshing} onClick={refresh} />
        </header>

        <FilterBar value={filter} onChange={setFilter} counts={state.phase === "done" ? countByStatus(rows) : null} />

        <ActivityBody state={state}>
          {(all) => {
            const shown = filterRows(all, filter);
            return shown.length === 0 ? (
              <EmptyState title={`No ${FILTERS.find((f) => f.key === filter)?.label.toLowerCase()} withdrawals`}>Nothing with this status among the newest {all.length}.</EmptyState>
            ) : (
              <ActivityList rows={shown} grouped />
            );
          }}
        </ActivityBody>
      </section>
    </div>
  );
}

function FilterBar({ value, onChange, counts }: { value: ActivityFilter; onChange: (f: ActivityFilter) => void; counts: Record<ActivityFilter, number> | null }) {
  return (
    <div role="group" aria-label="Filter by status" className="-mx-1 my-4 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
      {FILTERS.map((f) => {
        const active = value === f.key;
        return (
          <button
            key={f.key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(f.key)}
            className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-medium transition-colors duration-150 ${
              active ? "bg-emerald-500 text-slate-950" : "text-slate-300 hover:bg-white/[0.05] hover:text-slate-50"
            }`}
          >
            {f.label}
            {counts && <span className={`text-xs tabular-nums ${active ? "text-slate-950/70" : "text-slate-500"}`}>{counts[f.key]}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Totals computed locally from the loaded rows only; says so. */
function Summary({ rows, total }: { rows: ActivityRow[]; total: number | null }) {
  const c = countByStatus(rows);
  const totals = sumByAsset(rows, "Fulfilled");
  const stats = [
    { label: "Sent", value: c.Fulfilled, dot: "bg-emerald-400" },
    { label: "Pending", value: c.Pending, dot: "bg-sky-400" },
    { label: "Refunded", value: c.Refunded, dot: "bg-slate-400" },
  ];
  return (
    <section aria-label="Activity summary" className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
      <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">Delivered with memo</div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        {total === null || totals.length === 0 ? (
          <span className="font-mono text-2xl font-semibold text-slate-50">{total === null ? "—" : "0"}</span>
        ) : (
          totals.map((t) => (
            <span key={t.asset} className="font-mono text-2xl font-semibold tabular-nums text-slate-50">
              {`${fmtXlm(t.stroops)} `}
              <span className="font-sans text-sm font-medium text-slate-400">{t.asset}</span>
            </span>
          ))
        )}
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-2">
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl bg-slate-950/50 px-3 py-2">
            <dt className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
              {s.label}
            </dt>
            <dd className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-slate-100">{total === null ? "—" : s.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-auto pt-3 text-[11px] leading-relaxed text-slate-500">
        {total === null ? "Waiting for the relay." : `Computed from the ${rows.length} newest of ${total} withdrawals this relay has seen (all senders).`}
      </p>
    </section>
  );
}
