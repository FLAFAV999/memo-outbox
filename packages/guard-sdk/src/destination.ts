/**
 * Destination resolution and validation for Stellar StrKey addresses.
 *
 * Verified against @stellar/stellar-sdk 17.5.0 (Protocol 30):
 *  - `M...` (SEP-23 muxed account): 40 raw bytes = 32-byte ed25519 key || u64 id (big-endian), 69 chars.
 *  - `W...` (CAP-84 muxed contract): 40 raw bytes = 32-byte contract id || u64 id (big-endian), 69 chars.
 *    The SDK exports `StrKey.encodeMuxedContract / decodeMuxedContract / isValidMuxedContract`
 *    and `encodeMuxedContractAddress(C, id)`. It has no top-level decode helper for W, so we
 *    unpack it here with the same layout as the SDK's internal `unpackMuxedContract`.
 */
import { StrKey, encodeMuxedContractAddress } from "@stellar/stellar-sdk/base";

export const U64_MAX = (1n << 64n) - 1n;

export type DestinationKind =
  | "account" //        G... classic ed25519 account
  | "muxed_account" //  M... SEP-23 muxed account (G + u64 id)
  | "contract" //       C... Soroban contract / smart account
  | "muxed_contract"; // W... CAP-84 muxed contract (C + u64 id)

export interface ResolvedDestination {
  ok: true;
  input: string;
  kind: DestinationKind;
  /** The underlying G... or C... address. */
  baseAddress: string;
  /** Muxed sub-account id for M... / W... */
  muxedId?: bigint;
  /** Notes for the UI about how to route a payment to this destination. */
  notes: string[];
}

export interface DestinationError {
  ok: false;
  input: string;
  error: string;
}

export type DestinationResult = ResolvedDestination | DestinationError;

/** Detect the StrKey type of `input` and validate its CRC16 checksum. */
export function resolveDestination(input: string): DestinationResult {
  const raw = typeof input === "string" ? input : "";
  const addr = raw.trim();
  const fail = (error: string): DestinationError => ({ ok: false, input: raw, error });

  if (addr.length === 0) return fail("Destination is empty.");
  if (addr !== addr.toUpperCase()) {
    return fail("Stellar addresses are upper-case base32. Lower-case characters suggest a typo or a tampered address.");
  }

  switch (addr[0]) {
    case "G":
      if (!StrKey.isValidEd25519PublicKey(addr)) return fail("Invalid G... account (bad length or checksum).");
      return {
        ok: true,
        input: raw,
        kind: "account",
        baseAddress: addr,
        notes: ["Classic account. Exchanges usually need a memo for G... deposit addresses."],
      };
    case "M": {
      if (!StrKey.isValidMed25519PublicKey(addr)) return fail("Invalid M... muxed account (bad length or checksum).");
      const { baseAddress, id } = decodeMuxed(addr);
      return {
        ok: true,
        input: raw,
        kind: "muxed_account",
        baseAddress,
        muxedId: id,
        notes: ["Muxed account: the sub-account id is built into the address, so no separate memo is needed."],
      };
    }
    case "C":
      if (!StrKey.isValidContract(addr)) return fail("Invalid C... contract address (bad length or checksum).");
      return {
        ok: true,
        input: raw,
        kind: "contract",
        baseAddress: addr,
        notes: ["Soroban contract / smart account. Classic memos do not apply. Use a direct token transfer."],
      };
    case "W": {
      if (!StrKey.isValidMuxedContract(addr)) return fail("Invalid W... muxed contract (bad length or checksum).");
      const { baseAddress, id } = decodeMuxedContract(addr);
      return {
        ok: true,
        input: raw,
        kind: "muxed_contract",
        baseAddress,
        muxedId: id,
        notes: ["CAP-84 muxed contract address: contract id plus a u64 sub-id. No separate memo needed."],
      };
    }
    case "S":
      return fail("This is a SECRET key (S...). Never paste or share it. It is not a destination.");
    default:
      return fail("Unrecognised address type. Expected G..., M..., C... or W....");
  }
}

/** Parse a u64 from bigint / decimal string / safe integer, rejecting anything lossy or out of range. */
export function toU64(id: bigint | string | number): bigint {
  let v: bigint;
  if (typeof id === "bigint") v = id;
  else if (typeof id === "number") {
    if (!Number.isSafeInteger(id)) throw new RangeError("Numeric id is not a safe integer. Pass a bigint or decimal string.");
    v = BigInt(id);
  } else if (typeof id === "string" && /^\d+$/.test(id.trim())) v = BigInt(id.trim());
  else throw new RangeError("id must be an unsigned decimal integer.");
  if (v < 0n || v > U64_MAX) throw new RangeError(`id out of u64 range [0, ${U64_MAX}]`);
  return v;
}

function pack40(key32: Uint8Array, id: bigint): Uint8Array {
  if (key32.length !== 32) throw new Error("expected 32-byte key");
  const raw = new Uint8Array(40);
  raw.set(key32, 0);
  new DataView(raw.buffer).setBigUint64(32, id, false); // big-endian
  return raw;
}

function unpack40(raw: Uint8Array): { key: Uint8Array; id: bigint } {
  if (raw.length !== 40) throw new Error("expected 40-byte muxed payload");
  return {
    key: raw.subarray(0, 32),
    id: new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getBigUint64(32, false),
  };
}

/** G... + u64 id -> M... */
export function encodeMuxed(gAddress: string, id: bigint | string | number): string {
  if (!StrKey.isValidEd25519PublicKey(gAddress)) throw new Error("gAddress must be a valid G... account");
  return StrKey.encodeMed25519PublicKey(pack40(StrKey.decodeEd25519PublicKey(gAddress), toU64(id)));
}

/** M... -> { baseAddress: G..., id } */
export function decodeMuxed(mAddress: string): { baseAddress: string; id: bigint } {
  if (!StrKey.isValidMed25519PublicKey(mAddress)) throw new Error("mAddress must be a valid M... muxed account");
  const { key, id } = unpack40(StrKey.decodeMed25519PublicKey(mAddress));
  return { baseAddress: StrKey.encodeEd25519PublicKey(key), id };
}

/** C... + u64 id -> W... (CAP-84). Uses the SDK's own encoder. */
export function encodeMuxedContract(cAddress: string, id: bigint | string | number): string {
  if (!StrKey.isValidContract(cAddress)) throw new Error("cAddress must be a valid C... contract");
  return encodeMuxedContractAddress(cAddress, toU64(id).toString());
}

/** W... -> { baseAddress: C..., id } (CAP-84) */
export function decodeMuxedContract(wAddress: string): { baseAddress: string; id: bigint } {
  if (!StrKey.isValidMuxedContract(wAddress)) throw new Error("wAddress must be a valid W... muxed contract");
  const { key, id } = unpack40(StrKey.decodeMuxedContract(wAddress));
  return { baseAddress: StrKey.encodeContract(key), id };
}

// ---------------------------------------------------------------------------
// SEP-29: account memo requirement
// ---------------------------------------------------------------------------

export type Sep29Status = "required" | "not_required" | "account_not_found" | "unknown";

export interface Sep29Result {
  status: Sep29Status;
  /** True when it is safest to require a memo (required, or we could not tell). */
  treatAsRequired: boolean;
  reason: string;
}

export interface Sep29Options {
  horizonUrl?: string;
  /** Injectable fetch, for tests and for non-Node runtimes. */
  fetch?: typeof fetch;
  /** Hard cap on the lookup. Default 2500 ms. This guard never waits on a long timer. */
  timeoutMs?: number;
}

export const HORIZON_TESTNET = "https://horizon-testnet.stellar.org";
export const HORIZON_MAINNET = "https://horizon.stellar.org";

/**
 * SEP-29: an account signals that incoming payments need a memo by setting the
 * data entry `config.memo_required` to "1". Horizon returns data values
 * **base64-encoded** ("1" -> "MQ=="), so we decode before comparing.
 *
 * Fails safe: if Horizon is slow or unreachable we return `unknown` with
 * `treatAsRequired: true`.
 */
export async function checkSep29MemoRequired(gAddress: string, options: Sep29Options = {}): Promise<Sep29Result> {
  if (!StrKey.isValidEd25519PublicKey(gAddress)) {
    return { status: "unknown", treatAsRequired: true, reason: "Not a valid G... account. SEP-29 applies to G... accounts only." };
  }
  const base = (options.horizonUrl ?? HORIZON_TESTNET).replace(/\/+$/, "");
  const doFetch = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 2500;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await doFetch(`${base}/accounts/${gAddress}`, { signal: ctrl.signal, headers: { Accept: "application/json" } });
    if (res.status === 404) {
      return { status: "account_not_found", treatAsRequired: false, reason: "Destination account does not exist on this network." };
    }
    if (!res.ok) {
      return { status: "unknown", treatAsRequired: true, reason: `Horizon responded HTTP ${res.status}. Assuming a memo is required.` };
    }
    const body = (await res.json()) as { data?: Record<string, string> };
    const rawVal = body?.data?.["config.memo_required"];
    if (rawVal !== undefined && decodeDataValue(rawVal) === "1") {
      return { status: "required", treatAsRequired: true, reason: "Account sets SEP-29 config.memo_required = 1." };
    }
    return { status: "not_required", treatAsRequired: false, reason: "Account does not set SEP-29 config.memo_required." };
  } catch (err) {
    const aborted = ctrl.signal.aborted || (err as Error)?.name === "AbortError";
    return {
      status: "unknown",
      treatAsRequired: true,
      reason: aborted
        ? `Horizon lookup timed out after ${timeoutMs} ms. Assuming a memo is required.`
        : `Horizon unreachable (${(err as Error)?.message ?? "error"}). Assuming a memo is required.`,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Decode a Horizon base64 data value. Uses `atob` (browsers and Node >= 16),
 * not `Buffer`: browsers have no `Buffer`, and catching that ReferenceError
 * here would silently turn "memo required" into "not required" (fail-open).
 */
function decodeDataValue(v: string): string {
  if (v === "1") return "1"; // tolerate already-decoded values from mocks / proxies
  try {
    return atob(v);
  } catch {
    return ""; // not valid base64: treat as not "1"
  }
}

// ---------------------------------------------------------------------------
// Sample exchange directory
// ---------------------------------------------------------------------------

export interface CexEntry {
  name: string;
  memoType: "id" | "text";
  memoRequired: true;
  /** DEMO PLACEHOLDERS: derived from sha256("memo-outbox:demo-cex:<name>"). NOT real exchange wallets. */
  addresses: string[];
}

/**
 * DEMO/SAMPLE DIRECTORY — not an exhaustive registry.
 *
 * The addresses below are deterministic placeholders that belong to nobody.
 * They exist only so the UI and tests can show "this is a known exchange,
 * a memo is required". A production build must load deposit addresses from
 * each exchange's official deposit page or a maintained registry.
 */
export const SAMPLE_CEX_DIRECTORY: readonly CexEntry[] = Object.freeze([
  { name: "Binance (DEMO)", memoType: "id", memoRequired: true, addresses: ["GDXVL3KV4J5PSEIYVAYV7BE2ZXKUDQIWQ2V5U6H7S3B5RZCL2AIA75UY"] },
  { name: "Coinbase (DEMO)", memoType: "id", memoRequired: true, addresses: ["GAC6JJNROHPBANTRS7UYV62WXAKNBJKVTIPJ7QJ5Q5ODUKOXU7IVAGVQ"] },
  { name: "Bybit (DEMO)", memoType: "id", memoRequired: true, addresses: ["GDFZ23C3YSYEHNJFP3I77QFHCO535RTNUOATTECP2NMYUVMOAHL7F6TJ"] },
  { name: "Kraken (DEMO)", memoType: "id", memoRequired: true, addresses: ["GAK2U7Y5G3HL5WGPWFK4L2EOO6PGYPO73TSVUOFTAYTJHSLRHYFF6FCI"] },
] as const);

export function lookupCex(address: string, directory: readonly CexEntry[] = SAMPLE_CEX_DIRECTORY): CexEntry | undefined {
  return directory.find((e) => e.addresses.includes(address.trim()));
}
