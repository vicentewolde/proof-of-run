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
  "Race predictor": "Predicción de carreras",
  "Today": "Hoy", "Plan": "Plan", "Progress": "Progreso", "Coach": "Coach", "Settings": "Ajustes",
  "{w} weeks to {r}": "{w} semanas para {r}", "{w} weeks": "{w} semanas", "wk": "sem",
  "Latest change": "Último ajuste", "Your paces": "Tus ritmos",
  "If you raced today": "Si corrieras hoy", "How it is calculated": "Cómo se calcula",
  "following the plan, with today's fitness": "cumpliendo el plan, con tu nivel de hoy",
  "if you get back to your level of {d}": "si recuperas tu nivel de {d}",
  "Finish time by training volume": "Tiempo final según tu volumen de entrenamiento",
  "Quality sessions": "Sesiones de calidad", "Training load and volume": "Carga y volumen",
  "Needs a {h} half marathon by race day.": "Necesitas una media de {h} para el día de la carrera.",
  "if you raced it today, with your current fitness and volume": "si lo corrieras hoy, con tu nivel y volumen actuales",
  "Quality sessions (from the FIT files)": "Sesiones de calidad (de los archivos FIT)",
  "steady": "continuo", "tempo": "tempo", "intervals": "series", "cruise intervals": "series largas", "short intervals": "series cortas", "fartlek": "fartlek", "strides": "rectas",
  "effort": "esfuerzo", "very weak": "muy débil", "weak": "débil", "normal": "normal", "strong": "fuerte", "very strong": "muy fuerte",
  "aerobic decoupling": "desacople aeróbico (pulso vs ritmo, 1.ª vs 2.ª mitad)",
  "time": "tiempo", "pace": "ritmo", "rec": "rec",
  "Last 14 days: effort {r}/10 on average · {w} runs felt weak · from the questions your Forerunner asks after each run.": "Últimos 14 días: esfuerzo promedio {r}/10 · {w} corridas te sentiste débil · de las preguntas que hace tu Forerunner al terminar.",
  "{n} FIT files read (runs since {d} and every race).": "{n} archivos FIT leídos (corridas desde {d} y todas las carreras).",
  "Structured workouts come from the laps your watch marks as work and rest; the rest are found in the speed trace (fartlek, tempo).": "Las series programadas salen de las vueltas que el reloj marca como trabajo y descanso; las demás se detectan en la velocidad segundo a segundo (fartlek, tempo).",
  "Your coach asks": "Tu coach pregunta",
  "On {d} you ran {k} km in {t}; the model expected {p}. Was it a race at full effort?": "El {d} corriste {k} km en {t}; el modelo esperaba {p}. ¿Fue una carrera a fondo?",
  "Yes, all-out": "Sí, a fondo", "No, not all-out": "No, no fue a fondo",
  "Your marathons and how you prepared them": "Tus maratones y cómo los preparaste",
  "km/wk (16 wk)": "km/sem (16 sem)", "long ≥28": "largas ≥28", "fade": "desgaste",
  "The less you prepare, the more you fade: each 10 km/week less in the 16 weeks before adds about {x} to your marathon.": "Mientras menos preparas, más te desgastas: cada 10 km/semana menos en las 16 semanas previas te suma ~{x} al maratón.",
  "Race day ({r})": "Día de carrera ({r})",
  "With the plan ({k} km/week over the last 16 weeks): {a} with today's fitness, {b} with your fitness of {d}.": "Con el plan ({k} km/semana en las 16 semanas previas): {a} con tu nivel de hoy, {b} con tu nivel de {d}.",
  "Goal {g}: you need to be able to run a {h} half marathon by then.": "Meta {g}: para entonces necesitas poder correr una media en {h}.",
  "Finish time by training volume, with today's fitness:": "Tiempo final según volumen de entrenamiento, con tu nivel de hoy:",
  "It updates with every run Garmin syncs.": "Se actualiza con cada corrida que sincroniza Garmin.",
  "today, from your fitness": "hoy, según tu estado actual",
  "Half": "Media", "Marathon (your fade)": "Maratón (con tu desgaste)",
  "From the heart rate and pace of {n} runs in the last 6 weeks, calibrated with {r} of your races.": "Sale del pulso y el ritmo de {n} corridas de las últimas 6 semanas, calibrado con {r} de tus carreras.",
  "Tested on your own races: average error {e} %.": "Probado con tus propias carreras: error promedio de {e} %.",
  "Fitness trend (26 weeks)": "Tu nivel (26 semanas)",
  "Your races used to calibrate": "Carreras que calibran el modelo",
  "predicted": "predicho", "off": "error",
  "For {g} you need about a {h} half marathon (with how you fade over the marathon).": "Para {g} necesitas una media de ~{h} (según cuánto te desgastas tú en el maratón).",
  "from your heart rate and pace in recent runs, calibrated with your races": "según el pulso y el ritmo de tus corridas recientes, calibrado con tus carreras",
  "Max HR {m} · resting {r} (from your watch)": "FC máx {m} · reposo {r} (del reloj)",
  "from your Garmin run of {k} km in {t} on {d}; add a race time if you have a faster one": "según tu carrera de Garmin de {k} km en {t} el {d}; agrega un tiempo de carrera si tienes uno mejor",
  "Add a recent race time to get your paces.": "Agrega un tiempo de carrera reciente para calcular tus ritmos.",
  "Marathon today": "Maratón hoy", "Goal": "Meta", "range of {n} models": "rango de {n} modelos",
  "Your goal needs VDOT {g}; you are at {v} ({d}).": "Tu meta pide VDOT {g}; estás en {v} ({d}).",
  "Last 8 weeks": "Últimas 8 semanas", "km/week on average": "km/semana en promedio",
  "Next long run: at most {k} km": "Próxima tirada larga: máximo {k} km",
  "(10 % over your longest of the last 30 days)": "(10 % sobre la más larga de los últimos 30 días)",
  "Recent runs": "Corridas recientes",
  "load from heart rate (TRIMP)": "carga según frecuencia cardíaca (TRIMP)", "load from minutes (add max and resting HR for TRIMP)": "carga según minutos (agrega FC máx. y en reposo para TRIMP)",
  "Sync Garmin and save your race to see the dashboard.": "Sincroniza Garmin y guarda tu carrera para ver el panel.",
  "Could not open the lab: ": "No se pudo abrir el laboratorio: ",
  "3 · Your plan": "3 · Tu plan", "4 · Your numbers": "4 · Tus números", "Settings: Garmin, race and goal": "Ajustes: Garmin, carrera y meta",
  "Today": "Hoy", "Tomorrow": "Mañana", "This week": "Esta semana", "Season": "Temporada", "Automatic adjustments": "Ajustes automáticos",
  "Rest": "Descanso", "Easy + strides": "Suave + aceleraciones", "Long run": "Tirada larga", "Long run with marathon pace": "Tirada larga con ritmo maratón",
  "Threshold": "Umbral", "Intervals": "Series", "Marathon pace": "Ritmo maratón", "Run": "Corrida", "Race": "Carrera",
  "warm-up": "calentamiento", "cool-down": "enfriamiento", "easy": "suave", "marathon": "maratón", "threshold": "umbral", "interval": "series",
  "{n} × {d} m at {p}, {r} jog between": "{n} × {d} m a {p}, {r} trote entre cada una", "{n} strides of {s} s": "{n} aceleraciones de {s} s",
  "{k} km at {p}": "{k} km a {p}", "{k} km easy": "{k} km suave",
  "done": "hecho", "planned": "plan", "km this week": "km esta semana", "of": "de", "goal pace": "ritmo meta",
  "base": "base", "build": "desarrollo", "specific": "específico", "taper": "afinamiento",
  "peak {k} km/week": "peak {k} km/semana", "weeks": "semanas",
  "Adjusted: HRV low, so easy today": "Ajustado: VFC baja, hoy suave", "Adjusted: resting HR up, so easy today": "Ajustado: FC en reposo alta, hoy suave",
  "Adjusted: accumulated fatigue, so easy": "Ajustado: fatiga acumulada, suave", "Adjusted: HRV slightly low, fewer reps": "Ajustado: VFC algo baja, menos repeticiones",
  "Last week you ran {r} of {p} km planned: the plan holds the volume instead of piling up.": "La semana pasada corriste {r} de {p} km planificados: el plan mantiene el volumen en vez de acumular.",
  "Your fitness moved from VDOT {a} to {b}: paces updated.": "Tu nivel pasó de VDOT {a} a {b}: ritmos actualizados.",
  "Missed {t} on {d}: not made up, to protect recovery.": "Faltó {t} el {d}: no se recupera, para proteger la recuperación.",
  "HRV is low: hard sessions of the next 2 days became easy.": "VFC baja: las sesiones duras de los próximos 2 días pasaron a suaves.",
  "Resting HR is above your usual: hard sessions of the next 2 days became easy.": "FC en reposo sobre lo habitual: las sesiones duras de los próximos 2 días pasaron a suaves.",
  "Form is {t}: the next hard session became easy.": "Tu frescura está en {t}: la próxima sesión dura pasó a suave.",
  "HRV slightly low: a third fewer reps.": "VFC algo baja: un tercio menos de repeticiones.",
  "{d}: {a} → {b}": "{d}: {a} → {b}",
  "No adjustments yet: the plan adapts after each Garmin sync (every 3 hours).": "Sin ajustes todavía: el plan se adapta tras cada sincronización con Garmin (cada 3 horas).",
  "Preferences": "Preferencias", "Long run day": "Día de tirada larga", "Rest days": "Días de descanso", "Hard days": "Días de calidad",
  "Max km per week (optional)": "Máx. km por semana (opcional)", "Save and rebuild the plan": "Guardar y rehacer el plan",
  "Ask your coach": "Pregúntale a tu coach", "New conversation": "Nueva conversación", "Send": "Enviar", "Thinking…": "Pensando…",
  "e.g. Can I move the long run to Saturday? Is my goal realistic? What if I have a race in March?": "ej. ¿Puedo pasar la larga al sábado? ¿Es realista mi meta? ¿Y si tengo una carrera en marzo?",
  "Claude reads your Garmin numbers and your plan; it can change your plan's preferences, never the numbers themselves.": "Claude lee tus números de Garmin y tu plan; puede cambiar las preferencias del plan, nunca los números.",
  "The plan changed: see the Plan tab.": "El plan cambió: míralo en la pestaña Plan.",
  "Save your race and goal to get a plan.": "Guarda tu carrera y meta para tener un plan.",
  "The plan needs your fitness: sync Garmin or add a race time.": "El plan necesita tu nivel: sincroniza Garmin o agrega un tiempo de carrera.",
};
const DOW = lang === "es" ? ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const t = (k, v = {}) => { let s = lang === "es" ? ES[k] ?? k : k; for (const [a, b] of Object.entries(v)) s = s.split(`{${a}}`).join(String(b)); return s; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const pace = (s) => { if (!s) return "–"; s = Math.round(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const race = (s) => (s && s < 3600 ? pace(s) : clock(s));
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
  if (ctx.me() && labKey()) queueMicrotask(() => wrap.querySelector("[data-lab=open]")?.click());
  wrap.addEventListener("click", click);
  wrap.addEventListener("submit", (e) => { e.preventDefault(); const k = e.target.dataset.form; if (k === "prefs") savePrefs(e.target); else if (k === "chat") ask(e.target); else save(e.target); });
  wrap.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && e.target.name === "q") { e.preventDefault(); e.target.form.requestSubmit(); } });
  return wrap;
}

// a 30-day lab key per device (one signature), so opening the lab does not ask Varial every time
const keyName = () => `rop-lab-${ctx.me()}`;
function labKey() {
  try { const k = JSON.parse(localStorage.getItem(keyName()) ?? "null"); return k && k.expires > Date.now() + 60_000 ? k.key : null; } catch { return null; }
}
async function call(path, extra = {}) {
  const address = ctx.me(), k = labKey();
  if (k) {
    try { return await ctx.api(path, { labKey: k, address, ...extra }); } catch (e) {
      if (e.status !== 401) throw e;
      try { localStorage.removeItem(keyName()); } catch { /* none */ }
    }
  }
  const got = await ctx.asOwner((token) => ctx.api("/api/lab/key", { token, address }));
  try { localStorage.setItem(keyName(), JSON.stringify({ key: got.key, expires: got.expires })); } catch { /* private mode: sign each time */ }
  return ctx.api(path, { labKey: got.key, address, ...extra });
}

async function click(e) {
  const tb = e.target.closest("[data-labtab]");
  if (tb) { showTab(tb.dataset.labtab === "settings" && !box.querySelector('[data-pane="settings"]').hidden ? labTab() : tb.dataset.labtab); return; }
  const b = e.target.closest("[data-lab]");
  if (!b || busy) return;
  const what = b.dataset.lab;
  busy = true; b.disabled = true;
  try {
    if (what === "open") { st = await call("/api/lab/status"); await render(); }
    if (what === "q-yes" || what === "q-no") { await call("/api/lab/race-note", { id: b.dataset.id, allOut: what === "q-yes" }); await render(); }
    if (what === "chat-reset") { await call("/api/lab/chat/reset"); showMsgs([]); }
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

// ---------- the coach chat (server/coach-chat.mjs) ----------
/** Claude's answers are Markdown-ish: escape everything, then only **bold**, line breaks and "- " lists. */
const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").split(/\n+/).map((l) => (/^\s*[-•] /.test(l) ? `<li>${l.replace(/^\s*[-•] /, "")}</li>` : `<p>${l}</p>`)).join("").replace(/(<li>.*?<\/li>)+/g, (m) => `<ul>${m}</ul>`);
function showMsgs(list) {
  const ol = box.querySelector("#labMsgs");
  if (!ol) return;
  ol.innerHTML = list.map((m) => `<li class="from-${m.role === "user" ? "me" : "coach"}">${m.role === "user" ? `<p>${esc(m.text)}</p>` : md(m.text)}</li>`).join("");
  ol.scrollTop = ol.scrollHeight;
}
async function ask(form) {
  const q = form.q.value.trim();
  if (!q || busy) return;
  busy = true;
  const ol = box.querySelector("#labMsgs"), btn = form.querySelector("button.primary");
  ol.insertAdjacentHTML("beforeend", `<li class="from-me"><p>${esc(q)}</p></li><li class="from-coach is-wait"><p>${t("Thinking…")}</p></li>`);
  ol.scrollTop = ol.scrollHeight;
  form.q.value = ""; btn.disabled = true;
  try {
    const r = await call("/api/lab/chat", { message: q, lang });
    const w = ol.querySelector(".is-wait"); w.classList.remove("is-wait"); w.innerHTML = md(r.reply) + (r.plan ? `<p class="hint">${t("The plan changed: see the Plan tab.")}</p>` : "");
    if (r.plan) await fillPanes(false);
  } catch (err) {
    const w = ol.querySelector(".is-wait"); if (w) { w.classList.remove("is-wait"); w.innerHTML = `<p class="lab-warn">${esc(err.message)}</p>`; }
    form.q.value = q;
  } finally { busy = false; btn.disabled = false; ol.scrollTop = ol.scrollHeight; }
}

async function savePrefs(form) {
  const f = new FormData(form), nums = (k) => f.getAll(k).map(Number);
  const prefs = { longDay: Number(f.get("longDay")), restDays: nums("rest"), qualityDays: nums("hard"), maxKm: Number(f.get("maxKm")) || null };
  try { await call("/api/lab/prefs", { prefs }); await render(); note(t("Saved.")); } catch (err) { note(err.message); }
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
  const ready = p && g.counts.runs;
  if (!ready) {
    box.innerHTML = `<div class="lab-head"><span class="label">${t("Training lab")}</span><span class="hint">${t("Your marathon coach on your own Garmin data. Only you see it.")}</span></div>${garmin}${profile}
      <p class="hint">${t("Sync Garmin and save your race to see the dashboard.")}</p>`;
    return;
  }
  const tab = labTab();
  box.innerHTML = `<div class="lab-top"><nav class="lab-tabs" role="tablist">${TABS.map(([k, label]) => `<button type="button" role="tab" data-labtab="${k}" aria-selected="${k === tab}">${t(label)}</button>`).join("")}</nav>
      <button type="button" class="btn link lab-gear" data-labtab="settings" aria-label="${t("Settings")}" title="${t("Settings: Garmin, race and goal")}">⚙</button></div>
    <div class="lab-pane" data-pane="today"${tab === "today" ? "" : " hidden"}><p class="hint">…</p></div>
    <div class="lab-pane" data-pane="plan"${tab === "plan" ? "" : " hidden"}><p class="hint">…</p></div>
    <div class="lab-pane" data-pane="progress"${tab === "progress" ? "" : " hidden"}><p class="hint">…</p></div>
    <div class="lab-pane" data-pane="coach"${tab === "coach" ? "" : " hidden"}><div class="lab-chat" id="labChat"><ol class="lab-msgs" id="labMsgs"></ol>
      <form class="lab-ask" data-form="chat"><textarea name="q" rows="2" maxlength="2000" placeholder="${t("e.g. Can I move the long run to Saturday? Is my goal realistic? What if I have a race in March?")}"></textarea>
      <div class="lab-ask-row"><button class="btn primary">${t("Send")}</button><button type="button" class="btn link" data-lab="chat-reset">${t("New conversation")}</button></div></form>
      <p class="hint">${t("Claude reads your Garmin numbers and your plan; it can change your plan's preferences, never the numbers themselves.")}</p></div></div>
    <div class="lab-pane" data-pane="settings"${tab === "settings" ? "" : " hidden"}>${garmin}${profile}</div>`;
  await fillPanes(true);
}

async function fillPanes(withChat) {
  const pane = (k) => box.querySelector(`[data-pane="${k}"]`);
  const [stR, plR, chR] = await Promise.allSettled([call("/api/lab/state"), call("/api/lab/plan"), withChat ? call("/api/lab/chat/history") : null]);
  if (withChat && chR.status === "fulfilled") showMsgs(chR.value.messages);
  const warn = (r) => `<p class="lab-warn">${esc(r.reason?.message)}</p>`;
  const s = stR.status === "fulfilled" ? stR.value : null, o = plR.status === "fulfilled" ? plR.value : null;
  const parts = o ? planParts(o) : null;
  pane("today").innerHTML = s && parts ? todayView(s, parts) : warn(s ? plR : stR);
  pane("plan").innerHTML = parts ? (parts.empty ?? `${parts.week}${s ? pacesCard(s) : ""}${parts.season}${parts.log}${parts.prefs}`) : warn(plR);
  pane("progress").innerHTML = s ? progressView(s) : warn(stR);
}

const TABS = [["today", "Today"], ["plan", "Plan"], ["progress", "Progress"], ["coach", "Coach"]];
function labTab() { try { const k = localStorage.getItem("rop-lab-tab"); if (TABS.some(([x]) => x === k)) return k; } catch { /* fine */ } return "today"; }
function showTab(k) {
  box.querySelectorAll("[data-pane]").forEach((p) => { p.hidden = p.dataset.pane !== k; });
  box.querySelectorAll(".lab-tabs [data-labtab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.labtab === k)));
  if (k !== "settings") try { localStorage.setItem("rop-lab-tab", k); } catch { /* fine */ }
  if (k === "coach") box.querySelector('[data-form="chat"] textarea')?.focus({ preventScroll: true });
}

// ---------- the adaptive plan (server/coach-plan.mjs) ----------
const dayName = (d) => DOW[new Date(`${d}T00:00:00Z`).getUTCDay()];
const dm = (d) => `${dayName(d)} ${Number(d.slice(8))}`;
const PACE = (pl, k) => (k === "easy" ? `${pace(pl.paces.easy[0])}–${pace(pl.paces.easy[1])}` : pace(pl.paces[k]));
function steps(pl, d) {
  return (d.steps ?? []).map((x) => {
    if (x.kind === "warmup") return `${x.km} km ${t("warm-up")}`;
    if (x.kind === "cooldown") return `${x.km} km ${t("cool-down")}`;
    if (x.kind === "reps") return t("{n} × {d} m at {p}, {r} jog between", { n: x.n, d: x.distM, p: PACE(pl, x.pace) + "/km", r: x.restS >= 120 ? `${x.restS / 60} min` : `${x.restS} s` });
    if (x.kind === "strides") return t("{n} strides of {s} s", { n: x.n, s: x.sec });
    if (x.kind === "run") return x.pace === "easy" ? t("{k} km easy", { k: x.km }) + ` (${PACE(pl, "easy")}/km)` : t("{k} km at {p}", { k: x.km, p: `${PACE(pl, x.pace)}/km (${t(x.pace)})` }) + (x.pace === "marathon" && pl.goalPaceS ? ` · ${t("goal pace")} ${pace(pl.goalPaceS)}` : "");
    if (x.kind === "race") return `${x.km} km`;
    return "";
  }).filter(Boolean);
}
const ADAPT = { "hrv-red": "Adjusted: HRV low, so easy today", "rhr-up": "Adjusted: resting HR up, so easy today", fatigue: "Adjusted: accumulated fatigue, so easy", "hrv-amber": "Adjusted: HRV slightly low, fewer reps" };
function reasonText(r) {
  if (r.code === "short-week") return t("Last week you ran {r} of {p} km planned: the plan holds the volume instead of piling up.", { r: r.ran, p: r.planned });
  if (r.code === "fitness") return t("Your fitness moved from VDOT {a} to {b}: paces updated.", { a: r.from, b: r.to });
  if (r.code === "missed") return t("Missed {t} on {d}: not made up, to protect recovery.", { t: t(TYPE[r.type] ?? r.type), d: dm(r.date) });
  if (r.code === "hrv-red") return t("HRV is low: hard sessions of the next 2 days became easy.");
  if (r.code === "rhr-up") return t("Resting HR is above your usual: hard sessions of the next 2 days became easy.");
  if (r.code === "fatigue") return t("Form is {t}: the next hard session became easy.", { t: r.tsb });
  if (r.code === "hrv-amber") return t("HRV slightly low: a third fewer reps.");
  return r.code;
}
const TYPE = { long: "Long run", threshold: "Threshold", intervals: "Intervals", marathon: "Marathon pace", easy: "Easy", rest: "Rest", race: "Race", run: "Run" };
function sessionCard(pl, d, label) {
  if (!d) return "";
  const st = steps(pl, d);
  return `<div class="lab-card lab-session is-${esc(d.type)}"><span class="label">${esc(label)} · ${esc(dm(d.date))}</span>
    <b>${esc(t(d.title ?? TYPE[d.type] ?? d.type))}${d.km ? ` · ${esc(d.km)} km` : ""}</b>
    ${d.pace ? `<span class="lab-pace">${pace(d.pace[0])}–${pace(d.pace[1])} /km</span>` : ""}
    ${st.length > 1 || d.type !== "easy" ? `<ul class="lab-steps">${st.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${d.adapted ? `<small class="lab-adapted">${esc(t(ADAPT[d.adapted] ?? d.adapted))}</small>` : ""}
    ${d.doneKm > 0 ? `<small class="lab-done">✓ ${esc(d.doneKm)} km ${t("done")}</small>` : ""}</div>`;
}
function planParts(o) {
  const pl = o.plan, v = o.view;
  if (!pl) return { empty: `<p class="hint">${t(st?.profile ? "The plan needs your fitness: sync Garmin or add a race time." : "Save your race and goal to get a plan.")}</p>` };
  const today = v.today?.date;
  const wk = v.week;
  const week = `<div class="lab-card"><span class="label">${t("This week")} · ${t(wk.phase)}</span>
    <b>${esc(wk.doneKm)} <small>${t("of")} ${esc(wk.plannedKm)} ${t("km this week")}</small></b>
    <ul class="lab-week">${wk.days.map((d) => `<li class="${d.date === today ? "is-today" : ""}${d.doneKm > 0 ? " is-done" : ""}${d.adapted ? " is-adapted" : ""}">
      <span>${esc(dm(d.date))}</span><span>${esc(t(d.title ?? TYPE[d.type] ?? d.type))}</span><span>${d.km ? `${esc(d.km)} km` : "–"}</span><span>${d.doneKm > 0 ? `✓ ${esc(d.doneKm)}` : d.past ? "" : ""}</span></li>`).join("")}</ul></div>`;
  const max = Math.max(...pl.weeks.map((w) => w.targetKm));
  const season = `<div class="lab-card"><span class="label">${t("Season")} · ${t("peak {k} km/week", { k: pl.peakKm })} · ${esc(pl.weeks.length)} ${t("weeks")}</span>
    <div class="lab-season" role="img" aria-label="${pl.weeks.map((w) => w.targetKm).join(", ")} km">${pl.weeks.map((w) => `<i class="ph-${esc(w.phase)}${w.start === wk.start ? " is-now" : ""}" style="height:${Math.max(4, (w.targetKm / max) * 100)}%" title="${esc(w.start)} · ${esc(w.targetKm)} km · ${esc(t(w.phase))}"></i>`).join("")}</div>
    <div class="lab-legend">${["base", "build", "specific", "taper"].map((p) => `<span class="ph-${p}"><i></i>${t(p)}</span>`).join("")}</div></div>`;
  const log = o.log?.length ? `<ul class="lab-log">${o.log.map((e) => `<li><span>${esc(dm(e.day))}</span><div>${e.reasons.map((r) => `<p>${esc(reasonText(r))}</p>`).join("")}${e.changes.slice(0, 4).map((c) => `<p class="hint">${esc(t("{d}: {a} → {b}", { d: dm(c.date), a: `${t(TYPE[c.from.type] ?? c.from.type)} ${c.from.km ?? 0} km`, b: `${t(TYPE[c.to.type] ?? c.to.type)} ${c.to.km ?? 0} km` }))}</p>`).join("")}</div></li>`).join("")}</ul>`
    : `<p class="hint">${t("No adjustments yet: the plan adapts after each Garmin sync (every 3 hours).")}</p>`;
  const pf = o.prefs;
  const dayOpts = (sel) => DOW.map((n, i) => `<option value="${i}"${sel === i ? " selected" : ""}>${n}</option>`).join("");
  const checks = (name, arr) => DOW.map((n, i) => `<label class="lab-chk"><input type="checkbox" name="${name}" value="${i}"${arr.includes(i) ? " checked" : ""}>${n}</label>`).join("");
  const prefs = `<details class="lab-settings"><summary>${t("Preferences")}</summary><form class="lab-form" data-form="prefs">
    <label>${t("Long run day")}<select name="longDay">${dayOpts(pf.longDay)}</select></label>
    <fieldset><legend>${t("Rest days")}</legend><div class="lab-chks">${checks("rest", pf.restDays)}</div></fieldset>
    <fieldset><legend>${t("Hard days")}</legend><div class="lab-chks">${checks("hard", pf.qualityDays)}</div></fieldset>
    <label>${t("Max km per week (optional)")}<input name="maxKm" type="number" min="20" max="200" value="${esc(pf.maxKm ?? "")}"></label>
    <button class="btn primary">${t("Save and rebuild the plan")}</button></form></details>`;
  return {
    sessions: `<div class="lab-grid">${sessionCard(pl, v.today, t("Today"))}${sessionCard(pl, v.tomorrow, t("Tomorrow"))}</div>`,
    weekBar: `<div class="lab-progress"><span>${t("This week")} · <b>${esc(wk.doneKm)}</b> ${t("of")} ${esc(wk.plannedKm)} km</span><i style="width:${Math.min(100, Math.round((wk.doneKm / Math.max(1, wk.plannedKm)) * 100))}%"></i></div>`,
    week, season, prefs,
    log: `<div class="lab-card"><span class="label">${t("Automatic adjustments")}</span>${log}</div>`,
    lastReason: o.log?.[0]?.reasons?.[0] ? reasonText(o.log[0].reasons[0]) : null,
  };
}

/** Today: what to run, whether to run it hard, and one thing the coach wants to know. Nothing else. */
function todayView(s, p) {
  const r = s.readiness, hrv = r.hrv?.status ?? "unknown";
  const advice = { green: "Train as planned.", amber: "Keep it easy today.", red: "Rest or very easy.", unknown: "Needs 14 days of HRV from the watch." }[hrv];
  return `${p.empty ?? p.sessions}
    <div class="lab-strip">
      <span class="lab-chip is-${hrv}" title="${t("Readiness")}"><i></i>${t(advice)}${r.rhr ? ` · ${t("resting HR")} ${esc(r.rhr)}` : ""}</span>
      ${s.race ? `<span class="lab-chip">${t("{w} weeks to {r}", { w: Math.floor(s.race.weeks), r: esc(s.race.name) })}</span>` : ""}
    </div>
    ${p.weekBar ?? ""}
    ${p.lastReason ? `<p class="hint lab-why">${t("Latest change")}: ${esc(p.lastReason)}</p>` : ""}
    ${questionsCard(s)}
    <button type="button" class="btn lab-askbtn" data-labtab="coach">${t("Ask your coach")} →</button>`;
}

function questionsCard(s) {
  const q = s.questions ?? [];
  if (!q.length) return "";
  const x = q[0];
  return `<div class="lab-card lab-ask-card"><span class="label">${t("Your coach asks")}${q.length > 1 ? ` · 1/${q.length}` : ""}</span>
    <p>${t("On {d} you ran {k} km in {t}; the model expected {p}. Was it a race at full effort?", { d: esc(x.date), k: esc(x.km), t: esc(x.time), p: esc(x.predicted) })}</p>
    <div class="lab-ask-row"><button type="button" class="btn primary" data-lab="q-yes" data-id="${esc(x.id)}">${t("Yes, all-out")}</button><button type="button" class="btn" data-lab="q-no" data-id="${esc(x.id)}">${t("No, not all-out")}</button></div></div>`;
}

function marathonCard(s) {
  const fa = s.fitness?.fade, pr = s.fitness?.projection;
  if (!fa?.marathons?.length) return "";
  const per10 = Math.abs(fa.slope) * 10; // Δk per 10 km/week
  const ex = pr?.kAt?.length ? Math.abs(pr.kAt[0].s - pr.kAt[1].s) : null; // seconds per 10 km/week, with today's fitness
  return `<div class="lab-card">
    <div class="lab-tablewrap"><table class="lab-table"><thead><tr><th></th><th>${t("Marathon")}</th><th>${t("km/wk (16 wk)")}</th><th>${t("long ≥28")}</th><th>${t("fade")}</th></tr></thead><tbody>
    ${fa.marathons.map((m) => `<tr><td>${esc(m.date)}</td><td><b>${esc(m.time)}</b></td><td>${esc(m.block.meanKm)}</td><td>${esc(m.block.longRuns)}</td><td>${m.k ? esc(m.k) : "–"}</td></tr>`).join("")}</tbody></table></div>
    ${ex && per10 ? `<small>${t("The less you prepare, the more you fade: each 10 km/week less in the 16 weeks before adds about {x} to your marathon.", { x: `${Math.round(ex / 60)} min` })}</small>` : ""}
    </div>`;
}

/** The one number that matters: race day, as things stand, and what the goal needs. */
function raceDayCard(s) {
  const pr = s.fitness?.projection;
  if (!pr || !s.race) return "";
  return `<div class="lab-card lab-hero"><span class="label">${t("Race day ({r})", { r: esc(s.race.name) })} · ${t("{w} weeks", { w: Math.floor(s.race.weeks) })}</span>
    <div class="lab-hero-row"><div><b>${clock(pr.ifFitnessNow)}</b><small>${t("following the plan, with today's fitness")}</small></div>
      ${pr.ifBestFitness ? `<div><b>${clock(pr.ifBestFitness.s)}</b><small>${t("if you get back to your level of {d}", { d: esc(pr.ifBestFitness.from.date.slice(0, 7)) })}</small></div>` : ""}</div>
    ${pr.goalHalfS ? `<p>${t("Goal {g}: you need to be able to run a {h} half marathon by then.", { g: `<b>${esc(s.goal?.time ?? "")}</b>`, h: `<b>${clock(pr.goalHalfS)}</b>` })}</p>` : ""}
    <details class="lab-fold"><summary>${t("Finish time by training volume")}</summary><small>${pr.kAt.map((x) => `${x.km} km/${t("wk")} → ${clock(x.s)}`).join(" · ")}</small></details></div>`;
}

function predictor(s) {
  const f = s.fitness;
  if (!f?.races) return "";
  const mar = s.prediction?.estimates?.find((e) => e.model === "vdot-now-personal")?.s;
  const bt = f.backtest, mae = bt?.length ? Math.round((bt.reduce((a, b) => a + Math.abs(b.errPct), 0) / bt.length) * 10) / 10 : null;
  const tr = f.trend ?? [], lo = Math.min(...tr.map((x) => x.vdot)) - 1, hi = Math.max(...tr.map((x) => x.vdot));
  const cells = [["5K", f.races["5k"]], ["10K", f.races["10k"]], [t("Half"), f.races.half], [t("Marathon"), f.races.marathon]];
  if (mar) cells.push([t("Marathon (your fade)"), mar]);
  return `<div class="lab-card"><span class="label">${t("If you raced today")}</span>
    <div class="lab-paces">${cells.map(([k, v]) => `<span>${esc(k)}<b>${race(v)}</b></span>`).join("")}</div>
    ${mae !== null ? `<small>${t("Tested on your own races: average error {e} %.", { e: mae })}</small>` : ""}
  </div>
  <details class="lab-fold"><summary>${t("How it is calculated")}</summary>
  <p class="hint">VDOT <b>${esc(f.vdot)}</b>${f.se ? ` ± ${esc(f.se)}` : ""} · ${f.source === "hr" ? t("From the heart rate and pace of {n} runs in the last 6 weeks, calibrated with {r} of your races.", { n: f.runsUsed, r: f.calibration.length }) : ""}
    ${f.hr?.source === "garmin" && f.hr.max ? ` ${t("Max HR {m} · resting {r} (from your watch)", { m: f.hr.max, r: f.hr.rest })}` : ""}</p>
  ${tr.length > 2 ? `<div class="lab-card"><span class="label">${t("Fitness trend (26 weeks)")}</span>
    <div class="lab-bars lab-trend" role="img" aria-label="VDOT ${tr.map((x) => x.vdot).join(", ")}">${tr.map((x, i) => `<i style="height:${Math.max(3, ((x.vdot - lo) / (hi - lo || 1)) * 100)}%" title="${esc(x.date)} · VDOT ${esc(x.vdot)}">${i % 4 === 3 || i === tr.length - 1 ? `<em>${Math.round(x.vdot)}</em>` : ""}</i>`).join("")}</div></div>` : ""}
  ${f.calibration?.length ? `<details class="lab-settings"><summary>${t("Your races used to calibrate")} (${f.calibration.length})</summary><ul class="lab-runs lab-cal">${(bt ?? f.calibration).slice().reverse().map((c) => `<li><span>${esc(c.date)}</span><b>${esc(c.km)} km</b><span>${esc(c.actual ?? c.time)}</span><span>${c.predicted ? `${t("predicted")} ${esc(c.predicted)} (${c.errPct > 0 ? "+" : ""}${esc(c.errPct)} %)` : ""}</span></li>`).join("")}</ul></details>` : ""}</details>`;
}

const KIND = { steady: "steady", tempo: "tempo", intervals: "intervals", "cruise-intervals": "cruise intervals", "short-intervals": "short intervals", fartlek: "fartlek", strides: "strides" };
function runRow(x) {
  const tags = [x.kind && x.kind !== "steady" ? `<i class="lab-tag">${t(KIND[x.kind] ?? x.kind)}</i>` : "",
    x.rpe != null ? `<i class="lab-tag" title="RPE">${t("effort")} ${esc(x.rpe)}</i>` : "",
    x.feel ? `<i class="lab-tag is-${esc(x.feel.replace(" ", "-"))}">${t(x.feel)}</i>` : "",
    x.weather?.tempC != null ? `<i class="lab-tag">${esc(Math.round(x.weather.tempC))} °C</i>` : "",
    x.decoupling != null ? `<i class="lab-tag" title="${t("aerobic decoupling")}">Pa:HR ${esc(x.decoupling)} %</i>` : ""].join("");
  return `<li><span>${esc(x.date)}</span><b>${esc(x.km)} km</b><span>${pace(x.paceS)}/km</span><span>${x.avgHr ? `${esc(x.avgHr)} bpm` : ""}</span>
    ${x.repSummary || tags ? `<div class="lab-more">${x.repSummary ? `<b>${esc(x.repSummary)}</b>` : ""}${tags}</div>` : ""}</li>`;
}
function workoutsCard(s) {
  if (!s.workouts?.length) return "";
  return `<div class="lab-card"><ul class="lab-wos">${s.workouts.map((x) => `<li><details><summary><span>${esc(x.date)}</span> <i class="lab-tag">${t(KIND[x.kind] ?? x.kind)}</i> <b>${esc(x.repSummary)}</b>${x.rpe != null ? ` <i class="lab-tag">${t("effort")} ${esc(x.rpe)}</i>` : ""}${x.feel ? ` <i class="lab-tag">${t(x.feel)}</i>` : ""}</summary>
    <div class="lab-tablewrap"><table class="lab-table"><thead><tr><th>#</th><th>m</th><th>${t("time")}</th><th>${t("pace")}</th><th>HR</th><th>${t("rec")}</th></tr></thead><tbody>
    ${x.workout.reps.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.distM)}</td><td>${pace(r.timeS)}</td><td>${pace(r.paceS)}</td><td>${esc(r.avgHr ?? "")}${r.maxHr ? `/${esc(r.maxHr)}` : ""}</td><td>${x.workout.rests[i] ? pace(x.workout.rests[i].timeS) : ""}</td></tr>`).join("")}</tbody></table></div></details></li>`).join("")}</ul>
    <small>${t("Structured workouts come from the laps your watch marks as work and rest; the rest are found in the speed trace (fartlek, tempo).")}</small></div>`;
}

function pacesCard(s) {
  const f = s.fitness, pc = f?.paces;
  return `<div class="lab-card"><span class="label">${t("Your paces")} · VDOT ${esc(f?.vdot ?? "–")}</span>${pc ? `<div class="lab-paces">
      <span>${t("Easy")}<b>${pace(pc.easy[0])}–${pace(pc.easy[1])}</b></span><span>${t("Marathon")}<b>${pace(pc.marathon)}</b></span>
      <span>${t("Threshold")}<b>${pace(pc.threshold)}</b></span><span>${t("Interval")}<b>${pace(pc.interval)}</b></span><span>${t("Repetition")}<b>${pace(pc.repetition)}</b></span></div>` : `<p class="hint">${t("Add a recent race time to get your paces.")}</p>`}</div>`;
}

/** Progress: the prediction first, then how it was built (each in a fold). */
function progressView(s) {
  const maxKm = Math.max(1, ...s.volume.weeklyKm);
  const fold = (title, body) => (body ? `<details class="lab-fold"><summary>${title}</summary>${body}</details>` : "");
  const load = s.load ? `<div class="lab-card"><span class="label">${t("Fitness")} · ${t("Fatigue")} · ${t("Form")}</span><b>${s.load.ctl} · ${s.load.atl} · ${s.load.tsb > 0 ? "+" : ""}${s.load.tsb}</b>
      <small>${t(s.load.basis === "trimp" ? "load from heart rate (TRIMP)" : "load from minutes (add max and resting HR for TRIMP)")}</small></div>` : "";
  const volume = `<div class="lab-card"><span class="label">${t("Last 8 weeks")}</span>
    <div class="lab-bars" role="img" aria-label="${s.volume.weeklyKm.join(", ")} km">${s.volume.weeklyKm.map((k) => `<i style="height:${Math.max(3, (k / maxKm) * 100)}%" title="${k} km"><em>${Math.round(k)}</em></i>`).join("")}</div>
    <small><b>${esc(s.volume.meanWeeklyKm)}</b> ${t("km/week on average")} · ${t("Next long run: at most {k} km", { k: s.guards.nextLongRunMaxKm })}</small></div>`;
  const runs = `<div class="lab-card"><ul class="lab-runs lab-runs2">${s.recent.map(runRow).join("")}</ul>
    ${s.feel?.runs ? `<small>${t("Last 14 days: effort {r}/10 on average · {w} runs felt weak · from the questions your Forerunner asks after each run.", { r: s.feel.rpeMean ?? "–", w: s.feel.weak })}</small>` : ""}</div>`;
  return `${raceDayCard(s)}${predictor(s)}
    ${fold(t("Your marathons and how you prepared them"), marathonCard(s))}
    ${fold(t("Quality sessions"), workoutsCard(s))}
    ${fold(t("Recent runs"), runs)}
    ${fold(t("Training load and volume"), `<div class="lab-grid">${load}</div>${volume}`)}`;
}
