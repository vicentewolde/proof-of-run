// The invite page of one event (/e/<id>?code=…): what, when, where, who is going, and "Join with Varial". Joining
// opens a registry challenge for the event (goal = the distance, window = the event, escrow string "event:<id>"):
// one signature, no stake. The runner then proves the run in the app, and the server mints the attendance stamp.
import "./style.css";
import "./share.css";
import "./event.css";
import { getAddress, isAllowed, isConnected, requestAccess, getNetwork, signTransaction } from "@stellar/varial-sdk";
import { NETWORK, explain, openTx, send, server } from "./registry.js";

const EXPERT = "https://stellar.expert/explorer/testnet";

// ---------- strings ----------
const T = {
  es: {
    testnet: "Testnet", foot: "Run or Pay · Build Your Bridge · solo testnet", source: "Código ↗", other: "EN", otherLang: "en",
    race: "Carrera", social: "Salida social", event: "Evento",
    when: "Cuándo", where: "Dónde", distance: "Distancia", going: "Van", organizer: "Organiza",
    goingN: (n) => (n === 1 ? "1 corredor" : `${n} corredores`), nobody: "Todavía nadie. Sé el primero.",
    stamped: "con estampa", who: "Quiénes van",
    join: "Unirme con Varial", joining: "Aprueba en Varial…", opening: "Registrando tu desafío en Stellar…", funding: "Creando tu cuenta de testnet…",
    joinNote: "Una firma en Varial: abre tu desafío del evento en el registro de carreras. Sin depósito, sin apuesta.",
    joined: "Estás dentro", joinedText: (n) => `Tu desafío #${n} del evento está en Stellar.`,
    howTitle: "Cómo hacer check-in",
    how: (km, from, to) => [`Corre ${km} km entre ${from} y ${to}, con cualquier reloj o teléfono.`, "Abre Run or Pay: el evento aparece en «Tus desafíos». Sube el GPX, elígelo de Strava o prueba con una muestra.", "Tu navegador hace la prueba de conocimiento cero y Stellar la verifica. La estampa de asistencia llega sola."],
    openApp: "Abrir Run or Pay", stampTitle: "Estampa ✓", stampText: "Probaste la carrera. Tu estampa de asistencia es tuya para siempre.", stampPending: "Probaste la carrera. Tu estampa se acuña apenas el contrato esté desplegado.",
    ended: "Este evento terminó.", live: "En curso", upcoming: "Próximo", over: "Terminado",
    noWallet: "Varial no está instalada en este navegador. Instálala desde varialwallet.com, pásala a Testnet y vuelve.",
    wrongNet: "Varial está en otra red. Abre Varial → Settings → Network → Testnet y vuelve a intentar.",
    declined: "Rechazaste la firma en Varial.", failed: "No se pudo unir: ",
    copy: "Copiar invitación", copied: "¡Link copiado!", copyFail: "No se pudo copiar: ", whatsapp: "WhatsApp",
    invite: (line) => `Corre conmigo: ${line}. Únete en Run or Pay:`,
    locked: "Evento privado", lockedText: "Este evento solo se abre con su link de invitación. Pídeselo a quien organiza.",
    notFound: "Evento no encontrado", notFoundText: (id) => `No hay un evento #${id}.`, error: "No se pudo cargar el evento: ",
    zk: "La ruta nunca sale de tu teléfono: solo la prueba llega a Stellar.",
  },
  en: {
    testnet: "Testnet", foot: "Run or Pay · Build Your Bridge · testnet only", source: "Source ↗", other: "ES", otherLang: "es",
    race: "Race", social: "Social run", event: "Event",
    when: "When", where: "Where", distance: "Distance", going: "Going", organizer: "Organizer",
    goingN: (n) => `${n} runner${n === 1 ? "" : "s"}`, nobody: "Nobody yet. Be the first.",
    stamped: "stamped", who: "Who is going",
    join: "Join with Varial", joining: "Approve in Varial…", opening: "Registering your challenge on Stellar…", funding: "Creating your testnet account…",
    joinNote: "One signature in Varial: it opens your event challenge in the run registry. No deposit, no stake.",
    joined: "You're in", joinedText: (n) => `Your event challenge #${n} is on Stellar.`,
    howTitle: "How to check in",
    how: (km, from, to) => [`Run ${km} km between ${from} and ${to}, with any watch or phone.`, "Open Run or Pay: the event shows up under \"Your challenges\". Upload the GPX, pick it from Strava, or try a sample.", "Your browser makes the zero-knowledge proof and Stellar verifies it. The attendance stamp arrives on its own."],
    openApp: "Open Run or Pay", stampTitle: "Stamp ✓", stampText: "You proved the run. The attendance stamp is yours for good.", stampPending: "You proved the run. Your stamp is minted as soon as the contract is deployed.",
    ended: "This event has ended.", live: "On now", upcoming: "Upcoming", over: "Over",
    noWallet: "Varial is not installed in this browser. Install it from varialwallet.com, switch it to Testnet, and come back.",
    wrongNet: "Varial is on another network. Open Varial → Settings → Network → Testnet, then try again.",
    declined: "You declined the signature in Varial.", failed: "Could not join: ",
    copy: "Copy invite", copied: "Link copied!", copyFail: "Could not copy: ", whatsapp: "WhatsApp",
    invite: (line) => `Run with me: ${line}. Join on Run or Pay:`,
    locked: "Private event", lockedText: "This event only opens with its invite link. Ask the organizer for it.",
    notFound: "Event not found", notFoundText: (id) => `There is no event #${id}.`, error: "Could not load the event: ",
    zk: "Your route never leaves your phone: only the proof reaches Stellar.",
  },
};
const q = new URLSearchParams(location.search);
const LANG = ["es", "en"].includes(q.get("lang")) ? q.get("lang") : /^es\b/i.test(navigator.language ?? "") ? "es" : "en";
const t = T[LANG];
const LOCALE = LANG === "es" ? "es-CL" : "en-US";

// ---------- data ----------
let boot = {};
try { boot = JSON.parse(document.getElementById("boot")?.textContent ?? "{}") ?? {}; } catch { boot = {}; }
const ID = Number(boot.id ?? /^\/e\/(\d+)/.exec(location.pathname)?.[1] ?? q.get("id"));
const CODE = q.get("code") ?? "";
let ev = boot.event ?? null, me = null, busy = false, msg = "";

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const km = (m) => (m / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const now = () => Date.now() / 1000;
const tz = () => (ev?.tz ? { timeZone: ev.tz } : {});
const fmt = (s, o) => new Date(s * 1000).toLocaleString(LOCALE, { ...o, ...tz() }).replace(/\./g, "");
const dayLong = (s) => fmt(s, { weekday: "long", day: "numeric", month: "long" });
const hm = (s) => fmt(s, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const whenShort = (s) => fmt(s, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).replace(/,/g, "");
const line = () => [t[ev.kind], `${km(ev.distance_m)} km`, whenShort(ev.starts), ev.place].filter(Boolean).join(" · ");
// the link people share: with the invite code for a private event, without ?lang so each reads it in their language
const inviteUrl = () => `${location.origin}/e/${ID}${ev && !ev.public && (ev.code || CODE) ? `?code=${encodeURIComponent(ev.code || CODE)}` : ""}`;
const logo = (s) => `<svg viewBox="0 0 32 32" width="${s}" height="${s}"><rect width="32" height="32" rx="7" fill="currentColor"/><path d="M9 22l5-12 4 7 2-3 3 8" stroke="#050810" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function phase() {
  if (now() > ev.ends) return [t.over, "warn"];
  if (now() >= ev.starts) return [t.live, "run"];
  return [t.upcoming, "run"];
}
const mine = () => (me ? ev.attendees.find((a) => a.runner === me) : null);

// ---------- drawing ----------
function joinPanel() {
  const a = mine();
  if (a?.stamped) {
    return `<aside class="panel dark ev-join is-stamped">
      <div class="ev-stamp" aria-hidden="true"><span>${logo(26)}</span><b>${esc(t.stampTitle)}</b><small>${esc(short(me))}</small></div>
      <h2>${esc(t.stampTitle)}</h2><p>${esc(a.stamped.pending ? t.stampPending : t.stampText)}</p>
      ${a.stamped.tx ? `<a class="hint" href="${EXPERT}/tx/${esc(a.stamped.tx)}" target="_blank" rel="noopener">Stellar Expert ↗</a>` : ""}
    </aside>`;
  }
  if (a?.challengeId) {
    return `<aside class="panel dark ev-join">
      <div class="kicker">${esc(t.joined)} ✓</div>
      <p class="ev-joined">${esc(t.joinedText(a.challengeId))}</p>
      <h3>${esc(t.howTitle)}</h3>
      <ol class="sh-steps">${t.how(km(ev.distance_m), whenShort(ev.starts), hm(ev.ends)).map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
      <a class="btn primary big" href="/">${esc(t.openApp)}</a>
      <p class="hint">${esc(t.zk)}</p>
    </aside>`;
  }
  if (now() > ev.ends) return `<aside class="panel dark ev-join"><h3>${esc(t.ended)}</h3><a class="btn dark" href="/">${esc(t.openApp)}</a></aside>`;
  return `<aside class="panel dark ev-join">
    <div class="kicker">${esc(t.howTitle)}</div>
    <ol class="sh-steps">${t.how(km(ev.distance_m), whenShort(ev.starts), hm(ev.ends)).map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
    <button class="btn primary big" id="joinBtn" type="button" ${busy ? "disabled" : ""}>${busy ? `<span class="spin"></span> ${esc(msg)}` : esc(t.join)}</button>
    <p class="hint">${esc(t.joinNote)}</p>
    <div id="joinErr"></div>
  </aside>`;
}

function draw() {
  const [label, cls] = phase();
  const people = ev.attendees.length
    ? `<ul class="ev-people">${ev.attendees.map((a) => `<li class="${a.stamped ? "is-stamped" : ""}${a.runner === me ? " is-me" : ""}"><a class="mono" href="${EXPERT}/account/${esc(a.runner)}" target="_blank" rel="noopener" title="${esc(a.runner)}">${esc(short(a.runner))}</a>${a.stamped ? `<span class="ev-mark" title="${esc(t.stamped)}">✓</span>` : ""}</li>`).join("")}</ul>`
    : `<p class="hint">${esc(t.nobody)}</p>`;
  $("main").innerHTML = `
    <section class="sh-hero ev-hero">
      <div class="kicker">${esc(t[ev.kind] ?? t.event)} #${ev.id} · Run or Pay</div>
      <h1 class="ev-name">${esc(ev.name)}</h1>
      <p class="sh-by"><b>${esc(km(ev.distance_m))} km</b> · ${esc(whenShort(ev.starts))}${ev.place ? ` · ${esc(ev.place)}` : ""}</p>
      <span class="tag ${cls} sh-tag">${esc(label)}</span>
    </section>
    <div class="sh-grid">
      <article class="ch sh-card ev-card">
        <div class="ev-dist"><span class="sh-proven">${esc(km(ev.distance_m))}</span><span class="hint">km · ${esc(t[ev.kind])}</span></div>
        <dl class="meta sh-meta">
          <div><dt>${esc(t.when)}</dt><dd>${esc(dayLong(ev.starts))}<br><span class="hint">${esc(hm(ev.starts))}–${esc(hm(ev.ends))}${ev.ends - ev.starts > 86400 ? ` (${esc(fmt(ev.ends, { day: "numeric", month: "short" }))})` : ""}</span></dd></div>
          <div><dt>${esc(t.where)}</dt><dd>${esc(ev.place || "—")}</dd></div>
          <div><dt>${esc(t.distance)}</dt><dd>${esc(km(ev.distance_m))} km</dd></div>
          <div><dt>${esc(t.going)}</dt><dd>${esc(t.goingN(ev.count ?? ev.attendees.length))}</dd></div>
        </dl>
        ${ev.description ? `<p class="ev-desc">${esc(ev.description)}</p>` : ""}
        <div class="sh-runner"><span class="label">${esc(t.organizer)}</span><a class="mono" href="${EXPERT}/account/${esc(ev.organizer)}" target="_blank" rel="noopener" title="${esc(ev.organizer)}">${esc(short(ev.organizer))}</a></div>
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
    try { await copyText(inviteUrl()); cb.textContent = t.copied; cb.classList.add("done"); }
    catch (e) { cb.textContent = t.copyFail + e.message; }
    setTimeout(() => { cb.textContent = t.copy; cb.classList.remove("done"); }, 2200);
  });
  $("joinBtn")?.addEventListener("click", join);
}

// ---------- joining ----------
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
function step(text) { msg = text; draw(); }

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
    const tx = await openTx(me, ev.terms, ev.escrow);
    const r = await signTransaction(tx.toXDR(), { networkPassphrase: NETWORK, address: me });
    if (r.error) throw new Error(/reject|declin|denied/i.test(r.error.message ?? "") ? t.declined : r.error.message ?? t.declined);
    step(t.opening);
    const { value: challengeId } = await send(r.signedTxXdr);
    ev = await api("/api/events/join", { id: ID, code: CODE || ev.code, runner: me, challengeId });
    busy = false;
    draw();
  } catch (e) {
    busy = false;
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
    if (ev && (await isConnected()).isConnected && (await isAllowed()).isAllowed) {
      const a = await getAddress();
      if (!a.error && a.address) { me = a.address; draw(); }
    }
  } catch { /* not connected yet */ }
  setInterval(() => { if (document.visibilityState === "visible" && ev && !busy) refresh(); }, 30_000);
}
