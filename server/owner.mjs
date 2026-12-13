// Owner sessions: "only the owner of this account can write here", for the passport's own tools (photo, Strava
// history, official results, run photos) and for race organizers. Same proof as names.mjs: the wallet signs a
// SEP-10 style challenge (GET /api/names/challenge?address=G…, a transaction that can never be submitted), and the
// server checks its own signature, the time bounds, the nonce (once) and the account's signature. Instead of one
// wallet prompt per write, a good signature buys a short session token (30 min) bound to that address.
//
//   POST /api/owner/session { address, xdr }  → { token, address, expires }
//
// Other modules call owners.check(token, address) → true or throws (401). The token is random (32 bytes), kept only
// in memory, so a server restart signs everyone out.
import { randomBytes } from "node:crypto";
import { StrKey } from "@stellar/stellar-sdk";
import { CHALLENGE_TTL, verifyChallenge } from "./names.mjs";

export const SESSION_TTL = 30 * 60; // seconds

/** @param {{ serverKey: () => import("@stellar/stellar-sdk").Keypair, publicUrl: string, Bad: typeof Error, now?: () => number }} o */
export function ownerSessions({ serverKey, publicUrl, Bad, now = () => Math.floor(Date.now() / 1000) }) {
  const home = new URL(publicUrl).hostname;
  const sessions = new Map(); // token -> { address, expires }
  const used = new Map();     // nonce -> expiry
  const fail = (msg, status = 400) => Object.assign(new Bad(msg), { status });
  const isG = (a) => typeof a === "string" && StrKey.isValidEd25519PublicKey(a);

  /** Checks a signed challenge for `address` (fresh, once). Returns the nonce or throws a 401. */
  function verify(address, xdr) {
    if (!isG(address)) throw fail("address must be a Stellar account (G...)");
    if (typeof xdr !== "string" || !xdr || xdr.length > 4000) throw fail("xdr (the signed challenge) required");
    let nonce;
    try { nonce = verifyChallenge({ xdr, address, serverPub: serverKey().publicKey(), home, now: now() }); }
    catch (e) { throw fail(e.message, 401); }
    const t = now();
    for (const [k, exp] of used) if (exp < t) used.delete(k);
    if (used.has(nonce)) throw fail("this challenge was already used: ask for a new one", 401);
    used.set(nonce, t + CHALLENGE_TTL + 60);
    return nonce;
  }

  function open(address, xdr) {
    verify(address, xdr);
    const t = now();
    for (const [k, s] of sessions) if (s.expires < t) sessions.delete(k);
    const token = randomBytes(32).toString("base64url");
    sessions.set(token, { address, expires: t + SESSION_TTL });
    return { token, address, expires: t + SESSION_TTL };
  }

  /** true when `token` is a live session of `address`; otherwise throws a 401. */
  function check(token, address) {
    const s = typeof token === "string" ? sessions.get(token) : null;
    if (!s || s.expires < now()) throw fail("sign in again with your wallet (the session expired)", 401);
    if (s.address !== address) throw fail("this session belongs to another account", 403);
    return true;
  }

  return {
    verify, open, check,
    api: { "POST /api/owner/session": async ({ address, xdr }) => open(address, xdr) },
  };
}
