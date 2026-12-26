# Submission: Stellar Hacks: Full Orbit

Ready-to-paste copy for DoraHacks. Every number and hash here matches the README and the phase logs.

## Links

- **GitHub:** https://github.com/FLAFAV999/memo-outbox
- **Live demo URL:** _(optional, add if hosted)_
- **Demo video URL:** _(optional, add after recording)_
- **How to run:** `npm install && npm run demo` (see [README → How to run](README.md#how-to-run))

## Title

**MemoOutbox + ClearShield**

## Tagline

Memo-safe exchange withdrawals for Stellar smart accounts, with a 0-second pre-flight guard instead of a blind 30-second timer.

## Short summary (≈ 280 characters)

Smart accounts (C…) can't attach Classic memos, so exchange deposits get lost. MemoOutbox escrows on Soroban and a relayer pays the exchange with your exact memo, refundable by anyone after the deadline. ClearShield checks every send locally in under 0.1 ms.

## Full description

**Problem.** Exchanges credit deposits by memo. A Soroban smart account (`C…`) can't attach a Classic memo, so withdrawing from a smart wallet to an exchange loses the customer reference. Users also face missing memos on SEP-29 accounts, lookalike tokens, claimable-balance phishing spam and address poisoning. Some wallets answer with a fixed 30-second "anti-scam" delay that slows every send and explains nothing.

**MemoOutbox** (Soroban, Rust):

- A smart account calls `create_withdrawal(amount, dest G…, typed memo, deadline)`, and the funds are escrowed.
- An off-chain relayer sends a **real Classic payment carrying the exact memo**, then calls `mark_fulfilled` with that payment's hash. Anyone can check the memo, amount and destination on Horizon.
- If the relayer doesn't pay by `deadline_ledger`, **anyone** can call `refund` and the sender gets 100% back.
- There's deliberately no pre-deadline `cancel()`, which would let a sender race the relayer and get paid twice.
- TTLs are extended explicitly, so refunds always find their record.

**Relay** (TypeScript):

- Signs the payment, saves it crash-safely, then submits. Retries resend the same envelope, so at most one payment goes out.
- Runs a single serialised queue, keeps a deadline safety margin and uses dynamic fees.
- Starts read-only when no key is configured.
- Has a Testnet-only 1-click demo trigger: ≤ 2 XLM or 2 USDC, 15 s cooldown, guard checks before signing.

**ClearShield** (`guard-sdk`, TypeScript, browser-safe) runs **before signing**:

- StrKey checksums for G/M/C/W (including CAP-84 `W…` muxed contracts);
- memo rules and a live SEP-29 `memo_required` lookup;
- lookalike-asset scoring;
- address-poisoning detection;
- claimable-spam classification;
- a pre-sign receipt, human-readable and as JSON for AI agents.

Typical run time is under 0.1 ms. Users get specific warnings and an informed "I understand the risk" choice instead of a forced wait. If the destination is `M…` or `W…`, the sub-ID is in the address, so it routes as a direct transfer with no relayer.

**Proven live on Testnet:**

- **#1:** G sender, memo ID, fulfilled.
- **#2:** relay stopped; refunded by a third party after the deadline; sender +1.0000000 XLM exactly.
- **#3:** **smart account `C…`** withdrew 2 XLM. The exchange received a Classic payment with memo `smart-acct-demo`; status Fulfilled.
- **#4:** the 1-click demo trigger did the same from `C…` with memo ID `424242`.
- **#5, #6:** the same flow with **Circle's Testnet USDC**: 1 USDC from `C…` each, by CLI (memo `usdc-demo`) and by the demo trigger (memo ID `555555`). The exchange received Classic USDC payments carrying the memos; both Fulfilled.

**Quality:** 178 automated tests (contracts 20 + 5, guard-sdk 51, relay 68, web 34), a clean fresh-clone check, a secret scan with 0 hits, and MIT licence.

**Honest limits:**

- The relayer is admin-chosen and trusted to pay. It can delay funds but never steal them, and every fulfilment is checkable on Horizon.
- `demo_smart_account` is unaudited demo code.
- The Freighter path wasn't tested end to end with the extension.
- The research figures come from team notes.
- **Roadmap:** bonded relayers, ZK or inclusion proofs of the Classic payment, a production smart-wallet integration.

**Stack:** Soroban (soroban-sdk 30.1, Protocol 30), Rust, TypeScript, @stellar/stellar-sdk 17.5, Node, Vite 8, React 19, Tailwind 4, Vitest.

## Contract IDs (Testnet)

- MemoOutbox: [`CDH3SMZRIUPR47BKLOIAMC65YYSMP72QH2AADE3MHB457XUQL4XUCLD3`](https://stellar.expert/explorer/testnet/contract/CDH3SMZRIUPR47BKLOIAMC65YYSMP72QH2AADE3MHB457XUQL4XUCLD3)
- Native XLM SAC: [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC)
- Testnet USDC SAC (Circle issuer): [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA)
- demo_smart_account (DEMO, unaudited): [`CCZRZDPEUNMEVYSZMLG2EKGSTMM5H6UAVZQY56IYPU2TEFWMFXVB53MP`](https://stellar.expert/explorer/testnet/contract/CCZRZDPEUNMEVYSZMLG2EKGSTMM5H6UAVZQY56IYPU2TEFWMFXVB53MP)

## Key proof links

| Proof | Tx |
|---|---|
| #1: Classic payment with memo ID `987654321012345` | https://stellar.expert/explorer/testnet/tx/37308cdb1c74f8fbd47b2ff36a993becb277aa272eb2283f47ab77f4542802b5 |
| #2: permissionless `refund` by a third party | https://stellar.expert/explorer/testnet/tx/d3a33081f278172f6bbd64b0183c003b44362779059ed241f93562fd3ac2b30d |
| #3: `create_withdrawal` from smart account `C…` | https://stellar.expert/explorer/testnet/tx/431e760b2c2595154d93ee34eb7763ee29fefaea3f14cafef088ed246afec8f9 |
| #3: Classic payment with memo `smart-acct-demo` | https://stellar.expert/explorer/testnet/tx/686fc9a8d6077ec9e55cfe2c92ee1b254ffac535d06da74ab520f99bf382c4df |
| #3: `mark_fulfilled` | https://stellar.expert/explorer/testnet/tx/2aebdc98125abd792251f2c495cb468301355501f7a30174be466848149f0ee7 |
| #4: demo trigger, Classic payment with memo ID `424242` | https://stellar.expert/explorer/testnet/tx/5f11a9443553b2b322e1058087c39a1ead6d33c5c01c436f35b8b87dc4ab9ee0 |

The full list of 27 transactions is in the [README](README.md#live-testnet-deployments-and-verified-proofs).

---

## Demo video script (≈ 110 s)

Setup before recording:

- Run `npm run demo` with the Testnet identities, so the header shows **Relay online** and the Send button is live.
- Open http://localhost:5173 at 1080p.
- Open a second tab on Stellar Expert.

| Time | Screen | Voice-over |
|---|---|---|
| **0:00–0:15** Hook | Withdraw tab, header showing Testnet and the relay status. | "Smart accounts are the future of Stellar wallets, but a `C…` account can't attach a Classic memo. Send to an exchange without one and your deposit is lost. And the usual anti-scam fix is a blind 30-second timer. We fixed both." |
| **0:15–0:35** Missing memo blocked | Click **Demo 2**. The SEP-29 pill reads "memo required". The receipt shows **Blocked** and the Send button disappears. | "This is a real Testnet exchange account with SEP-29 `memo_required`. ClearShield reads it live from Horizon and blocks the send before you sign. No timer, just the reason." |
| **0:35–0:55** ClearShield vs a 30 s delay | ClearShield tab. Click the "U5DC" sample: high risk, issuer 3 days old, timing pill `< 0.1 ms`. Tick "I understand the risk". Show the poisoning diff, then spam quarantine. | "Lookalike tokens, address poisoning and claimable spam, all checked locally in under a tenth of a millisecond. Users get a specific warning and an informed choice, not a 30-second wait." |
| **0:55–1:25** Live smart-account withdrawal | Withdraw tab, **Demo 1**: the receipt is **OK to sign** with the route "MemoOutbox escrow → relayer pays with memo". Click **Send via Demo Smart Account (C…)**. The timeline ticks: escrowed → Classic payment + memo → Fulfilled. Click "payment tx" and show the memo on Stellar Expert. | "Now the real thing, live on Testnet. The smart account escrows funds in MemoOutbox, our relayer sends a Classic payment carrying the exact memo, and the contract records the payment hash. There's the memo, on chain." |
| **1:25–1:40** Refund and the M/W matrix | Proofs tab: click **#2 Refunded (3rd-party)**. Then Withdraw tab, scroll to the Smart Destination Matrix and show G+id → M… and C+id → W…. | "If the relayer never pays, anyone can refund the sender after the deadline. Here's withdrawal #2, refunded by a third party. And if the exchange supports muxed `M…` or CAP-84 `W…` addresses, ClearShield routes directly, with no memo and no relayer." |
| **1:40–1:55** Honest trust model and wrap-up | Proofs tab: Honest trust model card, then the evidence table with colored flow pills. | "We're honest about trust. The relayer can delay funds but never steal them, every fulfilment is checkable on Horizon, and bonded relayers and payment proofs are on the roadmap. 155 tests, MIT, one command: `npm run demo`. MemoOutbox and ClearShield." |

If the relay is read-only while recording, skip the Send click at 0:55 and use the Proofs tab's **#3 Fulfilled (C… Smart Acct)** lookup plus its Stellar Expert link instead.
