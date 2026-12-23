// The weekly report a runner sends his coach on WhatsApp: one picture, nothing to explain.
// One row per day, Monday → Sunday: the day, what it was (series 5 × 1200 m, fondo, rodaje, carrera, descanso),
// a bar for its km, the km and the pace. Then the week's total km, total time and average pace.
// Drawn on a canvas as a 1080×1350 PNG (WhatsApp shows it inline, unlike a PDF), shared through the phone's share
// sheet, or saved when the browser cannot share files. Spanish by default for a Spanish speaker (the coach reads it),
// with an ES/EN switch on the sheet.
//
// Data: GET /api/week?address=&from=<Monday> (the history: Garmin, Strava import or .FIT files: km, time per day) and,
// for the owner of the training lab with a lab key on this device, POST /api/lab/week { from }: what each day was
// (server/coach-lab.mjs sessionKinds) and the plan's km.
import { lang } from "./i18n.js";
import { lookupName } from "./contacts.js";

const ES = {
  "Weekly report": "Informe semanal", "Training week": "Semana de entrenamiento",
  "Total": "Total", "Total time": "Tiempo total", "Avg pace": "Ritmo medio", "{n} runs": "{n} salidas", "1 run": "1 salida",
  "planned {km} km": "planificado {km} km", "Share": "Compartir", "Save image": "Guardar imagen", "Close": "Cerrar",
  "Previous week": "Semana anterior", "Next week": "Semana siguiente", "Loading…": "Cargando…",
  "Could not load the week.": "No se pudo cargar la semana.", "No runs this week.": "Sin corridas esta semana.",
  "Day": "Día", "Threshold pace": "Ritmo umbral", "Marathon pace": "Ritmo maratón", "Session": "Entrenamiento", "Pace": "Ritmo",
  "Rest": "Descanso", "Run": "Corrida", "Easy run": "Rodaje", "Long run": "Fondo", "Race": "Carrera", "Intervals": "Series",
  "Tempo": "Tempo", "Fartlek": "Fartlek", "Strides": "Rodaje + rectas", "{n} runs today": "{n} salidas",
};
let rl = lang === "es" || /^es\b/i.test(globalThis.navigator?.language ?? "") ? "es" : "en"; // the report's language
const t = (s, v = {}) => (rl === "es" ? ES[s] ?? s : s).replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");
const loc = () => (rl === "es" ? "es-CL" : "en");
const num = (x, d = 1) => Number(x).toLocaleString(loc(), { minimumFractionDigits: d, maximumFractionDigits: d });
const clock = (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`; };
const pace = (s) => (s > 0 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "–");
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const atNoon = (s) => new Date(`${s}T12:00:00`);
const addDays = (s, n) => { const d = atNoon(s); d.setDate(d.getDate() + n); return ymd(d); };
const mondayOf = (d) => { const x = new Date(d); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return ymd(x); };

/** The week a coach asks about: the one that just ended, or this one on a Sunday. */
export function defaultWeek(now = new Date()) {
  const m = mondayOf(now);
  return now.getDay() === 0 ? m : addDays(m, -7);
}
/** "14–20 dic 2026" / "29 dic – 4 ene 2027" */
export function rangeLabel(from) {
  const a = atNoon(from), b = atNoon(addDays(from, 6));
  const mon = (d) => d.toLocaleDateString(loc(), { month: "short" }).replace(".", "");
  return a.getMonth() === b.getMonth() ? `${a.getDate()}–${b.getDate()} ${mon(b)} ${b.getFullYear()}` : `${a.getDate()} ${mon(a)} – ${b.getDate()} ${mon(b)} ${b.getFullYear()}`;
}
/** What the day was, in words: ["Series", "5 × 1200 m"] */
export function sessionLabel(k, runs) {
  if (!k) return [runs ? t("Run") : t("Rest"), runs > 1 ? t("{n} runs today", { n: runs }) : ""];
  const reps = k.reps && k.repM ? `${k.reps} × ${k.repM >= 1000 && k.repM % 1000 === 0 ? `${k.repM / 1000} km` : `${k.repM} m`}${k.repPaceS ? ` ${rl === "es" ? "a" : "at"} ${pace(k.repPaceS)}` : ""}` : "";
  const name = { race: "Race", intervals: "Intervals", tempo: "Tempo", fartlek: "Fartlek", strides: "Strides", long: "Long run", easy: "Easy run" }[k.kind] ?? "Run";
  const extra = runs > 1 ? t("{n} runs today", { n: runs }) : "";
  return [t(name), [["intervals", "tempo", "fartlek"].includes(k.kind) ? reps : "", extra].filter(Boolean).join(" · ")];
}

// ---------- drawing ----------
const W = 1080, H = 1350, PAD = 72;
const C = { bg: "#050810", ink: "#f0f4f8", muted: "#8892a6", faint: "#4a5568", line: "#1c2636", track: "#111a27", accent: "#39ff14", hard: "#bfff00" };
const DISPLAY = '"Bebas Neue", "Oswald", "Arial Narrow", sans-serif', BODY = '"Barlow", system-ui, sans-serif', MONO = '"Space Mono", ui-monospace, monospace';
const LOGO = new Path2D("M9 22l5-12 4 7 2-3 3 8"); // the app's mark (index.html .brand), on a 32 × 32 grid

async function fontsReady() {
  try { await Promise.all([`italic 400 100px "Bebas Neue"`, `600 30px "Barlow"`, `700 26px "Space Mono"`].map((f) => document.fonts.load(f))); } catch { /* fallbacks draw fine */ }
}

/** Draws the week. wk = /api/week answer; lab = /api/lab/week answer or null; name = the runner's name or "". */
export function drawWeek(canvas, wk, lab, name) {
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext("2d");
  const text = (s, x, y, font, color, align = "left", spacing = 0) => {
    g.font = font; g.fillStyle = color; g.textAlign = align; g.textBaseline = "alphabetic";
    if ("letterSpacing" in g) g.letterSpacing = `${spacing}px`;
    g.fillText(s, x, y);
    const w = g.measureText(s).width;
    if ("letterSpacing" in g) g.letterSpacing = "0px";
    return w;
  };
  const rule = (y) => { g.strokeStyle = C.line; g.lineWidth = 2; g.beginPath(); g.moveTo(PAD, y); g.lineTo(W - PAD, y); g.stroke(); };
  g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(140, 90, 0, 140, 90, 850);
  glow.addColorStop(0, "rgba(57,255,20,.13)"); glow.addColorStop(1, "rgba(57,255,20,0)");
  g.fillStyle = glow; g.fillRect(0, 0, W, H);

  // header: the mark and the name of the app, the runner on the right
  const LS = 60, ly = 62;
  g.save(); g.translate(PAD, ly); g.scale(LS / 32, LS / 32);
  g.fillStyle = C.accent; g.beginPath(); g.roundRect(0, 0, 32, 32, 7); g.fill();
  g.strokeStyle = C.bg; g.lineWidth = 3; g.lineCap = "round"; g.lineJoin = "round"; g.stroke(LOGO);
  g.restore();
  text("PROOF OF RUN", PAD + LS + 16, ly + 50, `italic 400 58px ${DISPLAY}`, C.ink, "left", 1);
  if (name) text(name, W - PAD, ly + 46, `600 40px ${BODY}`, C.ink, "right");

  // the week
  text(t("Training week").toUpperCase(), PAD, 212, `700 24px ${MONO}`, C.accent, "left", 3);
  text(rangeLabel(wk.from).toUpperCase(), PAD - 2, 290, `italic 400 80px ${DISPLAY}`, C.ink, "left", 1);

  // one row per day
  const kinds = lab?.done ?? {}, planKm = lab?.days ? Object.fromEntries(lab.days.map((d) => [d.date, d.km])) : {};
  const X = { day: PAD, what: PAD + 150, km: 840, pace: W - PAD };
  const top = 350, rowH = 96;
  text(t("Day").toUpperCase(), X.day, top - 14, `700 20px ${MONO}`, C.muted, "left", 2);
  text(t("Session").toUpperCase(), X.what, top - 14, `700 20px ${MONO}`, C.muted, "left", 2);
  text("KM", X.km, top - 14, `700 20px ${MONO}`, C.muted, "right", 2);
  text(t("Pace").toUpperCase() + " /KM", X.pace, top - 14, `700 20px ${MONO}`, C.muted, "right", 2);
  const maxKm = Math.max(10, ...wk.days.map((d) => d.m / 1000)), barMax = X.km - 130 - X.what;
  wk.days.forEach((d, i) => {
    const y = top + i * rowH, mid = y + rowH / 2, km = d.m / 1000, ran = km > 0;
    rule(y);
    const dt = atNoon(d.date);
    text(dt.toLocaleDateString(loc(), { weekday: "short" }).replace(".", "").slice(0, 3).toUpperCase(), X.day, mid + 6, `italic 400 50px ${DISPLAY}`, ran ? C.ink : C.muted, "left", 1);
    text(String(dt.getDate()), X.day + 88, mid + 4, `500 26px ${BODY}`, C.muted);
    const [what, detail] = sessionLabel(kinds[d.date], d.runs);
    const k = kinds[d.date]?.kind, hard = ["intervals", "tempo", "fartlek", "race", "long"].includes(k);
    const w = text(what, X.what, mid - 6, `${hard ? 700 : 600} 32px ${BODY}`, ran ? (hard ? C.hard : C.ink) : C.muted);
    if (detail) text(detail, X.what + w + 14, mid - 6, `500 28px ${BODY}`, C.muted);
    // the km bar, with the plan's km as a faint mark when there is a plan
    const by = mid + 14;
    g.fillStyle = C.track; g.beginPath(); g.roundRect(X.what, by, barMax, 10, 5); g.fill();
    if (ran) { g.fillStyle = hard ? C.hard : C.accent; g.beginPath(); g.roundRect(X.what, by, Math.max(10, (km / maxKm) * barMax), 10, 5); g.fill(); }
    const pk = planKm[d.date];
    if (pk > 0) { g.fillStyle = C.ink; g.fillRect(X.what + Math.min(1, pk / maxKm) * barMax - 2, by - 4, 4, 18); }
    text(ran ? num(km) : "–", X.km, mid + 18, `italic 400 58px ${DISPLAY}`, ran ? C.ink : C.muted, "right");
    text(ran && d.s ? pace(d.s / km) : "", X.pace, mid + 14, `500 34px ${BODY}`, C.ink, "right");
  });
  rule(top + 7 * rowH);

  // the week's numbers: the total km, then his two key paces today (threshold and marathon, from the plan's current
  // fitness: Daniels VDOT); without a training lab, the week's time and average pace instead
  const y0 = top + 7 * rowH + 64, col = (W - 2 * PAD) / 3;
  const pc = lab?.paces;
  const stats = [[t("Total"), num(wk.m / 1000), "km", C.accent],
    ...(pc ? [[t("Threshold pace"), pace(pc.threshold), "/km", C.ink], [t("Marathon pace"), pace(pc.marathon), "/km", C.ink]]
      : [[t("Total time"), wk.s ? clock(wk.s) : "–", "", C.ink], [t("Avg pace"), pace(wk.paceS), wk.paceS ? "/km" : "", C.ink]])];
  stats.forEach(([label, v, unit, color], i) => {
    const x = PAD + col * i;
    text(label.toUpperCase(), x, y0, `700 22px ${MONO}`, C.muted, "left", 2);
    const w = text(v, x - 2, y0 + 92, `italic 400 ${v.length > 6 ? 86 : 100}px ${DISPLAY}`, color);
    if (unit) text(unit, x + w + 8, y0 + 92, `600 30px ${BODY}`, C.muted);
  });
  const runs = wk.runs === 1 ? t("1 run") : t("{n} runs", { n: wk.runs });
  text([runs, lab?.km ? t("planned {km} km", { km: num(lab.km) }) : null].filter(Boolean).join("  ·  "), PAD, H - 52, `500 28px ${BODY}`, C.muted);
  text("proofofrun.verning.cl", W - PAD, H - 52, `400 22px ${MONO}`, C.faint, "right", 1);
}

// ---------- the sheet ----------
let ctx = null, from = null;
/** ctx: { api(path, body?), me(), labKey(me) → key or null } */
export function openWeekReport(c) {
  ctx = c; from = defaultWeek();
  document.getElementById("weekDlg")?.remove();
  const dlg = document.createElement("dialog");
  dlg.id = "weekDlg"; dlg.className = "wk-dlg";
  dlg.innerHTML = `<div class="wk">
      <div class="wk-head"><h3></h3><span><button type="button" class="btn sm" data-wk="lang"></button> <button type="button" class="btn sm" data-wk="close">✕</button></span></div>
      <div class="wk-nav"><button type="button" class="btn sm" data-wk="prev">‹</button><b class="wk-range"></b><button type="button" class="btn sm" data-wk="next">›</button></div>
      <div class="wk-pic"><canvas></canvas><p class="hint wk-msg"></p></div>
      <div class="wk-btns"><button type="button" class="btn primary wide" data-wk="share" disabled></button></div>
    </div>`;
  document.body.append(dlg);
  const close = () => { dlg.close(); dlg.remove(); };
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) return close();
    const b = e.target.closest("[data-wk]");
    if (!b || b.disabled) return;
    const k = b.dataset.wk;
    if (k === "close") close();
    else if (k === "prev") { from = addDays(from, -7); draw(dlg); }
    else if (k === "next") { from = addDays(from, 7); draw(dlg); }
    else if (k === "lang") { rl = rl === "es" ? "en" : "es"; draw(dlg); }
    else if (k === "share") share(dlg, b);
  });
  dlg.showModal();
  draw(dlg);
}

function labels(dlg) {
  dlg.querySelector("h3").textContent = t("Weekly report");
  const q = (k) => dlg.querySelector(`[data-wk="${k}"]`);
  q("lang").textContent = rl === "es" ? "EN" : "ES";
  q("close").setAttribute("aria-label", t("Close"));
  q("prev").setAttribute("aria-label", t("Previous week"));
  q("next").setAttribute("aria-label", t("Next week"));
  q("share").textContent = navigator.canShare ? t("Share") : t("Save image");
  dlg.querySelector("canvas").setAttribute("aria-label", t("Weekly report"));
}

let seq = 0;
async function draw(dlg) {
  const my = ++seq, me = ctx.me(), key = ctx.labKey?.(me);
  labels(dlg);
  const canvas = dlg.querySelector("canvas"), msg = dlg.querySelector(".wk-msg"), shareBtn = dlg.querySelector('[data-wk="share"]');
  dlg.querySelector(".wk-range").textContent = rangeLabel(from);
  dlg.querySelector('[data-wk="next"]').disabled = from >= mondayOf(new Date());
  shareBtn.disabled = true; msg.hidden = false; msg.textContent = t("Loading…"); canvas.hidden = true;
  try {
    const [wk, lab, name] = await Promise.all([
      ctx.api(`/api/week?address=${me}&from=${from}`),
      key ? ctx.api("/api/lab/week", { labKey: key, address: me, from }).catch(() => null) : null,
      lookupName(me).catch(() => ""),
      fontsReady(),
    ]);
    if (my !== seq) return;
    drawWeek(canvas, wk, lab, name ?? "");
    canvas.hidden = false; msg.hidden = !!wk.runs; msg.textContent = wk.runs ? "" : t("No runs this week.");
    shareBtn.disabled = false;
  } catch {
    if (my === seq) msg.textContent = t("Could not load the week.");
  }
}

async function share(dlg, btn) {
  const canvas = dlg.querySelector("canvas");
  const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
  if (!blob) return;
  const name = `${rl === "es" ? "semana" : "week"}-${from}.png`;
  const file = new File([blob], name, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    btn.disabled = true;
    try { await navigator.share({ files: [file], title: `${t("Weekly report")} · ${rangeLabel(from)}` }); } catch { /* he closed the share sheet */ }
    btn.disabled = false;
    return;
  }
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
