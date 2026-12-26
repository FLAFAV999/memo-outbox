/**
 * MemoOutbox relay entry point.
 *
 *   npm run build -w @memo-outbox/relay && npm start -w @memo-outbox/relay
 *
 * This is a single-process relayer. Run exactly one instance per relayer
 * account: all its transactions share one sequence number.
 */
import { loadConfig, loadDemoConfig, loadDemoKeys, tryLoadRelayerKeypair } from "./config.js";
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
  const key = tryLoadRelayerKeypair();
  const readOnlyReason = key.keypair ? undefined : key.reason;
  const chain = new StellarChain({ ...cfg, ...(key.keypair ? { keypair: key.keypair } : {}) });
  const base = expertBase(cfg.networkPassphrase);

  const contractCfg = await chain.getContractConfig();
  // A key that was provided but is not the contract's relayer is a misconfiguration: fail fast.
  if (key.keypair && contractCfg.relayer !== chain.publicKey) {
    throw new Error(`relayer key ${chain.publicKey} is not the contract's relayer (${contractCfg.relayer})`);
  }

  const store = new FileStateStore(cfg.statePath);
  let relayer: Relayer | undefined;
  let poller: EventPoller | undefined;
  if (key.keypair) {
    const r = new Relayer(chain, store, { safetyLedgers: cfg.safetyLedgers, log });
    relayer = r;
    poller = new EventPoller(chain.rpc, store, r, {
      contractId: cfg.contractId,
      intervalMs: cfg.pollIntervalMs,
      initialLookback: cfg.initialLookback,
      ...(cfg.startLedger !== undefined ? { startLedger: cfg.startLedger } : {}),
      log,
    });
  } else {
    log("read-only mode: on-chain reads only, nothing will be signed", { reason: readOnlyReason });
  }

  // Optional Testnet-only demo trigger. Keys load only when it is enabled, and
  // it also needs a relayer to fulfil what it creates.
  const demoCfg = loadDemoConfig(cfg);
  let demo: DemoService | undefined;
  let demoDisabledReason: string | undefined;
  if (!relayer) {
    demoDisabledReason = "demo trigger needs a relayer key (relay is read-only)";
  } else if (demoCfg.enabled && relayer) {
    const r = relayer;
    try {
      if (!demoCfg.tokenId) throw new Error("XLM SAC id unknown (set XLM_SAC_ID)");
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
        tokens: { USDC: demoCfg.usdcTokenId },
        links: (h) => txLink(base, h)!,
        // Kick the relayer right away instead of waiting for the next poll.
        onCreated: (id) => {
          store.upsert(id, { status: "seen" });
          void r.process(id);
        },
      });
      log("demo trigger enabled", { sender: submitter.senderAddress, senderKind: submitter.senderKind, cooldownMs: demoCfg.cooldownMs });
    } catch (e) {
      // Error messages from config never contain key material.
      demoDisabledReason = `demo trigger unavailable: ${(e as Error).message}`;
      log("demo trigger disabled", { reason: demoDisabledReason });
    }
  }

  const demoInfo: DemoPublicInfo = {
    contractId: cfg.contractId,
    xlmSacId: demoCfg.tokenId,
    usdcSacId: demoCfg.usdcTokenId,
    demoSmartAccountId: demoCfg.smartAccountId,
    demoCexDest: demoCfg.cexDest,
    minDeadlineLedgers: contractCfg.minDeadlineLedgers,
    recommendedMarginLedgers: 3,
  };

  const server = startHttp(
    {
      network: cfg.network,
      contractId: cfg.contractId,
      relayerPublicKey: key.keypair ? chain.publicKey : null,
      safetyLedgers: cfg.safetyLedgers,
      expertBase: base,
      chain,
      ...(relayer ? { relayer } : {}),
      ...(readOnlyReason ? { readOnlyReason } : {}),
      store,
      lastLedger: () => store.lastLedger(),
      ...(demo ? { demo } : {}),
      ...(demoDisabledReason ? { demoDisabledReason } : {}),
      demoInfo,
    },
    cfg.port,
    log,
  );
  server.on("error", (e: NodeJS.ErrnoException) => {
    log("fatal", { error: e.code === "EADDRINUSE" ? `port ${cfg.port} is already in use (set RELAY_PORT)` : e.message });
    process.exit(1);
  });

  log("relay started", {
    mode: relayer ? "relayer" : "readOnly",
    network: cfg.network,
    contractId: cfg.contractId,
    relayer: key.keypair ? chain.publicKey : null,
    port: cfg.port,
    safetyLedgers: cfg.safetyLedgers,
    statePath: cfg.statePath,
    demo: demo ? "enabled" : "disabled",
  });
  poller?.start();

  const shutdown = () => {
    log("shutting down");
    poller?.stop();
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
