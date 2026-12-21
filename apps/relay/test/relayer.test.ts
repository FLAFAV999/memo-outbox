import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Relayer, canStartPayout } from "../src/relayer.js";
import { MemoryStateStore, FileStateStore } from "../src/state.js";
import { FakeChain, withdrawal, DEST } from "./helpers.js";

const SAFETY = 6;

describe("canStartPayout (deadline safety margin)", () => {
  it("allows a safe ledger, refuses when too close or past the deadline", () => {
    expect(canStartPayout(900, 1000, SAFETY)).toBe(true);
    expect(canStartPayout(994, 1000, SAFETY)).toBe(true); // exactly at the margin
    expect(canStartPayout(995, 1000, SAFETY)).toBe(false);
    expect(canStartPayout(1000, 1000, SAFETY)).toBe(false);
    expect(canStartPayout(1200, 1000, SAFETY)).toBe(false);
  });
});

describe("Relayer.process", () => {
  let chain: FakeChain;
  let store: MemoryStateStore;
  let relayer: Relayer;
  beforeEach(() => {
    chain = new FakeChain();
    store = new MemoryStateStore();
    relayer = new Relayer(chain, store, { safetyLedgers: SAFETY });
    chain.withdrawals.set(1n, withdrawal());
  });

  it("happy path: pays once with exact amount + memo, then mark_fulfilled", async () => {
    const r = await relayer.process(1n);
    expect(r.action).toBe("fulfilled");
    expect(chain.lastPayment).toMatchObject({ destination: DEST, amount: "5.0000000", asset: { assetCode: "XLM", assetIssuer: null } });
    expect(chain.lastPayment!.memo.type).toBe("id");
    expect(chain.lastPayment!.memo.value).toBe("987654321012345");
    expect(chain.paymentCalls()).toEqual(["buildClassicPayment", "submitClassic:XDR1"]);
    expect(store.get(1n)).toMatchObject({ status: "fulfilled", fulfillTxHash: "f".repeat(64) });

    // Second call: chain now says Fulfilled -> no payment at all.
    chain.calls = [];
    expect(await relayer.process(1n)).toEqual({ action: "already_final", status: "Fulfilled" });
    expect(chain.paymentCalls()).toEqual([]);
  });

  it("already Fulfilled / Refunded on-chain: skips payout immediately", async () => {
    chain.withdrawals.set(2n, withdrawal({ id: 2n, status: "Fulfilled", classicTxHash: "ab".repeat(32) }));
    chain.withdrawals.set(3n, withdrawal({ id: 3n, status: "Refunded" }));
    expect(await relayer.process(2n)).toEqual({ action: "already_final", status: "Fulfilled" });
    expect(await relayer.process(3n)).toEqual({ action: "already_final", status: "Refunded" });
    expect(chain.calls.filter((c) => !c.startsWith("getWithdrawal"))).toEqual([]);
    expect(store.get(3n)?.status).toBe("refunded");
  });

  it("existing classicTxHash (payment landed, mark_fulfilled failed): only retries mark_fulfilled", async () => {
    chain.markFulfilledError = new Error("rpc down");
    const first = await relayer.process(1n);
    expect(first.action).toBe("error");
    const rec = store.get(1n)!;
    expect(rec.status).toBe("classic_confirmed");
    expect(rec.classicTxHash).toBeTruthy();

    // Simulate restart: fresh Relayer, same state. Horizon confirms the payment.
    chain.markFulfilledError = null;
    chain.lookup.set(rec.classicTxHash!, "success");
    chain.calls = [];
    const again = await new Relayer(chain, store, { safetyLedgers: SAFETY }).process(1n);
    expect(again).toMatchObject({ action: "fulfilled", classicTxHash: rec.classicTxHash });
    expect(chain.paymentCalls()).toEqual([]); // NO new Classic payment
    expect(chain.calls).toContain(`markFulfilled:1:${rec.classicTxHash}`);
  });

  it("records the signed hash BEFORE submitting; unknown outcome re-submits the same envelope, never a new one", async () => {
    chain.submitResult = { status: "unknown", error: "HTTP 504" };
    const r = await relayer.process(1n);
    expect(r.action).toBe("pending_classic");
    const rec = store.get(1n)!;
    expect(rec).toMatchObject({ status: "classic_signed", classicTxXdr: "XDR1" });

    chain.calls = [];
    chain.submitResult = { status: "success" };
    const again = await relayer.process(1n);
    expect(again.action).toBe("fulfilled");
    expect(chain.calls).not.toContain("buildClassicPayment");
    expect(chain.calls).toContain("submitClassic:XDR1");
  });

  it("an expired, never-landed Classic tx is cleared and only then rebuilt", async () => {
    chain.submitResult = { status: "unknown", error: "timeout" };
    await relayer.process(1n);
    chain.now += 3600; // past the tx timebound
    chain.submitResult = { status: "success" };
    const r = await relayer.process(1n);
    expect(r.action).toBe("fulfilled");
    expect(chain.calls.filter((c) => c === "buildClassicPayment")).toHaveLength(2);
  });

  it("skips when too close to (or past) the deadline", async () => {
    chain.ledger = 995;
    expect(await relayer.process(1n)).toMatchObject({ action: "skipped_deadline", currentLedger: 995, deadlineLedger: 1000 });
    chain.ledger = 1001;
    expect((await relayer.process(1n)).action).toBe("skipped_deadline");
    expect(chain.paymentCalls()).toEqual([]);
    expect(store.get(1n)?.status).toBe("skipped_deadline");
  });

  it("guard-sdk pre-flight rejects invalid destination / memo before any payment call", async () => {
    const bad = DEST.slice(0, -1) + (DEST.endsWith("A") ? "B" : "A");
    chain.withdrawals.set(5n, withdrawal({ id: 5n, destG: bad }));
    chain.withdrawals.set(6n, withdrawal({ id: 6n, memo: { kind: "Text", value: "🚀".repeat(8) } }));
    expect((await relayer.process(5n)).action).toBe("rejected");
    expect((await relayer.process(6n)).action).toBe("rejected");
    expect(chain.paymentCalls()).toEqual([]);
    expect(chain.calls).not.toContain("latestLedger");
    expect(store.get(5n)?.status).toBe("rejected");
  });

  it("unregistered token is rejected without paying", async () => {
    chain.token = null;
    expect((await relayer.process(1n)).action).toBe("rejected");
    expect(chain.paymentCalls()).toEqual([]);
  });

  it("failed Classic submit clears the hash so a later attempt can pay", async () => {
    chain.submitResult = { status: "failed", error: '{"transaction":"tx_insufficient_fee"}' };
    expect((await relayer.process(1n)).action).toBe("error");
    expect(store.get(1n)).toMatchObject({ status: "error", classicTxHash: null });
  });

  it("unknown withdrawal id", async () => {
    expect(await relayer.process(99n)).toEqual({ action: "not_found" });
  });

  it("concurrent requests for the same id: second is 'busy', payment happens once", async () => {
    const [a, b] = await Promise.all([relayer.process(1n), relayer.process(1n)]);
    expect([a.action, b.action].sort()).toEqual(["busy", "fulfilled"]);
    expect(chain.calls.filter((c) => c === "buildClassicPayment")).toHaveLength(1);
  });
});

describe("FileStateStore", () => {
  it("persists atomically and reloads after a 'restart'", () => {
    const dir = mkdtempSync(join(tmpdir(), "relay-state-"));
    const path = join(dir, "state.json");
    const s = new FileStateStore(path);
    s.upsert(7n, { status: "classic_confirmed", classicTxHash: "ab".repeat(32) });
    s.setLastLedger(123);
    const reloaded = new FileStateStore(path);
    expect(reloaded.get("7")).toMatchObject({ status: "classic_confirmed", classicTxHash: "ab".repeat(32) });
    expect(reloaded.lastLedger()).toBe(123);
    expect(JSON.parse(readFileSync(path, "utf8")).version).toBe(1);
  });
});
