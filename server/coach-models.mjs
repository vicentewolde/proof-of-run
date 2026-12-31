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

// ---------- Fitness from every run (pace + heart rate) ----------
// Swain & Leutholtz (1997): %HRR ≈ %VO2 reserve, so a steady run at heart-rate reserve f and oxygen cost VO2(v)
// implies VO2max ≈ 3.5 + (VO2(v) − 3.5) / f. One run is noisy (heat, hills, drift); the recency-weighted median of
// many is a stable fitness index. It is then calibrated to the runner's own races (index → race VDOT), the way
// watch-based predictors anchor to a known result.
const UPHILL_M = 6; // 1 m climbed ≈ 6 m flat for a whole run (climb cost minus part of the descent back)

/** Effective VO2max of one steady run, or null when the run says little (too short, too easy, too hard, no HR). */
export function hrVo2max({ distM, timeS, avgHr, elevGain = 0, gapMs = null }, hrRest, hrMax) {
  if (!(distM > 0 && timeS >= 1200 && avgHr > 0 && hrRest > 0 && hrMax > hrRest)) return null;
  const f = (avgHr - hrRest) / (hrMax - hrRest);
  if (f < 0.55 || f > 0.92) return null; // very easy runs inflate it, near-max ones are not steady state
  // Garmin's grade-adjusted speed when it has it (per-second terrain), else 1 m climbed ≈ 6 m flat
  const v = gapMs > 0 ? gapMs * 60 : (distM + UPHILL_M * (elevGain || 0)) / (timeS / 60);
  return 3.5 + (vo2At(v) - 3.5) / f;
}

/** Max HR from watch data: the third highest reading (a single 210 is usually an optical spike). */
export function hrMaxFrom(maxes) {
  const s = maxes.filter((x) => x > 120 && x < 230).sort((a, b) => b - a);
  return s.length >= 5 ? s[2] : s[0] ?? null;
}

/**
 * Fitness index: the weighted `q` quantile (and spread) of run estimates [{date, e}] in the `days` before `day`.
 * q = 0.8 and a flat 6-week window were picked by back-testing against the runner's own races (the better days show
 * what he can do; easy, hot or tired days only pull a median down). `hl` adds recency weighting when wanted.
 */
export function fitnessIndex(est, day, { days = 42, hl = Infinity, min = 4, q: qv = 0.8 } = {}) {
  const t = Date.parse(day);
  const xs = est.filter((x) => Date.parse(x.date) <= t && Date.parse(x.date) > t - days * 864e5)
    .map((x) => ({ e: x.e, w: Math.pow(0.5, (t - Date.parse(x.date)) / 864e5 / hl) })).sort((a, b) => a.e - b.e);
  if (xs.length < min) return null;
  const W = xs.reduce((a, x) => a + x.w, 0);
  const q = (p) => { let c = 0; for (const x of xs) { c += x.w; if (c >= p * W) return x.e; } return xs.at(-1).e; };
  return { value: q(qv), q25: q(0.25), q75: q(0.75), n: xs.length };
}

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
/**
 * The training block before a race (default the 16 weeks before it): mean and peak weekly km, runs, long runs (≥ 28 km),
 * the longest run, and minutes in heart-rate zones 4–5. Weekly km oldest → newest.
 */
export function trainingBlock(runs, raceDate, weeks = 16) {
  const t = Date.parse(raceDate), D = 864e5;
  const blk = runs.filter((r) => { const d = t - Date.parse(r.date); return d > 0 && d <= weeks * 7 * D; });
  const weekly = Array.from({ length: weeks }, (_, i) => blk.filter((r) => { const d = (t - Date.parse(r.date)) / D; return d > (weeks - 1 - i) * 7 && d <= (weeks - i) * 7; })
    .reduce((a, r) => a + r.distM / 1000, 0));
  return {
    meanKm: Math.round((weekly.reduce((a, x) => a + x, 0) / weeks) * 10) / 10, peakKm: Math.round(Math.max(0, ...weekly)),
    runs: blk.length, longRuns: blk.filter((r) => r.distM >= 28000).length,
    longestKm: Math.round(Math.max(0, ...blk.map((r) => r.distM / 1000)) * 10) / 10,
    hardMin: Math.round(blk.reduce((a, r) => a + ((r.zones?.[3] ?? 0) + (r.zones?.[4] ?? 0)), 0) / 60),
    weekly: weekly.map((x) => Math.round(x)),
  };
}

/**
 * His marathon fade as a function of preparation: points [{k, meanKm}] (k = Riegel exponent from his half-marathon
 * equivalent on race day to the marathon he ran). Least squares k = a + b·km, with b kept in [−0.004, 0] (more volume
 * never makes the fade worse) and a prior b = −0.002 when the points cannot tell (one marathon, or volumes too close).
 * Returns kAt(km), clamped to 1.03–1.20 and to ±15 km of the volumes he has actually raced on.
 */
export function fadeModel(points) {
  const ps = points.filter((p) => p.k > 0 && p.meanKm > 0);
  if (!ps.length) return null;
  const mk = ps.reduce((a, p) => a + p.meanKm, 0) / ps.length, kk = ps.reduce((a, p) => a + p.k, 0) / ps.length;
  const sxx = ps.reduce((a, p) => a + (p.meanKm - mk) ** 2, 0), sxy = ps.reduce((a, p) => a + (p.meanKm - mk) * (p.k - kk), 0);
  const fitted = ps.length >= 2 && sxx / ps.length >= 25; // spread of at least ±5 km
  const b = fitted ? Math.min(0, Math.max(-0.004, sxy / sxx)) : -0.002;
  const lo = Math.min(...ps.map((p) => p.meanKm)) - 15, hi = Math.max(...ps.map((p) => p.meanKm)) + 15;
  const kAt = (km) => Math.round(Math.min(1.2, Math.max(1.03, kk + b * (Math.min(hi, Math.max(lo, km)) - mk))) * 1000) / 1000;
  return { k: Math.round(kk * 1000) / 1000, slope: Math.round(b * 100000) / 100000, fitted, kAt, n: ps.length, range: [Math.round(lo), Math.round(hi)] };
}

/**
 * His marathon exponent: for each marathon he raced, the best shorter race (≥ 10 km) of the 12 months before it gives
 * k = ln(T_mar / T_short) / ln(D_mar / D_short). Median, clamped to 1.03–1.20; null without a marathon.
 */
export function personalExponent(races) {
  const ks = races.filter((m) => m.distM >= MARATHON - 500).map((m) => {
    const t = Date.parse(m.date);
    const s = races.filter((r) => r.distM >= 10000 && r.distM < MARATHON - 1000 && Date.parse(r.date) < t && Date.parse(r.date) > t - 365 * 864e5)
      .sort((a, b) => vdot(b.distM, b.timeS) - vdot(a.distM, a.timeS))[0];
    return s ? Math.log(m.timeS / s.timeS) / Math.log(m.distM / s.distM) : null;
  }).filter((k) => k > 0).sort((a, b) => a - b);
  if (!ks.length) return null;
  const k = ks.length % 2 ? ks[(ks.length - 1) / 2] : (ks[ks.length / 2 - 1] + ks[ks.length / 2]) / 2;
  return Math.round(Math.min(1.2, Math.max(1.03, k)) * 1000) / 1000;
}

export function marathonEnsemble({ best, vdotNow, kPersonal, cs, weeklyKm, trainingPaceS } = {}) {
  const est = [];
  const k = kPersonal ?? 1.07;
  if (best?.distM && best?.timeS && best.distM < MARATHON) {
    est.push({ model: kPersonal ? "riegel-personal" : "riegel-1.07", k, s: riegel(best.timeS, best.distM, MARATHON, k) });
    if (!vdotNow) est.push({ model: "vdot", s: raceTime(vdot(best.distM, best.timeS), MARATHON) });
  }
  // fitness today (heart rate × pace of every recent run, calibrated to his races) replaces the race's own VDOT
  if (vdotNow > 0) est.push({ model: "vdot-now", s: raceTime(vdotNow, MARATHON) });
  // his own fade over the marathon: today's half-marathon equivalent stretched with the exponent his marathons showed
  if (vdotNow > 0 && kPersonal) est.push({ model: "vdot-now-personal", k, s: riegel(raceTime(vdotNow, 21097.5), 21097.5, MARATHON, k) });
  if (cs > 0) est.push({ model: "critical-speed-0.85", s: MARATHON / (0.85 * cs) });
  // Tanda is fitted on typical amateurs; once his own marathons give an exponent, they speak for his endurance
  const tp = kPersonal ? null : tandaPace(weeklyKm, trainingPaceS);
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

/**
 * Today's recovery from the watch's wellness days ({ "YYYY-MM-DD": { hrv, rhr, sleepS, sleepScore, bb, stress } }),
 * like Garmin's Training Readiness but from the signals the Personal API gives, each against his own 30-day normal:
 *   HRV (30)        last night's 7-day trend vs his 60-day baseline (hrvReadiness); only when measured in the last 2 nights
 *   sleep (20)      last night: ≥ 7.5 h → 100, 4.5 h → 0; averaged with Garmin's sleep score when there is one
 *   resting HR (20) today vs his 30-day mean: ≤ mean → 100, +8 bpm → 0
 *   Body Battery(20) this morning's charge vs his 30-day mean (−3 points per unit below), capped by the charge itself
 *   stress (10)     yesterday's average vs his 30-day mean (−4 per point above)
 * A part without data is left out and the weights renormalised; fewer than 2 parts → status "unknown".
 * Status: ≥ 70 green, ≥ 50 amber, else red. Sleep and HRV need the watch worn at night.
 */
export function recovery(wellness, today) {
  const W = wellness ?? {}, clamp = (x) => Math.max(0, Math.min(100, Math.round(x)));
  const add = (d, k) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + k); return t.toISOString().slice(0, 10); };
  const yesterday = add(today, -1);
  const past = Object.keys(W).filter((d) => d < today && d >= add(today, -30));
  const mean = (k, upTo = today) => { const xs = past.filter((d) => d < upTo).map((d) => W[d][k]).filter((x) => x != null); return xs.length >= 7 ? xs.reduce((a, b) => a + b, 0) / xs.length : null; };
  const parts = [], r1 = (x) => Math.round(x * 10) / 10;
  // HRV: only measured nights of the last 60 days, and only if one of the last 2 nights has it
  const hrvDays = Object.keys(W).filter((d) => d <= today && d >= add(today, -60) && W[d].hrv > 0).sort();
  const lastHrv = hrvDays.at(-1);
  if (lastHrv && lastHrv >= yesterday) {
    const h = hrvReadiness(hrvDays.map((d) => W[d].hrv));
    if (h.status !== "unknown") {
      const z = (h.week - h.baseline) / Math.max(1e-6, h.high - h.baseline); // 0 = baseline, −1 = lower bound of normal
      parts.push({ key: "hrv", w: 30, score: clamp(z >= 0 ? 100 : 100 + z * 30), value: W[lastHrv].hrv, base: Math.round(Math.exp(h.baseline)), status: h.status });
    }
  }
  const t = W[today] ?? {};
  // a night without the watch (it bothers some runners): no sleep and no HRV. Garmin then takes the resting HR from the
  // day (higher) and Body Battery never recharges, so both would read as a bad night that did not happen: leave them out
  const noWatch = !(t.sleepS > 0) && !(t.hrv > 0) && (t.rhr > 0 || t.bb > 0);
  if (t.sleepS > 0) {
    let s = clamp(((t.sleepS / 3600 - 4.5) / 3) * 100);
    if (t.sleepScore > 0) s = Math.round((s + t.sleepScore) / 2);
    parts.push({ key: "sleep", w: 20, score: s, value: Math.round(t.sleepS / 60), sleepScore: t.sleepScore ?? null });
  }
  const rhrM = mean("rhr");
  if (!noWatch && t.rhr > 0 && rhrM) parts.push({ key: "rhr", w: 20, score: clamp(100 - Math.max(0, t.rhr - rhrM) * 12.5), value: t.rhr, base: r1(rhrM), delta: r1(t.rhr - rhrM) });
  const bbM = mean("bb");
  if (!noWatch && t.bb > 0 && bbM) parts.push({ key: "bb", w: 20, score: Math.min(clamp(100 - Math.max(0, bbM - t.bb) * 3), clamp(t.bb * 1.25)), value: t.bb, base: Math.round(bbM) });
  const stM = mean("stress", yesterday), st = W[yesterday]?.stress;
  if (st != null && stM != null) parts.push({ key: "stress", w: 10, score: clamp(100 - Math.max(0, st - stM) * 4), value: st, base: Math.round(stM) });
  const missing = ["hrv", "sleep"].filter((k) => !parts.some((p) => p.key === k));
  const nw = noWatch ? { noWatch: true } : {};
  if (parts.length < 2) return { status: "unknown", score: null, parts, missing, ...nw };
  const wsum = parts.reduce((a, p) => a + p.w, 0), score = Math.round(parts.reduce((a, p) => a + p.score * p.w, 0) / wsum);
  return { status: score >= 70 ? "green" : score >= 50 ? "amber" : "red", score, parts, missing, ...nw };
}

/**
 * How hard a run was by the watch, on his 1–10 effort scale: the heart-rate zones (time-weighted, Z1 2 … Z5 9, with a
 * floor for long stretches in Z4/Z5, as reps feel harder than their average) blended with Garmin's aerobic training
 * effect (TE 0–5, already personal), +0.5 past 70 min and +1 past 100 min. zones: seconds in Z1…Z5. null without data.
 */
export function expectedRpe({ zones, minutes = 0, te = null } = {}) {
  const z = Array.isArray(zones) ? zones.map((s) => Number(s) || 0) : [], tot = z.reduce((a, b) => a + b, 0);
  const parts = [];
  if (tot >= 300) {
    const avg = [2, 3, 5, 7, 9].reduce((a, w, i) => a + w * (z[i] ?? 0), 0) / tot;
    const floor = z[4] >= 600 ? 8 : z[4] >= 300 || z[3] >= 1200 ? 7 : z[3] >= 600 ? 6 : 0;
    parts.push(Math.max(avg, floor) + (minutes > 100 ? 1 : minutes > 70 ? 0.5 : 0));
  }
  if (te != null && Number.isFinite(te)) parts.push(1 + 1.6 * (Math.max(0.5, te) - 0.5));
  if (!parts.length) return null;
  return Math.round(Math.min(10, Math.max(1, parts.reduce((a, b) => a + b, 0) / parts.length)) * 10) / 10;
}

/**
 * His effort answers next to the watch's: rows [{ date, km, rpe, expected, feel }] → { n, gap (mean rpe − expected), rpe, expected (means),
 * close (|gap| ≤ 1.5), verdict low|high|ok, runs (newest first, with gap) }, or null without rows.
 */
export function rpeCheck(rows) {
  const xs = (rows ?? []).filter((r) => r.rpe != null && r.expected != null).map((r) => ({ ...r, gap: Math.round((r.rpe - r.expected) * 10) / 10 }));
  if (!xs.length) return null;
  const gap = Math.round((xs.reduce((a, r) => a + r.gap, 0) / xs.length) * 10) / 10;
  const mean = (k) => Math.round((xs.reduce((a, r) => a + r[k], 0) / xs.length) * 10) / 10;
  return { n: xs.length, gap, rpe: mean("rpe"), expected: mean("expected"), close: xs.filter((r) => Math.abs(r.gap) <= 1.5).length,
    verdict: gap <= -1.5 ? "low" : gap >= 1.5 ? "high" : "ok", runs: xs.sort((a, b) => b.date.localeCompare(a.date)) };
}

// ---------- the rest of what he does on the watch: gym, bike, swim, walks ----------
/** Garmin's activity type → our kind, or null for runs (those are counted apart). */
export function otherKind(typeKey) {
  const t = String(typeKey ?? "").toLowerCase();
  if (!t || /running/.test(t)) return null;
  if (/strength|hiit|crossfit|weight|bouldering|climb/.test(t)) return "strength";
  if (/cycl|bik|spin/.test(t)) return "bike";
  if (/swim/.test(t)) return "swim";
  if (/hik|mountaineer/.test(t)) return "hike";
  if (/walk/.test(t)) return "walk";
  if (/yoga|pilates|breath|mobility|stretch/.test(t)) return "mobility";
  return "other";
}
// load per minute when there is no heart rate, and the floor for the gym (heart rate misses most of what lifting does to the legs)
const OTHER_PER_MIN = { strength: 0.4, bike: 0.8, swim: 0.8, hike: 0.3, walk: 0.15, mobility: 0.1, other: 0.4 };
/** Training load of a non-running session, on the same scale as the runs' (Banister TRIMP, else minutes × a factor). */
export function otherLoad({ kind, durS, avgHr }, hrRest, hrMax, sex = "m") {
  const min = (durS ?? 0) / 60;
  if (!(min > 0)) return 0;
  const hr = trimp(min, avgHr, hrRest, hrMax, sex);
  const per = OTHER_PER_MIN[kind] ?? 0.4;
  return kind === "strength" ? Math.max(hr ?? 0, min * per) : hr ?? min * per;
}

// ---------- the 10-second check before a run: legs, mood, pain (and sleep, when the watch did not measure it) ----------
// each answer 1 (good) … 3 (bad); pain: 1 none, 2 a niggle, 3 it hurts
/** → { level: go | trim | easy | stop, why: [keys] } once legs, mood and pain are in; null before. */
export function checkVerdict(c) {
  if (!c || ![c.legs, c.mood, c.pain].every((x) => x >= 1 && x <= 3)) return null;
  const bad = ["legs", "mood", "sleep"].filter((k) => c[k] === 3);
  if (c.pain === 3) return { level: "stop", why: ["pain"] };
  if (c.pain === 2) return { level: "easy", why: ["pain", ...bad] };
  if (c.legs === 3 && bad.length >= 2) return { level: "easy", why: bad };
  if (bad.length) return { level: "trim", why: bad };
  return { level: "go", why: [] };
}
