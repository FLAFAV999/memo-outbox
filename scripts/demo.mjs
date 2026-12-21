#!/usr/bin/env node
/**
 * One-command judge demo:  npm run demo
 *
 * Starts the relay (apps/relay) against the live Testnet MemoOutbox contract
 * and the web app (apps/web, Vite dev server) together. No extra dependencies.
 *
 * - Live mode: if the local Stellar CLI has the Testnet demo identities
 *   (memo-relayer + memo-sender, optionally demo-sa-owner) or the matching
 *   *_SECRET env vars are set, and the network is Testnet, the relay signs and
 *   the 1-click demo trigger (<= 2 XLM, cooldown) is enabled.
 * - Read-only mode: otherwise the relay starts without keys. ClearShield still
 *   runs locally in the browser, and live SEP-29 and on-chain lookups work.
 *
 * Ctrl-C (SIGINT) or SIGTERM stops both child processes.
 * This script never reads or prints secret keys: identity detection uses
 * `stellar keys address` (public keys only).
 */
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TESTNET = "Test SDF Network ; September 2015";
const LIVE_CONTRACT = "CDH3SMZRIUPR47BKLOIAMC65YYSMP72QH2AADE3MHB457XUQL4XUCLD3";
const RELAY_PORT = process.env.RELAY_PORT || "3001";
const WEB_PORT = process.env.WEB_PORT || "5173";

const c = { dim: "\x1b[2m", green: "\x1b[32m", cyan: "\x1b[36m", yellow: "\x1b[33m", bold: "\x1b[1m", reset: "\x1b[0m" };
const say = (msg) => console.log(`${c.bold}[demo]${c.reset} ${msg}`);

// ---------------------------------------------------------------------------
// 1. Build what the demo needs (JS only; Rust is not needed to run the demo).
// ---------------------------------------------------------------------------
function npm(args) {
  const r = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", args, { cwd: ROOT, stdio: "inherit" });
  if (r.status !== 0) {
    say(`"npm ${args.join(" ")}" failed`);
    process.exit(r.status ?? 1);
  }
}
if (!existsSync(join(ROOT, "node_modules"))) {
  say("installing dependencies (npm install)…");
  npm(["install"]);
}
if (!existsSync(join(ROOT, "packages/guard-sdk/dist/index.js"))) {
  say("building @memo-outbox/guard-sdk…");
  npm(["run", "build", "-w", "@memo-outbox/guard-sdk"]);
}
if (!existsSync(join(ROOT, "apps/relay/dist/index.js"))) {
  say("building @memo-outbox/relay…");
  npm(["run", "build", "-w", "@memo-outbox/relay"]);
}

// ---------------------------------------------------------------------------
// 2. Decide live vs read-only. Public keys only; secrets stay in the CLI.
// ---------------------------------------------------------------------------
function hasIdentity(name) {
  try {
    const out = execFileSync("stellar", ["keys", "address", name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15_000 });
    return /^G[A-Z2-7]{55}$/.test(out.trim());
  } catch {
    return false;
  }
}
const passphrase = process.env.NETWORK_PASSPHRASE || TESTNET;
const isTestnet = passphrase === TESTNET;
const relayerKey = Boolean(process.env.RELAYER_SECRET_KEY) || hasIdentity(process.env.RELAYER_IDENTITY || "memo-relayer");
const feePayerKey = Boolean(process.env.DEMO_FEE_PAYER_SECRET) || hasIdentity(process.env.DEMO_FEE_PAYER_IDENTITY || "memo-sender");
const userDisabled = process.env.ENABLE_DEMO_TRIGGER === "false";
let live = isTestnet && relayerKey && feePayerKey && !userDisabled;

const reason = !isTestnet
  ? "NETWORK_PASSPHRASE is not Testnet"
  : userDisabled
    ? "ENABLE_DEMO_TRIGGER=false"
    : !relayerKey
      ? "no memo-relayer identity / RELAYER_SECRET_KEY"
      : !feePayerKey
        ? "no memo-sender identity / DEMO_FEE_PAYER_SECRET"
        : "";

// ---------------------------------------------------------------------------
// 3. Run both processes, prefix their output, stop both on exit.
// ---------------------------------------------------------------------------
const children = new Set();
let stopping = false;

function pipe(child, tag, color) {
  const out = (stream) => {
    let buf = "";
    stream.setEncoding("utf8");
    stream.on("data", (d) => {
      buf += d;
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const l of lines) if (l.trim() && !/\.env not found/.test(l)) console.log(`${color}${tag}${c.reset} ${l}`);
    });
  };
  out(child.stdout);
  out(child.stderr);
}

function startRelay(readOnly) {
  const env = {
    ...process.env,
    NETWORK_PASSPHRASE: passphrase,
    MEMO_OUTBOX_CONTRACT_ID: process.env.MEMO_OUTBOX_CONTRACT_ID || LIVE_CONTRACT,
    RELAY_PORT,
    ENABLE_DEMO_TRIGGER: readOnly ? "false" : "true",
    ...(readOnly ? { RELAY_READ_ONLY: "true" } : {}),
  };
  const child = spawn(process.execPath, ["--env-file-if-exists=../../.env", "dist/index.js"], { cwd: join(ROOT, "apps/relay"), env, stdio: ["ignore", "pipe", "pipe"] });
  child.startedAt = Date.now();
  children.add(child);
  pipe(child, "[relay]", c.cyan);
  child.on("exit", (code, signal) => {
    children.delete(child);
    if (stopping) return;
    // Live mode can fail at startup (e.g. a local memo-relayer identity that is
    // not this contract's relayer). Fall back to read-only instead of dying.
    if (!readOnly && Date.now() - child.startedAt < 30_000) {
      say(`${c.yellow}relay could not start in live mode (exit ${code ?? signal}); restarting read-only${c.reset}`);
      live = false;
      startRelay(true);
      return;
    }
    say(`relay exited (${code ?? signal}); stopping`);
    shutdown(code ?? 1);
  });
  return child;
}

function viteBin() {
  for (const p of [join(ROOT, "apps/web/node_modules/vite/bin/vite.js"), join(ROOT, "node_modules/vite/bin/vite.js")]) if (existsSync(p)) return p;
  say("vite not found; run npm install");
  process.exit(1);
}

// --bypass-lock: Vite 8 refuses a second dev server per project even on another
// port. The port preflight above already guarantees WEB_PORT is free.
function startWeb() {
  const env = { ...process.env, VITE_RELAY_URL: process.env.VITE_RELAY_URL || `http://localhost:${RELAY_PORT}` };
  const child = spawn(process.execPath, [viteBin(), "--port", WEB_PORT, "--strictPort", "--bypass-lock"], { cwd: join(ROOT, "apps/web"), env, stdio: ["ignore", "pipe", "pipe"] });
  children.add(child);
  pipe(child, "[web]  ", c.green);
  child.on("exit", (code, signal) => {
    children.delete(child);
    if (stopping) return;
    say(`web exited (${code ?? signal}); stopping`);
    shutdown(code ?? 1);
  });
  return child;
}

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  say("stopping relay and web…");
  for (const ch of children) ch.kill("SIGTERM");
  const force = setTimeout(() => {
    for (const ch of children) ch.kill("SIGKILL");
    process.exit(code);
  }, 5000);
  const wait = setInterval(() => {
    if (children.size === 0) {
      clearInterval(wait);
      clearTimeout(force);
      say("stopped cleanly");
      process.exit(code);
    }
  }, 100);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

async function waitFor(url, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end && !stopping) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json().catch(() => ({}));
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

/** True if something already accepts connections on the port (IPv4 or IPv6 loopback). */
function portBusy(port) {
  const probe = (host) =>
    new Promise((resolve) => {
      const sock = connect({ port: Number(port), host });
      sock.setTimeout(800);
      sock.once("connect", () => (sock.destroy(), resolve(true)));
      sock.once("timeout", () => (sock.destroy(), resolve(false)));
      sock.once("error", () => resolve(false));
    });
  return Promise.all([probe("127.0.0.1"), probe("::1")]).then(([a, b]) => a || b);
}
for (const [name, port, envVar] of [["relay", RELAY_PORT, "RELAY_PORT"], ["web", WEB_PORT, "WEB_PORT"]]) {
  if (await portBusy(port)) {
    say(`${c.yellow}port ${port} is already in use (another ${name} running?). Stop it, or pick another port: ${envVar}=<port> npm run demo${c.reset}`);
    process.exit(1);
  }
}

say(live ? "Testnet demo identities found: starting in LIVE mode (demo trigger on, <= 2 XLM, cooldown)" : `starting in READ-ONLY mode (${reason})`);
startRelay(!live);
startWeb();

const health = await waitFor(`http://localhost:${RELAY_PORT}/health`, 45_000);
if (!stopping) {
  const demo = health ? await waitFor(`http://localhost:${RELAY_PORT}/demo/config`, 5_000) : null;
  console.log(
    [
      "",
      `${c.bold}  MemoOutbox demo is running${c.reset}`,
      `  Web app   ${c.green}http://localhost:${WEB_PORT}/${c.reset}`,
      `  Relay API ${c.cyan}http://localhost:${RELAY_PORT}/${c.reset}  ${health ? `(${health.mode ?? "relayer"})` : "(not responding yet)"}`,
      `  Contract  ${process.env.MEMO_OUTBOX_CONTRACT_ID || LIVE_CONTRACT} (Testnet)`,
      `  Demo send ${demo?.enabled ? `${c.green}enabled${c.reset} (${demo.demoSenderKind})` : `${c.yellow}off${c.reset}${demo?.reason ? ` (${demo.reason})` : ""}`}`,
      `  ${c.dim}ClearShield runs locally in the browser either way. Ctrl-C stops everything.${c.reset}`,
      "",
    ].join("\n"),
  );
}
