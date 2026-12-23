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
/** ctx: { api(path, body?), me(), asOwner(fn(token)) } */
export function setupHomeFeed(c) {
  ctx = c;
  const app = $("app");
  if (!app || $("homeRun")) return;
  const run = Object.assign(document.createElement("section"), { id: "homeRun", className: "home-run", hidden: true });
  const feed = Object.assign(document.createElement("section"), { id: "homeFeed", className: "home-feed", hidden: true });
  ($("hero") ?? $("nextStrip") ?? app.querySelector(".account"))?.before(run);
  ($("nextStrip") ?? app.querySelector(".account"))?.after(feed);
  document.addEventListener("click", onClick);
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
    key ? ctx.api("/api/lab/home", { labKey: key, address: me }).catch(() => null) : null,
    ctx.api(`/api/activities?address=${me}&limit=7`).catch(() => null),
    ctx.api(`/api/feed?a=${[me, ...friends()].join(",")}`).catch(() => null),
  ]);
  runBox.hidden = false;
  runBox.innerHTML = lab?.last ? garminRun(lab) + todayCard(lab) : pub?.activities?.length ? plainRun(pub) : emptyRun(me);
  if (feedBox) { feedBox.hidden = false; feedBox.innerHTML = feedHtml(feed?.items ?? [], me); hydrate(feedBox); }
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
    ${elevSvg(r.profile)}
    <dl class="lr-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
    ${zonesBar(r.zones)}
    <div class="lr-foot"><span class="hint">${t("From your Garmin")}${h.sync ? ` · ${esc(ago(Date.parse(h.sync)))}` : ""}</span><a class="btn link" href="https://connect.garmin.com/modern/activity/${encodeURIComponent(r.id)}" target="_blank" rel="noopener">${t("Open in Garmin Connect ↗")}</a></div>
    ${before.length ? `<div class="lr-before"><div class="field-l">${t("Before")}</div>${before.map((x) => `<div class="lr-row"><span>${esc(dayLabel(x.date))}</span><b>${num(x.km)} km</b><span>${clock(x.s)}</span><span>${pace(x.s / x.km)} /km</span>${x.avgHr ? `<span class="hint">${x.avgHr} ppm</span>` : "<span></span>"}</div>`).join("")}</div>` : ""}
    ${reportBtn()}
  </article>`;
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
    ${d.gym ? `<p class="td-gym">${esc(t("+ gym {m} min", { m: d.gym.min }))}</p>` : ""}
    ${d.away ? `<p class="hint">${t("away")}: ${esc(d.away)}</p>` : ""}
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
