// Adaptive marathon plan (#coach-v2): the training lab's plan, rebuilt after every Garmin sync, the way Runna does it:
// the structure (phases, weekly volume, key sessions) comes from established rules, and each sync adapts what is
// ahead to what actually happened (runs done or missed, fitness, HRV and resting HR, accumulated fatigue).
//
// Pure functions, no I/O: data in, plan out. server/coach-lab.mjs stores it (DATA_DIR/lab/plan.json) and calls
// adaptPlan() on every sync; Claude (the coach chat) only reads it and changes preferences, never the numbers.
//
// Rules used (sources in docs/coach-research.md):
// - Phases by weeks to race: base (> 18), build (18–11), specific (10–3), taper (2, 1, race week) — Daniels, Pfitzinger.
// - Volume: start at the last 4 weeks' mean; ≤ +8 % (and ≤ +6 km) per week; every 4th week a cutback to 80 %;
//   peak by goal time (sub-2:45 ≈ 110 km, sub-3:00 ≈ 95, sub-3:20 ≈ 80, sub-3:45 ≈ 65, else 55), capped by prefs.maxKm;
//   taper at 75 %, 60 % and 40 % of the peak (Mujika & Padilla 2003: 41–60 % volume cut, intensity kept).
// - Session sizes: threshold ≤ 10 % of the week, intervals ≤ 8 % (≤ 10 km), long run 25–30 % of the week, capped
//   at 35 km, ≤ 10 % over the longest of the last 30 days for the first one, then ≤ +2.5 km a week.
// - Paces: Daniels VDOT from the current fitness (never the goal: training at goal pace before having it is how
//   runners get hurt); the goal pace is shown next to marathon-pace work so the gap stays visible.
// - Adapting: HRV red or resting HR up → today's and tomorrow's hard session become easy and 30 % shorter; HRV amber
//   → a third fewer reps; form (TSB) below −30 → the next hard session becomes easy; a missed hard session is not made
//   up; a week done under 75 % holds next week's volume at what was done + 10 %.

const DAY = 86400_000;
const MARATHON = 42195;
const ymd = (t) => new Date(t).toISOString().slice(0, 10);
const at = (d) => Date.parse(`${d}T00:00:00Z`);
const dow = (d) => new Date(at(d)).getUTCDay(); // 0 = Sunday
const addDays = (d, n) => ymd(at(d) + n * DAY);
const monday = (d) => addDays(d, -((dow(d) + 6) % 7));
const r1 = (x) => Math.round(x * 10) / 10;
const r05 = (x) => Math.round(x * 2) / 2;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

export const DEFAULT_PREFS = { longDay: 0, restDays: [1], qualityDays: [2, 4], maxKm: null, strength: 2, away: [] };
const isYmd = (x) => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(at(x));

/** Days he cannot run (a trip, work, family): [{ from, to, why, src }] → clean, ≤ 40 ranges of ≤ 60 days. */
export function cleanAway(list) {
  const out = [];
  for (const a of Array.isArray(list) ? list : []) {
    if (!a || !isYmd(a.from)) continue;
    const to = isYmd(a.to) && a.to >= a.from ? a.to : a.from;
    if ((at(to) - at(a.from)) / DAY > 60) continue;
    out.push({ from: a.from, to, why: typeof a.why === "string" ? a.why.slice(0, 80) : "", src: a.src === "calendar" ? "calendar" : "me" });
  }
  return out.slice(0, 40);
}
/** The reason a date is blocked, or null. */
export const awayOn = (away, d) => (away ?? []).find((a) => d >= a.from && d <= a.to) ?? null;

/** Validates the preferences the owner (or Claude, on his behalf) sets. */
export function cleanPrefs(p = {}, daysPerWeek = 6) {
  const d = (x) => (Number.isInteger(x) && x >= 0 && x <= 6 ? x : null);
  const longDay = d(p.longDay) ?? DEFAULT_PREFS.longDay;
  const want = 7 - clamp(daysPerWeek, 2, 7);
  let rest = [...new Set((Array.isArray(p.restDays) ? p.restDays : DEFAULT_PREFS.restDays).map(d).filter((x) => x !== null && x !== longDay))];
  for (const x of [1, 5, 3, 6, 2, 4]) if (rest.length < want && x !== longDay && !rest.includes(x)) rest.push(x);
  rest = rest.slice(0, want);
  let q = [...new Set((Array.isArray(p.qualityDays) ? p.qualityDays : DEFAULT_PREFS.qualityDays).map(d).filter((x) => x !== null && x !== longDay && !rest.includes(x)))];
  // a hard day never sits right before the long run when there is a choice
  if (!q.length) q = [2, 4, 3, 5].filter((x) => x !== longDay && !rest.includes(x)).slice(0, 2);
  const maxKm = Number.isFinite(p.maxKm) && p.maxKm >= 20 && p.maxKm <= 200 ? Math.round(p.maxKm) : null;
  const strength = Number.isInteger(p.strength) && p.strength >= 0 && p.strength <= 3 ? p.strength : DEFAULT_PREFS.strength;
  return { longDay, restDays: rest.sort(), qualityDays: q.slice(0, 2).sort(), maxKm, strength, away: cleanAway(p.away) };
}

/** Phase of a week that starts `w` weeks before the race week (0 = race week). */
export function phaseOf(w) {
  if (w <= 2) return "taper";
  if (w <= 10) return "specific";
  if (w <= 18) return "build";
  return "base";
}

/** Peak weekly km for a goal time (seconds), capped by the preference. */
export function peakKm(goalS, maxKm) {
  const p = !goalS ? 70 : goalS <= 2.75 * 3600 ? 110 : goalS <= 3 * 3600 ? 95 : goalS <= 3.34 * 3600 ? 80 : goalS <= 3.75 * 3600 ? 65 : 55;
  return maxKm ? Math.min(p, maxKm) : p;
}

/**
 * Weekly km targets from the first week to race week. `startKm` = where the runner is (last 4 weeks' mean),
 * `n` = number of weeks (the last one is race week).
 */
export function volumeCurve(startKm, n, peak) {
  const out = [];
  const taper = [0.75, 0.6, 0.3]; // w = 2, 1, 0 (race week: without the race)
  const rampWeeks = Math.max(1, n - 11); // reach the peak as the specific block starts (w = 10)
  const step = Math.min(6, Math.max(1.5, ((peak - startKm) / (rampWeeks * 0.75))));
  let km = Math.max(20, startKm), lastBuild = km;
  for (let i = 0; i < n; i++) {
    const w = n - 1 - i;
    if (w <= 2) { out.push(r05(peakSoFar(out, km) * taper[2 - w])); continue; }
    const cut = i > 0 && (i + 1) % 4 === 0;
    if (cut) { out.push(r05(lastBuild * 0.8)); continue; }
    if (i > 0) km = Math.min(peak, lastBuild + Math.min(step, lastBuild * 0.08));
    lastBuild = km;
    out.push(r05(km));
  }
  return out;
}
const peakSoFar = (arr, fallback) => (arr.length ? Math.max(...arr) : fallback);

/** One session. `p` = Daniels paces (s/km); `goalM` = goal marathon pace (s/km) or null. */
function session(type, km, p, extra = {}) {
  const range = (a, b) => [Math.round(a), Math.round(b)];
  const base = { type, km: r1(km), ...extra };
  if (type === "rest") return { type, km: 0, title: "Rest", steps: [] };
  if (type === "easy") return { ...base, title: extra.strides ? "Easy + strides" : "Easy", pace: range(p.easy[0], p.easy[1]), steps: [{ kind: "run", km: r1(km), pace: "easy" }, ...(extra.strides ? [{ kind: "strides", n: 6, sec: 20 }] : [])] };
  if (type === "long") {
    const mKm = extra.mpKm ?? 0;
    return { ...base, title: mKm ? "Long run with marathon pace" : "Long run", pace: range(p.easy[0], p.easy[1]),
      steps: mKm ? [{ kind: "run", km: r1(km - mKm), pace: "easy" }, { kind: "run", km: r1(mKm), pace: "marathon" }] : [{ kind: "run", km: r1(km), pace: "easy" }] };
  }
  if (type === "threshold") {
    const tKm = extra.tKm, rep = tKm >= 8 ? 2 : 1.6, n = Math.max(2, Math.round(tKm / rep));
    return { ...base, title: "Threshold", pace: range(p.threshold - 3, p.threshold + 3),
      steps: [{ kind: "warmup", km: 3 }, { kind: "reps", n, distM: rep * 1000, pace: "threshold", restS: rep >= 2 ? 120 : 60 }, { kind: "cooldown", km: 2 }] };
  }
  if (type === "intervals") {
    const n = extra.n, distM = extra.distM ?? 1000;
    return { ...base, title: "Intervals", pace: range(p.interval - 3, p.interval + 3),
      steps: [{ kind: "warmup", km: 3 }, { kind: "reps", n, distM, pace: "interval", restS: Math.round((distM / 1000) * 180) }, { kind: "cooldown", km: 2 }] };
  }
  if (type === "marathon") {
    return { ...base, title: "Marathon pace", pace: range(p.marathon - 2, p.marathon + 2),
      steps: [{ kind: "warmup", km: 2 }, { kind: "run", km: r1(km - 4), pace: "marathon" }, { kind: "cooldown", km: 2 }] };
  }
  if (type === "race") return { ...base, title: extra.name ?? "Race", steps: [{ kind: "race", km: r1(MARATHON / 1000) }] };
  return base;
}

/** The days of one week. */
function weekDays({ start, w, targetKm: target0, prevLong, longest30, paces, prefs, raceDate, raceName, i, cut, today, done }) {
  const phase = phaseOf(w);
  let targetKm = target0;
  const days = Array.from({ length: 7 }, (_, k) => addDays(start, k));
  const isRest = (d) => prefs.restDays.includes(dow(d));
  const out = new Map();
  // days already behind (first week): what was run, nothing to plan
  let pastKm = 0;
  for (const d of days) if (today && d < today) {
    const km = r1(done?.get(d) ?? 0);
    pastKm += km;
    out.set(d, km > 0 ? { type: "run", km, title: "Run", steps: [], past: true } : { ...session("rest", 0, paces), past: true });
  }
  for (const d of days) if (!out.has(d) && isRest(d)) out.set(d, session("rest", 0, paces));
  // days he cannot run: rest, and the week's volume shrinks with the running days lost (never below 30 %)
  const awayDays = days.filter((d) => !out.has(d) && awayOn(prefs.away, d) && d !== raceDate);
  for (const d of awayDays) out.set(d, { ...session("rest", 0, paces), away: awayOn(prefs.away, d).why || "away" });
  if (awayDays.length) {
    const runDays = days.filter((d) => !isRest(d) && !(today && d < today)).length || 1;
    targetKm = r05(Math.max(targetKm * 0.3, targetKm * (1 - awayDays.length / runDays)));
  }

  // race week: short sharp stuff early, the race on race day
  if (w === 0) {
    for (const d of days) {
      if (out.has(d)) continue;
      if (d === raceDate) out.set(d, session("race", MARATHON / 1000, paces, { name: raceName }));
      else if (d > raceDate) out.set(d, session("rest", 0, paces));
      else if (d === addDays(raceDate, -1)) out.set(d, session("easy", 4, paces, { strides: true }));
      else if (d === addDays(raceDate, -2)) out.set(d, session("rest", 0, paces));
    }
  }

  // the long run
  let longD = days.find((d) => dow(d) === prefs.longDay && !out.has(d)), movedLong = false;
  if (!longD && w > 0) {
    // the long-run day is blocked: the nearest free day (a weekend day first), never a hard day
    const home = days.find((d) => dow(d) === prefs.longDay);
    const nextToHard = (d) => [-1, 1].some((k) => prefs.qualityDays.includes(dow(addDays(d, k))) && !out.has(addDays(d, k)));
    longD = days.filter((d) => !out.has(d) && !prefs.qualityDays.includes(dow(d)) && !(today && d < today))
      .sort((a, b) => nextToHard(a) - nextToHard(b) || ([0, 6].includes(dow(b)) - [0, 6].includes(dow(a))) || Math.abs(at(a) - at(home)) - Math.abs(at(b) - at(home)))[0];
    movedLong = !!longD;
  }
  let longKm = 0;
  if (longD && w > 0) {
    const share = { base: 0.27, build: 0.29, specific: 0.3, taper: 0.28 }[phase];
    const cap = { base: 26, build: 32, specific: 35, taper: w === 2 ? 26 : 19 }[phase];
    longKm = Math.min(targetKm * share + (phase === "specific" ? 4 : 2), cap);
    // keep the long run the runner already has (90 % of the longest of the last 30 days), grow it ≤ 2.5 km a week
    const floor = Math.min(cap, (prevLong ?? (longest30 ?? 0) * 0.9) * (cut ? 0.8 : 1));
    if (phase !== "taper") longKm = Math.max(longKm, floor);
    if (i === 0 && longest30) longKm = Math.min(longKm, longest30 * 1.1);
    if (prevLong) longKm = Math.min(longKm, prevLong + 2.5);
    if (awayDays.length) longKm = Math.min(longKm, Math.max(12, targetKm * 0.5)); // a short week keeps a shorter long run
    longKm = r05(Math.max(longKm, 10));
    const mpKm = phase === "specific" && w % 2 === 0 && w > 2 ? r05(clamp(longKm * 0.4, 6, 16)) : 0;
    out.set(longD, session("long", longKm, paces, { mpKm }));
  }

  // hard days
  const okHard = (d) => !out.has(d) && (!raceDate || d < addDays(raceDate, -2)) && !(today && d < today);
  // never a hard session the day before or after a long run that had to move
  const qDays = days.filter((d) => prefs.qualityDays.includes(dow(d)) && okHard(d) && !(movedLong && Math.abs(at(d) - at(longD)) <= DAY));
  if (awayDays.length && qDays.length < prefs.qualityDays.length) {
    const near = (d, e) => !!e && Math.abs(at(d) - at(e)) <= DAY;
    for (const d of days) if (qDays.length < prefs.qualityDays.length && okHard(d) && !qDays.includes(d) && !near(d, longD) && !qDays.some((q) => near(d, q))) qDays.push(d);
    qDays.sort();
  }
  const hard = [];
  if (phase === "base") hard.push(["threshold", { tKm: clamp(targetKm * 0.08, 4, 8) }]);
  if (phase === "build") hard.push(["intervals", { n: clamp(Math.round(targetKm * 0.07), 4, 8), distM: 1000 }], ["threshold", { tKm: clamp(targetKm * 0.1, 5, 10) }]);
  if (phase === "specific") hard.push(["threshold", { tKm: clamp(targetKm * 0.1, 6, 10) }], ["marathon", { mKm: clamp(targetKm * 0.15, 8, 16) }]);
  if (phase === "taper") hard.push(w === 0 ? ["marathon", { mKm: 5 }] : ["intervals", { n: w === 2 ? 5 : 4, distM: 1000 }], ...(w > 0 ? [["marathon", { mKm: w === 2 ? 10 : 6 }]] : []));
  let hardKm = 0;
  qDays.forEach((d, k) => {
    const h = hard[k];
    if (!h) return;
    const [type, x] = h;
    const km = type === "threshold" ? x.tKm + 5 : type === "intervals" ? (x.n * (x.distM ?? 1000)) / 1000 + 5 + (x.n * 0.4) : x.mKm + 4;
    out.set(d, session(type, km, paces, x));
    hardKm += km;
  });

  // easy runs share what is left (base phase: strides on the first one)
  const easyDays = days.filter((d) => !out.has(d));
  const left = Math.max(0, targetKm - pastKm - longKm - hardKm);
  const each = easyDays.length ? clamp(left / easyDays.length, w === 0 ? 4 : 5, w === 0 ? 8 : 18) : 0;
  easyDays.forEach((d, k) => out.set(d, session("easy", r05(each), paces, { strides: (phase === "base" || phase === "build") && k === 0 })));

  // strength (gym): on easy or rest days, never the day before a hard session, the long run or the race; less in the taper
  const nGym = w === 0 ? 0 : w <= 2 ? Math.min(1, prefs.strength) : prefs.strength;
  if (nGym) {
    const hardAt = (d) => ["threshold", "intervals", "marathon", "long", "race"].includes(out.get(d)?.type);
    const cands = days.filter((d) => !(today && d < today) && !out.get(d)?.away && ["easy", "rest"].includes(out.get(d)?.type) && !hardAt(addDays(d, 1)))
      .sort((a, b) => (out.get(a).type === "easy" ? 0 : 1) - (out.get(b).type === "easy" ? 0 : 1) || a.localeCompare(b));
    // then a hard-session day, after the run ("hard days hard, easy days easy"), never before the long run or the race
    cands.push(...days.filter((d) => !(today && d < today) && ["threshold", "intervals"].includes(out.get(d)?.type) && !["long", "race"].includes(out.get(addDays(d, 1))?.type)));
    const picked = [];
    for (const d of cands) if (picked.length < nGym && !picked.some((x) => Math.abs(at(x) - at(d)) <= DAY)) picked.push(d);
    picked.sort().forEach((d, k) => out.set(d, { ...out.get(d), gym: { min: w <= 2 ? 20 : 30, kind: k % 2 ? "B" : "A", ...(hardAt(d) ? { after: true } : {}) } }));
  }

  return { start, w, phase, targetKm, cut: !!cut, longKm, ...(awayDays.length ? { away: awayDays.length } : {}), days: days.map((d) => ({ date: d, ...out.get(d) })) };
}

/**
 * Builds the whole plan from today to race day.
 * state: athleteState() of server/coach-lab.mjs (fitness.paces, volume.weeklyKm, volume.longest30Km, goal);
 * profile: { race: { name, date }, goal, daysPerWeek }; prefs: cleanPrefs(); today: YYYY-MM-DD.
 */
export function buildPlan({ state, profile, prefs, today, startKm: forcedStart, activities }) {
  const done = doneByDate(activities);
  const raceDate = profile?.race?.date;
  if (!raceDate || raceDate <= today) return null;
  const paces = state?.fitness?.paces;
  if (!paces) return null;
  const first = monday(today), last = monday(raceDate);
  const n = Math.round((at(last) - at(first)) / (7 * DAY)) + 1;
  const wk = state.volume?.weeklyKm ?? [];
  const last3 = wk.slice(-3);
  const startKm = forcedStart ?? (last3.length ? last3.reduce((a, b) => a + b, 0) / last3.length : 30);
  const goalS = state.goal?.time ? hmsToS(state.goal.time) : null;
  const curve = volumeCurve(startKm, n, peakKm(goalS, prefs.maxKm));
  const weeks = [];
  let prevLong = null;
  for (let i = 0; i < n; i++) {
    const start = addDays(first, i * 7), w = n - 1 - i;
    const cut = i > 0 && w > 2 && curve[i] < curve[i - 1] * 0.9;
    const week = weekDays({ start, w, targetKm: curve[i], prevLong, longest30: state.volume?.longest30Km, paces, prefs, raceDate, raceName: profile.race.name, i, cut, today: i === 0 ? today : null, done });
    if (week.longKm && !cut && !week.away) prevLong = week.longKm; // a week cut short by a trip does not set the long run back
    weeks.push(week);
  }
  return {
    v: 2, race: profile.race, goal: state.goal ?? null, prefs, startKm: r1(startKm), peakKm: Math.max(...curve),
    vdot: state.fitness.vdot, paces, goalPaceS: goalS ? goalS / (MARATHON / 1000) : null, weeks,
  };
}
const hmsToS = (s) => { const m = /^(\d+):(\d\d):(\d\d)$/.exec(s ?? ""); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : null; };

/** km run per date (YYYY-MM-DD) from the lab's activities. */
function doneByDate(activities) {
  const m = new Map();
  for (const a of activities ?? []) m.set(a.date, (m.get(a.date) ?? 0) + a.distM / 1000);
  return m;
}

/**
 * The adaptive step, run after each sync: rebuild what is ahead from the fresh state, carry the past, apply today's
 * readiness, hold the volume after a short week, and say what changed and why.
 * prev: the stored plan (or null). Returns { plan, changes: [{ date, from, to, why }] }.
 */
export function adaptPlan({ prev, state, profile, prefs, activities, today, planned }) {
  const done = doneByDate(activities);
  const why = [];
  // volume: after a week done under 75 % of plan, start from what was done + 10 %
  let startKm;
  if (prev?.weeks?.length) {
    const lastWeek = prev.weeks.find((w) => w.start === addDays(monday(today), -7));
    const thisPlanned = prev.weeks.find((w) => w.start === monday(today));
    if (lastWeek) {
      const ran = lastWeek.days.reduce((a, d) => a + (done.get(d.date) ?? 0), 0);
      if (ran < lastWeek.targetKm * 0.75) { startKm = Math.max(20, ran * 1.1); why.push({ code: "short-week", ran: r1(ran), planned: lastWeek.targetKm }); }
      else startKm = thisPlanned?.targetKm ?? lastWeek.targetKm;
    } else if (thisPlanned) startKm = thisPlanned.targetKm;
  }
  const plan = buildPlan({ state, profile, prefs, today, startKm, activities });
  if (!plan) return { plan: null, changes: [] };
  if (prev?.vdot && Math.abs(prev.vdot - plan.vdot) >= 0.5) why.push({ code: "fitness", from: prev.vdot, to: plan.vdot });

  // mark what was done
  for (const w of plan.weeks) for (const d of w.days) if (d.date < today || done.has(d.date)) d.doneKm = done.has(d.date) ? r1(done.get(d.date)) : 0;

  // a day already run (or gone) keeps the session it had then (`planned`, the snapshot sessions.mjs keeps), so the plan,
  // the score and the coach's note all speak of the same session: a run that lands after the morning's adjustment must
  // not bring back the session the adjustment replaced
  if (planned) {
    const oldDays = new Map((prev?.weeks ?? []).flatMap((w) => w.days).map((d) => [d.date, d]));
    for (const w of plan.weeks) w.days = w.days.map((d) => {
      const s = planned[d.date];
      if (!s || !(d.date < today || d.doneKm > 0)) return d;
      const { paces, ...sess } = s, o = oldDays.get(d.date);
      const base = o && o.type === s.type ? o : { date: d.date, ...(d.past ? { past: true } : {}), ...(d.gym ? { gym: d.gym } : {}) };
      const out = { ...base, ...sess, date: d.date, doneKm: d.doneKm };
      if (!s.adapted) { delete out.adapted; delete out.orig; }
      if (!s.pace) delete out.pace;
      return out;
    });
  }

  // missed hard sessions are not made up: just say so
  const thisWeek = plan.weeks[0];
  for (const d of thisWeek.days) if (d.date < today && ["threshold", "intervals", "marathon", "long"].includes(d.type) && !(d.doneKm > 0)) why.push({ code: "missed", date: d.date, type: d.type });

  // readiness: protect the next 2 days, but not overnight. Today's session was announced last night and he got ready
  // for it: one bad morning changes only tomorrow (and today gets a note to go by feel); two bad mornings in a row
  // change today too. His own 10-second check below still changes today at once: that is his call, not a reading.
  // recovery: HRV, sleep, resting HR, Body Battery and stress together (coach-models.mjs recovery())
  const r = state.readiness ?? {}, hrv = r.hrv?.status, tsb = state.load?.tsb, rec = r.recovery?.status, y = r.yesterday ?? {};
  const soon = plan.weeks.flatMap((w) => w.days).filter((d) => d.date >= today && d.date <= addDays(today, 1));
  const hardSoon = soon.filter((d) => ["threshold", "intervals", "marathon"].includes(d.type) && !(d.doneKm > 0));
  const badY = y.hrvRed || y.rhrUp || y.recovery === "red", soSoY = badY || y.recovery === "amber";
  const held = [];
  const may = (d, streak) => { if (d.date !== today || streak) return true; d.caution = true; held.push(d); return false; };
  // the session as it was before an adjustment: if he runs it anyway, it is scored as that one (sessions.mjs)
  const keep = (d) => { if (!d.orig) d.orig = structuredClone({ type: d.type, title: d.title, km: d.km, pace: d.pace ?? null, steps: d.steps ?? [] }); };
  if ((hrv === "red" || r.rhrUp || rec === "red") && hardSoon.length) {
    const code = hrv === "red" ? "hrv-red" : r.rhrUp ? "rhr-up" : "recovery-red";
    let n = 0;
    for (const d of hardSoon) if (may(d, badY)) { keep(d); Object.assign(d, session("easy", r05(d.km * 0.7), plan.paces), { date: d.date, adapted: code }); n++; }
    if (n) why.push({ code, ...(code === "recovery-red" ? { score: r.recovery.score } : {}) });
  } else if (tsb != null && tsb < -30 && hardSoon.length) {
    const d = hardSoon[0];
    keep(d);
    Object.assign(d, session("easy", r05(d.km * 0.75), plan.paces), { date: d.date, adapted: "fatigue" });
    why.push({ code: "fatigue", tsb });
  } else if (hrv === "amber" || rec === "amber") {
    const code = hrv === "amber" ? "hrv-amber" : "recovery-amber";
    for (const d of hardSoon) {
      const rep = d.steps?.find((s) => s.kind === "reps");
      if (rep && rep.n > 3 && may(d, soSoY)) { keep(d); const cut = Math.ceil(rep.n / 3); rep.n -= cut; d.km = r1(d.km - (cut * rep.distM) / 1000); d.adapted = code; }
    }
    if (hardSoon.some((d) => d.adapted)) why.push({ code, ...(code === "recovery-amber" ? { score: r.recovery.score } : {}) });
  }
  if (held.length) why.push({ code: "held", score: r.recovery?.score ?? null });

  // his 10-second check before today's run (Telegram): pain → no run; heavy legs and more → easy; one bad answer → fewer reps
  const v = r.check?.verdict, td = plan.weeks.flatMap((w) => w.days).find((d) => d.date === today);
  if (v && v.level !== "go" && td && td.type !== "rest" && td.type !== "race" && !(td.doneKm > 0)) {
    const hard = ["threshold", "intervals", "marathon"].includes(td.type);
    if (hard || td.type === "long") keep(td);
    if (v.level === "stop") { Object.assign(td, session("rest", 0, plan.paces), { date: td.date, adapted: "check-pain" }); delete td.pace; delete td.gym; }
    else if (v.level === "easy" && hard) Object.assign(td, session("easy", r05(td.km * 0.8), plan.paces), { date: td.date, adapted: "check-easy" });
    else if (v.level === "easy" && td.type === "long") Object.assign(td, session("long", r05(td.km * 0.8), plan.paces), { date: td.date, adapted: "check-easy" });
    else if (hard) {
      const rep = td.steps?.find((s) => s.kind === "reps");
      if (rep && rep.n > 2) { const cut = Math.ceil(rep.n / 3); rep.n -= cut; td.km = r1(td.km - (cut * rep.distM) / 1000); td.adapted = "check-trim"; }
    }
    if (td.adapted?.startsWith("check-")) why.push({ code: td.adapted, why: v.why });
    if (!td.adapted) delete td.orig;
  }

  // what changed in the next 14 days vs the stored plan
  const changes = [];
  if (prev?.weeks) {
    const old = new Map(prev.weeks.flatMap((w) => w.days).map((d) => [d.date, d]));
    for (const d of plan.weeks.flatMap((w) => w.days)) {
      if (d.date < today || d.date > addDays(today, 13)) continue;
      const o = old.get(d.date);
      if (o && (o.type !== d.type || Math.abs((o.km ?? 0) - (d.km ?? 0)) >= 1 || (o.pace?.[0] ?? 0) !== (d.pace?.[0] ?? 0)))
        changes.push({ date: d.date, from: { type: o.type, km: o.km, pace: o.pace ?? null }, to: { type: d.type, km: d.km, pace: d.pace ?? null }, why: d.adapted ?? null });
    }
  }
  plan.updated = { at: today, reasons: why };
  return { plan, changes };
}

/** Today's session and the rest of this week, for the dashboard and the morning message. */
export function todayView(plan, today) {
  if (!plan) return null;
  const all = plan.weeks.flatMap((w) => w.days.map((d) => ({ ...d, phase: w.phase, weekStart: w.start })));
  const t = all.find((d) => d.date === today) ?? null;
  const week = plan.weeks.find((w) => w.start === monday(today)) ?? plan.weeks[0];
  const planned = week.days.reduce((a, d) => a + (d.km ?? 0), 0), ran = week.days.reduce((a, d) => a + (d.doneKm ?? 0), 0);
  return { today: t, tomorrow: all.find((d) => d.date === addDays(today, 1)) ?? null, week: { ...week, plannedKm: r1(planned), doneKm: r1(ran) }, weeksToRace: plan.weeks.length - 1 - plan.weeks.indexOf(week) };
}

export { monday, addDays };
