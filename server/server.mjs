// Proof of Run server: serves the web app and the proving files, keeps the Trustless Work API key off the browser,
// pays the fees for run proofs, and runs the judge every 30 s. It never holds the runner's funds or keys: every
// escrow transaction it prepares is signed in the runner's (or the witness's) wallet.
//
//   PORT=8787 node server/server.mjs        (NO_JUDGE=1 for a test server that never touches escrows)
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { StrKey } from "@stellar/stellar-sdk";
import { call, challengeEscrow, getEscrow, parseTerms, USDC } from "../escrow/tw.mjs";
import { decide, judge, judgeKey } from "../escrow/judge.mjs";
import { chainId, explain, readChallenge, readSpans, REGISTRIES, REGISTRY, registryOf, send, submitTx } from "../web/src/registry.js";
import { currentRegistry } from "../web/src/contracts.js";
import { passport } from "./passport.mjs";
import { mintStamp, stampsContract } from "./stamps.mjs";
import { checkinSoon, eventById, eventFor, eventRoutes, serveEventPage } from "./events.mjs";
import { ogRoute } from "./og.mjs";
import { sponsorRoutes } from "./sponsors.mjs";
import { duelRoutes } from "./duels.mjs";
import { backerRoutes } from "./backers.mjs";
import { coachRoutes } from "./coach-ai.mjs";
import { chatRoutes, sessionReviewer } from "./coach-chat.mjs";
import { aiBudget } from "./ai-budget.mjs";
import { labRoutes } from "./coach-lab.mjs";
import { bountyFor, bountyRoutes, runProblem, sawRun } from "./bounties.mjs";
import { clubRoutes } from "./clubs.mjs";
import { rankingRoutes } from "./ranking.mjs";
import { startTelegram } from "./telegram.mjs";
import { agentRoutes } from "./agent.mjs";
import { ceremonyRoutes } from "./ceremony.mjs";
import { nameRoutes } from "./names.mjs";
import { runnerRoutes } from "./runner.mjs";
import { ticketRoutes } from "./tickets.mjs";
import { bearer, deviceRoutes } from "./devices.mjs";
import { withJudgeKey } from "./judge-lock.mjs";
import { challengeTag, checkGoal, goalLabel, SPORTS } from "../web/src/goals.js";

const ROOT = new URL("..", import.meta.url).pathname;
const PORT = Number(process.env.PORT ?? 8787);
/** NO_JUDGE=1: a test server that never acts on real escrows (no judge interval, no warm-up timers). */
const NO_JUDGE = /^(1|true|yes)$/i.test(process.env.NO_JUDGE ?? "");
const DATA = process.env.DATA_DIR ?? join(ROOT, "server/data");
const DB = join(DATA, "challenges.json");
const WITNESS = process.env.DEFAULT_WITNESS ?? "GDVXJMSQ4LUWLYM2QK3LXDUVOWGOBGHTHZIOHHZQSPTUYE2R634ANJZ6";
/** Testnet stand-ins: in production these are real organizations' addresses. The "demo" ones are fictional causes
 *  (testnet accounts made with friendbot, with a USDC trustline) so the sponsor panel reads like the real thing. */
const CAUSES = [
  { id: "zapatillas", name: "Zapatillas para Todos (demo)", address: "GAJACAZRZBLKSFRMRIXZBWY7MCNFFE4DH7ULIZJCPHX7ATTT2OYPARMT", demo: true,
    about: { es: "Compra zapatillas de running para niños y niñas de escuelas públicas que entrenan atletismo.", en: "Buys running shoes for kids at public schools who train in athletics." } },
  { id: "bosque", name: "Bosque Nativo por Km (demo)", address: "GD4EJE2EEIIWMZLWSSN4F4FEUPQR5X3LH3XPDGKTNHQOWNSOFI6ICG5X", demo: true,
    about: { es: "Planta árboles nativos en cerros quemados: cada km corrido ayuda a pagar plantas y riego.", en: "Plants native trees on burned hillsides: every km run helps pay for saplings and watering." } },
  { id: "comedor", name: "Olla Común del Barrio (demo)", address: "GCT5RWTIGIHLHYYDDXF4LRFAGKKB6MUKTNVG33KPO2POQKPYI4KQFA35", demo: true,
    about: { es: "Cocina almuerzos para vecinos mayores y familias del barrio, de lunes a viernes.", en: "Cooks lunches for elderly neighbours and families in the neighbourhood, Monday to Friday." } },
  { id: "test-cause", name: "Test cause (testnet)", address: "GAZFQ4BME2CYYCIRCPW543RNQSUPZ5SCEEQEAPLWALTQHHHUOKF7WDY4",
    about: { es: "Una cuenta de prueba: lo que recibe no va a ninguna organización.", en: "A test account: what it gets goes to no organization." } },
];
const MAX_STAKE = 1000;
/** Strava sign-in (optional): the server only swaps the OAuth code, because that needs the client secret. The app then
 *  reads activities from Strava in the browser, so routes never reach this server. */
const env = Object.fromEntries((existsSync(join(ROOT, ".env")) ? readFileSync(join(ROOT, ".env"), "utf8") : "").split("\n").map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]));
for (const [k, v] of Object.entries(env)) if (/^(STAMPS_CONTRACT|PUBLIC_URL)$/.test(k)) process.env[k] ??= v; // non-secret settings from .env
const STRAVA = { id: process.env.STRAVA_CLIENT_ID ?? env.STRAVA_CLIENT_ID, secret: process.env.STRAVA_CLIENT_SECRET ?? env.STRAVA_CLIENT_SECRET };
const PUBLIC_URL = process.env.PUBLIC_URL ?? env.PUBLIC_URL ?? "https://dell-t3600.taila131c0.ts.net:10000";
/** LENIENT (on unless LENIENT=0 in the environment or .env): looser rules for the first users. New events default to the
 *  whole day, a new challenge's window opens at 00:00 of the day it is created (a run from earlier that day counts),
 *  and the prove dialog explains clipped runs in friendlier words. The app reads it from /api/config; contracts and the
 *  circuit do not change (the registry accepts any t_start, and the escrow carries the same terms). */
const LENIENT = !/^(0|false|no|off)$/i.test(String(process.env.LENIENT ?? env.LENIENT ?? "1").trim());
const oauthStates = new Map(); // state -> expiry, against forged callbacks
const oauthHand = new Map(); // state -> { h, app, o }: the page's one-time hand-off id (see /api/strava/handoff)
const handoffs = new Map(); // h -> { payload, until }: a Strava token waiting for the page that asked, 10 minutes, read once
const ORIGINS = new Set([PUBLIC_URL, "https://proofofrun.verning.cl", "https://dell-t3600.taila131c0.ts.net", "https://dell-t3600.taila131c0.ts.net:10000", "http://localhost:8787"]);
const oauthBack = new Map(); // state -> "/p/G…" when the sign-in started on a passport
async function stravaToken(params) {
  const r = await fetch("https://www.strava.com/oauth/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_id: STRAVA.id, client_secret: STRAVA.secret, ...params }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Bad(j.message ?? "Strava refused the sign-in");
  return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at, athlete: j.athlete ? { id: j.athlete.id, name: j.athlete.firstname } : undefined };
}

mkdirSync(DATA, { recursive: true });
const db = existsSync(DB) ? JSON.parse(readFileSync(DB, "utf8")) : { challenges: {} };
const save = () => writeFileSync(DB, JSON.stringify(db, null, 1));

const STATIC = [
  // registry v1 (circuits/run.circom), for the challenges opened before the switch
  ["/zk/run.wasm", join(ROOT, "circuits/build/run_js/run.wasm")],
  ["/zk/run.zkey", join(ROOT, "circuits/build/run.zkey")],
  ["/zk/vkey.json", join(ROOT, "circuits/build/vkey.json")],
  ["/zk/snarkjs.min.js", join(ROOT, "circuits/node_modules/snarkjs/build/snarkjs.min.js")],
];
// every v2 registry (circuits/run_v2.circom): /zk/<key>/run.wasm, /zk/<key>/run.zkey (that registry's own proving key,
// web/src/contracts.js) and /zk/<key>/vkey.json. The browser asks for the key as run.zkey?v=<sha256 prefix>, so a
// phone never proves with a cached key that another registry's verifying key would refuse.
const ZK = {};
for (const r of REGISTRIES.filter((x) => x.circuit === 2)) {
  const files = { wasm: join(ROOT, "circuits/build_v2/run_v2_js/run_v2.wasm"), zkey: join(ROOT, "circuits/build_v2", r.zkey), vkey: join(ROOT, "circuits/build_v2", r.vkey) };
  STATIC.push([`/zk/${r.key}/run.wasm`, files.wasm], [`/zk/${r.key}/run.zkey`, files.zkey], [`/zk/${r.key}/vkey.json`, files.vkey]);
  let sha = null, bytes = null;
  if (existsSync(files.zkey)) { sha = createHash("sha256").update(readFileSync(files.zkey)).digest("hex"); bytes = statSync(files.zkey).size; }
  else console.error(`registry ${r.key}: proving key ${files.zkey} is missing, its challenges cannot be proven in the browser`);
  ZK[r.key] = { wasm: `/zk/${r.key}/run.wasm`, zkey: `/zk/${r.key}/run.zkey?v=${sha?.slice(0, 16) ?? "missing"}`, sha256: sha, bytes };
}
const V1_ZKEY = join(ROOT, "circuits/build/run.zkey");
const zkFor = (r) => (r.circuit === 2 ? ZK[r.key] : { wasm: "/zk/run.wasm", zkey: "/zk/run.zkey", bytes: existsSync(V1_ZKEY) ? statSync(V1_ZKEY).size : null });
/** The registries for the browser: contract, circuit, id range and prover files. */
const registriesInfo = () => REGISTRIES.map((r) => ({ key: r.key, contract: r.contract, circuit: r.circuit, base: r.base, current: r.key === currentRegistry().key, zk: zkFor(r) }));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".gpx": "application/gpx+xml", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon", ".woff2": "font/woff2" };

class Bad extends Error {}
const need = (ok, msg) => { if (!ok) throw new Bad(msg); };
const isG = (a) => typeof a === "string" && StrKey.isValidEd25519PublicKey(a);
const isC = (a) => typeof a === "string" && StrKey.isValidContract(a);

async function body(req) {
  let s = "";
  for await (const chunk of req) { s += chunk; if (s.length > 200_000) throw new Bad("body too large"); }
  try { return JSON.parse(s || "{}"); } catch { throw new Bad("invalid JSON"); }
}

/** The state of one stored challenge, for the app: chain, escrow, and what the judge thinks. */
// view() reads the chain and the escrow (~0.3 s each): keep each result briefly, and read many at once.
const viewCache = new Map(); // id -> { at, p }
function view(id, maxAge = 4_000) {
  const hit = viewCache.get(String(id));
  if (hit && Date.now() - hit.at < maxAge) return hit.p;
  const p = viewFresh(id);
  viewCache.set(String(id), { at: Date.now(), p });
  p.then((v) => lastView.set(String(id), { at: Date.now(), v }), () => viewCache.delete(String(id)));
  return p;
}
// The escrow read (Trustless Work) takes ~1.7 s per challenge, so a list of 12 took ~4 s. Lists answer with the last
// good view (the judge refreshes every one each 30 s) and refresh it in the background; anything that changes a
// challenge through this server forgets it, so the runner never sees an old state right after acting.
const lastView = new Map(); // id -> { at, v }
function viewQuick(id) {
  const hit = lastView.get(String(id));
  if (!hit || Date.now() - hit.at > 90_000) return view(id);
  if (Date.now() - hit.at > 4_000) view(id).catch(() => {});
  return Promise.resolve(hit.v);
}
const forgetView = (id) => { if (id == null) { lastView.clear(); viewCache.clear(); } else { lastView.delete(String(id)); viewCache.delete(String(id)); } };
async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
async function viewFresh(id) {
  const meta = db.challenges[id];
  const c = await readChallenge(id, judgeKey().publicKey());
  // an event challenge ("event:<id>") has no stake and no Trustless Work escrow: its judge is the event check-in.
  // A club-pool event challenge has the runner's own escrow, which the pool settlement (server/pool.mjs) settles.
  const event = eventFor(c.escrow, c.runner);
  const bounty = bountyFor(c.escrow, c.runner); // a brand bounty challenge ("bounty:<id>"): paid from the brand's escrow
  const e = (event && !event.pool) || bounty ? null : await getEscrow(c.escrow).catch(() => null);
  const d = bounty ? { action: "none", why: "bounty challenge: the brand's escrow pays the finishers" } : event ? { action: "none", why: event.pool ? "club pool: settled with the event" : "event challenge: no escrow" } : decide(c, e, judgeKey().publicKey());
  return { id: Number(id), ...c, amount: e?.amount ?? null, balance: e?.balance ?? null, flags: e?.flags ?? {}, witness: e?.roles?.disputeResolver ?? null, destination: meta?.destination ?? null, sport: meta?.sport ?? "run", goal: meta?.goal ?? null, judge: d, event, ...(bounty ? { bounty } : {}) };
}

let recent = null;
const api = {
  "GET /api/config": async () => ({
    registry: REGISTRY, registries: registriesInfo(), judge: judgeKey().publicKey(), witness: WITNESS, causes: CAUSES, usdc: { code: "USDC", issuer: USDC.getIssuer() }, maxStake: MAX_STAKE, strava: Boolean(STRAVA.id && STRAVA.secret),
    lenient: LENIENT, publicUrl: PUBLIC_URL, coachOwner: envNow("COACH_OWNER"),
  }),

  /** Step 1: the escrow for a new challenge, unsigned (the runner signs; it stakes nothing yet). */
  "POST /api/escrow": async (b) => {
    const { runner, terms, amount, witness, destination, sport, goal } = b;
    need(isG(runner), "runner must be a Stellar account (G...)");
    need(isG(witness ?? WITNESS), "witness must be a Stellar account");
    need(terms && [terms.goal_m, terms.t_start, terms.t_end, terms.vmax10].every(Number.isInteger), "terms incomplete");
    need(terms.goal_m >= 1000 && terms.goal_m <= 1_000_000 && terms.t_end > terms.t_start && terms.vmax10 > 0 && terms.vmax10 <= 255, "terms out of range");
    // short windows are fine (a time trial, an early-bird slot), but not under 10 minutes
    need(terms.t_end - terms.t_start >= 600, "the challenge window must be at least 10 minutes");
    // optional average heart-rate floor per run (registry v2 only; 0 or absent = off)
    need(terms.min_hr == null || (Number.isInteger(terms.min_hr) && terms.min_hr >= 0 && terms.min_hr <= 220), "min_hr must be between 0 and 220 bpm");
    need(!terms.min_hr || currentRegistry().circuit === 2, "this registry has no heart-rate floor");
    need(sport == null || SPORTS[sport], "sport must be run, walk or bike");
    need(Number(amount) > 0 && Number(amount) <= MAX_STAKE, `stake must be between 0 and ${MAX_STAKE} USDC`);
    need(destination && isG(destination.address) && ["cause", "pool"].includes(destination.kind), "choose where the stake goes if you fail");
    const label = destination.kind === "cause" ? CAUSES.find((x) => x.address === destination.address)?.name ?? "a cause" : "the club pool";
    let what; // the escrow's title names the goal: "Time trial · 5 km in 25:00", "Bike"
    try { what = challengeTag({ goal_m: terms.goal_m, sport, goal: checkGoal(goal, terms) }, "en") || undefined; } catch (e) { throw new Bad(e.message); }
    const payload = challengeEscrow({ terms, amount: Number(amount), runner, judge: judgeKey().publicKey(), witness: witness ?? WITNESS, ifFailed: `${label} (${destination.address})`, what });
    const r = await call("POST", "/deployer/single-release", payload);
    return { unsignedTransaction: r.unsignedTransaction };
  },

  /** Step 2: fund it (the runner signs the transfer of the stake). */
  "POST /api/escrow/fund": async ({ contractId, runner, amount }) => {
    need(isC(contractId) && isG(runner), "contractId and runner required");
    const e = await getEscrow(contractId);
    need(e && e.roles?.receiver === runner, "not this runner's escrow");
    need(Number(amount) === Number(e.amount), "fund the exact stake");
    return { unsignedTransaction: (await call("POST", "/escrow/single-release/fund-escrow", { contractId, signer: runner, amount: Number(amount) })).unsignedTransaction };
  },

  /** Any signed Trustless Work transaction goes back through Trustless Work. */
  "POST /api/tw/send": async ({ signedXdr }) => {
    need(typeof signedXdr === "string" && signedXdr.length < 100_000, "signedXdr required");
    const r = await call("POST", "/helper/send-transaction", { signedXdr });
    forgetView(); // a funding, release or dispute just changed some escrow
    return r;
  },

  /** Step 4 (after the runner signs `open` in the registry): remember it so the judge watches it. */
  "POST /api/challenges": async ({ id, destination, sport, goal }) => {
    need(Number.isInteger(id) && id > 0, "challenge id required");
    const c = await readChallenge(id, judgeKey().publicKey());
    const e = await getEscrow(c.escrow);
    need(e && e.roles?.receiver === c.runner, "the challenge's escrow does not pay its runner");
    const t = parseTerms(e.engagementId);
    need(t && t.goal_m === c.goal_m && t.t_start === c.t_start && t.t_end === c.t_end && t.vmax10 === c.vmax10 && (t.min_hr ?? 0) === (c.min_hr ?? 0), "the challenge does not match its escrow's terms");
    need(destination && isG(destination.address), "destination required");
    // optional: the sport (labels and the Strava filter) and the goal type, checked against the on-chain window
    need(sport == null || SPORTS[sport], "sport must be run, walk or bike");
    let g = null;
    try { g = checkGoal(goal, c); } catch (err) { throw new Bad(err.message); }
    db.challenges[id] = { escrow: c.escrow, runner: c.runner, destination, ...(sport && sport !== "run" ? { sport } : {}), ...(g ? { goal: g } : {}), at: new Date().toISOString() };
    save();
    recent = null;
    return view(id);
  },

  "GET /api/challenges": async (_b, q) => {
    const who = q.get("address");
    const ids = Object.keys(db.challenges);
    const out = await mapLimit(ids.sort((a, b) => b - a).slice(0, 30), 8, (id) => viewQuick(id).catch((e) => ({ id: Number(id), error: e.message })));
    return out.filter((x) => !who || x.runner === who || x.witness === who);
  },

  /** The public board for visitors without a wallet: totals and the latest challenges, cached for a minute. */
  "GET /api/recent": async () => {
    if (recent && Date.now() - recent.at < 60_000) return recent.out;
    const rows = [];
    for (const id of Object.keys(db.challenges).sort((a, b) => b - a).slice(0, 12)) {
      const v = await view(id).catch(() => null);
      if (v) rows.push({ id: v.id, runner: v.runner, sport: v.sport, goal: v.goal, goal_m: v.goal_m, proven_m: v.proven_m, runs: v.runs, t_end: v.t_end, met: v.met, amount: v.amount, flags: v.flags, escrow: v.escrow, event: v.event ? { id: v.event.id, name: v.event.name } : null, bounty: v.bounty ?? null });
    }
    const out = {
      stats: { challenges: rows.length, proven_m: rows.reduce((a, r) => a + r.proven_m, 0), staked: rows.reduce((a, r) => a + Number(r.amount ?? 0), 0), runs: rows.reduce((a, r) => a + r.runs, 0) },
      rows: rows.slice(0, 6),
    };
    recent = { at: Date.now(), out };
    return out;
  },

  /** A fresh Strava access token from a refresh token the browser keeps. */
  "POST /api/strava/refresh": async ({ refresh_token }) => {
    need(STRAVA.id && STRAVA.secret, "Strava is not set up on this server");
    need(typeof refresh_token === "string" && refresh_token.length < 200, "refresh_token required");
    return stravaToken({ grant_type: "refresh_token", refresh_token });
  },

  "GET /api/challenge": async (_b, q) => view(Number(q.get("id"))),
  /** The time spans [start_min, end_min) of the runs counted for a v2 challenge, so the app can warn about an overlap
   *  before proving ([] for v1, which does not keep them). */
  "GET /api/spans": async (_b, q) => { const id = Number(q.get("id")); need(Number.isInteger(id) && id > 0, "id required"); return readSpans(id, judgeKey().publicKey()); },

  /** A run proof: the server pays the fee and submits it (the registry checks the proof, not the sender). */
  "POST /api/runs": async ({ id, public: pub, proof }, _q, req) => {
    need(Number.isInteger(id) && pub && proof, "id, public and proof required");
    // a linked phone (device token) proves only for its own runner; without a token nothing changes
    if (bearer(req)) devices.runAllowed(req, (await readChallenge(id, judgeKey().publicKey())).runner);
    need(/^[0-9a-f]{64}$/.test(pub.commit) && Number.isInteger(pub.meters) && ["a", "b", "c"].every((k) => /^[0-9a-f]+$/.test(proof[k] ?? "")), "malformed proof");
    // v2 proofs carry the run's span in unix minutes; the registry refuses one that overlaps a counted run
    if (registryOf(id).circuit === 2) need(Number.isInteger(pub.startMin) && Number.isInteger(pub.endMin) && pub.endMin > pub.startMin, "malformed proof: the run's span is missing");
    // the circuit's `challenge` input is the id on chain (app id minus its registry's base, web/src/contracts.js)
    need(pub.challenge === chainId(id), "this proof was made for another challenge");
    const single = runProblem(id, pub.meters); // a "single run" bounty: a shorter run would only add up
    need(!single, single);
    const kp = judgeKey();
    // one judge-account transaction at a time (stamp mints sign with the same key: server/judge-lock.mjs)
    const r = await withJudgeKey(async () => {
      const tx = await submitTx(kp.publicKey(), id, pub, proof);
      tx.sign(kp);
      return send(tx.toXDR());
    });
    forgetView(id);
    judgeSoon(id);
    sawRun(id, r.value, pub.meters); // the order brand bounties pay in, and each run's metres ("single run")
    recent = null;
    pass.forget(String(r.value?.runner ?? db.challenges[id]?.runner ?? "")); // the passport (km, stamps) changed
    return { hash: r.hash, challenge: r.value };
  },

  /** The witness settles a failed challenge: to the destination stored for it, with the escrow's whole balance. */
  "POST /api/escrow/resolve": async ({ id, witness }) => {
    const meta = db.challenges[id];
    need(meta, "unknown challenge");
    const e = await getEscrow(meta.escrow);
    need(e?.roles?.disputeResolver === witness, "only this challenge's witness can resolve it");
    need(e.flags?.disputed && !e.flags?.resolved, "the challenge is not in dispute");
    const r = await call("POST", "/escrow/single-release/resolve-dispute", { contractId: meta.escrow, disputeResolver: witness, distributions: [{ address: meta.destination.address, amount: Number(e.balance) }] });
    return { unsignedTransaction: r.unsignedTransaction };
  },
};

// names: "vicente" instead of GDVX…, claimed with a signed challenge; SEP-2 federation both ways (server/names.mjs)
const names = nameRoutes({ dataDir: DATA, publicUrl: PUBLIC_URL, Bad, serverKey: judgeKey, tomlExtra: () => tix.toml() });
Object.assign(api, names.api);
// the runner passport (/p/<G...> and /api/passport): see passport.mjs
const pass = passport({ db, view, source: () => judgeKey().publicKey(), dataDir: DATA, root: ROOT, publicUrl: PUBLIC_URL, Bad });
Object.assign(api, pass.api);
// the runner profile on the passport: photo, run photos, Strava history, official results (server/runner.mjs)
const runner = runnerRoutes({ dataDir: DATA, publicUrl: PUBLIC_URL, Bad, serverKey: judgeKey, db, view, chain: !NO_JUDGE || /^(1|true|yes)$/i.test(process.env.ANCHOR ?? "") });
Object.assign(api, runner.api);
// linked phones ("Abrir en mi teléfono"): a device token for one runner, made from a desktop owner session (server/devices.mjs)
const devices = deviceRoutes({ dataDir: DATA, Bad, owners: runner.owners });
Object.assign(api, devices.api);
// events: create, join, check in (server/events.mjs); an event challenge is listed with the runner's challenges
Object.assign(api, eventRoutes({
  dataDir: DATA, need, isG, noJudge: NO_JUDGE, owners: runner.owners,
  track: (id, meta) => { db.challenges[id] = { ...meta, at: new Date().toISOString() }; save(); recent = null; },
}));
// sponsors per km: pledges to a cause on a challenge, settled by the judge (server/sponsors.mjs)
const spon = sponsorRoutes({
  dataDir: DATA, need, isG, isC, causes: CAUSES, noJudge: NO_JUDGE,
  causeOf: (id) => (db.challenges[id]?.destination?.kind === "cause" ? db.challenges[id].destination.address : null),
});
Object.assign(api, spon.api);
// 1-to-1 duels: invite link, both stakes settled by the judge (server/duels.mjs); duel challenges are listed as usual
const duel = duelRoutes({
  dataDir: DATA, need, isG, isC, causes: CAUSES, noJudge: NO_JUDGE,
  track: (id, meta) => { db.challenges[id] = { ...meta, at: new Date().toISOString() }; save(); recent = null; },
});
Object.assign(api, duel.api);
// back a runner: YES/NO bets between friends on a challenge, one escrow per bet, settled by the judge (server/backers.mjs)
const bets = backerRoutes({ dataDir: DATA, need, isG, isC, noJudge: NO_JUDGE, known: (id) => Boolean(db.challenges[id] && !db.challenges[id].event) });
Object.assign(api, bets.api);
// AI coach: a day-by-day plan from Claude, from aggregated numbers only (server/coach-ai.mjs)
// what the AI costs the owner, and where it stops for everyone else (server/ai-budget.mjs); caps in USD from .env
const envUsd = (k, d) => { const v = Number(process.env[k] || env[k]); return Number.isFinite(v) && v >= 0 ? v : d; };
const aiSpend = aiBudget({ file: join(DATA, "ai-usage.json"), monthlyUsd: envUsd("AI_MONTHLY_USD", 10), personUsd: envUsd("AI_PERSON_MONTHLY_USD", 2), publicDailyUsd: envUsd("AI_PUBLIC_DAILY_USD", 0.5),
  isOwner: (w) => !!w && w === (process.env.COACH_OWNER || env.COACH_OWNER) });
Object.assign(api, coachRoutes({ Bad, key: () => process.env.ANTHROPIC_API_KEY || env.ANTHROPIC_API_KEY, budget: aiSpend }));
// training lab: each runner's marathon coach on his own Garmin data, never Strava (server/coach-lab.mjs).
// The .env is re-read on each use so a new GARMIN_PERSONAL_API_KEY works without a restart.
const envNow = (k) => process.env[k] || (readFileSync(join(ROOT, ".env"), "utf8").match(new RegExp(`^\\s*${k}\\s*=\\s*(.*?)\\s*$`, "m"))?.[1] ?? null);
const lab = labRoutes({ dataDir: DATA, Bad, owners: runner.owners, owner: () => envNow("COACH_OWNER"), key: () => envNow("GARMIN_PERSONAL_API_KEY"), review: sessionReviewer({ key: () => envNow("ANTHROPIC_API_KEY"), budget: aiSpend }), maxAthletes: Number(envNow("LAB_MAX_ATHLETES")) || 20 });
for (const k of Object.keys(lab)) if (k.includes(" /api/")) api[k] = lab[k];
// each runner's passport and Home read his own Garmin runs (the watch's own record) instead of a Strava import
runner.history.setLive((a) => lab.historyRows(a));
const labChat = chatRoutes({ dataDir: DATA, Bad, allow: lab.allow, isOwner: lab.isOwner, daily: Number(envNow("LAB_CHAT_DAILY")) || 30, key: () => envNow("ANTHROPIC_API_KEY"), budget: aiSpend });
for (const k of Object.keys(labChat)) api[k] = labChat[k];
// every lab adapts by itself: a short Garmin sync every 3 hours (and once 1 min after start), one runner after another
const labAuto = async () => { for (const { address, lab: L } of lab.athletes()) await L.auto().catch((e) => console.error("lab auto-sync", address.slice(0, 6), e.message)); };
setTimeout(labAuto, 60_000).unref?.(); setInterval(labAuto, 3 * 3600_000).unref?.();
// …and looks for new runs every 15 minutes (one small Garmin call each): a run shows up, is scored and reviewed
const labPeek = async () => { for (const { address, lab: L } of lab.athletes()) if (L.hasProfile()) await L.peek().catch((e) => console.error("lab peek", address.slice(0, 6), e.message)); };
setInterval(labPeek, 15 * 60_000).unref?.();
// …and texts each runner with a linked Telegram the day's session at 6:30 his local time, right after a fresh sync, once a day
// Every 10 minutes, per runner, in his own time zone:
//   from 6:30, the morning message, once his watch has today's wellness (resting HR, Body Battery) or at 9:00 anyway;
//   after it, a red recovery that showed up later gets its own alert (once a day);
//   7:00-22:30, "how did it feel?" with buttons after each finished session (once per session).
const labMorning = async () => {
  if (typeof tgBot?.sendTo !== "function") return;
  for (const { address, lab: L } of lab.athletes()) {
    if (!L.hasProfile()) continue;
    const { day, hm } = L.localNow(); // where he is (his phone's zone, or his watch's at the last run)
    const mark = join(L.dir, "morning.json");
    let last = {}; try { last = JSON.parse(readFileSync(mark, "utf8")); } catch { /* first time */ }
    if (hm >= "06:30") {
      await L.wellnessNow().catch((e) => console.error("lab wellness", e.message));
      if (last.day !== day && L.morningReady()) {
        writeFileSync(mark, JSON.stringify({ day, rec: L.recoveryStatus() }));
        await L.auto().catch((e) => console.error("lab morning sync", e.message));
        const text = L.morning();
        if (text) await tgBot.sendTo(address, text).catch((e) => console.error("lab morning send", e.message));
        last.day = day;
      } else if (last.day === day) {
        const alert = L.recoveryAlert(last.rec);
        if (alert) await tgBot.sendTo(address, alert).catch((e) => console.error("lab recovery alert", e.message));
      }
    }
    // the 10-second check before the run, right after the morning message (once, on a day with a run to do)
    if (last.day === day && hm <= "20:00") {
      const chk = L.checkAsk();
      if (chk) { L.markAsked("check", chk.date); await tgBot.sendTo(address, chk.text, chk.buttons).catch((e) => console.error("lab check ask", e.message)); }
    }
    if (hm >= "07:00" && hm <= "22:30") {
      const ask = L.feelAsk();
      if (ask) { L.markAsked("feel", ask.date); await tgBot.sendTo(address, ask.text, ask.buttons).catch((e) => console.error("lab feel ask", e.message)); }
    }
  }
};
setInterval(() => labMorning().catch((e) => console.error("lab morning", e.message)), 10 * 60_000).unref?.();
// brand bounties (server/bounties.mjs) and the public ranking (server/ranking.mjs)
const bnty = bountyRoutes({
  dataDir: DATA, need, isG, isC, noJudge: NO_JUDGE,
  track: (id, meta) => { db.challenges[id] = { ...meta, at: new Date().toISOString() }; save(); recent = null; },
});
Object.assign(api, bnty.api);
const rank = rankingRoutes({ db, view, need });
Object.assign(api, rank.api);
// running clubs: a coach and their runners, this week's goals for each (server/clubs.mjs)
Object.assign(api, clubRoutes({ dataDir: DATA, need, isG, all: rank.all }));
// "Agregar a mi wallet": a challenge or event as a ticket asset in the runner's wallet (server/tickets.mjs)
const tix = ticketRoutes({ dataDir: DATA, need, isG, db, view, publicUrl: PUBLIC_URL, homeDomain: process.env.TICKET_HOME_DOMAIN ?? env.TICKET_HOME_DOMAIN });
Object.assign(api, tix.api);
// Telegram bot @RunOrPayChileBot: wallet ↔ chat link, commands, notifications (server/telegram.mjs)
const tgBot = startTelegram({ api, db, view, env, dataDir: DATA, publicUrl: PUBLIC_URL, need, isG, noJudge: NO_JUDGE });
// "how did it feel?" buttons after a session (labMorning above) land in that runner's lab
// "Delete all my data" also unlinks his Telegram and signs out his linked phones (the lab route deletes the folder)
{
  const forget = api["POST /api/lab/forget"], revoke = api["POST /api/devices/revoke"];
  if (forget) api["POST /api/lab/forget"] = async (b, q, req) => {
    const out = await forget(b, q, req);
    try { tgBot?.unlink?.(b.address); } catch (e) { console.error("forget telegram", e.message); }
    try { if (revoke) await revoke({ token: b.token, address: b.address }, q, req); } catch (e) { console.error("forget devices", e.message); }
    return out;
  };
}
if (tgBot?.hooks) tgBot.hooks.onFeel = (address, date, n) => lab.athletes().find((x) => x.address === address)?.lab.setFeel(date, n) ?? null;
// …and so does the check before a run (legs, mood, pain): the plan reads it and answers what to do today
if (tgBot?.hooks) tgBot.hooks.onCheck = (address, date, key, v) => lab.athletes().find((x) => x.address === address)?.lab.setCheck(date, key, v) ?? null;
// AI agents (AgentPey, MCP clients): manifest at /.well-known/run-or-pay.json and /api/agent, MCP at /api/mcp;
// read-only tools plus prepare_sponsor, which returns an unsigned transaction (server/agent.mjs)
const agent = agentRoutes({ api, publicUrl: PUBLIC_URL, registry: REGISTRY, registries: REGISTRIES, usdcIssuer: USDC.getIssuer(), judge: () => judgeKey().publicKey(), stamps: stampsContract, Bad, explain });
// the open trusted-setup ceremony for the v2 proving key: /ceremonia and /api/ceremony* (server/ceremony.mjs)
const cer = ceremonyRoutes({ dataDir: DATA, root: ROOT, admin: () => process.env.CEREMONY_ADMIN || env.CEREMONY_ADMIN });

// the judge: every 30 s, and right after a run lands
const busy = new Set();
async function judgeOne(id) {
  if (busy.has(id)) return;
  busy.add(id);
  try { await judge(id, (...a) => console.log(new Date().toISOString(), ...a)); } catch (e) { console.error("judge", id, e.message); } finally { busy.delete(id); forgetView(id); }
}
const judgeSoon = (id) => { if (NO_JUDGE) return; if (db.challenges[id]?.event) return checkinSoon(id); setTimeout(() => judgeOne(id), 3000); };
async function judgeAll() {
  for (const id of Object.keys(db.challenges)) {
    const v = await view(id).catch(() => null);
    if (v && ["release", "dispute"].includes(v.judge.action)) await judgeOne(id);
    if (v && v.met && !db.challenges[id].event && !db.challenges[id].bounty && !db.challenges[id].stamp) await finisherStamp(id, v);
  }
  await spon.settleAll().catch((e) => console.error("sponsors", e.message));
  await duel.settleAll().catch((e) => console.error("duels", e.message));
  await bets.settleAll().catch((e) => console.error("bets", e.message));
  await bnty.settleAll().catch((e) => console.error("bounties", e.message));
}
/** A finisher stamp (kind 1) in the runner's passport once a challenge is met. */
async function finisherStamp(id, v) {
  try {
    const r = await mintStamp({ to: v.runner, kind: 1, refId: Number(id), title: `${goalLabel(v, "en") ?? `${(v.goal_m / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} km`}${v.sport && v.sport !== "run" ? ` ${v.sport}` : ""} finisher · Proof of Run #${id}`, date: Math.floor(Date.now() / 1000) });
    if (r.pending) return;
    db.challenges[id].stamp = { id: r.id, tx: r.tx ?? null };
    save();
    console.log(new Date().toISOString(), "finisher stamp", id, r.id);
  } catch (e) { console.error("finisher stamp", id, e.message); }
}
if (!NO_JUDGE) {
  setInterval(judgeAll, 30_000);
  // keep the public board warm so the landing page loads it at once
  setInterval(() => api["GET /api/recent"]().catch(() => {}), 50_000);
  setTimeout(() => api["GET /api/recent"]().catch(() => {}), 2_000);
  setTimeout(() => mapLimit(Object.keys(db.challenges), 8, (id) => view(id).catch(() => {})), 1_000); // warm the lists
}

// ---------- the public page of one challenge: /c/<id> ----------
// web/dist/share.html (a second Vite entry) with Open Graph tags filled in here, so a link pasted in WhatsApp or
// Telegram previews the goal and the progress. Challenge lookups for this route are cached 30 s per id.
const shareCache = new Map(); // id -> { at, p: Promise<view | null> }
function shareView(id) {
  const hit = shareCache.get(id);
  if (hit && Date.now() - hit.at < 30_000) return hit.p;
  if (shareCache.size > 500) for (const [k, v] of shareCache) if (Date.now() - v.at >= 30_000) shareCache.delete(k);
  const p = view(id).catch(() => null);
  shareCache.set(id, { at: Date.now(), p });
  return p;
}
const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const kmText = (m) => (m / 1000).toLocaleString("en", { maximumFractionDigits: 1 });
function shareMeta(id, v) {
  let title = `Proof of Run · challenge #${id}`, desc = "Stake USDC on your running goal. Prove each run with a zero-knowledge proof on Stellar.";
  if (v) {
    const by = new Date(v.t_end * 1000).toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric" }).replace(",", "");
    // "Time trial · 5 km in 25:00", "Bike · Early bird · tomorrow 05:00–07:30", or "50 km by Sun Dec 20 · Bike"
    const tag = challengeTag(v, "en"), goalText = goalLabel(v, "en") ? tag : `${kmText(v.goal_m)} km by ${by}${tag ? ` · ${tag}` : ""}`;
    title = `${goalText} · ${Number(v.amount ?? 0).toLocaleString("en", { maximumFractionDigits: 2 })} USDC at stake`;
    const runs = `${v.runs} run${v.runs === 1 ? "" : "s"}`, nowS = Date.now() / 1000, days = Math.floor((v.t_end - nowS) / 86400);
    if (v.met || v.flags?.released) {
      title = `Goal met · ${goalText} · ${Number(v.amount ?? 0).toLocaleString("en", { maximumFractionDigits: 2 })} USDC won back`;
      desc = `${kmText(v.proven_m)} km proven in ${runs}. Verified on Stellar with a zero-knowledge proof; the route was never revealed.`;
    } else if (nowS > v.t_end || v.flags?.disputed || v.flags?.resolved) {
      desc = `${kmText(v.proven_m)} of ${kmText(v.goal_m)} km proven in ${runs}. The deadline passed: the stake goes to ${v.destination?.kind === "pool" ? "the club pool" : "a cause"}.`;
    } else {
      desc = `${kmText(v.proven_m)} of ${kmText(v.goal_m)} km proven in ${runs} · ${days >= 1 ? `${days} day${days === 1 ? "" : "s"} left` : "last day"}. Every run is proven with zero knowledge on Stellar.`;
    }
  }
  const prop = [["og:type", "website"], ["og:site_name", "Proof of Run"], ["og:title", title], ["og:description", desc], ["og:url", `${PUBLIC_URL}/c/${id}`]];
  const name = [["description", desc], ["twitter:card", "summary"], ["twitter:title", title], ["twitter:description", desc]];
  const tags = prop.map(([k, c]) => `<meta property="${k}" content="${escHtml(c)}">`).concat(name.map(([k, c]) => `<meta name="${k}" content="${escHtml(c)}">`));
  return { title, tags: tags.join("\n  ") };
}
async function servePage(res, id) {
  const file = join(ROOT, "web/dist/share.html");
  if (!existsSync(file)) return res.writeHead(404).end("share page not built (cd web && npx vite build)");
  const v = await shareView(id);
  const { title, tags } = shareMeta(id, v);
  // the page draws this cached challenge at once, then keeps it fresh from /api/challenge
  const boot = JSON.stringify({ id, registry: registryOf(id).contract, causes: CAUSES, challenge: v }).replace(/</g, "\\u003c");
  const html = readFileSync(file, "utf8")
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escHtml(title)}</title>`)
    .replace(/<meta (?:property="og:[^"]*"|name="(?:description|twitter:[^"]*)") content="[^"]*">\s*/g, "")
    .replace("</head>", () => `  ${tags}\n  <script id="boot" type="application/json">${boot}</script>\n</head>`);
  res.writeHead(v ? 200 : 404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=30" }).end(html);
}

const DIST_ASSETS = join(ROOT, "web/dist/assets/"), OLD_ASSETS = join(ROOT, "web/.assets-old/"), SW = join(ROOT, "web/dist/sw.js");
function serveFile(res, file) {
  if (!existsSync(file) || !statSync(file).isFile()) return false;
  // Vite's hashed files never change; the service worker (web/public/sw.js) is always revalidated and may control "/"
  const cache = file.startsWith(DIST_ASSETS) || file.startsWith(OLD_ASSETS) ? "public, max-age=31536000, immutable" : file.endsWith(".zkey") || file.endsWith(".wasm") ? "public, max-age=86400" : "no-cache";
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Content-Length": statSync(file).size, "Cache-Control": cache, ...(file === SW ? { "Service-Worker-Allowed": "/" } : {}) });
  createReadStream(file).pipe(res);
  return true;
}

const TRACE = /^\/api\/(lab|owner)\//; // the training lab and owner sign-ins: path and status only, never bodies
createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/api/strava/login" && STRAVA.id) {
    const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const back = url.searchParams.get("back") ?? "";
    oauthStates.set(state, Date.now() + 10 * 60_000);
    if (/^\/p\/G[A-Z2-7]{55}$/.test(back)) oauthBack.set(state, back); // the passport's Strava import comes back to it
    // the app's hand-off: a one-time id from the page, so the token reaches it even when Strava sends the runner back to
    // another window (the iPhone's home-screen app opens Strava in a browser sheet) or to the other address of this server
    const h = url.searchParams.get("h") ?? "", o = url.searchParams.get("o") ?? "";
    if (/^[a-z0-9]{16,64}$/.test(h)) oauthHand.set(state, { h, app: url.searchParams.get("app") === "1", o: ORIGINS.has(o) ? o : "" });
    const q = new URLSearchParams({ client_id: STRAVA.id, redirect_uri: `${PUBLIC_URL}/api/strava/callback`, response_type: "code", approval_prompt: "auto", scope: "activity:read_all", state });
    return res.writeHead(302, { Location: `https://www.strava.com/oauth/authorize?${q}` }).end();
  }
  if (url.pathname === "/api/strava/handoff") {
    const h = url.searchParams.get("h") ?? "", x = handoffs.get(h);
    if (x && x.until < Date.now()) handoffs.delete(h);
    if (!x || x.until < Date.now()) return res.writeHead(204, { "Cache-Control": "no-store" }).end();
    handoffs.delete(h);
    return res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(x.payload));
  }
  if (url.pathname === "/api/strava/callback" && STRAVA.id) {
    const state = url.searchParams.get("state"), ok = oauthStates.get(state) > Date.now(), back = JSON.stringify(oauthBack.get(state) ?? "/");
    const hand = oauthHand.get(state);
    oauthStates.delete(state); oauthBack.delete(state); oauthHand.delete(state);
    let payload = { error: "Strava sign-in was cancelled or expired. Try again." };
    if (ok && url.searchParams.get("code") && (url.searchParams.get("scope") ?? "").includes("activity:read")) {
      try { payload = await stravaToken({ grant_type: "authorization_code", code: url.searchParams.get("code") }); } catch (e) { payload = { error: e.message }; }
    } else if (ok && url.searchParams.get("code")) payload = { error: "Proof of Run needs permission to read your activities. Tick it on Strava's page." };
    const js = JSON.stringify(payload).replace(/</g, "\\u003c");
    if (hand) {
      handoffs.set(hand.h, { payload, until: Date.now() + 10 * 60_000 });
      const good = !payload.error, title = good ? "Strava connected" : "Strava not connected";
      if (hand.app || !hand.o) return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
        .end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Proof of Run</title><style>body{margin:0;min-height:100vh;display:grid;place-content:center;gap:14px;text-align:center;background:#050810;color:#f0f4f8;font:17px/1.45 system-ui,sans-serif;padding:24px}b{font-size:1.6rem;color:${good ? "#39ff14" : "#ff5d6c"}}span{color:#8892a6}</style><b>${good ? "✓ " : ""}${title}</b><span>${good ? "Close this window (✕ at the top) to go back to Proof of Run.<br>Cierra esta ventana (✕ arriba) para volver a Proof of Run." : String(payload.error).replace(/[<&]/g, "")}</span>`);
      return res.writeHead(302, { Location: `${hand.o}${JSON.parse(back)}${JSON.parse(back).includes("?") ? "&" : "?"}strava=${hand.h}`, "Cache-Control": "no-store" }).end();
    }
    return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
      .end(`<!doctype html><meta charset="utf-8"><title>Proof of Run</title><script>try{localStorage.setItem("rop-strava",JSON.stringify(${js}))}catch(e){}location.replace(${back})</script>`);
  }
  const page = req.method === "GET" && /^\/c\/(\d{1,12})\/?$/.exec(url.pathname);
  if (page) return servePage(res, Number(page[1])).catch((e) => { console.error("share", e.message); if (!res.headersSent) res.writeHead(500).end("error"); });
  if (names.route(req, res, url)) return;
  if (runner.route(req, res, url)) return;
  if (pass.route(req, res, url)) return;
  if (agent.route(req, res, url)) return;
  if (cer.route(req, res, url)) return;
  // the page for companies, insurers, municipalities and clubs (web/orgs.html)
  if (req.method === "GET" && /^\/(empresas|orgs)\/?$/.test(url.pathname) && serveFile(res, join(ROOT, "web/dist/orgs.html"))) return;
  // what the app keeps, who sees it, and how to delete it (web/privacy.html)
  if (req.method === "GET" && /^\/privacidad\/?$/.test(url.pathname) && serveFile(res, join(ROOT, "web/dist/privacy.html"))) return;
  if (req.method === "GET" && /^\/privacy\/?$/.test(url.pathname) && serveFile(res, join(ROOT, "web/dist/privacy-en.html"))) return;
  // the coach's public page in English (web/coach.html)
  if (req.method === "GET" && /^\/coach\/?$/.test(url.pathname) && serveFile(res, join(ROOT, "web/dist/coach.html"))) return;
  if (duel.route(req, res, url, { root: ROOT, publicUrl: PUBLIC_URL, registry: REGISTRY })) return;
  if (bnty.route(req, res, url, { root: ROOT, publicUrl: PUBLIC_URL, registry: REGISTRY }) || rank.route(req, res, url, { root: ROOT, publicUrl: PUBLIC_URL })) return;
  if (ogRoute(req, res, url, { dataDir: DATA, eventById })) return;
  const evPage = req.method === "GET" && /^\/e\/(\d{1,9})\/?$/.exec(url.pathname);
  if (evPage) return serveEventPage(res, { root: ROOT, publicUrl: PUBLIC_URL, registry: REGISTRY }, Number(evPage[1]), url.searchParams.get("code"));
  const route = api[`${req.method} ${url.pathname}`];
  if (route) {
    try {
      const out = await route(req.method === "POST" ? await body(req) : {}, url.searchParams, req);
      if (TRACE.test(url.pathname)) console.log(new Date().toISOString(), url.pathname, 200);
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(out));
    } catch (e) {
      const msg = e instanceof Bad ? e.message : explain(e).slice(0, 400);
      if (TRACE.test(url.pathname)) console.log(new Date().toISOString(), url.pathname, e.status ?? 400, msg.slice(0, 120));
      if (!(e instanceof Bad)) console.error(req.method, url.pathname, e.message);
      res.writeHead(e instanceof Bad ? e.status ?? 400 : 502, { "Content-Type": "application/json" }).end(JSON.stringify({ error: msg }));
    }
    return;
  }
  const s = STATIC.find(([p]) => p === url.pathname);
  if (s && serveFile(res, s[1])) return;
  const dist = join(ROOT, "web/dist");
  const file = normalize(join(dist, url.pathname === "/" ? "index.html" : url.pathname));
  if (file.startsWith(dist) && serveFile(res, file)) return;
  // a hashed file from an earlier build (web/keep-assets.mjs keeps them 30 days): a page opened before a deploy still
  // loads its lazy chunks. Never answer a missing /assets/ file with index.html: the browser would run HTML as a module.
  if (url.pathname.startsWith("/assets/")) {
    const old = normalize(join(OLD_ASSETS, url.pathname.slice(8)));
    if (old.startsWith(OLD_ASSETS) && serveFile(res, old)) return;
    return res.writeHead(404, { "Content-Type": "text/plain", "Cache-Control": "no-store" }).end("not found");
  }
  if (serveFile(res, join(dist, "index.html"))) return;
  res.writeHead(404).end("not found");
}).listen(PORT, () => console.log(`Proof of Run on http://localhost:${PORT} (new challenges: registry ${currentRegistry().key} ${REGISTRY}; also reads ${REGISTRIES.filter((r) => r !== currentRegistry()).map((r) => `${r.key} ${r.contract}`).join(", ")}; judge ${judgeKey().publicKey()})`));
