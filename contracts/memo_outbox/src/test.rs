#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    xdr::{ContractEventBody, ScSymbol, ScVal},
    BytesN, Env, IntoVal, String, Symbol,
};

const START_SEQ: u32 = 1_000;
const MIN_DL: u32 = 10;
const MAX_DL: u32 = 1_000;
const DEADLINE: u32 = START_SEQ + 100;
const AMOUNT: i128 = 5_000_000;
const MINTED: i128 = 100_000_000;
/// A well-known valid testnet-style G address (format check only on-chain).
const DEST_G: &str = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

struct Ctx {
    env: Env,
    contract: Address,
    token: Address,
    admin: Address,
    relayer: Address,
    sender: Address,
}

impl Ctx {
    fn client(&self) -> MemoOutboxClient<'_> {
        MemoOutboxClient::new(&self.env, &self.contract)
    }
    fn tok(&self) -> TokenClient<'_> {
        TokenClient::new(&self.env, &self.token)
    }
    fn s(&self, v: &str) -> String {
        String::from_str(&self.env, v)
    }
    fn dest(&self) -> String {
        self.s(DEST_G)
    }
    fn memo_id(&self) -> MemoKind {
        MemoKind::Id(123_456_789)
    }
    fn hash(&self, b: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[b; 32])
    }
    fn create(&self, memo: MemoKind) -> u64 {
        self.client().create_withdrawal(
            &self.sender,
            &self.token,
            &AMOUNT,
            &self.dest(),
            &memo,
            &DEADLINE,
        )
    }
}

/// Registered, initialized contract with a whitelisted SAC and a funded sender.
fn setup() -> Ctx {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_sequence_number(START_SEQ);

    let admin = Address::generate(&env);
    let relayer = Address::generate(&env);
    let sender = Address::generate(&env);
    let issuer = Address::generate(&env);

    let sac = env.register_stellar_asset_contract_v2(issuer.clone());
    let token = sac.address();
    StellarAssetClient::new(&env, &token).mint(&sender, &MINTED);

    let contract = env.register(MemoOutbox, ());
    let c = MemoOutboxClient::new(&env, &contract);
    c.init(&admin, &relayer, &MIN_DL, &MAX_DL);
    c.register_token(&token, &Symbol::new(&env, "USDC"), &Some(issuer));

    Ctx {
        env,
        contract,
        token,
        admin,
        relayer,
        sender,
    }
}

fn last_event_name(ctx: &Ctx) -> std::string::String {
    let evs = ctx.env.events().all().filter_by_contract(&ctx.contract);
    let e = evs.events().last().expect("no event").clone();
    let ContractEventBody::V0(body) = e.body;
    match &body.topics[0] {
        ScVal::Symbol(ScSymbol(s)) => s.to_utf8_string().unwrap(),
        other => panic!("unexpected topic {other:?}"),
    }
}

// --------------------------------------------------------------- happy path

#[test]
fn happy_path_create_then_fulfill() {
    let ctx = setup();
    let c = ctx.client();
    assert_eq!(c.next_id(), 1);

    let id = ctx.create(ctx.memo_id());
    // events().all() only holds the most recent invocation's events, so
    // check right after the call.
    assert_eq!(last_event_name(&ctx), "created");
    assert_eq!(id, 1);
    assert_eq!(c.next_id(), 2);

    // Escrowed
    assert_eq!(ctx.tok().balance(&ctx.sender), MINTED - AMOUNT);
    assert_eq!(ctx.tok().balance(&ctx.contract), AMOUNT);
    assert_eq!(ctx.tok().balance(&ctx.relayer), 0);

    let w = c.get_withdrawal(&id);
    assert_eq!(w.status, WithdrawalStatus::Pending);
    assert_eq!(w.sender, ctx.sender);
    assert_eq!(w.dest_g, ctx.dest());
    assert_eq!(w.memo, ctx.memo_id());
    assert_eq!(w.classic_tx_hash, None);

    let h = ctx.hash(0xAB);
    c.mark_fulfilled(&id, &h);
    // The relayer's own auth was the one required.
    let auths = ctx.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, ctx.relayer);
    assert_eq!(last_event_name(&ctx), "fulfilled");

    assert_eq!(ctx.tok().balance(&ctx.sender), MINTED - AMOUNT);
    assert_eq!(ctx.tok().balance(&ctx.contract), 0);
    assert_eq!(ctx.tok().balance(&ctx.relayer), AMOUNT);

    let w = c.get_withdrawal(&id);
    assert_eq!(w.status, WithdrawalStatus::Fulfilled);
    assert_eq!(w.classic_tx_hash, Some(h));
}

#[test]
fn all_four_valid_memo_kinds() {
    let ctx = setup();
    let memos = [
        MemoKind::Text(ctx.s("exchange-tag-42")),
        MemoKind::Id(u64::MAX),
        MemoKind::Hash(ctx.hash(1)),
        MemoKind::Return(ctx.hash(2)),
    ];
    for (i, m) in memos.iter().enumerate() {
        let id = ctx.create(m.clone());
        assert_eq!(id, i as u64 + 1);
        assert_eq!(ctx.client().get_withdrawal(&id).memo, *m);
    }
    assert_eq!(ctx.tok().balance(&ctx.contract), AMOUNT * 4);
}

#[test]
fn config_and_token_reads() {
    let ctx = setup();
    let c = ctx.client();
    let cfg = c.get_config();
    assert_eq!(cfg.admin, ctx.admin);
    assert_eq!(cfg.relayer, ctx.relayer);
    assert_eq!((cfg.min_deadline_ledgers, cfg.max_deadline_ledgers), (MIN_DL, MAX_DL));
    assert!(!cfg.paused);

    assert!(c.is_token_supported(&ctx.token));
    assert_eq!(
        c.get_token_info(&ctx.token).unwrap().asset_code,
        Symbol::new(&ctx.env, "USDC")
    );
    let other = Address::generate(&ctx.env);
    assert!(!c.is_token_supported(&other));
    assert_eq!(c.get_token_info(&other), None);

    // Native XLM is registered with issuer = None.
    let xlm = Address::generate(&ctx.env);
    c.register_token(&xlm, &Symbol::new(&ctx.env, "XLM"), &None);
    assert_eq!(c.get_token_info(&xlm).unwrap().asset_issuer, None);

    let new_relayer = Address::generate(&ctx.env);
    c.set_relayer(&new_relayer);
    assert_eq!(c.get_config().relayer, new_relayer);
}

// --------------------------------------------------------------- rejections

#[test]
fn double_init_rejected() {
    let ctx = setup();
    let r = ctx.client().try_init(&ctx.admin, &ctx.relayer, &MIN_DL, &MAX_DL);
    assert_eq!(r, Err(Ok(Error::AlreadyInitialized)));
}

#[test]
fn init_rejects_bad_deadline_config() {
    let env = Env::default();
    env.mock_all_auths();
    let a = Address::generate(&env);
    let c = MemoOutboxClient::new(&env, &env.register(MemoOutbox, ()));
    assert_eq!(c.try_init(&a, &a, &0, &10), Err(Ok(Error::InvalidConfig)));
    assert_eq!(c.try_init(&a, &a, &20, &10), Err(Ok(Error::InvalidConfig)));
    assert_eq!(
        c.try_init(&a, &a, &1, &(MAX_DEADLINE_CAP_LEDGERS + 1)),
        Err(Ok(Error::InvalidConfig))
    );
    // Uninitialized reads error cleanly.
    assert_eq!(c.try_get_config(), Err(Ok(Error::NotInitialized)));
}

#[test]
fn paused_blocks_create_only() {
    let ctx = setup();
    let c = ctx.client();
    let id = ctx.create(ctx.memo_id());
    c.set_paused(&true);
    let r = c.try_create_withdrawal(
        &ctx.sender, &ctx.token, &AMOUNT, &ctx.dest(), &ctx.memo_id(), &DEADLINE,
    );
    assert_eq!(r, Err(Ok(Error::Paused)));
    // In-flight withdrawals can still settle while paused.
    c.mark_fulfilled(&id, &ctx.hash(9));
    c.set_paused(&false);
    ctx.create(ctx.memo_id());
}

#[test]
fn unregistered_token_rejected() {
    let ctx = setup();
    let fake = ctx
        .env
        .register_stellar_asset_contract_v2(Address::generate(&ctx.env))
        .address();
    let r = ctx.client().try_create_withdrawal(
        &ctx.sender, &fake, &AMOUNT, &ctx.dest(), &ctx.memo_id(), &DEADLINE,
    );
    assert_eq!(r, Err(Ok(Error::TokenNotSupported)));
}

#[test]
fn non_positive_amount_rejected() {
    let ctx = setup();
    for amt in [0i128, -1, i128::MIN] {
        let r = ctx.client().try_create_withdrawal(
            &ctx.sender, &ctx.token, &amt, &ctx.dest(), &ctx.memo_id(), &DEADLINE,
        );
        assert_eq!(r, Err(Ok(Error::InvalidAmount)), "amount {amt}");
    }
}

#[test]
fn invalid_memos_rejected() {
    let ctx = setup();
    let bad = [
        MemoKind::None,
        MemoKind::Text(ctx.s("")),
        // 29 ASCII bytes
        MemoKind::Text(ctx.s("abcdefghijklmnopqrstuvwxyz012")),
        // 10 chars but 30 bytes (each '€' is 3 bytes)
        MemoKind::Text(ctx.s("€€€€€€€€€€")),
        // 8 emoji = 32 bytes
        MemoKind::Text(ctx.s("🚀🚀🚀🚀🚀🚀🚀🚀")),
    ];
    for m in bad {
        let r = ctx.client().try_create_withdrawal(
            &ctx.sender, &ctx.token, &AMOUNT, &ctx.dest(), &m, &DEADLINE,
        );
        assert_eq!(r, Err(Ok(Error::InvalidMemo)), "memo {m:?}");
    }
    // Boundaries accepted: exactly 28 bytes ASCII, 27 bytes €, 28 bytes emoji.
    for ok in ["abcdefghijklmnopqrstuvwxyz01", "€€€€€€€€€", "🚀🚀🚀🚀🚀🚀🚀"] {
        ctx.create(MemoKind::Text(ctx.s(ok)));
    }
}

#[test]
fn invalid_dest_g_rejected() {
    let ctx = setup();
    let bad = [
        "",
        // too short
        "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN",
        // C... contract address
        "CAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
        // lowercase / non-base32 characters
        "gAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
        "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN1",
        // M... muxed (69 chars)
        "MAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCAAAAAAAAAAAAAAAAE",
    ];
    for d in bad {
        let r = ctx.client().try_create_withdrawal(
            &ctx.sender, &ctx.token, &AMOUNT, &ctx.s(d), &ctx.memo_id(), &DEADLINE,
        );
        assert_eq!(r, Err(Ok(Error::InvalidDestination)), "dest {d}");
    }
}

#[test]
fn deadline_out_of_range_rejected() {
    let ctx = setup();
    for dl in [START_SEQ, START_SEQ + MIN_DL - 1, START_SEQ + MAX_DL + 1, 0, u32::MAX] {
        let r = ctx.client().try_create_withdrawal(
            &ctx.sender, &ctx.token, &AMOUNT, &ctx.dest(), &ctx.memo_id(), &dl,
        );
        assert_eq!(r, Err(Ok(Error::DeadlineOutOfRange)), "deadline {dl}");
    }
    // Inclusive bounds are accepted.
    for dl in [START_SEQ + MIN_DL, START_SEQ + MAX_DL] {
        ctx.client().create_withdrawal(
            &ctx.sender, &ctx.token, &AMOUNT, &ctx.dest(), &ctx.memo_id(), &dl,
        );
    }
}

#[test]
fn admin_functions_require_admin_auth() {
    let ctx = setup();
    let attacker = Address::generate(&ctx.env);
    let c = ctx.client();
    ctx.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &ctx.contract,
            fn_name: "set_paused",
            args: (true,).into_val(&ctx.env),
            sub_invokes: &[],
        },
    }]);
    assert!(c.try_set_paused(&true).is_err());
    assert!(!c.get_config().paused);
}

// ----------------------------------------------------------------- security

#[test]
fn non_relayer_cannot_mark_fulfilled() {
    let ctx = setup();
    let id = ctx.create(ctx.memo_id());
    let attacker = Address::generate(&ctx.env);
    let h = ctx.hash(7);
    // Only the attacker signs. The contract demands the relayer's auth.
    ctx.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &ctx.contract,
            fn_name: "mark_fulfilled",
            args: (id, h.clone()).into_val(&ctx.env),
            sub_invokes: &[],
        },
    }]);
    assert!(ctx.client().try_mark_fulfilled(&id, &h).is_err());
    assert_eq!(ctx.client().get_withdrawal(&id).status, WithdrawalStatus::Pending);
    assert_eq!(ctx.tok().balance(&ctx.contract), AMOUNT);
    assert_eq!(ctx.tok().balance(&attacker), 0);
}

#[test]
fn double_mark_fulfilled_rejected() {
    let ctx = setup();
    let id = ctx.create(ctx.memo_id());
    ctx.client().mark_fulfilled(&id, &ctx.hash(1));
    let r = ctx.client().try_mark_fulfilled(&id, &ctx.hash(2));
    assert_eq!(r, Err(Ok(Error::NotPending)));
    assert_eq!(ctx.tok().balance(&ctx.relayer), AMOUNT); // paid exactly once
    assert_eq!(ctx.client().get_withdrawal(&id).classic_tx_hash, Some(ctx.hash(1)));
}

#[test]
fn mark_fulfilled_unknown_id() {
    let ctx = setup();
    assert_eq!(
        ctx.client().try_mark_fulfilled(&99, &ctx.hash(1)),
        Err(Ok(Error::WithdrawalNotFound))
    );
}

#[test]
fn refund_before_deadline_rejected() {
    let ctx = setup();
    let id = ctx.create(ctx.memo_id());
    ctx.env.ledger().set_sequence_number(DEADLINE - 1);
    assert_eq!(ctx.client().try_refund(&id), Err(Ok(Error::DeadlineNotReached)));
    assert_eq!(ctx.tok().balance(&ctx.contract), AMOUNT);
}

#[test]
fn refund_after_deadline_by_third_party_returns_all_to_sender() {
    let ctx = setup();
    let id = ctx.create(ctx.memo_id());
    ctx.env.ledger().set_sequence_number(DEADLINE);

    // No auths at all: refund is permissionless.
    ctx.env.set_auths(&[]);
    ctx.client().refund(&id);
    assert_eq!(last_event_name(&ctx), "refunded");

    assert_eq!(ctx.tok().balance(&ctx.sender), MINTED);
    assert_eq!(ctx.tok().balance(&ctx.contract), 0);
    assert_eq!(ctx.tok().balance(&ctx.relayer), 0);
    assert_eq!(ctx.client().get_withdrawal(&id).status, WithdrawalStatus::Refunded);

    // Can't refund twice.
    assert_eq!(ctx.client().try_refund(&id), Err(Ok(Error::NotPending)));
}

#[test]
fn mark_fulfilled_after_refund_rejected() {
    let ctx = setup();
    let id = ctx.create(ctx.memo_id());
    ctx.env.ledger().set_sequence_number(DEADLINE + 5);
    ctx.client().refund(&id);
    let r = ctx.client().try_mark_fulfilled(&id, &ctx.hash(3));
    assert_eq!(r, Err(Ok(Error::NotPending)));
    assert_eq!(ctx.tok().balance(&ctx.relayer), 0);
    assert_eq!(ctx.tok().balance(&ctx.sender), MINTED);
}

#[test]
fn refund_after_fulfill_rejected() {
    let ctx = setup();
    let id = ctx.create(ctx.memo_id());
    ctx.client().mark_fulfilled(&id, &ctx.hash(4));
    ctx.env.ledger().set_sequence_number(DEADLINE + 1);
    assert_eq!(ctx.client().try_refund(&id), Err(Ok(Error::NotPending)));
    assert_eq!(ctx.tok().balance(&ctx.relayer), AMOUNT);
}

#[test]
fn withdrawal_record_survives_until_after_deadline() {
    let ctx = setup();
    let id = ctx.create(ctx.memo_id());
    // Jump past the deadline but within the grace window: still refundable.
    ctx.env.ledger().set_sequence_number(DEADLINE + 10 * 17_280);
    ctx.client().refund(&id);
    assert_eq!(ctx.tok().balance(&ctx.sender), MINTED);
}
