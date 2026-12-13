// The run registry v2 contract (contracts/contracts/run-registry-v2), from the browser or from Node. Deployed on testnet
// alongside v1 and NOT used by the app yet: see MIGRATION.md. Differences from registry.js: `open` takes `min_hr`
// (average heart-rate floor, 0 = off) and `submit` takes the run's span in unix minutes (start_min, end_min).
import { Address, BASE_FEE, Contract, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { NETWORK, REGISTRY_ERRORS, send, server } from "./registry.js";

export { NETWORK, send, server };
export const REGISTRY_V2 = "CDUBP77QSDU5YH2UEZSPF5PBESAUUKWITICW3KSSWVOYUTLCQG4ITQ36";

const u32 = (v) => nativeToScVal(Number(v), { type: "u32" });
const u64 = (v) => nativeToScVal(BigInt(v), { type: "u64" });
const bytes = (hex) => xdr.ScVal.scvBytes(Buffer.from(hex, "hex"));

async function raw(source, method, args, contract = REGISTRY_V2) {
  const account = await server.getAccount(source);
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK })
    .addOperation(new Contract(contract).call(method, ...args))
    .setTimeout(120)
    .build();
}
const build = async (source, method, args) => server.prepareTransaction(await raw(source, method, args));

/** Unsigned, simulated transaction that opens a v2 challenge (the runner signs it). */
export const openTxV2 = (runner, { goal_m, t_start, t_end, vmax10, min_hr = 0 }, escrow) =>
  build(runner, "open", [new Address(runner).toScVal(), u32(goal_m), u64(t_start), u64(t_end), u32(vmax10), u32(min_hr), nativeToScVal(escrow, { type: "string" })]);

/** Unsigned, simulated transaction that submits a v2 run proof (`pub` from circuits/encode.mjs encodePublicV2). */
export const submitTxV2 = (source, id, pub, proof) =>
  build(source, "submit", [
    u64(id),
    bytes(pub.commit),
    u32(pub.meters),
    u64(pub.startMin),
    u64(pub.endMin),
    xdr.ScVal.scvMap(["a", "b", "c"].map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: bytes(proof[k]) }))),
  ]);

async function read(method, args, source) {
  const sim = await server.simulateTransaction(await raw(source, method, args));
  if (rpc.Api.isSimulationError(sim)) throw new Error(explainV2(sim.error));
  return plain(scValToNative(sim.result.retval));
}
/** A v2 challenge as stored on chain (simulation only). `source` is any existing account. */
export const readChallengeV2 = (id, source) => read("challenge", [u64(id)], source);
/** The spans [start_min, end_min) of the runs counted for a v2 challenge. */
export const readSpansV2 = (id, source) => read("spans", [u64(id)], source);

function plain(v) {
  if (typeof v === "bigint") return Number(v);
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object" && v.constructor === Object) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

/** Contract error number -> plain words (v1's plus #6). */
export const REGISTRY_V2_ERRORS = { ...REGISTRY_ERRORS, 2: "goal, window, pace limit or heart-rate floor not valid", 6: "this run overlaps in time with a run already counted" };
export function explainV2(e) {
  const m = /Error\(Contract, #(\d+)\)/.exec(String(e?.message ?? e));
  return m ? REGISTRY_V2_ERRORS[m[1]] ?? `contract error ${m[1]}` : String(e?.message ?? e);
}
