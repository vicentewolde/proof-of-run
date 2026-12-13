// Brand bounties in the app: the card of a bounty challenge ("Lucky Run Store · 5 USDC to the first 10"). main.js
// calls bountyCard(c, …) for challenges whose escrow string is "bounty:<id>"; the bounty page itself is bounty.js.
import "./bounty.css";
import { lang, locale } from "./i18n.js";
import { brandLogo, brandStyle } from "./brand-logo.js";
import { fmtDur } from "./goals.js";

const EXPERT = "https://stellar.expert/explorer/testnet";
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const km = (m) => (m / 1000).toLocaleString(locale, { maximumFractionDigits: 1 });
const money = (n) => Number(n).toLocaleString(locale, { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 });
const day = (s) => new Date(s * 1000).toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" });
const now = () => Date.now() / 1000;

const T = {
  es: {
    bounty: "Recompensa", reward: "Premio", slots: "Cupos", runs: "Runs", kmProven: "km probados",
    first: (n, max) => `${n} USDC a los primeros ${max}`, by: (d) => `hasta el ${d}`,
    paid: (n) => `Cobraste ${n} USDC de la recompensa (Trustless Work se queda con 0,3%).`,
    late: "Terminaste, pero los cupos pagados ya se habían llenado. La estampa es tuya igual.",
    place: (p, max) => p <= max ? `Terminaste #${p}: tienes un cupo pagado. La marca paga al cerrar la ventana.` : `Terminaste #${p}; los ${max} cupos pagados ya se llenaron.`,
    open: (left, max) => `Quedan ${left} de ${max} cupos pagados. Prueba la distancia antes del cierre.`,
    over: "La ventana cerró. La recompensa se liquida sola en Stellar.",
    page: "Página de la recompensa ↗", stamp: "Estampa ✓",
    tagPaid: "Cobrado", tagIn: (p) => `#${p} · en cupo`, tagLate: "Sin cupo", tagOn: "En curso", tagOver: "Cerrada", tagFull: "Cupos llenos",
    mode: { total: "Total en el periodo", single: "En una sola carrera", tt: (s) => `Contrarreloj · bajo ${fmtDur(s)}` },
    singleNote: "Cuenta una sola carrera con toda la distancia: sube solo la carrera completa.",
    notSingle: "Llegaste a la distancia sumando carreras: esta recompensa pide una sola carrera, así que no cuenta.",
    listOffer: (max, kmS) => `a los primeros ${max} · ${kmS} km`, until: (d) => `hasta el ${d}`, slotsLeft: (n) => `${n} cupos libres`,
  },
  en: {
    bounty: "Bounty", reward: "Reward", slots: "Slots", runs: "Runs", kmProven: "km proven",
    first: (n, max) => `${n} USDC to the first ${max}`, by: (d) => `by ${d}`,
    paid: (n) => `You got ${n} USDC from the bounty (Trustless Work keeps 0.3%).`,
    late: "You finished, but the paid slots were already taken. The stamp is yours anyway.",
    place: (p, max) => p <= max ? `You finished #${p}: you hold a paid slot. The brand pays when the window closes.` : `You finished #${p}; the ${max} paid slots were already taken.`,
    open: (left, max) => `${left} of ${max} paid slots left. Prove the distance before it closes.`,
    over: "The window closed. The bounty settles on its own on Stellar.",
    page: "Bounty page ↗", stamp: "Stamp ✓",
    tagPaid: "Paid", tagIn: (p) => `#${p} · in a slot`, tagLate: "No slot", tagOn: "Running", tagOver: "Closed", tagFull: "Slots full",
    mode: { total: "Total in the period", single: "In a single run", tt: (s) => `Time trial · under ${fmtDur(s)}` },
    singleNote: "One run with the whole distance counts: upload only the full run.",
    notSingle: "You reached the distance by adding runs: this bounty asks for a single run, so it does not count.",
    listOffer: (max, kmS) => `to the first ${max} · ${kmS} km`, until: (d) => `until ${d}`, slotsLeft: (n) => `${n} slots left`,
  },
};
export const bt = T[lang] ?? T.en;

/** "En una sola carrera", "Contrarreloj · bajo 25:00", "Total en el periodo". */
export const modeLabel = (b) => (b.mode === "tt" ? bt.mode.tt(b.time_s ?? 0) : bt.mode[b.mode] ?? bt.mode.total);

/** An open bounty in the app's "Bounties de marcas" list (GET /api/bounties): logo, brand, reward, rule, link. */
export function bountyListCard(b) {
  return `<a class="bn-card" href="/b/${Number(b.id)}"${brandStyle(b)}>
    <div class="bn-head">${brandLogo(b, "sm")}<div><b${brandStyle(b)}>${esc(b.name)}</b><span class="hint">${esc(bt.until(day(b.t_end)))}</span></div></div>
    <div class="bn-amt">${money(b.reward)} <small>USDC</small></div>
    <p class="hint">${esc(bt.listOffer(b.max, km(b.goal_m)))} · ${esc(bt.slotsLeft(b.slotsLeft))}</p>
    <div><span class="bn-mode">${esc(modeLabel(b))}</span></div>
  </a>`;
}

/** [label, class] for a bounty challenge, on the card and on the landing board. */
export function bountyStatus(c) {
  const b = c.bounty;
  if (b.paid > 0) return [bt.tagPaid, "ok"];
  if (b.place) return b.place <= b.max ? [bt.tagIn(b.place), "ok"] : [bt.tagLate, "warn"];
  if (now() > c.t_end) return [bt.tagOver, "warn"];
  if (b.slotsLeft === 0) return [bt.tagFull, "warn"];
  return [bt.tagOn, "run"];
}

/** The card of a bounty challenge. `runActs(c)` draws the usual run buttons (upload, Strava, sample). */
export function bountyCard(c, { me, runActs }) {
  const b = c.bounty;
  const [label, cls] = bountyStatus(c);
  const pct = Math.min(100, (100 * c.proven_m) / c.goal_m);
  const canRun = c.runner === me && !c.met && now() <= c.t_end;
  let note;
  if (b.notSingle) note = `<div class="note">${esc(bt.notSingle)}</div>`;
  else if (b.paid > 0) note = `<div class="note ok">${esc(bt.paid(money(b.paid)))}</div>`;
  else if (b.paid === 0 && b.place) note = `<div class="note">${esc(bt.late)}</div>`;
  else if (b.place) note = `<div class="note ok">${esc(bt.place(b.place, b.max))}</div>`;
  else if (now() > c.t_end) note = `<div class="note">${esc(bt.over)}</div>`;
  else note = `<p class="hint">${esc(bt.open(b.slotsLeft, b.max))}</p>`;
  return `<article class="ch bn-ch is-${cls}">
    <div class="head"><div class="bn-head">${brandLogo(b, "sm")}<div><div class="goal">${km(c.goal_m)}<small>km</small></div><div class="sub"><b>${esc(b.name ?? bt.bounty)}</b> · ${esc(bt.by(day(c.t_end)))}</div></div></div><span class="tag ${cls}">${esc(label)}</span></div>
    <div class="lane" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
    <div class="lane-legend"><span>${km(c.proven_m)} ${esc(bt.kmProven)}</span><span>${Math.round(pct)}%</span></div>
    <dl class="meta">
      <div><dt>${esc(bt.reward)}</dt><dd>${money(b.reward)} USDC</dd></div>
      <div><dt>${esc(bt.slots)}</dt><dd>${b.max - b.slotsLeft}/${b.max}</dd></div>
      <div><dt>${esc(bt.runs)}</dt><dd>${c.runs}</dd></div>
    </dl>
    ${b.mode && b.mode !== "total" ? `<p class="hint"><span class="bn-mode">${esc(modeLabel(b))}</span>${b.mode === "single" && canRun ? ` ${esc(bt.singleNote)}` : ""}</p>` : ""}
    ${note}
    ${b.stamp?.tx ? `<p class="hint"><a href="${EXPERT}/tx/${esc(b.stamp.tx)}" target="_blank" rel="noopener">${esc(bt.stamp)} ↗</a></p>` : ""}
    ${canRun ? `<div class="newslot" data-new="${c.id}" hidden></div>${runActs(c)}` : ""}
    <div class="links"><span>#${c.id}</span><a href="/b/${b.id}" target="_blank" rel="noopener">${esc(bt.page)}</a></div>
  </article>`;
}
