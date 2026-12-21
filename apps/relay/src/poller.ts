/**
 * Polls Soroban RPC `getEvents` for MemoOutbox `created` events
 * (topics ["created", id, sender]) and hands each id to the Relayer.
 *
 * - Progress (`lastLedger`) is persisted only AFTER the whole window has been
 *   processed: at-least-once delivery. Relayer.process is idempotent, so a
 *   replay after a crash is harmless.
 * - If the saved ledger has fallen outside RPC retention, the poller jumps to
 *   the oldest retained ledger and logs it. Pending withdrawals in local state
 *   are retried every tick either way.
 */
import { rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { Relayer } from "./relayer.js";
import type { StateStore } from "./state.js";
import type { RelayStatus } from "./types.js";

/** Max ledgers scanned per tick. endLedger is exclusive in getEvents. */
const MAX_WINDOW = 1000;
const PAGE_LIMIT = 100;
const RETRYABLE: RelayStatus[] = ["seen", "error", "classic_signed", "classic_confirmed"];

export const CREATED_TOPIC = xdr.ScVal.scvSymbol("created").toXDR("base64");

export interface PollerOptions {
  contractId: string;
  intervalMs: number;
  /** Used only when there is no saved progress. */
  startLedger?: number;
  initialLookback: number;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export class EventPoller {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  lastLatestLedger: number | null = null;

  constructor(
    private readonly server: rpc.Server,
    private readonly store: StateStore,
    private readonly relayer: Relayer,
    private readonly o: PollerOptions,
  ) {}

  start() {
    const loop = async () => {
      await this.tick().catch((e) => this.o.log?.("poll tick failed", { error: (e as Error).message }));
      this.timer = setTimeout(loop, this.o.intervalMs);
    };
    void loop();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const latest = (await this.server.getLatestLedger()).sequence;
      this.lastLatestLedger = latest;
      const saved = this.store.lastLedger();
      let start = saved !== null ? saved + 1 : (this.o.startLedger ?? Math.max(1, latest - this.o.initialLookback));
      if (start <= latest) {
        const end = Math.min(start + MAX_WINDOW, latest + 1);
        let events: rpc.Api.EventResponse[];
        try {
          events = await this.fetchWindow(start, end);
        } catch (e) {
          const oldest = await this.oldestRetained(e);
          if (oldest === null || oldest <= start) throw e;
          this.o.log?.("start ledger outside RPC retention; skipping ahead", { from: start, to: oldest });
          start = oldest;
          events = await this.fetchWindow(start, Math.min(start + MAX_WINDOW, latest + 1));
        }
        for (const ev of events) {
          const id = scValToNative(ev.topic[1]!) as bigint;
          if (!this.store.get(id)) {
            this.store.upsert(id, { status: "seen" });
            this.o.log?.("created event", { id: id.toString(), ledger: ev.ledger, tx: ev.txHash });
          }
          await this.relayer.process(id);
        }
        this.store.setLastLedger(Math.min(start + MAX_WINDOW, latest + 1) - 1);
      }
      // Retry anything not yet final (crash recovery, transient errors).
      for (const rec of this.store.all()) {
        if (RETRYABLE.includes(rec.status)) await this.relayer.process(BigInt(rec.id));
      }
    } finally {
      this.running = false;
    }
  }

  private async fetchWindow(startLedger: number, endLedger: number): Promise<rpc.Api.EventResponse[]> {
    const filters: rpc.Api.EventFilter[] = [
      { type: "contract", contractIds: [this.o.contractId], topics: [[CREATED_TOPIC, "*", "*"]] },
    ];
    const out: rpc.Api.EventResponse[] = [];
    let res = await this.server.getEvents({ startLedger, endLedger, filters, limit: PAGE_LIMIT });
    out.push(...res.events);
    while (res.events.length === PAGE_LIMIT) {
      res = await this.server.getEvents({ cursor: res.cursor, filters, limit: PAGE_LIMIT });
      out.push(...res.events);
    }
    return out;
  }

  /** Oldest ledger RPC still retains, parsed from the error or from getHealth. */
  private async oldestRetained(e: unknown): Promise<number | null> {
    const m = /ledger range:?\s*(\d+)\s*-\s*(\d+)/i.exec(String((e as Error)?.message ?? e));
    if (m) return Number(m[1]);
    try {
      return (await this.server.getHealth()).oldestLedger;
    } catch {
      return null;
    }
  }
}
