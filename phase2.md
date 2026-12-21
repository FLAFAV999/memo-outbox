# MemoOutbox: Phase 2 Summary (Testnet deployment + `apps/relay`)

**Status: Phase 2 complete.** `memo_outbox` is live on Stellar Testnet. `apps/relay` detected a `created` event on its own, sent a real Classic payment with an exchange memo, and called `mark_fulfilled`. A timed-out withdrawal was refunded by a third party. Every hash below was checked against Horizon (`successful: true`) and Soroban RPC. No secret keys appear in this document, the repo or any log.

For versions, event schemas and conventions, see [`phase1.md`](phase1.md).

## 1. Testnet deployment

| Item | Value |
|---|---|
| Network | Stellar Testnet (Protocol 30), `Test SDF Network ; September 2015` |
| **MemoOutbox contract** (alias `memo_outbox`) | [`CDH3SMZRIUPR47BKLOIAMC65YYSMP72QH2AADE3MHB457XUQL4XUCLD3`](https://stellar.expert/explorer/testnet/contract/CDH3SMZRIUPR47BKLOIAMC65YYSMP72QH2AADE3MHB457XUQL4XUCLD3) |
| **Native XLM SAC** (alias `memo_outbox_xlm_sac`) | [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |
| WASM | 15,862 bytes optimized (17,855 raw), 12 exported functions |
| On-chain config (`get_config`) | `min_deadline_ledgers: 12`, `max_deadline_ledgers: 17280`, `paused: false` |

### Public addresses (CLI identities; keys stay in `~/.config/stellar`, outside the repo)

| Identity | Role | Public key |
|---|---|---|
| `memo-admin` | Contract admin, and the third party who called `refund` | [`GBC6TH57TUHUGLD4YTSWLWCJZVS7EE56JAULZGQW2PYYK5G72ACN2K7S`](https://stellar.expert/explorer/testnet/account/GBC6TH57TUHUGLD4YTSWLWCJZVS7EE56JAULZGQW2PYYK5G72ACN2K7S) |
| `memo-relayer` | Configured relayer; signs Classic payouts and `mark_fulfilled` | [`GBBH425UYSWRHNFVZCYPXSERFNHFNRFCOOGJQPHJEVNOLE3VA4Z2HJTA`](https://stellar.expert/explorer/testnet/account/GBBH425UYSWRHNFVZCYPXSERFNHFNRFCOOGJQPHJEVNOLE3VA4Z2HJTA) |
| `memo-sender` | The user withdrawing funds | [`GCKDCBUUOEJ7IA4W3QMQ4BFHXWPEDFOKQTMHR2JTQ4UJ7V7PYVAW5LDD`](https://stellar.expert/explorer/testnet/account/GCKDCBUUOEJ7IA4W3QMQ4BFHXWPEDFOKQTMHR2JTQ4UJ7V7PYVAW5LDD) |
| `memo-cex-dest` | Simulated exchange deposit account (SEP-29 memo required) | [`GBVJDPXBQUENIO6AMPWB25T4LNSAPVFGHUKN2KITMRIUHMDPKAZ6BXHX`](https://stellar.expert/explorer/testnet/account/GBVJDPXBQUENIO6AMPWB25T4LNSAPVFGHUKN2KITMRIUHMDPKAZ6BXHX) |

## 2. Verified transactions

All transactions are on Testnet. "Ledger" is shown where it was read back from Horizon.

| Step | Tx hash | Ledger | Stellar Expert |
|---|---|---|---|
| Deploy 1/2: upload WASM | `21f99c18e1d8b6d1dad3a18770bce95e85aa5051a26848d1c7e01a44017f8685` | | [view](https://stellar.expert/explorer/testnet/tx/21f99c18e1d8b6d1dad3a18770bce95e85aa5051a26848d1c7e01a44017f8685) |
| Deploy 2/2: create contract | `ef77b02d5fb4e73ea08857d88140e6c862aa1e34a6691935d21548f884e3d285` | | [view](https://stellar.expert/explorer/testnet/tx/ef77b02d5fb4e73ea08857d88140e6c862aa1e34a6691935d21548f884e3d285) |
| `init` | `eb6d3f08d29a4dfc5abd38bf1d07110a6d9d983b1d25462b6d4783147fb9c41f` | | [view](https://stellar.expert/explorer/testnet/tx/eb6d3f08d29a4dfc5abd38bf1d07110a6d9d983b1d25462b6d4783147fb9c41f) |
| `register_token` (native XLM SAC) | `9beeddc1307ae13f51e6f000545e3c14ee326b561cafc8298cc92281df016452` | | [view](https://stellar.expert/explorer/testnet/tx/9beeddc1307ae13f51e6f000545e3c14ee326b561cafc8298cc92281df016452) |
| `manageData` `config.memo_required = "1"` (SEP-29) | `b48901730363086b39892badb251b4b0bc405ac7d30801b4d07ca8385ebb67bd` | 6358040 | [view](https://stellar.expert/explorer/testnet/tx/b48901730363086b39892badb251b4b0bc405ac7d30801b4d07ca8385ebb67bd) |
| **Happy path:** `create_withdrawal` (id 1, 5 XLM) | `44d3863db5860191a9948ed409e7c14a3c4d6e50e1eaa2655ec2ec429f03db40` | 6358193 | [view](https://stellar.expert/explorer/testnet/tx/44d3863db5860191a9948ed409e7c14a3c4d6e50e1eaa2655ec2ec429f03db40) |
| **Happy path:** Classic `Payment` with memo (sent by relay) | `37308cdb1c74f8fbd47b2ff36a993becb277aa272eb2283f47ab77f4542802b5` | 6358195 | [view](https://stellar.expert/explorer/testnet/tx/37308cdb1c74f8fbd47b2ff36a993becb277aa272eb2283f47ab77f4542802b5) |
| **Happy path:** `mark_fulfilled` (sent by relay) | `92057b8151b287edf0bdecd2f35e7ca8c05fba4fd7d20dd75b317e147ea735cf` | 6358196 | [view](https://stellar.expert/explorer/testnet/tx/92057b8151b287edf0bdecd2f35e7ca8c05fba4fd7d20dd75b317e147ea735cf) |
| **Timeout path:** `create_withdrawal` (id 2, 1 XLM) | `92392d975586b569382dd6a93d376c69ab11f025c36c2b4ccf92f87285178a24` | 6358243 | [view](https://stellar.expert/explorer/testnet/tx/92392d975586b569382dd6a93d376c69ab11f025c36c2b4ccf92f87285178a24) |
| **Timeout path:** permissionless `refund` (sent by `memo-admin`) | `d3a33081f278172f6bbd64b0183c003b44362779059ed241f93562fd3ac2b30d` | 6358258 | [view](https://stellar.expert/explorer/testnet/tx/d3a33081f278172f6bbd64b0183c003b44362779059ed241f93562fd3ac2b30d) |

Horizon reports the two deploy transactions as `HostFunctionTypeUploadContractWasm` and `HostFunctionTypeCreateContract`. `init` and `register_token` are `InvokeContract` calls from `memo-admin`.

## 3. Live SEP-29 verification

After the `manageData` transaction, Horizon returns the data entry base64-encoded:

```
GET /accounts/GBVJDPXB…BXHX  →  data: { 'config.memo_required': 'MQ==' }
```

`checkSep29MemoRequired` from `@memo-outbox/guard-sdk` (built `dist/`), run against live `https://horizon-testnet.stellar.org`:

```
memo-cex-dest: {"status":"required","treatAsRequired":true,"reason":"Account sets SEP-29 config.memo_required = 1."} 1150ms
memo-sender (control): {"status":"not_required","treatAsRequired":false,"reason":"Account does not set SEP-29 config.memo_required."}
```

## 4. End-to-end results

### Happy path: withdrawal id 1 (5 XLM, `MemoKind::Id(987654321012345)`)

1. `memo-sender` called `create_withdrawal(amount = 50000000, dest_g = memo-cex-dest, memo = {"Id":987654321012345}, deadline_ledger = 6358251)`, which was ledger 6358191 + 60.
2. The relay was already running. Its **poller found the `created` event on its own**; no manual `POST /relay` call was made. Relay log:
   ```
   00:57:03.700Z  created event          id 1, ledger 6358193
   00:57:06.632Z  classic payment signed hash 37308cdb…02b5
   00:57:17.320Z  fulfilled              classicTxHash 37308cdb…02b5, fulfillTxHash 92057b81…35cf
   ```
3. **Horizon proof for the Classic payment** (`GET /transactions/37308cdb…` and `/operations`):
   ```json
   { "successful": true, "ledger": 6358195, "source_account": "GBBH425U…HJTA",
     "memo_type": "id", "memo": "987654321012345", "fee_charged": "100", "operation_count": 1 }
   { "type": "payment", "asset_type": "native", "amount": "5.0000000",
     "from": "GBBH425U…HJTA", "to": "GBVJDPXB…BXHX", "transaction_successful": true }
   ```
4. **Contract state** (`get_withdrawal 1`): `"status":"Fulfilled"`, `"classic_tx_hash":"37308cdb1c74f8fbd47b2ff36a993becb277aa272eb2283f47ab77f4542802b5"`, which matches the Classic tx.
5. **Balances** (native XLM, from Horizon):

   | Account | Before | After | Change |
   |---|---|---|---|
   | `memo-cex-dest` | 9999.9999900 | 10004.9999900 | **+5.0000000** |
   | `memo-sender` | 10000.0000000 | 9994.7514999 | −5 escrowed, plus Soroban fees |
   | `memo-relayer` | 10000.0000000 | 9999.9858337 | Paid 5, repaid 5; net −0.0141663 in fees |

6. **Live idempotency check:** `POST /relay/1` after fulfillment returned `{"action":"already_final","status":"Fulfilled"}`. The relay log still shows exactly one signed Classic payment.

### Timeout path: withdrawal id 2 (1 XLM, `MemoKind::Text("refund-demo")`), relay stopped

1. The relay was stopped (process confirmed gone, port 3001 closed).
2. A deadline of exactly `now + 12` was **correctly rejected** in simulation with `Error(Contract, #8)` (`DeadlineOutOfRange`). The ledger had moved on between reading `now` and simulating, so the deadline was below `now + min`. Nothing was submitted. The withdrawal was then created with `deadline_ledger = 6358256`, which was ledger 6358241 + 15 (about 75 s).
3. A refund attempt **before** the deadline was rejected in simulation with `Error(Contract, #11)` (`DeadlineNotReached`).
4. At ledger 6358256 (≥ deadline), **`memo-admin`** called `refund(2)`. Horizon shows `source_account: GBC6TH57…2K7S` (memo-admin), not the sender. The event shows the SAC `transfer` going from the contract back to `memo-sender`.
5. `get_withdrawal 2`: `"status":"Refunded"`, `"classic_tx_hash":null`.
6. `memo-sender` balance went from 9993.5748342 to 9994.5748342, **+1.0000000 exactly**. The third party paid the refund fee.
7. **Restart check:** the relay was restarted with its saved state. It replayed id 2's `created` event, saw `Refunded` on-chain, recorded `status: "refunded"`, and signed **0** payments.

## 5. `apps/relay`

Built with Node `http`, `@stellar/stellar-sdk` 17.5.0 and `@memo-outbox/guard-sdk`. It has no other runtime dependencies.

| File | Purpose |
|---|---|
| `src/config.ts` | Reads env config. The contract ID falls back to `stellar contract alias show`. The key comes from `RELAYER_SECRET_KEY` or, failing that, `RELAYER_IDENTITY` via `stellar keys show`, held in memory only. Errors never contain the CLI output. |
| `src/amount.ts` | `stroopsToAmountString(bigint)`: exact 7-decimal output, rejects ≤ 0 and anything above Int64 |
| `src/memo.ts` | Maps `MemoKind` to `Memo` (`text`, `id(string)`, `hash(Buffer)`, `return(Buffer)`), plus a guard-sdk pre-flight check |
| `src/decode.ts` | Turns `scValToNative` contract types into typed objects |
| `src/state.ts` | Crash-safe JSON state: write to a temp file, `fsync`, then atomic `rename`, with mode 0600 |
| `src/relayer.ts` | Fulfillment state machine; the `ChainPort` interface makes it testable |
| `src/chain.ts` | Soroban RPC for reads (simulation) and `mark_fulfilled`; Horizon for Classic payments and fees |
| `src/poller.ts` | `getEvents` poller for topics `["created", *, *]` |
| `src/http.ts` | CORS JSON API |
| `src/index.ts` | Entry point. At startup it checks that the relayer key equals `get_config().relayer`. Shuts down cleanly on SIGINT/SIGTERM. |

Run it with: `npm run build -w @memo-outbox/relay && npm start -w @memo-outbox/relay`. `npm start` loads `../../.env` if that file exists.

### HTTP API (default port 3001; every response sends `Access-Control-Allow-Origin: *`)

| Endpoint | Returns |
|---|---|
| `GET /health` | `{ ok, network, contractId, relayerPublicKey, lastLedger, safetyLedgers }` |
| `GET /withdrawals` | Withdrawals in local relay state, newest first. Signed envelopes are left out. |
| `GET /withdrawals/:id` | `{ onChain, relay, links }`. `onChain` is the live `get_withdrawal`; `relay` is the local record. `links` are Stellar Expert Testnet URLs for the contract, destination account, Classic payment and `mark_fulfilled`. |
| `POST /relay/:id` | Triggers or retries fulfillment immediately. Status codes: 200, 404 (unknown id), 409 (already in progress), 502 (error). |

IDs are checked as u64 decimals; anything else returns 400.

### Reliability highlights

- **The relay can't pay twice.** It always reads `get_withdrawal` first, and `Fulfilled` or `Refunded` stops processing. It **signs the Classic transaction, then saves its hash and envelope, and only then submits it**. If a hash is already saved, the relay never builds a new payment:
  - If Horizon shows the tx succeeded, the relay only retries `mark_fulfilled`.
  - If Horizon shows the tx failed, it clears the record.
  - If Horizon can't find the tx, it resubmits the **same** envelope. That's always safe, because the sequence number can only be used once.
  - If the tx's 60 s time limit has passed, it clears the record, since that tx can no longer land.

  This closes the gap where a crash between submitting and saving would lead to a second payment.
- **Processing is serial.** The Classic payouts and `mark_fulfilled` all use the relayer account's one sequence number. The relay handles one withdrawal at a time and returns `busy` for a duplicate request.
- **Amounts are exact:** `bigint` stroops are formatted as strings, with no floating point. `Memo.id` gets the full u64 as a string.
- **Fees come from Horizon:** `fetchBaseFee() × RELAY_FEE_MULTIPLIER` (default 2), capped at `RELAY_MAX_FEE_STROOPS` (default 10,000). The live payment was charged 100 stroops.
- **Deadline safety margin:** the relay won't *start* a payout if `currentLedger > deadline_ledger − RELAYER_DEADLINE_SAFETY_LEDGERS`. The default is 6 for fast Testnet demos; 30 is recommended for production.
- **Pre-flight check:** before any payment, guard-sdk re-checks `dest_g` (StrKey checksum, must be a `G…` account) and the memo. The token comes from `get_token_info`: no issuer means `Asset.native()`, otherwise `new Asset(code, issuer)`. Unregistered tokens are rejected.
- **Poller:** it saves its progress only after finishing a window, so each event is processed at least once; processing is idempotent, so repeats are harmless. If the saved ledger is older than RPC's retention, it jumps to the oldest ledger RPC still has. Every tick it retries records that aren't final.

## 6. Test & build results

Final regression run, after all Phase 2 changes:

| Command | Result |
|---|---|
| `npm test -w @memo-outbox/relay` | `Test Files 4 passed (4)`, `Tests 37 passed (37)` |
| `npm run typecheck` / `npm run build` (relay) | Pass; `dist/` has 12 `.js` modules |
| `npm test -w @memo-outbox/guard-sdk` (re-run) | `Test Files 4 passed (4)`, `Tests 50 passed (50)` |
| `npm run build` (guard-sdk) | Pass |
| `cargo test` (re-run) | `test result: ok. 20 passed; 0 failed` |
| `stellar contract build` | 15,862 bytes optimized (17,855 raw), 12 exported functions |
| `bash -n scripts/deploy-testnet.sh` | Pass |
| Secret scan (`S[A-Z2-7]{55}`) of all tracked and untracked repo files, `.relay-state.json` and the E2E logs | No matches |

**What the relay tests cover:**

- **`stroopsToAmountString`:** 1 stroop, whole units, `123456789n`, Int64 max, values above 2^53, and rejection of 0, negative, overflow and non-bigint input.
- **Memo mapping:** all 4 kinds, with `Id = 2^64 − 1` surviving an XDR round-trip.
- **Deadline margin:** at the boundary, too close, and past the deadline.
- **Idempotency:**
  - Already `Fulfilled` or `Refunded` means no payment calls.
  - A saved `classicTxHash` means only `mark_fulfilled` is retried, even with a fresh `Relayer` after a restart.
  - An unknown outcome resubmits the same envelope.
  - An expired tx is rebuilt only after it's cleared.
  - Two concurrent requests for the same id produce one payment.
- **Pre-flight:** a bad checksum, a `C…` destination, an over-long or empty memo, a `None` memo and a short hash are all rejected before any payment call. So is an unregistered token.
- **Other:** atomic state reloads after a restart, the HTTP routes, and CORS.

`packages/guard-sdk` and `contracts/memo_outbox` were **not changed**; no integration bugs turned up in them.

## 7. Changes made in Phase 2

- `scripts/deploy-testnet.sh`:
  - The default `MIN_DEADLINE_LEDGERS` is now **12** (~60 s); `MAX` stays at 17,280.
  - The script now records every transaction hash with a Stellar Expert link, read from the CLI's `Signing transaction:` line.
  - Read-only calls run with `-q`.
- `package.json`: workspaces now include `apps/*`; root `build` and `test` cover the relay.
- `.env.example`: all relay variables added, with no real values.
- `.gitignore`: added `.relay-state.json` and `.relay-state.json.tmp`. Confirmed with `git check-ignore`.
- New: `apps/relay/` (12 source files, 4 test suites plus a helper).

## 8. Caveats & notes for judges

- **The E2E sender was a `G…` account.** `memo-sender` is a Classic account standing in for a smart account. The contract only calls `sender.require_auth()`, so a `C…` smart account calls the same `create_withdrawal`. The smart-account wallet flow itself (passkeys and so on) will be shown in Phase 3.
- **Timeout deadline was +15, not +12.** A deadline of exactly `now + min_deadline_ledgers` can be rejected if a ledger closes before simulation, as happened here (#8). Clients should add a margin of 2–3 ledgers. `apps/web` should build this in.
- **Trust model** (unchanged from Phase 1): the contract can't verify the Classic payment itself. Every fulfillment is publicly auditable, because the stored `classic_tx_hash` resolves on Horizon to the exact memo, amount and destination, as shown above.
- **One relay per relayer key.** State is a local file and processing is serial within one process.
- `.relay-state.json` holds signed transaction envelopes and hashes, which are public data, but no keys. It is git-ignored anyway.
- Nothing from Phase 2 has been committed yet.

## 9. Ready for Phase 3

I believe Phase 3 (the `apps/web` demo UI) can start. The contract is live, the relay runs a full cycle on real Testnet, and the API already sends CORS headers.

Phase 3 should:
- Use `explainWithdrawal` from guard-sdk for the pre-sign receipt.
- Build `create_withdrawal` with a deadline margin, signed by a smart account (`C…`).
- Show progress by polling `GET /withdrawals/:id`, linking each step to Stellar Expert.
