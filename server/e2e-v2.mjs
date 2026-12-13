// End-to-end test of registry v2 on testnet, by ids on chain (the app's own flow is server/e2e-switch.mjs):
//  1. open a v2 challenge (no heart-rate floor), prove two runs at different hours -> both accepted
//  2. prove a third file whose hours overlap the first -> refused on chain (#6, overlaps)
//  3. open a challenge with a heart-rate floor; a file without heart rate cannot even be proven with the floor, and its
//     proof made without the floor is refused on chain (#4, the proof does not verify against min_hr)
// Refused submissions are sent anyway (simulation would stop them first) with a hand-built footprint, so the refusal is a
// failed transaction anyone can look up. Needs the Stellar CLI key run-corredor and circuits/build_v2/run_v2.zkey.
// node server/e2e-v2.mjs
import { execFileSync } from "node:child_process";
import { Keypair, Networks, Operation, SorobanDataBuilder, TransactionBuilder, nativeToScVal, rpc, xdr, Address } from "@stellar/stellar-sdk";
import { REGISTRY_V2, chainIdV2, explainV2, openTxV2, readSpansV2, send, submitTxV2 } from "../web/src/registry-v2.js";
import { proveV2 } from "../circuits/prove-v2.mjs";
import { pacedRun } from "../circuits/samples.mjs";

const RPC = new rpc.Server("https://soroban-testnet.stellar.org");
const kp = Keypair.fromSecret(process.env.SECRET_RUN_CORREDOR ?? execFileSync("stellar", ["keys", "show", "run-corredor"], { encoding: "utf8" }).trim());
const me = kp.publicKey();
const sign = (tx) => { const t = TransactionBuilder.fromXDR(tx.toXDR(), Networks.TESTNET); t.sign(kp); return t.toXDR(); };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const results = {};

const now = Math.floor(Date.now() / 1000);
const day = 86400, t_start = now - 2 * day, t_end = now + day;
const yesterday = Math.floor((now - day) / 3600) * 3600; // an hour boundary yesterday
const terms = { goal_m: 40000, t_start, t_end, vmax10: 50 };

async function open(extra) {
  const r = await send(sign(await openTxV2(me, { ...terms, ...extra }, "e2e-v2 (no escrow)")));
  log("opened challenge", chainIdV2(r.value), `(app id ${r.value})`, extra, r.hash);
  return { id: chainIdV2(r.value), hash: r.hash };
}

async function submit(id, p) {
  const r = await send(sign(await submitTxV2(me, id, p.public, p.proof)));
  log(`  accepted: ${p.public.meters} m, span ${p.public.startMin}..${p.public.endMin}; challenge now`, r.value.proven_m, "m, met", r.value.met, r.hash);
  return r.hash;
}

/** Sends a submit that simulation would refuse, with its footprint built by hand, and returns the failed tx's hash. */
async function submitRefused(id, p) {
  const sim = await submitTxV2(me, id, p.public, p.proof).then(() => null, (e) => e);
  log("  simulation says:", explainV2(sim));
  const key = (name, v) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(REGISTRY_V2).toScAddress(), key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name), v]), durability: xdr.ContractDataDurability.persistent }));
  const instance = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(REGISTRY_V2).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent }));
  const entry = (await RPC.getLedgerEntries(instance)).entries[0];
  const code = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: entry.val.contractData.val.instance.executable.wasmHash }));
  const u64 = (v) => nativeToScVal(BigInt(v), { type: "u64" });
  const data = new SorobanDataBuilder()
    .setReadOnly([instance, code, key("Challenge", u64(id)), key("Run", xdr.ScVal.scvBytes(Buffer.from(p.public.commit, "hex"))), key("Spans", u64(id))])
    .setResources(150_000_000, 40_000, 2_000)
    .setResourceFee(20_000_000)
    .build();
  const account = await RPC.getAccount(me);
  const args = [u64(id), xdr.ScVal.scvBytes(Buffer.from(p.public.commit, "hex")), nativeToScVal(p.public.meters, { type: "u32" }), u64(p.public.startMin), u64(p.public.endMin),
    xdr.ScVal.scvMap(["a", "b", "c"].map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: xdr.ScVal.scvBytes(Buffer.from(p.proof[k], "hex")) })))];
  const tx = new TransactionBuilder(account, { fee: "21000000", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.invokeContractFunction({ contract: REGISTRY_V2, function: "submit", args }))
    .setSorobanData(data).setTimeout(120).build();
  tx.sign(kp);
  const sent = await RPC.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("not even accepted into the ledger: " + sent.errorResult?.toXDR("base64"));
  for (let i = 0; i < 60; i++) {
    const r = await RPC.getTransaction(sent.hash);
    if (r.status === "SUCCESS") throw new Error(`expected a refusal but ${sent.hash} succeeded`);
    if (r.status === "FAILED") {
      let why = "failed";
      try { why = r.resultXdr.result().results()[0].tr().invokeHostFunctionResult().switch().name; } catch { /* other result shape */ }
      log(`  refused on chain (${why}):`, sent.hash);
      return sent.hash;
    }
    await new Promise((s) => setTimeout(s, 1000));
  }
  throw new Error("not confirmed " + sent.hash);
}

log("registry v2", REGISTRY_V2, "runner", me);
// 1 + 2: two runs at different hours, then one overlapping the first
const c1 = await open({ min_hr: 0 });
results.open1 = c1.hash;
const base = { tStart: t_start, tEnd: t_end, vmax10: 50, challenge: c1.id };
const runA = await proveV2(pacedRun(yesterday + 8 * 3600, 3000, 330, { step: 5 }), base);
const runB = await proveV2(pacedRun(yesterday + 18 * 3600, 2500, 330, { step: 5 }), base);
const runC = await proveV2(pacedRun(yesterday + 8 * 3600 + 600, 2000, 300, { step: 5 }), base);
log("proved A, B, C in", runA.ms, runB.ms, runC.ms, "ms");
results.acceptedA = await submit(c1.id, runA);
results.acceptedB = await submit(c1.id, runB);
results.refusedOverlap = await submitRefused(c1.id, runC);
log("  spans on chain:", JSON.stringify(await readSpansV2(c1.id, me)));

// 3: a heart-rate floor of 140 bpm
const c2 = await open({ min_hr: 140 });
results.open2 = c2.hash;
const hrBase = { ...base, challenge: c2.id };
const car = pacedRun(yesterday + 12 * 3600, 3000, 330, { step: 5, hr: false });
try { await proveV2(car, { ...hrBase, minHr: 140 }); throw new Error("a file without heart rate proved a 140 bpm floor"); }
catch (e) { if (/heart rate proved/.test(e.message)) throw e; log("  no-HR file with the 140 bpm floor: cannot be proven (" + String(e.message).split("\n")[0].slice(0, 80) + ")"); }
const noHr = await proveV2(car, { ...hrBase, minHr: 0 });
results.refusedNoHr = await submitRefused(c2.id, noHr);
const withHr = await proveV2(pacedRun(yesterday + 14 * 3600, 3000, 330, { step: 5 }), { ...hrBase, minHr: 140 });
log("  a run with heart rate, average", withHr.hrAvg, "bpm");
results.acceptedHr = await submit(c2.id, withHr);
console.log(JSON.stringify({ registry: REGISTRY_V2, challenges: [c1.id, c2.id], ...results }, null, 1));
process.exit(0);
