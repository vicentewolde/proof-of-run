import { test } from "node:test";
import assert from "node:assert/strict";
import { adaptPlan, buildPlan, cleanPrefs, phaseOf, todayView, volumeCurve } from "./coach-plan.mjs";
import { trainingPaces } from "./coach-models.mjs";

const TODAY = "2026-12-19"; // a Saturday
const profile = { race: { name: "Sydney Marathon", date: "2027-08-29" }, goal: "2:59:00", daysPerWeek: 6 };
const state = (o = {}) => ({
  fitness: { vdot: 54, paces: trainingPaces(54) }, goal: { time: "2:59:00", vdot: 54 },
  volume: { weeklyKm: [40, 42, 45, 30, 48, 50, 47, 52], longest30Km: 22 }, readiness: { hrv: { status: "green" }, rhrUp: false }, load: { tsb: -5 }, ...o,
});
const acts = [["2026-12-14", 10], ["2026-12-15", 12], ["2026-12-17", 8]].map(([date, km]) => ({ date, distM: km * 1000 }));
const all = (p) => p.weeks.flatMap((w) => w.days);

test("prefs: one rest day for 6 days a week, never on the long-run day", () => {
  assert.deepEqual(cleanPrefs({}, 6), { longDay: 0, restDays: [1], qualityDays: [2, 4], maxKm: null, strength: 2, away: [] });
  const p = cleanPrefs({ longDay: 6, restDays: [6, 1], qualityDays: [1, 3] }, 5);
  assert.equal(p.restDays.includes(6), false); assert.equal(p.restDays.length, 2); assert.ok(!p.qualityDays.some((d) => p.restDays.includes(d)));
});

test("phases and the volume curve: ramp, cutbacks, taper", () => {
  assert.deepEqual([25, 18, 10, 3, 2, 0].map(phaseOf), ["base", "build", "specific", "specific", "taper", "taper"]);
  const c = volumeCurve(50, 30, 95);
  // growth is measured from the last build week (a cutback week is skipped over)
  for (let i = 1; i < c.length - 3; i++) { const ref = Math.max(...c.slice(0, i)); if (c[i] > ref) assert.ok(c[i] - ref <= 6.01 && c[i] <= ref * 1.081 + 0.5, `week ${i}: ${ref} → ${c[i]}`); }
  assert.equal(Math.max(...c), 95);
  assert.ok(c[3] < c[2], "every 4th week is a cutback");
  assert.ok(c.at(-1) < c.at(-3) && c.at(-3) < 95, "taper");
});

test("plan: whole weeks to race day, the race on its date, long runs grow ≤ 2.5 km", () => {
  const p = buildPlan({ state: state(), profile, prefs: cleanPrefs({}, 6), today: TODAY, activities: acts });
  assert.equal(p.weeks[0].start, "2026-12-14"); assert.equal(p.weeks.at(-1).start, "2027-08-23");
  const race = all(p).find((d) => d.type === "race"); assert.equal(race.date, "2027-08-29");
  assert.deepEqual(p.weeks[0].days.filter((d) => d.past).map((d) => d.km), [10, 12, 0, 8, 0], "the days behind show what was run");
  const longs = p.weeks.map((w) => w.longKm).filter(Boolean);
  for (let i = 1; i < longs.length; i++) assert.ok(longs[i] <= Math.max(...longs.slice(0, i)) + 2.5 + 1e-9, `long run ${i}`);
  assert.ok(Math.max(...longs) <= 35 && longs[0] <= 22 * 1.1);
  assert.ok(all(p).every((d) => d.type === "rest" || d.type === "race" || d.past || d.km >= 4), "no silly short runs");
  assert.equal(all(p).filter((d) => d.type === "marathon").every((d) => d.pace[0] >= trainingPaces(54).marathon - 3), true, "paces from current fitness, not the goal");
});

test("adapt: HRV red turns the next hard day easy; a short week holds the volume", () => {
  const prefs = cleanPrefs({}, 6);
  const tue = "2026-12-22", mon = "2026-12-21";
  const { plan: prev } = adaptPlan({ prev: null, state: state(), profile, prefs, activities: acts, today: TODAY });
  const before = prev.weeks[1].days.find((d) => d.date === tue);
  assert.equal(before.type, "threshold");
  const { plan, changes } = adaptPlan({ prev, state: state({ readiness: { hrv: { status: "red" }, rhrUp: false } }), profile, prefs, activities: acts, today: mon });
  const after = plan.weeks.flatMap((w) => w.days).find((d) => d.date === tue);
  assert.equal(after.type, "easy"); assert.equal(after.adapted, "hrv-red");
  assert.ok(changes.some((c) => c.date === tue && c.to.type === "easy"));
  assert.ok(plan.updated.reasons.some((r) => r.code === "short-week"), "last week was planned well above the 30 km run");
  const v = todayView(plan, mon); assert.equal(v.today.type, "rest"); assert.equal(v.tomorrow.date, tue);
});

test("away days: rest, a smaller week, no hard session next to a moved long run, gym never before a hard day", () => {
  const paces = { easy: [280, 320], marathon: 260, threshold: 245, interval: 225, repetition: 210 };
  const state = { fitness: { paces, vdot: 52 }, volume: { weeklyKm: [50, 50, 50], longest30Km: 20 }, goal: null };
  const profile = { race: { name: "M", date: "2027-04-25" }, daysPerWeek: 6 };
  const away = [{ from: "2027-01-09", to: "2027-01-10", why: "viaje" }];
  const plain = buildPlan({ state, profile, prefs: cleanPrefs({}, 6), today: "2027-01-04", activities: [] });
  const p = buildPlan({ state, profile, prefs: cleanPrefs({ away }, 6), today: "2027-01-04", activities: [] });
  const w = p.weeks[0], byDate = Object.fromEntries(w.days.map((d) => [d.date, d]));
  assert.equal(byDate["2027-01-09"].type, "rest"); assert.equal(byDate["2027-01-09"].away, "viaje");
  assert.ok(w.targetKm < plain.weeks[0].targetKm);
  const longD = w.days.find((d) => d.type === "long");
  assert.ok(longD && longD.date < "2027-01-09");
  const hard = (d) => ["threshold", "intervals", "marathon", "long"].includes(d?.type);
  for (const wk of [w, plain.weeks[1]]) for (const [i, d] of wk.days.entries()) if (d.gym) assert.ok(d.gym.after ? !['long', 'race'].includes(wk.days[i + 1]?.type) : !hard(wk.days[i + 1]), `gym before a hard day on ${d.date}`);
  const gyms = w.days.filter((d) => d.gym).length;
  assert.ok(gyms >= 1 && gyms <= 2);
  assert.equal(plain.weeks[1].days.filter((d) => d.gym).length, 2);
  assert.ok(p.weeks[1].longKm >= plain.weeks[1].longKm - 0.01, "the trip does not set the next long run back");
});

test("the check before a run: pain → rest, heavy legs and a bad night → easy, one bad answer → fewer reps", () => {
  const prefs = cleanPrefs({}, 6), tue = "2026-12-22";
  const run = (check) => adaptPlan({ prev: null, state: state({ readiness: { hrv: { status: "green" }, rhrUp: false, check } }), profile, prefs, activities: acts, today: tue }).plan;
  const day = (p) => all(p).find((d) => d.date === tue);
  const base = day(run(null));
  assert.equal(base.type, "threshold");
  const stop = run({ date: tue, verdict: { level: "stop", why: ["pain"] } });
  assert.equal(day(stop).type, "rest"); assert.equal(day(stop).adapted, "check-pain"); assert.equal(day(stop).gym, undefined);
  assert.ok(stop.updated.reasons.some((r) => r.code === "check-pain"));
  const easy = day(run({ date: tue, verdict: { level: "easy", why: ["legs", "sleep"] } }));
  assert.equal(easy.type, "easy"); assert.equal(easy.adapted, "check-easy"); assert.ok(easy.km < base.km);
  const trim = day(run({ date: tue, verdict: { level: "trim", why: ["legs"] } }));
  const reps = (d) => d.steps.find((s) => s.kind === "reps").n;
  assert.equal(trim.type, "threshold"); assert.equal(trim.adapted, "check-trim"); assert.ok(reps(trim) < reps(base));
  assert.equal(day(run({ date: tue, verdict: { level: "go", why: [] } })).adapted, undefined);
});

test("a day already run keeps the session it had that morning: the run landing does not bring back what the adjustment replaced", () => {
  const prefs = cleanPrefs({}, 6), tue = "2026-12-22", red = state({ readiness: { hrv: { status: "red" }, rhrUp: false, yesterday: { hrvRed: true } } });
  const { plan: morning } = adaptPlan({ prev: null, state: red, profile, prefs, activities: acts, today: tue });
  const was = all(morning).find((d) => d.date === tue);
  assert.equal(was.type, "easy"); assert.equal(was.adapted, "hrv-red");
  const planned = { [tue]: { type: was.type, title: was.title, km: was.km, pace: was.pace, steps: was.steps, paces: morning.paces, adapted: was.adapted } };
  const ran = [...acts, { date: tue, distM: 10000 }];
  const later = (p) => all(adaptPlan({ prev: morning, state: red, profile, prefs, activities: ran, today: tue, planned: p }).plan).find((d) => d.date === tue);
  assert.equal(later(undefined).type, "threshold", "without the snapshot the done day goes back to the base session");
  const kept = later(planned);
  assert.equal(kept.type, "easy"); assert.equal(kept.km, was.km); assert.equal(kept.adapted, "hrv-red"); assert.equal(kept.doneKm, 10);
  const view = todayView(adaptPlan({ prev: morning, state: red, profile, prefs, activities: ran, today: tue, planned }).plan, tue);
  assert.equal(view.today.type, "easy");
});

test("one bad morning does not change today's hard session (he is ready for it): only tomorrow's; two in a row change today", () => {
  const prefs = cleanPrefs({}, 6), tue = "2026-12-22";
  const base = all(adaptPlan({ prev: null, state: state({}), profile, prefs, activities: acts, today: tue }).plan);
  const hard = (d) => ["threshold", "intervals", "marathon"].includes(d.type);
  const today0 = base.find((d) => d.date === tue);
  assert.ok(hard(today0), "the fixture has a hard session on " + tue);
  // one red morning: today keeps its session with a caution note; the reason says it was held
  const one = adaptPlan({ prev: null, state: state({ readiness: { recovery: { status: "red", score: 40 }, yesterday: { recovery: "green" } } }), profile, prefs, activities: acts, today: tue });
  const t1 = all(one.plan).find((d) => d.date === tue);
  assert.equal(t1.type, today0.type); assert.equal(t1.km, today0.km); assert.equal(t1.caution, true); assert.equal(t1.adapted, undefined);
  assert.ok(one.plan.updated.reasons.some((r) => r.code === "held"));
  // a second red morning: today becomes easy
  const two = adaptPlan({ prev: null, state: state({ readiness: { recovery: { status: "red", score: 40 }, yesterday: { recovery: "red" } } }), profile, prefs, activities: acts, today: tue });
  const t2 = all(two.plan).find((d) => d.date === tue);
  assert.equal(t2.type, "easy"); assert.equal(t2.adapted, "recovery-red");
  // the session it replaced is kept: if he runs it anyway, it is scored as that one
  assert.equal(t2.orig.type, today0.type); assert.equal(t2.orig.km, today0.km);
  assert.deepEqual(t2.orig.steps, today0.steps);
  assert.equal(t1.orig, undefined, "a held day has nothing to keep");
  // a hard session tomorrow changes after one red morning: he learns it a day ahead
  const mon = "2026-12-21";
  if (hard(base.find((d) => d.date === tue))) {
    const t3 = all(adaptPlan({ prev: null, state: state({ readiness: { recovery: { status: "red", score: 40 }, yesterday: {} } }), profile, prefs, activities: acts, today: mon }).plan).find((d) => d.date === tue);
    assert.equal(t3.type, "easy"); assert.equal(t3.adapted, "recovery-red");
  }
});
