// "Importar mi historial de Strava": pages through every past activity in the browser (Strava → this device, with the
// token kept in localStorage "rop-strava") and keeps only a summary per activity: date, sport, distance, moving time,
// elevation, whether Strava marks it a race, and best efforts (5K, 10K, half, marathon) for some runs. Never a GPS
// point or a polyline. The server stores it (POST /api/history, server/history.mjs).
//
// Strava allows 100 requests per 15 minutes (and 1,000 a day) per app. The list gives 200 activities a request, so
// even 5,000 activities are 25 requests. Requests are counted here (localStorage "rop-strava-rate", a sliding 15-minute
// window, ≤ 85 kept for us); when the budget runs out the import waits, and its progress is saved
// ("rop-strava-import") so a closed tab resumes where it stopped. Best efforts need one request per activity: the ones
// profile.js already cached are reused, and up to DETAILS more are fetched for runs Strava marks as races.
//
//   importHistory({ onProgress, signal }) → { activities: [[id, start, sport, m, s, elev, race, best?]], athlete }

const STRAVA_KEY = "rop-strava", RATE = "rop-strava-rate", PROGRESS = "rop-strava-import", DETAIL = "rop-strava-detail";
const WINDOW = 15 * 60_000, BUDGET = 85, DETAILS = 40, PER_PAGE = 200;
const ls = {
  get: (k, d = null) => { try { return JSON.parse(localStorage.getItem(k) ?? "null") ?? d; } catch { return d; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or private */ } },
};

export const stravaConnected = () => Boolean(ls.get(STRAVA_KEY)?.access_token);
export const savedProgress = () => ls.get(PROGRESS);
export const forgetProgress = () => ls.set(PROGRESS, null);

/** Requests made in the last 15 minutes, and when the oldest leaves the window. */
function budget() {
  const now = Date.now();
  const list = ls.get(RATE, []).filter((t) => now - t < WINDOW);
  ls.set(RATE, list);
  return { used: list.length, freeAt: list.length ? list[0] + WINDOW : now };
}
const spend = () => { const list = ls.get(RATE, []); list.push(Date.now()); ls.set(RATE, list); };

async function token() {
  let s = ls.get(STRAVA_KEY);
  if (!s?.access_token) throw Object.assign(new Error("strava-not-connected"), { code: "not-connected" });
  if (s.expires_at * 1000 < Date.now() + 60_000) {
    const r = await fetch("/api/strava/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: s.refresh_token }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
    s = { ...s, ...j, athlete: s.athlete };
    ls.set(STRAVA_KEY, s);
  }
  return s;
}

const sleep = (ms, signal) => new Promise((ok, bad) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); bad(new DOMException("aborted", "AbortError")); }, { once: true });
});

async function strava(path, { signal, onWait }) {
  for (;;) {
    const b = budget();
    if (b.used < BUDGET) break;
    onWait?.(b.freeAt);
    await sleep(Math.max(1000, b.freeAt - Date.now() + 1000), signal);
  }
  const s = await token();
  spend();
  const r = await fetch(`https://www.strava.com/api/v3${path}`, { headers: { Authorization: `Bearer ${s.access_token}` }, signal });
  // Strava's own count, when the browser may read it: "used15,usedDay"
  const usage = r.headers.get("x-ratelimit-usage") ?? r.headers.get("x-readratelimit-usage");
  if (usage) {
    const used = Number(usage.split(",")[0]);
    if (used > budget().used) { const now = Date.now(); ls.set(RATE, Array.from({ length: Math.min(used, 100) }, () => now)); }
  }
  if (r.status === 401) { ls.set(STRAVA_KEY, null); throw Object.assign(new Error("strava-expired"), { code: "expired" }); }
  if (r.status === 429) {
    const now = Date.now();
    ls.set(RATE, Array.from({ length: 100 }, () => now)); // wait a full window
    return strava(path, { signal, onWait });
  }
  if (!r.ok) throw new Error(`Strava ${r.status}`);
  return r.json();
}

const RUNS = new Set(["Run", "TrailRun", "VirtualRun"]);

/** The whole history; resumable. onProgress({ phase: "list"|"details"|"wait", page, count, details, of, until }). */
export async function importHistory({ onProgress = () => {}, signal } = {}) {
  const me = (await token()).athlete ?? null;
  let p = ls.get(PROGRESS);
  if (!p || p.athleteId !== (me?.id ?? null) || Date.now() - p.at > 3 * 86400_000) p = { athleteId: me?.id ?? null, page: 1, acts: [], listed: false, detailed: [], at: Date.now() };
  const save = () => { p.at = Date.now(); ls.set(PROGRESS, p); };
  const onWait = (until) => onProgress({ phase: "wait", until, count: p.acts.length });

  while (!p.listed) {
    onProgress({ phase: "list", page: p.page, count: p.acts.length });
    const page = await strava(`/athlete/activities?per_page=${PER_PAGE}&page=${p.page}`, { signal, onWait });
    if (!Array.isArray(page) || !page.length) { p.listed = true; save(); break; }
    for (const a of page) {
      const sport = a.sport_type ?? a.type ?? "Other";
      p.acts.push([a.id, Math.floor(Date.parse(a.start_date) / 1000), sport, Math.round(a.distance ?? 0), Math.round(a.moving_time ?? 0), Math.round(a.total_elevation_gain ?? 0), RUNS.has(sport) && a.workout_type === 1 ? 1 : 0]);
    }
    p.page++;
    if (page.length < PER_PAGE) p.listed = true;
    save();
  }

  // best efforts: the details profile.js already cached, plus a few races
  const cache = ls.get(DETAIL, {});
  const bestOf = (d) => Object.fromEntries((d.best ?? []).map((b) => [b.n, b.s]));
  const want = p.acts.filter((a) => RUNS.has(a[2]) && a[6] && !cache[a[0]] && !p.detailed.includes(a[0])).sort((a, b) => b[1] - a[1]).slice(0, Math.max(0, DETAILS - p.detailed.length));
  let n = 0;
  for (const a of want) {
    onProgress({ phase: "details", details: ++n, of: want.length, count: p.acts.length });
    try {
      const d = await strava(`/activities/${a[0]}`, { signal, onWait });
      cache[a[0]] = { start: a[1], best: (d.best_efforts ?? []).filter((b) => ["5K", "10K", "Half-Marathon", "Marathon"].includes(b.name)).map((b) => ({ n: b.name, s: b.moving_time ?? b.elapsed_time })), cal: Number(d.calories) || null };
      p.detailed.push(a[0]);
      save();
    } catch (e) { if (e.name === "AbortError" || e.code) throw e; }
  }
  ls.set(DETAIL, cache);
  const activities = p.acts.map((a) => (cache[a[0]]?.best?.length && RUNS.has(a[2]) ? [...a.slice(0, 7), bestOf(cache[a[0]])] : a));
  return { activities, athlete: me?.name ?? null };
}
