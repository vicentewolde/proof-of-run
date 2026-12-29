import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { athleteState, BASE, cleanProfile, hms, labRoutes, mergeWellness, normActivity, TOKEN_PATH } from "./coach-lab.mjs";

class Bad extends Error {}
const OWNER = "GD2MCESI2DMMOU4F2SI6ZHDZDDCN5LA7PMKUVZSKTKVGU5RLTCNIK5GN";
const OTHER = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const owners = { check: (tok, addr) => { if (tok !== "ok") throw Object.assign(new Bad("sign in"), { status: 401 }); return true; } };
const NOW = Date.parse("2026-12-18T12:00:00Z");
const day = (i) => new Date(NOW - i * 86400_000).toISOString().slice(0, 10);

const garminRun = (i, km, min, hr) => ({ activityId: 1000 + i, activityType: { typeKey: "running" }, startTimeLocal: `${day(i)} 07:00:00`, distance: km * 1000, duration: min * 60, movingDuration: min * 60, averageHR: hr, maxHR: hr + 20 });

test("hms and profile validation", () => {
  assert.equal(hms("3:15:00"), 11700); assert.equal(hms("45:30"), 2730); assert.equal(hms("3:75:00"), null);
  const p = cleanProfile({ race: { date: "2027-08-29" }, goal: "3:15:00", prs: [{ dist: "half", time: "1:35:00", date: "2026-09-01" }, { dist: "mile", time: "6:00" }], hrMax: 188, hrRest: 48 }, Bad);
  assert.equal(p.race.name, "Marathon"); assert.equal(p.prs.length, 1); assert.equal(p.daysPerWeek, 4);
  assert.throws(() => cleanProfile({ race: { date: "soon" } }, Bad), /race date/);
  assert.throws(() => cleanProfile({ race: { date: "2027-08-29" }, goal: "1:00:00" }, Bad), /goal/);
});

test("Garmin parsing keeps runs only and reads wellness shapes", () => {
  assert.equal(normActivity({ ...garminRun(1, 10, 50, 150), activityType: { typeKey: "cycling" } }), null);
  const r = normActivity(garminRun(1, 10, 50, 150));
  assert.equal(r.distM, 10000); assert.equal(r.date, day(1)); assert.equal(r.avgHr, 150);
  const w = mergeWellness({}, {
    hrv: { hrvSummaries: [{ calendarDate: "2026-12-17", lastNightAvg: 62 }] },
    summaries: [{ calendarDate: "2026-12-17", restingHeartRate: 47 }],
    sleep: [{ dailySleepDTO: { calendarDate: "2026-12-17", sleepTimeSeconds: 27000, sleepScores: { overall: { value: 81 } } } }],
  });
  assert.deepEqual(w["2026-12-17"], { hrv: 62, rhr: 47, sleepS: 27000, sleepScore: 81 });
  const p = mergeWellness({}, { summaries: { data: [{ calendarDate: "2026-12-16", heartRate: { restingValue: 38 }, bodyBattery: { maxValue: 100 }, stress: { avgLevel: 10 } }] }, sleep: [{ calendarDate: null }, { calendarDate: "2026-12-16", sleepTimeSeconds: 25200, sleepScores: { overall: { value: 77 } } }] });
  assert.deepEqual(p["2026-12-16"], { rhr: 38, bb: 100, stress: 10, sleepS: 25200, sleepScore: 77 }, "Personal API shapes");
});

test("athlete state: volume, anchor, goal gap, load, guards", () => {
  const activities = [];
  for (let i = 1; i <= 56; i += 2) activities.push(normActivity(garminRun(i, i % 14 === 1 ? 18 : 8, i % 14 === 1 ? 100 : 44, 145)));
  const wellness = {}; for (let i = 0; i < 30; i++) wellness[day(i)] = { hrv: 60 + (i % 3), rhr: 48 };
  const profile = cleanProfile({ race: { date: "2027-08-29" }, goal: "3:15:00", prs: [{ dist: "10k", time: "44:00", date: "2026-11-01" }], hrMax: 188, hrRest: 48 }, Bad);
  const s = athleteState({ profile, activities, wellness }, day(0));
  assert.equal(s.volume.weeklyKm.length, 8);
  assert.ok(s.volume.meanWeeklyKm > 30 && s.volume.meanWeeklyKm < 50);
  assert.equal(s.volume.longest30Km, 18); assert.equal(s.guards.nextLongRunMaxKm, 19.8);
  assert.ok(s.fitness.vdot > 45 && s.fitness.vdot < 48);
  assert.ok(s.goal.vdot > 47 && s.goal.gapVdot > 0, "3:15 needs a bit more than a 44:00 10K");
  assert.equal(s.load.basis, "trimp"); assert.ok(s.load.ctl > 0);
  assert.equal(s.readiness.hrv.status, "green"); assert.equal(s.readiness.rhrUp, false);
  assert.ok(s.prediction.low < s.prediction.high);
  assert.ok(s.race.weeks > 36 && s.race.weeks < 37);
  const w = athleteState({ profile: cleanProfile({ race: { date: "2027-08-29" } }, Bad), activities, wellness }, day(0));
  assert.equal(w.fitness.source, "hr", "no PR: heart rate × pace of every run, calibrated to the strongest watch run");
  assert.equal(w.fitness.calibration[0].dist, "garmin");
  assert.equal(w.fitness.hr.max, 165, "third-highest max HR"); assert.equal(w.fitness.hr.rest, 48);
  assert.ok(w.fitness.vdot > 30 && w.prediction.estimates.some((e) => e.model === "vdot-now"));
  assert.ok(w.fitness.races["10k"] < w.fitness.races.half);
});

test("routes: owner only, key exchange, sync and state", async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push([url, init.headers?.Authorization]);
    const ok = (body) => ({ ok: true, status: 200, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
    if (url === BASE + TOKEN_PATH) return ok("header.eyJleHAiOjk5OTk5OTk5OTl9.sig");
    if (url.includes("/activitylist-service/")) return ok([garminRun(1, 10, 50, 150), garminRun(3, 12, 62, 148)]);
    if (url.includes("/hrv-service/")) return ok({ hrvSummaries: [{ calendarDate: day(1), lastNightAvg: 58 }] });
    if (url.includes("/usersummary-service/")) return ok({ data: [{ calendarDate: day(1), restingHeartRate: 49 }] });
    return ok([]);
  };
  const r = labRoutes({ dataDir: mkdtempSync(join(tmpdir(), "lab-")), Bad, owners, owner: () => OWNER, key: () => "k3y", fetchImpl, now: () => NOW });
  await assert.rejects(r["POST /api/lab/status"]({ token: "ok", address: "GBADDRESS" }), (e) => e.status === 401, "not a Stellar account");
  await assert.rejects(r["POST /api/lab/status"]({ token: "no", address: OWNER }), /sign in/);
  const me = { token: "ok", address: OWNER };
  assert.equal((await r["POST /api/lab/status"](me)).garmin.configured, true);
  const g = await r["POST /api/lab/sync"]({ ...me, days: 30 });
  assert.deepEqual(g.counts, { runs: 2, days: 1, fit: 0 });
  assert.equal(calls[0][1], "ApiKey k3y");
  assert.ok(calls.slice(1).every(([, a]) => a === "Bearer header.eyJleHAiOjk5OTk5OTk5OTl9.sig"));
  assert.equal(calls.filter(([u]) => u === BASE + TOKEN_PATH).length, 1, "the bearer is cached");
  await r["POST /api/lab/profile"]({ ...me, profile: { race: { date: "2027-08-29" }, goal: "3:30:00" } });
  const s = await r["POST /api/lab/state"](me);
  assert.equal(s.recent.length, 2); assert.equal(s.goal.time, "3:30:00");
});

test("routes: a missing key is a clear 409", async () => {
  const r = labRoutes({ dataDir: mkdtempSync(join(tmpdir(), "lab-")), Bad, owners, owner: () => OWNER, key: () => null, now: () => NOW });
  await assert.rejects(r["POST /api/lab/sync"]({ token: "ok", address: OWNER }), (e) => e.status === 409 && /GARMIN_PERSONAL_API_KEY/.test(e.message));
});

test("races tagged in Garmin calibrate the HR fitness and are back-tested", () => {
  const raw = [];
  for (let i = 1; i <= 400; i += 2) raw.push(garminRun(i, 10, 50, 150)); // steady 5:00/km at HR 150
  raw.push({ ...garminRun(100, 10, 42, 175), eventType: { typeKey: "race" } }); // a 42:00 10K race
  raw.push({ ...garminRun(300, 21.1, 93, 172), eventType: { typeKey: "race" } }); // a 1:33 half
  const activities = raw.map(normActivity).filter(Boolean);
  assert.equal(activities.filter((r) => r.race).length, 2);
  const wellness = {}; for (let i = 0; i < 30; i++) wellness[day(i)] = { rhr: 48 };
  const s = athleteState({ profile: cleanProfile({ race: { date: "2027-08-29" }, hrMax: 190 }, Bad), activities, wellness }, day(0));
  assert.equal(s.fitness.source, "hr"); assert.equal(s.fitness.calibration.length, 2);
  assert.equal(s.fitness.backtest.length, 2, "each race predicted from the other's calibration");
  assert.ok(s.fitness.backtest.every((b) => Math.abs(b.errPct) < 5));
  assert.ok(s.fitness.vdot > 45 && s.fitness.vdot < 50, "between the two races' VDOTs");
});

test("personal marathon exponent from his own marathon and the best half before it", async () => {
  const { personalExponent, marathonEnsemble, riegel } = await import("./coach-models.mjs");
  const k = personalExponent([{ date: "2025-10-05", distM: 21097.5, timeS: 4564 }, { date: "2026-04-26", distM: 42195, timeS: 10005 }]);
  assert.ok(k > 1.12 && k < 1.14);
  assert.equal(personalExponent([{ date: "2025-10-05", distM: 21097.5, timeS: 4564 }]), null);
  const e = marathonEnsemble({ best: { distM: 21097.5, timeS: 5095 }, vdotNow: 54, kPersonal: k, weeklyKm: 30, trainingPaceS: 290 });
  assert.ok(!e.estimates.some((x) => x.model === "tanda"), "his own marathons replace Tanda");
  assert.equal(Math.round(e.estimates.find((x) => x.model === "riegel-personal").s), Math.round(riegel(5095, 21097.5, 42195, k)));
});

test("routes: a lab key opens only the lab, for 30 days", async () => {
  let t = NOW;
  const r = labRoutes({ dataDir: mkdtempSync(join(tmpdir(), "lab-")), Bad, owners, owner: () => OWNER, key: () => null, now: () => t });
  const { key, expires } = await r["POST /api/lab/key"]({ token: "ok", address: OWNER });
  assert.equal(expires, NOW + 30 * 86400_000);
  assert.ok((await r["POST /api/lab/status"]({ labKey: key, address: OWNER })).garmin);
  await assert.rejects(r["POST /api/lab/status"]({ labKey: "guess", address: OWNER }), (e) => e.status === 401);
  await assert.rejects(r["POST /api/lab/status"]({ labKey: key, address: "GOTHER" }), (e) => e.status === 401);
  await assert.rejects(r["POST /api/lab/status"]({ labKey: key, address: OTHER }), (e) => e.status === 401, "his key opens only his lab");
  await assert.rejects(r["POST /api/lab/key"]({ labKey: key, address: OWNER }), (e) => e.status === 401, "a key cannot mint keys");
  t += 31 * 86400_000;
  await assert.rejects(r["POST /api/lab/status"]({ labKey: key, address: OWNER }), (e) => e.status === 401);
});

test("fade model: less preparation, more fade; block summary", async () => {
  const { fadeModel, trainingBlock } = await import("./coach-models.mjs");
  const fm = fadeModel([{ k: 1.099, meanKm: 69.6 }, { k: 1.14, meanKm: 49.6 }]);
  assert.ok(fm.fitted && fm.slope < 0 && fm.slope > -0.004);
  assert.ok(fm.kAt(90) < fm.kAt(70) && fm.kAt(70) < fm.kAt(50));
  assert.equal(fm.kAt(200), fm.kAt(84.6), "no extrapolation beyond 15 km of what he raced on");
  assert.equal(fadeModel([{ k: 1.1, meanKm: 60 }]).slope, -0.002, "one marathon: the prior slope");
  const runs = [{ date: "2027-08-25", distM: 10000, zones: [0, 0, 0, 600, 60] }, { date: "2027-07-01", distM: 30000 }, { date: "2027-01-01", distM: 5000 }];
  const b = trainingBlock(runs, "2027-08-29");
  assert.equal(b.runs, 2); assert.equal(b.longRuns, 1); assert.equal(b.hardMin, 11); assert.equal(b.weekly.at(-1), 10);
});

test("routes: the coach's questions and his answers about races", async () => {
  const raw = [];
  for (let i = 1; i <= 400; i += 2) raw.push(garminRun(i, 10, 50, 150));
  raw.push({ ...garminRun(100, 10, 42, 175), eventType: { typeKey: "race" } });
  raw.push({ ...garminRun(200, 10, 47, 172), eventType: { typeKey: "race" } }); // a slow one: off its prediction
  raw.push({ ...garminRun(300, 21.1, 93, 172), eventType: { typeKey: "race" } });
  const dir = mkdtempSync(join(tmpdir(), "lab-"));
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(join(dir, "lab"), { recursive: true });
  writeFileSync(join(dir, "lab", "activities.json"), JSON.stringify(raw.map(normActivity).filter(Boolean)));
  writeFileSync(join(dir, "lab", "profile.json"), JSON.stringify(cleanProfile({ race: { date: "2027-08-29" }, hrMax: 190, hrRest: 48 }, Bad)));
  const r = labRoutes({ dataDir: dir, Bad, owners, owner: () => OWNER, key: () => null, now: () => NOW });
  const me = { token: "ok", address: OWNER };
  const q = (await r["POST /api/lab/questions"](me)).questions;
  assert.ok(q.length >= 1 && q.every((x) => x.kind === "all-out" && Math.abs(x.errPct) >= 4));
  const left = (await r["POST /api/lab/race-note"]({ ...me, id: q[0].id, allOut: false, note: "fui de paseo" })).questions;
  assert.ok(!left.some((x) => x.id === q[0].id), "answered once, never asked again");
  await assert.rejects(r["POST /api/lab/race-note"]({ ...me, id: "nope", allOut: true }), /unknown activity/);
});

test("routes: every runner has his own lab, with his own Garmin key (kept encrypted)", async () => {
  const { readFileSync, existsSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "lab-")), calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push([url, init.headers?.Authorization]);
    const ok = (body) => ({ ok: true, status: 200, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
    if (url === BASE + TOKEN_PATH) return init.headers.Authorization === "ApiKey his-own-garmin-key-123" ? ok("bearer-his") : { ok: false, status: 401, text: async () => "" };
    if (url.includes("/activitylist-service/")) return ok([garminRun(2, 8, 44, 155)]);
    return ok([]);
  };
  const r = labRoutes({ dataDir: dir, Bad, owners, owner: () => OWNER, key: () => "owner-key", fetchImpl, now: () => NOW, maxAthletes: 1 });
  const him = { token: "ok", address: OTHER };
  const s0 = await r["POST /api/lab/status"](him);
  assert.equal(s0.garmin.configured, false); assert.equal(s0.garmin.own, true);
  await assert.rejects(r["POST /api/lab/garmin"]({ ...him, apiKey: "nope" }), /does not look like/);
  await assert.rejects(r["POST /api/lab/garmin"]({ ...him, apiKey: "a-wrong-key-1234567" }), (e) => e.status === 400 && /did not accept/.test(e.message));
  assert.ok(!existsSync(join(dir, "labs", OTHER, "garmin.json")), "a refused key is not kept");
  const s1 = await r["POST /api/lab/garmin"]({ ...him, apiKey: "his-own-garmin-key-123" });
  assert.equal(s1.garmin.configured, true);
  const stored = readFileSync(join(dir, "labs", OTHER, "garmin.json"), "utf8");
  assert.ok(!stored.includes("his-own-garmin-key-123"), "never stored in clear");
  const g = await r["POST /api/lab/sync"]({ ...him, days: 30 });
  assert.equal(g.counts.runs, 1);
  assert.ok(calls.every(([, a]) => a !== "ApiKey owner-key"), "his lab never uses the owner's key");
  assert.equal(r.historyRows(OTHER), null, "the public passport shows nothing from Garmin until he chooses to");
  assert.deepEqual(await r["POST /api/lab/public"]({ ...him, garmin: true }), { garmin: true });
  assert.equal((await r["POST /api/lab/status"](him)).garmin.public, true);
  assert.equal(r.historyRows(OTHER).rows.length, 1); assert.equal(r.historyRows(OWNER), null, "the owner's lab is apart");
  assert.equal((await r["POST /api/lab/status"]({ token: "ok", address: OWNER })).garmin.counts.runs, 0);
  await assert.rejects(r["POST /api/lab/garmin"]({ token: "ok", address: OWNER, apiKey: "x".repeat(20) }), /\.env/);
  // the server takes at most maxAthletes runners with their own key
  const third = "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ";
  await assert.rejects(r["POST /api/lab/status"]({ token: "ok", address: third }), (e) => e.status === 403 && /full/.test(e.message));
  assert.deepEqual(r.athletes().map((x) => x.address), [OWNER, OTHER]);
  // he can forget his key
  assert.equal((await r["POST /api/lab/garmin"]({ ...him, apiKey: null })).garmin.configured, false);
});

test("his day is the local day where he is: the phone's zone, or the watch's at his last run, whichever is newer", () => {
  let t = Date.parse("2026-12-25T01:30:00Z"); // 22:30 on the 24th in Santiago, already the 25th in UTC
  const r = labRoutes({ dataDir: mkdtempSync(join(tmpdir(), "lab-")), Bad, owners, owner: () => OWNER, key: () => null, now: () => t });
  const L = r.labOf(OWNER);
  assert.equal(L.today(), "2026-12-24", "Chile by default");
  r.allow({ token: "ok", address: OWNER, tz: "Asia/Tokyo" });
  assert.equal(L.today(), "2026-12-25");
  assert.equal(L.localNow().hm, "10:30");
  r.allow({ token: "ok", address: OWNER, tz: "Not/AZone<script>" });
  assert.equal(L.zone().tz, "Asia/Tokyo", "a bad zone is ignored");
  // later he runs in Madrid (UTC+1): the watch's offset is newer than the phone's report
  const a = normActivity({ activityId: 9, activityType: { typeKey: "running" }, startTimeLocal: "2026-12-26 08:00:00", startTimeGMT: "2026-12-26 07:00:00", distance: 8000, duration: 2400 });
  assert.equal(a.tzMin, 60);
  writeFileSync(join(L.dir, "activities.json"), JSON.stringify([a]));
  t = Date.parse("2026-12-26T23:30:00Z");
  const L2 = labRoutes({ dataDir: join(L.dir, ".."), Bad, owners, owner: () => OWNER, key: () => null, now: () => t }).labOf(OWNER);
  assert.equal(L2.zone().from, "watch");
  assert.equal(L2.today(), "2026-12-27", "00:30 in Madrid");
  L2.setTz("Asia/Tokyo"); // then he opens the app in Tokyo: the phone is newer
  assert.equal(L2.today(), "2026-12-27");
  assert.equal(L2.localNow().hm, "08:30");
});
