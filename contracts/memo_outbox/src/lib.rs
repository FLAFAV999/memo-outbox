//! # MemoOutbox
//!
//! A minimal, trust-minimized escrow that lets Soroban Smart Accounts (`C...`)
//! withdraw to exchange deposit accounts that require a Classic memo.
//!
//! Smart Accounts cannot attach a Classic transaction memo when they move funds
//! with a Soroban `transfer`. Exchanges such as Binance, Coinbase or Bybit credit
//! deposits to a shared `G...` account by reading that memo, so a deposit
//! without one is lost or stuck in manual support.
//!
//! ## Flow
//! 1. The user's smart account calls [`MemoOutbox::create_withdrawal`]. Tokens
//!    move into this contract's escrow, and a `created` event is emitted.
//! 2. An off-chain relayer sees the event and sends a Classic `Payment` to
//!    `dest_g` **with the memo**, paying from its own float.
//! 3. The relayer calls [`MemoOutbox::mark_fulfilled`] with the Classic tx hash
//!    and is repaid from escrow.
//! 4. If the relayer never fulfills, **anyone** can call
//!    [`MemoOutbox::refund`] once `deadline_ledger` is reached, and 100% of the
//!    escrow goes back to the original sender.
//!
//! ## Trust model
//! * Users trust the admin-selected relayer to really send the Classic payment
//!   before calling `mark_fulfilled`. The contract cannot verify Classic
//!   payments on-chain. The relayer must publish `classic_tx_hash` so anyone
//!   can audit each fulfillment against the public ledger.
//! * The relayer never has custody of escrowed funds before fulfillment, and
//!   cannot redirect a payout. Only registered tokens can be escrowed, so the
//!   relayer cannot be tricked into fronting value for an unexpected asset.
//! * Refunds need no permission and cannot be paused, so the user's way out
//!   never depends on the admin or the relayer.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token,
    Address, BytesN, Env, String, Symbol,
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/// Classic `MEMO_TEXT` is an XDR `string<28>`: at most 28 **bytes**, not chars.
pub const MAX_MEMO_TEXT_BYTES: u32 = 28;
/// Length of a `G...` StrKey (ed25519 public key).
pub const G_ADDRESS_LEN: u32 = 56;

/// About 5 seconds per ledger, so roughly 17,280 ledgers per day.
const DAY_IN_LEDGERS: u32 = 17_280;
/// Upper bound for `max_deadline_ledgers`, so each withdrawal record can
/// comfortably outlive its own deadline.
pub const MAX_DEADLINE_CAP_LEDGERS: u32 = 30 * DAY_IN_LEDGERS;
/// How far we push the instance TTL on every state-changing call.
const INSTANCE_BUMP: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_BUMP - DAY_IN_LEDGERS;
/// Extra lifetime kept on a withdrawal record after its deadline, so it is
/// still readable for refunds, audits and relayer reconciliation.
const RECORD_GRACE: u32 = 30 * DAY_IN_LEDGERS;
/// Lifetime kept on token-registry entries.
const TOKEN_BUMP: u32 = 90 * DAY_IN_LEDGERS;
const TOKEN_THRESHOLD: u32 = TOKEN_BUMP - 7 * DAY_IN_LEDGERS;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Paused = 3,
    TokenNotSupported = 4,
    InvalidAmount = 5,
    InvalidMemo = 6,
    InvalidDestination = 7,
    DeadlineOutOfRange = 8,
    WithdrawalNotFound = 9,
    NotPending = 10,
    DeadlineNotReached = 11,
    InvalidConfig = 12,
    Overflow = 13,
}

/// Mirrors the Classic `Memo` union.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum MemoKind {
    /// Exists for parity with Classic, but `create_withdrawal` always rejects
    /// it, because this contract only handles withdrawals that carry a memo.
    None,
    /// UTF-8 text, 1..=28 bytes.
    Text(String),
    /// Unsigned 64-bit memo ID, which most exchanges use.
    Id(u64),
    Hash(BytesN<32>),
    Return(BytesN<32>),
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum WithdrawalStatus {
    Pending,
    Fulfilled,
    Refunded,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdrawal {
    pub id: u64,
    pub sender: Address,
    pub token: Address,
    pub amount: i128,
    /// Classic destination account (exchange hot wallet), `G...`.
    pub dest_g: String,
    pub memo: MemoKind,
    pub deadline_ledger: u32,
    pub status: WithdrawalStatus,
    /// Hash of the relayer's Classic payment, set on fulfillment.
    pub classic_tx_hash: Option<BytesN<32>>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub relayer: Address,
    pub min_deadline_ledgers: u32,
    pub max_deadline_ledgers: u32,
    pub paused: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TokenInfo {
    pub asset_code: Symbol,
    /// `None` means native XLM.
    pub asset_issuer: Option<Address>,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    /// Instance: [`Config`].
    Config,
    /// Instance: next withdrawal id (`u64`).
    NextId,
    /// Persistent: [`TokenInfo`] for a whitelisted SAC.
    Token(Address),
    /// Persistent: [`Withdrawal`] by id.
    Withdrawal(u64),
}

// ---------------------------------------------------------------------------
// Events (the relayer indexes these)
// ---------------------------------------------------------------------------

/// Topics: `["created", id, sender]`.
#[contractevent(topics = ["created"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WithdrawalCreated {
    #[topic]
    pub id: u64,
    #[topic]
    pub sender: Address,
    pub token: Address,
    pub amount: i128,
    pub dest_g: String,
    pub memo: MemoKind,
    pub deadline_ledger: u32,
}

/// Topics: `["fulfilled", id]`.
#[contractevent(topics = ["fulfilled"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WithdrawalFulfilled {
    #[topic]
    pub id: u64,
    pub relayer: Address,
    pub classic_tx_hash: BytesN<32>,
}

/// Topics: `["refunded", id]`.
#[contractevent(topics = ["refunded"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WithdrawalRefunded {
    #[topic]
    pub id: u64,
    pub sender: Address,
    pub amount: i128,
}

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

#[contract]
pub struct MemoOutbox;

#[contractimpl]
impl MemoOutbox {
    // ----------------------------------------------------------------- admin

    /// One-time setup. Deploy and `init` in back-to-back steps (see
    /// `scripts/deploy-testnet.sh`), then check `get_config()`. Until `init`
    /// runs, anyone can call it first.
    pub fn init(
        env: Env,
        admin: Address,
        relayer: Address,
        min_deadline_ledgers: u32,
        max_deadline_ledgers: u32,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(Error::AlreadyInitialized);
        }
        // The admin must consent to being admin.
        admin.require_auth();
        if min_deadline_ledgers == 0
            || min_deadline_ledgers > max_deadline_ledgers
            || max_deadline_ledgers > MAX_DEADLINE_CAP_LEDGERS
        {
            return Err(Error::InvalidConfig);
        }
        let cfg = Config {
            admin,
            relayer,
            min_deadline_ledgers,
            max_deadline_ledgers,
            paused: false,
        };
        env.storage().instance().set(&DataKey::Config, &cfg);
        env.storage().instance().set(&DataKey::NextId, &1u64);
        bump_instance(&env);
        Ok(())
    }

    pub fn set_relayer(env: Env, new_relayer: Address) -> Result<(), Error> {
        let mut cfg = load_config(&env)?;
        cfg.admin.require_auth();
        // Pending withdrawals can only be fulfilled by the new relayer from now
        // on. Rotate only after the old relayer has drained its in-flight queue.
        cfg.relayer = new_relayer;
        env.storage().instance().set(&DataKey::Config, &cfg);
        bump_instance(&env);
        Ok(())
    }

    /// Whitelist a Stellar Asset Contract. `asset_issuer = None` means native XLM.
    pub fn register_token(
        env: Env,
        token_sac: Address,
        asset_code: Symbol,
        asset_issuer: Option<Address>,
    ) -> Result<(), Error> {
        let cfg = load_config(&env)?;
        cfg.admin.require_auth();
        let key = DataKey::Token(token_sac);
        env.storage().persistent().set(
            &key,
            &TokenInfo {
                asset_code,
                asset_issuer,
            },
        );
        env.storage()
            .persistent()
            .extend_ttl(&key, TOKEN_THRESHOLD, clamp_ttl(&env, TOKEN_BUMP));
        bump_instance(&env);
        Ok(())
    }

    /// Pausing blocks **new** withdrawals only. `mark_fulfilled` stays open so
    /// a relayer that already paid on Classic is repaid, and `refund` stays open
    /// so users can always get their funds back.
    pub fn set_paused(env: Env, paused: bool) -> Result<(), Error> {
        let mut cfg = load_config(&env)?;
        cfg.admin.require_auth();
        cfg.paused = paused;
        env.storage().instance().set(&DataKey::Config, &cfg);
        bump_instance(&env);
        Ok(())
    }

    // ------------------------------------------------------------------ core

    /// Escrow `amount` of `token` for a memo-bearing Classic payout to `dest_g`.
    ///
    /// DESIGN NOTE: there is deliberately **no** pre-deadline `cancel()`.
    /// The relayer pays on Classic *before* it calls `mark_fulfilled`. If the
    /// sender could cancel at any time, they could watch for (or race) the
    /// relayer's Classic payment and cancel in the window between that payment
    /// and `mark_fulfilled`. They would get both the exchange deposit and the
    /// escrow back, and the relayer would lose the funds. Making the escrow
    /// locked until `deadline_ledger` removes that front-running race.
    /// `refund` after the deadline is the only way out.
    pub fn create_withdrawal(
        env: Env,
        sender: Address,
        token: Address,
        amount: i128,
        dest_g: String,
        memo: MemoKind,
        deadline_ledger: u32,
    ) -> Result<u64, Error> {
        sender.require_auth();

        let cfg = load_config(&env)?;
        if cfg.paused {
            return Err(Error::Paused);
        }
        let token_key = DataKey::Token(token.clone());
        if !env.storage().persistent().has(&token_key) {
            return Err(Error::TokenNotSupported);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        validate_dest_g(&dest_g)?;
        validate_memo(&memo)?;

        let now = env.ledger().sequence();
        let earliest = now
            .checked_add(cfg.min_deadline_ledgers)
            .ok_or(Error::Overflow)?;
        let latest = now
            .checked_add(cfg.max_deadline_ledgers)
            .ok_or(Error::Overflow)?;
        if deadline_ledger < earliest || deadline_ledger > latest {
            return Err(Error::DeadlineOutOfRange);
        }

        // Escrow: sender -> this contract. A SAC transfer either succeeds in
        // full or traps, so there is no partial-escrow state to handle.
        token::Client::new(&env, &token).transfer(
            &sender,
            &env.current_contract_address(),
            &amount,
        );

        let id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextId)
            .unwrap_or(1u64);
        let next = id.checked_add(1).ok_or(Error::Overflow)?;
        env.storage().instance().set(&DataKey::NextId, &next);

        let w = Withdrawal {
            id,
            sender: sender.clone(),
            token: token.clone(),
            amount,
            dest_g: dest_g.clone(),
            memo: memo.clone(),
            deadline_ledger,
            status: WithdrawalStatus::Pending,
            classic_tx_hash: None,
        };
        let key = DataKey::Withdrawal(id);
        env.storage().persistent().set(&key, &w);

        // Forgetting `extend_ttl` is a real, recurring Soroban bug: entries
        // quietly get archived and later calls fail with missing data until
        // someone restores them. Extend explicitly. The record must outlive
        // its deadline so `refund` can always find it.
        bump_withdrawal(&env, &key, deadline_ledger);
        env.storage().persistent().extend_ttl(
            &token_key,
            TOKEN_THRESHOLD,
            clamp_ttl(&env, TOKEN_BUMP),
        );
        bump_instance(&env);

        WithdrawalCreated {
            id,
            sender,
            token,
            amount,
            dest_g,
            memo,
            deadline_ledger,
        }
        .publish(&env);

        Ok(id)
    }

    /// Relayer claims escrow after sending the Classic payment with memo.
    ///
    /// This has no deadline check on purpose: if the relayer paid on time but
    /// its `mark_fulfilled` lands late, it can still be repaid as long as
    /// nobody has refunded yet. Relayers must stop starting payouts some
    /// margin before `deadline_ledger` to avoid racing a refund.
    pub fn mark_fulfilled(env: Env, id: u64, classic_tx_hash: BytesN<32>) -> Result<(), Error> {
        let cfg = load_config(&env)?;
        cfg.relayer.require_auth();

        let key = DataKey::Withdrawal(id);
        let mut w = load_withdrawal(&env, &key)?;
        // Status check comes first: this is what prevents double payouts.
        if w.status != WithdrawalStatus::Pending {
            return Err(Error::NotPending);
        }

        // Checks-effects-interactions: update state before the external transfer.
        w.status = WithdrawalStatus::Fulfilled;
        w.classic_tx_hash = Some(classic_tx_hash.clone());
        env.storage().persistent().set(&key, &w);
        bump_withdrawal(&env, &key, w.deadline_ledger);
        bump_instance(&env);

        token::Client::new(&env, &w.token).transfer(
            &env.current_contract_address(),
            &cfg.relayer,
            &w.amount,
        );

        WithdrawalFulfilled {
            id,
            relayer: cfg.relayer,
            classic_tx_hash,
        }
        .publish(&env);
        Ok(())
    }

    /// Permissionless refund after the deadline. Funds **always** go back to
    /// `w.sender`, whoever calls it, so a watchtower or a friend can trigger it.
    pub fn refund(env: Env, id: u64) -> Result<(), Error> {
        let key = DataKey::Withdrawal(id);
        let mut w = load_withdrawal(&env, &key)?;
        if w.status != WithdrawalStatus::Pending {
            return Err(Error::NotPending);
        }
        if env.ledger().sequence() < w.deadline_ledger {
            return Err(Error::DeadlineNotReached);
        }

        w.status = WithdrawalStatus::Refunded;
        env.storage().persistent().set(&key, &w);
        bump_withdrawal(&env, &key, w.deadline_ledger);
        bump_instance(&env);

        token::Client::new(&env, &w.token).transfer(
            &env.current_contract_address(),
            &w.sender,
            &w.amount,
        );

        WithdrawalRefunded {
            id,
            sender: w.sender,
            amount: w.amount,
        }
        .publish(&env);
        Ok(())
    }

    // ----------------------------------------------------------------- reads

    pub fn get_withdrawal(env: Env, id: u64) -> Result<Withdrawal, Error> {
        load_withdrawal(&env, &DataKey::Withdrawal(id))
    }

    pub fn get_config(env: Env) -> Result<Config, Error> {
        load_config(&env)
    }

    pub fn get_token_info(env: Env, token: Address) -> Option<TokenInfo> {
        env.storage().persistent().get(&DataKey::Token(token))
    }

    pub fn is_token_supported(env: Env, token: Address) -> bool {
        env.storage().persistent().has(&DataKey::Token(token))
    }

    /// The id the next `create_withdrawal` will be given.
    pub fn next_id(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&DataKey::NextId)
            .unwrap_or(1u64)
    }
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

fn load_config(env: &Env) -> Result<Config, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)
}

fn load_withdrawal(env: &Env, key: &DataKey) -> Result<Withdrawal, Error> {
    env.storage()
        .persistent()
        .get(key)
        .ok_or(Error::WithdrawalNotFound)
}

fn clamp_ttl(env: &Env, want: u32) -> u32 {
    want.min(env.storage().max_ttl())
}

fn bump_instance(env: &Env) {
    let to = clamp_ttl(env, INSTANCE_BUMP);
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD.min(to), to);
}

/// Keep a withdrawal alive until `deadline_ledger + RECORD_GRACE`.
fn bump_withdrawal(env: &Env, key: &DataKey, deadline_ledger: u32) {
    let now = env.ledger().sequence();
    let want = deadline_ledger
        .saturating_sub(now)
        .saturating_add(RECORD_GRACE);
    let to = clamp_ttl(env, want);
    env.storage().persistent().extend_ttl(key, to, to);
}

/// Light on-chain format check: 56 bytes, leading `G`, RFC 4648 base32
/// alphabet. Full StrKey CRC16 checksum validation happens off-chain in
/// `@memo-outbox/guard-sdk` (`resolveDestination`) before the user signs.
fn validate_dest_g(dest_g: &String) -> Result<(), Error> {
    if dest_g.len() != G_ADDRESS_LEN {
        return Err(Error::InvalidDestination);
    }
    let mut buf = [0u8; G_ADDRESS_LEN as usize];
    dest_g.copy_into_slice(&mut buf);
    if buf[0] != b'G' {
        return Err(Error::InvalidDestination);
    }
    if !buf
        .iter()
        .all(|c| c.is_ascii_uppercase() || (b'2'..=b'7').contains(c))
    {
        return Err(Error::InvalidDestination);
    }
    Ok(())
}

fn validate_memo(memo: &MemoKind) -> Result<(), Error> {
    match memo {
        MemoKind::None => Err(Error::InvalidMemo),
        MemoKind::Text(s) => {
            let len = s.len();
            if len == 0 || len > MAX_MEMO_TEXT_BYTES {
                return Err(Error::InvalidMemo);
            }
            // Reject non-UTF-8 bytes so the relayer never builds a garbled memo.
            let mut buf = [0u8; MAX_MEMO_TEXT_BYTES as usize];
            let slice = &mut buf[..len as usize];
            s.copy_into_slice(slice);
            core::str::from_utf8(slice).map_err(|_| Error::InvalidMemo)?;
            Ok(())
        }
        MemoKind::Id(_) | MemoKind::Hash(_) | MemoKind::Return(_) => Ok(()),
    }
}

#[cfg(test)]
mod test;
