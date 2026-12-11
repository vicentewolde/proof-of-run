// A cheat for the demo: 3 km jogged at 5:30 min/km, then 12 km "run" in a car at 50 km/h, same day.
// The file says 15 km; the circuit only accepts what fits inside the pace limit.
import { writeFileSync } from "node:fs";
import { circuitInput, parseGpx, summarize } from "./gpx.mjs";

const start = Date.parse("2026-12-13T09:00:00Z") / 1000;
const lat0 = -33.4005, lon0 = -70.6032, R = 6371008.8;
const legs = [[3000, 1000 / 330], [12000, 50 / 3.6]]; // [meters, m/s]
let out = '<?xml version="1.0"?><gpx version="1.1" creator="run-or-pay cheat sample"><trk><name>Car cheat</name><trkseg>\n';
let t = 0, north = 0;
for (const [m, v] of legs) {
  for (let s = 0; s < Math.round(m / v); s += 2) {
    north += 2 * v;
    t += 2;
    const lat = lat0 + (north / R) * (180 / Math.PI);
    out += `<trkpt lat="${lat.toFixed(7)}" lon="${lon0}"><time>${new Date((start + t) * 1000).toISOString()}</time></trkpt>\n`;
  }
}
writeFileSync(new URL("./sample-car-cheat.gpx", import.meta.url), out + "</trkseg></trk></gpx>\n");
const pts = parseGpx(out + "</trkseg></trk></gpx>");
const { provable } = circuitInput(pts, { goal: 1000, tStart: start - 10, tEnd: start + 86400, vmax10: 50, challenge: 1 });
console.log("in the file:", summarize(pts).meters, "m; provable at 5 m/s:", provable, "m");
