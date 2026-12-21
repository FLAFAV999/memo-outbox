import { describe, it, expect, afterAll } from "vitest";
import type { AddressInfo } from "node:net";
import { startHttp, toJson } from "../src/http.js";
import { MemoryStateStore } from "../src/state.js";
import { withdrawal } from "./helpers.js";

const store = new MemoryStateStore();
store.upsert(1n, { status: "fulfilled", classicTxHash: "ab".repeat(32), classicTxXdr: "SECRETLESS_BUT_BULKY", fulfillTxHash: "cd".repeat(32) });
store.upsert(2n, { status: "seen" });

const server = startHttp(
  {
    network: "testnet",
    contractId: "CDH3SMZRIUPR47BKLOIAMC65YYSMP72QH2AADE3MHB457XUQL4XUCLD3",
    relayerPublicKey: "GRELAYER",
    safetyLedgers: 6,
    expertBase: "https://stellar.expert/explorer/testnet",
    chain: { getWithdrawal: async (id) => (id === 1n ? withdrawal({ status: "Fulfilled", classicTxHash: "ab".repeat(32) }) : null) },
    relayer: { process: async (id) => (id === 1n ? { action: "already_final", status: "Fulfilled" } : { action: "not_found" }) },
    store,
    lastLedger: () => 42,
  },
  0,
);
const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
afterAll(() => server.close());

describe("HTTP API", () => {
  it("GET /health with CORS", async () => {
    const r = await fetch(`${base()}/health`);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    expect(await r.json()).toMatchObject({ ok: true, network: "testnet", lastLedger: 42, safetyLedgers: 6, relayerPublicKey: "GRELAYER" });
  });

  it("GET /withdrawals newest first, without signed envelopes", async () => {
    const body = await (await fetch(`${base()}/withdrawals`)).json();
    expect(body.withdrawals.map((w: { id: string }) => w.id)).toEqual(["2", "1"]);
    expect(JSON.stringify(body)).not.toContain("SECRETLESS_BUT_BULKY");
  });

  it("GET /withdrawals/:id returns on-chain + local + Stellar Expert links", async () => {
    const body = await (await fetch(`${base()}/withdrawals/1`)).json();
    expect(body.onChain).toMatchObject({ id: "1", amount: "50000000", status: "Fulfilled" });
    expect(body.onChain.memo).toEqual({ kind: "Id", value: "987654321012345" });
    expect(body.links.classicPayment).toBe(`https://stellar.expert/explorer/testnet/tx/${"ab".repeat(32)}`);
    expect(body.links.markFulfilled).toBe(`https://stellar.expert/explorer/testnet/tx/${"cd".repeat(32)}`);
  });

  it("GET / is a friendly endpoint index (relayer mode)", async () => {
    const r = await fetch(`${base()}/`);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body).toMatchObject({ name: "MemoOutbox relay", mode: "relayer" });
    expect(body.endpoints.map((e: { path: string }) => e.path)).toEqual(
      expect.arrayContaining(["/health", "/withdrawals", "/withdrawals/:id", "/demo/config", "/demo/withdraw", "/relay/:id"]),
    );
  });

  it("validates ids and 404s", async () => {
    expect((await fetch(`${base()}/withdrawals/abc`)).status).toBe(400);
    expect((await fetch(`${base()}/withdrawals/18446744073709551616`)).status).toBe(400);
    expect((await fetch(`${base()}/withdrawals/99`)).status).toBe(404);
    expect((await fetch(`${base()}/nope`)).status).toBe(404);
  });

  it("POST /relay/:id", async () => {
    const ok = await fetch(`${base()}/relay/1`, { method: "POST" });
    expect(ok.status).toBe(200);
    expect((await ok.json()).result).toEqual({ action: "already_final", status: "Fulfilled" });
    expect((await fetch(`${base()}/relay/99`, { method: "POST" })).status).toBe(404);
  });

  it("toJson handles bigint and bytes", () => {
    expect(toJson({ a: 1n, b: new Uint8Array([1, 2]) })).toBe('{"a":"1","b":"0102"}');
  });
});
