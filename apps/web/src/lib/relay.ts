/** Typed client for the apps/relay HTTP API. Every call has a short timeout. */
import { RELAY_URL, HORIZON_URL } from "../config";

export interface Health {
  ok: boolean;
  /** "readOnly" when the relay has no relayer key (reads only). Absent on older relays. */
  mode?: "relayer" | "readOnly";
  network: string;
  contractId: string;
  relayerPublicKey: string | null;
  lastLedger: number | null;
  safetyLedgers: number;
}

export interface DemoConfig {
  enabled: boolean;
  reason?: string;
  contractId: string;
  xlmSacId: string | null;
  /** Absent or null when the relay does not offer USDC in the demo trigger. */
  usdcSacId?: string | null;
  demoSmartAccountId: string | null;
  demoCexDest: string | null;
  demoSender: string | null;
  demoSenderKind: "smart_account_C" | "classic_G" | null;
  minDeadlineLedgers: number | null;
  recommendedMarginLedgers: number;
}

export interface OnChainWithdrawal {
  id: string;
  sender: string;
  token: string;
  amount: string;
  destG: string;
  memo: { kind: string; value?: string };
  deadlineLedger: number;
  status: "Pending" | "Fulfilled" | "Refunded";
  classicTxHash: string | null;
}

export interface RelayRecord {
  id: string;
  status: string;
  classicTxHash: string | null;
  fulfillTxHash: string | null;
  updatedAt: string;
  lastError: string | null;
}

export interface WithdrawalView {
  id: string;
  onChain: OnChainWithdrawal | null;
  relay: RelayRecord | null;
  links: { contract: string; destination: string | null; classicPayment: string | null; markFulfilled: string | null };
}

export interface DemoWithdrawResult {
  withdrawalId: string;
  createTxHash: string;
  senderAddress: string;
  senderKind: "smart_account_C" | "classic_G";
  amountStroops: string;
  deadlineLedger: number;
  links: { createTx: string };
}

async function call<T>(path: string, init?: RequestInit, timeoutMs = 4000): Promise<T> {
  const res = await fetch(`${RELAY_URL}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string; retryAfterSec?: number };
  if (!res.ok) {
    const extra = body.retryAfterSec ? ` (retry in ${body.retryAfterSec}s)` : "";
    throw new Error((body.error ?? `HTTP ${res.status}`) + extra);
  }
  return body;
}

export const relay = {
  health: () => call<Health>("/health", undefined, 2500),
  demoConfig: () => call<DemoConfig>("/demo/config"),
  /** Local records this relay has seen (no amounts: use withdrawal(id) for on-chain detail). */
  withdrawals: () => call<{ withdrawals: RelayRecord[] }>("/withdrawals"),
  withdrawal: (id: string) => call<WithdrawalView>(`/withdrawals/${encodeURIComponent(id)}`, undefined, 8000),
  /** `amountXlm` is the relay's field name; it carries the amount in `asset` units. */
  demoWithdraw: (body: { dest: string; memoKind: string; memoValue: string; amountXlm: string; asset?: "XLM" | "USDC" }) =>
    call<DemoWithdrawResult>(
      "/demo/withdraw",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
      60_000,
    ),
};

/** Read a Classic tx's memo straight from Horizon (independent of the relay). */
export async function horizonMemo(hash: string): Promise<{ successful: boolean; memoType: string; memo: string | null }> {
  const res = await fetch(`${HORIZON_URL}/transactions/${hash}`, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`Horizon HTTP ${res.status}`);
  const t = (await res.json()) as { successful: boolean; memo_type: string; memo?: string };
  return { successful: t.successful, memoType: t.memo_type, memo: t.memo ?? null };
}
