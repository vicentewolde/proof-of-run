// The runner passport (/p/<G...>): a book of stamps, one per met challenge, event or organized race.
// The server fills in Open Graph tags and a #boot JSON (the passport, cached 30 s); this script draws it and refreshes
// it from /api/passport. On-chain stamps (the stamps contract) carry an "ON-CHAIN · NFT" mark; met challenges with no
// stamp minted yet still show, as "verified" stamps: the run registry already proved them on chain.
import { medalFoot, medalSvg } from "./medal.js";
import { pickLang } from "./lang-pick.js";
import "./style.css";
import "./topbar.js"; // back to the app, "Mi agenda", "Mi pasaporte"
import { registerSW } from "./pwa.js";
import "./share.css";
import "./passport.css";
import { challengeTag } from "./goals.js";
import * as W from "./wallet.js";
import { claim, fillNames, forget, NAME_RULE, nameOf, who } from "./names.js";
import { shareSheet } from "./social.js";
import { createRunner } from "./passport-runner.js";
registerSW();

const EXPERT = "https://stellar.expert/explorer/testnet";

// ---------- strings ----------
const T = {
  es: {
    testnet: "Testnet", foot: "Proof of Run · Build Your Bridge · solo testnet", source: "Código ↗", other: "EN", otherLang: "en",
    cover: "Pasaporte de corredor", coverSub: "Runner passport", holder: "Titular", since: "Miembro desde", number: "N.º", noSince: "Aún sin desafíos",
    motto: "Tu esfuerzo es eterno", account: "Ver cuenta ↗",
    km: "km probados", met: "metas cumplidas", stamps: "sellos", events: "eventos", wonBack: "USDC recuperados", streak: "metas seguidas", donated: "USDC donados", toPool: "USDC al pozo",
    collTitle: "Colección", collHint: "Un coleccionable por cada momento que viviste: carreras, salidas sociales, entrenamientos del club y metas cumplidas.",
    collEmpty: "Todavía no hay coleccionables. Ve a un evento o cumple una meta y aparece aquí.", collOf: (n, of) => `#${n} de ${of}`, collOrg: "Organizaste",
    collFinisher: (k) => `${k} km cumplidos`, collCommon: (n) => (n === 1 ? "1 en común contigo" : `${n} en común contigo`), collYouToo: "Tú también",
    stampsTitle: "Sellos", stampsHint: "Cada sello es una meta probada en Stellar con conocimiento cero. La ruta nunca se reveló.",
    finisher: "Finisher", event: "Evento", organizer: "Organizador", bounty: "Recompensa", result: "Resultado oficial", onchain: "On-chain · NFT", verified: "Verificado · ZK",
    ring: "Proof of Run · prueba ZK",
    running: "En curso", progress: (a, b) => `${a} de ${b} km`, slot: "Próximo sello", page: "Pág.",
    goal: "meta", challenge: "Desafío",
    logTitle: "Historial", logHint: "Todos los desafíos de esta cuenta, cumplidos o no.", eventsTitle: "Eventos",
    st_released: "Cumplida · depósito devuelto", st_met: "Cumplida", st_missed: "No cumplida", st_running: "En curso",
    roleAttendee: "Corredor", roleOrganizer: "Organizador", roleBoth: "Organizador y corredor", stampedYes: "Sellado", stampedNo: "Sin sello aún",
    emptyTitle: "Un pasaporte en blanco", emptyText: "Cumple tu primera meta y aquí aparece tu primer sello, probado en Stellar para siempre.",
    ctaTitle: "¿Y tú?", ctaText: "Apuesta por tu propia meta. Si corres, recuperas tu plata y ganas un sello.", cta: "Crea un desafío",
    copy: "Copiar link", copied: "¡Link copiado!", share: "Compartir", copyFail: "No se pudo copiar: ",
    notFound: "Cuenta no válida", notFoundText: "Este link no tiene una cuenta de Stellar (G…).", error: "No se pudo cargar el pasaporte", contract: "Contrato de sellos ↗",
    nameTitle: "Elige tu nombre", nameChange: "Cambiar tu nombre", nameHint: (h) => `Así te ven en tus desafíos, apuestas y patrocinios, en vez de tu cuenta G…. Minúsculas, números, punto, guion o guion bajo; de 3 a 20. También sirve para recibir pagos en Stellar: nombre*${h}.`,
    nameSave: "Guardar con mi wallet", nameSaving: "Firma en tu wallet para probar que la cuenta es tuya…", nameSaved: (n) => `Listo: ahora eres ${n}.`, nameBad: "De 3 a 20: a–z, 0–9, punto, guion o guion bajo (empieza y termina con letra o número).", nameFail: "No se pudo guardar: ",
    nameMine: "¿Es tu pasaporte? Conecta tu wallet para editar tu perfil (nombre, foto, historial, resultados)", nameOther: "Tu wallet conectada es otra cuenta: abre tu propio pasaporte para editar tu perfil.",
    betsTitle: "Mis apuestas", betsTitleOther: "Apuestas", betsHint: "Cada apuesta de «¿Cumplirá?» de esta cuenta: el pozo de cada lado, lo que ganaría si el desafío terminara ahora, y lo que pagó al cerrarse.",
    betsWhere: "¿Dónde está la plata? Cada apuesta es un escrow de Trustless Work (un contrato en Stellar) a nombre de quien apostó: no aparece en el saldo de la wallet mientras está abierta. Al liquidarse, el juez la devuelve sola a la cuenta (con lo ganado). El link «Escrow» la muestra en Stellar Expert.",
    yes: "SÍ", no: "NO", bs_open: "Apuestas abiertas", bs_closed: "Cerradas · esperando el final", bs_settling: "Liquidando", bs_won: "Ganada", bs_lost: "Perdida", bs_refund: "Devuelta",
    pools: (y, n) => `Pozo: SÍ ${y} · NO ${n} USDC`, ifNow: (n) => `Si terminara ahora: ~${n} USDC`, ifBoth: (y, n) => `Si cumple: ~${y} · si no: ~${n} USDC`, final: (n) => `Recibió ${n} USDC`,
    escrow: "Escrow ↗", runnerOf: "de", betOn: (amt, side) => `${amt} USDC al ${side}`,
    shareText: (n, k, m) => `${n ? `Pasaporte de ${n}` : "Mi pasaporte"} en Proof of Run: ${k} km probados con conocimiento cero en Stellar, ${m} metas cumplidas.`,
    storyKicker: "Pasaporte de corredor", storyLine: (m, c, s) => `${m} de ${c} metas cumplidas · ${s} sellos`, storyFoot: "Cada km probado en Stellar con conocimiento cero",
  },
  en: {
    testnet: "Testnet", foot: "Proof of Run · Build Your Bridge · testnet only", source: "Source ↗", other: "ES", otherLang: "es",
    cover: "Runner passport", coverSub: "Pasaporte de corredor", holder: "Holder", since: "Member since", number: "No.", noSince: "No challenges yet",
    motto: "Your effort is forever", account: "See account ↗",
    km: "km proven", met: "goals met", stamps: "stamps", events: "events", wonBack: "USDC won back", streak: "goals in a row", donated: "USDC donated", toPool: "USDC to the pool",
    collTitle: "Collection", collHint: "One collectible for every moment you lived: races, social runs, club trainings and goals met.",
    collEmpty: "No collectibles yet. Show up at an event or meet a goal and it lands here.", collOf: (n, of) => `#${n} of ${of}`, collOrg: "You organized",
    collFinisher: (k) => `${k} km goal met`, collCommon: (n) => (n === 1 ? "1 in common with you" : `${n} in common with you`), collYouToo: "You too",
    stampsTitle: "Stamps", stampsHint: "Each stamp is a goal proven on Stellar with zero knowledge. The route was never revealed.",
    finisher: "Finisher", event: "Event", organizer: "Organizer", bounty: "Bounty", result: "Official result", onchain: "On-chain · NFT", verified: "Verified · ZK",
    ring: "Proof of Run · ZK proof",
    running: "Running", progress: (a, b) => `${a} of ${b} km`, slot: "Next stamp", page: "P.",
    goal: "goal", challenge: "Challenge",
    logTitle: "Log", logHint: "Every challenge of this account, met or not.", eventsTitle: "Events",
    st_released: "Met · stake returned", st_met: "Met", st_missed: "Missed", st_running: "Running",
    roleAttendee: "Runner", roleOrganizer: "Organizer", roleBoth: "Organizer and runner", stampedYes: "Stamped", stampedNo: "Not stamped yet",
    emptyTitle: "A blank passport", emptyText: "Meet your first goal and your first stamp shows up here, proven on Stellar forever.",
    ctaTitle: "Your turn", ctaText: "Put money on your own goal. Run it, get it back, and earn a stamp.", cta: "Create a challenge",
    copy: "Copy link", copied: "Link copied!", share: "Share", copyFail: "Could not copy: ",
    notFound: "Not a valid account", notFoundText: "This link has no Stellar account (G…) in it.", error: "Could not load the passport", contract: "Stamps contract ↗",
    nameTitle: "Choose your name", nameChange: "Change your name", nameHint: (h) => `This is how people see you on your challenges, bets and pledges, instead of your G… account. Lowercase letters, digits, dot, hyphen or underscore; 3 to 20. It also works to get paid on Stellar: name*${h}.`,
    nameSave: "Save with my wallet", nameSaving: "Sign in your wallet to prove the account is yours…", nameSaved: (n) => `Done: you are now ${n}.`, nameBad: "3 to 20: a–z, 0–9, dot, hyphen or underscore (start and end with a letter or digit).", nameFail: "Could not save: ",
    nameMine: "Is this your passport? Connect your wallet to edit your profile (name, photo, history, results)", nameOther: "Your connected wallet is another account: open your own passport to edit your profile.",
    betsTitle: "My bets", betsTitleOther: "Bets", betsHint: "Every “Will they make it?” bet of this account: each side's pool, what it would get if the challenge ended now, and what it paid once settled.",
    betsWhere: "Where is the money? Each bet is a Trustless Work escrow (a contract on Stellar) in the bettor's name: it does not show in the wallet balance while it is open. When it settles, the judge sends it back to the account on its own (with any winnings). The “Escrow” link shows it on Stellar Expert.",
    yes: "YES", no: "NO", bs_open: "Betting open", bs_closed: "Closed · waiting for the end", bs_settling: "Settling", bs_won: "Won", bs_lost: "Lost", bs_refund: "Refunded",
    pools: (y, n) => `Pool: YES ${y} · NO ${n} USDC`, ifNow: (n) => `If it ended now: ~${n} USDC`, ifBoth: (y, n) => `If met: ~${y} · if missed: ~${n} USDC`, final: (n) => `Got ${n} USDC`,
    escrow: "Escrow ↗", runnerOf: "of", betOn: (amt, side) => `${amt} USDC on ${side}`,
    shareText: (n, k, m) => `${n ? `${n}'s` : "My"} Proof of Run passport: ${k} km proven with zero knowledge on Stellar, ${m} goals met.`,
    storyKicker: "Runner passport", storyLine: (m, c, s) => `${m} of ${c} goals met · ${s} stamps`, storyFoot: "Every km proven on Stellar with zero knowledge",
  },
};
const q = new URLSearchParams(location.search);
const LANG = pickLang();
const t = T[LANG];
const LOCALE = LANG === "es" ? "es-CL" : "en-US";

// ---------- data ----------
let boot = {};
try { boot = JSON.parse(document.getElementById("boot")?.textContent ?? "{}") ?? {}; } catch { boot = {}; }
const ADDRESS = boot.address ?? /^\/p\/([A-Z0-9]{56})/.exec(location.pathname)?.[1] ?? q.get("address") ?? "";
const VALID = /^G[A-Z2-7]{55}$/.test(ADDRESS);

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const km = (m, d = 1) => (m / 1000).toLocaleString(LOCALE, { maximumFractionDigits: d });
const money = (n) => Number(n ?? 0).toLocaleString(LOCALE, { maximumFractionDigits: 2 });
const dateOf = (s, o = { day: "numeric", month: "short", year: "numeric" }) => new Date(s * 1000).toLocaleDateString(LOCALE, o).replace(/\./g, "");
const stampDate = (s) => dateOf(s, { day: "2-digit", month: "short", year: "numeric" }).toUpperCase().replace(/ DE /g, " ");
function range(a, b) {
  const f = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", year: "numeric" });
  try { return f.formatRange(new Date(a * 1000), new Date(b * 1000)).replace(/\./g, ""); } catch { return `${f.format(new Date(a * 1000))} – ${f.format(new Date(b * 1000))}`; }
}
const shareUrl = () => `${location.origin}/p/${ADDRESS}`;
/** A stable little number from a string, so each stamp keeps its own tilt and ink on every visit. */
function hash(s) { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967295; }
const logo = (s) => `<svg viewBox="0 0 32 32" width="${s}" height="${s}" aria-hidden="true"><rect width="32" height="32" rx="7" fill="currentColor"/><circle cx="6.1" cy="18.2" r="2.1" fill="#050810"/><path d="M6.1 18.2C8.3 14.1 10.6 14.1 12.2 16.6L15 21.4 25.9 9" stroke="#050810" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// ---------- stamps (inline SVG, inked by the #ink filter) ----------
const FILTERS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>
  <filter id="ink" x="-6%" y="-6%" width="112%" height="112%">
    <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="4" result="grain"/>
    <feDisplacementMap in="SourceGraphic" in2="grain" scale="2" xChannelSelector="R" yChannelSelector="G" result="rough"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="3" seed="11" result="blot"/>
    <feColorMatrix in="blot" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.6 1.75" result="mask"/>
    <feComposite in="rough" in2="mask" operator="in"/>
  </filter>
</defs></svg>`;

/** The big number in the middle: "17,4" + "KM". */
function bigKm(m, x, y, size) {
  const n = km(m);
  return `<text x="${x}" y="${y}" class="s-big" font-size="${size}" text-anchor="middle">${esc(n)}<tspan class="s-unit" font-size="${size * 0.36}" dx="3">KM</tspan></text>`;
}

function roundStamp(s, id) {
  const top = t.ring.toUpperCase(), when = stampDate(s.date);
  const sub = s.challenge ? `#${String(s.challenge).padStart(4, "0")}` : "";
  return `<svg viewBox="0 0 200 200" class="pstamp-svg" role="img" aria-label="${esc(`${t.finisher} ${km(s.distance_m ?? 0)} km`)}">
    <defs><path id="${id}t" d="M 33,100 a 67,67 0 1,1 134,0"/><path id="${id}b" d="M 21,100 a 79,79 0 0,0 158,0"/></defs>
    <g filter="url(#ink)">
      <circle cx="100" cy="100" r="95" class="s-line" stroke-width="5"/>
      <circle cx="100" cy="100" r="88" class="s-line" stroke-width="1.6"/>
      <circle cx="100" cy="100" r="58" class="s-line" stroke-width="1.6"/>
      <text class="s-ring" font-size="12"><textPath href="#${id}t" startOffset="50%" text-anchor="middle">${esc(top)}</textPath></text>
      <text class="s-ring" font-size="12"><textPath href="#${id}b" startOffset="50%" text-anchor="middle">★ ${esc(when)}${sub ? ` · ${esc(sub)}` : ""} ★</textPath></text>
      <text x="100" y="74" class="s-kind" font-size="12" text-anchor="middle">${esc(t.finisher.toUpperCase())}</text>
      ${bigKm(s.distance_m ?? 0, 100, 124, 46)}
      ${s.goal_m ? `<text x="100" y="141" class="s-small" font-size="9" text-anchor="middle">${esc(t.goal.toUpperCase())} ${esc(km(s.goal_m))} KM</text>` : ""}
    </g>
  </svg>`;
}

function rectStamp(s) {
  const org = s.kind === "organizer", kindLabel = org ? t.organizer : s.kind === "bounty" ? t.bounty : s.kind === "result" ? t.result : t.event;
  const title = clip(String(s.title ?? "").toUpperCase(), 22), big = clip(title, 16);
  const foot = [stampDate(s.date), s.place && !org ? clip(String(s.place).toUpperCase(), 14) : ""].filter(Boolean).join(" · ");
  return `<svg viewBox="0 0 240 170" class="pstamp-svg" role="img" aria-label="${esc(`${kindLabel} ${s.title ?? ""}`)}">
    <g filter="url(#ink)">
      ${org
        ? `<rect x="4" y="4" width="232" height="162" rx="81" class="s-line" stroke-width="5"/><rect x="13" y="13" width="214" height="144" rx="72" class="s-line" stroke-width="1.6"/>`
        : `<path d="M14 4h212l10 10v142l-10 10H14L4 156V14z" class="s-line" stroke-width="5"/><rect x="13" y="13" width="214" height="144" class="s-line" stroke-width="1.6"/>`}
      <text x="120" y="42" class="s-kind" font-size="14" text-anchor="middle">${esc(kindLabel.toUpperCase())}</text>
      <line x1="${org ? 62 : 40}" y1="51" x2="${org ? 178 : 200}" y2="51" class="s-line" stroke-width="1.2"/>
      ${s.distance_m && !org ? bigKm(s.distance_m, 120, 100, 44) : `<text x="120" y="98" class="s-big" font-size="${Math.min(30, Math.round((org ? 160 : 190) / (big.length * 0.42)))}" text-anchor="middle">${esc(big)}</text>`}
      <text x="120" y="${s.distance_m && !org ? 121 : 119}" class="s-small" font-size="11" text-anchor="middle">${esc(s.distance_m && !org ? title : "PROOF OF RUN")}</text>
      <text x="120" y="${org ? 138 : 141}" class="s-ring" font-size="${org ? 10 : 11}" text-anchor="middle">${esc(foot)}</text>
    </g>
  </svg>`;
}

function stamp(s, i) {
  const key = `${s.kind}-${s.ref}`, h = hash(key);
  const tilt = ((h * 2 - 1) * 9).toFixed(1);
  const href = s.onchain && passport?.stampsContract ? `${EXPERT}/contract/${passport.stampsContract}` : s.challenge ? `/c/${s.challenge}` : null;
  const ext = href?.startsWith("http");
  const body = s.kind === "finisher" ? roundStamp(s, `s${i}`) : rectStamp(s);
  const tag = s.onchain ? `<span class="s-mark chain">${esc(t.onchain)}${s.stampId != null ? ` #${s.stampId}` : ""}</span>` : `<span class="s-mark">${esc(t.verified)}</span>`;
  const inner = `<span class="pstamp-art" style="--tilt:${tilt}deg">${body}</span>${tag}`;
  const cls = `pstamp k-${s.kind}${s.onchain ? " is-chain" : ""}`;
  return href
    ? `<a class="${cls}" href="${esc(href)}"${ext ? ' target="_blank" rel="noopener"' : ""} style="--d:${i * 70}ms">${inner}</a>`
    : `<div class="${cls}" style="--d:${i * 70}ms">${inner}</div>`;
}

function runningSlot(c, i) {
  const pct = Math.min(100, (100 * c.proven_m) / c.goal_m);
  return `<a class="pstamp pslot is-live" href="/c/${c.id}" style="--d:${i * 70}ms">
    <span class="pslot-ring" style="--pct:${pct}"><span class="pslot-in">
      <b>${esc(t.running)}</b><strong>${km(c.goal_m)}<small>KM</small></strong><em>${esc(t.progress(km(c.proven_m), km(c.goal_m)))}</em>
    </span></span>
    <span class="s-mark">${esc(t.challenge)} #${c.id}</span>
  </a>`;
}
const emptySlot = () => `<div class="pstamp pslot" aria-hidden="true"><span class="pslot-ring"><span class="pslot-in"><b>${esc(t.slot)}</b></span></span><span class="s-mark">&nbsp;</span></div>`;

// ---------- page ----------
let passport = boot.passport ?? null;
// photo, official results, best marks, Strava history, run photos (passport-runner.js, data from /api/runner)
const runner = createRunner({ address: ADDRESS, lang: LANG });

function mrz(p) {
  const pad = (s) => (s + "<".repeat(44)).slice(0, 44);
  const yymmdd = (s) => (s ? new Date(s * 1000).toISOString().slice(2, 10).replace(/-/g, "") : "000000");
  return [pad(`P<ROP<RUNNER<<PASSPORT<<${short(ADDRESS).replace("…", "<")}`), pad(`${ADDRESS.slice(0, 30)}<${yymmdd(p?.memberSince)}<${String(p?.totals?.stamps ?? 0).padStart(2, "0")}`)];
}

function cover(p) {
  const [l1, l2] = mrz(p);
  return `<section class="pp-cover">
    <div class="pp-emblem" aria-hidden="true">
      <svg viewBox="0 0 120 120"><g fill="none" stroke="currentColor">
        <circle cx="60" cy="60" r="56" stroke-width="2.5"/><circle cx="60" cy="60" r="50" stroke-width="1"/>
        <ellipse cx="60" cy="60" rx="22" ry="50" stroke-width="1"/><path d="M10 60h100M16 36h88M16 84h88" stroke-width="1"/>
      </g><g transform="translate(40 40) scale(1.25)"><rect width="32" height="32" rx="7" fill="currentColor"/><circle cx="6.1" cy="18.2" r="2.1" fill="#050810"/><path d="M6.1 18.2C8.3 14.1 10.6 14.1 12.2 16.6L15 21.4 25.9 9" stroke="#050810" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g></svg>
    </div>
    <div class="pp-id">
      <div class="pp-brand">Proof of Run · ${esc(t.coverSub)}</div>
      <h1 class="pp-title">${esc(t.cover)}</h1>
      <dl class="pp-fields">
        <div><dt>${esc(t.holder)}</dt><dd>${who(ADDRESS, { link: `${EXPERT}/account/${ADDRESS}`, external: true })}</dd></div>
        <div><dt>${esc(t.since)}</dt><dd>${p?.memberSince ? esc(dateOf(p.memberSince)) : esc(t.noSince)}</dd></div>
        <div><dt>${esc(t.number)}</dt><dd class="mono">${esc(ADDRESS.slice(1, 9))}</dd></div>
      </dl>
      <p class="pp-motto">${esc(t.motto)}</p>
    </div>
    <div class="pp-mrz" aria-hidden="true"><span>${esc(l1)}</span><span>${esc(l2)}</span></div>
  </section>`;
}

function stats(p) {
  const x = p.totals;
  const cells = [
    [km(x.proven_m), t.km, "big"],
    [`${x.met}<small>/${x.challenges}</small>`, t.met],
    [x.stamps, t.stamps],
    ...(x.streak >= 2 ? [[x.streak, t.streak, "streak"]] : []),
    ...(x.events ? [[x.events, t.events]] : []),
    [money(x.wonBack), t.wonBack],
    ...(x.donated ? [[money(x.donated), t.donated, "dim"]] : []),
    ...(x.toPool ? [[money(x.toPool), t.toPool, "dim"]] : []),
  ];
  return `<section class="pp-stats">${cells.map(([v, l, c]) => `<div class="${c ?? ""}"><b>${typeof v === "number" ? v : v}</b><span>${esc(l)}</span></div>`).join("")}</section>`;
}

// ---------- the collection: one round collectible per moment, by month (events carry the organizer's medal) ----------
const FINISHER = (m) => ({ color: m >= 21000 ? "gold" : m >= 10000 ? "ocean" : "volt", icon: "shoe" });
const collKey = (b) => (b.event ? `e${b.event}` : `${b.kind}${b.ref}`);
let mine = null; // the viewer's own collection keys, to show what you share with this runner
function collection(p) {
  const items = p.book.filter((b) => b.kind !== "organizer" || b.medal);
  const monthOf = (d) => (d ? new Date(d * 1000).toLocaleDateString(LOCALE, { month: "long", year: "numeric" }) : "");
  const groups = new Map();
  for (const b of items) { const m = monthOf(b.date); if (!groups.has(m)) groups.set(m, []); groups.get(m).push(b); }
  const common = mine && ADDRESS !== mine.address ? items.filter((b) => mine.keys.has(collKey(b))).length : 0;
  const card = (b) => {
    const isEv = Boolean(b.event), org = b.kind === "organizer";
    const name = b.title && !/finisher · Proof of Run/i.test(b.title) ? b.title : t.collFinisher(km(b.goal_m ?? b.distance_m ?? 0));
    const href = isEv ? `/e/${b.event}` : b.challenge ? `/c/${b.challenge}` : null;
    const shared = mine && ADDRESS !== mine.address && mine.keys.has(collKey(b));
    const art = medalSvg({ medal: b.medal ?? FINISHER(b.goal_m ?? b.distance_m ?? 0), name, bottom: medalFoot({ date: b.date, distance_m: b.distance_m, locale: LOCALE }), edition: b.edition, total: b.edition ? b.count : null });
    const sub = org ? t.collOrg : b.edition && b.count ? t.collOf(b.edition, b.count) : b.onchain ? t.onchain : t.verified;
    const inner = `<span class="pc-art">${art}</span><b class="pc-name">${esc(name)}</b><span class="pc-sub">${esc(sub)}${shared ? ` · <em>${esc(t.collYouToo)}</em>` : ""}</span>`;
    return href ? `<a class="pc-item${shared ? " is-shared" : ""}" href="${href}">${inner}</a>` : `<div class="pc-item">${inner}</div>`;
  };
  return `<section class="pp-coll">
    <div class="pp-head"><h2>${esc(t.collTitle)} <span class="pc-count">${items.length}</span></h2><p class="hint">${esc(t.collHint)}</p>${common ? `<p class="pc-common">${esc(t.collCommon(common))}</p>` : ""}</div>
    ${items.length ? [...groups].map(([m, bs]) => `<h3 class="pc-month">${esc(m)}</h3><div class="pc-grid">${bs.map(card).join("")}</div>`).join("") : `<p class="hint">${esc(t.collEmpty)}</p>`}
  </section>`;
}
/** The viewer's own collection (the address this browser signed in with), once, to mark what you have in common. */
async function loadMine() {
  let me = null;
  try { me = localStorage.getItem("rop-me"); } catch { /* fine */ }
  if (!me || me === ADDRESS || mine) return false;
  try { const q = await fetch(`/api/passport?address=${me}`).then((r) => r.json()); mine = { address: me, keys: new Set((q.book ?? []).map(collKey)) }; return true; }
  catch { return false; }
}

function book(p) {
  const running = p.challenges.filter((c) => c.status === "running");
  const items = p.book.map(stamp).concat(running.map((c, i) => runningSlot(c, p.book.length + i)));
  const per = innerWidth >= 900 ? 4 : innerWidth >= 560 ? 3 : 2;
  const total = Math.max(per * 2, Math.ceil((items.length + 1) / per) * per);
  while (items.length < total) items.push(emptySlot());
  const empty = !p.book.length;
  return `<section class="pp-book">
    <div class="pp-head"><h2>${esc(t.stampsTitle)}</h2><p class="hint">${esc(t.stampsHint)}</p></div>
    <div class="pp-page${empty ? " is-empty" : ""}">
      ${empty ? `<div class="pp-empty"><h3>${esc(t.emptyTitle)}</h3><p class="hint">${esc(t.emptyText)}</p><a class="btn primary" href="/">${esc(t.cta)}</a></div>` : ""}
      <div class="pp-grid">${items.join("")}</div>
      <div class="pp-pageno"><span>Proof of Run</span><span>${esc(t.page)} 1</span></div>
    </div>
    ${p.stampsContract ? `<p class="hint pp-contract"><a href="${EXPERT}/contract/${esc(p.stampsContract)}" target="_blank" rel="noopener">${esc(t.contract)}</a></p>` : ""}
  </section>`;
}

function log(p) {
  if (!p.challenges.length && !p.events.length) return "";
  const st = { released: [t.st_released, "ok"], met: [t.st_met, "ok"], missed: [t.st_missed, "bad"], running: [t.st_running, "run"] };
  const rows = p.challenges.map((c) => {
    const [label, cls] = st[c.status] ?? [c.status, ""];
    return `<a class="pp-row is-${cls}" href="/c/${c.id}">
      <span class="pp-row-id">#${c.id}</span>
      <span class="pp-row-goal">${km(c.goal_m)}<small>km</small></span>
      <span class="pp-row-prog"><span class="lane"><i style="width:${Math.min(100, (100 * c.proven_m) / c.goal_m)}%"></i></span><span class="hint">${challengeTag(c, LANG) ? `${esc(challengeTag(c, LANG))} · ` : ""}${esc(t.progress(km(c.proven_m), km(c.goal_m)))} · ${esc(range(c.t_start, c.t_end))}</span></span>
      <span class="tag ${cls}">${esc(label)}</span>
    </a>`;
  });
  const ev = p.events.map((e) => `<div class="pp-row is-ev">
      <span class="pp-row-id">◆</span>
      <span class="pp-row-goal">${e.distance_m ? `${km(e.distance_m)}<small>km</small>` : "—"}</span>
      <span class="pp-row-prog"><b>${esc(e.name)}</b><span class="hint">${[e.starts ? dateOf(e.starts) : "", e.place ?? ""].filter(Boolean).map(esc).join(" · ")}</span></span>
      <span class="tag ${e.stamped ? "ok" : ""}">${esc(e.role === "organizer" ? t.roleOrganizer : e.role === "both" ? t.roleBoth : e.stamped ? t.stampedYes : t.roleAttendee)}</span>
    </div>`);
  return `<section class="pp-log">
    <div class="pp-head"><h2>${esc(t.logTitle)}</h2><p class="hint">${esc(t.logHint)}</p></div>
    ${rows.length ? `<div class="pp-rows">${rows.join("")}</div>` : ""}
    ${ev.length ? `<h3 class="pp-sub">${esc(t.eventsTitle)}</h3><div class="pp-rows">${ev.join("")}</div>` : ""}
  </section>`;
}

function actions(withCopy = true) {
  return `<section class="sh-cta">
    <div class="sh-cta-copy"><h2>${esc(t.ctaTitle)}</h2><p class="hint">${esc(t.ctaText)}</p></div>
    <div class="sh-cta-btns">
      <a class="btn primary big" href="/">${esc(t.cta)}</a>
      ${withCopy ? `<button class="btn dark" id="copyBtn" type="button">${esc(t.copy)}</button>` : ""}
      ${withCopy ? `<button class="btn dark" id="shareBtn" type="button">${esc(t.share)}</button>` : ""}
    </div>
  </section>`;
}

let drawnPer = 0;
function draw(p) {
  drawnPer = innerWidth >= 900 ? 4 : innerWidth >= 560 ? 3 : 2;
  const r = runner.slots;
  $("main").innerHTML = `${FILTERS}${r.head}<div id="nameBox"></div>${r.org}${stats(p)}${collection(p)}${r.results}${r.prs}${cover(p)}${book(p)}${r.hist}${log(p)}${r.photos}<div id="betsBox"></div>${actions()}`;
  runner.setPassport(p);
  runner.draw();
  wire();
  drawName();
  drawMyBets();
  fillNames($("main"));
}

function message(title, text) {
  $("main").innerHTML = `${cover(null)}<section class="sh-hero"><h2>${esc(title)}</h2><p class="hint">${esc(text)}</p></section>${actions(false)}`;
}

async function copyText(s) {
  try { await navigator.clipboard.writeText(s); return; } catch { /* fall back below */ }
  const ta = document.createElement("textarea");
  ta.value = s; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
  document.body.append(ta); ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error(s);
}

function wire() {
  const cb = $("copyBtn");
  cb?.addEventListener("click", async () => {
    try { await copyText(shareUrl()); cb.textContent = t.copied; cb.classList.add("done"); }
    catch (e) { cb.textContent = t.copyFail + e.message; }
    setTimeout(() => { cb.textContent = t.copy; cb.classList.remove("done"); }, 2200);
  });
  $("shareBtn")?.addEventListener("click", openShare);
}

async function openShare() {
  const p = passport, name = await nameOf(ADDRESS);
  shareSheet({
    url: shareUrl(), title: document.title, lang: LANG, text: p ? t.shareText(name, km(p.totals.proven_m), p.totals.met) : "",
    story: p ? { kicker: `${t.storyKicker} · Proof of Run`, whoLabel: t.holder.toUpperCase(), who: name ?? short(ADDRESS), big: km(p.totals.proven_m), unit: "KM",
      line: t.storyLine(p.totals.met, p.totals.challenges, p.totals.stamps), progress: null, url: shareUrl(), foot: t.storyFoot } : null,
  });
}

// ---------- "Elige tu nombre": only for the account's own wallet ----------
const nameUi = { me: null, cur: null, val: "", busy: false, msg: "", err: "", open: false };
function drawName() {
  const box = $("nameBox");
  if (!box || !VALID) return;
  if (!nameUi.me) {
    box.innerHTML = `<p class="pp-name-ask"><button class="btn link" id="nameConnect" type="button">${esc(t.nameMine)}</button></p>`;
    $("nameConnect").addEventListener("click", async () => {
      try { nameUi.me = await W.connect(undefined, { mode: W.remembered() ? "auto" : "signin" }); nameUi.err = ""; runner.setViewer(nameUi.me); } catch (e) { nameUi.err = e.message; }
      nameUi.cur = await nameOf(ADDRESS);
      drawName();
    });
    if (nameUi.err) box.insertAdjacentHTML("beforeend", `<div class="errbox">${esc(nameUi.err)}</div>`);
    return;
  }
  if (nameUi.me !== ADDRESS) { box.innerHTML = `<p class="hint pp-name-ask">${esc(t.nameOther)} <a href="/p/${esc(nameUi.me)}">/p/${esc(short(nameUi.me))}</a></p>`; return; }
  const host = location.hostname;
  // a runner who already has a name sees a small "Change your name" button, not the whole form
  if (nameUi.cur && !nameUi.open && !nameUi.busy && !nameUi.err) {
    box.innerHTML = `<p class="pp-name-ask">${nameUi.msg ? `<span class="note ok">${esc(nameUi.msg)}</span> ` : ""}<button class="btn sm dark" id="nameOpen" type="button">✎ ${esc(t.nameChange)}</button></p>`;
    $("nameOpen").addEventListener("click", () => { nameUi.open = true; nameUi.msg = ""; drawName(); $("nameIn")?.focus(); });
    return;
  }
  box.innerHTML = `<section class="pp-name">
    <div class="field-l">${esc(nameUi.cur ? t.nameChange : t.nameTitle)}</div>
    <div class="pp-name-row">
      <input id="nameIn" maxlength="20" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${esc(nameUi.cur && !nameUi.cur.includes("*") ? nameUi.cur : "vicente")}" value="${esc(nameUi.val)}">
      <button class="btn primary" id="nameSave" type="button" ${nameUi.busy ? "disabled" : ""}>${nameUi.busy ? `<span class="spin"></span>` : ""} ${esc(t.nameSave)}</button>
    </div>
    <p class="hint">${esc(t.nameHint(host))}</p>
    ${nameUi.msg ? `<div class="note ok">${esc(nameUi.msg)}</div>` : ""}
    ${nameUi.err ? `<div class="errbox">${esc(nameUi.err)}</div>` : ""}
  </section>`;
  $("nameIn").addEventListener("input", (e) => { nameUi.val = e.target.value; });
  $("nameIn").addEventListener("keydown", (e) => { if (e.key === "Enter") saveName(); });
  $("nameSave").addEventListener("click", saveName);
}
async function saveName() {
  if (nameUi.busy) return;
  const n = nameUi.val.trim().toLowerCase();
  nameUi.err = ""; nameUi.msg = "";
  if (!NAME_RULE.test(n)) { nameUi.err = t.nameBad; return drawName(); }
  nameUi.busy = true; nameUi.msg = t.nameSaving; drawName();
  try {
    const r = await claim(ADDRESS, n, (xdr) => W.sign(xdr));
    forget(ADDRESS);
    nameUi.cur = r.name; nameUi.val = ""; nameUi.msg = t.nameSaved(r.name); nameUi.open = false;
    for (const el of document.querySelectorAll(`[data-addr="${ADDRESS}"]`)) delete el.dataset.named;
    fillNames($("main"));
  } catch (e) { nameUi.msg = ""; nameUi.err = t.nameFail + e.message; }
  nameUi.busy = false;
  drawName();
}

// ---------- "Mis apuestas": every bet of this account (GET /api/bets?bettor=…) ----------
let myBets = null;
async function loadMyBets() {
  try { const r = await fetch(`/api/bets?bettor=${ADDRESS}`); if (r.ok) myBets = (await r.json()).bets; } catch { /* no section */ }
  drawMyBets();
  if (location.hash === "#apuestas") $("apuestas")?.scrollIntoView({ block: "start" });
}
function drawMyBets() {
  const box = $("betsBox");
  if (!box || !myBets?.length) return;
  const side = (s) => (s === "yes" ? t.yes : t.no);
  const cls = { open: "run", closed: "", settling: "warn", won: "ok", lost: "bad", refund: "" };
  const rows = myBets.map((b) => {
    const c = b.challenge ?? {};
    const est = b.final != null ? t.final(money(b.final)) : b.now ? `${t.ifNow(money(b.now.payout))} · ${t.ifBoth(money(b.ifYes), money(b.ifNo))}` : t.ifBoth(money(b.ifYes), money(b.ifNo));
    return `<div class="pp-row pp-bet side-${b.side}">
      <a class="pp-row-id" href="/c/${b.challengeId}">#${b.challengeId}</a>
      <span class="pp-row-goal">${c.goal_m ? `${km(c.goal_m)}<small>km</small>` : "—"}</span>
      <span class="pp-row-prog"><b>${esc(t.betOn(money(b.amount), side(b.side)))}</b>${c.runner ? ` <span class="hint">${esc(t.runnerOf)} ${who(c.runner, { link: `/p/${c.runner}` })}</span>` : ""}
        <span class="hint">${c.goal_m ? `${esc(t.progress(km(c.proven_m ?? 0), km(c.goal_m)))} · ` : ""}${esc(t.pools(money(b.pools.yes), money(b.pools.no)))}</span>
        <span class="pp-bet-est">${esc(est)}</span>
        <span class="hint"><a href="${EXPERT}/contract/${esc(b.contractId)}" target="_blank" rel="noopener">${esc(t.escrow)}</a>${b.settlement?.tx && b.settlement.tx !== "on-chain" ? ` · <a href="${EXPERT}/tx/${esc(b.settlement.tx)}" target="_blank" rel="noopener">Tx ↗</a>` : ""}</span></span>
      <span class="tag ${cls[b.status] ?? ""}">${esc(t[`bs_${b.status}`] ?? b.status)}</span>
    </div>`;
  });
  const own = nameUi.me === ADDRESS;
  box.innerHTML = `<section class="pp-log" id="apuestas">
    <div class="pp-head"><h2>${esc(own ? t.betsTitle : t.betsTitleOther)}</h2><p class="hint">${esc(t.betsHint)}</p></div>
    <div class="pp-rows">${rows.join("")}</div>
    <p class="hint pp-bets-where">${esc(t.betsWhere)}</p>
  </section>`;
  fillNames(box);
}

// ---------- language ----------
document.documentElement.lang = LANG;
for (const el of document.querySelectorAll("[data-t]")) el.textContent = t[el.dataset.t];
const lb = $("langBtn");
if (lb) { const u = new URLSearchParams(location.search); u.set("lang", t.otherLang); lb.href = `?${u}`; lb.textContent = t.other; lb.setAttribute("aria-label", t.otherLang === "en" ? "English" : "Español"); }

// ---------- load ----------
async function refresh() {
  try {
    const r = await fetch(`/api/passport?address=${encodeURIComponent(ADDRESS)}`);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
    passport = j;
    draw(passport);
  } catch (e) { if (!passport) message(t.error, e.message); }
}
if (!VALID) message(t.notFound, t.notFoundText);
else {
  if (passport) draw(passport); else refresh();
  loadMyBets();
  loadMine().then((got) => { if (got && passport) draw(passport); });
  runner.load();
  W.restore().then((a) => { if (a) { nameUi.me = a; runner.setViewer(a); nameOf(ADDRESS).then((n) => { nameUi.cur = n; drawName(); drawMyBets(); }); } }).catch(() => {});
  // the empty slots fill whole rows, so redraw when the number of columns changes
  addEventListener("resize", () => { const per = innerWidth >= 900 ? 4 : innerWidth >= 560 ? 3 : 2; if (passport && per !== drawnPer) draw(passport); });
  setInterval(() => { if (document.visibilityState === "visible" && passport?.totals?.running) refresh(); }, 60_000);
}
