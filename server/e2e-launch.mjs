// End to end on testnet for the launch changes, through the server's HTTP API with a fresh friendbot account:
//  1. lenient mode: a challenge opened now whose window starts at 00:00 today; a run from earlier today (before the
//     challenge existed) is accepted on chain, and the judge's view still matches the escrow's terms
//  2. an all-day social event with a separate meeting time; the same run proven into it too (prove once, count everywhere:
//     each challenge gets its own proof of the same parsed route)
//  3. a linked phone: owner session (signed challenge), one-time pairing code, device token; the token proves for its own
//     runner only, is refused for another runner's challenge, and stops working once revoked
// Leaves a second all-day event and a 3-hour event joined but unproven (EXTRA=1), for the phone test in the browser.
//   node server/e2e-launch.mjs [http://localhost:8799]        (a test server: NO_JUDGE=1, its own DATA_DIR)
import { writeFileSync } from "node:fs";
import { Asset, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { parseGpx } from "../circuits/gpx.mjs";
import { pacedRun } from "../circuits/samples.mjs";
import { proveForChallenge } from "../circuits/prove-app.mjs";
import { NETWORK, openTx, send } from "../web/src/registry.js";

const BASE = process.argv[2] ?? "http://localhost:8799";
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const ok = (cond, what) => { if (!cond) throw new Error(`FAILED: ${what}`); log("ok:", what); };
async function api(path, body, headers = {}) {
  const r = await fetch(BASE + path, body ? { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) } : { headers });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`${path}: ${j.error}`), { status: r.status });
  return j;
}
const signXdr = (x, kp) => { const tx = TransactionBuilder.fromXDR(x, NETWORK); tx.sign(kp); return tx.toXDR(); };
const dayStart = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return Math.floor(x / 1000); };

const cfg = await api("/api/config");
ok(cfg.lenient === true, "/api/config says lenient (LENIENT defaults on)");
const kp = Keypair.random(), me = kp.publicKey();
log("fresh runner", me);
await fetch(`https://friendbot.stellar.org/?addr=${me}`);
{
  const acc = await horizon.loadAccount(me), usdc = new Asset("USDC", cfg.usdc.issuer);
  const tx = new TransactionBuilder(acc, { fee: "1000", networkPassphrase: NETWORK })
    .addOperation(Operation.changeTrust({ asset: usdc }))
    .addOperation(Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: "50", destination: me, destAsset: usdc, destMin: "0.0000001", path: [] }))
    .setTimeout(120).build();
  tx.sign(kp);
  await horizon.submitTransaction(tx);
  const b = (await horizon.loadAccount(me)).balances.find((x) => x.asset_code === "USDC");
  log("test USDC:", b?.balance);
}

// ---- 1. a lenient challenge: opened now, window from 00:00 today
const now = Math.floor(Date.now() / 1000), today0 = dayStart();
const terms = { goal_m: 6000, t_start: today0, t_end: dayStart(new Date(Date.now() + 3 * 86400e3)) - 1, vmax10: 50 };
const cause = cfg.causes[0].address, destination = { kind: "cause", address: cause };
const dep = await api("/api/escrow", { runner: me, terms, amount: 2, destination });
const { contractId } = await api("/api/tw/send", { signedXdr: signXdr(dep.unsignedTransaction, kp) });
const fund = await api("/api/escrow/fund", { contractId, runner: me, amount: 2 });
await api("/api/tw/send", { signedXdr: signXdr(fund.unsignedTransaction, kp) });
const { value: cid } = await send(signXdr((await openTx(me, terms, contractId)).toXDR(), kp));
await api("/api/challenges", { id: cid, destination });
log(`challenge ${cid}: window ${new Date(terms.t_start * 1000).toString().slice(0, 24)} → ${new Date(terms.t_end * 1000).toString().slice(0, 24)}, escrow ${contractId}`);

// a 4 km run that ended before the challenge existed (this morning)
const runStart = Math.max(today0 + 60, now - 3 * 3600);
const pts = parseGpx(pacedRun(runStart, 4000, 330, { name: "This morning" }));
ok(pts[pts.length - 1].time < now, `the run (${new Date(runStart * 1000).toTimeString().slice(0, 5)}) ended before the challenge was opened`);
const c = await api(`/api/challenge?id=${cid}`);
const p = await proveForChallenge(cid, pts, c);
const r = await api("/api/runs", { id: cid, public: p.public, proof: p.proof });
ok(r.challenge.proven_m > 3900, `earlier-today run accepted on chain: ${r.challenge.proven_m} m, tx ${r.hash}`);
const v = await api(`/api/challenge?id=${cid}`);
ok(v.judge && !/match/.test(v.judge.why ?? ""), `judge view consistent with the escrow terms (${v.judge.action}: ${v.judge.why})`);

// ---- 2. an all-day social event with a meeting time, joined, and the same run proven into it
async function event(name, starts, ends, meet, distance_m = 2000) {
  const ev = await api("/api/events", { organizer: me, name, kind: "social", starts, ends, meet, distance_m, public: false });
  const evTerms = { goal_m: ev.distance_m, t_start: ev.starts, t_end: ev.ends, vmax10: 50 };
  const { value: id } = await send(signXdr((await openTx(me, evTerms, `event:${ev.id}`)).toXDR(), kp));
  await api("/api/events/join", { id: ev.id, code: ev.code, runner: me, challengeId: id });
  log(`event ${ev.id} "${name}" ${new Date(starts * 1000).toTimeString().slice(0, 5)}–${new Date(ends * 1000).toTimeString().slice(0, 5)} meet ${meet ? new Date(meet * 1000).toTimeString().slice(0, 5) : "-"}: challenge ${id}`);
  return { ev, id };
}
const e1 = await event("Launch test, all day", today0, today0 + 86399, today0 + 7 * 3600);
ok(e1.ev.meet === today0 + 7 * 3600, "the event keeps its meeting time apart from the window");
await api("/api/events", { organizer: me, name: "bad meet", kind: "social", starts: today0, ends: today0 + 86399, meet: today0 + 90000, distance_m: 2000 })
  .then(() => ok(false, "a meeting time outside the window is refused"), (e) => ok(/meet/.test(e.message), "a meeting time outside the window is refused"));
const ce1 = await api(`/api/challenge?id=${e1.id}`);
const p1 = await proveForChallenge(e1.id, pts, ce1);
ok(p1.public.commit !== p.public.commit, "the same route gives another commitment in another challenge (seeded with the challenge id)");

// ---- 3. a linked phone
const { xdr } = await api(`/api/names/challenge?address=${me}`);
const sess = await api("/api/owner/session", { address: me, xdr: signXdr(xdr, kp) });
const pair = await api("/api/devices/pair", { token: sess.token, address: me });
const dev = await api("/api/devices/claim", { code: pair.code, label: "e2e" });
ok(dev.address === me, "pairing code → device token for this runner");
await api("/api/devices/claim", { code: pair.code }).then(() => ok(false, "a code works once"), (e) => ok(e.status === 401, "a code works once"));
const auth = { Authorization: `Bearer ${dev.token}` };
ok((await api("/api/devices/me", null, auth)).address === me, "/api/devices/me answers with the runner");
const r1 = await api("/api/runs", { id: e1.id, public: p1.public, proof: p1.proof }, auth);
ok(r1.challenge.met, `the phone (device token) proved the same run into the event: ${r1.challenge.proven_m} m, met, tx ${r1.hash}`);
// another runner's challenge: the token is refused before anything is sent
const someone = (await api("/api/recent")).rows.find((x) => x.runner !== me);
if (someone) await api("/api/runs", { id: someone.id, public: p1.public, proof: p1.proof }, auth).then(() => ok(false, "token held to its runner"), (e) => ok(e.status === 403, `the token cannot prove for another runner's challenge #${someone.id}`));
await api("/api/devices/revoke", { token: sess.token, address: me, id: dev.id });
await api("/api/devices/me", null, auth).then(() => ok(false, "revoked"), (e) => ok(e.status === 401, "a revoked token answers 401"));

// ---- leave two more events for the browser test (a run from ~1.5 h ago will fit the all-day one fully and the 3 h one partly)
const later = now - 90 * 60;
const e2 = await event("Phone test, all day", today0, today0 + 86399, today0 + 19 * 3600);
const e3 = await event("Phone test, 3 h", later + 12 * 60, later + 12 * 60 + 3 * 3600, later + 12 * 60);
// the run file and the throwaway testnet account go to OUT (a scratch directory), for the browser test
const out = process.env.OUT ?? (await import("node:os")).tmpdir();
writeFileSync(`${out}/e2e-launch-run.gpx`, pacedRun(later, 5000, 330, { name: "Phone test run" }));
writeFileSync(`${out}/e2e-launch.json`, JSON.stringify({ runner: me, secret: kp.secret(), challenge: cid, events: [e1, e2, e3].map((e) => ({ event: e.ev.id, challenge: e.id })) }), { mode: 0o600 });
log(`done: ${out}/e2e-launch.json and e2e-launch-run.gpx`);
process.exit(0); // snarkjs keeps worker threads alive
