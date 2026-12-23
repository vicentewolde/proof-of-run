// A runner's past activities imported from Strava (Garmin and most watches sync to Strava), as a summary only: per
// activity its date, sport, distance, moving time, elevation, whether Strava marks it a race, and for some runs the
// best efforts (5K, 10K, half, marathon). Never a GPS point or a polyline. The browser pages through Strava itself
// (web/src/strava-import.js) and sends the summary here; this is labelled everywhere as "imported from Strava, not
// proven with ZK", apart from the km proven on chain.
//
//   POST /api/history { token, address, athlete?, activities: [[id, start, sport, distance_m, moving_s, elev_m, race, best?], …] }
//        (owner session; replaces the previous import; ≤ 20,000 activities)
//   GET  /api/history?address=G…   → the public summary: totals per sport, km per year, PRs, race-like efforts
//   POST /api/history/delete { token, address }
//   GET  /api/feed?a=G1,G2,…   (≤ 40 runners) → { items: [{ address, id, start, sport, m, s, elev, race, kudos: [G…] }] }
//        the latest activities of these runners (last 21 days, newest first, ≤ 40): the app's friends-and-club feed
//   POST /api/feed/kudos { token, address, owner, id, on? }  → { kudos }  a "bien ahí" on someone's run (owner session)
//
//   POST /api/history/fit { token, address, files: [base64 .fit or .zip, …] }  (≤ 20 files a call) any watch's own file,
//        read here with Garmin's FIT SDK; only the summary row is kept, added to the runner's history (source "fit")
//
// Stored in DATA_DIR/history/<G…>.json. A runner whose watch the server reads directly (the owner's Garmin, through the
// training lab: setLive) gets that instead: Garmin first, it is the watch's own record.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { StrKey } from "@stellar/stellar-sdk";
import { decodeFit, unzipFirst } from "./garmin-fit.mjs";

export const MAX_ACTIVITIES = 20_000;
const isG = (a) => typeof a === "string" && StrKey.isValidEd25519PublicKey(a);
const GROUP = { Run: "run", TrailRun: "run", VirtualRun: "run", Walk: "walk", Hike: "walk", Ride: "bike", GravelRide: "bike", MountainBikeRide: "bike", EBikeRide: "bike", VirtualRide: "bike", EMountainBikeRide: "bike", Swim: "swim" };
export const groupOf = (sport) => GROUP[sport] ?? "other";
export const DISTANCES = [["5k", 5000], ["10k", 10000], ["half", 21097.5], ["marathon", 42195]];
const BEST_KEY = { "5K": "5k", "10K": "10k", "Half-Marathon": "half", Marathon: "marathon" };

/**
 * One week of runs, for the report a runner sends his coach (web/src/week-report.js): km and time per day, Monday to
 * Sunday, and the week's total and average pace. Runs only (trail and treadmill included).
 * `localClock`: the rows' start is the watch's local time written as UTC (Garmin); otherwise real UTC, read in `tz`.
 */
export function weekReport(rows, from, { localClock = false, tz = "America/Santiago" } = {}) {
  const day0 = Date.parse(`${from}T00:00:00Z`);
  const dates = Array.from({ length: 7 }, (_, i) => new Date(day0 + i * 86400_000).toISOString().slice(0, 10));
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz });
  const dayOf = (start) => (localClock ? new Date(start * 1000).toISOString().slice(0, 10) : fmt.format(new Date(start * 1000)));
  const days = dates.map((date) => ({ date, m: 0, s: 0, runs: 0 }));
  for (const [, start, sport, m, s] of rows ?? []) {
    if (groupOf(sport) !== "run" || !(m > 0)) continue;
    const i = dates.indexOf(dayOf(start));
    if (i < 0) continue;
    days[i].m += m; days[i].s += s > 0 ? s : 0; if (m >= 1000) days[i].runs += 1; // a 300 m warm-up lap is not an outing
  }
  const m = days.reduce((a, d) => a + d.m, 0), s = days.reduce((a, d) => a + d.s, 0);
  return { from: dates[0], to: dates[6], days, m, s, runs: days.reduce((a, d) => a + d.runs, 0), paceS: m > 0 ? Math.round(s / (m / 1000)) : null };
}

/** Cleans one activity row from the browser, or returns null. */
export function cleanActivity(a) {
  if (!Array.isArray(a)) return null;
  const [id, start, sport, dist, moving, elev, race, best] = a;
  const row = [
    Number.isSafeInteger(Number(id)) ? Number(id) : null,
    Math.floor(Number(start)), String(sport ?? "").replace(/[^A-Za-z]/g, "").slice(0, 24) || "Other",
    Math.round(Number(dist) || 0), Math.round(Number(moving) || 0), Math.round(Number(elev) || 0), race ? 1 : 0,
  ];
  if (!(row[1] > 946684800 && row[1] < Date.now() / 1000 + 86400)) return null; // 2000 … tomorrow
  if (row[3] < 0 || row[3] > 1_000_000 || row[4] < 0 || row[4] > 30 * 86400 || Math.abs(row[5]) > 20_000) return null;
  if (best && typeof best === "object" && groupOf(row[2]) === "run") {
    const b = {};
    for (const [k, v] of Object.entries(best)) {
      const key = BEST_KEY[k] ?? (Object.values(BEST_KEY).includes(k) ? k : null); // Strava's "Half-Marathon" or our "half"
      if (key && Number(v) > 0 && Number(v) < 86400) b[key] = Math.round(Number(v));
    }
    if (Object.keys(b).length) row.push(b);
  }
  return row;
}

/** The race distance an effort is (±2.5 %), or null. */
export function raceDistance(m) {
  for (const [k, d] of DISTANCES) if (Math.abs(m - d) <= d * 0.025) return k;
  return null;
}

/** The public summary of an import. */
export function summarize(rows, now = Date.now() / 1000) {
  const sports = {}, years = {}, prs = {};
  let longest = null;
  const races = [];
  for (const r of rows) {
    const [id, start, sport, dist, moving, elev, race, best] = r;
    const g = groupOf(sport), y = new Date(start * 1000).getUTCFullYear();
    const s = (sports[g] ??= { count: 0, m: 0, s: 0, elev: 0 });
    s.count++; s.m += dist; s.s += moving; s.elev += Math.max(0, elev);
    const yr = (years[y] ??= { year: y, run_m: 0, all_m: 0, runs: 0, count: 0 });
    yr.count++; yr.all_m += dist;
    if (g !== "run") continue;
    yr.runs++; yr.run_m += dist;
    if (!longest || dist > longest.m) longest = { m: dist, s: moving, date: start, id };
    const pr = (k, sec, how) => { if (sec > 0 && (!prs[k] || sec < prs[k].s)) prs[k] = { s: sec, date: start, id, how }; };
    if (best) for (const [k, sec] of Object.entries(best)) pr(k, sec, "best_effort");
    const rd = raceDistance(dist);
    if (race) {
      races.push({ id, date: start, m: dist, s: moving, kind: rd });
      if (rd) pr(rd, moving, "race");
    }
  }
  const round = (o) => ({ count: o.count, km: Math.round(o.m / 100) / 10, hours: Math.round(o.s / 360) / 10, elev_m: Math.round(o.elev) });
  const dates = rows.map((r) => r[1]);
  return {
    count: rows.length, first: dates.length ? Math.min(...dates) : null, last: dates.length ? Math.max(...dates) : null,
    sports: Object.fromEntries(Object.entries(sports).map(([k, v]) => [k, round(v)])),
    years: Object.values(years).sort((a, b) => b.year - a.year).map((y) => ({ year: y.year, run_km: Math.round(y.run_m / 100) / 10, all_km: Math.round(y.all_m / 100) / 10, runs: y.runs, count: y.count })),
    prs, longest, races: races.sort((a, b) => b.date - a.date).slice(0, 60),
    last12m_run_km: Math.round(rows.filter((r) => groupOf(r[2]) === "run" && r[1] > now - 365 * 86400).reduce((a, r) => a + r[3], 0) / 100) / 10,
  };
}

export function historyRoutes({ dataDir, Bad, owners }) {
  const DIR = join(dataDir, "history");
  mkdirSync(DIR, { recursive: true });
  const fail = (msg, status = 400) => Object.assign(new Bad(msg), { status });
  const file = (a) => join(DIR, `${a}.json`);
  const cache = new Map();
  const KUDOS = join(DIR, "_kudos.json");
  let kudos = existsSync(KUDOS) ? JSON.parse(readFileSync(KUDOS, "utf8")) : {};
  let live = () => null; // address → { source, rows, importedAt } from a watch the server reads itself (Garmin)
  function read(address) {
    const l = live(address);
    if (l?.rows?.length) return { address, complete: true, athlete: null, ...l };
    if (cache.has(address)) return cache.get(address);
    const f = file(address);
    const v = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
    if (cache.size > 300) cache.clear();
    cache.set(address, v);
    return v;
  }

  return {
    read,
    setLive: (fn) => { live = fn; },
    /** .fit files from any watch (Polar, COROS, Suunto, Wahoo, Garmin…): a summary row each, merged into the history. */
    async saveFit(b) {
      if (!isG(b.address)) throw fail("address must be a Stellar account (G...)");
      owners.check(b.token, b.address);
      const files = Array.isArray(b.files) ? b.files : [];
      if (!files.length || files.length > 20) throw fail("send 1 to 20 .fit files");
      const added = [], bad = [];
      for (const [i, f] of files.entries()) {
        try { added.push(fitRow(Buffer.from(String(f), "base64"))); } catch (e) { bad.push({ i, error: String(e.message).slice(0, 120) }); }
      }
      const f0 = file(b.address);
      const doc = existsSync(f0) ? JSON.parse(readFileSync(f0, "utf8")) : { address: b.address, source: "fit", complete: true, athlete: null, rows: [] };
      const near = (r) => doc.rows.some((x) => Math.abs(x[1] - r[1]) < 120 && Math.abs(x[3] - r[3]) < 300); // already there (same start ± 2 min)
      const fresh = added.filter((r) => r && !near(r));
      doc.rows.push(...fresh);
      doc.rows.sort((x, y) => x[1] - y[1]);
      doc.sources = [...new Set([...(doc.sources ?? [doc.source]), "fit"])];
      doc.importedAt = Math.floor(Date.now() / 1000);
      writeFileSync(f0, JSON.stringify(doc));
      cache.delete(b.address);
      return { ok: true, added: fresh.length, duplicates: added.length - fresh.length, bad, summary: summarize(doc.rows) };
    },
    /** Called with the parsed body (it may be big: server/runner.mjs reads it, ≤ 4 MB). */
    async save(b) {
      if (!isG(b.address)) throw fail("address must be a Stellar account (G...)");
      owners.check(b.token, b.address);
      if (!Array.isArray(b.activities)) throw fail("activities required");
      if (b.activities.length > MAX_ACTIVITIES) throw fail(`at most ${MAX_ACTIVITIES} activities`);
      const seen = new Set(), rows = [];
      for (const a of b.activities) {
        const r = cleanActivity(a);
        if (!r || (r[0] != null && seen.has(r[0]))) continue;
        if (r[0] != null) seen.add(r[0]);
        rows.push(r);
      }
      rows.sort((x, y) => x[1] - y[1]);
      const doc = { address: b.address, source: "strava", importedAt: Math.floor(Date.now() / 1000), complete: b.complete !== false, athlete: typeof b.athlete === "string" ? b.athlete.slice(0, 40) : null, rows };
      writeFileSync(file(b.address), JSON.stringify(doc));
      cache.delete(b.address);
      return { ok: true, count: rows.length, summary: summarize(rows) };
    },
    api: {
      "GET /api/history": async (_b, q) => {
        const address = q.get("address");
        if (!isG(address)) throw fail("address must be a Stellar account (G...)");
        const d = read(address);
        if (!d) return { address, imported: false };
        return { address, imported: true, source: d.source, sources: d.sources ?? [d.source], importedAt: d.importedAt, complete: d.complete, athlete: d.athlete, proven: false, ...summarize(d.rows) };
      },
      /** The latest activities, newest first: date, sport, km, time, climb (public, like the summary). */
      "GET /api/activities": async (_b, q) => {
        const address = q.get("address");
        if (!isG(address)) throw fail("address must be a Stellar account (G...)");
        const n = Math.min(Math.max(Number(q.get("limit")) || 10, 1), 50);
        const d = read(address);
        return { address, source: d?.source ?? null, activities: (d?.rows ?? []).slice(-n).reverse().map(([id, start, sport, m, s, elev, race]) => ({ id, start, sport: groupOf(sport), m, s, elev, race: !!race })) };
      },
      /** One week Monday→Sunday (`from` = its Monday): km per day, total and pace, for the coach report. Public like the history. */
      "GET /api/week": async (_b, q) => {
        const address = q.get("address"), from = q.get("from");
        if (!isG(address)) throw fail("address must be a Stellar account (G...)");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? "") || new Date(`${from}T12:00:00Z`).getUTCDay() !== 1) throw fail("from must be a Monday, YYYY-MM-DD");
        const d = read(address);
        return { address, source: d?.source ?? null, ...weekReport(d?.rows ?? [], from, { localClock: !!d?.localClock }) };
      },
      "GET /api/feed": async (_b, q) => {
        const list = [...new Set(String(q.get("a") ?? "").split(",").map((x) => x.trim()).filter(isG))].slice(0, 40);
        const since = Date.now() / 1000 - 21 * 86400, items = [];
        for (const address of list) {
          const d = read(address);
          for (const [id, start, sport, m, s, elev, race] of (d?.rows ?? []).slice(-15)) {
            if (start < since || m < 1000) continue;
            items.push({ address, id, start, sport: groupOf(sport), m, s, elev, race: !!race, kudos: kudos[`${address}:${id ?? start}`] ?? [] });
          }
        }
        return { items: items.sort((a, b) => b.start - a.start).slice(0, 40) };
      },
      "POST /api/feed/kudos": async (b) => {
        if (!isG(b.address) || !isG(b.owner)) throw fail("address and owner must be Stellar accounts");
        owners.check(b.token, b.address);
        const k = `${b.owner}:${String(b.id ?? "").replace(/[^0-9]/g, "").slice(0, 24)}`;
        const now = new Set(kudos[k] ?? []);
        if (b.on === false) now.delete(b.address); else now.add(b.address);
        kudos = { ...kudos, [k]: [...now].slice(0, 200) };
        if (!kudos[k].length) delete kudos[k];
        writeFileSync(KUDOS, JSON.stringify(kudos));
        return { kudos: kudos[k] ?? [] };
      },
      "POST /api/history/delete": async ({ token, address }) => {
        owners.check(token, address);
        if (existsSync(file(address))) rmSync(file(address));
        cache.delete(address);
        return { ok: true };
      },
    },
  };
}

const FIT_SPORT = { running: "Run", trail_running: "TrailRun", cycling: "Ride", walking: "Walk", hiking: "Hike", swimming: "Swim" };
/** One .fit (or a zip holding one) → a history row: [id, start, sport, m, moving s, climb m, race 0]. */
export function fitRow(buf) {
  const msgs = decodeFit(buf[0] === 0x50 ? unzipFirst(buf) : buf);
  const s = msgs.sessionMesgs?.[0];
  if (!s?.startTime) throw new Error("no session in this file");
  const sport = FIT_SPORT[String(s.subSport === "trail" ? "trail_running" : s.sport)] ?? "Other";
  const row = cleanActivity([null, s.startTime.getTime() / 1000, sport, s.totalDistance ?? 0, s.totalTimerTime ?? s.totalElapsedTime ?? 0, s.totalAscent ?? 0, 0]);
  if (!row) throw new Error("the file's numbers look wrong");
  return row;
}
