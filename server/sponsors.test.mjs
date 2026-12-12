// node --test server/sponsors.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { finished, payoutFor } from "./sponsors.mjs";
import { parseSponsor, sponsorEscrow } from "../escrow/tw.mjs";

test("payout is km proven × rate, floored to the cent", () => {
  assert.equal(payoutFor(10074, 1_000_000, 20), 10.07);
  assert.equal(payoutFor(10074, 500_000, 20), 5.03);
  assert.equal(payoutFor(999, 2_000_000, 20), 1.99);
  assert.equal(payoutFor(0, 1_000_000, 20), 0);
});

test("payout never passes the cap or the escrow's balance", () => {
  assert.equal(payoutFor(42195, 1_000_000, 20), 20);
  assert.equal(payoutFor(42195, 2_000_000, 50, 49.85), 49.85);
});

test("a challenge is over when met or past its deadline", () => {
  assert.equal(finished({ met: false, t_end: 100 }, 99), false);
  assert.equal(finished({ met: false, t_end: 100 }, 101), true);
  assert.equal(finished({ met: true, t_end: 100 }, 50), true);
});

test("the engagementId carries the pledge's terms", () => {
  const p = sponsorEscrow({ challengeId: 17, rateMicro: 500_000, cap: 20, sponsor: "GS", cause: "GC", judge: "GJ", approver: "GA", nonce: 42 });
  assert.equal(p.engagementId, "spon-17-500000-20-42");
  assert.deepEqual(parseSponsor(p.engagementId), { challengeId: 17, rateMicro: 500_000, cap: 20 });
  assert.equal(parseSponsor("rop-1000-1-2-50-9"), null);
  assert.deepEqual(p.roles, { approver: "GA", serviceProvider: "GS", platformAddress: "GJ", releaseSigner: "GJ", disputeResolver: "GJ", receiver: "GC" });
  assert.equal(p.amount, 20);
});
