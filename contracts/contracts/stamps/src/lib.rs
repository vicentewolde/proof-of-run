#![no_std]
//! Stamps: a runner's passport of soulbound stamps (non-transferable NFTs).
//!
//! The admin registers issuers (the Run or Pay server, race organizers). An issuer mints a stamp to a runner for a
//! finished challenge (kind 1), an event attended (kind 2: a race or a social run) or an event organized (kind 3);
//! other kinds are allowed. A runner holds a stamp for a given (kind, ref_id) once. Stamps cannot be transferred or
//! burned: the issuer that minted one may only revoke it, which keeps the record, marks it `revoked` and frees the
//! (owner, kind, ref_id) slot so a corrected stamp can be issued.
use soroban_sdk::{contract, contracterror, contractevent, contractimpl, contracttype, Address, Env, String, Vec};

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Stamp {
    pub id: u64,
    pub owner: Address,
    pub kind: u32,
    pub ref_id: u64,
    pub title: String,
    pub date: u64,
    pub issuer: Address,
    pub revoked: bool,
}

#[contracttype]
enum Key {
    Admin,
    Next,
    Issuer(Address),
    Stamp(u64),
    Owned(Address),
    Held(Address, u32, u64),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    NotIssuer = 2,
    Duplicate = 3,
    TitleTooLong = 4,
    PassportFull = 5,
    NotStampIssuer = 6,
    AlreadyRevoked = 7,
}

#[contractevent]
pub struct StampMinted {
    #[topic]
    pub id: u64,
    #[topic]
    pub owner: Address,
    pub kind: u32,
    pub ref_id: u64,
    pub issuer: Address,
}

#[contractevent]
pub struct StampRevoked {
    #[topic]
    pub id: u64,
    #[topic]
    pub owner: Address,
    pub issuer: Address,
}

pub const KIND_FINISHER: u32 = 1;
pub const KIND_ATTENDANCE: u32 = 2;
pub const KIND_ORGANIZER: u32 = 3;
/// Longest title, in bytes.
pub const MAX_TITLE: u32 = 64;
/// Most stamps one owner can hold.
pub const MAX_PER_OWNER: u32 = 200;

/// About one day of ledgers (5 s each).
const DAY: u32 = 17_280;

#[contract]
pub struct Stamps;

#[contractimpl]
impl Stamps {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Next, &1u64);
    }

    pub fn add_issuer(env: Env, issuer: Address) {
        Self::admin(&env).require_auth();
        let key = Key::Issuer(issuer);
        env.storage().persistent().set(&key, &true);
        bump(&env, &key);
    }

    pub fn remove_issuer(env: Env, issuer: Address) {
        Self::admin(&env).require_auth();
        env.storage().persistent().remove(&Key::Issuer(issuer));
    }

    pub fn is_issuer(env: Env, issuer: Address) -> bool {
        env.storage().persistent().has(&Key::Issuer(issuer))
    }

    /// Mints a stamp to `to`. The issuer signs and must be registered. Returns the new stamp's id.
    pub fn mint(env: Env, issuer: Address, to: Address, kind: u32, ref_id: u64, title: String, date: u64) -> Result<u64, Error> {
        issuer.require_auth();
        let ikey = Key::Issuer(issuer.clone());
        if !env.storage().persistent().has(&ikey) {
            return Err(Error::NotIssuer);
        }
        bump(&env, &ikey);
        if title.len() > MAX_TITLE {
            return Err(Error::TitleTooLong);
        }
        let held = Key::Held(to.clone(), kind, ref_id);
        if env.storage().persistent().has(&held) {
            return Err(Error::Duplicate);
        }
        let okey = Key::Owned(to.clone());
        let mut owned: Vec<u64> = env.storage().persistent().get(&okey).unwrap_or(Vec::new(&env));
        if owned.len() >= MAX_PER_OWNER {
            return Err(Error::PassportFull);
        }
        let id: u64 = env.storage().instance().get(&Key::Next).unwrap_or(1);
        env.storage().instance().set(&Key::Next, &(id + 1));
        env.storage().instance().extend_ttl(env.storage().max_ttl().saturating_sub(DAY), env.storage().max_ttl());

        let stamp = Stamp { id, owner: to.clone(), kind, ref_id, title, date, issuer: issuer.clone(), revoked: false };
        let skey = Key::Stamp(id);
        env.storage().persistent().set(&skey, &stamp);
        bump(&env, &skey);
        owned.push_back(id);
        env.storage().persistent().set(&okey, &owned);
        bump(&env, &okey);
        env.storage().persistent().set(&held, &id);
        bump(&env, &held);
        StampMinted { id, owner: to, kind, ref_id, issuer }.publish(&env);
        Ok(id)
    }

    pub fn get(env: Env, id: u64) -> Result<Stamp, Error> {
        let key = Key::Stamp(id);
        let stamp = env.storage().persistent().get(&key).ok_or(Error::NotFound)?;
        bump(&env, &key);
        Ok(stamp)
    }

    /// Ids of the stamps `owner` holds, oldest first (revoked ones included).
    pub fn stamps_of(env: Env, owner: Address) -> Vec<u64> {
        let key = Key::Owned(owner);
        match env.storage().persistent().get(&key) {
            Some(owned) => {
                bump(&env, &key);
                owned
            }
            None => Vec::new(&env),
        }
    }

    /// Stamps minted so far.
    pub fn count(env: Env) -> u64 {
        env.storage().instance().get::<_, u64>(&Key::Next).unwrap_or(1) - 1
    }

    /// The issuer that minted stamp `id` (and only it) marks it revoked. The record stays.
    pub fn revoke(env: Env, issuer: Address, id: u64) -> Result<(), Error> {
        issuer.require_auth();
        let skey = Key::Stamp(id);
        let mut stamp: Stamp = env.storage().persistent().get(&skey).ok_or(Error::NotFound)?;
        if stamp.issuer != issuer {
            return Err(Error::NotStampIssuer);
        }
        if stamp.revoked {
            return Err(Error::AlreadyRevoked);
        }
        stamp.revoked = true;
        env.storage().persistent().set(&skey, &stamp);
        bump(&env, &skey);
        env.storage().persistent().remove(&Key::Held(stamp.owner.clone(), stamp.kind, stamp.ref_id));
        StampRevoked { id, owner: stamp.owner, issuer }.publish(&env);
        Ok(())
    }

    fn admin(env: &Env) -> Address {
        env.storage().instance().get(&Key::Admin).unwrap()
    }
}

/// Keeps a persistent entry alive for as long as the network allows, topped up whenever it drops a day below that.
fn bump(env: &Env, key: &Key) {
    let max = env.storage().max_ttl();
    env.storage().persistent().extend_ttl(key, max.saturating_sub(DAY), max);
}

mod test;
