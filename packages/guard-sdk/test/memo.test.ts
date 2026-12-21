import { describe, it, expect } from "vitest";
import { validateMemo, utf8ByteLength, U64_MAX } from "../src/index.js";

describe("validateMemo: text", () => {
  it("accepts up to 28 UTF-8 bytes", () => {
    expect(validateMemo("text", "a".repeat(28))).toMatchObject({ ok: true, bytes: 28 });
    expect(validateMemo("text", "€".repeat(9))).toMatchObject({ ok: true, bytes: 27 });
    expect(validateMemo("text", "🚀".repeat(7))).toMatchObject({ ok: true, bytes: 28 });
  });

  it("rejects multibyte strings that are short in chars but > 28 bytes", () => {
    const euro = "€".repeat(10); // 10 chars, 30 bytes
    expect(euro.length).toBe(10);
    expect(utf8ByteLength(euro)).toBe(30);
    const r = validateMemo("text", euro);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/30 UTF-8 bytes/);

    expect(validateMemo("text", "🚀".repeat(8)).ok).toBe(false); // 32 bytes, .length 16
    expect(validateMemo("text", "👨‍👩‍👧‍👦👨‍👩‍👧‍👦").ok).toBe(false); // ZWJ family: 25 bytes each
    expect(validateMemo("text", "a".repeat(29)).ok).toBe(false);
  });

  it("rejects empty text and lone surrogates", () => {
    expect(validateMemo("text", "").ok).toBe(false);
    expect(validateMemo("text", "abc\uD800").ok).toBe(false);
    expect(validateMemo("text", 5 as unknown as string).ok).toBe(false);
  });
});

describe("validateMemo: id (u64 via bigint)", () => {
  it("accepts values near 2^64 - 1 without precision loss", () => {
    expect(validateMemo("id", "18446744073709551615")).toEqual({ ok: true, kind: "id", value: U64_MAX });
    expect(validateMemo("id", U64_MAX - 1n)).toEqual({ ok: true, kind: "id", value: U64_MAX - 1n });
    expect(validateMemo("id", "9007199254740993")).toEqual({ ok: true, kind: "id", value: 9007199254740993n }); // 2^53 + 1
    expect(validateMemo("id", 0)).toEqual({ ok: true, kind: "id", value: 0n });
  });

  it("rejects overflow, negative and malformed ids", () => {
    expect(validateMemo("id", "18446744073709551616").ok).toBe(false); // 2^64
    expect(validateMemo("id", U64_MAX + 1n).ok).toBe(false);
    expect(validateMemo("id", -1n).ok).toBe(false);
    expect(validateMemo("id", "-1").ok).toBe(false);
    expect(validateMemo("id", "1.5").ok).toBe(false);
    expect(validateMemo("id", "0x10").ok).toBe(false);
    expect(validateMemo("id", "").ok).toBe(false);
    expect(validateMemo("id", 2 ** 60).ok).toBe(false); // unsafe JS number
    expect(validateMemo("id", null).ok).toBe(false);
  });
});

describe("validateMemo: hash / return", () => {
  const hex = "ab".repeat(32);
  it("accepts exactly 32 bytes of hex (normalised to lowercase)", () => {
    expect(validateMemo("hash", hex.toUpperCase())).toEqual({ ok: true, kind: "hash", value: hex });
    expect(validateMemo("return", `0x${hex}`)).toEqual({ ok: true, kind: "return", value: hex });
  });
  it("rejects wrong length or non-hex", () => {
    expect(validateMemo("hash", "ab".repeat(31)).ok).toBe(false);
    expect(validateMemo("return", "zz".repeat(32)).ok).toBe(false);
  });
});

describe("validateMemo: none / unknown", () => {
  it("handles none and unknown kinds", () => {
    expect(validateMemo("none")).toEqual({ ok: true, kind: "none", value: null });
    expect(validateMemo("bogus" as never, "x").ok).toBe(false);
  });
});
