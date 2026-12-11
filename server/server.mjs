// Run or Pay server: serves the web app and the proving files, keeps the Trustless Work API key off the browser,
// pays the fees for run proofs, and runs the judge every 30 s. It never holds the runner's funds or keys: every
// escrow transaction it prepares is signed in the runner's (or the witness's) wallet.
//
//   PORT=8787 node server/server.mjs
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { StrKey } from "@stellar/stellar-sdk";
import { call, challengeEscrow, getEscrow, parseTerms, USDC } from "../escrow/tw.mjs";
import { decide, judge, judgeKey } from "../escrow/judge.mjs";
import { explain, readChallenge, REGISTRY, send, submitTx } from "../web/src/registry.js";

const ROOT = new URL("..", import.meta.url).pathname;
const PORT = Number(process.env.PORT ?? 8787);
const DATA = process.env.DATA_DIR ?? join(ROOT, "server/data");
const DB = join(DATA, "challenges.json");
const WITNESS = process.env.DEFAULT_WITNESS ?? "GDVXJMSQ4LUWLYM2QK3LXDUVOWGOBGHTHZIOHHZQSPTUYE2R634ANJZ6";
/** Testnet stand-ins: in production these are real organizations' addresses. */
const CAUSES = [{ id: "test-cause", name: "Test cause (testnet)", address: "GAZFQ4BME2CYYCIRCPW543RNQSUPZ5SCEEQEAPLWALTQHHHUOKF7WDY4" }];
const MAX_STAKE = 1000;

mkdirSync(DATA, { recursive: true });
const db = existsSync(DB) ? JSON.parse(readFileSync(DB, "utf8")) : { challenges: {} };
const save = () => writeFileSync(DB, JSON.stringify(db, null, 1));

const STATIC = [
  ["/zk/run.wasm", join(ROOT, "circuits/build/run_js/run.wasm")],
  ["/zk/run.zkey", join(ROOT, "circuits/build/run.zkey")],
  ["/zk/vkey.json", join(ROOT, "circuits/build/vkey.json")],
  ["/zk/snarkjs.min.js", join(ROOT, "circuits/node_modules/snarkjs/build/snarkjs.min.js")],
];
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".gpx": "application/gpx+xml" };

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
async function view(id) {
  const meta = db.challenges[id];
  const c = await readChallenge(id, judgeKey().publicKey());
  const e = await getEscrow(c.escrow).catch(() => null);
  const d = decide(c, e, judgeKey().publicKey());
  return { id: Number(id), ...c, amount: e?.amount ?? null, balance: e?.balance ?? null, flags: e?.flags ?? {}, witness: e?.roles?.disputeResolver ?? null, destination: meta?.destination ?? null, judge: d };
}

let recent = null;
const api = {
  "GET /api/config": async () => ({
    registry: REGISTRY, judge: judgeKey().publicKey(), witness: WITNESS, causes: CAUSES, usdc: { code: "USDC", issuer: USDC.getIssuer() }, maxStake: MAX_STAKE,
  }),

  /** Step 1: the escrow for a new challenge, unsigned (the runner signs; it stakes nothing yet). */
  "POST /api/escrow": async (b) => {
    const { runner, terms, amount, witness, destination } = b;
    need(isG(runner), "runner must be a Stellar account (G...)");
    need(isG(witness ?? WITNESS), "witness must be a Stellar account");
    need(terms && [terms.goal_m, terms.t_start, terms.t_end, terms.vmax10].every(Number.isInteger), "terms incomplete");
    need(terms.goal_m >= 1000 && terms.goal_m <= 1_000_000 && terms.t_end > terms.t_start && terms.vmax10 > 0 && terms.vmax10 <= 255, "terms out of range");
    need(Number(amount) > 0 && Number(amount) <= MAX_STAKE, `stake must be between 0 and ${MAX_STAKE} USDC`);
    need(destination && isG(destination.address) && ["cause", "pool"].includes(destination.kind), "choose where the stake goes if you fail");
    const label = destination.kind === "cause" ? CAUSES.find((x) => x.address === destination.address)?.name ?? "a cause" : "the club pool";
    const payload = challengeEscrow({ terms, amount: Number(amount), runner, judge: judgeKey().publicKey(), witness: witness ?? WITNESS, ifFailed: `${label} (${destination.address})` });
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
    return call("POST", "/helper/send-transaction", { signedXdr });
  },

  /** Step 4 (after the runner signs `open` in the registry): remember it so the judge watches it. */
  "POST /api/challenges": async ({ id, destination }) => {
    need(Number.isInteger(id) && id > 0, "challenge id required");
    const c = await readChallenge(id, judgeKey().publicKey());
    const e = await getEscrow(c.escrow);
    need(e && e.roles?.receiver === c.runner, "the challenge's escrow does not pay its runner");
    const t = parseTerms(e.engagementId);
    need(t && t.goal_m === c.goal_m && t.t_start === c.t_start && t.t_end === c.t_end && t.vmax10 === c.vmax10, "the challenge does not match its escrow's terms");
    need(destination && isG(destination.address), "destination required");
    db.challenges[id] = { escrow: c.escrow, runner: c.runner, destination, at: new Date().toISOString() };
    save();
    recent = null;
    return view(id);
  },

  "GET /api/challenges": async (_b, q) => {
    const who = q.get("address");
    const ids = Object.keys(db.challenges);
    const out = [];
    for (const id of ids.sort((a, b) => b - a).slice(0, 30)) out.push(await view(id).catch((e) => ({ id: Number(id), error: e.message })));
    return out.filter((x) => !who || x.runner === who || x.witness === who);
  },

  /** The public board for visitors without a wallet: totals and the latest challenges, cached for a minute. */
  "GET /api/recent": async () => {
    if (recent && Date.now() - recent.at < 60_000) return recent.out;
    const rows = [];
    for (const id of Object.keys(db.challenges).sort((a, b) => b - a).slice(0, 12)) {
      const v = await view(id).catch(() => null);
      if (v) rows.push({ id: v.id, runner: v.runner, goal_m: v.goal_m, proven_m: v.proven_m, runs: v.runs, t_end: v.t_end, met: v.met, amount: v.amount, flags: v.flags, escrow: v.escrow });
    }
    const out = {
      stats: { challenges: rows.length, proven_m: rows.reduce((a, r) => a + r.proven_m, 0), staked: rows.reduce((a, r) => a + Number(r.amount ?? 0), 0), runs: rows.reduce((a, r) => a + r.runs, 0) },
      rows: rows.slice(0, 6),
    };
    recent = { at: Date.now(), out };
    return out;
  },

  "GET /api/challenge": async (_b, q) => view(Number(q.get("id"))),

  /** A run proof: the server pays the fee and submits it (the registry checks the proof, not the sender). */
  "POST /api/runs": async ({ id, public: pub, proof }) => {
    need(Number.isInteger(id) && pub && proof, "id, public and proof required");
    need(/^[0-9a-f]{64}$/.test(pub.commit) && Number.isInteger(pub.meters) && ["a", "b", "c"].every((k) => /^[0-9a-f]+$/.test(proof[k] ?? "")), "malformed proof");
    need(pub.challenge === id, "this proof was made for another challenge");
    const kp = judgeKey();
    const tx = await submitTx(kp.publicKey(), id, pub, proof);
    tx.sign(kp);
    const r = await send(tx.toXDR());
    judgeSoon(id);
    recent = null;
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

// the judge: every 30 s, and right after a run lands
const busy = new Set();
async function judgeOne(id) {
  if (busy.has(id)) return;
  busy.add(id);
  try { await judge(id, (...a) => console.log(new Date().toISOString(), ...a)); } catch (e) { console.error("judge", id, e.message); } finally { busy.delete(id); }
}
const judgeSoon = (id) => setTimeout(() => judgeOne(id), 3000);
async function judgeAll() {
  for (const id of Object.keys(db.challenges)) {
    const v = await view(id).catch(() => null);
    if (v && ["release", "dispute"].includes(v.judge.action)) await judgeOne(id);
  }
}
setInterval(judgeAll, 30_000);
// keep the public board warm so the landing page loads it at once
setInterval(() => api["GET /api/recent"]().catch(() => {}), 50_000);
setTimeout(() => api["GET /api/recent"]().catch(() => {}), 2_000);

function serveFile(res, file) {
  if (!existsSync(file) || !statSync(file).isFile()) return false;
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Content-Length": statSync(file).size, "Cache-Control": file.endsWith(".zkey") || file.endsWith(".wasm") ? "public, max-age=86400" : "no-cache" });
  createReadStream(file).pipe(res);
  return true;
}

createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const route = api[`${req.method} ${url.pathname}`];
  if (route) {
    try {
      const out = await route(req.method === "POST" ? await body(req) : {}, url.searchParams);
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(out));
    } catch (e) {
      const msg = e instanceof Bad ? e.message : explain(e).slice(0, 400);
      if (!(e instanceof Bad)) console.error(req.method, url.pathname, e.message);
      res.writeHead(e instanceof Bad ? 400 : 502, { "Content-Type": "application/json" }).end(JSON.stringify({ error: msg }));
    }
    return;
  }
  const s = STATIC.find(([p]) => p === url.pathname);
  if (s && serveFile(res, s[1])) return;
  const dist = join(ROOT, "web/dist");
  const file = normalize(join(dist, url.pathname === "/" ? "index.html" : url.pathname));
  if (file.startsWith(dist) && serveFile(res, file)) return;
  if (serveFile(res, join(dist, "index.html"))) return;
  res.writeHead(404).end("not found");
}).listen(PORT, () => console.log(`Run or Pay on http://localhost:${PORT} (registry ${REGISTRY}, judge ${judgeKey().publicKey()})`));
