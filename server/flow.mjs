// End to end through the server's HTTP API, doing exactly what the web app does, with testnet CLI keys standing in
// for the Varial wallet. Needs the server running.   node server/flow.mjs [met|fail|both|tt|v1] [http://localhost:8787]
// New challenges open in the current registry (v2); each run is proven with its challenge's own circuit and key
// (circuits/prove-app.mjs).
//   met: the sample 10 km run meets a 10 km goal; the same run again and another file of the same hours are refused
//        (v2: #6, overlaps); the judge releases the stake.
//   tt:  a time trial, "3 km in 20:00", proven with a generated 3.1 km run at 5:30 min/km that starts just after t_start.
//   v1:  the same "met" flow on registry v1, as for a challenge opened before the switch.
// RUNNER=<cli key> picks the runner (default run-corredor; it needs XLM and test USDC).
import { readFileSync } from "node:fs";
import { TransactionBuilder } from "@stellar/stellar-sdk";
import { parseGpx } from "../circuits/gpx.mjs";
import { pacedRun } from "../circuits/samples.mjs";
import { proveForChallenge } from "../circuits/prove-app.mjs";
import { goalLabel, ttTerms } from "../web/src/goals.js";
import { cliKey } from "../escrow/tw.mjs";
import { NETWORK, openTx, REGISTRIES, send } from "../web/src/registry.js";

const BASE = process.argv[3] ?? "http://localhost:8787";
const runner = cliKey(process.env.RUNNER ?? "run-corredor"), witness = cliKey("run-testigo");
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

async function create(terms, destination, extra = {}, reg) {
  const cfg = await api("/api/config");
  const dep = await api("/api/escrow", { runner: runner.publicKey(), terms, amount: 5, destination, ...extra });
  const { contractId } = await api("/api/tw/send", { signedXdr: signXdr(dep.unsignedTransaction, runner) });
  const fund = await api("/api/escrow/fund", { contractId, runner: runner.publicKey(), amount: 5 });
  await api("/api/tw/send", { signedXdr: signXdr(fund.unsignedTransaction, runner) });
  const tx = await openTx(runner.publicKey(), terms, contractId, reg);
  const { value: id } = await send(signXdr(tx.toXDR(), runner));
  await api("/api/challenges", { id, destination, ...extra });
  console.log(`challenge ${id} (registry ${(await api(`/api/challenge?id=${id}`)).registry}), escrow ${contractId}, judge ${cfg.judge}`);
  return id;
}

async function met(reg) {
  const v1 = reg?.circuit === 1;
  console.log(`\n== met, through the API${reg ? ` (registry ${reg.key})` : ""}`);
  // the sample run is dated Dec 8; the window opens a day before it so the same file proves on any day until Dec 20.
  // v2: 15 km, so the refusals below (the same run, another file of the same hours) happen before the goal is met
  const terms = { goal_m: v1 ? 10000 : 15000, t_start: Date.parse("2026-12-07T00:00:00-03:00") / 1000, t_end: Date.parse("2026-12-20T23:59:59-03:00") / 1000, vmax10: 50 };
  const cause = (await api("/api/config")).causes[0].address;
  const id = await create(terms, { kind: "cause", address: cause }, {}, reg);
  const c = await api(`/api/challenge?id=${id}`);
  const pts = parseGpx(readFileSync(CIRCUITS + "sample-10k.gpx", "utf8"));
  const p = await proveForChallenge(id, pts, c);
  console.log(`proved ${p.provable} m with the ${p.registry} circuit in ${p.ms} ms`);
  const r = await api("/api/runs", { id, public: p.public, proof: p.proof });
  console.log(`run verified: ${r.challenge.proven_m} m, met=${r.challenge.met}, tx ${r.hash}`);
  const again = await api("/api/runs", { id, public: p.public, proof: p.proof }).catch((e) => e.message);
  console.log("same run again ->", again);
  if (c.circuit === 2) {
    // another file of the same hours (the sample run without its first 5 s): a new commitment, the same hours
    const moved = pts.slice(5);
    const p2 = await proveForChallenge(id, moved, c);
    const overlap = await api("/api/runs", { id, public: p2.public, proof: p2.proof }).catch((e) => e.message);
    console.log("another file of the same hours ->", overlap);
    // a second run the next morning finishes the goal
    const p3 = await proveForChallenge(id, parseGpx(pacedRun(Date.parse("2026-12-09T08:00:00-03:00") / 1000, 6000, 330, { name: "Second run" })), c);
    const r3 = await api("/api/runs", { id, public: p3.public, proof: p3.proof });
    console.log(`second run (Dec 9 08:00): ${r3.challenge.proven_m} m, met=${r3.challenge.met}, tx ${r3.hash}`);
  }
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

async function timeTrial() {
  console.log("\n== time trial: 3 km in 20:00, through the API");
  const goal = { type: "tt", time_s: 20 * 60 };
  const terms = ttTerms({ goal_m: 3000, time_s: goal.time_s, vmax10: 50 });
  console.log(`window ${new Date(terms.t_start * 1000).toISOString()} .. ${new Date(terms.t_end * 1000).toISOString()} (${(terms.t_end - terms.t_start) / 60} min)`);
  const cause = (await api("/api/config")).causes[0].address;
  const id = await create(terms, { kind: "cause", address: cause }, { sport: "run", goal });
  const stored = await api(`/api/challenge?id=${id}`);
  console.log("label:", goalLabel(stored, "es"), "|", goalLabel(stored, "en"));
  // 3.1 km at 5:30 min/km (17:03), starting 90 s after the window opens: inside the 23-minute window
  const pts = parseGpx(pacedRun(terms.t_start + 90, 3100, 330, { name: "Time trial" }));
  console.log(`run ${new Date(pts[0].time * 1000).toISOString()} .. ${new Date(pts.at(-1).time * 1000).toISOString()}`);
  const p = await proveForChallenge(id, pts, stored);
  console.log("provable", p.provable, "m");
  const r = await api("/api/runs", { id, public: p.public, proof: p.proof });
  console.log(`run verified: ${r.challenge.proven_m} m of ${r.challenge.goal_m}, met=${r.challenge.met}, tx ${r.hash}`);
  return id;
}

const which = process.argv[2] ?? "both";
if (which === "tt") { await timeTrial(); process.exit(0); }
if (which === "v1") { await met(REGISTRIES.find((r) => r.key === "v1")); process.exit(0); }
if (which !== "fail") await met();
if (which !== "met") await fail();
process.exit(0);
