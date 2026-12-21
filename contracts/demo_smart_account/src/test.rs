#![cfg(test)]
extern crate std;

use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{vec, Address, BytesN, Env, IntoVal, InvokeError};

fn setup() -> (Env, Address, SigningKey) {
    let env = Env::default();
    let key = SigningKey::from_bytes(&[7u8; 32]);
    let owner = BytesN::from_array(&env, &key.verifying_key().to_bytes());
    let id = env.register(DemoSmartAccount, (owner,));
    (env, id, key)
}

fn check(env: &Env, account: &Address, payload: &[u8; 32], sig: [u8; 64]) -> Result<(), Result<Error, InvokeError>> {
    env.try_invoke_contract_check_auth::<Error>(
        account,
        &BytesN::from_array(env, payload),
        BytesN::from_array(env, &sig).into_val(env),
        &vec![env],
    )
}

#[test]
fn constructor_stores_owner() {
    let (env, id, key) = setup();
    let c = DemoSmartAccountClient::new(&env, &id);
    assert_eq!(c.owner().to_array(), key.verifying_key().to_bytes());
}

#[test]
fn valid_signature_is_accepted() {
    let (env, id, key) = setup();
    let payload = [42u8; 32];
    let sig = key.sign(&payload).to_bytes();
    assert_eq!(check(&env, &id, &payload, sig), Ok(()));
}

#[test]
fn signature_from_wrong_key_is_rejected() {
    let (env, id, _) = setup();
    let attacker = SigningKey::from_bytes(&[9u8; 32]);
    let payload = [42u8; 32];
    assert!(check(&env, &id, &payload, attacker.sign(&payload).to_bytes()).is_err());
}

#[test]
fn signature_over_different_payload_is_rejected() {
    let (env, id, key) = setup();
    let sig = key.sign(&[1u8; 32]).to_bytes();
    assert!(check(&env, &id, &[2u8; 32], sig).is_err());
}

#[test]
fn tampered_signature_is_rejected() {
    let (env, id, key) = setup();
    let payload = [42u8; 32];
    let mut sig = key.sign(&payload).to_bytes();
    sig[10] ^= 0xff;
    assert!(check(&env, &id, &payload, sig).is_err());
    assert!(check(&env, &id, &payload, [0u8; 64]).is_err());
}
