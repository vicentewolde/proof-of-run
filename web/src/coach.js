// Coach v0: suggests a challenge from the runner's own Strava history. Pure functions, no DOM, no network, no
// LLM: everything is computed in the browser from activities the browser already read from Strava.
//
// How to call it from main.js (with the existing stravaFetch):
//
//   import { summarizeHistory, suggestChallenges, formatPace } from "./coach.js";
//   const nowSec = Math.floor(Date.now() / 1000);
//   const acts = await stravaFetch(`/athlete/activities?after=${nowSec - 56 * 86400}&per_page=100`);
//   const summary = summarizeHistory(acts, nowSec);
//   const { read, caution, beginner, options } = suggestChallenges(summary, lang); // lang: "es" | "en"
//   // options: [{ key: "comfortable"|"push"|"stretch", km, days, stakeUsdc, title, why }] (always three, in that
//   // order). Fill the "New challenge" form from the option the runner picks (km, days, stakeUsdc).
//
// Training rules (conservative on purpose): comfortable ≈ the recent weekly average, push ≈ +12 %, stretch ≈ +25 %
// but never above the best recent week + 20 %, and nothing above 1.5× the best recent week. Fewer than 3 runs in
// 8 weeks gets beginner goals.

const DAY = 86400;
const WEEKS = 8;
const RUN_TYPES = new Set(["Run", "TrailRun", "VirtualRun"]); // treadmill runs (trainer) count for fitness here
const STAKES = { comfortable: 5, push: 10, stretch: 25 };

const r1 = (x) => Math.round(x * 10) / 10;
const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs) => (xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : 0);

/** "5:07 /km" from seconds per km; "–" when unknown. */
export function formatPace(secPerKm) {
  if (!Number.isFinite(secPerKm) || secPerKm <= 0) return "–";
  let m = Math.floor(secPerKm / 60), s = Math.round(secPerKm - m * 60);
  if (s === 60) { m += 1; s = 0; }
  return `${m}:${String(s).padStart(2, "0")} /km`;
}

/**
 * Summary of the last 8 weeks of runs from Strava summary activities.
 * weeklyKm[7] is the most recent 7 days (ending at nowSec), weeklyKm[0] the oldest of the 8 weeks.
 */
export function summarizeHistory(activities, nowSec = Math.floor(Date.now() / 1000)) {
  const from = nowSec - WEEKS * 7 * DAY;
  const weeklyKm = Array(WEEKS).fill(0), weeklyRuns = Array(WEEKS).fill(0);
  const paces = [];
  let runCount = 0, longestRunKm = 0, lastRunSec = null;
  for (const a of Array.isArray(activities) ? activities : []) {
    if (!a || !RUN_TYPES.has(a.sport_type ?? a.type)) continue;
    const t = Math.floor(Date.parse(a.start_date) / 1000), km = (Number(a.distance) || 0) / 1000;
    if (!Number.isFinite(t) || t < from || t > nowSec || km <= 0) continue;
    const w = WEEKS - 1 - Math.min(WEEKS - 1, Math.floor((nowSec - t) / (7 * DAY)));
    weeklyKm[w] += km; weeklyRuns[w] += 1; runCount += 1;
    longestRunKm = Math.max(longestRunKm, km);
    if (lastRunSec === null || t > lastRunSec) lastRunSec = t;
    const mt = Number(a.moving_time) || 0;
    if (!a.manual && mt > 0 && km >= 1) {
      const p = mt / km;
      if (p >= 150 && p <= 1200) paces.push(p); // 2:30–20:00 /km: drop GPS glitches and walks logged as runs
    }
  }
  const last4 = weeklyKm.slice(-4);
  let streakWeeks = 0;
  for (let i = WEEKS - 1; i >= 0 && weeklyRuns[i] > 0; i--) streakWeeks++;
  return {
    weeklyKm: weeklyKm.map(r1),
    weeklyRuns,
    avgWeeklyKm4: r1(mean(last4)),
    medianWeeklyKm4: r1(median(last4)),
    bestWeekKm: r1(Math.max(...weeklyKm)),
    longestRunKm: r1(longestRunKm),
    runCount,
    runsPerWeek: r1(runCount / WEEKS),
    typicalPaceSecPerKm: paces.length ? Math.round(median(paces)) : null,
    activeWeeks: weeklyRuns.filter((n) => n > 0).length, // consistency: weeks (of 8) with at least one run
    streakWeeks, // consecutive weeks with a run, ending with the most recent week
    lastRunSec,
    daysSinceLastRun: lastRunSec === null ? null : Math.floor((nowSec - lastRunSec) / DAY),
  };
}

const T = {
  es: {
    readNone: "Casi no hay carreras en tus últimas 8 semanas: empecemos con metas de inicio.",
    readSteady: (n, km) => `Llevas ${n} semanas constantes con ~${km} km por semana.`,
    readMixed: (n, km) => `Corriste ${n} de las últimas 8 semanas, con ~${km} km por semana últimamente.`,
    cautionDrop: (now, before) => `Tus últimas 2 semanas bajaron bastante (~${now} km/semana frente a ~${before}). Vuelve de a poco.`,
    cautionJump: (last, usual) => `La última semana subiste mucho (${last} km frente a ~${usual} habituales). Ojo con sumar otro salto.`,
    cautionOutlier: (best, usual) => `Una semana de ${best} km está muy por encima de lo habitual (~${usual} km); las metas usan tu semana típica.`,
    cautionIdle: (d) => `Hace ${d} días que no corres: arranca suave.`,
    title: {
      comfortable: (km, d) => `Cómodo: ${km} km en ${d} días`,
      push: (km, d) => `Exigente: ${km} km en ${d} días`,
      stretch: (km, d) => `Al límite: ${km} km en ${d} días`,
    },
    why: {
      comfortable: "Igual a lo que vienes corriendo: una meta para no perder el ritmo.",
      push: "Un 10–15 % más que tu promedio, el aumento que se recomienda para progresar sin lesionarte.",
      stretch: "Cerca de un 25 % más, sin pasar tu mejor semana reciente por más de un 20 %. Solo si te sientes bien.",
    },
    whyBeginner: {
      comfortable: "Con poco historial, 5 km en una semana es un buen comienzo: dos o tres trotes cortos.",
      push: "Dos semanas para sumar 10 km: unas tres salidas suaves por semana.",
      stretch: "Una meta más ambiciosa para dos semanas. Mejor si ya corrías antes.",
    },
  },
  en: {
    readNone: "Hardly any runs in your last 8 weeks, so let's start with beginner goals.",
    readSteady: (n, km) => `You've been steady for ${n} weeks at ~${km} km a week.`,
    readMixed: (n, km) => `You ran in ${n} of the last 8 weeks, at ~${km} km a week lately.`,
    cautionDrop: (now, before) => `Your last 2 weeks dropped a lot (~${now} km a week vs ~${before}). Build back up gradually.`,
    cautionJump: (last, usual) => `Last week was a big jump (${last} km vs your usual ~${usual}). Careful stacking another one.`,
    cautionOutlier: (best, usual) => `One ${best} km week is far above your usual (~${usual} km); the goals use your typical week.`,
    cautionIdle: (d) => `You haven't run in ${d} days: start easy.`,
    title: {
      comfortable: (km, d) => `Comfortable: ${km} km in ${d} days`,
      push: (km, d) => `Push: ${km} km in ${d} days`,
      stretch: (km, d) => `Stretch: ${km} km in ${d} days`,
    },
    why: {
      comfortable: "About what you've been running: a goal to keep the habit.",
      push: "10–15% above your average, the usual safe step to improve without getting hurt.",
      stretch: "About 25% more, but never more than 20% above your best recent week. Only if you feel good.",
    },
    whyBeginner: {
      comfortable: "With little history, 5 km in a week is a good start: two or three short jogs.",
      push: "Two weeks to add up 10 km: about three easy outings a week.",
      stretch: "A bigger two-week goal. Best if you used to run before.",
    },
  },
};

/** Sensible round numbers: whole km under 30, steps of 5 above. `down` rounds down to a whole km (to stay under a cap). */
function roundKm(x, down = false) {
  const step = x < 30 || down ? 1 : 5, f = down ? Math.floor : Math.round;
  return f(x / step) * step;
}

/**
 * Three challenge options (comfortable, push, stretch) from summarizeHistory's output.
 * Returns { read, caution (string or null), beginner, options: [{ key, km, days, stakeUsdc, title, why }] }.
 */
export function suggestChallenges(summary, lang = "en") {
  const t = lang === "es" ? T.es : T.en;
  const keys = ["comfortable", "push", "stretch"];
  const opt = (key, km, days, why) => ({ key, km, days, stakeUsdc: STAKES[key], title: t.title[key](km, days), why });

  if (!summary || summary.runCount < 3) {
    const plan = { comfortable: [5, 7], push: [10, 14], stretch: [15, 14] };
    return { read: t.readNone, caution: null, beginner: true, options: keys.map((k) => opt(k, ...plan[k], t.whyBeginner[k])) };
  }

  const w = summary.weeklyKm;
  const last2 = mean(w.slice(-2)), prev = mean(w.slice(-6, -2));
  const best = summary.bestWeekKm, avg4 = summary.avgWeeklyKm4, med4 = summary.medianWeeklyKm4;
  const usual = median(w.filter((x) => x > 0));
  const cautions = [];

  // Base weekly volume: the 4-week average, but a single huge week must not drag it up.
  let base = Math.min(avg4, Math.max(med4, usual) * 1.25);
  const outlier = best > 2 * Math.max(usual, 1) && best >= 15;
  const dropped = prev >= 5 && last2 < 0.6 * prev;
  if (dropped) {
    base = Math.min(base, Math.max(last2, 0.5 * prev)); // rebuild from where they are, not from where they were
    cautions.push(t.cautionDrop(r1(last2), r1(prev)));
  }
  const before3 = mean(w.slice(-4, -1));
  if (!dropped && before3 >= 3 && w[WEEKS - 1] > 1.5 * before3) cautions.push(t.cautionJump(r1(w[WEEKS - 1]), r1(before3)));
  else if (outlier) cautions.push(t.cautionOutlier(r1(best), r1(usual)));
  if (summary.daysSinceLastRun !== null && summary.daysSinceLastRun >= 14) cautions.push(t.cautionIdle(summary.daysSinceLastRun));

  // Weekly targets, then caps: stretch ≤ best week + 20 %, everything ≤ 1.5× best week.
  const weekly = { comfortable: base, push: base * 1.12, stretch: Math.min(base * 1.25, best * 1.2) };
  const cap = best * 1.5;
  const days = base < 5 ? 14 : 7; // a small weekly volume reads better as a two-week goal
  const mult = days / 7;
  const km = {};
  let floor = 5;
  const limitOf = (k) => (k === "stretch" ? Math.min(cap, best * 1.2) : cap) * mult;
  for (const k of keys) {
    const limit = limitOf(k);
    let v = Math.max(5, roundKm(weekly[k] * mult));
    if (v > limit) v = Math.max(5, roundKm(limit, true));
    v = Math.max(v, floor); // keep comfortable ≤ push ≤ stretch after rounding
    km[k] = v; floor = v;
  }
  // Give push and stretch a real step up when rounding collapsed them, if the caps allow it.
  for (const [lo, hi] of [["comfortable", "push"], ["push", "stretch"]]) {
    const step = km[lo] < 30 ? 1 : 5;
    if (km[hi] === km[lo] && km[lo] + step <= Math.max(5, limitOf(hi))) km[hi] = km[lo] + step;
  }
  if (km.stretch < km.push) km.stretch = km.push;

  const read = summary.streakWeeks >= 3 ? t.readSteady(summary.streakWeeks, Math.round(avg4)) : t.readMixed(summary.activeWeeks, Math.round(base));
  return {
    read,
    caution: cautions.length ? cautions.join(" ") : null,
    beginner: false,
    options: keys.map((k) => opt(k, km[k], days, t.why[k])),
  };
}
