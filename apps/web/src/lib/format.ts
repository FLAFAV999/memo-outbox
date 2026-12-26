/** Pure helpers (unit-tested in test/format.test.ts). No floats for amounts. */

export const short = (a: string, n = 6) => (a.length > n * 2 + 3 ? `${a.slice(0, n)}…${a.slice(-n)}` : a);

/** Exact decimal amount check: up to 7 fractional digits, > 0. Returns stroops or an error. */
export function parseAmount(s: string): { ok: true; stroops: bigint } | { ok: false; error: string } {
  const t = s.trim();
  const m = /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(t);
  if (!m) return { ok: false, error: "Use a decimal like 1 or 1.5 (max 7 decimals)" };
  const stroops = BigInt(m[1]!) * 10_000_000n + BigInt((m[2] ?? "").padEnd(7, "0"));
  if (stroops <= 0n) return { ok: false, error: "Amount must be greater than 0" };
  return { ok: true, stroops };
}

export function stroopsToXlm(stroops: bigint | string): string {
  const v = BigInt(stroops);
  const frac = (v % 10_000_000n).toString().padStart(7, "0");
  return `${v / 10_000_000n}.${frac}`;
}

/** 170000000n → "17", 12345678n → "1.2345678". Exact, trailing zeros trimmed. */
export const fmtXlm = (stroops: bigint | string) => stroopsToXlm(stroops).replace(/\.?0+$/, "");

export type MemoUiKind = "none" | "text" | "id" | "hash" | "return";

/** Map UI memo selection to explainWithdrawal / relay memo kinds. */
export const memoTypeLabel: Record<MemoUiKind, string> = {
  none: "None",
  text: "Text",
  id: "ID",
  hash: "Hash",
  return: "Return",
};

/** Split an address into matching prefix / differing middle / matching suffix vs a reference. */
export function diffAddress(target: string, reference: string, p = 4, s = 4) {
  const prefix = target.slice(0, p);
  const suffix = target.slice(-s);
  const middle = target.slice(p, target.length - s);
  const refMiddle = reference.slice(p, reference.length - s);
  const chars = [...middle].map((c, i) => ({ c, same: refMiddle[i] === c }));
  return { prefix, suffix, chars, prefixMatch: reference.startsWith(prefix), suffixMatch: reference.endsWith(suffix) };
}

/** Deterministic lookalike: same first 4 + last 4 chars, rotated middle. Checksum intentionally invalid. */
export function makeLookalike(addr: string): string {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const mid = [...addr.slice(4, -4)].map((c) => A[(A.indexOf(c) + 7) % 32] ?? c).join("");
  return addr.slice(0, 4) + mid + addr.slice(-4);
}

export function timeIt<T>(fn: () => T): { value: T; ms: number } {
  const t0 = performance.now();
  const value = fn();
  return { value, ms: performance.now() - t0 };
}

/** Durations for guard timings: sub-0.1 ms reads as "< 0.1 ms", never a misleading "0.00 ms". */
export const fmtMs = (ms: number) => (ms < 0.1 ? "< 0.1 ms" : ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms)} ms`);

/** Tidies guard-sdk reason text for display: "3.0 days" → "3 days", "1.0 days" → "1 day". */
export const cleanReason = (s: string) =>
  s.replace(/\b(\d+)\.0 days\b/g, (_m, n: string) => (n === "1" ? "1 day" : `${n} days`)).replace(/\b1 days\b/g, "1 day");

/** Human label for an explainWithdrawal() route code. */
export const routeLabel: Record<string, string> = {
  memo_outbox_relay: "MemoOutbox escrow → relayer pays with memo",
  direct_transfer: "Direct transfer (no memo needed)",
  classic_payment: "Classic payment with memo",
};
