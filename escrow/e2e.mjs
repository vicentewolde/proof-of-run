// End to end on testnet, both endings of a challenge:
//   met:  stake 10 USDC -> open challenge -> prove the sample 10 km run in zero knowledge -> registry says met
//         -> the judge approves and releases -> the runner gets the stake back
//   fail: stake 10 USDC -> challenge whose deadline already passed -> the judge opens a dispute
//         -> the witness resolves it to the cause
//   node e2e.mjs [met|fail|both]
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { challengeEscrow, cliKey, deploy, ensureUsdc, fund, getEscrow, markDone, resolve, usdcBalance } from "./tw.mjs";
import { judge } from "./judge.mjs";
// this script drives registry v1 with the Stellar CLI (v1 arguments, v1 circuit); v1 ids are app ids as they are
import { REGISTRY_V1 as REGISTRY } from "../web/src/registry.js";

const CIRCUITS = new URL("../circuits/", import.meta.url).pathname;
const STAKE = 10;
const runner = cliKey("run-corredor"), judgeKp = cliKey("corre-juez"), witness = cliKey("run-testigo"), cause = cliKey("run-causa");
const step = (s) => console.log(`\n== ${s}`);

function invoke(source, fn, args) {
  const flat = Object.entries(args).flatMap(([k, v]) => [`--${k}`, typeof v === "object" ? JSON.stringify(v) : String(v)]);
  const out = execFileSync("stellar", ["contract", "invoke", "--id", REGISTRY, "--source", source, "--network", "testnet", "--", fn, ...flat], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return JSON.parse(out.trim().split("\n").pop());
}

async function stake(terms) {
  const { contractId } = await deploy(
    challengeEscrow({ terms, amount: STAKE, runner: runner.publicKey(), judge: judgeKp.publicKey(), witness: witness.publicKey() }),
    runner,
  );
  console.log("escrow", contractId);
  console.log("fund:", (await fund(contractId, STAKE, runner)).status);
  return contractId;
}

async function met() {
  step("MET: the runner proves 10 km and gets the stake back");
  const tStart = Date.parse("2026-12-08T00:00:00-03:00") / 1000, tEnd = Date.parse("2026-12-20T23:59:59-03:00") / 1000;
  const terms = { goal_m: 10000, t_start: tStart, t_end: tEnd, vmax10: 50 };
  const escrow = await stake(terms);
  const easy = invoke("run-corredor", "open", { runner: runner.publicKey(), ...terms, goal_m: 1000, escrow });
  console.log(`cheat: an easier 1 km challenge ${easy} on the same escrow -> judge says`, (await judge(easy, () => {})).why);
  const id = invoke("run-corredor", "open", { runner: runner.publicKey(), ...terms, escrow });
  console.log("challenge", id);
  console.log("judge before the run ->", (await judge(id, () => {})).action);

  execFileSync("node", ["prove-node.mjs", "sample-10k.gpx", String(id), String(tStart), String(tEnd), "50", "build/e2e.json"], { cwd: CIRCUITS, stdio: "ignore" });
  const f = JSON.parse(readFileSync(CIRCUITS + "build/e2e.json", "utf8"));
  const c = invoke("run-corredor", "submit", { id, commit: f.public.commit, meters: f.public.meters, proof: f.proof });
  console.log(`registry: ${c.proven_m} m proven, met=${c.met}`);
  console.log("runner marks done:", (await markDone(escrow, `run-registry ${REGISTRY} challenge ${id}`, runner)).status);

  const before = await usdcBalance(runner.publicKey());
  await judge(id);
  const after = await usdcBalance(runner.publicKey());
  console.log(`runner USDC ${before} -> ${after} (${(after - before).toFixed(4)})`);
  const e = await getEscrow(escrow);
  console.log("escrow flags", JSON.stringify(e.flags), "balance", e.balance);
}

async function fail() {
  step("FAIL: the deadline passes unmet and the stake goes to the cause");
  const now = Math.floor(Date.now() / 1000);
  const terms = { goal_m: 10000, t_start: now - 3 * 86400, t_end: now - 60, vmax10: 50 };
  const escrow = await stake(terms);
  const id = invoke("run-corredor", "open", { runner: runner.publicKey(), ...terms, escrow });
  console.log("challenge", id);
  await judge(id);
  const e = await getEscrow(escrow);
  const before = await usdcBalance(cause.publicKey());
  console.log("witness resolves to the cause:", (await resolve(escrow, [{ address: cause.publicKey(), amount: Number(e.balance ?? STAKE) }], witness)).status);
  const after = await usdcBalance(cause.publicKey());
  console.log(`cause USDC ${before} -> ${after} (${(after - before).toFixed(4)})`);
  console.log("judge afterwards ->", (await judge(id, () => {})).action);
}

step("accounts");
await ensureUsdc(runner, (await usdcBalance(runner.publicKey())) < 2 * STAKE ? "50" : "0");
await ensureUsdc(cause);
await ensureUsdc(judgeKp);
console.log("runner", runner.publicKey(), (await usdcBalance(runner.publicKey())), "USDC");

const which = process.argv[2] ?? "both";
if (which !== "fail") await met();
if (which !== "met") await fail();
process.exit(0);
