/**
 * Relay configuration from environment variables. Secrets are only held in
 * memory and are never logged or included in error messages.
 */
import { execFileSync } from "node:child_process";
import { Keypair, Networks, StrKey } from "@stellar/stellar-sdk";

export interface RelayConfig {
  network: string; // CLI network name, for display and alias lookup
  rpcUrl: string;
  horizonUrl: string;
  networkPassphrase: string;
  contractId: string;
  safetyLedgers: number;
  port: number;
  statePath: string;
  pollIntervalMs: number;
  startLedger?: number;
  initialLookback: number;
  feeMultiplier: number;
  maxFeeStroops: number;
  classicTimeoutSec: number;
}

type Env = Record<string, string | undefined>;

/**
 * Public ids of the live Testnet deployment. Used only as a fallback when the
 * passphrase is Testnet and neither an env var nor a CLI alias names them, so a
 * fresh clone with no Stellar CLI setup still reads the live contract.
 */
export const TESTNET_DEFAULTS = {
  contractId: "CDH3SMZRIUPR47BKLOIAMC65YYSMP72QH2AADE3MHB457XUQL4XUCLD3",
  xlmSacId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  /** SAC of Circle's Testnet USDC (issuer GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5). */
  usdcSacId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  demoSmartAccountId: "CCZRZDPEUNMEVYSZMLG2EKGSTMM5H6UAVZQY56IYPU2TEFWMFXVB53MP",
  demoCexDest: "GBVJDPXBQUENIO6AMPWB25T4LNSAPVFGHUKN2KITMRIUHMDPKAZ6BXHX",
} as const;

function int(env: Env, name: string, def: number, min = 0): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return def;
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be a non-negative integer`);
  const v = Number(raw);
  if (v < min) throw new Error(`${name} must be >= ${min}`);
  return v;
}

/** Runs the Stellar CLI and returns stdout. Errors never include stdout (it may hold a secret). */
function cli(args: string[], what: string): string {
  try {
    return execFileSync("stellar", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15_000 }).trim();
  } catch {
    throw new Error(`could not resolve ${what} via the stellar CLI`);
  }
}

export function loadConfig(env: Env = process.env): RelayConfig {
  const network = env.STELLAR_NETWORK_NAME || "testnet";
  const networkPassphrase = env.NETWORK_PASSPHRASE || Networks.TESTNET;
  const testnet = networkPassphrase === Networks.TESTNET;
  const contractId =
    env.MEMO_OUTBOX_CONTRACT_ID ||
    tryCli(["contract", "alias", "show", env.MEMO_OUTBOX_ALIAS || "memo_outbox", "--network", network]) ||
    (testnet ? TESTNET_DEFAULTS.contractId : null);
  if (!contractId) throw new Error("MEMO_OUTBOX_CONTRACT_ID is required off Testnet (no CLI alias found)");
  if (!StrKey.isValidContract(contractId)) throw new Error("MEMO_OUTBOX_CONTRACT_ID is not a valid C... contract id");
  const startLedger = env.RELAY_START_LEDGER ? int(env, "RELAY_START_LEDGER", 0, 1) : undefined;
  return {
    network,
    rpcUrl: env.SOROBAN_RPC_URL || "https://soroban-testnet.stellar.org",
    horizonUrl: env.HORIZON_URL || "https://horizon-testnet.stellar.org",
    networkPassphrase,
    contractId,
    safetyLedgers: int(env, "RELAYER_DEADLINE_SAFETY_LEDGERS", 6),
    port: int(env, "RELAY_PORT", 3001, 1),
    statePath: env.RELAY_STATE_PATH || ".relay-state.json",
    pollIntervalMs: int(env, "RELAY_POLL_INTERVAL_MS", 5000, 500),
    ...(startLedger !== undefined ? { startLedger } : {}),
    initialLookback: int(env, "RELAY_INITIAL_LOOKBACK_LEDGERS", 720),
    feeMultiplier: int(env, "RELAY_FEE_MULTIPLIER", 2, 1),
    maxFeeStroops: int(env, "RELAY_MAX_FEE_STROOPS", 10_000, 100),
    classicTimeoutSec: int(env, "RELAY_CLASSIC_TIMEOUT_SEC", 60, 10),
  };
}

/**
 * A keypair from `<secretVar>` in the environment, or (local dev) from the CLI
 * identity named by `<identityVar>` via `stellar keys show`. Held in memory only.
 */
function loadKeypair(env: Env, secretVar: string, identityVar: string, defaultIdentity: string): Keypair {
  const fromEnv = env[secretVar];
  const secret = fromEnv ? fromEnv.trim() : cli(["keys", "show", env[identityVar] || defaultIdentity], `${identityVar} identity`);
  if (!StrKey.isValidEd25519SecretSeed(secret)) {
    throw new Error(fromEnv ? `${secretVar} is not a valid S... secret` : `${identityVar} did not yield a valid secret`);
  }
  return Keypair.fromSecret(secret);
}

/** RELAYER_SECRET_KEY, or CLI identity RELAYER_IDENTITY (default memo-relayer). */
export function loadRelayerKeypair(env: Env = process.env): Keypair {
  return loadKeypair(env, "RELAYER_SECRET_KEY", "RELAYER_IDENTITY", "memo-relayer");
}

/**
 * Like loadRelayerKeypair, but returns null when no key is available, so the
 * relay can start read-only (e.g. a fresh clone with no Stellar CLI identity).
 * A key that IS provided but malformed is still an error.
 */
export function tryLoadRelayerKeypair(env: Env = process.env): { keypair: Keypair } | { keypair: null; reason: string } {
  if (env.RELAY_READ_ONLY === "true") return { keypair: null, reason: "RELAY_READ_ONLY=true" };
  if (env.RELAYER_SECRET_KEY) return { keypair: loadRelayerKeypair(env) };
  try {
    return { keypair: loadRelayerKeypair(env) };
  } catch {
    return { keypair: null, reason: "no relayer key (RELAYER_SECRET_KEY unset and no CLI identity)" };
  }
}

export interface DemoConfig {
  enabled: boolean; // ENABLE_DEMO_TRIGGER=true AND Testnet passphrase
  cooldownMs: number;
  tokenId: string | null;
  /** Optional second demo asset (USDC SAC). Null disables USDC in the demo trigger. */
  usdcTokenId: string | null;
  smartAccountId: string | null;
  cexDest: string | null;
}

function tryCli(args: string[]): string | null {
  try {
    return execFileSync("stellar", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15_000 }).trim() || null;
  } catch {
    return null;
  }
}

/** Public demo settings. Never loads secrets; see loadDemoKeys. */
export function loadDemoConfig(cfg: RelayConfig, env: Env = process.env): DemoConfig {
  const testnet = cfg.networkPassphrase === Networks.TESTNET;
  const enabled = env.ENABLE_DEMO_TRIGGER === "true" && testnet;
  const n = cfg.network;
  // Public Testnet fallbacks apply only on Testnet AND only to the default contract.
  const fallback = testnet && cfg.contractId === TESTNET_DEFAULTS.contractId;
  return {
    enabled,
    cooldownMs: int(env, "DEMO_COOLDOWN_MS", 15_000, 1000),
    tokenId: env.XLM_SAC_ID || tryCli(["contract", "alias", "show", "memo_outbox_xlm_sac", "--network", n]) || (fallback ? TESTNET_DEFAULTS.xlmSacId : null),
    usdcTokenId: env.USDC_SAC_ID || (fallback ? TESTNET_DEFAULTS.usdcSacId : null),
    smartAccountId:
      env.DEMO_SMART_ACCOUNT_ID || tryCli(["contract", "alias", "show", "demo_smart_account", "--network", n]) || (fallback ? TESTNET_DEFAULTS.demoSmartAccountId : null),
    cexDest: env.DEMO_CEX_DEST || tryCli(["keys", "address", "memo-cex-dest"]) || (fallback ? TESTNET_DEFAULTS.demoCexDest : null),
  };
}

/**
 * Demo signing keys, loaded ONLY when the demo trigger is enabled on Testnet.
 * The fee payer (default memo-sender) is required; the smart-account owner
 * (default demo-sa-owner) is optional. Without it the demo falls back to a
 * classic G... sender and labels itself as such.
 */
export function loadDemoKeys(env: Env = process.env): { feePayer: Keypair; owner: Keypair | null } {
  const feePayer = loadKeypair(env, "DEMO_FEE_PAYER_SECRET", "DEMO_FEE_PAYER_IDENTITY", "memo-sender");
  let owner: Keypair | null = null;
  try {
    owner = loadKeypair(env, "DEMO_OWNER_SECRET", "DEMO_OWNER_IDENTITY", "demo-sa-owner");
  } catch {
    owner = null;
  }
  return { feePayer, owner };
}
