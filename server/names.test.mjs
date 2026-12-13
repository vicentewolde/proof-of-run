// node --test server/names.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { checkName, federationServer, makeChallenge, nameRoutes, splitFederation, verifyChallenge } from "./names.mjs";

const server = Keypair.random(), user = Keypair.random(), other = Keypair.random();
const home = "run.example";
const signed = (xdr, ...kps) => { const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET); for (const k of kps) tx.sign(k); return tx.toXDR(); };

test("name rules", () => {
  assert.equal(checkName("  Vicente "), "vicente");
  for (const ok of ["abc", "a.b_c-1", "x".repeat(20), "run2025"]) assert.equal(checkName(ok), ok);
  for (const bad of ["ab", "x".repeat(21), "vi cente", "ñandú", "-abc", "abc.", "a*b", "admin", "judge", "", null]) assert.throws(() => checkName(bad), undefined, String(bad));
  assert.throws(() => checkName(Keypair.random().publicKey()), /reserved|20/);
});

test("a challenge signed by its account verifies", () => {
  const { xdr, nonce } = makeChallenge({ address: user.publicKey(), serverKp: server, home });
  const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
  assert.equal(tx.sequence, "0");
  assert.equal(tx.source, server.publicKey());
  assert.equal(verifyChallenge({ xdr: signed(xdr, user), address: user.publicKey(), serverPub: server.publicKey(), home }), nonce);
});

test("a challenge is refused when unsigned, signed by another key, for another address, or expired", () => {
  const now = 1_800_000_000;
  const { xdr } = makeChallenge({ address: user.publicKey(), serverKp: server, home, now });
  const v = (x, o = {}) => verifyChallenge({ xdr: x, address: user.publicKey(), serverPub: server.publicKey(), home, now, ...o });
  assert.throws(() => v(xdr), /not signed by this account/);
  assert.throws(() => v(signed(xdr, other)), /not signed by this account/);
  assert.throws(() => v(signed(xdr, user), { address: other.publicKey() }), /another account/);
  assert.throws(() => v(signed(xdr, user), { now: now + 301 }), /expired/);
  assert.throws(() => v(signed(xdr, user), { home: "evil.example" }), /another account or site/);
  assert.throws(() => v(signed(xdr, user), { serverPub: other.publicKey() }), /not issued by this server/);
  assert.throws(() => v("AAAA"), /not a valid transaction/);
});

test("a challenge forged by someone else (not the server's signature) is refused", () => {
  const now = Math.floor(Date.now() / 1000);
  const forged = new TransactionBuilder(new Account(server.publicKey(), "-1"), { fee: "100", networkPassphrase: Networks.TESTNET, timebounds: { minTime: now, maxTime: now + 300 } })
    .addOperation(Operation.manageData({ name: `${home} auth`, value: "x".repeat(64), source: user.publicKey() })).build();
  forged.sign(user);
  assert.throws(() => verifyChallenge({ xdr: forged.toXDR(), address: user.publicKey(), serverPub: server.publicKey(), home, now }), /server's signature/);
  // and a real transaction (sequence ≠ 0) is never a challenge
  const real = new TransactionBuilder(new Account(server.publicKey(), "41"), { fee: "100", networkPassphrase: Networks.TESTNET, timebounds: { minTime: now, maxTime: now + 300 } })
    .addOperation(Operation.manageData({ name: `${home} auth`, value: "x".repeat(64), source: user.publicKey() })).build();
  real.sign(server, user);
  assert.throws(() => verifyChallenge({ xdr: real.toXDR(), address: user.publicKey(), serverPub: server.publicKey(), home, now }), /sequence number 0/);
});

test("federation helpers", () => {
  assert.equal(federationServer('X=1\nFEDERATION_SERVER="https://a.com/federation"\n'), "https://a.com/federation");
  assert.equal(federationServer('FEDERATION_SERVER="http://a.com/f"'), null);
  assert.deepEqual(splitFederation("vicente*agentpey.com"), { name: "vicente", domain: "agentpey.com" });
  assert.equal(splitFederation("vicente"), null);
  assert.equal(splitFederation("*agentpey.com"), null);
  assert.equal(splitFederation("a*localhost"), null);
});

class Bad extends Error {}
test("claim, resolve, change, uniqueness and replay through the routes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "names-"));
  const fetchFn = async (url) => {
    if (String(url).includes("type=id")) return new Response("{}", { status: 404 });
    if (String(url).endsWith("/.well-known/stellar.toml")) return new Response('FEDERATION_SERVER="https://far.example/federation"');
    if (String(url).startsWith("https://far.example/federation")) return Response.json({ stellar_address: "bob*far.example", account_id: other.publicKey() });
    return new Response("", { status: 404 });
  };
  const n = nameRoutes({ dataDir: dir, publicUrl: "https://run.example:10000", Bad, serverKey: () => server, fetchFn });
  const q = (o) => new URLSearchParams(o);
  const claim = async (kp, name) => {
    const { xdr } = await n.api["GET /api/names/challenge"]({}, q({ address: kp.publicKey() }));
    return n.api["POST /api/names"]({ address: kp.publicKey(), name, xdr: signed(xdr, kp) });
  };
  assert.deepEqual(await claim(user, "Vicente"), { address: user.publicKey(), name: "vicente", federation: "vicente*run.example" });
  assert.equal((await n.api["GET /api/names/resolve"]({}, q({ q: "vicente" }))).address, user.publicKey());
  assert.equal((await n.api["GET /api/names/resolve"]({}, q({ q: "vicente*run.example" }))).address, user.publicKey());
  assert.equal((await n.api["GET /api/names/resolve"]({}, q({ q: "bob*far.example" }))).address, other.publicKey());
  await assert.rejects(claim(other, "vicente"), (e) => e.status === 409);
  // replay: the same signed challenge twice
  const { xdr } = await n.api["GET /api/names/challenge"]({}, q({ address: user.publicKey() }));
  await n.api["POST /api/names"]({ address: user.publicKey(), name: "vicho", xdr: signed(xdr, user) });
  await assert.rejects(n.api["POST /api/names"]({ address: user.publicKey(), name: "vicho2", xdr: signed(xdr, user) }), /already used/);
  // the old name is free again
  await assert.rejects(n.api["GET /api/names/resolve"]({}, q({ q: "vicente" })), (e) => e.status === 404);
  assert.deepEqual(await n.api["GET /api/names"]({}, q({ addresses: `${user.publicKey()},${other.publicKey()}` })), { [user.publicKey()]: { name: "vicho", source: "runorpay", federation: "vicho*run.example" } });
  // someone else's signature on my challenge
  const c2 = await n.api["GET /api/names/challenge"]({}, q({ address: user.publicKey() }));
  await assert.rejects(n.api["POST /api/names"]({ address: user.publicKey(), name: "hacked", xdr: signed(c2.xdr, other) }), (e) => e.status === 401);
});
