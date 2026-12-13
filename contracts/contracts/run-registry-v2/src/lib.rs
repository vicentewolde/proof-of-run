#![no_std]
//! Run registry v2: running challenges whose kilometers are proven with a zero-knowledge proof (circuits/run_v2.circom).
//!
//! Same as v1 (contracts/run-registry), plus:
//! - every proof makes the run's span public in whole minutes, rounded outwards (`start_min` = floor(first point / 60),
//!   `end_min` = ceil(last point / 60)). The registry keeps the spans it accepted per challenge and refuses a run that
//!   overlaps one of them (`Error::Overlaps`): the same hours cannot count twice, even from two different files.
//! - a challenge may set `min_hr`, a floor for the run's average heart rate (0 = off). It is a public input of the
//!   proof, so a proof made without the floor (or from a file without heart rate, which cannot meet it) does not verify.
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
    /// IC[0..=10]: the constant plus one per public signal
    /// (commit, total, startMin, endMin, goal, tStart, tEnd, vmax10, minHr, challenge).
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
    /// Minimum average heart rate of every run, bpm (0 = no floor).
    pub min_hr: u32,
    pub escrow: String,
    pub proven_m: u32,
    pub runs: u32,
    pub met: bool,
}

/// A counted run's span, unix minutes, half-open: [start_min, end_min).
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Span {
    pub start_min: u64,
    pub end_min: u64,
}

#[contracttype]
enum Key {
    Vk,
    Next,
    Challenge(u64),
    Run(BytesN<32>),
    Spans(u64),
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
    /// The run's time span overlaps a run already counted for this challenge.
    Overlaps = 6,
}

#[contractevent]
pub struct ChallengeOpened {
    #[topic]
    pub id: u64,
    pub runner: Address,
    pub goal_m: u32,
    pub min_hr: u32,
}

#[contractevent]
pub struct RunProven {
    #[topic]
    pub id: u64,
    pub meters: u32,
    pub proven_m: u32,
    pub start_min: u64,
    pub end_min: u64,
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
pub struct RunRegistryV2;

#[contractimpl]
impl RunRegistryV2 {
    pub fn __constructor(env: Env, vk: VerifyingKey) {
        env.storage().instance().set(&Key::Vk, &vk);
        env.storage().instance().set(&Key::Next, &1u64);
    }

    /// Opens a challenge for `runner` (who signs). `min_hr` is the average heart-rate floor per run (0 = off).
    pub fn open(
        env: Env,
        runner: Address,
        goal_m: u32,
        t_start: u64,
        t_end: u64,
        vmax10: u32,
        min_hr: u32,
        escrow: String,
    ) -> Result<u64, Error> {
        runner.require_auth();
        if goal_m < MIN_RUN_M || t_end <= t_start || vmax10 == 0 || vmax10 > 255 || min_hr > 255 {
            return Err(Error::BadChallenge);
        }
        let id: u64 = env.storage().instance().get(&Key::Next).unwrap_or(1);
        env.storage().instance().set(&Key::Next, &(id + 1));
        let c = Challenge { runner: runner.clone(), goal_m, t_start, t_end, vmax10, min_hr, escrow, proven_m: 0, runs: 0, met: false };
        env.storage().persistent().set(&Key::Challenge(id), &c);
        ChallengeOpened { id, runner, goal_m, min_hr }.publish(&env);
        Ok(id)
    }

    /// Adds a proven run. Anyone may submit it (the proof is what counts); a run counts once, and its span may not
    /// overlap a run already counted for this challenge.
    pub fn submit(
        env: Env,
        id: u64,
        commit: BytesN<32>,
        meters: u32,
        start_min: u64,
        end_min: u64,
        proof: Proof,
    ) -> Result<Challenge, Error> {
        let mut c: Challenge = env.storage().persistent().get(&Key::Challenge(id)).ok_or(Error::NotFound)?;
        if c.met {
            return Err(Error::Closed);
        }
        // a commitment is a field element: one at or above the field's order would alias a smaller one
        if U256::from_be_bytes(&env, &commit.clone().into()) >= U256::from_be_bytes(&env, &BytesN::from_array(&env, &FR_MODULUS).into()) {
            return Err(Error::InvalidProof);
        }
        // a run proving >= 1000 m lasts at least 40 s, so its outward-rounded span is never empty
        if end_min <= start_min {
            return Err(Error::InvalidProof);
        }
        if env.storage().persistent().has(&Key::Run(commit.clone())) {
            return Err(Error::AlreadyCounted);
        }
        let mut spans: Vec<Span> = env.storage().persistent().get(&Key::Spans(id)).unwrap_or(Vec::new(&env));
        for s in spans.iter() {
            if start_min < s.end_min && s.start_min < end_min {
                return Err(Error::Overlaps);
            }
        }
        let public = vec![
            &env,
            U256::from_be_bytes(&env, &commit.clone().into()),
            U256::from_u32(&env, meters),
            U256::from_u128(&env, start_min as u128),
            U256::from_u128(&env, end_min as u128),
            U256::from_u32(&env, MIN_RUN_M),
            U256::from_u128(&env, c.t_start as u128),
            U256::from_u128(&env, c.t_end as u128),
            U256::from_u32(&env, c.vmax10),
            U256::from_u32(&env, c.min_hr),
            U256::from_u128(&env, id as u128),
        ];
        if !Self::verify(&env, &proof, &public) {
            return Err(Error::InvalidProof);
        }
        env.storage().persistent().set(&Key::Run(commit), &id);
        spans.push_back(Span { start_min, end_min });
        env.storage().persistent().set(&Key::Spans(id), &spans);
        c.proven_m = c.proven_m.saturating_add(meters);
        c.runs += 1;
        RunProven { id, meters, proven_m: c.proven_m, start_min, end_min }.publish(&env);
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

    /// The spans of the runs counted for a challenge, in the order they were counted.
    pub fn spans(env: Env, id: u64) -> Vec<Span> {
        env.storage().persistent().get(&Key::Spans(id)).unwrap_or(Vec::new(&env))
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
