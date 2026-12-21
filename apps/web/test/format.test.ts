import { describe, it, expect } from "vitest";
import { detectAddressPoisoning, explainWithdrawal, encodeMuxed } from "@memo-outbox/guard-sdk";
import { parseAmount, stroopsToXlm, makeLookalike, diffAddress, short, fmtMs, cleanReason, routeLabel } from "../src/lib/format";
import { IDS, PROOF_TXS } from "../src/config";

describe("amount helpers (no floats)", () => {
  it("parses exact decimals and rejects bad input", () => {
    expect(parseAmount("1")).toEqual({ ok: true, stroops: 10_000_000n });
    expect(parseAmount("0.0000001")).toEqual({ ok: true, stroops: 1n });
    expect(parseAmount("12.3456789")).toEqual({ ok: true, stroops: 123_456_789n });
    for (const bad of ["0", "-1", "1.00000001", "1e3", "", "abc"]) expect(parseAmount(bad).ok, bad).toBe(false);
    expect(stroopsToXlm("50000000")).toBe("5.0000000");
  });
});

describe("poisoning demo helpers", () => {
  it("lookalike keeps first/last 4 chars, differs in the middle, and is flagged", () => {
    const fake = makeLookalike(IDS.cexDest);
    expect(fake).not.toBe(IDS.cexDest);
    expect(fake.slice(0, 4)).toBe(IDS.cexDest.slice(0, 4));
    expect(fake.slice(-4)).toBe(IDS.cexDest.slice(-4));
    expect(detectAddressPoisoning(fake, [IDS.cexDest]).poisoned).toBe(true);
    const d = diffAddress(fake, IDS.cexDest);
    expect(d.prefixMatch && d.suffixMatch).toBe(true);
    expect(d.chars.some((c) => !c.same)).toBe(true);
    expect(short(IDS.cexDest, 4)).toBe("GBVJ…BXHX");
  });
});

describe("demo scenarios via guard-sdk", () => {
  const required = { status: "required" as const, treatAsRequired: true, reason: "SEP-29" };
  it("Demo 1: C… -> memo-required G with memo routes through MemoOutbox and is OK", () => {
    const r = explainWithdrawal({ source: IDS.demoSmartAccount, destination: IDS.cexDest, asset: { code: "XLM" }, amount: "1", memo: { type: "id", value: "987654321012345" }, sep29: required }).json;
    expect(r).toMatchObject({ verdict: "ok", route: "memo_outbox_relay" });
  });
  it("Demo 2: missing memo on SEP-29 destination is blocked", () => {
    const r = explainWithdrawal({ source: IDS.demoSmartAccount, destination: IDS.cexDest, asset: { code: "XLM" }, amount: "1", memo: { type: "none" }, sep29: required }).json;
    expect(r.verdict).toBe("block");
  });
  it("Demo 3: M… destination needs no relay", () => {
    const r = explainWithdrawal({ source: IDS.demoSmartAccount, destination: encodeMuxed(IDS.cexDest, 987654321012345n), asset: { code: "XLM" }, amount: "1", memo: { type: "none" } }).json;
    expect(r).toMatchObject({ verdict: "ok", route: "direct_transfer" });
  });
});

describe("config", () => {
  it("proof hashes are 64-hex and unique; no secret-looking strings", () => {
    const hashes = PROOF_TXS.map((t) => t.hash);
    expect(new Set(hashes).size).toBe(hashes.length);
    for (const h of hashes) expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify({ IDS, PROOF_TXS })).not.toMatch(/\bS[A-Z2-7]{55}\b/);
  });
});

describe("display formatting", () => {
  it("fmtMs never shows 0.00 ms", () => {
    expect(fmtMs(0)).toBe("< 0.1 ms");
    expect(fmtMs(0.04)).toBe("< 0.1 ms");
    expect(fmtMs(0.26)).toBe("0.3 ms");
    expect(fmtMs(3.14)).toBe("3.1 ms");
    expect(fmtMs(42.6)).toBe("43 ms");
  });
  it("cleanReason drops .0 on whole days and singularises 1 day", () => {
    expect(cleanReason("Issuer account is very young (3.0 days).")).toBe("Issuer account is very young (3 days).");
    expect(cleanReason("Issuer account is very young (1.0 days).")).toBe("Issuer account is very young (1 day).");
    expect(cleanReason("Issuer account is very young (2.5 days).")).toBe("Issuer account is very young (2.5 days).");
  });
  it("routeLabel covers every receipt route", () => {
    for (const r of ["memo_outbox_relay", "direct_transfer", "classic_payment"]) expect(routeLabel[r]).toBeTruthy();
  });
});
