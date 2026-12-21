/**
 * Classic memo validation, mirroring the on-chain checks in `contracts/memo_outbox`.
 */
import { U64_MAX } from "./destination.js";

export type MemoType = "none" | "text" | "id" | "hash" | "return";

export const MAX_MEMO_TEXT_BYTES = 28;

export type MemoValidation =
  | { ok: true; kind: "none"; value: null }
  | { ok: true; kind: "text"; value: string; bytes: number }
  | { ok: true; kind: "id"; value: bigint }
  | { ok: true; kind: "hash" | "return"; value: string /* lowercase hex */ }
  | { ok: false; kind: MemoType; error: string };

const utf8 = new TextEncoder();

/** Exact UTF-8 byte length, which is what the 28-byte limit counts (not JS chars). */
export function utf8ByteLength(s: string): number {
  return utf8.encode(s).length;
}

export function validateMemo(kind: MemoType, value?: string | number | bigint | null): MemoValidation {
  switch (kind) {
    case "none":
      return { ok: true, kind, value: null };

    case "text": {
      if (typeof value !== "string") return { ok: false, kind, error: "Text memo must be a string." };
      if (value.length === 0) return { ok: false, kind, error: "Text memo is empty." };
      // A lone surrogate would be silently replaced with U+FFFD by TextEncoder,
      // so the memo sent would differ from what the user sees.
      if (!value.isWellFormed()) return { ok: false, kind, error: "Text memo contains malformed Unicode (lone surrogate)." };
      const bytes = utf8ByteLength(value);
      if (bytes > MAX_MEMO_TEXT_BYTES) {
        return {
          ok: false,
          kind,
          error: `Text memo is ${bytes} UTF-8 bytes (${[...value].length} characters). Max is ${MAX_MEMO_TEXT_BYTES} bytes. Emoji and accented characters use 2-4 bytes each.`,
        };
      }
      return { ok: true, kind, value, bytes };
    }

    case "id": {
      let v: bigint;
      if (typeof value === "bigint") v = value;
      else if (typeof value === "number") {
        if (!Number.isSafeInteger(value)) {
          return { ok: false, kind, error: "Memo ID number exceeds 2^53 precision. Pass it as a string or bigint." };
        }
        v = BigInt(value);
      } else if (typeof value === "string") {
        const t = value.trim();
        if (!/^\d+$/.test(t)) return { ok: false, kind, error: "Memo ID must contain digits only (no sign, decimals, or spaces)." };
        v = BigInt(t);
      } else return { ok: false, kind, error: "Memo ID is required." };
      if (v < 0n) return { ok: false, kind, error: "Memo ID cannot be negative." };
      if (v > U64_MAX) return { ok: false, kind, error: `Memo ID exceeds the u64 maximum (${U64_MAX}).` };
      return { ok: true, kind, value: v };
    }

    case "hash":
    case "return": {
      if (typeof value !== "string") return { ok: false, kind, error: `${kind} memo must be a hex string.` };
      const t = value.trim().replace(/^0x/i, "");
      if (!/^[0-9a-fA-F]{64}$/.test(t)) return { ok: false, kind, error: `${kind} memo must be exactly 64 hex characters (32 bytes).` };
      return { ok: true, kind, value: t.toLowerCase() };
    }

    default:
      return { ok: false, kind: kind as MemoType, error: `Unknown memo type "${String(kind)}".` };
  }
}
