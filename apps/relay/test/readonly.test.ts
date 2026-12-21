import { describe, it, expect, afterAll, beforeAll } from "vitest";
import type { AddressInfo } from "node:net";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { startHttp, ENDPOINTS } from "../src/http.js";
import { MemoryStateStore } from "../src/state.js";
import { TESTNET_DEFAULTS, loadConfig, loadDemoConfig, tryLoadRelayerKeypair } from "../src/config.js";
import { StellarChain } from "../src/chain.js";
import { withdrawal } from "./helpers.js";

// Simulate a fresh clone: no `stellar` binary on PATH, so every CLI lookup fails.
const savedPath = process.env.PATH;
beforeAll(() => {
  process.env.PATH = "/nonexistent-memo-outbox-test";
});
afterAll(() => {
  process.env.PATH = savedPath;
});

describe("fresh clone without Stellar CLI or keys", () => {
  it("loadConfig falls back to the live Testnet contract", () => {
    expect(loadConfig({}).contractId).toBe(TESTNET_DEFAULTS.contractId);
  });

  it("loadConfig still requires an explicit contract off Testnet", () => {
    expect(() => loadConfig({ NETWORK_PASSPHRASE: Networks.PUBLIC })).toThrow(/required off Testnet/);
  });

  it("an explicit contract id wins over the default", () => {
    const other = "CCZRZDPEUNMEVYSZMLG2EKGSTMM5H6UAVZQY56IYPU2TEFWMFXVB53MP";
    expect(loadConfig({ MEMO_OUTBOX_CONTRACT_ID: other }).contractId).toBe(other);
  });

  it("demo config gets public Testnet fallbacks only for the default contract", () => {
    const d = loadDemoConfig(loadConfig({}), {});
    expect(d).toMatchObject({
      enabled: false,
      tokenId: TESTNET_DEFAULTS.xlmSacId,
      smartAccountId: TESTNET_DEFAULTS.demoSmartAccountId,
      cexDest: TESTNET_DEFAULTS.demoCexDest,
    });
    const custom = loadDemoConfig(loadConfig({ MEMO_OUTBOX_CONTRACT_ID: "CCZRZDPEUNMEVYSZMLG2EKGSTMM5H6UAVZQY56IYPU2TEFWMFXVB53MP" }), {});
    expect(custom).toMatchObject({ tokenId: null, smartAccountId: null, cexDest: null });
  });

  it("tryLoadRelayerKeypair returns null (read-only) when no key exists", () => {
    const r = tryLoadRelayerKeypair({});
    expect(r.keypair).toBeNull();
    expect("reason" in r && r.reason).toMatch(/no relayer key/);
  });

  it("RELAY_READ_ONLY=true forces read-only even with a key", () => {
    const r = tryLoadRelayerKeypair({ RELAY_READ_ONLY: "true", RELAYER_SECRET_KEY: Keypair.random().secret() });
    expect(r.keypair).toBeNull();
  });

  it("a provided but malformed secret is still an error, and the error hides it", () => {
    let msg = "";
    try {
      tryLoadRelayerKeypair({ RELAYER_SECRET_KEY: "SNOTAREALSECRET" });
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toMatch(/not a valid S\.\.\. secret/);
    expect(msg).not.toContain("SNOTAREALSECRET");
  });

  it("a keyless StellarChain refuses anything that signs", () => {
    const chain = new StellarChain({ ...loadConfig({}) });
    expect(chain.readOnly).toBe(true);
    expect(() => chain.publicKey).toThrow(/read-only/);
  });
});

describe("HTTP API in read-only mode", () => {
  const server = startHttp(
    {
      network: "testnet",
      contractId: TESTNET_DEFAULTS.contractId,
      relayerPublicKey: null,
      readOnlyReason: "no relayer key (RELAYER_SECRET_KEY unset and no CLI identity)",
      safetyLedgers: 6,
      expertBase: "https://stellar.expert/explorer/testnet",
      chain: { getWithdrawal: async (id) => (id === 1n ? withdrawal({ status: "Fulfilled" }) : null) },
      store: new MemoryStateStore(),
      lastLedger: () => null,
      demoDisabledReason: "demo trigger needs a relayer key (relay is read-only)",
      demoInfo: {
        contractId: TESTNET_DEFAULTS.contractId,
        xlmSacId: TESTNET_DEFAULTS.xlmSacId,
        demoSmartAccountId: TESTNET_DEFAULTS.demoSmartAccountId,
        demoCexDest: TESTNET_DEFAULTS.demoCexDest,
        minDeadlineLedgers: 12,
        recommendedMarginLedgers: 3,
      },
    },
    0,
  );
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  afterAll(() => server.close());

  it("GET / lists endpoints and says read-only", async () => {
    const r = await fetch(`${base()}/`);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body).toMatchObject({ name: "MemoOutbox relay", mode: "readOnly", demoTrigger: "disabled", contractId: TESTNET_DEFAULTS.contractId });
    expect(body.endpoints.map((e: { path: string }) => e.path)).toEqual(ENDPOINTS.map((e) => e.path));
  });

  it("GET /health works with no relayer key", async () => {
    expect(await (await fetch(`${base()}/health`)).json()).toMatchObject({ ok: true, mode: "readOnly", relayerPublicKey: null });
  });

  it("on-chain lookups still work", async () => {
    const r = await fetch(`${base()}/withdrawals/1`);
    expect(r.status).toBe(200);
    expect((await r.json()).onChain).toMatchObject({ status: "Fulfilled" });
  });

  it("POST /relay/:id is refused with 503", async () => {
    const r = await fetch(`${base()}/relay/1`, { method: "POST" });
    expect(r.status).toBe(503);
    expect((await r.json()).error).toMatch(/read-only/);
  });

  it("demo config is disabled with a reason, and POST /demo/withdraw is 403", async () => {
    const cfg = await (await fetch(`${base()}/demo/config`)).json();
    expect(cfg).toMatchObject({ enabled: false, reason: expect.stringMatching(/read-only/), demoCexDest: TESTNET_DEFAULTS.demoCexDest });
    const r = await fetch(`${base()}/demo/withdraw`, { method: "POST", body: "{}" });
    expect(r.status).toBe(403);
  });
});
