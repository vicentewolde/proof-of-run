// The medal drawing without its stylesheet, so the server can draw it too (link previews, server/og.mjs).
// The collectible of an event: a round, glossy medal in the organizer's color with their icon, the event's name around
// the rim, and the date, distance and edition ("#3 of 40") on it. Drawn as inline SVG for the event page, the New event
// form (live preview), the passport's Collection and the club. Colors and icons match server/events.mjs.

export const COLORS = {
  volt: ["#39ff14", "#0f7a00"], sunset: ["#ff8a3d", "#c2185b"], ocean: ["#2ec5ff", "#1a3fd1"], violet: ["#a970ff", "#4b1fb8"],
  magenta: ["#ff4fa3", "#8a1bd1"], gold: ["#ffd54a", "#d9730d"], mint: ["#3dffc8", "#0a8f8a"], ember: ["#ff5a4f", "#8f1111"],
};
// 24×24 stroke icons
const ICONS = {
  shoe: "M2 19h20 M3 19v-3c0-2 1.5-3 3.5-3.2L9 12l2.2-4.5L14 8.5l-1 3.2 4 1.3c3 1 5 2 5 4.5V19 M13 11.7l-1.6 1.8 M15.5 12.5l-1.4 1.6",
  flag: "M5 21V4 M5 4h11l-2 4 2 4H5",
  mountain: "M2 20l7-12 4 6 3-4 6 10z M9 8l2 3",
  sun: "M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10 M12 1v3 M12 20v3 M1 12h3 M20 12h3 M4.2 4.2l2.1 2.1 M17.7 17.7l2.1 2.1 M4.2 19.8l2.1-2.1 M17.7 6.3l2.1-2.1",
  moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
  bolt: "M13 2L4 14h7l-1 8 9-12h-7z",
  heart: "M12 20s-8-4.5-8-10.5A4.5 4.5 0 0 1 12 6a4.5 4.5 0 0 1 8 3.5C20 15.5 12 20 12 20z",
  star: "M12 2l3 6.5 7 .8-5.2 4.8 1.5 7L12 17.6 5.7 21l1.5-7L2 9.3l7-.8z",
  wave: "M2 9c3-3 5 3 8 0s5 3 8 0 4 0 4 0 M2 15c3-3 5 3 8 0s5 3 8 0 4 0 4 0",
  tree: "M12 2l6 8h-3l4 6H5l4-6H6z M12 16v6",
  city: "M3 21V9l5-3v15 M8 21V4l7 3v14 M15 21V11l6 2v8 M2 21h20",
  trophy: "M7 4h10v5a5 5 0 0 1-10 0z M7 6H4c0 3 1.5 4.5 3.5 4.5 M17 6h3c0 3-1.5 4.5-3.5 4.5 M12 14v4 M8 21h8 M9 18h6",
};
export const ICON_NAMES = Object.keys(ICONS);
export const COLOR_NAMES = Object.keys(COLORS);
const KIND_MEDAL = { race: ["volt", "flag"], marathon: ["gold", "trophy"], trail: ["mint", "mountain"], social: ["sunset", "sun"], club: ["violet", "bolt"] };
export const medalFor = (ev) => ev?.medal ?? { color: KIND_MEDAL[ev?.kind]?.[0] ?? "volt", icon: KIND_MEDAL[ev?.kind]?.[1] ?? "shoe" };

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
let n = 0;
/** The small icon alone (pickers). */
export const iconSvg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[name] ?? ICONS.shoe}"/></svg>`;

/**
 * One medal. `o`: { medal: {color, icon}, name, top?: rim text (defaults to the name), bottom?: lower rim text
 * ("DEC 20 2026 · 10 KM"), edition?, total?, locked?: grey, not collected yet }.
 */
export function medalSvg(o) {
  const id = `md${++n}`, [c1, c2] = COLORS[o.medal?.color] ?? COLORS.volt;
  const top = String(o.top ?? o.name ?? "").toUpperCase().slice(0, 34), bottom = String(o.bottom ?? "").toUpperCase().slice(0, 30);
  const ed = o.edition ? `#${o.edition}${o.total ? ` / ${o.total}` : ""}` : "";
  return `<svg class="medal${o.locked ? " locked" : ""}" viewBox="0 0 200 200" role="img" aria-label="${esc(`${o.name ?? ""}${ed ? ` ${ed}` : ""}`)}">
    <defs>
      <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
      <radialGradient id="${id}s" cx=".32" cy=".26" r=".75"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".35" stop-color="#fff" stop-opacity=".08"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
      <path id="${id}t" d="M 30 100 A 70 70 0 0 1 170 100"/>
      <path id="${id}b" d="M 34 104 A 66 66 0 0 0 166 104"/>
    </defs>
    <circle cx="100" cy="100" r="96" fill="url(#${id}g)"/>
    <circle cx="100" cy="100" r="96" fill="url(#${id}s)"/>
    <circle cx="100" cy="100" r="56" fill="#070b14" opacity=".88"/>
    <circle cx="100" cy="100" r="56" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1.5"/>
    <circle cx="100" cy="100" r="86" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="1" stroke-dasharray="2 4"/>
    <g transform="translate(70 66) scale(2.5)" fill="none" stroke="${c1}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[o.medal?.icon] ?? ICONS.shoe}"/></g>
    ${ed ? `<text x="100" y="140" text-anchor="middle" class="md-ed" fill="#fff">${esc(ed)}</text>` : ""}
    <text class="md-rim" fill="#071008"><textPath href="#${id}t" startOffset="50%" text-anchor="middle">${esc(top)}</textPath></text>
    ${bottom ? `<text class="md-rim sm" fill="#071008"><textPath href="#${id}b" startOffset="50%" text-anchor="middle" dominant-baseline="hanging">${esc(bottom)}</textPath></text>` : ""}
    <ellipse cx="72" cy="46" rx="34" ry="14" fill="#fff" opacity=".18" transform="rotate(-28 72 46)"/>
  </svg>`;
}

/** "DEC 20 · 10 KM" for the lower rim. */
export function medalFoot({ date, distance_m, locale = "en" }) {
  const d = date ? new Date(date * 1000).toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" }).replace(/\./g, "").replace(/ de /g, " ") : "";
  const km = distance_m ? `${(distance_m / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })} KM` : "";
  return [d, km].filter(Boolean).join(" · ");
}
