// A one-time link that opens a runner's account on a phone without a wallet there, made on the server itself: for when
// "Open on my phone" can't be used (no computer wallet at hand, WalletConnect blocked). Same as POST /api/devices/pair
// (a 12-letter code, one use, 30 minutes) plus a 30-day lab key, so the phone also opens his training lab.
//   node server/link-phone.mjs <G address>   → prints the link (keep it private: it opens that account)
import { createHash, randomBytes, randomInt } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = process.env.DATA_DIR ?? join(ROOT, "server/data");
const address = process.argv[2] ?? "";
if (!/^G[A-Z2-7]{55}$/.test(address)) { console.error("usage: node server/link-phone.mjs <G address>"); process.exit(1); }
const sha = (x) => createHash("sha256").update(String(x)).digest("hex");
const read = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const env = (k) => process.env[k] ?? (read0(join(ROOT, ".env")).match(new RegExp(`^${k}=(.*)$`, "m"))?.[1]?.trim() || null);
function read0(f) { try { return readFileSync(f, "utf8"); } catch { return ""; } }

const now = Math.floor(Date.now() / 1000);
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const code = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const PENDING = join(DATA, "devices-pending.json");
const pend = Object.fromEntries(Object.entries(read(PENDING, {})).filter(([, p]) => p.expires > now && p.address !== address));

const labDir = env("COACH_OWNER") === address ? join(DATA, "lab") : join(DATA, "labs", address);
let lab = null;
if (existsSync(labDir)) {
  const key = randomBytes(24).toString("base64url"), expires = Date.now() + 30 * 86400_000;
  const f = join(labDir, "keys.json");
  writeFileSync(f, JSON.stringify([...read(f, []).filter((x) => x.expires > Date.now()), { hash: sha(key), expires }].slice(-6)));
  lab = key;
}
// 30 minutes, one use; the lab key rides with the code, so typing the code in the installed app opens the lab too
pend[sha(code)] = { address, expires: now + 1800, ...(lab ? { lab } : {}) };
writeFileSync(PENDING, JSON.stringify(pend), { mode: 0o600 });
const origin = env("PUBLIC_ORIGIN") ?? "https://proofofrun.verning.cl";
console.log(`${origin}/#pair=${code}`);
console.log(`code: ${code.replace(/(.{4})(?=.)/g, "$1-")}`);
