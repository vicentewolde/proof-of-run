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
