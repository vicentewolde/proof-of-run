// An event's place on a map: the picker in the "New event" form (search an address, or drop a pin) and the small map on
// the event page. Leaflet (bundled by Vite, loaded only when a map is shown) with OpenStreetMap tiles; address search
// and the reverse lookup of a dropped pin with Nominatim, within its usage policy: at most one request per second, a
// debounce while typing, results cached, the browser's Referer identifies the site, attribution on the map.
// Stored on the event as { lat, lon, address }.

const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIB = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
const NOMINATIM = "https://nominatim.openstreetmap.org";
const SANTIAGO = [-33.4489, -70.6693];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const round6 = (x) => Math.round(x * 1e6) / 1e6;

let leaflet = null;
/** Leaflet and its CSS, once. */
async function L() {
  if (leaflet) return leaflet;
  const [mod] = await Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css"), import("./place-map.css")]);
  return (leaflet = mod.default ?? mod);
}
const pinIcon = (Lf) => Lf.divIcon({ className: "pm-pin", html: "<span></span>", iconSize: [28, 38], iconAnchor: [14, 36] });

// ---------- Nominatim: one request per second at most, answers cached ----------
let last = 0, queue = Promise.resolve();
const cache = new Map();
function nominatim(path, lang) {
  const url = `${NOMINATIM}${path}${path.includes("?") ? "&" : "?"}format=json&accept-language=${lang === "es" ? "es" : "en"}`;
  if (cache.has(url)) return cache.get(url);
  const p = (queue = queue.then(async () => {
    const wait = last + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    const r = await fetch(url, { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error(`Nominatim ${r.status}`);
    return r.json();
  }));
  cache.set(url, p);
  p.catch(() => cache.delete(url));
  return p;
}
export const search = (q, lang) => nominatim(`/search?q=${encodeURIComponent(q)}&limit=5&addressdetails=0`, lang);
export const reverse = (lat, lon, lang) => nominatim(`/reverse?lat=${lat}&lon=${lon}&zoom=18`, lang).then((r) => r?.display_name ?? "");

const S = {
  es: { search: "Busca una dirección o un lugar", hint: "O toca el mapa para poner el pin (puedes arrastrarlo).", none: "Sin resultados.", clear: "Quitar el pin", searching: "Buscando…", pinned: "Pin puesto" },
  en: { search: "Search an address or a place", hint: "Or tap the map to drop the pin (you can drag it).", none: "No results.", clear: "Remove the pin", searching: "Searching…", pinned: "Pin dropped" },
};

/**
 * The picker in `box`: a search field with suggestions, a map, and a pin. `onChange(geo | null)` fires on every change.
 * Returns { get(), reset() }; get() is { lat, lon, address } or null.
 */
export function pickPlace(box, { lang = "es", onChange = () => {} } = {}) {
  const s = S[lang === "es" ? "es" : "en"];
  box.innerHTML = `<div class="pm-search"><input type="search" class="pm-q" placeholder="${esc(s.search)}" aria-label="${esc(s.search)}" autocomplete="off"><ul class="pm-results" hidden></ul></div>
    <div class="pm-map" role="application" aria-label="Map"></div>
    <div class="pm-foot"><span class="hint pm-addr">${esc(s.hint)}</span><button type="button" class="btn link pm-clear" hidden>${esc(s.clear)}</button></div>`;
  const q = box.querySelector(".pm-q"), list = box.querySelector(".pm-results"), addrEl = box.querySelector(".pm-addr"), clear = box.querySelector(".pm-clear");
  let geo = null, map = null, marker = null, timer = null, seq = 0;
  const set = (g) => {
    geo = g;
    addrEl.textContent = g ? g.address || `${g.lat}, ${g.lon}` : s.hint;
    clear.hidden = !g;
    onChange(g);
  };
  const ready = L().then((Lf) => {
    map = Lf.map(box.querySelector(".pm-map"), { scrollWheelZoom: false }).setView(SANTIAGO, 11);
    Lf.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIB }).addTo(map);
    const put = async (lat, lon, address) => {
      lat = round6(lat); lon = round6(lon);
      if (!marker) {
        marker = Lf.marker([lat, lon], { draggable: true, icon: pinIcon(Lf) }).addTo(map);
        marker.on("dragend", () => { const p = marker.getLatLng(); put(p.lat, p.lng); });
      } else marker.setLatLng([lat, lon]);
      set({ lat, lon, address: address ?? geo?.address ?? "" });
      if (address == null) {
        const mine = ++seq;
        addrEl.textContent = `${s.pinned} · ${s.searching}`;
        const a = await reverse(lat, lon, lang).catch(() => "");
        if (mine === seq) set({ lat, lon, address: a.slice(0, 160) });
      }
    };
    map.on("click", (e) => put(e.latlng.lat, e.latlng.lng));
    box._put = put;
    setTimeout(() => map.invalidateSize(), 50);
    return Lf;
  });
  q.addEventListener("input", () => {
    clearTimeout(timer);
    const text = q.value.trim();
    if (text.length < 3) { list.hidden = true; return; }
    timer = setTimeout(async () => {
      const mine = ++seq;
      list.hidden = false; list.innerHTML = `<li class="hint">${esc(s.searching)}</li>`;
      const res = await search(text, lang).catch(() => []);
      if (mine !== seq) return;
      list.innerHTML = res.length ? res.map((r, i) => `<li><button type="button" data-i="${i}">${esc(r.display_name)}</button></li>`).join("") : `<li class="hint">${esc(s.none)}</li>`;
      list.onclick = async (e) => {
        const b = e.target.closest("button[data-i]");
        if (!b) return;
        const r = res[Number(b.dataset.i)];
        list.hidden = true; q.value = "";
        await ready;
        map.setView([Number(r.lat), Number(r.lon)], 16);
        box._put(Number(r.lat), Number(r.lon), String(r.display_name).slice(0, 160));
      };
    }, 600);
  });
  q.addEventListener("keydown", (e) => { if (e.key === "Enter") e.preventDefault(); });
  clear.addEventListener("click", () => { if (marker) { marker.remove(); marker = null; } seq++; set(null); });
  return {
    get: () => geo,
    reset() { if (marker) { marker.remove(); marker = null; } seq++; q.value = ""; list.hidden = true; set(null); map?.setView(SANTIAGO, 11); },
    refresh() { setTimeout(() => map?.invalidateSize(), 50); },
  };
}

/** Google Maps links for a point: open it, and directions to it. */
export const mapsLinks = (g) => ({
  open: `https://www.google.com/maps/search/?api=1&query=${g.lat},${g.lon}`,
  directions: `https://www.google.com/maps/dir/?api=1&destination=${g.lat},${g.lon}`,
});

const shown = new Map(); // "lat,lon" -> the map's element, kept across redraws of the page
/** A small map with the pin, in `box` (the page redraws often: the same Leaflet map is moved back in). */
export async function showPlace(box, g) {
  if (!box || !g) return;
  const key = `${g.lat},${g.lon}`;
  const keep = shown.get(key);
  if (keep) { box.replaceChildren(keep.el); keep.map.invalidateSize(); return; }
  const el = document.createElement("div");
  el.className = "pm-map pm-small";
  box.replaceChildren(el);
  const Lf = await L();
  const map = Lf.map(el, { scrollWheelZoom: false, dragging: !matchMedia("(pointer: coarse)").matches, zoomControl: true }).setView([g.lat, g.lon], 15);
  Lf.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIB }).addTo(map);
  Lf.marker([g.lat, g.lon], { icon: pinIcon(Lf), keyboard: false }).addTo(map);
  shown.set(key, { el, map });
  setTimeout(() => map.invalidateSize(), 50);
}
