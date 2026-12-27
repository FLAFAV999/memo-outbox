# MemoOutbox + ClearShield

**Memo-safe exchange withdrawals for Stellar smart accounts, with a 0-second pre-flight guard instead of a blind 30-second timer.**

Built for **Stellar Hacks: Full Orbit**. Live on Stellar **Testnet** (Protocol 30). MIT licensed.

```bash
npm run demo        # one command: relay + web app → http://localhost:5173
```

---

## The problem

1. **Smart accounts (`C…`) can't attach a Classic memo.** Exchanges (CEXs) credit deposits by memo, and a Soroban contract account can't add one to a payment. Withdrawing from a smart wallet to an exchange deposit address loses the customer reference, so the funds are stuck until support steps in.
2. **Withdrawals go wrong in other ways too:**
   - missing or wrong memos on exchange accounts that require them (SEP-29);
   - counterfeit lookalike tokens (`U5DC`, `USDT0`);
   - claimable-balance phishing spam;
   - address poisoning (same first and last characters, different middle).
3. **Blind delays frustrate users.** A fixed 30-second "anti-scam" countdown punishes every user on every send and explains nothing.

## The solution

- **MemoOutbox** is a Soroban escrow contract. A smart account (or any account) locks funds with a typed memo and a deadline. A relayer pays the exchange with a **real Classic payment that carries the memo**, then calls `mark_fulfilled` with the payment's hash, which anyone can check on Horizon. If the relayer doesn't pay before the deadline, **anyone** can call `refund` and the sender gets 100% back.
- **ClearShield** (`packages/guard-sdk`) is a dependency-light TypeScript SDK that runs in the browser **before signing** and gives specific, explained warnings with no fixed wait:
  - StrKey checksums for `G`/`M`/`C`/`W` addresses;
  - memo rules;
  - live SEP-29 lookup;
  - lookalike-asset scoring;
  - address-poisoning detection;
  - claimable-spam classification;
  - a pre-sign receipt in human-readable form and as JSON.

  Typical guard time is **under 0.1 ms**.
- **Direct routing when possible.** If the destination is a muxed `M…` address (SEP-23) or a CAP-84 `W…` muxed-contract address, the sub-ID is inside the address. ClearShield routes it as a direct transfer, with no memo and no relayer needed.
- **Two assets.** Withdrawals work in native **XLM** and Circle's **Testnet USDC**, through the same contract and relayer.

---

## The web app

`apps/web` is a wallet-style app for the demo smart account (or a connected Freighter `G…` account). It has five screens: a sidebar on desktop and a bottom tab bar on phones.

| Screen | What it does |
|---|---|
| **Home** | Live balance of the account in **XLM or USDC** (asset picker), read from Soroban RPC for `C…` and Horizon for `G…`. Shows the four most recent withdrawals and the status of each protection (Send, ClearShield, escrow, relay). |
| **Send** | The withdrawal form: asset (XLM / USDC), destination, memo, amount with **Available** and **Max**. Four demo scenarios, including a USDC one. ClearShield's **pre-sign receipt** shows the route and every check before you sign; after sending, a timeline follows escrowed → Classic payment + memo → Fulfilled. Also the **Smart Destination Matrix** for `M…` / `W…` routing. |
| **ClearShield** | Three live tools that run in your browser: the asset impersonator checker, the address-poisoning detector (both show their measured run time) and the claimable-balance spam inbox. |
| **Activity** | Withdrawals from the relay, grouped by day, with filters (All / Sent / Pending / Refunded), "delivered with memo" totals per asset, and expandable details with Stellar Expert links. |
| **Proofs & Why** | Live `get_withdrawal` lookup, the 27 verified Testnet transactions, the research behind the project and the honest trust model. |

Every number is computed locally or read from the chain: no mock balances, no fake stats and no countdown timers.

---

## Evidence: why this matters

How strong each claim is:

| Claim | Source | Status |
|---|---|---|
| Wallet UX for claimable balances needs work | [stellar/freighter#1794](https://github.com/stellar/freighter/issues/1794) "Create `Pending Transactions` UX for claiming balances" | ✅ Verified open GitHub issue |
| Recipient address clarity when pasting (poisoning risk) | [stellar/freighter#3158](https://github.com/stellar/freighter/issues/3158) "Improve recipient address clarity when pasting a public key" | ✅ Verified open GitHub issue |
| Scam / dApp-identity checks aren't enforced | [stellar/freighter-mobile#998](https://github.com/stellar/freighter-mobile/issues/998) "WalletConnect: unattested verifyContext.origin drives dApp identity; validation and isScam never read" | ✅ Verified open GitHub issue |
| Smart accounts can't attach Classic memos | Protocol behaviour, demonstrated by our withdrawal **#3** below | ✅ Shown live on Testnet |
| 253+ memo-related Discord threads; Play Store reviews (100 against a 30-s timer, 19 asking for better memo/history); the "Periquito" sweeper campaign | Team research notes, Dec 2026 | ⚠️ Not independently re-verified |
| Stellar Stack Exchange [#6436](https://stellar.stackexchange.com/questions/6436), [#6434](https://stellar.stackexchange.com/questions/6434) | Team research notes | ⚠️ Unverified: automated fetch returned HTTP 403 |

---

## Architecture

```
 Browser (apps/web)                       Soroban (Testnet)                   Classic (Testnet)
┌─────────────────────────┐   sign    ┌──────────────────────────┐
│ ClearShield guard-sdk   │──────────▶│ MemoOutbox escrow        │
│ (local, < 0.1 ms)       │  create_  │  create_withdrawal       │
│ · StrKey G/M/C/W        │ withdrawal│  (amount, dest G, memo,  │
│ · memo + live SEP-29    │           │   deadline)              │
│ · asset / poisoning /   │           │  emits `created` event   │
│   spam checks           │           └────────────┬─────────────┘
│ · pre-sign receipt+JSON │                        │ event
└───────────┬─────────────┘                        ▼
            │                          ┌──────────────────────────┐   Classic payment   ┌─────────────┐
            │                          │ Crash-safe relay         │──── + exact memo ──▶│ CEX deposit │
            │                          │ (apps/relay)             │                     │ account (G) │
            │                          │ sign → save → submit     │                     └─────────────┘
            │                          │ idempotent retries       │
            │                          └────────────┬─────────────┘
            │                                       │ mark_fulfilled(id, classic_tx_hash)
            │                                       ▼
            │                          ┌──────────────────────────┐
            │                          │ escrow → relayer          │  anyone checks the hash on Horizon
            │                          └──────────────────────────┘
            │
            │   Timeout: after deadline_ledger, ANYONE may call refund(id) → 100% back to sender
            │
            └─▶ Bypass: destination is M… (SEP-23) or W… (CAP-84 muxed contract)
                → the sub-ID is in the address → direct transfer, no memo, no relay
```

**Contract surface** (`contracts/memo_outbox`): `init`, `set_relayer`, `register_token`, `set_paused`, `create_withdrawal`, `mark_fulfilled`, `refund`, `get_withdrawal`, `get_config`, `get_token_info`, `is_token_supported`, `next_id`. There is deliberately **no `cancel()`** (see Security).

---

## Live Testnet deployments and verified proofs

Every hash below was checked on Testnet (Horizon `successful: true`, and `get_withdrawal` state where relevant).

### Contracts

| Contract | ID | CLI alias |
|---|---|---|
| MemoOutbox escrow | [`CDH3SMZRIUPR47BKLOIAMC65YYSMP72QH2AADE3MHB457XUQL4XUCLD3`](https://stellar.expert/explorer/testnet/contract/CDH3SMZRIUPR47BKLOIAMC65YYSMP72QH2AADE3MHB457XUQL4XUCLD3) | `memo_outbox` |
| Native XLM SAC | [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) | `memo_outbox_xlm_sac` |
| Testnet USDC SAC (Circle issuer `GBBD47IF…LFLA5`), registered in MemoOutbox | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | (no alias) |
| Demo smart account (**unaudited demo**) | [`CCZRZDPEUNMEVYSZMLG2EKGSTMM5H6UAVZQY56IYPU2TEFWMFXVB53MP`](https://stellar.expert/explorer/testnet/contract/CCZRZDPEUNMEVYSZMLG2EKGSTMM5H6UAVZQY56IYPU2TEFWMFXVB53MP) | `demo_smart_account` |

On-chain config: `min_deadline_ledgers = 12`, `max_deadline_ledgers = 17280`, `paused = false`.

### Public roles

| Role | Address |
|---|---|
| `memo-admin`: contract admin, and the third party that called `refund` on #2 | [`GBC6TH57TUHUGLD4YTSWLWCJZVS7EE56JAULZGQW2PYYK5G72ACN2K7S`](https://stellar.expert/explorer/testnet/account/GBC6TH57TUHUGLD4YTSWLWCJZVS7EE56JAULZGQW2PYYK5G72ACN2K7S) |
| `memo-relayer`: the only account allowed to call `mark_fulfilled` | [`GBBH425UYSWRHNFVZCYPXSERFNHFNRFCOOGJQPHJEVNOLE3VA4Z2HJTA`](https://stellar.expert/explorer/testnet/account/GBBH425UYSWRHNFVZCYPXSERFNHFNRFCOOGJQPHJEVNOLE3VA4Z2HJTA) |
| `memo-sender`: classic `G…` sender; fee payer for smart-account transactions | [`GCKDCBUUOEJ7IA4W3QMQ4BFHXWPEDFOKQTMHR2JTQ4UJ7V7PYVAW5LDD`](https://stellar.expert/explorer/testnet/account/GCKDCBUUOEJ7IA4W3QMQ4BFHXWPEDFOKQTMHR2JTQ4UJ7V7PYVAW5LDD) |
| `memo-cex-dest`: simulated exchange account, SEP-29 `config.memo_required = "1"` | [`GBVJDPXBQUENIO6AMPWB25T4LNSAPVFGHUKN2KITMRIUHMDPKAZ6BXHX`](https://stellar.expert/explorer/testnet/account/GBVJDPXBQUENIO6AMPWB25T4LNSAPVFGHUKN2KITMRIUHMDPKAZ6BXHX) |

### Transactions

| Flow | Step | Tx |
|---|---|---|
| Deploy | Upload `memo_outbox` WASM | [`21f99c18…7f8685`](https://stellar.expert/explorer/testnet/tx/21f99c18e1d8b6d1dad3a18770bce95e85aa5051a26848d1c7e01a44017f8685) |
| Deploy | Create `memo_outbox` | [`ef77b02d…e3d285`](https://stellar.expert/explorer/testnet/tx/ef77b02d5fb4e73ea08857d88140e6c862aa1e34a6691935d21548f884e3d285) |
| Deploy | `init` | [`eb6d3f08…b9c41f`](https://stellar.expert/explorer/testnet/tx/eb6d3f08d29a4dfc5abd38bf1d07110a6d9d983b1d25462b6d4783147fb9c41f) |
| Deploy | `register_token` (XLM SAC) | [`9beeddc1…016452`](https://stellar.expert/explorer/testnet/tx/9beeddc1307ae13f51e6f000545e3c14ee326b561cafc8298cc92281df016452) |
| Deploy | SEP-29 `manageData` on `memo-cex-dest` | [`b4890173…bb67bd`](https://stellar.expert/explorer/testnet/tx/b48901730363086b39892badb251b4b0bc405ac7d30801b4d07ca8385ebb67bd) |
| **#1 Fulfilled (G…)** | `create_withdrawal`: 5 XLM, Memo ID `987654321012345` | [`44d3863d…03db40`](https://stellar.expert/explorer/testnet/tx/44d3863db5860191a9948ed409e7c14a3c4d6e50e1eaa2655ec2ec429f03db40) |
| | Classic payment with memo ID `987654321012345` | [`37308cdb…2802b5`](https://stellar.expert/explorer/testnet/tx/37308cdb1c74f8fbd47b2ff36a993becb277aa272eb2283f47ab77f4542802b5) |
| | `mark_fulfilled` | [`92057b81…a735cf`](https://stellar.expert/explorer/testnet/tx/92057b8151b287edf0bdecd2f35e7ca8c05fba4fd7d20dd75b317e147ea735cf) |
| **#2 Refunded (3rd party)** | `create_withdrawal`: 1 XLM, relay stopped | [`92392d97…178a24`](https://stellar.expert/explorer/testnet/tx/92392d975586b569382dd6a93d376c69ab11f025c36c2b4ccf92f87285178a24) |
| | `refund` by `memo-admin` after the deadline: sender +1.0000000 XLM exactly | [`d3a33081…3ac2b30d`](https://stellar.expert/explorer/testnet/tx/d3a33081f278172f6bbd64b0183c003b44362779059ed241f93562fd3ac2b30d) |
| Deploy | Upload `demo_smart_account` WASM | [`4f8f1478…bf30cbe`](https://stellar.expert/explorer/testnet/tx/4f8f147898a34a45da00f5fa81d1416181ff52a5bfc3bde4a3e5137e1bf30cbe) |
| Deploy | Create `demo_smart_account` | [`64cba609…16df1fc`](https://stellar.expert/explorer/testnet/tx/64cba60921a04e6107c51ebfeacd2383c564f74f8c34be68cf801735716df1fc) |
| Deploy | Fund the smart account with 20 XLM | [`cb1e961c…c345aa2`](https://stellar.expert/explorer/testnet/tx/cb1e961c987ee6d56fdbfe916a05c57661a90d00c6063a438d0cefef7c345aa2) |
| **#3 Fulfilled (C… smart account)** | `create_withdrawal` from `C…`: 2 XLM, authorised by the account's `__check_auth` | [`431e760b…6afec8f9`](https://stellar.expert/explorer/testnet/tx/431e760b2c2595154d93ee34eb7763ee29fefaea3f14cafef088ed246afec8f9) |
| | Classic payment with memo text `smart-acct-demo` | [`686fc9a8…bf382c4df`](https://stellar.expert/explorer/testnet/tx/686fc9a8d6077ec9e55cfe2c92ee1b254ffac535d06da74ab520f99bf382c4df) |
| | `mark_fulfilled` | [`2aebdc98…149f0ee7`](https://stellar.expert/explorer/testnet/tx/2aebdc98125abd792251f2c495cb468301355501f7a30174be466848149f0ee7) |
| **#4 Fulfilled (demo trigger)** | `POST /demo/withdraw` → `create_withdrawal` from `C…`: 1 XLM | [`f1aee31d…eb96b1b3`](https://stellar.expert/explorer/testnet/tx/f1aee31d0b9dce0e2f439721efee6d41296bc480d2fca9ed759238e8eb96b1b3) |
| | Classic payment with memo ID `424242` | [`5f11a944…dc4ab9ee0`](https://stellar.expert/explorer/testnet/tx/5f11a9443553b2b322e1058087c39a1ead6d33c5c01c436f35b8b87dc4ab9ee0) |
| | `mark_fulfilled` | [`e09aec74…6f9ea2dc`](https://stellar.expert/explorer/testnet/tx/e09aec748d3727eeff726f380447907c661f2b9de4358e2f4c6bd24f6f9ea2dc) |
| **USDC setup** | `register_token` for Circle's Testnet USDC SAC `CBIELTK6…XQDAMA` | [`85a5f3a7…5fe835`](https://stellar.expert/explorer/testnet/tx/85a5f3a793205ee4be49acb2b8e49c390e26cc3ba5269393060f5bfdb94fe835) |
| | Fund the smart account with 3 USDC (SAC `transfer`) | [`af200920…bd530a74`](https://stellar.expert/explorer/testnet/tx/af200920893da81394ca99b46ced2c0125a697080637b3b77855f0aebd530a74) |
| **#5 Fulfilled (USDC, CLI)** | `create_withdrawal` from `C…`: 1 USDC | [`885fdb58…6f1f7e41`](https://stellar.expert/explorer/testnet/tx/885fdb58c173e44f1db76cb2f8666db4b26b6b477d015f0ca5696b466f1f7e41) |
| | Classic USDC payment with memo `usdc-demo` | [`98bffb9a…08abcb6d`](https://stellar.expert/explorer/testnet/tx/98bffb9aecedaa13796ac35dce11f5b5b6672a0caceef96e7b399f4108abcb6d) |
| | `mark_fulfilled` | [`b8bd73e0…7a79b4ed`](https://stellar.expert/explorer/testnet/tx/b8bd73e07c642d85abcc4ed3ef17ece62b16a47fac266067f4465ade7a79b4ed) |
| **#6 Fulfilled (USDC, demo trigger)** | `POST /demo/withdraw` with `asset: "USDC"` → `create_withdrawal` from `C…`: 1 USDC | [`08ca9240…9d077e4`](https://stellar.expert/explorer/testnet/tx/08ca92401123c43fe082ec377d365471f74ac180f711cc22e8872883e9d077e4) |
| | Classic USDC payment with memo ID `555555` | [`f14470fa…d90c62c1`](https://stellar.expert/explorer/testnet/tx/f14470fa4eb0d58a0779566fb0d0fac68f25a10d3d15b2258a009b04d90c62c1) |
| | `mark_fulfilled` | [`a5e2b5fc…15a7a456`](https://stellar.expert/explorer/testnet/tx/a5e2b5fcd950ac554efeb001ca784a8dfb634dcdba1cd12f079f483515a7a456) |

For more detail, see [phase2.md](phase2.md) (deploy, #1, #2) and [phase3.md](phase3.md) (smart account, #3, #4, decoded auth entry).

---

## What's live, what's local, what's demo-only

| | |
|---|---|
| ✅ **Live on Testnet** | The MemoOutbox escrow contract with `create_withdrawal`, `mark_fulfilled` and permissionless `refund`. A relay that sent real Classic payments with the exact memo, in XLM (#1, #3, #4) and Testnet USDC (#5, #6). A smart account `C…` signing through `__check_auth` (#3–#6). SEP-29 `memo_required` on the demo exchange account. |
| 💻 **Local in your browser** | All ClearShield checks: StrKey checksums, memo rules, asset scoring, address poisoning, claimable spam, the pre-sign receipt. The live SEP-29 and claimable-balance lookups call public Horizon directly from the browser. |
| 🧪 **Demo-only** | `demo_smart_account` is a minimal single-key account, **not an audited wallet**. The 1-click demo trigger runs only on Testnet, is capped at ≤ 2 XLM or 2 USDC and has a 15 s cooldown. The verified-asset list holds only Circle USDC/EURC. The fake issuers and spam senders in the samples are placeholder addresses. |
| ⚠️ **Not done / untested** | The Freighter wallet send path builds and typechecks but wasn't tested end to end in a browser with the extension. There's no Mainnet deployment. There's no relayer bond or slashing. |
| 🗺️ **Roadmap** | Bonded or decentralised relayers. ZK or inclusion proofs of the Classic payment, so `mark_fulfilled` doesn't rely on trusting the relayer. Fetching exchange memo rules from a directory. A production smart-wallet integration (policies, passkeys). |

---

## How to run

### Prerequisites

- **Node.js ≥ 22.12** and npm. That's all `npm run demo` needs.
- Optional, to build or test the contracts: Rust with the `wasm32v1-none` target, and the [Stellar CLI](https://developers.stellar.org/docs/tools/cli) (tested with 30.1.0).

### One command

```bash
git clone https://github.com/FLAFAV999/memo-outbox && cd memo-outbox
npm install
npm run demo
```

`npm run demo` ([scripts/demo.mjs](scripts/demo.mjs), no extra dependencies):

- builds the JS packages if needed;
- starts the relay on **:3001** against the live Testnet contract;
- starts the web app on **http://localhost:5173**;
- stops both cleanly on Ctrl-C.

What you get depends on your machine:

- **On a fresh machine (read-only mode).** The relay starts with **no keys**:
  - `/health`, `/withdrawals/:id` (live `get_withdrawal`) and `/demo/config` work;
  - signing routes are refused (`/relay/:id` → 503, `/demo/withdraw` → 403);
  - ClearShield, live SEP-29, the M/W matrix and on-chain proof lookups all work.
- **With the Testnet demo identities** in your Stellar CLI (`memo-relayer` and `memo-sender`, optionally `demo-sa-owner`), the relay signs and the **Send** button creates a real withdrawal from the smart account (≤ 2 XLM or 2 USDC).

### Environment variables (all optional, none secret)

| Variable | Default | Purpose |
|---|---|---|
| `RELAY_PORT` / `WEB_PORT` | `3001` / `5173` | Ports used by `npm run demo` |
| `MEMO_OUTBOX_CONTRACT_ID` | live Testnet contract | Escrow contract to read and relay for |
| `NETWORK_PASSPHRASE` | Testnet | The demo trigger refuses any other network |
| `SOROBAN_RPC_URL` / `HORIZON_URL` | SDF Testnet endpoints | Chain endpoints |
| `ENABLE_DEMO_TRIGGER` | auto in `npm run demo` | Set `false` to force the trigger off |
| `RELAY_READ_ONLY` | `false` | `true` starts the relay without loading any key |
| `DEMO_COOLDOWN_MS` | `15000` | Minimum gap between accepted demo requests |
| `USDC_SAC_ID` | Testnet USDC SAC | Token used when the demo trigger is asked for `asset: "USDC"` |
| `VITE_RELAY_URL` | `http://localhost:3001` | Relay URL baked into the web bundle (public) |

See [.env.example](.env.example) for the full list. Keys are **never** read from the repo: the relay loads them in memory from Stellar CLI identities, or from `*_SECRET` variables set only in the runtime environment.

### Build and test individually

```bash
npm run build:js        # guard-sdk → relay → web (no Rust needed)
npm run test:js         # guard-sdk 51 · relay 68 · web 34
npm run typecheck       # all TypeScript workspaces

cargo test              # memo_outbox 20 · demo_smart_account 5
stellar contract build  # optimized WASM for both contracts

npm run build           # everything, including the contracts
npm test                # every suite, including cargo test

npm run test  -w @memo-outbox/guard-sdk
npm run test  -w @memo-outbox/relay
npm run test  -w @memo-outbox/web
npm start     -w @memo-outbox/relay     # relay only (needs a build)
npm run dev   -w @memo-outbox/web       # web only
```

Deploying your own copy: [scripts/deploy-testnet.sh](scripts/deploy-testnet.sh). It uses named Stellar CLI identities; there are no secrets in the script.

---

## Security and trust model

- **No pre-deadline `cancel()`.** A sender who could cancel would wait for the relayer's Classic payment to land, then cancel and get paid twice. Funds stay locked until the deadline. After that, `refund` is **permissionless**: anyone can return 100% to the sender, so funds can't be stranded by a dead relayer.
- **The relayer is trusted, with bounded damage.** Only the admin-set relayer can call `mark_fulfilled`, and it must store the `classic_tx_hash`, so any fulfilment can be checked on Horizon (memo, amount, destination). A relayer that never pays can only delay funds until the deadline, never take them.
- **Explicit `extend_ttl`.** Instance storage, token entries and each withdrawal entry get their TTL extended, with withdrawal entries kept alive past their deadline, so a refund can always find its record.
- **Sign → save → submit idempotency.** The relay signs the Classic transaction, saves its hash and envelope to a crash-safe state file (temp file, fsync, rename), then submits. A retry resends the **same** envelope, and the sequence number guarantees at most one payment. Processing is serialised, and the relay won't start a payout too close to the deadline (safety margin).
- **The demo trigger is Testnet-only.**
  - `POST /demo/withdraw` is off unless `ENABLE_DEMO_TRIGGER=true` **and** the passphrase is exactly Testnet.
  - Requests are capped at ≤ 2 XLM or 2 USDC, with a 15 s cooldown and a 4 KB body limit.
  - ClearShield validation runs before anything is signed.
  - It needs a relayer, so it's off whenever the relay is read-only.
- **`demo_smart_account` is DEMO ONLY, not an audited production smart wallet.** It has one ed25519 owner, with no policies, limits, recovery or rotation.
- **No secrets in the repo, the bundle or the logs.** The repo is scanned for `S…` secret seeds (0 hits); see [phase4.md](phase4.md).
- **guard-sdk is browser-safe.** It doesn't use Node's `Buffer`. A Phase 3 regression test covers the SEP-29 fail-open bug this once caused.
- **Roadmap:** bonded relayers with slashing, ZK or inclusion proofs of the Classic payment, multiple independent relayers.

---

## Repo layout

```
contracts/
  memo_outbox/          Soroban escrow (Rust, soroban-sdk 30), 20 tests
  demo_smart_account/   DEMO custom account (__check_auth, ed25519), 5 tests
packages/
  guard-sdk/            ClearShield: destination, memo, scamGuard, receipt (TS), 51 tests
apps/
  relay/                Crash-safe relayer + JSON API + Testnet demo trigger, 68 tests
  web/                  Vite + React + Tailwind wallet-style app (Home, Send, ClearShield, Activity, Proofs), 34 tests
scripts/
  demo.mjs              npm run demo
  deploy-testnet.sh     reproducible Testnet deploy (CLI identities, no secrets)
AGENTS.md               guide for AI agents / contributors
phase1-4.md             build log with verified results
```

## License

[MIT](LICENSE) © 2026 MemoOutbox contributors.
