// Connecting Strava from any page: every "Connect Strava" link (/api/strava/login) gets a one-time hand-off id, and the
// token comes back through the server (/api/strava/handoff) instead of only through this browser's storage. That is
// what makes it work from the iPhone's home-screen app, which opens Strava in a separate browser sheet (its storage is
// not the app's), and from either address of the server (the callback lives on PUBLIC_URL).
const PENDING = "rop-strava-h";
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const get = () => { try { return JSON.parse(localStorage.getItem(PENDING) ?? "null"); } catch { return null; } };
const set = (v) => { try { v ? localStorage.setItem(PENDING, JSON.stringify(v)) : localStorage.removeItem(PENDING); } catch { /* private */ } };

/** Rewrites the Strava links at click time; `onToken(payload)` gets { access_token, … } or { error } when it is back. */
export function stravaLinks(onToken) {
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.('a[href^="/api/strava/login"]');
    if (!a) return;
    const h = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    set({ h, until: Date.now() + 10 * 60_000 });
    const u = new URL(a.getAttribute("href"), location.origin);
    u.searchParams.set("h", h); u.searchParams.set("o", location.origin);
    if (standalone()) u.searchParams.set("app", "1");
    e.preventDefault();
    location.href = u.pathname + u.search;
    if (standalone()) watch(onToken);
  });
  // back on the page with ?strava=<id> (a normal browser tab), or an app reopened while a hand-off waits
  const q = new URLSearchParams(location.search).get("strava");
  if (q) { history.replaceState(null, "", location.pathname + location.search.replace(/[?&]strava=[a-z0-9]+/, "").replace(/^&/, "?") + location.hash); claim(q, onToken); }
  else if (get()) watch(onToken);
}

let timer = null;
/** The home-screen app stays open behind Strava's sheet: ask the server every 2 s until the token is there (10 min). */
function watch(onToken) {
  if (timer) return;
  const tick = async () => {
    const p = get();
    if (!p || p.until < Date.now()) { set(null); clearInterval(timer); timer = null; return; }
    if (await claim(p.h, onToken)) { clearInterval(timer); timer = null; }
  };
  timer = setInterval(tick, 2000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
}
async function claim(h, onToken) {
  try {
    const r = await fetch(`/api/strava/handoff?h=${h}`, { cache: "no-store" });
    if (r.status !== 200) return false;
    set(null);
    onToken(await r.json());
    return true;
  } catch { return false; }
}
