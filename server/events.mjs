// Events: races and social runs an organizer creates and shares by invite link. Each attendee opens a registry
// challenge whose escrow string is "event:<id>" (no stake, no Trustless Work escrow), proves the run with the usual
// ZK flow, and gets an attendance stamp (soulbound NFT, kind 2); the organizer gets an organizer stamp (kind 3) when
// the first attendee checks in. Events live in DATA_DIR/events.json.
//
// server.mjs registers eventRoutes(...) next to its own API, serves /e/<id> with serveEventPage(), and asks
// eventFor(escrow, runner) whether a challenge belongs to an event (so it skips the escrow lookup for it).
//
// Club pool (server/pool.mjs): an event with a stake. Each attendee's challenge then points at the attendee's own
// Trustless Work escrow instead of "event:<id>"; this file keeps the link (attendee.escrow) and recognizes the
// challenge by it. The check-in loop settles the pool once the event is over.
import { createHmac, randomBytes, randomInt } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { judgeKey } from "../escrow/judge.mjs";
import { readChallenge } from "../web/src/registry.js";
import { KIND, mintStamp, stampsContract } from "./stamps.mjs";
import { checkStakedChallenge, poolOf, poolPub, poolRoutes, settlePool, validStake, MAX_POOL_STAKE } from "./pool.mjs";

const KINDS = { race: "Race", marathon: "Marathon", trail: "Trail run", social: "Social run", club: "Club training" };
const KINDS_ES = { race: "Carrera", marathon: "Maratón", trail: "Trail", social: "Salida social", club: "Entrenamiento de club" };
// The collectible every attendee takes home (web/src/medal.js draws it): a color and an icon, picked by the organizer.
export const MEDAL_COLORS = ["volt", "sunset", "ocean", "violet", "magenta", "gold", "mint", "ember"];
export const MEDAL_ICONS = ["shoe", "flag", "mountain", "sun", "moon", "bolt", "heart", "star", "wave", "tree", "city", "trophy"];
const KIND_MEDAL = { race: ["volt", "flag"], marathon: ["gold", "trophy"], trail: ["mint", "mountain"], social: ["sunset", "sun"], club: ["violet", "bolt"] };
export const medalOf = (ev) => ev.medal ?? { color: KIND_MEDAL[ev.kind]?.[0] ?? "volt", icon: KIND_MEDAL[ev.kind]?.[1] ?? "shoe" };
function checkMedal(m) {
  if (m == null) return null;
  if (typeof m !== "object" || !MEDAL_COLORS.includes(m.color) || !MEDAL_ICONS.includes(m.icon)) throw new Error(`medal: a color (${MEDAL_COLORS.join(", ")}) and an icon (${MEDAL_ICONS.join(", ")})`);
  return { color: m.color, icon: m.icon };
}
/** The order in which attendees got their stamp: 1 for the first. Each collectible is "#3 of 40". */
export function editions(ev) {
  const got = ev.attendees.filter((a) => a.stamped).sort((x, y) => String(x.stamped.at ?? "").localeCompare(String(y.stamped.at ?? "")));
  return new Map(got.map((a, i) => [a.runner, i + 1]));
}
// Check-in at the meeting point: the organizer's phone shows a QR that changes every 30 s; scanning it during the event
// gives the stamp, no run to prove (social runs, club trainings). The code is an HMAC of the event's private door key.
const DOOR_EVERY = 30;
const doorCode = (ev, slot) => createHmac("sha256", ev.door).update(`${ev.id}:${slot}`).digest("hex").slice(0, 8);
const doorOpen = (ev, t = Date.now() / 1000) => t >= meetOf(ev) - 2 * 3600 && t <= ev.ends + 3600;
const VMAX10 = 50; // 3:20 min/km, the app's default pace limit
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o, 1/l/i: codes get read aloud and retyped
const MAX_WINDOW = 14 * 86400;

let FILE = null, store = { next: 101, events: {} }; // ids from 101: test events 1-3 already hold stamps on testnet
const load = (dir) => {
  FILE = join(dir, "events.json");
  store = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { next: 101, events: {} };
};
const save = () => writeFileSync(FILE, JSON.stringify(store, null, 1));
const code10 = () => Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const text = (s) => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "");
const validTz = (tz) => { try { return typeof tz === "string" && tz.length < 60 && Boolean(new Intl.DateTimeFormat("en", { timeZone: tz })); } catch { return false; } };

/** The place picked on the map: { lat, lon, address } (6 decimals, address up to 160 characters), null, or throws. */
export function checkGeo(g) {
  if (g == null) return null;
  const lat = Number(g.lat), lon = Number(g.lon), address = text(g.address ?? "");
  if (typeof g !== "object" || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error("geo: lat and lon must be numbers on the map");
  if (address.length > 160) throw new Error("geo: the address is up to 160 characters");
  return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, address };
}

/** The event a registry challenge's escrow string points at ("event:<id>"), or null. */
export const eventIdOf = (escrow) => { const m = /^event:(\d{1,9})$/.exec(String(escrow ?? "")); return m ? Number(m[1]) : null; };
const terms = (ev) => ({ goal_m: ev.distance_m, t_start: ev.starts, t_end: ev.ends, vmax10: VMAX10 });
/** The escrow string an attendee's registry challenge must carry: "event:<id>", or their pool escrow's contract id. */
const escrowOf = (ev, a) => (ev.stake ? a?.escrow ?? null : `event:${ev.id}`);
/** The staked event (and attendee) whose pool escrow is `escrow`, for `runner`. */
function poolEventOf(escrow, runner) {
  if (typeof escrow !== "string" || !escrow.startsWith("C")) return null;
  for (const ev of Object.values(store.events)) {
    if (!ev.stake) continue;
    const a = ev.attendees.find((x) => x.escrow === escrow && x.runner === runner);
    if (a) return ev;
  }
  return null;
}

/** What the public sees of an event. The invite code only goes to whoever already has it. */
function pub(ev, { withCode = false } = {}) {
  const { code, attendees, organizerStamp, pool: _pool, door, ...rest } = ev;
  const ed = editions(ev);
  return {
    ...rest, ...(withCode ? { code } : {}), medal: medalOf(ev), door: Boolean(door), escrow: ev.stake ? null : `event:${ev.id}`, terms: terms(ev),
    stake: Number(ev.stake ?? 0), pool: poolPub(ev),
    attendees: attendees.map((a) => ({ runner: a.runner, joined: a.joined, challengeId: a.challengeId ?? null, stamped: a.stamped ?? null, edition: ed.get(a.runner) ?? null, via: a.via ?? null, ...poolOf(ev, a) })),
    count: attendees.length, stamps: attendees.filter((a) => a.stamped).length,
    organizerStamp: organizerStamp ?? null,
  };
}

/** The events an organizer runs (a club's coach), public view with their invite codes: for the club's members. */
export const eventsBy = (organizer) => Object.values(store.events).filter((ev) => ev.organizer === organizer).map((ev) => pub(ev, { withCode: true }));
/** One stored event (read-only use: brand bounties attached to an event read its terms and attendees). */
export const eventById = (id) => store.events[Number(id)] ?? null;
/** The meeting time shown to people: `meet` when the counting window is wider (the whole day, the whole week), else the start. */
export const meetOf = (ev) => ev.meet ?? ev.starts;

/** A short summary for a challenge card: the event's name and window, and this runner's stamp. */
export function eventFor(escrow, runner) {
  let id = eventIdOf(escrow), ev = id && store.events[id];
  if (!id) { ev = poolEventOf(escrow, runner); if (!ev) return null; id = ev.id; }
  if (!ev) return { id, missing: true };
  if (ev.stake && escrow === `event:${id}`) return null; // a staked event only counts challenges on its pool escrows
  const a = ev.attendees.find((x) => x.runner === runner);
  const pool = ev.stake ? { ...poolPub(ev), mine: a?.payout ?? null } : null;
  return { id, name: ev.name, kind: ev.kind, starts: ev.starts, ends: ev.ends, meet: meetOf(ev), distance_m: ev.distance_m, place: ev.place, tz: ev.tz ?? null, stamped: a?.stamped ?? null, pool, medal: medalOf(ev), edition: editions(ev).get(runner) ?? null, count: ev.attendees.length };
}

/** "Social run · 10 km · Sat Dec 13 07:00 · Parque Bicentenario", in the organizer's time zone. */
export function eventLine(ev, lang = "en") {
  const es = lang === "es";
  const kind = (es ? KINDS_ES : KINDS)[ev.kind];
  const km = (ev.distance_m / 1000).toLocaleString(es ? "es-CL" : "en", { maximumFractionDigits: 1 });
  const opts = { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", ...(ev.tz ? { timeZone: ev.tz } : {}) };
  const when = new Date(meetOf(ev) * 1000).toLocaleString(es ? "es-CL" : "en-US", opts).replace(/,/g, "").replace(/\./g, "");
  return [kind, `${km} km`, when, ev.place].filter(Boolean).join(" · ");
}

// ---------- check-in: the run is proven on the event's registry challenge, so the attendee gets a stamp ----------
const busy = new Set();
async function checkin(ev, runner, challengeId, need) {
  const key = `${ev.id}:${runner}`;
  need(!busy.has(key), "a check-in for this runner is already running");
  busy.add(key);
  try {
    const a = ev.attendees.find((x) => x.runner === runner);
    need(a, "this runner has not joined the event");
    if (a.stamped) return { already: true, stamped: a.stamped };
    const c = await readChallenge(challengeId, judgeKey().publicKey());
    need(c.runner === runner, "that challenge belongs to another runner");
    need(c.escrow === escrowOf(ev, a), "that challenge was not opened for this event");
    need(c.t_start === ev.starts && c.t_end === ev.ends, "that challenge's window is not the event's");
    need(c.goal_m === ev.distance_m, "that challenge's distance is not the event's");
    need(c.met, `not proven yet: ${c.proven_m} of ${c.goal_m} m`);
    a.challengeId = challengeId;
    a.met = true;
    return await stampAttendee(ev, a);
  } finally { busy.delete(key); }
}
/** The attendance stamp for `a` (and the organizer's, with the first one). */
async function stampAttendee(ev, a) {
  const title = ev.name.slice(0, 60);
  const s = await mintStamp({ to: a.runner, kind: KIND.attendance, refId: ev.id, title, date: ev.starts });
  a.stamped = { ...s, at: new Date().toISOString() };
  save();
  if (!ev.organizerStamp) {
    ev.organizerStamp = { pending: true, at: new Date().toISOString() }; // claimed before the await: minted once
    save();
    try { ev.organizerStamp = { ...(await mintStamp({ to: ev.organizer, kind: KIND.organizer, refId: ev.id, title, date: ev.starts })), at: new Date().toISOString() }; }
    catch (e) { console.error("organizer stamp", ev.id, e.message); }
    save();
  }
  return { stamped: a.stamped, organizerStamp: ev.organizerStamp, edition: editions(ev).get(a.runner) };
}

/** Stamps recorded as pending (no contract yet) are minted once STAMPS_CONTRACT is set. */
async function mintPending() {
  if (!stampsContract()) return;
  for (const ev of Object.values(store.events)) {
    for (const a of ev.attendees) {
      if (!a.stamped?.pending) continue;
      try { a.stamped = { ...(await mintStamp({ to: a.runner, kind: KIND.attendance, refId: ev.id, title: ev.name.slice(0, 60), date: ev.starts })), at: new Date().toISOString() }; save(); }
      catch (e) { console.error("stamp", ev.id, a.runner, e.message); }
    }
    if (ev.organizerStamp?.pending) {
      try { ev.organizerStamp = { ...(await mintStamp({ to: ev.organizer, kind: KIND.organizer, refId: ev.id, title: ev.name.slice(0, 60), date: ev.starts })), at: new Date().toISOString() }; save(); }
      catch (e) { console.error("organizer stamp", ev.id, e.message); }
    }
  }
}

const lastLook = new Map(); // event:runner -> ms of the last registry read, at most one per 25 s
/** The judge's half for events: attendees whose challenge is met get checked in. */
export async function checkinAll(log = console.log) {
  for (const ev of Object.values(store.events)) {
    for (const a of ev.attendees) {
      if (a.stamped || !a.challengeId) continue;
      const k = `${ev.id}:${a.runner}`;
      if (Date.now() - (lastLook.get(k) ?? 0) < 25_000) continue;
      lastLook.set(k, Date.now());
      try {
        const c = await readChallenge(a.challengeId, judgeKey().publicKey());
        if (!c.met) continue;
        const r = await checkin(ev, a.runner, a.challengeId, (ok, msg) => { if (!ok) throw new Error(msg); });
        log(new Date().toISOString(), `event ${ev.id}: stamped ${a.runner} (${r.stamped?.pending ? "pending mint" : r.stamped?.tx})`);
      } catch (e) { log(new Date().toISOString(), `event ${ev.id}: check-in ${a.runner} skipped (${e.message})`); }
    }
  }
  await mintPending();
  await settleAll({ log });
}

/** Club pools: settle every staked event whose window (plus the grace period) is over. */
export async function settleAll({ log = console.log, graceS } = {}) {
  for (const ev of Object.values(store.events)) {
    if (!ev.stake || ev.pool?.settled) continue;
    try {
      const r = await settlePool(ev, { save, terms, log, ...(graceS === undefined ? {} : { graceS }) });
      if (r?.settled) log(new Date().toISOString(), `pool ${ev.id}: settled (${r.finishers ?? 0} finisher(s), ${r.missed ?? 0} missed)`);
    } catch (e) { log(new Date().toISOString(), `pool ${ev.id}: settlement paused (${e.message})`); }
  }
}
/** For scripts: load DATA_DIR/events.json, settle one event now (graceS 0 by default), and return its public view. */
export async function settleEventNow(dataDir, id, { graceS = 0, log = console.log } = {}) {
  load(dataDir);
  const ev = store.events[Number(id)];
  if (!ev) throw new Error(`event ${id} not found`);
  await settlePool(ev, { save, terms, log, graceS });
  return pub(ev);
}

/** Right after a run lands on an event challenge: check the runner in a few seconds later instead of within 30 s. */
export function checkinSoon(challengeId, log = console.log) {
  for (const ev of Object.values(store.events)) {
    const a = ev.attendees.find((x) => x.challengeId === Number(challengeId));
    if (!a || a.stamped) continue;
    setTimeout(() => {
      checkin(ev, a.runner, a.challengeId, (ok, msg) => { if (!ok) throw new Error(msg); })
        .then((r) => log(new Date().toISOString(), `event ${ev.id}: stamped ${a.runner} (${r.stamped?.pending ? "pending mint" : r.stamped?.tx})`))
        .catch((e) => log(new Date().toISOString(), `event ${ev.id}: check-in ${a.runner} skipped (${e.message})`));
    }, 3000);
  }
}

/**
 * The API routes. `need(ok, msg)` throws a 400, `isG` checks a G… address, and `track(challengeId, meta)` lets the
 * server list an event challenge with the runner's other challenges. Starts the 30 s check-in loop unless noJudge.
 */
export function eventRoutes({ dataDir, need, isG, track, noJudge, owners }) {
  load(dataDir);
  const find = (id, code) => {
    const ev = store.events[Number(id)];
    need(ev, "event not found");
    need(ev.public || code === ev.code, "this event needs its invite link");
    return ev;
  };
  if (!noJudge) setInterval(() => checkinAll().catch((e) => console.error("events", e.message)), 30_000);

  return {
    ...poolRoutes({ find, terms, need, isG, save }),
    "POST /api/events": async (b) => {
      const name = text(b.name), place = text(b.place), description = text(b.description);
      need(isG(b.organizer), "organizer must be a Stellar account (G...)");
      need(name.length >= 3 && name.length <= 60, "name: 3 to 60 characters");
      need(Object.hasOwn(KINDS, b.kind), `kind must be one of ${Object.keys(KINDS).join(", ")}`);
      let medal;
      try { medal = checkMedal(b.medal); } catch (e) { need(false, e.message); }
      need(b.door === undefined || typeof b.door === "boolean", "door must be true or false");
      need(!(b.door && b.stake), "a club pool needs every run proven: no door check-in with a stake");
      need(Number.isInteger(b.starts) && Number.isInteger(b.ends), "starts and ends must be unix seconds");
      need(b.ends > b.starts && b.ends - b.starts <= MAX_WINDOW, "the event must last between a minute and 14 days");
      need(b.ends > Date.now() / 1000 + 60, "the event must end in the future");
      need(b.starts > Date.now() / 1000 - 86400 && b.starts < Date.now() / 1000 + 365 * 86400, "the event must start within the next year");
      // the meeting time, when the window that counts is wider than the run itself (the whole day, the whole week)
      need(b.meet === undefined || b.meet === null || (Number.isInteger(b.meet) && b.meet >= b.starts && b.meet <= b.ends), "meet must be a time inside the event's window");
      need(Number.isInteger(b.distance_m) && b.distance_m >= 1000 && b.distance_m <= 1_000_000, "distance_m must be between 1000 and 1000000");
      need(place.length <= 80, "place: up to 80 characters");
      need(description.length <= 280, "description: up to 280 characters");
      need(b.public === undefined || typeof b.public === "boolean", "public must be true or false");
      need(b.tz === undefined || validTz(b.tz), "tz must be an IANA time zone");
      need(validStake(b.stake), `stake: 0 (no pool) to ${MAX_POOL_STAKE} USDC per participant`);
      let geo;
      try { geo = checkGeo(b.geo); } catch (e) { need(false, e.message); }
      const id = store.next++;
      const ev = { id, code: code10(), organizer: b.organizer, name, kind: b.kind, starts: b.starts, ends: b.ends, distance_m: b.distance_m, place, description, public: b.public ?? false, tz: b.tz ?? null, created: new Date().toISOString(), attendees: [] };
      if (Number.isInteger(b.meet) && b.meet !== b.starts) ev.meet = b.meet;
      if (b.stake) ev.stake = b.stake;
      if (geo) ev.geo = geo;
      if (medal) ev.medal = medal;
      if (b.door) ev.door = randomBytes(16).toString("hex");
      store.events[id] = ev;
      save();
      return pub(ev, { withCode: true });
    },

    /** Events this address organizes or joined (with their invite codes: they already have them). */
    "GET /api/events": async (_b, q) => {
      const who = q.get("address");
      need(isG(who), "address required");
      return Object.values(store.events)
        .filter((ev) => ev.organizer === who || ev.attendees.some((a) => a.runner === who))
        .sort((a, b) => b.starts - a.starts)
        .map((ev) => ({ ...pub(ev, { withCode: true }), role: ev.organizer === who ? "organizer" : "attendee" }));
    },

    "GET /api/event": async (_b, q) => {
      const ev = find(q.get("id"), q.get("code"));
      return pub(ev, { withCode: q.get("code") === ev.code });
    },

    /** Join (idempotent). With challengeId: the runner's registry challenge for this event, which the judge watches. */
    "POST /api/events/join": async ({ id, code, runner, challengeId }) => {
      const ev = find(id, code);
      need(isG(runner), "runner must be a Stellar account (G...)");
      need(challengeId === undefined || challengeId === null || (Number.isInteger(challengeId) && challengeId > 0), "challengeId must be a number");
      let a = ev.attendees.find((x) => x.runner === runner);
      need(a || Date.now() / 1000 < ev.ends, "this event has ended");
      need(a || ev.attendees.length < 500, "this event is full");
      if (challengeId && !(a?.challengeId === challengeId)) {
        need(!a?.stamped, "already stamped for this event");
        const c = await readChallenge(challengeId, judgeKey().publicKey());
        need(c.runner === runner, "that challenge belongs to another runner");
        need(c.t_start === ev.starts && c.t_end === ev.ends && c.goal_m === ev.distance_m && c.vmax10 === VMAX10, "that challenge's terms are not the event's");
        if (ev.stake) await checkStakedChallenge(ev, a, c, need); // its own funded pool escrow
        else need(c.escrow === `event:${ev.id}`, "that challenge was not opened for this event");
      }
      if (!a) { a = { runner, joined: new Date().toISOString() }; ev.attendees.push(a); }
      if (challengeId) { a.challengeId = challengeId; track(challengeId, { escrow: escrowOf(ev, a), runner, event: ev.id }); }
      save();
      return pub(ev, { withCode: true });
    },

    /** The organizer's door QR: the code for now, from an owner session (only the organizer's phone shows it). */
    "POST /api/events/door": async ({ id, organizer, token }) => {
      const ev = store.events[Number(id)];
      need(ev, "event not found");
      need(ev.organizer === organizer, "only the organizer opens the check-in");
      owners?.check(token, organizer);
      need(ev.door, "this event checks in by proving the run, not at the door");
      const t = Math.floor(Date.now() / 1000), slot = Math.floor(t / DOOR_EVERY);
      return { door: doorCode(ev, slot), every: DOOR_EVERY, next: (slot + 1) * DOOR_EVERY, open: doorOpen(ev, t), code: ev.code, checked: ev.attendees.filter((a) => a.via === "door").length };
    },
    /** A runner scanned the door QR: joined (if not yet) and stamped, no run to prove. */
    "POST /api/events/door/checkin": async ({ id, runner, door, code }) => {
      const ev = find(id, code);
      need(isG(runner), "runner must be a Stellar account (G...)");
      need(ev.door, "this event checks in by proving the run");
      need(doorOpen(ev), "the check-in opens 2 hours before the meeting time and closes an hour after the event");
      const slot = Math.floor(Date.now() / 1000 / DOOR_EVERY);
      need(typeof door === "string" && [slot, slot - 1].some((x) => doorCode(ev, x) === door), "that QR expired: scan the organizer's screen again");
      let a = ev.attendees.find((x) => x.runner === runner);
      if (a?.stamped) return { already: true, stamped: a.stamped, edition: editions(ev).get(runner), event: pub(ev) };
      if (!a) { need(ev.attendees.length < 500, "this event is full"); a = { runner, joined: new Date().toISOString() }; ev.attendees.push(a); }
      a.via = "door";
      const key = `${ev.id}:${runner}`;
      need(!busy.has(key), "a check-in for this runner is already running");
      busy.add(key);
      try { const r = await stampAttendee(ev, a); return { ...r, event: pub(ev) }; } finally { busy.delete(key); }
    },

    "POST /api/events/checkin": async ({ id, runner, challengeId }) => {
      const ev = store.events[Number(id)];
      need(ev, "event not found");
      need(isG(runner), "runner must be a Stellar account (G...)");
      need(Number.isInteger(challengeId) && challengeId > 0, "challengeId required");
      const r = await checkin(ev, runner, challengeId, need);
      return { ...r, event: pub(ev) };
    },
  };
}

// ---------- the invite page: /e/<id>?code=… ----------
const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** web/dist/event.html with Open Graph tags and a #boot JSON (the event, when the code is right or it is public). */
export function serveEventPage(res, { root, publicUrl, registry }, id, code) {
  const file = join(root, "web/dist/event.html");
  if (!existsSync(file)) return res.writeHead(404).end("event page not built (cd web && npx vite build)");
  const ev = store.events[id];
  const open = ev && (ev.public || code === ev.code);
  let title = "Proof of Run · event", desc = "Run it, prove it with zero knowledge on Stellar, get a stamp.";
  if (ev && open) {
    const km = (ev.distance_m / 1000).toLocaleString("en", { maximumFractionDigits: 1 });
    title = `${ev.name} · ${KINDS[ev.kind] ?? "Event"} ${km} km`;
    desc = `${eventLine(ev).split(" · ").slice(2).join(" · ")}. ${ev.attendees.length ? `${ev.attendees.length} going. ` : ""}${ev.description || "Join on Proof of Run, run it, prove it on Stellar and take the medal home."}`.slice(0, 300);
  } else if (ev) title = "Proof of Run · private event";
  const url = `${publicUrl}/e/${id}${open && !ev.public ? `?code=${encodeURIComponent(code)}` : ""}`;
  // the link preview's picture (server/og.mjs): only for public events, private ones keep a plain card
  const img = ev?.public ? `${publicUrl}/og/e/${id}.jpg` : null;
  const prop = [["og:type", "website"], ["og:site_name", "Proof of Run"], ["og:title", title], ["og:description", desc], ["og:url", url],
    ...(img ? [["og:image", img], ["og:image:type", "image/jpeg"], ["og:image:width", "1200"], ["og:image:height", "630"], ["og:image:alt", title]] : [])];
  const name = [["description", desc], ["twitter:card", img ? "summary_large_image" : "summary"], ["twitter:title", title], ["twitter:description", desc], ...(img ? [["twitter:image", img]] : [])];
  const tags = prop.map(([k, c]) => `<meta property="${k}" content="${escHtml(c)}">`).concat(name.map(([k, c]) => `<meta name="${k}" content="${escHtml(c)}">`)).join("\n  ");
  const boot = JSON.stringify({ id, registry, event: open ? pub(ev, { withCode: code === ev.code }) : null, locked: Boolean(ev && !open) }).replace(/</g, "\\u003c");
  const html = readFileSync(file, "utf8")
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escHtml(title)}</title>`)
    .replace(/<meta (?:property="og:[^"]*"|name="(?:description|twitter:[^"]*)") content="[^"]*">\s*/g, "")
    .replace("</head>", () => `  ${tags}\n  <script id="boot" type="application/json">${boot}</script>\n</head>`);
  res.writeHead(ev ? 200 : 404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }).end(html);
}
