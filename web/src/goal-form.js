// The "Sport" and "Goal type" parts of the New challenge form (see goals.js for what each one means on chain).
// main.js keeps the distance chips, stake and destination; this module rebuilds the distance chips per sport and goal
// type, shows the time-trial clock or the early-bird day, and turns the form into terms and a goal record.
import "./goal-form.css";
import { lang, t, locale } from "./i18n.js";
import { duelMode } from "./duel-app.js";
import { EARLY, SPORTS, TT_MARGIN, challengeTag, earlyTerms, fmtDur, fmtPace, paceLimit, parseDur, sportName, ttTerms, ymd } from "./goals.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const kmT = (k) => k.toLocaleString(locale, { maximumFractionDigits: 1 });

/** Pace-limit choices per sport: [vmax10, label]. The first is the default. */
const PACES = {
  run: [[50, "3:20 min/km (5.0 m/s), for most runners"], [60, "2:47 min/km (6.0 m/s), for fast runners"], [42, "4:00 min/km (4.2 m/s), stricter"]],
  walk: [[25, "6:40 min/km (2.5 m/s), for walking and hiking"], [30, "5:33 min/km (3.0 m/s), for race walking"], [20, "8:20 min/km (2.0 m/s), stricter"]],
  bike: [[150, "54 km/h (15 m/s), for most riders"], [180, "65 km/h (18 m/s), for fast descents"], [120, "43 km/h (12 m/s), stricter"]],
};
/** Time-trial presets: target paces in s/km (fast, steady, easy), rounded to whole minutes per distance. */
const TT_PACES = { run: [270, 300, 360], walk: [540, 600, 720], bike: [90, 120, 150] };
const MIN_TT = 420; // 7 min: with the 3-minute margin the window is at least 10 minutes, the server's minimum

let sport = "run", type = "distance", ttSecs = 1500, ttTyped = false, earlyOffset = 1;
let hooks = { getKm: () => 10, pickGoal: () => {}, onChange: () => {} };

export const formSport = () => sport;
export const formType = () => (duelMode() ? "distance" : type);
const earlyDay = () => {
  if ($("earlyDate").value) return $("earlyDate").value;
  const d = new Date(); d.setDate(d.getDate() + earlyOffset);
  return ymd(d);
};

/** The goal record for the server, or undefined for a plain distance goal. */
export function formGoal() {
  if (formType() === "tt") return { type: "tt", time_s: ttSecs };
  if (formType() === "early") return { type: "early", day: earlyDay(), from: EARLY.from, to: EARLY.to };
  return undefined;
}

/** The optional heart-rate floor (registry v2's `min_hr`, bpm): 0 when it is off, and always off in a duel. */
export const formMinHr = () => (!duelMode() && $("hrOn")?.checked ? Math.round(Number($("minHr").value)) : 0);

/** The challenge terms: `base` (main.js's distance terms) reshaped for a time trial or an early-bird slot, plus the
 *  heart-rate floor when it is on. */
export function formTerms(base) {
  const hr = formMinHr(), withHr = (t) => (hr ? { ...t, min_hr: hr } : t);
  if (formType() === "tt") {
    const p = paceLimit(sport, base.goal_m, ttSecs, base.vmax10);
    return withHr(ttTerms({ goal_m: base.goal_m, time_s: ttSecs, vmax10: p.vmax10 ?? base.vmax10 }));
  }
  if (formType() === "early") return withHr(earlyTerms({ goal_m: base.goal_m, day: earlyDay(), vmax10: base.vmax10 }));
  return withHr(base);
}

/** What is wrong with the goal as typed, or null. */
export function formProblem(terms) {
  if (formType() === "tt") {
    if (!(ttSecs >= MIN_TT && ttSecs <= 86400)) return t("Type a target time of at least 7 minutes (mm:ss or h:mm).");
    if (paceLimit(sport, terms.goal_m, ttSecs, Number($("pace").value)).error) return t("That pace is faster than this sport allows. Pick a longer time.");
  }
  if (formType() === "early" && terms.t_end <= Date.now() / 1000) return t("Pick a day that has not passed.");
  if ($("hrOn")?.checked && !duelMode() && !(formMinHr() >= 60 && formMinHr() <= 220)) return t("Type a heart rate between 60 and 220 bpm, or turn the floor off.");
  return null;
}


/** The summary line for a time trial, an early bird or a non-running distance goal; null leaves main.js's own. */
export function goalSummary({ amount, terms, dest, money, day, left }) {
  const ty = formType(), km = kmT(terms.goal_m / 1000), sp = sport === "run" ? "" : ` (${esc(t(sport === "walk" ? "walking" : "by bike"))})`;
  const problem = formProblem(terms);
  if (problem) return `<span class="warn">${esc(problem)}</span>`;
  if (ty === "tt") {
    const p = paceLimit(sport, terms.goal_m, ttSecs, Number($("pace").value));
    const pace = sport === "bike" ? `${((terms.goal_m * 3.6) / ttSecs).toLocaleString(locale, { maximumFractionDigits: 1 })} km/h` : fmtPace((ttSecs * 1000) / terms.goal_m);
    return t("You stake <b>{amount} USDC</b> on <b>{km} km in {time}</b> ({pace}). The clock starts when you sign and runs {time} plus {margin} min. Miss it and it goes to <b>{dest}</b>.", {
      amount: money(amount), km, time: fmtDur(ttSecs), pace: sp ? `${sp.slice(2, -1)}, ${pace}` : pace, margin: TT_MARGIN / 60, dest,
    }) + (p.raised ? `<span class="hint gf-raised">${t("Pace limit raised to {v} m/s so a pace this fast still counts in full.", { v: (p.vmax10 / 10).toLocaleString(locale, { minimumFractionDigits: 1 }) })}</span>` : "");
  }
  if (ty === "early") {
    return t("You stake <b>{amount} USDC</b> on <b>{km} km</b>{sport} <b>{day} between {from} and {to}</b>. Miss it and it goes to <b>{dest}</b>.", {
      amount: money(amount), km, sport: sp, day: day(terms.t_start), from: EARLY.from, to: EARLY.to, dest,
    });
  }
  if (sport === "run") return null;
  return t("You stake <b>{amount} USDC</b> on <b>{km} km</b>{sport} by <b>{date}</b> ({left}). Miss it and it goes to <b>{dest}</b>.", { amount: money(amount), km, sport: sp, date: day(terms.t_end), left: left(terms.t_end), dest });
}
/** The flow dialog's title: "Contrarreloj · 5 km en 25:00", "Bici · 50 km". */
export function formTitle(terms, fallback) {
  const tag = challengeTag({ goal_m: terms.goal_m, sport, goal: formGoal() }, lang);
  return formType() === "distance" ? (tag ? `${tag} · ${fallback}` : fallback) : tag;
}

// ---------- the form ----------
function kmLabel(k, i, list) {
  if (sport === "run" && type === "distance" && k === 21.1) return t("Half · 21.1");
  if (sport === "run" && type === "distance" && k === 42.2) return t("Marathon · 42.2");
  if (type === "distance" && i === list.length - 1) return t("{n} km total", { n: kmT(k) });
  return `${kmT(k)} km`;
}
function renderKm() {
  const list = SPORTS[sport].km[formType()];
  $("km").innerHTML = list.map((k, i) => `<button type="button" data-km="${k}">${esc(kmLabel(k, i, list))}</button>`).join("");
  hooks.pickGoal(list[1] ?? list[0]);
  $("kmHint").textContent = {
    distance: t("Add up as many runs as you like before the deadline. Each run counts from 1 km."),
    tt: t("One effort inside the clock. Go a little past the distance: GPS points are joined in straight lines."),
    early: t("Everything you log between {from} and {to} that morning adds up.", { from: EARLY.from, to: EARLY.to }),
  }[formType()];
}
function renderPace() {
  const sel = $("pace");
  sel.innerHTML = PACES[sport].map(([v, label], i) => `<option value="${v}"${i === 0 ? " selected" : ""}>${esc(t(label))}</option>`).join("");
}
function renderTt() {
  const k = hooks.getKm(), list = TT_PACES[sport].map((p) => Math.max(MIN_TT, Math.round((k * p) / 60) * 60));
  if (!ttTyped) ttSecs = list[1];
  $("ttChips").innerHTML = list.map((s) => `<button type="button" data-tt="${s}"${!ttTyped && s === ttSecs ? ' class="on"' : ""}>${fmtDur(s)}</button>`).join("");
  $("ttTime").value = ttTyped ? $("ttTime").value : fmtDur(ttSecs);
  paceLine();
}
function paceLine() {
  const k = hooks.getKm();
  $("ttPace").textContent = ttSecs >= 60 && k ? `= ${fmtPace(ttSecs / k)}${sport === "bike" ? ` · ${((k * 3600) / ttSecs).toLocaleString(locale, { maximumFractionDigits: 1 })} km/h` : ""}` : "";
}
function sync() {
  const ty = formType(), duel = duelMode();
  $("gtypeField").hidden = duel;
  $("ttField").hidden = ty !== "tt";
  $("earlyField").hidden = ty !== "early";
  $("deadlineField").hidden = ty !== "distance";
  // the heart-rate floor is per challenge on registry v2; a duel's two sides keep the same plain terms
  $("hrCheck").hidden = duel; $("hrHint").hidden = duel;
  $("hrField").hidden = duel || !$("hrOn").checked;
  // one line per goal type, the chosen one highlighted
  $("gtypeHelp").querySelectorAll("li").forEach((li) => li.classList.toggle("on", li.dataset.g === ty));
  if (ty === "tt") renderTt();
  hooks.onChange();
}

/** Wire the sport and goal-type controls. Call after main.js has wired the distance chips. */
export function setupGoalForm(h) {
  hooks = h;
  // "Run" is already the "how it works" step in i18n.js, so the sport names come from goals.js
  document.querySelectorAll("input[name=sport]").forEach((r) => (r.nextElementSibling.textContent = r.value === "walk" ? t("Walk / Hike") : sportName(r.value, lang)));
  document.querySelectorAll("input[name=sport]").forEach((r) => r.addEventListener("change", () => {
    sport = r.value; renderPace(); renderKm(); ttTyped = false; sync();
  }));
  document.querySelectorAll("input[name=gtype]").forEach((r) => r.addEventListener("change", () => {
    type = r.value; renderKm(); ttTyped = false; sync();
  }));
  document.querySelectorAll("input[name=mode]").forEach((r) => r.addEventListener("change", () => { renderKm(); sync(); }));
  $("km").addEventListener("click", (e) => { if (e.target.closest("button[data-km]") && formType() === "tt") { renderTt(); hooks.onChange(); } });
  $("kmCustom").addEventListener("input", () => { if (formType() === "tt") { renderTt(); hooks.onChange(); } });
  $("ttChips").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tt]");
    if (!b) return;
    ttTyped = false; ttSecs = Number(b.dataset.tt);
    $("ttChips").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    $("ttTime").value = fmtDur(ttSecs); paceLine(); hooks.onChange();
  });
  $("ttTime").addEventListener("input", () => {
    ttTyped = true; ttSecs = parseDur($("ttTime").value);
    $("ttChips").querySelectorAll("button").forEach((x) => x.classList.toggle("on", Number(x.dataset.tt) === ttSecs));
    paceLine(); hooks.onChange();
  });
  $("earlyDays").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-eday]");
    if (!b) return;
    earlyOffset = Number(b.dataset.eday); $("earlyDate").value = "";
    $("earlyDays").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    hooks.onChange();
  });
  $("hrOn").addEventListener("change", sync);
  $("minHr").addEventListener("input", () => hooks.onChange());
  $("earlyDate").min = ymd(new Date());
  $("earlyDate").addEventListener("input", () => { $("earlyDays").querySelectorAll("button").forEach((x) => x.classList.remove("on")); hooks.onChange(); });
  renderPace(); renderKm(); sync();
}

/** Back to a plain distance goal in a sport (the weekly repeat). */
export function resetGoalForm(sp = "run") {
  const r = document.querySelector(`input[name=sport][value=${SPORTS[sp] ? sp : "run"}]`);
  r.checked = true; sport = r.value;
  document.querySelector("input[name=gtype][value=distance]").checked = true; type = "distance";
  renderPace(); renderKm(); sync();
}
