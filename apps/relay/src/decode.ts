/**
 * Convert `scValToNative` output of contract types into typed objects.
 * Soroban enums decode as arrays: unit variant -> ["Pending"], tuple variant
 * -> ["Id", 123n]. Option::None -> null/undefined. BytesN -> Uint8Array.
 */
import type { OnChainMemo, OnChainStatus, TokenInfo, Withdrawal } from "./types.js";

function enumTag(v: unknown): [string, unknown] {
  if (Array.isArray(v) && typeof v[0] === "string") return [v[0], v[1]];
  if (typeof v === "string") return [v, undefined];
  throw new Error(`cannot decode enum from ${String(v)}`);
}

function toBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  throw new Error("expected bytes");
}

export function decodeMemo(v: unknown): OnChainMemo {
  const [tag, val] = enumTag(v);
  switch (tag) {
    case "Text":
      return { kind: "Text", value: Buffer.isBuffer(val) ? val.toString("utf8") : String(val) };
    case "Id":
      return { kind: "Id", value: BigInt(val as bigint) };
    case "Hash":
      return { kind: "Hash", value: toBytes(val) };
    case "Return":
      return { kind: "Return", value: toBytes(val) };
    case "None":
      return { kind: "None" };
    default:
      throw new Error(`unknown MemoKind ${tag}`);
  }
}

export function decodeWithdrawal(v: unknown): Withdrawal {
  const o = v as Record<string, unknown>;
  const [status] = enumTag(o.status);
  if (!["Pending", "Fulfilled", "Refunded"].includes(status)) throw new Error(`unknown status ${status}`);
  const h = o.classic_tx_hash;
  return {
    id: BigInt(o.id as bigint),
    sender: String(o.sender),
    token: String(o.token),
    amount: BigInt(o.amount as bigint),
    destG: Buffer.isBuffer(o.dest_g) ? o.dest_g.toString("utf8") : String(o.dest_g),
    memo: decodeMemo(o.memo),
    deadlineLedger: Number(o.deadline_ledger),
    status: status as OnChainStatus,
    classicTxHash: h == null ? null : Buffer.from(toBytes(h)).toString("hex"),
  };
}

export function decodeTokenInfo(v: unknown): TokenInfo | null {
  if (v == null) return null;
  const o = v as Record<string, unknown>;
  return { assetCode: String(o.asset_code), assetIssuer: o.asset_issuer == null ? null : String(o.asset_issuer) };
}
