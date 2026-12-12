#![cfg(test)]
use super::*;
use soroban_sdk::{testutils::Address as _, testutils::Events as _, vec, Env};

fn setup(env: &Env) -> (StampsClient<'_>, Address) {
    let admin = Address::generate(env);
    let id = env.register(Stamps, (admin,));
    let c = StampsClient::new(env, &id);
    let issuer = Address::generate(env);
    c.add_issuer(&issuer);
    (c, issuer)
}

#[test]
fn an_issuer_mints_numbered_stamps() {
    let env = Env::default();
    env.mock_all_auths();
    let (st, issuer) = setup(&env);
    let runner = Address::generate(&env);
    assert_eq!(st.count(), 0);
    let id = st.mint(&issuer, &runner, &KIND_FINISHER, &7, &String::from_str(&env, "40 km in December"), &1_765_000_000);
    assert_eq!(id, 1);
    assert_eq!(env.events().all().events().len(), 1);
    let s = st.get(&1);
    assert_eq!(
        s,
        Stamp {
            id: 1,
            owner: runner.clone(),
            kind: KIND_FINISHER,
            ref_id: 7,
            title: String::from_str(&env, "40 km in December"),
            date: 1_765_000_000,
            issuer: issuer.clone(),
            revoked: false,
        }
    );
    assert_eq!(st.mint(&issuer, &runner, &KIND_ATTENDANCE, &7, &String::from_str(&env, "Sunday 10k"), &1), 2);
    assert_eq!(st.count(), 2);
}

#[test]
fn the_same_stamp_is_not_minted_twice() {
    let env = Env::default();
    env.mock_all_auths();
    let (st, issuer) = setup(&env);
    let runner = Address::generate(&env);
    st.mint(&issuer, &runner, &KIND_ATTENDANCE, &3, &String::from_str(&env, "Race"), &1);
    assert_eq!(st.try_mint(&issuer, &runner, &KIND_ATTENDANCE, &3, &String::from_str(&env, "Race"), &1), Err(Ok(Error::Duplicate)));
    // another runner, kind or ref is a different stamp
    st.mint(&issuer, &Address::generate(&env), &KIND_ATTENDANCE, &3, &String::from_str(&env, "Race"), &1);
    st.mint(&issuer, &runner, &KIND_ORGANIZER, &3, &String::from_str(&env, "Race"), &1);
    st.mint(&issuer, &runner, &KIND_ATTENDANCE, &4, &String::from_str(&env, "Race"), &1);
    assert_eq!(st.count(), 4);
}

#[test]
fn only_registered_issuers_mint() {
    let env = Env::default();
    env.mock_all_auths();
    let (st, issuer) = setup(&env);
    let runner = Address::generate(&env);
    let stranger = Address::generate(&env);
    assert_eq!(st.try_mint(&stranger, &runner, &1, &1, &String::from_str(&env, "x"), &1), Err(Ok(Error::NotIssuer)));
    assert!(st.is_issuer(&issuer));
    st.remove_issuer(&issuer);
    assert!(!st.is_issuer(&issuer));
    assert_eq!(st.try_mint(&issuer, &runner, &1, &1, &String::from_str(&env, "x"), &1), Err(Ok(Error::NotIssuer)));
    assert_eq!(st.count(), 0);
}

#[test]
fn issuers_are_managed_by_the_admin_only() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let st = StampsClient::new(&env, &env.register(Stamps, (admin,)));
    assert!(st.try_add_issuer(&Address::generate(&env)).is_err());
}

#[test]
fn a_title_fits_in_64_bytes() {
    let env = Env::default();
    env.mock_all_auths();
    let (st, issuer) = setup(&env);
    let runner = Address::generate(&env);
    let ok = "0123456789012345678901234567890123456789012345678901234567890123";
    let long = "01234567890123456789012345678901234567890123456789012345678901234";
    assert_eq!((ok.len(), long.len()), (64, 65));
    st.mint(&issuer, &runner, &1, &1, &String::from_str(&env, ok), &1);
    assert_eq!(st.try_mint(&issuer, &runner, &1, &2, &String::from_str(&env, long), &1), Err(Ok(Error::TitleTooLong)));
}

#[test]
fn stamps_of_lists_oldest_first() {
    let env = Env::default();
    env.mock_all_auths();
    let (st, issuer) = setup(&env);
    let ana = Address::generate(&env);
    let bea = Address::generate(&env);
    assert_eq!(st.stamps_of(&ana), vec![&env]);
    st.mint(&issuer, &ana, &1, &1, &String::from_str(&env, "a"), &1);
    st.mint(&issuer, &bea, &1, &1, &String::from_str(&env, "b"), &1);
    st.mint(&issuer, &ana, &2, &9, &String::from_str(&env, "c"), &1);
    st.mint(&issuer, &ana, &3, &9, &String::from_str(&env, "d"), &1);
    assert_eq!(st.stamps_of(&ana), vec![&env, 1u64, 3, 4]);
    assert_eq!(st.stamps_of(&bea), vec![&env, 2u64]);
}

#[test]
fn a_passport_holds_200_stamps() {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let (st, issuer) = setup(&env);
    let runner = Address::generate(&env);
    for r in 0..MAX_PER_OWNER as u64 {
        st.mint(&issuer, &runner, &2, &r, &String::from_str(&env, "run"), &1);
    }
    assert_eq!(st.try_mint(&issuer, &runner, &2, &999, &String::from_str(&env, "run"), &1), Err(Ok(Error::PassportFull)));
    assert_eq!(st.stamps_of(&runner).len(), MAX_PER_OWNER);
}

#[test]
fn only_its_issuer_revokes_a_stamp_and_the_record_stays() {
    let env = Env::default();
    env.mock_all_auths();
    let (st, issuer) = setup(&env);
    let other = Address::generate(&env);
    st.add_issuer(&other);
    let runner = Address::generate(&env);
    let id = st.mint(&issuer, &runner, &1, &5, &String::from_str(&env, "x"), &1);
    assert_eq!(st.try_revoke(&other, &id), Err(Ok(Error::NotStampIssuer)));
    st.revoke(&issuer, &id);
    let s = st.get(&id);
    assert!(s.revoked);
    assert_eq!(s.owner, runner);
    assert_eq!(st.stamps_of(&runner), vec![&env, id]);
    assert_eq!(st.try_revoke(&issuer, &id), Err(Ok(Error::AlreadyRevoked)));
    assert_eq!(st.try_revoke(&issuer, &99), Err(Ok(Error::NotFound)));
    // the slot is free again: a corrected stamp can be issued
    let again = st.mint(&issuer, &runner, &1, &5, &String::from_str(&env, "x"), &1);
    assert_eq!(again, 2);
    assert_eq!(st.stamps_of(&runner), vec![&env, 1u64, 2]);
}

#[test]
fn a_missing_stamp_is_not_found() {
    let env = Env::default();
    env.mock_all_auths();
    let (st, _) = setup(&env);
    assert_eq!(st.try_get(&1), Err(Ok(Error::NotFound)));
    assert_eq!(st.try_get(&0), Err(Ok(Error::NotFound)));
}
