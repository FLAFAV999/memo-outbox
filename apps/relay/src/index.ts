/**
 * MemoOutbox relay entry point.
 *
 *   npm run build -w @memo-outbox/relay && npm start -w @memo-outbox/relay
 *
 * This is a single-process relayer. Run exactly one instance per relayer
 * account: all its transactions share one sequence number.
 */
import { loadConfig, loadDemoConfig, loadDemoKeys, loadRelayerKeypair } from "./config.js";
import { StellarChain } from "./chain.js";
import { FileStateStore } from "./state.js";
import { Relayer } from "./relayer.js";
import { EventPoller } from "./poller.js";
import { startHttp, type DemoPublicInfo } from "./http.js";
import { expertBase, txLink } from "./links.js";
import { DemoService } from "./demo.js";
import { WithdrawalSubmitter } from "./submitter.js";

function log(msg: string, extra?: Record<string, unknown>) {
  console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));
}

async function main() {
  const cfg = loadConfig();
  const keypair = loadRelayerKeypair();
  const chain = new StellarChain({ ...cfg, keypair });
  const base = expertBase(cfg.networkPassphrase);

  // Fail fast if the relayer key does not match the contract's configured relayer.
  const contractCfg = await chain.getContractConfig();
  if (contractCfg.relayer !== chain.publicKey) {
    throw new Error(`relayer key ${chain.publicKey} is not the contract's relayer (${contractCfg.relayer})`);
  }

  const store = new FileStateStore(cfg.statePath);
  const relayer = new Relayer(chain, store, { safetyLedgers: cfg.safetyLedgers, log });
  const poller = new EventPoller(chain.rpc, store, relayer, {
    contractId: cfg.contractId,
    intervalMs: cfg.pollIntervalMs,
    initialLookback: cfg.initialLookback,
    ...(cfg.startLedger !== undefined ? { startLedger: cfg.startLedger } : {}),
    log,
  });

  // Optional Testnet-only demo trigger. Keys load only when it is enabled.
  const demoCfg = loadDemoConfig(cfg);
  let demo: DemoService | undefined;
  if (demoCfg.enabled) {
    if (!demoCfg.tokenId) throw new Error("demo enabled but XLM SAC id unknown (set XLM_SAC_ID)");
    const { feePayer, owner } = loadDemoKeys();
    const submitter = new WithdrawalSubmitter({
      rpc: chain.rpc,
      networkPassphrase: cfg.networkPassphrase,
      contractId: cfg.contractId,
      tokenId: demoCfg.tokenId,
      feePayer,
      ...(owner && demoCfg.smartAccountId ? { smartAccount: { id: demoCfg.smartAccountId, owner } } : {}),
    });
    demo = new DemoService({
      enabled: true,
      networkPassphrase: cfg.networkPassphrase,
      submitter,
      cooldownMs: demoCfg.cooldownMs,
      links: (h) => txLink(base, h)!,
      // Kick the relayer right away instead of waiting for the next poll.
      onCreated: (id) => {
        store.upsert(id, { status: "seen" });
        void relayer.process(id);
      },
    });
    log("demo trigger enabled", { sender: submitter.senderAddress, senderKind: submitter.senderKind, cooldownMs: demoCfg.cooldownMs });
  }

  const demoInfo: DemoPublicInfo = {
    contractId: cfg.contractId,
    xlmSacId: demoCfg.tokenId,
    demoSmartAccountId: demoCfg.smartAccountId,
    demoCexDest: demoCfg.cexDest,
    minDeadlineLedgers: contractCfg.minDeadlineLedgers,
    recommendedMarginLedgers: 3,
  };

  const server = startHttp(
    {
      network: cfg.network,
      contractId: cfg.contractId,
      relayerPublicKey: chain.publicKey,
      safetyLedgers: cfg.safetyLedgers,
      expertBase: base,
      chain,
      relayer,
      store,
      lastLedger: () => store.lastLedger(),
      ...(demo ? { demo } : {}),
      demoInfo,
    },
    cfg.port,
    log,
  );

  log("relay started", {
    network: cfg.network,
    contractId: cfg.contractId,
    relayer: chain.publicKey,
    port: cfg.port,
    safetyLedgers: cfg.safetyLedgers,
    statePath: cfg.statePath,
    demo: demo ? "enabled" : "disabled",
  });
  poller.start();

  const shutdown = () => {
    log("shutting down");
    poller.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((e) => {
  log("fatal", { error: (e as Error).message });
  process.exit(1);
});
