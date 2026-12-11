// Proves a GPX run in Node (the browser does the same with the same files) and writes a fixture for the contract test.
// node prove-node.mjs <file.gpx> <challengeId> <tStart> <tEnd> <vmax10> [out.json]
import { readFileSync, writeFileSync } from "node:fs";
import * as snarkjs from "snarkjs";
import { circuitInput, parseGpx, summarize } from "./gpx.mjs";
import { encodeProof, encodePublic, encodeVk } from "./encode.mjs";

const [file = "sample-10k.gpx", challenge = "1", tStart, tEnd, vmax10 = "50", out = "build/fixture.json"] = process.argv.slice(2);
const pts = parseGpx(readFileSync(file, "utf8"));
const { input, provable } = circuitInput(pts, {
  goal: 1000,
  tStart: tStart ?? Date.parse("2026-12-08T00:00:00-03:00") / 1000,
  tEnd: tEnd ?? Date.parse("2026-12-20T23:59:59-03:00") / 1000,
  vmax10: Number(vmax10),
  challenge,
});
console.log(summarize(pts), "provable", provable);
const t0 = Date.now();
const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, "build/run_js/run.wasm", "build/run.zkey");
console.log("proved in", Date.now() - t0, "ms");
const vk = JSON.parse(readFileSync("build/vkey.json", "utf8"));
console.log("verifies locally:", await snarkjs.groth16.verify(vk, publicSignals, proof));
writeFileSync(out, JSON.stringify({ vk: encodeVk(vk), proof: encodeProof(proof), public: encodePublic(publicSignals) }, null, 1));
console.log("wrote", out, encodePublic(publicSignals));
process.exit(0);
