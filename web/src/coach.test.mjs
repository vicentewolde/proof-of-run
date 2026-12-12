// node --test web/src/coach.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { summarizeHistory, suggestChallenges, formatPace } from "./coach.js";

const NOW = Math.floor(Date.parse("2026-12-12T12:00:00Z") / 1000);
const DAY = 86400;
let id = 0;
/** A run `daysAgo` days before NOW, `km` long at `pace` s/km. */
const run = (daysAgo, km, pace = 330, extra = {}) => ({
  id: ++id, sport_type: "Run", distance: km * 1000, moving_time: Math.round(km * pace),
  start_date: new Date((NOW - daysAgo * DAY - 3600) * 1000).toISOString(), trainer: false, manual: false, ...extra,
});
/** Runs per week: weeks[0] is 7 weeks ago, weeks[7] the current week; each week split into runs of `per` km max. */
function history(weeks, per = 6) {
  const acts = [];
  weeks.forEach((total, i) => {
    const weekAgo = 7 - i;
    let left = total, d = 0.5;
    while (left > 0.01) { const k = Math.min(per, left); acts.push(run(weekAgo * 7 + d, k)); left -= k; d = Math.min(d + 1, 6.5); }
  });
  return acts;
}

function checkSane(res) {
  assert.equal(res.options.length, 3);
  assert.deepEqual(res.options.map((o) => o.key), ["comfortable", "push", "stretch"]);
  const [c, p, s] = res.options;
  for (const o of res.options) {
    assert.ok(Number.isInteger(o.km) && o.km >= 5, `km ${o.km}`);
    assert.ok([7, 14].includes(o.days));
    assert.ok([5, 10, 25].includes(o.stakeUsdc));
    assert.ok(o.title.length > 5 && o.why.length > 10);
  }
  assert.ok(c.km <= p.km && p.km <= s.km, `${c.km} ≤ ${p.km} ≤ ${s.km}`);
  assert.ok(c.km / c.days <= p.km / p.days && p.km / p.days <= s.km / s.days, "km per day monotonic");
  assert.ok(c.stakeUsdc < p.stakeUsdc && p.stakeUsdc < s.stakeUsdc);
  assert.ok(typeof res.read === "string" && res.read.length > 10);
}

test("formatPace", () => {
  assert.equal(formatPace(330), "5:30 /km");
  assert.equal(formatPace(299.7), "5:00 /km");
  assert.equal(formatPace(359.6), "6:00 /km");
  assert.equal(formatPace(null), "–");
  assert.equal(formatPace(0), "–");
});

test("no history: beginner goals, said so", () => {
  const sum = summarizeHistory([], NOW);
  assert.equal(sum.runCount, 0);
  assert.deepEqual(sum.weeklyKm, [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(sum.lastRunSec, null);
  for (const lang of ["es", "en"]) {
    const res = suggestChallenges(sum, lang);
    checkSane(res);
    assert.equal(res.beginner, true);
    assert.equal(res.options[0].km, 5);
    assert.equal(res.options[0].days, 7);
  }
  assert.match(suggestChallenges(sum, "es").read, /inicio/);
  assert.match(suggestChallenges(sum, "en").read, /beginner/);
  // Two runs are still "almost no history".
  assert.equal(suggestChallenges(summarizeHistory([run(3, 5), run(10, 5)], NOW), "en").beginner, true);
});

test("summary: only runs in the last 8 weeks count; treadmill counts", () => {
  const acts = [
    run(1, 10), run(2, 5, 330, { trainer: true }), run(3, 8, 330, { sport_type: "TrailRun" }),
    run(4, 40, 120, { sport_type: "Ride" }), run(70, 20), { type: "Run", distance: 3000, moving_time: 1000, start_date: new Date((NOW - 5 * DAY) * 1000).toISOString() },
  ];
  const s = summarizeHistory(acts, NOW);
  assert.equal(s.runCount, 4);
  assert.equal(s.weeklyKm[7], 26);
  assert.equal(s.longestRunKm, 10);
  assert.equal(s.daysSinceLastRun, 1);
  assert.equal(s.activeWeeks, 1);
  assert.ok(s.typicalPaceSecPerKm > 320 && s.typicalPaceSecPerKm < 340);
});

test("steady runner: comfortable ≈ average, push +10–15 %, stretch ≈ +25 %", () => {
  const sum = summarizeHistory(history([18, 20, 18, 19, 18, 18, 18, 18]), NOW);
  assert.equal(sum.streakWeeks, 8);
  assert.equal(sum.avgWeeklyKm4, 18);
  const es = suggestChallenges(sum, "es");
  checkSane(es);
  assert.equal(es.caution, null);
  assert.equal(es.read, "Llevas 8 semanas constantes con ~18 km por semana.");
  const [c, p, s] = es.options;
  assert.equal(c.days, 7);
  assert.equal(c.km, 18);
  assert.ok(p.km >= 19 && p.km <= 21, `push ${p.km}`);
  assert.ok(s.km >= 20 && s.km <= 24, `stretch ${s.km}`);
  assert.ok(s.km <= sum.bestWeekKm * 1.2 + 1e-9);
  assert.match(c.title, /^Cómodo: 18 km en 7 días$/);
});

test("volume dropped in the last 2 weeks: lower goals and a caution", () => {
  const sum = summarizeHistory(history([30, 30, 30, 30, 30, 30, 8, 6]), NOW);
  for (const lang of ["es", "en"]) {
    const res = suggestChallenges(sum, lang);
    checkSane(res);
    assert.ok(res.caution, "has caution");
    assert.ok(res.options[0].km <= 16, `comfortable ${res.options[0].km}`);
  }
  assert.match(suggestChallenges(sum, "es").caution, /bajaron/);
  assert.match(suggestChallenges(sum, "en").caution, /dropped/);
});

test("huge outlier week does not drive the goals", () => {
  const sum = summarizeHistory(history([10, 10, 10, 10, 10, 60, 10, 10], 15), NOW);
  assert.equal(sum.bestWeekKm, 60);
  const res = suggestChallenges(sum, "en");
  checkSane(res);
  assert.ok(res.options[2].km <= 16, `stretch ${res.options[2].km}`);
  assert.ok(res.caution);
  // A jump in the current week gets the jump caution, and caps still hold.
  const jump = suggestChallenges(summarizeHistory(history([10, 10, 10, 10, 10, 10, 10, 40], 10), NOW), "es");
  checkSane(jump);
  assert.match(jump.caution, /subiste mucho/);
  for (const o of jump.options) assert.ok(o.km <= 40 * 1.5);
});

test("never more than 1.5x the best week; small volume becomes two-week goals", () => {
  const sum = summarizeHistory(history([0, 0, 0, 2, 0, 2, 2, 2], 2), NOW);
  const res = suggestChallenges(sum, "en");
  checkSane(res);
  assert.equal(res.options[0].days, 14);
  assert.ok(res.options.every((o) => o.km <= Math.max(5, sum.bestWeekKm * 1.5 * 2)));
});

test("monotonic and sane across many volumes, both languages", () => {
  for (let v = 0; v <= 120; v += 3) {
    const sum = summarizeHistory(history([v, v, v * 0.8, v, v * 1.1, v, v * 0.9, v], 8), NOW);
    for (const lang of ["es", "en"]) {
      const res = suggestChallenges(sum, lang);
      checkSane(res);
      if (!res.beginner) for (const o of res.options) assert.ok(o.km <= Math.max(5, sum.bestWeekKm * 1.5 * (o.days / 7)) + 1e-9);
    }
  }
});

test("Spanish and English strings are present and different", () => {
  const sum = summarizeHistory(history([15, 15, 15, 15, 15, 15, 15, 15]), NOW);
  const es = suggestChallenges(sum, "es"), en = suggestChallenges(sum, "en");
  assert.match(es.options[1].title, /^Exigente: \d+ km en 7 días$/);
  assert.match(en.options[1].title, /^Push: \d+ km in 7 days$/);
  assert.notEqual(es.options[2].why, en.options[2].why);
  assert.match(en.read, /steady/);
  assert.equal(suggestChallenges(sum, "fr").read, en.read); // anything but "es" is English
});
