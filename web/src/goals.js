// Goal types and sports, on the same circuit and contracts: everything is a choice of window, goal and pace limit.
//   distance    N km between now and a deadline (the original challenge).
//   time trial  N km inside a window that opens when the runner signs and lasts the target time plus a margin:
//               proving the distance inside it proves the pace.
//   early bird  N km inside a morning slot (05:00–07:30 local) on a chosen day.
// The sport sets the pace limit (vmax10) and the Strava activity types that count.
// Pure (no DOM): shared by the app, the share page, the passport, the server and the Telegram bot.

export const SPORTS = {
  run: { vmax10: 50, max10: 85, km: { distance: [5, 10, 21.1, 42.2, 50], tt: [3, 5, 10, 21.1], early: [3, 5, 10] } },
  walk: { vmax10: 25, max10: 40, km: { distance: [5, 10, 20, 50], tt: [3, 5, 10], early: [3, 5, 8] } },
  bike: { vmax10: 150, max10: 255, km: { distance: [20, 50, 100, 200], tt: [10, 20, 40], early: [20, 30, 50] } },
};
export const GOAL_TYPES = ["distance", "tt", "early"];
/** A time trial's window: opens 60 s before the runner signs, closes the target time plus TT_MARGIN after that. */
export const TT_LEAD = 60, TT_MARGIN = 120;
/** The early-bird slot, local time. */
export const EARLY = { from: "05:00", to: "07:30" };
/** The fastest a target may be, as a share of the pace limit (GPS noise and stops need some room). */
export const PACE_ROOM = 0.8;

const L = {
  es: { run: "Correr", walk: "Caminar", bike: "Bici", tt: "Contrarreloj", early: "Madrugada", in: "en", today: "hoy", tomorrow: "mañana", after: "pasado mañana" },
  en: { run: "Run", walk: "Walk", bike: "Bike", tt: "Time trial", early: "Early morning", in: "in", today: "today", tomorrow: "tomorrow", after: "day after tomorrow" },
};
const words = (lang) => L[lang === "es" ? "es" : "en"];
const kmText = (m, lang) => (m / 1000).toLocaleString(lang === "es" ? "es-CL" : "en", { maximumFractionDigits: 1 });

export const sportOf = (c) => (SPORTS[c?.sport] ? c.sport : "run");
export const sportName = (sport, lang) => words(lang)[SPORTS[sport] ? sport : "run"];

/** 1500 -> "25:00", 6300 -> "1:45:00". */
export function fmtDur(s) {
  s = Math.round(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`;
}
/** Typed time -> seconds, or NaN. One number: minutes ("25"). Two parts: mm:ss when the first is 7 or more ("25:00",
 *  "8:30"), h:mm below that ("1:45"; a time trial is never under 7 minutes). Three parts: h:mm:ss ("1:45:00"). */
export function parseDur(text) {
  const p = String(text ?? "").trim().split(":").map((x) => (/^\d+$/.test(x) ? Number(x) : NaN));
  if (p.some(Number.isNaN) || !p.length || p.length > 3) return NaN;
  if (p.length === 1) return p[0] * 60;
  if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
  if (p[1] >= 60) return NaN;
  return p[0] >= 7 ? p[0] * 60 + p[1] : p[0] * 3600 + p[1] * 60;
}
/** Seconds per km as "5:00/km". */
export const fmtPace = (secPerKm) => `${fmtDur(secPerKm)}/km`;

/** Local "YYYY-MM-DD" of a Date. */
export const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** "hoy" / "mañana" / "pasado mañana", or the date, for a local "YYYY-MM-DD". */
function relDay(dayStr, lang, nowMs = Date.now()) {
  const w = words(lang), today = new Date(nowMs);
  const diff = Math.round((Date.parse(`${dayStr}T12:00:00`) - Date.parse(`${ymd(today)}T12:00:00`)) / 86400000);
  if (diff === 0) return w.today;
  if (diff === 1) return w.tomorrow;
  if (diff === 2) return w.after;
  return new Date(`${dayStr}T12:00:00`).toLocaleDateString(lang === "es" ? "es-CL" : "en", { weekday: "short", month: "short", day: "numeric" }).replace(/,/g, "").replace(/\./g, "");
}

/**
 * The label of a challenge's goal type, or null for a plain distance goal.
 *   "Contrarreloj · 5 km en 25:00" / "Time trial · 5 km in 25:00"
 *   "Madrugada · mañana 05:00–07:30" / "Early morning · tomorrow 05:00–07:30"
 * `c` is a challenge with goal_m and the server's `goal` record ({ type: "tt", time_s } or { type: "early", day, from, to }).
 */
export function goalLabel(c, lang, nowMs = Date.now()) {
  const g = c?.goal, w = words(lang);
  if (!g || !c.goal_m) return null;
  if (g.type === "tt" && g.time_s) return `${w.tt} · ${kmText(c.goal_m, lang)} km ${w.in} ${fmtDur(g.time_s)}`;
  if (g.type === "early" && g.day) return `${w.early} · ${relDay(g.day, lang, nowMs)} ${g.from ?? EARLY.from}–${g.to ?? EARLY.to}`;
  return null;
}
/** Sport and goal type in one short line for cards and messages: "Bici · Contrarreloj · 20 km en 40:00"; "" for a plain run. */
export function challengeTag(c, lang, nowMs = Date.now()) {
  const sport = sportOf(c), parts = [];
  if (sport !== "run") parts.push(sportName(sport, lang));
  const g = goalLabel(c, lang, nowMs);
  if (g) parts.push(g);
  return parts.join(" · ");
}
/** The pace limit for a sport and an optional time-trial target: the sport's default, raised when the target speed
 *  needs more room, up to the sport's max10 (a human ceiling; 255 is the circuit's). Returns { vmax10, raised }, or
 *  { error } when the target is faster than that ceiling. */
export function paceLimit(sport, goal_m, time_s, base) {
  const vmax10 = base ?? SPORTS[sport]?.vmax10 ?? 50;
  if (!time_s) return { vmax10, raised: false };
  const need = Math.ceil((10 * goal_m) / time_s / PACE_ROOM);
  if (need <= vmax10) return { vmax10, raised: false };
  if (need > (SPORTS[sport]?.max10 ?? 255)) return { error: "too fast" };
  return { vmax10: need, raised: true };
}

/** Terms for a time trial that starts now: [now − TT_LEAD, now − TT_LEAD + TT_LEAD + time + TT_MARGIN]. */
export function ttTerms({ goal_m, time_s, vmax10, nowS = Math.floor(Date.now() / 1000) }) {
  const t_start = nowS - TT_LEAD;
  return { goal_m, t_start, t_end: t_start + TT_LEAD + time_s + TT_MARGIN, vmax10 };
}
/** Terms for an early-bird slot on a local day ("YYYY-MM-DD"), in this machine's time zone. */
export function earlyTerms({ goal_m, day, vmax10, from = EARLY.from, to = EARLY.to }) {
  return { goal_m, t_start: Math.floor(Date.parse(`${day}T${from}:00`) / 1000), t_end: Math.floor(Date.parse(`${day}T${to}:00`) / 1000), vmax10 };
}

/**
 * Server side: the goal record a runner may attach to a challenge, checked against the challenge's on-chain terms so a
 * label never claims more than the window proves. Returns the clean record, null for a plain distance goal, or throws.
 */
export function checkGoal(goal, terms) {
  if (goal == null || goal.type === "distance") return null;
  const span = terms.t_end - terms.t_start;
  if (goal.type === "tt") {
    const time_s = goal.time_s;
    if (!Number.isInteger(time_s) || time_s < 300 || time_s > 86400) throw new Error("time trial: target time out of range");
    if (span < time_s || span > time_s + TT_LEAD + TT_MARGIN + 60) throw new Error("time trial: the window does not match the target time");
    return { type: "tt", time_s };
  }
  if (goal.type === "early") {
    const hm = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(goal.day ?? "") || !hm.test(goal.from ?? "") || !hm.test(goal.to ?? "")) throw new Error("early bird: day and times required");
    const want = (Number(goal.to.slice(0, 2)) * 60 + Number(goal.to.slice(3))) - (Number(goal.from.slice(0, 2)) * 60 + Number(goal.from.slice(3)));
    if (want <= 0 || Math.abs(span - want * 60) > 60) throw new Error("early bird: the window does not match the slot");
    return { type: "early", day: goal.day, from: goal.from, to: goal.to };
  }
  throw new Error("unknown goal type");
}
