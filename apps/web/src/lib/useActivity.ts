import { useCallback, useEffect, useState } from "react";
import { relay } from "./relay";
import { newestRecords, toActivityRow, type ActivityRow } from "./activity";

export type ActivityState = { phase: "loading" } | { phase: "offline"; message: string } | { phase: "done"; rows: ActivityRow[]; total: number };

/** Withdrawals the relay has seen (GET /withdrawals), newest first, each joined with its on-chain detail. */
export function useActivity(refreshKey = 0, limit = 6) {
  const [state, setState] = useState<ActivityState>({ phase: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [manual, setManual] = useState(0);
  const refresh = useCallback(() => setManual((n) => n + 1), []);

  useEffect(() => {
    let live = true;
    setRefreshing(true);
    (async () => {
      try {
        const { withdrawals } = await relay.withdrawals();
        const recs = newestRecords(withdrawals, limit);
        const views = await Promise.allSettled(recs.map((r) => relay.withdrawal(r.id)));
        if (!live) return;
        const rows = recs.map((r, i) => {
          const v = views[i];
          return toActivityRow(r, v?.status === "fulfilled" ? v.value : null);
        });
        setState({ phase: "done", rows, total: withdrawals.length });
      } catch (e) {
        if (live) setState({ phase: "offline", message: (e as Error).message });
      } finally {
        if (live) setRefreshing(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [refreshKey, manual, limit]);

  return { state, refreshing, refresh };
}
