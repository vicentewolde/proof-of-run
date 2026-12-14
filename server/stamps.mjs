// Stamps: soulbound NFTs for event attendance (kind 2), organizing (kind 3) and brand bounties finished (kind 4), minted by the judge key as issuer
// on the Soroban "stamps" contract. Its id comes from STAMPS_CONTRACT (env or .env); without it, mintStamp() mints
// nothing and returns { pending: true }, so the caller records the stamp and mints it once the contract is set.
//
// Contract: mint(issuer, to, kind: u32, ref_id: u64, title: String, date: u64) -> Result<u64, Error>, with
// errors NotFound=1, NotIssuer=2, Duplicate=3, TitleTooLong=4 (64 bytes), PassportFull=5; get(id) -> Stamp;
// stamps_of(owner) -> Vec<u64>.
import { existsSync, readFileSync } from "node:fs";
import { Address, BASE_FEE, Contract, TransactionBuilder, nativeToScVal, rpc, scValToNative } from "@stellar/stellar-sdk";
import { judgeKey } from "../escrow/judge.mjs";
import { withJudgeKey } from "./judge-lock.mjs";
import { NETWORK, RPC_URL } from "../web/src/registry.js";

// its own RPC client: registry.js resolves another copy of stellar-sdk (web/node_modules), and XDR objects from two
// copies do not mix when a simulation is assembled into a transaction
const server = new rpc.Server(RPC_URL);
async function send(tx) {
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error(`stamp mint rejected (${sent.errorResult?.result?.()?.switch?.()?.name ?? sent.status})`);
  for (let i = 0; i < 60; i++) {
    const r = await server.getTransaction(sent.hash);
    if (r.status === "SUCCESS") return { hash: sent.hash, value: r.returnValue ? plain(scValToNative(r.returnValue)) : null };
    if (r.status === "FAILED") throw new Error(`stamp mint ${sent.hash} failed`);
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  throw new Error(`stamp mint ${sent.hash} not confirmed`);
}

export const KIND = { attendance: 2, organizer: 3, bounty: 4, result: 5 };
const ERRORS = { 1: "stamp not found", 2: "the judge is not a registered stamp issuer", 3: "already stamped", 4: "title too long", 5: "this passport is full" };

const ENV_FILE = new URL("../.env", import.meta.url).pathname;
export function stampsContract() {
  if (process.env.STAMPS_CONTRACT) return process.env.STAMPS_CONTRACT.trim();
  if (!existsSync(ENV_FILE)) return null;
  return /^\s*STAMPS_CONTRACT\s*=\s*(\S+)\s*$/m.exec(readFileSync(ENV_FILE, "utf8"))?.[1] ?? null;
}

/** At most 64 UTF-8 bytes, cut on a character boundary. */
export function fitTitle(s, max = 64) {
  let out = "";
  for (const ch of String(s)) { if (Buffer.byteLength(out + ch) > max) break; out += ch; }
  return out.trim();
}

const plain = (v) => (typeof v === "bigint" ? Number(v) : Array.isArray(v) ? v.map(plain) : v && typeof v === "object" && v.constructor === Object ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v);
async function tx(contract, method, args) {
  const kp = judgeKey();
  const account = await server.getAccount(kp.publicKey());
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK }).addOperation(new Contract(contract).call(method, ...args)).setTimeout(120).build();
}
async function read(contract, method, args) {
  const sim = await server.simulateTransaction(await tx(contract, method, args));
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return plain(scValToNative(sim.result.retval));
}

/** The stamp `owner` already holds for (kind, refId), if any. */
export async function findStamp(owner, kind, refId, contract = stampsContract()) {
  const ids = await read(contract, "stamps_of", [new Address(owner).toScVal()]);
  for (const id of ids) {
    const s = await read(contract, "get", [nativeToScVal(BigInt(id), { type: "u64" })]);
    if (s.kind === Number(kind) && s.ref_id === Number(refId) && !s.revoked) return s;
  }
  return null;
}

/** Mints one stamp to `to`. Returns { id, tx } once it is on chain, { id, duplicate: true } if `to` already holds
 *  it, or { pending: true } with no contract set. */
export async function mintStamp(o) {
  if (!stampsContract()) return { pending: true };
  return withJudgeKey(() => mintNow(o)); // the judge account signs proofs too: one transaction at a time
}
async function mintNow({ to, kind, refId, title, date }) {
  const contract = stampsContract();
  const kp = judgeKey();
  const t = await tx(contract, "mint", [
    new Address(kp.publicKey()).toScVal(),
    new Address(to).toScVal(),
    nativeToScVal(Number(kind), { type: "u32" }),
    nativeToScVal(BigInt(refId), { type: "u64" }),
    nativeToScVal(fitTitle(title), { type: "string" }),
    nativeToScVal(BigInt(date), { type: "u64" }),
  ]);
  const sim = await server.simulateTransaction(t);
  if (rpc.Api.isSimulationError(sim)) {
    const code = /Error\(Contract, #(\d+)\)/.exec(sim.error)?.[1];
    if (code === "3") return { id: (await findStamp(to, kind, refId, contract).catch(() => null))?.id ?? null, duplicate: true };
    throw new Error(`stamp mint refused: ${ERRORS[code] ?? sim.error}`);
  }
  const ready = rpc.assembleTransaction(t, sim).build();
  ready.sign(kp);
  const r = await send(ready);
  return { id: r.value, tx: r.hash };
}
