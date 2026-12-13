import { test } from "node:test";
import assert from "node:assert/strict";
import { planWindow, validPlan } from "./coach-ai.mjs";

test("planWindow: start date and length, with the weekday of day 1", () => {
  assert.equal(planWindow(undefined), null);
  assert.deepEqual(planWindow({ start: "2026-12-14", days: 7 }), { start: "2026-12-14", days: 7, firstDay: "Monday 2026-12-14" });
  for (const bad of [{ start: "2026-02-30", days: 7 }, { start: "14-12-2026", days: 7 }, { start: "2026-12-14", days: 0 }, { start: "2026-12-14", days: 57 }, "x"]) {
    assert.throws(() => planWindow(bad));
  }
});

test("validPlan: five session types, old 'run' maps to easy, rest days carry no km", () => {
  const p = validPlan({
    read: "ok", pick: "push", why: "because",
    days: [
      { day: 1, type: "run", km: 5, pace: "6:00 /km", note: "easy" },
      { day: 2, type: "intervals", km: 7, pace: "4:30 /km", note: "6×800 m" },
      { day: 3, type: "rest", km: 4, pace: "x", note: "" },
      { day: 4, type: "tempo", km: 0.4, pace: "5:00 /km", note: "short" },
    ],
    tips: ["sleep"],
  }, () => 4);
  assert.deepEqual(p.days.map((d) => [d.type, d.km, d.pace]), [["easy", 5, "6:00 /km"], ["intervals", 7, "4:30 /km"], ["rest", 0, ""], ["tempo", 1, "5:00 /km"]]);
  assert.equal(validPlan({ read: "ok", pick: "push", why: "", days: [{ type: "sprint", km: 3 }], tips: [] }, () => 1), null);
  assert.equal(validPlan({ read: "ok", pick: "push", why: "", days: Array(10).fill({ type: "easy", km: 3, pace: "", note: "" }), tips: [] }, () => 4), null);
});
