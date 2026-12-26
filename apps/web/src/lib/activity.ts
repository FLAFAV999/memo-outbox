/** Pure mapping from relay records to wallet-style history rows (unit-tested). */
import { IDS, expertContract, expertTx } from "../config";
import { fmtXlm } from "./format";
import type { OnChainWithdrawal, RelayRecord, WithdrawalView } from "./relay";

export type ActivityStatus = "Fulfilled" | "Refunded" | "Pending";
export type ActivityFilter = "all" | ActivityStatus;

export interface ActivityRow {
  id: string;
  status: ActivityStatus;
  /** Relay's own step (e.g. "classic_signed"), shown as a hint while Pending. */
  relayStatus: string;
  /** Human amount (7 decimals trimmed) in `asset` units. */
  amount: string | null;
  amountStroops: string | null;
  /** Asset code of the escrowed token (XLM, USDC, or a short contract id). */
  asset: string | null;
  memo: string | null;
  dest: string | null;
  sender: string | null;
  /** When the relay last updated this record (ISO). Not the on-chain ledger time. */
  updatedAt: string;
  lastError: string | null;
  link: { href: string; label: string };
  classicHref: string | null;
  fulfillHref: string | null;
  contractHref: string;
}

/** Newest first (ids are u64 counters), capped at n. */
export function newestRecords(records: RelayRecord[], n: number): RelayRecord[] {
  return [...records].sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : BigInt(b.id) < BigInt(a.id) ? -1 : 0)).slice(0, n);
}

export function memoSummary(memo: OnChainWithdrawal["memo"]): string {
  const v = memo.value ?? "";
  switch (memo.kind) {
    case "None":
      return "no memo";
    case "Text":
      return `“${v.length > 20 ? `${v.slice(0, 19)}…` : v}”`;
    case "Id":
      return `ID ${v}`;
    default:
      return `${memo.kind.toUpperCase()} ${v.length > 12 ? `${v.slice(0, 6)}…${v.slice(-4)}` : v}`;
  }
}

export function toActivityRow(rec: RelayRecord, view: WithdrawalView | null): ActivityRow {
  const oc = view?.onChain ?? null;
  const status: ActivityStatus = oc?.status ?? (rec.status === "fulfilled" ? "Fulfilled" : rec.status === "refunded" ? "Refunded" : "Pending");
  const classic = oc?.classicTxHash ?? view?.relay?.classicTxHash ?? rec.classicTxHash;
  const fulfill = view?.relay?.fulfillTxHash ?? rec.fulfillTxHash;
  const contractHref = view?.links.contract ?? expertContract(IDS.memoOutbox);
  const classicHref = status === "Fulfilled" && classic ? expertTx(classic) : null;
  return {
    id: rec.id,
    status,
    relayStatus: rec.status,
    amount: oc ? fmtXlm(oc.amount) : null,
    amountStroops: oc?.amount ?? null,
    asset: oc ? assetCode(oc.token) : null,
    memo: oc ? memoSummary(oc.memo) : null,
    dest: oc?.destG ?? null,
    sender: oc?.sender ?? null,
    updatedAt: view?.relay?.updatedAt ?? rec.updatedAt,
    lastError: view?.relay?.lastError ?? rec.lastError,
    link: classicHref ? { href: classicHref, label: "payment tx" } : { href: contractHref, label: "contract" },
    classicHref,
    fulfillHref: fulfill ? expertTx(fulfill) : null,
    contractHref,
  };
}

/** Asset code for a token SAC registered in memo_outbox. Both demo assets use 7 decimals. */
export function assetCode(token: string): string {
  if (token === IDS.xlmSac) return "XLM";
  if (token === IDS.usdcSac) return "USDC";
  return `${token.slice(0, 4)}…${token.slice(-4)}`;
}

/** A friendly name for known Testnet counterparties; null means "show the address". */
export const counterpartyName = (dest: string | null) => (dest === IDS.cexDest ? "Simulated CEX" : null);

export const filterRows = (rows: ActivityRow[], f: ActivityFilter) => (f === "all" ? rows : rows.filter((r) => r.status === f));

export function countByStatus(rows: ActivityRow[]): Record<ActivityFilter, number> {
  const c: Record<ActivityFilter, number> = { all: rows.length, Fulfilled: 0, Pending: 0, Refunded: 0 };
  for (const r of rows) c[r.status] += 1;
  return c;
}

/** Sum of on-chain amounts (base units) for one status, per asset, over the loaded rows only. Never mixes assets. */
export function sumByAsset(rows: ActivityRow[], status: ActivityStatus): { asset: string; stroops: bigint }[] {
  const m = new Map<string, bigint>();
  for (const r of rows) if (r.status === status && r.amountStroops && r.asset) m.set(r.asset, (m.get(r.asset) ?? 0n) + BigInt(r.amountStroops));
  return [...m].map(([asset, stroops]) => ({ asset, stroops }));
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** "Today", "Yesterday" or "Dec 20, 2026" in local time. Empty for an unparsable date. */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (dayKey(d) === dayKey(now)) return "Today";
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (dayKey(d) === dayKey(y)) return "Yesterday";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** "14:30" in local time. */
export function timeLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

/** Groups rows (already newest first) under day headings, keeping order. */
export function groupByDay(rows: ActivityRow[], now: Date = new Date()): { day: string; rows: ActivityRow[] }[] {
  const out: { day: string; rows: ActivityRow[] }[] = [];
  for (const r of rows) {
    const day = dayLabel(r.updatedAt, now) || "Unknown date";
    const last = out[out.length - 1];
    if (last && last.day === day) last.rows.push(r);
    else out.push({ day, rows: [r] });
  }
  return out;
}
