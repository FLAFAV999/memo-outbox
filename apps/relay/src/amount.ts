/** Exact stroop <-> decimal conversion. No floating point anywhere. */

export const STROOPS_PER_UNIT = 10_000_000n;
/** Classic amounts are Int64 stroops. */
export const MAX_CLASSIC_STROOPS = (1n << 63n) - 1n;

/** 1n -> "0.0000001", 10000000n -> "1.0000000", 123456789n -> "12.3456789". */
export function stroopsToAmountString(amount: bigint): string {
  if (typeof amount !== "bigint") throw new TypeError("amount must be a bigint");
  if (amount <= 0n) throw new RangeError("amount must be > 0 stroops");
  if (amount > MAX_CLASSIC_STROOPS) throw new RangeError("amount exceeds Classic Int64 stroop limit");
  const whole = amount / STROOPS_PER_UNIT;
  const frac = (amount % STROOPS_PER_UNIT).toString().padStart(7, "0");
  return `${whole}.${frac}`;
}
