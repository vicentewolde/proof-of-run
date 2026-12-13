// node --test server/runner.test.mjs
// Owner sessions (wallet signature), the SSRF guard, the result-page matching, organizer attestations, the Strava
// history summary and the JPEG metadata stripping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { makeChallenge } from "./names.mjs";
import { ownerSessions, SESSION_TTL } from "./owner.mjs";
import { checkUrl, isBlockedIp, resolvePublic, safeFetch } from "./safe-fetch.mjs";
import { checkPage, fmtTime, pageText, parseTime } from "./match.mjs";
import { attestHash, checkResultInput, commitment, resultRoutes } from "./results.mjs";
import { cleanActivity, raceDistance, summarize } from "./history.mjs";
import { stripJpeg } from "./media.mjs";

class Bad extends Error {}
const server = Keypair.random(), user = Keypair.random(), other = Keypair.random();
const publicUrl = "https://run.example", home = "run.example";
const signed = (xdr, ...kps) => { const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET); for (const k of kps) tx.sign(k); return tx.toXDR(); };
const challenge = (kp, o = {}) => makeChallenge({ address: kp.publicKey(), serverKp: server, home, ...o }).xdr;

// ---------- owner sessions ----------
test("an owner session needs the account's own signature, once", () => {
  const o = ownerSessions({ serverKey: () => server, publicUrl, Bad });
  const xdr = signed(challenge(user), user);
  const s = o.open(user.publicKey(), xdr);
  assert.match(s.token, /^[\w-]{40,}$/);
  assert.equal(o.check(s.token, user.publicKey()), true);
  assert.throws(() => o.open(user.publicKey(), xdr), (e) => e.status === 401 && /already used/.test(e.message)); // replay
  assert.throws(() => o.check(s.token, other.publicKey()), (e) => e.status === 403);                             // another account
  assert.throws(() => o.check("nope", user.publicKey()), (e) => e.status === 401);
  assert.throws(() => o.check(undefined, user.publicKey()), (e) => e.status === 401);
});

test("an owner session is refused for a challenge signed by someone else, for another address, or unsigned", () => {
  const o = ownerSessions({ serverKey: () => server, publicUrl, Bad });
  assert.throws(() => o.open(user.publicKey(), signed(challenge(user), other)), (e) => e.status === 401 && /not signed by this account/.test(e.message));
  assert.throws(() => o.open(other.publicKey(), signed(challenge(user), user)), (e) => e.status === 401);
  assert.throws(() => o.open(user.publicKey(), challenge(user)), (e) => e.status === 401);
  // a challenge made by another server key (not ours)
  const foreign = makeChallenge({ address: user.publicKey(), serverKp: other, home }).xdr;
  assert.throws(() => o.open(user.publicKey(), signed(foreign, user)), (e) => e.status === 401 && /not issued by this server/.test(e.message));
  assert.throws(() => o.open("GABC", "x"), (e) => e.status === 400);
});

test("an owner session expires", () => {
  let now = 1_800_000_000;
  const o = ownerSessions({ serverKey: () => server, publicUrl, Bad, now: () => now });
  const s = o.open(user.publicKey(), signed(challenge(user, { now }), user));
  now += SESSION_TTL - 1;
  assert.equal(o.check(s.token, user.publicKey()), true);
  now += 2;
  assert.throws(() => o.check(s.token, user.publicKey()), (e) => e.status === 401 && /expired/.test(e.message));
});

// ---------- SSRF guard ----------
test("private, loopback, link-local, CGNAT and reserved addresses are blocked", () => {
  for (const ip of ["127.0.0.1", "127.8.9.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "100.100.1.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1",
    "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:7f00:1", "64:ff9b::10.0.0.1", "2001:db8::1", "not-an-ip", ""]) {
    assert.equal(isBlockedIp(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "200.1.2.3", "2606:4700::1111", "::ffff:8.8.8.8"]) assert.equal(isBlockedIp(ip), false, ip);
});

test("only public http(s) links on standard ports", () => {
  assert.equal(checkUrl("https://results.example.com/maraton?x=1").hostname, "results.example.com");
  for (const bad of ["ftp://x.com/a", "file:///etc/passwd", "gopher://x.com", "javascript:alert(1)", "http://localhost/", "http://127.0.0.1/", "http://[::1]/", "http://10.0.0.5/admin",
    "http://169.254.169.254/latest/meta-data/", "http://user:pw@x.com/", "http://x.com:8080/", "http://printer.local/", "https://dell-t3600.taila131c0.ts.net:10000/", "http://2130706433/", "http://0x7f000001/", "not a url"]) {
    assert.throws(() => checkUrl(bad), Error, bad);
  }
});

test("a hostname is refused when any of its DNS answers is private", async () => {
  const fake = (answers) => async () => answers.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  assert.equal((await resolvePublic("ok.example", fake(["93.184.216.34"]))).address, "93.184.216.34");
  await assert.rejects(resolvePublic("evil.example", fake(["93.184.216.34", "127.0.0.1"])), /not public/);
  await assert.rejects(resolvePublic("evil.example", fake(["::1"])), /not public/);
  await assert.rejects(resolvePublic("gone.example", async () => { throw new Error("ENOTFOUND"); }), /could not find/);
});

test("safeFetch never connects to a local server, directly or through DNS", async () => {
  let hits = 0;
  const srv = createServer((_q, r) => { hits++; r.end("secret"); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const port = srv.address().port;
  try {
    await assert.rejects(safeFetch(`http://127.0.0.1:${port}/`), /standard web ports|not public/);
    await assert.rejects(safeFetch("http://127.0.0.1/"), /not public/);
    await assert.rejects(safeFetch("http://rebind.example/", { lookup: async () => [{ address: "127.0.0.1", family: 4 }] }), /not public/);
    assert.equal(hits, 0);
  } finally { srv.close(); }
});

// ---------- matching ----------
test("times are read in the usual formats and normalised to h:mm:ss", () => {
  assert.equal(parseTime("3:15:22"), 11722);
  assert.equal(parseTime("03:15:22"), 11722);
  assert.equal(parseTime("3:15:22.4"), 11722);
  assert.equal(parseTime("3h15m22s"), 11722);
  assert.equal(parseTime("3h 15m 22s"), 11722);
  assert.equal(parseTime("45:12"), 2712);
  assert.equal(parseTime("0:45:12"), 2712);
  for (const bad of ["", "abc", "3:75:00", "3:15:61", "99:99", null]) assert.equal(parseTime(bad), null, String(bad));
  assert.equal(fmtTime(11722), "3:15:22");
  assert.equal(fmtTime(2712), "0:45:12");
});

const TABLE = `<html><head><title>Resultados Maratón de Santiago 2025</title><script>var x = "Vicente Wolde 3:15:22";</script></head><body>
<table><tr><th>Pos</th><th>Nombre</th><th>Tiempo chip</th></tr>
<tr><td>411</td><td>P&Eacute;REZ, Juan</td><td>3:14:59</td></tr>
<tr><td>412</td><td>WOLDE, Vicente Andr&eacute;s</td><td>M40</td><td>03:15:22.4</td></tr>
<tr><td>413</td><td>Soto, Mar&iacute;a</td><td>3:15:40</td></tr></table></body></html>`;

test("a results table row with the name and the chip time verifies", () => {
  const r = checkPage(pageText(Buffer.from(TABLE), "text/html; charset=utf-8"), { name: "Vicente Wolde", time: "3:15:22" });
  assert.equal(r.nameFound, true);
  assert.equal(r.timeFound, true);
  assert.equal(r.verified, true);
  assert.match(r.snippet, /wolde, vicente/);
  // accents and case do not matter
  assert.equal(checkPage(pageText(TABLE), { name: "maria SOTO", time: "3:15:40" }).verified, true);
  assert.equal(checkPage(pageText(TABLE), { name: "Juan Pérez", time: "3:14:59" }).verified, true);
  // one second off is fine (rounding); a minute off is not
  assert.equal(checkPage(pageText(TABLE), { name: "Vicente Wolde", time: "3:15:23" }).verified, true);
  assert.equal(checkPage(pageText(TABLE), { name: "Vicente Wolde", time: "3:16:22" }).verified, false);
});

test("the name or the time alone, a script tag, or far apart do not verify", () => {
  const text = pageText(TABLE);
  assert.deepEqual(pick(checkPage(text, { name: "Ana Rojas", time: "3:15:22" })), [false, true, false]);
  assert.deepEqual(pick(checkPage(text, { name: "Vicente Wolde", time: "2:59:59" })), [true, false, false]);
  // only inside <script>: not visible text
  assert.equal(checkPage(pageText("<p>Results</p><script>Vicente Wolde 3:15:22</script>"), { name: "Vicente Wolde", time: "3:15:22" }).nameFound, false);
  // both on the page but far apart (another row's time)
  const far = `<p>Vicente Wolde</p>${"<p>other runner 4:01:00</p>".repeat(40)}<p>3:15:22</p>`;
  assert.deepEqual(pick(checkPage(pageText(far), { name: "Vicente Wolde", time: "3:15:22" })), [true, true, false]);
  // a part of a longer word is not the name ("Woldemar")
  assert.equal(checkPage("Woldemar Vicentes 3:15:22", { name: "Vicente Wolde", time: "3:15:22" }).nameFound, false);
  function pick(r) { return [r.nameFound, r.timeFound, r.verified]; }
});

test("a JSON results API works too", () => {
  const json = JSON.stringify({ results: [{ bib: 1234, name: "Vicente Wolde", chip: "03:15:22", gun: "03:16:01" }] });
  assert.equal(checkPage(pageText(Buffer.from(json), "application/json"), { name: "Vicente Wolde", time: "3:15:22" }).verified, true);
});

// ---------- results: input, commitment, attestation ----------
test("result input is checked", () => {
  const ok = { race: "Maratón de Santiago 2025", date: "2025-04-27", distance_m: 42195, time: "3:15:22", url: "https://results.example.com/msa", nameOnResults: "Vicente Wolde" };
  const x = checkResultInput(ok);
  assert.equal(x.time, "3:15:22");
  assert.equal(x.time_s, 11722);
  for (const [k, v] of [["race", "x"], ["date", "2999-01-01"], ["date", "27/04/2025"], ["distance_m", 10], ["time", "fast"], ["url", "http://192.168.0.1/r"], ["url", "ftp://x.com"], ["nameOnResults", ""], ["bib", "<script>"]]) {
    assert.throws(() => checkResultInput({ ...ok, [k]: v }), Error, `${k}=${v}`);
  }
});

test("the commitment covers the result and the page hash", () => {
  const r = { owner: user.publicKey(), race: "MSA", date: "2025-04-27", distance_m: 42195, time: "3:15:22", url: "https://x.example/r", fetch: { sha256: "a".repeat(64), at: 1 } };
  const a = commitment(r).hash;
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(commitment({ ...r, time: "3:15:23" }).hash, a);
  assert.notEqual(commitment({ ...r, fetch: { sha256: "b".repeat(64), at: 1 } }).hash, a);
  assert.equal(JSON.parse(commitment(r).json).page_sha256, "a".repeat(64));
});

test("add a result, auto-verify it, and only a known organizer can attest with a signature bound to it", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "rop-results-"));
  const org = Keypair.random();
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(dataDir, "organizers.json"), JSON.stringify({ organizers: [{ address: org.publicKey(), name: "Maratón de Santiago" }] }));
  const owners = ownerSessions({ serverKey: () => server, publicUrl, Bad });
  let page = TABLE;
  const fetchPage = async (url) => ({ url, finalUrl: url, status: 200, contentType: "text/html", body: Buffer.from(page), truncated: false, sha256: "c".repeat(64), fetchedAt: 1_700_000_000 });
  const R = resultRoutes({ dataDir, publicUrl, Bad, serverKey: () => server, owners, fetchPage, log: () => {} });
  const tok = owners.open(user.publicKey(), signed(challenge(user), user)).token;
  const base = { token: tok, owner: user.publicKey(), race: "Maratón de Santiago 2025", date: "2025-04-27", distance_m: 42195, bib: "1234", url: "https://results.example.com/msa", nameOnResults: "Vicente Wolde" };

  await assert.rejects(R.api["POST /api/results"]({ ...base, token: "x", time: "3:15:22" }), (e) => e.status === 401);
  const otherTok = owners.open(other.publicKey(), signed(challenge(other), other)).token;
  await assert.rejects(R.api["POST /api/results"]({ ...base, token: otherTok, time: "3:15:22" }), (e) => e.status === 403);

  const auto = await R.api["POST /api/results"]({ ...base, time: "3:15:22" });
  assert.equal(auto.status, "auto");
  assert.equal(auto.check.verified, true);
  assert.equal(auto.fetch.sha256, "c".repeat(64));
  page = "<div id=\"root\"></div>";
  const pend = await R.api["POST /api/results"]({ ...base, race: "Sydney 10K", time: "45:12", distance_m: 10000 });
  assert.equal(pend.status, "pending");
  assert.equal(pend.check.reason, "js-app");

  // an unknown account cannot get an attestation challenge
  await assert.rejects(R.api["GET /api/results/attest-challenge"](null, new URLSearchParams({ organizer: other.publicKey(), owner: user.publicKey(), id: pend.id, decision: "confirm" })), (e) => e.status === 403);
  const q = (d, id = pend.id) => new URLSearchParams({ organizer: org.publicKey(), owner: user.publicKey(), id, decision: d });
  const { xdr } = await R.api["GET /api/results/attest-challenge"](null, q("confirm"));
  // signed by someone else
  await assert.rejects(R.api["POST /api/results/attest"]({ organizer: org.publicKey(), owner: user.publicKey(), id: pend.id, decision: "confirm", xdr: signed(xdr, other) }), (e) => e.status === 401);
  // a "confirm" signature cannot be used to reject, or for another result
  const { xdr: x2 } = await R.api["GET /api/results/attest-challenge"](null, q("confirm"));
  await assert.rejects(R.api["POST /api/results/attest"]({ organizer: org.publicKey(), owner: user.publicKey(), id: pend.id, decision: "reject", xdr: signed(x2, org) }), (e) => e.status === 401);
  const { xdr: x3 } = await R.api["GET /api/results/attest-challenge"](null, q("confirm", auto.id));
  await assert.rejects(R.api["POST /api/results/attest"]({ organizer: org.publicKey(), owner: user.publicKey(), id: pend.id, decision: "confirm", xdr: signed(x3, org) }), (e) => e.status === 401);
  // the right one
  const done = await R.api["POST /api/results/attest"]({ organizer: org.publicKey(), owner: user.publicKey(), id: pend.id, decision: "confirm", xdr: signed(xdr, org) });
  assert.equal(done.status, "organizer");
  assert.equal(done.attest.name, "Maratón de Santiago");
  assert.match(attestHash(done.commitment, org.publicKey(), done.attest.xdr), /^[0-9a-f]{64}$/);

  // owner-only delete
  await assert.rejects(R.api["POST /api/results/delete"]({ token: otherTok, owner: user.publicKey(), id: auto.id }), (e) => e.status === 403);
  assert.equal((await R.api["POST /api/results/delete"]({ token: tok, owner: user.publicKey(), id: auto.id })).ok, true);
  const list = await R.api["GET /api/results"](null, new URLSearchParams({ owner: user.publicKey() }));
  assert.equal(list.results.length, 1);
  assert.equal(list.organizers[0].name, "Maratón de Santiago");
});

test("a page that fails to load leaves the link saved as pending", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "rop-results-"));
  const owners = ownerSessions({ serverKey: () => server, publicUrl, Bad });
  const R = resultRoutes({ dataDir, publicUrl, Bad, serverKey: () => server, owners, fetchPage: async () => { throw new Error("the page took too long to answer"); }, log: () => {} });
  const tok = owners.open(user.publicKey(), signed(challenge(user), user)).token;
  const r = await R.api["POST /api/results"]({ token: tok, owner: user.publicKey(), race: "Sydney Marathon", date: "2025-08-31", distance_m: 42195, time: "3:20:00", url: "https://results.example.com/syd", nameOnResults: "Vicente Wolde" });
  assert.equal(r.status, "pending");
  assert.equal(r.check.reason, "fetch-failed");
});

// ---------- Strava history ----------
test("the Strava history keeps a summary only and finds PRs and races", () => {
  const t = Date.UTC(2024, 3, 7) / 1000;
  const rows = [
    [1, t, "Run", 42195, 11722, 120, 1],
    [2, t + 86400 * 30, "Run", 10050, 2712, 40, 0, { "5K": 1300, "10K": 2700, Bogus: 3 }],
    [3, Date.UTC(2023, 5, 1) / 1000, "Ride", 50000, 6000, 500, 0],
    [4, Date.UTC(2023, 6, 1) / 1000, "Run", 21100, 6000, 80, 1],
    ["x", "not a date", "Run", 1, 1, 1, 0],
    [5, t, "Run", 5e9, 1, 1, 0],
  ].map(cleanActivity).filter(Boolean);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[1][7], { "5k": 1300, "10k": 2700 }); // unknown keys dropped, renamed
  const s = summarize(rows, t + 86400 * 31);
  assert.equal(s.count, 4);
  assert.equal(s.sports.run.count, 3);
  assert.equal(s.sports.bike.km, 50);
  assert.equal(s.years[0].year, 2024);
  assert.equal(s.years[0].run_km, 52.2);
  assert.equal(s.prs.marathon.s, 11722);
  assert.equal(s.prs.half.s, 6000);
  assert.equal(s.prs["10k"].s, 2700);
  assert.equal(s.races.length, 2);
  assert.equal(raceDistance(21300), "half");
  assert.equal(raceDistance(15000), null);
  assert.equal(JSON.stringify(s).includes("latlng") || JSON.stringify(s).includes("polyline"), false);
});

// ---------- JPEG metadata ----------
test("EXIF (and GPS in it) is stripped from a JPEG", () => {
  const seg = (marker, payload) => { const b = Buffer.alloc(4 + payload.length); b[0] = 0xff; b[1] = marker; b.writeUInt16BE(payload.length + 2, 2); payload.copy(b, 4); return b; };
  const exif = seg(0xe1, Buffer.from("Exif\0\0GPSLatitude=-33.45;GPSLongitude=-70.66"));
  const app0 = seg(0xe0, Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0", "binary"));
  const sof = seg(0xc0, Buffer.from([8, 0, 20, 0, 30, 1, 1, 0x11, 0]));
  const com = seg(0xfe, Buffer.from("taken at home"));
  const sos = Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 1, 2, 3, 0xff, 0xd9]);
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8]), app0, exif, com, sof, sos]);
  const { jpeg, w, h } = stripJpeg(jpg);
  assert.equal(w, 30);
  assert.equal(h, 20);
  assert.equal(jpeg.includes("GPSLatitude"), false);
  assert.equal(jpeg.includes("taken at home"), false);
  assert.equal(jpeg.includes("JFIF"), true);
  assert.throws(() => stripJpeg(Buffer.from("GIF89a....")), /not a JPEG/);
});
