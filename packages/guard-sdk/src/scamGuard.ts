/**
 * ClearShield heuristics. These are pure, synchronous, 0-second checks: no
 * blind waiting timers. Each result explains its score so the user can make
 * an informed decision straight away.
 */

export type RiskLevel = "safe" | "caution" | "high";

export interface RiskResult {
  score: number; // 0..100
  level: RiskLevel;
  reasons: string[];
}

export interface KnownAsset {
  code: string;
  issuer: string;
  homeDomain?: string;
  network: "mainnet" | "testnet";
}

/** Popular codes that scammers impersonate. Codes are case-sensitive on Stellar. */
export const PROTECTED_ASSET_CODES = ["USDC", "USDT0", "USDe", "MGUSD", "YLDS", "EURC", "PYUSD"] as const;

/**
 * Seed list of verified issuers. Before relying on an entry, cross-check it
 * against the issuer's official stellar.toml (for Circle:
 * https://www.centre.io/.well-known/stellar.toml).
 *
 * Other protected codes (USDT0, USDe, MGUSD, YLDS, PYUSD) are deliberately not
 * pre-filled. Pass their verified issuers through `options.verifiedAssets`,
 * after checking each one against the issuer's own stellar.toml.
 */
export const DEFAULT_VERIFIED_ASSETS: readonly KnownAsset[] = Object.freeze([
  { code: "USDC", issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", homeDomain: "centre.io", network: "mainnet" },
  { code: "EURC", issuer: "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2", homeDomain: "centre.io", network: "mainnet" },
  { code: "USDC", issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5", homeDomain: "centre.io", network: "testnet" },
]);

export interface AssetRiskInput {
  code: string;
  /** Issuer G...; omit or null for native XLM. */
  issuer?: string | null;
  /** Result of fetching `https://<home_domain>/.well-known/stellar.toml`. */
  tomlStatus?: "valid" | "missing" | "invalid" | "unknown";
  /** Whether the issuer's stellar.toml [[CURRENCIES]] lists this code+issuer. */
  tomlListsAsset?: boolean;
  /** Issuer account age in days (from its creation operation). */
  issuerAgeDays?: number;
  verifiedAssets?: readonly KnownAsset[];
}

const CONFUSABLES: Record<string, string> = { "0": "O", "1": "I", L: "I", "5": "S", $: "S", "8": "B", "2": "Z", "6": "G", "€": "E" };

/** Fold case, map confusables and drop separators: "U5D-C" -> "USDC". */
function skeleton(code: string): string {
  return [...code.toUpperCase()]
    .map((ch) => CONFUSABLES[ch] ?? ch)
    .filter((ch) => /[A-Z]/.test(ch))
    .join("");
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length]![b.length]!;
}

/** Returns the protected code that `code` imitates, if any (excluding exact matches). */
export function findLookalike(code: string): string | undefined {
  // A protected code is never a "lookalike" of another protected code (USDC
  // and USDe are one edit apart, but both are real). Exact-code impersonation
  // is scored separately by issuer.
  if ((PROTECTED_ASSET_CODES as readonly string[]).includes(code)) return undefined;
  const sk = skeleton(code);
  const candidates = PROTECTED_ASSET_CODES.map((p) => ({ p, psk: skeleton(p) }));
  // Strongest signal first, so "USDE" maps to USDe (same skeleton) rather than
  // USDC (one edit away).
  const tiers: Array<(psk: string) => boolean> = [
    (psk) => sk === psk, // USDc, U5DC, USD-C, USDTO (letter O) vs USDT0
    (psk) => sk.length >= 4 && psk.length >= 4 && editDistance(sk, psk) === 1, // USDCC, USDT (vs USDT0)
    (psk) => sk.length > psk.length && (sk.startsWith(psk) || sk.endsWith(psk)), // USDCX, XUSDC, USDCREWARD
  ];
  for (const test of tiers) {
    const hit = candidates.find(({ psk }) => test(psk));
    if (hit) return hit.p;
  }
  return undefined;
}

export function levelFor(score: number): RiskLevel {
  return score >= 60 ? "high" : score >= 30 ? "caution" : "safe";
}

export function scoreAssetRisk(input: AssetRiskInput): RiskResult {
  const verified = input.verifiedAssets ?? DEFAULT_VERIFIED_ASSETS;
  const code = input.code;
  const issuer = input.issuer ?? null;

  if (issuer === null && (code === "XLM" || code === "native")) {
    return { score: 0, level: "safe", reasons: ["Native XLM (no issuer)."] };
  }
  const match = verified.find((a) => a.code === code && a.issuer === issuer);
  if (match) {
    return { score: 0, level: "safe", reasons: [`Verified issuer for ${code}${match.homeDomain ? ` (${match.homeDomain})` : ""}.`] };
  }

  let score = 0;
  const reasons: string[] = [];

  if ((PROTECTED_ASSET_CODES as readonly string[]).includes(code)) {
    score += 70;
    reasons.push(`Uses the well-known code "${code}" but the issuer is NOT a verified ${code} issuer. Likely counterfeit.`);
  } else {
    const target = findLookalike(code);
    if (target) {
      score += 60;
      reasons.push(`Code "${code}" looks like "${target}" (lookalike or impersonation).`);
    }
  }

  switch (input.tomlStatus) {
    case "missing":
      score += 20;
      reasons.push("Issuer has no stellar.toml (home_domain missing or unreachable).");
      break;
    case "invalid":
      score += 25;
      reasons.push("Issuer stellar.toml is invalid or malformed.");
      break;
    case "unknown":
    case undefined:
      score += 5;
      reasons.push("stellar.toml not checked.");
      break;
  }
  if (input.tomlStatus === "valid" && input.tomlListsAsset === false) {
    score += 20;
    reasons.push("Issuer stellar.toml does not list this asset.");
  }

  if (typeof input.issuerAgeDays === "number") {
    if (input.issuerAgeDays < 7) {
      score += 25;
      reasons.push(`Issuer account is very young (${input.issuerAgeDays.toFixed(1)} days).`);
    } else if (input.issuerAgeDays < 30) {
      score += 10;
      reasons.push(`Issuer account is recent (${Math.floor(input.issuerAgeDays)} days).`);
    }
  }

  score = Math.min(100, score);
  if (reasons.length === 0) reasons.push("No risk signals found.");
  return { score, level: levelFor(score), reasons };
}

// ---------------------------------------------------------------------------
// Address poisoning
// ---------------------------------------------------------------------------

export interface PoisoningMatch {
  address: string;
  prefix: string;
  suffix: string;
}

export interface PoisoningResult {
  poisoned: boolean;
  matches: PoisoningMatch[];
  reason: string;
}

/**
 * Address poisoning: attackers send dust from a vanity address whose first and
 * last characters match one you use, hoping you copy it from your history.
 * Flags `target` if it differs from a recent address but shares its first
 * `prefixLen` and last `suffixLen` characters.
 */
export function detectAddressPoisoning(
  target: string,
  recentAddresses: readonly string[],
  opts: { prefixLen?: number; suffixLen?: number } = {},
): PoisoningResult {
  const p = opts.prefixLen ?? 4;
  const s = opts.suffixLen ?? 4;
  const t = target.trim();
  const matches: PoisoningMatch[] = [];
  const seen = new Set<string>();
  for (const r of recentAddresses) {
    const a = r.trim();
    if (a === t || seen.has(a) || a.length < p + s || t.length < p + s) continue;
    seen.add(a);
    if (a.slice(0, p) === t.slice(0, p) && a.slice(-s) === t.slice(-s)) {
      matches.push({ address: a, prefix: a.slice(0, p), suffix: a.slice(-s) });
    }
  }
  return matches.length
    ? {
        poisoned: true,
        matches,
        reason: `Destination looks like ${matches.length === 1 ? "an address" : "addresses"} you used before (same first ${p} / last ${s} characters) but is DIFFERENT. Possible address poisoning. Compare the full address.`,
      }
    : { poisoned: false, matches, reason: "No lookalike of a recent address detected." };
}

// ---------------------------------------------------------------------------
// Claimable-balance spam / phishing
// ---------------------------------------------------------------------------

export interface ClaimableInput {
  assetCode: string;
  assetIssuer?: string | null;
  amount?: string;
  /** Memo of the creating transaction, if known. */
  memo?: string;
  /** Issuer's home_domain, if set. */
  homeDomain?: string;
  verifiedAssets?: readonly KnownAsset[];
}

export interface SpamResult extends RiskResult {
  spam: boolean;
}

const LURE_PATTERNS: Array<[RegExp, string]> = [
  [/\bstak(e|ing)\b/i, "staking lure"],
  [/\bclaim\b/i, "\"claim\" lure"],
  [/air\s*-?\s*drop/i, "airdrop lure"],
  [/\bprofit/i, "profit lure"],
  [/earn\s+native/i, "\"earn native\" lure"],
  [/\b(reward|bonus|giveaway|free)\b/i, "reward/giveaway lure"],
  [/\b(verify|validate)\s+(your\s+)?wallet\b/i, "wallet-verification phishing"],
];
const URL_RE = /(https?:\/\/|www\.|t\.me\/|\b[a-z0-9-]+\.(com|io|xyz|top|app|net|org|site|online|click|link|finance|cc|vip)\b)/i;

export function classifyClaimableSpam(claimable: ClaimableInput): SpamResult {
  const verified = claimable.verifiedAssets ?? DEFAULT_VERIFIED_ASSETS;
  const issuer = claimable.assetIssuer ?? null;
  const isNative = issuer === null && (claimable.assetCode === "XLM" || claimable.assetCode === "native");
  const isVerified = isNative || verified.some((a) => a.code === claimable.assetCode && a.issuer === issuer);

  const haystack = [claimable.assetCode, claimable.memo ?? "", claimable.homeDomain ?? ""].join(" ");
  const reasons: string[] = [];
  let score = 0;

  for (const [re, label] of LURE_PATTERNS) {
    if (re.test(haystack)) {
      score += 30;
      reasons.push(`Contains ${label}.`);
    }
  }
  if (URL_RE.test(claimable.memo ?? "") || URL_RE.test(claimable.assetCode)) {
    score += 40;
    reasons.push("Contains a URL or domain. Legitimate claimable balances almost never link out.");
  }
  if (!isVerified) {
    score += 20;
    reasons.push("Asset is not on the verified list.");
    const lookalike = findLookalike(claimable.assetCode) ?? ((PROTECTED_ASSET_CODES as readonly string[]).includes(claimable.assetCode) ? claimable.assetCode : undefined);
    if (lookalike) {
      score += 30;
      reasons.push(`Asset impersonates "${lookalike}".`);
    }
  }

  score = Math.min(100, score);
  // An unverified asset alone is "caution". It takes lure text, a URL, or
  // impersonation to count as spam.
  const spam = score >= 50;
  if (reasons.length === 0) reasons.push("No spam signals found.");
  return { score, level: levelFor(score), reasons, spam };
}
