// Training lab (#coach-v1): the owner's marathon coach inside the Coach section. Three guided steps:
// 1 · Garmin (his own data through the official Garmin Personal API, synced on the server),
// 2 · race and goal (Sydney Marathon by default, PRs, heart rate),
// 3 · the dashboard: weeks to go, readiness, fitness/fatigue/form, Daniels paces, the marathon prediction range vs the goal.
// Every number comes from server/coach-lab.mjs (deterministic models); nothing from Strava is used here.
import "./lab.css";
import { lang, locale } from "./i18n.js";

const ES = {
  "Training lab": "Laboratorio de entrenamiento",
  "Your marathon coach on your own Garmin data. Only you see it.": "Tu coach de maratón con tus propios datos de Garmin. Solo tú lo ves.",
  "Open my lab": "Abrir mi laboratorio",
  "One signature proves it is you (nothing is sent to the network).": "Una firma prueba que eres tú (no se envía nada a la red).",
  "1 · Garmin": "1 · Garmin", "2 · Race and goal": "2 · Carrera y meta", "3 · Today": "3 · Hoy",
  "Garmin is not connected yet.": "Garmin todavía no está conectado.",
  "In Garmin Connect (web), open Settings → Personal API, choose “Create key”, accept the terms and pick one year.": "En Garmin Connect (web), abre Configuración → Personal API, elige «Create key», acepta los términos y elige un año.",
  "Save the key on the server as GARMIN_PERSONAL_API_KEY (never paste it in a chat). Then press Sync.": "Guarda la clave en el servidor como GARMIN_PERSONAL_API_KEY (nunca la pegues en un chat). Después aprieta Sincronizar.",
  "Open Garmin Connect ↗": "Abrir Garmin Connect ↗",
  "Sync Garmin": "Sincronizar Garmin", "Syncing…": "Sincronizando…",
  "Never synced": "Nunca sincronizado", "Last sync": "Última sincronización",
  "{r} runs · {d} days of sleep and HRV": "{r} carreras · {d} días de sueño y VFC",
  "Race": "Carrera", "Date": "Fecha", "Goal time": "Tiempo meta", "Best recent times": "Mejores tiempos recientes",
  "Max HR": "FC máx.", "Resting HR": "FC en reposo", "Days per week": "Días por semana", "Notes for the coach": "Notas para el coach",
  "injuries, schedule, terrain…": "lesiones, horarios, terreno…",
  "Save": "Guardar", "Saved.": "Guardado.",
  "weeks to go": "semanas", "to": "para",
  "Readiness": "Disposición", "Fitness": "Forma física", "Fatigue": "Fatiga", "Form": "Frescura",
  "HRV": "VFC", "resting HR": "FC reposo", "above your usual": "sobre lo habitual",
  "green": "verde", "amber": "ámbar", "red": "rojo", "unknown": "sin datos",
  "Train as planned.": "Entrena según el plan.", "Keep it easy today.": "Hoy suave.", "Rest or very easy.": "Descanso o muy suave.",
  "Needs 14 days of HRV from the watch.": "Necesita 14 días de VFC del reloj.",
  "Paces (Daniels)": "Ritmos (Daniels)", "Easy": "Suave", "Marathon": "Maratón", "Threshold": "Umbral", "Interval": "Series", "Repetition": "Repeticiones",
  "from your {d} of {t}": "según tus {t} en {d}",
  "from your Garmin run of {k} km in {t} on {d}; add a race time if you have a faster one": "según tu carrera de Garmin de {k} km en {t} el {d}; agrega un tiempo de carrera si tienes uno mejor",
  "Add a recent race time to get your paces.": "Agrega un tiempo de carrera reciente para calcular tus ritmos.",
  "Marathon today": "Maratón hoy", "Goal": "Meta", "range of {n} models": "rango de {n} modelos",
  "Your goal needs VDOT {g}; you are at {v} ({d}).": "Tu meta pide VDOT {g}; estás en {v} ({d}).",
  "Last 8 weeks": "Últimas 8 semanas", "km/week on average": "km/semana en promedio",
  "Next long run: at most {k} km": "Próxima tirada larga: máximo {k} km",
  "(10 % over your longest of the last 30 days)": "(10 % sobre la más larga de los últimos 30 días)",
  "Recent runs": "Carreras recientes",
  "load from heart rate (TRIMP)": "carga según frecuencia cardíaca (TRIMP)", "load from minutes (add max and resting HR for TRIMP)": "carga según minutos (agrega FC máx. y en reposo para TRIMP)",
  "Sync Garmin and save your race to see the dashboard.": "Sincroniza Garmin y guarda tu carrera para ver el panel.",
  "Could not open the lab: ": "No se pudo abrir el laboratorio: ",
};
const t = (k, v = {}) => { let s = lang === "es" ? ES[k] ?? k : k; for (const [a, b] of Object.entries(v)) s = s.split(`{${a}}`).join(String(b)); return s; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const pace = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "–");
const clock = (s) => { if (!s) return "–"; s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}`; };
const DISTS = [["5k", "5K"], ["10k", "10K"], ["half", lang === "es" ? "Media" : "Half"], ["marathon", lang === "es" ? "Maratón" : "Marathon"]];
const SYDNEY = "2027-08-29"; // last Sunday of August, as in past editions: check the official date when entries open

let ctx = null, box = null, st = null, busy = false;

/** ctx: { api(path, body), me(), asOwner(fn(token)) } */
export function labEntry(c) {
  ctx = c;
  const wrap = document.createElement("div");
  wrap.className = "lab";
  wrap.innerHTML = `<div class="lab-head"><span class="label">${t("Training lab")}</span><span class="hint">${t("Your marathon coach on your own Garmin data. Only you see it.")}</span></div>
    <button type="button" class="btn primary" data-lab="open">${t("Open my lab")}</button><p class="hint">${t("One signature proves it is you (nothing is sent to the network).")}</p>`;
  box = wrap;
  wrap.addEventListener("click", click);
  wrap.addEventListener("submit", (e) => { e.preventDefault(); save(e.target); });
  return wrap;
}

const call = (path, extra = {}) => ctx.asOwner((token) => ctx.api(path, { token, address: ctx.me(), ...extra }));

async function click(e) {
  const b = e.target.closest("[data-lab]");
  if (!b || busy) return;
  const what = b.dataset.lab;
  busy = true; b.disabled = true;
  try {
    if (what === "open") { st = await call("/api/lab/status"); await render(); }
    if (what === "sync") { b.textContent = t("Syncing…"); st.garmin = await call("/api/lab/sync", { days: 180 }); await render(); }
  } catch (err) {
    note(t("Could not open the lab: ") + (err.message ?? err));
  } finally { busy = false; b.disabled = false; }
}
const note = (msg) => { let p = box.querySelector(".lab-msg"); if (!p) { p = document.createElement("p"); p.className = "lab-msg"; box.append(p); } p.textContent = msg; };

async function save(form) {
  const f = new FormData(form), v = (k) => String(f.get(k) ?? "").trim();
  const profile = {
    race: { name: v("race"), date: v("date") }, goal: v("goal") || null,
    prs: DISTS.map(([d]) => ({ dist: d, time: v(`pr-${d}`), date: v(`prd-${d}`) || null })).filter((p) => p.time),
    hrMax: Number(v("hrMax")) || null, hrRest: Number(v("hrRest")) || null, daysPerWeek: Number(v("days")) || 4, notes: v("notes"),
  };
  try { st.profile = (await call("/api/lab/profile", { profile })).profile; await render(); note(t("Saved.")); } catch (err) { note(err.message); }
}

async function render() {
  const g = st.garmin, p = st.profile;
  const when = g.lastSync ? new Date(g.lastSync).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) : null;
  const garmin = `<section class="lab-step"><h3>${t("1 · Garmin")}</h3>
    ${g.configured ? `<p>${when ? `${t("Last sync")}: <b>${esc(when)}</b> · ${t("{r} runs · {d} days of sleep and HRV", { r: g.counts.runs, d: g.counts.days })}` : t("Never synced")}</p>
      ${g.error ? `<p class="lab-warn">${esc(g.error)}</p>` : ""}
      <button type="button" class="btn" data-lab="sync">${t("Sync Garmin")}</button>`
    : `<p class="lab-warn">${t("Garmin is not connected yet.")}</p><ol class="lab-howto"><li>${t("In Garmin Connect (web), open Settings → Personal API, choose “Create key”, accept the terms and pick one year.")}</li>
      <li>${t("Save the key on the server as GARMIN_PERSONAL_API_KEY (never paste it in a chat). Then press Sync.")}</li></ol>
      <a class="btn sm" href="https://connect.garmin.com/app/settings/personalApiToken" target="_blank" rel="noopener">${t("Open Garmin Connect ↗")}</a>
      <button type="button" class="btn" data-lab="sync">${t("Sync Garmin")}</button>`}</section>`;
  const pr = (d) => p?.prs?.find((x) => x.dist === d) ?? {};
  const profile = `<section class="lab-step"><h3>${t("2 · Race and goal")}</h3><form class="lab-form">
    <label>${t("Race")}<input name="race" value="${esc(p?.race?.name ?? "Sydney Marathon")}" maxlength="60"></label>
    <label>${t("Date")}<input name="date" type="date" required value="${esc(p?.race?.date ?? SYDNEY)}"></label>
    <label>${t("Goal time")}<input name="goal" placeholder="3:30:00" pattern="\\d{1,2}:[0-5]\\d:[0-5]\\d" value="${esc(p?.goal ?? "")}"></label>
    <fieldset><legend>${t("Best recent times")}</legend>${DISTS.map(([d, name]) => `<div class="lab-pr"><span>${name}</span>
      <input name="pr-${d}" placeholder="${d === "5k" ? "22:30" : d === "10k" ? "47:00" : d === "half" ? "1:45:00" : "3:45:00"}" value="${esc(pr(d).time ?? "")}" aria-label="${name}">
      <input name="prd-${d}" type="date" value="${esc(pr(d).date ?? "")}" aria-label="${t("Date")}"></div>`).join("")}</fieldset>
    <div class="lab-row"><label>${t("Max HR")}<input name="hrMax" type="number" min="120" max="230" value="${esc(p?.hrMax ?? "")}"></label>
      <label>${t("Resting HR")}<input name="hrRest" type="number" min="25" max="110" value="${esc(p?.hrRest ?? "")}"></label>
      <label>${t("Days per week")}<input name="days" type="number" min="2" max="7" value="${esc(p?.daysPerWeek ?? 4)}"></label></div>
    <label>${t("Notes for the coach")}<textarea name="notes" maxlength="400" rows="2" placeholder="${t("injuries, schedule, terrain…")}">${esc(p?.notes ?? "")}</textarea></label>
    <button class="btn primary">${t("Save")}</button></form></section>`;
  box.innerHTML = `<div class="lab-head"><span class="label">${t("Training lab")}</span><span class="hint">${t("Your marathon coach on your own Garmin data. Only you see it.")}</span></div>
    ${garmin}${profile}<section class="lab-step"><h3>${t("3 · Today")}</h3><div id="labDash"><p class="hint">…</p></div></section>`;
  const dash = box.querySelector("#labDash");
  if (!p || !g.counts.runs) { dash.innerHTML = `<p class="hint">${t("Sync Garmin and save your race to see the dashboard.")}</p>`; return; }
  try { dash.innerHTML = dashboard(await call("/api/lab/state")); } catch (err) { dash.innerHTML = `<p class="lab-warn">${esc(err.message)}</p>`; }
}

function dashboard(s) {
  const r = s.readiness, hrv = r.hrv?.status ?? "unknown";
  const advice = { green: "Train as planned.", amber: "Keep it easy today.", red: "Rest or very easy.", unknown: "Needs 14 days of HRV from the watch." }[hrv];
  const maxKm = Math.max(1, ...s.volume.weeklyKm);
  const f = s.fitness, pc = f?.paces;
  const pred = s.prediction;
  return `<div class="lab-grid">
    ${s.race ? `<div class="lab-card lab-big"><b>${esc(s.race.weeks)}</b><span>${t("weeks to go")} ${t("to")} ${esc(s.race.name)}</span></div>` : ""}
    <div class="lab-card lab-ready is-${hrv}"><span class="label">${t("Readiness")}</span><b>${t(hrv)}</b><span>${t(advice)}</span>
      <small>${r.rhr ? `${t("resting HR")} ${esc(r.rhr)}${r.rhrUp ? ` · ${t("above your usual")}` : ""}` : ""}</small></div>
    ${s.load ? `<div class="lab-card"><span class="label">${t("Fitness")} · ${t("Fatigue")} · ${t("Form")}</span><b>${s.load.ctl} · ${s.load.atl} · ${s.load.tsb > 0 ? "+" : ""}${s.load.tsb}</b>
      <small>${t(s.load.basis === "trimp" ? "load from heart rate (TRIMP)" : "load from minutes (add max and resting HR for TRIMP)")}</small></div>` : ""}
    <div class="lab-card"><span class="label">${t("Marathon today")}</span>${pred ? `<b>${clock(pred.median)}</b><small>${clock(pred.low)} – ${clock(pred.high)} · ${t("range of {n} models", { n: pred.estimates.length })}</small>` : "<b>–</b>"}
      ${s.goal ? `<small>${t("Goal")}: <b>${esc(s.goal.time)}</b> (${pace(s.goal.paceS)}/km)${s.goal.gapVdot !== null ? ` · ${t("Your goal needs VDOT {g}; you are at {v} ({d}).", { g: s.goal.vdot, v: f.vdot, d: `${s.goal.gapVdot > 0 ? "+" : ""}${s.goal.gapVdot}` })}` : ""}</small>` : ""}</div>
  </div>
  <div class="lab-card"><span class="label">${t("Paces (Daniels)")}</span>${pc ? `<div class="lab-paces">
      <span>${t("Easy")}<b>${pace(pc.easy[0])}–${pace(pc.easy[1])}</b></span><span>${t("Marathon")}<b>${pace(pc.marathon)}</b></span>
      <span>${t("Threshold")}<b>${pace(pc.threshold)}</b></span><span>${t("Interval")}<b>${pace(pc.interval)}</b></span><span>${t("Repetition")}<b>${pace(pc.repetition)}</b></span></div>
      <small>VDOT ${esc(f.vdot)} · ${f.source === "garmin" ? t("from your Garmin run of {k} km in {t} on {d}; add a race time if you have a faster one", { k: esc(f.anchor.km), t: esc(f.anchor.time), d: esc(f.anchor.date) }) : t("from your {d} of {t}", { d: esc(f.anchor.date ?? ""), t: esc(f.anchor.time) })}</small>` : `<p class="hint">${t("Add a recent race time to get your paces.")}</p>`}</div>
  <div class="lab-card"><span class="label">${t("Last 8 weeks")}</span>
    <div class="lab-bars" role="img" aria-label="${s.volume.weeklyKm.join(", ")} km">${s.volume.weeklyKm.map((k) => `<i style="height:${Math.max(3, (k / maxKm) * 100)}%" title="${k} km"><em>${Math.round(k)}</em></i>`).join("")}</div>
    <small><b>${esc(s.volume.meanWeeklyKm)}</b> ${t("km/week on average")} · ${t("Next long run: at most {k} km", { k: s.guards.nextLongRunMaxKm })} ${t("(10 % over your longest of the last 30 days)")}</small></div>
  <div class="lab-card"><span class="label">${t("Recent runs")}</span><ul class="lab-runs">${s.recent.map((x) => `<li><span>${esc(x.date)}</span><b>${esc(x.km)} km</b><span>${pace(x.paceS)}/km</span><span>${x.avgHr ? `${esc(x.avgHr)} bpm` : ""}</span></li>`).join("")}</ul></div>`;
}
