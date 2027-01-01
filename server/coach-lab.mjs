// Training lab (#coach-v1): the owner's marathon coach, fed by his own Garmin data (official Garmin Connect Personal API),
// never by Strava (the Strava API Policy, effective 2026-06-01, §5.3, bans Strava data in any AI application).
//
// One lab per runner: a Personal API key belongs to one Garmin account, so each signed-in runner (owner session,
// server/owner.mjs) brings his own key (POST /api/lab/garmin, kept encrypted) and gets his own data, plan and coach in
// DATA_DIR/labs/<address>. The owner (COACH_OWNER) keeps his key in the .env and his lab in DATA_DIR/lab.
//   POST /api/lab/garmin  { token|labKey, address, apiKey | null } → status (Garmin must accept the key first)
//
//   POST /api/lab/status  { token, address }                  → { garmin: { configured, lastSync, counts }, profile }
//   POST /api/lab/profile { token, address, profile }         → { profile }              (race, goal, PRs, HR, days/week)
//   POST /api/lab/sync    { token, address, days? (≤ 365) }   → { counts, lastSync }     (pulls Garmin into DATA_DIR/lab)
//   POST /api/lab/state   { token, address }                  → the athlete state: paces, predictions, load, readiness
//   POST /api/lab/plan    { token, address }                  → { plan, view, log }  the adaptive plan (server/coach-plan.mjs)
//   POST /api/lab/prefs   { token, address, prefs }           → { prefs, plan, view, log }  long-run day, rest days, hard days,
//                                                                max km, strength sessions a week (0–3), away days [{ from, to, why }]
//   POST /api/lab/calendar { token, address, url?, ignore?: key, unignore?: key } → { calendar } his .ics link (server/calendar.mjs)
//   POST /api/lab/refresh { labKey|token, address, force? }  → { fresh, lastSync }  a quick look at Garmin for new runs
//                                                                (at most every 2 min unless force); new ones sync at once
// auto(): what the server runs every few hours (server.mjs): a short Garmin sync, then the plan adapts to it.
// peek(): every 15 minutes (server.mjs) and when the app opens: one small Garmin call; a new run → sync + FIT + review.
// Sessions (server/sessions.mjs): each day as planned (lab/planned.json) against the runs of that day, grouped into one
// session with a quality score; Claude writes a short review of each finished session (lab/reviews.json).
//
// Garmin Personal API (https://developer.garmin.com/gc-developer-program/personal/personal-faq/): the key (from
// GARMIN_PERSONAL_API_KEY, never logged) is exchanged for a 24 h bearer token at TOKEN_PATH; data calls are GETs on
// BASE with that bearer. Response shapes are parsed defensively; unknown fields are ignored.
//
// Storage: DATA_DIR/lab/{profile,activities,wellness,sync}.json. Only training summaries are kept (no GPS tracks).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { adaptPlan, cleanPrefs, todayView } from "./coach-plan.mjs";
import { FIT_V, fetchFitSummary } from "./garmin-fit.mjs";
import { blocks, cleanCalUrl, maskUrl, parseIcs } from "./calendar.mjs";
import { safeFetch } from "./safe-fetch.mjs";
import { weatherAt } from "./weather.mjs";
import { adherence, planSnapshot, sessionsFor } from "./sessions.mjs";
import { criticalSpeed, fadeModel, fitnessIndex, personalExponent, trainingBlock, hrMaxFrom, hrVo2max, hrvReadiness, longRunCheck, recovery, expectedRpe, rpeCheck, otherKind, otherLoad, checkVerdict, marathonEnsemble, pmc, raceTime, riegel, trainingPaces, trimp, vdot } from "./coach-models.mjs";

export const BASE = "https://personal.connectapi.garmin.com";
export const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";
const MARATHON = 42195;
const DIST = { "5k": 5000, "10k": 10000, half: 21097.5, marathon: MARATHON };
const DAY = 86400_000;

const ymd = (d) => new Date(d).toISOString().slice(0, 10);
const addDay = (d, k) => ymd(Date.parse(`${d}T00:00:00Z`) + k * DAY);
const HISTORY_FROM = "2022-01-01";
const FIT_FROM = "2025-01-01"; // runs whose FIT file we read (plus every race)
const n = (x) => (typeof x === "number" && Number.isFinite(x) ? x : typeof x === "string" && x.trim() !== "" && Number.isFinite(+x) ? +x : null);
const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
/** "3:15:00" | "45:30" → seconds, or null. */
export function hms(s) {
  const m = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/.exec(String(s ?? "").trim());
  if (!m) return null;
  return m[3] === undefined ? +m[1] * 60 + +m[2] : +m[1] * 3600 + +m[2] * 60 + +m[3];
}
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s ?? "")) && !Number.isNaN(Date.parse(s));

/** Validates and normalizes the profile the owner types in the lab. Throws Bad on nonsense. */
export function cleanProfile(p, Bad) {
  const bad = (m) => { throw new Bad(m); };
  if (!p || typeof p !== "object") bad("profile required");
  const out = {
    race: { name: clean(p.race?.name, 60) || "Marathon", date: isDate(p.race?.date) ? p.race.date : bad("race date must be YYYY-MM-DD") },
    goal: p.goal ? (hms(p.goal) && hms(p.goal) >= 2 * 3600 && hms(p.goal) <= 7 * 3600 ? p.goal : bad("goal must be a marathon time like 3:15:00")) : null,
    prs: [],
    hrMax: n(p.hrMax) && p.hrMax >= 120 && p.hrMax <= 230 ? Math.round(p.hrMax) : null,
    hrRest: n(p.hrRest) && p.hrRest >= 25 && p.hrRest <= 110 ? Math.round(p.hrRest) : null,
    sex: p.sex === "f" ? "f" : "m",
    daysPerWeek: n(p.daysPerWeek) && p.daysPerWeek >= 2 && p.daysPerWeek <= 7 ? Math.round(p.daysPerWeek) : 4,
    notes: clean(p.notes, 400),
  };
  for (const r of Array.isArray(p.prs) ? p.prs.slice(0, 8) : []) {
    if (!DIST[r?.dist]) continue;
    const s = hms(r.time);
    if (!s) bad(`time for ${r.dist} must look like 45:30 or 1:39:00`);
    out.prs.push({ dist: r.dist, time: r.time, date: isDate(r.date) ? r.date : null });
  }
  if (out.hrMax && out.hrRest && out.hrRest >= out.hrMax) bad("resting HR must be below max HR");
  return out;
}

/** A run for the dashboard and the coach, with what its FIT file says (when read). */
function runOut(r, x, reps = false) {
  const base = { id: r.id, date: r.date, km: Math.round(r.distM / 100) / 10, paceS: (r.movingS ?? r.durS) / (r.distM / 1000), avgHr: r.avgHr };
  if (!x || x.err) return base;
  return { ...base, kind: x.kind, rpe: x.rpe, feel: x.feel, te: x.te, decoupling: x.decoupling, ascent: x.ascent,
    weather: x.weather ? { tempC: x.weather.tempC, dewC: x.weather.dewC } : null,
    ...(x.workout ? { reps: x.workout.reps.length, repSummary: repSummary(x.workout) } : {}),
    ...(reps && x.workout ? { workout: x.workout } : {}) };
}
const mmssOut = (x) => { x = Math.round(x); return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, "0")}`; };
/** "5 × 1200 m @ 4:06/km · HR 162 · rec 1:53" */
export function repSummary(w) {
  const reps = w.reps, n = reps.length;
  const avg = (k) => reps.reduce((a, x) => a + (x[k] ?? 0), 0) / n;
  const d = avg("distM"), sameDist = reps.every((x) => Math.abs(x.distM - d) / d < 0.12);
  const size = sameDist ? (d >= 950 ? `${Math.round(d / 100) * 100} m` : `${Math.round(d / 50) * 50} m`) : `${mmssOut(avg("timeS"))}`;
  const pace = reps.reduce((a, x) => a + x.timeS, 0) / (reps.reduce((a, x) => a + x.distM, 0) / 1000);
  const rest = w.rests?.length ? w.rests.reduce((a, x) => a + x.timeS, 0) / w.rests.length : null;
  return `${n > 1 ? `${n} × ` : ""}${size} @ ${mmssOut(pace)}/km${reps[0].avgHr ? ` · HR ${Math.round(avg("avgHr"))}` : ""}${rest ? ` · rec ${mmssOut(rest)}` : ""}`;
}
/** RPE and feel over a window: means and how many runs felt weak. */
function feelSummary(xs) {
  const rpe = xs.map((x) => x.rpe).filter((v) => v != null), weak = xs.filter((x) => x.feel === "weak" || x.feel === "very weak").length;
  return { runs: xs.length, rpeMean: rpe.length ? Math.round((rpe.reduce((a, b) => a + b, 0) / rpe.length) * 10) / 10 : null, weak };
}

/** One Garmin activity summary → our row, or null when it is not a run. */
export function normActivity(a) {
  const type = String(a?.activityType?.typeKey ?? a?.activityTypeDTO?.typeKey ?? "");
  if (!/running/.test(type)) return null;
  const start = String(a.startTimeLocal ?? a.startTimeGMT ?? "").replace(" ", "T");
  const distM = n(a.distance), durS = n(a.duration) ?? n(a.elapsedDuration);
  if (!isDate(start.slice(0, 10)) || !(distM > 0) || !(durS > 0)) return null;
  // the watch's offset from UTC where he ran (it follows him abroad): local start − UTC start, in 15-min steps
  const gmt = String(a.startTimeGMT ?? "").replace(" ", "T");
  const tzMin = a.startTimeLocal && isDate(gmt.slice(0, 10)) ? Math.round((Date.parse(`${start}Z`) - Date.parse(`${gmt}Z`)) / 900_000) * 15 : null;
  return {
    id: String(a.activityId), date: start.slice(0, 10), start, type, distM, durS, ...(Number.isFinite(tzMin) && Math.abs(tzMin) <= 14 * 60 ? { tzMin } : {}),
    movingS: n(a.movingDuration), avgHr: n(a.averageHR), maxHr: n(a.maxHR), elevGain: n(a.elevationGain),
    cadence: n(a.averageRunningCadenceInStepsPerMinute), vo2max: n(a.vO2MaxValue), trainingLoad: n(a.activityTrainingLoad),
    gapMs: n(a.avgGradeAdjustedSpeed), power: n(a.avgPower), te: n(a.aerobicTrainingEffect),
    zones: [1, 2, 3, 4, 5].map((i) => Math.round(n(a[`hrTimeInZone_${i}`]) ?? 0)),
    best5k: n(a.fastestSplit_5000), best10k: n(a.fastestSplit_10000),
    ...(String(a.eventType?.typeKey ?? a.eventTypeDTO?.typeKey ?? "") === "race" ? { race: true } : {}),
  };
}

/** Any other Garmin activity (gym, bike, swim, walk…) → a small row for the load, or null for runs and empty ones. */
export function normOther(a) {
  const type = String(a?.activityType?.typeKey ?? a?.activityTypeDTO?.typeKey ?? ""), kind = otherKind(type);
  if (!kind) return null;
  const start = String(a.startTimeLocal ?? a.startTimeGMT ?? "").replace(" ", "T");
  const durS = n(a.movingDuration) ?? n(a.duration) ?? n(a.elapsedDuration);
  if (!isDate(start.slice(0, 10)) || !(durS >= 300)) return null;
  return { id: String(a.activityId), date: start.slice(0, 10), start, type, kind, durS: Math.round(durS), ...(n(a.distance) > 0 ? { distM: Math.round(n(a.distance)) } : {}),
    avgHr: n(a.averageHR), maxHr: n(a.maxHR), te: n(a.aerobicTrainingEffect), ...(n(a.activeSets) ? { sets: n(a.activeSets) } : {}) };
}

const RACE_DISTS = [5000, 10000, 15000, 21097.5, MARATHON];
/** Runs that were races: tagged in Garmin, or a standard distance run near the season's best VDOT at a hard heart rate. */
export function detectRaces(runs, hrMax, notes = {}) {
  const v = runs.map((r) => ({ r, t: Date.parse(r.date), v: r.distM >= 3000 ? vdot(r.distM, r.durS) : null }));
  return v.filter(({ r, t, v: x }) => {
    const said = notes[r.id]?.allOut; // what he told the coach wins
    if (said === false) return false;
    if (!x || r.distM > MARATHON + 800) return false;
    if (r.race || said === true) return true;
    if (!RACE_DISTS.some((m) => Math.abs(r.distM - m) / m < 0.03)) return false;
    if (!(hrMax && r.avgHr && r.avgHr >= 0.76 * hrMax)) return false;
    if (Math.abs(r.distM - MARATHON) / MARATHON < 0.03) return true; // nobody runs 42 km that hard in training
    const top = Math.max(...v.filter((y) => y.v && Math.abs(y.t - t) < 120 * DAY).map((y) => y.v));
    return x >= top - 1.5;
  }).map(({ r }) => r);
}

/** Garmin wellness responses → { "YYYY-MM-DD": { hrv, rhr, sleepS, sleepScore, bb, stress, vo2 } } merged into `into`. */
export function mergeWellness(into, { hrv, summaries, sleep, vo2 } = {}) {
  const day = (d) => (into[d] ??= {});
  const list = (x, ...keys) => (Array.isArray(x) ? x : keys.map((k) => x?.[k]).find(Array.isArray) ?? []);
  for (const h of list(hrv, "hrvSummaries", "data")) {
    const d = h?.calendarDate, v = n(h?.lastNightAvg) ?? n(h?.lastNight) ?? n(h?.hrvValue);
    if (isDate(d) && v > 0) day(d).hrv = v;
  }
  for (const s of list(summaries, "data", "dailySummaries")) {
    // the Personal API nests them: heartRate.restingValue, bodyBattery.maxValue (the morning charge), stress.avgLevel
    const d = s?.calendarDate, v = n(s?.restingHeartRate) ?? n(s?.heartRate?.restingValue);
    if (!isDate(d)) continue;
    if (v > 0) day(d).rhr = v;
    const bb = n(s?.bodyBattery?.maxValue), st = n(s?.stress?.avgLevel);
    if (bb > 0) day(d).bb = bb;
    if (st >= 0 && st != null) day(d).stress = st;
  }
  // Garmin's own VO2max estimate (running), on the days it changed
  for (const m of list(vo2, "data")) {
    const g = m?.generic ?? m, d = g?.calendarDate, v = n(g?.vo2MaxPreciseValue) ?? n(g?.vo2MaxValue);
    if (isDate(d) && v > 0) day(d).vo2 = v;
  }
  for (const s of list(sleep, "data", "dailySleepSummaries", "sleepSummaries")) {
    const dto = s?.dailySleepDTO ?? s, d = dto?.calendarDate;
    if (!isDate(d)) continue;
    const t = n(dto.sleepTimeSeconds), sc = n(dto.sleepScores?.overall?.value) ?? n(dto.sleepScore);
    if (t > 0) day(d).sleepS = t;
    if (sc > 0) day(d).sleepScore = sc;
  }
  return into;
}

/** The Garmin Personal API client: key → bearer (cached until 1 h before expiry) → GETs. */
export function garminClient({ key, fetchImpl = fetch, now = () => Date.now() }) {
  let bearer = null, exp = 0;
  async function token() {
    if (bearer && now() < exp - 3600_000) return bearer;
    const k = key();
    if (!k) throw Object.assign(new Error("Garmin is not connected yet: paste your Garmin key in the lab (the owner's: GARMIN_PERSONAL_API_KEY on the server)"), { status: 409 });
    const r = await fetchImpl(BASE + TOKEN_PATH, { method: "POST", headers: { Accept: "*/*", Authorization: `ApiKey ${k}` } });
    if (!r.ok) throw Object.assign(new Error(`Garmin refused the key (${r.status}). Create a new one in Garmin Connect.`), { status: 502 });
    bearer = (await r.text()).trim();
    let e = now() + 23 * 3600_000;
    try { const p = JSON.parse(Buffer.from(bearer.split(".")[1], "base64url").toString()); if (p.exp) e = p.exp * 1000; } catch { /* not a JWT */ }
    exp = e;
    return bearer;
  }
  async function get(path, params) {
    const q = params ? `?${new URLSearchParams(params)}` : "";
    const r = await fetchImpl(BASE + path + q, { headers: { Accept: "application/json", Authorization: `Bearer ${await token()}` } });
    if (r.status === 401) { bearer = null; }
    if (!r.ok) throw Object.assign(new Error(`Garmin ${path.split("/")[1]} answered ${r.status}`), { status: 502 });
    const txt = await r.text();
    return txt ? JSON.parse(txt) : null;
  }
  return { get, token };
}

const read = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const write = (f, v) => writeFileSync(f, JSON.stringify(v));
const chunks = (from, to, size) => { const out = []; for (let a = from; a <= to; a += size * DAY) out.push([ymd(a), ymd(Math.min(a + (size - 1) * DAY, to))]); return out; };

const hmsOut = (x) => { x = Math.round(x); const h = Math.floor(x / 3600), m = Math.floor((x % 3600) / 60), q = x % 60; return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(q).padStart(2, "0")}`; };

/** The athlete state the lab shows and the coach explains. Pure: data in, numbers out. */
export function athleteState({ profile, activities, others = [], check = null, wellness, raceNotes = {}, plannedKm = null, fit = {} }, today = ymd(Date.now())) {
  const t0 = Date.parse(today);
  const runs = [...(activities ?? [])].sort((a, b) => a.start.localeCompare(b.start));
  const since = (days) => runs.filter((r) => Date.parse(r.date) > t0 - days * DAY && r.date <= today);
  const p = profile ?? null;

  // weekly km, last 8 weeks (oldest first; week 8 = the 7 days ending today)
  const weeklyKm = Array.from({ length: 8 }, (_, i) => {
    const hi = t0 - (7 - i) * 7 * DAY, lo = hi - 7 * DAY;
    return runs.filter((r) => Date.parse(r.date) > lo && Date.parse(r.date) <= hi).reduce((a, r) => a + r.distM, 0) / 1000;
  });
  const last8 = since(56), km8 = last8.reduce((a, r) => a + r.distM, 0) / 1000;
  const meanWeeklyKm = km8 / 8;
  const trainingPaceS = km8 > 0 ? last8.reduce((a, r) => a + (r.movingS ?? r.durS), 0) / km8 : null;
  const longest30 = Math.max(0, ...since(30).map((r) => r.distM / 1000));

  // best fitness anchor: the PR with the highest VDOT in the last 12 months (or any, if none is dated)
  const anchors = (p?.prs ?? []).map((r) => ({ ...r, distM: DIST[r.dist], timeS: hms(r.time) }))
    .map((r) => ({ ...r, vdot: vdot(r.distM, r.timeS) }))
    .filter((r) => r.vdot && (!r.date || Date.parse(r.date) > t0 - 365 * DAY));
  // no PR typed (or an older one): the strongest whole Garmin run of 5 km to a half in the last 12 months, a floor
  // (a training run is rarely all-out, so it can only under-rate the runner)
  const fromWatch = since(365).filter((r) => r.distM >= 5000 && r.distM <= 21500 && r.durS > 0)
    .map((r) => ({ dist: "garmin", km: Math.round(r.distM / 100) / 10, distM: r.distM, timeS: r.durS, time: hmsOut(r.durS), date: r.date, vdot: vdot(r.distM, r.durS) }))
    .filter((r) => r.vdot).sort((a, b) => b.vdot - a.vdot)[0];
  // results: runs tagged "race" in Garmin Connect, plus untagged ones that look like a race (a standard distance ±3 %,
  // the best VDOT within ±120 days by less than 1.5, run hard: avg HR ≥ 76 % of max). They calibrate like a typed PR.
  const hrMaxSeen = hrMaxFrom(runs.map((r) => r.maxHr).filter(Boolean));
  const tagged = detectRaces(runs.filter((r) => r.date <= today), p?.hrMax ?? hrMaxSeen, raceNotes)
    .map((r) => ({ dist: "race", km: Math.round(r.distM / 100) / 10, distM: r.distM, timeS: r.durS, time: hmsOut(r.durS), date: r.date, id: r.id, vdot: vdot(r.distM, r.durS) }))
    .filter((r) => r.vdot);
  const real = [...anchors.filter((a) => a.date), ...tagged];
  anchors.push(...tagged.filter((r) => Date.parse(r.date) > t0 - 365 * DAY)); // dated results: these calibrate; without any, the best watch run does
  if (fromWatch) anchors.push(fromWatch);
  const best = anchors.sort((a, b) => b.vdot - a.vdot)[0] ?? null;

  // heart-rate limits: the profile's, else the watch's (third-highest max HR, median resting HR of 30 days)
  const wdays = Object.keys(wellness ?? {}).filter((d) => d <= today).sort().slice(-30);
  const rhr30 = wdays.map((d) => wellness[d].rhr).filter(Boolean).sort((a, b) => a - b);
  const hr = {
    max: p?.hrMax ?? hrMaxFrom(runs.map((r) => r.maxHr).filter(Boolean)),
    rest: p?.hrRest ?? (rhr30.length >= 7 ? rhr30[Math.floor(rhr30.length / 2)] : null),
  };
  hr.source = p?.hrMax && p?.hrRest ? "profile" : "garmin";

  // fitness now: every steady run with HR → an effective VO2max; their recency-weighted median is the index,
  // calibrated to the runner's own results (race VDOT ÷ index in the 6 weeks before that race)
  const est = hr.max && hr.rest ? runs.map((r) => ({ id: r.id, date: r.date, e: hrVo2max({ distM: r.distM, timeS: r.movingS ?? r.durS, avgHr: r.avgHr, elevGain: r.elevGain /* gapMs: Garmin has it only for the newest runs; mixing it in skews the calibration */ }, hr.rest, hr.max) })).filter((x) => x.e) : [];
  const dayBefore = (d) => ymd(Date.parse(d) - DAY);
  const calibAll = (real.length ? real : fromWatch ? [fromWatch] : []).map((a) => {
    const idx = fitnessIndex(est.filter((x) => x.date !== a.date), dayBefore(a.date));
    return idx ? { ...a, index: idx.value, ratio: a.vdot / idx.value } : null;
  }).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date));
  const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
  // races up to 30 km measure fitness; marathons also measure preparation (the fade), so they are modelled apart
  const isMar = (c) => c.distM >= 40000;
  const calib = calibAll.some((c) => !isMar(c)) ? calibAll.filter((c) => !isMar(c)) : calibAll;
  const ratio = calib.length ? med(calib.map((c) => c.ratio)) : null;
  const HALF = 21097.5;
  const fadeK = (T, halfS) => Math.log(T / halfS) / Math.log(MARATHON / HALF);
  // each marathon: his best 10K–30K race of the 7 months before it sets the fitness; the rest of the time is the fade
  // (the HR index runs low in marathon blocks, so it does not stand in here)
  const shortRaces = real.filter((r) => r.date && r.distM >= 9500 && r.distM < 30000);
  const marathons = real.filter((r) => r.date && r.distM >= 40000).sort((a, b) => a.date.localeCompare(b.date)).map((c) => {
    const t = Date.parse(c.date);
    const sr = shortRaces.filter((r) => Date.parse(r.date) < t && Date.parse(r.date) > t - 210 * DAY).sort((a, b) => b.vdot - a.vdot)[0];
    const halfEq = sr ? raceTime(sr.vdot, HALF) : null;
    return { ...c, from: sr ? { date: sr.date, km: sr.km, time: sr.time } : null, halfEq, k: halfEq ? fadeK(c.timeS, halfEq) : null, block: trainingBlock(runs, c.date) };
  });
  const fade = fadeModel(marathons.filter((m) => m.k).map((m) => ({ k: m.k, meanKm: m.block.meanKm })));
  const blockNow = trainingBlock(runs, ymd(t0 + DAY));
  const idxNow = fitnessIndex(est, today);
  const vdotNow = ratio && idxNow ? ratio * idxNow.value : null;
  // ± one standard error of the weighted median, in VDOT points
  const vdotSe = vdotNow ? ratio * ((idxNow.q75 - idxNow.q25) / 1.35) * 1.25 / Math.sqrt(idxNow.n) : null;
  // accuracy on his own races: each race predicted from the calibration of the others (leave one out)
  // marathons: the half-marathon equivalent of that day, stretched by the fade the other marathons predict for that block
  const row = (c, predS, extra = {}) => ({ id: c.id ?? null, date: c.date, km: Math.round(c.distM / 100) / 10, actual: c.time, predicted: hmsOut(predS), errPct: Math.round(((predS - c.timeS) / c.timeS) * 1000) / 10, ...extra });
  const backtest = calib.length >= 2 ? [
    ...calib.map((c, i) => row(c, raceTime(med(calib.filter((_, j) => j !== i).map((x) => x.ratio)) * c.index, c.distM))),
    ...marathons.filter((m) => m.k).map((m, i, ms) => {
      const fm = fadeModel(ms.filter((_, j) => j !== i).map((x) => ({ k: x.k, meanKm: x.block.meanKm })));
      return fm ? row(m, riegel(m.halfEq, HALF, MARATHON, fm.kAt(m.block.meanKm)), { blockKm: m.block.meanKm }) : null;
    }).filter(Boolean),
  ].sort((a, b) => a.date.localeCompare(b.date)) : null;
  const trend = ratio ? Array.from({ length: 26 }, (_, i) => ymd(t0 - (25 - i) * 7 * DAY))
    .map((d) => ({ date: d, i: fitnessIndex(est, d) })).filter((x) => x.i).map((x) => ({ date: x.date, vdot: Math.round(ratio * x.i.value * 10) / 10 })) : [];
  const fitVdot = vdotNow ?? best?.vdot ?? null;

  // critical speed from the runs of 2–25 min only (whole activities: a rough floor until we read the FIT laps);
  // long runs alone would fit a slow line and drag the marathon range down
  const cs = criticalSpeed(since(56).map((r) => ({ distM: r.distM, timeS: r.movingS ?? r.durS })).filter((e) => e.timeS >= 120 && e.timeS <= 1500));

  // load: Banister TRIMP when there is HR and the profile has max/rest HR, else minutes × 1 (labelled)
  const hrOk = hr.max && hr.rest;
  const loads = runs.map((r) => ({ date: r.date, load: (hrOk && r.avgHr ? trimp((r.movingS ?? r.durS) / 60, r.avgHr, hr.rest, hr.max, p?.sex) : null) ?? (r.movingS ?? r.durS) / 60 }));
  // the gym, the bike, the pool and long walks tire him too: same scale (TRIMP; the gym has a floor, see otherLoad)
  const otherRows = (others ?? []).filter((o) => o.date <= today);
  for (const o of otherRows) loads.push({ date: o.date, load: otherLoad(o, hrOk ? hr.rest : null, hrOk ? hr.max : null, p?.sex) });
  const crossWindow = (days) => {
    const xs = otherRows.filter((o) => Date.parse(o.date) > t0 - days * DAY);
    const by = {};
    for (const o of xs) { const k = (by[o.kind] ??= { kind: o.kind, n: 0, min: 0, load: 0 }); k.n++; k.min += o.durS / 60; k.load += otherLoad(o, hrOk ? hr.rest : null, hrOk ? hr.max : null, p?.sex); }
    return Object.values(by).map((k) => ({ ...k, min: Math.round(k.min), load: Math.round(k.load) })).sort((a, b) => b.load - a.load);
  };
  const chart = pmc(loads, today);
  const form = chart.at(-1) ?? null;

  // readiness: HRV vs baseline, plus resting HR vs its 30-day mean
  const days = Object.keys(wellness ?? {}).filter((d) => d <= today).sort();
  // HRV only counts when the watch measured it in the last 2 nights (it needs to be worn to sleep): old nights say nothing
  const hrvDays = days.filter((d) => wellness[d].hrv > 0 && d >= addDay(today, -60));
  const hrv = hrvDays.length && hrvDays.at(-1) >= addDay(today, -1) ? hrvReadiness(hrvDays.map((d) => wellness[d].hrv))
    : { status: "unknown", reason: hrvDays.length ? `no HRV since ${hrvDays.at(-1)} (the watch measures it only when worn to sleep)` : "no HRV yet" };
  const rec = recovery(wellness, today);
  // yesterday's morning too: the plan changes today's session only when two mornings in a row look bad (coach-plan.mjs)
  const yday = addDay(today, -1), recY = recovery(wellness, yday);
  const worn = (d) => wellness?.[d] && (wellness[d].sleepS > 0 || wellness[d].hrv > 0);
  const vo2Days = days.filter((d) => wellness[d].vo2 > 0), vo2Day = vo2Days.at(-1);
  const vo2Then = vo2Day && vo2Days.filter((d) => d <= addDay(vo2Day, -56)).at(-1);
  const rhrs = days.slice(-30).map((d) => wellness[d].rhr).filter(Boolean);
  const rhrToday = wellness?.[today]?.rhr ?? wellness?.[days.at(-1)]?.rhr ?? null;
  const rhrMean = rhrs.length ? rhrs.reduce((a, b) => a + b, 0) / rhrs.length : null;

  // race day: the 16 weeks before it as planned (km already run + the plan's targets), so the fade follows the training
  let projection = null;
  if (fade && p?.race?.date && fitVdot) {
    const pk = plannedKm?.length ? plannedKm : null;
    const blockKm = pk ? Math.round((pk.reduce((a, x) => a + x, 0) / pk.length) * 10) / 10 : null;
    const k = blockKm ? fade.kAt(blockKm) : null;
    const goalHalf = (g, kk) => g / (MARATHON / HALF) ** kk;
    const bestRecent = shortRaces.filter((r) => Date.parse(r.date) > t0 - 2 * 365 * DAY).sort((a, b) => b.vdot - a.vdot)[0];
    projection = blockKm ? {
      blockKm, k,
      ifFitnessNow: Math.round(riegel(raceTime(fitVdot, HALF), HALF, MARATHON, k)),
      ifBestFitness: bestRecent ? { from: { date: bestRecent.date, km: bestRecent.km, time: bestRecent.time }, s: Math.round(riegel(raceTime(bestRecent.vdot, HALF), HALF, MARATHON, k)) } : null,
      goalHalfS: hms(p?.goal) ? Math.round(goalHalf(hms(p.goal), k)) : null,
      kAt: [40, 50, 60, 70, 80, 90].map((km) => ({ km, k: fade.kAt(km), s: Math.round(riegel(raceTime(fitVdot, HALF), HALF, MARATHON, fade.kAt(km))) })),
    } : null;
  }
  const bestShort = anchors.filter((a) => a.distM < MARATHON - 1000).sort((a, b) => b.vdot - a.vdot)[0] ?? null;
  const kPersonal = fade ? fade.kAt(blockNow.meanKm) : personalExponent(real.filter((r) => r.date && r.distM && r.timeS));
  const prediction = marathonEnsemble({ best: bestShort, vdotNow, kPersonal, cs: null /* whole easy runs fit a jogging speed, not a critical one: back in once the FIT laps give real efforts */, weeklyKm: meanWeeklyKm || null, trainingPaceS });
  const goalS = hms(p?.goal);
  let goalVdot = null;
  if (goalS) { let lo = 20, hi = 85; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (raceTime(m, MARATHON) > goalS) lo = m; else hi = m; } goalVdot = (lo + hi) / 2; }
  const raceDate = p?.race?.date ?? null;

  return {
    today,
    race: raceDate ? { ...p.race, weeks: Math.round(((Date.parse(raceDate) - t0) / DAY / 7) * 10) / 10 } : null,
    volume: { weeklyKm: weeklyKm.map((x) => Math.round(x * 10) / 10), meanWeeklyKm: Math.round(meanWeeklyKm * 10) / 10, trainingPaceS, runs8w: last8.length, longest30Km: Math.round(longest30 * 10) / 10 },
    fitness: fitVdot ? {
      anchor: best && { dist: best.dist, time: best.time, date: best.date, km: best.km ?? null },
      source: vdotNow ? "hr" : best.dist === "garmin" ? "garmin" : "pr",
      vdot: Math.round(fitVdot * 10) / 10, se: vdotSe && Math.round(vdotSe * 10) / 10, paces: trainingPaces(fitVdot),
      races: Object.fromEntries([["5k", 5000], ["10k", 10000], ["half", 21097.5], ["marathon", MARATHON]].map(([k, d]) => [k, Math.round(raceTime(fitVdot, d))])),
      runsUsed: idxNow?.n ?? 0, hr,
      calibration: calib.map(({ dist, km, time, date, vdot: v, ratio: r }) => ({ dist, km: km ?? null, time, date, vdot: Math.round(v * 10) / 10, ratio: Math.round(r * 1000) / 1000 })),
      backtest, trend, kPersonal,
      fade: fade && { k: fade.k, slope: fade.slope, fitted: fade.fitted, n: fade.n, kNow: kPersonal, blockNowKm: blockNow.meanKm,
        marathons: marathons.map((m) => ({ date: m.date, time: m.time, from: m.from, k: m.k && Math.round(m.k * 1000) / 1000, block: m.block })) },
      projection,
    } : null,
    goal: goalS ? { time: p.goal, vdot: Math.round(goalVdot * 10) / 10, ...(kPersonal ? { halfNeededS: projection?.goalHalfS ?? Math.round(goalS / (MARATHON / 21097.5) ** kPersonal), vdotPersonal: Math.round(vdot(21097.5, projection?.goalHalfS ?? goalS / (MARATHON / 21097.5) ** kPersonal) * 10) / 10 } : {}), paceS: goalS / (MARATHON / 1000), gapVdot: fitVdot ? Math.round((goalVdot - fitVdot) * 10) / 10 : null } : null,
    prediction,
    criticalSpeed: cs,
    crossTraining: otherRows.length ? { week: crossWindow(7), month: crossWindow(28),
      recent: otherRows.slice(-6).reverse().map((o) => ({ date: o.date, kind: o.kind, min: Math.round(o.durS / 60), avgHr: o.avgHr ?? null })) } : null,
    load: form ? { ctl: Math.round(form.ctl), atl: Math.round(form.atl), tsb: Math.round(form.tsb), basis: hrOk ? "trimp" : "minutes", last42: chart.slice(-42).map((r) => ({ date: r.date, ctl: Math.round(r.ctl), atl: Math.round(r.atl), tsb: Math.round(r.tsb) })) } : null,
    readiness: { hrv, recovery: rec, check: check && check.date === today ? { ...check, verdict: checkVerdict(check) } : null, garminVo2: vo2Day ? { value: wellness[vo2Day].vo2, date: vo2Day, change8w: vo2Then ? Math.round((wellness[vo2Day].vo2 - wellness[vo2Then].vo2) * 10) / 10 : null } : null, rhr: rhrToday, rhrMean: rhrMean && Math.round(rhrMean * 10) / 10, rhrUp: rhrToday && rhrMean && worn(today) ? rhrToday - rhrMean >= 5 : null,
      yesterday: { recovery: recY.status, hrvRed: hrvDays.filter((d) => d <= yday).length >= 1 && hrvDays.filter((d) => d <= yday).at(-1) >= addDay(yday, -1) ? hrvReadiness(hrvDays.filter((d) => d <= yday).map((d) => wellness[d].hrv)).status === "red" : false,
        rhrUp: wellness?.[yday]?.rhr && rhrMean && worn(yday) ? wellness[yday].rhr - rhrMean >= 5 : false } },
    guards: { nextLongRunMaxKm: Math.round((longRunCheck(1, longest30 || null)?.limitKm ?? 10) * 10) / 10 },
    recent: runs.slice(-10).reverse().map((r) => runOut(r, fit[r.id])),
    // quality sessions (reps found in the FIT file), newest first, and how he felt lately
    workouts: runs.filter((r) => fit[r.id]?.workout && fit[r.id].kind !== "strides").slice(-12).reverse().map((r) => runOut(r, fit[r.id], true)),
    feel: feelSummary(runs.filter((r) => Date.parse(r.date) > t0 - 14 * DAY && r.date <= today).map((r) => fit[r.id]).filter((x) => x && !x.err)),
    // his effort answers (watch, 1–10) next to what heart rate and training effect say: this week and the last 4
    effortCheck: (() => {
      const rows = (days) => runs.filter((r) => Date.parse(r.date) > t0 - days * DAY && r.date <= today && fit[r.id] && !fit[r.id].err && fit[r.id].rpe != null && r.distM >= 1500)
        .map((r) => ({ date: r.date, km: Math.round(r.distM / 100) / 10, rpe: fit[r.id].rpe, feel: fit[r.id].feel ?? null,
          expected: expectedRpe({ zones: r.zones, minutes: (r.movingS ?? r.durS) / 60, te: r.te ?? fit[r.id].te ?? null }) }));
      const week = rpeCheck(rows(7)), month = rpeCheck(rows(28));
      return month ? { week: week && { ...week, runs: week.runs.slice(0, 7) }, month: { ...month, runs: month.runs.slice(0, 12) } } : null;
    })(),
    fitCoverage: { read: Object.values(fit).filter((x) => !x.err).length, from: FIT_FROM },
  };
}

/** What he reads after the check: the verdict and today's session as it stands now. */
export function checkReply(v, c, td) {
  if (!v) return null;
  const day = td ? `${ES_TYPE[td.type] ?? td.type}${td.km ? ` ${String(td.km).replace(".", ",")} km` : ""}` : null;
  const ch = td?.adapted?.startsWith("check-");
  const why = v.why.filter((k) => k !== "pain").map((k) => ({ legs: "piernas pesadas", mood: "sin ganas", sleep: "dormiste mal" })[k]).join(", ");
  if (v.level === "stop") return `🔴 Con dolor, hoy no corras${ch ? ": dejé el día como descanso" : ""}. Si mañana sigue, o si te duele al caminar, consulta a un kinesiólogo.`;
  if (v.level === "easy") return `🟠 Hoy suave${why ? ` (${why}${c.pain === 2 ? ", y una molestia" : ""})` : c.pain === 2 ? " por la molestia" : ""}${ch && day ? `: cambié la sesión a <b>${htmlEsc(day)}</b>` : day ? `: <b>${htmlEsc(day)}</b> sin forzar el ritmo` : ""}.${c.pain === 2 ? " Si la molestia sube mientras corres, para." : ""}`;
  if (v.level === "trim") return `🟡 Ojo: ${why}.${ch && day ? ` Te saqué un tercio de las repeticiones: <b>${htmlEsc(day)}</b>.` : " Sale como está, pero si en el calentamiento no mejora, acórtalo."}`;
  return `🟢 Todo en orden: sale tal como está${day ? `, <b>${htmlEsc(day)}</b>` : ""}.`;
}

const ES_DOW = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const ES_TYPE = { rest: "Descanso", easy: "Suave", long: "Tirada larga", threshold: "Umbral", intervals: "Series", marathon: "Ritmo maratón", race: "Carrera", run: "Corrida" };
/** "dormiste 7 h 10 · Body Battery 87 · FC reposo 52 (+4) · estrés ayer 48" from coach-models.mjs recovery() parts. */
export function recoveryLine(rec) {
  const sign = (x) => (x > 0 ? `+${x}` : `${x}`);
  return (rec?.parts ?? []).map((p) => p.key === "sleep" ? `dormiste ${Math.floor(p.value / 60)} h ${String(p.value % 60).padStart(2, "0")}`
    : p.key === "hrv" ? `VFC ${p.value} ms (normal ${p.base})` : p.key === "rhr" ? `FC reposo ${p.value}${Math.abs(p.delta) >= 2 ? ` (${sign(Math.round(p.delta))})` : ""}`
    : p.key === "bb" ? `Body Battery ${p.value}` : p.key === "stress" ? `estrés ayer ${p.value}${p.value - p.base >= 8 ? " (alto)" : ""}` : "").filter(Boolean).join(" · ");
}
/** Monday's line: his effort answers of the last 7 days next to the watch's. */
export function effortLine(ec) {
  const c = (x) => String(x).replace(".", ",");
  const head = `🎯 Tu esfuerzo (7 días): anotaste ${c(ec.rpe)}/10 en promedio, el reloj midió ${c(ec.expected)} · ${ec.close} de ${ec.n} calzan`;
  return ec.verdict === "low" ? `${head}. Te estás quedando corto: en series, umbral o tiradas largas pon 7–8 aunque te hayan salido bien.`
    : ec.verdict === "high" ? `${head}. Estás anotando más duro que lo que midió el reloj: si fue suave, pon 2–3 aunque te haya costado (eso va en "cómo te sentiste").`
    : `${head}. Bien calibrado.`;
}
const ES_KIND = { strength: "gimnasio", bike: "bici", swim: "natación", hike: "trekking", walk: "caminata", mobility: "movilidad", other: "otro" };
const ES_HRV = { green: "verde", amber: "ámbar", red: "roja", unknown: "sin datos" };
const mmss = (x) => `${Math.floor(x / 60)}:${String(Math.round(x % 60)).padStart(2, "0")}`;
const htmlEsc = (x) => String(x ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
/** Spanish, Telegram HTML: the session of the day as a coach would text it. */
export function morningText(o, s) {
  const v = o?.view, pl = o?.plan;
  if (!v?.today || !pl) return null;
  const d = v.today, dd = (x) => `${ES_DOW[new Date(`${x}T00:00:00Z`).getUTCDay()]} ${Number(x.slice(8))}`;
  const pace = (k) => (k === "easy" ? `${mmss(pl.paces.easy[0])}–${mmss(pl.paces.easy[1])}` : mmss(pl.paces[k]));
  const name = { easy: "suave", marathon: "ritmo maratón", threshold: "umbral", interval: "series" };
  const steps = (d.steps ?? []).map((x) => x.kind === "warmup" ? `${x.km} km de calentamiento` : x.kind === "cooldown" ? `${x.km} km de enfriamiento`
    : x.kind === "reps" ? `${x.n} × ${x.distM} m a ${pace(x.pace)}/km, ${x.restS >= 120 ? `${x.restS / 60} min` : `${x.restS} s`} de trote entre cada una`
    : x.kind === "strides" ? `${x.n} aceleraciones de ${x.sec} s al final` : x.kind === "run" && d.steps.length > 1 ? `${x.km} km ${name[x.pace] ?? x.pace} (${pace(x.pace)}/km)` : null).filter(Boolean);
  const lines = [`🏃 <b>Hoy, ${dd(d.date)}: ${ES_TYPE[d.type] ?? d.type}${d.km ? ` · ${d.km} km` : ""}</b>${d.pace ? ` a ${mmss(d.pace[0])}–${mmss(d.pace[1])}/km` : ""}`];
  for (const x of steps) lines.push(`• ${htmlEsc(x)}`);
  if (d.adapted) lines.push(`⚠️ Ajustado hoy: ${{ "hrv-red": "VFC baja", "rhr-up": "FC en reposo alta", fatigue: "fatiga acumulada", "hrv-amber": "VFC algo baja", "recovery-red": "recuperación baja", "recovery-amber": "recuperación regular", "check-pain": "dolor en tu chequeo", "check-easy": "tu chequeo", "check-trim": "tu chequeo" }[d.adapted] ?? d.adapted}.`);
  if (d.caution && !d.adapted) lines.push("⚠️ Tu recuperación salió baja, pero mantenemos la sesión que tenías: hazla por sensaciones. Si mañana sigue baja, el plan la ajusta.");
  const r = s?.readiness, rec = r?.recovery;
  if (rec?.noWatch) lines.push("😴 Dormiste sin reloj: sin sueño ni VFC, el pulso en reposo y la Body Battery de esta mañana no cuentan en contra.");
  if (rec?.score != null) lines.push(`${{ green: "🟢", amber: "🟡", red: "🔴" }[rec.status]} Recuperación ${rec.score}/100: ${recoveryLine(rec)}`);
  else lines.push(`VFC ${ES_HRV[r?.hrv?.status ?? "unknown"]} · FC reposo ${r?.rhr ?? "–"}${r?.rhrUp ? " (alta)" : ""}`);
  lines.push(`Frescura ${s?.load?.tsb ?? "–"}${rec?.missing?.includes("sleep") && !rec?.noWatch ? " · duerme con el reloj para medir sueño y VFC" : ""}`);
  if (v.tomorrow) lines.push(`Mañana: ${ES_TYPE[v.tomorrow.type] ?? v.tomorrow.type}${v.tomorrow.km ? ` ${v.tomorrow.km} km` : ""}`);
  const ec = s?.effortCheck?.week;
  if (ec && new Date(`${d.date}T00:00:00Z`).getUTCDay() === 1) lines.push(effortLine(ec));
  const gyms = (v.week.days ?? []).filter((x) => x.gym);
  const others = (s?.crossTraining?.week ?? []).filter((x) => x.kind !== "strength" && x.kind !== "mobility" && x.min >= 20);
  lines.push(`Semana: ${v.week.doneKm} de ${v.week.plannedKm} km${gyms.length ? ` · gimnasio ${gyms.filter((x) => x.gym.done).length} de ${gyms.length}` : ""}${others.length ? ` · además ${others.map((x) => `${ES_KIND[x.kind]} ${x.min} min`).join(", ")}` : ""} · faltan ${v.weeksToRace} semanas para ${htmlEsc(pl.race?.name)}`);
  return lines.join("\n");
}

/** @param {{ dataDir: string, Bad: typeof Error, owners: { check(token: string, address: string): true }, owner: () => string | null, key: () => string | null, fetchImpl?: typeof fetch, now?: () => number }} o */
/**
 * What each day of a week was, for the coach report: the day's longest run decides ("series 5 × 1200 m", "fondo",
 * "carrera", "rodaje"). From the .FIT reading (server/garmin-fit.mjs workoutKind) and the race detection.
 * → { "YYYY-MM-DD": { kind: race|intervals|tempo|fartlek|strides|long|easy, reps?: n, repM?: m } }
 */
export function sessionKinds(acts, fit = {}, races = new Set()) {
  const byDay = {};
  for (const a of acts) if (a.distM >= 1000 && (!byDay[a.date] || a.distM > byDay[a.date].distM)) byDay[a.date] = a;
  const out = {};
  for (const [date, a] of Object.entries(byDay)) {
    const x = fit[a.id] && !fit[a.id].err ? fit[a.id] : {}, reps = x.workout?.reps ?? [];
    const k = x.kind ?? "steady";
    let kind = races.has(a.id) || a.race ? "race" : /intervals/.test(k) ? "intervals" : k === "tempo" || k === "fartlek" || k === "strides" ? k : a.distM >= 16000 ? "long" : "easy";
    const o = { kind };
    if (reps.length >= 2 && kind !== "race") {
      const m = reps.map((r) => r.distM).sort((p, q) => p - q)[Math.floor(reps.length / 2)];
      o.reps = reps.length; o.repM = m >= 1000 ? Math.round(m / 100) * 100 : Math.round(m / 50) * 50;
      const ps = reps.map((r) => r.paceS ?? (r.timeS && r.distM ? r.timeS / (r.distM / 1000) : 0)).filter((x) => x > 0);
      if (ps.length) o.repPaceS = Math.round(ps.reduce((a, x) => a + x, 0) / ps.length);
    }
    out[date] = o;
  }
  return out;
}

/**
 * One athlete's lab: his Garmin data, plan, calendar, coach notes, all in `dir`. The owner's lives in DATA_DIR/lab
 * (key from the .env); every other runner's in DATA_DIR/labs/<address> (the key he pasted, kept encrypted).
 */
function athleteLab({ dir, Bad, key, who = null, review = null, fetchImpl = fetch, now = () => Date.now() }) {
  mkdirSync(dir, { recursive: true });
  const f = (name) => join(dir, `${name}.json`);
  const garmin = garminClient({ key, fetchImpl, now });
  let syncing = null;

  // ---------- his day, in his time zone ----------
  // The newest of: the zone his phone reported when he opened the app (lab/tz.json, an IANA name) and the watch's UTC
  // offset at his last run. Abroad, either one moves "today" to the local day there. Until then: America/Santiago.
  let zoneCache = null;
  function zone() {
    if (zoneCache) return zoneCache;
    const c = read(f("tz"), null), acts = read(f("activities"), []);
    let last = null;
    for (let i = acts.length - 1; i >= 0 && i >= acts.length - 30; i--) if (acts[i].tzMin != null) { last = acts[i]; break; }
    const lastAt = last ? Date.parse(`${last.start}Z`) - last.tzMin * 60_000 : 0;
    zoneCache = c?.tz && Date.parse(c.at) >= lastAt ? { tz: c.tz, from: "phone" } : last ? { off: last.tzMin, from: "watch" } : { tz: c?.tz ?? DEFAULT_TZ, from: c?.tz ? "phone" : "default" };
    return zoneCache;
  }
  const parts = (t) => {
    const z = zone();
    if (z.off != null) { const d = new Date(t + z.off * 60_000).toISOString(); return { day: d.slice(0, 10), hm: d.slice(11, 16) }; }
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: z.tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(t).map((x) => [x.type, x.value]));
    return { day: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
  };
  const dayNow = () => parts(now()).day;
  const daysAgo = (k) => ymd(Date.parse(dayNow()) - k * DAY);
  /** The zone his phone is in (sent by the app); written when it changes or once an hour. */
  function setTz(tz) {
    if (!validTz(tz)) return;
    const c = read(f("tz"), null);
    if (c?.tz === tz && now() - Date.parse(c.at) < 3600_000) return;
    write(f("tz"), { tz, at: new Date(now()).toISOString() });
    zoneCache = null;
  }
  let rowsCache = null;

  // FIT files: each run since FIT_FROM (and every race) once, newest first, a pause between downloads; the summary
  // (workout reps, RPE/feel, decoupling, terrain) and the weather at its start go to lab/fit.json
  let fitting = null;
  async function fitBackfill({ max = Infinity, pause = 800 } = {}) {
    const fit = read(f("fit"), {}), acts = read(f("activities"), []);
    const races = new Set(detectRaces(acts, hrMaxFrom(acts.map((r) => r.maxHr).filter(Boolean)), read(f("racenotes"), {})).map((r) => r.id));
    const fresh = (x) => x && (x.err || x.v >= FIT_V);
    const todo = acts.filter((a) => !fresh(fit[a.id]) && (a.date >= FIT_FROM || races.has(a.id))).sort((a, b) => b.start.localeCompare(a.start)).slice(0, max);
    let n = 0;
    let slowestRepS = null;
    try { slowestRepS = stateNow().fitness?.paces?.marathon ?? null; } catch { /* no fitness yet */ }
    for (const a of todo) {
      try {
        const sum = await fetchFitSummary({ base: BASE, token: garmin.token, fetchImpl, slowestRepS }, a.id);
        if (sum.at) sum.weather = await weatherAt(sum.at, { fetchImpl, now: now() }).catch(() => null);
        fit[a.id] = sum;
      } catch (e) {
        if (e.status === 429 || e.status >= 500 || !e.status) { console.error("lab fit stop", e.status ?? e.message); break; }
        fit[a.id] = { err: e.status }; // e.g. a manual entry without a file: do not ask again
      }
      if (++n % 10 === 0) write(f("fit"), fit);
      if (pause) await new Promise((r) => setTimeout(r, pause));
    }
    write(f("fit"), fit);
    return { done: n, left: todo.length - n };
  }
  const startFit = (opts) => { if (!fitting && key()) fitting = fitBackfill(opts).catch((e) => console.error("lab fit", e.message)).finally(() => { fitting = null; }); return fitting; };

  const status = () => {
    const acts = read(f("activities"), []), well = read(f("wellness"), {}), sync = read(f("sync"), null), fit = read(f("fit"), {});
    return { garmin: { configured: !!key(), lastSync: sync?.at ?? null, error: sync?.error ?? null, counts: { runs: acts.length, days: Object.keys(well).length, fit: Object.values(fit).filter((x) => !x.err).length }, reading: !!fitting }, profile: read(f("profile"), null) };
  };

  // the 16 weeks before race day as they stand: km run for the weeks gone, the plan's target for the rest
  function plannedKm(acts) {
    const plan = read(f("plan"), null), today = dayNow();
    const ws = (plan?.weeks ?? []).filter((w) => w.w >= 1 && w.w <= 16);
    if (ws.length < 8) return null;
    return ws.map((w) => {
      const end = ymd(Date.parse(w.start) + 7 * DAY);
      return end <= today ? acts.filter((r) => r.date >= w.start && r.date < end).reduce((a, r) => a + r.distM / 1000, 0) : w.targetKm;
    });
  }
  /** He says whether a run was a race at full effort (by activity id, or by date: the longest run that day). */
  function noteRace({ id, date, allOut, note }) {
    const acts = read(f("activities"), []);
    const a = id ? acts.find((x) => x.id === String(id)) : acts.filter((x) => x.date === date).sort((x, y) => y.distM - x.distM)[0];
    if (!a) throw new Bad(id ? "unknown activity" : `no run on ${date}`);
    if (typeof allOut !== "boolean") throw new Bad("allOut must be true or false");
    const n0 = typeof note === "string" ? note.slice(0, 300) : undefined;
    write(f("racenotes"), { ...read(f("racenotes"), {}), [a.id]: { allOut, ...(n0 ? { note: n0 } : {}), at: dayNow() } });
    try { replan(); } catch (e) { console.error("lab replan", e.message); }
    return { id: a.id, date: a.date, km: Math.round(a.distM / 100) / 10, allOut };
  }
  // what the coach still wants to know: races the model misses by ≥ 4 % (was it all-out?), never asked twice
  function questionsNow(s = stateNow()) {
    const notes = read(f("racenotes"), {});
    return (s.fitness?.backtest ?? []).filter((b) => b.id && !notes[b.id] && Math.abs(b.errPct) >= 4)
      .map((b) => ({ id: b.id, kind: "all-out", date: b.date, km: b.km, time: b.actual, predicted: b.predicted, errPct: b.errPct }));
  }
  const stateNow = () => { const acts = read(f("activities"), []); return athleteState({ profile: read(f("profile"), null), activities: acts, others: read(f("others"), []), check: checkToday(), wellness: read(f("wellness"), {}), raceNotes: read(f("racenotes"), {}), plannedKm: plannedKm(acts), fit: Object.fromEntries(Object.entries(read(f("fit"), {})).filter(([, x]) => x.err || x.v >= FIT_V)) }, dayNow()); };
  const prefsStored = () => cleanPrefs(read(f("prefs"), {}), read(f("profile"), null)?.daysPerWeek ?? 6);
  // the plan sees his own away days plus the calendar's blocks he did not ignore
  const calBlocks = () => { const c = read(f("calendar"), null); return c?.events ? blocks(c.events, dayNow(), { ignore: c.ignore ?? [] }) : []; };
  const prefsNow = () => { const p = prefsStored(); return { ...p, away: [...p.away, ...calBlocks().filter((b) => !b.ignored).map(({ from, to, why, src }) => ({ from, to, why, src }))] }; };
  const calendarOut = () => { const c = read(f("calendar"), null); return c?.url ? { linked: true, where: maskUrl(c.url), at: c.at ?? null, error: c.error ?? null, blocks: calBlocks() } : { linked: false, blocks: [] }; };
  async function readCalendar() {
    const c = read(f("calendar"), null);
    if (!c?.url) return null;
    try {
      const r = await safeFetch(c.url, { timeoutMs: 10_000, maxBytes: 3_000_000 });
      if (r.status !== 200) throw new Error(`the calendar answered ${r.status}`);
      const text = r.body.toString("utf8");
      if (!/BEGIN:VCALENDAR/.test(text)) throw new Error("that link is not an iCal (.ics) calendar");
      const today = dayNow();
      // keep only what can block a run: dates and titles of events from 7 days ago to 120 days ahead
      const events = parseIcs(text).filter((e) => e.to >= daysAgo(7) && e.from <= daysAgo(-120)).map(({ from, to, summary, hours }) => ({ from, to, summary, hours }));
      write(f("calendar"), { ...c, events, at: new Date(now()).toISOString(), error: null, today });
    } catch (e) { write(f("calendar"), { ...c, error: String(e.message).slice(0, 160), at: new Date(now()).toISOString() }); }
    return calendarOut();
  }
  /** Rebuilds the plan from the fresh state and keeps a log of what changed and why (last 60 entries). */
  function replan() {
    const profile = read(f("profile"), null);
    if (!profile) return null;
    const today = dayNow();
    const { plan, changes } = adaptPlan({ prev: read(f("plan"), null), state: stateNow(), profile, prefs: prefsNow(), activities: read(f("activities"), []), today, planned: read(f("planned"), {}) });
    if (!plan) return null;
    write(f("plan"), plan);
    write(f("planned"), planSnapshot(read(f("planned"), {}), plan, read(f("activities"), []), today));
    const reasons = plan.updated?.reasons ?? [];
    if (changes.length || reasons.length) {
      const log = read(f("planlog"), []);
      // one entry per day: a later run the same day replaces it
      const entry = { at: new Date(now()).toISOString(), day: today, reasons, changes };
      const keep = log.filter((e) => e.day !== today);
      write(f("planlog"), [...keep, entry].slice(-60));
    }
    return plan;
  }
  const planOut = () => {
    const plan = read(f("plan"), null) ?? replan();
    // a gym day is done when the watch has a strength session that day
    const gymDays = new Set(read(f("others"), []).filter((o) => o.kind === "strength").map((o) => o.date));
    for (const w of plan?.weeks ?? []) for (const d of w.days) if (d.gym && gymDays.has(d.date)) d.gym = { ...d.gym, done: true };
    return { plan, view: todayView(plan, dayNow()), log: read(f("planlog"), []).slice(-10).reverse(), prefs: prefsStored(), calendar: calendarOut() }; };

  async function sync(days, { wellnessDays = days, mark = {} } = {}) {
    const to = now(), from = to - days * DAY;
    // activities: page through the search (newest first) until we pass `from`
    const byId = new Map(read(f("activities"), []).map((a) => [a.id, a]));
    const oth = new Map(read(f("others"), []).map((a) => [a.id, a]));
    for (let start = 0; start < 5000; start += 100) {
      const page = await garmin.get("/activitylist-service/activities/search/activities", { start, limit: 100, startDate: ymd(from), endDate: ymd(to) });
      const list = Array.isArray(page) ? page : page?.activityList ?? page?.activities ?? [];
      for (const a of list) { const r = normActivity(a); if (r) byId.set(r.id, r); else { const o = normOther(a); if (o) oth.set(o.id, o); } }
      if (list.length < 100) break;
    }
    await readCalendar().catch(() => null);
    const wellness = read(f("wellness"), {});
    for (const [a, b] of chunks(Math.max(from, to - wellnessDays * DAY), to, 28)) {
      const [hrv, vo2, summaries, sleep] = await Promise.all([
        garmin.get(`/hrv-service/hrv/daily/${a}/${b}`).catch(() => null),
        garmin.get(`/metrics-service/metrics/maxmet/daily/${a}/${b}`).catch(() => null),
        garmin.get("/usersummary-service/v2/dailysummaries", { startDate: a, endDate: b }).catch(() => null),
        garmin.get("/sleep-service/sleep/dailySleepSummariesByDate", { startDate: a, endDate: b }).catch(() => null),
      ]);
      mergeWellness(wellness, { hrv, summaries, sleep, vo2 });
    }
    const acts = [...byId.values()].sort((x, y) => x.start.localeCompare(y.start));
    write(f("activities"), acts); write(f("others"), [...oth.values()].sort((x, y) => x.start.localeCompare(y.start))); write(f("wellness"), wellness); write(f("sync"), { ...read(f("sync"), {}), ...mark, at: new Date(now()).toISOString() }); zoneCache = null;
    try { replan(); } catch (e) { console.error("lab replan", e.message); }
    startFit();
    return status().garmin;
  }

  function home() {
    const acts = read(f("activities"), []), fit = read(f("fit"), {});
    const out = (a) => {
      const x = fit[a.id] && !fit[a.id].err ? fit[a.id] : {};
      return { id: a.id, date: a.date, start: a.start, km: Math.round(a.distM / 10) / 100, s: Math.round(a.movingS ?? a.durS), paceS: Math.round((a.movingS ?? a.durS) / (a.distM / 1000)),
        avgHr: a.avgHr, maxHr: a.maxHr, cadence: a.cadence ? Math.round(a.cadence) : null, elev: Math.round(a.elevGain ?? 0), te: a.te, load: a.trainingLoad ? Math.round(a.trainingLoad) : null,
        vo2max: a.vo2max, zones: a.zones, race: !!a.race, rpe: x.rpe ?? null, feel: x.feel ?? null, kind: x.kind ?? null, workout: x.workout ?? null, weather: x.weather ?? null, profile: x.profile ?? null };
    };
    // the day counts, not each watch activity: a warm-up saved apart is part of the same day's km
    const recent = acts.slice(-20).reverse(), lastOne = recent[0];
    const byDay = new Map();
    for (const a of recent) {
      if (a.distM < 300) continue;
      const d = byDay.get(a.date) ?? byDay.set(a.date, { date: a.date, id: a.id, km: 0, s: 0, hrS: 0, n: 0 }).get(a.date), s = a.movingS ?? a.durS;
      d.km += a.distM / 1000; d.s += s; d.n++; if (a.avgHr) d.hrS += a.avgHr * s;
    }
    const days = [...byDay.values()].map((d) => ({ id: d.id, date: d.date, km: Math.round(d.km * 10) / 10, s: Math.round(d.s), avgHr: d.hrS ? Math.round(d.hrS / d.s) : null, n: d.n }));
    const lastDay = lastOne ? days.find((d) => d.date === lastOne.date) : null;
    const { plan, view } = planOut();
    return { last: lastOne ? { ...out(lastOne), ...(lastDay?.n > 1 ? { day: { km: lastDay.km, s: lastDay.s, n: lastDay.n } } : {}) } : null,
      recent: days.filter((d) => d.date !== lastOne?.date).slice(0, 6),
      today: view?.today ?? null, tomorrow: view?.tomorrow ?? null, week: view ? { plannedKm: view.week.plannedKm, doneKm: view.week.doneKm, phase: view.week.phase } : null,
      weeksToRace: view?.weeksToRace ?? null, race: plan?.race ?? null, paces: plan?.paces ?? null, sync: read(f("sync"), null)?.at ?? null,
      session: latestSession(), checked: read(f("peek"), null)?.at ?? null, recovery: recovery(read(f("wellness"), {}), dayNow()) };
  }
  // ---------- sessions: the plan's day against what he ran, scored (server/sessions.mjs) ----------
  const reviewKey = (e) => `${e.planned?.type}|${e.runs.map((r) => r.id).join(",")}|${e.score}${e.feel ? `|f${e.feel}` : ""}`;
  function sessions(from, to) {
    const today = dayNow(), reviews = read(f("reviews"), {}), feels = read(f("feel"), {}), fit = read(f("fit"), {});
    return sessionsFor({ planned: read(f("planned"), {}), activities: read(f("activities"), []), fit, from, to, today })
      .map((e) => {
        const set = e.runs.find((r) => r.role === "set") ?? e.runs[0], w = set && fit[set.id];
        const x = { ...e, feel: feels[e.date]?.n ?? null, watchRpe: w && !w.err ? w.rpe ?? null : null };
        return reviews[e.date]?.key === reviewKey(x) ? { ...x, review: reviews[e.date].text } : x;
      });
  }
  // ---------- how he felt (1 very easy … 5 very hard): asked after each session, in the app and on Telegram ----------
  const FEEL_ES = ["", "muy fácil", "fácil", "justo", "duro", "muy duro"];
  function setFeel(date, n) {
    n = Number(n);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "") || date > dayNow() || date < daysAgo(7)) throw new Bad("date must be one of the last 7 days");
    if (!(n >= 1 && n <= 5 && Number.isInteger(n))) throw new Bad("feel is 1 (very easy) to 5 (very hard)");
    const all = read(f("feel"), {});
    all[date] = { n, at: new Date(now()).toISOString() };
    write(f("feel"), all);
    reviewPending()?.catch?.(() => {}); // the review is written again with how it felt
    return { date, feel: n, label: FEEL_ES[n] };
  }
  /** The newest finished session of the last 2 days with no feel yet (and no RPE typed on the watch), once. */
  function feelAsk() {
    const today = dayNow(), asks = read(f("asks"), {});
    const e = [...sessions(daysAgo(1), today)].reverse().find((x) => x.runs.length && (x.status === "done" || x.status === "extra"));
    if (!e || e.feel || e.watchRpe != null || asks.feel?.[e.date]) return null;
    // wait for the coach's review, up to an hour after the session was first seen here
    if (review && !e.review && e.status === "done") {
      const seen = asks.seen?.[e.date];
      if (!seen) { write(f("asks"), { ...asks, seen: { [e.date]: new Date(now()).toISOString() } }); return null; }
      if (now() - Date.parse(seen) < 3600_000) return null;
    }
    const title = e.status === "extra" ? "Corrida extra" : `${ES_TYPE[e.planned?.type] ?? e.planned?.title ?? "Entrenamiento"}${e.planned?.km ? ` ${e.planned.km} km` : ""}`;
    const lines = [`✅ <b>${htmlEsc(title)}</b>${e.score != null ? ` · ${e.score}/100` : ""}`];
    if (e.review) lines.push(htmlEsc(e.review));
    lines.push("", "¿Cómo te sentiste?");
    return { date: e.date, text: lines.join("\n"),
      buttons: [[["😌 Muy fácil", 1], ["🙂 Fácil", 2], ["😐 Justo", 3]], [["😮‍💨 Duro", 4], ["🥵 Muy duro", 5]]].map((row) => row.map(([text, n]) => ({ text, callback_data: `feel|${e.date}|${n}` }))) };
  }
  // ---------- the 10-second check before today's run (Telegram buttons): legs, mood, pain, and sleep if the watch missed it ----------
  const CHECK_Q = { legs: ["🦵", ["Frescas", "Normales", "Pesadas"]], mood: ["🧠", ["Con ganas", "Normal", "Sin ganas"]], pain: ["🩹", ["Sin dolor", "Molestia", "Duele"]], sleep: ["😴", ["Dormí bien", "Regular", "Dormí mal"]] };
  const checkToday = () => { const c = read(f("checks"), {})[dayNow()]; return c ? { date: dayNow(), ...c } : null; };
  const checkButtons = (date, c) => (c.need ?? ["legs", "mood", "pain"]).map((k) => CHECK_Q[k][1].map((text, i) =>
    ({ text: `${c[k] === i + 1 ? "✅" : CHECK_Q[k][0]} ${text}`, callback_data: `chk|${date}|${k}|${i + 1}` })));
  /** Today's question, once, on a day with a run still to do: → { date, text, buttons } or null. */
  function checkAsk() {
    const today = dayNow(), td = planOut().view?.today;
    if (!td || td.type === "rest" || td.type === "race" || td.away || td.doneKm > 0 || read(f("asks"), {}).check?.[today]) return null;
    const all = read(f("checks"), {});
    if (all[today]?.done) return null;
    const need = ["legs", "mood", "pain", ...(recovery(read(f("wellness"), {}), today).missing?.includes("sleep") ? ["sleep"] : [])];
    all[today] = { ...(all[today] ?? {}), need };
    write(f("checks"), Object.fromEntries(Object.entries(all).sort().slice(-120)));
    return { date: today, text: `⏱ <b>Chequeo de 10 segundos</b> antes de correr: toca una opción por fila.\n${need.map((k) => `${CHECK_Q[k][0]} ${{ legs: "piernas", mood: "ánimo", pain: "dolor", sleep: "sueño" }[k]}`).join(" · ")}`, buttons: checkButtons(today, all[today]) };
  }
  /** One tap. When every row is answered: the plan reads it (adaptPlan) and he gets what to do today. */
  function setCheck(date, k, v) {
    v = Number(v);
    if (date !== dayNow()) throw new Bad("that check is from another day");
    if (!CHECK_Q[k] || !(v >= 1 && v <= 3 && Number.isInteger(v))) throw new Bad("answer 1, 2 or 3 to legs, mood, pain or sleep");
    const all = read(f("checks"), {}), c = { need: ["legs", "mood", "pain"], ...(all[date] ?? {}), [k]: v, at: new Date(now()).toISOString() };
    const label = `${CHECK_Q[k][0]} ${CHECK_Q[k][1][v - 1].toLowerCase()}`;
    const complete = c.need.every((x) => c[x]);
    if (complete) c.done = true;
    all[date] = c; write(f("checks"), all);
    if (!complete) return { done: false, label, buttons: checkButtons(date, c) };
    let td = null;
    try { replan(); td = planOut().view?.today ?? null; } catch (e) { console.error("lab replan", e.message); }
    return { done: true, label, verdict: checkVerdict(c), text: checkReply(checkVerdict(c), c, td) };
  }
  function markAsked(kind, day) { const a = read(f("asks"), {}); a[kind] = { ...(kind === "feel" ? a.feel : {}), [day]: new Date(now()).toISOString() }; write(f("asks"), a); }
  // ---------- today's wellness, as soon as Garmin has it (the morning message waits for it, up to 9:00) ----------
  const hasToday = () => { const t = read(f("wellness"), {})[dayNow()]; return !!(t && (t.bb > 0 || t.rhr > 0)); };
  async function wellnessNow() {
    const { hm } = parts(now()), last = read(f("asks"), {}).wellness?.at;
    if (!key() || hasToday() || hm < "05:00" || hm > "13:00" || (last && now() - Date.parse(last) < 30 * 60_000)) return hasToday();
    markAsked("wellness", "at");
    const w = read(f("wellness"), {}), a = daysAgo(1), b = dayNow();
    const [hrv, summaries, sleep] = await Promise.all([
      garmin.get(`/hrv-service/hrv/daily/${a}/${b}`).catch(() => null),
      garmin.get("/usersummary-service/v2/dailysummaries", { startDate: a, endDate: b }).catch(() => null),
      garmin.get("/sleep-service/sleep/dailySleepSummariesByDate", { startDate: a, endDate: b }).catch(() => null),
    ]);
    mergeWellness(w, { hrv, summaries, sleep });
    write(f("wellness"), w);
    if (hasToday()) try { replan(); } catch (e) { console.error("lab replan", e.message); }
    return hasToday();
  }
  /** A red recovery that showed up after the morning message (which already says it when it knew). Once a day. */
  function recoveryAlert(morningRec) {
    const today = dayNow(), asks = read(f("asks"), {});
    if (asks.recovery?.[today] || morningRec === "red" || !hasToday()) return null;
    const rec = recovery(read(f("wellness"), {}), today);
    if (rec.status !== "red") return null;
    markAsked("recovery", today);
    const d = planOut().view?.today;
    const plan = d?.adapted ? `Tu plan ya pasó ${ES_TYPE[planned(today)?.type] ?? "la sesión dura"} a suave.` : d && ["threshold", "intervals", "marathon", "long"].includes(d.type) ? "Si te sientes mal, cámbiala por un trote suave." : "Hoy mejor suave o descanso.";
    return `🔴 <b>Recuperación ${rec.score}/100 hoy</b>\n${htmlEsc(recoveryLine(rec))}\n${plan}`;
  }
  const planned = (d) => read(f("planned"), {})[d] ?? null;
  /** The newest day with runs in the last 3 days (or today's session still to run). */
  function latestSession() {
    const today = dayNow(), xs = sessions(daysAgo(3), today);
    return [...xs].reverse().find((e) => e.runs.length) ?? xs.find((e) => e.date === today && e.status === "pending") ?? null;
  }
  /** Claude's short review of each finished session of the last 3 days that has none yet (or whose runs changed). */
  let reviewing = null;
  function reviewPending() {
    if (!review || reviewing) return reviewing;
    reviewing = (async () => {
      const today = dayNow();
      for (const e of sessions(daysAgo(3), today)) {
        if (!(e.status === "done" && e.score != null && !e.partial && !e.review)) continue;
        const fit = read(f("fit"), {}), set = e.runs.find((r) => r.role === "set") ?? e.runs[0];
        let readiness = null;
        try { readiness = stateNow().readiness ?? null; } catch { /* no state yet */ }
        try {
          const text = await review({ session: e, weather: fit[set?.id]?.weather ?? null, readiness, notes: read(f("athlete"), { notes: [] }).notes ?? [], who });
          if (text) { const all = read(f("reviews"), {}); all[e.date] = { key: reviewKey(e), text: String(text).slice(0, 1200), at: new Date(now()).toISOString() }; write(f("reviews"), all); }
        } catch (err) { console.error("lab review", err.message); break; }
      }
    })().finally(() => { reviewing = null; });
    return reviewing;
  }
  /** One small Garmin call: runs of the last 2 days not yet here → a short sync, their FIT files, then the review. */
  async function peek({ wait = false } = {}) {
    if (!key()) return { fresh: 0 };
    const known = new Set(read(f("activities"), []).map((a) => a.id));
    const page = await garmin.get("/activitylist-service/activities/search/activities", { start: 0, limit: 20, startDate: daysAgo(2), endDate: daysAgo(-1) });
    const list = Array.isArray(page) ? page : page?.activityList ?? page?.activities ?? [];
    const fresh = list.map(normActivity).filter((r) => r && !known.has(r.id));
    write(f("peek"), { at: new Date(now()).toISOString(), fresh: fresh.length });
    // nothing new, but a session re-judged (e.g. as the workout it was) still needs its note: one call, only if missing
    if (!fresh.length) { reviewPending()?.catch?.(() => {}); return { fresh: 0 }; }
    if (!syncing) syncing = sync(3).finally(() => { syncing = null; });
    await syncing;
    const after = (async () => { await (fitting ?? null); await reviewPending(); })().catch((e) => console.error("lab peek", e.message));
    if (wait) await Promise.race([fitting ?? Promise.resolve(), new Promise((r) => setTimeout(r, 25_000))]);
    else after.catch(() => {});
    return { fresh: fresh.length };
  }
  function week(from) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? "")) throw new Bad("from must be YYYY-MM-DD");
    const w = (read(f("plan"), null)?.weeks ?? []).find((x) => x.start === from);
    const to = ymd(Date.parse(`${from}T00:00:00Z`) + 6 * DAY);
    const all = read(f("activities"), []), acts = all.filter((a) => a.date >= from && a.date <= to);
    const races = new Set(detectRaces(all, hrMaxFrom(all.map((r) => r.maxHr).filter(Boolean)), read(f("racenotes"), {})).map((r) => r.id));
    const ss = sessions(from, to);
    return { from, done: sessionKinds(acts, read(f("fit"), {}), races), sessions: ss, adherence: adherence(ss),
      ...(w ? { phase: w.phase, days: w.days.map((d) => ({ date: d.date, type: d.type, title: d.title, km: d.km ?? 0 })), km: Math.round(w.days.reduce((a, d) => a + (d.km ?? 0), 0) * 10) / 10 } : { days: null }) };
  }
  async function calendar(b) {
    const c = read(f("calendar"), {});
    if (b.url !== undefined) {
      const url = cleanCalUrl(b.url);
      if (url === undefined) throw new Bad("paste the calendar's secret iCal address (https://…ics)");
      write(f("calendar"), url ? { url, ignore: [] } : {});
      if (url) await readCalendar();
    }
    if (typeof b.ignore === "string") write(f("calendar"), { ...read(f("calendar"), c), ignore: [...new Set([...(c.ignore ?? []), b.ignore.slice(0, 120)])].slice(-60) });
    if (typeof b.unignore === "string") write(f("calendar"), { ...read(f("calendar"), c), ignore: (c.ignore ?? []).filter((k) => k !== b.unignore) });
    replan();
    return { ...planOut() };
  }
  async function syncNow(days) {
    if (!syncing) syncing = sync(days).catch((e) => { write(f("sync"), { ...(read(f("sync"), {})), error: e.message }); throw e; }).finally(() => { syncing = null; });
    try { return await syncing; } catch (e) { throw Object.assign(new Bad(e.message), { status: e.status ?? 502 }); }
  }
  /** The whole history since 2022 once (races calibrate and test the predictions), then the last 10 days. */
  function catchUp() {
    const full = !read(f("sync"), {}).history;
    // the gym, bike and walks came later: once, the last 120 days of them
    const days = full ? Math.ceil((now() - Date.parse(HISTORY_FROM)) / DAY) : existsSync(f("others")) ? 10 : 120;
    if (!syncing) syncing = sync(days, full ? { wellnessDays: 120, mark: { history: HISTORY_FROM } } : {}).finally(() => { syncing = null; });
    return syncing;
  }
  function historyRows() {
    const at = read(f("sync"), null)?.at ?? "";
    if (rowsCache?.at === at) return rowsCache.v;
    const acts = read(f("activities"), []);
    if (!acts.length) return null;
    const races = new Set(detectRaces(acts, hrMaxFrom(acts.map((r) => r.maxHr).filter(Boolean)), read(f("racenotes"), {})).map((r) => r.id));
    const rows = acts.map((a) => {
      const best = {}, avg = (a.movingS ?? a.durS) / a.distM; // s per m
      // a split faster than 70 % of the run's own pace (or than 2:36/km) is a GPS jump, not a best effort
      const ok = (sec, m) => sec > 0 && sec / m >= Math.max(0.7 * avg, 0.156) && a.distM >= m;
      if (ok(a.best5k, 5000)) best["5k"] = Math.round(a.best5k);
      if (ok(a.best10k, 10000)) best["10k"] = Math.round(a.best10k);
      const r = [Number(a.id), Math.floor(Date.parse(`${a.start}Z`) / 1000), /trail/.test(a.type) ? "TrailRun" : "Run", Math.round(a.distM), Math.round(a.movingS ?? a.durS), Math.round(a.elevGain ?? 0), races.has(a.id) ? 1 : 0];
      if (Object.keys(best).length) r.push(best);
      return r;
    }).filter((r) => r[1] > 0).sort((x, y) => x[1] - y[1]);
    rowsCache = { at, v: { source: "garmin", localClock: true, rows, importedAt: at ? Math.floor(Date.parse(at) / 1000) : null } };
    return rowsCache.v;
  }

  return {
    dir, address: who, today: dayNow, daysAgo, zone: () => ({ ...zone() }), localNow: () => parts(now()), setTz,
    status, home, week, calendar, syncNow, catchUp, historyRows, sessions, peek, reviewPending,
    hasKey: () => !!key(), hasProfile: () => existsSync(f("profile")),
    saveProfile: (p) => { write(f("profile"), p); replan(); return { profile: p }; },
    savePrefs: (p) => { write(f("prefs"), cleanPrefs({ ...prefsStored(), ...(p ?? {}) }, read(f("profile"), null)?.daysPerWeek ?? 6)); replan(); return planOut(); },
    keys: () => read(f("keys"), []), saveKeys: (k) => write(f("keys"), k),
    /** For the coach tools (server/agent.mjs, coach-chat.mjs): the same state without an HTTP session. */
    state: stateNow,
    questions: () => questionsNow(),
    noteRace,
    raceNotes: () => read(f("racenotes"), {}),
    plan: planOut,
    setPrefs: (p) => { write(f("prefs"), cleanPrefs({ ...prefsStored(), ...p }, read(f("profile"), null)?.daysPerWeek ?? 6)); replan(); return planOut(); },
    prefsNow,
    calendar: calendarOut, setCalendar: calendar,
    /** What he told the coach in the interviews (server/coach-chat.mjs): short facts the watch cannot know. */
    athleteNotes: () => read(f("athlete"), { notes: [] }),
    saveAthleteNotes: (notes) => write(f("athlete"), { notes: notes.slice(0, 20), at: new Date(now()).toISOString() }),
    interview: () => read(f("interview"), null),
    saveInterview: (x) => write(f("interview"), x),
    /** The morning message (Telegram): today's session, tomorrow, readiness, and what the plan changed. HTML-safe. */
    morning: () => morningText(planOut(), stateNow()),
    morningReady: () => hasToday() || parts(now()).hm >= "09:00",
    wellnessNow, recoveryAlert, feelAsk, markAsked, setFeel, checkAsk, setCheck,
    recoveryStatus: () => recovery(read(f("wellness"), {}), dayNow()).status,
    /** The timer's job: the Garmin catch-up, then the plan adapts. Quietly does nothing without a key or a race. */
    auto: async () => {
      if (!key() || !existsSync(f("profile"))) return null;
      const g = await catchUp();
      Promise.resolve(fitting).then(() => reviewPending()).catch((e) => console.error("lab review", e.message)); // new sessions get their review
      return g;
    },
    hasData: () => existsSync(f("activities")),
    fitBackfill: startFit,
    fit: () => read(f("fit"), {}),
    activities: () => read(f("activities"), []),
  };
}

// ---------- every runner's lab ----------
// A Garmin Personal API key: what Garmin Connect shows once at Settings → Personal API (letters, digits, - and _).
const GARMIN_KEY = /^[A-Za-z0-9._~+/=-]{16,512}$/;
const DEFAULT_TZ = "America/Santiago";
const validTz = (tz) => { if (typeof tz !== "string" || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz) || tz.length > 64) return false; try { new Intl.DateTimeFormat("en-CA", { timeZone: tz }); return true; } catch { return false; } };
const isG = (a) => typeof a === "string" && /^G[A-Z2-7]{55}$/.test(a);

/**
 * The keys runners paste are kept with AES-256-GCM under a random server key (DATA_DIR/.lab-secret, mode 600), so a
 * copy of the labs folder alone does not give anyone's Garmin away. Never logged, never sent back to a browser.
 */
export function keyBox(dataDir) {
  const file = join(dataDir, ".lab-secret");
  let k = null;
  const secret = () => {
    if (k) return k;
    if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString("base64"), { mode: 0o600 });
    return (k = Buffer.from(readFileSync(file, "utf8").trim(), "base64"));
  };
  return {
    seal: (plain) => {
      const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", secret(), iv);
      const body = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
      return { v: 1, iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), body: body.toString("base64") };
    },
    open: (box) => {
      if (!box?.body) return null;
      try {
        const d = createDecipheriv("aes-256-gcm", secret(), Buffer.from(box.iv, "base64"));
        d.setAuthTag(Buffer.from(box.tag, "base64"));
        return Buffer.concat([d.update(Buffer.from(box.body, "base64")), d.final()]).toString("utf8");
      } catch { return null; }
    },
  };
}

/**
 * @param {{ dataDir: string, Bad: typeof Error, owners: { check(token: string, address: string): true }, owner: () => string | null,
 *   key: () => string | null, maxAthletes?: number, fetchImpl?: typeof fetch, now?: () => number }} o
 * owner: the runner whose key lives in the .env (GARMIN_PERSONAL_API_KEY); anyone else signed in brings his own key.
 */
export function labRoutes({ dataDir, Bad, owners, owner, key, review = null, maxAthletes = 20, fetchImpl = fetch, now = () => Date.now() }) {
  const labsDir = join(dataDir, "labs");
  const box = keyBox(dataDir);
  const labs = new Map(); // address → athleteLab
  const isOwner = (a) => !!a && a === owner();
  const dirOf = (a) => (isOwner(a) ? join(dataDir, "lab") : join(labsDir, a));
  const keyFile = (a) => join(labsDir, a, "garmin.json");
  const ownKey = (a) => box.open(read(keyFile(a), null));
  /** Runners with their own key on this server (the owner apart). */
  const runners = () => { try { return readdirSync(labsDir).filter((a) => isG(a) && existsSync(keyFile(a))); } catch { return []; } };
  function labOf(a) {
    if (!isG(a)) throw new Bad("address must be a Stellar account (G...)");
    let L = labs.get(a);
    if (!L) { L = athleteLab({ dir: dirOf(a), Bad, key: isOwner(a) ? key : () => ownKey(a), who: a, review, fetchImpl, now }); labs.set(a, L); }
    return L;
  }
  /** Only an existing lab (no folder made): the passport history and the timers. */
  const existing = (a) => (isG(a) && (isOwner(a) || existsSync(join(labsDir, a))) ? labOf(a) : null);

  // lab keys: one wallet signature gives a device a 30-day key that opens only his lab (stored hashed, in his lab)
  const KEY_TTL = 30 * DAY;
  const hashKey = (k) => createHash("sha256").update(String(k)).digest("hex");
  /** The signed-in runner's lab, or throws (401: sign again). */
  /** The lab of whoever asks, with the zone his phone is in now (b.tz: an IANA name the app sends). */
  function allow(b) {
    const L = access(b);
    if (b?.tz) L.setTz(b.tz);
    return L;
  }
  function access(b) {
    const a = b?.address;
    if (!isG(a)) throw Object.assign(new Bad("sign in first"), { status: 401 });
    if (b?.labKey) {
      const L = existing(a), h = hashKey(b.labKey), k = L?.keys().find((x) => x.hash === h);
      if (!k || k.expires < now()) throw Object.assign(new Bad("the lab key expired: sign once more"), { status: 401 });
      return L;
    }
    owners.check(b?.token, a);
    if (!isOwner(a) && !existsSync(join(labsDir, a)) && runners().length >= maxAthletes)
      throw Object.assign(new Bad("the training lab is full on this server for now"), { status: 403 });
    return labOf(a);
  }
  const statusOf = (L, a) => { const s = L.status(); return { ...s, garmin: { ...s.garmin, own: !isOwner(a), public: read(join(L.dir, "public.json"), {}).garmin === true } }; };

  /** He pastes his Garmin Personal API key: Garmin must accept it before it is kept; null forgets it. */
  async function setGarmin(b) {
    const L = allow(b), a = b.address;
    if (isOwner(a)) throw new Bad("your Garmin key is set on the server (.env)");
    if (b.apiKey === null) {
      rmSync(keyFile(a), { force: true });
      labs.delete(a);
      return statusOf(labOf(a), a);
    }
    const k = String(b.apiKey ?? "").trim();
    if (!GARMIN_KEY.test(k)) throw new Bad("that does not look like a Garmin Personal API key: copy it again from Garmin Connect");
    await garminClient({ key: () => k, fetchImpl, now }).token().catch((e) => { throw Object.assign(new Bad(e.status === 409 ? e.message : "Garmin did not accept that key: create a new one in Garmin Connect"), { status: 400 }); });
    mkdirSync(join(labsDir, a), { recursive: true });
    writeFileSync(keyFile(a), JSON.stringify({ ...box.seal(k), at: new Date(now()).toISOString() }), { mode: 0o600 });
    labs.delete(a); // a fresh client: the new key, no cached bearer
    const fresh = labOf(a);
    fresh.catchUp().catch((e) => console.error("lab first sync", e.message)); // his history, in the background
    return statusOf(fresh, a);
  }

  return {
    "POST /api/lab/status": async (b) => statusOf(allow(b), b.address),
    "POST /api/lab/garmin": setGarmin,
    /** Show (or hide) his Garmin running summary on his public passport. Off until he turns it on. */
    "POST /api/lab/public": async (b) => { const L = allow(b); write(join(L.dir, "public.json"), { garmin: b.garmin === true, at: new Date(now()).toISOString() }); return { garmin: b.garmin === true }; },
    /** "Delete all my data": his whole lab folder (runs, wellness, plan, profile, chat, answers, Garmin key), at once. */
    "POST /api/lab/forget": async (b) => {
      const a = b?.address;
      if (!isG(a)) throw new Bad("address must be a Stellar account (G...)");
      owners.check(b?.token, a);
      if (isOwner(a)) throw new Bad("the owner's lab is the server's own: it cannot be deleted from the app");
      rmSync(join(labsDir, a), { recursive: true, force: true });
      labs.delete(a);
      return { forgotten: true };
    },
    "POST /api/lab/race-note": async (b) => {
      const L = allow(b);
      L.noteRace({ id: b?.id, allOut: b?.allOut, note: b?.note });
      return { questions: L.questions() };
    },
    "POST /api/lab/questions": async (b) => ({ questions: allow(b).questions() }),
    "POST /api/lab/key": async (b) => {
      if (b?.labKey) throw Object.assign(new Bad("a lab key needs a wallet signature"), { status: 401 });
      const L = allow(b);
      const k = randomBytes(24).toString("base64url"), expires = now() + KEY_TTL;
      L.saveKeys([...L.keys().filter((x) => x.expires > now()), { hash: hashKey(k), expires }].slice(-6));
      return { key: k, expires };
    },
    "POST /api/lab/profile": async (b) => { const L = allow(b); return L.saveProfile(cleanProfile(b.profile, Bad)); },
    "POST /api/lab/plan": async (b) => allow(b).plan(),
    "POST /api/lab/prefs": async (b) => allow(b).savePrefs(b.prefs),
    /** Home: his last run as the watch saw it, the last 6 runs, today's session and the week (his alone: heart rate). */
    "POST /api/lab/home": async (b) => allow(b).home(),
    /** How a session felt, 1 (very easy) to 5 (very hard): the coach's review and the plan's reading take it in. */
    "POST /api/lab/feel": async (b) => allow(b).setFeel(b.date, b.n),
    "POST /api/lab/check": async (b) => { const x = allow(b).setCheck(b.date, b.key, b.v); return { done: x.done, label: x.label, verdict: x.verdict ?? null }; },
    /** The plan's days for one week (its Monday), for the coach report: what was planned next to what he ran. */
    "POST /api/lab/week": async (b) => allow(b).week(b.from),
    "POST /api/lab/calendar": async (b) => allow(b).setCalendar(b),
    "POST /api/lab/refresh": async (b) => {
      const L = allow(b);
      if (!L.hasKey()) return { fresh: 0, lastSync: null };
      const last = Date.parse(read(join(L.dir, "peek.json"), null)?.at ?? 0);
      if (!b.force && now() - last < 120_000) return { fresh: 0, lastSync: L.status().garmin.lastSync, recent: true };
      try { const r = await L.peek({ wait: true }); return { ...r, lastSync: L.status().garmin.lastSync }; }
      catch (e) { throw Object.assign(new Bad(e.status === 401 || e.status === 403 ? "Garmin did not accept your key: create a new one in Garmin Connect" : "Garmin is not answering right now. Try again in a minute."), { status: 502 }); }
    },
    "POST /api/lab/sessions": async (b) => {
      const L = allow(b);
      const days = Math.min(Math.max(Math.round(n(b.days) ?? 14), 1), 90);
      const ss = L.sessions(L.daysAgo(days - 1), L.today());
      return { sessions: ss.reverse(), adherence: adherence(ss) };
    },
    "POST /api/lab/sync": async (b) => allow(b).syncNow(Math.min(Math.max(Math.round(n(b.days) ?? 120), 7), 365)),
    "POST /api/lab/state": async (b) => {
      const L = allow(b), s = L.state();
      return { ...s, questions: L.questions() };
    },
    allow,
    /** Every lab with a key (the owner first): the timers sync them one after another. */
    athletes: () => [...(owner() ? [owner()] : []), ...runners().filter((a) => !isOwner(a))].map((a) => ({ address: a, lab: labOf(a) })),
    labOf: existing,
    isOwner,
    /** His Garmin runs as passport history rows (server/history.mjs), races flagged; cached until the next sync. */
    // the public passport shows his Garmin summary only if he chose to (lab/public.json {garmin: true})
    historyRows: (a) => { const L = existing(a); return L && read(join(L.dir, "public.json"), {}).garmin === true ? L.historyRows() : null; },
    /** The owner's lab, for the tests and old callers. */
    owner: () => (owner() ? labOf(owner()) : null),
  };
}
