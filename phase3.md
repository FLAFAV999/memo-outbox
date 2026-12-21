# Phase 3: Smart-account demo, demo trigger, and web app

Phase 3 adds three things:

- a demo smart account (`C...`) that withdraws to an exchange with a memo through MemoOutbox;
- a guarded Testnet-only demo trigger on the relay;
- the `apps/web` front end that shows MemoOutbox and ClearShield end to end.

Every hash below was checked on-chain on Testnet. No secrets appear in this file.

Explorer links use `https://stellar.expert/explorer/testnet/tx/<hash>` and `.../contract/<id>`.

---

## 1. `contracts/demo_smart_account`

A minimal account contract built on `CustomAccountInterface`.

> **DEMO ONLY — not an audited production smart wallet.** It has one ed25519 owner. It has no policies, spending limits, key rotation, recovery or multisig.

- `__constructor(owner_pubkey: BytesN<32>)` stores the owner and extends instance TTL.
- `owner()` returns the stored key, or `Error::NotInitialized`.
- `__check_auth(payload, signature: BytesN<64>, contexts)` verifies the signature over the payload with `ed25519_verify` and bumps the TTL.
- TTL is extended explicitly: a 30-day bump with a 29-day threshold, clamped to `max_ttl`.
- Tests (5/5) use a real ed25519 key from `ed25519-dalek`:
  - the constructor stores the owner;
  - a valid signature is accepted;
  - a signature from the wrong key is rejected;
  - a signature over a different payload is rejected;
  - a tampered signature is rejected.

### Testnet deployment

| Item | Value |
|---|---|
| Alias | `demo_smart_account` |
| Contract | [`CCZRZDPEUNMEVYSZMLG2EKGSTMM5H6UAVZQY56IYPU2TEFWMFXVB53MP`](https://stellar.expert/explorer/testnet/contract/CCZRZDPEUNMEVYSZMLG2EKGSTMM5H6UAVZQY56IYPU2TEFWMFXVB53MP) |
| WASM | 3,941 bytes optimized, 3 exports. Hash `4f04598632996ab7247fb5bfc35c1ceee2fbe86691087cf7e992c8a4e9250921` |
| Owner | CLI identity `demo-sa-owner` (`GBJELYELIGNV63PGCFMUFMKCHBYKZ7OXN5PCWKV7KV4XK23VME6NRSCQ`), pubkey hex `5245e08b…613cd8`. The identity is unfunded and used only for signing. |
| Upload WASM | [`4f8f1478…bf30cbe`](https://stellar.expert/explorer/testnet/tx/4f8f147898a34a45da00f5fa81d1416181ff52a5bfc3bde4a3e5137e1bf30cbe) |
| Create contract | [`64cba609…16df1fc`](https://stellar.expert/explorer/testnet/tx/64cba60921a04e6107c51ebfeacd2383c564f74f8c34be68cf801735716df1fc) |
| Fund 20 XLM (SAC transfer from `memo-admin`) | [`cb1e961c…c345aa2`](https://stellar.expert/explorer/testnet/tx/cb1e961c987ee6d56fdbfe916a05c57661a90d00c6063a438d0cefef7c345aa2) |

After deployment, `owner()` returned the expected hex key and the SAC balance was `200000000` stroops.

### Live withdrawal #3: from the smart account (`C...`)

Created by `node apps/relay/dist/cli/smart-account-withdraw.js`. The fee payer was `memo-sender`, and the `C...` account authorised the withdrawal with its own `__check_auth`.

Parameters: amount 2 XLM, `MemoKind::Text("smart-acct-demo")`, destination `memo-cex-dest`, deadline ledger 6358532 (submitted at ledger 6358469, so now+63 including a margin over the minimum).

| Step | Tx | Ledger | What was checked |
|---|---|---|---|
| `create_withdrawal` | [`431e760b…6afec8f9`](https://stellar.expert/explorer/testnet/tx/431e760b2c2595154d93ee34eb7763ee29fefaea3f14cafef088ed246afec8f9) | 6358471 | Decoded auth entry: credentials `address_v2`, address = the `C...` account, 64-byte signature, root invocation `create_withdrawal`, sub-invocation SAC `transfer` |
| Classic payment (relay) | [`686fc9a8…bf382c4df`](https://stellar.expert/explorer/testnet/tx/686fc9a8d6077ec9e55cfe2c92ee1b254ffac535d06da74ab520f99bf382c4df) | 6358473 | Horizon: successful, `memo_type` text, memo `smart-acct-demo`, 2.0000000 XLM native to `memo-cex-dest` |
| `mark_fulfilled` (relay) | [`2aebdc98…149f0ee7`](https://stellar.expert/explorer/testnet/tx/2aebdc98125abd792251f2c495cb468301355501f7a30174be466848149f0ee7) | 6358474 | successful |

Results:

- `get_withdrawal(3)` returned status `Fulfilled`, sender = the `C...` account, and a `classic_tx_hash` equal to the Classic payment above.
- Balances: the `C...` account went from 200000000 to 180000000 stroops; `memo-cex-dest` went from 10004.9999900 to 10006.9999900 XLM.

---

## 2. Relay: Testnet demo trigger

New relay modules:

- `apps/relay/src/submitter.ts`:
  1. simulates `create_withdrawal`;
  2. signs each auth entry for the smart account with `authorizeEntry`, using the owner key (valid until latest+100);
  3. prepares the transaction, signs it with the fee payer, then sends and polls.
- `apps/relay/src/demo.ts`: validation and guard rails.
- `apps/relay/src/http.ts`: the routes below.

| Route | Behaviour |
|---|---|
| `GET /demo/config` | Public information only: enabled or reason, network, contract, SAC and smart-account IDs, demo destination, sender kind, `minDeadlineLedgers` read from the contract, recommended margin of 3. |
| `POST /demo/withdraw` | Body `{dest, amount?, memoKind, memoValue}`. Returns `{withdrawalId, createTxHash, senderAddress, senderKind, amountStroops, deadlineLedger, links}`. The relay then processes the withdrawal immediately. |

Guard rails (all unit-tested):

- **Testnet only.** The trigger is disabled unless `NETWORK_PASSPHRASE` is exactly `Networks.TESTNET`. Public, Futurenet and custom passphrases are refused.
- **Opt-in.** The trigger is off unless `ENABLE_DEMO_TRIGGER=true`. When off, it returns 403.
- **Amount cap.** At most 2 XLM. Zero, malformed and above-cap amounts return 400. The default is 1 XLM.
- **Cooldown.** One accepted request per `DEMO_COOLDOWN_MS` (default 15 s). Further requests get 429 with `retryAfterSec`. Invalid requests don't consume the cooldown.
- **ClearShield first.** `resolveDestination` and memo validation run before anything is signed.
- **Request limits.** Bodies are capped at 4 KB (413); invalid JSON returns 400.
- **No secret output.** Keys load in memory from CLI identities (`demo-sa-owner`, `memo-sender`). `*_SECRET` environment variables are optional. No key material appears in responses, logs or error messages.

Live check (relay started with `ENABLE_DEMO_TRIGGER=true`):

- `/demo/config` reported `enabled`, `smart_account_C`, `minDeadlineLedgers 12`.
- `POST` with 1 XLM and memo id `424242` created **withdrawal #4** from the `C...` account (deadline ledger 6358569):
  - create [`f1aee31d0b9dce0e2f439721efee6d41296bc480d2fca9ed759238e8eb96b1b3`](https://stellar.expert/explorer/testnet/tx/f1aee31d0b9dce0e2f439721efee6d41296bc480d2fca9ed759238e8eb96b1b3)
  - Classic payment [`5f11a9443553b2b322e1058087c39a1ead6d33c5c01c436f35b8b87dc4ab9ee0`](https://stellar.expert/explorer/testnet/tx/5f11a9443553b2b322e1058087c39a1ead6d33c5c01c436f35b8b87dc4ab9ee0). Horizon: memo id `424242`, 1.0000000 XLM native to `memo-cex-dest`.
  - fulfill [`e09aec748d3727eeff726f380447907c661f2b9de4358e2f4c6bd24f6f9ea2dc`](https://stellar.expert/explorer/testnet/tx/e09aec748d3727eeff726f380447907c661f2b9de4358e2f4c6bd24f6f9ea2dc)
  - Final status: `Fulfilled`.
- An immediate second `POST` returned **429** (`retryAfterSec` 9). A request for 3 XLM returned **400** (cap).

Claimable-balance lookup is done **directly from the web app** against Horizon (`/claimable_balances?claimant=`). There is no relay proxy, because the data is public and needs no key.

---

## 3. `apps/web`

Stack: Vite 8, React 19, TypeScript, Tailwind 4. It imports `@memo-outbox/guard-sdk` directly, so ClearShield runs locally in the browser with no server round-trip.

- **Header**
  - Brand and Testnet badge.
  - Relay health pill (polled every 10 s).
  - Optional Freighter connect, which checks the wallet is on Testnet. Without an extension it shows "1-click Demo Mode is ready".
- **Withdraw tab**
  - 3 scenarios:
    1. exchange `G...` plus memo;
    2. missing memo on a SEP-29 destination, which is blocked;
    3. a muxed `M...` destination.
  - A form with live `resolveDestination` and debounced live SEP-29 lookup.
  - A receipt from `explainWithdrawal`, showing the verdict, route, checks, timing and the raw JSON.
  - A demo send button, or a wallet send button when connected. It is disabled on a block verdict, with the reason shown.
  - A 4-step live timeline (created → seen → paid → fulfilled), polled every 2 s, with the memo verified on Horizon.
  - The `G↔M` / `C↔W` (CAP-84) matrix with an encoder and decoder.
- **ClearShield tab**
  - Asset panel: lookalike scoring with reasons and timing, plus an "I understand the risk" acknowledgement instead of a blind countdown.
  - Address-poisoning panel: character diff and checksum check.
  - Spam panel: sample claimables split into safe and quarantined, plus a live Horizon inspection.
- **Proofs & Why tab**
  - Lookups #1, #2 and #3 against the live contract.
  - An evidence table of verified Testnet transaction hashes.
  - A research section, with the referenced GitHub issues verified open:
    - freighter#1794
    - freighter#3158
    - freighter-mobile#998
  - A trust model listing what is live, what is local and what is demo or roadmap.

The UI has no fake statistics and no 30-second timers. Every number shown is either computed locally or read from chain.

### Run locally

```bash
npm install && npm run build
ENABLE_DEMO_TRIGGER=true npm start -w @memo-outbox/relay   # http://localhost:3001
npm run dev -w @memo-outbox/web                            # http://localhost:5173
# VITE_RELAY_URL overrides the relay URL (public value, baked into the bundle)
```

---

## 4. Integration bug fixed in `packages/guard-sdk`

**Bug:** `decodeDataValue` (SEP-29) used `Buffer.from(v, "base64")`. `Buffer` doesn't exist in browsers, so the lookup threw and the check **failed open**: it returned `not_required` for an exchange account that does require a memo. That would let the web app send a memo-less payment to a SEP-29 destination. Node tests didn't catch it because Node defines `Buffer`.

**Fix:**

- Decode with `atob`, which exists in both browsers and Node.
- Add the regression test "detects required in a browser-like runtime without Buffer". It sets `globalThis.Buffer = undefined` and asserts `required`.
- guard-sdk now has 51/51 tests, and the relay suite was re-run (51/51).

**Also changed:** guard-sdk now imports `StrKey` and `encodeMuxedContractAddress` from `@stellar/stellar-sdk/base`, which has no RPC or Horizon client. Behaviour is unchanged, and the web bundle shrank from 1,103 KB to 806 KB (from 267 KB to 178 KB gzipped).

`contracts/memo_outbox` was **not changed**.

---

## 5. Verification (final run)

| Check | Result |
|---|---|
| `cargo test`: memo_outbox | 20/20 |
| `cargo test`: demo_smart_account | 5/5, 0 warnings |
| `npm test`: guard-sdk | 51/51 (4 files) |
| `npm test`: relay | 51/51 (5 files), including demo guard rails and HTTP routes |
| `npm test`: web | 11/11 (2 files): formatting helpers plus server-render smoke tests of App and all 3 tabs |
| `npm run build` (root: guard-sdk, relay, web, contracts) | exit 0. Contracts: memo_outbox 15,862 B (12 exports), demo_smart_account 3,941 B (3 exports) |
| Web bundle | main 806.40 KB (178.28 KB gzip), stellar-sdk lazy chunk 300.50 KB (91.02 KB gzip), CSS 30.64 KB |
| `bash -n scripts/deploy-testnet.sh` | OK |
| `npm audit` | 0 vulnerabilities, after overriding `semver` to `^7.8.6` under `@stellar/freighter-api` to clear a ReDoS advisory |
| Web smoke test (`vite preview`) | `/`, JS, CSS and favicon all returned 200 |
| Relay API with browser `Origin` header | `/health`, `/demo/config`, `/withdrawals` and `/withdrawals/3` returned 200 with `Access-Control-Allow-Origin: *`. `OPTIONS /demo/withdraw` returned 204. |
| Secret scan `\bS[A-Z2-7]{55}\b` | **0 hits** across 163 files: tracked and untracked repo files, `apps/web/dist`, `apps/relay/dist`, `packages/guard-sdk/dist`, `.relay-state.json`, and the relay and test logs |
| Git hygiene | `.env`, `.relay-state.json`, `dist/`, `node_modules/` and `target/` are ignored (checked with `git check-ignore`). No generated file shows as untracked. |

`.env.example` now documents the demo variables with empty `*_SECRET` values, plus `VITE_RELAY_URL`. The root `build` script now includes `apps/web`.

---

## 6. Caveats

- **Wallet mode is untested.** The Freighter send path (`G...` sender) typechecks and builds, but no browser or extension was available. All live sends went through demo mode and the CLI.
- **No browser in this environment.** The UI was checked with server-render tests and HTTP smoke tests, not with clicks.
- **Research numbers come from team notes.** The UI labels them that way.
- **Stack Exchange links weren't verified.** #6436 and #6434 returned HTTP 403 to automated fetches and are marked unverified in the UI.
- **Demo placeholder addresses.** The fake issuers and spam senders in the ClearShield samples are generated placeholders, not real accounts.
- **Claimables are fetched from Horizon by the browser,** not through the relay.
- **The demo smart account is not a production wallet** (see §1). The demo trigger must stay off outside Testnet; the code enforces this.

---

## 7. Phase 4 readiness

Phase 3 is complete and verified. Phase 4 can start:

1. **README:** architecture, quick start (section 3 above), live IDs, proof hashes.
2. **AGENTS.md:** repo map, commands, the security rules (no secrets, demo trigger only on Testnet).
3. **`research/` cleanup:** keep sourced claims, mark the rest as team notes.
4. **Live deploy and fresh-clone check:** clone, `npm install`, `npm run build`, `npm test`, then run the relay and web against the existing Testnet contracts.
5. **Demo video script:** scenarios 1–3, smart-account withdrawal with the live timeline, ClearShield tabs, Proofs tab.
6. **Final submission** before 2026-12-29.

Note for the push: locally, `git log` shows only the Phase 1 commit, and the Phase 2 and Phase 3 files are uncommitted in the working tree. Nothing was committed during Phase 3.
