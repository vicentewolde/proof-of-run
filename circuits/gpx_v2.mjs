// GPX -> the private input of run_v2.circom (v2: 256 points, heart rate, the run's span in minutes, decimetres).
// Runs in the browser and in Node (no dependencies). The route stays wherever this runs.
import { downsample, parseGpx, summarize } from "./gpx.mjs";

export { parseGpx, summarize };
export const N_V2 = 256;
const R = 6371008.8; // mean Earth radius, meters
const OFFSET = 1 << 27; // keeps projected decimetres positive (x, y < 2^28 so a point packs into x + 2^28 y + 2^56 t)
const D_MAX = (1 << 20) - 1; // the circuit's per-segment limit, decimetres (Num2Bits(20))

/** The run's span as the circuit makes it public: [floor(first / 60), ceil(last / 60)) in unix minutes. */
export function spanMinutes(pts) {
  const s = downsample(pts, N_V2);
  return { startMin: Math.floor(s[0].time / 60), endMin: Math.ceil(s[s.length - 1].time / 60) };
}

/** Average heart rate the circuit sees: hr over the used points (0 where missing), rounded down. */
export function averageHr(pts) {
  const s = downsample(pts, N_V2);
  return Math.floor(s.reduce((a, p) => a + Math.min(255, Math.max(0, p.hr ?? 0)), 0) / s.length);
}

/** The v2 circuit's input for these points. minHr = 0 turns the heart-rate floor off. */
export function circuitInputV2(pts, { goal, tStart, tEnd, vmax10, minHr = 0, challenge }) {
  const N = N_V2;
  const s = downsample(pts, N);
  const lat0 = s[0].lat * Math.PI / 180, lon0 = s[0].lon, latDeg0 = s[0].lat;
  const proj = s.map((p) => ({
    x: Math.round(10 * R * ((p.lon - lon0) * Math.PI / 180) * Math.cos(lat0)) + OFFSET,
    y: Math.round(10 * R * ((p.lat - latDeg0) * Math.PI / 180)) + OFFSET,
    t: p.time,
    hr: Math.min(255, Math.max(0, Math.round(p.hr ?? 0))),
  }));
  const x = [], y = [], t = [], hr = [], d = [];
  for (let i = 0; i < N; i++) {
    const p = proj[i];
    x.push(p ? p.x : 0); y.push(p ? p.y : 0); t.push(p ? p.t : 0); hr.push(p ? p.hr : 0);
  }
  let totalDm = 0;
  for (let i = 0; i < N - 1; i++) {
    if (i + 1 >= proj.length) { d.push(0); continue; }
    const dx = proj[i + 1].x - proj[i].x, dy = proj[i + 1].y - proj[i].y, dt = proj[i + 1].t - proj[i].t;
    // the largest whole decimetres the circuit accepts: d^2 <= dx^2 + dy^2 (exact integers below 2^53) and
    // d <= vmax10 * dt (vmax10 is decimetres per second)
    const sq = dx * dx + dy * dy;
    let di = Math.floor(Math.sqrt(sq));
    while (di * di > sq) di--;
    while ((di + 1) * (di + 1) <= sq) di++;
    di = Math.max(0, Math.min(di, vmax10 * dt, D_MAX));
    d.push(di);
    totalDm += di;
  }
  const total = Math.floor(totalDm / 10); // what the circuit makes public, whole meters
  const hrAvg = Math.floor(proj.reduce((a, p) => a + p.hr, 0) / proj.length);
  return {
    input: {
      goal: String(goal), tStart: String(tStart), tEnd: String(tEnd), vmax10: String(vmax10), minHr: String(minHr), challenge: String(challenge),
      n: String(proj.length), x: x.map(String), y: y.map(String), t: t.map(String), hr: hr.map(String), d: d.map(String),
      valid: Array.from({ length: N }, (_, i) => (i < proj.length ? "1" : "0")),
    },
    provable: total,
    hrAvg,
    span: { startMin: Math.floor(proj[0].t / 60), endMin: Math.ceil(proj[proj.length - 1].t / 60) },
  };
}
