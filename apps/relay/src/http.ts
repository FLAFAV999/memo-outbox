/** Minimal CORS-enabled JSON API on node:http (ready for apps/web). */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { U64_MAX } from "@memo-outbox/guard-sdk";
import type { ChainPort, Relayer } from "./relayer.js";
import type { StateStore } from "./state.js";
import type { RelayRecord } from "./types.js";
import { contractLink, txLink, accountLink } from "./links.js";
import type { DemoService } from "./demo.js";

/** Public, non-secret demo info for GET /demo/config. */
export interface DemoPublicInfo {
  contractId: string;
  xlmSacId: string | null;
  /** Null when USDC is not offered by the demo trigger. */
  usdcSacId?: string | null;
  demoSmartAccountId: string | null;
  demoCexDest: string | null;
  minDeadlineLedgers: number | null;
  recommendedMarginLedgers: number;
}

export interface ApiContext {
  network: string;
  contractId: string;
  /** null in read-only mode. */
  relayerPublicKey: string | null;
  safetyLedgers: number;
  expertBase: string;
  chain: Pick<ChainPort, "getWithdrawal">;
  /** Absent in read-only mode: on-chain reads work, nothing is signed. */
  relayer?: Pick<Relayer, "process">;
  /** Why the relay is read-only (shown on / and /health). */
  readOnlyReason?: string;
  store: StateStore;
  lastLedger: () => number | null;
  demo?: DemoService;
  /** Why the demo trigger is off when `demo` is absent. */
  demoDisabledReason?: string;
  demoInfo?: DemoPublicInfo;
}

/** Endpoint index served at GET /. */
export const ENDPOINTS = [
  { method: "GET", path: "/health", about: "relay status, network, contract, mode" },
  { method: "GET", path: "/withdrawals", about: "withdrawals this relay has seen (local state)" },
  { method: "GET", path: "/withdrawals/:id", about: "on-chain get_withdrawal + relay record + Stellar Expert links" },
  { method: "POST", path: "/relay/:id", about: "process one withdrawal now (needs a relayer key)" },
  { method: "GET", path: "/demo/config", about: "public demo settings; enabled only on Testnet with ENABLE_DEMO_TRIGGER=true" },
  { method: "POST", path: "/demo/withdraw", about: "Testnet-only demo withdrawal, <= 2 XLM or 2 USDC, rate-limited" },
] as const;

const MAX_BODY = 4096;

async function readJson(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw Object.assign(new Error("body too large"), { status: 413 });
    chunks.push(c as Buffer);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("invalid JSON"), { status: 400 });
  }
}

/** JSON with bigint -> string and bytes -> hex. */
export function toJson(v: unknown): string {
  return JSON.stringify(v, (_k, x) => {
    if (typeof x === "bigint") return x.toString();
    if (x instanceof Uint8Array) return Buffer.from(x).toString("hex");
    if (x && typeof x === "object" && (x as { type?: string }).type === "Buffer" && Array.isArray((x as { data?: unknown }).data)) {
      return Buffer.from((x as { data: number[] }).data).toString("hex");
    }
    return x;
  });
}

/** Local record without the signed envelope (bulky, not useful to clients). */
function publicRecord(r: RelayRecord | undefined) {
  if (!r) return null;
  const { classicTxXdr: _omit, ...rest } = r;
  return rest;
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(status === 204 ? undefined : toJson(body));
}

function parseId(s: string): bigint | null {
  if (!/^\d{1,20}$/.test(s)) return null;
  const v = BigInt(s);
  return v <= U64_MAX ? v : null;
}

export async function handle(ctx: ApiContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = req.method ?? "GET";

  if (method === "OPTIONS") return send(res, 204, null);

  const mode = ctx.relayer ? "relayer" : "readOnly";

  if (method === "GET" && path === "/") {
    return send(res, 200, {
      name: "MemoOutbox relay",
      mode,
      ...(ctx.relayer ? {} : { readOnlyReason: ctx.readOnlyReason ?? "no relayer key" }),
      network: ctx.network,
      contractId: ctx.contractId,
      contract: contractLink(ctx.expertBase, ctx.contractId),
      demoTrigger: ctx.demo?.state().enabled ? "enabled" : "disabled",
      endpoints: ENDPOINTS,
    });
  }

  if (method === "GET" && path === "/health") {
    return send(res, 200, {
      ok: true,
      mode,
      network: ctx.network,
      contractId: ctx.contractId,
      relayerPublicKey: ctx.relayerPublicKey,
      lastLedger: ctx.lastLedger(),
      safetyLedgers: ctx.safetyLedgers,
    });
  }

  if (method === "GET" && path === "/withdrawals") {
    return send(res, 200, { withdrawals: ctx.store.all().map(publicRecord) });
  }

  const one = /^\/withdrawals\/([^/]+)$/.exec(path);
  if (method === "GET" && one) {
    const id = parseId(one[1]!);
    if (id === null) return send(res, 400, { error: "invalid id" });
    const onChain = await ctx.chain.getWithdrawal(id);
    const local = ctx.store.get(id);
    if (!onChain && !local) return send(res, 404, { error: "withdrawal not found" });
    return send(res, 200, {
      id: id.toString(),
      onChain,
      relay: publicRecord(local),
      links: {
        contract: contractLink(ctx.expertBase, ctx.contractId),
        destination: onChain ? accountLink(ctx.expertBase, onChain.destG) : null,
        classicPayment: txLink(ctx.expertBase, onChain?.classicTxHash ?? local?.classicTxHash),
        markFulfilled: txLink(ctx.expertBase, local?.fulfillTxHash),
      },
    });
  }

  const relay = /^\/relay\/([^/]+)$/.exec(path);
  if (method === "POST" && relay) {
    const id = parseId(relay[1]!);
    if (id === null) return send(res, 400, { error: "invalid id" });
    if (!ctx.relayer) return send(res, 503, { error: `relay is read-only: ${ctx.readOnlyReason ?? "no relayer key"}` });
    const result = await ctx.relayer.process(id);
    const status = result.action === "not_found" ? 404 : result.action === "busy" ? 409 : result.action === "error" ? 502 : 200;
    return send(res, status, { id: id.toString(), result, relay: publicRecord(ctx.store.get(id)) });
  }

  if (method === "GET" && path === "/demo/config") {
    const st = ctx.demo?.state() ?? { enabled: false as const, reason: ctx.demoDisabledReason ?? "demo trigger not configured" };
    return send(res, 200, {
      enabled: st.enabled,
      ...(st.enabled ? {} : { reason: st.reason }),
      network: ctx.network,
      contractId: ctx.contractId,
      xlmSacId: ctx.demoInfo?.xlmSacId ?? null,
      usdcSacId: ctx.demoInfo?.usdcSacId ?? null,
      demoSmartAccountId: ctx.demoInfo?.demoSmartAccountId ?? null,
      demoCexDest: ctx.demoInfo?.demoCexDest ?? null,
      demoSender: ctx.demo?.senderAddress ?? null,
      demoSenderKind: ctx.demo?.senderKind ?? null,
      minDeadlineLedgers: ctx.demoInfo?.minDeadlineLedgers ?? null,
      recommendedMarginLedgers: ctx.demoInfo?.recommendedMarginLedgers ?? 3,
    });
  }

  if (method === "POST" && path === "/demo/withdraw") {
    if (!ctx.demo) return send(res, 403, { error: ctx.demoDisabledReason ?? "demo trigger disabled (set ENABLE_DEMO_TRIGGER=true)" });
    let body: unknown;
    try {
      body = await readJson(req);
    } catch (e) {
      return send(res, (e as { status?: number }).status ?? 400, { error: (e as Error).message });
    }
    try {
      const r = await ctx.demo.withdraw(body);
      return send(res, r.status, r.body);
    } catch (e) {
      return send(res, 502, { error: `demo submission failed: ${(e as Error).message}` });
    }
  }

  return send(res, 404, { error: "not found" });
}

export function startHttp(ctx: ApiContext, port: number, log?: (m: string, e?: Record<string, unknown>) => void): Server {
  const server = createServer((req, res) => {
    handle(ctx, req, res).catch((e) => {
      log?.("http error", { error: (e as Error).message });
      if (!res.headersSent) send(res, 500, { error: "internal error" });
    });
  });
  server.listen(port);
  return server;
}
