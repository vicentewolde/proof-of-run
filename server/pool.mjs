// Club pool: an event with a stake. Each participant who joins deposits the stake into their own Trustless Work
// escrow (receiver = the participant; the judge key is approver and release signer, and the server's pool resolver
// key is the dispute resolver, because the split is automatic; Trustless Work refuses a dispute signed by the
// dispute resolver, so the two roles need two keys) and opens the event's registry challenge with that escrow's contract id. The server keeps the
// link between the event and each escrow (events.json), so check-in and the app recognize the challenge.
//
// After the event window closes (plus POOL_GRACE_S, so everyone can upload the run), the judge settles the pool once:
//   - finishers (registry challenge met) get their own stake back (approve + release);
//   - each non-finisher's stake is split equally among the finishers (dispute + resolve with distributions);
//   - if nobody finished, every stake goes back to its participant (approve + release).
// The plan is written to events.json before the first transaction, and every step checks the escrow's flags first,
// so a settlement cut halfway resumes where it stopped.
import { approve, call, challengeEscrow, dispute, getEscrow, parseTerms, release, resolve, USDC } from "../escrow/tw.mjs";
import { cliKey } from "../escrow/tw.mjs";
import { judgeKey } from "../escrow/judge.mjs";

/** The pool resolver: resolves missed stakes into the finishers' shares (Stellar CLI key POOL_KEY, "corre-pozo"). */
let resolverKp;
export const poolResolverKey = () => (resolverKp ??= cliKey(process.env.POOL_KEY ?? "corre-pozo"));
/** The key that holds this escrow's dispute resolver role: the pool resolver (or the judge, on early test escrows). */
const resolverFor = (e) => [poolResolverKey(), judgeKey()].find((k) => k.publicKey() === e.roles?.disputeResolver) ?? poolResolverKey();
import { readChallenge } from "../web/src/registry.js";

export const MAX_POOL_STAKE = 100;
/** Seconds after the event ends before the pool is settled: time to upload the run. */
export const POOL_GRACE_S = Number(process.env.POOL_GRACE_S ?? 3600);
const S = 10_000_000; // stroops per USDC: amounts are split in whole stroops
const round7 = (n) => Math.round(n * S) / S;

/** The stake must be a whole number of cents between 0 (no pool) and 100 USDC. */
export const validStake = (v) => v === undefined || v === null || v === 0 || (typeof v === "number" && v > 0 && v <= MAX_POOL_STAKE && Math.abs(v * 100 - Math.round(v * 100)) < 1e-9);

const nonceRe = (id) => new RegExp(`-e${id}n\\d+$`);
const sameTerms = (t, x) => t && t.goal_m === x.goal_m && t.t_start === x.t_start && t.t_end === x.t_end && t.vmax10 === x.vmax10;

/** Why this escrow cannot hold `runner`'s stake for `ev`, or null when it can. */
export function escrowProblem(ev, terms, runner, e) {
  const J = judgeKey().publicKey(), r = e?.roles ?? {};
  if (!e) return "escrow not found";
  if (r.receiver !== runner) return "not this runner's escrow";
  if (r.approver !== J || r.releaseSigner !== J || r.disputeResolver !== poolResolverKey().publicKey()) return "the escrow's roles are not the pool's";
  if (Number(e.amount) !== Number(ev.stake)) return "the escrow's amount is not the event's stake";
  if (!sameTerms(parseTerms(e.engagementId), terms) || !nonceRe(ev.id).test(e.engagementId ?? "")) return "the escrow was not made for this event";
  return null;
}

/** What a participant gets (nominal, before Trustless Work's 0.3% fee), from a settlement plan. */
function payoutFor(ev, plan, runner) {
  const nF = plan.finishers.length, nL = plan.losers.length, stake = Number(ev.stake);
  if (!nF) return plan.losers.includes(runner) ? { outcome: "refund", back: stake, fromPool: 0, total: stake } : null;
  if (plan.finishers.includes(runner)) { const fromPool = round7((nL * stake) / nF); return { outcome: "finished", back: stake, fromPool, total: round7(stake + fromPool) }; }
  if (plan.losers.includes(runner)) return { outcome: "missed", back: 0, fromPool: 0, total: 0, lost: stake, to: nF };
  return null;
}

/** The pool as the public sees it. */
export function poolPub(ev) {
  if (!ev.stake) return null;
  const staked = ev.attendees.filter((a) => a.funded), plan = ev.pool?.plan;
  const finished = plan ? plan.finishers.length : staked.filter((a) => a.met || a.stamped).length;
  const out = {
    stake: Number(ev.stake), asset: { code: "USDC", issuer: USDC.getIssuer() },
    staked: plan ? plan.finishers.length + plan.losers.length : staked.length, finished,
    pot: round7(Number(ev.stake) * (plan ? plan.finishers.length + plan.losers.length : staked.length)),
    ifNobody: "refund", settleAfter: ev.ends + POOL_GRACE_S,
    settled: Boolean(ev.pool?.settled), settling: Boolean(plan && !ev.pool?.settled), at: ev.pool?.at ?? null,
  };
  if (plan) {
    out.finishers = plan.finishers.length; out.missed = plan.losers.length;
    out.perFinisher = plan.finishers.length ? payoutFor(ev, plan, plan.finishers[0]) : null;
  }
  return out;
}
/** One attendee's pool fields for the public list and the app's card. */
export const poolOf = (ev, a) => (ev.stake && a ? { staked: Boolean(a.funded), escrow: a.escrow ?? null, payout: a.payout ?? null } : {});

/** Polls the escrow until the stake is in it (Trustless Work's indexer can lag a few seconds behind the chain). */
async function funded(contractId, stake, tries = 6) {
  for (let i = 0; i < tries; i++) {
    const e = await getEscrow(contractId).catch(() => null);
    if (e && Number(e.balance) >= Number(stake)) return e;
    if (i < tries - 1) await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}

/** Join check for a staked event: the registry challenge must point at this runner's funded escrow. */
export async function checkStakedChallenge(ev, a, c, need) {
  need(a?.escrow && c.escrow === a.escrow, "that challenge does not point at your pool stake");
  need(await funded(a.escrow, ev.stake), `your ${ev.stake} USDC stake is not in the escrow yet`);
  a.funded = true;
}

/**
 * Routes for joining a staked event: the escrow (unsigned deploy), then the deposit (unsigned fund). The runner signs
 * both in Varial and sends them through POST /api/tw/send, then opens the registry challenge and calls
 * POST /api/events/join with its id. `find(id, code)` returns the event (or throws), `terms(ev)` its terms.
 */
export function poolRoutes({ find, terms, need, isG, save }) {
  const isC = (s) => typeof s === "string" && /^C[A-Z2-7]{55}$/.test(s);
  return {
    /** Step 1: an unsigned escrow deploy, or the escrow already on record ({ contractId, funded }). */
    "POST /api/events/pool/escrow": async ({ id, code, runner }) => {
      const ev = find(id, code);
      need(ev.stake, "this event has no pool");
      need(isG(runner), "runner must be a Stellar account (G...)");
      const a = ev.attendees.find((x) => x.runner === runner);
      need(a || Date.now() / 1000 < ev.ends, "this event has ended");
      need(a || ev.attendees.length < 500, "this event is full");
      need(!ev.pool?.plan, "this pool is already being settled");
      if (a?.escrow) {
        const e = await getEscrow(a.escrow).catch(() => null);
        if (e && !escrowProblem(ev, terms(ev), runner, e)) return { contractId: a.escrow, funded: Number(e.balance) >= Number(ev.stake) };
      }
      need(Date.now() / 1000 < ev.ends, "this event has ended");
      const payload = challengeEscrow({ terms: terms(ev), nonce: `e${ev.id}n${Date.now()}`, amount: Number(ev.stake), runner, judge: judgeKey().publicKey(), witness: poolResolverKey().publicKey() });
      payload.title = `Proof of Run pool · event #${ev.id}`.slice(0, 60);
      payload.description = `Club pool stake for "${ev.name}" (event #${ev.id}). Back to the runner if the run is proven; otherwise split equally among the event's finishers. If nobody finishes, back to each runner.`;
      const r = await call("POST", "/deployer/single-release", payload);
      return { unsignedTransaction: r.unsignedTransaction };
    },

    /** Step 2: the deposit. Records the escrow on the runner's attendance (joining the event). */
    "POST /api/events/pool/fund": async ({ id, code, runner, contractId }) => {
      const ev = find(id, code);
      need(ev.stake, "this event has no pool");
      need(isG(runner) && isC(contractId), "runner and contractId required");
      need(!ev.pool?.plan, "this pool is already being settled");
      let a = ev.attendees.find((x) => x.runner === runner);
      need(a || Date.now() / 1000 < ev.ends, "this event has ended");
      need(a || ev.attendees.length < 500, "this event is full");
      const e = await getEscrow(contractId).catch(() => null);
      const why = escrowProblem(ev, terms(ev), runner, e);
      need(!why, why);
      if (a?.escrow && a.escrow !== contractId) {
        const old = await getEscrow(a.escrow).catch(() => null);
        need(!a.funded && !(Number(old?.balance) > 0), "you already staked for this event");
      }
      if (!a) { a = { runner, joined: new Date().toISOString() }; ev.attendees.push(a); }
      a.escrow = contractId;
      save();
      if (Number(e.balance) >= Number(ev.stake)) return { funded: true, contractId };
      const r = await call("POST", "/escrow/single-release/fund-escrow", { contractId, signer: runner, amount: Number(ev.stake) });
      return { unsignedTransaction: r.unsignedTransaction, contractId };
    },
  };
}

// ---------- settlement ----------
const settling = new Set();
const txOf = (r) => r?.hash ?? r?.txHash ?? r?.transactionHash ?? null;

/** Splits `balance` USDC into `n` equal parts in whole stroops; the last part takes the remainder. */
export function split(balance, n) {
  const total = Math.round(Number(balance) * S), each = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? total - each * (n - 1) : each) / S);
}

/**
 * Settles one staked event if its window (plus `graceS`) is over. Idempotent: safe to call every 30 s.
 * `terms(ev)` gives the event's challenge terms, `save()` writes events.json.
 * Returns the pool summary once settled, null while it is too early or when there is nothing to do.
 */
export async function settlePool(ev, { save, terms, log = console.log, graceS = POOL_GRACE_S, now = Date.now() / 1000 } = {}) {
  if (!ev.stake || ev.pool?.settled || now < ev.ends + graceS || settling.has(ev.id)) return ev.pool?.settled ? poolPub(ev) : null;
  settling.add(ev.id);
  const kp = judgeKey(), J = kp.publicKey(), stamp = () => new Date().toISOString();
  try {
    // 1. the plan, frozen before any transaction: who staked, who finished
    if (!ev.pool?.plan) {
      const finishers = [], losers = [];
      for (const a of ev.attendees) {
        if (!a.escrow) continue;
        const e = await getEscrow(a.escrow).catch(() => null);
        if (!e || escrowProblem(ev, terms(ev), a.runner, e)) continue;
        if (!(Number(e.balance) > 0) && !e.flags?.released && !e.flags?.resolved) continue; // deployed, never funded
        a.funded = true;
        let met = false;
        if (a.challengeId) {
          const c = await readChallenge(a.challengeId, J).catch(() => null);
          met = Boolean(c && c.met && c.runner === a.runner && c.escrow === a.escrow && c.t_start === ev.starts && c.t_end === ev.ends && c.goal_m === ev.distance_m);
          if (met) a.met = true;
        }
        (met ? finishers : losers).push(a.runner);
      }
      if (!finishers.length && !losers.length) { ev.pool = { settled: true, at: stamp(), plan: { finishers, losers } }; save(); return poolPub(ev); }
      ev.pool = { plan: { finishers, losers, at: stamp() } };
      save();
      log(stamp(), `pool ${ev.id}: ${finishers.length} finisher(s), ${losers.length} missed, ${ev.stake} USDC each`);
    }
    const { finishers, losers } = ev.pool.plan;
    const byRunner = (r) => ev.attendees.find((a) => a.runner === r);
    const giveBack = finishers.length ? finishers : losers; // nobody finished: every stake goes back

    // 2. stakes that go back to their owner: approve + release
    for (const runner of giveBack) {
      const a = byRunner(runner), e = await getEscrow(a.escrow);
      a.payout = { ...payoutFor(ev, ev.pool.plan, runner), ...(a.payout?.txs ? { txs: a.payout.txs } : {}) };
      if (!e.flags?.released) {
        const m = e.milestones?.[0] ?? {};
        const txs = {};
        if (!m.approved && !m.flags?.approved) txs.approve = txOf(await approve(a.escrow, kp));
        txs.release = txOf(await release(a.escrow, kp));
        a.payout.txs = { ...(a.payout.txs ?? {}), ...txs };
        log(stamp(), `pool ${ev.id}: released ${a.escrow} to ${runner}`);
      }
      save();
    }

    // 3. missed stakes, when somebody finished: dispute + resolve, split equally among the finishers
    if (finishers.length) {
      for (const runner of losers) {
        const a = byRunner(runner), e = await getEscrow(a.escrow);
        a.payout = { ...payoutFor(ev, ev.pool.plan, runner), ...(a.payout?.txs ? { txs: a.payout.txs } : {}) };
        if (!e.flags?.resolved) {
          const txs = {};
          if (!e.flags?.disputed) txs.dispute = txOf(await dispute(a.escrow, kp));
          const fresh = e.flags?.disputed ? e : await getEscrow(a.escrow);
          const parts = split(fresh.balance ?? ev.stake, finishers.length);
          const distributions = finishers.map((address, i) => ({ address, amount: parts[i] }));
          txs.resolve = txOf(await resolve(a.escrow, distributions, resolverFor(fresh)));
          a.payout.txs = { ...(a.payout.txs ?? {}), ...txs };
          log(stamp(), `pool ${ev.id}: split ${a.escrow} (${runner}) among ${finishers.length} finisher(s)`);
        }
        save();
      }
    }
    ev.pool.settled = true;
    ev.pool.at = stamp();
    save();
    return poolPub(ev);
  } finally { settling.delete(ev.id); }
}
