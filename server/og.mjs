// Link previews: a 1200×630 JPEG for each event (/og/e/<id>.jpg, small enough for WhatsApp), so a race shared on WhatsApp, iMessage or X shows a
// card with the logo, the race's name, distance, date and place, and its medal, instead of a bare link.
//
// The card is plain HTML drawn by the headless Chrome already on this machine, then kept in DATA_DIR/og/ under a key
// made of what the card shows (a renamed event or a new medal draws a new one). Only public events get a card.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { medalFoot, medalFor, medalSvg } from "../web/src/medal-core.js";

const CHROME = process.env.CHROME_BIN ?? "/usr/bin/google-chrome";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const KIND = { race: "Race", marathon: "Marathon", trail: "Trail run", social: "Social run", club: "Club run" };
const busy = new Map();
const CARD_V = 3; // bump when the card's design changes

function when(ev) {
  const at = ev.meet ?? ev.starts;
  const o = { weekday: "short", month: "short", day: "numeric", ...(ev.tz ? { timeZone: ev.tz } : {}) };
  const day = new Date(at * 1000).toLocaleDateString("en-US", o).replace(/,/g, "");
  const hour = ev.meet ? new Date(at * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...(ev.tz ? { timeZone: ev.tz } : {}) }) : "";
  return [day, hour].filter(Boolean).join(" · ");
}

export function cardHtml(ev) {
  const km = (ev.distance_m / 1000).toLocaleString("en", { maximumFractionDigits: 1 });
  const medal = medalSvg({ medal: medalFor(ev), name: ev.name, bottom: medalFoot({ date: ev.meet ?? ev.starts, distance_m: ev.distance_m }) });
  const long = ev.name.length > 16;
  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow:wght@500;600;700&family=Bebas+Neue&family=Space+Mono:wght@700&display=block">
<style>
  html,body{margin:0;width:1200px;height:630px;overflow:hidden}
  body{background:radial-gradient(60% 70% at 78% 50%,rgb(57 255 20 / .22),transparent 70%),radial-gradient(50% 60% at 10% 0%,rgb(57 255 20 / .08),transparent 70%),#050810;color:#eef2f7;font-family:Barlow,sans-serif;display:grid;grid-template-columns:1fr 430px;align-items:center;gap:40px;padding:0 70px;box-sizing:border-box}
  .brand{display:flex;align-items:center;gap:16px;font:italic 400 44px/1 "Bebas Neue",sans-serif;letter-spacing:1px;padding-right:.15em}
  .brand svg{width:58px;height:58px}
  .kick{margin-top:46px;font:700 22px "Space Mono",monospace;letter-spacing:5px;text-transform:uppercase;color:#39ff14}
  h1{margin:10px 0 0;font:italic 400 ${long ? 104 : 132}px/.9 "Bebas Neue",sans-serif;text-transform:uppercase;letter-spacing:1px;padding-right:.15em;background:linear-gradient(135deg,#f4f7fb 10%,#c6ff3d 100%);-webkit-background-clip:text;background-clip:text;color:transparent}
  .when{margin-top:26px;font:600 34px Barlow,sans-serif;color:#eef2f7}
  .where{margin-top:8px;font:500 30px Barlow,sans-serif;color:#9aa6b8}
  .cta{margin-top:34px;display:inline-block;background:#39ff14;color:#050810;font:italic 400 34px/1 "Bebas Neue",sans-serif;letter-spacing:1px;padding:16px 26px 12px;border-radius:6px}
  .medal{width:430px;height:430px;filter:drop-shadow(0 20px 40px rgb(0 0 0 / .5))}
  .medal .md-rim{font:700 13px "Space Mono",monospace;letter-spacing:2.2px}
  .medal .md-rim.sm{font-size:10.5px;letter-spacing:1.6px}
</style></head><body>
<div>
  <div class="brand"><svg viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#39ff14"/><circle cx="6.1" cy="18.2" r="2.1" fill="#050810"/><path d="M6.1 18.2C8.3 14.1 10.6 14.1 12.2 16.6L15 21.4 25.9 9" stroke="#050810" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>PROOF OF RUN</div>
  <div class="kick">${esc(KIND[ev.kind] ?? "Event")} · ${esc(km)} km</div>
  <h1>${esc(ev.name)}</h1>
  <div class="when">${esc(when(ev))}</div>
  ${ev.place ? `<div class="where">${esc(ev.place)}</div>` : ""}
  <div class="cta">Join · run it · take the medal home</div>
</div>
${medal}
</body></html>`;
}

/** The JPEG's path for a public event, drawn on first ask. */
export async function eventCard(ev, dataDir) {
  const dir = join(dataDir, "og");
  mkdirSync(dir, { recursive: true });
  const html = cardHtml(ev);
  // what the card shows (not the HTML: the medal's SVG ids change on every draw)
  const shown = [ev.name, ev.kind, ev.distance_m, ev.meet, ev.starts, ev.tz, ev.place, medalFor(ev), CARD_V];
  const key = createHash("sha256").update(JSON.stringify(shown)).digest("hex").slice(0, 16);
  const out = join(dir, `e${ev.id}-${key}.jpg`);
  if (existsSync(out)) return out;
  if (busy.has(out)) return busy.get(out);
  const job = new Promise((resolve, reject) => {
    const src = join(tmpdir(), `rop-og-${ev.id}-${key}.html`);
    writeFileSync(src, html);
    execFile(CHROME, ["--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
      "--window-size=1200,630", "--virtual-time-budget=4000", `--screenshot=${out}`, `file://${src}`], { timeout: 30_000 }, (err) => {
      try { unlinkSync(src); } catch { /* fine */ }
      busy.delete(out);
      if (err || !existsSync(out)) reject(err ?? new Error("no screenshot")); else resolve(out);
    });
  });
  busy.set(out, job);
  return job;
}

/** GET /og/e/<id>.jpg */
export function ogRoute(req, res, url, { dataDir, eventById }) {
  const m = req.method === "GET" && /^\/og\/e\/(\d{1,9})\.jpg$/.exec(url.pathname);
  if (!m) return false;
  const ev = eventById(m[1]);
  if (!ev || !ev.public) { res.writeHead(404).end(); return true; }
  eventCard(ev, dataDir).then(
    (file) => res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=600" }).end(readFileSync(file)),
    (e) => { console.error("og card", ev.id, e?.message); res.writeHead(500).end(); },
  );
  return true;
}
