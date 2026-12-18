// 1-to-1 duels: "I challenge you: 10 km this week, 10 USDC each. Whoever misses pays the other."
//
// Runner A creates the duel: a normal registry challenge plus its own Trustless Work escrow (escrow/tw.mjs duelEscrow),
// three signatures, and an invite link /d/<id>?code=…. Runner B opens it and accepts: B's own challenge and escrow with
// the same distance, deadline, pace limit and stake (B's window starts when B accepts), three signatures. Duels live in
// DATA_DIR/duels.json.
//
// Nobody human holds a role: the judge key is release signer, platform and dispute resolver, and the approver is the
// second judge key derived from the judge's secret (sponsors.mjs approverKey; Trustless Work refuses a dispute opened
// by the dispute resolver). The judge loop calls settleAll():
//   - a side whose challenge is met is approved and released back to its runner (at once, it does not need the rival);
//   - after the deadline, a missed side is disputed and resolved: to the rival if the rival met, otherwise to the cause
//     chosen at creation. So: both met → each gets their stake back; A met, B missed → B's stake goes to A; both
//     missed → both stakes go to the cause; nobody accepted → A's challenge settles like a normal one (back if met,
//     to the cause if missed).
// Every escrow's roles and terms (in its engagementId: duel-<id>-<goal_m>-<t_start>-<t_end>-<vmax10>-<nonce>) are
// checked against the stored duel and the registry challenge before anything is signed.
//
// server.mjs registers duelRoutes(...).api, calls settleAll() from its judge loop and serves /d/<id> with page().
import { randomInt } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { approve, call, dispute, duelEscrow, getEscrow, HORIZON, parseDuel, release, resolve, USDC } from "../escrow/tw.mjs";
import { judgeKey } from "../escrow/judge.mjs";
import { readChallenge } from "../web/src/registry.js";
import { approverKey } from "./sponsors.mjs";

const SR = "/escrow/single-release";
const MAX_STAKE = 1000;
const GRACE = 60; // seconds after the deadline before missed sides are settled, so a run proven at the last minute lands
const MIN_LEFT = 120; // an invite can be accepted until 2 minutes before the deadline
const PENDING_TTL = 15 * 60; // an accept in progress holds the rival's seat for 15 minutes
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const rand = (n) => Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const nowS = () => Math.floor(Date.now() / 1000);
const round7 = (x) => Math.round(x * 1e7) / 1e7;
const validTz = (tz) => { try { return typeof tz === "string" && tz.length < 60 && Boolean(new Intl.DateTimeFormat("en", { timeZone: tz })); } catch { return false; } };

let FILE = null, store = { duels: {} };
const load = (dir) => {
  FILE = join(dir, "duels.json");
  store = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { duels: {} };
};
const save = () => writeFileSync(FILE, JSON.stringify(store, null, 1));

const termsOf = (d, side) => ({ goal_m: d.goal_m, t_start: side.t_start, t_end: d.t_end, vmax10: d.vmax10 });
const live = (d) => d.sides[0]?.challengeId != null; // A has opened the challenge: the duel exists for everyone
const sideOf = (d, runner) => d.sides.find((s) => s.runner === runner) ?? (d.pending?.runner === runner ? d.pending : null);

/** Checks one side's escrow against the duel (roles, terms, stake). Returns the terms or throws. */
export function checkEscrow(e, d, side, judge = judgeKey().publicKey(), approver = approverKey().publicKey()) {
  const r = e?.roles ?? {};
  const t = parseDuel(e?.engagementId);
  if (!e || !t) throw new Error("not a Proof of Run duel escrow");
  if (t.duelId !== d.id) throw new Error("this escrow belongs to another duel");
  const want = termsOf(d, side);
  if (t.goal_m !== want.goal_m || t.t_start !== want.t_start || t.t_end !== want.t_end || t.vmax10 !== want.vmax10) throw new Error("the escrow's terms are not this duel's");
  if (r.receiver !== side.runner || r.serviceProvider !== side.runner) throw new Error("the escrow does not pay this runner");
  if (r.approver !== approver || r.releaseSigner !== judge || r.disputeResolver !== judge || r.platformAddress !== judge) throw new Error("the judge does not hold this escrow's roles");
  if (Number(e.amount) !== d.stake) throw new Error("the escrow's amount is not the duel's stake");
  return t;
}
/** Checks a registry challenge against one side of the duel. Throws if it does not match. */
export function checkChallenge(c, d, side) {
  const want = termsOf(d, side);
  if (c.runner !== side.runner) throw new Error("that challenge belongs to another runner");
  if (c.escrow !== side.escrow) throw new Error("that challenge does not point at this side's escrow");
  if (c.goal_m !== want.goal_m || c.t_start !== want.t_start || c.t_end !== want.t_end || c.vmax10 !== want.vmax10) throw new Error("that challenge's terms are not the duel's");
}

/**
 * Where each side's stake goes, given what the registry says. Pure, so it is easy to test.
 * `sides`: [{ runner, met }] (one or two), `cause`: the duel's cause, `over`: the deadline (plus grace) has passed.
 * Returns, per side, { action: "release" | "resolve" | "wait", to }.
 */
export function plan(sides, cause, over) {
  return sides.map((s, i) => {
    if (s.met) return { action: "release", to: s.runner };
    if (!over) return { action: "wait", to: null };
    const rival = sides[1 - i];
    return { action: "resolve", to: rival?.met ? rival.runner : cause };
  });
}

/** The outcome in words for the API: "draw" (both met), "won" (one met), "nobody" (both missed), "solo" (no rival). */
export function outcome(sides) {
  if (sides.length < 2) return sides[0]?.met ? "solo-met" : "solo-missed";
  const m = sides.filter((s) => s.met).length;
  return m === 2 ? "draw" : m === 1 ? "won" : "nobody";
}

/**
 * The API routes, the settlement and the page. `need(ok, msg)` throws a 400, `isG` / `isC` check G… and C… addresses,
 * `causes` is the server's list of causes (the first is the default), `track(challengeId, meta)` lists a duel challenge
 * with the runner's other challenges, and `noJudge` stops settleAll() from touching escrows (a test server).
 */
export function duelRoutes({ dataDir, need, isG, isC, causes, track, noJudge }) {
  load(dataDir);
  const judge = () => judgeKey().publicKey();
  const causeInfo = (address) => ({ address, name: causes.find((x) => x.address === address)?.name ?? null });
  const find = (id) => { const d = store.duels[String(id ?? "")]; need(d, "duel not found"); return d; };

  async function hasUsdc(address) {
    const acc = await HORIZON.loadAccount(address).catch(() => null);
    return Boolean(acc?.balances.some((x) => x.asset_code === "USDC" && x.asset_issuer === USDC.getIssuer()));
  }
  const prune = () => {
    let changed = false;
    for (const [id, d] of Object.entries(store.duels)) {
      if (!live(d) && Date.now() - Date.parse(d.created) > 86400_000) { delete store.duels[id]; changed = true; }
      if (d.pending && nowS() - d.pending.at > PENDING_TTL) { d.pending = null; changed = true; }
    }
    if (changed) save();
  };

  // ---------- the live state: chain challenge + escrow per side, cached 15 s per duel ----------
  const cache = new Map();
  async function sideState(d, s) {
    const out = { runner: s.runner, t_start: s.t_start, challengeId: s.challengeId ?? null, escrow: s.escrow ?? null, joined: s.joined ?? null, proven_m: 0, runs: 0, met: false, flags: {}, balance: null, settlement: s.settlement ?? null };
    if (s.challengeId) {
      const c = await readChallenge(s.challengeId, judge()).catch(() => null);
      if (c) Object.assign(out, { proven_m: c.proven_m, runs: c.runs, met: Boolean(c.met) });
    }
    if (s.escrow) {
      const e = await getEscrow(s.escrow).catch(() => null);
      if (e) Object.assign(out, { flags: e.flags ?? {}, balance: e.balance ?? null });
    }
    return out;
  }
  async function state(d, { fresh = false } = {}) {
    const hit = cache.get(d.id);
    if (!fresh && hit && Date.now() - hit.at < 15_000) return hit.p;
    const p = Promise.all(d.sides.filter((s) => s.challengeId).map((s) => sideState(d, s)));
    cache.set(d.id, { at: Date.now(), p });
    return p;
  }
  /** What the public sees. The invite code only goes to whoever already has it (or created the duel). */
  async function pub(d, { withCode = false, fresh = false } = {}) {
    const sides = await state(d, { fresh });
    const over = nowS() > d.t_end;
    const settled = sides.length > 0 && (sides.length === 2 || over) && sides.every((s) => s.settlement?.tx || s.flags?.released || s.flags?.resolved);
    return {
      id: d.id, ...(withCode ? { code: d.code } : {}), creator: d.creator, created: d.created, tz: d.tz ?? null,
      goal_m: d.goal_m, t_end: d.t_end, vmax10: d.vmax10, stake: d.stake, cause: causeInfo(d.cause),
      sides, waiting: sides.length < 2, pending: Boolean(d.pending && nowS() - d.pending.at < PENDING_TTL),
      open: sides.length === 1 && !over && d.t_end - nowS() > MIN_LEFT,
      over, settled, outcome: over || settled ? outcome(sides) : null,
      usdc: { code: "USDC", issuer: USDC.getIssuer() },
    };
  }

  // ---------- settlement ----------
  const busy = new Set();
  async function ensureApprover() {
    const kp = approverKey();
    if (await HORIZON.loadAccount(kp.publicKey()).then(() => true, () => false)) return;
    await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  }
  /** Settles what can be settled in one duel. Returns a list of what it did. */
  async function settleDuel(d, log = console.log) {
    if (busy.has(d.id) || !live(d)) return [];
    busy.add(d.id);
    const did = [];
    try {
      const kp = judgeKey(), sides = [];
      for (const s of d.sides.filter((x) => x.challengeId)) {
        const c = await readChallenge(s.challengeId, kp.publicKey());
        checkChallenge(c, d, s);
        const e = await getEscrow(s.escrow);
        checkEscrow(e, d, s);
        sides.push({ s, c, e, runner: s.runner, met: Boolean(c.met) });
      }
      const over = nowS() > d.t_end + GRACE;
      const p = plan(sides, d.cause, over);
      for (const [i, x] of sides.entries()) {
        const { s, e } = x, f = e.flags ?? {}, act = p[i];
        if (s.settlement?.tx || act.action === "wait") continue;
        if (f.released || f.resolved) { s.settlement = { ...(s.settlement ?? {}), done: "already settled on chain", tx: s.settlement?.tx ?? "on-chain", at: new Date().toISOString() }; save(); continue; }
        const balance = round7(Number(e.balance));
        if (!(balance > 0)) { log(new Date().toISOString(), `duel ${d.id}: ${s.runner.slice(0, 6)} has nothing to settle (balance ${e.balance})`); continue; }
        if (act.action === "release" && !f.disputed) {
          s.settlement = { kind: "back", to: s.runner, amount: balance };
          const m = e.milestones?.[0] ?? {};
          if (!m.approved && !m.flags?.approved) { await ensureApprover(); s.settlement.approveTx = (await approve(s.escrow, approverKey())).hash; save(); }
          s.settlement.tx = (await release(s.escrow, kp)).hash;
        } else {
          // missed (or a met side already in dispute): resolve the whole balance to where the plan says
          const to = act.action === "release" ? s.runner : act.to;
          s.settlement = { kind: to === s.runner ? "back" : to === d.cause ? "cause" : "rival", to, amount: balance, disputeTx: s.settlement?.disputeTx };
          if (!f.disputed) { await ensureApprover(); s.settlement.disputeTx = (await dispute(s.escrow, approverKey())).hash; save(); }
          s.settlement.tx = (await resolve(s.escrow, [{ address: to, amount: balance }], kp)).hash;
        }
        s.settlement.at = new Date().toISOString();
        save();
        cache.delete(d.id);
        did.push({ runner: s.runner, ...s.settlement });
        log(new Date().toISOString(), `duel ${d.id}: ${balance} USDC of ${s.runner.slice(0, 6)}… → ${s.settlement.kind} ${s.settlement.to.slice(0, 6)}… (${s.settlement.tx})`);
      }
      // done once every side is settled and no rival can still join (two sides, or past the deadline)
      if (sides.length && (sides.length === 2 || over) && sides.every((x) => x.s.settlement?.tx) && !d.done) { d.done = new Date().toISOString(); save(); }
      return did;
    } finally { busy.delete(d.id); }
  }
  /** The judge's half for duels: every live duel that is not done yet. */
  async function settleAll({ log = console.log, force = false, only = null } = {}) {
    if (noJudge && !force) return;
    prune();
    for (const d of Object.values(store.duels)) {
      if (!live(d) || d.done || (only != null && d.id !== only)) continue;
      await settleDuel(d, log).catch((e) => log(new Date().toISOString(), `duel ${d.id}: settlement failed (${e.message})`));
    }
  }

  // ---------- the API ----------
  /** The unsigned deploy for one side (A on create, B on accept). */
  async function deploy(d, side) {
    const payload = duelEscrow({ duelId: d.id, terms: termsOf(d, side), amount: d.stake, runner: side.runner, judge: judge(), approver: approverKey().publicKey(), cause: d.cause });
    const r = await call("POST", "/deployer/single-release", payload);
    return { id: d.id, unsignedTransaction: r.unsignedTransaction, terms: termsOf(d, side), engagementId: payload.engagementId };
  }

  const api = {
    /** A creates a duel. Step 1 of 3: A's escrow, unsigned. */
    "POST /api/duels": async (b) => {
      prune();
      need(isG(b.creator), "creator must be a Stellar account (G...)");
      const goal_m = Number(b.goal_m), t_end = Number(b.t_end), vmax10 = Number(b.vmax10 ?? 50), stake = Number(b.stake);
      need(Number.isInteger(goal_m) && goal_m >= 1000 && goal_m <= 1_000_000, "goal_m must be between 1000 and 1000000");
      need(Number.isInteger(t_end) && t_end > nowS() + 5 * 60 && t_end < nowS() + 120 * 86400, "the deadline must be between 5 minutes and 120 days from now");
      need(Number.isInteger(vmax10) && vmax10 > 0 && vmax10 <= 255, "vmax10 out of range");
      need(Number.isInteger(stake) && stake >= 1 && stake <= MAX_STAKE, `stake must be a whole number of USDC from 1 to ${MAX_STAKE}`);
      const cause = b.cause ?? causes[0]?.address;
      need(isG(cause) && cause !== b.creator, "cause must be a Stellar account (G...) that is not yours");
      need(b.tz === undefined || b.tz === null || validTz(b.tz), "tz must be an IANA time zone");
      need(await hasUsdc(cause), "the cause has no USDC trustline yet");
      let id;
      do id = rand(8); while (store.duels[id]);
      const d = { id, code: rand(10), creator: b.creator, created: new Date().toISOString(), tz: b.tz ?? null, goal_m, t_end, vmax10, stake, cause, sides: [{ runner: b.creator, t_start: nowS() - 60 }], pending: null };
      store.duels[id] = d;
      save();
      return deploy(d, d.sides[0]);
    },

    /** B accepts an invite. Step 1 of 3: B's escrow, unsigned (same distance, deadline and stake; B's window starts now). */
    "POST /api/duels/accept": async ({ id, code, runner }) => {
      prune();
      const d = find(id);
      need(live(d), "duel not found");
      need(code === d.code, "this duel needs its invite link");
      need(isG(runner), "runner must be a Stellar account (G...)");
      need(runner !== d.creator, "you cannot duel yourself: send the link to a friend");
      need(runner !== d.cause, "the cause cannot join the duel");
      need(d.sides.length < 2, "this duel already has two runners");
      need(d.t_end - nowS() > MIN_LEFT, "this duel is about to end: too late to accept");
      need(!d.pending || d.pending.runner === runner || nowS() - d.pending.at > PENDING_TTL, "someone else is accepting this duel right now; try again in a few minutes");
      if (!(d.pending?.runner === runner && !d.pending.escrow)) d.pending = { runner, t_start: nowS() - 60, at: nowS() };
      save();
      return deploy(d, d.pending);
    },

    /** Step 2 of 3: deposit the stake into this side's escrow (the runner signs). */
    "POST /api/duels/fund": async ({ id, runner, contractId }) => {
      const d = find(id);
      need(isG(runner) && isC(contractId), "runner and contractId required");
      const side = sideOf(d, runner);
      need(side && !side.challengeId, "nothing to fund for this runner");
      const e = await getEscrow(contractId);
      try { checkEscrow(e, d, side); } catch (err) { need(false, err.message); }
      side.escrow = contractId;
      save();
      return { unsignedTransaction: (await call("POST", `${SR}/fund-escrow`, { contractId, signer: runner, amount: d.stake })).unsignedTransaction };
    },

    /** Step 3 of 3, after the runner signs `open` in the registry: check everything and store the side. */
    "POST /api/duels/confirm": async ({ id, runner, challengeId }) => {
      const d = find(id);
      need(isG(runner) && Number.isInteger(challengeId) && challengeId > 0, "runner and challengeId required");
      const side = sideOf(d, runner);
      need(side, "this runner is not in the duel");
      if (side.challengeId === challengeId) return pub(d, { withCode: true, fresh: true });
      need(!side.challengeId && side.escrow, "fund the escrow first");
      const c = await readChallenge(challengeId, judge()).catch(() => null);
      need(c, "challenge not found");
      try { checkChallenge(c, d, side); } catch (err) { need(false, err.message); }
      const e = await getEscrow(side.escrow);
      try { checkEscrow(e, d, side); } catch (err) { need(false, err.message); }
      need(Number(e.balance) >= d.stake, `not funded yet: ${Number(e.balance ?? 0)} of ${d.stake} USDC`);
      if (side === d.pending) {
        need(d.sides.length < 2, "this duel already has two runners");
        d.sides.push({ runner, t_start: side.t_start, escrow: side.escrow, challengeId, joined: new Date().toISOString() });
        d.pending = null;
      } else Object.assign(side, { challengeId, joined: new Date().toISOString() });
      save();
      track(challengeId, { escrow: side.escrow, runner, destination: { kind: "duel", duel: d.id, address: d.cause } });
      cache.delete(d.id);
      return pub(d, { withCode: true, fresh: true });
    },

    /** One duel, live. With the right code the answer includes it (so the page can offer "Accept"). */
    "GET /api/duel": async (_b, q) => {
      const d = find(q.get("id"));
      need(live(d), "duel not found");
      return pub(d, { withCode: q.get("code") === d.code });
    },

    /** The duels this address is in (with their invite codes: they already have them). */
    "GET /api/duels": async (_b, q) => {
      const who = q.get("address");
      need(isG(who), "address required");
      const mine = Object.values(store.duels).filter((d) => live(d) && d.sides.some((s) => s.runner === who && s.challengeId)).sort((a, b) => b.created.localeCompare(a.created)).slice(0, 30);
      return Promise.all(mine.map((d) => pub(d, { withCode: true })));
    },
  };

  // ---------- the invite page: /d/<id>?code=… ----------
  const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const money = (n, l) => Number(n).toLocaleString(l, { maximumFractionDigits: 2 });
  /** "Duelo · 10 km · 10 USDC cada uno · hasta el dom 20 dic" (Spanish by default, ?lang=en for English). */
  function meta(d, v, lang) {
    const es = lang !== "en", l = es ? "es-CL" : "en-US";
    const km = (d.goal_m / 1000).toLocaleString(l, { maximumFractionDigits: 1 });
    const by = new Date(d.t_end * 1000).toLocaleDateString(l, { weekday: "short", day: "numeric", month: "short", ...(d.tz ? { timeZone: d.tz } : {}) }).replace(/[,.]/g, "");
    const short = (a) => `${a.slice(0, 4)}…`;
    let title = es ? `Duelo · ${km} km · ${money(d.stake, l)} USDC cada uno · hasta el ${by}` : `Duel · ${km} km · ${money(d.stake, l)} USDC each · by ${by}`;
    let desc = es
      ? `${short(d.creator)} te desafía: ${km} km hasta el ${by}, ${money(d.stake, l)} USDC cada uno. El que no cumpla le paga al otro. Cada carrera se prueba con conocimiento cero en Stellar.`
      : `${short(d.creator)} challenges you: ${km} km by ${by}, ${money(d.stake, l)} USDC each. Whoever misses pays the other. Every run is proven with zero knowledge on Stellar.`;
    if (v?.outcome) {
      const w = v.sides.find((s) => s.met);
      const o = v.outcome;
      title = es
        ? `Duelo · ${km} km · ${o === "draw" ? "empate: los dos cumplieron" : o === "won" || o === "solo-met" ? `ganó ${short(w.runner)}` : "nadie cumplió"}`
        : `Duel · ${km} km · ${o === "draw" ? "a draw: both made it" : o === "won" || o === "solo-met" ? `${short(w.runner)} won` : "nobody made it"}`;
    } else if (v && !v.waiting) {
      desc = es
        ? `${v.sides.map((s) => `${short(s.runner)} ${(s.proven_m / 1000).toLocaleString(l, { maximumFractionDigits: 1 })} km`).join(" vs ")}. El que no cumpla le paga al otro.`
        : `${v.sides.map((s) => `${short(s.runner)} ${(s.proven_m / 1000).toLocaleString(l, { maximumFractionDigits: 1 })} km`).join(" vs ")}. Whoever misses pays the other.`;
    }
    return { title, desc };
  }
  /** web/dist/duel.html with Open Graph tags and a #boot JSON (the duel as the API returns it). */
  async function page(res, { root, publicUrl, registry }, id, code, lang) {
    const file = join(root, "web/dist/duel.html");
    if (!existsSync(file)) return res.writeHead(404).end("duel page not built (cd web && npx vite build)");
    const d = store.duels[id];
    const v = d && live(d) ? await pub(d, { withCode: code === d.code }).catch(() => null) : null;
    const { title, desc } = v ? meta(d, v, lang) : { title: "Proof of Run · duel", desc: "Whoever misses pays the other. Every run proven with zero knowledge on Stellar." };
    const url = `${publicUrl}/d/${id}${v && code === d.code ? `?code=${encodeURIComponent(code)}` : ""}`;
    const prop = [["og:type", "website"], ["og:site_name", "Proof of Run"], ["og:title", title], ["og:description", desc], ["og:url", url]];
    const name = [["description", desc], ["twitter:card", "summary"], ["twitter:title", title], ["twitter:description", desc]];
    const tags = prop.map(([k, c]) => `<meta property="${k}" content="${escHtml(c)}">`).concat(name.map(([k, c]) => `<meta name="${k}" content="${escHtml(c)}">`)).join("\n  ");
    const boot = JSON.stringify({ id, registry, duel: v }).replace(/</g, "\\u003c");
    const html = readFileSync(file, "utf8")
      .replace(/<title>[^<]*<\/title>/, () => `<title>${escHtml(title)}</title>`)
      .replace(/<meta (?:property="og:[^"]*"|name="(?:description|twitter:[^"]*)") content="[^"]*">\s*/g, "")
      .replace("</head>", () => `  ${tags}\n  <script id="boot" type="application/json">${boot}</script>\n</head>`);
    res.writeHead(v ? 200 : 404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }).end(html);
  }
  /** Handles GET /d/<id>; returns true when it did. */
  function route(req, res, url, ctx) {
    const m = req.method === "GET" && /^\/d\/([a-z0-9]{4,16})\/?$/.exec(url.pathname);
    if (!m) return false;
    page(res, ctx, m[1], url.searchParams.get("code"), url.searchParams.get("lang")).catch((e) => { console.error("duel page", e.message); if (!res.headersSent) res.writeHead(500).end("error"); });
    return true;
  }

  return { api, settleAll, settleDuel, route };
}
