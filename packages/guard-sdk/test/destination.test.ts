import { describe, it, expect, vi } from "vitest";
import { Account, Keypair, MuxedAccount, StrKey } from "@stellar/stellar-sdk";
import {
  resolveDestination,
  encodeMuxed,
  decodeMuxed,
  encodeMuxedContract,
  decodeMuxedContract,
  checkSep29MemoRequired,
  SAMPLE_CEX_DIRECTORY,
  lookupCex,
  U64_MAX,
} from "../src/index.js";

const G = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7)).publicKey();
const C = StrKey.encodeContract(Buffer.alloc(32, 0xab));

describe("resolveDestination", () => {
  it("detects G, M, C, W and validates checksums", () => {
    const M = encodeMuxed(G, 42n);
    const W = encodeMuxedContract(C, 42n);
    expect(resolveDestination(G)).toMatchObject({ ok: true, kind: "account", baseAddress: G });
    expect(resolveDestination(M)).toMatchObject({ ok: true, kind: "muxed_account", baseAddress: G, muxedId: 42n });
    expect(resolveDestination(C)).toMatchObject({ ok: true, kind: "contract", baseAddress: C });
    expect(resolveDestination(W)).toMatchObject({ ok: true, kind: "muxed_contract", baseAddress: C, muxedId: 42n });
    expect(W).toHaveLength(69);
  });

  it("rejects bad checksums, secrets, lowercase and junk", () => {
    const flipped = G.slice(0, -1) + (G.endsWith("A") ? "B" : "A");
    expect(resolveDestination(flipped).ok).toBe(false);
    expect(resolveDestination(G.toLowerCase()).ok).toBe(false);
    expect(resolveDestination("").ok).toBe(false);
    expect(resolveDestination("XYZ").ok).toBe(false);
    const sec = resolveDestination(Keypair.random().secret());
    expect(sec.ok).toBe(false);
    if (!sec.ok) expect(sec.error).toMatch(/SECRET/);
  });

  it("trims surrounding whitespace from pasted addresses", () => {
    expect(resolveDestination(`  ${G}\n`)).toMatchObject({ ok: true, baseAddress: G });
  });
});

describe("muxed accounts (M...) with bigint ids", () => {
  it.each([0n, 1n, 2n ** 53n + 1n, U64_MAX - 1n, U64_MAX])("round-trips G + %s", (id) => {
    const M = encodeMuxed(G, id);
    expect(decodeMuxed(M)).toEqual({ baseAddress: G, id });
  });

  it("matches the SDK's independent MuxedAccount encoder", () => {
    const sdkM = new MuxedAccount(new Account(G, "0"), U64_MAX.toString()).accountId();
    expect(encodeMuxed(G, U64_MAX)).toBe(sdkM);
  });

  it("rejects negative, overflow and lossy ids", () => {
    expect(() => encodeMuxed(G, -1n)).toThrow(RangeError);
    expect(() => encodeMuxed(G, U64_MAX + 1n)).toThrow(RangeError);
    expect(() => encodeMuxed(G, 2 ** 64)).toThrow(RangeError); // unsafe JS number
    expect(() => encodeMuxed(G, "12.5")).toThrow(RangeError);
    expect(() => encodeMuxed(C, 1n)).toThrow();
  });
});

describe("CAP-84 muxed contracts (W...)", () => {
  it.each([0n, 7n, U64_MAX])("round-trips C + %s", (id) => {
    const W = encodeMuxedContract(C, id);
    expect(StrKey.isValidMuxedContract(W)).toBe(true);
    expect(decodeMuxedContract(W)).toEqual({ baseAddress: C, id });
  });

  it("uses layout contractId(32) || u64 big-endian(8)", () => {
    const W = encodeMuxedContract(C, 0x0102030405060708n);
    const raw = StrKey.decodeMuxedContract(W);
    expect(raw.length).toBe(40);
    expect(Buffer.from(raw.subarray(0, 32))).toEqual(Buffer.alloc(32, 0xab));
    expect(Buffer.from(raw.subarray(32)).toString("hex")).toBe("0102030405060708");
  });

  it("rejects overflow ids and non-contract bases", () => {
    expect(() => encodeMuxedContract(C, U64_MAX + 1n)).toThrow();
    expect(() => encodeMuxedContract(G, 1n)).toThrow();
  });
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("checkSep29MemoRequired", () => {
  it("detects required (Horizon base64 'MQ==')", async () => {
    const f = vi.fn(async () => jsonResponse(200, { data: { "config.memo_required": "MQ==" } }));
    const r = await checkSep29MemoRequired(G, { fetch: f as typeof fetch, horizonUrl: "https://h.example/" });
    expect(r).toMatchObject({ status: "required", treatAsRequired: true });
    expect(f).toHaveBeenCalledWith(`https://h.example/accounts/${G}`, expect.anything());
  });

  it("detects required in a browser-like runtime without Buffer (regression: must not fail open)", async () => {
    const plain = (async () => ({ ok: true, status: 200, json: async () => ({ data: { "config.memo_required": "MQ==" } }) })) as unknown as typeof fetch;
    const saved = globalThis.Buffer;
    try {
      (globalThis as { Buffer?: unknown }).Buffer = undefined;
      const r = await checkSep29MemoRequired(G, { fetch: plain });
      expect(r).toMatchObject({ status: "required", treatAsRequired: true });
    } finally {
      globalThis.Buffer = saved;
    }
  });

  it("detects optional when the entry is absent or not '1'", async () => {
    const none = await checkSep29MemoRequired(G, { fetch: (async () => jsonResponse(200, { data: {} })) as typeof fetch });
    expect(none).toMatchObject({ status: "not_required", treatAsRequired: false });
    const zero = await checkSep29MemoRequired(G, {
      fetch: (async () => jsonResponse(200, { data: { "config.memo_required": Buffer.from("0").toString("base64") } })) as typeof fetch,
    });
    expect(zero.status).toBe("not_required");
  });

  it("reports account_not_found on 404", async () => {
    const r = await checkSep29MemoRequired(G, { fetch: (async () => jsonResponse(404, {})) as typeof fetch });
    expect(r.status).toBe("account_not_found");
  });

  it("fails safe on timeout", async () => {
    const hang = ((_url: string, init?: RequestInit) =>
      new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))))) as typeof fetch;
    const t0 = Date.now();
    const r = await checkSep29MemoRequired(G, { fetch: hang, timeoutMs: 50 });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r).toMatchObject({ status: "unknown", treatAsRequired: true });
    expect(r.reason).toMatch(/timed out/);
  });

  it("fails safe when unreachable or 5xx", async () => {
    const down = await checkSep29MemoRequired(G, { fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch });
    expect(down).toMatchObject({ status: "unknown", treatAsRequired: true });
    const err = await checkSep29MemoRequired(G, { fetch: (async () => jsonResponse(503, {})) as typeof fetch });
    expect(err).toMatchObject({ status: "unknown", treatAsRequired: true });
  });

  it("does not query for non-G addresses", async () => {
    const f = vi.fn();
    const r = await checkSep29MemoRequired(C, { fetch: f as unknown as typeof fetch });
    expect(f).not.toHaveBeenCalled();
    expect(r.status).toBe("unknown");
  });
});

describe("SAMPLE_CEX_DIRECTORY", () => {
  it("is clearly a demo and has valid placeholder addresses", () => {
    for (const e of SAMPLE_CEX_DIRECTORY) {
      expect(e.name).toMatch(/DEMO/);
      for (const a of e.addresses) expect(StrKey.isValidEd25519PublicKey(a)).toBe(true);
    }
    expect(lookupCex(SAMPLE_CEX_DIRECTORY[0]!.addresses[0]!)?.memoRequired).toBe(true);
    expect(lookupCex(G)).toBeUndefined();
  });
});
