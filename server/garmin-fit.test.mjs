import { test } from "node:test";
import assert from "node:assert/strict";
import { repSummary } from "./coach-lab.mjs";
import { workoutKind } from "./garmin-fit.mjs";

test("workout names and the one-line summary of reps", () => {
  const w = { source: "laps", reps: Array.from({ length: 5 }, () => ({ distM: 1200, timeS: 295, avgHr: 162 })), rests: [{ timeS: 100 }, { timeS: 130 }] };
  assert.equal(workoutKind(w), "intervals");
  assert.equal(repSummary(w), "5 × 1200 m @ 4:06/km · HR 162 · rec 1:55");
  assert.equal(workoutKind({ source: "speed", reps: [{ distM: 3046, timeS: 743 }], rests: [] }), "tempo");
  assert.equal(workoutKind({ source: "speed", reps: Array.from({ length: 8 }, () => ({ distM: 300, timeS: 60 })), rests: [] }), "short-intervals");
  assert.equal(workoutKind(null), "steady");
});
