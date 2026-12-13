// The run registry contracts, from the browser or from Node (same code): build the calls, read challenges.
// Two registries live side by side (web/src/contracts.js): v1 (circuits/run.circom) for the challenges opened before
// the switch, and v2 (circuits/run_v2.circom) where new challenges open. Every function here takes the app id of a
// challenge (v1: as on chain; v2: 1000000 + the id on chain) and talks to the right contract with the id on chain.
import { Address, BASE_FEE, Contract, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { appId, chainId, currentRegistry, REGISTRIES, registryByContract, registryOf } from "./contracts.js";

export { appId, chainId, currentRegistry, REGISTRIES, registryOf };
export const NETWORK = Networks.TESTNET;
export const RPC_URL = "https://soroban-testnet.stellar.org";
/** The registry new challenges open in (v2). */
export const REGISTRY = currentRegistry().contract;
/** Registry v1, where the challenges opened before the switch live. */
export const REGISTRY_V1 = REGISTRIES.find((r) => r.key === "v1").contract;
export const server = new rpc.Server(RPC_URL);

const u32 = (v) => nativeToScVal(Number(v), { type: "u32" });
const u64 = (v) => nativeToScVal(BigInt(v), { type: "u64" });
const bytes = (hex) => xdr.ScVal.scvBytes(Buffer.from(hex, "hex"));

async function raw(source, method, args, contract) {
  const account = await server.getAccount(source);
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK })
    .addOperation(new Contract(contract).call(method, ...args))
    .setTimeout(120)
    .build();
}
const build = async (source, method, args, contract) => server.prepareTransaction(await raw(source, method, args, contract));

/** Unsigned, simulated transaction that opens a challenge in the current registry (the runner signs it). `send`
 *  returns its app id. `min_hr`: the average heart-rate floor per run (0 = off; v2 only). */
export function openTx(runner, { goal_m, t_start, t_end, vmax10, min_hr = 0 }, escrow, reg = currentRegistry()) {
  const head = [new Address(runner).toScVal(), u32(goal_m), u64(t_start), u64(t_end), u32(vmax10)];
  const args = reg.circuit === 2 ? [...head, u32(min_hr), nativeToScVal(escrow, { type: "string" })] : [...head, nativeToScVal(escrow, { type: "string" })];
  if (reg.circuit !== 2 && min_hr) throw new Error("registry v1 has no heart-rate floor");
  return build(runner, "open", args, reg.contract);
}

/** Unsigned, simulated transaction that submits a run proof for app id `id` (anyone may sign it: the proof is what
 *  counts). `pub` is encodePublic (v1) or encodePublicV2 (v2: adds the run's span, startMin / endMin). */
export function submitTx(source, id, pub, proof) {
  const reg = registryOf(id);
  const span = reg.circuit === 2 ? [u64(pub.startMin), u64(pub.endMin)] : [];
  return build(source, "submit", [
    u64(chainId(id)),
    bytes(pub.commit),
    u32(pub.meters),
    ...span,
    xdr.ScVal.scvMap(["a", "b", "c"].map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: bytes(proof[k]) }))),
  ], reg.contract);
}

/** The registry call in a transaction, if it is one: { reg, fn }. */
function registryCall(tx) {
  try {
    const op = tx.operations?.[0];
    if (op?.type !== "invokeHostFunction") return null;
    // the SDK's XDR objects expose these as methods or as fields, depending on its version
    const get = (o, k) => (typeof o?.[k] === "function" ? o[k]() : o?.[k]);
    const ic = get(op.func, "invokeContract");
    if (!ic) return null;
    const reg = registryByContract(Address.fromScAddress(get(ic, "contractAddress")).toString());
    return reg ? { reg, fn: String(get(ic, "functionName")) } : null;
  } catch { return null; }
}

/** Sends a signed transaction XDR and waits for it; returns the contract call's result as plain JS. For a registry's
 *  `open` the value is the new challenge's app id (the id on chain plus its registry's base). */
export async function send(signedXdr) {
  const tx = TransactionBuilder.fromXDR(signedXdr, NETWORK);
  const call = registryCall(tx);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("rejected: " + JSON.stringify(sent.errorResult?.result?.()?.switch?.()?.name ?? sent.status));
  for (let i = 0; i < 60; i++) {
    const r = await server.getTransaction(sent.hash);
    if (r.status === "SUCCESS") {
      let value = r.returnValue ? plain(scValToNative(r.returnValue)) : null;
      if (call?.fn === "open" && Number.isInteger(value)) value = appId(call.reg, value);
      return { hash: sent.hash, value };
    }
    if (r.status === "FAILED") throw new Error(`transaction ${sent.hash} failed`);
    await new Promise((s) => setTimeout(s, 1000));
  }
  throw new Error(`transaction ${sent.hash} not confirmed`);
}

async function read(id, method, source) {
  const reg = registryOf(id);
  const sim = await server.simulateTransaction(await raw(source, method, [u64(chainId(id))], reg.contract));
  if (rpc.Api.isSimulationError(sim)) throw new Error(explain(sim.error));
  return { reg, value: plain(scValToNative(sim.result.retval)) };
}

/** A challenge as stored on chain (simulation only), by app id. `source` is any existing account. Adds `registry`
 *  (its key, "v1" or "v2"), `circuit` (1 or 2), `contract`, `chain_id`, and `min_hr` (0 on v1). */
export async function readChallenge(id, source) {
  const { reg, value } = await read(id, "challenge", source);
  return { ...value, min_hr: value.min_hr ?? 0, registry: reg.key, circuit: reg.circuit, contract: reg.contract, chain_id: chainId(id) };
}
/** The spans [start_min, end_min) of the runs counted for a v2 challenge (unix minutes); [] on v1. */
export async function readSpans(id, source) {
  if (registryOf(id).circuit !== 2) return [];
  return (await read(id, "spans", source)).value;
}

/** bigint -> number, so challenges are plain JSON. */
function plain(v) {
  if (typeof v === "bigint") return Number(v);
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object" && v.constructor === Object) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

/** Contract error number -> plain words (contracts/contracts/run-registry and run-registry-v2, src/lib.rs; #6 is v2 only). */
export const REGISTRY_ERRORS = { 1: "challenge not found", 2: "goal, window, pace limit or heart-rate floor not valid", 3: "this run was already counted", 4: "the proof does not verify", 5: "the challenge is already met", 6: "this run overlaps in time with a run already counted" };
export function explain(e) {
  const m = /Error\(Contract, #(\d+)\)/.exec(String(e?.message ?? e));
  return m ? REGISTRY_ERRORS[m[1]] ?? `contract error ${m[1]}` : String(e?.message ?? e);
}
