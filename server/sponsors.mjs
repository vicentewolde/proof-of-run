// Sponsors per km: a friend or a brand backs a runner's challenge ("1 USDC per km you run, up to 20").
// The sponsor deposits the cap into its own Trustless Work single-release escrow (escrow/tw.mjs sponsorEscrow), signed
// in their wallet. Once the challenge is met or its deadline passes, the judge disputes it and resolves it with two
// distributions: km proven × rate, capped, to the beneficiary, and the rest back to the sponsor. The beneficiary pays
// per km proven whether or not the goal is met; the cap is the most the sponsor can end up paying. Pledges live in
// DATA_DIR/sponsors.json.
//
// The beneficiary (the escrow's receiver; "cause" in the stored record and the API for compatibility) is one of:
//   "cause"  one of the server's causes (the default: the cause the runner chose, else the first one);
//   "runner" the runner themself: a prize per km, to motivate a friend;
//   "custom" any other Stellar account with a USDC trustline (the page resolves a name or name*domain first).
//
// Roles: the judge key is release signer, platform and dispute resolver. Trustless Work refuses a dispute opened by the
// dispute resolver ("The dispute resolver cannot dispute the escrow"), so the approver, who opens the dispute, is a
// second key derived from the judge's secret (nothing new to store; friendbot funds it on first use, testnet only).
//
// server.mjs registers sponsorRoutes(...).api next to its own API and calls settleAll() from its judge loop.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { call, dispute, getEscrow, HORIZON, parseSponsor, resolve, sponsorEscrow, USDC } from "../escrow/tw.mjs";
import { judgeKey } from "../escrow/judge.mjs";
import { readChallenge } from "../web/src/registry.js";

const MAX_CAP = 1000, MAX_RATE = 100, MIN_RATE_MICRO = 10_000; // 0.01 USDC per km at least
const SR = "/escrow/single-release";

let FILE = null, store = { sponsors: {} };
const load = (dir) => {
  FILE = join(dir, "sponsors.json");
  store = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { sponsors: {} };
};
const save = () => writeFileSync(FILE, JSON.stringify(store, null, 1));
const text = (s) => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "");
const round7 = (x) => Math.round(x * 1e7) / 1e7;

let approverKp;
/** The sponsor escrows' approver: opens the dispute the judge then resolves. Derived from the judge's secret. */
export const approverKey = () =>
  (approverKp ??= Keypair.fromRawEd25519Seed(createHash("sha256").update("run-or-pay/sponsor-approver/").update(judgeKey().rawSecretKey()).digest()));
async function ensureAccount(kp) {
  if (await HORIZON.loadAccount(kp.publicKey()).then(() => true, () => false)) return;
  await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
}

/** What the cause gets: km proven × rate, floored to the cent, never above the cap or the escrow's balance. Pure. */
export function payoutFor(proven_m, rateMicro, cap, balance = cap) {
  const micro = Math.floor((proven_m * rateMicro) / 1000); // micro-USDC
  const cents = Math.min(Math.floor(micro / 10_000), cap * 100, Math.floor(round7(balance) * 100));
  return Math.max(0, cents) / 100;
}

/** Whether a challenge is over for its sponsors: met, or past its deadline. */
export const finished = (c, now = Date.now() / 1000) => Boolean(c.met || now > c.t_end);

const pub = (s) => ({
  contractId: s.contractId, challengeId: s.challengeId, sponsor: s.sponsor, ratePerKm: s.rateMicro / 1e6, cap: s.cap,
  cause: s.cause, beneficiary: s.beneficiary ?? { kind: "cause", label: null }, note: s.note, at: s.at,
  settlement: s.settlement?.resolveTx ? { payout: s.settlement.payout, back: s.settlement.back, proven_m: s.settlement.proven_m, disputeTx: s.settlement.disputeTx ?? null, resolveTx: s.settlement.resolveTx, at: s.settlement.at } : null,
});
const forChallenge = (id) => Object.values(store.sponsors).filter((s) => s.challengeId === id).sort((a, b) => a.at.localeCompare(b.at));
const summary = (list) => ({
  count: list.length,
  max: list.reduce((a, s) => a + s.cap, 0),
  paid: Math.round(list.reduce((a, s) => a + (s.settlement?.resolveTx ? s.settlement.payout : 0), 0) * 100) / 100,
});

/** Checks a sponsor escrow against the judge and, if given, the stored pledge. Returns the terms or throws. */
function check(e, judge, rec) {
  const r = e?.roles ?? {};
  const terms = parseSponsor(e?.engagementId);
  if (!e || !terms) throw new Error("not a Proof of Run sponsor escrow");
  if (r.approver !== approverKey().publicKey() || r.releaseSigner !== judge || r.disputeResolver !== judge || r.platformAddress !== judge)
    throw new Error("the judge does not hold this escrow's approver, release and dispute roles");
  if (Number(e.amount) !== terms.cap) throw new Error("the escrow's amount is not the pledge's cap");
  if (rec && (r.receiver !== rec.cause || r.serviceProvider !== rec.sponsor || terms.challengeId !== rec.challengeId || terms.rateMicro !== rec.rateMicro || terms.cap !== rec.cap))
    throw new Error("the escrow does not match the stored pledge");
  return terms;
}

/**
 * The API routes and the settlement. `need(ok, msg)` throws a 400, `isG` / `isC` check G… and C… addresses,
 * `causes` is the server's list of known causes, `causeOf(challengeId)` the cause a challenge's runner chose (or
 * null), and `noJudge` stops settleAll() from touching escrows (a test server).
 */
export function sponsorRoutes({ dataDir, need, isG, isC, causes, causeOf, noJudge }) {
  load(dataDir);
  const judge = () => judgeKey().publicKey();
  const defaultCause = (id) => causeOf(id) ?? causes[0]?.address;
  const causeInfo = (address) => ({ address, name: causes.find((x) => x.address === address)?.name ?? null });
  /** What kind of beneficiary `address` is for challenge `c`: "runner", "cause" (a known one) or "custom". */
  const kindOf = (address, c) => (address === c?.runner ? "runner" : causes.some((x) => x.address === address) ? "cause" : "custom");

  async function hasUsdc(address) {
    const acc = await HORIZON.loadAccount(address).catch(() => null);
    return Boolean(acc?.balances.some((x) => x.asset_code === "USDC" && x.asset_issuer === USDC.getIssuer()));
  }

  const busy = new Set();
  /** Settles one pledge whose challenge `c` is over: dispute, then resolve to the cause and the sponsor. */
  async function settleOne(rec, c, log = console.log) {
    if (busy.has(rec.contractId) || rec.settlement?.resolveTx) return;
    busy.add(rec.contractId);
    try {
      const kp = judgeKey();
      const e = await getEscrow(rec.contractId);
      check(e, kp.publicKey(), rec);
      if (e.flags?.resolved || e.flags?.released) {
        rec.settlement = { ...(rec.settlement ?? {}), done: "already settled on chain", at: new Date().toISOString() };
        return save();
      }
      const balance = round7(Number(e.balance));
      if (!(balance > 0)) return log(new Date().toISOString(), `sponsor ${rec.contractId}: nothing to settle (balance ${e.balance})`);
      const payout = payoutFor(c.proven_m, rec.rateMicro, rec.cap, balance);
      const back = round7(balance - payout);
      rec.settlement = { ...(rec.settlement ?? {}), proven_m: c.proven_m, payout, back };
      if (!e.flags?.disputed) {
        await ensureAccount(approverKey());
        const d = await dispute(rec.contractId, approverKey());
        rec.settlement.disputeTx = d.hash;
        save();
      }
      const distributions = [{ address: rec.cause, amount: payout }, { address: rec.sponsor, amount: back }].filter((d) => d.amount > 0);
      const r = await resolve(rec.contractId, distributions, kp);
      rec.settlement.resolveTx = r.hash;
      rec.settlement.at = new Date().toISOString();
      save();
      log(new Date().toISOString(), `sponsor ${rec.contractId} (challenge ${rec.challengeId}): ${payout} USDC to the cause, ${back} back to the sponsor (${r.hash})`);
    } finally { busy.delete(rec.contractId); }
  }

  /** The judge's half for sponsors: every pledge whose challenge is met or past its deadline gets settled. */
  async function settleAll({ log = console.log, force = false, only = null } = {}) {
    if (noJudge && !force) return;
    const open = Object.values(store.sponsors).filter((s) => !s.settlement?.resolveTx && !s.settlement?.done && (only == null || s.challengeId === only));
    for (const id of [...new Set(open.map((s) => s.challengeId))]) {
      let c;
      try { c = await readChallenge(id, judge()); } catch (e) { log(new Date().toISOString(), `sponsors of ${id}: ${e.message}`); continue; }
      if (!finished(c)) continue;
      for (const rec of open.filter((s) => s.challengeId === id)) {
        await settleOne(rec, c, log).catch((e) => log(new Date().toISOString(), `sponsor ${rec.contractId}: settlement failed (${e.message})`));
      }
    }
  }

  const api = {
    /** Step 1: the sponsor escrow, unsigned (the sponsor signs; nothing is deposited yet). */
    "POST /api/sponsors": async (b) => {
      const challengeId = Number(b.challengeId), rate = Number(b.ratePerKm), cap = Number(b.cap);
      need(Number.isInteger(challengeId) && challengeId > 0, "challengeId required");
      need(isG(b.sponsor), "sponsor must be a Stellar account (G...)");
      need(rate > 0 && rate <= MAX_RATE, `ratePerKm must be between 0 and ${MAX_RATE} USDC`);
      need(Number.isInteger(cap) && cap >= 1 && cap <= MAX_CAP, `cap must be a whole number of USDC from 1 to ${MAX_CAP}`);
      const note = text(b.note);
      need(note.length <= 80, "note: up to 80 characters");
      const c = await readChallenge(challengeId, judge()).catch(() => null);
      need(c, "challenge not found");
      need(!finished(c), "this challenge is already over");
      // beneficiary: { kind: "runner" } | { kind: "cause" | "custom", address }; causeAddress is the older form
      const ben = b.beneficiary ?? {};
      const cause = ben.kind === "runner" ? c.runner : ben.address ?? b.causeAddress ?? defaultCause(challengeId);
      need(isG(cause), "the beneficiary must be a Stellar account (G...)");
      need(cause !== b.sponsor, "the sponsor cannot be the beneficiary");
      need(await hasUsdc(cause), kindOf(cause, c) === "custom" ? "that account has no USDC trustline yet: it cannot receive USDC" : "the beneficiary has no USDC trustline yet");
      const rateMicro = Math.round(rate * 1e6);
      need(rateMicro >= MIN_RATE_MICRO, "ratePerKm must be at least 0.01 USDC");
      const payload = sponsorEscrow({ challengeId, rateMicro, cap, sponsor: b.sponsor, cause, judge: judge(), approver: approverKey().publicKey() });
      const r = await call("POST", "/deployer/single-release", payload);
      return { unsignedTransaction: r.unsignedTransaction, engagementId: payload.engagementId };
    },

    /** Step 2: deposit the cap (the sponsor signs the transfer). */
    "POST /api/sponsors/fund": async ({ contractId, sponsor }) => {
      need(isC(contractId) && isG(sponsor), "contractId and sponsor required");
      const e = await getEscrow(contractId);
      const t = (() => { try { return check(e, judge()); } catch (err) { need(false, err.message); } })();
      need(e.roles?.serviceProvider === sponsor, "not this sponsor's escrow");
      return { unsignedTransaction: (await call("POST", `${SR}/fund-escrow`, { contractId, signer: sponsor, amount: t.cap })).unsignedTransaction };
    },

    /** Step 3: once funded, remember it so the judge settles it with the challenge. */
    "POST /api/sponsors/confirm": async ({ contractId, note, label }) => {
      need(isC(contractId), "contractId required");
      if (store.sponsors[contractId]) return pub(store.sponsors[contractId]);
      const e = await getEscrow(contractId);
      let t;
      try { t = check(e, judge()); } catch (err) { need(false, err.message); }
      need(isG(e.roles?.serviceProvider) && isG(e.roles?.receiver), "the escrow has no sponsor or cause");
      need(Number(e.balance) >= t.cap, `not funded yet: ${Number(e.balance ?? 0)} of ${t.cap} USDC`);
      need(!e.flags?.disputed && !e.flags?.resolved && !e.flags?.released, "this escrow is already settled");
      const n = text(note);
      need(n.length <= 80, "note: up to 80 characters");
      const lb = text(label).slice(0, 60);
      const c = await readChallenge(t.challengeId, judge()).catch(() => null);
      const kind = kindOf(e.roles.receiver, c);
      const rec = { contractId, challengeId: t.challengeId, sponsor: e.roles.serviceProvider, rateMicro: t.rateMicro, cap: t.cap, cause: e.roles.receiver,
        beneficiary: { kind, label: kind === "custom" && lb ? lb : null }, note: n, at: new Date().toISOString() };
      store.sponsors[contractId] = rec;
      save();
      return pub(rec);
    },

    /** ?challenge=<id>: the pledges on one challenge. ?challenges=1,2,3: a count and a total per challenge (for cards). */
    "GET /api/sponsors": async (_b, q) => {
      // ?sponsor=G…: every pledge one account made, newest first (the app's "Mi agenda")
      if (q.get("sponsor")) {
        const who = q.get("sponsor");
        need(isG(who), "sponsor must be a Stellar account (G...)");
        return Object.values(store.sponsors).filter((s) => s.sponsor === who).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100)
          .map((s) => ({ ...pub(s), causeName: causeInfo(s.cause).name }));
      }
      if (q.get("challenges")) {
        const ids = q.get("challenges").split(",").map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 60);
        return Object.fromEntries(ids.map((id) => [id, forChallenge(id)]).filter(([, l]) => l.length).map(([id, l]) => [id, summary(l)]));
      }
      const id = Number(q.get("challenge"));
      need(Number.isInteger(id) && id > 0, "challenge required");
      const list = forChallenge(id);
      return {
        challengeId: id, cause: causeInfo(defaultCause(id)), causes: causes.map((x) => ({ id: x.id, name: x.name, address: x.address, about: x.about ?? null, demo: Boolean(x.demo) })),
        usdc: { code: "USDC", issuer: USDC.getIssuer() }, judge: judge(),
        rates: [0.5, 1, 2], caps: [10, 20, 50], minRate: MIN_RATE_MICRO / 1e6, maxRate: MAX_RATE, maxCap: MAX_CAP, ...summary(list), sponsors: list.map((s) => ({ ...pub(s), causeName: causeInfo(s.cause).name })),
      };
    },
  };

  return { api, settleAll };
}
