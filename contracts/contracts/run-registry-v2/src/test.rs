#![cfg(test)]
use super::*;
use soroban_sdk::{testutils::Address as _, Env};

#[path = "fixture.rs"]
mod fixture;
use fixture::*;

fn setup(env: &Env) -> RunRegistryV2Client<'_> {
    let ic: Vec<BytesN<64>> = Vec::from_iter(env, IC.iter().map(|p| BytesN::from_array(env, p)));
    let vk = VerifyingKey {
        alpha: BytesN::from_array(env, &ALPHA),
        beta: BytesN::from_array(env, &BETA),
        gamma: BytesN::from_array(env, &GAMMA),
        delta: BytesN::from_array(env, &DELTA),
        ic,
    };
    let id = env.register(RunRegistryV2, (vk,));
    RunRegistryV2Client::new(env, &id)
}

fn env() -> Env {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env
}

fn open(env: &Env, reg: &RunRegistryV2Client, goal_m: u32, min_hr: u32) -> u64 {
    let runner = Address::generate(env);
    reg.open(&runner, &goal_m, &T_START, &T_END, &VMAX10, &min_hr, &String::from_str(env, "escrow"))
}

fn submit(env: &Env, reg: &RunRegistryV2Client, id: u64, r: &Run) -> Result<Challenge, Error> {
    let proof = Proof { a: BytesN::from_array(env, &r.a), b: BytesN::from_array(env, &r.b), c: BytesN::from_array(env, &r.c) };
    match reg.try_submit(&id, &BytesN::from_array(env, &r.commit), &r.meters, &r.start_min, &r.end_min, &proof) {
        Ok(Ok(c)) => Ok(c),
        Err(Ok(e)) => Err(e),
        other => panic!("unexpected {:?}", other.is_ok()),
    }
}

#[test]
fn two_runs_at_different_hours_count_and_meet_the_goal() {
    let env = env();
    let reg = setup(&env);
    let id = open(&env, &reg, 5_000, 0);
    assert_eq!(id, 1);
    let c = submit(&env, &reg, id, &RUN_A).unwrap();
    assert_eq!((c.proven_m, c.runs, c.met), (RUN_A.meters, 1, false));
    let c = submit(&env, &reg, id, &RUN_B).unwrap();
    assert_eq!((c.proven_m, c.runs, c.met), (RUN_A.meters + RUN_B.meters, 2, true));
    let spans = reg.spans(&id);
    assert_eq!(spans.len(), 2);
    assert_eq!(spans.get(0).unwrap(), Span { start_min: RUN_A.start_min, end_min: RUN_A.end_min });
}

#[test]
fn a_run_overlapping_a_counted_one_is_refused() {
    let env = env();
    let reg = setup(&env);
    let id = open(&env, &reg, 40_000, 0);
    submit(&env, &reg, id, &RUN_A).unwrap();
    // C is another file (other points, other commitment) whose hours overlap A's
    assert_eq!(submit(&env, &reg, id, &RUN_C), Err(Error::Overlaps));
    // a valid second run at other hours still counts afterwards
    let c = submit(&env, &reg, id, &RUN_B).unwrap();
    assert_eq!(c.runs, 2);
    assert_eq!(reg.spans(&id).len(), 2);
}

#[test]
fn the_overlap_check_is_on_the_proven_span_not_on_what_the_caller_says() {
    let env = env();
    let reg = setup(&env);
    let id = open(&env, &reg, 40_000, 0);
    submit(&env, &reg, id, &RUN_A).unwrap();
    // claiming C ran at other hours (to dodge the overlap) breaks the proof
    let shifted = Run { start_min: RUN_A.end_min + 60, end_min: RUN_A.end_min + 70, ..RUN_C };
    assert_eq!(submit(&env, &reg, id, &shifted), Err(Error::InvalidProof));
    // and an empty span is refused before verifying
    let empty = Run { end_min: RUN_B.start_min, ..RUN_B };
    assert_eq!(submit(&env, &reg, id, &empty), Err(Error::InvalidProof));
}

#[test]
fn the_same_run_does_not_count_twice() {
    let env = env();
    let reg = setup(&env);
    let id = open(&env, &reg, 40_000, 0);
    submit(&env, &reg, id, &RUN_A).unwrap();
    assert_eq!(submit(&env, &reg, id, &RUN_A), Err(Error::AlreadyCounted));
}

#[test]
fn claiming_more_meters_or_another_window_breaks_the_proof() {
    let env = env();
    let reg = setup(&env);
    let id = open(&env, &reg, 40_000, 0);
    let more = Run { meters: RUN_A.meters + 1000, ..RUN_A };
    assert_eq!(submit(&env, &reg, id, &more), Err(Error::InvalidProof));
    let runner = Address::generate(&env);
    let other = reg.open(&runner, &40_000, &T_START, &(T_END + 1), &VMAX10, &0, &String::from_str(&env, "e"));
    assert_eq!(submit(&env, &reg, other, &RUN_B), Err(Error::InvalidProof));
}

#[test]
fn a_heart_rate_floor_takes_a_proof_made_with_it() {
    let env = env();
    let reg = setup(&env);
    assert_eq!(open(&env, &reg, 40_000, 0), 1);
    let hr = open(&env, &reg, 5_000, MIN_HR);
    assert_eq!(hr, 2);
    assert_eq!(reg.challenge(&hr).min_hr, MIN_HR);
    // a file without heart rate can only be proven with the floor off: that proof does not verify here
    assert_eq!(submit(&env, &reg, hr, &RUN_NOHR), Err(Error::InvalidProof));
    let c = submit(&env, &reg, hr, &RUN_HR).unwrap();
    assert_eq!(c.proven_m, RUN_HR.meters);
}

#[test]
fn a_challenge_needs_a_sane_goal_window_and_heart_rate() {
    let env = env();
    let reg = setup(&env);
    let runner = Address::generate(&env);
    let e = String::from_str(&env, "e");
    assert_eq!(reg.try_open(&runner, &500, &T_START, &T_END, &VMAX10, &0, &e), Err(Ok(Error::BadChallenge)));
    assert_eq!(reg.try_open(&runner, &5000, &T_END, &T_START, &VMAX10, &0, &e), Err(Ok(Error::BadChallenge)));
    assert_eq!(reg.try_open(&runner, &5000, &T_START, &T_END, &VMAX10, &256, &e), Err(Ok(Error::BadChallenge)));
}
