// The invite page of one event (/e/<id>?code=…): what, when, where, who is going, and "Join with Varial". Joining
// opens a registry challenge for the event (goal = the distance, window = the event, escrow string "event:<id>"):
// one signature, no stake. The runner then proves the run in the app, and the server mints the attendance stamp.
// A club-pool event (a stake per participant) takes three signatures: the runner's own Trustless Work escrow, the
// deposit, and the registry challenge pointing at that escrow. After the event the judge settles the pool.
import { pickLang } from "./lang-pick.js";
import "./style.css";
import "./topbar.js"; // back to the app, "Mi agenda", "Mi pasaporte"
import "./share.css";
import "./event.css";
import * as W from "./wallet.js";
import { explain, openTx, send, server } from "./registry.js";
import { registerSW } from "./pwa.js";
import { apiJson } from "./net.js";
import { fillNames, who } from "./names.js";
import { shareSheet } from "./social.js";
import { mapsLinks, showPlace } from "./place-map.js";
import { medalFoot, medalFor, medalSvg } from "./medal.js";
registerSW();

const EXPERT = "https://stellar.expert/explorer/testnet";

// ---------- strings ----------
const T = {
  es: {
    testnet: "Testnet", foot: "Proof of Run · Build Your Bridge · solo testnet", source: "Código ↗", other: "EN", otherLang: "en",
    race: "Carrera", social: "Salida social", marathon: "Maratón", trail: "Trail", club: "Entrenamiento de club", event: "Evento",
    collect: "El coleccionable de este evento", collectHint: "Cada asistente se lleva esta medalla, numerada y guardada en Stellar para siempre.",
    yours: (n, of) => `Tu coleccionable · #${n} de ${of}`, doorTitle: "Check-in en el lugar", doorText: (p) => `Ve${p ? ` a ${p}` : ""} y escanea el QR de quien organiza: te llevas el coleccionable, sin probar nada más.`,
    doorBtn: "Hacer check-in", doorScanned: "Escaneaste el QR de la puerta", doorDone: "¡Estás! Tu coleccionable ya es tuyo.", doorWorking: "Haciendo check-in…",
    when: "Cuándo", where: "Dónde", distance: "Distancia", going: "Van", organizer: "Organiza",
    counts: (a, b) => `Cuenta lo que corras entre ${a} y ${b}`,
    mapsOpen: "Abrir en Google Maps", directions: "Cómo llegar",
    goingN: (n) => (n === 1 ? "1 corredor" : `${n} corredores`), nobody: "Todavía nadie. Sé el primero.",
    stamped: "con estampa", who: "Quiénes van",
    join: "Unirme con Varial", joining: "Aprueba en Varial…", opening: "Registrando tu desafío en Stellar…", funding: "Creando tu cuenta de testnet…",
    joinNote: "Una firma en Varial: abre tu desafío del evento en el registro de carreras. Sin depósito, sin apuesta.",
    joined: "Estás dentro", joinedText: (n) => `Tu desafío #${n} del evento está en Stellar.`,
    howTitle: "Cómo hacer check-in",
    how: (km, from, to) => [`Corre ${km} km entre ${from} y ${to}, con cualquier reloj o teléfono.`, "Abre Proof of Run: el evento aparece en «Tus desafíos». Sube el GPX, elígelo de Strava o prueba con una muestra.", "Tu navegador hace la prueba de conocimiento cero y Stellar la verifica. La estampa de asistencia llega sola."],
    openApp: "Abrir Proof of Run", stampTitle: "Coleccionado ✓", stampText: "Probaste la carrera. Tu estampa de asistencia es tuya para siempre.", stampPending: "Probaste la carrera. Tu estampa se acuña apenas el contrato esté desplegado.",
    ended: "Este evento terminó.", live: "En curso", upcoming: "Próximo", over: "Terminado",
    noWallet: "Varial no está instalada en este navegador. Instálala desde varialwallet.com, pásala a Testnet y vuelve.",
    wrongNet: "Varial está en otra red. Abre Varial → Settings → Network → Testnet y vuelve a intentar.",
    declined: "Rechazaste la firma en Varial.", failed: "No se pudo unir: ",
    copy: "Copiar invitación", share: "Compartir invitación", copied: "¡Link copiado!", copyFail: "No se pudo copiar: ", whatsapp: "WhatsApp",
    invite: (line) => `Corre conmigo: ${line}. Únete en Proof of Run:`,
    locked: "Evento privado", lockedText: "Este evento solo se abre con su link de invitación. Pídeselo a quien organiza.",
    notFound: "Evento no encontrado", notFoundText: (id) => `No hay un evento #${id}.`, error: "No se pudo cargar el evento: ",
    zk: "La ruta nunca sale de tu teléfono: solo la prueba llega a Stellar.",
    pool: "Pozo del club", poolTag: (n) => `Pozo · ${n} USDC`,
    poolLine: (n, k) => `Pozo: ${n} USDC cada uno · ${k === 1 ? "1 dentro" : `${k} dentro`} · quienes terminan se reparten las apuestas de quienes no terminan`,
    poolNobody: "Si nadie termina, cada apuesta vuelve a su corredor.",
    poolWhen: (w) => `El pozo se liquida solo el ${w}, una hora después del cierre, para que todos alcancen a subir su carrera.`,
    poolSettling: "Liquidando el pozo en Stellar…",
    poolSettled: (f, each, back, from) => `Pozo liquidado: ${f === 1 ? "1 corredor terminó y se llevó" : `${f} corredores terminaron y se llevaron`} ${each} USDC${f === 1 ? "" : " cada uno"} (${back} de vuelta + ${from} del pozo).`,
    poolAllFinished: "Pozo liquidado: todos terminaron, así que cada uno recuperó su apuesta.",
    poolNoneFinished: "Pozo liquidado: nadie terminó, así que cada apuesta volvió a su corredor.",
    youGot: (total, back, from) => `Recibiste ${total} USDC: tus ${back} de vuelta + ${from} del pozo.`,
    youBack: (n) => `Recuperaste tus ${n} USDC.`,
    youRefund: (n) => `Nadie terminó: tus ${n} USDC volvieron a tu wallet.`,
    youMissed: (n, f) => `No terminaste: tus ${n} USDC se repartieron entre ${f === 1 ? "el corredor que terminó" : `los ${f} que terminaron`}.`,
    fee: "Trustless Work cobra 0,3% en cada pago.",
    staked: (n) => `Tus ${n} USDC están en tu escrow de Trustless Work. Termina la carrera y los recuperas, más tu parte del pozo.`,
    joinPool: (n) => `Unirme y apostar ${n} USDC`,
    joinNotePool: (n) => `Tres firmas en Varial: tu propio escrow de Trustless Work, el depósito de ${n} USDC y tu desafío del evento. Proof of Run nunca toca la plata.`,
    stEscrow: "Crear tu escrow", stEscrowSub: "Trustless Work: solo tú puedes recuperarlo",
    stFund: "Depositar la apuesta", stFundSub: (n) => `${n} USDC entran al escrow`,
    stOpen: "Registrar en la cadena", stOpenSub: "Tu desafío del evento en el registro de carreras",
    needUsdc: (n) => `Necesitas ${n} USDC en testnet. Abre Proof of Run, conecta Varial y usa «Conseguir USDC de prueba».`,
    missed: "no terminó",
  },
  en: {
    testnet: "Testnet", foot: "Proof of Run · Build Your Bridge · testnet only", source: "Source ↗", other: "ES", otherLang: "es",
    race: "Race", social: "Social run", marathon: "Marathon", trail: "Trail run", club: "Club training", event: "Event",
    collect: "This event's collectible", collectHint: "Everyone who shows up takes this medal home, numbered and kept on Stellar for good.",
    yours: (n, of) => `Your collectible · #${n} of ${of}`, doorTitle: "Check in at the meeting point", doorText: (p) => `Go${p ? ` to ${p}` : ""} and scan the organizer's QR: the collectible is yours, nothing else to prove.`,
    doorBtn: "Check in", doorScanned: "You scanned the door QR", doorDone: "You're in! The collectible is yours.", doorWorking: "Checking in…",
    when: "When", where: "Where", distance: "Distance", going: "Going", organizer: "Organizer",
    counts: (a, b) => `Counts what you run between ${a} and ${b}`,
    mapsOpen: "Open in Google Maps", directions: "Directions",
    goingN: (n) => `${n} runner${n === 1 ? "" : "s"}`, nobody: "Nobody yet. Be the first.",
    stamped: "stamped", who: "Who is going",
    join: "Join with Varial", joining: "Approve in Varial…", opening: "Registering your challenge on Stellar…", funding: "Creating your testnet account…",
    joinNote: "One signature in Varial: it opens your event challenge in the run registry. No deposit, no stake.",
    joined: "You're in", joinedText: (n) => `Your event challenge #${n} is on Stellar.`,
    howTitle: "How to check in",
    how: (km, from, to) => [`Run ${km} km between ${from} and ${to}, with any watch or phone.`, "Open Proof of Run: the event shows up under \"Your challenges\". Upload the GPX, pick it from Strava, or try a sample.", "Your browser makes the zero-knowledge proof and Stellar verifies it. The attendance stamp arrives on its own."],
    openApp: "Open Proof of Run", stampTitle: "Collected ✓", stampText: "You proved the run. The attendance stamp is yours for good.", stampPending: "You proved the run. Your stamp is minted as soon as the contract is deployed.",
    ended: "This event has ended.", live: "On now", upcoming: "Upcoming", over: "Over",
    noWallet: "Varial is not installed in this browser. Install it from varialwallet.com, switch it to Testnet, and come back.",
    wrongNet: "Varial is on another network. Open Varial → Settings → Network → Testnet, then try again.",
    declined: "You declined the signature in Varial.", failed: "Could not join: ",
    copy: "Copy invite", share: "Share invite", copied: "Link copied!", copyFail: "Could not copy: ", whatsapp: "WhatsApp",
    invite: (line) => `Run with me: ${line}. Join on Proof of Run:`,
    locked: "Private event", lockedText: "This event only opens with its invite link. Ask the organizer for it.",
    notFound: "Event not found", notFoundText: (id) => `There is no event #${id}.`, error: "Could not load the event: ",
    zk: "Your route never leaves your phone: only the proof reaches Stellar.",
    pool: "Club pool", poolTag: (n) => `Pool · ${n} USDC`,
    poolLine: (n, k) => `Pool: ${n} USDC each · ${k} joined · finishers split the stakes of those who don't finish`,
    poolNobody: "If nobody finishes, every stake goes back to its runner.",
    poolWhen: (w) => `The pool settles on its own on ${w}, an hour after the end, so everyone can upload their run.`,
    poolSettling: "Settling the pool on Stellar…",
    poolSettled: (f, each, back, from) => `Pool settled: ${f === 1 ? "1 runner finished and got" : `${f} runners finished and got`} ${each} USDC${f === 1 ? "" : " each"} (${back} back + ${from} from the pool).`,
    poolAllFinished: "Pool settled: everyone finished, so everyone got their stake back.",
    poolNoneFinished: "Pool settled: nobody finished, so every stake went back to its runner.",
    youGot: (total, back, from) => `You got ${total} USDC: your ${back} back + ${from} from the pool.`,
    youBack: (n) => `You got your ${n} USDC back.`,
    youRefund: (n) => `Nobody finished: your ${n} USDC went back to your wallet.`,
    youMissed: (n, f) => `You did not finish: your ${n} USDC was split among ${f === 1 ? "the runner who finished" : `the ${f} who finished`}.`,
    fee: "Trustless Work keeps 0.3% of each payment.",
    staked: (n) => `Your ${n} USDC is in your own Trustless Work escrow. Finish the run to get it back, plus your share of the pool.`,
    joinPool: (n) => `Join and stake ${n} USDC`,
    joinNotePool: (n) => `Three signatures in Varial: your own Trustless Work escrow, the ${n} USDC deposit, and your event challenge. Proof of Run never touches the money.`,
    stEscrow: "Create your escrow", stEscrowSub: "Trustless Work: only you can get it back",
    stFund: "Deposit the stake", stFundSub: (n) => `${n} USDC into the escrow`,
    stOpen: "Register on chain", stOpenSub: "Your event challenge in the run registry",
    needUsdc: (n) => `You need ${n} USDC on testnet. Open Proof of Run, connect Varial and use "Get test USDC".`,
    missed: "did not finish",
  },
};
const q = new URLSearchParams(location.search);
const LANG = pickLang();
const t = T[LANG];
// a passkey wallet: "Join with Varial" → "Join with your passkey"
W.preferred().then((k) => { W.relabelAll(t, k); if (ev && !busy && !boot.locked) draw(); });
const LOCALE = LANG === "es" ? "es-CL" : "en-US";

// ---------- data ----------
let boot = {};
try { boot = JSON.parse(document.getElementById("boot")?.textContent ?? "{}") ?? {}; } catch { boot = {}; }
const ID = Number(boot.id ?? /^\/e\/(\d+)/.exec(location.pathname)?.[1] ?? q.get("id"));
const CODE = q.get("code") ?? "";
const DOOR = /^[0-9a-f]{8}$/.test(q.get("door") ?? "") ? q.get("door") : null; // scanned the organizer's check-in QR
let ev = boot.event ?? null, me = null, busy = false, msg = "", steps = null; // steps: the pool join stepper

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const km = (m) => (m / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const now = () => Date.now() / 1000;
const usd = (n) => Number(n).toLocaleString(LOCALE, { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 });
const tz = () => (ev?.tz ? { timeZone: ev.tz } : {});
const fmt = (s, o) => new Date(s * 1000).toLocaleString(LOCALE, { ...o, ...tz() }).replace(/\./g, "");
const dayLong = (s) => fmt(s, { weekday: "long", day: "numeric", month: "long" });
const hm = (s) => fmt(s, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const whenShort = (s) => fmt(s, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).replace(/,/g, "");
/** The meeting time (an all-day or all-week event keeps it apart from the window that counts). */
const meetAt = () => ev.meet ?? ev.starts;
/** The end of the window: just the time on the same day, else day and time. */
const untilText = () => (fmt(ev.starts, { day: "numeric", month: "numeric" }) === fmt(ev.ends, { day: "numeric", month: "numeric" }) ? hm(ev.ends) : whenShort(ev.ends));
const countsText = () => t.counts(whenShort(ev.starts), untilText());
const line = () => [t[ev.kind], `${km(ev.distance_m)} km`, whenShort(meetAt()), ev.place].filter(Boolean).join(" · ");
// the link people share: with the invite code for a private event, without ?lang so each reads it in their language
const inviteUrl = () => `${location.origin}/e/${ID}${ev && !ev.public && (ev.code || CODE) ? `?code=${encodeURIComponent(ev.code || CODE)}` : ""}`;
const logo = (s) => `<svg viewBox="0 0 32 32" width="${s}" height="${s}"><rect width="32" height="32" rx="7" fill="currentColor"/><circle cx="6.1" cy="18.2" r="2.1" fill="#050810"/><path d="M6.1 18.2C8.3 14.1 10.6 14.1 12.2 16.6L15 21.4 25.9 9" stroke="#050810" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function phase() {
  if (now() > ev.ends) return [t.over, "warn"];
  if (now() >= ev.starts) return [t.live, "run"];
  return [t.upcoming, "run"];
}
const mine = () => (me ? ev.attendees.find((a) => a.runner === me) : null);

// ---------- club pool ----------
/** The pool's state in one or two sentences: before, while and after settling. */
function poolText() {
  const p = ev.pool;
  if (p.settled) {
    if (!p.finishers) return [t.poolNoneFinished];
    if (!p.missed) return [t.poolAllFinished];
    const x = p.perFinisher;
    return [t.poolSettled(p.finishers, usd(x.total), usd(x.back), usd(x.fromPool)), t.fee];
  }
  if (p.settling) return [t.poolSettling];
  return [t.poolLine(usd(p.stake), p.staked), `${t.poolNobody} ${now() < p.settleAfter ? t.poolWhen(whenShort(p.settleAfter)) : ""}`.trim()];
}
/** This runner's result once the pool is settled, or null. */
function payoutText(a) {
  const x = a?.payout;
  if (!x) return null;
  if (x.outcome === "refund") return t.youRefund(usd(x.back));
  if (x.outcome === "missed") return t.youMissed(usd(x.lost), x.to);
  return x.fromPool ? t.youGot(usd(x.total), usd(x.back), usd(x.fromPool)) : t.youBack(usd(x.back));
}
function poolBox() {
  if (!ev.pool) return "";
  const [a, b] = poolText();
  return `<div class="ev-pool${ev.pool.settled ? " is-settled" : ""}"><span class="label">${esc(t.pool)}</span><p><b>${esc(a)}</b></p>${b ? `<p class="hint">${esc(b)}</p>` : ""}</div>`;
}
function stepper() {
  if (!steps) return "";
  const li = (k, b, sub) => `<li data-s="${k}" class="${steps[k] ?? ""}"><b>${esc(b)}</b><span>${esc(sub)}</span></li>`;
  return `<ol class="stepper compact ev-steps">${li("escrow", t.stEscrow, t.stEscrowSub)}${li("fund", t.stFund, t.stFundSub(usd(ev.stake)))}${li("open", t.stOpen, t.stOpenSub)}</ol>`;
}
const resultNote = (a) => { const r = payoutText(a); return r ? `<p class="ev-payout${a.payout.outcome === "missed" ? " is-missed" : ""}">${esc(r)}</p>` : ""; };

// ---------- drawing ----------
const medal = (o = {}) => medalSvg({ medal: medalFor(ev), name: ev.name, bottom: medalFoot({ date: meetAt(), distance_m: ev.distance_m, locale: LOCALE }), ...o });
/** The door check-in panel (social runs, club trainings): scan the organizer's QR, get the collectible. */
function doorPanel() {
  return `<aside class="panel dark ev-join ev-door">
    <div class="kicker">${esc(DOOR ? t.doorScanned : t.doorTitle)}</div>
    <div class="ev-medal sm">${medal({ locked: !DOOR })}</div>
    <p>${esc(t.doorText(ev.place))}</p>
    ${DOOR ? `<button class="btn primary big" id="doorBtn" type="button" ${busy ? "disabled" : ""}>${busy ? `<span class="spin"></span> ${esc(msg)}` : esc(t.doorBtn)}</button><div id="joinErr"></div>` : ""}
  </aside>`;
}
async function doorIn() {
  if (busy) return;
  busy = true;
  try {
    step(t.doorWorking);
    me = await wallet();
    try { await server.getAccount(me); } catch { await fetch(`https://friendbot.stellar.org/?addr=${me}`); }
    step(t.doorWorking);
    const r = await api("/api/events/door/checkin", { id: ID, code: CODE || ev.code, runner: me, door: DOOR });
    ev = r.event;
    busy = false;
    history.replaceState(null, "", inviteUrl());
    draw();
    document.querySelector(".ev-join.is-stamped .medal")?.classList.add("medal-pop");
  } catch (e) {
    busy = false; draw();
    const box = $("joinErr");
    if (box) box.innerHTML = `<div class="errbox">${esc(t.failed + explain(e))}</div>`;
  }
}

function joinPanel() {
  const a = mine();
  if (a?.stamped) {
    return `<aside class="panel dark ev-join is-stamped">
      <div class="ev-medal">${medal({ edition: a.edition, total: ev.count ?? ev.attendees.length })}</div>
      <div class="kicker">${esc(t.yours(a.edition ?? "?", ev.count ?? ev.attendees.length))}</div>
      <h2>${esc(a.via === "door" ? t.doorDone : t.stampTitle)}</h2><p>${esc(a.stamped.pending ? t.stampPending : a.via === "door" ? t.collectHint : t.stampText)}</p>
      ${ev.pool ? resultNote(a) || `<p>${esc(ev.pool.settling ? t.poolSettling : t.staked(usd(ev.stake)))}</p>` : ""}
      ${a.stamped.tx ? `<a class="hint" href="${EXPERT}/tx/${esc(a.stamped.tx)}" target="_blank" rel="noopener">Stellar Expert ↗</a>` : ""}
    </aside>`;
  }
  if (a?.challengeId) {
    return `<aside class="panel dark ev-join">
      <div class="kicker">${esc(t.joined)} ✓</div>
      <p class="ev-joined">${esc(t.joinedText(a.challengeId))}</p>
      ${ev.pool ? resultNote(a) || `<p>${esc(ev.pool.settling ? t.poolSettling : t.staked(usd(ev.stake)))}</p>` : ""}
      ${a.payout ? "" : `<h3>${esc(t.howTitle)}</h3>
      <ol class="sh-steps">${t.how(km(ev.distance_m), whenShort(ev.starts), untilText()).map((x) => `<li>${esc(x)}</li>`).join("")}</ol>`}
      <a class="btn ${a.payout ? "dark" : "primary big"}" href="/">${esc(t.openApp)}</a>
      <p class="hint">${esc(t.zk)}</p>
    </aside>`;
  }
  if (ev.door && (DOOR || !a?.challengeId) && now() <= ev.ends + 3600 && !ev.pool) return doorPanel();
  if (now() > ev.ends) return `<aside class="panel dark ev-join"><h3>${esc(t.ended)}</h3>${ev.pool ? resultNote(a) : ""}<a class="btn dark" href="/">${esc(t.openApp)}</a></aside>`;
  const label = ev.pool ? t.joinPool(usd(ev.stake)) : t.join;
  return `<aside class="panel dark ev-join">
    <div class="kicker">${esc(t.howTitle)}</div>
    <ol class="sh-steps">${t.how(km(ev.distance_m), whenShort(ev.starts), untilText()).map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
    ${stepper()}
    <button class="btn primary big" id="joinBtn" type="button" ${busy ? "disabled" : ""}>${busy ? `<span class="spin"></span> ${esc(msg)}` : esc(label)}</button>
    <p class="hint">${esc(ev.pool ? t.joinNotePool(usd(ev.stake)) : t.joinNote)}</p>
    <div id="joinErr"></div>
  </aside>`;
}

/** "7.50 USDC" / "−5" next to a runner once the pool is settled. */
function payChip(a) {
  const x = a.payout;
  if (!x) return "";
  if (x.outcome === "missed") return `<span class="ev-pay is-missed" title="${esc(t.missed)}">−${esc(usd(x.lost))}</span>`;
  return `<span class="ev-pay">${esc(usd(x.total))} USDC</span>`;
}

function draw() {
  const [label, cls] = phase();
  const people = ev.attendees.length
    ? `<ul class="ev-people">${ev.attendees.map((a) => `<li class="${a.stamped ? "is-stamped" : ""}${a.runner === me ? " is-me" : ""}${a.payout?.outcome === "missed" ? " is-missed" : ""}">${who(a.runner, { link: `/p/${a.runner}` })}${a.stamped ? `<span class="ev-mark" title="${esc(t.stamped)}">✓</span>` : ""}${payChip(a)}</li>`).join("")}</ul>`
    : `<p class="hint">${esc(t.nobody)}</p>`;
  $("main").innerHTML = `
    <section class="sh-hero ev-hero">
      <div class="kicker">${esc(t[ev.kind] ?? t.event)} #${ev.id} · Proof of Run</div>
      <h1 class="ev-name">${esc(ev.name)}</h1>
      <p class="sh-by"><b>${esc(km(ev.distance_m))} km</b> · ${esc(whenShort(meetAt()))}${ev.place ? ` · ${esc(ev.place)}` : ""}</p>
      <p class="hint ev-counts">${esc(countsText())}</p>
      <div class="ev-tags"><span class="tag ${cls} sh-tag">${esc(label)}</span>${ev.pool ? `<span class="tag ok sh-tag">${esc(t.poolTag(usd(ev.stake)))}</span>` : ""}</div>
      ${mine()?.stamped ? "" : `<figure class="ev-collect"><div class="ev-medal">${medal()}</div><figcaption><b>${esc(t.collect)}</b><span>${esc(t.collectHint)}</span></figcaption></figure>`}
    </section>
    <div class="sh-grid">
      <article class="ch sh-card ev-card">
        <div class="ev-dist"><span class="sh-proven">${esc(km(ev.distance_m))}</span><span class="hint">km · ${esc(t[ev.kind])}</span></div>
        <dl class="meta sh-meta">
          <div><dt>${esc(t.when)}</dt><dd>${esc(dayLong(meetAt()))} · ${esc(hm(meetAt()))}<br><span class="hint">${esc(countsText())}</span></dd></div>
          <div><dt>${esc(t.where)}</dt><dd>${esc(ev.place || "—")}</dd></div>
          <div><dt>${esc(t.distance)}</dt><dd>${esc(km(ev.distance_m))} km</dd></div>
          <div><dt>${esc(t.going)}</dt><dd>${esc(t.goingN(ev.count ?? ev.attendees.length))}</dd></div>
        </dl>
        ${ev.geo ? `<div class="ev-place"><div id="evMapBox"></div>${ev.geo.address ? `<p class="ev-addr">${esc(ev.geo.address)}</p>` : ""}
          <div class="row"><a class="btn sm dark" href="${esc(mapsLinks(ev.geo).open)}" target="_blank" rel="noopener">${esc(t.mapsOpen)}</a><a class="btn sm ghost" href="${esc(mapsLinks(ev.geo).directions)}" target="_blank" rel="noopener">${esc(t.directions)}</a></div></div>` : ""}
        ${poolBox()}
        ${ev.description ? `<p class="ev-desc">${esc(ev.description)}</p>` : ""}
        <div class="sh-runner"><span class="label">${esc(t.organizer)}</span>${who(ev.organizer, { link: `/p/${ev.organizer}` })}</div>
        <div class="ev-who"><span class="label">${esc(t.who)}</span>${people}</div>
      </article>
      ${joinPanel()}
    </div>
    <section class="sh-cta ev-share">
      <div class="sh-cta-copy"><h2>${esc(line())}</h2></div>
      <div class="sh-cta-btns">
        <button class="btn dark" id="copyBtn" type="button">${esc(t.copy)}</button>
        <a class="btn dark" id="waBtn" href="https://wa.me/?text=${encodeURIComponent(`${t.invite(line())} ${inviteUrl()}`)}" target="_blank" rel="noopener">${esc(t.whatsapp)}</a>
      </div>
    </section>`;
  wire();
}

function message(title, text) {
  $("main").innerHTML = `<section class="sh-hero"><div class="kicker">${esc(t.event)} #${esc(ID || "?")}</div><h2>${esc(title)}</h2><p class="hint">${esc(text)}</p></section>
    <section class="sh-cta"><div class="sh-cta-btns"><a class="btn primary big" href="/">${esc(t.openApp)}</a></div></section>`;
}

function wire() {
  if (ev?.geo) showPlace($("evMapBox"), ev.geo).catch(() => { $("evMapBox")?.remove(); });
  const cb = $("copyBtn");
  if (cb) cb.textContent = t.share;
  // the share sheet (web/src/social.js): networks, copy, and an Instagram story of the event
  cb?.addEventListener("click", () => shareSheet({ url: inviteUrl(), title: document.title, lang: LANG, text: t.invite(line()),
    story: ev ? { kicker: `${t[ev.kind] ?? t.event} #${ev.id} · Proof of Run`, who: ev.name, big: km(ev.distance_m), unit: "KM",
      line: `${whenShort(meetAt())}${ev.place ? ` · ${ev.place}` : ""}`, progress: null, status: t.goingN(ev.count ?? ev.attendees.length), url: inviteUrl() } : null }));
  fillNames($("main"));
  $("joinBtn")?.addEventListener("click", join);
  $("doorBtn")?.addEventListener("click", doorIn);
}

// ---------- joining ----------
const api = (path, body) => apiJson(path, body); // GETs retried once on 502/503/504 (net.js)
/** Varial or a passkey (web/src/wallet.js); a new passkey account is funded on testnet, with test USDC for a pool. */
const wallet = () => W.connect(undefined, { usdc: ev?.pool?.asset, onStep: step });
function step(text) { msg = text; draw(); }
function mark(k, state) { steps = { ...(steps ?? {}), [k]: state }; draw(); }
const signXdr = (x) => W.sign(x);
/** USDC on the runner's classic account (0 without a trustline). */
async function usdcOf(address) {
  const r = await fetch(`https://horizon-testnet.stellar.org/accounts/${address}`);
  if (!r.ok) return 0;
  const j = await r.json();
  const b = (j.balances ?? []).find((x) => x.asset_code === ev.pool.asset.code && x.asset_issuer === ev.pool.asset.issuer);
  return b ? Number(b.balance) : 0;
}
/** Club pool: the runner's own escrow (deploy, then deposit), two signatures. Returns its contract id. */
async function stakeIn() {
  steps = {};
  const body = { id: ID, code: CODE || ev.code, runner: me };
  mark("escrow", "now");
  const r = await api("/api/events/pool/escrow", body);
  let contractId = r.contractId;
  const funded = Boolean(r.funded);
  if (!funded && (await usdcOf(me)) < ev.stake) throw new Error(t.needUsdc(usd(ev.stake)));
  if (r.unsignedTransaction) {
    const sent = await api("/api/tw/send", { signedXdr: await signXdr(r.unsignedTransaction) });
    contractId = sent.contractId;
    if (!contractId) throw new Error("Trustless Work did not return the escrow address");
  }
  mark("escrow", "done");
  mark("fund", "now");
  if (!funded) {
    const f = await api("/api/events/pool/fund", { ...body, contractId });
    if (f.unsignedTransaction) await api("/api/tw/send", { signedXdr: await signXdr(f.unsignedTransaction) });
  }
  mark("fund", "done");
  return contractId;
}

async function join() {
  if (busy) return;
  busy = true;
  try {
    step(t.joining);
    me = await wallet();
    if (mine()?.challengeId) { busy = false; return draw(); }
    // a brand-new testnet account does not exist yet: friendbot creates it so it can sign
    try { await server.getAccount(me); } catch { step(t.funding); await fetch(`https://friendbot.stellar.org/?addr=${me}`); }
    step(t.joining);
    const escrow = ev.pool ? await stakeIn() : ev.escrow;
    if (ev.pool) mark("open", "now");
    const tx = await openTx(me, ev.terms, escrow);
    const signed = await signXdr(tx.toXDR());
    step(t.opening);
    const { value: challengeId } = await send(signed);
    ev = await api("/api/events/join", { id: ID, code: CODE || ev.code, runner: me, challengeId });
    busy = false; steps = null;
    draw();
  } catch (e) {
    busy = false;
    if (steps) for (const k of ["escrow", "fund", "open"]) if (steps[k] === "now") steps[k] = "fail";
    draw();
    const box = $("joinErr");
    if (box) box.innerHTML = `<div class="errbox">${esc(t.failed + explain(e))}</div>`;
  }
}

// ---------- language ----------
document.documentElement.lang = LANG;
for (const el of document.querySelectorAll("[data-t]")) el.textContent = t[el.dataset.t];
const lb = $("langBtn");
if (lb) { const u = new URLSearchParams(location.search); u.set("lang", t.otherLang); lb.href = `?${u}`; lb.textContent = t.other; lb.setAttribute("aria-label", t.otherLang === "en" ? "English" : "Español"); }

// ---------- load ----------
async function refresh() {
  try { ev = await api(`/api/event?id=${ID}&code=${encodeURIComponent(CODE)}`); if (!busy) draw(); }
  catch (e) {
    if (ev) return;
    if (/invite link/i.test(e.message)) message(t.locked, t.lockedText);
    else if (/not found/i.test(e.message)) message(t.notFound, t.notFoundText(ID));
    else message(t.error.replace(/: $/, ""), e.message);
  }
}
if (!Number.isInteger(ID) || ID <= 0) message(t.notFound, t.notFoundText("?"));
else if (boot.locked) message(t.locked, t.lockedText);
else {
  if (ev) draw(); else await refresh();
  // a wallet that already allowed this site: show "you're in" or the stamp without a click
  try {
    if (ev && (me = await W.restore())) draw();
  } catch { /* not connected yet */ }
  setInterval(() => { if (document.visibilityState === "visible" && ev && !busy) refresh(); }, 30_000);
}
