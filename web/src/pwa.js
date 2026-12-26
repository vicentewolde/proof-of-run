// The installable app (PWA): service worker registration, the "Install app" button, and sharing a link with the
// phone's share sheet (Web Share API) or, where there is none, copying it. Every page entry calls registerSW().
// No i18n import here, so the small public pages (share, passport…) only load this file: callers pass their t().

/** Register /sw.js (web/public/sw.js) once the page has loaded. Skipped in `vite dev`, where files are not hashed. */
export function registerSW() {
  reloadOnStaleChunk();
  if (!("serviceWorker" in navigator) || import.meta.env?.DEV) return;
  const go = () => navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => { /* http or private mode: the site still works */ });
  if (document.readyState === "complete") go(); else addEventListener("load", go, { once: true });
}

/**
 * A page opened before a deploy (the iPhone keeps the home-screen app suspended for days) still asks for the old build's
 * lazy files: the wallet, the map, the Stellar SDK. When one of them fails to load, reload once to get the new build,
 * at most once a minute so a real network failure cannot loop.
 */
const STALE = /Importing a module script failed|Failed to fetch dynamically imported module|error loading dynamically imported module|Unable to preload CSS/i;
function reloadOnStaleChunk() {
  const once = (e) => {
    let last = 0;
    try { last = +sessionStorage.getItem("rop-chunk-reload") || 0; } catch { /* private mode */ }
    if (Date.now() - last < 60_000) return;
    try { sessionStorage.setItem("rop-chunk-reload", String(Date.now())); } catch { /* fine */ }
    e?.preventDefault?.();
    location.reload();
  };
  addEventListener("vite:preloadError", once);
  addEventListener("unhandledrejection", (e) => { if (STALE.test(String(e.reason?.message ?? e.reason ?? ""))) once(e); });
}

/** Already running as the installed app (Android/desktop standalone window, or the iOS home-screen app)? */
export const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/**
 * The "Install app" button: Chrome/Edge/Android get the browser's install prompt (beforeinstallprompt); iOS Safari,
 * which has no prompt, gets a short "Share → Add to Home Screen" hint. Hidden once installed.
 * `toast(text, kind, ms)` shows the iOS hint; `t` is i18n.js t().
 */
export function setupInstall(btn, toast, t) {
  if (!btn || installed()) return;
  let deferred = null;
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; btn.hidden = false; });
  addEventListener("appinstalled", () => { deferred = null; btn.hidden = true; toast(t("Proof of Run is on your home screen."), "ok", 3000); });
  if (isIos()) btn.hidden = false; // Safari never fires beforeinstallprompt
  btn.addEventListener("click", async () => {
    if (deferred) {
      deferred.prompt();
      const { outcome } = await deferred.userChoice.catch(() => ({}));
      deferred = null;
      if (outcome === "accepted") btn.hidden = true;
      return;
    }
    toast(t("To install it on iPhone: tap Share (the square with the arrow) → Add to Home Screen."), "", 9000);
  });
}

/** Share a link with the phone's share sheet; without one (most desktops), copy it. Returns "shared", "copied" or "". */
export async function shareLink(url, title = document.title, text = "") {
  if (navigator.share && (!navigator.canShare || navigator.canShare({ url }))) {
    try { await navigator.share({ title, text: text || undefined, url }); return "shared"; }
    catch (e) { if (e?.name === "AbortError") return ""; /* not allowed here: copy instead */ }
  }
  try { await navigator.clipboard.writeText(url); return "copied"; } catch { /* fall back below */ }
  const ta = document.createElement("textarea");
  ta.value = url; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
  document.body.append(ta); ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error(url);
  return "copied";
}

/** "Share" where the phone has a share sheet, "Copy" elsewhere: the label for a share-or-copy button. */
export const shareLabel = (t) => (navigator.share ? t("Share") : t("Copy"));
