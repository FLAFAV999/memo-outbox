import { useCallback, useEffect, useState } from "react";
import type { BalanceAsset, BalanceResult } from "./balance";

export type BalanceState = { phase: "loading" } | { phase: "done"; result: BalanceResult } | { phase: "error"; message: string };

export interface Balance {
  state: BalanceState;
  refreshing: boolean;
  refresh: () => void;
  isC: boolean;
  /** Which asset this balance is for. Absent means XLM. */
  asset?: BalanceAsset;
}

/** Live Testnet XLM balance for one address. Re-reads when `refreshKey` changes. Never invents a value. */
export function useXlmBalance(address: string, refreshKey = 0): Balance {
  return useTokenBalance(address, "XLM", refreshKey);
}

/** Live Testnet balance of XLM or USDC for one address. */
export function useTokenBalance(address: string, asset: BalanceAsset, refreshKey = 0): Balance {
  const [state, setState] = useState<BalanceState>({ phase: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [manual, setManual] = useState(0);

  // A new address never shows the previous account's balance.
  useEffect(() => setState({ phase: "loading" }), [address]);

  useEffect(() => {
    let live = true;
    setRefreshing(true);
    // Lazy: the XDR encoder for the SAC lookup stays out of the main bundle.
    import("./balance")
      .then((b) => b.fetchBalance(address, asset))
      .then((result) => live && setState({ phase: "done", result }))
      .catch((e: Error) => live && setState({ phase: "error", message: e.message }))
      .finally(() => live && setRefreshing(false));
    return () => {
      live = false;
    };
  }, [address, asset, refreshKey, manual]);

  const refresh = useCallback(() => setManual((n) => n + 1), []);
  return { state, refreshing, refresh, isC: address.startsWith("C"), asset };
}

export function balanceSource(state: BalanceState, isC: boolean, asset: BalanceAsset = "XLM"): string {
  if (state.phase === "loading") return isC ? `Reading ${asset} SAC balance…` : "Reading Horizon…";
  if (state.phase === "error") return `${isC ? "Soroban RPC" : "Horizon"} unreachable`;
  const r = state.result;
  if (r.kind === "unfunded") return "Account not found on Testnet";
  if (r.kind === "no_entry") return `No ${asset} SAC balance entry (reads as 0)`;
  if (r.kind === "no_trustline") return `No ${asset} trustline on this account`;
  return r.via === "Soroban RPC" ? `Live · Soroban RPC · ${asset} SAC` : "Live · Horizon";
}

/** Spendable base units, or null while unknown. "No entry" and "no trustline" both hold 0. */
export function spendable(state: BalanceState): bigint | null {
  if (state.phase !== "done") return null;
  const r = state.result;
  return r.kind === "ok" ? r.stroops : r.kind === "unfunded" ? null : 0n;
}
