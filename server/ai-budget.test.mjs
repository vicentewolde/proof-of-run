import { test } from "node:test";
import assert from "node:assert/strict";
import { aiBudget, costOf } from "./ai-budget.mjs";

test("cost from usage: Opus 5.5 and Sonnet 5.5 prices, cache reads and writes", () => {
  assert.equal(costOf("claude-opus-5-5", { input_tokens: 1e6, output_tokens: 1e6 }), 24);
  assert.equal(costOf("claude-sonnet-5-5", { input_tokens: 1e6, output_tokens: 1e5 }), 3);
  assert.ok(Math.abs(costOf("claude-opus-5-5", { cache_read_input_tokens: 1e6, cache_creation_input_tokens: 1e6 }) - 5.2) < 1e-9);
  assert.equal(costOf("claude-opus-5-5", null), 0);
});

test("the owner is never stopped; a runner stops at his monthly allowance, everyone at the month's cap; the public plan by day", () => {
  let t = Date.parse("2026-12-28T12:00:00Z");
  const b = aiBudget({ monthlyUsd: 10, personUsd: 2, publicDailyUsd: 0.5, isOwner: (w) => w === "OWNER", now: () => t });
  const dollars = (usd) => ({ output_tokens: (usd / 20) * 1e6 });
  b.record("A", "claude-opus-5-5", dollars(1.9));
  assert.equal(b.check("A"), null);
  b.record("A", "claude-opus-5-5", dollars(0.2));
  assert.equal(b.check("A"), "person");
  assert.equal(b.check("B"), null);
  b.record("public", "claude-sonnet-5-5", { output_tokens: 60_000 });
  assert.equal(b.check("public"), "public");
  t += 86_400_000; // tomorrow: the public plan is back, A still out this month
  assert.equal(b.check("public"), null); assert.equal(b.check("A"), "person");
  b.record("OWNER", "claude-opus-5-5", dollars(50));
  assert.equal(b.check("B"), null, "the owner's own use does not count against the others");
  for (const w of ["C", "D", "E", "F"]) b.record(w, "claude-opus-5-5", dollars(1.95));
  assert.equal(b.check("B"), "month"); assert.equal(b.check("OWNER"), null);
  assert.equal(b.summary().others, 10.5); assert.equal(b.summary().usd, 60.5);
  t = Date.parse("2027-01-01T03:00:00Z"); // a new month starts from zero
  assert.equal(b.check("A"), null); assert.equal(b.summary().usd, 0);
});
