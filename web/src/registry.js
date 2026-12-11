// The run registry contract, from the browser or from Node (same code): build the calls, read challenges.
import { Address, BASE_FEE, Contract, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";

export const NETWORK = Networks.TESTNET;
export const RPC_URL = "https://soroban-testnet.stellar.org";
export const REGISTRY = "CDEX6HMZ35POWVDAQH6IDALPEFQNIEPCPOI3FWCMS4JM5WV5GTVKY2UI";
export const server = new rpc.Server(RPC_URL);

const u32 = (v) => nativeToScVal(Number(v), { type: "u32" });
const u64 = (v) => nativeToScVal(BigInt(v), { type: "u64" });
const bytes = (hex) => xdr.ScVal.scvBytes(Buffer.from(hex, "hex"));

async function raw(source, method, args) {
  const account = await server.getAccount(source);
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK })
    .addOperation(new Contract(REGISTRY).call(method, ...args))
    .setTimeout(120)
    .build();
}
const build = async (source, method, args) => server.prepareTransaction(await raw(source, method, args));

/** Unsigned, simulated transaction that opens a challenge (the runner signs it). */
export const openTx = (runner, { goal_m, t_start, t_end, vmax10 }, escrow) =>
  build(runner, "open", [new Address(runner).toScVal(), u32(goal_m), u64(t_start), u64(t_end), u32(vmax10), nativeToScVal(escrow, { type: "string" })]);

/** Unsigned, simulated transaction that submits a run proof (anyone may sign it: the proof is what counts). */
export const submitTx = (source, id, pub, proof) =>
  build(source, "submit", [
    u64(id),
    bytes(pub.commit),
    u32(pub.meters),
    xdr.ScVal.scvMap(["a", "b", "c"].map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: bytes(proof[k]) }))),
  ]);

/** Sends a signed transaction XDR and waits for it; returns the contract call's result as plain JS. */
export async function send(signedXdr) {
  const tx = TransactionBuilder.fromXDR(signedXdr, NETWORK);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("rejected: " + JSON.stringify(sent.errorResult?.result?.()?.switch?.()?.name ?? sent.status));
  for (let i = 0; i < 60; i++) {
    const r = await server.getTransaction(sent.hash);
    if (r.status === "SUCCESS") return { hash: sent.hash, value: r.returnValue ? plain(scValToNative(r.returnValue)) : null };
    if (r.status === "FAILED") throw new Error(`transaction ${sent.hash} failed`);
    await new Promise((s) => setTimeout(s, 1000));
  }
  throw new Error(`transaction ${sent.hash} not confirmed`);
}

/** A challenge as stored on chain (simulation only). `source` is any existing account. */
export async function readChallenge(id, source) {
  const sim = await server.simulateTransaction(await raw(source, "challenge", [u64(id)]));
  if (rpc.Api.isSimulationError(sim)) throw new Error(explain(sim.error));
  return plain(scValToNative(sim.result.retval));
}

/** bigint -> number, so challenges are plain JSON. */
function plain(v) {
  if (typeof v === "bigint") return Number(v);
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object" && v.constructor === Object) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

/** Contract error number -> plain words (see contracts/contracts/run-registry/src/lib.rs). */
export const REGISTRY_ERRORS = { 1: "challenge not found", 2: "goal, window or pace limit not valid", 3: "this run was already counted", 4: "the proof does not verify", 5: "the challenge is already met" };
export function explain(e) {
  const m = /Error\(Contract, #(\d+)\)/.exec(String(e?.message ?? e));
  return m ? REGISTRY_ERRORS[m[1]] ?? `contract error ${m[1]}` : String(e?.message ?? e);
}
