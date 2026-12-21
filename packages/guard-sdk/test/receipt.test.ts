import { describe, it, expect } from "vitest";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import {
  explainWithdrawal,
  encodeMuxed,
  scoreAssetRisk,
  detectAddressPoisoning,
  SAMPLE_CEX_DIRECTORY,
  type Sep29Result,
} from "../src/index.js";

const SMART_ACCOUNT = StrKey.encodeContract(Buffer.alloc(32, 0x11));
const CEX = SAMPLE_CEX_DIRECTORY[0]!.addresses[0]!;
const CIRCLE_USDC = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const REQUIRED: Sep29Result = { status: "required", treatAsRequired: true, reason: "SEP-29 set" };

describe("explainWithdrawal", () => {
  it("produces an OK receipt for a smart account -> CEX withdrawal with memo", () => {
    const { json, text } = explainWithdrawal({
      source: SMART_ACCOUNT,
      destination: CEX,
      asset: { code: "USDC", issuer: CIRCLE_USDC },
      amount: "125.50",
      memo: { type: "id", value: "18446744073709551615" },
      sep29: REQUIRED,
      assetRisk: scoreAssetRisk({ code: "USDC", issuer: CIRCLE_USDC }),
      poisoning: detectAddressPoisoning(CEX, [CEX]),
      deadlineLedger: 123_456,
    });

    expect(json.verdict).toBe("ok");
    expect(json.route).toBe("memo_outbox_relay");
    expect(json.destination).toMatchObject({ valid: true, kind: "account", exchange: "Binance (DEMO)" });
    expect(json.memo).toEqual({ type: "id", value: "18446744073709551615", valid: true });
    expect(json.blockers).toEqual([]);
    // JSON-serialisable (no bigint leaks)
    expect(() => JSON.stringify(json)).not.toThrow();
    expect(JSON.parse(JSON.stringify(json)).memo.value).toBe("18446744073709551615");

    expect(text).toContain("READY TO SIGN");
    expect(text).toContain("Memo    : ID 18446744073709551615");
    expect(text).toContain("[Binance (DEMO)]");
    expect(text).toContain("ledger 123456");
    expect(text).toMatch(/\[OK\]\s+route:/);
  });

  it("blocks when a required memo is missing", () => {
    const { json, text } = explainWithdrawal({
      source: SMART_ACCOUNT,
      destination: CEX,
      asset: { code: "XLM" },
      amount: "10",
      memo: { type: "none" },
      sep29: REQUIRED,
    });
    expect(json.verdict).toBe("block");
    expect(json.blockers.join(" ")).toMatch(/requires a memo/);
    expect(text).toContain("DO NOT SIGN");
    expect(text).toContain("[FAIL] memo_required");
  });

  it("blocks counterfeit assets, poisoned addresses and invalid memos", () => {
    const scam = Keypair.random().publicKey();
    const { json } = explainWithdrawal({
      source: SMART_ACCOUNT,
      destination: CEX,
      asset: { code: "USDC", issuer: scam },
      amount: "1",
      memo: { type: "text", value: "€".repeat(10) },
      assetRisk: scoreAssetRisk({ code: "USDC", issuer: scam }),
      poisoning: { poisoned: true, matches: [], reason: "Possible address poisoning." },
    });
    expect(json.verdict).toBe("block");
    const failed = json.checks.filter((c) => c.status === "fail").map((c) => c.id);
    expect(failed).toEqual(expect.arrayContaining(["memo_format", "asset_risk", "address_poisoning"]));
    expect(json.memo.valid).toBe(false);
  });

  it("asks for review when SEP-29 is unknown and recommends direct transfer for M... addresses", () => {
    const g = Keypair.random().publicKey();
    const unknown = explainWithdrawal({
      source: SMART_ACCOUNT,
      destination: g,
      asset: { code: "XLM" },
      amount: "5",
      memo: { type: "none" },
      sep29: { status: "unknown", treatAsRequired: true, reason: "Horizon lookup timed out" },
    });
    expect(unknown.json.verdict).toBe("review");

    const m = explainWithdrawal({
      source: SMART_ACCOUNT,
      destination: encodeMuxed(g, 99n),
      asset: { code: "XLM" },
      amount: "5",
      memo: { type: "none" },
    });
    expect(m.json.route).toBe("direct_transfer");
    expect(m.json.destination.muxedId).toBe("99");
    expect(m.json.verdict).toBe("ok");
  });

  it("blocks an invalid source address", () => {
    const { json } = explainWithdrawal({
      source: "CNOTAREALCONTRACT",
      destination: CEX,
      asset: { code: "XLM" },
      amount: "1",
      memo: { type: "id", value: "1" },
    });
    expect(json.verdict).toBe("block");
    expect(json.checks.find((c) => c.id === "source")?.status).toBe("fail");
  });

  it("rejects an invalid destination and amount", () => {
    const { json } = explainWithdrawal({
      source: SMART_ACCOUNT,
      destination: "GNOTREAL",
      asset: { code: "XLM" },
      amount: "0",
      memo: { type: "id", value: "1" },
    });
    expect(json.verdict).toBe("block");
    expect(json.destination.valid).toBe(false);
    expect(json.checks.find((c) => c.id === "amount")?.status).toBe("fail");
  });
});
