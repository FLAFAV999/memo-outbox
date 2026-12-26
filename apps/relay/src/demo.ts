/**
 * Testnet-only 1-click demo trigger: `POST /demo/withdraw`.
 *
 * Guard rails, all enforced here:
 *  - disabled unless ENABLE_DEMO_TRIGGER=true
 *  - refuses any network whose passphrase is not Testnet's
 *  - asset is XLM (default) or USDC, each only if its SAC is configured
 *  - amount defaults to 1 and is hard-capped at 2 units of either asset
 *    (both have 7 decimals, so the cap is the same 20,000,000 base units)
 *  - destination must be a checksum-valid G... (guard-sdk); memo must be valid
 *    and not None (guard-sdk + contract rules)
 *  - one accepted request per cooldown window (default 15 s), counted even
 *    if submission later fails, so the demo account cannot be drained quickly
 */
import { Networks } from "@stellar/stellar-sdk";
import { resolveDestination, validateMemo } from "@memo-outbox/guard-sdk";
import type { OnChainMemo } from "./types.js";
import type { SenderKind, WithdrawalSubmitterPort } from "./submitter.js";

export const DEMO_MAX_STROOPS = 20_000_000n; // 2 XLM (or 2 USDC: same 7-decimal base units)
export const DEMO_ASSETS = ["XLM", "USDC"] as const;
export type DemoAsset = (typeof DEMO_ASSETS)[number];
export const DEMO_DEFAULT_AMOUNT = "1.0000000";
export const DEMO_DEADLINE_OFFSET = 60;

export interface DemoOptions {
  enabled: boolean;
  networkPassphrase: string;
  submitter: WithdrawalSubmitterPort | null;
  cooldownMs: number;
  /** Token SAC per demo asset; null means that asset is not offered. XLM uses the submitter's default token. */
  tokens?: Partial<Record<DemoAsset, string | null>>;
  now?: () => number;
  /** Called after a successful create (e.g. to kick the relayer immediately). */
  onCreated?: (id: bigint) => void;
  links: (hash: string) => string;
}

export type DemoResponse = { status: number; body: Record<string, unknown> };

export type DemoState = { enabled: true } | { enabled: false; reason: string };

/** Exact decimal XLM -> stroops. No floats. */
export function parseXlmToStroops(s: string): bigint {
  const t = s.trim();
  const m = /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(t);
  if (!m) throw new RangeError("amountXlm must be a decimal with up to 7 fractional digits");
  return BigInt(m[1]!) * 10_000_000n + BigInt((m[2] ?? "").padEnd(7, "0"));
}

export function toOnChainMemo(kind: unknown, value: unknown): { memo: OnChainMemo } | { error: string } {
  const k = typeof kind === "string" ? kind.toLowerCase() : "";
  if (k === "" || k === "none") return { error: "memoKind is required (MemoOutbox only relays memo-bearing withdrawals)" };
  if (k !== "text" && k !== "id" && k !== "hash" && k !== "return") return { error: `unknown memoKind "${String(kind)}"` };
  const v = validateMemo(k, typeof value === "number" || typeof value === "string" ? value : undefined);
  if (!v.ok) return { error: `memo: ${v.error}` };
  switch (v.kind) {
    case "text":
      return { memo: { kind: "Text", value: v.value } };
    case "id":
      return { memo: { kind: "Id", value: v.value } };
    case "hash":
      return { memo: { kind: "Hash", value: Uint8Array.from(Buffer.from(v.value, "hex")) } };
    case "return":
      return { memo: { kind: "Return", value: Uint8Array.from(Buffer.from(v.value, "hex")) } };
    default:
      return { error: "memo: unsupported" };
  }
}

export class DemoService {
  private lastAcceptedAt = -Infinity;
  private readonly now: () => number;

  constructor(private readonly o: DemoOptions) {
    this.now = o.now ?? Date.now;
  }

  state(): DemoState {
    if (!this.o.enabled) return { enabled: false, reason: "demo trigger disabled (set ENABLE_DEMO_TRIGGER=true)" };
    if (this.o.networkPassphrase !== Networks.TESTNET) return { enabled: false, reason: "demo trigger is Testnet-only" };
    if (!this.o.submitter) return { enabled: false, reason: "demo sender not configured" };
    return { enabled: true };
  }

  get senderAddress(): string | null {
    return this.state().enabled ? this.o.submitter!.senderAddress : null;
  }

  get senderKind(): SenderKind | null {
    return this.state().enabled ? this.o.submitter!.senderKind : null;
  }

  async withdraw(body: unknown): Promise<DemoResponse> {
    const st = this.state();
    if (!st.enabled) return { status: 403, body: { error: st.reason } };

    const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;

    // Validate everything before touching the cooldown or the network.
    const dest = resolveDestination(typeof b.dest === "string" ? b.dest : "");
    if (!dest.ok) return { status: 400, body: { error: `dest: ${dest.error}` } };
    if (dest.kind !== "account") return { status: 400, body: { error: `dest must be a G... account for the memo relay (got ${dest.kind})` } };

    const m = toOnChainMemo(b.memoKind, b.memoValue);
    if ("error" in m) return { status: 400, body: { error: m.error } };

    const asset = b.asset === undefined ? "XLM" : b.asset;
    if (typeof asset !== "string" || !(DEMO_ASSETS as readonly string[]).includes(asset)) {
      return { status: 400, body: { error: `asset must be one of ${DEMO_ASSETS.join(", ")}` } };
    }
    const token = asset === "XLM" ? undefined : this.o.tokens?.[asset as DemoAsset];
    if (asset !== "XLM" && !token) return { status: 400, body: { error: `${asset} is not configured for the demo trigger` } };

    let amount: bigint;
    try {
      amount = parseXlmToStroops(typeof b.amountXlm === "string" ? b.amountXlm : DEMO_DEFAULT_AMOUNT);
    } catch (e) {
      return { status: 400, body: { error: (e as Error).message } };
    }
    if (amount <= 0n) return { status: 400, body: { error: "amountXlm must be > 0" } };
    if (amount > DEMO_MAX_STROOPS) return { status: 400, body: { error: `amountXlm is capped at 2.0000000 ${asset} in demo mode` } };

    const now = this.now();
    const wait = this.lastAcceptedAt + this.o.cooldownMs - now;
    if (wait > 0) return { status: 429, body: { error: "demo cooldown active", retryAfterSec: Math.ceil(wait / 1000) } };
    this.lastAcceptedAt = now;

    const sub = this.o.submitter!;
    const deadlineLedger = (await sub.latestLedger()) + DEMO_DEADLINE_OFFSET;
    const r = await sub.create({ dest: dest.baseAddress, memo: m.memo, amount, deadlineLedger, ...(token ? { token } : {}) });
    this.o.onCreated?.(r.withdrawalId);
    return {
      status: 200,
      body: {
        withdrawalId: r.withdrawalId.toString(),
        createTxHash: r.txHash,
        senderAddress: sub.senderAddress,
        senderKind: sub.senderKind,
        asset,
        amountStroops: amount.toString(),
        deadlineLedger,
        links: { createTx: this.o.links(r.txHash) },
      },
    };
  }
}
