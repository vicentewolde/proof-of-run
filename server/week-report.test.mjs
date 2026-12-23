import test from "node:test";
import assert from "node:assert/strict";
import { weekReport } from "./history.mjs";

const at = (iso) => Math.floor(Date.parse(iso) / 1000);

test("weekReport: km per day Monday to Sunday, runs only, total and pace", () => {
  const rows = [
    [1, at("2026-12-14T07:00:00Z"), "Run", 10000, 2900],
    [2, at("2026-12-14T19:00:00Z"), "Run", 5000, 1500], // a second run the same day adds up
    [3, at("2026-12-16T07:00:00Z"), "Ride", 30000, 3600], // not a run
    [4, at("2026-12-20T07:00:00Z"), "TrailRun", 20000, 6600],
    [5, at("2026-12-21T07:00:00Z"), "Run", 8000, 2400], // next week
  ];
  const r = weekReport(rows, "2026-12-14", { localClock: true });
  assert.equal(r.from, "2026-12-14"); assert.equal(r.to, "2026-12-20");
  assert.deepEqual(r.days.map((d) => d.m), [15000, 0, 0, 0, 0, 0, 20000]);
  assert.equal(r.days[0].runs, 2);
  assert.equal(r.m, 35000); assert.equal(r.runs, 3);
  assert.equal(r.paceS, Math.round((2900 + 1500 + 6600) / 35));
});

test("weekReport: real UTC starts are read in Santiago time", () => {
  // 02:00 UTC Monday is still Sunday evening in Santiago (UTC-3 in December)
  const r = weekReport([[1, at("2026-12-21T02:00:00Z"), "Run", 10000, 3000]], "2026-12-14");
  assert.equal(r.days[6].m, 10000);
  const g = weekReport([[1, at("2026-12-21T02:00:00Z"), "Run", 10000, 3000]], "2026-12-14", { localClock: true });
  assert.equal(g.m, 0);
  assert.equal(weekReport([], "2026-12-14").paceS, null);
});

test("sessionKinds: the day's longest run says what the day was", async () => {
  const { sessionKinds } = await import("./coach-lab.mjs");
  const acts = [
    { id: "1", date: "2026-12-14", distM: 300 }, { id: "2", date: "2026-12-14", distM: 10300 },
    { id: "3", date: "2026-12-15", distM: 12000 }, { id: "4", date: "2026-12-17", distM: 22000 }, { id: "5", date: "2026-12-19", distM: 10000 },
  ];
  const fit = { 3: { kind: "intervals", workout: { reps: [1190, 1210, 1200, 1205, 1195].map((distM) => ({ distM })) } } };
  const k = sessionKinds(acts, fit, new Set(["5"]));
  assert.deepEqual(k["2026-12-14"], { kind: "easy" });
  assert.deepEqual(k["2026-12-15"], { kind: "intervals", reps: 5, repM: 1200 });
  assert.equal(sessionKinds([acts[2]], { 3: { kind: "intervals", workout: { reps: [{ distM: 1000, timeS: 220 }, { distM: 1000, timeS: 230 }] } } })["2026-12-15"].repPaceS, 225);
  assert.equal(k["2026-12-17"].kind, "long");
  assert.equal(k["2026-12-19"].kind, "race");
});
