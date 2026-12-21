import { describe, it, expect } from "vitest";
import { Memo } from "@stellar/stellar-sdk";
import { toStellarMemo, preflightWithdrawal } from "../src/memo.js";
import { decodeWithdrawal, decodeTokenInfo } from "../src/decode.js";
import { DEST, withdrawal } from "./helpers.js";

const U64_MAX = (1n << 64n) - 1n;

describe("toStellarMemo", () => {
  it("Text", () => {
    const m = toStellarMemo({ kind: "Text", value: "deposit-42" });
    expect(m.type).toBe("text");
    expect(Buffer.from(m.value as Buffer).toString()).toBe("deposit-42");
  });

  it("Id with full u64 precision (2^64 - 1)", () => {
    const m = toStellarMemo({ kind: "Id", value: U64_MAX });
    expect(m.type).toBe("id");
    expect(m.value).toBe("18446744073709551615");
    // Survives XDR round-trip
    expect(Memo.fromXDRObject(m.toXDRObject()).value).toBe("18446744073709551615");
  });

  it("Hash and Return", () => {
    const bytes = new Uint8Array(32).fill(0xab);
    const h = toStellarMemo({ kind: "Hash", value: bytes });
    const r = toStellarMemo({ kind: "Return", value: bytes });
    expect(h.type).toBe("hash");
    expect(r.type).toBe("return");
    expect(Buffer.from(h.value as Buffer).toString("hex")).toBe("ab".repeat(32));
    expect(Buffer.from(r.value as Buffer).toString("hex")).toBe("ab".repeat(32));
  });

  it("None is not relayable", () => {
    expect(() => toStellarMemo({ kind: "None" })).toThrow();
  });
});

describe("preflightWithdrawal (guard-sdk)", () => {
  it("accepts a valid G destination with a valid memo", () => {
    expect(preflightWithdrawal(withdrawal())).toEqual({ ok: true });
  });

  it("rejects bad checksum / non-G destinations", () => {
    const badChecksum = DEST.slice(0, -1) + (DEST.endsWith("A") ? "B" : "A");
    const r = preflightWithdrawal(withdrawal({ destG: badChecksum }));
    expect(r.ok).toBe(false);
    const c = preflightWithdrawal(withdrawal({ destG: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC" }));
    expect(c.ok).toBe(false);
  });

  it("rejects invalid memos", () => {
    expect(preflightWithdrawal(withdrawal({ memo: { kind: "Text", value: "€".repeat(10) } })).ok).toBe(false);
    expect(preflightWithdrawal(withdrawal({ memo: { kind: "Text", value: "" } })).ok).toBe(false);
    expect(preflightWithdrawal(withdrawal({ memo: { kind: "None" } })).ok).toBe(false);
    expect(preflightWithdrawal(withdrawal({ memo: { kind: "Hash", value: new Uint8Array(31) } })).ok).toBe(false);
  });
});

describe("decodeWithdrawal (scValToNative shapes)", () => {
  it("decodes enums, Option and bytes", () => {
    const w = decodeWithdrawal({
      id: 3n,
      sender: "GSENDER",
      token: "CTOKEN",
      amount: 50_000_000n,
      dest_g: DEST,
      memo: ["Id", 987654321012345n],
      deadline_ledger: 1234,
      status: ["Fulfilled"],
      classic_tx_hash: Buffer.alloc(32, 1),
    });
    expect(w).toMatchObject({ id: 3n, amount: 50_000_000n, status: "Fulfilled", deadlineLedger: 1234, memo: { kind: "Id", value: 987654321012345n } });
    expect(w.classicTxHash).toBe("01".repeat(32));
    expect(decodeWithdrawal({ id: 1n, sender: "", token: "", amount: 1n, dest_g: DEST, memo: ["Text", "hi"], deadline_ledger: 1, status: ["Pending"], classic_tx_hash: null }).classicTxHash).toBeNull();
  });

  it("decodes token info with and without issuer", () => {
    expect(decodeTokenInfo({ asset_code: "XLM", asset_issuer: null })).toEqual({ assetCode: "XLM", assetIssuer: null });
    expect(decodeTokenInfo({ asset_code: "USDC", asset_issuer: "GISSUER" })).toEqual({ assetCode: "USDC", assetIssuer: "GISSUER" });
    expect(decodeTokenInfo(undefined)).toBeNull();
  });
});
