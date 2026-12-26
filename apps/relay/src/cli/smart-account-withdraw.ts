/**
 * One-shot proof: create a MemoOutbox withdrawal FROM the demo smart account
 * (C...), signing its Soroban auth entry with the owner key. Testnet only.
 *
 *   node dist/cli/smart-account-withdraw.js --amount 2 --text smart-acct-demo [--asset XLM|USDC] [--offset 63]
 *
 * Keys come from DEMO_OWNER_SECRET / DEMO_OWNER_IDENTITY (default demo-sa-owner)
 * and DEMO_FEE_PAYER_SECRET / DEMO_FEE_PAYER_IDENTITY (default memo-sender).
 * They are held in memory only and never printed.
 */
import { parseArgs } from "node:util";
import { Networks, rpc } from "@stellar/stellar-sdk";
import { loadConfig, loadDemoConfig, loadDemoKeys } from "../config.js";
import { parseXlmToStroops, toOnChainMemo } from "../demo.js";
import { WithdrawalSubmitter } from "../submitter.js";
import { expertBase, txLink } from "../links.js";

const { values } = parseArgs({
  options: {
    amount: { type: "string", default: "2" },
    asset: { type: "string", default: "XLM" },
    text: { type: "string", default: "smart-acct-demo" },
    dest: { type: "string" },
    offset: { type: "string", default: "63" }, // 60 + 3-ledger margin (see phase2.md)
  },
});

async function main() {
  const cfg = loadConfig();
  if (cfg.networkPassphrase !== Networks.TESTNET) throw new Error("Testnet only");
  const demo = loadDemoConfig(cfg, { ...process.env, ENABLE_DEMO_TRIGGER: "true" });
  const dest = values.dest ?? demo.cexDest;
  if (values.asset !== "XLM" && values.asset !== "USDC") throw new Error("--asset must be XLM or USDC");
  const tokenId = values.asset === "USDC" ? demo.usdcTokenId : demo.tokenId;
  if (!tokenId || !demo.smartAccountId || !dest) throw new Error(`missing ${values.asset} SAC id, demo smart account id, or destination`);
  const { feePayer, owner } = loadDemoKeys();
  if (!owner) throw new Error("smart account owner key not available (DEMO_OWNER_IDENTITY)");

  const m = toOnChainMemo("text", values.text);
  if ("error" in m) throw new Error(m.error);
  const server = new rpc.Server(cfg.rpcUrl);
  const sub = new WithdrawalSubmitter({
    rpc: server,
    networkPassphrase: cfg.networkPassphrase,
    contractId: cfg.contractId,
    tokenId,
    feePayer,
    smartAccount: { id: demo.smartAccountId, owner },
  });
  const now = await sub.latestLedger();
  const deadlineLedger = now + Number(values.offset);
  const r = await sub.create({ dest, memo: m.memo, amount: parseXlmToStroops(values.amount!), deadlineLedger });
  console.log(
    JSON.stringify(
      {
        withdrawalId: r.withdrawalId.toString(),
        createTxHash: r.txHash,
        sender: sub.senderAddress,
        senderKind: sub.senderKind,
        feePayer: feePayer.publicKey(),
        dest,
        memo: values.text,
        asset: values.asset,
        amount: values.amount,
        ledgerAtSubmit: now,
        deadlineLedger,
        link: txLink(expertBase(cfg.networkPassphrase), r.txHash),
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(`error: ${(e as Error).message}`);
  process.exit(1);
});
