import { describe, it, expect } from "vitest";
import { stroopsToAmountString, MAX_CLASSIC_STROOPS } from "../src/amount.js";

describe("stroopsToAmountString", () => {
  it.each([
    [1n, "0.0000001"],
    [10n, "0.0000010"],
    [9_999_999n, "0.9999999"],
    [10_000_000n, "1.0000000"],
    [50_000_000n, "5.0000000"],
    [123_456_789n, "12.3456789"],
    [MAX_CLASSIC_STROOPS, "922337203685.4775807"],
  ])("%s -> %s", (input, out) => {
    expect(stroopsToAmountString(input)).toBe(out);
  });

  it("stays exact beyond 2^53 (no float rounding)", () => {
    expect(stroopsToAmountString(9_007_199_254_740_993n)).toBe("900719925.4740993");
  });

  it("rejects zero, negative, overflow and non-bigint", () => {
    expect(() => stroopsToAmountString(0n)).toThrow(RangeError);
    expect(() => stroopsToAmountString(-1n)).toThrow(RangeError);
    expect(() => stroopsToAmountString(MAX_CLASSIC_STROOPS + 1n)).toThrow(RangeError);
    expect(() => stroopsToAmountString(5 as unknown as bigint)).toThrow(TypeError);
  });
});
