import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import App from "../src/App";
import { WithdrawTab } from "../src/tabs/WithdrawTab";
import { ClearShieldTab } from "../src/tabs/ClearShieldTab";
import { ProofsTab } from "../src/tabs/ProofsTab";
import { IDS } from "../src/config";

describe("SSR smoke render (catches runtime render errors without a browser)", () => {
  it("App shell renders header, tabs and offline-safe state", () => {
    const html = renderToString(<App />);
    expect(html).toContain("Outbox");
    expect(html).toContain("Testnet · Protocol 30");
    expect(html).toContain("Proofs &amp; Why");
    expect(html).toContain("Offline: local guard mode"); // relay not reachable during SSR
  });

  it("Withdraw tab: scenarios, 0 ms receipt and matrix render", () => {
    const html = renderToString(<WithdrawTab demoCfg={null} wallet={null} />);
    expect(html).toContain("Demo 1 · Smart Account C…");
    expect(html).toContain("Pre-sign receipt");
    expect(html).toContain("memo_outbox_relay");
    expect(html).toContain("Smart Destination Matrix");
    expect(html).toMatch(/W[A-Z2-7]{68}/); // a real CAP-84 W… address was computed
  });

  it("Withdraw tab with demo enabled shows the live send button", () => {
    const html = renderToString(
      <WithdrawTab
        demoCfg={{ enabled: true, contractId: IDS.memoOutbox, xlmSacId: IDS.xlmSac, demoSmartAccountId: IDS.demoSmartAccount, demoCexDest: IDS.cexDest, demoSender: IDS.demoSmartAccount, demoSenderKind: "smart_account_C", minDeadlineLedgers: 12, recommendedMarginLedgers: 3 }}
        wallet={null}
      />,
    );
    expect(html).toContain("Send via Demo Smart Account (C…)");
    expect(html).toContain("Why no cancel()?");
  });

  it("ClearShield tab: high-risk impersonator preselected, spam split", () => {
    const html = renderToString(<ClearShieldTab />);
    expect(html).toContain("Asset impersonator checker");
    expect(html).toContain("high");
    expect(html).toContain("Quarantined spam (3)");
    expect(html).toContain("(3 days)");
    expect(html).not.toContain("3.0 days");
    expect(html).not.toContain("0.00 ms");
    expect(html).toContain("Safe / normal (2)");
  });

  it("Proofs tab: evidence table with all proof hashes", () => {
    const html = renderToString(<ProofsTab />);
    expect(html).toContain("Verified Testnet evidence");
    expect(html).toContain("#3 Fulfilled (C… Smart Acct)");
    expect(html).toContain("Smart Acct C…");
    expect(html).toContain("Demo Trigger");
    expect(html).toContain("whitespace-nowrap");
    expect(html).toContain("freighter#1794");
    expect(html).toContain("Honest trust model");
  });
});
