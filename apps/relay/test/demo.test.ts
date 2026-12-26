import { describe, it, expect, beforeEach, afterAll } from "vitest";
import type { AddressInfo } from "node:net";
import { Networks } from "@stellar/stellar-sdk";
import { DemoService, parseXlmToStroops, toOnChainMemo, DEMO_MAX_STROOPS } from "../src/demo.js";
import type { CreateWithdrawalRequest, WithdrawalSubmitterPort } from "../src/submitter.js";
import { startHttp } from "../src/http.js";
import { MemoryStateStore } from "../src/state.js";
import { loadDemoConfig, loadConfig } from "../src/config.js";
import { DEST } from "./helpers.js";

const SA = "CCZRZDPEUNMEVYSZMLG2EKGSTMM5H6UAVZQY56IYPU2TEFWMFXVB53MP";

class FakeSubmitter implements WithdrawalSubmitterPort {
  readonly senderAddress = SA;
  readonly senderKind = "smart_account_C" as const;
  calls: CreateWithdrawalRequest[] = [];
  async latestLedger() {
    return 1000;
  }
  async create(req: CreateWithdrawalRequest) {
    this.calls.push(req);
    return { withdrawalId: BigInt(this.calls.length + 10), txHash: "ab".repeat(32) };
  }
}

const body = (over: Record<string, unknown> = {}) => ({ dest: DEST, memoKind: "text", memoValue: "smart-acct-demo", ...over });

describe("parseXlmToStroops / toOnChainMemo", () => {
  it("parses exact decimals", () => {
    expect(parseXlmToStroops("1")).toBe(10_000_000n);
    expect(parseXlmToStroops("2.0000000")).toBe(DEMO_MAX_STROOPS);
    expect(parseXlmToStroops("0.0000001")).toBe(1n);
    expect(() => parseXlmToStroops("1.00000001")).toThrow();
    expect(() => parseXlmToStroops("-1")).toThrow();
    expect(() => parseXlmToStroops("1e3")).toThrow();
  });
  it("maps memo kinds and rejects None", () => {
    expect(toOnChainMemo("id", "18446744073709551615")).toEqual({ memo: { kind: "Id", value: (1n << 64n) - 1n } });
    expect(toOnChainMemo("none", "")).toHaveProperty("error");
    expect(toOnChainMemo("text", "€".repeat(10))).toHaveProperty("error");
  });
});

describe("DemoService guard rails", () => {
  let sub: FakeSubmitter;
  let t: number;
  const make = (over: Partial<ConstructorParameters<typeof DemoService>[0]> = {}) =>
    new DemoService({
      enabled: true,
      networkPassphrase: Networks.TESTNET,
      submitter: sub,
      cooldownMs: 15_000,
      now: () => t,
      links: (h) => `https://stellar.expert/explorer/testnet/tx/${h}`,
      ...over,
    });
  beforeEach(() => {
    sub = new FakeSubmitter();
    t = 1_000_000;
  });

  it("is disabled unless explicitly enabled", async () => {
    const r = await make({ enabled: false }).withdraw(body());
    expect(r.status).toBe(403);
    expect(sub.calls).toHaveLength(0);
  });

  it("refuses non-Testnet networks even when enabled", async () => {
    for (const p of [Networks.PUBLIC, Networks.FUTURENET, "Some Custom Net"]) {
      const d = make({ networkPassphrase: p });
      expect(d.state()).toEqual({ enabled: false, reason: "demo trigger is Testnet-only" });
      expect((await d.withdraw(body())).status).toBe(403);
    }
    expect(sub.calls).toHaveLength(0);
  });

  it("rejects amounts above 2 XLM (and zero / malformed)", async () => {
    const d = make();
    for (const a of ["2.0000001", "3", "1000", "0", "abc", "1.5e1"]) {
      const r = await d.withdraw(body({ amountXlm: a }));
      expect(r.status, a).toBe(400);
    }
    expect(sub.calls).toHaveLength(0);
  });

  it("defaults to 1 XLM, allows exactly 2 XLM, uses currentLedger + 60", async () => {
    const d = make();
    const r = await d.withdraw(body());
    expect(r.status).toBe(200);
    expect(sub.calls[0]).toMatchObject({ amount: 10_000_000n, deadlineLedger: 1060, dest: DEST });
    expect(r.body).toMatchObject({ withdrawalId: "11", senderKind: "smart_account_C", senderAddress: SA, deadlineLedger: 1060 });
    t += 15_000;
    expect((await d.withdraw(body({ amountXlm: "2" }))).status).toBe(200);
    expect(sub.calls[1]!.amount).toBe(20_000_000n);
  });

  it("enforces the cooldown between accepted requests", async () => {
    const d = make();
    expect((await d.withdraw(body())).status).toBe(200);
    t += 5_000;
    const blocked = await d.withdraw(body());
    expect(blocked.status).toBe(429);
    expect(blocked.body.retryAfterSec).toBe(10);
    t += 10_000;
    expect((await d.withdraw(body())).status).toBe(200);
    expect(sub.calls).toHaveLength(2);
  });

  it("invalid requests do not consume the cooldown", async () => {
    const d = make();
    expect((await d.withdraw(body({ amountXlm: "5" }))).status).toBe(400);
    expect((await d.withdraw(body())).status).toBe(200);
  });

  it("validates destination and memo with guard-sdk before submitting", async () => {
    const d = make();
    const bad = DEST.slice(0, -1) + (DEST.endsWith("A") ? "B" : "A");
    expect((await d.withdraw(body({ dest: bad }))).status).toBe(400);
    expect((await d.withdraw(body({ dest: SA }))).status).toBe(400); // C... not relayable
    expect((await d.withdraw(body({ memoKind: "none" }))).status).toBe(400);
    expect((await d.withdraw(body({ memoKind: "text", memoValue: "🚀".repeat(8) }))).status).toBe(400);
    expect((await d.withdraw(body({ memoKind: "id", memoValue: "-5" }))).status).toBe(400);
    expect(sub.calls).toHaveLength(0);
  });

  it("USDC uses its own SAC with the same 2-unit cap; XLM keeps the default token", async () => {
    const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
    const d = make({ tokens: { USDC: USDC_SAC } });
    expect((await d.withdraw(body({ asset: "USDC", amountXlm: "2.0000001" }))).status).toBe(400);
    const r = await d.withdraw(body({ asset: "USDC", amountXlm: "2" }));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ asset: "USDC", amountStroops: "20000000" });
    expect(sub.calls[0]).toMatchObject({ token: USDC_SAC, amount: 20_000_000n });
    t += 15_000;
    expect((await d.withdraw(body())).body).toMatchObject({ asset: "XLM" });
    expect(sub.calls[1]!.token).toBeUndefined();
  });

  it("rejects unknown or unconfigured assets before the cooldown or the network", async () => {
    const d = make();
    for (const asset of ["USDC", "BTC", "usdc", 5, ""]) expect((await d.withdraw(body({ asset }))).status, String(asset)).toBe(400);
    expect(sub.calls).toHaveLength(0);
    expect((await d.withdraw(body())).status).toBe(200);
  });
});

describe("loadDemoConfig", () => {
  const base = loadConfig({ MEMO_OUTBOX_CONTRACT_ID: "CDH3SMZRIUPR47BKLOIAMC65YYSMP72QH2AADE3MHB457XUQL4XUCLD3" });
  const env = { XLM_SAC_ID: "C1", DEMO_SMART_ACCOUNT_ID: "C2", DEMO_CEX_DEST: "G1" };
  it("is disabled by default", () => {
    expect(loadDemoConfig(base, env).enabled).toBe(false);
  });
  it("is enabled only with ENABLE_DEMO_TRIGGER=true on Testnet", () => {
    expect(loadDemoConfig(base, { ...env, ENABLE_DEMO_TRIGGER: "true" }).enabled).toBe(true);
    expect(loadDemoConfig(base, { ...env, ENABLE_DEMO_TRIGGER: "1" }).enabled).toBe(false);
    expect(loadDemoConfig({ ...base, networkPassphrase: Networks.PUBLIC }, { ...env, ENABLE_DEMO_TRIGGER: "true" }).enabled).toBe(false);
  });
  it("offers Testnet USDC only via USDC_SAC_ID or the default Testnet contract", () => {
    expect(loadDemoConfig(base, env).usdcTokenId).toBe("CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA");
    expect(loadDemoConfig(base, { ...env, USDC_SAC_ID: "C9" }).usdcTokenId).toBe("C9");
    const other = loadConfig({ MEMO_OUTBOX_CONTRACT_ID: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC" });
    expect(loadDemoConfig(other, env).usdcTokenId).toBeNull();
  });
});

describe("HTTP demo routes", () => {
  const sub = new FakeSubmitter();
  const common = {
    network: "testnet",
    contractId: "CDH3SMZRIUPR47BKLOIAMC65YYSMP72QH2AADE3MHB457XUQL4XUCLD3",
    relayerPublicKey: "GRELAYER",
    safetyLedgers: 6,
    expertBase: "https://stellar.expert/explorer/testnet",
    chain: { getWithdrawal: async () => null },
    relayer: { process: async () => ({ action: "not_found" as const }) },
    store: new MemoryStateStore(),
    lastLedger: () => 1,
    demoInfo: { contractId: "CX", xlmSacId: "CSAC", demoSmartAccountId: SA, demoCexDest: DEST, minDeadlineLedgers: 12, recommendedMarginLedgers: 3 },
  };
  const off = startHttp(common, 0);
  const on = startHttp(
    { ...common, demo: new DemoService({ enabled: true, networkPassphrase: Networks.TESTNET, submitter: sub, cooldownMs: 15_000, links: (h) => h }) },
    0,
  );
  const url = (s: typeof off, p: string) => `http://127.0.0.1:${(s.address() as AddressInfo).port}${p}`;
  afterAll(() => {
    off.close();
    on.close();
  });

  it("POST /demo/withdraw is 403 when the demo is not configured", async () => {
    const r = await fetch(url(off, "/demo/withdraw"), { method: "POST", body: JSON.stringify(body()) });
    expect(r.status).toBe(403);
    const cfg = await (await fetch(url(off, "/demo/config"))).json();
    expect(cfg).toMatchObject({ enabled: false, demoSmartAccountId: SA, minDeadlineLedgers: 12, recommendedMarginLedgers: 3, demoSender: null });
  });

  it("GET /demo/config exposes public info only; POST works then hits cooldown", async () => {
    const cfg = await (await fetch(url(on, "/demo/config"))).json();
    expect(cfg).toMatchObject({ enabled: true, demoSender: SA, demoSenderKind: "smart_account_C", xlmSacId: "CSAC" });
    expect(JSON.stringify(cfg)).not.toMatch(/\bS[A-Z2-7]{55}\b/);
    const ok = await fetch(url(on, "/demo/withdraw"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body()) });
    expect(ok.status).toBe(200);
    const again = await fetch(url(on, "/demo/withdraw"), { method: "POST", body: JSON.stringify(body()) });
    expect(again.status).toBe(429);
  });

  it("rejects bad JSON and oversized bodies; answers CORS preflight with empty 204", async () => {
    expect((await fetch(url(on, "/demo/withdraw"), { method: "POST", body: "{not json" })).status).toBe(400);
    expect((await fetch(url(on, "/demo/withdraw"), { method: "POST", body: "x".repeat(5000) })).status).toBe(413);
    const pre = await fetch(url(on, "/demo/withdraw"), { method: "OPTIONS" });
    expect(pre.status).toBe(204);
    expect(await pre.text()).toBe("");
  });
});
