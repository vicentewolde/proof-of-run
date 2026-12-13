// Closes the v2 key ceremony (server/ceremony.mjs) and switches new challenges to a registry v2 deployed with the
// final key. Run from the repo root, on the machine that runs the server (it reads DATA_DIR/ceremony/ and .env).
//
//   node server/ceremony-close.mjs status              the chain: contributions, last one's time, closed or not
//   node server/ceremony-close.mjs beacon [--ahead 60] [--ledger N]
//        Picks a FUTURE testnet ledger (now + --ahead ledgers, ~5 s each; or --ledger N, which must not have closed
//        yet), prints it so it can be announced, waits until it closes, then asks the server to apply its hash as the
//        snarkjs beacon (POST /api/ceremony/beacon, Bearer $CEREMONY_ADMIN): final.zkey + final.vkey.json.
//   node server/ceremony-close.mjs deploy
//        Checks the final key on its own (zkey verify from the r1cs and the ptau, a real proof checked with the final
//        vkey), copies it to circuits/build_v2/run_v2_final.zkey and circuits/build_v2/vkey_final.json, builds and
//        deploys a new registry v2 with that verifying key (Stellar CLI key corre-juez), adds it to
//        web/src/contracts.js as "v2f" (app ids 2000001…) and makes it CURRENT, and rebuilds the web app.
//        Challenges already open in the earlier v2 instance keep working there (their app ids 1000001…).
//   node server/ceremony-close.mjs all [--ahead 60]     beacon, then deploy
//
// Then restart the server (systemctl --user restart run-or-pay) and commit web/src/contracts.js and
// circuits/build_v2/vkey_final.json. Env: CEREMONY_URL (default http://localhost:$PORT, PORT 8787), DATA_DIR,
// CEREMONY_ADMIN (else .env), DEPLOYER (default corre-juez).
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const DATA = process.env.DATA_DIR ?? join(ROOT, "server/data");
const CER = join(DATA, "ceremony");
const URL_ = process.env.CEREMONY_URL ?? `http://localhost:${process.env.PORT ?? 8787}`;
const HORIZON = process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const DEPLOYER = process.env.DEPLOYER ?? "corre-juez";
const V2 = (f) => join(ROOT, "circuits/build_v2", f);
const CONTRACTS_JS = join(ROOT, "web/src/contracts.js");
const env = Object.fromEntries((existsSync(join(ROOT, ".env")) ? readFileSync(join(ROOT, ".env"), "utf8") : "").split("\n").map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]));
const args = process.argv.slice(2), cmd = args[0] ?? "status";
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i > 0 ? args[i + 1] : dflt; };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sh = (bin, a, o = {}) => String(execFileSync(bin, a, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH}` }, ...o }) ?? "").trim();

async function status() {
  const r = await fetch(`${URL_}/api/ceremony`).then((x) => x.json());
  console.log(`ceremony at ${URL_}: ${r.ready ? "ready" : `not ready (${r.reason})`}, circuit ${r.circuit}, r1cs ${r.r1csSha256?.slice(0, 16)}…, ptau ${r.ptau}`);
  for (const c of r.contributions) console.log(`  #${c.index} ${c.at} ${c.name} ${c.hash.slice(0, 16)}…`);
  console.log(r.final ? `  closed: beacon = testnet ledger ${r.final.ledger} (${r.final.ledgerHash}), final key sha256 ${r.final.sha256}` : "  open: no beacon yet");
  return r;
}

async function latestLedger() {
  const r = await fetch(`${HORIZON}/ledgers?order=desc&limit=1`).then((x) => x.json());
  const L = r._embedded.records[0];
  return { seq: L.sequence, at: L.closed_at };
}

async function beacon() {
  const st = await status();
  if (st.final) { log("already closed"); return st.final; }
  if (!st.ready) throw new Error("the ceremony is not ready");
  const admin = process.env.CEREMONY_ADMIN || env.CEREMONY_ADMIN;
  if (!admin) throw new Error("CEREMONY_ADMIN is not set (.env)");
  const now = await latestLedger();
  const target = Number(opt("ledger", now.seq + Number(opt("ahead", 60))));
  if (!(target > now.seq)) throw new Error(`ledger ${target} has already closed (latest is ${now.seq}): the beacon must be a ledger nobody knows yet`);
  log(`BEACON: the hash of Stellar testnet ledger ${target} (latest now ${now.seq}, ~${Math.round(((target - now.seq) * 5.5) / 60)} min away). Announce it now; waiting…`);
  for (;;) {
    const r = await fetch(`${HORIZON}/ledgers/${target}`);
    if (r.ok) break;
    await new Promise((s) => setTimeout(s, 5000));
  }
  log(`ledger ${target} closed; applying the beacon on the server (2^10 iterations + full verification, ~1 min)…`);
  const r = await fetch(`${URL_}/api/ceremony/beacon`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${admin}` }, body: JSON.stringify({ ledger: target }) });
  const j = await r.json();
  if (!r.ok) throw new Error(`beacon refused: ${j.error}`);
  log("final key", j.sha256, "vkey", j.vkeySha256, "from ledger hash", j.ledgerHash);
  return j;
}

async function deploy() {
  const zkey = join(CER, "final.zkey"), vkey = join(CER, "final.vkey.json");
  if (!existsSync(zkey) || !existsSync(vkey)) throw new Error(`no final key in ${CER}: run the beacon first`);
  const src = readFileSync(CONTRACTS_JS, "utf8");
  if (/key: "v2f"/.test(src)) throw new Error("web/src/contracts.js already has the final registry (v2f)");
  log("checking the final key on its own (circuits/ceremony-check-final.mjs)…");
  sh(process.execPath, ["ceremony-check-final.mjs", zkey, vkey], { cwd: join(ROOT, "circuits"), stdio: ["ignore", "inherit", "inherit"] });
  copyFileSync(zkey, V2("run_v2_final.zkey"));
  copyFileSync(vkey, V2("vkey_final.json"));
  const { encodeVk } = await import("../circuits/encode.mjs");
  const vkFile = join(ROOT, "contracts/vk_v2_final.json");
  writeFileSync(vkFile, JSON.stringify(encodeVk(JSON.parse(readFileSync(vkey, "utf8")))));
  log("building registry v2…");
  sh("stellar", ["contract", "build", "--package", "run-registry-v2"], { cwd: join(ROOT, "contracts"), stdio: ["ignore", "inherit", "inherit"] });
  log(`deploying registry v2 with the final verifying key (source ${DEPLOYER})…`);
  const out = sh("stellar", ["contract", "deploy", "--wasm", "target/wasm32v1-none/release/run_registry_v2.wasm", "--source-account", DEPLOYER, "--network", "testnet", "--", "--vk-file-path", vkFile], { cwd: join(ROOT, "contracts") });
  const id = out.split("\n").reverse().find((l) => /^C[A-Z2-7]{55}$/.test(l.trim()))?.trim();
  if (!id) throw new Error("no contract id in the deploy output:\n" + out);
  log("registry v2 (final key):", id);
  const entry = `  // registry v2 with the ceremony's final key (beacon applied, server/ceremony-close.mjs)\n  { key: "v2f", contract: "${id}", circuit: 2, base: 2_000_000, zkey: "run_v2_final.zkey", vkey: "vkey_final.json" },\n`;
  const next = src.replace(/\n\];\n/, `\n${entry}];\n`).replace(/export const CURRENT = "[^"]+";/, 'export const CURRENT = "v2f";');
  if (next === src || !next.includes(id)) throw new Error("could not update web/src/contracts.js");
  writeFileSync(CONTRACTS_JS, next);
  log("web/src/contracts.js: v2f added and CURRENT; rebuilding the web app…");
  sh("npx", ["vite", "build"], { cwd: join(ROOT, "web"), stdio: ["ignore", "inherit", "inherit"] });
  log(`done. Restart the server (systemctl --user restart run-or-pay), then commit web/src/contracts.js,
  circuits/build_v2/vkey_final.json and contracts/vk_v2_final.json. New challenges open in ${id} (app ids 2000001…);
  v2 challenges opened before keep proving with run_v2.zkey against the earlier instance.`);
}

try {
  if (cmd === "status") await status();
  else if (cmd === "beacon") await beacon();
  else if (cmd === "deploy") await deploy();
  else if (cmd === "all") { await beacon(); await deploy(); }
  else { console.error("usage: node server/ceremony-close.mjs status | beacon [--ahead N | --ledger N] | deploy | all"); process.exit(1); }
  process.exit(0);
} catch (e) { console.error("error:", e.message); process.exit(1); }
