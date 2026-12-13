// Witness checks for run_v2.circom, without the proving key: honest run, heart-rate floor, car cheat, tampered inputs.
// node witness-test-v2.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { circuitInputV2, parseGpx } from "./gpx_v2.mjs";

const require = createRequire(import.meta.url);
const wc = require("./build_v2/run_v2_js/witness_calculator.js");
const calc = await wc(readFileSync(new URL("./build_v2/run_v2_js/run_v2.wasm", import.meta.url)));
const load = (f) => parseGpx(readFileSync(new URL(f, import.meta.url), "utf8"));
const run = load("./sample-10k.gpx"), car = load("./sample-car-cheat.gpx");
const terms = (pts, extra = {}) => ({ goal: 1000, tStart: pts[0].time - 100, tEnd: pts.at(-1).time + 100, vmax10: 50, minHr: 0, challenge: 7, ...extra });

let failures = 0;
async function expect(name, input, ok) {
  let got, signals;
  try { signals = (await calc.calculateWitness(input, true)).slice(1, 11).map(String); got = true; } catch { got = false; }
  const pass = got === ok;
  if (!pass) failures++;
  console.log(pass ? "ok  " : "FAIL", name, got ? `accepted [commit, total, startMin, endMin, ...] = ${signals.slice(1, 4).join(", ")}` : "refused");
  return signals;
}

const honest = circuitInputV2(run, terms(run));
const s = await expect("honest 10 km run", honest.input, true);
if (s && (s[2] !== String(honest.span.startMin) || s[3] !== String(honest.span.endMin))) { failures++; console.log("FAIL span mismatch", s, honest.span); }
console.log("     provable", honest.provable, "m, average hr", honest.hrAvg, "span", honest.span);
await expect("hr floor 140 on a run averaging " + honest.hrAvg, circuitInputV2(run, terms(run, { minHr: 140 })).input, true);
await expect("hr floor " + (honest.hrAvg + 1) + " (one above the average)", circuitInputV2(run, terms(run, { minHr: honest.hrAvg + 1 })).input, false);
await expect("car file, no hr floor (only the jogged part counts)", circuitInputV2(car, terms(car)).input, true);
await expect("car file, hr floor 100 (no heart rate in the file)", circuitInputV2(car, terms(car, { minHr: 100 })).input, false);
const late = circuitInputV2(run, terms(run, { tStart: run[0].time + 1 }));
await expect("first point before the window", late.input, false);
const fake = structuredClone(honest.input); fake.d[10] = String(Number(fake.d[10]) + 50);
await expect("one segment claims 50 m more", fake, false);
const jump = structuredClone(honest.input); jump.x[20] = String(Number(jump.x[20]) + 70000);
await expect("a 70 km jump inside a segment (out of the dx range)", jump, false);
const fakeHr = structuredClone(honest.input); fakeHr.hr[3] = "300";
await expect("heart rate above 255", fakeHr, false);
console.log(failures ? `${failures} FAILED` : "all as expected");
process.exit(failures ? 1 : 0);
