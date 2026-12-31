import { test } from "node:test";
import assert from "node:assert/strict";
import { vdot, raceTime, trainingPaces, riegel, tandaPace, marathonEnsemble, criticalSpeed, trimp, srpe, pmc, decoupling, longRunCheck, hrvReadiness, otherKind, otherLoad, checkVerdict } from "./coach-models.mjs";

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} ${a} vs ${b} (±${tol})`);

test("VDOT matches Daniels' tables", () => {
  near(vdot(5000, 19 * 60 + 57), 50, 0.3, "5K 19:57 ≈ VDOT 50");
  near(vdot(42195, 3 * 3600 + 10 * 60 + 49), 50, 0.3, "marathon 3:10:49 ≈ VDOT 50");
  near(raceTime(50, 42195), 3 * 3600 + 10 * 60 + 49, 60, "VDOT 50 → 3:10:49 marathon");
  near(raceTime(40, 10000), 50 * 60 + 3, 30, "VDOT 40 → 10K ≈ 50:03");
  assert.equal(vdot(0, 100), null);
});

test("training paces are ordered and close to Daniels for VDOT 50", () => {
  const p = trainingPaces(50);
  near(p.marathon, 271, 3, "M ≈ 4:31/km");
  near(p.threshold, 255, 5, "T ≈ 4:15/km");
  near(p.interval, 235, 5, "I ≈ 3:55/km");
  assert.ok(p.easy[0] > p.marathon && p.easy[1] > p.easy[0]);
  assert.ok(p.repetition < p.interval && p.interval < p.threshold && p.threshold < p.marathon);
});

test("Riegel and Tanda", () => {
  near(riegel(3600, 10000, 21097.5), 7943, 2, "60:00 10K → 2:12:23 half");
  assert.ok(riegel(3600, 10000, 42195, 1.07) > riegel(3600, 10000, 42195));
  near(tandaPace(60, 330), 17.1 + 140 * Math.exp(-0.318) + 181.5, 1e-9);
  assert.equal(tandaPace(0, 300), null);
});

test("marathon ensemble reports every available model and the range", () => {
  const e = marathonEnsemble({ best: { distM: 10000, timeS: 45 * 60 }, cs: 4.0, weeklyKm: 45, trainingPaceS: 330 });
  assert.deepEqual(e.estimates.map((x) => x.model), ["riegel-1.07", "vdot", "critical-speed-0.85", "tanda"]);
  assert.ok(e.low <= e.median && e.median <= e.high);
  assert.equal(marathonEnsemble({}), null);
});

test("critical speed fit recovers CS and D′", () => {
  const cs = 4.2, d = 200, efforts = [180, 360, 720, 1200].map((t) => ({ timeS: t, distM: cs * t + d }));
  const r = criticalSpeed(efforts);
  near(r.cs, cs, 1e-9); near(r.dPrime, d, 1e-6);
  assert.equal(criticalSpeed([{ timeS: 300, distM: 1500 }]), null);
});

test("TRIMP and sRPE", () => {
  near(trimp(60, 150, 50, 190), 60 * (100 / 140) * 0.64 * Math.exp(1.92 * (100 / 140)), 1e-9);
  assert.ok(trimp(60, 150, 50, 190, "f") > 0);
  assert.equal(trimp(60, 150, 190, 50), null);
  assert.equal(srpe(50, 6), 300);
});

test("PMC: constant load converges, rest raises form", () => {
  const loads = []; for (let i = 0; i < 200; i++) { const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10); loads.push({ date: d, load: 100 }); }
  const rows = pmc(loads, "2026-07-30");
  const last = rows.at(-1), lastLoadDay = rows.find((r) => r.date === "2026-07-19");
  near(lastLoadDay.atl, 100, 0.01); near(lastLoadDay.ctl, 100, 1.2);
  assert.ok(last.tsb > 0, "after 11 rest days form is positive");
  assert.equal(rows.length, 211);
});

test("decoupling: steady HR = 0 %, drifting HR > 0", () => {
  const steady = Array.from({ length: 60 }, (_, i) => ({ t: i * 60, speed: 3, hr: 140 }));
  near(decoupling(steady), 0, 1e-9);
  const drift = Array.from({ length: 60 }, (_, i) => ({ t: i * 60, speed: 3, hr: 140 + (i >= 30 ? 10 : 0) }));
  near(decoupling(drift), (1 - 140 / 150) * 100, 1e-9);
});

test("long-run guard and HRV readiness", () => {
  assert.equal(longRunCheck(22, 20).ok, true); near(longRunCheck(22, 20).limitKm, 22, 1e-9);
  assert.equal(longRunCheck(25, 20).ok, false);
  assert.equal(hrvReadiness([50, 60]).status, "unknown");
  const base = Array.from({ length: 53 }, (_, i) => 60 + (i % 5) - 2);
  assert.equal(hrvReadiness([...base, ...Array(7).fill(60)]).status, "green");
  assert.equal(hrvReadiness([...base, ...Array(7).fill(40)]).status, "red");
});

test("recovery: today's signals against his own 30-day normal", async () => {
  const { recovery } = await import("./coach-models.mjs");
  const w = {};
  for (let i = 1; i <= 30; i++) { const d = new Date(Date.UTC(2026, 11, 27 - i)).toISOString().slice(0, 10); w[d] = { rhr: 48, bb: 80, stress: 25 }; }
  // a normal morning with sleep but no HRV: sleep, rhr, Body Battery, stress
  w["2026-12-27"] = { rhr: 48, bb: 82, sleepS: 7.5 * 3600 };
  let r = recovery(w, "2026-12-27");
  assert.equal(r.status, "green"); assert.equal(r.score, 100); assert.deepEqual(r.missing, ["hrv"]);
  // a night without the watch: no sleep, no HRV; the daytime resting HR and the flat Body Battery do not count against him
  w["2026-12-27"] = { rhr: 54, bb: 45 };
  r = recovery(w, "2026-12-27");
  assert.equal(r.status, "unknown", JSON.stringify(r)); assert.equal(r.noWatch, true);
  assert.ok(!r.parts.some((p) => p.key === "rhr" || p.key === "bb"));
  // a bad night: 5 h sleep, resting HR +6, Body Battery 45, a stressful day before
  w["2026-12-26"].stress = 45;
  w["2026-12-27"] = { rhr: 54, bb: 45, sleepS: 5 * 3600 };
  r = recovery(w, "2026-12-27");
  assert.equal(r.status, "red", JSON.stringify(r));
  assert.equal(r.parts.find((p) => p.key === "sleep").score, 17);
  // one signal is not enough
  assert.equal(recovery({ "2026-12-27": { rhr: 50 } }, "2026-12-27").status, "unknown");
  // old HRV (last measured 10 days ago) is ignored
  for (let i = 10; i <= 40; i++) { const d = new Date(Date.UTC(2026, 11, 27 - i)).toISOString().slice(0, 10); (w[d] ??= {}).hrv = 60; }
  assert.ok(!recovery(w, "2026-12-27").parts.some((p) => p.key === "hrv"));
});

test("expected effort from the watch, and his answers next to it", async () => {
  const { expectedRpe, rpeCheck } = await import("./coach-models.mjs");
  const easy = expectedRpe({ zones: [60, 2400, 300, 0, 0], minutes: 46, te: 2.4 });
  const hard = expectedRpe({ zones: [0, 0, 120, 2220, 1080], minutes: 57, te: 4.7 });
  assert.ok(easy >= 3 && easy <= 4.5, `easy ${easy}`);
  assert.ok(hard >= 7.5 && hard <= 9, `hard ${hard}`);
  assert.equal(expectedRpe({}), null);
  const c = rpeCheck([{ date: "2026-12-27", rpe: 4, expected: hard }, { date: "2026-12-26", rpe: 3, expected: easy }]);
  assert.equal(c.n, 2);
  assert.equal(c.runs[0].date, "2026-12-27");
  assert.ok(c.gap < 0);
  assert.equal(rpeCheck([]), null);
});

test("the rest of the watch: kinds, and a load on the runs' scale (the gym has a floor)", () => {
  assert.deepEqual(["running", "trail_running", "strength_training", "road_biking", "lap_swimming", "hiking", "walking", "yoga", "tennis"].map(otherKind),
    [null, null, "strength", "bike", "swim", "hike", "walk", "mobility", "other"]);
  const gym = otherLoad({ kind: "strength", durS: 3300, avgHr: 84 }, 50, 190);
  assert.equal(Math.round(gym), 22, "55 min × 0.4: heart rate alone would say ~13");
  const easyRun = trimp(60, 140, 50, 190);
  assert.ok(gym < easyRun / 2, `${gym} vs ${easyRun}`);
  const bike = otherLoad({ kind: "bike", durS: 3600, avgHr: 135 }, 50, 190);
  assert.ok(Math.abs(bike - trimp(60, 135, 50, 190)) < 1e-9);
  assert.equal(otherLoad({ kind: "walk", durS: 2400 }, null, null), 6);
});

test("the 10-second check: pain stops, a niggle or a bad day goes easy, one bad answer trims", () => {
  assert.equal(checkVerdict({ legs: 1, mood: 1 }), null);
  assert.deepEqual(checkVerdict({ legs: 1, mood: 2, pain: 1 }), { level: "go", why: [] });
  assert.deepEqual(checkVerdict({ legs: 3, mood: 2, pain: 1 }), { level: "trim", why: ["legs"] });
  assert.deepEqual(checkVerdict({ legs: 3, mood: 1, pain: 1, sleep: 3 }), { level: "easy", why: ["legs", "sleep"] });
  assert.deepEqual(checkVerdict({ legs: 1, mood: 1, pain: 2 }), { level: "easy", why: ["pain"] });
  assert.deepEqual(checkVerdict({ legs: 1, mood: 1, pain: 3 }), { level: "stop", why: ["pain"] });
});
