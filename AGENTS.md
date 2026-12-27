# AGENTS.md

A guide for AI coding agents and contributors working in this repo. Read it before changing anything.

## Start the demo

```bash
npm install && npm run demo     # relay :3001 + web http://localhost:5173, Ctrl-C stops both
```

Without Stellar CLI identities the relay runs **read-only**. That's expected, not an error.

## Repo map

| Path | What | Tests |
|---|---|---|
| `contracts/memo_outbox/` | Soroban escrow: `create_withdrawal`, `mark_fulfilled`, `refund`, getters, admin config | 20 (`cargo test`) |
| `contracts/demo_smart_account/` | DEMO custom account (`__check_auth`, one ed25519 owner) | 5 |
| `packages/guard-sdk/` | ClearShield: `destination.ts` (StrKey G/M/C/W, SEP-29), `memo.ts`, `scamGuard.ts`, `receipt.ts` | 51 (vitest) |
| `apps/relay/` | Relayer + JSON API + Testnet demo trigger. Entry `src/index.ts`, HTTP `src/http.ts`, config `src/config.ts` | 68 |
| `apps/web/` | Vite + React 19 + Tailwind 4 UI. Tabs in `src/tabs/`, public IDs in `src/config.ts` | 34 |
| `scripts/demo.mjs` | `npm run demo` launcher (no dependencies) | smoke-tested |
| `scripts/deploy-testnet.sh` | Reproducible Testnet deploy using CLI identities | `bash -n` |
| `phase1.md` … `phase4.md` | Build log with verified results | n/a |

## Commands (from the repo root)

| Command | Does |
|---|---|
| `npm run demo` | Starts relay and web together (live if demo identities exist, otherwise read-only) |
| `npm run build:js` | guard-sdk → relay → web (no Rust) |
| `npm run build` | `build:js` plus `stellar contract build` (needs Rust `wasm32v1-none` and the Stellar CLI) |
| `npm run test:js` | All TS test suites |
| `npm test` | All TS suites plus `cargo test` |
| `npm run typecheck` | `tsc --noEmit` in every workspace |
| `cargo test -p memo-outbox` / `cargo test -p demo-smart-account` | One contract |
| `npm run <script> -w @memo-outbox/{guard-sdk,relay,web}` | One workspace |

Build order matters: relay and web import `@memo-outbox/guard-sdk` from its `dist/`, so build guard-sdk first. `build:js` does this.

## Testnet IDs and CLI aliases

| Alias | ID |
|---|---|
| `memo_outbox` | `CDH3SMZRIUPR47BKLOIAMC65YYSMP72QH2AADE3MHB457XUQL4XUCLD3` |
| `memo_outbox_xlm_sac` | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| *(no alias)* Testnet USDC SAC, registered in `memo_outbox` | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`) |
| `demo_smart_account` | `CCZRZDPEUNMEVYSZMLG2EKGSTMM5H6UAVZQY56IYPU2TEFWMFXVB53MP` |

| CLI identity | Public key | Role |
|---|---|---|
| `memo-admin` | `GBC6TH57TUHUGLD4YTSWLWCJZVS7EE56JAULZGQW2PYYK5G72ACN2K7S` | contract admin |
| `memo-relayer` | `GBBH425UYSWRHNFVZCYPXSERFNHFNRFCOOGJQPHJEVNOLE3VA4Z2HJTA` | only caller of `mark_fulfilled` |
| `memo-sender` | `GCKDCBUUOEJ7IA4W3QMQ4BFHXWPEDFOKQTMHR2JTQ4UJ7V7PYVAW5LDD` | G sender / smart-account fee payer |
| `memo-cex-dest` | `GBVJDPXBQUENIO6AMPWB25T4LNSAPVFGHUKN2KITMRIUHMDPKAZ6BXHX` | simulated exchange (SEP-29 memo required) |
| `demo-sa-owner` | `GBJELYELIGNV63PGCFMUFMKCHBYKZ7OXN5PCWKV7KV4XK23VME6NRSCQ` | ed25519 owner of the demo smart account (unfunded) |

These defaults are also in `apps/relay/src/config.ts` (`TESTNET_DEFAULTS`) and `apps/web/src/config.ts` (`IDS`). Keep all three in sync. Use the CLI with aliases and `--network testnet`, and add `--send=no` for read-only calls.

## Hard rules (don't break these)

1. **Never commit, print or log a secret.** That covers `S…` seeds, `.env`, `.relay-state.json`, `~/.config/stellar`. Keys load in memory only, via `stellar keys show` or `*_SECRET` env vars, and error messages must never echo them. Before finishing, run the scan: `git ls-files -co --exclude-standard | xargs grep -lE '\bS[A-Z2-7]{55}\b'` must print nothing.
2. **Never send `POST /demo/withdraw` outside Testnet, and never weaken its guards:**
   - Testnet passphrase check;
   - `ENABLE_DEMO_TRIGGER=true` opt-in;
   - ≤ 2 XLM cap (`DEMO_MAX_STROOPS`);
   - cooldown;
   - 4 KB body limit;
   - ClearShield validation before signing;
   - disabled when read-only.

   The tests in `apps/relay/test/demo.test.ts` and `readonly.test.ts` must keep passing.
3. **Never use Node's `Buffer` in `packages/guard-sdk/src`.** It runs in browsers, where `Buffer` doesn't exist. It once made SEP-29 fail open, silently reporting "no memo needed". Use `atob`, `TextEncoder` and `Uint8Array`. Import from `@stellar/stellar-sdk/base`, not the full SDK.
4. **Never add a pre-deadline `cancel()` to `memo_outbox`.** It would let a sender race the relayer and get paid twice. Refunds stay permissionless and only after `deadline_ledger`.
5. **Keep `extend_ttl` on every state change in the contract.** Withdrawal records must outlive their deadline so `refund` can find them.
6. **The relay is single-instance per relayer key.** All its transactions share one sequence number. Keep sign → save → submit ordering and the crash-safe state writes (temp file, fsync, rename).
7. **No fake stats and no blind timers in the UI.** Every number is computed locally or read from chain. Research claims stay labelled as team notes unless verified.
8. `demo_smart_account` is **DEMO ONLY, not an audited wallet**. Keep that label wherever it appears.
9. Don't commit or push unless the maintainer asks.

## Verification checklist (before handing work back)

- [ ] `npm run typecheck` passes
- [ ] `npm run test:js`: guard-sdk 51, relay 68, web 34 (or more) all pass
- [ ] `cargo test`: 20 + 5 pass (if contracts were touched)
- [ ] `npm run build` succeeds (or `build:js` if no Rust)
- [ ] `npm run demo` starts; `curl localhost:5173/`, `curl localhost:3001/` and `curl localhost:3001/health` return 200; Ctrl-C leaves no orphan processes
- [ ] The secret scan prints nothing, including over `apps/web/dist/`
- [ ] `git status` shows no `dist/`, `node_modules/`, `target/`, `.env` or `.relay-state.json`
- [ ] Docs updated if any ID, hash, command or test count changed (README, AGENTS.md; SUBMISSION.md is local-only and not in git)
