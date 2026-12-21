/**
 * Pre-sign receipt: one structured object (for UIs and AI agents) plus a
 * plain-text rendering for humans. It is computed instantly from checks that
 * have already run. There is no waiting timer.
 */
import { resolveDestination, lookupCex, type DestinationResult, type Sep29Result, type CexEntry } from "./destination.js";
import { validateMemo, type MemoType, type MemoValidation } from "./memo.js";
import type { PoisoningResult, RiskResult } from "./scamGuard.js";

export type CheckStatus = "pass" | "warn" | "fail";
export type Verdict = "ok" | "review" | "block";
export type Route = "memo_outbox_relay" | "direct_transfer" | "classic_payment";

export interface ReceiptCheck {
  id: string;
  status: CheckStatus;
  message: string;
}

export interface ExplainWithdrawalParams {
  /** Sender address (C... smart account or G...). */
  source: string;
  destination: string;
  asset: { code: string; issuer?: string | null };
  /** Decimal amount as a string, to avoid float rounding. */
  amount: string;
  memo: { type: MemoType; value?: string | number | bigint | null };
  network?: "testnet" | "mainnet";
  sep29?: Sep29Result;
  assetRisk?: RiskResult;
  poisoning?: PoisoningResult;
  /** Soroban ledger after which the escrow can be refunded (relay route only). */
  deadlineLedger?: number;
  cexDirectory?: readonly CexEntry[];
}

/** JSON-safe receipt (bigint values are rendered as decimal strings). */
export interface WithdrawalReceipt {
  verdict: Verdict;
  route: Route;
  network: "testnet" | "mainnet";
  source: string;
  destination: {
    input: string;
    valid: boolean;
    kind?: string;
    baseAddress?: string;
    muxedId?: string;
    exchange?: string;
  };
  asset: { code: string; issuer: string | null };
  amount: string;
  memo: { type: MemoType; value: string | null; valid: boolean; error?: string };
  deadlineLedger?: number;
  checks: ReceiptCheck[];
  blockers: string[];
  warnings: string[];
}

export function explainWithdrawal(params: ExplainWithdrawalParams): { json: WithdrawalReceipt; text: string } {
  const checks: ReceiptCheck[] = [];
  const add = (id: string, status: CheckStatus, message: string) => checks.push({ id, status, message });

  const dest: DestinationResult = resolveDestination(params.destination);
  const memo: MemoValidation = validateMemo(params.memo.type, params.memo.value);
  const sourceIsContract = params.source.trim().startsWith("C");
  const cex = dest.ok ? lookupCex(dest.baseAddress, params.cexDirectory) : undefined;
  const hasMemo = memo.ok && memo.kind !== "none";

  // Source
  const src = resolveDestination(params.source);
  if (!src.ok) add("source", "fail", `Source: ${src.error}`);
  else if (src.kind !== "account" && src.kind !== "contract") add("source", "fail", "Source must be a G... account or C... smart account.");

  // Destination
  if (dest.ok) add("destination", "pass", `${dest.kind} ${short(dest.baseAddress)}${dest.muxedId !== undefined ? ` (sub-id ${dest.muxedId})` : ""} - checksum valid.`);
  else add("destination", "fail", dest.error);

  // Memo format
  if (!memo.ok) add("memo_format", "fail", memo.error);
  else if (memo.kind === "none") add("memo_format", "pass", "No memo.");
  else add("memo_format", "pass", `${memo.kind} memo is well-formed.`);

  // Memo requirement
  if (dest.ok && dest.kind === "account") {
    const needs = params.sep29?.treatAsRequired || cex !== undefined;
    if (needs && !hasMemo) {
      const why = params.sep29?.status === "required" ? "Destination requires a memo (SEP-29)" : cex ? `${cex.name} deposit address needs a ${cex.memoType} memo` : params.sep29?.reason ?? "Memo may be required";
      add("memo_required", params.sep29?.status === "unknown" && !cex ? "warn" : "fail", `${why}. Without it, funds can be lost.`);
    } else if (needs) add("memo_required", "pass", "Memo is required and present.");
    else if (params.sep29?.status === "account_not_found") add("memo_required", "warn", params.sep29.reason);
    else if (params.sep29) add("memo_required", "pass", params.sep29.reason);
  } else if (dest.ok && hasMemo && (dest.kind === "muxed_account" || dest.kind === "muxed_contract")) {
    add("memo_required", "warn", "Muxed address already includes a sub-id. An extra memo is usually unnecessary. Check the exchange's instructions.");
  } else if (dest.ok && dest.kind === "contract" && hasMemo) {
    add("memo_required", "warn", "Classic memos do not apply to contract destinations. The memo will be ignored.");
  }

  // Asset risk
  if (params.assetRisk) {
    const st: CheckStatus = params.assetRisk.level === "high" ? "fail" : params.assetRisk.level === "caution" ? "warn" : "pass";
    add("asset_risk", st, `Asset risk ${params.assetRisk.score}/100 (${params.assetRisk.level}): ${params.assetRisk.reasons.join(" ")}`);
  }

  // Poisoning
  if (params.poisoning) add("address_poisoning", params.poisoning.poisoned ? "fail" : "pass", params.poisoning.reason);

  // Amount
  if (!/^\d+(\.\d{1,7})?$/.test(params.amount.trim()) || /^0+(\.0+)?$/.test(params.amount.trim())) {
    add("amount", "fail", "Amount must be a positive decimal with up to 7 fractional digits.");
  } else add("amount", "pass", `Amount ${params.amount} ${params.asset.code}.`);

  // Route
  let route: Route;
  if (dest.ok && dest.kind === "account" && hasMemo && sourceIsContract) route = "memo_outbox_relay";
  else if (sourceIsContract || (dest.ok && (dest.kind === "contract" || dest.kind === "muxed_contract"))) route = "direct_transfer";
  else route = "classic_payment";

  if (route === "memo_outbox_relay") {
    add(
      "route",
      "pass",
      `Smart account -> memo-required G... account: funds go into MemoOutbox escrow and the relayer sends the Classic payment with your memo.${params.deadlineLedger ? ` If it is not fulfilled by ledger ${params.deadlineLedger}, anyone can trigger a full refund to you.` : ""}`,
    );
  }

  const blockers = checks.filter((c) => c.status === "fail").map((c) => c.message);
  const warnings = checks.filter((c) => c.status === "warn").map((c) => c.message);
  const verdict: Verdict = blockers.length ? "block" : warnings.length ? "review" : "ok";

  const json: WithdrawalReceipt = {
    verdict,
    route,
    network: params.network ?? "testnet",
    source: params.source,
    destination: dest.ok
      ? {
          input: dest.input,
          valid: true,
          kind: dest.kind,
          baseAddress: dest.baseAddress,
          ...(dest.muxedId !== undefined ? { muxedId: dest.muxedId.toString() } : {}),
          ...(cex ? { exchange: cex.name } : {}),
        }
      : { input: dest.input, valid: false },
    asset: { code: params.asset.code, issuer: params.asset.issuer ?? null },
    amount: params.amount,
    memo: memo.ok
      ? { type: memo.kind, value: memo.value === null ? null : memo.value.toString(), valid: true }
      : { type: memo.kind, value: params.memo.value == null ? null : String(params.memo.value), valid: false, error: memo.error },
    ...(params.deadlineLedger !== undefined ? { deadlineLedger: params.deadlineLedger } : {}),
    checks,
    blockers,
    warnings,
  };

  return { json, text: renderText(json) };
}

const ICON: Record<CheckStatus, string> = { pass: "[OK]  ", warn: "[WARN]", fail: "[FAIL]" };
const VERDICT_LINE: Record<Verdict, string> = {
  ok: "READY TO SIGN - all checks passed.",
  review: "REVIEW BEFORE SIGNING - see warnings below.",
  block: "DO NOT SIGN - blocking issues found.",
};

function short(a: string): string {
  return a.length > 16 ? `${a.slice(0, 6)}...${a.slice(-6)}` : a;
}

function renderText(r: WithdrawalReceipt): string {
  const lines = [
    "ClearShield pre-sign receipt",
    "============================",
    `Verdict : ${VERDICT_LINE[r.verdict]}`,
    `Network : ${r.network}`,
    `Route   : ${r.route}`,
    `From    : ${r.source}`,
    `To      : ${r.destination.input}${r.destination.exchange ? `  [${r.destination.exchange}]` : ""}`,
    `Asset   : ${r.asset.code}${r.asset.issuer ? ` (issuer ${short(r.asset.issuer)})` : " (native)"}`,
    `Amount  : ${r.amount}`,
    `Memo    : ${r.memo.type === "none" ? "(none)" : `${r.memo.type.toUpperCase()} ${r.memo.value ?? ""}`}`,
  ];
  if (r.deadlineLedger !== undefined) lines.push(`Refund  : available from ledger ${r.deadlineLedger} if not fulfilled`);
  lines.push("", "Checks:");
  for (const c of r.checks) lines.push(`  ${ICON[c.status]} ${c.id}: ${c.message}`);
  return lines.join("\n");
}
