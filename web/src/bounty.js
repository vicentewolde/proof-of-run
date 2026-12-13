// Brand bounties: the public page of one bounty (/b/<id>) and the form a brand uses to post one (/b/new).
//
// /b/<id>: the brand, the offer ("5 USDC to each of the first 10 runners who prove 21.1 km"), the rules, slots left,
// the finishers in order, and "Join with Varial": one signature opens a registry challenge with the bounty's goal and
// window and the escrow string "bounty:<id>" (no stake). The runner proves runs in the app as usual.
// /b/new: three Varial signatures for the brand: the Trustless Work escrow, the deposit (reward × runners), publish.
import "./style.css";
import { registerSW } from "./pwa.js";
import "./share.css";
import "./event.css";
import "./bounty.css";
import { getAddress, isAllowed, isConnected, requestAccess, getNetwork, signTransaction } from "@stellar/varial-sdk";
import { NETWORK, explain, openTx, send, server } from "./registry.js";
registerSW();

const EXPERT = "https://stellar.expert/explorer/testnet";

// ---------- strings ----------
const T = {
  es: {
    testnet: "Testnet", foot: "Run or Pay · Build Your Bridge · solo testnet", source: "Código ↗", other: "EN", otherLang: "en",
    bounty: "Recompensa", by: "Ofrece", offer: (max, kmS) => `a cada uno de los primeros ${max} corredores que prueben ${kmS} km`,
    distance: "Distancia", window: "Ventana", pot: "Fondo", joined: "Inscritos", rules: "Reglas",
    slotsLeft: (n, max) => `${n} de ${max} cupos libres`, slotsLabel: "Cupos pagados", finishers: "Terminaron", nobodyYet: "Nadie ha terminado todavía. El primero que pruebe la distancia se lleva el cupo #1.",
    upcoming: "Próxima", live: "En curso", closed: "Cerrada · liquidando", settled: "Liquidada", full: "Cupos llenos",
    escrow: "Escrow de Trustless Work ↗", registry: "Registro de carreras ↗",
    howTitle: "Cómo cobrar",
    how: (kmS, from, to) => [`Únete con una firma en Varial (sin depósito).`, `Corre ${kmS} km entre ${from} y ${to}, con cualquier reloj o teléfono. Pueden ser varias carreras.`, "Pruébalo en Run or Pay: sube el GPX o elígelo de Strava. La ruta nunca sale de tu teléfono.", "Si estás entre los primeros en terminar, la marca te paga sola al cerrar la ventana. Y te llevas una estampa."],
    join: "Unirme con Varial", joining: "Aprueba en Varial…", opening: "Registrando tu desafío en Stellar…", funding: "Creando tu cuenta de testnet…",
    joinNote: "Una firma en Varial: abre tu desafío de la recompensa en el registro de carreras. Sin depósito, sin apuesta.",
    youreIn: "Estás dentro", joinedText: (n) => `Tu desafío #${n} de la recompensa está en Stellar.`, openApp: "Abrir Run or Pay para probar la carrera",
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
    invite: (b, kmS) => `${b.name} paga ${usd(b.reward)} USDC a los primeros ${b.max} que prueben ${kmS} km. Únete en Run or Pay:`,
    notFound: "Recompensa no encontrada", notFoundText: (id) => `No hay una recompensa #${id}.`, error: "No se pudo cargar: ",
    zk: "La ruta nunca sale de tu teléfono: solo la prueba llega a Stellar.",
    paidTag: "cobró", inSlot: "en cupo", late: "sin cupo", stamp: "estampa",
    // create
    newKicker: "Para marcas · Run or Pay", newTitle: "Crea una recompensa", newLead: "Paga USDC a los corredores que prueben una distancia. Depositas el total en un escrow de Trustless Work; al cerrar, cada corredor que terminó a tiempo cobra en orden, y lo que sobra vuelve a ti.",
    fBrand: "Nombre de la marca", fLogo: "Logo (1 a 4 letras o un emoji)", fKm: "Distancia", fKmCustom: "km", fReward: "Premio por corredor (USDC)", fMax: "Corredores pagados",
    fStart: "Desde", fEnd: "Hasta", fDesc: "Reglas (opcional)", fDescPh: "Corre la distancia en una o varias salidas. Muestra tu estampa en la tienda y llévate un 10% extra.",
    fEvent: "Asociar a un evento (opcional)", fEventId: "Número del evento", fEventHint: "Toma la distancia y el horario del evento; sus asistentes también cuentan.",
    sumTotal: (t) => `Depositas <b>${t} USDC</b> en un escrow de Trustless Work.`, sumHow: (r, max, kmS) => `Los primeros <b>${max}</b> que prueben <b>${kmS} km</b> cobran <b>${r} USDC</b> cada uno. Lo que no se cobre vuelve a tu wallet.`,
    create: (t) => `Depositar ${t} USDC y publicar`, createNote: "Tres firmas en Varial: el escrow, el depósito y la publicación. Run or Pay nunca toca la plata.",
    stEscrow: "Crear el escrow", stEscrowSub: "Trustless Work, con tus reglas en el contrato", stFund: "Depositar el fondo", stFundSub: (t) => `${t} USDC entran al escrow`, stPub: "Publicar", stPubSub: "La página de la recompensa queda en línea",
    preview: "Así se verá", connect: "Conectar Varial", brandIs: (a) => `Marca: ${a}`,
    errName: "Ponle nombre a la marca (2 a 40 caracteres).", errLogo: "El logo va de 1 a 4 caracteres.", errKm: "La distancia va de 1 a 1000 km.", errReward: "El premio va de 0,10 a 100 USDC.", errMax: "De 1 a 50 corredores.", errTotal: "El total no puede pasar de 1000 USDC.", errWhen: "La ventana debe durar entre 10 minutos y 31 días, y terminar en el futuro.",
  },
  en: {
    testnet: "Testnet", foot: "Run or Pay · Build Your Bridge · testnet only", source: "Source ↗", other: "ES", otherLang: "es",
    bounty: "Bounty", by: "Offered by", offer: (max, kmS) => `to each of the first ${max} runners who prove ${kmS} km`,
    distance: "Distance", window: "Window", pot: "Pot", joined: "Joined", rules: "Rules",
    slotsLeft: (n, max) => `${n} of ${max} slots left`, slotsLabel: "Paid slots", finishers: "Finishers", nobodyYet: "Nobody has finished yet. The first to prove the distance takes slot #1.",
    upcoming: "Upcoming", live: "On now", closed: "Closed · settling", settled: "Settled", full: "Slots full",
    escrow: "Trustless Work escrow ↗", registry: "Run registry ↗",
    howTitle: "How to get paid",
    how: (kmS, from, to) => ["Join with one Varial signature (no deposit).", `Run ${kmS} km between ${from} and ${to}, with any watch or phone. It can take several runs.`, "Prove it in Run or Pay: upload the GPX or pick it from Strava. The route never leaves your phone.", "If you are among the first to finish, the brand pays you on its own when the window closes. Plus a stamp."],
    join: "Join with Varial", joining: "Approve in Varial…", opening: "Registering your challenge on Stellar…", funding: "Creating your testnet account…",
    joinNote: "One signature in Varial: it opens your bounty challenge in the run registry. No deposit, no stake.",
    youreIn: "You're in", joinedText: (n) => `Your bounty challenge #${n} is on Stellar.`, openApp: "Open Run or Pay to prove the run",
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
    invite: (b, kmS) => `${b.name} pays ${usd(b.reward)} USDC to the first ${b.max} who prove ${kmS} km. Join on Run or Pay:`,
    notFound: "Bounty not found", notFoundText: (id) => `There is no bounty #${id}.`, error: "Could not load it: ",
    zk: "Your route never leaves your phone: only the proof reaches Stellar.",
    paidTag: "paid", inSlot: "in a slot", late: "no slot", stamp: "stamp",
    newKicker: "For brands · Run or Pay", newTitle: "Post a bounty", newLead: "Pay USDC to runners who prove a distance. You deposit the total into a Trustless Work escrow; when the window closes, each runner who finished in time is paid in order, and the rest comes back to you.",
    fBrand: "Brand name", fLogo: "Logo (1 to 4 letters or an emoji)", fKm: "Distance", fKmCustom: "km", fReward: "Reward per runner (USDC)", fMax: "Paid runners",
    fStart: "From", fEnd: "Until", fDesc: "Rules (optional)", fDescPh: "Run the distance in one or more runs. Show your stamp at the store for an extra 10% off.",
    fEvent: "Attach to an event (optional)", fEventId: "Event number", fEventHint: "Takes the event's distance and time; its attendees count too.",
    sumTotal: (t) => `You deposit <b>${t} USDC</b> into a Trustless Work escrow.`, sumHow: (r, max, kmS) => `The first <b>${max}</b> who prove <b>${kmS} km</b> get <b>${r} USDC</b> each. Whatever is not claimed comes back to your wallet.`,
    create: (t) => `Deposit ${t} USDC and publish`, createNote: "Three signatures in Varial: the escrow, the deposit and publishing. Run or Pay never touches the money.",
    stEscrow: "Create the escrow", stEscrowSub: "Trustless Work, with your rules in the contract", stFund: "Deposit the pot", stFundSub: (t) => `${t} USDC into the escrow`, stPub: "Publish", stPubSub: "The bounty page goes live",
    preview: "Preview", connect: "Connect Varial", brandIs: (a) => `Brand: ${a}`,
    errName: "Give the brand a name (2 to 40 characters).", errLogo: "The logo is 1 to 4 characters.", errKm: "The distance is 1 to 1000 km.", errReward: "The reward is 0.10 to 100 USDC.", errMax: "1 to 50 runners.", errTotal: "The total cannot pass 1000 USDC.", errWhen: "The window must last between 10 minutes and 31 days, and end in the future.",
  },
};
const q = new URLSearchParams(location.search);
const LANG = ["es", "en"].includes(q.get("lang")) ? q.get("lang") : /^es\b/i.test(navigator.language ?? "") ? "es" : "en";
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
const logo = (s) => `<svg viewBox="0 0 32 32" width="${s}" height="${s}"><rect width="32" height="32" rx="7" fill="currentColor"/><path d="M9 22l5-12 4 7 2-3 3 8" stroke="#050810" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error ?? `HTTP ${r.status}`), { status: r.status });
  return j;
}
async function wallet() {
  let c;
  try { c = await isConnected(); } catch { c = { isConnected: false }; }
  if (!c.isConnected) throw new Error(t.noWallet);
  const a = await requestAccess();
  if (a.error) throw new Error(a.error.message ?? t.declined);
  const n = await getNetwork();
  if (n.networkPassphrase !== NETWORK) throw new Error(t.wrongNet);
  return a.address;
}
async function signXdr(x) {
  const r = await signTransaction(x, { networkPassphrase: NETWORK, address: me });
  if (r.error) throw new Error(/reject|declin|denied/i.test(r.error.message ?? "") ? t.declined : r.error.message ?? t.declined);
  return r.signedTxXdr;
}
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
  if (p?.challengeId) {
    return `<aside class="panel dark bn-join">
      <div class="kicker">${esc(t.youreIn)} ✓</div>
      <p class="ev-joined">${esc(t.joinedText(p.challengeId))}</p>
      <ol class="sh-steps">${t.how(kmS, whenShort(b.t_start), whenShort(b.t_end)).slice(1).map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
      ${now() <= b.t_end ? `<a class="btn primary big" href="/">${esc(t.openApp)}</a>` : `<p>${esc(t.ended)}</p>`}
      ${trust === false ? `<p class="hint">${esc(t.needTrust)}</p>` : ""}
      <p class="hint">${esc(t.zk)}</p>${brand}
    </aside>`;
  }
  if (now() > b.t_end || b.status !== "open") return `<aside class="panel dark bn-join"><h3>${esc(t.ended)}</h3>${brand}<a class="btn dark" href="/">Run or Pay</a></aside>`;
  return `<aside class="panel dark bn-join">
    <div class="kicker">${esc(t.howTitle)}</div>
    <ol class="sh-steps">${t.how(kmS, whenShort(b.t_start), whenShort(b.t_end)).map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
    <button class="btn primary big" id="joinBtn" type="button" ${busy ? "disabled" : ""}>${busy ? `<span class="spin"></span> ${esc(msg)}` : esc(t.join)}</button>
    <p class="hint">${esc(t.joinNote)}</p>${brand}
    <div id="joinErr"></div>
  </aside>`;
}

function drawBounty() {
  const [label, cls] = phase(), kmS = km(b.goal_m), filled = b.max - b.slotsLeft;
  document.title = `${b.name} · ${kmS} km · ${usd(b.reward)} USDC × ${b.max}`;
  $("main").innerHTML = `
    <section class="sh-hero bn-hero">
      <div class="bn-brandline"><span class="bn-logo lg" aria-hidden="true">${esc(b.logo)}</span><div><div class="kicker">${esc(t.bounty)} #${b.id} · Run or Pay</div><div class="bn-brandname">${esc(b.name)}</div></div></div>
      <h1 class="bn-offer">${esc(usd(b.reward))} <small>USDC</small></h1>
      <p class="sh-by">${esc(t.offer(b.max, kmS))} · <b>${esc(span(b.t_start, b.t_end))}</b></p>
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
    <section class="sh-cta"><div class="sh-cta-btns"><a class="btn primary big" href="/">Run or Pay</a></div></section>`;
}

async function join() {
  if (busy) return;
  busy = true;
  const step = (s) => { msg = s; drawBounty(); };
  try {
    step(t.joining);
    me = await wallet();
    if (mine()?.challengeId) { busy = false; return drawBounty(); }
    try { await server.getAccount(me); } catch { step(t.funding); await fetch(`https://friendbot.stellar.org/?addr=${me}`); }
    step(t.joining);
    const tx = await openTx(me, b.terms, b.escrow);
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
let form = { name: "", logo: "", km: 21.1, reward: 5, max: 10, start: "", end: "", desc: "", eventId: "" }, steps = null;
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
  if (lg < 1 || lg > 4) out.push(t.errLogo);
  if (!form.eventId) {
    if (!(form.km >= 1 && form.km <= 1000)) out.push(t.errKm);
    const s = Date.parse(form.start) / 1000, e = Date.parse(form.end) / 1000;
    if (!(e > now() + 60 && e - s >= 600 && e - s <= 31 * 86400)) out.push(t.errWhen);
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
    <div class="bn-brandline"><span class="bn-logo" aria-hidden="true">${esc(form.logo.trim() || "★")}</span><div><div class="kicker">${esc(t.bounty)} · Run or Pay</div><div class="bn-brandname">${esc(form.name.trim() || "Lucky Run Store")}</div></div></div>
    <div class="bn-offer">${esc(usd(form.reward || 0))} <small>USDC</small></div>
    <p class="sh-by">${esc(t.offer(form.max || 0, kmS))}${form.eventId ? "" : ` · <b>${esc(Number.isFinite(s) ? dayShort(s) : "?")}–${esc(Number.isFinite(e) ? dayShort(e) : "?")}</b>`}</p>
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
  document.title = `Run or Pay · ${t.newTitle}`;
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
          <label>${esc(t.fLogo)}<input id="fLogo" maxlength="8" placeholder="LRS" value="${esc(form.logo)}"></label>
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
    $("whenRow").hidden = Boolean(form.eventId); $("kmField").hidden = Boolean(form.eventId);
  };
  const on = (id, k, f = (v) => v) => $(id).addEventListener("input", (e) => { form[k] = f(e.target.value); sync(); });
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
    if (form.eventId) body.eventId = Number(form.eventId);
    else Object.assign(body, { goal_m: Math.round(form.km * 1000), t_start: Math.floor(Date.parse(form.start) / 1000), t_end: Math.floor(Date.parse(form.end) / 1000) });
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
async function whoAmI() {
  try {
    if ((await isConnected()).isConnected && (await isAllowed()).isAllowed) {
      const a = await getAddress();
      if (!a.error && a.address) me = a.address;
    }
  } catch { /* not connected yet */ }
}
async function refresh() {
  try { b = await api(`/api/bounty?id=${ID}`); if (!busy) drawBounty(); }
  catch (e) {
    if (b) return;
    if (e.status === 400 && /not found/i.test(e.message)) message(t.notFound, t.notFoundText(ID));
    else message(t.error.replace(/: $/, ""), e.message);
  }
}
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
