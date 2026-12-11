#![cfg(test)]
use super::*;
use soroban_sdk::{testutils::Address as _, vec, Env};

#[path = "fixture.rs"]
mod fixture;
use fixture::*;

fn setup(env: &Env) -> RunRegistryClient<'_> {
    let ic: Vec<BytesN<64>> = Vec::from_iter(env, IC.iter().map(|p| BytesN::from_array(env, p)));
    let vk = VerifyingKey {
        alpha: BytesN::from_array(env, &ALPHA),
        beta: BytesN::from_array(env, &BETA),
        gamma: BytesN::from_array(env, &GAMMA),
        delta: BytesN::from_array(env, &DELTA),
        ic,
    };
    let id = env.register(RunRegistry, (vk,));
    RunRegistryClient::new(env, &id)
}

fn proof(env: &Env) -> Proof {
    Proof { a: BytesN::from_array(env, &A), b: BytesN::from_array(env, &B), c: BytesN::from_array(env, &C) }
}

#[test]
fn a_real_run_proof_counts_once_and_meets_the_goal() {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let reg = setup(&env);
    let runner = Address::generate(&env);
    let id = reg.open(&runner, &10_000, &T_START, &T_END, &VMAX10, &String::from_str(&env, "escrow"));
    assert_eq!(id, CHALLENGE);
    let c = reg.submit(&id, &BytesN::from_array(&env, &COMMIT), &METERS, &proof(&env));
    assert_eq!(c.proven_m, METERS);
    assert!(c.met);
    assert_eq!(reg.try_submit(&id, &BytesN::from_array(&env, &COMMIT), &METERS, &proof(&env)), Err(Ok(Error::Closed)));
}

#[test]
fn the_same_run_does_not_count_twice() {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let reg = setup(&env);
    let runner = Address::generate(&env);
    let id = reg.open(&runner, &40_000, &T_START, &T_END, &VMAX10, &String::from_str(&env, "escrow"));
    let c = reg.submit(&id, &BytesN::from_array(&env, &COMMIT), &METERS, &proof(&env));
    assert!(!c.met);
    assert_eq!(reg.try_submit(&id, &BytesN::from_array(&env, &COMMIT), &METERS, &proof(&env)), Err(Ok(Error::AlreadyCounted)));
}

#[test]
fn claiming_more_meters_or_another_window_breaks_the_proof() {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let reg = setup(&env);
    let runner = Address::generate(&env);
    let id = reg.open(&runner, &40_000, &T_START, &T_END, &VMAX10, &String::from_str(&env, "escrow"));
    assert_eq!(reg.try_submit(&id, &BytesN::from_array(&env, &COMMIT), &(METERS + 1000), &proof(&env)), Err(Ok(Error::InvalidProof)));
    let other = reg.open(&runner, &40_000, &T_START, &(T_END + 1), &VMAX10, &String::from_str(&env, "escrow"));
    assert_eq!(reg.try_submit(&other, &BytesN::from_array(&env, &COMMIT), &METERS, &proof(&env)), Err(Ok(Error::InvalidProof)));
    let _ = vec![&env, 1u32];
}

#[test]
fn a_challenge_needs_a_sane_goal_and_window() {
    let env = Env::default();
    env.mock_all_auths();
    let reg = setup(&env);
    let runner = Address::generate(&env);
    assert_eq!(reg.try_open(&runner, &500, &T_START, &T_END, &VMAX10, &String::from_str(&env, "e")), Err(Ok(Error::BadChallenge)));
    assert_eq!(reg.try_open(&runner, &5000, &T_END, &T_START, &VMAX10, &String::from_str(&env, "e")), Err(Ok(Error::BadChallenge)));
}
