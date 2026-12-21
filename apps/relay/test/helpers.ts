import { Keypair } from "@stellar/stellar-sdk";
import type { ChainPort, ClassicPaymentRequest, LookupOutcome, SignedClassicTx, SubmitOutcome } from "../src/relayer.js";
import type { TokenInfo, Withdrawal } from "../src/types.js";

export const DEST = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 3)).publicKey();
export const SENDER = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 4)).publicKey();
export const TOKEN = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

export function withdrawal(over: Partial<Withdrawal> = {}): Withdrawal {
  return {
    id: 1n,
    sender: SENDER,
    token: TOKEN,
    amount: 50_000_000n,
    destG: DEST,
    memo: { kind: "Id", value: 987654321012345n },
    deadlineLedger: 1_000,
    status: "Pending",
    classicTxHash: null,
    ...over,
  };
}

/** In-memory ChainPort that records every call. */
export class FakeChain implements ChainPort {
  calls: string[] = [];
  ledger = 900;
  now = 1_700_000_000;
  withdrawals = new Map<bigint, Withdrawal>();
  token: TokenInfo | null = { assetCode: "XLM", assetIssuer: null };
  submitResult: SubmitOutcome = { status: "success" };
  lookup = new Map<string, LookupOutcome>();
  lastPayment: ClassicPaymentRequest | null = null;
  markFulfilledError: Error | null = null;
  private n = 0;

  async latestLedger() {
    this.calls.push("latestLedger");
    return this.ledger;
  }
  async getWithdrawal(id: bigint) {
    this.calls.push(`getWithdrawal:${id}`);
    return this.withdrawals.get(id) ?? null;
  }
  async getTokenInfo(_t: string) {
    this.calls.push("getTokenInfo");
    return this.token;
  }
  async buildClassicPayment(req: ClassicPaymentRequest): Promise<SignedClassicTx> {
    this.calls.push("buildClassicPayment");
    this.lastPayment = req;
    this.n++;
    return { hash: this.n.toString(16).padStart(64, "a"), xdr: `XDR${this.n}`, maxTime: this.now + 60 };
  }
  async submitClassic(xdr: string) {
    this.calls.push(`submitClassic:${xdr}`);
    return this.submitResult;
  }
  async lookupClassic(hash: string) {
    this.calls.push(`lookupClassic:${hash}`);
    return this.lookup.get(hash) ?? "not_found";
  }
  async markFulfilled(id: bigint, hash: string) {
    this.calls.push(`markFulfilled:${id}:${hash}`);
    if (this.markFulfilledError) throw this.markFulfilledError;
    const w = this.withdrawals.get(id);
    if (w) this.withdrawals.set(id, { ...w, status: "Fulfilled", classicTxHash: hash });
    return "f".repeat(64);
  }
  nowSeconds() {
    return this.now;
  }
  paymentCalls() {
    return this.calls.filter((c) => c === "buildClassicPayment" || c.startsWith("submitClassic"));
  }
}
