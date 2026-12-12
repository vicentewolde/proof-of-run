// End to end through the server's HTTP API, doing exactly what the web app does, with testnet CLI keys standing in
// for the Varial wallet. Needs the server running.   node server/flow.mjs [met|fail|both] [http://localhost:8787]
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { TransactionBuilder } from "@stellar/stellar-sdk";
import { circuitInput, parseGpx } from "../circuits/gpx.mjs";
import { encodeProof, encodePublic } from "../circuits/encode.mjs";
import { cliKey } from "../escrow/tw.mjs";
import { NETWORK, openTx, send } from "../web/src/registry.js";

const snarkjs = createRequire(new URL("../circuits/", import.meta.url).pathname)("snarkjs");
const BASE = process.argv[3] ?? "http://localhost:8787";
const runner = cliKey("run-corredor"), witness = cliKey("run-testigo");
const CIRCUITS = new URL("../circuits/", import.meta.url).pathname;

async function api(path, body) {
  const r = await fetch(BASE + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json();
  if (!r.ok) throw new Error(`${path}: ${j.error}`);
  return j;
}
const signXdr = (x, kp) => { const tx = TransactionBuilder.fromXDR(x, NETWORK); tx.sign(kp); return tx.toXDR(); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(id, pred, what, secs = 90) {
  for (let i = 0; i < secs / 3; i++) { const c = await api(`/api/challenge?id=${id}`); if (pred(c)) return c; await sleep(3000); }
  throw new Error(`timed out waiting for ${what}`);
}

async function create(terms, destination) {
  const cfg = await api("/api/config");
  const dep = await api("/api/escrow", { runner: runner.publicKey(), terms, amount: 5, destination });
  const { contractId } = await api("/api/tw/send", { signedXdr: signXdr(dep.unsignedTransaction, runner) });
  const fund = await api("/api/escrow/fund", { contractId, runner: runner.publicKey(), amount: 5 });
  await api("/api/tw/send", { signedXdr: signXdr(fund.unsignedTransaction, runner) });
  const tx = await openTx(runner.publicKey(), terms, contractId);
  const { value: id } = await send(signXdr(tx.toXDR(), runner));
  await api("/api/challenges", { id, destination });
  console.log(`challenge ${id}, escrow ${contractId}, judge ${cfg.judge}`);
  return id;
}

async function met() {
  console.log("\n== met, through the API");
  const terms = { goal_m: 10000, t_start: Math.floor(Date.now() / 1000) - 60, t_end: Date.parse("2026-12-20T23:59:59-03:00") / 1000, vmax10: 50 };
  const cause = (await api("/api/config")).causes[0].address;
  const id = await create(terms, { kind: "cause", address: cause });
  const pts = parseGpx(readFileSync(CIRCUITS + "sample-10k.gpx", "utf8"));
  const { input } = circuitInput(pts, { goal: 1000, tStart: terms.t_start, tEnd: terms.t_end, vmax10: 50, challenge: id });
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, CIRCUITS + "build/run_js/run.wasm", CIRCUITS + "build/run.zkey");
  const pub = encodePublic(publicSignals);
  const r = await api("/api/runs", { id, public: pub, proof: encodeProof(proof) });
  console.log(`run verified: ${r.challenge.proven_m} m, met=${r.challenge.met}`);
  const again = await api("/api/runs", { id, public: pub, proof: encodeProof(proof) }).catch((e) => e.message);
  console.log("same run again ->", again);
  const done = await until(id, (c) => c.flags?.released, "the judge to release");
  console.log("judge released:", JSON.stringify(done.flags), "balance", done.balance);
}

async function fail() {
  console.log("\n== fail, through the API");
  const now = Math.floor(Date.now() / 1000);
  const terms = { goal_m: 5000, t_start: now - 86400, t_end: now - 30, vmax10: 50 };
  const cause = (await api("/api/config")).causes[0].address;
  const id = await create(terms, { kind: "cause", address: cause });
  await until(id, (c) => c.flags?.disputed, "the judge to open the dispute", 120);
  console.log("judge opened the dispute");
  const r = await api("/api/escrow/resolve", { id, witness: witness.publicKey() });
  await api("/api/tw/send", { signedXdr: signXdr(r.unsignedTransaction, witness) });
  const done = await until(id, (c) => c.flags?.resolved, "the resolution", 30);
  console.log("witness resolved:", JSON.stringify(done.flags));
}

const which = process.argv[2] ?? "both";
if (which !== "fail") await met();
if (which !== "met") await fail();
process.exit(0);
