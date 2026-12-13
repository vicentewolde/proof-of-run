// v2 trusted setup, the same single-party way as v1 (a multi-party ceremony is roadmap #20). Run from circuits/:
//   circom run_v2.circom --r1cs --wasm --sym --O2 -o build_v2
//   npx snarkjs groth16 setup build_v2/run_v2.r1cs build_v2/pot17_final.ptau build_v2/run_v2_0.zkey
//   node setup-v2.mjs     # one contribution with fresh random entropy (never stored), then the verification key
// build_v2/pot17_final.ptau is v1's local powers of tau (circuits/build/pot17_final.ptau, 2^17, not in git).
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import * as snarkjs from "snarkjs";

const hash = await snarkjs.zKey.contribute("build_v2/run_v2_0.zkey", "build_v2/run_v2.zkey", "run-or-pay v2 single party", randomBytes(64).toString("hex"));
console.log("contribution hash", Buffer.from(hash).toString("hex"));
writeFileSync("build_v2/vkey.json", JSON.stringify(await snarkjs.zKey.exportVerificationKey("build_v2/run_v2.zkey"), null, 1));
rmSync("build_v2/run_v2_0.zkey");
console.log("wrote build_v2/run_v2.zkey and build_v2/vkey.json");
process.exit(0);
