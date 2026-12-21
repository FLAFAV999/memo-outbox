/** Typed view of the on-chain `Withdrawal` struct (see contracts/memo_outbox). */

export type OnChainMemo =
  | { kind: "Text"; value: string }
  | { kind: "Id"; value: bigint }
  | { kind: "Hash"; value: Uint8Array }
  | { kind: "Return"; value: Uint8Array }
  | { kind: "None" };

export type OnChainStatus = "Pending" | "Fulfilled" | "Refunded";

export interface Withdrawal {
  id: bigint;
  sender: string;
  token: string;
  /** Stroops (7-decimal fixed point), exact. */
  amount: bigint;
  destG: string;
  memo: OnChainMemo;
  deadlineLedger: number;
  status: OnChainStatus;
  /** Lowercase hex, or null until fulfilled. */
  classicTxHash: string | null;
}

export interface TokenInfo {
  assetCode: string;
  /** null = native XLM */
  assetIssuer: string | null;
}

/** Local relay record, persisted in RELAY_STATE_PATH, keyed by withdrawal id. */
export type RelayStatus =
  | "seen" //               event observed, not processed yet
  | "rejected" //           failed guard-sdk pre-flight; never paid
  | "skipped_deadline" //   too close to deadline_ledger to safely start a payout
  | "classic_signed" //     Classic tx signed and recorded, submission outcome not yet confirmed
  | "classic_confirmed" //  Classic payment succeeded on-chain; mark_fulfilled pending
  | "fulfilled" //          mark_fulfilled succeeded (or chain already says Fulfilled)
  | "refunded" //           chain says Refunded
  | "error"; //             transient error; will be retried

export interface RelayRecord {
  id: string;
  status: RelayStatus;
  classicTxHash: string | null;
  /** Signed Classic envelope (public data). Re-submitting the same envelope is idempotent. */
  classicTxXdr: string | null;
  /** UNIX seconds after which the signed Classic tx can never be included (tx timebound). */
  classicMaxTime: number | null;
  fulfillTxHash: string | null;
  updatedAt: string;
  lastError: string | null;
}
