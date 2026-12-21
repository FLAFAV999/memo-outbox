import { describe, it, expect } from "vitest";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import {
  scoreAssetRisk,
  findLookalike,
  detectAddressPoisoning,
  classifyClaimableSpam,
  DEFAULT_VERIFIED_ASSETS,
  type KnownAsset,
} from "../src/index.js";

const CIRCLE_USDC = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const SCAM_ISSUER = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 66)).publicKey();
const USDT0_ISSUER = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 77)).publicKey();
const VERIFIED: KnownAsset[] = [...DEFAULT_VERIFIED_ASSETS, { code: "USDT0", issuer: USDT0_ISSUER, network: "mainnet" }];

describe("default verified list", () => {
  it("contains only checksum-valid issuers", () => {
    for (const a of DEFAULT_VERIFIED_ASSETS) expect(StrKey.isValidEd25519PublicKey(a.issuer)).toBe(true);
  });
});

describe("scoreAssetRisk", () => {
  it("verified USDC is safe", () => {
    expect(scoreAssetRisk({ code: "USDC", issuer: CIRCLE_USDC })).toMatchObject({ score: 0, level: "safe" });
  });

  it("verified USDT0 (injected issuer) is safe", () => {
    expect(scoreAssetRisk({ code: "USDT0", issuer: USDT0_ISSUER, verifiedAssets: VERIFIED }).level).toBe("safe");
  });

  it("counterfeit USDC (same code, wrong issuer) is high risk", () => {
    const r = scoreAssetRisk({ code: "USDC", issuer: SCAM_ISSUER, tomlStatus: "missing", issuerAgeDays: 1 });
    expect(r.level).toBe("high");
    expect(r.score).toBe(100);
    expect(r.reasons.join(" ")).toMatch(/counterfeit/i);
  });

  it("counterfeit USDT0 is high risk even with a valid-looking toml", () => {
    const r = scoreAssetRisk({ code: "USDT0", issuer: SCAM_ISSUER, tomlStatus: "valid", verifiedAssets: VERIFIED });
    expect(r.level).toBe("high");
  });

  it("flags lookalike codes", () => {
    for (const [code, target] of [
      ["USDTO", "USDT0"], // letter O vs digit 0
      ["U5DC", "USDC"],
      ["USDc", "USDC"],
      ["USDE", "USDe"],
      ["USDCX", "USDC"],
      ["PYUSDD", "PYUSD"],
      ["EUR-C", "EURC"],
    ] as const) {
      expect(findLookalike(code), code).toBe(target);
      expect(scoreAssetRisk({ code, issuer: SCAM_ISSUER }).level, code).toBe("high");
    }
    expect(findLookalike("AQUA")).toBeUndefined();
    expect(findLookalike("USDC")).toBeUndefined(); // exact code handled separately
  });

  it("scores missing toml and young issuers for unrelated assets", () => {
    const fresh = scoreAssetRisk({ code: "FOO", issuer: SCAM_ISSUER, tomlStatus: "missing", issuerAgeDays: 2 });
    expect(fresh.score).toBe(45);
    expect(fresh.level).toBe("caution");
    const ok = scoreAssetRisk({ code: "FOO", issuer: SCAM_ISSUER, tomlStatus: "valid", tomlListsAsset: true, issuerAgeDays: 400 });
    expect(ok).toMatchObject({ score: 0, level: "safe" });
  });

  it("native XLM is safe", () => {
    expect(scoreAssetRisk({ code: "XLM", issuer: null }).level).toBe("safe");
  });
});

describe("detectAddressPoisoning", () => {
  const real = "GABCD" + "Q".repeat(47) + "WXYZ";
  const poison = "GABCD" + "R".repeat(47) + "WXYZ";
  const unrelated = Keypair.random().publicKey();

  it("flags same prefix/suffix with a different middle", () => {
    const r = detectAddressPoisoning(poison, [unrelated, real]);
    expect(r.poisoned).toBe(true);
    expect(r.matches).toEqual([{ address: real, prefix: "GABC", suffix: "WXYZ" }]);
  });

  it("does not flag the exact same address", () => {
    expect(detectAddressPoisoning(real, [real, unrelated]).poisoned).toBe(false);
  });

  it("does not flag unrelated addresses or empty history", () => {
    expect(detectAddressPoisoning(unrelated, [real]).poisoned).toBe(false);
    expect(detectAddressPoisoning(real, []).poisoned).toBe(false);
  });
});

describe("classifyClaimableSpam", () => {
  it("flags phishing lures", () => {
    const r = classifyClaimableSpam({
      assetCode: "AIRDROP",
      assetIssuer: SCAM_ISSUER,
      amount: "0.0000001",
      memo: "Claim your XLM staking reward at stellar-bonus.xyz",
    });
    expect(r.spam).toBe(true);
    expect(r.level).toBe("high");
    expect(r.reasons.join(" ")).toMatch(/URL/);
  });

  it("flags 'earn native' lures and impersonated assets", () => {
    expect(classifyClaimableSpam({ assetCode: "USDC", assetIssuer: SCAM_ISSUER, memo: "earn native yield" }).spam).toBe(true);
    expect(classifyClaimableSpam({ assetCode: "USDCREWARD", assetIssuer: SCAM_ISSUER }).spam).toBe(true);
  });

  it("does not flag a legitimate claimable balance", () => {
    const r = classifyClaimableSpam({ assetCode: "USDC", assetIssuer: CIRCLE_USDC, amount: "250", memo: "Invoice 2026-114" });
    expect(r).toMatchObject({ spam: false, level: "safe", score: 0 });
    expect(classifyClaimableSpam({ assetCode: "XLM", amount: "10" }).spam).toBe(false);
  });
});
