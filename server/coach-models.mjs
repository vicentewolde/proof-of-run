// Coach models (#coach-v1): deterministic training science, computed here and only *explained* by the AI coach.
// Every function is pure (numbers in, numbers out) so the coach never invents a number and the tests pin each formula.
//
// Units: distance in metres, time in seconds, pace in seconds per km, speed in m/s, heart rate in bpm, dates "YYYY-MM-DD".
//
// Sources (formulas are not copyrightable; nothing here is copied from GPL code):
// - Daniels & Gilbert (1979) oxygen cost and %VO2max curves → VDOT and training paces.
// - Riegel (1981) T2 = T1·(D2/D1)^k; Vickers & Vertosick (2016) show k = 1.06 is too optimistic for amateur marathons.
// - Tanda (2011) marathon pace from 8-week mean weekly km and mean training pace.
// - Critical speed: distance = CS·t + D′ (Smyth & Muniz-Pumares 2020: amateur marathon pace ≈ 0.79–0.93 × CS).
// - Banister TRIMP; CTL/ATL as 42/7-day exponentially weighted load (the PMC), TSB = CTL − ATL.
// - Aerobic decoupling (Pa:HR): pace/HR efficiency of the first half vs the second half of a steady run.
// - HRV readiness: 7-day mean ln(RMSSD) vs a 60-day baseline ± 0.5 SD (Plews, Kiviniemi).
// - Long-run guard: a single run > 10 % longer than the longest of the last 30 days raises injury risk (Garmin-RUNSAFE).

const MARATHON = 42195;

// ---------- VDOT (Daniels & Gilbert) ----------
/** VO2 (ml/kg/min) needed to run at v metres per minute. */
const vo2At = (v) => -4.6 + 0.182258 * v + 0.000104 * v * v;
/** Fraction of VO2max sustainable for a race lasting t minutes. */
const fracAt = (t) => 0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t);

/** VDOT from a race (or an all-out effort): distance in m, time in s. */
export function vdot(distM, timeS) {
  if (!(distM > 0 && timeS > 0)) return null;
  const t = timeS / 60, v = distM / t;
  return vo2At(v) / fracAt(t);
}

/** Predicted race time (s) over distM for a runner with this VDOT (bisection on time). */
export function raceTime(vd, distM) {
  if (!(vd > 0 && distM > 0)) return null;
  let lo = distM / 10, hi = distM / 0.5; // between 10 m/s and 0.5 m/s
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (vdot(distM, mid) > vd) lo = mid; else hi = mid; // faster time → higher VDOT
  }
  return (lo + hi) / 2;
}

/** Pace (s/km) at which the runner uses this fraction of VO2max (inverse of the oxygen-cost quadratic). */
function paceAtFraction(vd, f) {
  const target = vd * f, a = 0.000104, b = 0.182258, c = -4.6 - target;
  const v = (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a); // m/min
  return 60000 / v;
}

/** Daniels training paces (s/km): easy range, marathon, threshold, interval, repetition. */
export function trainingPaces(vd) {
  if (!(vd > 0)) return null;
  const m = raceTime(vd, MARATHON) / (MARATHON / 1000);
  const i = paceAtFraction(vd, 0.975);
  return {
    easy: [paceAtFraction(vd, 0.74), paceAtFraction(vd, 0.62)], // [faster end, slower end]
    marathon: m,
    threshold: paceAtFraction(vd, 0.88),
    interval: i,
    repetition: i - 6 * 2.5, // Daniels: R ≈ 6 s per 400 m faster than I
  };
}

// ---------- Race predictions ----------
/** Riegel: time over d2 from a time t1 over d1. k = 1.06 classic; use ≥ 1.07 for amateur marathons. */
export const riegel = (t1, d1, d2, k = 1.06) => (t1 > 0 && d1 > 0 && d2 > 0 ? t1 * (d2 / d1) ** k : null);

/** Tanda (2011): marathon pace (s/km) from mean weekly km and mean training pace (s/km) over the last 8 weeks. */
export function tandaPace(weeklyKm, trainingPaceS) {
  if (!(weeklyKm > 0 && trainingPaceS > 0)) return null;
  return 17.1 + 140 * Math.exp(-0.0053 * weeklyKm) + 0.55 * trainingPaceS;
}

/**
 * Marathon prediction ensemble. Inputs are optional; each available model adds an estimate.
 * best: { distM, timeS } a recent race or all-out effort; cs: critical speed (m/s);
 * weeklyKm and trainingPaceS: 8-week means. Returns the estimates and their range (seconds).
 */
export function marathonEnsemble({ best, cs, weeklyKm, trainingPaceS } = {}) {
  const est = [];
  if (best?.distM && best?.timeS && best.distM < MARATHON) {
    est.push({ model: "riegel-1.07", s: riegel(best.timeS, best.distM, MARATHON, 1.07) });
    est.push({ model: "vdot", s: raceTime(vdot(best.distM, best.timeS), MARATHON) });
  }
  if (cs > 0) est.push({ model: "critical-speed-0.85", s: MARATHON / (0.85 * cs) });
  const tp = tandaPace(weeklyKm, trainingPaceS);
  if (tp) est.push({ model: "tanda", s: tp * (MARATHON / 1000) });
  if (!est.length) return null;
  const s = est.map((e) => e.s).sort((a, b) => a - b);
  return { estimates: est, low: s[0], high: s.at(-1), median: s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2 };
}

// ---------- Critical speed ----------
/** Least-squares fit of distance = CS·t + D′ over best efforts [{ distM, timeS }] of roughly 2–20 min. */
export function criticalSpeed(efforts) {
  const pts = (efforts ?? []).filter((e) => e.timeS >= 120 && e.timeS <= 1500 && e.distM > 0);
  if (pts.length < 2) return null;
  const n = pts.length, mt = pts.reduce((a, e) => a + e.timeS, 0) / n, md = pts.reduce((a, e) => a + e.distM, 0) / n;
  const sxx = pts.reduce((a, e) => a + (e.timeS - mt) ** 2, 0);
  if (sxx === 0) return null;
  const cs = pts.reduce((a, e) => a + (e.timeS - mt) * (e.distM - md), 0) / sxx;
  return { cs, dPrime: md - cs * mt };
}

// ---------- Load ----------
/** Banister TRIMP for one session. sex "m" | "f". */
export function trimp(minutes, hrAvg, hrRest, hrMax, sex = "m") {
  if (!(minutes > 0 && hrMax > hrRest && hrAvg > 0)) return null;
  const x = Math.min(Math.max((hrAvg - hrRest) / (hrMax - hrRest), 0), 1);
  return minutes * x * (sex === "f" ? 0.86 * Math.exp(1.67 * x) : 0.64 * Math.exp(1.92 * x));
}

/** Session RPE load (CR-10 × minutes): the fallback when there is no heart rate. */
export const srpe = (minutes, rpe) => (minutes > 0 && rpe >= 0 && rpe <= 10 ? minutes * rpe : null);

const addDays = (d, n) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/**
 * Performance management chart: CTL (fitness, 42 d), ATL (fatigue, 7 d), TSB (form = yesterday's CTL − ATL).
 * loads: [{ date, load }] (several per day are summed). Returns one row per day from the first load to `until`.
 */
export function pmc(loads, until) {
  if (!loads?.length) return [];
  const byDay = new Map();
  for (const { date, load } of loads) if (load > 0) byDay.set(date, (byDay.get(date) ?? 0) + load);
  const days = [...byDay.keys()].sort();
  const end = until ?? days.at(-1);
  const out = [];
  let ctl = 0, atl = 0;
  for (let d = days[0]; d <= end; d = addDays(d, 1)) {
    const l = byDay.get(d) ?? 0, tsb = ctl - atl;
    ctl += (l - ctl) / 42; atl += (l - atl) / 7;
    out.push({ date: d, load: l, ctl, atl, tsb });
  }
  return out;
}

// ---------- Durability and guards ----------
/**
 * Aerobic decoupling (%) of a steady run: samples [{ t, speed, hr }] in time order. Positive = HR drifted up
 * relative to pace in the second half; under 5 % is good aerobic durability.
 */
export function decoupling(samples) {
  const s = (samples ?? []).filter((x) => x.speed > 0 && x.hr > 0);
  if (s.length < 20) return null;
  const mid = s[0].t + (s.at(-1).t - s[0].t) / 2;
  const ef = (xs) => xs.reduce((a, x) => a + x.speed, 0) / xs.reduce((a, x) => a + x.hr, 0);
  const a = s.filter((x) => x.t < mid), b = s.filter((x) => x.t >= mid);
  if (!a.length || !b.length) return null;
  return ((ef(a) - ef(b)) / ef(a)) * 100;
}

/** Long-run guard: is a planned run within 10 % of the longest run of the last 30 days? */
export function longRunCheck(plannedKm, longestLast30Km) {
  if (!(plannedKm > 0)) return null;
  if (!(longestLast30Km > 0)) return { ok: plannedKm <= 10, limitKm: 10 };
  const limitKm = longestLast30Km * 1.1;
  return { ok: plannedKm <= limitKm + 1e-9, limitKm };
}

/**
 * HRV readiness from daily morning or overnight RMSSD (ms), oldest first: 7-day mean of ln(RMSSD) against the
 * 60-day baseline ± 0.5 SD. green = inside or above the band, amber = just below, red = well below.
 */
export function hrvReadiness(rmssd) {
  const ln = (rmssd ?? []).filter((x) => x > 0).map(Math.log);
  if (ln.length < 14) return { status: "unknown", reason: "need at least 14 days of HRV" };
  const base = ln.slice(-60), mean = base.reduce((a, b) => a + b, 0) / base.length;
  const sd = Math.sqrt(base.reduce((a, b) => a + (b - mean) ** 2, 0) / (base.length - 1));
  const week = ln.slice(-7), w = week.reduce((a, b) => a + b, 0) / week.length, swc = 0.5 * sd;
  const status = w >= mean - swc ? "green" : w >= mean - 2 * swc ? "amber" : "red";
  return { status, week: w, baseline: mean, low: mean - swc, high: mean + swc };
}
