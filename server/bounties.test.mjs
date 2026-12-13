// node --test server/bounties.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bountyIdOf, checkLogoImage, completes, finishersOf, MAX_LOGO_BYTES, og, planPayout, singleOk, ttFits } from "./bounties.mjs";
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

test("goal modes: total adds runs up, single needs one proof ≥ the goal, a time trial needs its own short window", () => {
  const R = "GRUNNER";
  const base = { id: 7, goal_m: 10000, t_start: 1000, t_end: 1000 + 7 * 86400 };
  const c = { met: true, runner: R, escrow: "bounty:7", goal_m: 10000, t_start: base.t_start, t_end: base.t_end, vmax10: 50, runs: 2, proven_m: 10400 };
  const p = { runner: R };
  assert.equal(completes({ ...base }, p, c), true); // total
  assert.equal(completes({ ...base, mode: "single" }, p, c), false); // two runs, no proof of 10 km on record
  assert.equal(completes({ ...base, mode: "single" }, { ...p, best_m: 10100 }, c), true); // one proof carried 10.1 km
  assert.equal(completes({ ...base, mode: "single" }, p, { ...c, runs: 1 }), true); // met in one proof
  assert.equal(singleOk({ goal_m: 10000 }, { best_m: 9999 }, { runs: 3 }), false);
  const tt = { ...base, mode: "tt", time_s: 1500, vmax10: 60 };
  const attempt = { ...c, vmax10: 60, t_start: 5000, t_end: 5000 + 60 + 1500 + 120 };
  assert.equal(ttFits(tt, attempt), true);
  assert.equal(completes(tt, p, attempt), true);
  assert.equal(completes(tt, p, { ...attempt, t_end: attempt.t_start + 4000 }), false); // the window is longer than the target
  assert.equal(completes(tt, p, { ...attempt, vmax10: 50 }), false); // not the bounty's pace limit
  assert.equal(ttFits(tt, { t_start: base.t_end - 100, t_end: base.t_end + 1580 }), false); // ends after the bounty
  assert.equal(completes({ ...base, mode: "single" }, { ...p, via: "event" }, { ...c, escrow: "event:3" }), true); // event attendees: as before
});

test("brand logos: PNG or JPEG bytes only, not too large", () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
  assert.equal(checkLogoImage(`data:image/png;base64,${png.toString("base64")}`).ext, "png");
  assert.equal(checkLogoImage(`data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString("base64")}`).ext, "jpg");
  assert.equal(checkLogoImage(""), null);
  assert.throws(() => checkLogoImage(`data:image/svg+xml;base64,${Buffer.from("<svg onload=alert(1)>").toString("base64")}`), /PNG or JPEG/);
  assert.throws(() => checkLogoImage(`data:image/png;base64,${Buffer.from("<svg onload=alert(1)>").toString("base64")}`), /not a PNG/);
  assert.throws(() => checkLogoImage(`data:image/png;base64,${Buffer.concat([png, Buffer.alloc(MAX_LOGO_BYTES)]).toString("base64")}`), /too large/);
});
