// The judge: the only key that can approve and release a challenge's escrow, and it only does so when the
// run registry (verified ZK proofs) says the challenge is met. It can never send the stake anywhere but the
// runner: the escrow's receiver is fixed at creation. After the deadline, an unmet challenge goes to dispute,
// and the witness (dispute resolver) sends the stake to the cause or the club pool.
//
//   node judge.mjs <challengeId>     judge one challenge once
import { approve, cliKey, dispute, getEscrow, parseTerms, release } from "./tw.mjs";
import { readChallenge, REGISTRY } from "../web/src/registry.js";

export { REGISTRY };
const JUDGE_KEY = "corre-juez";
let judgeKp;
export const judgeKey = () => (judgeKp ??= cliKey(JUDGE_KEY));

/** What the judge should do with this challenge and its escrow, and why. Pure, so it is easy to test. */
export function decide(c, escrow, judgeAddress, now = Math.floor(Date.now() / 1000)) {
  if (!escrow) return { action: "none", why: "escrow not found" };
  const r = escrow.roles ?? {};
  if (r.receiver !== c.runner) return { action: "none", why: "the escrow does not pay this challenge's runner" };
  const t = parseTerms(escrow.engagementId);
  if (!t) return { action: "none", why: "the escrow does not state its challenge terms" };
  if (t.goal_m !== c.goal_m || t.t_start !== c.t_start || t.t_end !== c.t_end || t.vmax10 !== c.vmax10 || (t.min_hr ?? 0) !== (c.min_hr ?? 0))
    return { action: "none", why: "the challenge's terms differ from the ones the stake was made for" };
  if (r.approver !== judgeAddress || r.releaseSigner !== judgeAddress) return { action: "none", why: "this judge does not hold the escrow's approver and release roles" };
  const f = escrow.flags ?? {};
  if (f.released || f.resolved) return { action: "none", why: "already settled" };
  if (f.disputed) return { action: "none", why: "in dispute: waiting for the witness" };
  if (c.met) return { action: "release", why: `met: ${c.proven_m} of ${c.goal_m} m proven in ${c.runs} run(s)` };
  if (now > c.t_end) return { action: "dispute", why: `deadline passed with ${c.proven_m} of ${c.goal_m} m` };
  return { action: "wait", why: `${c.proven_m} of ${c.goal_m} m so far` };
}

export async function judge(id, log = console.log) {
  const kp = judgeKey();
  const c = await readChallenge(id, kp.publicKey());
  const escrow = await getEscrow(c.escrow);
  const d = decide(c, escrow, kp.publicKey());
  log(`challenge ${id}: ${d.action} (${d.why})`);
  if (d.action === "release") {
    const milestone = escrow.milestones?.[0] ?? {};
    if (!milestone.approved && !milestone.flags?.approved) log("  approve:", (await approve(c.escrow, kp)).status);
    log("  release:", (await release(c.escrow, kp)).status);
  } else if (d.action === "dispute") {
    log("  dispute:", (await dispute(c.escrow, kp)).status);
  }
  return d;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await judge(process.argv[2] ?? "1");
}
