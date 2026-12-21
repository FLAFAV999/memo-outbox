# MemoOutbox: Phase 1 Summary

## 1. Overview

**MemoOutbox** is a Soroban escrow and memo relay. It lets Smart Accounts (`C...`) withdraw to exchange deposit addresses that require a Classic memo, which a Soroban `transfer` cannot carry. It comes with **ClearShield**, a thin pre-flight guard that runs every check instantly ("0-second"), with no blind anti-scam waiting timer.

- **Hackathon:** Stellar Hacks: Full Orbit (deadline 2026-12-29)
- **Status:** **Phase 1 complete. Not yet deployed or committed.** The git repo is initialized with no commits. The deploy script has been written and syntax-checked but not run.

## 2. Environment & verified versions

| Component | Version |
|---|---|
| OS | WSL2 Ubuntu (Linux 6.6.87.2-microsoft-standard-WSL2) |
| Rust | `rustc 1.100.1`, target `wasm32v1-none` |
| Node.js | `v26.15.1` |
| Stellar CLI | `stellar 30.1.0` (stellar-xdr 30.0.0), Testnet Protocol 30 |
| `soroban-sdk` | `30.1.0` (latest on crates.io). Events use `#[contractevent]` with `#[topic]` fields. |
| `@stellar/stellar-sdk` | `17.5.0` (npm `latest`) |
| Dev tooling | TypeScript `7.1.2`, Vitest `5.1.2` |

CLI conventions come from `stellar skill`:

- Use named identities (`stellar keys generate --fund`), not raw secret keys.
- Use contract aliases (`--alias`, `--id <alias>`). Don't keep contract IDs in env vars.
- Use `--send=no` for read-only calls.

## 3. Protocol 30 / CAP-84 `W...` findings

A Node probe against `@stellar/stellar-sdk` 17.5.0 confirmed the following:

- **Payload layout:** 40 raw bytes. That is the 32-byte contract ID followed by an 8-byte **big-endian** u64 sub-ID, which encodes to a **69-character** StrKey. This is the same shape as SEP-23 `M...` addresses (32-byte ed25519 key + 8-byte BE u64). The SDK's internal `packMuxedContract` / `unpackMuxedContract` use this layout.
- **SDK helpers:**
  - `StrKey.encodeMuxedContract`, `StrKey.decodeMuxedContract` and `StrKey.isValidMuxedContract` work on raw bytes.
  - The top-level `encodeMuxedContractAddress(C, id)` encodes from a `C...` address plus an ID. Its output matches a manual byte pack exactly.
  - `Address.fromString(W)` recognizes the address as type `muxedContract`.
- **No top-level decoder:** `packMuxedContract` and `unpackMuxedContract` aren't exported from the package root. `decodeAddressToMuxedAccount(W)` throws (it expects 56 characters). `guard-sdk` therefore implements `decodeMuxedContract(W)` itself, and a test checks the byte layout.
- **Range:** an ID of `2^64` or higher is rejected (`id value out of range for uint64`).

## 4. What was built

| Path | Contents |
|---|---|
| `Cargo.toml` | Rust workspace (`contracts/*`), `soroban-sdk = "30.1.0"`, size-optimized release profile |
| `package.json` | npm workspace (`packages/*`) |
| `contracts/memo_outbox/src/lib.rs` | The contract |
| `contracts/memo_outbox/src/test.rs` | 20 unit tests |
| `packages/guard-sdk/src/` | `destination.ts`, `memo.ts`, `scamGuard.ts`, `receipt.ts`, `index.ts` |
| `packages/guard-sdk/test/` | 4 Vitest suites, 50 tests in total |
| `scripts/deploy-testnet.sh` | Testnet deploy, `init` and XLM SAC registration. Not run yet. |
| `.env.example` | Settings template with no secrets |
| `.gitignore` | Excludes `.env*` (except the example), `*.key`, `*.pem`, `.stellar/`, `target/`, `test_snapshots/`, `node_modules/`, `dist/`, `.claude/settings.local.json` |
| `README.md` | Project overview |

### Contract highlights (`memo_outbox`)

- **Admin and config:**
  - `init` can only run once and requires the admin's auth. It checks that `0 < min ≤ max ≤ 30 days` of ledgers.
  - `set_relayer`, `register_token` (the token whitelist; `asset_issuer = None` means native XLM) and `set_paused` all require the admin's auth.
- **`MemoKind` validation:**
  - `None` is rejected.
  - `Text` must be 1–28 bytes of valid UTF-8.
  - `Id(u64)`, `Hash` and `Return` (each `BytesN<32>`) are accepted.
- **`dest_g` check:** must be 56 bytes, start with `G`, and use only the base32 alphabet. Full checksum validation happens off-chain in `guard-sdk`.
- **Explicit `extend_ttl`:** called on the instance, token and withdrawal entries. Each withdrawal record is kept alive until `deadline_ledger` plus a 30-day grace period. A code comment notes that forgotten `extend_ttl` calls are a recurring Soroban bug.
- **No pre-deadline `cancel()`, on purpose.** The relayer pays on Classic before it calls `mark_fulfilled`. A cancel function would let the sender race that payment and end up with the funds twice.
- **Pause only blocks `create_withdrawal`.** `mark_fulfilled` and `refund` keep working while paused.
- **`mark_fulfilled`:** requires the relayer's auth and `status == Pending`. It updates state before transferring funds, and stores `classic_tx_hash`.
- **`refund`:** anyone can call it once `sequence >= deadline_ledger`. Funds always go back to `w.sender`.
- **Events:**

  | Event | Topics | Data |
  |---|---|---|
  | `created` | `["created", id, sender]` | token, amount, dest_g, memo, deadline |
  | `fulfilled` | `["fulfilled", id]` | relayer, classic_tx_hash |
  | `refunded` | `["refunded", id]` | sender, amount |

- **Errors:** a typed `Error` enum with 13 codes, from `AlreadyInitialized = 1` to `Overflow = 13`.

### `guard-sdk` highlights (`@memo-outbox/guard-sdk`)

- **`destination.ts`**
  - `resolveDestination` detects `G...`, `M...`, `C...` and `W...` addresses and validates their checksums. It also rejects lowercase input and `S...` secret keys.
  - `encodeMuxed` / `decodeMuxed` and `encodeMuxedContract` / `decodeMuxedContract` use `bigint` IDs.
  - `checkSep29MemoRequired` decodes Horizon's base64 data value (`"MQ=="` is `"1"`). It accepts an injected `fetch` and has a 2500 ms timeout by default. On a timeout, network error or 5xx response it fails safe: status `unknown`, `treatAsRequired: true`.
  - `SAMPLE_CEX_DIRECTORY` is clearly labeled **DEMO/SAMPLE DIRECTORY — not an exhaustive registry**.
- **`memo.ts`**
  - `validateMemo` measures text in UTF-8 bytes (≤ 28, so emoji and accented characters count correctly) and rejects lone surrogates.
  - `id` is a `bigint` u64. Negative values, values above `2^64 - 1` and unsafe JS numbers are rejected.
  - `hash` / `return` must be 64 hex characters.
- **`scamGuard.ts`** (all synchronous, 0-second)
  - `scoreAssetRisk` returns a score from 0 to 100 and a level (`safe` / `caution` / `high`).
  - Lookalike detection is tiered, checking the strongest match first: folded characters (`U5DC` → `USDC`), then a one-character edit, then extra prefixes or suffixes. It covers `USDC`, `USDT0`, `USDe`, `MGUSD`, `YLDS`, `EURC` and `PYUSD`.
  - Scoring also uses `stellar.toml` status and issuer age.
  - `detectAddressPoisoning` compares the first 4 and last 4 characters against recent addresses.
  - `classifyClaimableSpam` looks for lure words (stake, claim, airdrop, profit, earn native, reward), URLs, unverified assets and impersonated assets.
- **`receipt.ts`**
  - `explainWithdrawal` returns `{ json, text }`. The verdict is `ok`, `review` or `block`.
  - The route is one of `memo_outbox_relay`, `direct_transfer` or `classic_payment`.
  - Each check reports pass, warn or fail. The JSON output is serializable because `bigint` values are rendered as strings.

## 5. Verification results

| Command | Result |
|---|---|
| `cargo test` (in `contracts/memo_outbox`) | `test result: ok. 20 passed; 0 failed`. No warnings. |
| `stellar contract build` | `memo_outbox.wasm`: **17,855 bytes** raw, **15,862 bytes** optimized. **12** exported functions: `create_withdrawal`, `get_config`, `get_token_info`, `get_withdrawal`, `init`, `is_token_supported`, `mark_fulfilled`, `next_id`, `refund`, `register_token`, `set_paused`, `set_relayer`. |
| `npm test` (guard-sdk) | `Test Files 4 passed (4)`, `Tests 50 passed (50)` |
| `npm run build` (guard-sdk) | `tsc` passed with no errors. `dist/` contains 5 `.js` files plus `.d.ts` files. `npm run typecheck`, which also covers the tests, passes too. |
| `bash -n scripts/deploy-testnet.sh` | Passed (`shellcheck` isn't installed, so it wasn't run) |

**Test coverage:**

- **Contract:** the happy path (balances, status, `classic_tx_hash`) and all 4 memo kinds. Rejections: double `init`, bad config, pause, unregistered token, amount ≤ 0, invalid memos including multibyte UTF-8, invalid `dest_g`, and out-of-range deadlines. Security: auth for admin and relayer, double fulfill, refund before the deadline, a third-party refund after it, fulfill after refund, and refund after fulfill.
- **guard-sdk:** multibyte memos over 28 bytes, IDs near `2^64 - 1`, negative and overflowing IDs, `M...` and `W...` round-trips (checked against the SDK's `MuxedAccount`), SEP-29 required / optional / 404 / timeout / unreachable, verified versus counterfeit `USDC` and `USDT0`, poisoning, spam, and receipt text and JSON.

## 6. Design decisions & known caveats

- **`init` front-run window.** Until `init` runs, anyone can call it. The contract uses `init` as specified, not `__constructor`. `scripts/deploy-testnet.sh` deploys and initializes back-to-back, then reads `get_config` and stops with an error if the stored admin isn't the deployer's identity. Switching to a `__constructor` would remove the window entirely.
- **Verified issuers.** `DEFAULT_VERIFIED_ASSETS` pre-fills only Circle's `USDC` (mainnet and testnet) and `EURC` (mainnet), and a test confirms each address has a valid checksum. Issuers for `USDT0`, `USDe`, `MGUSD`, `YLDS` and `PYUSD` aren't pre-filled. Pass them through `verifiedAssets` after checking each issuer's `stellar.toml`.
- **DEMO exchange addresses.** The entries in `SAMPLE_CEX_DIRECTORY` (Binance, Coinbase, Bybit and Kraken, each marked "(DEMO)") are placeholders derived from `sha256("memo-outbox:demo-cex:<name>")`. They belong to nobody and aren't real exchange wallets.
- **`set_relayer` affects pending withdrawals.** After rotation, only the new relayer can fulfill them. Rotate only after the old relayer has finished everything in flight.
- **SEP-29 fail-safe.** If Horizon is slow, unreachable or returns 5xx, the result is `unknown` with `treatAsRequired: true`. The receipt then marks a missing memo as `review`, or as `block` when the destination is a known exchange.
- **Relayer safety margin.** `mark_fulfilled` has no deadline check, so a late fulfillment still succeeds if nobody has refunded yet. But `refund` becomes possible at `deadline_ledger`. The relayer must stop starting Classic payouts some number of ledgers before the deadline (`RELAYER_DEADLINE_SAFETY_LEDGERS=30` in `.env.example`).
- **Trust model.** The contract can't verify Classic payments on-chain. Users trust the relayer the admin picked. `classic_tx_hash` is stored and emitted so anyone can audit each fulfillment.

## 7. Next steps (Phase 2 checklist)

- [ ] Run `./scripts/deploy-testnet.sh`. It creates and funds the `memo-admin` and `memo-relayer` identities through Friendbot, deploys the contract as alias `memo_outbox`, runs `init` with a deadline range of 60–17,280 ledgers, and registers the native XLM SAC (alias `memo_outbox_xlm_sac`).
- [ ] Build `apps/relay`:
  - Index `created` events.
  - Validate each withdrawal with `guard-sdk`.
  - Send the Classic payment with the memo.
  - Call `mark_fulfilled(id, classic_tx_hash)`.
  - Respect the deadline safety margin.
- [ ] End-to-end test of a real `C...` → `G...` Classic payment with memo, through `create_withdrawal` and then `mark_fulfilled`.
- [ ] End-to-end test of a timed-out withdrawal and a permissionless `refund`.
- [ ] Record the contract ID and the tx hashes (deploy, `init`, `register_token`, create, Classic payment, fulfill, refund) and link them on Stellar Expert (testnet) in the hackathon README.
