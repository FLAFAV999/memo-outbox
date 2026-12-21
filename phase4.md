# Phase 4: Final polish and judge readiness

**Status: complete.** The repo is ready to submit. A judge can run `npm install && npm run demo` on a fresh machine with no Stellar CLI and no keys. Everything below was run and checked on 2026-12-21. No secrets appear in this file.

---

## Step 0: UI and relay fixes

### `apps/web`

| # | Change | Where |
|---|---|---|
| 1 | The repeated 2-line intro is replaced by a 1-line subtitle, shown **only on Withdraw**. ClearShield's banner box became a 1-line text callout. Spacing is tighter: `main` py-6 → py-4, tab gaps 6 → 4, `Card` p-5 → p-4 and header mb-4 → mb-3, scenario cards p-4 → px-4 py-3. The Send button and ClearShield cards 2 and 3 now sit higher on the page. | `App.tsx`, `components/ui.tsx`, `tabs/*.tsx` |
| 2 | Withdraw uses a balanced `lg:grid-cols-2` layout, which gives the Destination input more room. The route shows as a human label (e.g. "MemoOutbox escrow → relayer pays with memo") with the raw code in small monospace beside it. | `WithdrawTab.tsx`, `lib/format.ts` (`routeLabel`) |
| 3 | `fmtMs`: under 0.1 ms shows **`< 0.1 ms`** (never `0.00 ms`), 0.1–10 ms shows 1 decimal, above that rounds. Issuer age: `3.0 days` → **`3 days`**, `1.0 days` → `1 day`. This is formatted in the web app (`cleanReason`), so `guard-sdk` is unchanged. | `lib/format.ts`, `ClearShieldTab.tsx` |
| 4a | The **Look up** button no longer wraps: all `Button`s get `shrink-0 whitespace-nowrap`, and the ID input is fixed at `w-24`. | `components/ui.tsx`, `ProofsTab.tsx` |
| 4b | Quick-lookup labels: `#1 Fulfilled (G…)`, `#2 Refunded (3rd-party)`, `#3 Fulfilled (C… Smart Acct)`. | `ProofsTab.tsx` |
| 4c | The evidence table shows colored flow pills: `Deploy` (slate), `Happy G…` (green), `Refund` (amber), `Smart Acct C…` (violet), `Demo Trigger` (sky). Labels are prefixed `#1`–`#4`. Added the missing "Upload demo_smart_account WASM" tx, for 19 in total. | `config.ts` (`ProofFlow`), `ProofsTab.tsx` |
| extra | The header pill reads "Relay online · read-only" when the relay has no key. When live sending is off, the Send area explains why, using the relay's own reason. | `App.tsx`, `WithdrawTab.tsx`, `lib/relay.ts` |

### `apps/relay`

| # | Change |
|---|---|
| 5 | **`GET /`** returns 200 JSON: `{name, mode, network, contractId, contract link, demoTrigger, endpoints[]}`. It lists `/health`, `/withdrawals`, `/withdrawals/:id`, `/relay/:id`, `/demo/config` and `/demo/withdraw`. |
| 6 | **Read-only mode.** Before this change, a fresh clone with no `RELAYER_SECRET_KEY` and no CLI identity made the relay **exit** (`loadRelayerKeypair` threw, and `loadConfig` also needed the CLI alias). Now:<br>• `TESTNET_DEFAULTS` holds the public IDs, used only when the passphrase is Testnet and neither an env var nor a CLI alias is set. Demo fallbacks apply only to the default contract.<br>• `tryLoadRelayerKeypair()` returns null when no key exists. A key that *is* provided but malformed is still an error, and its value is never echoed. `RELAY_READ_ONLY=true` forces read-only.<br>• `StellarChain.keypair` is optional. Reads simulate from an ephemeral public key; any signing path throws "read-only relay".<br>• In read-only mode no `Relayer` or poller is created. `/health` reports `mode: "readOnly"`, `/withdrawals/:id` still reads `get_withdrawal` live, `POST /relay/:id` → **503**, `/demo/config` → `enabled: false` with a reason, `POST /demo/withdraw` → **403**.<br>• The demo trigger now also needs a relayer. If its keys fail to load, the relay logs the reason and runs with the demo off instead of crashing.<br>• `EADDRINUSE` now gives a clear fatal message.<br>• A **mismatched** relayer key still fails fast, because that's a real misconfiguration. |

Every Testnet-only guarantee of the demo trigger is unchanged and still tested: Testnet passphrase, opt-in flag, ≤ 2 XLM cap, cooldown, 4 KB body limit, guard checks before signing.

**New tests:**

- `apps/relay/test/readonly.test.ts` (13 tests) runs with `stellar` removed from `PATH` to simulate a fresh clone. It covers:
  - the default contract, and an explicit contract required off Testnet;
  - env overriding the default;
  - demo fallbacks only for the default contract;
  - null key, `RELAY_READ_ONLY`, and a malformed key with the error hiding it;
  - a keyless chain refusing to sign;
  - HTTP in read-only mode: `/` index, `/health`, on-chain lookup, 503, 403.
- `http.test.ts` adds a test for the `/` index in relayer mode (+1).
- Web `format.test.ts` +3 (`fmtMs`, `cleanReason`, `routeLabel`). `render.test.tsx` now also asserts the new labels, pills, `whitespace-nowrap`, `(3 days)`, and the absence of `3.0 days` and `0.00 ms`.

**Live read-only check** (no `stellar` on `PATH`, empty `HOME`, `ENABLE_DEMO_TRIGGER=true` set on purpose):

- `/` → 200 with `mode: "readOnly"`.
- `/health` → 200 with `relayerPublicKey: null`.
- `/withdrawals/3` → 200, read from chain with sender `CCZRZ…53MP`.
- `POST /relay/3` → 503; `POST /demo/withdraw` → 403 ("demo trigger needs a relayer key").
- SIGTERM → exited cleanly.

---

## Step 1: `npm run demo`

[scripts/demo.mjs](scripts/demo.mjs) is wired as `"demo"` in the root `package.json`, with no dependencies. It:

- runs `npm install` if `node_modules` is missing, and builds guard-sdk and relay if their `dist/` folders are missing;
- checks that both ports are free and exits with a clear message otherwise (`RELAY_PORT` / `WEB_PORT` override them);
- starts the relay (`MEMO_OUTBOX_CONTRACT_ID` defaults to `CDH3…CLD3`, Testnet passphrase) and the Vite dev server on 5173, with prefixed output.

**Live or read-only:** live mode needs the passphrase to be Testnet, a relayer key (`RELAYER_SECRET_KEY` or `stellar keys address memo-relayer`) and a fee payer (`DEMO_FEE_PAYER_SECRET` or `memo-sender`). Detection uses **public addresses only**; secrets stay in the CLI and are loaded only inside the relay process. Otherwise the relay starts read-only. If live mode fails at startup (e.g. a key that doesn't match this contract), it restarts read-only automatically.

**Shutdown:** SIGINT or SIGTERM sends SIGTERM to both children, then SIGKILL after 5 s if needed. If either child dies, the other is stopped too.

Vite 8 refuses a second dev server for the same project even on another port, so the launcher passes `--bypass-lock`. This is safe because the port check already guarantees `WEB_PORT` is free.

Root scripts added: `demo`, `build:js`, `test:js`, `typecheck`.

### Smoke tests

Your own relay (`npm start`) and Vite dev server were already running on **3001** and **5173**, so I didn't touch them. With the defaults, `npm run demo` correctly refused to start:

```
[demo] port 3001 is already in use (another relay running?). Stop it, or pick another port: RELAY_PORT=<port> npm run demo
```

All other runs used `RELAY_PORT=3101 WEB_PORT=5273`. Only the port numbers differ from a default run.

**Live mode** (this machine has the Testnet identities):

```
[demo] Testnet demo identities found: starting in LIVE mode (demo trigger on, <= 2 XLM, cooldown)
[web]     VITE v8.4.4  ready in 337 ms
[relay] {"msg":"demo trigger enabled","sender":"CCZRZDPE…53MP","senderKind":"smart_account_C","cooldownMs":15000}
[relay] {"msg":"relay started","mode":"relayer","network":"testnet","contractId":"CDH3SMZR…CLD3",…}
  MemoOutbox demo is running
  Web app   http://localhost:5273/
  Relay API http://localhost:3101/  (relayer)
  Contract  CDH3SMZRIUPR47BKLOIAMC65YYSMP72QH2AADE3MHB457XUQL4XUCLD3 (Testnet)
  Demo send enabled (smart_account_C)
200 text/html          http://localhost:5273/
200 application/json   http://localhost:3101/        {"name":"MemoOutbox relay","mode":"relayer",…,"demoTrigger":"enabled","endpoints":[…]}
200 application/json   http://localhost:3101/health
200 application/json   http://localhost:3101/demo/config
200 application/json   http://localhost:3101/withdrawals/3
SIGINT → [demo] stopping relay and web… → [demo] stopped cleanly; no orphan processes; ports free
```

**Read-only mode** (judge simulation: `env -i`, no `stellar` on `PATH`, empty `HOME`):

```
[demo] starting in READ-ONLY mode (no memo-relayer identity / RELAYER_SECRET_KEY)
  Relay API http://localhost:3101/  (readOnly)
  Demo send off (demo trigger needs a relayer key (relay is read-only))
200 /   200 /health   200 /withdrawals/1   403 POST /demo/withdraw   503 POST /relay/1
SIGTERM → stopped cleanly; no orphan processes
```

---

## Steps 2–4: Documentation

- **[LICENSE](LICENSE)**: MIT, © 2026 MemoOutbox contributors.
- **[README.md](README.md)**, rewritten for a 3-minute review:
  - pitch and problem;
  - an honest evidence table (3 verified GitHub issues, team notes, unverified Stack Exchange links);
  - an ASCII architecture diagram, including the refund timeout and the M/W bypass;
  - all 3 contracts, 4 public roles and **19 verified tx links**, programmatically checked against the web app's proof list (one hand-abbreviated hash was wrong and has been fixed);
  - what's live, local, demo-only, untested and roadmap;
  - how to run, with the one command, an env table, and individual build and test commands;
  - security and trust model;
  - repo layout.
- **[AGENTS.md](AGENTS.md)**: repo map, exact commands, IDs and aliases, 9 hard rules (secrets, demo trigger only on Testnet, no `Buffer` in guard-sdk, no `cancel()`, TTL, single relay instance, no fake stats, demo label, no unrequested commits), and a verification checklist.
- **[SUBMISSION.md](SUBMISSION.md)**: title, tagline, ~280-character summary, full description, contract IDs, key proof links, URL placeholders (GitHub filled in), and a timed **~110 s video script** (0:00 hook → 0:15 SEP-29 block → 0:35 ClearShield `< 0.1 ms` → 0:55 live `C…` send and memo on Stellar Expert → 1:25 #2 refund and the M/W matrix → 1:40 trust model and wrap-up), with a fallback if the relay is read-only.
- **`.env.example`** now documents `RELAY_READ_ONLY`, `WEB_PORT` and the Testnet contract fallback. All secret values remain empty.

---

## Step 5: Fresh-clone check

I copied the 79 files from `git ls-files -co --exclude-standard` into `/tmp/memo-outbox-judge-check`. The copy had no `.env`, `.relay-state.json`, keys, `node_modules`, `dist` or `target`.

| Step | Result |
|---|---|
| `npm install` | exit 0, 13 s, **0 vulnerabilities** |
| `npm run build` (including `stellar contract build` from an empty `target/`) | exit 0, 37 s |
| `npm test` (including `cargo test`) | exit 0, 68 s: 51 + 65 + 14 + 5 + 20 = **155 passed** |
| **Reproducible WASM** | The fresh `demo_smart_account.wasm` sha256 `4f045986…9250921` equals the deployed WASM hash. The fresh `memo_outbox.wasm` sha256 `2fd4ca24…3188fc4` equals the WASM fetched from the live contract (`stellar contract fetch`). |
| `npm run demo` as a judge (`env -i`, no `stellar` CLI, empty `HOME`, `dist/` deleted first) | Auto-built guard-sdk and relay, started read-only, `5273/` and `3101/`, `/health` and `/withdrawals/3` all returned 200 (`"status":"Fulfilled"` read live from chain). No state file was written. Ctrl-C stopped cleanly with no orphan processes. |

The Stellar CLI was available on this machine for `stellar contract build`. A judge without it can use `npm run build:js` and `npm run test:js`, and `npm run demo` doesn't need it. `/tmp/memo-outbox-judge-check` was deleted afterwards.

---

## Step 6: Final audit

| Check | Result |
|---|---|
| `npm run typecheck` | exit 0 (guard-sdk, relay, web) |
| `npm run build` | exit 0. WASM: memo_outbox 15,862 B (12 exports), demo_smart_account 3,941 B (3 exports). Web: main 807.17 KB (178.60 KB gzip), lazy stellar-sdk chunk 300.50 KB, CSS 29.78 KB |
| `npm test` | **155 passed**: guard-sdk 51, relay 65 (was 51), web 14 (was 11), memo_outbox 20, demo_smart_account 5. 0 Rust warnings. |
| `npm audit` | 0 vulnerabilities |
| `bash -n scripts/deploy-testnet.sh`, `node --check scripts/demo.mjs` | OK |
| Secret scan `\bS[A-Z2-7]{55}\b` | **0 hits** in 195 files: the whole repo except `node_modules/`, `target/` and `.git/`, including `dist/` folders and the git-ignored `.relay-state.json`. Also 0 hits in all session logs. |
| `.gitignore` | `.env`, `.relay-state.json`, `dist/`, `node_modules/` and `target/` are all confirmed ignored (`git check-ignore`). No generated file is untracked. |
| Relative markdown links in README, AGENTS, SUBMISSION, phase3, phase4 | All resolve, including `#how-to-run` and `#live-testnet-deployments-and-verified-proofs` |
| `contracts/*` and `packages/guard-sdk` | **Unchanged** in Phase 4 |

### Files changed in Phase 4

- **Modified:** `.env.example`, `README.md`, `package.json`, `apps/relay/src/{chain,config,http,index}.ts`, `apps/relay/test/http.test.ts`, `apps/web/src/{App.tsx,config.ts,components/ui.tsx,lib/format.ts,lib/relay.ts,tabs/ClearShieldTab.tsx,tabs/ProofsTab.tsx,tabs/WithdrawTab.tsx}`, `apps/web/test/{format.test.ts,render.test.tsx}`
- **New:** `LICENSE`, `AGENTS.md`, `SUBMISSION.md`, `phase4.md`, `scripts/demo.mjs`, `apps/relay/test/readonly.test.ts`

Nothing was committed or pushed.

---

## Pre-submit checklist

- [ ] Restart your local relay and web (they're still running pre-Phase-4 relay code on 3001/5173), then look over the UI fixes in Chrome
- [ ] Commit and push Phase 4 to `FLAFAV999/memo-outbox`
- [ ] Record the demo video from the script in [SUBMISSION.md](SUBMISSION.md) and add its URL
- [ ] Optional: host the web app and add a live demo URL (it works read-only against a public relay, or with no relay at all)
- [ ] Paste the title, tagline, summary and description from SUBMISSION.md into DoraHacks
- [ ] Submit before **2026-12-29**
