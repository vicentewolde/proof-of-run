import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { bearer, clientIp, deviceRoutes, DEVICE_TTL, limiter, MAX_DEVICES, normCode } from "./devices.mjs";

class Bad extends Error {}
const A = Keypair.random().publicKey(), B = Keypair.random().publicKey();
// owner sessions stand-in: "ok-<address>" is a live session of that address
const owners = { check(token, address) { if (token !== `ok-${address}`) throw Object.assign(new Bad("sign in again"), { status: 401 }); return true; } };
const req = (ip = "1.2.3.4", token) => ({ socket: { remoteAddress: ip }, headers: token ? { authorization: `Bearer ${token}` } : {} });
function setup() {
  let t = 1_800_000_000;
  const dir = mkdtempSync(join(tmpdir(), "rop-dev-"));
  const d = deviceRoutes({ dataDir: dir, Bad, owners, now: () => t });
  return { d, dir, tick: (s) => (t += s) };
}

test("pair → claim → me, one use, token stored hashed", async () => {
  const { d, dir } = setup();
  await assert.rejects(d.api["POST /api/devices/pair"]({ token: "nope", address: A }, null, req()), /sign in/);
  const { code } = await d.api["POST /api/devices/pair"]({ token: `ok-${A}`, address: A }, null, req());
  assert.match(code, /^[a-z2-9]{12}$/);
  const c = await d.api["POST /api/devices/claim"]({ code: code.toUpperCase().replace(/(.{4})/g, "$1-"), label: "Pixel <b>" }, null, req());
  assert.equal(c.address, A);
  assert.ok(c.token.length >= 40);
  await assert.rejects(d.api["POST /api/devices/claim"]({ code }, null, req()), /expired or was already used/);
  const me = await d.api["GET /api/devices/me"](null, null, req("1.2.3.4", c.token));
  assert.equal(me.address, A);
  assert.equal(me.label, "Pixel b");
  const file = readFileSync(join(dir, "devices.json"), "utf8");
  assert.ok(!file.includes(c.token), "the token itself is never stored");
  assert.ok(!file.includes(code));
});

test("codes expire, tokens expire after 30 days, revoke and unlink", async () => {
  const { d, tick } = setup();
  const p1 = await d.api["POST /api/devices/pair"]({ token: `ok-${A}`, address: A }, null, req());
  tick(11 * 60);
  await assert.rejects(d.api["POST /api/devices/claim"]({ code: p1.code }, null, req()), /expired/);
  const p2 = await d.api["POST /api/devices/pair"]({ token: `ok-${A}`, address: A }, null, req());
  const c = await d.api["POST /api/devices/claim"]({ code: p2.code }, null, req());
  const list = await d.api["POST /api/devices/list"]({ token: `ok-${A}`, address: A });
  assert.equal(list.devices.length, 1);
  assert.equal(list.devices[0].expires - list.devices[0].created, DEVICE_TTL);
  // B's session cannot revoke A's phones
  assert.equal((await d.api["POST /api/devices/revoke"]({ token: `ok-${B}`, address: B, id: c.id })).revoked, 0);
  assert.equal((await d.api["POST /api/devices/revoke"]({ token: `ok-${A}`, address: A, id: c.id })).revoked, 1);
  await assert.rejects(d.api["GET /api/devices/me"](null, null, req("1.2.3.4", c.token)), /no longer linked/);
  // a fresh one expires by itself
  const p3 = await d.api["POST /api/devices/pair"]({ token: `ok-${A}`, address: A }, null, req());
  const c3 = await d.api["POST /api/devices/claim"]({ code: p3.code }, null, req());
  tick(DEVICE_TTL + 1);
  await assert.rejects(d.api["GET /api/devices/me"](null, null, req("1.2.3.4", c3.token)), /no longer linked/);
  // the phone signs itself out
  const p4 = await d.api["POST /api/devices/pair"]({ token: `ok-${A}`, address: A }, null, req());
  const c4 = await d.api["POST /api/devices/claim"]({ code: p4.code }, null, req());
  await d.api["POST /api/devices/unlink"](null, null, req("1.2.3.4", c4.token));
  await assert.rejects(d.api["GET /api/devices/me"](null, null, req("1.2.3.4", c4.token)), /no longer linked/);
});

test("runAllowed: no token passes, a token is held to its runner", async () => {
  const { d } = setup();
  const { code } = await d.api["POST /api/devices/pair"]({ token: `ok-${A}`, address: A }, null, req());
  const { token } = await d.api["POST /api/devices/claim"]({ code }, null, req());
  assert.equal(d.runAllowed(req(), B), true);
  assert.equal(d.runAllowed(req("1.2.3.4", token), A), true);
  assert.throws(() => d.runAllowed(req("1.2.3.4", token), B), /another runner/);
  assert.throws(() => d.runAllowed(req("1.2.3.4", "x".repeat(43)), A), /no longer linked/);
});

test("claims are rate limited per IP, and at most MAX_DEVICES phones stay linked", async () => {
  const { d } = setup();
  for (let i = 0; i < 10; i++) await assert.rejects(d.api["POST /api/devices/claim"]({ code: "aaaaaaaaaaaa" }, null, req("9.9.9.9")), /expired/);
  await assert.rejects(d.api["POST /api/devices/claim"]({ code: "aaaaaaaaaaaa" }, null, req("9.9.9.9")), /too many/);
  const tokens = [];
  for (let i = 0; i < MAX_DEVICES + 1; i++) {
    const { code } = await d.api["POST /api/devices/pair"]({ token: `ok-${A}`, address: A }, null, req(`5.5.5.${i}`));
    tokens.push((await d.api["POST /api/devices/claim"]({ code }, null, req(`6.6.6.${i}`))).token);
  }
  assert.equal((await d.api["POST /api/devices/list"]({ token: `ok-${A}`, address: A })).devices.length, MAX_DEVICES);
  assert.throws(() => d.check(tokens[0]), /no longer linked/);
});

test("helpers", () => {
  assert.equal(normCode(" AbCd-efgh-2345 "), "abcdefgh2345");
  assert.equal(bearer({ headers: { authorization: "Bearer abcdefghijklmnopqrstuvwxyz" } }), "abcdefghijklmnopqrstuvwxyz");
  assert.equal(bearer({ headers: {} }), null);
  assert.equal(clientIp({ socket: { remoteAddress: "127.0.0.1" }, headers: { "x-forwarded-for": "8.8.8.8, 10.0.0.1" } }), "8.8.8.8");
  assert.equal(clientIp({ socket: { remoteAddress: "8.8.4.4" }, headers: { "x-forwarded-for": "1.1.1.1" } }), "8.8.4.4");
  let t = 0; const hit = limiter(2, 10, () => t);
  assert.deepEqual([hit("k"), hit("k"), hit("k")], [true, true, false]);
  t = 11; assert.equal(hit("k"), true);
});

test("a code made on the server (link-phone) is claimed once, then gone", async () => {
  const { d, dir } = setup();
  const { createHash } = await import("node:crypto");
  const { writeFileSync } = await import("node:fs");
  const code = "abcdefghjkmn";
  writeFileSync(join(dir, "devices-pending.json"), JSON.stringify({ [createHash("sha256").update(code).digest("hex")]: { address: B, expires: 1_800_000_600, lab: "k".repeat(32) } }));
  const c = await d.api["POST /api/devices/claim"]({ code }, null, req());
  assert.equal(c.address, B);
  assert.equal(c.lab, "k".repeat(32));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "devices-pending.json"), "utf8")), {});
  await assert.rejects(d.api["POST /api/devices/claim"]({ code }, null, req()), /expired or was already used/);
});
