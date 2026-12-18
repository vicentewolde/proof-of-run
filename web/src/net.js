// Calls to the Proof of Run server, with one retry when the proxy in front of it answers 502/503/504 (the server is
// restarting, or a slow answer timed out) or the network drops for a moment. Only GETs are retried: a POST may have
// gone through (a proof, a signed transaction), so it is never sent twice. The error a caller gets says what happened
// in plain words instead of "HTTP 502". No i18n import, so the small pages can use it too.

const RETRY = new Set([502, 503, 504]);
const es = () => (document.documentElement.lang || navigator.language || "").toLowerCase().startsWith("es");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The message for a gateway error or a dropped connection, in the page's language. */
export function busyText(status) {
  return es()
    ? `El servidor de Proof of Run no respondió a tiempo${status ? ` (HTTP ${status})` : ""}. Puede estar reiniciándose: prueba de nuevo en unos segundos.`
    : `The Proof of Run server did not answer in time${status ? ` (HTTP ${status})` : ""}. It may be restarting: try again in a few seconds.`;
}

/**
 * fetch(path) → parsed JSON, or throws Error(message) with `.status`. `body` makes it a JSON POST.
 * A GET that fails with 502/503/504 or a network error is tried once more after `retryMs`.
 */
export async function apiJson(path, body, { retryMs = 1500, headers = {} } = {}) {
  const get = !body;
  for (let attempt = 0; ; attempt++) {
    let r;
    try {
      r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) } : { headers });
    } catch (e) {
      if (get && attempt === 0) { await wait(retryMs); continue; }
      throw Object.assign(new Error(busyText(0)), { status: 0, cause: e });
    }
    if (RETRY.has(r.status) && get && attempt === 0) { await wait(retryMs); continue; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      // the server's own errors come as JSON { error }; a proxy's 502/504 page has none
      const msg = j.error ?? (RETRY.has(r.status) ? busyText(r.status) : `HTTP ${r.status}`);
      throw Object.assign(new Error(msg), { status: r.status });
    }
    return j;
  }
}
