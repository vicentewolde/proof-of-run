// The home's runner profile and recent activities.
//
// Profile: name (address book / names directory / Strava first name, else the short address), km proven, challenges
// met, streak and stamps (GET /api/passport, the same data as /p/<address>), and best times (5k, 10k, half, marathon)
// from Strava's best_efforts, which only come with an activity's details: the newest runs are fetched one by one (a few
// per visit, to stay far from Strava's rate limit) and cached in localStorage. Without Strava, proven time trials stand
// in ("≤ 25:00").
// Activities: the last Strava activities with everything the summary gives (distance, moving time, pace, elevation,
// heart rate, cadence, calories when the details are cached), a sketch of the route drawn from the summary polyline
// (decoded and drawn here: it never leaves the browser), and the challenge each one counted for.
import { lang, locale, t } from "./i18n.js";
import { lookupName } from "./contacts.js";
import { isOutdoorActivity } from "../../circuits/strava.mjs";
import { sportOf } from "./goals.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const km = (m, d = 1) => (m / 1000).toLocaleString(locale, { minimumFractionDigits: 0, maximumFractionDigits: d });
const DETAIL = "rop-strava-detail";
const PER_VISIT = 6;            // activity details fetched per visit (each one is a Strava request)
const LIST_TTL = 3 * 60_000;    // the activity list is read again after 3 minutes
const RUNS = new Set(["Run", "TrailRun", "VirtualRun"]);
const BEST = [["5K", "5k"], ["10K", "10k"], ["Half-Marathon", "half"], ["Marathon", "marathon"]];
const BEST_M = { "5k": 5000, "10k": 10000, half: 21097.5, marathon: 42195 };

/** 1:02:03 / 24:10 from seconds. */
export function dur(s) {
  s = Math.round(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`;
}
const paceText = (secPerKm) => (Number.isFinite(secPerKm) && secPerKm > 0 ? `${dur(secPerKm)} /km` : "–");

// ---------- the route sketch ----------
/** Google's encoded polyline → [[lat, lng], ...]. */
export function decodePolyline(str) {
  const out = [];
  let i = 0, lat = 0, lng = 0;
  while (i < (str?.length ?? 0)) {
    for (const k of [0, 1]) {
      let shift = 0, result = 0, b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (k === 0) lat += d; else lng += d;
    }
    out.push([lat / 1e5, lng / 1e5]);
  }
  return out;
}
/** An SVG path of the route, fitted into w × h (north up), or "" without a route. */
export function routeSvg(poly, w = 96, h = 72) {
  const pts = decodePolyline(poly);
  if (pts.length < 2) return "";
  const k = Math.cos((pts.reduce((a, p) => a + p[0], 0) / pts.length) * Math.PI / 180);
  const xs = pts.map((p) => p[1] * k), ys = pts.map((p) => -p[0]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const pad = 6, sw = Math.max(maxX - minX, 1e-9), sh = Math.max(maxY - minY, 1e-9);
  const s = Math.min((w - 2 * pad) / sw, (h - 2 * pad) / sh);
  const ox = (w - sw * s) / 2, oy = (h - sh * s) / 2;
  const d = xs.map((x, i) => `${i ? "L" : "M"}${(ox + (x - minX) * s).toFixed(1)} ${(oy + (ys[i] - minY) * s).toFixed(1)}`).join("");
  const [sx, sy] = [ox + (xs[0] - minX) * s, oy + (ys[0] - minY) * s];
  return `<svg class="route" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(t("Route sketch"))}"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="3"/></svg>`;
}

// ---------- Strava: the list (memoized a few minutes) and details (cached for good) ----------
let list = null; // { at, acts }
const detailGet = () => { try { return JSON.parse(localStorage.getItem(DETAIL) ?? "{}"); } catch { return {}; } };
function detailSet(all) {
  const ids = Object.keys(all);
  if (ids.length > 200) ids.sort((a, b) => all[a].start - all[b].start).slice(0, ids.length - 200).forEach((k) => delete all[k]);
  try { localStorage.setItem(DETAIL, JSON.stringify(all)); } catch { /* full or private */ }
}
async function activities(ctx, force = false) {
  if (!force && list && Date.now() - list.at < LIST_TTL) return list.acts;
  const acts = await ctx.stravaFetch("/athlete/activities?per_page=30");
  list = { at: Date.now(), acts: Array.isArray(acts) ? acts : [] };
  return list.acts;
}
/** Details (best efforts, calories) of the newest runs not cached yet, a few per visit. */
async function fillDetails(ctx, acts) {
  const all = detailGet();
  const todo = acts.filter((a) => RUNS.has(a.sport_type ?? a.type) && !a.manual && !all[a.id]).slice(0, PER_VISIT);
  for (const a of todo) {
    try {
      const d = await ctx.stravaFetch(`/activities/${a.id}`);
      all[a.id] = {
        start: Date.parse(a.start_date) / 1000,
        best: (d.best_efforts ?? []).filter((b) => BEST.some(([n]) => n === b.name)).map((b) => ({ n: b.name, s: b.moving_time ?? b.elapsed_time })),
        cal: Number(d.calories) || null,
      };
    } catch { break; } // rate limit or offline: try again on the next visit
  }
  if (todo.length) detailSet(all);
  return all;
}

// ---------- the profile ----------
let passportCache = null;
export async function renderProfile(ctx, { fresh = false } = {}) {
  const box = $("profile");
  if (!box) return;
  box.hidden = false;
  const me = ctx.me;
  // the name and the avatar (its initial) open the runner passport
  const setName = (n) => { $("pfName").textContent = n; $("pfAvatar").textContent = (n.includes("…") ? "★" : n.trim()[0] ?? "★").toUpperCase(); };
  setName(ctx.stravaGet()?.athlete?.name ?? short(me));
  $("pfAddr").textContent = short(me);
  $("pfPass").href = $("pfWho").href = `/p/${me}`;
  $("pfWho").title = t("My passport");
  lookupName(me).then((n) => { if (n) setName(n); });
  let p = passportCache?.address === me && !fresh ? passportCache : null;
  if (!p) {
    $("pfStats").innerHTML = '<div class="skeleton" style="height:58px;grid-column:1/-1"></div>';
    p = await ctx.api(`/api/passport?address=${me}`).catch(() => null);
    if (p) passportCache = p;
  }
  const tt = p?.totals;
  $("pfStats").innerHTML = tt ? [
    [t("km proven"), km(tt.proven_m)],
    [t("Goals met"), `${tt.met}<small>/${tt.challenges}</small>`],
    [t("Streak"), tt.streak],
    [t("Stamps"), tt.stamps],
  ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("") : `<p class="hint">${t("Could not load your totals right now.")}</p>`;
  const book = p?.book ?? [];
  const icon = { finisher: "F", event: "E", organizer: "O", bounty: "B" };
  $("pfMedals").innerHTML = book.length
    ? book.slice(0, 6).map((b) => `<a class="medal${b.onchain ? " onchain" : ""}" href="/p/${me}" target="_blank" rel="noopener" title="${esc(b.onchain ? t("On-chain stamp") : t("Verified, stamp pending"))}"><span class="disc ${esc(b.kind)}" aria-hidden="true">${icon[b.kind] ?? "S"}</span><span><b>${esc(b.title || medalName(b.kind))}</b><small>${b.distance_m ? `${km(b.distance_m)} km · ` : ""}${b.date ? new Date(b.date * 1000).toLocaleDateString(locale, { day: "numeric", month: "short", year: "2-digit" }) : ""}${b.onchain ? " · ✓" : ""}</small></span></a>`).join("")
      + (book.length > 6 ? `<a class="medal more" href="/p/${me}" target="_blank" rel="noopener">+${book.length - 6}</a>` : "")
    : `<p class="hint">${t("Meet a goal to earn your first stamp.")}</p>`;
  renderBest(ctx, p);
  return p;
}
const medalName = (k) => ({ finisher: t("Finisher"), event: t("Event"), organizer: t("Organizer"), bounty: t("Bounty") })[k] ?? t("Stamp");

async function renderBest(ctx, p) {
  const box = $("pfBest"), note = $("pfBestNote");
  const strava = ctx.cfg?.strava && ctx.stravaGet()?.access_token;
  const best = {}; // key -> { s, at, id, src }
  // the history the server keeps (the owner's Garmin, a Strava import or uploaded .FIT files): its best marks first
  const hist = await ctx.api(`/api/history?address=${ctx.me}`).catch(() => null);
  for (const [key, v] of Object.entries(hist?.prs ?? {})) if (BEST_M[key] && v.s > 0) best[key] = { s: v.s, at: v.date, id: v.id, src: hist.source === "garmin" ? "garmin" : "history" };
  if (hist?.source === "garmin") { note.textContent = t("From your Garmin: races and best efforts since 2022."); draw(); return; }
  if (strava) {
    let all = detailGet();
    const scan = () => {
      for (const [id, d] of Object.entries(all)) for (const b of d.best ?? []) {
        const key = BEST.find(([n]) => n === b.n)?.[1];
        if (key && b.s > 0 && (!best[key] || b.s < best[key].s)) best[key] = { s: b.s, at: d.start, id, src: "strava" };
      }
    };
    scan(); draw();
    try {
      all = await fillDetails(ctx, await activities(ctx));
      scan();
      note.textContent = t("From the details of your last {n} runs on Strava (fetched a few per visit, kept in this browser).", { n: Object.keys(all).length });
    } catch (e) { note.textContent = e.message; }
  } else note.textContent = ctx.cfg?.strava ? t("Connect Strava to see your best 5k, 10k, half and marathon times. Without it, only proven time trials show here.") : "";
  // proven time trials: "5 km in ≤ 25:00", a ceiling the proof backs
  for (const c of p?.challenges ?? []) {
    if (c.goal?.type !== "tt" || !c.met) continue;
    const key = Object.keys(BEST_M).find((k) => Math.abs(c.goal_m - BEST_M[k]) <= BEST_M[k] * 0.02);
    if (key && !best[key]) best[key] = { s: c.goal.time_s, at: c.t_start, src: "proof", ch: c.id };
  }
  draw();
  function draw() {
    box.innerHTML = BEST.map(([, key]) => {
      const b = best[key];
      const label = { "5k": "5K", "10k": "10K", half: t("Half"), marathon: t("Marathon") }[key];
      return `<div class="best${b ? "" : " none"}"><span class="label">${label}</span><b>${b ? `${b.src === "proof" ? "≤ " : ""}${dur(b.s)}` : "–"}</b><small>${b ? (b.src === "proof" ? t("proven time trial") : b.src === "garmin" ? `<a href="https://connect.garmin.com/modern/activity/${esc(b.id)}" target="_blank" rel="noopener">Garmin · ${new Date(b.at * 1000).toLocaleDateString(locale, { day: "numeric", month: "short", year: "2-digit" })} ↗</a>` : b.src === "history" ? new Date(b.at * 1000).toLocaleDateString(locale, { day: "numeric", month: "short", year: "2-digit" }) : `<a href="https://www.strava.com/activities/${esc(b.id)}" target="_blank" rel="noopener">${new Date(b.at * 1000).toLocaleDateString(locale, { day: "numeric", month: "short", year: "2-digit" })} ↗</a>`) : ""}</small></div>`;
    }).join("");
  }
}

// ---------- recent activities ----------
const TYPE = {
  Run: ["Run", "Carrera"], TrailRun: ["Trail run", "Trail"], VirtualRun: ["Treadmill / virtual run", "Trote virtual / trotadora"], Walk: ["Walk", "Caminata"], Hike: ["Hike", "Excursión"],
  Ride: ["Ride", "Bici"], MountainBikeRide: ["Mountain bike", "Bici de montaña"], GravelRide: ["Gravel ride", "Bici gravel"], VirtualRide: ["Virtual ride", "Bici virtual"], EBikeRide: ["E-bike", "Bici eléctrica"],
  Swim: ["Swim", "Natación"], WeightTraining: ["Weights", "Pesas"], Workout: ["Workout", "Entrenamiento"], Yoga: ["Yoga", "Yoga"],
};
const typeName = (a) => { const k = a.sport_type ?? a.type; return TYPE[k]?.[lang === "es" ? 1 : 0] ?? k; };
const isRide = (a) => /Ride/.test(a.sport_type ?? a.type ?? "");

export async function renderActivities(ctx, { force = false } = {}) {
  const sec = $("activities");
  if (!sec) return;
  sec.hidden = !ctx.cfg?.strava;
  if (sec.hidden) return;
  const box = $("actList");
  if (!ctx.stravaGet()?.access_token) {
    box.innerHTML = `<div class="act-empty"><p>${t("Connect Strava and your last activities show up here: pace, heart rate, elevation, a sketch of the route, and which challenge each one counted for.")}</p><a class="btn sm strava" href="/api/strava/login">${t("Connect Strava")}</a></div>`;
    return;
  }
  if (!list) box.innerHTML = '<div class="skeleton" style="height:140px"></div>';
  let acts;
  try { acts = await activities(ctx, force); } catch (e) { box.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (!acts.length) { box.innerHTML = `<p class="hint">${t("Nothing on Strava yet. Go run, let your watch sync, then come back.")}</p>`; return; }
  const det = detailGet(), proven = ctx.provenGet(), mine = ctx.rows().filter((c) => c.runner === ctx.me && !c.error);
  box.innerHTML = acts.slice(0, 10).map((a) => {
    const ride = isRide(a), dist = Number(a.distance) || 0, mt = Number(a.moving_time) || 0;
    const pace = dist > 0 && mt > 0 ? (ride ? `${(dist / mt * 3.6).toLocaleString(locale, { maximumFractionDigits: 1 })} km/h` : paceText(mt / (dist / 1000))) : "–";
    const cad = a.average_cadence ? (ride ? `${Math.round(a.average_cadence)} rpm` : `${Math.round(a.average_cadence * 2)} spm`) : null;
    const cal = det[a.id]?.cal ?? (a.kilojoules ? Math.round(a.kilojoules / 4.184 / 0.24) : null);
    const metrics = [
      dist > 0 && [t("Distance"), `${km(dist, 2)} km`],
      mt > 0 && [t("Moving time"), dur(mt)],
      dist > 0 && [ride ? t("Speed") : t("Pace"), pace],
      a.total_elevation_gain != null && [t("Elevation"), `${Math.round(a.total_elevation_gain)} m`],
      a.average_heartrate && [t("Heart rate"), `${Math.round(a.average_heartrate)}${a.max_heartrate ? ` / ${Math.round(a.max_heartrate)}` : ""} ${t("bpm")}`],
      cad && [t("Cadence"), cad],
      cal && [t("Calories"), `${cal} kcal`],
    ].filter(Boolean);
    // which challenge it counted for: proven in this browser, or one it fits but that is not proven yet
    const counted = mine.filter((c) => (proven[c.id] ?? []).includes(String(a.id)));
    const fits = counted.length ? [] : mine.filter((c) => !c.met && !c.flags?.disputed && Date.now() / 1000 <= c.t_end && Date.now() / 1000 >= c.t_start
      && isOutdoorActivity(a, sportOf(c)) && ctx.inWindow(a, c));
    const chLine = counted.length
      ? `<span class="act-ch ok">✓ ${counted.map((c) => t("counted for your {km} km challenge", { km: km(c.goal_m) })).join(" · ")}</span>`
      : fits.length ? fits.map((c) => `<span class="act-ch"><span>${t("Fits your {km} km challenge", { km: km(c.goal_m) })}</span><button type="button" class="btn sm dark" data-prove-act="${esc(a.id)}" data-ch="${c.id}">${t("Prove →")}</button></span>`).join("")
      : `<span class="act-ch none">${t("Not part of a challenge")}</span>`;
    const when = new Date(a.start_date).toLocaleString(locale, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    // one line per activity; the details open on a tap (open already when it can still prove a challenge)
    const day = new Date(a.start_date).toLocaleString(locale, { weekday: "short", day: "numeric", month: "short" });
    const mark = counted.length ? `<i class="act-mark ok" title="${esc(t("Counted"))}">✓</i>` : fits.length ? `<i class="act-mark go">${t("Prove")}</i>` : "";
    return `<details class="act-card"${fits.length ? " open" : ""}><summary class="act-row"><span class="act-day">${esc(day)}</span><b>${esc(a.name)}</b>
        <span class="act-n">${dist > 0 ? `${km(dist, 1)} km` : esc(typeName(a))}</span><span class="act-n">${dist > 0 ? pace : ""}</span>${mark}</summary>
      <div class="act-top"><div class="act-title"><span class="label">${esc(typeName(a))} · ${esc(when)}</span></div>${a.map?.summary_polyline ? routeSvg(a.map.summary_polyline) : `<span class="route none">${t("no GPS")}</span>`}</div>
      <dl class="act-metrics">${metrics.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      <div class="act-foot">${chLine}<a class="act-link" href="https://www.strava.com/activities/${esc(a.id)}" target="_blank" rel="noopener">${t("View on Strava")} ↗</a></div>
    </details>`;
  }).join("");
  box.onclick = (e) => {
    const b = e.target.closest("button[data-prove-act]");
    if (!b) return;
    const a = acts.find((x) => String(x.id) === b.dataset.proveAct);
    if (a) ctx.prove(Number(b.dataset.ch), a, b);
  };
}
/** Forget the memoized list (after a proof or a refresh). */
export const forgetActivities = () => { list = null; };
