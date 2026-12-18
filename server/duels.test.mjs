// node --test server/duels.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { duelEscrow } from "../escrow/tw.mjs";
import { checkChallenge, checkEscrow, outcome, plan } from "./duels.mjs";

const A = "GA", B = "GB", CAUSE = "GC";

test("both met: each stake goes back, at once", () => {
  assert.deepEqual(plan([{ runner: A, met: true }, { runner: B, met: true }], CAUSE, false), [{ action: "release", to: A }, { action: "release", to: B }]);
  assert.equal(outcome([{ met: true }, { met: true }]), "draw");
});
test("A met, B missed: B's stake goes to A after the deadline, A's comes back", () => {
  assert.deepEqual(plan([{ runner: A, met: true }, { runner: B, met: false }], CAUSE, false), [{ action: "release", to: A }, { action: "wait", to: null }]);
  assert.deepEqual(plan([{ runner: A, met: true }, { runner: B, met: false }], CAUSE, true), [{ action: "release", to: A }, { action: "resolve", to: A }]);
  assert.equal(outcome([{ met: true }, { met: false }]), "won");
});
test("both missed: both stakes go to the cause", () => {
  assert.deepEqual(plan([{ runner: A, met: false }, { runner: B, met: false }], CAUSE, true), [{ action: "resolve", to: CAUSE }, { action: "resolve", to: CAUSE }]);
  assert.equal(outcome([{ met: false }, { met: false }]), "nobody");
});
test("nobody accepted: A's challenge settles like a normal one", () => {
  assert.deepEqual(plan([{ runner: A, met: false }], CAUSE, true), [{ action: "resolve", to: CAUSE }]);
  assert.deepEqual(plan([{ runner: A, met: true }], CAUSE, false), [{ action: "release", to: A }]);
  assert.equal(outcome([{ met: false }]), "solo-missed");
});

test("escrow and challenge checks refuse other terms, runners and roles", () => {
  const judge = Keypair.random().publicKey(), approver = Keypair.random().publicKey(), runner = Keypair.random().publicKey();
  const d = { id: "abcd2345", goal_m: 10000, t_end: 2000, vmax10: 50, stake: 10 };
  const side = { runner, t_start: 1000, escrow: "CESCROW" };
  const p = duelEscrow({ duelId: d.id, terms: { goal_m: 10000, t_start: 1000, t_end: 2000, vmax10: 50 }, amount: 10, runner, judge, approver, cause: CAUSE });
  const e = { engagementId: p.engagementId, roles: p.roles, amount: "10" };
  assert.equal(checkEscrow(e, d, side, judge, approver).duelId, d.id);
  assert.throws(() => checkEscrow(e, { ...d, goal_m: 5000 }, side, judge, approver), /terms/);
  assert.throws(() => checkEscrow(e, { ...d, id: "other123" }, side, judge, approver), /another duel/);
  assert.throws(() => checkEscrow(e, { ...d, stake: 20 }, side, judge, approver), /stake/);
  assert.throws(() => checkEscrow(e, d, { ...side, runner: Keypair.random().publicKey() }, judge, approver), /runner/);
  assert.throws(() => checkEscrow({ ...e, roles: { ...e.roles, disputeResolver: runner } }, d, side, judge, approver), /roles/);
  assert.throws(() => checkEscrow({ ...e, engagementId: "rop-10000-1000-2000-50-1" }, d, side, judge, approver), /not a Proof of Run duel/);
  const c = { runner, escrow: "CESCROW", goal_m: 10000, t_start: 1000, t_end: 2000, vmax10: 50 };
  assert.doesNotThrow(() => checkChallenge(c, d, side));
  assert.throws(() => checkChallenge({ ...c, goal_m: 1000 }, d, side), /terms/);
  assert.throws(() => checkChallenge({ ...c, escrow: "COTHER" }, d, side), /escrow/);
});
