// Official race results ("registros oficiales"): a runner links the organizer's official results page for a race, and
// Proof of Run keeps the evidence that the claimed time is real, so another race (or anyone) can check it.
//
//   POST /api/results { token, owner, race, date, distance_m, time, bib?, url, nameOnResults }  (owner session)
//        → fetches the URL (server/safe-fetch.mjs: SSRF guard, 8 s, 3 MB), keeps sha256 of the body and the fetch
//          time, and looks for the runner's name and the time close together (server/match.mjs). Status:
//            "auto"       verified automatically (both found, about one table row apart)
//            "pending"    link saved, not found: many results sites are JavaScript apps a plain fetch cannot read
//            "organizer"  confirmed by a known race organizer, signing with its wallet
//            "rejected"   an organizer said it is not right
//   POST /api/results/recheck { token, owner, id }   fetch and check again (once a minute)
//   POST /api/results/delete  { token, owner, id }   (what is already anchored on chain stays there)
//   GET  /api/results?owner=G…                       the runner's results, newest race first, and the organizers
//   GET  /api/results/review                         results an organizer may confirm (pending or auto), all runners
//   GET  /api/results/organizers                     the known organizers (DATA_DIR/organizers.json, admin-edited)
//   GET  /api/results/attest-challenge?organizer=G…&owner=G…&id=…&decision=confirm|reject
//        → { xdr }: a challenge (names.mjs) whose nonce names the decision, the result and its commitment, so the
//          organizer's signature is bound to exactly this result. POST /api/results/attest { organizer, owner, id,
//          decision, xdr } stores the signed XDR as the attestation.
//
// On chain, once a result is verified (auto or organizer): the judge anchors its commitment = sha256 of a canonical
// JSON of { race, date, distance, time, bib, url, sha256 of the page, fetch time, owner } with a memo-hash
// transaction (server/anchor.mjs), and mints a soulbound stamp of kind 5 ("official result") whose ref_id is the first
// 48 bits of that commitment and whose title is "<race> · <time>". An organizer attestation gets its own anchor
// (sha256 of commitment, organizer and the signed XDR). Stored in DATA_DIR/results.json.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { StrKey } from "@stellar/stellar-sdk";
import { checkUrl, safeFetch } from "./safe-fetch.mjs";
import { checkPage, fmtTime, looksLikeJsApp, pageText, parseTime } from "./match.mjs";
import { makeChallenge } from "./names.mjs";

export const RESULT_KIND = 5;
const MAX_PER_OWNER = 60;
const isG = (a) => typeof a === "string" && StrKey.isValidEd25519PublicKey(a);
const sha = (s) => createHash("sha256").update(s).digest("hex");

/** A demo organizer created on testnet for the hackathon (its key: `stellar keys show rop-organizador-demo`). */
export const SEED_ORGANIZERS = [
  { address: "GAET2J5UQ4CDJELMHMVRLTA3ZS53RSWVVNL6IUELLIC2QOTMDKA64C2V", name: "Productora Demo (testnet)", demo: true },
];

/** The canonical JSON a result's commitment hashes, and the hash. Keys in a fixed order, no spaces. */
export function commitment(r) {
  const o = { v: 1, kind: "runorpay-official-result", owner: r.owner, race: r.race, date: r.date, distance_m: r.distance_m, time: r.time, bib: r.bib ?? null, url: r.url, page_sha256: r.fetch?.sha256 ?? null, fetched_at: r.fetch?.at ?? null };
  const json = JSON.stringify(o);
  return { json, hash: sha(json) };
}
/** The attestation's own hash: commitment + organizer + the signed XDR. */
export const attestHash = (commit, organizer, xdr) => sha(`${commit}:${organizer}:${sha(xdr)}`);
/** The challenge nonce for an attestation (≤ 64 bytes: a manageData value). */
export const attestNonce = (decision, id, commit, rand = randomBytes(6).toString("hex")) => `${decision === "confirm" ? "ok" : "no"}:${id}:${commit.slice(0, 32)}:${rand}`;

/** Validates what the runner typed. Returns the clean fields or throws with a message for the user. */
export function checkResultInput(b, now = Date.now()) {
  const race = String(b.race ?? "").replace(/\s+/g, " ").trim();
  if (race.length < 3 || race.length > 80) throw new Error("race name: 3 to 80 characters");
  const date = String(b.date ?? "");
  const d = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T12:00:00Z`) : NaN;
  if (!Number.isFinite(d) || d < Date.parse("1980-01-01") || d > now + 2 * 86400_000) throw new Error("date: a past day, YYYY-MM-DD");
  const distance_m = Math.round(Number(b.distance_m));
  if (!(distance_m >= 400 && distance_m <= 400_000)) throw new Error("distance: between 0.4 and 400 km");
  const sec = parseTime(b.time);
  if (!sec) throw new Error("official time: h:mm:ss (for example 3:15:22)");
  const bib = b.bib == null || b.bib === "" ? null : String(b.bib).trim();
  if (bib != null && !/^[A-Za-z0-9-]{1,12}$/.test(bib)) throw new Error("bib: up to 12 letters or digits");
  const nameOnResults = String(b.nameOnResults ?? "").replace(/\s+/g, " ").trim();
  if (nameOnResults.length < 3 || nameOnResults.length > 80) throw new Error("your name as it shows in the results: 3 to 80 characters");
  let url;
  try { url = checkUrl(b.url).toString(); } catch (e) { throw new Error(`results link: ${e.message}`); }
  return { race, date, distance_m, time: fmtTime(sec), time_s: sec, bib, nameOnResults, url };
}

/**
 * @param {object} o
 * @param {string} o.dataDir
 * @param {string} o.publicUrl
 * @param {typeof Error} o.Bad
 * @param {() => any} o.serverKey                 the judge keypair (signs the challenges)
 * @param {{ check: Function, verify: Function }} o.owners  server/owner.mjs
 * @param {boolean} [o.chain]                     anchor and mint (off in tests and on NO_JUDGE servers)
 */
export function resultRoutes({ dataDir, publicUrl, Bad, serverKey, owners, chain = false, fetchPage = safeFetch, anchor, mint, log = console.log }) {
  const FILE = join(dataDir, "results.json"), ORGS = join(dataDir, "organizers.json");
  const store = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { results: {} };
  store.results ??= {};
  const save = () => writeFileSync(FILE, JSON.stringify(store, null, 1));
  const fail = (msg, status = 400) => Object.assign(new Bad(msg), { status });
  const home = new URL(publicUrl).hostname;

  // organizers: a JSON file the server admin edits by hand; created with the demo organizer the first time
  let orgCache = { at: 0, list: SEED_ORGANIZERS };
  function organizers() {
    try {
      if (!existsSync(ORGS)) writeFileSync(ORGS, JSON.stringify({ about: "Known race organizers who can confirm official results. Edit by hand: [{ address, name, url? }].", organizers: SEED_ORGANIZERS }, null, 1));
      const m = statSync(ORGS).mtimeMs;
      if (m !== orgCache.at) {
        const list = (JSON.parse(readFileSync(ORGS, "utf8")).organizers ?? []).filter((o) => isG(o?.address)).map((o) => ({ address: o.address, name: String(o.name ?? "").slice(0, 60) || "Organizer", url: typeof o.url === "string" ? o.url.slice(0, 200) : null, demo: Boolean(o.demo) }));
        orgCache = { at: m, list };
      }
    } catch (e) { log("organizers.json", e.message); }
    return orgCache.list;
  }
  const organizer = (a) => organizers().find((o) => o.address === a) ?? null;

  const mine = (owner) => Object.values(store.results).filter((r) => r.owner === owner);
  const get = (owner, id) => { const r = store.results[id]; if (!r || r.owner !== owner) throw fail("no such result", 404); return r; };
  const pub = (r) => {
    const { json, hash } = commitment(r);
    return { ...r, commitment: hash, commitmentJson: json };
  };

  /** Fetch the page and check it; sets r.fetch, r.check and the status (unless an organizer already decided). */
  async function inspect(r) {
    let f = null, check = null, reason = null;
    try {
      f = await fetchPage(r.url);
      const text = pageText(f.body, f.contentType);
      const js = looksLikeJsApp(f.body.toString("utf8"), text);
      check = { ...checkPage(text, { name: r.nameOnResults, time: r.time_s }), jsApp: js, textLength: text.length };
      delete check.nameAt; delete check.timeAt;
      if (f.status < 200 || f.status >= 300) reason = `http-${f.status}`;
      else if (!check.verified) reason = js && !check.nameFound ? "js-app" : check.nameFound && check.timeFound ? "apart" : "not-found";
    } catch (e) { reason = "fetch-failed"; check = { error: String(e.message).slice(0, 160) }; }
    r.fetch = f ? { at: f.fetchedAt, status: f.status, sha256: f.sha256, bytes: f.body.length, truncated: f.truncated, contentType: f.contentType, finalUrl: f.finalUrl } : { at: Math.floor(Date.now() / 1000), status: null, sha256: null, bytes: 0 };
    r.check = { ...check, reason };
    if (r.status !== "organizer" && r.status !== "rejected") r.status = !reason && check?.verified ? "auto" : "pending";
    if (r.status === "auto" && !r.verifiedAt) r.verifiedAt = Math.floor(Date.now() / 1000);
  }

  // ---------- on chain: anchor + stamp, one at a time ----------
  let settling = false;
  async function settle() {
    if (!chain || settling || !anchor) return;
    settling = true;
    try {
      for (const r of Object.values(store.results)) {
        if (!["auto", "organizer"].includes(r.status)) continue;
        if (r.chainTry && Date.now() - r.chainTry < 60_000) continue;
        try {
          const { hash } = commitment(r);
          if (!r.anchor || r.anchor.commitment !== hash) {
            r.chainTry = Date.now();
            const a = await anchor(hash);
            r.anchor = { tx: a.tx, commitment: hash, at: Math.floor(Date.now() / 1000) };
            save(); log("result anchored", r.id, a.tx);
          }
          if (!r.stamp && mint) {
            r.chainTry = Date.now();
            const s = await mint({ to: r.owner, kind: RESULT_KIND, refId: parseInt(hash.slice(0, 12), 16), title: `${r.race} · ${r.time}`, date: Math.floor(Date.parse(`${r.date}T12:00:00Z`) / 1000) });
            if (!s.pending) { r.stamp = { id: s.id ?? null, tx: s.tx ?? null }; save(); log("result stamp", r.id, s.id); }
          }
          if (r.attest?.decision === "confirm" && !r.attest.anchor) {
            r.chainTry = Date.now();
            const h = attestHash(hash, r.attest.organizer, r.attest.xdr);
            const a = await anchor(h);
            r.attest.anchor = { tx: a.tx, hash: h, at: Math.floor(Date.now() / 1000) };
            save(); log("attestation anchored", r.id, a.tx);
          }
          delete r.chainError;
        } catch (e) { r.chainError = String(e.message).slice(0, 200); save(); log("result chain", r.id, e.message); }
      }
    } finally { settling = false; }
  }
  const soon = () => setTimeout(() => settle().catch(() => {}), 500);

  const api = {
    "GET /api/results": async (_b, q) => {
      const owner = q.get("owner");
      if (!isG(owner)) throw fail("owner must be a Stellar account (G...)");
      return { owner, results: mine(owner).sort((a, b) => b.date.localeCompare(a.date)).map(pub), organizers: organizers() };
    },
    "GET /api/results/organizers": async () => ({ organizers: organizers() }),
    "GET /api/results/review": async () => ({
      results: Object.values(store.results).filter((r) => r.status === "pending" || r.status === "auto").sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map(pub),
      organizers: organizers(),
    }),
    "POST /api/results": async (b) => {
      if (!isG(b.owner)) throw fail("owner must be a Stellar account (G...)");
      owners.check(b.token, b.owner);
      let x;
      try { x = checkResultInput(b); } catch (e) { throw fail(e.message); }
      if (mine(b.owner).length >= MAX_PER_OWNER) throw fail(`at most ${MAX_PER_OWNER} results per account`);
      let id;
      do id = randomBytes(5).toString("hex"); while (store.results[id]);
      const r = { id, owner: b.owner, ...x, createdAt: Math.floor(Date.now() / 1000), status: "pending" };
      await inspect(r);
      store.results[id] = r;
      save();
      if (r.status === "auto") soon();
      return pub(r);
    },
    "POST /api/results/recheck": async ({ token, owner, id }) => {
      owners.check(token, owner);
      const r = get(owner, id);
      if (r.fetch?.at && Date.now() / 1000 - r.fetch.at < 60) throw fail("checked less than a minute ago: wait a little", 429);
      if (r.anchor) throw fail("this result is already anchored on Stellar: add it again to check a new page");
      await inspect(r);
      save();
      if (r.status === "auto") soon();
      return pub(r);
    },
    "POST /api/results/delete": async ({ token, owner, id }) => {
      owners.check(token, owner);
      get(owner, id);
      delete store.results[id];
      save();
      return { ok: true, id };
    },
    "GET /api/results/attest-challenge": async (_b, q) => {
      const org = q.get("organizer"), owner = q.get("owner"), id = q.get("id"), decision = q.get("decision");
      if (!organizer(org)) throw fail("this account is not a known race organizer", 403);
      if (!["confirm", "reject"].includes(decision)) throw fail("decision must be confirm or reject");
      const r = get(owner, id);
      const { xdr, expires } = makeChallenge({ address: org, serverKp: serverKey(), home, nonce: attestNonce(decision, r.id, commitment(r).hash) });
      return { xdr, expires };
    },
    "POST /api/results/attest": async ({ organizer: org, owner, id, decision, xdr }) => {
      const o = organizer(org);
      if (!o) throw fail("this account is not a known race organizer", 403);
      if (!["confirm", "reject"].includes(decision)) throw fail("decision must be confirm or reject");
      const r = get(owner, id);
      const nonce = owners.verify(org, xdr);
      const want = attestNonce(decision, r.id, commitment(r).hash, ""); // "ok:<id>:<commitment…>:" + random
      if (!nonce.startsWith(want)) throw fail("this signature is for another result or decision (or the result changed): sign again", 401);
      r.attest = { organizer: org, name: o.name, decision, at: Math.floor(Date.now() / 1000), xdr };
      r.status = decision === "confirm" ? "organizer" : "rejected";
      if (decision === "confirm") r.verifiedAt ??= r.attest.at;
      save();
      if (decision === "confirm") soon();
      return pub(r);
    },
  };

  return { api, settle, organizers, list: mine };
}
