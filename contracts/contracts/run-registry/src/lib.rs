#![no_std]
//! Run registry: running challenges whose kilometers are proven with a zero-knowledge proof.
//!
//! A runner opens a challenge (goal in meters, time window, pace limit, the Trustless Work escrow that holds the stake).
//! Each run is submitted as a Groth16 proof over BN254 (circuits/run.circom): it proves the run covered `total` meters
//! inside the window without going faster than the limit, without revealing a single GPS point. The contract verifies
//! the proof, refuses the same run twice (its Poseidon commitment), adds the meters, and marks the challenge met when
//! the goal is reached. Whoever releases the escrow reads that mark.
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::bn254::{Bn254Fr, Bn254G1Affine, Bn254G2Affine},
    vec, Address, BytesN, Env, String, Vec, U256,
};

#[contracttype]
#[derive(Clone)]
pub struct VerifyingKey {
    pub alpha: BytesN<64>,
    pub beta: BytesN<128>,
    pub gamma: BytesN<128>,
    pub delta: BytesN<128>,
    /// IC[0..=7]: one per public signal (commit, total, goal, tStart, tEnd, vmax10, challenge) plus the constant.
    pub ic: Vec<BytesN<64>>,
}

#[contracttype]
#[derive(Clone)]
pub struct Proof {
    pub a: BytesN<64>,
    pub b: BytesN<128>,
    pub c: BytesN<64>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Challenge {
    pub runner: Address,
    pub goal_m: u32,
    pub t_start: u64,
    pub t_end: u64,
    pub vmax10: u32,
    pub escrow: String,
    pub proven_m: u32,
    pub runs: u32,
    pub met: bool,
}

#[contracttype]
enum Key {
    Vk,
    Next,
    Challenge(u64),
    Run(BytesN<32>),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    BadChallenge = 2,
    AlreadyCounted = 3,
    InvalidProof = 4,
    Closed = 5,
}

#[contractevent]
pub struct ChallengeOpened {
    #[topic]
    pub id: u64,
    pub runner: Address,
    pub goal_m: u32,
}

#[contractevent]
pub struct RunProven {
    #[topic]
    pub id: u64,
    pub meters: u32,
    pub proven_m: u32,
}

#[contractevent]
pub struct ChallengeMet {
    #[topic]
    pub id: u64,
}

/// The BN254 scalar field's order r.
const FR_MODULUS: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

/// Minimum meters a single run must prove (the circuit's `goal` public input for a run).
pub const MIN_RUN_M: u32 = 1000;

#[contract]
pub struct RunRegistry;

#[contractimpl]
impl RunRegistry {
    pub fn __constructor(env: Env, vk: VerifyingKey) {
        env.storage().instance().set(&Key::Vk, &vk);
        env.storage().instance().set(&Key::Next, &1u64);
    }

    /// Opens a challenge for `runner` (who signs). Returns its id.
    pub fn open(env: Env, runner: Address, goal_m: u32, t_start: u64, t_end: u64, vmax10: u32, escrow: String) -> Result<u64, Error> {
        runner.require_auth();
        if goal_m < MIN_RUN_M || t_end <= t_start || vmax10 == 0 || vmax10 > 255 {
            return Err(Error::BadChallenge);
        }
        let id: u64 = env.storage().instance().get(&Key::Next).unwrap_or(1);
        env.storage().instance().set(&Key::Next, &(id + 1));
        let c = Challenge { runner: runner.clone(), goal_m, t_start, t_end, vmax10, escrow, proven_m: 0, runs: 0, met: false };
        env.storage().persistent().set(&Key::Challenge(id), &c);
        ChallengeOpened { id, runner, goal_m }.publish(&env);
        Ok(id)
    }

    /// Adds a proven run. Anyone may submit it (the proof is what counts); a run counts once.
    pub fn submit(env: Env, id: u64, commit: BytesN<32>, meters: u32, proof: Proof) -> Result<Challenge, Error> {
        let mut c: Challenge = env.storage().persistent().get(&Key::Challenge(id)).ok_or(Error::NotFound)?;
        if c.met {
            return Err(Error::Closed);
        }
        // a commitment is a field element: one at or above the field's order would alias a smaller one
        if U256::from_be_bytes(&env, &commit.clone().into()) >= U256::from_be_bytes(&env, &BytesN::from_array(&env, &FR_MODULUS).into()) {
            return Err(Error::InvalidProof);
        }
        if env.storage().persistent().has(&Key::Run(commit.clone())) {
            return Err(Error::AlreadyCounted);
        }
        let public = vec![
            &env,
            U256::from_be_bytes(&env, &commit.clone().into()),
            U256::from_u32(&env, meters),
            U256::from_u32(&env, MIN_RUN_M),
            U256::from_u128(&env, c.t_start as u128),
            U256::from_u128(&env, c.t_end as u128),
            U256::from_u32(&env, c.vmax10),
            U256::from_u128(&env, id as u128),
        ];
        if !Self::verify(&env, &proof, &public) {
            return Err(Error::InvalidProof);
        }
        env.storage().persistent().set(&Key::Run(commit), &id);
        c.proven_m = c.proven_m.saturating_add(meters);
        c.runs += 1;
        RunProven { id, meters, proven_m: c.proven_m }.publish(&env);
        if c.proven_m >= c.goal_m {
            c.met = true;
            ChallengeMet { id }.publish(&env);
        }
        env.storage().persistent().set(&Key::Challenge(id), &c);
        Ok(c)
    }

    pub fn challenge(env: Env, id: u64) -> Result<Challenge, Error> {
        env.storage().persistent().get(&Key::Challenge(id)).ok_or(Error::NotFound)
    }

    /// Groth16: e(-A, B) · e(alpha, beta) · e(vk_x, gamma) · e(C, delta) == 1, with vk_x = IC0 + Σ s_i·IC_i.
    fn verify(env: &Env, proof: &Proof, public: &Vec<U256>) -> bool {
        let vk: VerifyingKey = env.storage().instance().get(&Key::Vk).unwrap();
        if vk.ic.len() != public.len() + 1 {
            return false;
        }
        let bn = env.crypto().bn254();
        let mut points: Vec<Bn254G1Affine> = Vec::new(env);
        let mut scalars: Vec<Bn254Fr> = Vec::new(env);
        for i in 0..public.len() {
            points.push_back(Bn254G1Affine::from_bytes(vk.ic.get(i + 1).unwrap()));
            scalars.push_back(Bn254Fr::from_u256(public.get(i).unwrap()));
        }
        let vk_x = bn.g1_add(&Bn254G1Affine::from_bytes(vk.ic.get(0).unwrap()), &bn.g1_msm(points, scalars));
        let neg_a = -Bn254G1Affine::from_bytes(proof.a.clone());
        bn.pairing_check(
            vec![env, neg_a, Bn254G1Affine::from_bytes(vk.alpha), vk_x, Bn254G1Affine::from_bytes(proof.c.clone())],
            vec![
                env,
                Bn254G2Affine::from_bytes(proof.b.clone()),
                Bn254G2Affine::from_bytes(vk.beta),
                Bn254G2Affine::from_bytes(vk.gamma),
                Bn254G2Affine::from_bytes(vk.delta),
            ],
        )
    }
}

mod test;
