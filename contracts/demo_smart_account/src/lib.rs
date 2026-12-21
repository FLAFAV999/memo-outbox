//! # Demo Smart Account
//!
//! DEMO ONLY — not an audited production smart wallet.
//!
//! The smallest custom account (`C...`) that can authorize Soroban calls. It
//! exists to prove on Testnet that a smart account, which cannot attach a
//! Classic memo itself, can withdraw to a memo-required exchange address
//! through MemoOutbox.
//!
//! - A single ed25519 owner key, set once by the constructor (deploy and
//!   initialize are atomic, so nobody can front-run setup).
//! - `__check_auth` verifies one 64-byte ed25519 signature over the
//!   `signature_payload` the host supplies. That payload already commits to
//!   the network id, nonce, expiration ledger and the whole invocation tree,
//!   so signatures cannot be replayed or reused for other calls.
//!
//! Deliberately missing (needed in a real wallet): per-call spending limits,
//! auth-context allow-lists, key rotation, multisig/passkeys, recovery.
#![no_std]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    BytesN, Env, Vec,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_BUMP: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_BUMP - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotInitialized = 1,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Owner,
}

#[contract]
pub struct DemoSmartAccount;

#[contractimpl]
impl DemoSmartAccount {
    /// Runs exactly once, atomically with deployment.
    pub fn __constructor(env: Env, owner_pubkey: BytesN<32>) {
        env.storage().instance().set(&DataKey::Owner, &owner_pubkey);
        bump(&env);
    }

    /// The ed25519 public key that controls this account.
    pub fn owner(env: Env) -> Result<BytesN<32>, Error> {
        env.storage().instance().get(&DataKey::Owner).ok_or(Error::NotInitialized)
    }
}

#[contractimpl]
impl CustomAccountInterface for DemoSmartAccount {
    type Signature = BytesN<64>;
    type Error = Error;

    /// Invalid signatures trap inside `ed25519_verify`, which fails the
    /// whole transaction's authorization.
    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: BytesN<64>,
        _auth_contexts: Vec<Context>,
    ) -> Result<(), Error> {
        let owner: BytesN<32> = env
            .storage()
            .instance()
            .get(&DataKey::Owner)
            .ok_or(Error::NotInitialized)?;
        env.crypto()
            .ed25519_verify(&owner, &signature_payload.into(), &signature);
        // Explicit TTL extension: a forgotten extend_ttl would eventually
        // archive the account and make it unusable until restored.
        bump(&env);
        Ok(())
    }
}

fn bump(env: &Env) {
    let to = INSTANCE_BUMP.min(env.storage().max_ttl());
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD.min(to), to);
}

#[cfg(test)]
mod test;
