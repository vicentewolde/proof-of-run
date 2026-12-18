// Share to social networks, from any page. No dependencies; the sheet brings its own CSS.
//
//   shareSheet({ url, title, text, imageBlob?, story?, lang? }) → Promise<void>
//     Opens a bottom sheet with: WhatsApp, Telegram, X, Facebook, LinkedIn, "Copiar link", the phone's own share menu
//     (navigator.share, with imageBlob as a file when the browser can share files) and, when `story` is given,
//     "Historia de Instagram": a 1080×1920 PNG made on a canvas (storyCard below), shared as a file on phones (pick
//     Instagram → Story) and downloaded on desktop. Closes on Esc, on the backdrop, or after an action.
//       url    the link to share (absolute)          title  a short title       text  one line for the message
//       story  the card's content (see storyCard)    lang   "es" | "en" (default: the page's <html lang>)
//
//   storyCard(story) → Promise<Blob>   the 1080×1920 PNG. story = {
//       kicker: "DESAFÍO #12 · PROOF OF RUN",  big: "21,1", unit: "KM",  line: "de 42 km · 3 carreras",
//       progress: 0.5 (0..1, or null for no bar),  who: "vicente",  status: "EN CURSO",  url: "https://…/c/12",
//       foot: "Probado en Stellar con conocimiento cero" }
//     Visual style of the finisher certificate (Verning): night background, volt green, Bebas Neue and Space Mono,
//     with the link as text and as a QR code (web/src/qr.js).
//
//   shareButton(el, opts) wires a button: a click opens shareSheet(opts()) (opts may be a function, read on click).
import { qr } from "./qr.js";

const W = 1080, H = 1920;
const C = { night: "#03050b", bg: "#050810", ink: "#f0f4f8", muted: "#8892a6", line: "#1c2636", accent: "#39ff14", volt: "#bfff00" };
const L = {
  es: { title: "Compartir", wa: "WhatsApp", tg: "Telegram", x: "X", fb: "Facebook", li: "LinkedIn", copy: "Copiar link", copied: "¡Link copiado!", more: "Más opciones…", story: "Historia de Instagram", storyHint: "Imagen 1080×1920 para tu historia", making: "Creando la imagen…", saved: "Imagen descargada: súbela como historia desde Instagram.", close: "Cerrar", fail: "No se pudo: " },
  en: { title: "Share", wa: "WhatsApp", tg: "Telegram", x: "X", fb: "Facebook", li: "LinkedIn", copy: "Copy link", copied: "Link copied!", more: "More options…", story: "Instagram story", storyHint: "A 1080×1920 image for your story", making: "Making the image…", saved: "Image downloaded: post it as a story from Instagram.", close: "Close", fail: "Could not: " },
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const isPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));

const CSS = `
.so-back{position:fixed;inset:0;z-index:1000;background:rgb(3 5 11/.72);backdrop-filter:blur(4px);display:flex;align-items:flex-end;justify-content:center;animation:so-fade .15s ease}
.so-sheet{width:min(520px,100%);background:#0b111a;border:1px solid #1c2636;border-bottom:0;border-radius:18px 18px 0 0;padding:18px 18px max(18px,env(safe-area-inset-bottom));box-shadow:0 -20px 60px -20px rgb(57 255 20/.25);animation:so-up .2s ease;font:15px/1.4 "Space Mono",ui-monospace,monospace;color:#f0f4f8}
@media (min-width:700px){.so-back{align-items:center}.so-sheet{border-radius:18px;border-bottom:1px solid #1c2636}}
.so-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}
.so-head b{font:italic 400 1.6rem/1 "Bebas Neue","Oswald",sans-serif;letter-spacing:.04em;text-transform:uppercase}
.so-x{background:none;border:0;color:#8892a6;font-size:1.5rem;cursor:pointer;line-height:1;padding:4px 8px}
.so-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.so-grid a,.so-grid button{display:flex;flex-direction:column;align-items:center;gap:6px;padding:12px 6px;border-radius:12px;border:1px solid #1c2636;background:#111a27;color:#f0f4f8;text-decoration:none;font:700 .72rem "Space Mono",monospace;cursor:pointer}
.so-grid a:hover,.so-grid button:hover{border-color:#39ff14}
.so-ic{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;font:700 .9rem "Space Mono",monospace;color:#fff}
.so-story{margin-top:10px;width:100%;display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:12px;border:1px solid #39ff14;background:linear-gradient(135deg,rgb(57 255 20/.12),rgb(191 255 0/.04));color:#f0f4f8;cursor:pointer;text-align:left;font:inherit}
.so-story .so-ic{background:radial-gradient(circle at 30% 110%,#fdf497 0%,#fd5949 45%,#d6249f 60%,#285AEB 90%);border-radius:10px}
.so-story small{display:block;color:#8892a6;font-size:.72rem}
.so-msg{margin-top:10px;font-size:.8rem;color:#39ff14;min-height:1.2em}
.so-url{margin-top:10px;font-size:.7rem;color:#8892a6;word-break:break-all}
@keyframes so-up{from{transform:translateY(30px);opacity:0}}@keyframes so-fade{from{opacity:0}}`;

function injectCss() {
  if (document.getElementById("so-css")) return;
  const s = document.createElement("style");
  s.id = "so-css";
  s.textContent = CSS;
  document.head.append(s);
}

async function copyText(s) {
  try { await navigator.clipboard.writeText(s); return; } catch { /* fall back */ }
  const ta = document.createElement("textarea");
  ta.value = s; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
  document.body.append(ta); ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error("clipboard");
}

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** Share a file through the phone's menu when it can; returns false when it cannot. */
async function shareFile(blob, name, { title, text, url }) {
  const file = new File([blob], name, { type: blob.type || "image/png" });
  if (!navigator.canShare?.({ files: [file] })) return false;
  try { await navigator.share({ files: [file], title, text: url ? `${text ?? ""} ${url}`.trim() : text }); }
  catch (e) { if (e?.name !== "AbortError") throw e; }
  return true;
}

export function shareSheet({ url, title = document.title, text = "", imageBlob = null, story = null, lang } = {}) {
  injectCss();
  const t = L[(lang ?? document.documentElement.lang ?? "en").startsWith("es") ? "es" : "en"];
  const msg = text ? `${text} ${url}` : url;
  const u = encodeURIComponent(url), m = encodeURIComponent(msg);
  const links = [
    ["wa", `https://wa.me/?text=${m}`, "#25d366", "W"],
    ["tg", `https://t.me/share/url?url=${u}&text=${encodeURIComponent(text || title)}`, "#229ed9", "T"],
    ["x", `https://twitter.com/intent/tweet?text=${encodeURIComponent(text || title)}&url=${u}`, "#000", "X"],
    ["fb", `https://www.facebook.com/sharer/sharer.php?u=${u}`, "#1877f2", "f"],
    ["li", `https://www.linkedin.com/sharing/share-offsite/?url=${u}`, "#0a66c2", "in"],
  ];
  const back = document.createElement("div");
  back.className = "so-back";
  back.innerHTML = `<div class="so-sheet" role="dialog" aria-modal="true" aria-label="${esc(t.title)}">
    <div class="so-head"><b>${esc(t.title)}</b><button class="so-x" type="button" aria-label="${esc(t.close)}">×</button></div>
    <div class="so-grid">
      ${links.map(([k, href, bg, ic]) => `<a href="${esc(href)}" target="_blank" rel="noopener" data-k="${k}"><span class="so-ic" style="background:${bg}">${ic}</span>${esc(t[k])}</a>`).join("")}
      <button type="button" data-k="copy"><span class="so-ic" style="background:#1c2636">⧉</span><span class="so-copy">${esc(t.copy)}</span></button>
    </div>
    ${story ? `<button type="button" class="so-story" data-k="story"><span class="so-ic">◎</span><span><b>${esc(t.story)}</b><small>${esc(t.storyHint)}</small></span></button>` : ""}
    ${navigator.share ? `<button type="button" class="so-story" data-k="more" style="border-color:#1c2636;background:#111a27"><span class="so-ic" style="background:#1c2636">↗</span><span><b>${esc(t.more)}</b></span></button>` : ""}
    <p class="so-msg" aria-live="polite"></p>
    <p class="so-url">${esc(url)}</p>
  </div>`;
  const say = (s) => { back.querySelector(".so-msg").textContent = s; };
  const close = () => { back.remove(); removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  addEventListener("keydown", onKey);
  back.addEventListener("click", async (e) => {
    if (e.target === back || e.target.closest(".so-x")) return close();
    const b = e.target.closest("[data-k]");
    if (!b) return;
    const k = b.dataset.k;
    if (links.some(([x]) => x === k)) return setTimeout(close, 300); // the link opens in a new tab
    try {
      if (k === "copy") {
        await copyText(url);
        b.querySelector(".so-copy").textContent = t.copied;
        setTimeout(close, 900);
      } else if (k === "more") {
        if (imageBlob && (await shareFile(imageBlob, "run-or-pay.png", { title, text, url }))) return close();
        await navigator.share({ title, text, url }).catch((err) => { if (err?.name !== "AbortError") throw err; });
        close();
      } else if (k === "story") {
        say(t.making);
        const blob = await storyCard(story);
        const name = `run-or-pay-story-${Date.now()}.png`;
        if (isPhone() && (await shareFile(blob, name, { title, text: "", url: "" }))) { say(""); return close(); }
        download(blob, name);
        say(t.saved);
      }
    } catch (err) { say(t.fail + (err?.message ?? err)); }
  });
  document.body.append(back);
  back.querySelector(".so-x").focus();
  return Promise.resolve();
}

/** Wire a button to open the sheet; `opts` is an object or a function returning one (read on each click). */
export function shareButton(el, opts) {
  el?.addEventListener("click", (e) => { e.preventDefault(); shareSheet(typeof opts === "function" ? opts() : opts); });
}

// ---------- the story card ----------
function fitText(ctx, s, max, size, font) {
  let px = size;
  ctx.font = font(px);
  while (px > 20 && ctx.measureText(s).width > max) { px -= 4; ctx.font = font(px); }
  return px;
}
function wrap(ctx, s, max) {
  const out = [];
  let line = "";
  for (const w of String(s).split(/\s+/)) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > max && line) { out.push(line); line = w; } else line = next;
  }
  if (line) out.push(line);
  return out;
}

/** A rounded rectangle path (a plain one where the browser has no roundRect). */
function rr(ctx, x, y, w, h, r) { if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); }

export async function storyCard(s = {}) {
  try { await Promise.all(["400 100px 'Bebas Neue'", "italic 400 100px 'Bebas Neue'", "700 40px 'Space Mono'", "400 40px 'Space Mono'"].map((f) => document.fonts?.load(f))); } catch { /* fallback fonts */ }
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d");
  const display = (px) => `italic 400 ${px}px "Bebas Neue", "Oswald", "Arial Narrow", sans-serif`;
  const mono = (px, w = 700) => `${w} ${px}px "Space Mono", ui-monospace, Menlo, monospace`;

  // night, with the two soft glows of the app's background
  ctx.fillStyle = C.night; ctx.fillRect(0, 0, W, H);
  for (const [x, y, r, col] of [[220, 380, 900, "rgba(57,255,20,0.13)"], [900, 1500, 800, "rgba(191,255,0,0.08)"]]) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, col); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  // the certificate frame: thin double line and the two volt corners
  ctx.strokeStyle = "rgba(57,255,20,0.45)"; ctx.lineWidth = 2; ctx.strokeRect(60, 60, W - 120, H - 120);
  ctx.strokeStyle = "rgba(57,255,20,0.18)"; ctx.strokeRect(76, 76, W - 152, H - 152);
  ctx.strokeStyle = C.accent; ctx.lineWidth = 8;
  ctx.beginPath(); ctx.moveTo(52, 150); ctx.lineTo(52, 52); ctx.lineTo(150, 52); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(W - 52, H - 150); ctx.lineTo(W - 52, H - 52); ctx.lineTo(W - 150, H - 52); ctx.stroke();
  // the faint "ZK" watermark
  ctx.save(); ctx.font = display(900); ctx.fillStyle = "rgba(57,255,20,0.035)"; ctx.textAlign = "center"; ctx.fillText("ZK", W / 2, 1250); ctx.restore();

  // header: logo + brand
  ctx.fillStyle = C.accent;
  ctx.beginPath(); rr(ctx, 120, 140, 72, 72, 16); ctx.fill();
  ctx.strokeStyle = C.night; ctx.lineWidth = 7; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.beginPath(); ctx.moveTo(120 + 20, 140 + 49); ctx.lineTo(120 + 31, 140 + 22); ctx.lineTo(120 + 40, 140 + 38); ctx.lineTo(120 + 45, 140 + 31); ctx.lineTo(120 + 52, 140 + 49); ctx.stroke();
  ctx.fillStyle = C.ink; ctx.font = display(64); ctx.textAlign = "left"; ctx.fillText("PROOF OF RUN", 218, 200);
  ctx.fillStyle = C.accent; ctx.font = mono(26); ctx.fillText((s.kicker ?? "").toUpperCase().slice(0, 48), 120, 300);
  ctx.fillStyle = "rgba(57,255,20,0.35)"; ctx.fillRect(120, 330, W - 240, 2);

  // who
  ctx.textAlign = "center";
  if (s.who) {
    ctx.fillStyle = C.muted; ctx.font = mono(28, 400); ctx.fillText(s.whoLabel ?? "", W / 2, 440);
    const px = fitText(ctx, s.who, W - 260, 64, (p) => mono(p));
    ctx.fillStyle = C.ink; ctx.font = mono(px); ctx.fillText(s.who, W / 2, 520);
  }
  // the big number, white → volt like the certificate
  const big = String(s.big ?? ""), unit = String(s.unit ?? "");
  const bpx = fitText(ctx, big, W - 380, 400, display);
  ctx.font = display(bpx);
  const bw = ctx.measureText(big).width;
  ctx.font = display(Math.round(bpx * 0.34));
  const uw = ctx.measureText(unit).width;
  const x0 = (W - bw - uw - 20) / 2, yb = 880;
  const grad = ctx.createLinearGradient(x0, yb - bpx, x0 + bw, yb);
  grad.addColorStop(0.1, C.ink); grad.addColorStop(1, C.volt);
  ctx.save(); ctx.shadowColor = "rgba(57,255,20,0.5)"; ctx.shadowBlur = 50;
  ctx.textAlign = "left"; ctx.font = display(bpx); ctx.fillStyle = grad; ctx.fillText(big, x0, yb);
  ctx.restore();
  ctx.textAlign = "left"; ctx.font = display(Math.round(bpx * 0.34)); ctx.fillStyle = C.accent; ctx.fillText(unit, x0 + bw + 20, yb);
  ctx.textAlign = "center";
  if (s.line) { ctx.fillStyle = C.muted; ctx.font = mono(34, 400); wrap(ctx, s.line, W - 260).slice(0, 2).forEach((l, i) => ctx.fillText(l, W / 2, 960 + i * 48)); }

  // progress bar
  let y = 1070;
  if (s.progress != null) {
    const p = Math.max(0, Math.min(1, s.progress));
    ctx.fillStyle = "#162030"; ctx.beginPath(); rr(ctx, 120, y, W - 240, 34, 17); ctx.fill();
    if (p > 0) {
      const g = ctx.createLinearGradient(120, 0, W - 120, 0); g.addColorStop(0, C.accent); g.addColorStop(1, C.volt);
      ctx.save(); ctx.shadowColor = "rgba(57,255,20,0.6)"; ctx.shadowBlur = 24; ctx.fillStyle = g;
      ctx.beginPath(); rr(ctx, 120, y, Math.max(34, (W - 240) * p), 34, 17); ctx.fill(); ctx.restore();
    }
    ctx.fillStyle = C.ink; ctx.font = mono(30); ctx.fillText(`${Math.round(p * 100)}%`, W / 2, y + 90);
    y += 130;
  }
  if (s.status) {
    ctx.font = display(58);
    const sw = ctx.measureText(s.status.toUpperCase()).width + 70;
    ctx.strokeStyle = C.accent; ctx.lineWidth = 4; ctx.beginPath(); rr(ctx, (W - sw) / 2, y + 10, sw, 84, 42); ctx.stroke();
    ctx.fillStyle = C.accent; ctx.fillText(s.status.toUpperCase(), W / 2, y + 74);
  }

  // QR + link, bottom
  if (s.url) {
    try {
      const code = qr(s.url), box = 300, quiet = 3, cell = Math.floor(box / (code.size + quiet * 2)), side = cell * (code.size + quiet * 2);
      const qx = (W - side) / 2, qy = 1420;
      ctx.fillStyle = "#fff"; ctx.beginPath(); rr(ctx, qx - 8, qy - 8, side + 16, side + 16, 18); ctx.fill();
      ctx.fillStyle = C.night;
      for (let yy = 0; yy < code.size; yy++) for (let xx = 0; xx < code.size; xx++) if (code.dark(xx, yy)) ctx.fillRect(qx + (xx + quiet) * cell, qy + (yy + quiet) * cell, cell, cell);
    } catch { /* a link too long for the QR: the text below is enough */ }
    ctx.fillStyle = C.ink; ctx.font = mono(fitText(ctx, s.url.replace(/^https?:\/\//, ""), W - 220, 30, (p) => mono(p)));
    ctx.fillText(s.url.replace(/^https?:\/\//, ""), W / 2, 1790);
  }
  if (s.foot) { ctx.fillStyle = C.accent; ctx.font = display(40); ctx.fillText(s.foot.toUpperCase(), W / 2, 1360); }
  return new Promise((ok, bad) => cv.toBlob((b) => (b ? ok(b) : bad(new Error("canvas"))), "image/png"));
}
