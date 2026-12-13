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
//
// Stored in DATA_DIR/history/<G…>.json.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { StrKey } from "@stellar/stellar-sdk";

export const MAX_ACTIVITIES = 20_000;
const isG = (a) => typeof a === "string" && StrKey.isValidEd25519PublicKey(a);
const GROUP = { Run: "run", TrailRun: "run", VirtualRun: "run", Walk: "walk", Hike: "walk", Ride: "bike", GravelRide: "bike", MountainBikeRide: "bike", EBikeRide: "bike", VirtualRide: "bike", EMountainBikeRide: "bike", Swim: "swim" };
export const groupOf = (sport) => GROUP[sport] ?? "other";
export const DISTANCES = [["5k", 5000], ["10k", 10000], ["half", 21097.5], ["marathon", 42195]];
const BEST_KEY = { "5K": "5k", "10K": "10k", "Half-Marathon": "half", Marathon: "marathon" };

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
  function read(address) {
    if (cache.has(address)) return cache.get(address);
    const f = file(address);
    const v = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
    if (cache.size > 300) cache.clear();
    cache.set(address, v);
    return v;
  }

  return {
    read,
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
        return { address, imported: true, source: d.source, importedAt: d.importedAt, complete: d.complete, athlete: d.athlete, proven: false, ...summarize(d.rows) };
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
