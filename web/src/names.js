// Names for addresses, shared by every page (server/names.mjs has the API and the rules).
//
//   nameOf(address)          → Promise<string | null>   "vicente", "vicente*agentpey.com", or null. Cached per page;
//                              calls made in the same tick go out as one GET /api/names?addresses=… request.
//   resolve(q)               → Promise<{ address, name, source }>  a Proof of Run name, name*domain (SEP-2) or a G…;
//                              throws when nobody has that name.
//   claim(address, name, signFn) → Promise<{ address, name, federation }>  asks the server for a challenge, signs it
//                              with signFn(xdr) → signed xdr (pass W.sign from wallet.js: Varial or passkey) and
//                              claims the name. Throws with the server's message (taken, invalid, expired…).
//   who(address, { link })   → HTML: the name (or the short address), the full address on hover, optionally a link.
//   fillNames(root)          → fills every [data-addr] element under root with the address's name, once known.
//   short(address)           → "GDVX…NJZ6"
//   NAME_RULE                → the client-side check: a–z 0–9 . _ -, 3–20 characters

export const NAME_RULE = /^[a-z0-9](?:[a-z0-9._-]{1,18})[a-z0-9]$/;
const cache = new Map(); // address -> Promise<string | null>
let queue = null; // addresses waiting for the next batch

export const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const isG = (a) => typeof a === "string" && /^G[A-Z2-7]{55}$/.test(a);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

async function flush() {
  const batch = queue;
  queue = null;
  const list = [...batch.keys()];
  let got = {};
  for (let i = 0; i < list.length; i += 60) {
    try {
      const r = await fetch(`/api/names?addresses=${list.slice(i, i + 60).join(",")}`);
      if (r.ok) Object.assign(got, await r.json());
    } catch { /* offline: no names, short addresses */ }
  }
  for (const [a, done] of batch) done(got[a]?.name ?? null);
}

export function nameOf(address) {
  if (!isG(address)) return Promise.resolve(null);
  if (cache.has(address)) return cache.get(address);
  const p = new Promise((done) => {
    if (!queue) { queue = new Map(); setTimeout(flush, 0); }
    queue.set(address, done);
  });
  cache.set(address, p);
  return p;
}

/** Forget a cached name (after claiming one). */
export function forget(address) { cache.delete(address); }

export async function resolve(q) {
  const r = await fetch(`/api/names/resolve?q=${encodeURIComponent(String(q).trim())}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

export async function claim(address, name, signFn) {
  const c = await fetch(`/api/names/challenge?address=${encodeURIComponent(address)}`);
  const cj = await c.json().catch(() => ({}));
  if (!c.ok) throw new Error(cj.error ?? `HTTP ${c.status}`);
  const xdr = await signFn(cj.xdr);
  const r = await fetch("/api/names", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address, name, xdr }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  cache.set(address, Promise.resolve(j.name));
  return j;
}

/**
 * An address for display: <a|span data-addr> with the short address now and the name once fillNames() runs.
 * `link`: a URL (default: none). The full address is in the title (hover) and in data-addr (copy).
 */
export function who(address, { link = null, cls = "mono", external = false } = {}) {
  if (!address) return "";
  const attrs = `class="${esc(cls)} addr" data-addr="${esc(address)}" title="${esc(address)}"`;
  return link
    ? `<a ${attrs} href="${esc(link)}"${external ? ' target="_blank" rel="noopener"' : ""}>${esc(short(address))}</a>`
    : `<span ${attrs}>${esc(short(address))}</span>`;
}

/** Replace the short address with the name in every [data-addr] under `root` (call after each innerHTML). */
export function fillNames(root = document) {
  for (const el of root.querySelectorAll("[data-addr]")) {
    const a = el.dataset.addr;
    nameOf(a).then((n) => {
      if (!n || el.dataset.named === n) return;
      el.dataset.named = n;
      el.textContent = n;
      el.classList.add("has-name");
      el.title = `${n} · ${a}`;
    });
  }
}
