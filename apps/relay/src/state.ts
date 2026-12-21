/**
 * Crash-safe JSON state. Each write goes to a temp file, is fsync'd, then
 * renamed over the old file. rename() is atomic on POSIX, so a crash leaves
 * either the old state or the new one, never a half-written file.
 */
import { existsSync, readFileSync, writeFileSync, renameSync, openSync, fsyncSync, closeSync } from "node:fs";
import type { RelayRecord } from "./types.js";

export interface RelayStateFile {
  version: 1;
  /** Last ledger fully scanned for `created` events. */
  lastLedger: number | null;
  withdrawals: Record<string, RelayRecord>;
}

export interface StateStore {
  get(id: bigint | string): RelayRecord | undefined;
  upsert(id: bigint | string, patch: Partial<Omit<RelayRecord, "id" | "updatedAt">>): RelayRecord;
  all(): RelayRecord[];
  lastLedger(): number | null;
  setLastLedger(l: number): void;
}

const blank = (id: string): RelayRecord => ({
  id,
  status: "seen",
  classicTxHash: null,
  classicTxXdr: null,
  classicMaxTime: null,
  fulfillTxHash: null,
  updatedAt: new Date().toISOString(),
  lastError: null,
});

export class MemoryStateStore implements StateStore {
  protected data: RelayStateFile = { version: 1, lastLedger: null, withdrawals: {} };
  get(id: bigint | string) {
    return this.data.withdrawals[String(id)];
  }
  upsert(id: bigint | string, patch: Partial<Omit<RelayRecord, "id" | "updatedAt">>) {
    const key = String(id);
    const rec: RelayRecord = { ...(this.data.withdrawals[key] ?? blank(key)), ...patch, id: key, updatedAt: new Date().toISOString() };
    this.data.withdrawals[key] = rec;
    this.persist();
    return rec;
  }
  /** Newest (highest id) first. */
  all() {
    return Object.values(this.data.withdrawals).sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1));
  }
  lastLedger() {
    return this.data.lastLedger;
  }
  setLastLedger(l: number) {
    this.data.lastLedger = l;
    this.persist();
  }
  protected persist(): void {}
}

export class FileStateStore extends MemoryStateStore {
  constructor(private readonly path: string) {
    super();
    if (existsSync(path)) {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as RelayStateFile;
      if (parsed.version !== 1) throw new Error(`unsupported state version in ${path}`);
      this.data = parsed;
    }
  }
  protected override persist(): void {
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    const fd = openSync(tmp, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, this.path);
  }
}
