// snarkjs JSON (verification key, proof, public signals) -> the byte layout Soroban's BN254 host functions take.
// G1: be(x) || be(y), 64 bytes. G2: be(x.c1) || be(x.c0) || be(y.c1) || be(y.c0), 128 bytes (Ethereum order).
const hex32 = (v) => BigInt(v).toString(16).padStart(64, "0");
export const g1 = (p) => hex32(p[0]) + hex32(p[1]);
export const g2 = (p) => hex32(p[0][1]) + hex32(p[0][0]) + hex32(p[1][1]) + hex32(p[1][0]);

export function encodeVk(vk) {
  return { alpha: g1(vk.vk_alpha_1), beta: g2(vk.vk_beta_2), gamma: g2(vk.vk_gamma_2), delta: g2(vk.vk_delta_2), ic: vk.IC.map(g1) };
}
export function encodeProof(proof) {
  return { a: g1(proof.pi_a), b: g2(proof.pi_b), c: g1(proof.pi_c) };
}
/** Public signals in circuit order: commit, total, goal, tStart, tEnd, vmax10, challenge. */
export function encodePublic(signals) {
  return { commit: hex32(signals[0]), meters: Number(signals[1]), goal: Number(signals[2]), tStart: Number(signals[3]), tEnd: Number(signals[4]), vmax10: Number(signals[5]), challenge: Number(signals[6]) };
}
/** v2 (run_v2.circom) public signals in circuit order: commit, total, startMin, endMin, goal, tStart, tEnd, vmax10,
 *  minHr, challenge. startMin / endMin are unix minutes (the run's span, rounded outwards). */
export function encodePublicV2(signals) {
  return { commit: hex32(signals[0]), meters: Number(signals[1]), startMin: Number(signals[2]), endMin: Number(signals[3]), goal: Number(signals[4]), tStart: Number(signals[5]), tEnd: Number(signals[6]), vmax10: Number(signals[7]), minHr: Number(signals[8]), challenge: Number(signals[9]) };
}
