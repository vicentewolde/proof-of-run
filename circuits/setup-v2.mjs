// v2 trusted setup: phase 2 on top of the public Perpetual Powers of Tau, plus one contribution here, which is the
// starting point (#0) of the open ceremony (server/ceremony.mjs, roadmap #20). Run from circuits/:
//   circom run_v2.circom --r1cs --wasm --sym --O2 -o build_v2
//   curl -o build_v2/ppot_0080_17.ptau https://pse-trusted-setup-ppot.s3.eu-central-1.amazonaws.com/pot28_0080/ppot_0080_17.ptau
//   sha256sum build_v2/ppot_0080_17.ptau   # f807e065fde53f72f4bf4d57140fab85b26daa6cc95bdfec7cce93622b3a367c
//   npx snarkjs powersoftau verify build_v2/ppot_0080_17.ptau
//   npx snarkjs groth16 setup build_v2/run_v2.r1cs build_v2/ppot_0080_17.ptau build_v2/run_v2_0.zkey
//   node setup-v2.mjs     # one contribution with fresh random entropy (never stored), then the verification key
// (2^17 = 131,072 points; the circuit has 56,415 constraints. The ptau is 144 MB and not in git.)
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import * as snarkjs from "snarkjs";

const hash = await snarkjs.zKey.contribute("build_v2/run_v2_0.zkey", "build_v2/run_v2.zkey", "run-or-pay v2 single party", randomBytes(64).toString("hex"));
console.log("contribution hash", Buffer.from(hash).toString("hex"));
writeFileSync("build_v2/vkey.json", JSON.stringify(await snarkjs.zKey.exportVerificationKey("build_v2/run_v2.zkey"), null, 1));
rmSync("build_v2/run_v2_0.zkey");
console.log("wrote build_v2/run_v2.zkey and build_v2/vkey.json");
process.exit(0);
