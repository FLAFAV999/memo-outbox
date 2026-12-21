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

export const fmtMs = (ms: number) => (ms < 1 ? `${ms.toFixed(2)} ms` : `${ms.toFixed(1)} ms`);
