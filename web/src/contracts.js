// The run registries the app reads, and the one new challenges open in. Browser and Node share this file.
//
// Challenge ids: every registry numbers its challenges 1, 2, 3… on chain, so the app gives each registry a range.
// The app id of a challenge is `base + its id on chain`: v1 keeps its ids as they are (base 0: #11 is v1's 11), v2's
// challenge 3 is #1000003. `/c/<id>`, the server's data, stamps and tickets all use the app id; only the contract
// calls and the proof (the circuit's `challenge` input) use the id on chain. A new registry (for example registry v2
// redeployed with the ceremony's final key, `server/ceremony-close.mjs`) gets the next range (2000000…) and becomes
// CURRENT; the older ones keep being read until their last challenge is settled.
//
//   circuit 1: circuits/run.circom (256 points, whole metres), prover files /zk/run.wasm and /zk/run.zkey
//   circuit 2: circuits/run_v2.circom (256 points, decimetres, run span, optional heart-rate floor), prover files
//              /zk/<key>/run.wasm and /zk/<key>/run.zkey (the key's own proving key: its verifying key is in the contract)
export const REGISTRIES = [
  { key: "v1", contract: "CDEX6HMZ35POWVDAQH6IDALPEFQNIEPCPOI3FWCMS4JM5WV5GTVKY2UI", circuit: 1, base: 0 },
  // registry v2, 256-point circuit, verifying key of the ceremony's contribution #0 (the single-party setup)
  { key: "v2", contract: "CB4FTAS7YDNDCQADSDWQCF2MXYPDFHJF47BDUT2C7LIKHMQS4BBA6MNM", circuit: 2, base: 1_000_000, zkey: "run_v2.zkey", vkey: "vkey.json" },
];
/** Where new challenges open. */
export const CURRENT = "v2";
export const BASE_STEP = 1_000_000;

const byKey = Object.fromEntries(REGISTRIES.map((r) => [r.key, r]));
export const currentRegistry = () => byKey[CURRENT];
export const registryByKey = (key) => byKey[key] ?? null;
export const registryByContract = (contract) => REGISTRIES.find((r) => r.contract === contract) ?? null;
/** The registry an app id belongs to (the one with the largest base not above it). */
export function registryOf(appId) {
  const n = Number(appId);
  let best = null;
  for (const r of REGISTRIES) if (n > r.base && (!best || r.base > best.base)) best = r;
  return best ?? REGISTRIES[0];
}
/** App id -> the id on chain in its registry. */
export const chainId = (appId) => Number(appId) - registryOf(appId).base;
/** Id on chain in registry `r` -> app id. */
export const appId = (r, id) => (typeof r === "string" ? byKey[r] : r).base + Number(id);
