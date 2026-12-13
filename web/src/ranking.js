// The public ranking page (/r): runners ranked by km proven, with goals met and streak. ?period=week|month|all,
// ?event=<id> ranks one event's attendees (a club's run). A connected wallet sees its own row marked.
import "./style.css";
import { registerSW } from "./pwa.js";
import "./share.css";
import { getAddress, isAllowed, isConnected } from "@stellar/varial-sdk";
import { lang } from "./i18n.js";
import { fetchRanking, periodTabs, rankTable, rt } from "./ranking-view.js";
registerSW();

const P = {
  es: { kicker: "Run or Pay · testnet", title: "Ranking", sub: (p) => `Corredores por km probados · ${p}`, event: (n) => `Evento: ${n}`, all: "Ver el ranking general", foot: "Run or Pay · Build Your Bridge · solo testnet", source: "Código ↗", app: "Abrir Run or Pay", brands: "Para marcas: crear recompensa →" },
  en: { kicker: "Run or Pay · testnet", title: "Ranking", sub: (p) => `Runners by km proven · ${p}`, event: (n) => `Event: ${n}`, all: "See the overall ranking", foot: "Run or Pay · Build Your Bridge · testnet only", source: "Source ↗", app: "Open Run or Pay", brands: "For brands: create a bounty →" },
}[lang === "es" ? "es" : "en"];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const q = new URLSearchParams(location.search);
let period = ["week", "month", "all"].includes(q.get("period")) ? q.get("period") : "week";
const event = /^\d{1,9}$/.test(q.get("event") ?? "") ? q.get("event") : null;
let me = null;

async function draw() {
  $("main").innerHTML = `<section class="sh-hero"><div class="kicker">${esc(P.kicker)}</div><h1>${esc(P.title)}</h1><p class="rk-sub" id="rkSub">${esc(P.sub(rt[period]))}</p></section>
    <div class="rk-privacy"><b>🔒 ${esc(rt.note)}</b><p>${esc(rt.noteMore)}</p></div>
    <div>${periodTabs(period)}<div id="rkBody"><div class="skeleton rk-skel"></div></div></div>
    <section class="sh-cta"><div class="sh-cta-btns"><a class="btn primary" href="/">${esc(P.app)}</a>${event ? `<a class="btn dark" href="/r">${esc(P.all)}</a>` : ""}<a class="btn dark" href="/b/new">${esc(P.brands)}</a></div></section>`;
  try {
    const data = await fetchRanking({ period, event, address: me, limit: 100 });
    if (data.event) $("rkSub").innerHTML = `${esc(P.event(data.event.name ?? `#${data.event.id}`))} · ${esc(rt[period])}`;
    $("rkBody").innerHTML = `<p class="hint" style="margin-bottom:10px">${esc(rt.totals(data.totals.runners, (data.totals.km_m / 1000).toLocaleString(lang === "es" ? "es-CL" : "en", { maximumFractionDigits: 1 })))}</p>${rankTable(data)}`;
  } catch (e) { $("rkBody").innerHTML = `<div class="errbox">${esc(rt.error)} ${esc(e.message)}</div>`; }
}

document.documentElement.lang = lang;
for (const el of document.querySelectorAll("[data-t]")) if (P[el.dataset.t]) el.textContent = P[el.dataset.t];
const lb = $("langBtn");
if (lb) { const u = new URLSearchParams(location.search); u.set("lang", lang === "es" ? "en" : "es"); lb.href = `?${u}`; lb.textContent = lang === "es" ? "EN" : "ES"; }
$("main").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-period]");
  if (!b || b.dataset.period === period) return;
  period = b.dataset.period;
  const u = new URLSearchParams(location.search); u.set("period", period); history.replaceState(null, "", `?${u}`);
  draw();
});
try {
  if ((await isConnected()).isConnected && (await isAllowed()).isAllowed) { const a = await getAddress(); if (!a.error && a.address) me = a.address; }
} catch { /* no wallet: nobody is marked */ }
draw();
