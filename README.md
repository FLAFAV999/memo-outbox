# MemoOutbox

A Soroban memo relay plus **ClearShield**, an instant pre-flight safety guard for Stellar withdrawals. Built for *Stellar Hacks: Full Orbit*.

## The problem

- **Smart accounts (`C...`) can't attach a memo.** A Soroban `transfer` has no Classic memo, so a withdrawal to an exchange deposit address (Binance, Coinbase, Bybit, ...) can't say which customer it belongs to, and the deposit gets lost.
- **Common scams:** missing or wrong memos, counterfeit lookalike tokens (`USDC`, `USDT0`, `USDe`, ...), claimable-balance phishing spam, and address poisoning.
- **Users dislike blind "wait 30 seconds" anti-scam delays.** ClearShield runs every check immediately instead of making the user wait.

## Layout

| Path | What |
|---|---|
| `contracts/memo_outbox/` | Soroban escrow and relay contract, with unit tests |
| `packages/guard-sdk/` | `@memo-outbox/guard-sdk`: ClearShield TypeScript SDK, with Vitest tests |
| `scripts/deploy-testnet.sh` | Deploys to Testnet using CLI identities and aliases (no secrets) |

## How a withdrawal works

1. The smart account calls `create_withdrawal(...)`. Funds go into the contract's escrow, and a `created` event is emitted.
2. The relayer sees the event and sends a Classic payment to the `G...` address **with the memo**.
3. The relayer calls `mark_fulfilled(id, classic_tx_hash)` and is repaid from escrow.
4. If the relayer doesn't fulfill, anyone can call `refund(id)` once `deadline_ledger` is reached, and 100% goes back to the sender.

There is deliberately **no pre-deadline `cancel()`**. It would let a sender race the relayer's Classic payment and end up with the funds twice. See the comment in `lib.rs`.

## Develop

```sh
# Contract
cargo test                      # unit tests
stellar contract build          # target/wasm32v1-none/release/memo_outbox.wasm

# Guard SDK
npm install
npm test  -w @memo-outbox/guard-sdk
npm run build -w @memo-outbox/guard-sdk

# Testnet (creates/funds identities memo-admin + memo-relayer, alias memo_outbox)
./scripts/deploy-testnet.sh
```
