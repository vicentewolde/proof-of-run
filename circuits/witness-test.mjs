import { readFileSync, writeFileSync } from "node:fs";
import { parseGpx, summarize, circuitInput } from "./gpx.mjs";
const pts = parseGpx(readFileSync(process.argv[2] || "sample-10k.gpx", "utf8"));
console.log(summarize(pts));
const goal = Number(process.argv[3] || 10000);
const { input, provable } = circuitInput(pts, { goal, tStart: Date.parse("2026-12-08T00:00:00-03:00") / 1000, tEnd: Date.parse("2026-12-20T23:59:59-03:00") / 1000, vmax10: 50, challenge: 42 });
console.log("provable meters", provable, "goal", goal);
writeFileSync("build/input.json", JSON.stringify(input));
