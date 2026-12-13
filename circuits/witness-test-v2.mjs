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
const fake = structuredClone(honest.input); fake.d[10] = String(Number(fake.d[10]) + 500);
await expect("one segment claims 50 m more", fake, false);
// decimetres: the honest d is the largest the straight line allows, so even 1 dm more is refused
const dm1 = structuredClone(honest.input); dm1.d[10] = String(Number(dm1.d[10]) + 1);
await expect("one segment claims 1 dm more than its straight line", dm1, false);
// pace: at 3.0 m/s the 5:30 min/km run is capped on some segments; there d = vmax10 * dt exactly and 1 dm more fails
const slow = circuitInputV2(run, terms(run, { vmax10: 30 }));
const capped = slow.input.d.findIndex((d, i) => i + 1 < Number(slow.input.n) && Number(d) === 30 * (Number(slow.input.t[i + 1]) - Number(slow.input.t[i])));
const sTot = await expect(`pace 3.0 m/s, ${slow.provable} m provable (segment ${capped} at the cap)`, slow.input, true);
if (sTot && sTot[1] !== String(slow.provable)) { failures++; console.log("FAIL total mismatch", sTot[1], slow.provable); }
const fast = structuredClone(slow.input); fast.d[capped] = String(Number(fast.d[capped]) + 1);
await expect("a capped segment claims 1 dm more than the pace limit allows", fast, false);
// the public total is floor(decimetres / 10): the witness agrees with the JS and never rounds up
const tot = s ? Number(s[1]) : -1, dmSum = honest.input.d.reduce((a, d) => a + Number(d), 0);
if (tot !== Math.floor(dmSum / 10) || tot !== honest.provable) { failures++; console.log("FAIL total", tot, "decimetres", dmSum); }
else console.log("ok   total", tot, "m = floor(", dmSum, "dm / 10)");
const jump = structuredClone(honest.input); jump.x[20] = String(Number(jump.x[20]) + 1_100_000);
await expect("a 110 km jump inside a segment (out of the dx range)", jump, false);
const fakeHr = structuredClone(honest.input); fakeHr.hr[3] = "300";
await expect("heart rate above 255", fakeHr, false);
console.log(failures ? `${failures} FAILED` : "all as expected");
process.exit(failures ? 1 : 0);
