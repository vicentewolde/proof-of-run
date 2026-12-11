// node --test   (no network: only the judge's decision)
import test from "node:test";
import assert from "node:assert/strict";
import { decide } from "./judge.mjs";
import { parseTerms, termsId } from "./tw.mjs";

const JUDGE = "GJUDGE", RUNNER = "GRUNNER";
const terms = { goal_m: 10000, t_start: 1000, t_end: 2000, vmax10: 50 };
const challenge = (over = {}) => ({ runner: RUNNER, ...terms, proven_m: 0, runs: 0, met: false, escrow: "CESCROW", ...over });
const escrow = (over = {}) => ({
  engagementId: termsId(terms, 1),
  roles: { approver: JUDGE, releaseSigner: JUDGE, platformAddress: JUDGE, serviceProvider: RUNNER, receiver: RUNNER, disputeResolver: "GWITNESS" },
  flags: { disputed: false, released: false, resolved: false },
  ...over,
});

test("terms round-trip through the engagementId", () => {
  assert.deepEqual(parseTerms(termsId(terms, 42)), terms);
  assert.equal(parseTerms("something-else"), null);
});

test("a met challenge is released; an open one waits; a late one goes to dispute", () => {
  assert.equal(decide(challenge({ met: true, proven_m: 10074, runs: 1 }), escrow(), JUDGE, 1500).action, "release");
  assert.equal(decide(challenge({ proven_m: 4000 }), escrow(), JUDGE, 1500).action, "wait");
  assert.equal(decide(challenge({ proven_m: 4000 }), escrow(), JUDGE, 2001).action, "dispute");
});

test("an easier challenge pointing at the same stake is refused", () => {
  for (const over of [{ goal_m: 1000 }, { t_end: 9999 }, { t_start: 0 }, { vmax10: 255 }]) {
    assert.equal(decide(challenge({ ...over, met: true }), escrow(), JUDGE, 1500).action, "none", JSON.stringify(over));
  }
});

test("the judge only pays the challenge's runner and only escrows it controls", () => {
  assert.equal(decide(challenge({ met: true, runner: "GSOMEONE" }), escrow(), JUDGE, 1500).action, "none");
  assert.equal(decide(challenge({ met: true }), escrow(), "GOTHERJUDGE", 1500).action, "none");
  assert.equal(decide(challenge({ met: true }), escrow({ engagementId: "run-or-pay-1" }), JUDGE, 1500).action, "none");
});

test("settled or disputed escrows are left alone", () => {
  assert.equal(decide(challenge({ met: true }), escrow({ flags: { released: true } }), JUDGE, 1500).action, "none");
  assert.equal(decide(challenge({ met: true }), escrow({ flags: { resolved: true } }), JUDGE, 1500).action, "none");
  assert.equal(decide(challenge(), escrow({ flags: { disputed: true } }), JUDGE, 2001).action, "none");
});
