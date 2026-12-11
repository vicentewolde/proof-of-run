// Writes sample-car-cheat.gpx: 3 km jogged, then 12 km in a car. The circuit only accepts what fits the pace limit.
import { writeFileSync } from "node:fs";
import { circuitInput, parseGpx, summarize } from "./gpx.mjs";
import { carCheat } from "./samples.mjs";

const start = Date.parse("2026-12-13T09:00:00Z") / 1000;
const gpx = carCheat(start);
writeFileSync(new URL("./sample-car-cheat.gpx", import.meta.url), gpx);
const pts = parseGpx(gpx);
const { provable } = circuitInput(pts, { goal: 1000, tStart: start - 10, tEnd: start + 86400, vmax10: 50, challenge: 1 });
console.log("in the file:", summarize(pts).meters, "m; provable at 5 m/s:", provable, "m");
