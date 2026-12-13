// Provable distance of the same files with v1 (256 points, whole metres), the earlier v2 (128 points, decimetres) and
// v2 now (256 points, decimetres): what the circuits would make public, without proving. node compare-points.mjs
import { readFileSync } from "node:fs";
import { circuitInput, downsample, parseGpx, summarize } from "./gpx.mjs";
import { circuitInputV2 } from "./gpx_v2.mjs";

const R = 6371008.8, lat0 = -33.4005, lon0 = -70.6032, VMAX10 = 50;
/** 10 km at 5:30 min/km northwards, one point per second, swinging `amp` metres east and west every `wave` metres
 *  (a sine; amp 0 is a straight line). */
function wavy(amp, wave, meters = 10_000, secPerKm = 330) {
  const pts = [], speed = 1000 / secPerKm, cos = Math.cos((lat0 * Math.PI) / 180);
  for (let s = 0; s * speed <= meters; s++) {
    const along = s * speed, east = amp ? amp * Math.sin((2 * Math.PI * along) / wave) : 0;
    pts.push({ lat: lat0 + (along / R) * (180 / Math.PI), lon: lon0 + (east / (R * cos)) * (180 / Math.PI), time: 1_797_000_000 + s, hr: 150 });
  }
  return pts;
}
/** The earlier v2's count: 128 points, whole decimetres per segment (same arithmetic as circuitInputV2). */
function v2With(pts, n) {
  const s = downsample(pts, n), lat = (s[0].lat * Math.PI) / 180;
  const p = s.map((q) => ({ x: Math.round(10 * R * (((q.lon - s[0].lon) * Math.PI) / 180) * Math.cos(lat)), y: Math.round(10 * R * (((q.lat - s[0].lat) * Math.PI) / 180)), t: q.time }));
  let dm = 0;
  for (let i = 1; i < p.length; i++) {
    const sq = (p[i].x - p[i - 1].x) ** 2 + (p[i].y - p[i - 1].y) ** 2;
    let d = Math.floor(Math.sqrt(sq));
    while (d * d > sq) d--;
    while ((d + 1) * (d + 1) <= sq) d++;
    dm += Math.min(d, VMAX10 * (p[i].t - p[i - 1].t));
  }
  return Math.floor(dm / 10);
}
const runs = [
  ["circuits/sample-10k.gpx, six laps of a park", parseGpx(readFileSync(new URL("./sample-10k.gpx", import.meta.url), "utf8"))],
  ["synthetic 10 km, gentle curves (sine, 15 m every 400 m)", wavy(15, 400)],
  ["synthetic 10 km, tight zig-zag (sine, 40 m every 200 m)", wavy(40, 200)],
  ["synthetic 10 km, straight", wavy(0, 1)],
];
const terms = (pts) => ({ goal: 1000, tStart: pts[0].time - 60, tEnd: pts.at(-1).time + 60, vmax10: VMAX10, challenge: 1 });
const pct = (m, gps) => `${(((m - gps) / gps) * 100).toFixed(2)}%`;
for (const [name, pts] of runs) {
  const gps = Math.round(summarize(pts).meters);
  const v1 = circuitInput(pts, terms(pts)).provable, v2a = v2With(pts, 128), v2 = circuitInputV2(pts, terms(pts)).provable;
  console.log(`| ${name} (${gps.toLocaleString("en")} m) | ${v1.toLocaleString("en")} m (${pct(v1, gps)}) | ${v2a.toLocaleString("en")} m (${pct(v2a, gps)}) | **${v2.toLocaleString("en")} m (${pct(v2, gps)})** |`);
}
