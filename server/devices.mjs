// Linked phones: "Abrir en mi teléfono". The runner's desktop wallet (Varial or a passkey) signs the usual SEP-10 style
// challenge once (server/owner.mjs session), asks for a one-time pairing code, and shows it as a QR code. The phone
// opens the link (or types the code into the installed app) and gets a device token bound to that one address.
//
//   POST /api/devices/pair    { token, address }      owner session → { code, expires }   (one use, 10 minutes)
//   POST /api/devices/claim   { code, label? }         → { token, address, id, expires }  (30 days; rate limited per IP)
//   GET  /api/devices/me      Authorization: Bearer <device token>  → { address, id, label, expires }
//   POST /api/devices/unlink  Authorization: Bearer <device token>  → { revoked: 1 }    (the phone signs itself out)
//   POST /api/devices/list    { token, address }      owner session → { devices: [{ id, label, created, expires, lastSeen }] }
//   POST /api/devices/revoke  { token, address, id? } owner session → { revoked: n }     (no id: every phone)
//
// What a device token can do: act as that runner in the app (read everything, connect Strava on the phone, prove runs).
// It never signs anything: stakes, bets, sponsoring, joining an event and opening challenges need the wallet. Proof
// submission needs no key at all (the registry checks the proof, and the server pays the fee), so a phone with a
// token proves like the desktop; a request that carries a token is held to its address (runAllowed()).
// Tokens (32 random bytes) and codes (12 random letters) are stored only as SHA-256 hashes (DATA_DIR/devices.json for
// tokens, memory for codes) and never logged. A revoked or expired token answers 401.
import { createHash, randomBytes, randomInt } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { StrKey } from "@stellar/stellar-sdk";

export const DEVICE_TTL = 30 * 86400; // seconds
export const PAIR_TTL = 10 * 60;
export const MAX_DEVICES = 5;          // per address; the oldest is revoked when a sixth is linked
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o, 1/l/i: a code may be typed by hand
const sha = (s) => createHash("sha256").update(String(s)).digest("hex");
const isG = (a) => typeof a === "string" && StrKey.isValidEd25519PublicKey(a);
export const normCode = (c) => String(c ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const cleanLabel = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f<>"&]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40) || "Phone";

/** The client's address for rate limits: the first X-Forwarded-For hop when a local proxy (Tailscale Funnel) forwards. */
export function clientIp(req) {
  const peer = req?.socket?.remoteAddress ?? "?";
  const fwd = String(req?.headers?.["x-forwarded-for"] ?? "").split(",")[0].trim();
  return fwd && /^(::1$|127\.|::ffff:127\.)/.test(peer) ? fwd : peer;
}
/** The device token of a request (Authorization: Bearer …), or null. */
export const bearer = (req) => /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(String(req?.headers?.authorization ?? ""))?.[1] ?? null;

/** A fixed-window counter: hit(key) → true while under `max` per `windowS` seconds. */
export function limiter(max, windowS, now) {
  const m = new Map();
  return (key) => {
    const t = now();
    if (m.size > 5000) for (const [k, v] of m) if (v.reset <= t) m.delete(k);
    const e = m.get(key);
    if (!e || e.reset <= t) { m.set(key, { n: 1, reset: t + windowS }); return true; }
    e.n++;
    return e.n <= max;
  };
}

/** @param {{ dataDir?: string, Bad: typeof Error, owners: { check(token: string, address: string): boolean }, now?: () => number }} o */
export function deviceRoutes({ dataDir, Bad, owners, now = () => Math.floor(Date.now() / 1000) }) {
  const FILE = dataDir ? join(dataDir, "devices.json") : null;
  const store = FILE && existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { devices: {} };
  store.devices ??= {};
  const PENDING = dataDir ? join(dataDir, "devices-pending.json") : null; // { sha(code): { address, expires } }
  const save = () => { if (FILE) writeFileSync(FILE, JSON.stringify(store, null, 1), { mode: 0o600 }); };
  const pairs = new Map(); // sha(code) -> { address, expires }
  const fail = (msg, status = 400) => Object.assign(new Bad(msg), { status });
  const claimLimit = limiter(10, 600, now), meLimit = limiter(120, 60, now), pairLimit = limiter(10, 600, now);

  const live = (d) => Boolean(d && !d.revoked && d.expires > now());
  const byToken = (token) => {
    if (typeof token !== "string" || token.length < 20) return null;
    const h = sha(token);
    return Object.values(store.devices).find((d) => d.hash === h) ?? null;
  };
  const row = (d) => ({ id: d.id, label: d.label, created: d.created, expires: d.expires, lastSeen: d.lastSeen ?? null });

  /** The live device behind a token, or throws 401. Touches lastSeen at most once an hour. */
  function check(token) {
    const d = byToken(token);
    if (!live(d)) throw fail("this phone is no longer linked: open a new link from your computer", 401);
    if (!d.lastSeen || now() - d.lastSeen > 3600) { d.lastSeen = now(); save(); }
    return d;
  }
  /** For a route a linked phone may call: no token → as before; a token → it must be live and belong to `address`. */
  function runAllowed(req, address) {
    const token = bearer(req);
    if (!token) return true;
    const d = check(token);
    if (address && d.address !== address) throw fail("this phone is linked to another runner", 403);
    return true;
  }

  return {
    check, runAllowed,
    api: {
      "POST /api/devices/pair": async ({ token, address }, _q, req) => {
        if (!isG(address)) throw fail("address must be a Stellar account (G...)");
        owners.check(token, address);
        if (!pairLimit(`a:${address}`) || !pairLimit(`ip:${clientIp(req)}`)) throw fail("too many links in a few minutes: wait a little", 429);
        const t = now();
        for (const [k, p] of pairs) if (p.expires <= t || p.address === address) pairs.delete(k); // one live code per address
        const code = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
        pairs.set(sha(code), { address, expires: t + PAIR_TTL });
        return { code, expires: t + PAIR_TTL, ttl: DEVICE_TTL };
      },
      "POST /api/devices/claim": async ({ code, label }, _q, req) => {
        if (!claimLimit(clientIp(req))) throw fail("too many tries: wait 10 minutes", 429);
        const c = normCode(code);
        if (c.length !== 12) throw fail("the code has 12 letters and digits");
        const h = sha(c);
        let p = pairs.get(h);
        pairs.delete(h); // one use
        // a code made on the server itself (server/link-phone.mjs), for a runner whose wallet cannot sign in on the phone
        if (!p && PENDING) {
          const pend = existsSync(PENDING) ? JSON.parse(readFileSync(PENDING, "utf8")) : {};
          if (pend[h]) { p = pend[h]; delete pend[h]; writeFileSync(PENDING, JSON.stringify(pend), { mode: 0o600 }); }
        }
        if (!p || p.expires <= now()) throw fail("this link expired or was already used: make a new one on your computer", 401);
        const t = now();
        const mine = Object.values(store.devices).filter((d) => d.address === p.address && live(d)).sort((a, b) => a.created - b.created);
        for (const d of mine.slice(0, Math.max(0, mine.length - MAX_DEVICES + 1))) d.revoked = t;
        const token = randomBytes(32).toString("base64url");
        let id; do id = randomBytes(6).toString("hex"); while (store.devices[id]);
        store.devices[id] = { id, address: p.address, hash: sha(token), label: cleanLabel(label), created: t, expires: t + DEVICE_TTL, lastSeen: t };
        for (const [k, d] of Object.entries(store.devices)) if (d.expires < t - 30 * 86400 || (d.revoked && d.revoked < t - 30 * 86400)) delete store.devices[k];
        save();
        return { token, address: p.address, id, expires: t + DEVICE_TTL, ...(p.lab ? { lab: p.lab } : {}) };
      },
      "GET /api/devices/me": async (_b, _q, req) => {
        if (!meLimit(clientIp(req))) throw fail("too many requests", 429);
        const d = check(bearer(req));
        return { address: d.address, id: d.id, label: d.label, expires: d.expires };
      },
      "POST /api/devices/unlink": async (_b, _q, req) => {
        const d = byToken(bearer(req));
        if (d && !d.revoked) { d.revoked = now(); save(); }
        return { revoked: d ? 1 : 0 };
      },
      "POST /api/devices/list": async ({ token, address }) => {
        if (!isG(address)) throw fail("address must be a Stellar account (G...)");
        owners.check(token, address);
        return { devices: Object.values(store.devices).filter((d) => d.address === address && live(d)).sort((a, b) => b.created - a.created).map(row) };
      },
      "POST /api/devices/revoke": async ({ token, address, id }) => {
        if (!isG(address)) throw fail("address must be a Stellar account (G...)");
        owners.check(token, address);
        let n = 0;
        for (const d of Object.values(store.devices)) if (d.address === address && live(d) && (id == null || d.id === id)) { d.revoked = now(); n++; }
        if (n) save();
        return { revoked: n };
      },
    },
  };
}
