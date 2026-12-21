/**
 * Core fulfillment state machine for a single withdrawal.
 *
 * Payout safety rules, in order:
 *  1. Always read on-chain state first. If it is Fulfilled or Refunded, stop.
 *  2. If a Classic tx was already signed for this id, NEVER build a new one.
 *     Look up the recorded hash:
 *       - success   -> only (re)try mark_fulfilled(id, hash)
 *       - failed    -> the payment did not happen; clear it and start over
 *       - not found -> re-submit the SAME signed envelope (idempotent:
 *                      a sequence number can only be used once), or clear it
 *                      once its timebound has expired and it can never land
 *  3. Re-validate dest_g and memo with guard-sdk before any payment.
 *  4. Do not START a payout if currentLedger > deadline - safetyLedgers.
 *  5. Record the signed tx hash + envelope BEFORE submitting, so a crash
 *     between submit and record can never cause a second payment.
 */
import { stroopsToAmountString } from "./amount.js";
import { preflightWithdrawal, toStellarMemo } from "./memo.js";
import type { StateStore } from "./state.js";
import type { RelayRecord, TokenInfo, Withdrawal } from "./types.js";
import type { Memo } from "@stellar/stellar-sdk";

export interface ClassicPaymentRequest {
  destination: string;
  asset: TokenInfo;
  amount: string; // exact 7-decimal string
  memo: Memo;
}

export interface SignedClassicTx {
  hash: string;
  xdr: string;
  maxTime: number; // UNIX seconds
}

export type SubmitOutcome =
  | { status: "success" }
  | { status: "failed"; error: string } //  included but failed, or rejected outright: no payment happened
  | { status: "unknown"; error: string }; // timeout / network: outcome must be looked up later

export type LookupOutcome = "success" | "failed" | "not_found";

/** Everything the relayer needs from the outside world (RPC, Horizon, signer). */
export interface ChainPort {
  latestLedger(): Promise<number>;
  getWithdrawal(id: bigint): Promise<Withdrawal | null>;
  getTokenInfo(token: string): Promise<TokenInfo | null>;
  buildClassicPayment(req: ClassicPaymentRequest): Promise<SignedClassicTx>;
  submitClassic(xdr: string): Promise<SubmitOutcome>;
  lookupClassic(hash: string): Promise<LookupOutcome>;
  /** Returns the Soroban tx hash. */
  markFulfilled(id: bigint, classicTxHash: string): Promise<string>;
  nowSeconds(): number;
}

export interface RelayerOptions {
  safetyLedgers: number;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export type ProcessResult =
  | { action: "already_final"; status: "Fulfilled" | "Refunded" }
  | { action: "fulfilled"; classicTxHash: string; fulfillTxHash: string }
  | { action: "rejected"; errors: string[] }
  | { action: "skipped_deadline"; currentLedger: number; deadlineLedger: number }
  | { action: "pending_classic"; classicTxHash: string }
  | { action: "not_found" }
  | { action: "busy" }
  | { action: "error"; error: string };

/** Pure helper: may we START a new Classic payout at `currentLedger`? */
export function canStartPayout(currentLedger: number, deadlineLedger: number, safetyLedgers: number): boolean {
  return currentLedger <= deadlineLedger - safetyLedgers;
}

export class Relayer {
  private readonly inFlight = new Set<string>();
  constructor(
    private readonly chain: ChainPort,
    private readonly state: StateStore,
    private readonly opts: RelayerOptions,
  ) {}

  private log(msg: string, extra?: Record<string, unknown>) {
    this.opts.log?.(msg, extra);
  }

  /**
   * Fully serialised: every relayer-signed tx (Classic payment and Soroban
   * mark_fulfilled) shares one account sequence number, so withdrawals are
   * processed one at a time. A second request for an id that is already
   * queued or running returns "busy".
   */
  async process(id: bigint): Promise<ProcessResult> {
    const key = id.toString();
    if (this.inFlight.has(key)) return { action: "busy" };
    this.inFlight.add(key);
    const run = this.queue.then(() => this.processGuarded(id));
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    try {
      return await run;
    } finally {
      this.inFlight.delete(key);
    }
  }

  private queue: Promise<void> = Promise.resolve();

  private async processGuarded(id: bigint): Promise<ProcessResult> {
    const key = id.toString();
    try {
      return await this.processInner(id);
    } catch (e) {
      const error = errMsg(e);
      this.state.upsert(id, { lastError: error, ...(this.state.get(id)?.classicTxHash ? {} : { status: "error" }) });
      this.log("process error", { id: key, error });
      return { action: "error", error };
    }
  }

  private async processInner(id: bigint): Promise<ProcessResult> {
    // 1. On-chain truth first.
    const w = await this.chain.getWithdrawal(id);
    if (!w) return { action: "not_found" };
    if (w.status === "Fulfilled" || w.status === "Refunded") {
      this.state.upsert(id, {
        status: w.status === "Fulfilled" ? "fulfilled" : "refunded",
        ...(w.classicTxHash && !this.state.get(id)?.classicTxHash ? { classicTxHash: w.classicTxHash } : {}),
        lastError: null,
      });
      return { action: "already_final", status: w.status };
    }

    // 2. A Classic tx was already signed for this id: never build another.
    let rec = this.state.get(id);
    if (rec?.classicTxHash) {
      const r = await this.resumeClassic(id, rec);
      if (r) return r;
      rec = this.state.get(id); // cleared: safe to start over
    }

    // 3. guard-sdk pre-flight.
    const pre = preflightWithdrawal(w);
    if (!pre.ok) {
      this.state.upsert(id, { status: "rejected", lastError: pre.errors.join("; ") });
      this.log("pre-flight rejected", { id: id.toString(), errors: pre.errors });
      return { action: "rejected", errors: pre.errors };
    }

    // 4. Deadline safety margin.
    const current = await this.chain.latestLedger();
    if (!canStartPayout(current, w.deadlineLedger, this.opts.safetyLedgers)) {
      this.state.upsert(id, {
        status: "skipped_deadline",
        lastError: `ledger ${current} > deadline ${w.deadlineLedger} - safety ${this.opts.safetyLedgers}`,
      });
      return { action: "skipped_deadline", currentLedger: current, deadlineLedger: w.deadlineLedger };
    }

    const token = await this.chain.getTokenInfo(w.token);
    if (!token) {
      this.state.upsert(id, { status: "rejected", lastError: `token ${w.token} not registered` });
      return { action: "rejected", errors: ["token not registered"] };
    }

    // 5. Sign, record, then submit.
    const signed = await this.chain.buildClassicPayment({
      destination: w.destG,
      asset: token,
      amount: stroopsToAmountString(w.amount),
      memo: toStellarMemo(w.memo),
    });
    rec = this.state.upsert(id, {
      status: "classic_signed",
      classicTxHash: signed.hash,
      classicTxXdr: signed.xdr,
      classicMaxTime: signed.maxTime,
      lastError: null,
    });
    this.log("classic payment signed", { id: id.toString(), hash: signed.hash });

    const out = await this.chain.submitClassic(signed.xdr);
    if (out.status === "failed") {
      this.clearClassic(id, `classic payment failed: ${out.error}`);
      return { action: "error", error: out.error };
    }
    if (out.status === "unknown") {
      this.state.upsert(id, { lastError: `classic submit outcome unknown: ${out.error}` });
      return { action: "pending_classic", classicTxHash: signed.hash };
    }
    this.state.upsert(id, { status: "classic_confirmed", lastError: null });
    return this.fulfill(id, signed.hash);
  }

  private async resumeClassic(id: bigint, rec: RelayRecord): Promise<ProcessResult | null> {
    const hash = rec.classicTxHash!;
    const found = await this.chain.lookupClassic(hash);
    if (found === "success") {
      this.state.upsert(id, { status: "classic_confirmed" });
      return this.fulfill(id, hash); // only mark_fulfilled, never a new payment
    }
    if (found === "failed") {
      this.clearClassic(id, "recorded classic tx failed on-chain; no payment happened");
      return null;
    }
    // not_found
    if (rec.classicMaxTime !== null && this.chain.nowSeconds() > rec.classicMaxTime + 5) {
      this.clearClassic(id, "recorded classic tx expired without landing; no payment happened");
      return null;
    }
    if (rec.classicTxXdr) {
      const out = await this.chain.submitClassic(rec.classicTxXdr); // same envelope: idempotent
      if (out.status === "success") {
        this.state.upsert(id, { status: "classic_confirmed", lastError: null });
        return this.fulfill(id, hash);
      }
      if (out.status === "failed") {
        // e.g. tx_bad_seq because the original already landed: look it up again.
        const again = await this.chain.lookupClassic(hash);
        if (again === "success") {
          this.state.upsert(id, { status: "classic_confirmed", lastError: null });
          return this.fulfill(id, hash);
        }
        if (again === "failed") {
          this.clearClassic(id, `classic payment failed: ${out.error}`);
          return null;
        }
      }
    }
    return { action: "pending_classic", classicTxHash: hash };
  }

  private async fulfill(id: bigint, classicTxHash: string): Promise<ProcessResult> {
    const fulfillTxHash = await this.chain.markFulfilled(id, classicTxHash);
    this.state.upsert(id, { status: "fulfilled", fulfillTxHash, lastError: null });
    this.log("fulfilled", { id: id.toString(), classicTxHash, fulfillTxHash });
    return { action: "fulfilled", classicTxHash, fulfillTxHash };
  }

  private clearClassic(id: bigint, reason: string) {
    this.state.upsert(id, { status: "error", classicTxHash: null, classicTxXdr: null, classicMaxTime: null, lastError: reason });
    this.log("classic cleared", { id: id.toString(), reason });
  }
}

export function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}
