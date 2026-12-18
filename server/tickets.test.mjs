// node --test server/tickets.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spanEs, ticketCode, ticketText } from "./tickets.mjs";

test("ticket codes: RUN<id> / EVT<id>, at most 12 characters", () => {
  assert.equal(ticketCode("c", 11), "RUN11");
  assert.equal(ticketCode("e", 3), "EVT3");
  assert.equal(ticketCode("c", 123456789), "RUN123456789");
  assert.throws(() => ticketCode("c", 1234567890));
  assert.throws(() => ticketCode("c", -1));
});

test("what the wallet shows", () => {
  const t0 = Date.UTC(2026, 11, 14, 12) / 1000, t1 = Date.UTC(2026, 11, 20, 23) / 1000;
  assert.equal(spanEs(t0, t1), "14–20 dic");
  assert.equal(spanEs(t0, t0 + 3600), "14 dic");
  assert.equal(ticketText("c", { id: 11, goal_m: 70000, t_start: t0, t_end: t1 }).name, "Proof of Run · 70 km · 14–20 dic");
  const ev = ticketText("e", { name: "10K del parque", starts: t0, kind: "race", distance_m: 10000, place: "Parque Bicentenario", tz: "America/Santiago" });
  assert.equal(ev.name, "Proof of Run · 10K del parque · 14 dic");
  assert.match(ev.desc, /carrera de 10 km en Parque Bicentenario/);
});
