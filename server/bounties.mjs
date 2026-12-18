// Brand bounties: a brand (any wallet) posts "Lucky Run Store pays 5 USDC to each of the first 10 runners who prove
// 21.1 km between Dec 14 and Dec 21". The brand deposits reward × max into ONE Trustless Work single-release escrow
// (escrow/tw.mjs bountyEscrow), signed in its wallet. Runners join with no stake: one Varial signature opens a registry
// challenge whose escrow string is "bounty:<id>" with the bounty's goal and window, and they prove runs as usual.
//
// The server notes when it first sees each challenge met (right after the run lands through POST /api/runs, from the
// judge loop, or when someone opens the bounty page): that is the order of completion. After the window (plus
// BOUNTY_GRACE_S), the judge settles once with dispute + resolve: the reward to each finisher in that order, up to max,
// and the rest back to the brand. Every finisher also gets a bounty stamp (soulbound NFT, kind 4).
//
// Roles, as for sponsors: the judge key is release signer, platform and dispute resolver; the approver, who opens the
// dispute, is the derived approver key (Trustless Work refuses a dispute opened by the dispute resolver).
//
// A bounty can be attached to an event: it takes the event's distance and window, and the event's attendees count too.
// Bounties live in DATA_DIR/bounties.json. server.mjs registers bountyRoutes(...).api, calls settleAll() and watchAll()
// from its judge loop, sawRun() after each run, asks bountyFor(escrow, runner) for challenge cards, and routes /b/….
//
// Goal modes (b.mode), all on the same circuit and registry:
//   "total"   the distance added up over the window, in as many runs as you like (the original bounty);
//   "single"  the whole distance in ONE run. The registry adds runs up, so the judge checks the proofs themselves:
//             POST /api/runs refuses a shorter run on such a challenge (checkRun), every run's proven metres are noted
//             (sawRun, from the proof's public signal the contract verified), and a challenge met in several runs
//             that the server did not relay is checked against the registry's RunProven events (metres per proof);
//             met with no single proof ≥ the goal → not a finisher (singleOk);
//   "tt"      time trial: X km under a time. Each runner opens their own short window inside the bounty's window
//             (the clock starts when they sign, as in goal-form.js), so proving the distance inside it proves the time.
// Branding: the brand's name, an optional logo image (PNG or JPEG only, checked by its magic bytes and served from
// /api/bounties/logo with nosniff: an uploaded SVG is rasterised to PNG in the browser first) and an accent colour.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { bountyEscrow, call, dispute, getEscrow, HORIZON, parseBounty, resolve, USDC } from "../escrow/tw.mjs";
import { judgeKey } from "../escrow/judge.mjs";
import { chainId, readChallenge, registryOf, server as rpcServer } from "../web/src/registry.js";
import { paceLimit, TT_LEAD, TT_MARGIN } from "../web/src/goals.js";
import { approverKey } from "./sponsors.mjs";
import { eventById } from "./events.mjs";
import { KIND, mintStamp, stampsContract } from "./stamps.mjs";

export const VMAX10 = 50; // 3:20 min/km, the app's default pace limit
export const MAX_REWARD = 100, MAX_RUNNERS = 50, MAX_TOTAL = 1000, MAX_WINDOW = 31 * 86400, MAX_JOINED = 500;
/** Seconds after the window closes before the bounty is settled: time to upload the last runs. */
export const BOUNTY_GRACE_S = Number(process.env.BOUNTY_GRACE_S ?? 3600);
const S = 10_000_000;
const round7 = (n) => Math.round(n * S) / S;
const nowS = () => Date.now() / 1000;
const stamp = () => new Date().toISOString();
const text = (s) => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "");

let FILE = null, store = { next: 101, bounties: {} };
const load = (dir) => {
  FILE = join(dir, "bounties.json");
  store = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { next: 101, bounties: {} };
};
const save = () => FILE && writeFileSync(FILE, JSON.stringify(store, null, 1));

/** The bounty a registry challenge's escrow string points at ("bounty:<id>"), or null. */
export const bountyIdOf = (escrow) => { const m = /^bounty:(\d{1,9})$/.exec(String(escrow ?? "")); return m ? Number(m[1]) : null; };
export const termsOf = (b) => ({ goal_m: b.goal_m, t_start: b.t_start, t_end: b.t_end, vmax10: b.vmax10 ?? VMAX10 });
export const MODES = ["total", "single", "tt"];
const modeOf = (b) => (MODES.includes(b.mode) ? b.mode : "total");
const logoUrl = (b) => (b.logoFile ? `/api/bounties/logo?id=${b.id}` : null);

/** A time-trial attempt `c` fits bounty `b`: its own window, inside the bounty's, as long as the target plus margins. */
export function ttFits(b, c) {
  const span = c.t_end - c.t_start;
  return c.t_start >= b.t_start - TT_LEAD && c.t_end <= b.t_end && span >= b.time_s && span <= b.time_s + TT_LEAD + TT_MARGIN + 60;
}
/** "In one run": met with a single proof (runs === 1), or a proof of ≥ the goal on record (`best_m`). Pure. */
export const singleOk = (b, p, c) => c.runs === 1 || (p.best_m ?? 0) >= b.goal_m;

/** The largest single proof on a challenge, from the registry's RunProven events (testnet RPC keeps about a week). */
export async function bestRunFromEvents(challengeId, rpc = rpcServer) {
  const latest = (await rpc.getLatestLedger()).sequence;
  // the event is in the challenge's own registry, keyed by its id on chain (web/src/contracts.js)
  const topics = [[xdr.ScVal.scvSymbol("run_proven").toXDR("base64"), nativeToScVal(BigInt(chainId(challengeId)), { type: "u64" }).toXDR("base64")]];
  const filters = [{ type: "contract", contractIds: [registryOf(challengeId).contract], topics }];
  for (const back of [100_000, 17_000]) { // about 6 days, then about 1 day if the node keeps less
    try {
      // the node scans a slice of ledgers per call: follow the cursor until it stops moving
      let best = 0, r = await rpc.getEvents({ startLedger: Math.max(1, latest - back), filters, limit: 100 });
      for (let page = 0; page < 80; page++) {
        for (const ev of r.events ?? []) {
          const v = scValToNative(typeof ev.value === "string" ? xdr.ScVal.fromXDR(ev.value, "base64") : ev.value);
          best = Math.max(best, Number(v?.meters ?? 0));
        }
        const prev = r.cursor;
        if (!prev) break;
        r = await rpc.getEvents({ cursor: prev, filters, limit: 100 });
        if (r.cursor === prev) break;
      }
      return best;
    } catch { /* out of the node's retention: try a shorter range */ }
  }
  return null;
}
const reward = (b) => b.rewardCents / 100;
const total = (b) => (b.rewardCents * b.max) / 100;

/** Finishers in the order the server saw them finish (ties: who joined first). */
export function finishersOf(b) {
  return b.participants.filter((p) => p.metAt).sort((x, y) => x.metAt.localeCompare(y.metAt) || x.joined.localeCompare(y.joined));
}
/**
 * The payout plan: `reward` to each eligible finisher in order, up to `max`, never above the balance; the rest back
 * to the brand. Pure. `finishers` are addresses in order; amounts in USDC (whole stroops).
 */
export function planPayout({ finishers, rewardCents, max, balance }) {
  let left = Math.round(Number(balance) * S);
  const paid = [];
  for (const address of finishers.slice(0, max)) {
    const amt = Math.min(rewardCents * (S / 100), left);
    if (amt <= 0) break;
    paid.push({ address, amount: amt / S });
    left -= amt;
  }
  return { paid, back: left / S };
}

/** What the public sees of a bounty. */
function pub(b) {
  const fin = finishersOf(b), plan = b.settlement?.plan;
  const winners = plan ? plan.paid.map((x) => x.address) : fin.slice(0, b.max).map((p) => p.runner);
  const ev = b.eventId ? eventById(b.eventId) : null;
  return {
    id: b.id, status: b.status, brand: b.brand, name: b.name, logo: b.logo, logoUrl: logoUrl(b), accent: b.accent ?? null, description: b.description,
    mode: modeOf(b), time_s: b.time_s ?? null,
    goal_m: b.goal_m, t_start: b.t_start, t_end: b.t_end, reward: reward(b), max: b.max, total: total(b),
    escrow: `bounty:${b.id}`, terms: termsOf(b), contractId: b.contractId ?? null, created: b.created,
    event: ev ? { id: ev.id, name: ev.name, public: Boolean(ev.public) } : null,
    asset: { code: "USDC", issuer: USDC.getIssuer() },
    joined: b.participants.length, finished: fin.length, slotsLeft: Math.max(0, b.max - fin.length),
    settleAfter: b.t_end + BOUNTY_GRACE_S,
    participants: b.participants.map((p) => ({ runner: p.runner, joined: p.joined, challengeId: p.challengeId ?? null, via: p.via ?? "bounty", met: Boolean(p.metAt), notSingle: Boolean(p.notSingle), attemptEnd: p.attemptEnd ?? null })),
    finishers: fin.map((p, i) => ({
      rank: i + 1, runner: p.runner, at: p.metAt, challengeId: p.challengeId, paid: winners.includes(p.runner),
      amount: plan ? plan.paid.find((x) => x.address === p.runner)?.amount ?? 0 : null,
      stamp: p.stamp ? { id: p.stamp.id ?? null, tx: p.stamp.tx ?? null, pending: Boolean(p.stamp.pending) } : null,
    })),
    settlement: b.settlement?.resolveTx || b.settlement?.done
      ? { paid: plan?.paid ?? [], back: plan?.back ?? null, disputeTx: b.settlement.disputeTx ?? null, resolveTx: b.settlement.resolveTx ?? null, at: b.settlement.at ?? null, done: b.settlement.done ?? null }
      : null,
  };
}

/** A short summary for a challenge card: the brand, the reward and this runner's place. */
export function bountyFor(escrow, runner) {
  const id = bountyIdOf(escrow), b = id && store.bounties[id];
  if (!id) return null;
  if (!b || b.status === "draft") return { id, missing: true };
  const fin = finishersOf(b), i = fin.findIndex((p) => p.runner === runner), plan = b.settlement?.plan;
  const mine = plan?.paid.find((x) => x.address === runner);
  return {
    id, name: b.name, logo: b.logo, logoUrl: logoUrl(b), accent: b.accent ?? null, mode: modeOf(b), time_s: b.time_s ?? null,
    notSingle: Boolean(b.participants.find((p) => p.runner === runner)?.notSingle),
    reward: reward(b), max: b.max, t_end: b.t_end, status: b.status,
    finished: fin.length, slotsLeft: Math.max(0, b.max - fin.length), place: i >= 0 ? i + 1 : null,
    paid: plan ? (mine ? mine.amount : 0) : null, stamp: fin[i]?.stamp ?? null,
  };
}

export const MAX_LOGO_BYTES = 130_000;
/** The brand's logo from the form: a data URL of a PNG or a JPEG (the page rasterises SVGs to PNG first), checked by
 *  its magic bytes, at most MAX_LOGO_BYTES. Returns { bytes, ext }, null when there is none, or throws. */
export function checkLogoImage(dataUrl) {
  if (dataUrl == null || dataUrl === "") return null;
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
  if (!m) throw new Error("logo: a PNG or JPEG image");
  const bytes = Buffer.from(m[2], "base64");
  if (bytes.length > MAX_LOGO_BYTES) throw new Error("logo: the image is too large");
  const png = bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const jpg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!(png || jpg)) throw new Error("logo: not a PNG or JPEG image");
  return { bytes, ext: png ? "png" : "jpg" };
}

/** Why escrow `e` cannot back bounty `b` (or any Proof of Run bounty, without `b`), or null when it can. */
export function escrowProblem(e, b) {
  const r = e?.roles ?? {}, J = judgeKey().publicKey();
  const t = parseBounty(e?.engagementId);
  if (!e || !t) return "not a Proof of Run bounty escrow";
  if (r.approver !== approverKey().publicKey() || r.releaseSigner !== J || r.disputeResolver !== J || r.platformAddress !== J)
    return "the judge does not hold this escrow's approver, release and dispute roles";
  if (Math.abs(Number(e.amount) - (t.rewardCents * t.max) / 100) > 1e-7) return "the escrow's amount is not reward × runners";
  if (b && (r.receiver !== b.brand || r.serviceProvider !== b.brand || t.id !== b.id || t.goal_m !== b.goal_m || t.t_start !== b.t_start
    || t.t_end !== b.t_end || t.rewardCents !== b.rewardCents || t.max !== b.max || e.engagementId !== b.engagementId))
    return "the escrow does not match this bounty";
  return null;
}

async function usdcOf(address) {
  const acc = await HORIZON.loadAccount(address).catch(() => null);
  const x = acc?.balances.find((y) => y.asset_code === "USDC" && y.asset_issuer === USDC.getIssuer());
  return x ? Number(x.balance) : null; // null: no account or no trustline
}
async function ensureAccount(kp) {
  if (await HORIZON.loadAccount(kp.publicKey()).then(() => true, () => false)) return;
  await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
}
/** Polls the escrow until the deposit is in it (Trustless Work's indexer can lag a few seconds behind the chain). */
async function fundedEscrow(contractId, amount, tries = 6) {
  for (let i = 0; i < tries; i++) {
    const e = await getEscrow(contractId).catch(() => null);
    if (e && Number(e.balance) >= amount - 1e-7) return e;
    if (i < tries - 1) await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}

// ---------- who finished, and when the server saw it ----------
/** Does registry challenge `c` complete bounty `b` for participant `p`? */
export function completes(b, p, c) {
  if (!c || !c.met || c.runner !== p.runner) return false;
  if (p.via === "event") return c.goal_m >= b.goal_m && c.t_start === b.t_start && c.t_end === b.t_end;
  if (c.escrow !== `bounty:${b.id}` || c.goal_m !== b.goal_m || c.vmax10 !== termsOf(b).vmax10) return false;
  if (modeOf(b) === "tt") return ttFits(b, c);
  if (c.t_start !== b.t_start || c.t_end !== b.t_end) return false;
  return modeOf(b) !== "single" || singleOk(b, p, c);
}
/** An event bounty: the event's attendees with a challenge count as participants. */
function mergeEventAttendees(b) {
  const ev = b.eventId ? eventById(b.eventId) : null;
  if (!ev) return false;
  let changed = false;
  for (const a of ev.attendees) {
    if (!a.challengeId || b.participants.some((p) => p.runner === a.runner)) continue;
    b.participants.push({ runner: a.runner, joined: a.joined ?? stamp(), challengeId: a.challengeId, via: "event" });
    changed = true;
  }
  return changed;
}
const lastWatch = new Map(); // bounty id -> ms
/** Reads the unmet participants' challenges and records who finished, now. Chain reads only (no transaction). */
export async function watch(b, { force = false } = {}) {
  if (b.status !== "open" || (!force && Date.now() - (lastWatch.get(b.id) ?? 0) < 20_000)) return;
  lastWatch.set(b.id, Date.now());
  let changed = mergeEventAttendees(b);
  for (const p of b.participants) {
    if (p.metAt || !p.challengeId) continue;
    if (p.notSingle) continue;
    const c = await readChallenge(p.challengeId, judgeKey().publicKey()).catch(() => null);
    // "in one run", met over several proofs the server did not relay: look at the proofs on chain
    if (c?.met && modeOf(b) === "single" && p.via !== "event" && !singleOk(b, p, c)) {
      const best = await bestRunFromEvents(p.challengeId).catch(() => null);
      if (best != null) { p.best_m = Math.max(p.best_m ?? 0, best); changed = true; }
      if (best != null && !singleOk(b, p, c)) { p.notSingle = true; continue; } // met by adding runs: does not count
    }
    if (completes(b, p, c)) { p.metAt = stamp(); changed = true; }
  }
  if (changed) save();
}
/** Right after a run lands: note the run's proven metres (a "single run" bounty), and if it completed a bounty
 *  challenge, the time (no chain read: `c` is the result). */
export function sawRun(challengeId, c, meters = null) {
  for (const b of Object.values(store.bounties)) {
    if (b.status !== "open") continue;
    const p = b.participants.find((x) => x.challengeId === Number(challengeId));
    if (!p) continue;
    if (Number.isInteger(meters)) { p.best_m = Math.max(p.best_m ?? 0, meters); save(); }
    if (c?.met && !p.metAt && completes(b, p, c)) { p.metAt = stamp(); save(); }
  }
}
/** Before a run is submitted: a "single run" bounty refuses a run shorter than the goal (it would add up instead). */
export function runProblem(challengeId, meters) {
  for (const b of Object.values(store.bounties)) {
    if (b.status !== "open" || modeOf(b) !== "single") continue;
    const p = b.participants.find((x) => x.challengeId === Number(challengeId) && x.via !== "event");
    if (p && meters < b.goal_m)
      return `this bounty counts one run of ${(b.goal_m / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} km; this proof has ${(meters / 1000).toLocaleString("en", { maximumFractionDigits: 2 })} km. Upload the whole run.`;
  }
  return null;
}

// ---------- settlement ----------
const settling = new Set();
const txOf = (r) => r?.hash ?? r?.txHash ?? r?.transactionHash ?? null;

/** Bounty stamps (kind 4) for every finisher; pending ones (no contract yet) are retried on the next pass. */
async function stampFinishers(b, log) {
  if (!stampsContract()) return;
  const title = `${b.name} · ${(b.goal_m / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} km bounty`;
  for (const p of finishersOf(b)) {
    if (p.stamp && !p.stamp.pending) continue;
    try {
      p.stamp = { ...(await mintStamp({ to: p.runner, kind: KIND.bounty, refId: b.id, title, date: b.t_start })), at: stamp() };
      save();
      log(stamp(), `bounty ${b.id}: stamp for ${p.runner} (${p.stamp.tx ?? (p.stamp.duplicate ? "already held" : "pending")})`);
    } catch (e) { log(stamp(), `bounty ${b.id}: stamp for ${p.runner} failed (${e.message})`); }
  }
}

/**
 * Settles one bounty if its window (plus `graceS`) is over. Idempotent: the plan is frozen in bounties.json before
 * the first transaction and each step checks the escrow's flags first, so a settlement cut halfway resumes.
 */
export async function settleBounty(b, { log = console.log, graceS = BOUNTY_GRACE_S, now = nowS() } = {}) {
  if (!["open", "settling"].includes(b.status) || now < b.t_end + graceS || settling.has(b.id)) return null;
  settling.add(b.id);
  const kp = judgeKey();
  try {
    if (!b.settlement?.plan) {
      await watch(b, { force: true }); // last look: anyone who finished but was not seen yet is noted now, in order
      const e = await getEscrow(b.contractId);
      const why = escrowProblem(e, b);
      if (why) throw new Error(why);
      if (e.flags?.resolved || e.flags?.released) {
        b.status = "settled"; b.settlement = { done: "already settled on chain", at: stamp() }; save();
        return pub(b);
      }
      // a reward needs a USDC trustline: a finisher without one gives the slot to the next in line
      const eligible = [];
      for (const p of finishersOf(b)) {
        if ((await usdcOf(p.runner)) === null) { p.noTrustline = true; continue; }
        eligible.push(p.runner);
      }
      const balance = round7(Number(e.balance));
      if (!(balance > 0)) throw new Error(`nothing to settle (balance ${e.balance})`);
      b.settlement = { plan: { ...planPayout({ finishers: eligible, rewardCents: b.rewardCents, max: b.max, balance }), balance, at: stamp() } };
      b.status = "settling";
      save();
      log(stamp(), `bounty ${b.id}: ${b.settlement.plan.paid.length} finisher(s) paid ${reward(b)} USDC, ${b.settlement.plan.back} back to the brand`);
    }
    const { paid, back } = b.settlement.plan;
    let e = await getEscrow(b.contractId);
    if (!e.flags?.resolved) {
      if (!e.flags?.disputed) {
        await ensureAccount(approverKey());
        b.settlement.disputeTx = txOf(await dispute(b.contractId, approverKey()));
        save();
      }
      const distributions = [...paid, { address: b.brand, amount: back }].filter((d) => d.amount > 0);
      b.settlement.resolveTx = txOf(await resolve(b.contractId, distributions, kp));
      save();
    }
    b.status = "settled";
    b.settlement.at = stamp();
    save();
    log(stamp(), `bounty ${b.id}: settled (${b.settlement.resolveTx})`);
    await stampFinishers(b, log);
    return pub(b);
  } finally { settling.delete(b.id); }
}

/** For scripts: load DATA_DIR/bounties.json, settle one bounty now (graceS 0 by default), and return its public view. */
export async function settleBountyNow(dataDir, id, { graceS = 0, log = console.log } = {}) {
  load(dataDir);
  const b = store.bounties[Number(id)];
  if (!b) throw new Error(`bounty ${id} not found`);
  await settleBounty(b, { graceS, log });
  return pub(b);
}

/**
 * The API routes and the page. `need(ok, msg)` throws a 400, `isG` / `isC` check G… and C… addresses,
 * `track(challengeId, meta)` lists a bounty challenge with the runner's other challenges, and `noJudge` stops
 * settleAll() from touching escrows (a test server).
 */
export function bountyRoutes({ dataDir, need, isG, isC, track, noJudge }) {
  load(dataDir);
  const find = (id) => {
    const b = store.bounties[Number(id)];
    need(b && b.status !== "draft", "bounty not found");
    return b;
  };

  /** The judge's half: note finishers, settle the bounties that are over, retry pending stamps. */
  async function settleAll({ log = console.log, force = false } = {}) {
    if (noJudge && !force) return;
    for (const b of Object.values(store.bounties)) {
      try {
        if (b.status === "open" && nowS() <= b.t_end + 600) await watch(b);
        if (["open", "settling"].includes(b.status)) await settleBounty(b, { log });
        if (b.status === "settled" && finishersOf(b).some((p) => !p.stamp || p.stamp.pending)) await stampFinishers(b, log);
      } catch (e) { log(stamp(), `bounty ${b.id}: settlement paused (${e.message})`); }
    }
  }

  const api = {
    /** Step 1: reserve the bounty and return its escrow, unsigned (the brand signs; nothing is deposited yet). */
    "POST /api/bounties": async (q) => {
      const name = text(q.name), logo = text(q.logo), description = text(q.description);
      need(isG(q.brand), "brand must be a Stellar account (G...)");
      need(name.length >= 2 && name.length <= 40, "brand name: 2 to 40 characters");
      let image = null;
      try { image = checkLogoImage(q.logoData); } catch (e) { need(false, e.message); }
      need([...logo].length >= (image ? 0 : 1) && [...logo].length <= 4, "logo: 1 to 4 characters, or an image");
      need(q.accent == null || q.accent === "" || /^#[0-9a-f]{6}$/i.test(q.accent), "accent: a colour like #1e90ff");
      const mode = q.mode ?? "total";
      need(MODES.includes(mode), "mode: total, single or tt");
      need(mode === "total" || q.eventId == null || q.eventId === "", "an event bounty counts the event's run as it is (mode total)");
      need(description.length <= 200, "rules: up to 200 characters");
      const rewardN = Number(q.reward), max = Number(q.max);
      need(rewardN >= 0.1 && rewardN <= MAX_REWARD && Math.abs(rewardN * 100 - Math.round(rewardN * 100)) < 1e-9, `reward: 0.10 to ${MAX_REWARD} USDC, in cents`);
      need(Number.isInteger(max) && max >= 1 && max <= MAX_RUNNERS, `runners: 1 to ${MAX_RUNNERS}`);
      const rewardCents = Math.round(rewardN * 100);
      need((rewardCents * max) / 100 <= MAX_TOTAL, `reward × runners: up to ${MAX_TOTAL} USDC`);
      let goal_m = q.goal_m, t_start = q.t_start, t_end = q.t_end, eventId = null;
      if (q.eventId != null && q.eventId !== "") {
        const ev = eventById(q.eventId);
        need(ev, "event not found");
        need(ev.public || ev.organizer === q.brand, "only a public event (or your own) can carry a bounty");
        need(!ev.stake, "a club-pool event cannot carry a bounty yet");
        ({ distance_m: goal_m, starts: t_start, ends: t_end } = ev);
        eventId = ev.id;
      }
      need([goal_m, t_start, t_end].every(Number.isInteger), "goal_m, t_start and t_end must be whole numbers");
      need(goal_m >= 1000 && goal_m <= 1_000_000, "distance: 1 to 1000 km");
      need(t_end > nowS() + 60, "the bounty must end in the future");
      need(t_end - t_start >= 600 && t_end - t_start <= MAX_WINDOW, "the window must last between 10 minutes and 31 days");
      need(t_start > nowS() - 7 * 86400 && t_start < nowS() + 365 * 86400, "the bounty must start within the next year");
      let time_s = null, vmax10 = VMAX10;
      if (mode === "tt") {
        time_s = q.time_s;
        need(Number.isInteger(time_s) && time_s >= 300 && time_s <= 86400, "time trial: a target time between 5 minutes and 24 hours");
        need(t_end - t_start >= time_s + TT_LEAD + TT_MARGIN, "time trial: the window must be longer than the target time");
        const lim = paceLimit("run", goal_m, time_s, VMAX10);
        need(!lim.error, "time trial: that target is faster than any runner");
        vmax10 = lim.vmax10;
      }
      const cents = rewardCents * max, has = await usdcOf(q.brand);
      need(has !== null, "the brand account has no USDC trustline yet");
      need(has * 100 >= cents - 1e-6, `the brand account holds ${has} USDC; the bounty needs ${cents / 100}`);
      const id = store.next++;
      const judge = judgeKey().publicKey();
      const payload = bountyEscrow({ id, terms: { goal_m, t_start, t_end }, rewardCents, max, brand: q.brand, name, judge, approver: approverKey().publicKey(), nonce: `n${Date.now()}` });
      const b = { id, status: "draft", brand: q.brand, name, logo, description, goal_m, t_start, t_end, rewardCents, max, eventId, engagementId: payload.engagementId, created: stamp(), participants: [] };
      if (mode !== "total") b.mode = mode;
      if (time_s) { b.time_s = time_s; b.vmax10 = vmax10; }
      if (q.accent) b.accent = q.accent.toLowerCase();
      const r = await call("POST", "/deployer/single-release", payload);
      if (image) {
        mkdirSync(join(dataDir, "bounty-logos"), { recursive: true });
        b.logoFile = `${id}.${image.ext}`;
        writeFileSync(join(dataDir, "bounty-logos", b.logoFile), image.bytes);
      }
      store.bounties[id] = b;
      save();
      return { id, unsignedTransaction: r.unsignedTransaction, engagementId: payload.engagementId };
    },

    /** Step 2: the deposit (the brand signs the transfer of reward × runners). */
    "POST /api/bounties/fund": async ({ id, brand, contractId }) => {
      const b = store.bounties[Number(id)];
      need(b, "bounty not found");
      need(isG(brand) && brand === b.brand, "only the brand that created this bounty can fund it");
      need(isC(contractId), "contractId required");
      need(b.status === "draft" || b.contractId === contractId, "this bounty is already funded");
      const e = await getEscrow(contractId).catch(() => null);
      const why = escrowProblem(e, b);
      need(!why, why);
      b.contractId = contractId;
      save();
      if (Number(e.balance) >= total(b) - 1e-7) return { funded: true, contractId };
      const r = await call("POST", "/escrow/single-release/fund-escrow", { contractId, signer: brand, amount: total(b) });
      return { unsignedTransaction: r.unsignedTransaction, contractId };
    },

    /** Step 3: once the deposit is in, the bounty opens. */
    "POST /api/bounties/confirm": async ({ id }) => {
      const b = store.bounties[Number(id)];
      need(b, "bounty not found");
      if (b.status !== "draft") return pub(b);
      need(b.contractId, "fund the bounty first");
      const e = await fundedEscrow(b.contractId, total(b));
      need(e, `not funded yet: the escrow needs ${total(b)} USDC`);
      const why = escrowProblem(e, b);
      need(!why, why);
      need(!e.flags?.disputed && !e.flags?.resolved && !e.flags?.released, "this escrow is already settled");
      b.status = "open";
      b.opened = stamp();
      save();
      return pub(b);
    },

    /** Open and settled bounties, newest first (drafts stay private). */
    "GET /api/bounties": async () =>
      Object.values(store.bounties).filter((b) => b.status !== "draft").sort((a, b) => b.t_end - a.t_end).slice(0, 30)
        .map((b) => { const { participants: _p, finishers, settlement: _s, ...rest } = pub(b); return { ...rest, finishers: finishers.length }; }),

    "GET /api/bounty": async (_b, q) => {
      const b = find(q.get("id"));
      // a cheap refresh while it runs (chain reads only), throttled; the page polls every 30 s
      if (b.status === "open" && nowS() <= b.t_end + BOUNTY_GRACE_S) watch(b).catch(() => {});
      return pub(b);
    },

    /** Join: the runner's registry challenge for this bounty ("bounty:<id>", the bounty's goal and window). */
    "POST /api/bounties/join": async ({ id, runner, challengeId }) => {
      const b = find(id);
      need(isG(runner), "runner must be a Stellar account (G...)");
      need(Number.isInteger(challengeId) && challengeId > 0, "challengeId required");
      let p = b.participants.find((x) => x.runner === runner);
      if (p?.challengeId === challengeId) return pub(b);
      need(!p?.metAt, "you already finished this bounty");
      need(b.status === "open" && nowS() < b.t_end, "this bounty is over");
      need(p || b.participants.length < MAX_JOINED, "this bounty is full");
      const c = await readChallenge(challengeId, judgeKey().publicKey());
      need(c.runner === runner, "that challenge belongs to another runner");
      need(c.escrow === `bounty:${b.id}`, "that challenge was not opened for this bounty");
      need(c.goal_m === b.goal_m && c.vmax10 === termsOf(b).vmax10 && (modeOf(b) === "tt" ? ttFits(b, c) : c.t_start === b.t_start && c.t_end === b.t_end), "that challenge's terms are not the bounty's");
      if (modeOf(b) === "tt" && p?.challengeId && !p.metAt) need(nowS() > (p.attemptEnd ?? 0), "your attempt is still running: prove it, or wait until its clock stops");
      if (!p) { p = { runner, joined: stamp() }; b.participants.push(p); }
      p.challengeId = challengeId;
      p.via = "bounty";
      if (modeOf(b) === "tt") p.attemptEnd = c.t_end; // a time trial: one attempt at a time, a new one after the clock stops
      if (completes(b, p, c)) p.metAt = stamp();
      track(challengeId, { escrow: c.escrow, runner, bounty: b.id });
      save();
      return pub(b);
    },
  };

  /** /b/<id> and /b/new: web/dist/bounty.html with Open Graph tags and a #boot JSON. */
  function route(req, res, url, { root, publicUrl, registry }) {
    if (req.method === "GET" && url.pathname === "/api/bounties/logo") {
      const b = store.bounties[Number(url.searchParams.get("id"))];
      const file = b?.logoFile && join(dataDir, "bounty-logos", b.logoFile);
      if (!file || !existsSync(file)) { res.writeHead(404).end("no logo"); return true; }
      // only PNG or JPEG bytes ever reach this folder (checkLogoImage); nosniff keeps browsers from guessing otherwise
      res.writeHead(200, { "Content-Type": b.logoFile.endsWith(".png") ? "image/png" : "image/jpeg", "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" })
        .end(readFileSync(file));
      return true;
    }
    const m = req.method === "GET" && /^\/b\/(new|\d{1,9})\/?$/.exec(url.pathname);
    if (!m) return false;
    const file = join(root, "web/dist/bounty.html");
    if (!existsSync(file)) { res.writeHead(404).end("bounty page not built (cd web && npx vite build)"); return true; }
    const isNew = m[1] === "new", b = isNew ? null : store.bounties[Number(m[1])];
    const open = b && b.status !== "draft";
    const { title, desc } = isNew ? { title: "Proof of Run · crear una recompensa", desc: "Para marcas: paga USDC a los corredores que prueben una distancia en Stellar. El depósito queda en un escrow de Trustless Work." } : og(open ? b : null);
    const tags = [["og:type", "website"], ["og:site_name", "Proof of Run"], ["og:title", title], ["og:description", desc], ["og:url", `${publicUrl}/b/${m[1]}`]]
      .map(([k, c]) => `<meta property="${k}" content="${escHtml(c)}">`)
      .concat([["description", desc], ["twitter:card", "summary"], ["twitter:title", title], ["twitter:description", desc]].map(([k, c]) => `<meta name="${k}" content="${escHtml(c)}">`))
      .join("\n  ");
    const boot = JSON.stringify({ id: isNew ? null : Number(m[1]), isNew, registry, judge: judgeKey().publicKey(), bounty: open ? pub(b) : null }).replace(/</g, "\\u003c");
    const html = readFileSync(file, "utf8")
      .replace(/<title>[^<]*<\/title>/, () => `<title>${escHtml(title)}</title>`)
      .replace(/<meta (?:property="og:[^"]*"|name="(?:description|twitter:[^"]*)") content="[^"]*">\s*/g, "")
      .replace("</head>", () => `  ${tags}\n  <script id="boot" type="application/json">${boot}</script>\n</head>`);
    res.writeHead(isNew || open ? 200 : 404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }).end(html);
    return true;
  }

  return { api, settleAll, route };
}

// ---------- Open Graph ----------
const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const kmEs = (m) => (m / 1000).toLocaleString("es-CL", { maximumFractionDigits: 1 });
const usdEs = (n) => Number(n).toLocaleString("es-CL", { maximumFractionDigits: 2 });
/** "Recompensa · 21,1 km · 5 USDC × 10 corredores · Lucky Run Store" (Spanish: the links travel in Chilean chats). */
export function og(b) {
  if (!b) return { title: "Proof of Run · recompensa", desc: "Una marca paga USDC a los corredores que prueben una distancia en Stellar, con conocimiento cero." };
  const title = `Recompensa · ${kmEs(b.goal_m)} km · ${usdEs(reward(b))} USDC × ${b.max} corredor${b.max === 1 ? "" : "es"} · ${b.name}`;
  const day = (s) => new Date(s * 1000).toLocaleDateString("es-CL", { day: "numeric", month: "short", timeZone: "America/Santiago" }).replace(/\./g, "");
  const fin = finishersOf(b).length, left = Math.max(0, b.max - fin);
  const state = b.status === "settled" ? `Liquidada: ${Math.min(fin, b.max)} corredor${Math.min(fin, b.max) === 1 ? "" : "es"} cobraron.`
    : nowS() > b.t_end ? "Terminó: se liquida sola en Stellar." : `Quedan ${left} cupo${left === 1 ? "" : "s"}.`;
  const how = modeOf(b) === "single" ? " en una sola carrera" : modeOf(b) === "tt" ? ` en menos de ${Math.round((b.time_s ?? 0) / 60)} min` : "";
  const desc = `${b.name} paga ${usdEs(reward(b))} USDC a cada uno de los primeros ${b.max} corredores que prueben ${kmEs(b.goal_m)} km${how} entre el ${day(b.t_start)} y el ${day(b.t_end)}. ${state} Únete con Varial; cada km se prueba con conocimiento cero en Stellar.`;
  return { title, desc };
}
