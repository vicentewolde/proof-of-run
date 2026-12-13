// The heavy half of the trusted-setup ceremony (server/ceremony.mjs), run as a child process so the server stays
// responsive while snarkjs works. One job per run, given as a JSON argument; the answer is the last stdout line,
// prefixed "RESULT ".
//
//   {"op":"init","r1cs":…,"ptau":…,"out":…}                       the zero-contribution key (snarkjs groth16 setup)
//   {"op":"verify","init":…,"ptau":…,"zkey":…,"prev":…|null}       the whole chain from init, and (with prev) that the
//                                                                    key is prev plus exactly one new contribution
//   {"op":"beacon","init":…,"ptau":…,"prev":…,"out":…,"vkey":…,"beacon":"<hex>","exp":10,"name":…}
//                                                                    the final beacon, verified, and its verification key
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const MAIN = new URL("../circuits/node_modules/snarkjs/main.js", import.meta.url);
const snarkjs = await import(MAIN.href);
const req = createRequire(MAIN);
const binFileUtils = await import(pathToFileURL(req.resolve("@iden3/binfileutils")).href);
const zkeyUtils = await import(new URL("src/zkey_utils.js", MAIN).href);
const { getCurveFromQ } = await import(new URL("src/curves.js", MAIN).href);
const Blake2b = (await import(pathToFileURL(req.resolve("blake2b-wasm")).href)).default;

// snarkjs 0.7.5 leaves the ptau file open after zkey verify; Node ≥ 24 throws when such a handle is collected
process.on("uncaughtException", (e) => {
  if (e?.code === "ERR_INVALID_STATE" && /FileHandle/.test(e.message)) return;
  console.log("RESULT " + JSON.stringify({ ok: false, error: String(e?.message ?? e).slice(0, 300) }));
  process.exit(1);
});

const hex = (u8) => Buffer.from(u8).toString("hex");
const quiet = { info() {}, debug() {}, warn() {}, error() {} };

/** The contributions recorded in a key (section 10), each with the hash snarkjs prints and returns for it. */
async function contributions(file) {
  await Blake2b.ready();
  const { fd, sections } = await binFileUtils.readBinFile(file, "zkey", 2);
  try {
    const header = await zkeyUtils.readHeader(fd, sections, false);
    if (header.protocol !== "groth16") throw new Error("not a groth16 key");
    const curve = await getCurveFromQ(header.q);
    const mpc = await zkeyUtils.readMPCParams(fd, curve, sections);
    return mpc.contributions.map((c) => {
      const h = Blake2b(64);
      zkeyUtils.hashPubKey(h, curve, c);
      return { name: c.name ?? "", type: c.type ?? 0, transcript: hex(c.transcript), hash: hex(h.digest()), ...(c.type === 1 ? { beacon: hex(c.beaconHash), exp: c.numIterationsExp } : {}) };
    });
  } finally { await fd.close(); }
}

async function verify({ init, ptau, zkey, prev }) {
  let ok;
  try { ok = await snarkjs.zKey.verifyFromInit(init, ptau, zkey, quiet); } catch (e) { return { ok: false, error: `not a valid key for this circuit (${e.message.replace(/\/\S+/g, "file").slice(0, 120)})` }; }
  if (ok !== true) return { ok: false, error: "the key does not verify against the circuit and the powers of tau" };
  const list = await contributions(zkey);
  if (prev) {
    const before = await contributions(prev);
    if (list.length <= before.length) return { ok: false, error: "the key does not extend the latest one in the chain (an older or the same key)" };
    if (list.length !== before.length + 1) return { ok: false, error: `expected exactly one new contribution on top of the latest key, found ${list.length - before.length}` };
    if (before.some((c, i) => c.transcript !== list[i].transcript)) return { ok: false, error: "the key does not extend the latest one in the chain" };
  }
  return { ok: true, contributions: list };
}

const job = JSON.parse(process.argv[2]);
let out;
try {
  const t = Date.now();
  if (job.op === "init") {
    await snarkjs.zKey.newZKey(job.r1cs, job.ptau, job.out, quiet);
    out = { ok: true };
  } else if (job.op === "verify") {
    out = await verify(job);
  } else if (job.op === "beacon") {
    await snarkjs.zKey.beacon(job.prev, job.out, job.name, job.beacon, job.exp, quiet);
    out = await verify({ init: job.init, ptau: job.ptau, zkey: job.out, prev: job.prev });
    if (out.ok) writeFileSync(job.vkey, JSON.stringify(await snarkjs.zKey.exportVerificationKey(job.out), null, 1));
  } else out = { ok: false, error: "unknown job" };
  out.ms = Date.now() - t;
} catch (e) { out = { ok: false, error: e.message.slice(0, 300) }; }
console.log("RESULT " + JSON.stringify(out));
process.exit(0);
