// Proves points for an app challenge in Node, with the circuit and key of the registry it lives in (web/src/contracts.js):
// v1 challenges with run.circom and build/run.zkey, v2 ones with run_v2.circom and their registry's own key. Returns
// { public, proof, provable, ms } ready for POST /api/runs. `c` is the challenge as /api/challenge returns it.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as snarkjs from "snarkjs";
import { circuitInput } from "./gpx.mjs";
import { circuitInputV2 } from "./gpx_v2.mjs";
import { encodeProof, encodePublic, encodePublicV2 } from "./encode.mjs";
import { chainId, registryOf } from "../web/src/contracts.js";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export async function proveForChallenge(id, pts, c, { goal = 1000 } = {}) {
  const reg = registryOf(id), challenge = chainId(id);
  const v2 = reg.circuit === 2;
  const { input, provable } = v2
    ? circuitInputV2(pts, { goal, tStart: c.t_start, tEnd: c.t_end, vmax10: c.vmax10, minHr: c.min_hr ?? 0, challenge })
    : circuitInput(pts, { goal, tStart: c.t_start, tEnd: c.t_end, vmax10: c.vmax10, challenge });
  const wasm = v2 ? here("./build_v2/run_v2_js/run_v2.wasm") : here("./build/run_js/run.wasm");
  const zkey = v2 ? here(`./build_v2/${reg.zkey}`) : here("./build/run.zkey");
  const vkey = JSON.parse(readFileSync(v2 ? here(`./build_v2/${reg.vkey}`) : here("./build/vkey.json"), "utf8"));
  const t0 = Date.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, wasm, zkey);
  const ms = Date.now() - t0;
  if (!(await snarkjs.groth16.verify(vkey, publicSignals, proof))) throw new Error("proof does not verify locally");
  return { public: v2 ? encodePublicV2(publicSignals) : encodePublic(publicSignals), proof: encodeProof(proof), provable, ms, registry: reg.key };
}
