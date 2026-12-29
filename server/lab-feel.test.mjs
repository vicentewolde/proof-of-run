import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { labRoutes } from "./coach-lab.mjs";

const G = "GD2MCESI2DMMOU4F2SI6ZHDZDDCN5LA7PMKUVZSKTKVGU5RLTCNIK5GN";
function setup(now, wellness = {}) {
  const dir = mkdtempSync(join(tmpdir(), "lab-")), lab = join(dir, "lab");
  mkdirSync(lab, { recursive: true });
  writeFileSync(join(lab, "wellness.json"), JSON.stringify(wellness));
  writeFileSync(join(lab, "planned.json"), JSON.stringify({ "2026-12-27": { type: "easy", km: 8, pace: [282, 325], steps: [] } }));
  writeFileSync(join(lab, "activities.json"), JSON.stringify([{ id: "a1", date: "2026-12-27", start: "2026-12-27T08:00:00", distM: 8000, movingS: 2400, durS: 2400 }]));
  writeFileSync(join(lab, "fit.json"), JSON.stringify({ a1: { kind: "steady", v: 2 } }));
  const r = labRoutes({ dataDir: dir, Bad: class extends Error {}, owners: { check: () => true }, owner: () => G, key: () => null, now: () => now });
  return r;
}

test("asked on Telegram once, with the five buttons; a red recovery after the morning gets one alert", async () => {
  const now = Date.parse("2026-12-27T20:00:00Z"); // 17:00 in Chile
  const w = {};
  for (let i = 1; i <= 30; i++) w[new Date(Date.UTC(2026, 11, 27 - i)).toISOString().slice(0, 10)] = { rhr: 48, bb: 80, stress: 25 };
  w["2026-12-26"].stress = 50;
  w["2026-12-27"] = { rhr: 56, bb: 35, sleepS: 4.8 * 3600 };
  const r = setup(now, w);
  const L = r.athletes().find((x) => x.address === G).lab;
  const ask = L.feelAsk();
  assert.equal(ask.date, "2026-12-27");
  assert.match(ask.text, /Suave 8 km/);
  assert.deepEqual(ask.buttons.flat().map((b) => b.callback_data), [1, 2, 3, 4, 5].map((n) => `feel|2026-12-27|${n}`));
  L.markAsked("feel", ask.date);
  assert.equal(L.feelAsk(), null, "once per session");
  assert.equal(L.recoveryAlert("red"), null, "the morning message already said it");
  const alert = L.recoveryAlert("green");
  assert.match(alert, /Recuperación \d+\/100 hoy/);
  assert.equal(L.recoveryAlert("green"), null, "once a day");
});

test("how it felt: asked once after a session, saved from a tap, then shown with the session", async () => {
  const now = Date.parse("2026-12-27T20:00:00Z");
  const r = setup(now);
  const call = (b) => r["POST /api/lab/feel"]({ token: "t", address: G, ...b });
  // the owner's lab
  assert.ok(r["POST /api/lab/feel"]);
  await assert.rejects(call({ date: "2026-12-27", n: 7 }));
  await assert.rejects(call({ date: "2026-11-01", n: 3 }));
  const out = await call({ date: "2026-12-27", n: 4 });
  assert.deepEqual(out, { date: "2026-12-27", feel: 4, label: "duro" });
  const s = (await r["POST /api/lab/sessions"]({ token: "t", address: G, days: 3 })).sessions.find((x) => x.date === "2026-12-27");
  assert.equal(s.feel, 4);
});

test("the check before a run: asked once on a run day, each tap ticks its row, the last one answers", async () => {
  const now = Date.parse("2026-12-28T11:00:00Z"); // 8:00 in Chile, Monday
  const dir = mkdtempSync(join(tmpdir(), "lab-")), lab = join(dir, "lab");
  mkdirSync(lab, { recursive: true });
  writeFileSync(join(lab, "wellness.json"), "{}");
  writeFileSync(join(lab, "activities.json"), "[]");
  writeFileSync(join(lab, "others.json"), JSON.stringify([{ id: "g1", date: "2026-12-28", start: "2026-12-28T07:00:00", kind: "strength", durS: 2400 }]));
  writeFileSync(join(lab, "plan.json"), JSON.stringify({ paces: { easy: [282, 325], threshold: 245 }, weeks: [{ start: "2026-12-28", days: [
    { date: "2026-12-28", type: "threshold", title: "Threshold", km: 10, steps: [{ kind: "reps", n: 3, distM: 1600, pace: "threshold", restS: 60 }], gym: { min: 30, kind: "A" } }] }] }));
  const r = labRoutes({ dataDir: dir, Bad: class extends Error {}, owners: { check: () => true }, owner: () => G, key: () => null, now: () => now });
  const L = r.athletes().find((x) => x.address === G).lab;
  assert.equal(L.plan().view.today.gym.done, true, "the watch has a gym session today");
  const ask = L.checkAsk();
  assert.equal(ask.date, "2026-12-28");
  assert.equal(ask.buttons.length, 4, "legs, mood, pain, and sleep: no sleep from the watch");
  assert.equal(ask.buttons[2][2].callback_data, "chk|2026-12-28|pain|3");
  L.markAsked("check", ask.date);
  assert.equal(L.checkAsk(), null, "once a day");
  assert.throws(() => L.setCheck("2026-12-27", "legs", 1), /another day/);
  let out = L.setCheck("2026-12-28", "legs", 3);
  assert.equal(out.done, false); assert.match(out.buttons[0][2].text, /^✅ Pesadas/);
  L.setCheck("2026-12-28", "mood", 1); L.setCheck("2026-12-28", "sleep", 1);
  out = L.setCheck("2026-12-28", "pain", 2);
  assert.equal(out.done, true); assert.equal(out.verdict.level, "easy");
  assert.match(out.text, /Hoy suave .*molestia/);
});

test("delete all my data: a runner's lab folder goes at once; the owner's cannot be deleted from the app", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lab-"));
  const R = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
  const r = labRoutes({ dataDir: dir, Bad: class extends Error {}, owners: { check: () => true }, owner: () => G, key: () => null, now: () => Date.now() });
  mkdirSync(join(dir, "labs", R), { recursive: true });
  writeFileSync(join(dir, "labs", R, "profile.json"), "{}");
  writeFileSync(join(dir, "labs", R, "garmin.json"), "{}");
  const { existsSync } = await import("node:fs");
  assert.deepEqual(await r["POST /api/lab/forget"]({ token: "t", address: R }), { forgotten: true });
  assert.equal(existsSync(join(dir, "labs", R)), false);
  await assert.rejects(r["POST /api/lab/forget"]({ token: "t", address: G }), /owner/);
});
