// Garmin FIT files (#coach-v1): the per-second record of each run, read with Garmin's own FIT SDK.
//
// What we keep per activity (small JSON, never the GPS track):
// - how he felt: the Forerunner's end-of-run questions (RPE 1–10, feel 0–100), training effect, power;
// - the workout: structured reps from the watch's active/rest laps, or reps found in the speed trace (fartlek, hill
//   repeats, tempo), each with distance, time, pace, heart rate, and the recoveries between;
// - endurance: aerobic decoupling of steady runs (pace per heartbeat, first half vs second), HR drift;
// - terrain: ascent, descent and a 60-point altitude profile;
// - weather lookup point: the start position rounded to 0.1° (≈ 11 km), used only for the hourly weather.

import { inflateRawSync } from "node:zlib";
import { Decoder, Stream } from "@garmin/fitsdk";

export const FIT_V = 2; // bump when the summary changes: older summaries are read again

/** The first file of a zip archive (Garmin sends the .fit zipped). Sizes come from the central directory. */
export function unzipFirst(zip) {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("not a zip");
  const cd = zip.readUInt32LE(eocd + 16);
  const method = zip.readUInt16LE(cd + 10), csize = zip.readUInt32LE(cd + 20), lho = zip.readUInt32LE(cd + 42);
  const start = lho + 30 + zip.readUInt16LE(lho + 26) + zip.readUInt16LE(lho + 28);
  const data = zip.subarray(start, start + csize);
  return method === 8 ? inflateRawSync(data) : data;
}

export function decodeFit(buf) {
  const dec = new Decoder(Stream.fromBuffer(buf));
  if (!dec.isFIT()) throw new Error("not a FIT file");
  const { messages, errors } = dec.read({ convertDateTimesToDates: true, convertTypesToStrings: true });
  if (errors.length && !messages.sessionMesgs?.length) throw new Error(`FIT: ${errors[0]?.message ?? "unreadable"}`);
  return messages;
}

const FEEL = [[0, "very weak"], [25, "weak"], [50, "normal"], [75, "strong"], [100, "very strong"]];
const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const r0 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x));
const semi = (x) => x * (180 / 2 ** 31);
const paceOf = (m, s) => (m > 0 ? s / (m / 1000) : null);

/** One rep or recovery from a slice of records. */
function seg(recs, i, j) {
  const a = recs[i], b = recs[j];
  const distM = (b.distance ?? 0) - (a.distance ?? 0), timeS = (b.t - a.t);
  const hrs = recs.slice(i, j + 1).map((r) => r.heartRate).filter(Boolean);
  return { distM: r0(distM), timeS: r0(timeS), paceS: r0(paceOf(distM, timeS)), avgHr: hrs.length ? r0(hrs.reduce((x, y) => x + y, 0) / hrs.length) : null, maxHr: hrs.length ? Math.max(...hrs) : null };
}

/**
 * Reps from the watch's laps when he ran a structured workout (laps marked active / rest): consecutive active laps
 * form one rep (e.g. 1000 m + 200 m), rest laps are the recoveries.
 */
function repsFromLaps(laps) {
  if (!laps.some((l) => l.intensity === "rest" || l.intensity === "recovery")) return null;
  const reps = [], rests = [];
  let cur = null;
  for (const l of laps) {
    const m = l.totalDistance ?? 0, s = l.totalTimerTime ?? 0;
    if (l.intensity === "active" || l.intensity === "interval") {
      cur ??= { distM: 0, timeS: 0, hrS: 0, maxHr: 0 };
      cur.distM += m; cur.timeS += s; cur.hrS += (l.avgHeartRate ?? 0) * s; cur.maxHr = Math.max(cur.maxHr, l.maxHeartRate ?? 0);
    } else {
      if (cur) { reps.push(cur); cur = null; }
      if (l.intensity === "rest" || l.intensity === "recovery") rests.push({ distM: r0(m), timeS: r0(s) });
    }
  }
  if (cur) reps.push(cur);
  const out = reps.filter((x) => x.timeS >= 20).map((x) => ({ distM: r0(x.distM), timeS: r0(x.timeS), paceS: r0(paceOf(x.distM, x.timeS)), avgHr: x.timeS ? r0(x.hrS / x.timeS) : null, maxHr: x.maxHr || null }));
  return out.length >= 2 ? { source: "laps", reps: out, rests } : null;
}

/**
 * Reps found in the speed trace (30 s rolling speed): stretches ≥ 40 s at least 8 % faster than the run's median
 * moving speed, joined across dips < 15 s; kept when ≥ 10 % quicker than the moving pace, quicker than `slowestRepS`
 * (his marathon pace: anything slower is not a workout rep), and the heart rate rose with them. 3+ stretches = intervals/fartlek; one long stretch ≥ 8 min = tempo.
 */
function repsFromSpeed(recs, slowestRepS = null) {
  if (recs.length < 300) return null;
  const sp = recs.map((r) => r.speed ?? 0);
  const roll = sp.map((_, i) => { const a = Math.max(0, i - 15), b = Math.min(sp.length, i + 15); let s = 0; for (let k = a; k < b; k++) s += sp[k]; return s / (b - a); });
  const moving = roll.filter((v) => v > 1.5).sort((a, b) => a - b);
  if (moving.length < 300) return null;
  const med = moving[Math.floor(moving.length / 2)], thr = med * 1.08;
  const parts = [];
  let s = -1, gap = 0;
  for (let i = 0; i < roll.length; i++) {
    if (roll[i] >= thr) { if (s < 0) s = i; gap = 0; } else if (s >= 0) { gap++; if (gap > 15) { parts.push([s, i - gap]); s = -1; gap = 0; } }
  }
  if (s >= 0) parts.push([s, roll.length - 1 - gap]);
  // a rep must really be fast for this run: ≥ 7 % quicker than its moving pace (stops and traffic lights make the
  // stretches between them look "fast" next to standing still)
  const mp = movingPace(recs);
  const kept = parts.filter(([a, b]) => recs[b].t - recs[a].t >= 40).map((p) => ({ p, x: seg(recs, p[0], p[1]) }))
    .filter(({ x }) => x.paceS && x.distM > 80 && x.paceS <= 0.9 * mp && (!slowestRepS || x.paceS <= slowestRepS));
  const reps = kept.map((k) => k.x);
  // and the heart must answer: reps average ≥ 4 bpm over the run's moving average (downhills and loose legs do not)
  const hrRun = (() => { const h = recs.filter((r) => r.speed > 1.5 && r.heartRate).map((r) => r.heartRate); return h.length ? h.reduce((a, b) => a + b, 0) / h.length : null; })();
  const hrReps = reps.filter((x) => x.avgHr).reduce((a, x) => a + x.avgHr * x.timeS, 0) / Math.max(1, reps.filter((x) => x.avgHr).reduce((a, x) => a + x.timeS, 0));
  if (hrRun && reps.length && hrReps < hrRun + 4) return null;
  if (reps.length >= 3) {
    const rests = kept.slice(1).map((k, i) => seg(recs, kept[i].p[1], k.p[0])).map(({ distM, timeS }) => ({ distM, timeS }));
    return { source: "speed", reps, rests };
  }
  if (reps.length >= 1 && reps.some((x) => x.timeS >= 480)) return { source: "speed", reps: reps.filter((x) => x.timeS >= 480), rests: [] };
  return null;
}

/** Moving pace (s/km) of a run from its records: time and distance while moving faster than 1.5 m/s. */
function movingPace(recs) {
  let t = 0, d = 0;
  for (let i = 1; i < recs.length; i++) {
    const dt = recs[i].t - recs[i - 1].t, dd = (recs[i].distance ?? 0) - (recs[i - 1].distance ?? 0);
    if (dt > 0 && dt <= 10 && recs[i].speed > 1.5 && dd >= 0) { t += dt; d += dd; }
  }
  return d > 0 ? t / (d / 1000) : Infinity;
}

/** A short name for the session from its reps. */
export function workoutKind(w, totalS) {
  if (!w) return "steady";
  const n = w.reps.length, long = w.reps.filter((x) => x.timeS >= 480).length;
  if (n <= 2 && long) return "tempo";
  const mean = w.reps.reduce((a, x) => a + x.timeS, 0) / n;
  if (mean < 40) return "strides";
  if (mean <= 120) return n >= 6 ? "short-intervals" : "fartlek";
  return w.source === "laps" ? "intervals" : mean >= 300 ? "cruise-intervals" : "intervals";
}

/**
 * Summary of one FIT activity. `msgs` = decodeFit() output.
 * Aerobic decoupling (Friel's Pa:HR): speed per heartbeat in the first half vs the second, of the moving part of a
 * steady run ≥ 40 min; < 5 % means the aerobic engine held.
 */
export function summarizeFit(msgs, { slowestRepS = null } = {}) {
  const s = msgs.sessionMesgs?.[0] ?? {};
  const t0 = (s.startTime ?? msgs.recordMesgs?.[0]?.timestamp)?.getTime?.() ?? 0;
  const recs = (msgs.recordMesgs ?? []).filter((r) => r.timestamp).map((r) => ({
    t: (r.timestamp.getTime() - t0) / 1000, distance: r.distance, speed: r.enhancedSpeed ?? r.speed, heartRate: r.heartRate,
    alt: r.enhancedAltitude ?? r.altitude, power: r.power,
  }));
  const laps = msgs.lapMesgs ?? [];
  const w = repsFromLaps(laps) ?? repsFromSpeed(recs, slowestRepS);
  const totalS = s.totalTimerTime ?? 0;
  const kind = workoutKind(w, totalS);

  let decoupling = null, drift = null;
  if (kind === "steady" && totalS >= 2400) {
    const mv = recs.filter((r) => r.speed > 1.5 && r.heartRate > 60 && r.t > 600); // skip the first 10 min warm-up
    if (mv.length > 600) {
      const h = Math.floor(mv.length / 2), eff = (xs) => xs.reduce((a, r) => a + r.speed, 0) / xs.reduce((a, r) => a + r.heartRate, 0);
      const e1 = eff(mv.slice(0, h)), e2 = eff(mv.slice(h));
      decoupling = r1(((e1 - e2) / e1) * 100);
      const hr = (xs) => xs.reduce((a, r) => a + r.heartRate, 0) / xs.length;
      drift = r1(hr(mv.slice(h)) - hr(mv.slice(0, h)));
    }
  }

  const alts = recs.map((r) => r.alt).filter((a) => a != null);
  const profile = alts.length >= 60 ? Array.from({ length: 60 }, (_, i) => r0(alts[Math.floor((i * (alts.length - 1)) / 59)])) : null;
  const lat = s.startPositionLat != null ? Math.round(semi(s.startPositionLat) * 10) / 10 : null;
  const lon = s.startPositionLong != null ? Math.round(semi(s.startPositionLong) * 10) / 10 : null;
  const feel = s.workoutFeel != null ? FEEL.reduce((a, f) => (Math.abs(f[0] - s.workoutFeel) < Math.abs(a[0] - s.workoutFeel) ? f : a))[1] : null;

  return {
    v: FIT_V,
    rpe: s.workoutRpe != null ? r1(s.workoutRpe / 10) : null, feel,
    te: r1(s.totalTrainingEffect), teAnaerobic: r1(s.totalAnaerobicTrainingEffect), power: r0(s.avgPower), np: r0(s.normalizedPower),
    ascent: r0(s.totalAscent), descent: r0(s.totalDescent), profile,
    kind, workout: w && { source: w.source, reps: w.reps, rests: w.rests },
    decoupling, drift, laps: laps.length,
    at: lat != null && lon != null ? { lat, lon, hour: s.startTime ? s.startTime.toISOString().slice(0, 13) : null } : null,
  };
}

/** Download + summarize one activity through a garminClient (needs .token() and BASE). */
export async function fetchFitSummary({ base, token, fetchImpl = fetch, slowestRepS = null }, id) {
  const r = await fetchImpl(`${base}/download-service/files/activity/${encodeURIComponent(id)}`, { headers: { Accept: "*/*", Authorization: `Bearer ${await token()}` } });
  if (!r.ok) throw Object.assign(new Error(`Garmin FIT ${r.status}`), { status: r.status });
  const buf = Buffer.from(await r.arrayBuffer());
  return summarizeFit(decodeFit(buf[0] === 0x50 ? unzipFirst(buf) : buf), { slowestRepS });
}
