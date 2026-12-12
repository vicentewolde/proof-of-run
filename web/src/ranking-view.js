// The public ranking, drawn on the landing board ("Ranking" tab, top 10) and on the full page /r (ranking.js).
// Data: GET /api/ranking?period=week|month|all[&event=<id>]. Addresses arrive shortened from the server.
import "./ranking.css";
import { lang, locale } from "./i18n.js";

const T = {
  es: {
    week: "Semana", month: "Mes", all: "Todo", runner: "Corredor", km: "Km", met: "Metas", streak: "Racha", runs: "runs",
    empty: "Todavía nadie probó km en este período.", error: "No se pudo cargar el ranking.",
    note: "Todo es público en Stellar; la ruta no.", noteMore: "Cada km viene de una prueba de conocimiento cero verificada en Stellar. Solo se muestran direcciones cortas.",
    full: "Ranking completo ↗", you: "tú", brands: "Para marcas: crear recompensa →",
    totals: (r, k) => `${r} corredor${r === 1 ? "" : "es"} · ${k} km probados`,
  },
  en: {
    week: "Week", month: "Month", all: "All time", runner: "Runner", km: "Km", met: "Goals", streak: "Streak", runs: "runs",
    empty: "Nobody has proven km in this period yet.", error: "Could not load the ranking.",
    note: "Everything is public on Stellar; the route is not.", noteMore: "Every km comes from a zero-knowledge proof verified on Stellar. Only short addresses are shown.",
    full: "Full ranking ↗", you: "you", brands: "For brands: create a bounty →",
    totals: (r, k) => `${r} runner${r === 1 ? "" : "s"} · ${k} km proven`,
  },
};
export const rt = T[lang] ?? T.en;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const km = (m) => (m / 1000).toLocaleString(locale, { maximumFractionDigits: 1 });

export async function fetchRanking({ period = "week", event = null, address = null, limit = 50 } = {}) {
  const q = new URLSearchParams({ period, limit: String(limit) });
  if (event) q.set("event", event);
  if (address) q.set("address", address);
  const r = await fetch(`/api/ranking?${q}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

/** The period switch: Week · Month · All time. */
export const periodTabs = (period) => `<div class="rk-tabs" role="tablist">${["week", "month", "all"]
  .map((p) => `<button type="button" role="tab" data-period="${p}" aria-selected="${p === period}" class="${p === period ? "on" : ""}">${esc(rt[p])}</button>`).join("")}</div>`;

/** The table: place, runner, km, goals met, streak. */
export function rankTable(data) {
  if (!data.rows.length) return `<p class="hint rk-empty">${esc(rt.empty)}</p>`;
  const max = Math.max(...data.rows.map((r) => r.km_m), 1);
  return `<ol class="rk-list">${data.rows.map((r) => `<li class="rk-row${r.rank <= 3 ? ` is-top is-${r.rank}` : ""}${r.me ? " is-me" : ""}">
      <span class="rk-place">${r.rank}</span>
      <span class="rk-who"><span class="rk-name"><b class="mono">${esc(r.runner)}</b>${r.me ? `<span class="rk-you">${esc(rt.you)}</span>` : ""}</span><i class="rk-bar" style="width:${Math.max(2, (100 * r.km_m) / max)}%"></i></span>
      <span class="rk-km"><b>${km(r.km_m)}</b><small>km</small></span>
      <span class="rk-met" title="${esc(rt.met)}">${r.met}<small>${esc(rt.met)}</small></span>
      <span class="rk-streak" title="${esc(rt.streak)}">${r.streak ? `🔥${r.streak}` : "–"}<small>${esc(rt.streak)}</small></span>
    </li>`).join("")}</ol>`;
}

/** The landing board's "Ranking" tab: top 10 of the week (switchable), the privacy note and links. */
export function setupBoardRanking({ recentEl, rankEl }) {
  const tabs = document.querySelectorAll("[data-board]");
  let period = "week", loaded = false;
  async function draw() {
    rankEl.innerHTML = `${periodTabs(period)}<div class="rk-body"><div class="skeleton rk-skel"></div></div>`;
    try {
      const data = await fetchRanking({ period, limit: 10 });
      rankEl.querySelector(".rk-body").innerHTML = `${rankTable(data)}
        <div class="rk-foot"><p class="rk-note">🔒 ${esc(rt.note)}</p><span class="row"><a class="btn sm dark" href="/r">${esc(rt.full)}</a></span></div>`;
    } catch { rankEl.querySelector(".rk-body").innerHTML = `<p class="hint">${esc(rt.error)}</p>`; }
  }
  rankEl.addEventListener("click", (e) => { const b = e.target.closest("button[data-period]"); if (b && b.dataset.period !== period) { period = b.dataset.period; draw(); } });
  tabs.forEach((b) => b.addEventListener("click", () => {
    const on = b.dataset.board;
    tabs.forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-selected", String(x === b)); });
    recentEl.hidden = on !== "recent";
    rankEl.hidden = on !== "ranking";
    if (on === "ranking" && !loaded) { loaded = true; draw(); }
  }));
}
