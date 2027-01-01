// Home, the way a watch app opens: your last run first (big numbers, heart-rate zones, the climb, how it felt),
// today's session from the coach, then your live challenges (mobile.js hero) and what your friends ran (the feed).
//
// Where the numbers come from:
//   - the owner of the training lab with a lab key on this device: POST /api/lab/home (his Garmin run as the watch saw
//     it, heart rate included, and the plan's day). No signature is asked for on Home: without a key, the public data;
//   - everyone: GET /api/activities?address= (the history: Garmin, Strava import or uploaded .FIT files; date, km, time,
//     climb) and GET /api/feed?a=… for the friends in "Mis contactos" (kudos: POST /api/feed/kudos, one signature).
import "./home-feed.css";
import { lang, locale } from "./i18n.js";
import { contacts, label, lookupName, openContacts } from "./contacts.js";
import { openWeekReport } from "./week-report.js";

const ES = {
  "How did it feel?": "¿Cómo te sentiste?", "Very easy": "Muy fácil", "Easy": "Fácil", "Fair": "Justo", "Hard": "Duro", "Very hard": "Muy duro",
  "You said it felt: {f}": "Dijiste que se sintió: {f}", "change": "cambiar", "Effort on your watch: {r}/10": "Esfuerzo en tu reloj: {r}/10", "Saved": "Anotado",
  "Recovery today": "Recuperación de hoy",
  "You slept without your watch: no sleep or HRV last night, so this morning's resting HR and Body Battery do not count against you.": "Dormiste sin reloj: sin sueño ni VFC de anoche, el pulso en reposo y la Body Battery de esta mañana no cuentan en contra.",
  "Recovery came out low, but your session stays as planned: go by feel. If it is low again tomorrow, the plan adjusts.": "Tu recuperación salió baja, pero tu sesión se mantiene: hazla por sensaciones. Si mañana sigue baja, el plan se ajusta.", "Ready to train hard": "Listo para entrenar fuerte", "Go easy on intensity": "Baja un poco la intensidad",
  "Recover: easy or rest": "Recupera: suave o descanso", "Sleep": "Sueño", "HRV": "VFC", "Resting HR": "FC en reposo", "Body Battery": "Body Battery",
  "Stress yesterday": "Estrés ayer", "normal {b}": "normal {b}", "{s} sleep score": "puntaje de sueño {s}",
  "Wear your watch to sleep: sleep and HRV make this score much better.": "Duerme con el reloj: con sueño y VFC este puntaje es mucho más preciso.",
  "Compared with your own last 30 days.": "Comparado con tus propios últimos 30 días.",
  "Your last run": "Tu última corrida", "Today": "Hoy", "Yesterday": "Ayer", "Before": "Antes",
  "Distance": "Distancia", "Time": "Tiempo", "Pace": "Ritmo", "Avg HR": "FC media", "Max": "máx.", "Cadence": "Cadencia", "Climb": "Desnivel",
  "Training effect": "Efecto", "Load": "Carga", "Felt": "Sensación", "Effort": "Esfuerzo", "Heart-rate zones": "Zonas de pulso",
  "Open in Garmin Connect ↗": "Ver en Garmin Connect ↗", "From your Garmin": "Desde tu Garmin", "From your history": "Desde tu historial",
  "Today's session": "Entrenamiento de hoy", "Done": "Hecho", "Rest day": "Descanso", "Tomorrow": "Mañana", "This week": "Esta semana",
  "Open the coach": "Abrir el coach", "+ gym {m} min": "+ gimnasio {m} min", "away": "sin correr",
  "No runs yet": "Todavía no hay corridas",
  "Connect your watch: Garmin, Strava, or upload .FIT files from Polar, COROS, Suunto and others in your passport.": "Conecta tu reloj: Garmin, Strava, o sube archivos .FIT de Polar, COROS, Suunto y otros en tu pasaporte.",
  "Add my runs": "Agregar mis corridas",
  "Friends": "Amigos", "What your friends ran": "Lo que corrieron tus amigos",
  "Add friends in Contacts to see their runs here, and they see yours.": "Agrega amigos en Contactos para ver sus corridas aquí (y ellos ven las tuyas).",
  "Add friends": "Agregar amigos", "Kudos": "Bien ahí", "you": "tú", "ran": "corrió", "raced": "corrió una carrera",
  "Active challenges": "Desafíos activos", "Weekly report for my coach": "Informe semanal para mi coach",
  "very weak": "muy débil", "weak": "débil", "normal": "normal", "strong": "fuerte", "very strong": "muy fuerte",
  "Easy": "Suave", "Easy + strides": "Suave + strides", "Long run": "Fondo", "Long run with marathon pace": "Fondo con ritmo maratón", "Threshold": "Umbral", "Intervals": "Intervalos", "Marathon pace": "Ritmo maratón", "Rest": "Descanso",
  "How it went vs the plan": "Cómo te fue vs el plan", "Extra run": "Corrida extra", "Run": "Corrida",
  "excellent": "Excelente", "good": "Bien", "fair": "Regular", "poor": "Por mejorar",
  "Reps": "Series", "Rep length": "Largo de series", "Even reps": "Series parejas", "Warm-up & cool-down": "Calentamiento y enfriamiento", "Aerobic drift": "Deriva aeróbica",
  "warmup": "Calentamiento", "set": "Serie", "cooldown": "Enfriamiento", "run": "Corrida",
  "faster": "más rápido", "slower": "más lento", "target": "objetivo", "{n} activities, one session": "{n} actividades, una sesión", "Day total": "Total del día", "{n} activities": "{n} actividades",
  "The plan had eased this day to an easy run; you ran the original session, so it is scored as that one.": "El plan había cambiado este día a un rodaje suave; hiciste la sesión original, así que se evalúa como esa.",
  "You ran a workout on an easy day: scored as the plan's {w} session.": "Hiciste series en un día suave: se evalúa como la sesión {w} de tu plan.",
  "AI coach": "Coach IA", "The coach is reviewing your session…": "El coach está revisando tu sesión…", "Reading your watch data…": "Leyendo los datos del reloj…",
  "Planned for {d}, done this day": "Planificada para el {d}, hecha este día", "Refresh": "Actualizar", "Looking for new runs in Garmin…": "Buscando corridas nuevas en Garmin…",
  "New run from Garmin": "Corrida nueva desde Garmin", "Up to date with Garmin": "Al día con Garmin", "Garmin is not answering right now. Try again in a minute.": "Garmin no responde ahora. Intenta en un minuto.",
  "Rest day, run anyway": "Día de descanso, corriste igual",
  "{n} min ago": "hace {n} min", "{n} h ago": "hace {n} h", "{n} d ago": "hace {n} d",
};
const t = (s, v = {}) => (lang === "es" ? ES[s] ?? s : s).replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const num = (x, d = 1) => Number(x).toLocaleString(locale, { minimumFractionDigits: d, maximumFractionDigits: d });
const clock = (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`; };
const pace = (s) => (s > 0 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "–");
const ago = (ms) => { const m = Math.max(1, Math.round((Date.now() - ms) / 60000)); return m < 60 ? t("{n} min ago", { n: m }) : m < 48 * 60 ? t("{n} h ago", { n: Math.round(m / 60) }) : t("{n} d ago", { n: Math.round(m / 1440) }); };
function dayLabel(dateStr, time) {
  const d = new Date(`${dateStr}T12:00:00`), today = new Date(); today.setHours(12, 0, 0, 0);
  const diff = Math.round((today - d) / 86400000);
  const w = diff === 0 ? t("Today") : diff === 1 ? t("Yesterday") : d.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "short" });
  return time ? `${w} · ${time}` : w;
}

let ctx = null;
const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; } })(); // his day follows him abroad
/** ctx: { api(path, body?), me(), asOwner(fn(token)) } */
export function setupHomeFeed(c) {
  ctx = c;
  const app = $("app");
  if (!app || $("homeRun")) return;
  const run = Object.assign(document.createElement("section"), { id: "homeRun", className: "home-run", hidden: true });
  const feed = Object.assign(document.createElement("section"), { id: "homeFeed", className: "home-feed", hidden: true });
  // today's session and recovery: their own block, so on a computer they sit in the right column next to the run
  const day = Object.assign(document.createElement("section"), { id: "homeDay", className: "home-run", hidden: true });
  ($("hero") ?? $("nextStrip") ?? app.querySelector(".account"))?.before(run);
  run.after(day);
  ($("nextStrip") ?? app.querySelector(".account"))?.after(feed);
  document.addEventListener("click", onClick);
  stayFresh();
}

const labKey = (me) => { try { const k = JSON.parse(localStorage.getItem(`rop-lab-${me}`) ?? "null"); return k && k.expires > Date.now() + 60_000 ? k.key : null; } catch { return null; } };

/** Draws Home's run, today and feed. Quiet on errors: Home must never break. */
export async function renderHomeFeed() {
  const me = ctx?.me();
  if (!me) return;
  const runBox = $("homeRun"), feedBox = $("homeFeed");
  if (!runBox) return;
  const key = labKey(me);
  const [lab, pub, feed] = await Promise.all([
    key ? ctx.api("/api/lab/home", { labKey: key, address: me, tz: TZ }).catch(() => null) : null,
    ctx.api(`/api/activities?address=${me}&limit=7`).catch(() => null),
    ctx.api(`/api/feed?a=${[me, ...friends()].join(",")}`).catch(() => null),
  ]);
  shown = lab ? sig(lab) : null; drawnAt = Date.now();
  runBox.hidden = false;
  runBox.innerHTML = lab?.last ? garminRun(lab) + sessionCard(lab.session) : pub?.activities?.length ? plainRun(pub) : emptyRun(me);
  const dayBox = $("homeDay");
  if (dayBox) { const h = lab?.last ? todayCard(lab) + recoveryCard(lab.recovery) : ""; dayBox.hidden = !h; dayBox.innerHTML = h; }
  if (feedBox) { feedBox.hidden = false; feedBox.innerHTML = feedHtml(feed?.items ?? [], me); hydrate(feedBox); }
  if (key && lab) {
    // a quick look at Garmin for runs not here yet (the server checks every 15 min too); new ones → draw again
    if (!refreshing) refresh(false);
    // the coach's review is written a few seconds after a new session: look once more
    const s = lab.session;
    if (s?.status === "done" && !s.review && !reviewWait) { reviewWait = true; setTimeout(() => { renderHomeFeed().catch(() => {}); }, 30_000); }
  }
}
let refreshing = false, reviewWait = false;
// what Home shows now: the last run, its review and the last sync; a change means Home is out of date
let shown = null, drawnAt = 0;
const sig = (lab) => `${lab.last?.id ?? ""}|${lab.session?.review ? 1 : 0}|${lab.sync ?? ""}`;
/** Home open on the phone: back from another app, or every 5 min while it stays open, catch what arrived meanwhile. */
function stayFresh() {
  const onHome = () => !document.hidden && $("homeRun") && !$("homeRun").hidden && $("homeRun").offsetParent !== null;
  const check = () => { if (onHome() && Date.now() - drawnAt > 60_000) refresh(false); };
  document.addEventListener("visibilitychange", check);
  setInterval(check, 5 * 60_000);
}
async function refresh(force) {
  const me = ctx?.me(), key = me && labKey(me);
  if (!key || refreshing) return;
  refreshing = true;
  const note = (txt) => { const el = $("homeSyncNote"); if (el) el.textContent = txt; };
  const btn = document.querySelector("[data-home-refresh]");
  if (btn) btn.disabled = true;
  if (force) note(t("Looking for new runs in Garmin…"));
  try {
    const r = await ctx.api("/api/lab/refresh", { labKey: key, address: me, force, tz: TZ });
    if (r.fresh > 0) { reviewWait = false; refreshing = false; await renderHomeFeed(); note(t("New run from Garmin")); return; }
    // the server may already have it (its own check every 15 min): draw again whenever what it has is newer than the screen
    if (force || shown !== null) {
      const lab = await ctx.api("/api/lab/home", { labKey: key, address: me, tz: TZ }).catch(() => null);
      if (lab && sig(lab) !== shown) {
        const newRun = (lab.last?.id ?? "") !== (shown ?? "").split("|")[0];
        refreshing = false; await renderHomeFeed();
        if (force) note(t(newRun ? "New run from Garmin" : "Up to date with Garmin"));
        return;
      }
    }
    if (force) note(t("Up to date with Garmin"));
  } catch (e) { if (force) note(t(e.message) || t("Garmin is not answering right now. Try again in a minute.")); }
  finally { refreshing = false; const b = document.querySelector("[data-home-refresh]"); if (b) b.disabled = false; }
}

// ---------- the session: what the plan asked vs what he ran that day, scored (server/sessions.mjs) ----------
const PART = { volume: "Distance", reps: "Reps", repDist: "Rep length", pace: "Pace", consistency: "Even reps", warmCool: "Warm-up & cool-down", decoupling: "Aerobic drift" };
function partDetail(x) {
  if (x.key === "volume") return `${num(x.done)} / ${num(x.target)} km`;
  if (x.key === "reps") return `${x.done} / ${x.target}`;
  if (x.key === "repDist") return `${x.done} / ${x.target} m`;
  if (x.key === "pace") return `${pace(x.done)} · ${t("target")} ${pace(x.target[0])}–${pace(x.target[1])}${x.dev ? ` (${num(Math.abs(x.dev))} % ${t(x.dev < 0 ? "faster" : "slower")})` : ""}`;
  if (x.key === "consistency") return `± ${num(x.cv)} %`;
  if (x.key === "warmCool") return `${num(x.done[0])} + ${num(x.done[1])} / ${num(x.target[0])} + ${num(x.target[1])} km`;
  if (x.key === "decoupling") return `${num(x.done)} %`;
  return "";
}
function ring(score, g) {
  const c = 2 * Math.PI * 26, off = c * (1 - score / 100);
  return `<svg class="ss-ring ss-${g}" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="26" class="ss-track"/><circle cx="32" cy="32" r="26" class="ss-val" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"/></svg>`;
}
function sessionCard(e) {
  if (!e?.runs?.length) return "";
  const p = e.planned;
  const title = e.status === "extra" ? (p?.type === "rest" ? t("Rest day, run anyway") : t("Extra run")) : `${t(p.title ?? p.type)} · ${num(p.km)} km`;
  const reps = p?.steps?.find((s) => s.kind === "reps");
  const want = reps ? `${reps.n} × ${reps.distM >= 1000 ? `${num(reps.distM / 1000)} km` : `${reps.distM} m`}${p.pace ? ` @ ${pace(p.pace[0])}–${pace(p.pace[1])}` : ""}` : p?.pace ? `${pace(p.pace[0])}–${pace(p.pace[1])} /km` : "";
  const runs = e.runs.map((r) => `<span class="ss-run"><b>${t(r.role)}</b> ${num(r.km)} km · ${pace(r.paceS)} /km</span>`).join("");
  const repRow = e.reps?.length ? `<div class="ss-reps">${e.reps.map((r, i) => `<span><small>${i + 1}</small>${pace(r.paceS)}</span>`).join("")}</div>` : "";
  const parts = (e.parts ?? []).map((x) => `<div class="ss-part"><span>${t(PART[x.key] ?? x.key)}</span><span class="ss-bar"><i class="ss-${x.score >= 90 ? "excellent" : x.score >= 75 ? "good" : x.score >= 60 ? "fair" : "poor"}" style="width:${x.score}%"></i></span><b>${x.score}</b><small>${esc(partDetail(x))}</small></div>`).join("");
  const moved = e.movedFrom ? `<p class="hint">${esc(t("Planned for {d}, done this day", { d: dayLabel(e.movedFrom) }))}</p>`
    : e.ranOriginal ? `<p class="hint">${esc(t("The plan had eased this day to an easy run; you ran the original session, so it is scored as that one."))}</p>`
    : e.likeDate ? `<p class="hint">${esc(t("You ran a workout on an easy day: scored as the plan's {w} session.", { w: want || t(p.title ?? p.type) }))}</p>` : "";
  const review = e.review ? `<div class="ss-review"><span class="field-l">${t("AI coach")}</span><p>${esc(e.review)}</p></div>`
    : e.partial ? `<p class="hint">${t("Reading your watch data…")}</p>` : e.score != null ? `<p class="hint">${t("The coach is reviewing your session…")}</p>` : "";
  return `<article class="td ss">
    <div class="lr-top"><span class="hc-kicker">${t("How it went vs the plan")}</span><span class="hint">${esc(dayLabel(e.date))}</span></div>
    <div class="ss-head">
      ${e.score != null ? `<div class="ss-score">${ring(e.score, e.grade)}<b>${e.score}</b></div>` : ""}
      <div class="ss-what"><div class="td-title">${esc(title)}</div>${want ? `<p class="td-sub">${esc(want)}</p>` : ""}${e.grade ? `<span class="tag ss-tag ss-${e.grade}">${t(e.grade)}</span>` : ""}</div>
    </div>
    ${moved}
    ${e.runs.length > 1 ? `<div class="field-l">${t("{n} activities, one session", { n: e.runs.length })}</div>` : ""}
    <div class="ss-runs">${runs}</div>
    ${repRow}
    ${parts ? `<div class="ss-parts">${parts}</div>` : ""}
    ${feelRow(e)}
    ${review}
  </article>`;
}
// ---------- how it felt: 1 very easy … 5 very hard (POST /api/lab/feel; also asked on Telegram) ----------
const FEELS = [["😌", "Very easy"], ["🙂", "Easy"], ["😐", "Fair"], ["😮‍💨", "Hard"], ["🥵", "Very hard"]];
function feelRow(e) {
  if (e.watchRpe != null) return `<p class="hint">${t("Effort on your watch: {r}/10", { r: e.watchRpe })}</p>`;
  if (e.feel) return `<p class="hint">${t("You said it felt: {f}", { f: `${FEELS[e.feel - 1][0]} ${t(FEELS[e.feel - 1][1]).toLowerCase()}` })} <button type="button" class="btn link" data-feel-edit="${esc(e.date)}">${t("change")}</button></p>`;
  return `<div class="ss-feel" data-feel-date="${esc(e.date)}"><span class="field-l">${t("How did it feel?")}</span><div>${FEELS.map(([i, l], k) => `<button type="button" data-feel="${k + 1}" title="${esc(t(l))}"><span aria-hidden="true">${i}</span><small>${esc(t(l))}</small></button>`).join("")}</div></div>`;
}
// ---------- today's recovery (server/coach-models.mjs recovery()) ----------
const REC = { hrv: "HRV", sleep: "Sleep", rhr: "Resting HR", bb: "Body Battery", stress: "Stress yesterday" };
function recDetail(x) {
  if (x.key === "sleep") return `${Math.floor(x.value / 60)} h ${String(x.value % 60).padStart(2, "0")}${x.sleepScore ? ` · ${t("{s} sleep score", { s: x.sleepScore })}` : ""}`;
  if (x.key === "hrv") return `${x.value} ms · ${t("normal {b}", { b: x.base })}`;
  if (x.key === "rhr") return `${x.value} ppm · ${t("normal {b}", { b: num(x.base) })}`;
  return `${x.value} · ${t("normal {b}", { b: x.base })}`;
}
function recoveryCard(r) {
  const noWatch = r?.noWatch ? `<p class="hint">${t("You slept without your watch: no sleep or HRV last night, so this morning's resting HR and Body Battery do not count against you.")}</p>` : "";
  if (r?.noWatch && r.score == null) return `<article class="td ss rc"><div class="lr-top"><span class="hc-kicker">${t("Recovery today")}</span><span class="hint">${t("From your Garmin")}</span></div>${noWatch}</article>`;
  if (!r || r.score == null) return "";
  const g = { green: "good", amber: "fair", red: "poor" }[r.status];
  const verdict = { green: "Ready to train hard", amber: "Go easy on intensity", red: "Recover: easy or rest" }[r.status];
  const parts = r.parts.map((x) => `<div class="ss-part"><span>${t(REC[x.key] ?? x.key)}</span><span class="ss-bar"><i class="ss-${x.score >= 75 ? "good" : x.score >= 50 ? "fair" : "poor"}" style="width:${x.score}%"></i></span><b>${x.score}</b><small>${esc(recDetail(x))}</small></div>`).join("");
  return `<article class="td ss rc">
    <div class="lr-top"><span class="hc-kicker">${t("Recovery today")}</span><span class="hint">${t("From your Garmin")}</span></div>
    <div class="ss-head">
      <div class="ss-score">${ring(r.score, g)}<b>${r.score}</b></div>
      <div class="ss-what"><div class="td-title">${t(verdict)}</div><p class="td-sub">${t("Compared with your own last 30 days.")}</p></div>
    </div>
    <div class="ss-parts">${parts}</div>
    ${noWatch || (r.missing?.includes("sleep") ? `<p class="hint">${t("Wear your watch to sleep: sleep and HRV make this score much better.")}</p>` : "")}
  </article>`;
}
const friends = () => contacts().filter((c) => c.kind !== "club").map((c) => c.address).slice(0, 39);

// ---------- the last run ----------
function zonesBar(z) {
  const tot = (z ?? []).reduce((a, b) => a + b, 0);
  if (!tot) return "";
  return `<div class="hr-zones"><div class="field-l">${t("Heart-rate zones")}</div><div class="hz-bar">${z.map((s, i) => s > 0 ? `<i class="z${i + 1}" style="flex:${s}" title="Z${i + 1} · ${Math.round(s / 60)} min"></i>` : "").join("")}</div>
    <div class="hz-leg">${z.map((s, i) => `<span><b class="z${i + 1}"></b>Z${i + 1} ${Math.round(s / 60)}′</span>`).join("")}</div></div>`;
}
function elevSvg(p) {
  if (!Array.isArray(p) || p.length < 4) return "";
  const lo = Math.min(...p), hi = Math.max(...p), span = Math.max(8, hi - lo), W = 300, H = 46;
  const pts = p.map((v, i) => `${((i / (p.length - 1)) * W).toFixed(1)},${(H - 4 - ((v - lo) / span) * (H - 10)).toFixed(1)}`);
  return `<svg class="elev" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="M0,${H} L${pts.join(" L")} L${W},${H} Z" class="elev-fill"/><path d="M${pts.join(" L")}" class="elev-line"/></svg>`;
}
function garminRun(h) {
  const r = h.last, time = r.start?.slice(11, 16);
  const facts = [
    r.avgHr ? [t("Avg HR"), `${r.avgHr}<small> ${t("Max")} ${r.maxHr ?? "–"}</small>`] : null,
    r.cadence ? [t("Cadence"), `${r.cadence}<small> ppm</small>`] : null,
    [t("Climb"), `+${r.elev}<small> m</small>`],
    r.te ? [t("Training effect"), num(r.te)] : null,
    r.load ? [t("Load"), r.load] : null,
    r.feel || r.rpe ? [t("Felt"), `${esc(r.feel ? t(r.feel) : "–")}${r.rpe ? `<small> · ${r.rpe}/10</small>` : ""}`] : null,
  ].filter(Boolean);
  const w = r.weather ? `${Math.round(r.weather.tempC)}°C · ${lang === "es" ? "rocío" : "dew"} ${Math.round(r.weather.dewC)}°C` : "";
  const before = (h.recent ?? []).filter((x) => x.km >= 1).slice(0, 5);
  return `<article class="lr">
    <div class="lr-top"><span class="hc-kicker">${t("Your last run")}</span><span class="hint">${esc(dayLabel(r.date, time))}${w ? ` · ${esc(w)}` : ""}</span></div>
    <div class="lr-big">
      <div><b>${num(r.km, 2)}</b><span>km</span></div>
      <div><b>${clock(r.s)}</b><span>${t("Time")}</span></div>
      <div><b>${pace(r.paceS)}</b><span>/km</span></div>
    </div>
    ${r.day ? `<p class="lr-day">${t("Day total")}: <b>${num(r.day.km)} km</b> · ${clock(r.day.s)} · ${t("{n} activities", { n: r.day.n })}</p>` : ""}
    ${r.workout?.reps?.length ? `<p class="lr-day">${t("Reps")}: <b>${r.workout.reps.length} × ${repDist(r.workout.reps)}</b> · ${r.workout.reps.map((x) => pace(x.paceS ?? x.timeS / (x.distM / 1000))).join(" · ")} /km</p>` : ""}
    ${elevSvg(r.profile)}
    <dl class="lr-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
    ${zonesBar(r.zones)}
    <div class="lr-foot"><span class="hint">${t("From your Garmin")}${h.sync ? ` · ${esc(ago(Date.parse(h.sync)))}` : ""} <span id="homeSyncNote" aria-live="polite"></span></span><button type="button" class="btn sm" data-home-refresh="1">↻ ${t("Refresh")}</button><a class="btn link" href="https://connect.garmin.com/modern/activity/${encodeURIComponent(r.id)}" target="_blank" rel="noopener">${t("Open in Garmin Connect ↗")}</a></div>
    ${before.length ? `<div class="lr-before"><div class="field-l">${t("Before")}</div>${before.map((x) => `<div class="lr-row"><span>${esc(dayLabel(x.date))}</span><b>${num(x.km)} km${x.n > 1 ? `<small> · ${x.n}</small>` : ""}</b><span>${clock(x.s)}</span><span>${pace(x.s / x.km)} /km</span>${x.avgHr ? `<span class="hint">${x.avgHr} ppm</span>` : "<span></span>"}</div>`).join("")}</div>` : ""}
    ${reportBtn()}
  </article>`;
}
// the reps' typical length, rounded the way a runner says it: 1600 m, 400 m, 1 km
function repDist(reps) {
  const m = [...reps.map((x) => x.distM)].sort((a, b) => a - b)[Math.floor(reps.length / 2)];
  const r = m >= 1000 ? Math.round(m / 100) * 100 : Math.round(m / 50) * 50;
  return r >= 1000 && r % 1000 === 0 ? `${r / 1000} km` : `${r} m`;
}
function plainRun(p) {
  const runs = p.activities.filter((a) => a.m >= 500);
  const r = runs[0];
  if (!r) return emptyRun(ctx.me());
  const d = new Date(r.start * 1000), date = d.toISOString().slice(0, 10);
  const src = p.source === "garmin" ? t("From your Garmin") : t("From your history");
  return `<article class="lr">
    <div class="lr-top"><span class="hc-kicker">${t("Your last run")}</span><span class="hint">${esc(dayLabel(date, d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })))}</span></div>
    <div class="lr-big"><div><b>${num(r.m / 1000, 2)}</b><span>km</span></div><div><b>${clock(r.s)}</b><span>${t("Time")}</span></div><div><b>${pace(r.s / (r.m / 1000))}</b><span>/km</span></div></div>
    <dl class="lr-facts"><div><dt>${t("Climb")}</dt><dd>+${r.elev}<small> m</small></dd></div></dl>
    <div class="lr-foot"><span class="hint">${src}</span><a class="btn link" href="/p/${esc(ctx.me())}#historial-strava">${lang === "es" ? "Mi historial ↗" : "My history ↗"}</a></div>
    ${runs.length > 1 ? `<div class="lr-before"><div class="field-l">${t("Before")}</div>${runs.slice(1, 6).map((x) => `<div class="lr-row"><span>${esc(dayLabel(new Date(x.start * 1000).toISOString().slice(0, 10)))}</span><b>${num(x.m / 1000)} km</b><span>${clock(x.s)}</span><span>${pace(x.s / (x.m / 1000))} /km</span><span></span></div>`).join("")}</div>` : ""}
    ${reportBtn()}
  </article>`;
}
const reportBtn = () => `<button type="button" class="btn dark wide lr-report" data-week-report="1">📊 ${t("Weekly report for my coach")}</button>`;
function emptyRun(me) {
  return `<article class="lr lr-empty"><span class="hc-kicker">${t("Your last run")}</span><h2>${t("No runs yet")}</h2>
    <p class="hint">${t("Connect your watch: Garmin, Strava, or upload .FIT files from Polar, COROS, Suunto and others in your passport.")}</p>
    <a class="btn primary" href="/p/${esc(me)}#historial-strava">${t("Add my runs")}</a></article>`;
}

// ---------- today, from the coach ----------
function todayCard(h) {
  const d = h.today;
  if (!d) return "";
  const p = h.paces ?? {};
  const done = d.doneKm > 0;
  const title = d.type === "rest" ? t("Rest day") : `${t(d.title ?? d.type)} · ${num(d.km)} km`;
  const paceTxt = d.pace ? `${pace(d.pace[0])}–${pace(d.pace[1])} /km` : "";
  const reps = d.steps?.find((s) => s.kind === "reps");
  const detail = reps ? `${reps.n} × ${reps.distM >= 1000 ? `${num(reps.distM / 1000)} km` : `${reps.distM} m`}${p ? "" : ""}` : d.steps?.some((s) => s.kind === "strides") ? "6 × 20″ strides" : "";
  const tm = h.tomorrow;
  const wk = h.week;
  const pct = wk?.plannedKm ? Math.min(100, (100 * wk.doneKm) / wk.plannedKm) : 0;
  return `<article class="td">
    <div class="lr-top"><span class="hc-kicker">${t("Today's session")}</span>${done ? `<span class="tag ok">✓ ${t("Done")} · ${num(d.doneKm)} km</span>` : ""}</div>
    <div class="td-title">${esc(title)}</div>
    ${paceTxt || detail ? `<p class="td-sub">${esc([detail, paceTxt].filter(Boolean).join(" · "))}</p>` : ""}
    ${d.gym ? `<p class="td-gym">${esc(t("+ gym {m} min", { m: d.gym.min }))}${d.gym.done ? " ✓" : ""}</p>` : ""}
    ${d.away ? `<p class="hint">${t("away")}: ${esc(d.away)}</p>` : ""}
    ${d.caution && !done ? `<p class="hint">${t("Recovery came out low, but your session stays as planned: go by feel. If it is low again tomorrow, the plan adjusts.")}</p>` : ""}
    ${wk ? `<div class="td-week"><span class="field-l">${t("This week")}</span><span class="td-bar"><i style="width:${pct.toFixed(0)}%"></i></span><b>${num(wk.doneKm)} / ${num(wk.plannedKm)} km</b></div>` : ""}
    ${tm ? `<p class="hint">${t("Tomorrow")}: ${esc(tm.type === "rest" ? t("Rest") : `${t(tm.title ?? tm.type)} ${num(tm.km)} km`)}${tm.gym ? ` ${esc(t("+ gym {m} min", { m: tm.gym.min }))}` : ""}</p>` : ""}
    <button type="button" class="btn dark wide" data-home-coach="1">${t("Open the coach")}</button>
  </article>`;
}

// ---------- the friends feed ----------
function feedHtml(items, me) {
  const head = `<div class="sec-head"><h2>${t("What your friends ran")}</h2></div>`;
  const others = items.filter((x) => x.address !== me);
  if (!others.length) return `${head}<div class="feed-empty"><p class="hint">${t("Add friends in Contacts to see their runs here, and they see yours.")}</p><button type="button" class="btn dark" data-home-contacts="1">${t("Add friends")}</button></div>`;
  return `${head}<div class="feed">${items.slice(0, 25).map((x) => {
    const mine = x.address === me, k = x.kudos ?? [], liked = k.includes(me);
    const name = mine ? t("you") : label(x.address);
    return `<article class="fd">
      <a class="fd-av" href="/p/${esc(x.address)}" aria-hidden="true" tabindex="-1">${esc((name.trim()[0] ?? "★").toUpperCase())}</a>
      <div class="fd-main"><div><a class="fd-who" href="/p/${esc(x.address)}" data-who="${esc(x.address)}">${esc(name)}</a> <span class="hint">${x.race ? t("raced") : t("ran")} · ${esc(ago(x.start * 1000))}</span></div>
        <div class="fd-nums"><b>${num(x.m / 1000)} km</b><span>${clock(x.s)}</span><span>${pace(x.s / (x.m / 1000))} /km</span>${x.elev ? `<span>+${x.elev} m</span>` : ""}</div></div>
      ${mine ? (k.length ? `<span class="fd-k hint">${k.length} ${t("Kudos")}</span>` : "<span></span>") : `<button type="button" class="fd-k btn sm${liked ? " on" : ""}" data-kudos="${esc(x.address)}|${esc(x.id ?? x.start)}" aria-pressed="${liked}">${t("Kudos")}${k.length ? ` · ${k.length}` : ""}</button>`}
    </article>`;
  }).join("")}</div>`;
}
function hydrate(box) {
  for (const el of box.querySelectorAll("[data-who]")) lookupName(el.dataset.who).then((n) => { if (n) { el.textContent = n; const av = el.closest(".fd")?.querySelector(".fd-av"); if (av) av.textContent = n.trim()[0].toUpperCase(); } }).catch(() => {});
}

async function onClick(e) {
  if (e.target.closest("[data-home-coach]")) { document.querySelector('#tabbar [data-tab="coach"]')?.click() ?? document.querySelector('[data-nav="coach"]')?.click(); return; }
  if (e.target.closest("[data-home-contacts]")) { openContacts(); return; }
  if (e.target.closest("[data-home-refresh]")) { refresh(true); return; }
  const fe = e.target.closest("[data-feel-edit]");
  if (fe) { fe.closest("p").outerHTML = feelRow({ date: fe.dataset.feelEdit, watchRpe: null, feel: null }); return; }
  const fb = e.target.closest("[data-feel]");
  if (fb) {
    const box = fb.closest("[data-feel-date]"), me = ctx.me(), key = labKey(me);
    if (!box || !key) return;
    box.querySelectorAll("button").forEach((x) => (x.disabled = true));
    try {
      const r = await ctx.api("/api/lab/feel", { labKey: key, address: me, date: box.dataset.feelDate, n: Number(fb.dataset.feel), tz: TZ });
      box.outerHTML = feelRow({ date: r.date, watchRpe: null, feel: r.feel });
      reviewWait = false; setTimeout(() => { renderHomeFeed().catch(() => {}); }, 20_000); // the review is rewritten with it
    } catch { box.querySelectorAll("button").forEach((x) => (x.disabled = false)); }
    return;
  }
  if (e.target.closest("[data-week-report]")) { openWeekReport({ api: ctx.api, me: ctx.me, labKey }); return; }
  const b = e.target.closest("[data-kudos]");
  if (!b || b.disabled) return;
  const [owner, id] = b.dataset.kudos.split("|"), me = ctx.me(), on = b.getAttribute("aria-pressed") !== "true";
  b.disabled = true;
  try {
    const r = await ctx.asOwner((token) => ctx.api("/api/feed/kudos", { token, address: me, owner, id, on }));
    b.setAttribute("aria-pressed", String(on)); b.classList.toggle("on", on);
    b.textContent = `${t("Kudos")}${r.kudos.length ? ` · ${r.kudos.length}` : ""}`;
  } catch { /* the signature was declined: nothing changes */ }
  b.disabled = false;
}

/** The heading over the live challenges on Home. */
export const challengesHead = () => `<h2 class="home-h">${t("Active challenges")}</h2>`;
