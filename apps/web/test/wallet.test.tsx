import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import { AccountCard, AccountHero } from "../src/components/Account";
import App, { parseRoute } from "../src/App";
import { Home } from "../src/screens/Home";
import type { Balance } from "../src/lib/useBalance";
import { ActivityList, RecentActivity } from "../src/components/RecentActivity";
import { decimalToStroops, nativeFromHorizon, usdcFromHorizon } from "../src/lib/balance";
import { AssetList, AssetPicker, BalanceChip } from "../src/components/Account";
import { balanceSource, spendable } from "../src/lib/useBalance";
import { fmtXlm } from "../src/lib/format";
import { countByStatus, dayLabel, filterRows, groupByDay, memoSummary, newestRecords, sumByAsset, toActivityRow, assetCode } from "../src/lib/activity";
import { BalanceCard } from "../src/components/Account";
import { ActivityScreen } from "../src/screens/Activity";
import { EXPERT, IDS } from "../src/config";
import type { RelayRecord, WithdrawalView } from "../src/lib/relay";

const rec = (id: string, status = "seen", classicTxHash: string | null = null): RelayRecord => ({ id, status, classicTxHash, fulfillTxHash: null, updatedAt: "2026-12-01T00:00:00Z", lastError: null });

// Shape of withdrawal #3 on Testnet (README / PROOF_TXS); used only as a test fixture.
const CLASSIC_3 = "686fc9a8d6077ec9e55cfe2c92ee1b254ffac535d06da74ab520f99bf382c4df";
const view3: WithdrawalView = {
  id: "3",
  onChain: { id: "3", sender: IDS.demoSmartAccount, token: IDS.xlmSac, amount: "20000000", destG: IDS.cexDest, memo: { kind: "Text", value: "smart-acct-demo" }, deadlineLedger: 1, status: "Fulfilled", classicTxHash: CLASSIC_3 },
  relay: null,
  links: { contract: `${EXPERT}/contract/${IDS.memoOutbox}`, destination: null, classicPayment: null, markFulfilled: null },
};

describe("balance helpers", () => {
  it("parses Horizon decimals exactly and formats stroops", () => {
    expect(decimalToStroops("17.5000000")).toBe(175_000_000n);
    expect(decimalToStroops("0.0000001")).toBe(1n);
    expect(decimalToStroops("1e5")).toBeNull();
    expect(nativeFromHorizon({ balances: [{ asset_type: "credit_alphanum4", balance: "9" }, { asset_type: "native", balance: "9999.9999900" }] })).toBe(99_999_999_900n);
    expect(nativeFromHorizon({ balances: [] })).toBeNull();
    expect(fmtXlm(170_000_000n)).toBe("17");
    expect(fmtXlm("12345678")).toBe("1.2345678");
    expect(fmtXlm(0n)).toBe("0");
  });
});

describe("USDC balance", () => {
  const usdcLine = (issuer: string, balance: string) => ({ asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: issuer, balance });
  it("reads only the Circle Testnet USDC trustline from Horizon", () => {
    expect(usdcFromHorizon({ balances: [{ asset_type: "native", balance: "5" }, usdcLine(IDS.usdcIssuer, "1.5000000")] })).toBe(15_000_000n);
    // A look-alike "USDC" from another issuer is not USDC.
    expect(usdcFromHorizon({ balances: [usdcLine("GAM7LGNZY2KESMR3GETDKZLD65IMQ244MUWVFZLRPNWPAOOOTACEWPBW", "999")] })).toBeNull();
    expect(usdcFromHorizon({ balances: [] })).toBeNull();
  });

  it("spendable and labels are honest about missing entries and trustlines", () => {
    expect(spendable({ phase: "loading" })).toBeNull();
    expect(spendable({ phase: "done", result: { kind: "no_trustline" } })).toBe(0n);
    expect(spendable({ phase: "done", result: { kind: "no_entry" } })).toBe(0n);
    expect(spendable({ phase: "done", result: { kind: "unfunded" } })).toBeNull();
    expect(balanceSource({ phase: "done", result: { kind: "ok", stroops: 1n, via: "Soroban RPC" } }, true, "USDC")).toBe("Live · Soroban RPC · USDC SAC");
    expect(balanceSource({ phase: "done", result: { kind: "no_trustline" } }, false, "USDC")).toBe("No USDC trustline on this account");
  });
});

describe("activity helpers", () => {
  it("sorts newest first by numeric id and caps", () => {
    expect(newestRecords([rec("2"), rec("10"), rec("9"), rec("1")], 3).map((r) => r.id)).toEqual(["10", "9", "2"]);
  });

  it("maps a fulfilled withdrawal to a payment-tx link", () => {
    const row = toActivityRow(rec("3", "fulfilled", CLASSIC_3), view3);
    expect(row).toMatchObject({ id: "3", status: "Fulfilled", amount: "2", asset: "XLM", memo: "“smart-acct-demo”", dest: IDS.cexDest });
    expect(row.link).toEqual({ href: `${EXPERT}/tx/${CLASSIC_3}`, label: "payment tx" });
  });

  it("falls back to relay status and contract link without on-chain detail", () => {
    const row = toActivityRow(rec("7", "classic_signed"), null);
    expect(row).toMatchObject({ status: "Pending", amount: null, asset: null, memo: null, relayStatus: "classic_signed" });
    expect(row.link).toEqual({ href: `${EXPERT}/contract/${IDS.memoOutbox}`, label: "contract" });
    expect(toActivityRow(rec("2", "refunded"), null).status).toBe("Refunded");
  });

  it("labels USDC withdrawals with their own asset and never mixes totals", () => {
    const usdc: WithdrawalView = { ...view3, id: "5", onChain: { ...view3.onChain!, id: "5", token: IDS.usdcSac, amount: "10000000", memo: { kind: "Text", value: "usdc-demo" } } };
    const r5 = toActivityRow(rec("5", "fulfilled"), usdc);
    const r3 = toActivityRow(rec("3", "fulfilled", CLASSIC_3), view3);
    expect(r5).toMatchObject({ amount: "1", asset: "USDC" });
    expect(assetCode(IDS.xlmSac)).toBe("XLM");
    expect(assetCode(IDS.memoOutbox)).toBe("CDH3…CLD3");
    expect(sumByAsset([r5, r3], "Fulfilled")).toEqual([{ asset: "USDC", stroops: 10_000_000n }, { asset: "XLM", stroops: 20_000_000n }]);
    expect(renderToString(<ActivityList rows={[r5]} />)).toContain("−1 USDC");
  });

  it("summarises memos compactly", () => {
    expect(memoSummary({ kind: "Id", value: "987654321012345" })).toBe("ID 987654321012345");
    expect(memoSummary({ kind: "None" })).toBe("no memo");
    expect(memoSummary({ kind: "Hash", value: "ab".repeat(32) })).toBe("HASH ababab…abab");
  });

  it("groups by local day and filters / totals only the loaded rows", () => {
    const now = new Date(2026, 11, 25, 15, 0);
    const at = (d: number, h: number) => new Date(2026, 11, d, h, 30).toISOString();
    expect(dayLabel(at(25, 9), now)).toBe("Today");
    expect(dayLabel(at(24, 23), now)).toBe("Yesterday");
    expect(dayLabel(at(20, 9), now)).toBe("Dec 20, 2026");
    expect(dayLabel("not a date", now)).toBe("");
    const r3 = { ...toActivityRow(rec("3", "fulfilled", CLASSIC_3), view3), updatedAt: at(25, 10) };
    const r2 = { ...toActivityRow(rec("2", "refunded"), null), updatedAt: at(25, 8) };
    const r1 = { ...toActivityRow(rec("1"), null), updatedAt: at(20, 8) };
    const rows = [r3, r2, r1];
    expect(groupByDay(rows, now).map((g) => [g.day, g.rows.map((r) => r.id)])).toEqual([["Today", ["3", "2"]], ["Dec 20, 2026", ["1"]]]);
    expect(countByStatus(rows)).toEqual({ all: 3, Fulfilled: 1, Pending: 1, Refunded: 1 });
    expect(filterRows(rows, "Refunded").map((r) => r.id)).toEqual(["2"]);
    expect(filterRows(rows, "all")).toHaveLength(3);
    expect(sumByAsset(rows, "Fulfilled")).toEqual([{ asset: "XLM", stroops: 20_000_000n }]);
    expect(r3.classicHref).toBe(`${EXPERT}/tx/${CLASSIC_3}`);
  });
});

const loading: Balance = { state: { phase: "loading" }, refreshing: true, refresh: () => {}, isC: true };
const loaded = (stroops: bigint): Balance => ({ state: { phase: "done", result: { kind: "ok", stroops, via: "Soroban RPC" } }, refreshing: false, refresh: () => {}, isC: true });

describe("wallet shell render", () => {
  it("hero: honest label, short C… address, explorer link, DEMO label, actions; no balance until read", () => {
    const html = renderToString(<AccountHero address={IDS.demoSmartAccount} connected={false} balance={loading} />);
    expect(html).toContain("Reference Smart Account Client");
    expect(html).toContain("never holds your keys");
    expect(html).toContain("CCZR…53MP");
    expect(html).toContain(`${EXPERT}/contract/${IDS.demoSmartAccount}`);
    expect(html).toContain("DEMO ONLY, not an audited wallet");
    expect(html).toContain("Smart account C…");
    for (const r of ["#/send", "#/shield", "#/activity", "#/proofs"]) expect(html).toContain(`href="${r}"`);
    expect(html).toContain("Spam Inbox");
    expect(html).not.toMatch(/\d+(\.\d+)? <span[^>]*>XLM/);
  });

  it("hero shows a live balance exactly when one is read", () => {
    const html = renderToString(<AccountHero address={IDS.demoSmartAccount} connected={false} balance={loaded(170_000_000n)} />);
    expect(html).toMatch(/17 <span[^>]*>XLM/);
    expect(html).toContain("Live · Soroban RPC · XLM SAC");
  });

  it("connected G… wallet uses account link and no DEMO label", () => {
    const html = renderToString(<AccountCard address={IDS.sender} connected balance={{ ...loading, isC: false }} />);
    expect(html).toContain("Freighter G…");
    expect(html).not.toContain("DEMO ONLY");
  });

  it("activity list renders rows; the card starts in a loading state", () => {
    const html = renderToString(<ActivityList rows={[toActivityRow(rec("3", "fulfilled", CLASSIC_3), view3), toActivityRow(rec("5"), null)]} />);
    expect(html).toContain("#3");
    expect(html).toContain("Fulfilled");
    expect(html).toContain("2 XLM");
    expect(html).toContain("GBVJ…BXHX");
    expect(html).toContain("payment tx");
    expect(html).toContain("Pending");
    expect(html).toContain("relay: seen");
    expect(renderToString(<RecentActivity />)).toContain("Recent activity");
  });

  it("balance card: masked C… address, real balance only when read, DEMO label", () => {
    const html = renderToString(<BalanceCard address={IDS.demoSmartAccount} connected={false} balance={loaded(170_000_000n)} />);
    expect(html).toContain("CCZR  ••••  ••••  53MP");
    expect(html).toContain(IDS.demoSmartAccount);
    expect(html).toMatch(/17 <span[^>]*>XLM/);
    expect(html).toContain("DEMO ONLY, not an audited wallet");
    expect(html).toContain("Soroban RPC");
    expect(renderToString(<BalanceCard address={IDS.demoSmartAccount} connected={false} balance={loading} />)).not.toMatch(/\d+(\.\d+)? <span[^>]*>XLM/);
  });

  it("activity screen: card, honest summary, filters and transaction list (loading first)", () => {
    const html = renderToString(<ActivityScreen address={IDS.demoSmartAccount} connected={false} balance={loading} refreshKey={0} />);
    expect(html).toContain("Transaction list");
    for (const f of ["All", "Sent", "Pending", "Refunded"]) expect(html).toContain(f);
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Waiting for the relay.");
    expect(html).toContain("DEMO ONLY, not an audited wallet");
  });

  it("grouped list shows day headings and keeps details collapsed", () => {
    const row = { ...toActivityRow(rec("3", "fulfilled", CLASSIC_3), view3), updatedAt: new Date().toISOString() };
    const html = renderToString(<ActivityList rows={[row]} grouped />);
    expect(html).toContain("Today");
    expect(html).toContain("Simulated CEX");
    expect(html).toContain("−2 XLM");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("payment tx");
    expect(html).toContain("hidden");
  });

  it("asset list and chip show live USDC next to XLM, never a made-up value", () => {
    const usdc = (stroops: bigint): Balance => ({ ...loaded(stroops), asset: "USDC" });
    const html = renderToString(<AssetList xlm={loaded(170_000_000n)} usdc={usdc(10_000_000n)} />);
    expect(html).toMatch(/17 <span[^>]*>XLM/);
    expect(html).toMatch(/1 <span[^>]*>USDC/);
    expect(html).toContain("Circle · Testnet");
    const noTl: Balance = { state: { phase: "done", result: { kind: "no_trustline" } }, refreshing: false, refresh: () => {}, isC: false, asset: "USDC" };
    expect(renderToString(<AssetList xlm={loaded(1n)} usdc={noTl} />)).toContain("No trustline");
    expect(renderToString(<BalanceChip balance={loaded(170_000_000n)} usdc={usdc(10_000_000n)} />)).toMatch(/1 <span[^>]*>USDC/);
    expect(renderToString(<AssetList xlm={loading} usdc={{ ...loading, asset: "USDC" }} />)).not.toMatch(/\d+(\.\d+)? <span[^>]*>(XLM|USDC)/);
  });

  it("asset picker: labelled listbox button, closed by default, rows carry live amounts", () => {
    const usdc: Balance = { ...loaded(10_000_000n), asset: "USDC" };
    const html = renderToString(<AssetPicker value="XLM" onChange={() => {}} balances={{ XLM: loaded(170_000_000n), USDC: usdc }} />);
    expect(html).toContain('aria-haspopup="listbox"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Showing XLM balance. Change asset");
    expect(html).toMatch(/role="listbox"[^>]*hidden=""/);
    expect(html.match(/role="option"/g)).toHaveLength(2);
    expect(html).toContain('aria-selected="true"');
    expect(html).toMatch(/1 <span[^>]*>USDC/);
    // Both cards start on XLM and offer the picker when a USDC balance is passed.
    const hero = renderToString(<AccountHero address={IDS.demoSmartAccount} connected={false} balance={loaded(170_000_000n)} usdc={usdc} />);
    expect(hero).toContain("Showing XLM balance");
    expect(renderToString(<BalanceCard address={IDS.demoSmartAccount} connected={false} balance={loaded(170_000_000n)} usdc={usdc} />)).toContain("Showing XLM balance");
    expect(renderToString(<BalanceCard address={IDS.demoSmartAccount} connected={false} balance={loaded(170_000_000n)} />)).not.toContain("Change asset");
  });

  it("home: hero, activity and protection card with offline-honest status", () => {
    const html = renderToString(<Home address={IDS.demoSmartAccount} connected={false} balance={loading} health={null} demo={null} activityTick={0} />);
    expect(html).toContain("Testnet balance");
    expect(html).toContain("Recent activity");
    expect(html).toContain("Protection");
    expect(html).toContain("relay offline");
    expect(html).toContain("no cancel()");
  });

  it("shell: five destinations with deep links, home by default", () => {
    const html = renderToString(<App />);
    for (const label of ["Home", "Send", "ClearShield", "Activity", "Proofs &amp; Why"]) expect(html).toContain(label);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('href="#/send"');
    expect(parseRoute("#/proofs")).toBe("proofs");
    expect(parseRoute("#/nope")).toBe("home");
    expect(parseRoute("")).toBe("home");
  });
});
