// Sessions: what the plan asked for one day against what he ran that day, judged as ONE session (the warm-up, the set
// and the cool-down are often three Garmin activities), with a quality score 0–100.
//
// planSnapshot(): the plan rewrites the days behind (they become "Run" with the km done), so the day as it was planned
//   is kept in lab/planned.json from the moment it is today or ahead; it freezes once he has run that day.
// sessionsFor(): one entry per day from `from` to `to`: { date, status, planned, km, runs: [{ role }], parts, score }.
//   status: done | missed | pending (today, not yet) | extra (ran on a rest day / no plan) | moved (the session was run
//   another day close by: then that day carries it, with movedFrom). A workout on a day planned easy is judged as the
//   key session it was: the day's own one before the morning eased it (ranOriginal), or the plan's key session whose
//   reps look like his (likeDate).
// Score parts (each 0–100, weighted by the session's type; a part without data is left out and the rest re-weighted):
//   volume (km vs plan), reps (how many), repDist (their length), pace (vs the plan's pace range), consistency (the
//   spread of the rep paces), warmCool (warm-up + cool-down km), decoupling (long run: Pa:HR from the FIT file).
const DAY = 86400_000;
const r0 = (x) => Math.round(x);
const r1 = (x) => Math.round(x * 10) / 10;
const ymd = (t) => new Date(t).toISOString().slice(0, 10);
const clamp = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));
const lin = (x, x0, y0, x1, y1) => clamp(y0 + ((x - x0) * (y1 - y0)) / (x1 - x0), Math.min(y0, y1), Math.max(y0, y1));
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const QUALITY = new Set(["threshold", "intervals", "marathon"]);
const WORKOUT_KINDS = /intervals|tempo|fartlek/;

export const GRADES = [[90, "excellent"], [75, "good"], [60, "fair"], [0, "poor"]];
export const grade = (s) => GRADES.find(([min]) => s >= min)[1];

/** Keeps each day as planned (today and ahead); a day he already ran is not overwritten. ~120 days kept. */
export function planSnapshot(prev, plan, activities, today) {
  const out = { ...(prev ?? {}) };
  const ran = new Set((activities ?? []).filter((a) => a.distM >= 300).map((a) => a.date));
  for (const w of plan?.weeks ?? []) for (const d of w.days) {
    if (d.date < today || d.past) continue;
    if (ran.has(d.date) && out[d.date]) continue;
    out[d.date] = { type: d.type, title: d.title, km: d.km ?? 0, pace: d.pace ?? null, steps: d.steps ?? [], paces: plan.paces ?? null, ...(d.adapted ? { adapted: d.adapted } : {}), ...(d.adapted && d.orig ? { orig: d.orig } : {}) };
  }
  const cut = ymd(Date.parse(today) - 120 * DAY);
  for (const k of Object.keys(out)) if (k < cut) delete out[k];
  return out;
}

// pace inside the plan's range = 100; slower loses fast (8 % slower = 0); faster loses slower (8 % faster = 40), it
// still says "too fast": a threshold run faster than threshold is a different session
function paceScore(p, [lo, hi]) {
  if (p >= lo && p <= hi) return { score: 100, dev: 0 };
  if (p > hi) { const dev = (p - hi) / hi; return { score: r0(lin(dev, 0.01, 100, 0.08, 0)), dev: r1(dev * 100) }; }
  const dev = (p - lo) / lo; // negative
  return { score: r0(lin(-dev, 0.01, 100, 0.08, 40)), dev: r1(dev * 100) };
}
function volumeScore(ratio) {
  if (ratio >= 0.95 && ratio <= 1.1) return 100;
  return r0(ratio < 0.95 ? lin(ratio, 0.5, 0, 0.95, 100) : lin(ratio, 1.1, 100, 1.4, 70));
}
const WEIGHTS = {
  threshold: { volume: 15, reps: 20, repDist: 10, pace: 35, consistency: 10, warmCool: 10 },
  intervals: { volume: 15, reps: 20, repDist: 10, pace: 35, consistency: 10, warmCool: 10 },
  marathon: { volume: 25, pace: 45, consistency: 15, warmCool: 15 },
  long: { volume: 55, pace: 30, decoupling: 15 },
  easy: { volume: 55, pace: 45 },
};

const fitOf = (fit, a) => (fit?.[a.id] && !fit[a.id].err ? fit[a.id] : null);
const runOut = (a, fit, role) => {
  const x = fitOf(fit, a), s = a.movingS ?? a.durS;
  return { id: a.id, start: a.start?.slice(11, 16) ?? null, km: r1(a.distM / 1000), s: r0(s), paceS: r0(s / (a.distM / 1000)), avgHr: a.avgHr ?? null, role, ...(x?.rpe != null ? { rpe: x.rpe } : {}), ...(x?.feel ? { feel: x.feel } : {}) };
};

/**
 * One day's runs against its plan. p: the snapshot of the planned day; runs: that day's activities (≥ 300 m).
 * fit: lab/fit.json. → the session, or null when there is nothing to say.
 */
export function evaluate(p, runs, fit = {}) {
  runs = [...runs].filter((a) => a.distM >= 300).sort((a, b) => String(a.start).localeCompare(String(b.start)));
  const km = r1(runs.reduce((a, r) => a + r.distM / 1000, 0));
  if (!runs.length) return null;
  if (!p || p.type === "rest" || p.type === "race" || !WEIGHTS[p.type]) {
    return { status: "extra", planned: p ? { type: p.type, title: p.title, km: p.km } : null, km, runs: runs.map((a) => runOut(a, fit, "run")), parts: [], score: null };
  }
  const parts = [];
  const add = (key, score, extra = {}) => { if (score != null && Number.isFinite(score)) parts.push({ key, score: r0(clamp(score)), ...extra }); };
  add("volume", volumeScore(km / Math.max(0.1, p.km)), { done: km, target: p.km });
  const roles = new Map(runs.map((a) => [a.id, "run"]));
  let reps = null, partial = false;

  const repStep = p.steps?.find((s) => s.kind === "reps");
  const mpStep = p.type === "marathon" ? p.steps?.find((s) => s.kind === "run" && s.pace === "marathon") : null;
  const range = p.pace ?? (repStep && p.paces?.[repStep.pace] ? [p.paces[repStep.pace] - 3, p.paces[repStep.pace] + 3] : null);

  if (repStep || mpStep) {
    // the set: the activity whose FIT reps look most like the plan's
    const want = repStep ?? { n: 1, distM: mpStep.km * 1000 };
    const cands = runs.map((a) => ({ a, w: fitOf(fit, a)?.workout })).filter((x) => x.w?.reps?.length);
    const fitness = (c) => { const m = median(c.w.reps.map((r) => r.distM)); return Math.abs(m - want.distM) / want.distM + (0.5 * Math.abs(c.w.reps.length - want.n)) / want.n; };
    const best = cands.sort((x, y) => fitness(x) - fitness(y))[0];
    let setRun = best?.a ?? null;
    if (best) {
      // reps within 50–150 % of the planned length (a stray short burst is not a rep)
      reps = best.w.reps.filter((r) => r.distM >= 0.5 * want.distM && r.distM <= 1.5 * want.distM);
      if (!reps.length) reps = best.w.reps;
    } else {
      // no reps read yet (FIT not read, or not a structured workout): the quickest run of the day stands for the set
      partial = true;
      setRun = runs.filter((a) => a.distM >= 1000).sort((x, y) => (x.movingS ?? x.durS) / x.distM - (y.movingS ?? y.durS) / y.distM)[0] ?? null;
    }
    if (setRun) {
      const i = runs.indexOf(setRun);
      runs.forEach((a, k) => roles.set(a.id, k < i ? "warmup" : k > i ? "cooldown" : "set"));
    }
    if (reps?.length) {
      const dist = reps.reduce((a, r) => a + r.distM, 0), time = reps.reduce((a, r) => a + r.timeS, 0);
      const repPace = time / (dist / 1000);
      if (repStep) {
        const n = reps.length;
        add("reps", (Math.min(n, want.n) / want.n) * 100 - Math.max(0, n - want.n) * 5, { done: n, target: want.n });
        const md = median(reps.map((r) => r.distM)), dev = Math.abs(md - want.distM) / want.distM;
        add("repDist", lin(dev, 0.05, 100, 0.3, 0), { done: r0(md), target: want.distM });
      }
      if (range) { const ps = paceScore(repPace, range); add("pace", ps.score, { done: r0(repPace), target: range, dev: ps.dev }); }
      if (reps.length >= 2) {
        const ps = reps.map((r) => r.paceS ?? r.timeS / (r.distM / 1000)), m = ps.reduce((a, x) => a + x, 0) / ps.length;
        const cv = Math.sqrt(ps.reduce((a, x) => a + (x - m) ** 2, 0) / ps.length) / m;
        const fade = (ps[ps.length - 1] - ps[0]) / ps[0];
        add("consistency", lin(cv, 0.02, 100, 0.08, 0) - (fade > 0.04 ? 15 : 0), { cv: r1(cv * 100), fade: r1(fade * 100) });
      }
    } else if (setRun && range) {
      // only the run's average, rests included: a rough read, so it counts as partial
      const ps = paceScore((setRun.movingS ?? setRun.durS) / (setRun.distM / 1000), range);
      add("pace", ps.score, { done: r0((setRun.movingS ?? setRun.durS) / (setRun.distM / 1000)), target: range, dev: ps.dev, rough: true });
    }
    // warm-up and cool-down: the runs before / after the set, or (all in one activity) what is left around the reps
    const wPlan = p.steps?.find((s) => s.kind === "warmup")?.km ?? 0, cPlan = p.steps?.find((s) => s.kind === "cooldown")?.km ?? 0;
    if (wPlan + cPlan > 0 && setRun) {
      let w = runs.filter((a) => roles.get(a.id) === "warmup").reduce((a, r) => a + r.distM / 1000, 0);
      let c = runs.filter((a) => roles.get(a.id) === "cooldown").reduce((a, r) => a + r.distM / 1000, 0);
      // what the set's own activity ran around the reps goes to the side that has no activity of its own (both: half each)
      if (reps?.length) {
        const left = Math.max(0, setRun.distM - reps.reduce((a, r) => a + r.distM, 0)) / 1000;
        if (!w && !c) w = c = left / 2; else if (!c) c = left; else if (!w) w = left;
      }
      const sc = ((wPlan ? Math.min(1, w / wPlan) : 1) + (cPlan ? Math.min(1, c / cPlan) : 1)) / 2;
      add("warmCool", lin(sc, 0.4, 0, 0.9, 100), { done: [r1(w), r1(c)], target: [wPlan, cPlan] });
    }
  } else if (range) {
    // easy and long: the whole day's pace, moving time
    const s = runs.reduce((a, r) => a + (r.movingS ?? r.durS), 0), pace = s / km;
    const [lo, hi] = range;
    const sc = pace >= lo ? (pace > hi * 1.08 ? 85 : 100) : lin((lo - pace) / lo, 0, 100, 0.1, 0);
    add("pace", sc, { done: r0(pace), target: range, dev: pace < lo ? r1(((pace - lo) / lo) * 100) : pace > hi ? r1(((pace - hi) / hi) * 100) : 0 });
    if (p.type === "long") {
      const longest = [...runs].sort((x, y) => y.distM - x.distM)[0], dc = fitOf(fit, longest)?.decoupling;
      if (dc != null) add("decoupling", lin(dc, 5, 100, 10, 0), { done: dc });
    }
  }
  const w = WEIGHTS[p.type];
  const used = parts.filter((x) => w[x.key]);
  const total = used.reduce((a, x) => a + w[x.key], 0);
  const score = total ? r0(used.reduce((a, x) => a + x.score * w[x.key], 0) / total) : null;
  const missingFit = runs.some((a) => !fit?.[a.id]);
  return {
    status: "done", planned: { type: p.type, title: p.title, km: p.km, pace: p.pace ?? null, steps: p.steps ?? [] }, km,
    runs: runs.map((a) => runOut(a, fit, roles.get(a.id))), reps: reps?.map((r) => ({ distM: r.distM, timeS: r.timeS, paceS: r.paceS, avgHr: r.avgHr ?? null })) ?? null,
    parts: used.map((x) => ({ ...x, w: w[x.key] })), score, grade: score == null ? null : grade(score), partial: partial || missingFit || undefined,
  };
}

/** Every day from `from` to `to` (inclusive): planned vs done, sessions run a day or two off matched to their day. */
export function sessionsFor({ planned = {}, activities = [], fit = {}, from, to, today }) {
  const byDate = new Map();
  for (const a of activities) if (a.distM >= 300 && a.date >= ymd(Date.parse(from) - 2 * DAY) && a.date <= to) (byDate.get(a.date) ?? byDate.set(a.date, []).get(a.date)).push(a);
  const days = [];
  for (let t = Date.parse(from); ymd(t) <= to; t += DAY) days.push(ymd(t));
  const out = new Map();
  for (const d of days) {
    const p = planned[d] ?? null, runs = byDate.get(d) ?? [];
    if (runs.length) { const e = evaluate(p, runs, fit); if (e) out.set(d, { date: d, ...e }); continue; }
    if (!p || p.type === "rest") continue;
    out.set(d, { date: d, status: d < today ? "missed" : d === today ? "pending" : "planned", planned: { type: p.type, title: p.title, km: p.km, pace: p.pace ?? null, steps: p.steps ?? [] }, km: 0, runs: [], parts: [], score: d < today ? 0 : null });
  }
  // a workout on a day planned easy/rest/nothing is judged as the key session it was, not as an easy run:
  //   1. the day's own session before the morning's adjustment eased it (he ran what he had got ready for);
  //   2. a key session planned a day or two off and left empty (moved);
  //   3. else the key session of the plan (±21 days) whose reps look most like his, at that day's paces.
  for (const d of days) {
    const e = out.get(d);
    if (!e || !e.runs.length || (e.planned && QUALITY.has(e.planned.type))) continue;
    const dayRuns = byDate.get(d) ?? [];
    const isWorkout = dayRuns.some((a) => WORKOUT_KINDS.test(fitOf(fit, a)?.kind ?? ""));
    if (!isWorkout) continue;
    const mine = planned[d];
    if (mine?.orig && QUALITY.has(mine.orig.type)) {
      const r = evaluate({ ...mine.orig, paces: mine.orig.paces ?? mine.paces }, dayRuns, fit);
      if (r) { out.set(d, { date: d, ...r, ranOriginal: true, eased: mine.adapted ?? true }); continue; }
    }
    let done = false;
    for (const k of [-1, 1, -2, 2]) {
      const o = ymd(Date.parse(d) + k * DAY), oe = out.get(o), p = planned[o];
      if (!p || !QUALITY.has(p.type) || (oe && oe.runs.length) || o > today) continue;
      const moved = evaluate(p, dayRuns, fit);
      if (!moved) break;
      out.set(d, { date: d, ...moved, movedFrom: o });
      if (oe) out.set(o, { ...oe, status: "moved", movedTo: d, score: null });
      done = true;
      break;
    }
    if (done) continue;
    const like = likeSession(planned, d, dayRuns, fit);
    if (like) { const r = evaluate(like.p, dayRuns, fit); if (r) out.set(d, { date: d, ...r, likeDate: like.date, ...(e.planned ? { insteadOf: e.planned } : {}) }); }
  }
  return days.map((d) => out.get(d)).filter(Boolean);
}

/**
 * The plan's key session (±21 days of `d`, nearest first) whose rep step matches the reps his watch read that day: the
 * same rep length (±20 %) and about the same count (±2). Its paces are that day's, so the target is his fitness then.
 * → { date, p } or null.
 */
export function likeSession(planned, d, runs, fit) {
  const sets = runs.map((a) => fitOf(fit, a)?.workout?.reps).filter((r) => r?.length);
  if (!sets.length) return null;
  const paces = planned[d]?.paces ?? null;
  let best = null;
  for (const [date, p] of Object.entries(planned)) {
    const gap = Math.abs(Date.parse(date) - Date.parse(d)) / DAY;
    if (!QUALITY.has(p?.type) || gap > 21) continue;
    const rep = p.steps?.find((s) => s.kind === "reps");
    if (!rep) continue;
    for (const reps of sets) {
      const md = median(reps.map((r) => r.distM)), n = reps.filter((r) => r.distM >= 0.5 * rep.distM && r.distM <= 1.5 * rep.distM).length;
      const off = Math.abs(md - rep.distM) / rep.distM;
      if (off > 0.2 || Math.abs(n - rep.n) > 2) continue;
      const cost = off + Math.abs(n - rep.n) * 0.1 + gap * 0.01;
      if (!best || cost < best.cost) best = { cost, date, p };
    }
  }
  if (!best) return null;
  const rep = best.p.steps.find((s) => s.kind === "reps"), at = paces?.[rep.pace];
  const p = { ...best.p, ...(paces ? { paces } : {}), ...(at ? { pace: [r0(at - 3), r0(at + 3)] } : {}) };
  delete p.orig; delete p.adapted;
  return { date: best.date, p };
}

/** A week (or any span) in one line: sessions planned, done, missed, and the mean score of the scored ones. */
export function adherence(sessions) {
  const planned = sessions.filter((s) => s.planned && s.planned.type !== "rest" && s.status !== "planned" && s.status !== "pending" && s.status !== "moved");
  const done = planned.filter((s) => s.status === "done");
  const scored = done.filter((s) => s.score != null);
  return { planned: planned.length, done: done.length, missed: planned.filter((s) => s.status === "missed").length,
    meanScore: scored.length ? r0(scored.reduce((a, s) => a + s.score, 0) / scored.length) : null };
}
