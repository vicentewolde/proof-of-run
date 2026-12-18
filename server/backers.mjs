// Back a runner: a small yes/no market on one challenge, between friends ("¿Cumplirá?").
//
// On the public page /c/<id>, anyone puts USDC on YES (the runner meets the goal) or NO, while betting is open: until
// half of the challenge's window has passed, or 24 h before the deadline if that comes first (for windows of 24 h or
// less, only the half-window rule applies, or bets would close before they open). The runner may back themselves (YES)
// but never bet NO on themselves.
//
// Each bet is its own Trustless Work single-release escrow (escrow/tw.mjs betEscrow), deployed and funded in the
// bettor's wallet: receiver and service provider = the bettor; the judge key is release signer, platform and dispute
// resolver; the approver is the second judge key (sponsors.mjs approverKey: Trustless Work refuses a dispute opened by
// the dispute resolver). The judge loop calls settleAll(): once the challenge is met (YES wins) or its deadline has
// passed (NO wins),
//   - every winning bet is approved and released back to its bettor;
//   - every losing bet is disputed and resolved with one distribution per winner, pro rata to what each winner bet
//     (floored to the cent; the leftover goes to the largest winner);
//   - if nobody bet on the winning side, every losing bet is released back (a refund).
// The set of bets is frozen at the first settlement; a bet confirmed after that is simply released back. No fee
// beyond Trustless Work's 0.3%. Bets live in DATA_DIR/backers.json. Testnet money, a game between friends.
//
// server.mjs registers backerRoutes(...).api and calls settleAll() from its judge loop.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { approve, betEscrow, call, dispute, getEscrow, HORIZON, parseBet, release, resolve, USDC } from "../escrow/tw.mjs";
import { judgeKey } from "../escrow/judge.mjs";
import { readChallenge } from "../web/src/registry.js";
import { approverKey } from "./sponsors.mjs";

const SR = "/escrow/single-release";
const MIN_CENTS = 100, MAX_CENTS = 100_000; // 1 to 1000 USDC per bet
const GRACE = 60; // seconds after the deadline before NO wins, so a run proven at the last minute lands
const DAY = 86400;
const round7 = (x) => Math.round(x * 1e7) / 1e7;
const nowS = () => Math.floor(Date.now() / 1000);

let FILE = null, store = { bets: {}, markets: {} };
const load = (dir) => {
  FILE = join(dir, "backers.json");
  store = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { bets: {}, markets: {} };
  store.bets ??= {}; store.markets ??= {};
};
const save = () => writeFileSync(FILE, JSON.stringify(store, null, 1));

// ---------- the rules (pure) ----------
/** When betting closes (unix s): half the window, or 24 h before the deadline if earlier (windows over 24 h only). */
export function closesAt({ t_start, t_end }) {
  const half = t_start + Math.floor((t_end - t_start) / 2);
  return t_end - t_start > DAY ? Math.min(half, t_end - DAY) : half;
}
/** Whether a challenge takes bets now. */
export const bettable = (c, now = nowS()) => Boolean(c && !c.met && now < closesAt(c) && now <= c.t_end);
/** Which side won: "yes" once met, "no" once the deadline (plus a grace minute) has passed, otherwise null. */
export const outcome = (c, now = nowS()) => (c.met ? "yes" : now > c.t_end + GRACE ? "no" : null);
/** What 1 USDC on a side pays back if that side wins (stake included), or null with an empty side. */
export const payoutPer1 = (side, other) => (side > 0 ? (side + other) / side : null);
/** What a new bet of `cents` on a side pool of `side` cents would get back if it wins, against `other` cents. */
export const preview = (cents, side, other) => (cents + (cents * other) / (side + cents)) / 100;

/**
 * One losing bet's balance split among the winners: `winners` is [{ address, cents }] (one row per bettor). Each gets
 * balance × their share, floored to the cent; the leftover (sub-cent dust included) goes to the largest winner.
 */
export function split(balance, winners) {
  const total = winners.reduce((a, w) => a + w.cents, 0);
  if (!total || !(balance > 0)) return [];
  const bal = round7(balance), balCents = Math.floor(bal * 100 + 1e-6);
  const rows = winners.map((w) => ({ address: w.address, amount: Math.floor((balCents * w.cents) / total) / 100 }));
  let big = 0;
  winners.forEach((w, i) => { if (w.cents > winners[big].cents) big = i; });
  rows[big].amount = round7(rows[big].amount + bal - rows.reduce((a, r) => a + r.amount, 0));
  return rows.filter((r) => r.amount > 0);
}
/** Winning bets grouped by bettor: [{ address, cents }], largest first. */
export function winnersOf(bets, side) {
  const m = new Map();
  for (const b of bets) if (b.side === side) m.set(b.bettor, (m.get(b.bettor) ?? 0) + b.cents);
  return [...m].map(([address, cents]) => ({ address, cents })).sort((a, b) => b.cents - a.cents);
}
/** What happens to one bet: "won" (released back), "lost" (resolved to the winners) or "refund" (released back). */
export function fate(bet, market) {
  if (!market.frozen.includes(bet.contractId)) return "refund"; // confirmed after the market settled
  if (bet.side === market.winner) return "won";
  return market.winnerCents > 0 ? "lost" : "refund";
}

/**
 * What one bet would pay back (USDC, stake included, before Trustless Work's 0.3%) if `winner` wins, from the pools of
 * the challenge's bets: `yes` / `no` are the side totals in cents (this bet included). Winners split each losing bet
 * pro rata to what each bettor put on the winning side (split() above), so this bet's share of the losing side is
 * other × cents / side. Losing side: 0, unless nobody is on the winning side (every bet goes back). Rounding to the
 * cent is ignored (an estimate).
 */
export function payoutIf(bet, winner, { yes, no }) {
  const side = bet.side === "yes" ? yes : no, other = bet.side === "yes" ? no : yes;
  const cents = bet.cents;
  if (bet.side === winner) return side > 0 ? (cents + (other * cents) / side) / 100 : cents / 100;
  return (winner === "yes" ? yes : no) > 0 ? 0 : cents / 100;
}
/** Who would win if the challenge ended right now: YES once met, otherwise NO. */
export const winnerNow = (c) => (c?.met ? "yes" : "no");

/** Checks a bet escrow against the judge and, if given, the stored bet. Returns the terms or throws. */
function check(e, judge, rec) {
  const r = e?.roles ?? {};
  const t = parseBet(e?.engagementId);
  if (!e || !t) throw new Error("not a Proof of Run bet escrow");
  if (r.approver !== approverKey().publicKey() || r.releaseSigner !== judge || r.disputeResolver !== judge || r.platformAddress !== judge)
    throw new Error("the judge does not hold this escrow's approver, release and dispute roles");
  if (r.receiver !== r.serviceProvider) throw new Error("the escrow does not pay its bettor");
  if (Math.round(Number(e.amount) * 100) !== t.cents) throw new Error("the escrow's amount is not the bet's");
  if (rec && (r.receiver !== rec.bettor || t.challengeId !== rec.challengeId || t.side !== rec.side || t.cents !== rec.cents))
    throw new Error("the escrow does not match the stored bet");
  return t;
}

const sum = (list, side) => list.filter((b) => b.side === side).reduce((a, b) => a + b.cents, 0);
const forChallenge = (id) => Object.values(store.bets).filter((b) => b.challengeId === id).sort((a, b) => a.at.localeCompare(b.at));
const pub = (b) => ({
  contractId: b.contractId, challengeId: b.challengeId, side: b.side, amount: b.cents / 100, bettor: b.bettor, at: b.at,
  settlement: b.settlement?.tx ? { kind: b.settlement.kind, tx: b.settlement.tx, to: b.settlement.to ?? null, at: b.settlement.at } : null,
});
function marketPub(m) {
  if (!m) return null;
  const win = m.winnerCents, lose = m.loserCents;
  return { winner: m.winner, yes: (m.winner === "yes" ? win : lose) / 100, no: (m.winner === "no" ? win : lose) / 100, paid: win ? payoutPer1(win, lose) : null, refunded: !win && lose > 0, done: Boolean(m.done), at: m.at };
}

/**
 * The API routes and the settlement. `need(ok, msg)` throws a 400, `isG` / `isC` check G… and C… addresses,
 * `known(id)` says whether this server tracks a staked challenge with that id (no event challenges), and `noJudge`
 * stops settleAll() from touching escrows (a test server).
 */
export function backerRoutes({ dataDir, need, isG, isC, known, noJudge }) {
  load(dataDir);
  const judge = () => judgeKey().publicKey();
  const cache = new Map(); // id -> { at, p }: registry reads for the GET routes, 15 s
  const challenge = (id, fresh = false) => {
    const hit = cache.get(id);
    if (!fresh && hit && Date.now() - hit.at < 15_000) return hit.p;
    const p = readChallenge(id, judge()).catch(() => null);
    cache.set(id, { at: Date.now(), p });
    return p;
  };

  async function hasUsdc(address) {
    const acc = await HORIZON.loadAccount(address).catch(() => null);
    return Boolean(acc?.balances.some((x) => x.asset_code === "USDC" && x.asset_issuer === USDC.getIssuer()));
  }
  async function ensureApprover() {
    const kp = approverKey();
    if (await HORIZON.loadAccount(kp.publicKey()).then(() => true, () => false)) return;
    await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  }

  // ---------- settlement ----------
  const busy = new Set();
  /** Settles every bet on challenge `id` once its outcome is known. Returns what it did. */
  async function settleChallenge(id, c, log = console.log) {
    if (busy.has(id)) return [];
    const winner = outcome(c);
    if (!winner) return [];
    busy.add(id);
    const did = [];
    try {
      const all = forChallenge(id);
      let m = store.markets[id];
      if (!m) {
        const loser = winner === "yes" ? "no" : "yes";
        m = store.markets[id] = { winner, frozen: all.map((b) => b.contractId), winnerCents: sum(all, winner), loserCents: sum(all, loser), proven_m: c.proven_m, at: new Date().toISOString() };
        save();
      }
      const winners = winnersOf(all.filter((b) => m.frozen.includes(b.contractId)), m.winner);
      const kp = judgeKey();
      for (const b of all) {
        if (b.settlement?.tx) continue;
        try {
          const e = await getEscrow(b.contractId);
          check(e, kp.publicKey(), b);
          const f = e.flags ?? {};
          if (f.released || f.resolved) { b.settlement = { ...(b.settlement ?? {}), done: "already settled on chain", tx: b.settlement?.tx ?? "on-chain", at: new Date().toISOString() }; save(); continue; }
          const balance = round7(Number(e.balance));
          if (!(balance > 0)) { log(new Date().toISOString(), `bet ${b.contractId}: nothing to settle (balance ${e.balance})`); continue; }
          const kind = fate(b, m);
          b.settlement = { ...(b.settlement ?? {}), kind, amount: balance };
          if (kind === "lost") {
            const dist = split(balance, winners);
            b.settlement.to = dist;
            if (!f.disputed) { await ensureApprover(); b.settlement.disputeTx = (await dispute(b.contractId, approverKey())).hash; save(); }
            b.settlement.tx = (await resolve(b.contractId, dist, kp)).hash;
          } else if (f.disputed) {
            // a bet that goes back but is already in dispute: resolve it to its bettor
            b.settlement.to = [{ address: b.bettor, amount: balance }];
            b.settlement.tx = (await resolve(b.contractId, b.settlement.to, kp)).hash;
          } else {
            b.settlement.to = [{ address: b.bettor, amount: balance }];
            const ms = e.milestones?.[0] ?? {};
            if (!ms.approved && !ms.flags?.approved) { await ensureApprover(); b.settlement.approveTx = (await approve(b.contractId, approverKey())).hash; save(); }
            b.settlement.tx = (await release(b.contractId, kp)).hash;
          }
          b.settlement.at = new Date().toISOString();
          save();
          did.push(pub(b));
          log(new Date().toISOString(), `bet ${b.contractId} (challenge ${id}, ${b.side} ${b.cents / 100}): ${kind} → ${b.settlement.to.map((d) => `${d.amount} to ${d.address.slice(0, 6)}…`).join(", ")} (${b.settlement.tx})`);
        } catch (err) { log(new Date().toISOString(), `bet ${b.contractId}: settlement failed (${err.message})`); }
      }
      if (all.every((b) => b.settlement?.tx) && !m.done) { m.done = new Date().toISOString(); save(); }
      cache.delete(id);
      return did;
    } finally { busy.delete(id); }
  }

  /** The judge's half for bets: every challenge with unsettled bets whose outcome is known. */
  async function settleAll({ log = console.log, force = false, only = null } = {}) {
    if (noJudge && !force) return [];
    const ids = [...new Set(Object.values(store.bets).filter((b) => !b.settlement?.tx && (only == null || b.challengeId === only)).map((b) => b.challengeId))];
    const did = [];
    for (const id of ids) {
      const c = await readChallenge(id, judge()).catch((e) => { log(new Date().toISOString(), `bets of ${id}: ${e.message}`); return null; });
      if (c) did.push(...(await settleChallenge(id, c, log).catch((e) => { log(new Date().toISOString(), `bets of ${id}: settlement failed (${e.message})`); return []; })));
    }
    return did;
  }

  /** One bet as its bettor sees it: pools, estimates, status and, once settled, what it paid. */
  function myBet(b, c, who) {
    const list = forChallenge(b.challengeId), m = store.markets[b.challengeId];
    // a settled market keeps its frozen pools; an open one uses the bets as they are now
    const counted = m ? list.filter((x) => m.frozen.includes(x.contractId)) : list;
    const pools = { yes: sum(counted, "yes"), no: sum(counted, "no") };
    const est = (w) => Math.round(payoutIf(b, w, pools) * 100) / 100;
    let final = null; // settled: this bet back (won / refund) plus its pro-rata part of what the lost bets sent this bettor
    if (m && b.settlement?.tx) {
      const f = fate(b, m);
      const own = b.settlement.to?.find((d) => d.address === who)?.amount ?? b.cents / 100;
      if (f === "lost") final = 0;
      else if (f === "refund") final = own;
      else {
        const myWin = counted.filter((x) => x.bettor === who && x.side === m.winner).reduce((a, x) => a + x.cents, 0);
        const fromLost = list.filter((x) => fate(x, m) === "lost").flatMap((x) => x.settlement?.to ?? []).filter((d) => d.address === who).reduce((a, d) => a + d.amount, 0);
        final = Math.round((own + (myWin ? (fromLost * b.cents) / myWin : 0)) * 100) / 100;
      }
    }
    return {
      ...pub(b),
      challenge: c ? { id: b.challengeId, runner: c.runner, goal_m: c.goal_m, proven_m: c.proven_m, runs: c.runs, t_start: c.t_start, t_end: c.t_end, met: Boolean(c.met), closesAt: closesAt(c) } : { id: b.challengeId },
      pools: { yes: pools.yes / 100, no: pools.no / 100 },
      ifYes: est("yes"), ifNo: est("no"),
      now: c && !m ? { winner: winnerNow(c), payout: est(winnerNow(c)) } : null,
      status: m ? (b.settlement?.tx ? fate(b, m) : "settling") : c && bettable(c) ? "open" : "closed",
      market: marketPub(m), final,
    };
  }

  const sideOk = (s) => s === "yes" || s === "no";
  const api = {
    /** Step 1: the bet's escrow, unsigned (the bettor signs; nothing is deposited yet). */
    "POST /api/bets": async (b) => {
      const challengeId = Number(b.challengeId), cents = Math.round(Number(b.amount) * 100);
      need(Number.isInteger(challengeId) && challengeId > 0, "challengeId required");
      need(isG(b.bettor), "bettor must be a Stellar account (G...)");
      need(sideOk(b.side), "side must be yes or no");
      need(cents >= MIN_CENTS && cents <= MAX_CENTS && Math.abs(cents - Number(b.amount) * 100) < 1e-6, `amount must be from ${MIN_CENTS / 100} to ${MAX_CENTS / 100} USDC, in cents`);
      need(known(challengeId), "this server does not track that challenge");
      const c = await challenge(challengeId, true);
      need(c, "challenge not found");
      need(!(b.side === "no" && b.bettor === c.runner), "the runner cannot bet against themselves");
      need(bettable(c), "betting on this challenge is closed");
      need(await hasUsdc(b.bettor), "the bettor has no USDC trustline yet");
      const payload = betEscrow({ challengeId, side: b.side, cents, bettor: b.bettor, judge: judge(), approver: approverKey().publicKey() });
      const r = await call("POST", "/deployer/single-release", payload);
      return { unsignedTransaction: r.unsignedTransaction, engagementId: payload.engagementId };
    },

    /** Step 2: deposit the bet (the bettor signs the transfer). */
    "POST /api/bets/fund": async ({ contractId, bettor }) => {
      need(isC(contractId) && isG(bettor), "contractId and bettor required");
      const e = await getEscrow(contractId);
      const t = (() => { try { return check(e, judge()); } catch (err) { need(false, err.message); } })();
      need(e.roles?.receiver === bettor, "not this bettor's escrow");
      need(!store.markets[t.challengeId], "this challenge has already settled");
      return { unsignedTransaction: (await call("POST", `${SR}/fund-escrow`, { contractId, signer: bettor, amount: t.cents / 100 })).unsignedTransaction };
    },

    /** Step 3: once funded, remember it so the judge settles it with the challenge. */
    "POST /api/bets/confirm": async ({ contractId }) => {
      need(isC(contractId), "contractId required");
      if (store.bets[contractId]) return pub(store.bets[contractId]);
      const e = await getEscrow(contractId);
      let t;
      try { t = check(e, judge()); } catch (err) { need(false, err.message); }
      need(isG(e.roles?.receiver), "the escrow has no bettor");
      need(Math.round(Number(e.balance ?? 0) * 100) >= t.cents, `not funded yet: ${Number(e.balance ?? 0)} of ${t.cents / 100} USDC`);
      need(!e.flags?.disputed && !e.flags?.resolved && !e.flags?.released, "this escrow is already settled");
      const c = await challenge(t.challengeId, true);
      need(c, "challenge not found");
      need(!(t.side === "no" && e.roles.receiver === c.runner), "the runner cannot bet against themselves");
      // the nonce is when the server prepared the deploy: it must be before betting closed. A funded bet is always
      // stored (so its money comes back); one confirmed after the settlement is released back.
      need(t.nonce <= closesAt(c) * 1000, "this bet was prepared after betting closed");
      const rec = { contractId, challengeId: t.challengeId, side: t.side, cents: t.cents, bettor: e.roles.receiver, at: new Date().toISOString() };
      store.bets[contractId] = rec;
      save();
      cache.delete(t.challengeId);
      return pub(rec);
    },

    /** ?challenge=<id>: the market on one challenge. ?challenges=1,2,3: pools per challenge (for cards).
     *  ?bettor=G…: every bet of one account, with the pools, what it would pay if the challenge ended now, and how
     *  it settled (for "Mis apuestas" on the passport, also for bettors who never made a challenge). */
    "GET /api/bets": async (_b, q) => {
      if (q.get("bettor")) {
        const who = q.get("bettor");
        need(isG(who), "bettor must be a Stellar account (G...)");
        const mine = Object.values(store.bets).filter((b) => b.bettor === who).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100);
        const ids = [...new Set(mine.map((b) => b.challengeId))];
        const chs = new Map(await Promise.all(ids.map(async (id) => [id, await challenge(id)])));
        return { bettor: who, usdc: { code: "USDC", issuer: USDC.getIssuer() }, bets: mine.map((b) => myBet(b, chs.get(b.challengeId), who)) };
      }
      if (q.get("challenges")) {
        const ids = q.get("challenges").split(",").map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 60);
        return Object.fromEntries(ids.map((id) => [id, forChallenge(id)]).filter(([, l]) => l.length).map(([id, l]) => [id, {
          count: l.length, yes: sum(l, "yes") / 100, no: sum(l, "no") / 100, winner: store.markets[id]?.winner ?? null,
        }]));
      }
      const id = Number(q.get("challenge"));
      need(Number.isInteger(id) && id > 0, "challenge required");
      const list = forChallenge(id), c = await challenge(id);
      const yes = sum(list, "yes"), no = sum(list, "no");
      return {
        challengeId: id, runner: c?.runner ?? null, tracked: Boolean(known(id)), usdc: { code: "USDC", issuer: USDC.getIssuer() }, judge: judge(),
        closesAt: c ? closesAt(c) : null, open: Boolean(known(id) && bettable(c)), amounts: [1, 5, 10],
        yes: yes / 100, no: no / 100, count: list.length,
        // "if met, every 1 USDC on YES pays ~1.6": stake included, before Trustless Work's 0.3%
        pays: { yes: payoutPer1(yes, no), no: payoutPer1(no, yes) },
        market: marketPub(store.markets[id]),
        bets: list.map(pub),
      };
    },
  };

  return { api, settleAll, settleChallenge, bets: (id) => forChallenge(id).map(pub) };
}
