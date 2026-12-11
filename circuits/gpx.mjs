// GPX -> the private input of run.circom. Runs in the browser and in Node (no dependencies).
// The route stays wherever this runs: only the proof and its public signals leave.

export const N = 256;
const R = 6371008.8; // mean Earth radius, meters
const OFFSET = 1 << 23; // keeps projected meters positive and below 2^24

/** Track points from GPX text: [{lat, lon, time (unix s), hr|null}], in order. */
export function parseGpx(text) {
  const pts = [];
  const re = /<trkpt\b[^>]*?lat="([-\d.]+)"[^>]*?lon="([-\d.]+)"[^>]*>([\s\S]*?)<\/trkpt>/g;
  const re2 = /<trkpt\b[^>]*?lon="([-\d.]+)"[^>]*?lat="([-\d.]+)"[^>]*>([\s\S]*?)<\/trkpt>/g;
  let m;
  while ((m = re.exec(text))) pts.push(point(+m[1], +m[2], m[3]));
  if (!pts.length) while ((m = re2.exec(text))) pts.push(point(+m[2], +m[1], m[3]));
  return pts.filter((p) => isFinite(p.lat) && isFinite(p.lon) && isFinite(p.time)).sort((a, b) => a.time - b.time);
}
function point(lat, lon, body) {
  const time = /<time>([^<]+)<\/time>/.exec(body);
  const hr = /<(?:\w+:)?hr>(\d+)<\/(?:\w+:)?hr>/.exec(body);
  return { lat, lon, time: time ? Math.floor(Date.parse(time[1]) / 1000) : NaN, hr: hr ? +hr[1] : null };
}

function haversine(a, b) {
  const toRad = Math.PI / 180, dLat = (b.lat - a.lat) * toRad, dLon = (b.lon - a.lon) * toRad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Plain-language checks before proving: distance, pace, gaps, heart rate. None of this leaves the device. */
export function summarize(pts) {
  let dist = 0, fastest = 0, longestGap = 0, withHr = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = haversine(pts[i - 1], pts[i]), dt = pts[i].time - pts[i - 1].time;
    dist += d;
    if (dt > 0) fastest = Math.max(fastest, d / dt);
    longestGap = Math.max(longestGap, dt);
  }
  pts.forEach((p) => { if (p.hr) withHr++; });
  const secs = pts.length > 1 ? pts[pts.length - 1].time - pts[0].time : 0;
  return { points: pts.length, meters: Math.round(dist), seconds: secs, paceMinKm: dist ? secs / 60 / (dist / 1000) : 0, fastestMs: fastest, longestGapS: longestGap, heartRateShare: pts.length ? withHr / pts.length : 0 };
}

/** Evenly keep at most N points (first and last always kept). Fewer points only under-count distance. */
export function downsample(pts, n = N) {
  if (pts.length <= n) return pts.slice();
  const out = [];
  for (let k = 0; k < n; k++) out.push(pts[Math.round((k * (pts.length - 1)) / (n - 1))]);
  return out;
}

/** The circuit's input for these points. */
export function circuitInput(pts, { goal, tStart, tEnd, vmax10, challenge }) {
  const s = downsample(pts);
  const lat0 = s[0].lat * Math.PI / 180, lon0 = s[0].lon, latDeg0 = s[0].lat;
  const proj = s.map((p) => ({
    x: Math.round(R * ((p.lon - lon0) * Math.PI / 180) * Math.cos(lat0)) + OFFSET,
    y: Math.round(R * ((p.lat - latDeg0) * Math.PI / 180)) + OFFSET,
    t: p.time,
  }));
  const x = [], y = [], t = [], d = [];
  for (let i = 0; i < N; i++) {
    const p = proj[i];
    x.push(p ? p.x : 0); y.push(p ? p.y : 0); t.push(p ? p.t : 0);
  }
  let total = 0;
  for (let i = 0; i < N - 1; i++) {
    if (i + 1 >= proj.length) { d.push(0); continue; }
    const dx = proj[i + 1].x - proj[i].x, dy = proj[i + 1].y - proj[i].y, dt = proj[i + 1].t - proj[i].t;
    // the largest whole meters the circuit accepts: within the straight line and the pace limit
    let di = Math.floor(Math.sqrt(dx * dx + dy * dy));
    while (di * di > dx * dx + dy * dy) di--;
    di = Math.min(di, Math.floor((vmax10 * dt) / 10), 65535);
    d.push(Math.max(0, di));
    total += Math.max(0, di);
  }
  return {
    input: { goal: String(goal), tStart: String(tStart), tEnd: String(tEnd), vmax10: String(vmax10), challenge: String(challenge), n: String(proj.length), x: x.map(String), y: y.map(String), t: t.map(String), d: d.map(String), valid: Array.from({ length: N }, (_, i) => (i < proj.length ? "1" : "0")) },
    provable: total,
  };
}
