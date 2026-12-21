import { Memo } from "@stellar/stellar-sdk";
import { resolveDestination, validateMemo } from "@memo-outbox/guard-sdk";
import type { OnChainMemo, Withdrawal } from "./types.js";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/** Map a contract `MemoKind` to a Classic `Memo`, keeping full u64 precision. */
export function toStellarMemo(memo: OnChainMemo): Memo {
  switch (memo.kind) {
    case "Text":
      return Memo.text(memo.value);
    case "Id":
      return Memo.id(memo.value.toString());
    case "Hash":
      return Memo.hash(Buffer.from(memo.value));
    case "Return":
      return Memo.return(Buffer.from(memo.value));
    case "None":
      throw new Error("MemoKind::None is not relayable");
  }
}

export type PreflightResult = { ok: true } | { ok: false; errors: string[] };

/**
 * Re-validate destination and memo with guard-sdk before ANY payment. The
 * contract only does a light format check on dest_g; this adds the StrKey
 * checksum and the exact memo rules.
 */
export function preflightWithdrawal(w: Pick<Withdrawal, "destG" | "memo" | "amount">): PreflightResult {
  const errors: string[] = [];
  const dest = resolveDestination(w.destG);
  if (!dest.ok) errors.push(`dest_g: ${dest.error}`);
  else if (dest.kind !== "account") errors.push(`dest_g: expected a G... account, got ${dest.kind}`);

  const m = w.memo;
  const v =
    m.kind === "Text" ? validateMemo("text", m.value)
    : m.kind === "Id" ? validateMemo("id", m.value)
    : m.kind === "Hash" ? validateMemo("hash", hex(m.value))
    : m.kind === "Return" ? validateMemo("return", hex(m.value))
    : { ok: false as const, error: "memo is None" };
  if (!v.ok) errors.push(`memo: ${v.error}`);

  if (w.amount <= 0n) errors.push("amount must be > 0");
  return errors.length ? { ok: false, errors } : { ok: true };
}
