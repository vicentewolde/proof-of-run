import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chatRoutes } from "./coach-chat.mjs";

class Bad extends Error {}
const lab = {
  state: () => ({ fitness: { vdot: 54.4, anchor: { dist: "garmin" }, source: "garmin", paces: {} }, prediction: null, goal: null, race: null, load: null, readiness: {}, volume: {}, guards: {}, recent: [] }),
  plan: () => ({ plan: { weeks: [{ start: "2026-12-14", days: [] }, { start: "2026-12-21", days: [{ date: "2026-12-22", type: "threshold", km: 9 }] }] }, view: { week: { start: "2026-12-14" } }, log: [], prefs: { longDay: 0 } }),
  setPrefs: (p) => ({ prefs: { longDay: p.longDay ?? 0 }, plan: { peakKm: 100, weeks: [{}, { days: [{ date: "2026-12-26", type: "long", km: 20 }] }] } }),
  auto: async () => null,
};

test("chat: runs the tool loop, keeps the transcript as returned, reports plan changes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chat-")); mkdirSync(join(dir, "lab"));
  const bodies = [];
  const replies = [
    { stop_reason: "tool_use", content: [{ type: "thinking", thinking: "", signature: "s1" }, { type: "tool_use", id: "t1", name: "get_athlete_state", input: {} }, { type: "tool_use", id: "t2", name: "set_preferences", input: { longDay: 6 } }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "Listo: tirada larga el sábado." }] },
  ];
  const fetchImpl = async (url, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => replies.shift() }; };
  const r = chatRoutes({ dataDir: dir, Bad, lab, allow: (b) => { if (b.token !== "ok") throw new Bad("no"); }, key: () => "k", fetchImpl });
  await assert.rejects(r["POST /api/lab/chat"]({ token: "x", message: "hola" }), /no/);
  const out = await r["POST /api/lab/chat"]({ token: "ok", message: "Pásame la larga al sábado" });
  assert.equal(out.reply, "Listo: tirada larga el sábado."); assert.equal(out.plan, true);
  assert.equal(bodies.length, 2);
  const second = bodies[1].messages;
  assert.equal(second[1].content[0].signature, "s1", "assistant content replayed unchanged");
  assert.deepEqual(second[2].content.map((c) => c.tool_use_id), ["t1", "t2"], "all results of a round in one user message");
  assert.match(JSON.parse(second[2].content[1].content).nextWeekAfter[0], /long 20/);
  assert.equal(bodies[0].model, "claude-opus-5-5"); assert.equal(bodies[0].system[0].cache_control.type, "ephemeral");
  const h = await r["POST /api/lab/chat/history"]({ token: "ok" });
  assert.deepEqual(h.messages.map((m) => m.role), ["user", "assistant"]); assert.equal(h.messages[0].text, "Pásame la larga al sábado");
});

test("chat: each runner talks to his own coach; non-owners get a daily cap", async () => {
  const root = mkdtempSync(join(tmpdir(), "chat-"));
  const labA = { ...lab, dir: join(root, "a") }, labB = { ...lab, dir: join(root, "b") };
  mkdirSync(labA.dir); mkdirSync(labB.dir);
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] }) });
  const r = chatRoutes({ dataDir: root, Bad, allow: (b) => (b.address === "A" ? labA : labB), isOwner: (a) => a === "A", daily: 2, key: () => "k", fetchImpl });
  await r["POST /api/lab/chat"]({ address: "A", message: "hola, soy A" });
  await r["POST /api/lab/chat"]({ address: "B", message: "hola, soy B" });
  assert.deepEqual((await r["POST /api/lab/chat/history"]({ address: "B" })).messages.map((m) => m.text), ["hola, soy B", "ok"]);
  await r["POST /api/lab/chat"]({ address: "B", message: "otra" });
  await assert.rejects(r["POST /api/lab/chat"]({ address: "B", message: "y otra" }), (e) => e.status === 429);
  for (let i = 0; i < 3; i++) await r["POST /api/lab/chat"]({ address: "A", message: `owner ${i}` }); // the owner has no cap
});

test("chat: real token usage is charged to the runner; past his monthly money the coach stops, the owner keeps going", async () => {
  const { aiBudget } = await import("./ai-budget.mjs");
  const root = mkdtempSync(join(tmpdir(), "chat-"));
  const labA = { ...lab, dir: join(root, "a"), address: "A" }, labB = { ...lab, dir: join(root, "b"), address: "B" };
  mkdirSync(labA.dir); mkdirSync(labB.dir);
  // each answer: 50k output tokens on Opus 5.5 = $1
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "ok" }], usage: { input_tokens: 0, output_tokens: 50_000 } }) });
  const budget = aiBudget({ monthlyUsd: 100, personUsd: 2, isOwner: (w) => w === "A" });
  const r = chatRoutes({ dataDir: root, Bad, allow: (b) => (b.address === "A" ? labA : labB), isOwner: (a) => a === "A", daily: 30, key: () => "k", budget, fetchImpl });
  await r["POST /api/lab/chat"]({ address: "B", message: "1" });
  await r["POST /api/lab/chat"]({ address: "B", message: "2" });
  await assert.rejects(r["POST /api/lab/chat"]({ address: "B", message: "3" }), (e) => e.status === 429 && /allowance/.test(e.message));
  for (let i = 0; i < 3; i++) await r["POST /api/lab/chat"]({ address: "A", message: `owner ${i}` });
  const u = await r["POST /api/lab/ai-usage"]({ address: "A" });
  assert.equal(u.usd, 5); assert.deepEqual(u.who.map((x) => [x.who, x.usd]), [["A", 3], ["B", 2]]);
  await assert.rejects(r["POST /api/lab/ai-usage"]({ address: "B" }), (e) => e.status === 403);
});
