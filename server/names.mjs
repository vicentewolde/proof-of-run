// Names: "vicente" instead of GDVX…NJZ6. A small directory of Proof of Run names, plus Stellar federation (SEP-2).
//
//   GET  /api/names/<G…>             → { address, name, source, federation }   or 404
//                                      source "runorpay" (claimed here) or "agentpey" (vicente*agentpey.com, cached)
//   GET  /api/names?addresses=G1,G2  → { G1: { name, source, federation }, … } (only the ones with a name; ≤ 60)
//   GET  /api/names/resolve?q=…      → { address, name, source } or 404. q is a Proof of Run name ("vicente"), a
//                                      federation address ("vicente*agentpey.com": stellar.toml → FEDERATION_SERVER →
//                                      ?q=…&type=name) or a G… address (echoed back, with its name if any)
//   GET  /api/names/challenge?address=G…  → { xdr, expires }: a SEP-10 style challenge to sign in the wallet
//   POST /api/names  { address, name, xdr }  → { address, name }: claim or change your name (xdr = the signed challenge)
//   GET  /.well-known/stellar.toml, GET /federation?q=name*<host>&type=name|id   (SEP-1 / SEP-2 for our own names)
//
// The challenge: a testnet transaction whose source is the judge account with sequence number 0 (so it can never be
// submitted: the first valid sequence is 1), one manageData op "<host> auth" = 48 random bytes with source = the
// address, 5-minute time bounds, signed by the server. POST checks the server's signature (it issued it), the time
// bounds (fresh), the nonce (used once) and a signature by the address's own key (the wallet owns it). Works for
// Varial and for the passkey wallet (web/src/wallet.js sign()). Names: a–z 0–9 . _ -, 3 to 20 characters, unique,
// one per address; changing it frees the old one. Stored in DATA_DIR/names.json.
//
// server.mjs: const names = nameRoutes({ dataDir, publicUrl, Bad, serverKey }); Object.assign(api, names.api);
// and names.route(req, res, url) before the other prefix routes.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Account, Keypair, Networks, Operation, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";

export const NETWORK = Networks.TESTNET;
export const CHALLENGE_TTL = 300; // seconds
const RESERVED = new Set(["admin", "root", "runorpay", "run-or-pay", "run.or.pay", "judge", "juez", "witness", "testigo", "support", "soporte", "api", "www", "null", "undefined", "stellar", "federation"]);
const isG = (a) => typeof a === "string" && StrKey.isValidEd25519PublicKey(a);

/** A valid name, normalized (trimmed, lowercase), or throws with a message for the user. */
export function checkName(raw) {
  const n = String(raw ?? "").trim().toLowerCase();
  if (n.length < 3 || n.length > 20) throw new Error("the name must have 3 to 20 characters");
  if (!/^[a-z0-9._-]+$/.test(n)) throw new Error("the name may only have a-z, 0-9, dot, underscore and hyphen");
  if (!/^[a-z0-9]/.test(n) || !/[a-z0-9]$/.test(n)) throw new Error("the name must start and end with a letter or a digit");
  if (/^g[a-z2-7]{55}$/.test(n) || RESERVED.has(n)) throw new Error("that name is reserved");
  return n;
}

/** The challenge transaction (base64 XDR) for `address`, signed by `serverKp`. */
export function makeChallenge({ address, serverKp, home, now = Math.floor(Date.now() / 1000), nonce = randomBytes(48).toString("base64") }) {
  if (!isG(address)) throw new Error("address must be a Stellar account (G...)");
  const tx = new TransactionBuilder(new Account(serverKp.publicKey(), "-1"), { fee: "100", networkPassphrase: NETWORK, timebounds: { minTime: now, maxTime: now + CHALLENGE_TTL } })
    .addOperation(Operation.manageData({ name: `${home} auth`.slice(0, 64), value: nonce, source: address }))
    .build();
  tx.sign(serverKp);
  return { xdr: tx.toXDR(), nonce, expires: now + CHALLENGE_TTL };
}

/**
 * Checks a signed challenge: issued by `serverPub` for `address` (`home` auth op), sequence 0, still within its time
 * bounds, and signed by `address`'s key. Returns the nonce (so the caller can refuse a replay) or throws.
 */
export function verifyChallenge({ xdr, address, serverPub, home, now = Math.floor(Date.now() / 1000) }) {
  let tx;
  try { tx = TransactionBuilder.fromXDR(xdr, NETWORK); } catch { throw new Error("the signed challenge is not a valid transaction"); }
  if (tx.innerTransaction) throw new Error("not a challenge transaction");
  if (tx.source !== serverPub) throw new Error("this challenge was not issued by this server");
  if (tx.sequence !== "0") throw new Error("a challenge must have sequence number 0");
  if (tx.operations.length !== 1) throw new Error("a challenge has exactly one operation");
  const op = tx.operations[0];
  if (op.type !== "manageData" || op.source !== address || op.name !== `${home} auth`.slice(0, 64) || !op.value) throw new Error("this challenge is for another account or site");
  const tb = tx.timeBounds;
  if (!tb || now < Number(tb.minTime) - 60 || now > Number(tb.maxTime)) throw new Error("the challenge expired: ask for a new one");
  if (Number(tb.maxTime) - Number(tb.minTime) > CHALLENGE_TTL) throw new Error("the challenge's time bounds are too wide");
  const hash = tx.hash();
  const signedBy = (pub) => {
    const kp = Keypair.fromPublicKey(pub);
    // the raw DecoratedSignature is hint (4 bytes) + length (4) + the 64-byte ed25519 signature
    return tx.signatures.some((s) => { try { const raw = s.toXDR(); return raw.length === 72 && kp.verify(hash, raw.subarray(8)); } catch { return false; } });
  };
  if (!signedBy(serverPub)) throw new Error("the challenge lost the server's signature");
  if (!signedBy(address)) throw new Error("the challenge is not signed by this account");
  return Buffer.from(op.value).toString("utf8");
}

/** FEDERATION_SERVER from a stellar.toml text, or null. */
export function federationServer(toml) {
  const m = /^\s*FEDERATION_SERVER\s*=\s*"([^"]+)"/m.exec(String(toml ?? ""));
  return m && /^https:\/\//.test(m[1]) ? m[1] : null;
}
/** "name*domain" split, or null when it is not a federation address with a plausible domain. */
export function splitFederation(q) {
  const i = String(q ?? "").lastIndexOf("*");
  if (i <= 0) return null;
  const name = q.slice(0, i), domain = q.slice(i + 1).toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) || name.length > 64 || /[*\s]/.test(name)) return null;
  return { name, domain };
}

/** The directory, the routes and the federation glue. `fetchFn` is injectable for tests. */
export function nameRoutes({ dataDir, publicUrl, Bad, serverKey, fetchFn = fetch, agentpey = "https://agentpey.com/federation", tomlExtra = () => "" }) {
  const FILE = join(dataDir, "names.json");
  const store = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { byAddress: {} };
  store.byAddress ??= {};
  const save = () => writeFileSync(FILE, JSON.stringify(store, null, 1));
  const byName = () => new Map(Object.entries(store.byAddress).map(([a, r]) => [r.name, a]));
  const host = new URL(publicUrl).hostname, home = host;
  const fail = (msg, status = 400) => Object.assign(new Bad(msg), { status });
  const used = new Map(); // nonce -> expiry: a signed challenge works once

  // ---------- remote federation, cached ----------
  const cache = new Map(); // key -> { at, p }
  const cached = (key, ttl, f) => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.p;
    if (cache.size > 2000) cache.clear();
    const p = f().catch(() => null);
    cache.set(key, { at: Date.now(), p });
    return p;
  };
  const getJson = async (url) => {
    const r = await fetchFn(url, { signal: AbortSignal.timeout(5000), headers: { Accept: "application/json" } });
    if (!r.ok) return null;
    return r.json();
  };
  /** SEP-2 forward lookup: "name*domain" → G…, or null. */
  const federate = (q) => cached(`n:${q.toLowerCase()}`, 10 * 60_000, async () => {
    const f = splitFederation(q);
    if (!f) return null;
    if (f.domain === host) { const a = byName().get(f.name.toLowerCase()); return a ? { address: a, name: q } : null; }
    const tr = await fetchFn(`https://${f.domain}/.well-known/stellar.toml`, { signal: AbortSignal.timeout(5000) });
    const server = tr.ok ? federationServer(await tr.text()) : null;
    if (!server) return null;
    const j = await getJson(`${server}?q=${encodeURIComponent(q)}&type=name`);
    return isG(j?.account_id) ? { address: j.account_id, name: j.stellar_address ?? q } : null;
  });
  /** AgentPey reverse lookup (its /federation supports type=id): G… → "vicente*agentpey.com", or null. */
  const agentpeyName = (address) => cached(`a:${address}`, 10 * 60_000, async () => {
    const j = await getJson(`${agentpey}?q=${address}&type=id`);
    return j?.account_id === address && typeof j.stellar_address === "string" ? j.stellar_address : null;
  });

  async function nameOf(address) {
    const mine = store.byAddress[address];
    if (mine) return { name: mine.name, source: "runorpay", federation: `${mine.name}*${host}` };
    const ap = await agentpeyName(address);
    return ap ? { name: ap, source: "agentpey", federation: ap } : null;
  }

  const api = {
    "GET /api/names": async (_b, q) => {
      const list = [...new Set(String(q.get("addresses") ?? "").split(",").filter(isG))].slice(0, 60);
      const rows = await Promise.all(list.map(async (a) => [a, await nameOf(a)]));
      return Object.fromEntries(rows.filter(([, n]) => n));
    },
    "GET /api/names/resolve": async (_b, q) => {
      const s = String(q.get("q") ?? "").trim();
      if (!s) throw fail("q required");
      if (isG(s)) return { address: s, ...((await nameOf(s)) ?? { name: null }) };
      if (s.includes("*")) {
        const r = await federate(s);
        if (!r) throw fail(`no Stellar account found for ${s}`, 404);
        return { address: r.address, name: r.name, source: "federation" };
      }
      const a = byName().get(s.toLowerCase().replace(/^@/, ""));
      if (!a) throw fail(`nobody is called ${s} on Proof of Run`, 404);
      return { address: a, name: store.byAddress[a].name, source: "runorpay" };
    },
    "GET /api/names/challenge": async (_b, q) => {
      const address = q.get("address");
      if (!isG(address)) throw fail("address must be a Stellar account (G...)");
      const { xdr, expires } = makeChallenge({ address, serverKp: serverKey(), home });
      return { xdr, expires, network: NETWORK };
    },
    "POST /api/names": async ({ address, name, xdr }) => {
      if (!isG(address)) throw fail("address must be a Stellar account (G...)");
      if (typeof xdr !== "string" || xdr.length > 4000) throw fail("xdr (the signed challenge) required");
      let n;
      try { n = checkName(name); } catch (e) { throw fail(e.message); }
      let nonce;
      try { nonce = verifyChallenge({ xdr, address, serverPub: serverKey().publicKey(), home }); } catch (e) { throw fail(e.message, 401); }
      const now = Date.now();
      for (const [k, exp] of used) if (exp < now) used.delete(k);
      if (used.has(nonce)) throw fail("this challenge was already used: ask for a new one", 401);
      used.set(nonce, now + CHALLENGE_TTL * 1000 + 60_000);
      const owner = byName().get(n);
      if (owner && owner !== address) throw fail(`${n} is taken`, 409);
      store.byAddress[address] = { name: n, at: new Date().toISOString() };
      save();
      return { address, name: n, federation: `${n}*${host}` };
    },
  };

  /** /api/names/<G…>, /.well-known/stellar.toml and /federation. Returns true when it answered. */
  function route(req, res, url) {
    if (req.method !== "GET") return false;
    const json = (status, o) => res.writeHead(status, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }).end(JSON.stringify(o));
    const m = /^\/api\/names\/(G[A-Z2-7]{55})\/?$/.exec(url.pathname);
    if (m) {
      if (!isG(m[1])) { json(400, { error: "not a Stellar account" }); return true; }
      nameOf(m[1]).then((n) => (n ? json(200, { address: m[1], ...n }) : json(404, { error: "no name" })), (e) => json(502, { error: e.message }));
      return true;
    }
    if (url.pathname === "/.well-known/stellar.toml") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Access-Control-Allow-Origin": "*" })
        .end(`# Proof of Run names: payment names on Stellar for this host (SEP-1, SEP-2). Testnet.\nNETWORK_PASSPHRASE="${NETWORK}"\nFEDERATION_SERVER="${publicUrl}/federation"\n\n[DOCUMENTATION]\nORG_NAME="Proof of Run"\nORG_URL="${publicUrl}"\n${tomlExtra()}`);
      return true;
    }
    if (url.pathname === "/federation") {
      const q = url.searchParams.get("q") ?? "", type = url.searchParams.get("type");
      if (type === "name") {
        const f = splitFederation(q);
        const a = f && f.domain === host ? byName().get(f.name.toLowerCase()) : null;
        a ? json(200, { stellar_address: `${store.byAddress[a].name}*${host}`, account_id: a }) : json(404, { detail: "not found" });
      } else if (type === "id") {
        const r = store.byAddress[q];
        r ? json(200, { stellar_address: `${r.name}*${host}`, account_id: q }) : json(404, { detail: "not found" });
      } else json(501, { detail: "only type=name and type=id are supported" });
      return true;
    }
    return false;
  }

  return { api, route, nameOf, federate };
}
