import { useId, useState, type ReactNode } from "react";
import { Card, EmptyState, ExtLink, Mono, Skeleton, Spinner } from "./ui";
import { ArrowDownLeftIcon, ChevronDown, ClockIcon, SendIcon } from "./icons";
import { counterpartyName, dayLabel, groupByDay, timeLabel, type ActivityRow, type ActivityStatus } from "../lib/activity";
import { short } from "../lib/format";
import { useActivity, type ActivityState } from "../lib/useActivity";

/** Home card: the newest few withdrawals, wallet-style. */
export function RecentActivity({ refreshKey = 0, limit = 6, viewAllHref }: { refreshKey?: number; limit?: number; viewAllHref?: string }) {
  const { state, refreshing, refresh } = useActivity(refreshKey, limit);
  return (
    <Card
      title="Recent activity"
      subtitle={
        state.phase === "done" && state.total > limit
          ? `Newest ${limit} of ${state.total} withdrawals this relay has seen`
          : "Withdrawals this relay has seen, newest first, with on-chain status"
      }
      right={<RefreshListButton refreshing={refreshing} onClick={refresh} />}
    >
      <ActivityBody state={state}>{(rows) => <ActivityList rows={rows} />}</ActivityBody>
      {viewAllHref && state.phase === "done" && state.total > 0 && (
        <a href={viewAllHref} className="mt-3 inline-flex min-h-8 items-center text-xs font-medium text-emerald-300 transition-colors hover:text-emerald-200">
          View all activity <span aria-hidden="true">&nbsp;→</span>
        </a>
      )}
    </Card>
  );
}

export function RefreshListButton({ refreshing, onClick }: { refreshing: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={refreshing}
      className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-slate-400 ring-1 ring-inset ring-slate-800 transition-colors hover:bg-slate-800 hover:text-slate-100 disabled:cursor-default disabled:opacity-60"
    >
      {refreshing && <Spinner className="h-3 w-3" />} Refresh
    </button>
  );
}

/** Loading / offline / empty states shared by the Home card and the Activity screen. */
export function ActivityBody({ state, children }: { state: ActivityState; children: (rows: ActivityRow[]) => ReactNode }) {
  return (
    <div aria-live="polite" aria-busy={state.phase === "loading"}>
      {state.phase === "loading" && (
        <ul className="space-y-2">
          {Array.from({ length: 3 }, (_, i) => (
            <li key={i} className="flex items-center gap-3 py-1.5">
              <Skeleton className="h-10 w-10 rounded-xl" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-4 w-36" />
              </div>
              <Skeleton className="h-4 w-14" />
            </li>
          ))}
        </ul>
      )}
      {state.phase === "offline" && (
        <EmptyState title="Relay unreachable">
          Activity comes from the relay API ({state.message}). Start it with <code className="font-mono text-slate-400">npm run demo</code>. Proof transactions stay in the Proofs &amp; Why tab.
        </EmptyState>
      )}
      {state.phase === "done" && (state.rows.length === 0 ? <EmptyState title="No withdrawals yet">Send one and it will appear here.</EmptyState> : children(state.rows))}
    </div>
  );
}

/* Direction + tone per status. Money leaving the account reads as outgoing; a refund comes back. */
const LOOK: Record<ActivityStatus, { icon: ReactNode; tile: string; amount: string; sign: string; dot: string; note: string }> = {
  Fulfilled: { icon: <SendIcon className="h-[18px] w-[18px]" />, tile: "bg-rose-500/10 text-rose-300 ring-rose-500/20", amount: "text-slate-50", sign: "−", dot: "bg-emerald-400", note: "delivered with memo" },
  Refunded: { icon: <ArrowDownLeftIcon className="h-[18px] w-[18px]" />, tile: "bg-emerald-500/10 text-emerald-300 ring-emerald-500/20", amount: "text-emerald-300", sign: "+", dot: "bg-slate-400", note: "returned to sender" },
  Pending: { icon: <ClockIcon className="h-[18px] w-[18px]" />, tile: "bg-sky-500/10 text-sky-300 ring-sky-500/20", amount: "text-slate-300", sign: "", dot: "bg-sky-400", note: "in escrow" },
};

/** Transaction list. `grouped` adds Today / Yesterday / date headings (Activity screen). */
export function ActivityList({ rows, grouped = false, now }: { rows: ActivityRow[]; grouped?: boolean; now?: Date }) {
  if (!grouped) {
    return (
      <ul className="-mx-2">
        {rows.map((r) => (
          <TxRow key={r.id} row={r} now={now} />
        ))}
      </ul>
    );
  }
  return (
    <div className="space-y-5">
      {groupByDay(rows, now).map((g, i) => (
        <section key={`${g.day}-${i}`} aria-label={g.day}>
          <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">{g.day}</h4>
          <ul className="-mx-2">
            {g.rows.map((r) => (
              <TxRow key={r.id} row={r} timeOnly />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function TxRow({ row: r, timeOnly, now }: { row: ActivityRow; timeOnly?: boolean; now?: Date }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const look = LOOK[r.status];
  const name = counterpartyName(r.dest);
  const time = timeLabel(r.updatedAt);
  const when = timeOnly ? time : [dayLabel(r.updatedAt, now), time].filter(Boolean).join(" ");
  const meta = [when, `#${r.id}`, r.status === "Pending" ? `relay: ${r.relayStatus.replace(/_/g, " ")}` : null].filter(Boolean).join(" · ");
  const amount = r.amount !== null ? `${look.sign}${r.amount} ${r.asset ?? ""}`.trimEnd() : "—";

  return (
    <li className="rounded-xl transition-colors hover:bg-white/[0.025]">
      <div className="flex items-center gap-2 pr-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((o) => !o)}
          className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2 text-left"
        >
          <span aria-hidden="true" className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${look.tile}`}>
            {look.icon}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[11px] tabular-nums text-slate-500">{meta}</span>
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="truncate text-sm font-medium text-slate-100">{name ?? (r.dest ? short(r.dest, 4) : "Withdrawal")}</span>
              {name && r.dest && <code className="hidden shrink-0 font-mono text-[11px] text-slate-500 min-[400px]:inline">{short(r.dest, 4)}</code>}
            </span>
          </span>
          <span className="hidden w-44 shrink-0 truncate text-xs text-slate-400 md:block">{r.memo ?? "on-chain detail unavailable"}</span>
          <span className="shrink-0 text-right">
            <span className={`block font-mono text-sm font-semibold tabular-nums ${look.amount}`}>{amount}</span>
            <span className="mt-0.5 inline-flex items-center justify-end gap-1.5 text-[11px] text-slate-400">
              <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${look.dot}`} />
              {r.status}
            </span>
          </span>
          <ChevronDown className={`h-4 w-4 shrink-0 text-slate-500 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
          <span className="sr-only">{open ? "Hide details" : "Show details"}</span>
        </button>
        <span className="hidden w-24 shrink-0 justify-end lg:flex">
          <ExtLink href={r.link.href}>{r.link.label}</ExtLink>
        </span>
      </div>

      {(
        <div id={panelId} hidden={!open} className="mx-2 mb-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs">
          <dl className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
            <Detail label="Status">{`${r.status} · ${look.note}${r.status === "Pending" ? ` (relay: ${r.relayStatus.replace(/_/g, " ")})` : ""}`}</Detail>
            <Detail label="Memo">{r.memo ?? "on-chain detail unavailable"}</Detail>
            <Detail label="Destination">{r.dest ? <Mono value={r.dest} n={8} /> : "—"}</Detail>
            <Detail label="From">{r.sender ? <Mono value={r.sender} n={8} /> : "—"}</Detail>
            <Detail label="Relay updated">{r.updatedAt ? new Date(r.updatedAt).toLocaleString("en-US") : "—"}</Detail>
            {r.lastError && <Detail label="Last relay note">{r.lastError}</Detail>}
          </dl>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-slate-800 pt-2.5">
            {r.classicHref && <ExtLink href={r.classicHref}>payment tx</ExtLink>}
            {r.fulfillHref && <ExtLink href={r.fulfillHref}>mark_fulfilled tx</ExtLink>}
            <ExtLink href={r.contractHref}>contract</ExtLink>
          </div>
        </div>
      )}
    </li>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-slate-500">{label}</dt>
      <dd className="mt-0.5 break-words text-slate-200 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}
