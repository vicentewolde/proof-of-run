// node --test server/bounties.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bountyIdOf, finishersOf, og, planPayout } from "./bounties.mjs";
import { rank } from "./ranking.mjs";
import { bountyEscrow, parseBounty } from "../escrow/tw.mjs";

const A = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", B = "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", C = "GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC";

test("the reward goes to the first finishers up to max, the rest back to the brand", () => {
  assert.deepEqual(planPayout({ finishers: [A, B, C], rewardCents: 200, max: 2, balance: 6 }), { paid: [{ address: A, amount: 2 }, { address: B, amount: 2 }], back: 2 });
  assert.deepEqual(planPayout({ finishers: [A], rewardCents: 200, max: 3, balance: 6 }), { paid: [{ address: A, amount: 2 }], back: 4 });
  assert.deepEqual(planPayout({ finishers: [], rewardCents: 500, max: 10, balance: 50 }), { paid: [], back: 50 });
});

test("never more than the balance", () => {
  assert.deepEqual(planPayout({ finishers: [A, B], rewardCents: 500, max: 2, balance: 7.5 }), { paid: [{ address: A, amount: 5 }, { address: B, amount: 2.5 }], back: 0 });
});

test("finishers in the order the server saw them, ties by who joined first", () => {
  const b = { participants: [
    { runner: A, joined: "2026-12-14T10:00:00Z", metAt: "2026-12-15T09:00:00Z" },
    { runner: B, joined: "2026-12-14T09:00:00Z" },
    { runner: C, joined: "2026-12-14T08:00:00Z", metAt: "2026-12-15T09:00:00Z" },
  ] };
  assert.deepEqual(finishersOf(b).map((p) => p.runner), [C, A]);
});

test("escrow strings and engagement ids", () => {
  assert.equal(bountyIdOf("bounty:12"), 12);
  assert.equal(bountyIdOf("event:12"), null);
  const p = bountyEscrow({ id: 7, terms: { goal_m: 21100, t_start: 100, t_end: 200 }, rewardCents: 500, max: 10, brand: A, name: "Lucky Run Store", judge: B, approver: C, nonce: "n1" });
  assert.equal(p.engagementId, "bnty-7-21100-100-200-500-10-n1");
  assert.equal(p.amount, 50);
  assert.deepEqual(parseBounty(p.engagementId), { id: 7, goal_m: 21100, t_start: 100, t_end: 200, rewardCents: 500, max: 10 });
  assert.equal(p.roles.receiver, A);
  assert.equal(p.roles.approver, C);
});

test("Open Graph title", () => {
  const b = { name: "Lucky Run Store", goal_m: 21100, rewardCents: 500, max: 10, t_start: 1797217200, t_end: 1797908400, status: "open", participants: [] };
  assert.equal(og(b).title, "Recompensa · 21,1 km · 5 USDC × 10 corredores · Lucky Run Store");
});

test("ranking: km proven, ties share a place, short addresses only", () => {
  const now = 2_000_000_000;
  const r = rank([
    { runner: A, proven_m: 5000, runs: 1, met: true, t_start: now - 86400, t_end: now - 10 },
    { runner: B, proven_m: 5000, runs: 2, met: true, t_start: now - 86400, t_end: now - 10 },
    { runner: C, proven_m: 9000, runs: 1, met: false, t_start: now - 40 * 86400, t_end: now - 35 * 86400 },
  ], { period: "week", now, address: B });
  assert.deepEqual(r.rows.map((x) => [x.rank, x.runner]), [[1, "GBBB…BBBB"], [1, "GAAA…AAAA"]]);
  assert.ok(r.rows[0].me);
  assert.equal(rank([{ runner: C, proven_m: 9000, runs: 1, met: false, t_start: now - 40 * 86400, t_end: now - 35 * 86400 }], { period: "all", now }).rows.length, 1);
});
