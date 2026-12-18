// Proof of Run service worker: makes the app installable and keeps a shell that opens offline.
//
//   /api/*, /.well-known/*, POSTs, other origins (Horizon, Soroban RPC, Varial, Strava, fonts)  → network only, never cached
//   /assets/*  (Vite's hashed files)                                                               → cache first
//   pages (/, /c/<id>, /p/<G…>, /e/<id>, /d/<id>, /b/<id>, /r, /empresas)                           → stale-while-revalidate,
//                                                                                                    offline.html when nothing is cached
//   /zk/run.zkey (registry v1), /zk/<key>/run.zkey?v=<sha> (v2)                                    → the copy main.js keeps in
//                                                                                                    "run-or-pay-zk-v1" / "-v2" (never stored twice)
//   /zk/* (wasm, snarkjs, vkey)                                                                    → network first, cached copy offline
//   manifest, icons, offline page                                                                  → stale-while-revalidate
//
// Bump VERSION when this file's rules change: activate deletes every older "rop-*" cache (never the proving key's).
const VERSION = "v3";
const SHELL = `rop-shell-${VERSION}`; // offline page, manifest, icons, the app's pages
const ASSETS = `rop-assets-${VERSION}`; // hashed /assets/* files
const ZK = "run-or-pay-zk-v1"; // shared with web/src/main.js loadZkey(): v1's 80 MB proving key lives only here
const ZK2 = "run-or-pay-zk-v2"; // the same for the v2 keys (45 MB), stored under their ?v=<sha> URL
const OFFLINE = "/offline.html";
const PRECACHE = [OFFLINE, "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/maskable-512.png", "/icons/icon.svg"];
const MAX_PAGES = 40, MAX_ASSETS = 120; // pages are per challenge / passport / event, so keep the cache bounded

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const shell = await caches.open(SHELL);
    await shell.addAll(PRECACHE);
    // the home page and the hashed files it loads, so the app's shell opens offline after the first visit
    try {
      const res = await fetch("/", { cache: "no-cache" });
      if (res.ok) {
        const html = await res.clone().text();
        await shell.put("/", res);
        const urls = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))];
        const assets = await caches.open(ASSETS);
        await Promise.all(urls.map((u) => assets.add(u).catch(() => {})));
      }
    } catch { /* offline install: the shell fills in on the next visit */ }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keep = new Set([SHELL, ASSETS, ZK, ZK2]);
    for (const k of await caches.keys()) if (k.startsWith("rop-") && !keep.has(k)) await caches.delete(k);
    if (self.registration.navigationPreload) await self.registration.navigationPreload.enable().catch(() => {});
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || req.headers.has("range")) return; // POSTs (proofs, signed transactions) go straight out
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // wallet, Horizon, Soroban RPC, Strava, fonts: the browser's own rules
  const p = url.pathname;
  if (p.startsWith("/api/") || p === "/api" || p.startsWith("/.well-known/") || p === "/sw.js") return; // network only
  if (p === "/zk/run.zkey") return e.respondWith(zkey(req, ZK, "/zk/run.zkey"));
  if (/^\/zk\/[a-z0-9]+\/run\.zkey$/.test(p)) return e.respondWith(zkey(req, ZK2, url.pathname + url.search));
  if (p.startsWith("/zk/")) return e.respondWith(networkFirst(req, /^\/zk\/[a-z0-9]+\//.test(p) ? ZK2 : ZK));
  if (p.startsWith("/assets/")) return e.respondWith(cacheFirst(req));
  if (req.mode === "navigate" || (req.headers.get("accept") ?? "").includes("text/html")) return e.respondWith(page(e));
  e.respondWith(staleWhileRevalidate(req, SHELL, e));
});

/** A proving key: main.js stores it in its ZK cache after the first download; serve that copy, never store a second. */
async function zkey(req, name, key) {
  const hit = await caches.open(name).then((c) => c.match(key)).catch(() => null);
  return hit ?? fetch(req);
}

async function cacheFirst(req) {
  const cache = await caches.open(ASSETS);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  // a hash from an older build falls through to the server's index.html: never keep that under an asset's name
  if (res.ok && !(res.headers.get("content-type") ?? "").includes("text/html")) { await cache.put(req, res.clone()); trim(ASSETS, MAX_ASSETS); }
  return res;
}

async function networkFirst(req, name) {
  const cache = await caches.open(name);
  try {
    const res = await fetch(req);
    if (res.ok) await cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req);
    if (hit) return hit;
    throw err;
  }
}

async function staleWhileRevalidate(req, name, e) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  const fresh = fetch(req).then(async (res) => { if (res.ok && res.type === "basic") await cache.put(req, res.clone()); return res; });
  if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
  return fresh;
}

/** Pages: the network (cached for next time), the cached copy when the network is slow or down, else offline.html. */
async function page(e) {
  const req = e.request, cache = await caches.open(SHELL);
  const hit = await cache.match(req);
  const fresh = (async () => {
    const res = (await e.preloadResponse.catch(() => null)) ?? (await fetch(req));
    // only real pages: not redirects (Strava sign-in) and not "this challenge does not exist" 404s
    if (res.ok && res.type === "basic" && !res.redirected && (res.headers.get("content-type") ?? "").includes("text/html")) {
      await cache.put(req, res.clone());
      trim(SHELL, MAX_PAGES + PRECACHE.length);
    }
    return res;
  })();
  if (hit) {
    // the network first, so a new version shows on the next open; the cached copy if it is slow (3 s) or offline
    e.waitUntil(fresh.catch(() => {}));
    return Promise.race([fresh.catch(() => hit), new Promise((r) => setTimeout(() => r(hit), 3000))]);
  }
  try { return await fresh; } catch { return (await cache.match(OFFLINE)) ?? new Response("Sin conexión", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }); }
}

/** Drop the oldest entries past `max` (Cache Storage keeps insertion order); precached files are re-added first. */
async function trim(name, max) {
  const cache = await caches.open(name), keys = await cache.keys();
  const keepers = new Set(PRECACHE.concat("/").map((u) => new URL(u, self.location.origin).href));
  const drop = keys.filter((k) => !keepers.has(k.url)).slice(0, Math.max(0, keys.length - max));
  await Promise.all(drop.map((k) => cache.delete(k)));
}
