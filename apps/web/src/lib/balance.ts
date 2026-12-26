/**
 * Live Testnet XLM / USDC balance for the active address. Read-only: public endpoints, no keys.
 *   G… → Horizon /accounts/:id (native line, or the USDC trustline)
 *   C… → Soroban RPC getLedgerEntries on the asset SAC's Balance(address) entry
 */
import { Address, xdr, scValToNative } from "@stellar/stellar-sdk/base";
import { HORIZON_URL, IDS, SOROBAN_RPC_URL } from "../config";

export type BalanceAsset = "XLM" | "USDC";

export type BalanceResult =
  | { kind: "ok"; stroops: bigint; via: "Horizon" | "Soroban RPC" }
  /** G… account does not exist on Testnet yet. */
  | { kind: "unfunded" }
  /** C… has no live balance entry for this SAC: it reports 0. */
  | { kind: "no_entry" }
  /** G… exists but has no trustline for this asset, so it cannot hold it yet. */
  | { kind: "no_trustline" };

type HorizonLine = { asset_type: string; asset_code?: string; asset_issuer?: string; balance: string };

/** "17.5000000" → 175000000n. Exact (no floats); null if not a plain decimal. */
export function decimalToStroops(s: string): bigint | null {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(s.trim());
  if (!m) return null;
  return BigInt(m[1]!) * 10_000_000n + BigInt((m[2] ?? "").padEnd(7, "0"));
}

/** Native balance from a Horizon account JSON, or null if it has none. */
export function nativeFromHorizon(account: { balances?: { asset_type: string; balance: string }[] }): bigint | null {
  const line = account.balances?.find((b) => b.asset_type === "native");
  return line ? decimalToStroops(line.balance) : null;
}

/** USDC (Circle Testnet issuer) trustline balance; null when there is no trustline. */
export function usdcFromHorizon(account: { balances?: HorizonLine[] }): bigint | null {
  const line = account.balances?.find((b) => b.asset_code === "USDC" && b.asset_issuer === IDS.usdcIssuer);
  return line ? decimalToStroops(line.balance) : null;
}

export async function fetchXlmBalance(address: string): Promise<BalanceResult> {
  return fetchBalance(address, "XLM");
}

export async function fetchBalance(address: string, asset: BalanceAsset): Promise<BalanceResult> {
  return address.startsWith("C") ? contractBalance(address, asset === "USDC" ? IDS.usdcSac : IDS.xlmSac) : accountBalance(address, asset);
}

async function accountBalance(g: string, asset: BalanceAsset): Promise<BalanceResult> {
  const res = await fetch(`${HORIZON_URL}/accounts/${encodeURIComponent(g)}`, { signal: AbortSignal.timeout(6000) });
  if (res.status === 404) return { kind: "unfunded" };
  if (!res.ok) throw new Error(`Horizon HTTP ${res.status}`);
  const account = (await res.json()) as { balances?: HorizonLine[] };
  if (asset === "USDC") {
    const usdc = usdcFromHorizon(account);
    return usdc === null ? { kind: "no_trustline" } : { kind: "ok", stroops: usdc, via: "Horizon" };
  }
  const stroops = nativeFromHorizon(account);
  if (stroops === null) throw new Error("Horizon returned no native balance");
  return { kind: "ok", stroops, via: "Horizon" };
}

async function contractBalance(c: string, sac: string): Promise<BalanceResult> {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(sac).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Balance"), new Address(c).toScVal()]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const res = await fetch(SOROBAN_RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLedgerEntries", params: { keys: [key.toXDR("base64")] } }),
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error(`Soroban RPC HTTP ${res.status}`);
  const body = (await res.json()) as { result?: { entries?: { xdr: string }[] }; error?: { message?: string } };
  if (body.error || !body.result) throw new Error(body.error?.message ?? "Soroban RPC error");
  const entry = body.result.entries?.[0];
  if (!entry) return { kind: "no_entry" };
  const data = xdr.LedgerEntryData.fromXDR(entry.xdr, "base64") as unknown as { contractData: { val: xdr.ScVal } };
  const val = scValToNative(data.contractData.val) as { amount?: bigint };
  if (typeof val.amount !== "bigint") throw new Error("Unexpected SAC balance entry");
  return { kind: "ok", stroops: val.amount, via: "Soroban RPC" };
}
