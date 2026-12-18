// Brand bounties: the public page of one bounty (/b/<id>) and the form a brand uses to post one (/b/new).
//
// /b/<id>: the brand, the offer ("5 USDC to each of the first 10 runners who prove 21.1 km"), the rules, slots left,
// the finishers in order, and "Join with Varial": one signature opens a registry challenge with the bounty's goal and
// window and the escrow string "bounty:<id>" (no stake). The runner proves runs in the app as usual.
// /b/new: three Varial signatures for the brand: the Trustless Work escrow, the deposit (reward × runners), publish.
import { pickLang } from "./lang-pick.js";
import "./style.css";
import "./topbar.js"; // back to the app, "Mi agenda", "Mi pasaporte"
import { registerSW } from "./pwa.js";
import { apiJson } from "./net.js";
import "./share.css";
import "./event.css";
import "./bounty.css";
import * as W from "./wallet.js";
import { explain, openTx, send, server } from "./registry.js";
import { brandLogo, brandStyle } from "./brand-logo.js";
import { fmtDur, parseDur, ttTerms, TT_LEAD, TT_MARGIN } from "./goals.js";
registerSW();

const EXPERT = "https://stellar.expert/explorer/testnet";

// ---------- strings ----------
const T = {
  es: {
    testnet: "Testnet", foot: "Proof of Run · Build Your Bridge · solo testnet", source: "Código ↗", other: "EN", otherLang: "en",
    bounty: "Recompensa", by: "Ofrece", offer: (max, kmS) => `a cada uno de los primeros ${max} corredores que prueben ${kmS} km`,
    distance: "Distancia", window: "Ventana", pot: "Fondo", joined: "Inscritos", rules: "Reglas",
    slotsLeft: (n, max) => `${n} de ${max} cupos libres`, slotsLabel: "Cupos pagados", finishers: "Terminaron", nobodyYet: "Nadie ha terminado todavía. El primero que pruebe la distancia se lleva el cupo #1.",
    upcoming: "Próxima", live: "En curso", closed: "Cerrada · liquidando", settled: "Liquidada", full: "Cupos llenos",
    escrow: "Escrow de Trustless Work ↗", registry: "Registro de carreras ↗",
    howTitle: "Cómo cobrar",
    how: (kmS, from, to) => [`Únete con una firma en Varial (sin depósito).`, `Corre ${kmS} km entre ${from} y ${to}, con cualquier reloj o teléfono. Pueden ser varias carreras.`, "Pruébalo en Proof of Run: sube el GPX o elígelo de Strava. La ruta nunca sale de tu teléfono.", "Si estás entre los primeros en terminar, la marca te paga sola al cerrar la ventana. Y te llevas una estampa."],
    join: "Unirme con Varial", joining: "Aprueba en Varial…", opening: "Registrando tu desafío en Stellar…", funding: "Creando tu cuenta de testnet…",
    joinNote: "Una firma en Varial: abre tu desafío de la recompensa en el registro de carreras. Sin depósito, sin apuesta.",
    youreIn: "Estás dentro", joinedText: (n) => `Tu desafío #${n} de la recompensa está en Stellar.`, openApp: "Abrir Proof of Run para probar la carrera",
    needTrust: "Para cobrar necesitas una línea de confianza USDC: en la app, conecta Varial y usa «Conseguir USDC de prueba».",
    finishedIn: (p) => `Terminaste #${p}: tienes un cupo pagado. La marca te paga al cerrar la ventana.`,
    finishedOut: (p, max) => `Terminaste #${p}. Los ${max} cupos pagados ya se habían llenado; la estampa es tuya igual.`,
    youGot: (n) => `Cobraste ${n} USDC.`, fee: "Trustless Work se queda con 0,3% de cada pago.",
    ended: "Esta recompensa cerró.", brandNote: "Creaste esta recompensa. Lo que no se cobre vuelve a tu wallet al cerrar la ventana, en la misma liquidación.",
    settleTitle: "Liquidación en Stellar", settleText: (n, r, back) => `${n === 1 ? "1 corredor cobró" : `${n} corredores cobraron`} ${r} USDC${n === 1 ? "" : " cada uno"}; ${back} USDC volvieron a la marca.`,
    settleWhen: (w) => `Se liquida sola el ${w}, una hora después del cierre: disputa y resolución en el escrow, sin intermediarios.`,
    disputeTx: "Disputa ↗", resolveTx: "Resolución ↗",
    noWallet: "Varial no está instalada en este navegador. Instálala desde varialwallet.com, pásala a Testnet y vuelve.",
    wrongNet: "Varial está en otra red. Abre Varial → Settings → Network → Testnet y vuelve a intentar.",
    declined: "Rechazaste la firma en Varial.", failed: "No se pudo: ",
    copy: "Copiar link", copied: "¡Link copiado!", whatsapp: "WhatsApp",
    invite: (b, kmS) => `${b.name} paga ${usd(b.reward)} USDC a los primeros ${b.max} que prueben ${kmS} km. Únete en Proof of Run:`,
    notFound: "Recompensa no encontrada", notFoundText: (id) => `No hay una recompensa #${id}.`, error: "No se pudo cargar: ",
    zk: "La ruta nunca sale de tu teléfono: solo la prueba llega a Stellar.",
    paidTag: "cobró", inSlot: "en cupo", late: "sin cupo", stamp: "estampa",
    // create
    newKicker: "Para marcas · Proof of Run", newTitle: "Crea una recompensa", newLead: "Paga USDC a los corredores que prueben una distancia. Depositas el total en un escrow de Trustless Work; al cerrar, cada corredor que terminó a tiempo cobra en orden, y lo que sobra vuelve a ti.",
    fBrand: "Nombre de la marca", fLogo: "Logo (1 a 4 letras o un emoji)", fKm: "Distancia", fKmCustom: "km", fReward: "Premio por corredor (USDC)", fMax: "Corredores pagados",
    fStart: "Desde", fEnd: "Hasta", fDesc: "Reglas (opcional)", fDescPh: "Corre la distancia en una o varias salidas. Muestra tu estampa en la tienda y llévate un 10% extra.",
    fEvent: "Asociar a un evento (opcional)", fEventId: "Número del evento", fEventHint: "Toma la distancia y el horario del evento; sus asistentes también cuentan.",
    sumTotal: (t) => `Depositas <b>${t} USDC</b> en un escrow de Trustless Work.`, sumHow: (r, max, kmS) => `Los primeros <b>${max}</b> que prueben <b>${kmS} km</b> cobran <b>${r} USDC</b> cada uno. Lo que no se cobre vuelve a tu wallet.`,
    create: (t) => `Depositar ${t} USDC y publicar`, createNote: "Tres firmas en Varial: el escrow, el depósito y la publicación. Proof of Run nunca toca la plata.",
    stEscrow: "Crear el escrow", stEscrowSub: "Trustless Work, con tus reglas en el contrato", stFund: "Depositar el fondo", stFundSub: (t) => `${t} USDC entran al escrow`, stPub: "Publicar", stPubSub: "La página de la recompensa queda en línea",
    preview: "Así se verá", connect: "Conectar Varial", brandIs: (a) => `Marca: ${a}`,
    // goal modes
    fMode: "Meta", modeTotal: "Total en el periodo", modeSingle: "En una sola carrera", modeTt: "Contrarreloj",
    modeHelp: { total: "Los km se suman: todas las salidas que quieran dentro de la ventana.", single: "Toda la distancia en una sola carrera: una salida más corta no suma.", tt: "La distancia en menos del tiempo objetivo. Cada corredor parte su reloj cuando firma, dentro de la ventana." },
    fTime: "Tiempo objetivo (mm:ss o h:mm)", errTime: "El tiempo objetivo va de 5 minutos a 24 horas, y cabe en la ventana.",
    offerSingle: (max, kmS) => `a cada uno de los primeros ${max} corredores que prueben ${kmS} km en una sola carrera`,
    offerTt: (max, kmS, tm) => `a cada uno de los primeros ${max} corredores que corran ${kmS} km en menos de ${tm}`,
    howSingle: (kmS, from, to) => ["Únete con una firma en Varial (sin depósito).", `Corre ${kmS} km de una vez entre ${from} y ${to}. Tiene que ser una sola carrera: una más corta no suma.`, "Pruébala en Proof of Run: sube el GPX o elígela de Strava. La ruta nunca sale de tu teléfono.", "Si estás entre los primeros en terminar, la marca te paga sola al cerrar la ventana. Y te llevas una estampa."],
    howTt: (kmS, tm, to) => [`Cuando estés listo para correr, toca «Empezar mi intento»: una firma en Varial y tu reloj parte (${tm} + 3 min de margen).`, `Corre ${kmS} km en menos de ${tm}. Puedes intentarlo de nuevo hasta el ${to}.`, "Pruébalo en Proof of Run: sube el GPX o elígelo de Strava.", "Si estás entre los primeros en lograrlo, la marca te paga sola al cerrar la ventana. Y te llevas una estampa."],
    ttStart: "Empezar mi intento ahora", ttAgain: "Otro intento", ttRunning: (w) => `Tu intento corre hasta las ${w}: sal a correr y pruébalo en la app.`, ttOver: "Tu intento terminó sin la distancia. Puedes probar otra vez.", ttLate: "Ya no queda tiempo para un intento completo dentro de la ventana.",
    ttNote: (tm) => `Una firma en Varial abre tu intento: el reloj corre ${tm} + 3 min desde que firmas. Sin depósito.`,
    notSingle: "Llegaste a la distancia sumando carreras: esta recompensa pide una sola carrera.",
    // branding
    fLogoImg: "Logo (PNG, SVG o JPG, hasta 300 KB)", fLogoText: "O 1 a 4 letras / un emoji", fLogoRemove: "Quitar imagen", fAccent: "Color de la marca",
    errLogoType: "El logo tiene que ser PNG, SVG o JPG.", errLogoBig: "El logo pesa más de 300 KB.", errLogoRead: "No pudimos leer esa imagen. Prueba con un PNG.",
    errName: "Ponle nombre a la marca (2 a 40 caracteres).", errLogo: "Sube un logo o escribe de 1 a 4 caracteres.", errKm: "La distancia va de 1 a 1000 km.", errReward: "El premio va de 0,10 a 100 USDC.", errMax: "De 1 a 50 corredores.", errTotal: "El total no puede pasar de 1000 USDC.", errWhen: "La ventana debe durar entre 10 minutos y 31 días, y terminar en el futuro.",
  },
  en: {
    testnet: "Testnet", foot: "Proof of Run · Build Your Bridge · testnet only", source: "Source ↗", other: "ES", otherLang: "es",
    bounty: "Bounty", by: "Offered by", offer: (max, kmS) => `to each of the first ${max} runners who prove ${kmS} km`,
    distance: "Distance", window: "Window", pot: "Pot", joined: "Joined", rules: "Rules",
    slotsLeft: (n, max) => `${n} of ${max} slots left`, slotsLabel: "Paid slots", finishers: "Finishers", nobodyYet: "Nobody has finished yet. The first to prove the distance takes slot #1.",
    upcoming: "Upcoming", live: "On now", closed: "Closed · settling", settled: "Settled", full: "Slots full",
    escrow: "Trustless Work escrow ↗", registry: "Run registry ↗",
    howTitle: "How to get paid",
    how: (kmS, from, to) => ["Join with one Varial signature (no deposit).", `Run ${kmS} km between ${from} and ${to}, with any watch or phone. It can take several runs.`, "Prove it in Proof of Run: upload the GPX or pick it from Strava. The route never leaves your phone.", "If you are among the first to finish, the brand pays you on its own when the window closes. Plus a stamp."],
    join: "Join with Varial", joining: "Approve in Varial…", opening: "Registering your challenge on Stellar…", funding: "Creating your testnet account…",
    joinNote: "One signature in Varial: it opens your bounty challenge in the run registry. No deposit, no stake.",
    youreIn: "You're in", joinedText: (n) => `Your bounty challenge #${n} is on Stellar.`, openApp: "Open Proof of Run to prove the run",
    needTrust: "To get paid you need a USDC trustline: in the app, connect Varial and use \"Get test USDC\".",
    finishedIn: (p) => `You finished #${p}: you hold a paid slot. The brand pays you when the window closes.`,
    finishedOut: (p, max) => `You finished #${p}. The ${max} paid slots were already taken; the stamp is yours anyway.`,
    youGot: (n) => `You got ${n} USDC.`, fee: "Trustless Work keeps 0.3% of each payment.",
    ended: "This bounty is closed.", brandNote: "You created this bounty. Whatever is not claimed comes back to your wallet when the window closes, in the same settlement.",
    settleTitle: "Settled on Stellar", settleText: (n, r, back) => `${n === 1 ? "1 runner got" : `${n} runners got`} ${r} USDC${n === 1 ? "" : " each"}; ${back} USDC went back to the brand.`,
    settleWhen: (w) => `It settles on its own on ${w}, an hour after the close: dispute and resolution on the escrow, no middleman.`,
    disputeTx: "Dispute ↗", resolveTx: "Resolution ↗",
    noWallet: "Varial is not installed in this browser. Install it from varialwallet.com, switch it to Testnet, and come back.",
    wrongNet: "Varial is on another network. Open Varial → Settings → Network → Testnet, then try again.",
    declined: "You declined the signature in Varial.", failed: "Could not do it: ",
    copy: "Copy link", copied: "Link copied!", whatsapp: "WhatsApp",
    invite: (b, kmS) => `${b.name} pays ${usd(b.reward)} USDC to the first ${b.max} who prove ${kmS} km. Join on Proof of Run:`,
    notFound: "Bounty not found", notFoundText: (id) => `There is no bounty #${id}.`, error: "Could not load it: ",
    zk: "Your route never leaves your phone: only the proof reaches Stellar.",
    paidTag: "paid", inSlot: "in a slot", late: "no slot", stamp: "stamp",
    newKicker: "For brands · Proof of Run", newTitle: "Post a bounty", newLead: "Pay USDC to runners who prove a distance. You deposit the total into a Trustless Work escrow; when the window closes, each runner who finished in time is paid in order, and the rest comes back to you.",
    fBrand: "Brand name", fLogo: "Logo (1 to 4 letters or an emoji)", fKm: "Distance", fKmCustom: "km", fReward: "Reward per runner (USDC)", fMax: "Paid runners",
    fStart: "From", fEnd: "Until", fDesc: "Rules (optional)", fDescPh: "Run the distance in one or more runs. Show your stamp at the store for an extra 10% off.",
    fEvent: "Attach to an event (optional)", fEventId: "Event number", fEventHint: "Takes the event's distance and time; its attendees count too.",
    sumTotal: (t) => `You deposit <b>${t} USDC</b> into a Trustless Work escrow.`, sumHow: (r, max, kmS) => `The first <b>${max}</b> who prove <b>${kmS} km</b> get <b>${r} USDC</b> each. Whatever is not claimed comes back to your wallet.`,
    create: (t) => `Deposit ${t} USDC and publish`, createNote: "Three signatures in Varial: the escrow, the deposit and publishing. Proof of Run never touches the money.",
    stEscrow: "Create the escrow", stEscrowSub: "Trustless Work, with your rules in the contract", stFund: "Deposit the pot", stFundSub: (t) => `${t} USDC into the escrow`, stPub: "Publish", stPubSub: "The bounty page goes live",
    preview: "Preview", connect: "Connect Varial", brandIs: (a) => `Brand: ${a}`,
    fMode: "Goal", modeTotal: "Total in the period", modeSingle: "In a single run", modeTt: "Time trial",
    modeHelp: { total: "The km add up: as many runs as they like inside the window.", single: "The whole distance in one run: a shorter run does not add up.", tt: "The distance under the target time. Each runner starts their own clock when they sign, inside the window." },
    fTime: "Target time (mm:ss or h:mm)", errTime: "The target time is 5 minutes to 24 hours, and fits in the window.",
    offerSingle: (max, kmS) => `to each of the first ${max} runners who prove ${kmS} km in a single run`,
    offerTt: (max, kmS, tm) => `to each of the first ${max} runners who run ${kmS} km in under ${tm}`,
    howSingle: (kmS, from, to) => ["Join with one Varial signature (no deposit).", `Run ${kmS} km in one go between ${from} and ${to}. It has to be one run: a shorter one does not add up.`, "Prove it in Proof of Run: upload the GPX or pick it from Strava. The route never leaves your phone.", "If you are among the first to finish, the brand pays you on its own when the window closes. Plus a stamp."],
    howTt: (kmS, tm, to) => [`When you are ready to run, tap "Start my attempt": one Varial signature and your clock starts (${tm} + 3 min of margin).`, `Run ${kmS} km in under ${tm}. You can try again until ${to}.`, "Prove it in Proof of Run: upload the GPX or pick it from Strava.", "If you are among the first to make it, the brand pays you on its own when the window closes. Plus a stamp."],
    ttStart: "Start my attempt now", ttAgain: "Another attempt", ttRunning: (w) => `Your attempt runs until ${w}: go run, then prove it in the app.`, ttOver: "Your attempt ended without the distance. You can try again.", ttLate: "There is no time left for a full attempt inside the window.",
    ttNote: (tm) => `One Varial signature opens your attempt: the clock runs ${tm} + 3 min from when you sign. No deposit.`,
    notSingle: "You reached the distance by adding runs: this bounty asks for a single run.",
    fLogoImg: "Logo (PNG, SVG or JPG, up to 300 KB)", fLogoText: "Or 1 to 4 letters / an emoji", fLogoRemove: "Remove image", fAccent: "Brand colour",
    errLogoType: "The logo must be a PNG, SVG or JPG.", errLogoBig: "The logo is over 300 KB.", errLogoRead: "We could not read that image. Try a PNG.",
    errName: "Give the brand a name (2 to 40 characters).", errLogo: "Upload a logo or type 1 to 4 characters.", errKm: "The distance is 1 to 1000 km.", errReward: "The reward is 0.10 to 100 USDC.", errMax: "1 to 50 runners.", errTotal: "The total cannot pass 1000 USDC.", errWhen: "The window must last between 10 minutes and 31 days, and end in the future.",
  },
};
const q = new URLSearchParams(location.search);
const LANG = pickLang();
const t = T[LANG];
const LOCALE = LANG === "es" ? "es-CL" : "en-US";

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const km = (m) => (m / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const usd = (n) => Number(n).toLocaleString(LOCALE, { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 });
const now = () => Date.now() / 1000;
const fmt = (s, o) => new Date(s * 1000).toLocaleString(LOCALE, o).replace(/\./g, "").replace(/,/g, "");
const whenShort = (s) => fmt(s, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dayShort = (s) => fmt(s, { day: "numeric", month: "short" });
const hmS = (s) => fmt(s, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** "14 dic–21 dic", or "12 dic 20:22–20:35" within one day. */
const span = (a, z) => (dayShort(a) === dayShort(z) ? `${dayShort(a)} ${hmS(a)}–${hmS(z)}` : `${dayShort(a)}–${dayShort(z)}`);
const logo = (s) => `<svg viewBox="0 0 32 32" width="${s}" height="${s}"><rect width="32" height="32" rx="7" fill="currentColor"/><circle cx="6.1" cy="18.2" r="2.1" fill="#050810"/><path d="M6.1 18.2C8.3 14.1 10.6 14.1 12.2 16.6L15 21.4 25.9 9" stroke="#050810" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const api = (path, body) => apiJson(path, body); // GETs retried once on 502/503/504 (net.js)
/** Varial or a passkey (web/src/wallet.js); a new passkey account is funded on testnet (with a USDC trustline here). */
const wallet = () => W.connect(undefined, { usdc: b?.asset });
const signXdr = (x) => W.sign(x);
async function hasUsdc(address, asset) {
  const r = await fetch(`https://horizon-testnet.stellar.org/accounts/${address}`).catch(() => null);
  if (!r?.ok) return false;
  const j = await r.json();
  return (j.balances ?? []).some((x) => x.asset_code === asset.code && x.asset_issuer === asset.issuer);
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
const stepper = (steps, items) => `<ol class="stepper compact ev-steps">${items.map(([k, b, sub]) => `<li data-s="${k}" class="${steps?.[k] ?? ""}"><b>${esc(b)}</b><span>${esc(sub)}</span></li>`).join("")}</ol>`;

// ---------- state ----------
let boot = {};
try { boot = JSON.parse(document.getElementById("boot")?.textContent ?? "{}") ?? {}; } catch { boot = {}; }
const IS_NEW = Boolean(boot.isNew) || /^\/b\/new\/?$/.test(location.pathname);
const ID = IS_NEW ? null : Number(boot.id ?? /^\/b\/(\d+)/.exec(location.pathname)?.[1] ?? q.get("id"));
let b = boot.bounty ?? null, me = null, busy = false, msg = "", trust = null;

// ---------- the bounty page ----------
function phase() {
  if (b.status === "settled") return [t.settled, "ok"];
  if (now() > b.t_end) return [t.closed, "warn"];
  if (b.slotsLeft === 0) return [t.full, "warn"];
  if (now() < b.t_start) return [t.upcoming, "run"];
  return [t.live, "run"];
}
const mine = () => (me ? b.participants.find((p) => p.runner === me) : null);
const myFinish = () => (me ? b.finishers.find((f) => f.runner === me) : null);
const pageUrl = () => `${location.origin}/b/${b.id}`;

function finList() {
  if (!b.finishers.length) return `<p class="hint">${esc(t.nobodyYet)}</p>`;
  return `<ol class="bn-fin">${b.finishers.map((f) => `<li class="${f.paid ? "is-paid" : ""}${f.runner === me ? " is-me" : ""}">
      <span class="n">${f.rank}</span>
      <span><a class="mono" href="${EXPERT}/account/${esc(f.runner)}" target="_blank" rel="noopener" title="${esc(f.runner)}">${esc(short(f.runner))}</a><span class="when">${esc(whenShort(Date.parse(f.at) / 1000))}${f.stamp?.tx ? ` · <a href="${EXPERT}/tx/${esc(f.stamp.tx)}" target="_blank" rel="noopener">${esc(t.stamp)} ✓</a>` : ""}</span></span>
      <span class="amt">${f.amount != null ? (f.amount > 0 ? `+${esc(usd(f.amount))} USDC` : esc(t.late)) : f.paid ? `${esc(usd(b.reward))} USDC · ${esc(t.inSlot)}` : esc(t.late)}</span>
    </li>`).join("")}</ol>`;
}

function settleBox() {
  const s = b.settlement;
  if (s && (s.resolveTx || s.done)) {
    const n = s.paid.length;
    return `<div class="bn-settle"><span class="label">${esc(t.settleTitle)}</span><p><b>${esc(t.settleText(n, usd(b.reward), usd(s.back ?? 0)))}</b></p>
      <p class="hint">${esc(t.fee)}</p>
      <div class="bn-links">${s.disputeTx ? `<a href="${EXPERT}/tx/${esc(s.disputeTx)}" target="_blank" rel="noopener">${esc(t.disputeTx)}</a>` : ""}${s.resolveTx ? `<a href="${EXPERT}/tx/${esc(s.resolveTx)}" target="_blank" rel="noopener">${esc(t.resolveTx)}</a>` : ""}</div></div>`;
  }
  return `<p class="hint">${esc(t.settleWhen(whenShort(b.settleAfter)))}</p>`;
}

function joinPanel() {
  const p = mine(), f = myFinish(), kmS = km(b.goal_m);
  const brand = me && me === b.brand ? `<p class="hint">${esc(t.brandNote)}</p>` : "";
  if (f) {
    const got = f.amount != null ? (f.amount > 0 ? t.youGot(usd(f.amount)) : t.finishedOut(f.rank, b.max)) : f.paid ? t.finishedIn(f.rank) : t.finishedOut(f.rank, b.max);
    return `<aside class="panel dark bn-join">
      <div class="ev-stamp" aria-hidden="true"><span>${logo(26)}</span><b>#${f.rank}</b><small>${esc(short(me))}</small></div>
      <p class="bn-big">${esc(got)}</p>${f.amount > 0 ? `<p class="hint">${esc(t.fee)}</p>` : ""}
      ${trust === false ? `<p class="hint">${esc(t.needTrust)}</p>` : ""}${brand}
    </aside>`;
  }
  const tt = b.mode === "tt", steps = howSteps(), open = b.status === "open" && now() <= b.t_end;
  const joinBtn = (label) => `<button class="btn primary big" id="joinBtn" type="button" ${busy ? "disabled" : ""}>${busy ? `<span class="spin"></span> ${esc(msg)}` : esc(label)}</button>`;
  if (p?.challengeId) {
    // a time trial: the attempt's clock is running, or it stopped short (another attempt)
    const running = tt && p.attemptEnd && now() < p.attemptEnd, again = tt && open && !running && !p.met;
    return `<aside class="panel dark bn-join">
      <div class="kicker">${esc(t.youreIn)} ✓</div>
      <p class="ev-joined">${esc(t.joinedText(p.challengeId))}</p>
      ${p.notSingle ? `<div class="warnbox">${esc(t.notSingle)}</div>` : ""}
      ${running ? `<p class="bn-big">${esc(t.ttRunning(hmS(p.attemptEnd)))}</p>` : again ? `<p class="hint">${esc(t.ttOver)}</p>` : ""}
      <ol class="sh-steps">${steps.slice(1).map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
      ${again ? (ttRoom() ? `${joinBtn(t.ttAgain)}<p class="hint">${esc(t.ttNote(fmtDur(b.time_s)))}</p><div id="joinErr"></div>` : `<p class="hint">${esc(t.ttLate)}</p>`) : ""}
      ${now() <= b.t_end ? `<a class="btn ${again ? "dark" : "primary big"}" href="/">${esc(t.openApp)}</a>` : `<p>${esc(t.ended)}</p>`}
      ${trust === false ? `<p class="hint">${esc(t.needTrust)}</p>` : ""}
      <p class="hint">${esc(t.zk)}</p>${brand}
    </aside>`;
  }
  if (!open) return `<aside class="panel dark bn-join"><h3>${esc(t.ended)}</h3>${brand}<a class="btn dark" href="/">Proof of Run</a></aside>`;
  return `<aside class="panel dark bn-join">
    <div class="kicker">${esc(t.howTitle)}</div>
    <ol class="sh-steps">${steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
    ${tt && !ttRoom() ? `<p class="hint">${esc(t.ttLate)}</p>` : joinBtn(tt ? t.ttStart : t.join)}
    <p class="hint">${esc(tt ? t.ttNote(fmtDur(b.time_s)) : t.joinNote)}</p>${brand}
    <div id="joinErr"></div>
  </aside>`;
}
/** The "how to get paid" steps for this bounty's goal mode. */
function howSteps() {
  const kmS = km(b.goal_m);
  if (b.mode === "tt") return t.howTt(kmS, fmtDur(b.time_s), whenShort(b.t_end));
  return (b.mode === "single" ? t.howSingle : t.how)(kmS, whenShort(b.t_start), whenShort(b.t_end));
}
/** "a cada uno de los primeros 10 corredores que prueben 21,1 km [en una sola carrera | en menos de 1:45:00]". */
function offerText(x, kmS) {
  if (x.mode === "tt") return t.offerTt(x.max, kmS, fmtDur(x.time_s));
  return x.mode === "single" ? t.offerSingle(x.max, kmS) : t.offer(x.max, kmS);
}
/** A time-trial attempt started now ends inside the bounty's window (and the window has opened). */
const ttRoom = () => now() >= b.t_start - TT_LEAD && now() - TT_LEAD + TT_LEAD + b.time_s + TT_MARGIN <= b.t_end;

function drawBounty() {
  const [label, cls] = phase(), kmS = km(b.goal_m), filled = b.max - b.slotsLeft;
  document.title = `${b.name} · ${kmS} km · ${usd(b.reward)} USDC × ${b.max}`;
  $("main").innerHTML = `
    <section class="sh-hero bn-hero">
      <div class="bn-brandline">${brandLogo(b, "lg")}<div><div class="kicker">${esc(t.bounty)} #${b.id} · Proof of Run</div><div class="bn-brandname"${brandStyle(b)}>${esc(b.name)}</div></div></div>
      <h1 class="bn-offer">${esc(usd(b.reward))} <small>USDC</small></h1>
      <p class="sh-by">${esc(offerText(b, kmS))} · <b>${esc(span(b.t_start, b.t_end))}</b></p>
      <div class="ev-tags"><span class="tag ${cls} sh-tag">${esc(label)}</span><span class="tag sh-tag">${esc(t.slotsLeft(b.slotsLeft, b.max))}</span>${b.event ? `<a class="tag sh-tag" href="/e/${b.event.id}">${esc(b.event.name)} ↗</a>` : ""}</div>
    </section>
    <div class="sh-grid">
      <article class="ch sh-card">
        <dl class="meta sh-meta">
          <div><dt>${esc(t.distance)}</dt><dd>${esc(kmS)} km</dd></div>
          <div><dt>${esc(t.window)}</dt><dd>${esc(whenShort(b.t_start))}<br><span class="hint">→ ${esc(whenShort(b.t_end))}</span></dd></div>
          <div><dt>${esc(t.pot)}</dt><dd>${esc(usd(b.total))} USDC</dd></div>
          <div><dt>${esc(t.joined)}</dt><dd>${b.joined}</dd></div>
        </dl>
        ${b.description ? `<p class="bn-rules">${esc(b.description)}</p>` : ""}
        <div class="bn-slots">
          <div class="bn-slots-n"><span class="label">${esc(t.slotsLabel)}</span><span><b>${filled}</b><span class="hint"> / ${b.max}</span></span></div>
          <div class="bn-dots" aria-hidden="true">${Array.from({ length: b.max }, (_, i) => `<i class="${i < filled ? "on" : ""}"></i>`).join("")}</div>
        </div>
        <div class="ev-who"><span class="label">${esc(t.finishers)}</span>${finList()}</div>
        ${settleBox()}
        <div class="sh-runner"><span class="label">${esc(t.by)}</span><a class="mono" href="${EXPERT}/account/${esc(b.brand)}" target="_blank" rel="noopener" title="${esc(b.brand)}">${esc(short(b.brand))}</a></div>
        <div class="bn-links">${b.contractId ? `<a href="${EXPERT}/contract/${esc(b.contractId)}" target="_blank" rel="noopener">${esc(t.escrow)}</a>` : ""}<a href="${EXPERT}/contract/${esc(boot.registry ?? "")}" target="_blank" rel="noopener">${esc(t.registry)}</a></div>
      </article>
      ${joinPanel()}
    </div>
    <section class="sh-cta ev-share">
      <div class="sh-cta-copy"><h2>${esc(b.name)} · ${esc(kmS)} km · ${esc(usd(b.reward))} USDC × ${b.max}</h2></div>
      <div class="sh-cta-btns">
        <button class="btn dark" id="copyBtn" type="button">${esc(t.copy)}</button>
        <a class="btn dark" href="https://wa.me/?text=${encodeURIComponent(`${t.invite(b, kmS)} ${pageUrl()}`)}" target="_blank" rel="noopener">${esc(t.whatsapp)}</a>
      </div>
    </section>`;
  const cb = $("copyBtn");
  cb?.addEventListener("click", async () => {
    try { await copyText(pageUrl()); cb.textContent = t.copied; cb.classList.add("done"); } catch { /* shown below */ }
    setTimeout(() => { cb.textContent = t.copy; cb.classList.remove("done"); }, 2200);
  });
  $("joinBtn")?.addEventListener("click", join);
}

function message(title, text) {
  $("main").innerHTML = `<section class="sh-hero"><div class="kicker">${esc(t.bounty)} #${esc(ID || "?")}</div><h2>${esc(title)}</h2><p class="hint">${esc(text)}</p></section>
    <section class="sh-cta"><div class="sh-cta-btns"><a class="btn primary big" href="/">Proof of Run</a></div></section>`;
}

async function join() {
  if (busy) return;
  busy = true;
  const step = (s) => { msg = s; drawBounty(); };
  try {
    step(t.joining);
    me = await wallet();
    const p = mine();
    // already in (a time trial may start another attempt once the last one's clock stopped)
    if (p?.challengeId && !(b.mode === "tt" && !p.met && !(p.attemptEnd && now() < p.attemptEnd))) { busy = false; return drawBounty(); }
    try { await server.getAccount(me); } catch { step(t.funding); await fetch(`https://friendbot.stellar.org/?addr=${me}`); }
    step(t.joining);
    // a time trial's clock starts now, as in the app's time trial (goals.js ttTerms)
    const terms = b.mode === "tt" ? ttTerms({ goal_m: b.goal_m, time_s: b.time_s, vmax10: b.terms.vmax10 }) : b.terms;
    const tx = await openTx(me, terms, b.escrow);
    const signed = await signXdr(tx.toXDR());
    step(t.opening);
    const { value: challengeId } = await send(signed);
    b = await api("/api/bounties/join", { id: b.id, runner: me, challengeId });
    trust = await hasUsdc(me, b.asset);
    busy = false;
    drawBounty();
  } catch (e) {
    busy = false;
    drawBounty();
    const box = $("joinErr");
    if (box) box.innerHTML = `<div class="errbox">${esc(t.failed + explain(e))}</div>`;
  }
}

// ---------- the create form (/b/new) ----------
const KMS = [5, 10, 21.1, 42.2];
let form = { name: "", logo: "", logoData: "", accent: "", mode: "total", time: "", km: 21.1, reward: 5, max: 10, start: "", end: "", desc: "", eventId: "" }, steps = null;
const MAX_LOGO_FILE = 300 * 1024, MAX_LOGO_SENT = 125_000, LOGO_PX = 256;
/**
 * The logo file → a PNG data URL (JPEG if the PNG is too heavy), at most 256 px, drawn on a canvas. An SVG is drawn as
 * an image (scripts in it never run there) and only its pixels are kept, so no SVG markup ever reaches the server.
 */
async function rasterLogo(file) {
  if (!/^image\/(png|jpeg|svg\+xml)$/.test(file.type)) throw new Error(t.errLogoType);
  if (file.size > MAX_LOGO_FILE) throw new Error(t.errLogoBig);
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error(t.errLogoRead)); i.src = url; });
    const w0 = img.naturalWidth || LOGO_PX, h0 = img.naturalHeight || LOGO_PX, k = Math.min(1, LOGO_PX / Math.max(w0, h0));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    let out = c.toDataURL("image/png");
    if (out.length * 0.75 > MAX_LOGO_SENT) {
      const j = document.createElement("canvas"); j.width = c.width; j.height = c.height;
      const g = j.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, j.width, j.height); g.drawImage(c, 0, 0);
      out = j.toDataURL("image/jpeg", 0.85);
    }
    if (!/^data:image\/(png|jpeg);base64,/.test(out) || out.length * 0.75 > MAX_LOGO_SENT) throw new Error(t.errLogoBig);
    return out;
  } catch (e) { throw e?.name === "SecurityError" ? new Error(t.errLogoRead) : e; }
  finally { URL.revokeObjectURL(url); }
}
/** The preview's logo: the picked image (a data URL made by rasterLogo) or the letters. */
const previewLogo = () => `<span class="bn-logo${form.logoData ? " has-img" : ""}"${form.accent ? ` style="--brand:${form.accent}"` : ""} aria-hidden="true">${form.logoData ? `<img src="${esc(form.logoData)}" alt="">` : esc(form.logo.trim() || "★")}</span>`;
const pad = (n) => String(n).padStart(2, "0");
const localInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
function defaults() {
  const s = new Date(); s.setSeconds(0, 0);
  const e = new Date(s.getTime() + 7 * 86400e3); e.setHours(23, 59, 0, 0);
  form.start = localInput(s); form.end = localInput(e);
}
function problems() {
  const out = [];
  const name = form.name.trim(), lg = [...form.logo.trim()].length;
  if (name.length < 2 || name.length > 40) out.push(t.errName);
  if ((lg < 1 && !form.logoData) || lg > 4) out.push(t.errLogo);
  if (!form.eventId) {
    if (!(form.km >= 1 && form.km <= 1000)) out.push(t.errKm);
    const s = Date.parse(form.start) / 1000, e = Date.parse(form.end) / 1000;
    if (!(e > now() + 60 && e - s >= 600 && e - s <= 31 * 86400)) out.push(t.errWhen);
    const ts = parseDur(form.time);
    if (form.mode === "tt" && !(ts >= 300 && ts <= 86400 && e - s >= ts + TT_LEAD + TT_MARGIN)) out.push(t.errTime);
  }
  if (!(form.reward >= 0.1 && form.reward <= 100)) out.push(t.errReward);
  if (!(Number.isInteger(form.max) && form.max >= 1 && form.max <= 50)) out.push(t.errMax);
  if (form.reward * form.max > 1000) out.push(t.errTotal);
  return out;
}
const totalNew = () => Math.round(form.reward * form.max * 100) / 100;

function previewCard() {
  const kmS = km(Math.round(form.km * 1000)), s = Date.parse(form.start) / 1000, e = Date.parse(form.end) / 1000;
  return `<article class="ch sh-card">
    <div class="bn-brandline">${previewLogo()}<div><div class="kicker">${esc(t.bounty)} · Proof of Run</div><div class="bn-brandname"${form.accent ? ` style="--brand:${form.accent}"` : ""}>${esc(form.name.trim() || "Lucky Run Store")}</div></div></div>
    <div class="bn-offer">${esc(usd(form.reward || 0))} <small>USDC</small></div>
    <p class="sh-by">${esc(offerText({ mode: form.eventId ? "total" : form.mode, max: form.max || 0, time_s: parseDur(form.time) || 0 }, kmS))}${form.eventId ? "" : ` · <b>${esc(Number.isFinite(s) ? dayShort(s) : "?")}–${esc(Number.isFinite(e) ? dayShort(e) : "?")}</b>`}</p>
    <div class="bn-slots"><div class="bn-slots-n"><span class="label">${esc(t.slotsLabel)}</span><span><b>0</b><span class="hint"> / ${form.max || 0}</span></span></div>
      <div class="bn-dots" aria-hidden="true">${Array.from({ length: Math.min(50, form.max || 0) }, () => "<i></i>").join("")}</div></div>
    ${form.desc.trim() ? `<p class="bn-rules">${esc(form.desc.trim())}</p>` : ""}
  </article>`;
}
function summary() {
  const kmS = km(Math.round(form.km * 1000));
  return `${t.sumTotal(esc(usd(totalNew())))} ${t.sumHow(esc(usd(form.reward || 0)), form.max || 0, esc(kmS))}`;
}

function drawNew() {
  document.title = `Proof of Run · ${t.newTitle}`;
  $("main").innerHTML = `
    <section class="sh-hero">
      <div class="kicker">${esc(t.newKicker)}</div>
      <h1 class="bn-offer">${esc(t.newTitle)}</h1>
      <p class="sh-by" style="max-width:62ch">${esc(t.newLead)}</p>
    </section>
    <div class="bn-new">
      <form class="bn-form" id="bnForm" novalidate>
        <div class="bn-row3">
          <label>${esc(t.fBrand)}<input id="fName" maxlength="40" autocomplete="organization" placeholder="Lucky Run Store" value="${esc(form.name)}"></label>
          <label>${esc(form.logoData ? t.fLogoText : t.fLogo)}<input id="fLogo" maxlength="8" placeholder="LRS" value="${esc(form.logo)}"></label>
        </div>
        <div class="bn-row2">
          <label>${esc(t.fLogoImg)}<input type="file" id="fLogoImg" accept="image/png,image/jpeg,image/svg+xml">${form.logoData ? `<button type="button" class="btn link" id="fLogoOff">${esc(t.fLogoRemove)}</button>` : ""}</label>
          <label>${esc(t.fAccent)}<input type="color" id="fAccent" value="${esc(form.accent || "#39ff14")}"></label>
        </div>
        <div class="field" id="modeField"><div class="field-l">${esc(t.fMode)}</div>
          <div class="seg three" role="radiogroup" aria-label="${esc(t.fMode)}">
            ${[["total", t.modeTotal], ["single", t.modeSingle], ["tt", t.modeTt]].map(([v, l]) => `<label><input type="radio" name="bnMode" value="${v}" ${form.mode === v ? "checked" : ""}><span>${esc(l)}</span></label>`).join("")}
          </div>
          <p class="hint" id="modeHelp">${esc(t.modeHelp[form.mode])}</p>
          <label id="timeRow" ${form.mode === "tt" ? "" : "hidden"}>${esc(t.fTime)}<input id="fTime" inputmode="numeric" autocomplete="off" placeholder="1:45" value="${esc(form.time)}"></label>
        </div>
        <div class="field" id="kmField"><div class="field-l">${esc(t.fKm)}</div>
          <div class="chips" id="fKm">${KMS.map((k) => `<button type="button" data-km="${k}" class="${form.km === k ? "on" : ""}">${esc(km(k * 1000))} km</button>`).join("")}
            <label class="custom">${esc(t.fKmCustom)} <input type="number" id="fKmIn" min="1" max="1000" step="0.1" inputmode="decimal" value="${form.km}"></label></div></div>
        <div class="bn-row2">
          <label>${esc(t.fReward)}<input type="number" id="fReward" min="0.1" max="100" step="0.1" inputmode="decimal" value="${form.reward}"></label>
          <label>${esc(t.fMax)}<input type="number" id="fMax" min="1" max="50" step="1" inputmode="numeric" value="${form.max}"></label>
        </div>
        <div class="bn-row2" id="whenRow">
          <label>${esc(t.fStart)}<input type="datetime-local" id="fStart" value="${esc(form.start)}"></label>
          <label>${esc(t.fEnd)}<input type="datetime-local" id="fEnd" value="${esc(form.end)}"></label>
        </div>
        <label>${esc(t.fDesc)}<textarea id="fDesc" maxlength="200" rows="3" placeholder="${esc(t.fDescPh)}">${esc(form.desc)}</textarea></label>
        <details ${form.eventId ? "open" : ""}><summary>${esc(t.fEvent)}</summary>
          <label>${esc(t.fEventId)}<input id="fEvent" inputmode="numeric" placeholder="101" value="${esc(form.eventId)}"></label><p class="hint">${esc(t.fEventHint)}</p></details>
        <div class="summary" id="fSum">${summary()}</div>
        ${steps ? stepper(steps, [["escrow", t.stEscrow, t.stEscrowSub], ["fund", t.stFund, t.stFundSub(usd(totalNew()))], ["pub", t.stPub, t.stPubSub]]) : ""}
        <button class="btn primary wide" id="fGo" type="submit" ${busy ? "disabled" : ""}>${busy ? `<span class="spin"></span> ${esc(msg)}` : esc(t.create(usd(totalNew())))}</button>
        <p class="hint center">${esc(t.createNote)}${me ? ` · ${esc(t.brandIs(short(me)))}` : ""}</p>
        <div id="fErr"></div>
      </form>
      <aside class="bn-preview"><span class="label">${esc(t.preview)}</span><div id="fPrev">${previewCard()}</div></aside>
    </div>`;
  wireNew();
}
function wireNew() {
  const sync = () => {
    $("fPrev").innerHTML = previewCard(); $("fSum").innerHTML = summary();
    if (!busy) $("fGo").textContent = t.create(usd(totalNew()));
    $("whenRow").hidden = Boolean(form.eventId); $("kmField").hidden = Boolean(form.eventId); $("modeField").hidden = Boolean(form.eventId);
    $("timeRow").hidden = form.mode !== "tt"; $("modeHelp").textContent = t.modeHelp[form.mode];
  };
  const on = (id, k, f = (v) => v) => $(id).addEventListener("input", (e) => { form[k] = f(e.target.value); sync(); });
  document.querySelectorAll("input[name=bnMode]").forEach((r) => r.addEventListener("change", () => { form.mode = r.value; sync(); }));
  on("fTime", "time"); on("fAccent", "accent", (v) => (/^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : ""));
  $("fLogoImg").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try { form.logoData = await rasterLogo(f); $("fErr").innerHTML = ""; drawNew(); }
    catch (err) { e.target.value = ""; $("fErr").innerHTML = `<div class="errbox">${esc(err.message)}</div>`; }
  });
  $("fLogoOff")?.addEventListener("click", () => { form.logoData = ""; drawNew(); });
  on("fName", "name"); on("fLogo", "logo"); on("fDesc", "desc"); on("fStart", "start"); on("fEnd", "end"); on("fEvent", "eventId", (v) => v.trim());
  on("fReward", "reward", Number); on("fMax", "max", Number);
  $("fKmIn").addEventListener("input", (e) => { form.km = Number(e.target.value); document.querySelectorAll("#fKm button").forEach((x) => x.classList.toggle("on", Number(x.dataset.km) === form.km)); sync(); });
  $("fKm").addEventListener("click", (e) => { const x = e.target.closest("button[data-km]"); if (!x) return; form.km = Number(x.dataset.km); $("fKmIn").value = form.km; document.querySelectorAll("#fKm button").forEach((y) => y.classList.toggle("on", y === x)); sync(); });
  $("bnForm").addEventListener("submit", (e) => { e.preventDefault(); createBounty(); });
  sync();
}
async function createBounty() {
  if (busy) return;
  const bad = problems();
  if (bad.length) { $("fErr").innerHTML = `<div class="errbox">${bad.map(esc).join("<br>")}</div>`; return; }
  busy = true; steps = {};
  const mark = (k, s) => { steps = { ...steps, [k]: s }; drawNew(); };
  const say = (s) => { msg = s; drawNew(); };
  let cur = "escrow";
  try {
    say(t.joining);
    me = await wallet();
    mark("escrow", "now");
    const body = { brand: me, name: form.name.trim(), logo: form.logo.trim(), description: form.desc.trim(), reward: Number(form.reward), max: Number(form.max) };
    if (form.logoData) body.logoData = form.logoData;
    if (form.accent) body.accent = form.accent;
    if (form.eventId) body.eventId = Number(form.eventId);
    else {
      Object.assign(body, { goal_m: Math.round(form.km * 1000), t_start: Math.floor(Date.parse(form.start) / 1000), t_end: Math.floor(Date.parse(form.end) / 1000), mode: form.mode });
      if (form.mode === "tt") body.time_s = parseDur(form.time);
    }
    const r = await api("/api/bounties", body);
    const sent = await api("/api/tw/send", { signedXdr: await signXdr(r.unsignedTransaction) });
    if (!sent.contractId) throw new Error("Trustless Work did not return the escrow address");
    mark("escrow", "done"); cur = "fund"; mark("fund", "now");
    const f = await api("/api/bounties/fund", { id: r.id, brand: me, contractId: sent.contractId });
    if (f.unsignedTransaction) await api("/api/tw/send", { signedXdr: await signXdr(f.unsignedTransaction) });
    mark("fund", "done"); cur = "pub"; mark("pub", "now");
    const done = await api("/api/bounties/confirm", { id: r.id });
    mark("pub", "done");
    location.href = `/b/${done.id}${q.get("lang") ? `?lang=${q.get("lang")}` : ""}`;
  } catch (e) {
    busy = false;
    if (steps) steps[cur] = "fail";
    drawNew();
    $("fErr").innerHTML = `<div class="errbox">${esc(t.failed + explain(e))}</div>`;
  }
}

// ---------- language ----------
document.documentElement.lang = LANG;
for (const el of document.querySelectorAll("[data-t]")) el.textContent = t[el.dataset.t];
const lb = $("langBtn");
if (lb) { const u = new URLSearchParams(location.search); u.set("lang", t.otherLang); lb.href = `?${u}`; lb.textContent = t.other; lb.setAttribute("aria-label", t.otherLang === "en" ? "English" : "Español"); }

// ---------- load ----------
async function whoAmI() { me = (await W.restore()) ?? me; }
async function refresh() {
  try { b = await api(`/api/bounty?id=${ID}`); if (!busy) drawBounty(); }
  catch (e) {
    if (b) return;
    if (e.status === 400 && /not found/i.test(e.message)) message(t.notFound, t.notFoundText(ID));
    else message(t.error.replace(/: $/, ""), e.message);
  }
}
// a passkey wallet: "Join with Varial" → "Join with your passkey"
W.preferred().then((k) => { W.relabelAll(t, k); if (busy) return; if (IS_NEW) drawNew(); else if (b) drawBounty(); });
if (IS_NEW) {
  defaults();
  drawNew();
  await whoAmI();
  if (me) drawNew();
} else if (!Number.isInteger(ID) || ID <= 0) message(t.notFound, t.notFoundText("?"));
else {
  if (b) drawBounty(); else await refresh();
  await whoAmI();
  if (me && b) { if (mine()) trust = await hasUsdc(me, b.asset); drawBounty(); }
  setInterval(() => { if (document.visibilityState === "visible" && b && !busy) refresh(); }, 30_000);
}
