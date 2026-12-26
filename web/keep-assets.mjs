// Before `vite build` empties web/dist: copy the current hashed files to web/.assets-old/, which the server falls back
// to for /assets/*. A page opened before a deploy (the iPhone's suspended home-screen app) then still finds the old
// build's lazy chunks (wallet, map, Stellar SDK) instead of failing with "Importing a module script failed".
// Files leave after 30 days.
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync, utimesSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const here = fileURLToPath(new URL(".", import.meta.url));
const from = join(here, "dist/assets"), to = join(here, ".assets-old");
const KEEP = 30 * 86_400_000, now = new Date();
mkdirSync(to, { recursive: true });
let kept = 0, dropped = 0;
if (existsSync(from)) for (const f of readdirSync(from)) {
  const dst = join(to, f);
  if (!existsSync(dst)) { copyFileSync(join(from, f), dst); kept++; }
  utimesSync(dst, now, now); // still in the build being replaced: the 30 days start now
}
for (const f of readdirSync(to)) if (now - statSync(join(to, f)).mtimeMs > KEEP) { unlinkSync(join(to, f)); dropped++; }
console.log(`keep-assets: ${kept} saved, ${dropped} older than 30 days removed`);
