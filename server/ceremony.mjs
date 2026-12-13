// The open trusted-setup ceremony for the v2 proving key (roadmap #20): anyone adds a phase-2 contribution from the
// public page /ceremonia (/ceremony), one person at a time. If at least one contributor was honest and threw their
// randomness away, nobody can forge proofs with the final key.
//
// DATA_DIR/ceremony/  init.zkey (the zero-contribution key, rebuilt from the r1cs and the powers of tau)
//                     0000.zkey (the current single-party v2 key, the starting point), 0001.zkey, 0002.zkey…
//                     final.zkey + final.vkey.json once the admin applies the random beacon
//                     ceremony.json: every contribution's index, name, hash, time and verification result, and the
//                     sha256 of the r1cs the chain is for. When run_v2.r1cs changes (a new circuit), the server moves
//                     the directory to DATA_DIR/ceremony-stale-<time>/ on start and begins a new chain.
//
//   GET  /api/ceremony                 status: chain, current index, the lock, the final key
//   POST /api/ceremony/lock            {ticket?} -> a 10-minute turn ({granted, token, until}) or a place in the queue
//   POST /api/ceremony/release         {token}: give the turn back
//   GET  /api/ceremony/latest.zkey     the newest key in the chain (also /api/ceremony/zkey/<n>)
//   POST /api/ceremony/contribute      raw body = the new key (≤ 64 MB), header X-Ceremony-Token
//   POST /api/ceremony/beacon          admin (Authorization: Bearer $CEREMONY_ADMIN), {ledger}: the final beacon is that
//                                      testnet ledger's hash (from Horizon); writes final.zkey and final.vkey.json
//   GET  /api/ceremony/final.zkey, /api/ceremony/vkey.json
//
// Every upload is checked in a child process (server/ceremony-check.mjs): the whole chain verifies from init against
// the circuit and the powers of tau (snarkjs zkey verify), and it is the latest key plus exactly one new contribution.
import { execFile } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TURN_MS = 10 * 60_000, SEEN_MS = 30_000, MAX_BYTES = 64 * 1024 * 1024, MAX_QUEUE = 50;
const HORIZON = process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org";

export function ceremonyRoutes({ dataDir, root, admin, log = console.log }) {
  const DIR = join(dataDir, "ceremony");
  const FILE = join(DIR, "ceremony.json");
  const INIT = join(DIR, "init.zkey");
  const v2 = (f) => join(root, "circuits/build_v2", f);
  const R1CS = process.env.CEREMONY_R1CS ?? v2("run_v2.r1cs");
  // phase 1: PSE's Perpetual Powers of Tau, 2^17 (circuits/setup-v2.mjs says where to get it and its sha256)
  const PTAU = process.env.CEREMONY_PTAU ?? v2("ppot_0080_17.ptau");
  const SOURCE = process.env.CEREMONY_SOURCE ?? v2("run_v2.zkey");
  const keyFile = (i) => join(DIR, `${String(i).padStart(4, "0")}.zkey`);
  mkdirSync(DIR, { recursive: true });

  let state = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null;
  const save = () => writeFileSync(FILE, JSON.stringify(state, null, 1));
  const fileSha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");

  // A chain belongs to one circuit. When run_v2.circom changes (a new run_v2.r1cs), every key in the chain, init.zkey
  // and any final key are for the old circuit: move the whole directory aside (never deleted here) and start over.
  function staleReason() {
    if (!existsSync(R1CS)) return null; // nothing to compare with; start() reports the missing r1cs
    if (state.r1csSha256) return fileSha(R1CS) !== state.r1csSha256 ? "the circuit changed (run_v2.r1cs has another hash)" : null;
    // a chain from before the r1cs hash was recorded: stale if the starting key is not its #0 or the r1cs is newer
    if (existsSync(SOURCE) && fileSha(SOURCE) !== state.contributions?.[0]?.sha256) return "run_v2.zkey is not this chain's starting key";
    if (state.started && statSync(R1CS).mtimeMs > Date.parse(state.started)) return "run_v2.r1cs is newer than this chain";
    state.r1csSha256 = fileSha(R1CS); save(); // same circuit: remember its hash from now on
    return null;
  }
  if (state) {
    const why = staleReason();
    if (why) {
      const old = join(dataDir, `ceremony-stale-${new Date().toISOString().replace(/[:.]/g, "-")}`);
      renameSync(DIR, old);
      mkdirSync(DIR, { recursive: true });
      log(`ceremony: ${why}; the old chain was moved to ${old}, starting a new one`);
      state = null;
    }
  }
  let ready = Boolean(state), reason = state ? null : "preparing", working = null; // working: what the checker is doing now

  /** Run one job in server/ceremony-check.mjs; resolves its RESULT. */
  function check(job, timeout = 10 * 60_000) {
    return new Promise((resolve) => {
      execFile(process.execPath, [new URL("./ceremony-check.mjs", import.meta.url).pathname, JSON.stringify(job)], { timeout, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
        if (err) log("ceremony checker:", String(stderr).trim().split("\n").slice(-6).join(" | ").slice(0, 600));
        const line = String(stdout).split("\n").reverse().find((l) => l.startsWith("RESULT "));
        resolve(line ? JSON.parse(line.slice(7)) : { ok: false, error: err ? `checker failed${err.killed ? " (timeout)" : ""}` : "checker gave no answer" });
      });
    });
  }
  const sha256 = (f) => new Promise((ok, no) => { const h = createHash("sha256"); createReadStream(f).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex"))).on("error", no); });

  /** First start: the zero-contribution key from the r1cs and ptau, then the current v2 key as contribution #0. */
  async function start() {
    const missing = [[R1CS, "the v2 r1cs (circom run_v2.circom --r1cs --O2 -o build_v2)"], [PTAU, "ppot_0080_17.ptau (circuits/setup-v2.mjs)"], [SOURCE, "run_v2.zkey"]].filter(([f]) => !existsSync(f) && !(f === SOURCE && existsSync(keyFile(0))));
    if (missing.length) { reason = `missing ${missing.map((m) => m[1]).join(", ")}`; log("ceremony:", reason); return; }
    const r1csSha256 = fileSha(R1CS), initFor = INIT + ".r1cs-sha256";
    // init.zkey is rebuilt unless it was built from this very r1cs
    if (!existsSync(INIT) || !existsSync(initFor) || readFileSync(initFor, "utf8").trim() !== r1csSha256) {
      working = "init"; log("ceremony: building the zero-contribution key (about a minute)…");
      const r = await check({ op: "init", r1cs: R1CS, ptau: PTAU, out: INIT + ".tmp" });
      working = null;
      if (!r.ok) { reason = `init failed: ${r.error}`; log("ceremony:", reason); return; }
      renameSync(INIT + ".tmp", INIT);
      writeFileSync(initFor, r1csSha256);
    }
    // no chain yet, so #0 is always the current starting key (a leftover 0000.zkey from a failed start may be stale)
    if (existsSync(SOURCE)) copyFileSync(SOURCE, keyFile(0));
    working = "verify";
    const r = await check({ op: "verify", init: INIT, ptau: PTAU, zkey: keyFile(0), prev: null });
    working = null;
    if (!r.ok) { reason = `the starting key does not verify: ${r.error}`; log("ceremony:", reason); return; }
    const at = new Date().toISOString();
    // the starting key may already hold several contributions (v2's single-party setup holds one): #0 is all of them
    state = {
      circuit: "run_v2", r1csSha256, started: at, ptau: PTAU.split("/").pop(),
      contributions: [{ index: 0, name: r.contributions.map((c) => c.name).join(" + ") || "starting key", hash: r.contributions.at(-1).hash, at, verified: { ok: true, ms: r.ms }, sha256: await sha256(keyFile(0)), bytes: statSync(keyFile(0)).size, prior: r.contributions.length }],
      final: null,
    };
    save(); ready = true; reason = null;
    log(`ceremony: ready, #0 = ${state.contributions[0].hash.slice(0, 16)}…`);
  }
  if (!state) setImmediate(() => start().catch((e) => { reason = e.message; log("ceremony:", e.message); }));

  // ---------- one turn at a time ----------
  let holder = null; // { token, until, busy }
  let queue = []; // [{ ticket, seen }]
  function tidy() {
    const now = Date.now();
    if (holder && !holder.busy && holder.until < now) holder = null;
    queue = queue.filter((q) => now - q.seen < SEEN_MS);
  }
  const latest = () => state.contributions.at(-1).index;
  const lockView = () => { tidy(); return { busy: Boolean(holder), until: holder?.until ?? null, verifying: Boolean(holder?.busy), queue: queue.length }; };
  const status = () => ({
    ready, reason, working, circuit: "run_v2", r1csSha256: state?.r1csSha256 ?? null, ptau: state?.ptau ?? null, maxBytes: MAX_BYTES, turnMinutes: TURN_MS / 60_000,
    current: state ? latest() : null, started: state?.started ?? null,
    contributions: state?.contributions.map(({ index, name, hash, at, verified, bytes }) => ({ index, name, hash, at, verified, bytes })) ?? [],
    lock: lockView(), final: state?.final ?? null,
  });

  function lock({ ticket } = {}) {
    if (!ready) throw new Err(503, "the ceremony is not ready yet");
    if (state.final) throw new Err(409, "the ceremony is closed: the final beacon was applied");
    tidy();
    if (ticket && holder?.token === ticket) return { granted: true, token: holder.token, until: holder.until, current: latest() };
    let me = ticket && queue.find((q) => q.ticket === ticket);
    if (!me) {
      if (queue.length >= MAX_QUEUE) throw new Err(429, "the queue is full, try again in a few minutes");
      me = { ticket: randomBytes(16).toString("hex"), seen: 0 };
      queue.push(me);
    }
    me.seen = Date.now();
    if (!holder && queue[0] === me) {
      queue.shift();
      holder = { token: me.ticket, until: Date.now() + TURN_MS, busy: false };
      return { granted: true, token: holder.token, until: holder.until, current: latest() };
    }
    return { granted: false, ticket: me.ticket, position: queue.indexOf(me) + 1, ahead: queue.indexOf(me) + (holder ? 1 : 0), until: holder?.until ?? null };
  }
  function release({ token } = {}) {
    if (holder && !holder.busy && token && holder.token === token) holder = null;
    queue = queue.filter((q) => q.ticket !== token);
    return { released: true };
  }

  async function contribute(req) {
    if (!ready) throw new Err(503, "the ceremony is not ready yet");
    if (state.final) throw new Err(409, "the ceremony is closed");
    tidy();
    const token = String(req.headers["x-ceremony-token"] ?? "");
    if (!holder || holder.busy || token.length !== holder.token.length || !timingSafeEqual(Buffer.from(token), Buffer.from(holder.token))) throw new Err(403, "not your turn (or the turn expired): take a turn first");
    const len = Number(req.headers["content-length"] ?? 0);
    if (len > MAX_BYTES) throw new Err(413, "the key is larger than 64 MB");
    holder.busy = true;
    const tmp = join(DIR, `upload-${randomBytes(6).toString("hex")}.zkey`);
    try {
      let n = 0;
      await new Promise((ok, no) => {
        const w = createWriteStream(tmp);
        req.on("data", (d) => { n += d.length; if (n > MAX_BYTES) { req.destroy(); w.destroy(); no(new Err(413, "the key is larger than 64 MB")); } });
        req.on("error", no);
        w.on("error", no).on("finish", ok);
        req.pipe(w);
      });
      if (n < 1000) throw new Err(400, "empty or truncated upload");
      const prev = latest();
      working = "verify";
      const r = await check({ op: "verify", init: INIT, ptau: PTAU, zkey: tmp, prev: keyFile(prev) });
      working = null;
      if (!r.ok) { log(`ceremony: refused an upload (${r.error})`); throw new Err(422, `refused: ${r.error}`); }
      const mine = r.contributions.at(-1);
      if (mine.type !== 0) throw new Err(422, "refused: a beacon is not a contribution");
      const name = mine.name.trim();
      if (name.length > 40) throw new Err(422, "refused: the name is longer than 40 characters");
      const index = prev + 1;
      renameSync(tmp, keyFile(index));
      const entry = { index, name: name || "anónimo", hash: mine.hash, at: new Date().toISOString(), verified: { ok: true, ms: r.ms }, sha256: await sha256(keyFile(index)), bytes: n };
      state.contributions.push(entry);
      save();
      log(`ceremony: contribution #${index} (${entry.name}) ${entry.hash.slice(0, 16)}… verified in ${r.ms} ms`);
      return entry;
    } finally {
      working = null;
      if (existsSync(tmp)) unlinkSync(tmp);
      holder = null; // the turn ends with the upload, accepted or not
    }
  }

  async function beacon(req, b) {
    const want = admin();
    const got = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    if (!want || got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) throw new Err(401, "admin only");
    if (!ready) throw new Err(503, "the ceremony is not ready yet");
    if (state.final) throw new Err(409, "the beacon was already applied");
    tidy();
    if (holder) throw new Err(409, "someone is contributing right now; try again when the turn ends");
    const ledger = Number(b.ledger);
    if (!Number.isInteger(ledger) || ledger < 1) throw new Err(400, "ledger (a testnet ledger sequence) required");
    const r = await fetch(`${HORIZON}/ledgers/${ledger}`);
    if (!r.ok) throw new Err(400, `Horizon has no ledger ${ledger} (${r.status})`);
    const L = await r.json();
    if (!/^[0-9a-f]{64}$/.test(L.hash)) throw new Err(502, "Horizon gave no ledger hash");
    const last = state.contributions.at(-1);
    // the beacon must be unknowable when the last contribution was made: a ledger closed after it
    if (new Date(L.closed_at) <= new Date(last.at)) throw new Err(400, `ledger ${ledger} closed at ${L.closed_at}, before the last contribution (${last.at}): pick a later one`);
    holder = { token: randomBytes(16).toString("hex"), until: Date.now() + TURN_MS, busy: true }; // nobody contributes meanwhile
    try {
      const exp = 10, name = `Stellar testnet ledger ${ledger}`;
      working = "beacon";
      const out = await check({ op: "beacon", init: INIT, ptau: PTAU, prev: keyFile(last.index), out: join(DIR, "final.zkey.tmp"), vkey: join(DIR, "final.vkey.json"), beacon: L.hash, exp, name });
      if (!out.ok) throw new Err(500, `beacon failed: ${out.error}`);
      renameSync(join(DIR, "final.zkey.tmp"), join(DIR, "final.zkey"));
      const b1 = out.contributions.at(-1);
      state.final = {
        after: last.index, ledger, ledgerHash: L.hash, closedAt: L.closed_at, numIterationsExp: exp, name, hash: b1.hash, at: new Date().toISOString(), verified: { ok: true, ms: out.ms },
        sha256: await sha256(join(DIR, "final.zkey")), vkeySha256: createHash("sha256").update(readFileSync(join(DIR, "final.vkey.json"))).digest("hex"),
      };
      save();
      log(`ceremony: final beacon from ledger ${ledger}, key ${state.final.sha256.slice(0, 16)}…`);
      return state.final;
    } finally { working = null; holder = null; if (existsSync(join(DIR, "final.zkey.tmp"))) unlinkSync(join(DIR, "final.zkey.tmp")); }
  }

  const json = (res, code, o) => res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(o));
  async function readJson(req) {
    let s = "";
    for await (const c of req) { s += c; if (s.length > 10_000) throw new Err(413, "body too large"); }
    try { return JSON.parse(s || "{}"); } catch { throw new Err(400, "invalid JSON"); }
  }
  function sendFile(res, file, name, type = "application/octet-stream") {
    if (!existsSync(file)) return json(res, 404, { error: "not found" });
    res.writeHead(200, { "Content-Type": type, "Content-Length": statSync(file).size, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-cache" });
    createReadStream(file).pipe(res);
  }
  const run = (res, p) => p.then((o) => json(res, 200, o), (e) => {
    if (!(e instanceof Err)) log("ceremony:", e.message);
    if (!res.headersSent) json(res, e instanceof Err ? e.status : 500, { error: e instanceof Err ? e.message : "ceremony error" });
  });

  /** Handles /ceremonia, /ceremony and /api/ceremony*; returns false for anything else. */
  function route(req, res, url) {
    const p = url.pathname, m = req.method;
    if (m === "GET" && /^\/(ceremonia|ceremony)\/?$/.test(p)) {
      const f = join(root, "web/dist/ceremony.html");
      if (!existsSync(f)) { res.writeHead(404).end("ceremony page not built (cd web && npx vite build)"); return true; }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }).end(readFileSync(f));
      return true;
    }
    if (!p.startsWith("/api/ceremony")) return false;
    if (m === "GET" && p === "/api/ceremony") return json(res, 200, status()), true;
    if (m === "POST" && p === "/api/ceremony/lock") return run(res, readJson(req).then(lock)), true;
    if (m === "POST" && p === "/api/ceremony/release") return run(res, readJson(req).then(release)), true;
    if (m === "POST" && p === "/api/ceremony/contribute") return run(res, contribute(req)), true;
    if (m === "POST" && p === "/api/ceremony/beacon") return run(res, readJson(req).then((b) => beacon(req, b))), true;
    if (m === "GET" && p === "/api/ceremony/latest.zkey") {
      if (!ready) return json(res, 503, { error: "the ceremony is not ready yet" }), true;
      return sendFile(res, keyFile(latest()), `run_v2_${String(latest()).padStart(4, "0")}.zkey`), true;
    }
    const k = m === "GET" && /^\/api\/ceremony\/zkey\/(\d{1,4})$/.exec(p);
    if (k) return (ready && Number(k[1]) <= latest() ? sendFile(res, keyFile(Number(k[1])), `run_v2_${k[1].padStart(4, "0")}.zkey`) : json(res, 404, { error: "no such contribution" })), true;
    if (m === "GET" && p === "/api/ceremony/final.zkey") return sendFile(res, join(DIR, "final.zkey"), "run_v2_final.zkey"), true;
    if (m === "GET" && p === "/api/ceremony/vkey.json") return sendFile(res, join(DIR, "final.vkey.json"), "run_v2_final_vkey.json", "application/json"), true;
    return json(res, 404, { error: "not found" }), true;
  }
  return { route, status };
}

class Err extends Error { constructor(status, msg) { super(msg); this.status = status; } }
