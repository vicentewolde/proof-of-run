// Trustless Work single-release escrow over REST, plus the Stellar helpers the scripts and the judge share.
// Every Trustless Work call returns an unsigned XDR; whoever holds the role signs it and sends it back.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Asset, Horizon, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

export const TW_API = process.env.TW_API ?? "https://dev.api.trustlesswork.com";
export const HORIZON = new Horizon.Server("https://horizon-testnet.stellar.org");
export const PASSPHRASE = Networks.TESTNET;
export const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");

/** The API key, from ../.env (never printed). */
export function apiKey() {
  if (process.env.TW_API_KEY) return process.env.TW_API_KEY;
  const env = readFileSync(new URL("../.env", import.meta.url), "utf8");
  const m = /^TW_API_KEY=(.+)$/m.exec(env);
  if (!m) throw new Error("TW_API_KEY missing in .env");
  return m[1].trim();
}

/** A keypair from the Stellar CLI's keystore (testnet keys only). */
export function cliKey(name) {
  const env = process.env[`SECRET_${name.replace(/-/g, "_").toUpperCase()}`];
  if (env) return Keypair.fromSecret(env);
  return Keypair.fromSecret(execFileSync("stellar", ["keys", "show", name], { encoding: "utf8" }).trim());
}

export async function call(method, path, body) {
  const res = await fetch(TW_API + path, {
    method,
    headers: { "Content-Type": "application/json", "x-api-key": apiKey() },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${typeof data === "string" ? data : JSON.stringify(data)}`);
  return data;
}

/** Signs Trustless Work's unsigned XDR with `kp` and submits it through Trustless Work. */
export async function signAndSend(unsignedXdr, kp) {
  const tx = TransactionBuilder.fromXDR(unsignedXdr, PASSPHRASE);
  tx.sign(kp);
  const r = await call("POST", "/helper/send-transaction", { signedXdr: tx.toXDR() });
  return r && typeof r === "object" ? { ...r, hash: r.hash ?? Buffer.from(tx.hash()).toString("hex") } : r;
}

async function run(method, path, body, kp) {
  const r = await call(method, path, body);
  if (!r.unsignedTransaction) throw new Error(`${path}: no transaction to sign: ${JSON.stringify(r)}`);
  return signAndSend(r.unsignedTransaction, kp);
}

const SR = "/escrow/single-release";

/**
 * The escrow behind one challenge. The runner stakes and is the only one who can get it back (receiver);
 * the judge approves and releases only when the run registry marks the challenge met; the witness resolves a
 * failed challenge to the cause or the club pool.
 *
 * The challenge's terms are written into the escrow's engagementId (`rop-<goal_m>-<t_start>-<t_end>-<vmax10>-<nonce>`,
 * plus `-h<min_hr>` before the nonce when the challenge has a heart-rate floor),
 * so the judge can refuse a registry challenge that points at this escrow with easier terms.
 */
export function challengeEscrow({ terms, nonce = Date.now(), amount, runner, judge, witness, ifFailed = "the cause or pool chosen by the runner", what }) {
  const { goal_m, t_start, t_end, vmax10 } = terms;
  const km = goal_m / 1000, until = new Date(t_end * 1000).toISOString().slice(0, 10);
  return {
    signer: runner,
    engagementId: termsId(terms, nonce),
    title: `Proof of Run: ${km} km by ${until}${what ? ` (${what})` : ""}`,
    description: `Stake for a Proof of Run challenge: ${km} km by ${until}${what ? ` (${what})` : ""}. Released to the runner when the run registry marks it met; otherwise the witness resolves it to ${ifFailed}.`,
    roles: {
      approver: judge,
      serviceProvider: runner,
      platformAddress: judge,
      releaseSigner: judge,
      disputeResolver: witness,
      receiver: runner,
    },
    amount,
    platformFee: 0,
    milestones: [{ description: `Prove ${km} km with zero-knowledge run proofs on the run registry` }],
    trustline: { symbol: "USDC", address: USDC.getIssuer() },
  };
}

/** A heart-rate floor (registry v2's `min_hr`) is written as `-h<bpm>` before the nonce, only when it is set, so
 *  `rop-<goal_m>-<t_start>-<t_end>-<vmax10>[-h<min_hr>]-<nonce>`: a challenge without the floor cannot point at a
 *  stake that promised one. */
export const termsId = ({ goal_m, t_start, t_end, vmax10, min_hr }, nonce) => `rop-${goal_m}-${t_start}-${t_end}-${vmax10}${min_hr ? `-h${min_hr}` : ""}-${nonce}`;
/** The terms an engagementId commits to, or null (`min_hr` only when the escrow states one). */
export function parseTerms(engagementId) {
  const m = /^rop-(\d+)-(\d+)-(\d+)-(\d+)(?:-h(\d+))?-\w+$/.exec(engagementId ?? "");
  return m ? { goal_m: +m[1], t_start: +m[2], t_end: +m[3], vmax10: +m[4], ...(m[5] ? { min_hr: +m[5] } : {}) } : null;
}

/**
 * The escrow behind one sponsor pledge: "I give <rate> USDC per km this runner proves in challenge <id>, up to <cap>".
 * The sponsor deposits the cap. The judge is release signer and dispute resolver; after the challenge is met or its
 * deadline passes it opens a dispute (as `approver`, a second judge key: Trustless Work does not let the dispute
 * resolver open one) and resolves it with two distributions: km proven × rate (capped) to the cause, the rest back
 * to the sponsor. The receiver is the cause, and the sponsor is written in as service provider so the judge knows
 * where the rest goes.
 *
 * The pledge's terms are written into the engagementId (`spon-<challengeId>-<rate in micro-USDC per km>-<cap>-<nonce>`),
 * so the judge can check them against what the server stored.
 */
export function sponsorEscrow({ challengeId, rateMicro, cap, sponsor, cause, judge, approver, nonce = Date.now() }) {
  const rate = rateMicro / 1e6;
  return {
    signer: sponsor,
    engagementId: sponsorId({ challengeId, rateMicro, cap }, nonce),
    title: `Proof of Run sponsor: ${rate} USDC/km, challenge #${challengeId}`,
    description: `Sponsor pledge for Proof of Run challenge #${challengeId}: ${rate} USDC per km proven, up to ${cap} USDC, to the cause ${cause}. After the challenge ends, the judge pays the cause and returns the rest to the sponsor.`,
    roles: {
      approver,
      serviceProvider: sponsor,
      platformAddress: judge,
      releaseSigner: judge,
      disputeResolver: judge,
      receiver: cause,
    },
    amount: cap,
    platformFee: 0,
    milestones: [{ description: `Pay ${rate} USDC per km proven in Proof of Run challenge #${challengeId}, up to ${cap} USDC` }],
    trustline: { symbol: "USDC", address: USDC.getIssuer() },
  };
}
export const sponsorId = ({ challengeId, rateMicro, cap }, nonce) => `spon-${challengeId}-${rateMicro}-${cap}-${nonce}`;
/** The pledge an engagementId commits to, or null. */
export function parseSponsor(engagementId) {
  const m = /^spon-(\d+)-(\d+)-(\d+)-\w+$/.exec(engagementId ?? "");
  return m ? { challengeId: +m[1], rateMicro: +m[2], cap: +m[3] } : null;
}

/**
 * The escrow behind one side of a 1-to-1 duel: "10 km by Sunday, 10 USDC each; whoever misses pays the other". Each
 * runner stakes into their own escrow (receiver and service provider: the runner). The judge holds release signer,
 * platform and dispute resolver, and `approver` is the second judge key (Trustless Work does not let the dispute
 * resolver open a dispute), so the server settles it with no human witness: a met side is approved and released back
 * to its runner; a missed side, after the deadline, is disputed and resolved to the rival if the rival met, otherwise
 * to the cause chosen when the duel was created.
 *
 * The duel and this side's terms are written into the engagementId
 * (`duel-<duelId>-<goal_m>-<t_start>-<t_end>-<vmax10>-<nonce>`), so the server can check them before it settles.
 */
export function duelEscrow({ duelId, terms, amount, runner, judge, approver, cause, nonce = Date.now() }) {
  const { goal_m, t_end } = terms;
  const km = goal_m / 1000, until = new Date(t_end * 1000).toISOString().slice(0, 10);
  return {
    signer: runner,
    engagementId: duelTermsId(duelId, terms, nonce),
    title: `Proof of Run duel: ${km} km by ${until}`,
    description: `Stake for a Proof of Run duel (${duelId}): ${km} km by ${until}, ${amount} USDC each. Released to the runner when the run registry marks it met; if missed, the judge resolves it to the rival if the rival met, otherwise to the cause ${cause}.`,
    roles: { approver, serviceProvider: runner, platformAddress: judge, releaseSigner: judge, disputeResolver: judge, receiver: runner },
    amount,
    platformFee: 0,
    milestones: [{ description: `Prove ${km} km with zero-knowledge run proofs on the run registry (duel ${duelId})` }],
    trustline: { symbol: "USDC", address: USDC.getIssuer() },
  };
}
export const duelTermsId = (duelId, { goal_m, t_start, t_end, vmax10 }, nonce) => `duel-${duelId}-${goal_m}-${t_start}-${t_end}-${vmax10}-${nonce}`;
/** The duel and terms a duel engagementId commits to, or null. */
export function parseDuel(engagementId) {
  const m = /^duel-([a-z0-9]+)-(\d+)-(\d+)-(\d+)-(\d+)-\w+$/.exec(engagementId ?? "");
  return m ? { duelId: m[1], goal_m: +m[2], t_start: +m[3], t_end: +m[4], vmax10: +m[5] } : null;
}

/**
 * The escrow behind one brand bounty: "<brand> pays <reward> USDC to each of the first <max> runners who prove
 * <goal> km between <t_start> and <t_end>". The brand deposits reward × max. The judge holds release signer, platform
 * and dispute resolver, and `approver` is the second judge key (Trustless Work does not let the dispute resolver open
 * a dispute). After the window the judge disputes it and resolves it with one distribution per finisher (in the
 * order the server saw them finish, up to max) and the rest back to the brand, who is receiver and service provider.
 *
 * The bounty's terms are written into the engagementId
 * (`bnty-<id>-<goal_m>-<t_start>-<t_end>-<reward in cents>-<max>-<nonce>`), so the server can check them.
 */
export function bountyEscrow({ id, terms, rewardCents, max, brand, name, judge, approver, nonce = Date.now() }) {
  const { goal_m, t_start, t_end } = terms;
  const km = goal_m / 1000, reward = rewardCents / 100, until = new Date(t_end * 1000).toISOString().slice(0, 10);
  return {
    signer: brand,
    engagementId: bountyId({ id, goal_m, t_start, t_end, rewardCents, max }, nonce),
    title: `Proof of Run bounty #${id}: ${km} km`.slice(0, 60),
    description: `${name} pays ${reward} USDC to each of the first ${max} runners who prove ${km} km on the Proof of Run registry by ${until}. After the window the judge pays the finishers and returns the rest to ${brand}.`,
    roles: { approver, serviceProvider: brand, platformAddress: judge, releaseSigner: judge, disputeResolver: judge, receiver: brand },
    amount: (rewardCents * max) / 100,
    platformFee: 0,
    milestones: [{ description: `Pay ${reward} USDC to each of the first ${max} runners who prove ${km} km (bounty #${id})` }],
    trustline: { symbol: "USDC", address: USDC.getIssuer() },
  };
}
export const bountyId = ({ id, goal_m, t_start, t_end, rewardCents, max }, nonce) => `bnty-${id}-${goal_m}-${t_start}-${t_end}-${rewardCents}-${max}-${nonce}`;
/** The bounty an engagementId commits to, or null. */
export function parseBounty(engagementId) {
  const m = /^bnty-(\d+)-(\d+)-(\d+)-(\d+)-(\d+)-(\d+)-\w+$/.exec(engagementId ?? "");
  return m ? { id: +m[1], goal_m: +m[2], t_start: +m[3], t_end: +m[4], rewardCents: +m[5], max: +m[6] } : null;
}

/**
 * The escrow behind one bet on a challenge ("back a runner"): a friend puts <amount> USDC on YES (the runner meets the
 * goal) or NO. The bettor is receiver and service provider. The judge holds release signer, platform and dispute
 * resolver, and `approver` is the second judge key (Trustless Work does not let the dispute resolver open a dispute).
 * When the challenge settles, a winning bet is approved and released back to its bettor, and a losing bet is disputed
 * and resolved to the winners, pro rata; with nobody on the winning side, every bet is released back.
 *
 * The bet's terms are written into the engagementId (`bet-<challengeId>-<yes|no>-<amount in cents>-<nonce>`), and the
 * nonce is the time the server prepared it (ms), so the server can refuse a bet prepared after betting closed.
 */
export function betEscrow({ challengeId, side, cents, bettor, judge, approver, nonce = Date.now() }) {
  const amount = cents / 100, word = side === "yes" ? "YES (the runner meets the goal)" : "NO (the runner misses the goal)";
  return {
    signer: bettor,
    engagementId: betId({ challengeId, side, cents }, nonce),
    title: `Proof of Run bet: ${side.toUpperCase()} on challenge #${challengeId}`,
    description: `A friendly bet of ${amount} USDC on ${word}, Proof of Run challenge #${challengeId} (testnet). When the challenge settles, winners get their bet back plus a pro-rata share of the losing side; with nobody on the winning side, every bet goes back.`,
    roles: { approver, serviceProvider: bettor, platformAddress: judge, releaseSigner: judge, disputeResolver: judge, receiver: bettor },
    amount,
    platformFee: 0,
    milestones: [{ description: `Bet ${side.toUpperCase()} on Proof of Run challenge #${challengeId}` }],
    trustline: { symbol: "USDC", address: USDC.getIssuer() },
  };
}
export const betId = ({ challengeId, side, cents }, nonce) => `bet-${challengeId}-${side}-${cents}-${nonce}`;
/** The bet an engagementId commits to, or null. */
export function parseBet(engagementId) {
  const m = /^bet-(\d+)-(yes|no)-(\d+)-(\d+)$/.exec(engagementId ?? "");
  return m ? { challengeId: +m[1], side: m[2], cents: +m[3], nonce: +m[4] } : null;
}

export async function deploy(payload, kp) {
  const r = await call("POST", "/deployer/single-release", payload);
  const sent = await signAndSend(r.unsignedTransaction, kp);
  return { contractId: sent.contractId ?? r.contractId, sent };
}
export const fund = (contractId, amount, kp) => run("POST", `${SR}/fund-escrow`, { contractId, signer: kp.publicKey(), amount }, kp);
export const markDone = (contractId, evidence, kp) =>
  run("POST", `${SR}/change-milestone-status`, { contractId, milestoneIndex: "0", newStatus: "Completed", newEvidence: evidence, serviceProvider: kp.publicKey() }, kp);
export const approve = (contractId, kp) => run("POST", `${SR}/approve-milestone`, { contractId, milestoneIndex: "0", approver: kp.publicKey() }, kp);
export const release = (contractId, kp) => run("POST", `${SR}/release-funds`, { contractId, releaseSigner: kp.publicKey() }, kp);
export const dispute = (contractId, kp) => run("POST", `${SR}/dispute-escrow`, { contractId, signer: kp.publicKey() }, kp);
export const resolve = (contractId, distributions, kp) =>
  run("POST", `${SR}/resolve-dispute`, { contractId, disputeResolver: kp.publicKey(), distributions }, kp);
export const getEscrow = async (contractId) =>
  (await call("GET", `/helper/get-escrow-by-contract-ids?${new URLSearchParams([["contractIds[]", contractId], ["validateOnChain", "true"]])}`))[0];

/** USDC balance of a classic account (0 without a trustline). */
export async function usdcBalance(address) {
  const acc = await HORIZON.loadAccount(address);
  const b = acc.balances.find((x) => x.asset_code === "USDC" && x.asset_issuer === USDC.getIssuer());
  return b ? Number(b.balance) : 0;
}

/** Testnet only: a USDC trustline and some USDC bought with friendbot XLM on the testnet DEX. */
export async function ensureUsdc(kp, xlm = "0") {
  const acc = await HORIZON.loadAccount(kp.publicKey());
  const has = acc.balances.some((x) => x.asset_code === "USDC" && x.asset_issuer === USDC.getIssuer());
  const b = new TransactionBuilder(acc, { fee: "1000", networkPassphrase: PASSPHRASE });
  if (!has) b.addOperation(Operation.changeTrust({ asset: USDC }));
  if (xlm !== "0") b.addOperation(Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: xlm, destination: kp.publicKey(), destAsset: USDC, destMin: "0.0000001", path: [] }));
  if (has && xlm === "0") return;
  const tx = b.setTimeout(60).build();
  tx.sign(kp);
  await HORIZON.submitTransaction(tx);
}
