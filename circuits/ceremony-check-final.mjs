// Checks a ceremony's final key on its own, independently of the server: verifies it from the r1cs and the powers of
// tau (prints every contribution hash and the beacon), proves the sample 10 km run with it, and checks the proof with
// the final verification key (and that the old single-party vkey refuses it). Run from circuits/:
//   node ceremony-check-final.mjs <final.zkey> <final_vkey.json>
// (the final key and vkey are at /api/ceremony/final.zkey and /api/ceremony/vkey.json)
import { existsSync, readFileSync } from "node:fs";
import * as snarkjs from "snarkjs";
import { circuitInputV2, parseGpx } from "./gpx_v2.mjs";

const [zkey, vkeyFile] = process.argv.slice(2);
if (!zkey || !vkeyFile) { console.error("usage: node ceremony-check-final.mjs <final.zkey> <final_vkey.json>"); process.exit(1); }
const ptau = ["build_v2/pot17_final.ptau", "build/pot17_final.ptau"].find(existsSync);
// snarkjs 0.7.5 leaves the ptau open after zkey verify; Node >= 24 throws when that handle is garbage-collected
process.on("uncaughtException", (e) => { if (e?.code === "ERR_INVALID_STATE" && /FileHandle/.test(e.message)) return; console.error(e); process.exit(1); });
let t = Date.now();
const ok = await snarkjs.zKey.verifyFromR1cs("build_v2/run_v2.r1cs", ptau, zkey, console);
console.log("zkey verify from r1cs:", ok, `${Date.now() - t} ms`);
const vk = JSON.parse(readFileSync(vkeyFile, "utf8"));
const same = JSON.stringify(await snarkjs.zKey.exportVerificationKey(zkey)) === JSON.stringify(vk);
console.log("vkey matches the key:", same);

const pts = parseGpx(readFileSync("sample-10k.gpx", "utf8"));
const { input } = circuitInputV2(pts, { goal: 1000, tStart: Date.parse("2026-12-08T00:00:00-03:00") / 1000, tEnd: Date.parse("2026-12-20T23:59:59-03:00") / 1000, vmax10: 50, minHr: 0, challenge: 1 });
t = Date.now();
const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, "build_v2/run_v2_js/run_v2.wasm", zkey);
console.log("proved in", Date.now() - t, "ms; meters", publicSignals[1]);
console.log("final vkey verifies the proof:", await snarkjs.groth16.verify(vk, publicSignals, proof));
console.log("old single-party vkey verifies it:", await snarkjs.groth16.verify(JSON.parse(readFileSync("build_v2/vkey.json", "utf8")), publicSignals, proof));
process.exit(ok && same ? 0 : 1);
