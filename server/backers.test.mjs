// node --test server/backers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bettable, closesAt, fate, outcome, payoutIf, payoutPer1, preview, split, winnerNow, winnersOf } from "./backers.mjs";

test("payoutIf: a bet's estimated payout matches the settlement split", () => {
  const pools = { yes: 1500, no: 500 }; // 15 USDC on YES, 5 on NO
  const mine = { side: "yes", cents: 1000 }; // 10 of the 15 on YES
  assert.ok(Math.abs(payoutIf(mine, "yes", pools) - (10 + (5 * 10) / 15)) < 1e-9);
  assert.equal(payoutIf(mine, "no", pools), 0);
  assert.equal(payoutIf({ side: "no", cents: 500 }, "no", pools), 20); // alone on NO: gets the whole YES side
  // nobody on the winning side: every bet goes back
  assert.equal(payoutIf({ side: "no", cents: 500 }, "yes", { yes: 0, no: 500 }), 5);
  // same as what split() pays: the winners' shares of the 5 USDC losing bet
  const got = split(5, [{ address: "A", cents: 1000 }, { address: "B", cents: 500 }]).find((r) => r.address === "A").amount;
  assert.ok(Math.abs(10 + got - payoutIf(mine, "yes", pools)) < 0.01);
  assert.equal(winnerNow({ met: true }), "yes");
  assert.equal(winnerNow({ met: false }), "no");
});
import { betEscrow, parseBet } from "../escrow/tw.mjs";

const H = 3600, D = 86400;

test("betting closes at half the window, or 24 h before the deadline if earlier", () => {
  assert.equal(closesAt({ t_start: 0, t_end: 7 * D }), 3.5 * D); // a week: half
  assert.equal(closesAt({ t_start: 0, t_end: 36 * H }), 12 * H); // 36 h: 24 h before the end comes first
  assert.equal(closesAt({ t_start: 0, t_end: 12 * 60 }), 6 * 60); // 12 min: half (the 24 h rule would close it before it opens)
  assert.equal(closesAt({ t_start: 100, t_end: 100 + 20 * H }), 100 + 10 * H);
});

test("open while not met and before the close", () => {
  const c = { t_start: 0, t_end: 1000, met: false };
  assert.equal(bettable(c, 499), true);
  assert.equal(bettable(c, 500), false);
  assert.equal(bettable({ ...c, met: true }, 10), false);
});

test("YES wins when met, NO after the deadline plus a grace minute", () => {
  assert.equal(outcome({ met: true, t_end: 100 }, 50), "yes");
  assert.equal(outcome({ met: false, t_end: 100 }, 150), null);
  assert.equal(outcome({ met: false, t_end: 100 }, 161), "no");
});

test("payout per 1 USDC and the preview", () => {
  assert.equal(payoutPer1(500, 300), 1.6);
  assert.equal(payoutPer1(0, 300), null);
  assert.equal(preview(500, 0, 300), 8); // alone on YES against 3 on NO: 5 + 3
  assert.equal(preview(100, 400, 500), 2); // 1 more on YES (5 total) against 5 on NO
});

test("a losing bet is split pro rata, cents floored, leftover to the largest winner", () => {
  assert.deepEqual(split(2, [{ address: "GA", cents: 300 }]), [{ address: "GA", amount: 2 }]);
  assert.deepEqual(split(10, [{ address: "GA", cents: 200 }, { address: "GB", cents: 100 }]), [{ address: "GA", amount: 6.67 }, { address: "GB", amount: 3.33 }]);
  assert.deepEqual(split(1, [{ address: "GA", cents: 100 }, { address: "GB", cents: 100 }, { address: "GC", cents: 100 }]), [{ address: "GA", amount: 0.34 }, { address: "GB", amount: 0.33 }, { address: "GC", amount: 0.33 }]);
  const s = split(7.3, [{ address: "GA", cents: 100 }, { address: "GB", cents: 500 }]);
  assert.equal(s.reduce((a, r) => a + r.amount, 0).toFixed(7), "7.3000000");
  assert.deepEqual(split(5, []), []);
});

test("winners are grouped by bettor", () => {
  const bets = [{ bettor: "GA", side: "yes", cents: 100 }, { bettor: "GB", side: "yes", cents: 500 }, { bettor: "GA", side: "yes", cents: 200 }, { bettor: "GC", side: "no", cents: 900 }];
  assert.deepEqual(winnersOf(bets, "yes"), [{ address: "GB", cents: 500 }, { address: "GA", cents: 300 }]);
});

test("each bet's fate", () => {
  const m = { winner: "yes", frozen: ["C1", "C2"], winnerCents: 300 };
  assert.equal(fate({ contractId: "C1", side: "yes" }, m), "won");
  assert.equal(fate({ contractId: "C2", side: "no" }, m), "lost");
  assert.equal(fate({ contractId: "C3", side: "no" }, m), "refund"); // confirmed after the settlement
  assert.equal(fate({ contractId: "C2", side: "no" }, { ...m, winnerCents: 0 }), "refund"); // nobody on YES
});

test("the engagementId carries the bet's terms", () => {
  const p = betEscrow({ challengeId: 17, side: "no", cents: 250, bettor: "GB", judge: "GJ", approver: "GA", nonce: 42 });
  assert.equal(p.engagementId, "bet-17-no-250-42");
  assert.deepEqual(parseBet(p.engagementId), { challengeId: 17, side: "no", cents: 250, nonce: 42 });
  assert.equal(parseBet("spon-1-2-3-4"), null);
  assert.deepEqual(p.roles, { approver: "GA", serviceProvider: "GB", platformAddress: "GJ", releaseSigner: "GJ", disputeResolver: "GJ", receiver: "GB" });
  assert.equal(p.amount, 2.5);
});
