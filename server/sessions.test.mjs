import { test } from "node:test";
import assert from "node:assert/strict";
import { adherence, evaluate, planSnapshot, sessionsFor } from "./sessions.mjs";

const TH = { type: "threshold", km: 9.4, title: "Threshold", pace: [242, 248], steps: [{ kind: "warmup", km: 3 }, { kind: "reps", n: 3, distM: 1600, pace: "threshold", restS: 60 }, { kind: "cooldown", km: 2 }] };
const run = (id, date, hh, km, paceS) => ({ id, date, start: `${date}T${hh}:00`, distM: km * 1000, movingS: km * paceS });
const reps = (...paces) => ({ kind: "intervals", workout: { source: "laps", reps: paces.map((p) => ({ distM: 1600, timeS: Math.round(1.6 * p), paceS: p, avgHr: 160 })) } });

test("warm-up, set and cool-down recorded apart are one session, scored against the plan", () => {
  const runs = [run("a", "2026-12-24", "17:50", 3, 288), run("b", "2026-12-24", "18:12", 5, 247), run("c", "2026-12-24", "18:40", 2, 285)];
  const fit = { a: { kind: "steady" }, b: reps(245, 244, 246), c: { kind: "steady" } };
  const e = evaluate(TH, runs, fit);
  assert.equal(e.status, "done");
  assert.deepEqual(e.runs.map((r) => r.role), ["warmup", "set", "cooldown"]);
  assert.equal(e.km, 10);
  assert.equal(e.reps.length, 3);
  assert.ok(e.score >= 95, `on plan → ${e.score}`);
  assert.equal(e.grade, "excellent");
  // the same session with reps 6 % too fast: still done, but pace costs
  const fast = evaluate(TH, runs, { ...fit, b: reps(227, 230, 232) });
  const pace = fast.parts.find((x) => x.key === "pace");
  assert.ok(pace.dev < -4 && pace.score < 70, JSON.stringify(pace));
  assert.ok(fast.score < e.score && fast.score >= 75);
  // two reps of three, and no cool-down
  const short = evaluate(TH, runs.slice(0, 2), { ...fit, b: reps(245, 246) });
  assert.equal(short.parts.find((x) => x.key === "reps").score, 67);
  assert.ok(short.score < 85);
});

test("without the FIT reps the score is partial; an easy day run too fast loses points", () => {
  const e = evaluate(TH, [run("b", "2026-12-24", "18:00", 9.5, 260)], {});
  assert.equal(e.partial, true);
  assert.ok(e.parts.find((x) => x.key === "pace").rough);
  const easy = { type: "easy", km: 8, title: "Easy", pace: [282, 325], steps: [{ kind: "run", km: 8, pace: "easy" }] };
  assert.equal(evaluate(easy, [run("x", "2026-12-25", "08:00", 8, 300)], { x: {} }).score, 100);
  assert.ok(evaluate(easy, [run("x", "2026-12-25", "08:00", 8, 255)], { x: {} }).score < 70);
});

test("days: missed, pending, extra on a rest day, and a key session run a day late is matched to its day", () => {
  const planned = {
    "2026-12-21": { type: "easy", km: 8, pace: [282, 325], steps: [] },
    "2026-12-22": TH,
    "2026-12-23": { type: "easy", km: 8, pace: [282, 325], steps: [] },
    "2026-12-24": { type: "rest", km: 0, steps: [] },
    "2026-12-25": { type: "easy", km: 8, pace: [282, 325], steps: [] },
  };
  const acts = [run("m", "2026-12-23", "08:00", 10, 250), run("r", "2026-12-24", "08:00", 5, 300)];
  const fit = { m: reps(245, 245, 246), r: {} };
  const ss = sessionsFor({ planned, activities: acts, fit, from: "2026-12-21", to: "2026-12-25", today: "2026-12-25" });
  const by = Object.fromEntries(ss.map((s) => [s.date, s]));
  assert.equal(by["2026-12-21"].status, "missed");
  assert.equal(by["2026-12-22"].status, "moved");
  assert.equal(by["2026-12-23"].movedFrom, "2026-12-22");
  assert.equal(by["2026-12-23"].planned.type, "threshold");
  assert.equal(by["2026-12-24"].status, "extra");
  assert.equal(by["2026-12-25"].status, "pending");
  assert.deepEqual(adherence(ss), { planned: 2, done: 1, missed: 1, meanScore: by["2026-12-23"].score });
});

test("the planned day is kept as it was, and frozen once he ran it", () => {
  const plan = { paces: { threshold: 245 }, weeks: [{ days: [{ date: "2026-12-23", type: "run", past: true, km: 10 }, { date: "2026-12-24", ...TH }, { date: "2026-12-25", type: "easy", km: 8, steps: [] }] }] };
  let snap = planSnapshot({}, plan, [], "2026-12-24");
  assert.deepEqual(Object.keys(snap), ["2026-12-24", "2026-12-25"]);
  assert.equal(snap["2026-12-24"].type, "threshold");
  const changed = { ...plan, weeks: [{ days: [{ date: "2026-12-24", type: "easy", km: 6, steps: [] }] }] };
  snap = planSnapshot(snap, changed, [run("a", "2026-12-24", "18:00", 10, 250)], "2026-12-24");
  assert.equal(snap["2026-12-24"].type, "threshold", "frozen after he ran");
});
