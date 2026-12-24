// The coach on the home: its own section (the "Coach" entry of the app nav, or "Ask the coach" in the New challenge
// form). Coach v0 (coach.js) reads the last 8 weeks on Strava in this browser and offers three goals; the AI coach
// (server/coach-ai.mjs) turns them into a day-by-day plan, shown as a weekly calendar: rows are weeks, columns Mon–Sun,
// each day a cell with the session type, distance, target pace and a short instruction, plus the week's total.
// Works without Strava (beginner goals + the runner's note). On phones the weeks stack into lists of days.
import { lang, locale, t } from "./i18n.js";
import { formatPace, suggestChallenges, summarizeHistory } from "./coach.js";
import { ymd } from "./goals.js";
import { labEntry } from "./lab.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const km = (m) => (m / 1000).toLocaleString(locale, { maximumFractionDigits: 1 });
const TYPES = { easy: "Easy", tempo: "Tempo", intervals: "Intervals", long: "Long", rest: "Rest" };
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return ymd(d); };

let ctx = null, loaded = false, coach = { sum: null, options: [] }, weeks = 1;
/**
 * ctx: { cfg(), api, stravaFetch, stravaGet, useGoal(option), formGoal() → { km, start, end, days } | null, me(), asOwner(fn) }
 */
export function setupCoach(c) {
  ctx = c;
  $("coachClose")?.addEventListener("click", () => { $("coachSec").hidden = true; });
}
/** Show the coach section and load it (once). With the New challenge form open, the plan aims at that goal. */
export function openCoach() {
  $("coachSec").hidden = false;
  // the training lab (web/src/lab.js): every signed-in runner has his own, fed by his own Garmin key
  if (!$("coachSec").querySelector(".lab") && ctx.me?.()) {
    $("coachBox").before(labEntry(ctx));
    // once his Garmin feeds the lab, it is his coach and the Strava coach steps aside (lab.js toggles it after that)
    if (ctx.cfg()?.coachOwner && ctx.cfg().coachOwner === ctx.me()) $("coachSec").classList.add("has-lab");
  }
  load();
  syncTarget();
  $("coachSec").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function load() {
  const box = $("coachBox");
  if (loaded) return;
  loaded = true;
  box.onclick = click;
  box.onkeydown = (e) => { if (e.key === "Enter" && e.target.id === "coachNote") { e.preventDefault(); ask(); } };
  const strava = ctx.cfg()?.strava && ctx.stravaGet()?.access_token;
  if (!strava) {
    coach = { sum: null, options: suggestChallenges(null, lang).options };
    box.innerHTML = `<div class="coach-head"><span class="label">${t("Coach")}</span><span class="hint">${t("Connect Strava for goals from your history")}</span></div>
      ${optionsHtml(coach.options)}${aiBlock(false)}`;
    syncTarget();
    return;
  }
  box.innerHTML = `<div class="coach-head"><span class="label">${t("Coach")}</span><span class="hint">${t("Reading your last 8 weeks on Strava…")}</span></div>`;
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const acts = await ctx.stravaFetch(`/athlete/activities?after=${nowSec - 56 * 86400}&per_page=100`);
    const sum = summarizeHistory(acts, nowSec);
    const { read, caution, options } = suggestChallenges(sum, lang);
    coach = { sum, options };
    box.innerHTML = `<div class="coach-head"><span class="label">${t("Coach")}</span><span class="hint">${t("From your Strava, computed in this browser")}</span></div>
      <p class="coach-read">${esc(read)}${sum.typicalPaceSecPerKm ? ` · ${esc(formatPace(sum.typicalPaceSecPerKm))}` : ""}</p>
      ${caution ? `<p class="coach-caution">${esc(caution)}</p>` : ""}
      ${optionsHtml(options)}${aiBlock(true)}`;
    syncTarget();
  } catch (e) {
    box.innerHTML = `<p class="hint">${t("The coach could not read Strava: ")}${esc(e.message)}</p>`;
    loaded = false;
  }
}
const optionsHtml = (options) => `<p class="hint">${t("Three goals for you. Tap one to use it in a new challenge.")}</p>
  <div class="coach-opts">${options.map((o) => `<button type="button" class="coach-opt" data-coach="${o.key}" title="${esc(o.why)}">
    <span class="label">${esc(o.title.split(":")[0])}</span><b>${km(o.km * 1000)}<small>km</small></b><span>${t("{d} days · {s} USDC", { d: o.days, s: o.stakeUsdc })}</span></button>`).join("")}</div>
  <p class="hint coach-why" id="coachWhy"></p>`;

/** The plan's controls: start day and length (or the goal of the open form), a note, the button, the privacy line. */
function aiBlock(strava) {
  const start = ymd(new Date());
  return `<div class="coach-ai">
    <div class="field-l">${t("Training plan")}</div>
    <div class="cp-target" id="cpTarget" hidden></div>
    <div class="cp-when" id="cpWhen">
      <label>${t("Starts")}<input type="date" id="cpStart" value="${start}" min="${start}"></label>
      <div class="chips" id="cpWeeks" role="group" aria-label="${esc(t("Plan length"))}">
        ${[1, 2, 4].map((w) => `<button type="button" data-weeks="${w}"${w === weeks ? ' class="on"' : ""}>${w === 1 ? t("1 week") : t("{n} weeks", { n: w })}</button>`).join("")}
      </div>
    </div>
    <input id="coachNote" maxlength="200" autocomplete="off" placeholder="${esc(t("Optional: a word for the coach (e.g. coming back from an injury)"))}" aria-label="${esc(t("Note for the AI coach"))}">
    <button type="button" class="btn dark sm coach-ai-btn" id="coachAiBtn" data-ai="1">✦ ${t("Ask the AI coach for a plan")}</button>
    <p class="coach-privacy">${t("Claude plans from your note and goal alone: it never gets your Strava data.")}</p>
    <div id="coachPlan" aria-live="polite"></div>
  </div>`;
}
/** With the New challenge form open on a distance goal, the plan covers that challenge's window and distance. */
function syncTarget() {
  const box = $("cpTarget");
  if (!box) return;
  const g = ctx.formGoal();
  box.hidden = !g;
  $("cpWhen").hidden = Boolean(g);
  if (g) box.innerHTML = `<span>${t("Plan for the challenge in the form: <b>{km} km</b>, {from} to {to}.", { km: km(g.km * 1000), from: esc(dayLabel(g.start)), to: esc(dayLabel(g.end)) })}</span>`;
}
const dayLabel = (s) => new Date(`${s}T12:00:00`).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" });

function click(e) {
  if (e.target.closest("[data-ai]")) return ask();
  const w = e.target.closest("button[data-weeks]");
  if (w) {
    weeks = Number(w.dataset.weeks);
    $("cpWeeks").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === w));
    return;
  }
  const b = e.target.closest("[data-coach]");
  if (!b) return;
  const o = coach.options.find((x) => x.key === b.dataset.coach);
  if (!o) return;
  $("coachBox").querySelectorAll(".coach-opt").forEach((x) => x.classList.toggle("on", x.dataset.coach === o.key));
  if ($("coachWhy")) $("coachWhy").textContent = o.why;
  ctx.useGoal(o);
}

async function ask() {
  const btn = $("coachAiBtn"), out = $("coachPlan");
  const g = ctx.formGoal();
  const start = g ? g.start : ($("cpStart").value >= ymd(new Date()) ? $("cpStart").value : ymd(new Date()));
  const days = g ? Math.min(56, Math.max(1, g.days)) : weeks * 7;
  // Strava API Policy §5.3 (2026-06-01): no Strava data, raw or derived, may reach an AI. Claude gets the generic
  // starter goals, the runner's note and the goal they typed; the Strava-based goals stay in this browser.
  const aiOpts = suggestChallenges(null, lang).options;
  const body = {
    lang, note: $("coachNote").value.trim().slice(0, 200) || undefined,
    options: aiOpts.map((o) => ({ key: o.key, km: o.km, days: o.days })),
    goal: g ? { km: g.km, days } : undefined,
    plan: { start, days },
  };
  btn.disabled = true;
  out.innerHTML = `<p class="coach-loading"><span class="spin"></span>${t("The AI coach is reading your numbers…")}</p>`;
  try {
    const { plan } = await ctx.api("/api/coach/plan", body);
    const o = aiOpts.find((x) => x.key === plan.pick);
    out.innerHTML = `<div class="plan">
      <p class="coach-read">${esc(plan.read)}</p>
      ${g ? `<p class="plan-why">${esc(plan.why)}</p>` : `<div class="plan-pick"><button type="button" class="coach-opt on" data-coach="${o.key}">
        <span class="label">✦ ${t("AI coach pick")} · ${esc(o.title.split(":")[0])}</span><b>${km(o.km * 1000)}<small>km</small></b><span>${t("{d} days · {s} USDC", { d: o.days, s: o.stakeUsdc })} · ${t("tap to use")}</span></button>
        <p class="plan-why">${esc(plan.why)}</p></div>`}
      ${calendar(plan.days, plan.start ?? start)}
      ${plan.tips.length ? `<ul class="plan-tips">${plan.tips.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      <p class="coach-privacy">${t("Plan by Claude (Anthropic). A guide, not medical advice: listen to your body.")}</p>
    </div>`;
    btn.innerHTML = `✦ ${t("Ask again")}`;
  } catch (e) {
    out.innerHTML = `<p class="coach-caution">${esc(t(e.message))}</p>`;
  } finally { btn.disabled = false; }
}

/** Weekday names, Monday first, in the page's language. */
const weekdays = () => Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(locale, { weekday: "short" }).replace(/\.$/, ""));

/**
 * The plan as a calendar: one row per week (Monday to Sunday), a cell per day, and the week's total. Days outside the
 * plan (before its start, after its end) are blank cells.
 */
export function calendar(days, start) {
  const first = new Date(`${start}T12:00:00`), lead = (first.getDay() + 6) % 7;
  const cells = Array(lead).fill(null).concat(days.map((d, i) => ({ ...d, date: addDays(start, i) })));
  while (cells.length % 7) cells.push(null);
  const names = weekdays();
  const rows = [];
  for (let w = 0; w < cells.length / 7; w++) {
    const week = cells.slice(w * 7, w * 7 + 7), real = week.filter(Boolean);
    const total = real.reduce((a, d) => a + (d.km || 0), 0), sessions = real.filter((d) => d.type !== "rest" && d.km > 0).length;
    const mon = addDays(start, w * 7 - lead), sun = addDays(mon, 6);
    const range = `${new Date(`${mon}T12:00:00`).getDate()}–${new Date(`${sun}T12:00:00`).toLocaleDateString(locale, { day: "numeric", month: "short" })}`;
    rows.push(`<div class="cal-week">
      <div class="cal-wk"><b>${t("Week {n}", { n: w + 1 })}</b><small>${esc(range)}</small></div>
      ${week.map((d, i) => d ? `<div class="cal-day ${d.type}${d.date === ymd(new Date()) ? " today" : ""}">
          <span class="cal-date"><span class="cal-dow">${esc(names[i])}</span> ${new Date(`${d.date}T12:00:00`).getDate()}</span>
          <span class="ptag ${d.type}">${t(TYPES[d.type] ?? d.type)}</span>
          ${d.type === "rest" ? "" : `<b class="cal-km">${km(d.km * 1000)} km</b>${d.pace ? `<small class="cal-pace">${esc(d.pace)}</small>` : ""}`}
          ${d.note ? `<p class="cal-note">${esc(d.note)}</p>` : ""}
        </div>` : `<div class="cal-day empty" aria-hidden="true"></div>`).join("")}
      <div class="cal-tot"><b>${km(total * 1000)} km</b><small>${sessions === 1 ? t("1 session") : t("{n} sessions", { n: sessions })}</small></div>
    </div>`);
  }
  return `<div class="cal-scroll"><div class="cal" role="table" aria-label="${esc(t("Training plan, week by week"))}">
    <div class="cal-head" aria-hidden="true"><span></span>${names.map((n) => `<span>${esc(n)}</span>`).join("")}<span>${t("Week")}</span></div>
    ${rows.join("")}
  </div></div>`;
}
