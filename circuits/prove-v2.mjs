// Proves a GPX run against run_v2.circom in Node (the browser would do the same with the same files).
// As a module: proveV2(gpxText, terms) -> { proof, public, ms } encoded for Soroban.
// As a script: node prove-v2.mjs <file.gpx> <challengeId> <tStart> <tEnd> [vmax10=50] [minHr=0] [out.json]
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as snarkjs from "snarkjs";
import { circuitInputV2, parseGpx, summarize } from "./gpx_v2.mjs";
import { encodeProof, encodePublicV2, encodeVk } from "./encode.mjs";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
export const WASM_V2 = here("./build_v2/run_v2_js/run_v2.wasm");
export const ZKEY_V2 = here("./build_v2/run_v2.zkey");
export const vkV2 = () => JSON.parse(readFileSync(here("./build_v2/vkey.json"), "utf8"));
export const MIN_RUN_M = 1000;

export async function proveV2(gpxText, { challenge, tStart, tEnd, vmax10 = 50, minHr = 0, goal = MIN_RUN_M }) {
  const pts = parseGpx(gpxText);
  const { input, provable, hrAvg, span } = circuitInputV2(pts, { goal, tStart, tEnd, vmax10, minHr, challenge });
  const t0 = Date.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, WASM_V2, ZKEY_V2);
  const ms = Date.now() - t0;
  if (!(await snarkjs.groth16.verify(vkV2(), publicSignals, proof))) throw new Error("proof does not verify locally");
  return { proof: encodeProof(proof), public: encodePublicV2(publicSignals), ms, provable, hrAvg, span, summary: summarize(pts) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file = "sample-10k.gpx", challenge = "1", tStart, tEnd, vmax10 = "50", minHr = "0", out = "build_v2/fixture.json"] = process.argv.slice(2);
  const r = await proveV2(readFileSync(file, "utf8"), {
    challenge,
    tStart: tStart ?? Date.parse("2026-12-08T00:00:00-03:00") / 1000,
    tEnd: tEnd ?? Date.parse("2026-12-20T23:59:59-03:00") / 1000,
    vmax10: Number(vmax10),
    minHr: Number(minHr),
  });
  console.log(r.summary, "provable", r.provable, "avg hr", r.hrAvg, "proved in", r.ms, "ms");
  writeFileSync(out, JSON.stringify({ vk: encodeVk(vkV2()), proof: r.proof, public: r.public }, null, 1));
  console.log("wrote", out, r.public);
  process.exit(0);
}
