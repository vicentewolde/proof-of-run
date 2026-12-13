// The public page of one challenge (/c/<id>): goal, progress, stake, and a finisher certificate once the goal is met.
// The server fills in Open Graph tags and a #boot JSON (the challenge, cached 30 s); this script draws it and keeps
// it fresh from /api/challenge. Only the "Sponsor this run" panel uses a wallet: Varial and the Stellar SDK are loaded
// on demand, when a visitor sponsors or asks for test USDC.
import "./style.css";
import { registerSW } from "./pwa.js";
import "./share.css";
import { challengeTag, goalLabel } from "./goals.js";
registerSW();

const EXPERT = "https://stellar.expert/explorer/testnet";
const FALLBACK_REGISTRY = "CDEX6HMZ35POWVDAQH6IDALPEFQNIEPCPOI3FWCMS4JM5WV5GTVKY2UI";

// ---------- strings ----------
const T = {
  es: {
    testnet: "Testnet", foot: "Run or Pay · Build Your Bridge · solo testnet", source: "Código ↗", other: "EN", otherLang: "en",
    challenge: "Desafío", by: "antes del", runner: "Corredor",
    st_released: "Meta cumplida · depósito devuelto", st_resolved_cause: "No cumplida · depósito donado", st_resolved_pool: "No cumplida · depósito al fondo",
    st_disputed: "No cumplida · esperando al testigo", st_met: "Meta cumplida · liberando", st_passed: "Plazo vencido", st_running: "En curso",
    proven: "km probados", of: "de", stake: "En juego", runs: "Carreras", time: "Tiempo", ifMissed: "Si no cumple",
    ended: "terminado", settled: "cerrado", minLeft: (n) => `quedan ${n} min`, hLeft: (n) => `quedan ${n} h`, dLeft: (n) => `${n === 1 ? "queda 1 día" : `quedan ${n} días`}`,
    pool: "Pozo del club", cause: "Una causa",
    noteRunning: (goal, by, amt, to) => `Si no prueba ${goal} km antes del ${by}, los ${amt} USDC van ${to}.`,
    noteMet: (amt) => `Meta cumplida. Los ${amt} USDC vuelven al corredor.`,
    noteReleased: (amt) => `Meta cumplida. Los ${amt} USDC volvieron al corredor (Trustless Work cobra 0,3%).`,
    noteDisputed: (to) => `El plazo venció antes de la meta. El testigo envía el depósito ${to}.`,
    noteResolved: (to) => `El plazo venció antes de la meta. El depósito se fue ${to}.`,
    toPool: "al pozo del club", toCause: "a la causa",
    escrow: "Escrow ↗", registry: "Registro de carreras ↗", account: "Ver cuenta ↗",
    howTitle: "Cómo funciona",
    how: ["El depósito queda en un escrow de Trustless Work, no en manos de nadie.", "Cada carrera se prueba en el navegador con una prueba de conocimiento cero.", "Un contrato en Stellar la verifica. La ruta nunca sale del teléfono."],
    ctaTitle: "¿Y tú?", ctaText: "Apuesta por tu propia meta. Si corres, recuperas tu plata.", cta: "Crea tu propio desafío",
    copy: "Copiar link", copied: "¡Link copiado!", share: "Compartir", copyFail: "No se pudo copiar: ",
    certTitle: "Certificado · Run or Pay", certLead: "Se certifica que", certDid: "completó", certIn: (n) => `en ${n} carrera${n === 1 ? "" : "s"} · meta`,
    certVerified: "Verificado en Stellar con una prueba de conocimiento cero",
    certPrivate: "La ruta nunca se reveló: ni un solo punto GPS salió de su teléfono.",
    certDate: "Fecha", certNo: "Desafío", certSeal: "verificado", certMotto: "Tu distancia. Verificada. Para siempre.",
    print: "Imprimir / PDF",
    notFound: "Desafío no encontrado", notFoundText: (id) => `No hay un desafío #${id} en el registro.`, error: "No se pudo cargar el desafío: ",
    sponKicker: "Patrocinio por km", sponTitle: "Patrocina esta carrera",
    sponLead: "Pon USDC por cada km que el corredor pruebe. Al cierre, la causa recibe km × tarifa (hasta tu tope) y el resto vuelve a ti.",
    sponRate: "Por km", sponCap: "Tope", sponCause: "Para la causa",
    sponIf: (k, n) => `Si el corredor corre ${k} km, la causa recibe ${n} USDC.`,
    sponHow: (cap) => `Depositas ${cap} USDC en un escrow de Trustless Work. Lo que no se use vuelve a ti.`,
    sponNote: "Mensaje (opcional)", sponNotePh: "¡Vamos! Cada km cuenta", sponBtn: "Patrocinar con Varial", sponTwo: "Dos firmas: crear el escrow y depositar.",
    sponFaucet: "Obtener USDC de prueba",
    sponConnect: "Conectando Varial…", sponSign1: "Firma 1 de 2: crear el escrow…", sponSign2: "Firma 2 de 2: depositar…", sponSaving: "Guardando el patrocinio…",
    sponDone: (n) => `¡Listo! Tus ${n} USDC están en el escrow. La causa cobra al cierre del desafío.`,
    sponLow: (have, cap) => `Tienes ${have} USDC y el tope es ${cap}. Toma USDC de prueba primero.`,
    sponFailed: "No se pudo patrocinar: ",
    sponList: "Patrocinadores", sponNone: "Nadie patrocina todavía. Sé el primero.",
    sponTotal: (n, max) => `${n} ${n === 1 ? "patrocinador" : "patrocinadores"} · hasta ${max} USDC para la causa`,
    sponTotalPaid: (n, paid) => `${n} ${n === 1 ? "patrocinador" : "patrocinadores"} · ${paid} USDC pagados a la causa`,
    sponPledge: (rate, cap) => `${rate} USDC/km · tope ${cap} USDC`,
    sponNow: (n) => `Lleva ${n} USDC para la causa`,
    sponPaid: (n) => `Pagó ${n} USDC a la causa`, sponBack: (n) => `${n} USDC volvieron al patrocinador`, sponTx: "Tx ↗",
    sponClosed: "Este desafío ya cerró: no recibe nuevos patrocinios.",
    noWallet: "Varial no está instalada en este navegador. Instálala desde varialwallet.com, pásala a Testnet y vuelve.",
    wrongNet: "Varial está en otra red. Abre Varial → Settings → Network → Testnet.", declined: "rechazaste la firma en Varial",
    fauWorking: "Preparando USDC de prueba…", fauDone: (n) => `Tienes ${n} USDC de prueba.`, fauFail: "No se pudo obtener USDC de prueba: ",
    you: "tú",
  },
  en: {
    testnet: "Testnet", foot: "Run or Pay · Build Your Bridge · testnet only", source: "Source ↗", other: "ES", otherLang: "es",
    challenge: "Challenge", by: "by", runner: "Runner",
    st_released: "Met · stake returned", st_resolved_cause: "Missed · stake donated", st_resolved_pool: "Missed · stake to the pool",
    st_disputed: "Missed · waiting for witness", st_met: "Goal met · releasing", st_passed: "Deadline passed", st_running: "Running",
    proven: "km proven", of: "of", stake: "At stake", runs: "Runs", time: "Time", ifMissed: "If missed",
    ended: "ended", settled: "settled", minLeft: (n) => `${n} min left`, hLeft: (n) => `${n} h left`, dLeft: (n) => `${n} day${n === 1 ? "" : "s"} left`,
    pool: "Club pool", cause: "A cause",
    noteRunning: (goal, by, amt, to) => `If ${goal} km are not proven by ${by}, the ${amt} USDC go ${to}.`,
    noteMet: (amt) => `Goal met. The ${amt} USDC go back to the runner.`,
    noteReleased: (amt) => `Goal met. The ${amt} USDC went back to the runner (Trustless Work keeps 0.3%).`,
    noteDisputed: (to) => `The deadline passed short of the goal. The witness sends the stake ${to}.`,
    noteResolved: (to) => `The deadline passed short of the goal. The stake went ${to}.`,
    toPool: "to the club pool", toCause: "to the cause",
    escrow: "Escrow ↗", registry: "Run registry ↗", account: "See account ↗",
    howTitle: "How it works",
    how: ["The stake sits in a Trustless Work escrow, not in anyone's pocket.", "Each run is proven in the browser with a zero-knowledge proof.", "A Stellar contract verifies it. The route never leaves the phone."],
    ctaTitle: "Your turn", ctaText: "Put money on your own goal. Run it, and you get it back.", cta: "Create your own challenge",
    copy: "Copy link", copied: "Link copied!", share: "Share", copyFail: "Could not copy: ",
    certTitle: "Certificate · Run or Pay", certLead: "This certifies that", certDid: "completed", certIn: (n) => `in ${n} run${n === 1 ? "" : "s"} · goal`,
    certVerified: "Verified on Stellar with a zero-knowledge proof",
    certPrivate: "The route was never revealed: not a single GPS point left the runner's phone.",
    certDate: "Date", certNo: "Challenge", certSeal: "verified", certMotto: "Your distance. Verified. Forever.",
    print: "Print / PDF",
    notFound: "Challenge not found", notFoundText: (id) => `There is no challenge #${id} in the registry.`, error: "Could not load the challenge: ",
    sponKicker: "Sponsor per km", sponTitle: "Sponsor this run",
    sponLead: "Pledge USDC for every km the runner proves. When the challenge closes, the cause gets km × rate (up to your cap) and the rest comes back to you.",
    sponRate: "Per km", sponCap: "Cap", sponCause: "For the cause",
    sponIf: (k, n) => `If the runner runs ${k} km, the cause gets ${n} USDC.`,
    sponHow: (cap) => `You deposit ${cap} USDC into a Trustless Work escrow. Whatever is not earned comes back to you.`,
    sponNote: "Message (optional)", sponNotePh: "Go! Every km counts", sponBtn: "Sponsor with Varial", sponTwo: "Two signatures: create the escrow, then deposit.",
    sponFaucet: "Get test USDC",
    sponConnect: "Connecting Varial…", sponSign1: "Signature 1 of 2: create the escrow…", sponSign2: "Signature 2 of 2: deposit…", sponSaving: "Saving the pledge…",
    sponDone: (n) => `Done! Your ${n} USDC are in the escrow. The cause is paid when the challenge closes.`,
    sponLow: (have, cap) => `You have ${have} USDC and the cap is ${cap}. Get test USDC first.`,
    sponFailed: "Could not sponsor: ",
    sponList: "Sponsors", sponNone: "No sponsors yet. Be the first.",
    sponTotal: (n, max) => `${n} sponsor${n === 1 ? "" : "s"} · up to ${max} USDC for the cause`,
    sponTotalPaid: (n, paid) => `${n} sponsor${n === 1 ? "" : "s"} · ${paid} USDC paid to the cause`,
    sponPledge: (rate, cap) => `${rate} USDC/km · cap ${cap} USDC`,
    sponNow: (n) => `${n} USDC earned for the cause so far`,
    sponPaid: (n) => `Paid ${n} USDC to the cause`, sponBack: (n) => `${n} USDC back to the sponsor`, sponTx: "Tx ↗",
    sponClosed: "This challenge has closed: it takes no new sponsors.",
    noWallet: "Varial is not installed in this browser. Install it from varialwallet.com, switch it to Testnet, and come back.",
    wrongNet: "Varial is on another network. Open Varial → Settings → Network → Testnet.", declined: "you declined the signature in Varial",
    fauWorking: "Getting test USDC…", fauDone: (n) => `You have ${n} test USDC.`, fauFail: "Could not get test USDC: ",
    you: "you",
  },
};
const q = new URLSearchParams(location.search);
const LANG = ["es", "en"].includes(q.get("lang")) ? q.get("lang") : /^es\b/i.test(navigator.language ?? "") ? "es" : "en";
const t = T[LANG];
const LOCALE = LANG === "es" ? "es-CL" : "en-US";

// ---------- data ----------
let boot = {};
try { boot = JSON.parse(document.getElementById("boot")?.textContent ?? "{}") ?? {}; } catch { boot = {}; }
const ID = Number(boot.id ?? /^\/c\/(\d+)/.exec(location.pathname)?.[1] ?? q.get("id"));
const REGISTRY = boot.registry ?? FALLBACK_REGISTRY;
const CAUSES = boot.causes ?? [];

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const km = (m, d = 1) => (m / 1000).toLocaleString(LOCALE, { maximumFractionDigits: d });
const money = (n) => Number(n ?? 0).toLocaleString(LOCALE, { maximumFractionDigits: 2 });
const day = (s) => new Date(s * 1000).toLocaleDateString(LOCALE, { weekday: "short", month: "short", day: "numeric" }).replace(/,/g, "").replace(/\./g, "");
const now = () => Date.now() / 1000;
// no ?lang: whoever opens the link reads it in their own language
const shareUrl = () => `${location.origin}/c/${ID}`;
function range(a, b) {
  const f = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", year: "numeric" });
  try { return f.formatRange(new Date(a * 1000), new Date(b * 1000)).replace(/\./g, ""); } catch { return `${f.format(new Date(a * 1000))} – ${f.format(new Date(b * 1000))}`; }
}
function left(tEnd) {
  const s = tEnd - now();
  if (s <= 0) return t.ended;
  if (s < 3600) return t.minLeft(Math.ceil(s / 60));
  if (s < 86400 * 2) return t.hLeft(Math.round(s / 3600));
  return t.dLeft(Math.floor(s / 86400));
}
/** Same logic as status() in main.js. */
function status(c) {
  if (c.flags?.released) return [t.st_released, "ok"];
  if (c.flags?.resolved) return [c.destination?.kind === "pool" ? t.st_resolved_pool : t.st_resolved_cause, "bad"];
  if (c.flags?.disputed) return [t.st_disputed, "warn"];
  if (c.met) return [t.st_met, "ok"];
  if (now() > c.t_end) return [t.st_passed, "warn"];
  return [t.st_running, "run"];
}
const isMet = (c) => Boolean(c.met || c.flags?.released);
const settled = (c) => Boolean(c.flags?.released || c.flags?.resolved);
function whereTo(c) {
  const d = c.destination;
  if (!d) return { label: "?", to: t.toCause };
  if (d.kind === "pool") return { label: t.pool, to: `${t.toPool} (${short(d.address)})`, addr: d.address };
  const found = CAUSES.find((x) => x.address === d.address);
  const cause = found && LANG === "es" && found.name === "Test cause (testnet)" ? { ...found, name: "Causa de prueba (testnet)" } : found;
  return { label: cause?.name ?? t.cause, to: cause ? `${t.toCause} «${cause.name}»` : t.toCause, addr: d.address };
}

// ---------- drawing ----------
function certificate(c) {
  return `<section class="cert" aria-label="${esc(t.certTitle)}">
    <div class="cert-in">
      <div class="cert-top"><span class="cert-mark" aria-hidden="true">${logo(22)}</span><span>${esc(t.certTitle)}</span></div>
      <p class="cert-lead">${esc(t.certLead)}</p>
      <a class="cert-who" href="${EXPERT}/account/${esc(c.runner)}" target="_blank" rel="noopener">${esc(short(c.runner))}</a>
      <p class="cert-lead">${esc(t.certDid)}</p>
      <div class="cert-km">${km(c.proven_m, 2)}<small>km</small></div>
      <p class="cert-sub">${esc(t.certIn(c.runs))} ${km(c.goal_m)} km</p>
      <p class="cert-ver"><span class="cert-check" aria-hidden="true">✓</span>${esc(t.certVerified)}</p>
      <p class="cert-priv">${esc(t.certPrivate)}</p>
      <div class="cert-foot">
        <div><span>${esc(t.certDate)}</span><b>${esc(range(c.t_start, c.t_end))}</b></div>
        <div class="cert-seal" aria-hidden="true"><b>ZK</b><span>${esc(t.certSeal)}</span></div>
        <div><span>${esc(t.certNo)}</span><b>#${String(c.id).padStart(4, "0")}</b></div>
      </div>
      <p class="cert-motto">${esc(t.certMotto)}</p>
    </div>
  </section>`;
}
const logo = (s) => `<svg viewBox="0 0 32 32" width="${s}" height="${s}"><rect width="32" height="32" rx="7" fill="currentColor"/><path d="M9 22l5-12 4 7 2-3 3 8" stroke="#050810" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** A short window (time trial, early bird): "sáb 12 dic 20:05–20:33". */
const hhmm = (s) => new Date(s * 1000).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const window_ = (c) => `${day(c.t_start)} ${hhmm(c.t_start)}–${hhmm(c.t_end)}`;

function draw(c) {
  const [label, cls] = status(c);
  const pct = Math.min(100, (100 * c.proven_m) / c.goal_m);
  const w = whereTo(c);
  const time = settled(c) ? t.settled : left(c.t_end);
  let note;
  if (c.flags?.released) note = `<div class="note ok">${esc(t.noteReleased(money(c.amount)))}</div>`;
  else if (c.met) note = `<div class="note ok">${esc(t.noteMet(money(c.amount)))}</div>`;
  else if (c.flags?.resolved) note = `<div class="note">${esc(t.noteResolved(w.to))}</div>`;
  else if (c.flags?.disputed) note = `<div class="note">${esc(t.noteDisputed(w.to))}</div>`;
  else note = `<div class="note">${esc(t.noteRunning(km(c.goal_m), day(c.t_end), money(c.amount), w.to))}</div>`;
  const met = isMet(c);
  document.body.classList.toggle("is-met", met);
  $("main").innerHTML = `
    <section class="sh-hero">
      <div class="kicker">${esc(t.challenge)} #${c.id} · Run or Pay</div>
      <h1 class="sh-goal">${km(c.goal_m)}<small>km</small></h1>
      ${challengeTag(c, LANG) ? `<p class="sh-kind">${esc(challengeTag(c, LANG))}</p>` : ""}
      <p class="sh-by">${goalLabel(c, LANG) ? esc(window_(c)) : `${esc(t.by)} ${esc(day(c.t_end))}`} · <b>${money(c.amount)} USDC</b></p>
      <span class="tag ${cls} sh-tag">${esc(label)}</span>
    </section>
    <div class="sh-grid${met ? " has-cert" : ""}">
      <article class="ch is-${cls} sh-card">
        <div class="sh-prog"><span class="sh-proven">${km(c.proven_m)}</span><span class="hint">${esc(t.of)} ${km(c.goal_m)} ${esc(t.proven)}</span></div>
        <div class="lane" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
        <div class="lane-legend"><span>0</span><span>${Math.round(pct)}%</span><span>${km(c.goal_m)} km</span></div>
        <dl class="meta sh-meta">
          <div><dt>${esc(t.stake)}</dt><dd>${c.amount != null ? money(c.amount) : "?"} USDC</dd></div>
          <div><dt>${esc(t.runs)}</dt><dd>${c.runs}</dd></div>
          <div><dt>${esc(t.time)}</dt><dd>${esc(time)}</dd></div>
          <div><dt>${esc(t.ifMissed)}</dt><dd>${w.addr ? `<a href="${EXPERT}/account/${esc(w.addr)}" target="_blank" rel="noopener">${esc(w.label)}</a>` : esc(w.label)}</dd></div>
        </dl>
        ${note}
        <div class="sh-runner"><span class="label">${esc(t.runner)}</span><a class="mono" href="${EXPERT}/account/${esc(c.runner)}" target="_blank" rel="noopener" title="${esc(c.runner)}">${esc(short(c.runner))}</a></div>
        <div class="links"><a href="${EXPERT}/contract/${esc(c.escrow)}" target="_blank" rel="noopener">${esc(t.escrow)}</a><a href="${EXPERT}/contract/${esc(REGISTRY)}" target="_blank" rel="noopener">${esc(t.registry)}</a></div>
      </article>
      ${met ? certificate(c) : `<aside class="panel dark sh-how">
        <div class="kicker">${esc(t.howTitle)}</div>
        <ol class="sh-steps">${t.how.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
      </aside>`}
    </div>
    <section class="sh-spon" id="spon" aria-live="polite"></section>
    ${actions()}`;
  wire();
  drawSpon();
}

function actions(withCopy = true) {
  return `<section class="sh-cta">
    <div class="sh-cta-copy"><h2>${esc(t.ctaTitle)}</h2><p class="hint">${esc(t.ctaText)}</p></div>
    <div class="sh-cta-btns">
      <a class="btn primary big" href="/">${esc(t.cta)}</a>
      ${withCopy ? `<button class="btn dark" id="copyBtn" type="button">${esc(t.copy)}</button>` : ""}
      ${withCopy && navigator.share ? `<button class="btn dark" id="shareBtn" type="button">${esc(t.share)}</button>` : ""}
      ${document.body.classList.contains("is-met") ? `<button class="btn ghost" id="printBtn" type="button">${esc(t.print)}</button>` : ""}
    </div>
  </section>`;
}

function message(title, text) {
  $("main").innerHTML = `<section class="sh-hero"><div class="kicker">${esc(t.challenge)} #${esc(ID || "?")}</div><h2>${esc(title)}</h2><p class="hint">${esc(text)}</p></section>${actions(false)}`;
  wire();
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
  $("shareBtn")?.addEventListener("click", () => navigator.share({ title: document.title, url: shareUrl() }).catch(() => {}));
  $("printBtn")?.addEventListener("click", () => window.print());
}

// ---------- sponsors per km ----------
// A sponsor pledges <rate> USDC per km proven, up to <cap>, into a Trustless Work escrow (two Varial signatures:
// deploy, then fund). When the challenge closes, the judge pays the cause and returns the rest (server/sponsors.mjs).
const NETWORK = "Test SDF Network ; September 2015";
const HORIZON = "https://horizon-testnet.stellar.org";
const spon = { info: null, rate: 1, cap: 20, note: "", busy: false, msg: "", err: "", ok: "", me: null, usdc: null };
const open = (c) => c && !c.met && !c.flags?.released && !c.flags?.resolved && !c.flags?.disputed && now() <= c.t_end;
const earned = (proven_m, rate, cap) => Math.min(cap, Math.floor((proven_m / 1000) * rate * 100 + 1e-9) / 100);

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}
async function loadSpon() {
  try { spon.info = await api(`/api/sponsors?challenge=${ID}`); } catch { /* the panel waits for the next refresh */ }
  drawSpon();
}

function causeLabel(info) {
  const name = info?.cause?.name;
  if (!name) return short(info?.cause?.address);
  return LANG === "es" && name === "Test cause (testnet)" ? "Causa de prueba (testnet)" : name;
}

function sponItem(s, c) {
  const mine = spon.me && s.sponsor === spon.me;
  const st = s.settlement
    ? `<span class="tag ok">${esc(t.sponPaid(money(s.settlement.payout)))}</span><span class="hint">${esc(t.sponBack(money(s.settlement.back)))} · <a href="${EXPERT}/tx/${esc(s.settlement.resolveTx)}" target="_blank" rel="noopener">${esc(t.sponTx)}</a></span>`
    : `<span class="hint">${esc(t.sponNow(money(earned(c?.proven_m ?? 0, s.ratePerKm, s.cap))))}</span>`;
  return `<li class="spon-item">
    <div class="spon-who"><a class="mono" href="${EXPERT}/account/${esc(s.sponsor)}" target="_blank" rel="noopener">${esc(short(s.sponsor))}</a>${mine ? ` <span class="hint">(${esc(t.you)})</span>` : ""}<b>${esc(t.sponPledge(money(s.ratePerKm), money(s.cap)))}</b></div>
    ${s.note ? `<p class="spon-note">“${esc(s.note)}”</p>` : ""}
    <div class="spon-st">${st}<a class="hint" href="${EXPERT}/contract/${esc(s.contractId)}" target="_blank" rel="noopener">${esc(t.escrow)}</a></div>
  </li>`;
}

function drawSpon() {
  const box = $("spon");
  if (!box) return;
  const c = last, info = spon.info, list = info?.sponsors ?? [];
  const exKm = 10; // a round example; the cap shows where it stops
  const form = open(c) ? `<div class="spon-form">
      <div class="field"><div class="field-l">${esc(t.sponRate)}</div>
        <div class="chips" id="sponRate">${(info?.rates ?? [0.5, 1, 2]).map((r) => `<button type="button" data-rate="${r}" class="${r === spon.rate ? "on" : ""}">${money(r)} USDC</button>`).join("")}</div></div>
      <div class="field"><div class="field-l">${esc(t.sponCap)}</div>
        <div class="chips" id="sponCap">${(info?.caps ?? [10, 20, 50]).map((x) => `<button type="button" data-cap="${x}" class="${x === spon.cap ? "on" : ""}">${x} USDC</button>`).join("")}</div></div>
      <div class="field"><div class="field-l">${esc(t.sponCause)}</div>
        <div class="spon-cause">${info?.cause?.address ? `<a href="${EXPERT}/account/${esc(info.cause.address)}" target="_blank" rel="noopener">${esc(causeLabel(info))}</a> <span class="hint mono">${esc(short(info.cause.address))}</span>` : "…"}</div></div>
      <p class="spon-live">${esc(t.sponIf(km(exKm * 1000), money(earned(exKm * 1000, spon.rate, spon.cap))))}</p>
      <p class="hint">${esc(t.sponHow(spon.cap))}</p>
      <label class="field"><span class="field-l">${esc(t.sponNote)}</span><input id="sponNote" maxlength="80" placeholder="${esc(t.sponNotePh)}" value="${esc(spon.note)}"></label>
      <div class="spon-btns">
        <button class="btn primary" id="sponBtn" type="button" ${spon.busy ? "disabled" : ""}>${spon.busy ? `<span class="spin"></span> ${esc(spon.msg)}` : esc(t.sponBtn)}</button>
        <button class="btn link" id="faucetBtn" type="button" ${spon.busy ? "disabled" : ""}>${esc(t.sponFaucet)}</button>
      </div>
      <p class="hint">${esc(t.sponTwo)}</p>
      ${spon.err ? `<div class="errbox">${esc(spon.err)}</div>` : ""}
      ${spon.ok ? `<div class="note ok">${esc(spon.ok)}</div>` : ""}
    </div>` : "";
  box.innerHTML = `
    <div class="spon-head">
      <div><div class="kicker">${esc(t.sponKicker)}</div><h2>${esc(t.sponTitle)}</h2></div>
      ${open(c) ? `<p class="hint">${esc(t.sponLead)}</p>` : ""}
    </div>
    <div class="spon-grid${open(c) ? "" : " closed"}">
      ${form}
      <div class="spon-list">
        <div class="field-l">${esc(t.sponList)}</div>
        ${list.length ? `<p class="spon-total">${esc(info.paid > 0 ? t.sponTotalPaid(list.length, money(info.paid)) : t.sponTotal(list.length, money(info.max)))}</p><ul>${list.map((s) => sponItem(s, c)).join("")}</ul>` : `<p class="hint">${esc(t.sponNone)}</p>`}
        ${open(c) ? "" : `<p class="hint">${esc(t.sponClosed)}</p>`}
      </div>
    </div>`;
  $("sponRate")?.addEventListener("click", (e) => { const b = e.target.closest("[data-rate]"); if (b) { spon.rate = Number(b.dataset.rate); drawSpon(); } });
  $("sponCap")?.addEventListener("click", (e) => { const b = e.target.closest("[data-cap]"); if (b) { spon.cap = Number(b.dataset.cap); drawSpon(); } });
  $("sponNote")?.addEventListener("input", (e) => { spon.note = e.target.value; });
  $("sponBtn")?.addEventListener("click", sponsor);
  $("faucetBtn")?.addEventListener("click", faucet);
}

const step2 = (msg) => { spon.msg = msg; drawSpon(); };
async function wallet() {
  const v = await import("@stellar/varial-sdk");
  let c;
  try { c = await v.isConnected(); } catch { c = { isConnected: false }; }
  if (!c.isConnected) throw new Error(t.noWallet);
  const a = await v.requestAccess();
  if (a.error) throw new Error(a.error.message ?? t.declined);
  const n = await v.getNetwork();
  if (n.networkPassphrase !== NETWORK) throw new Error(t.wrongNet);
  spon.me = a.address;
  return v;
}
async function sign(v, xdr) {
  const r = await v.signTransaction(xdr, { networkPassphrase: NETWORK, address: spon.me });
  if (r.error) throw new Error(/reject|declin|denied/i.test(r.error.message ?? "") ? t.declined : r.error.message ?? t.declined);
  return r.signedTxXdr;
}
async function usdcOf(address, issuer) {
  const r = await fetch(`${HORIZON}/accounts/${address}`);
  if (!r.ok) return 0;
  const b = (await r.json()).balances?.find((x) => x.asset_code === "USDC" && x.asset_issuer === issuer);
  return b ? Number(b.balance) : 0;
}

async function sponsor() {
  if (spon.busy) return;
  spon.busy = true; spon.err = ""; spon.ok = "";
  try {
    step2(t.sponConnect);
    const v = await wallet();
    const have = await usdcOf(spon.me, spon.info?.usdc?.issuer);
    if (have < spon.cap) throw new Error(t.sponLow(money(have), spon.cap));
    step2(t.sponSign1);
    const dep = await api("/api/sponsors", { challengeId: ID, sponsor: spon.me, ratePerKm: spon.rate, cap: spon.cap, note: spon.note, causeAddress: spon.info?.cause?.address });
    const { contractId } = await api("/api/tw/send", { signedXdr: await sign(v, dep.unsignedTransaction) });
    step2(t.sponSign2);
    const f = await api("/api/sponsors/fund", { contractId, sponsor: spon.me });
    await api("/api/tw/send", { signedXdr: await sign(v, f.unsignedTransaction) });
    step2(t.sponSaving);
    await api("/api/sponsors/confirm", { contractId, note: spon.note });
    spon.ok = t.sponDone(spon.cap); spon.note = "";
    spon.info = await api(`/api/sponsors?challenge=${ID}`).catch(() => spon.info);
  } catch (e) { spon.err = t.sponFailed + e.message; }
  spon.busy = false;
  drawSpon();
}

/** Testnet only: friendbot XLM if needed, a USDC trustline, and 50 XLM swapped to USDC on the testnet DEX (as in the app). */
async function faucet() {
  if (spon.busy) return;
  spon.busy = true; spon.err = ""; spon.ok = "";
  try {
    step2(t.sponConnect);
    const v = await wallet();
    step2(t.fauWorking);
    const { Asset, Horizon, Operation, TransactionBuilder } = await import("@stellar/stellar-sdk");
    const horizon = new Horizon.Server(HORIZON);
    let acc = await horizon.loadAccount(spon.me).catch(() => null);
    if (!acc) { await fetch(`https://friendbot.stellar.org/?addr=${spon.me}`); acc = await horizon.loadAccount(spon.me); }
    const issuer = spon.info?.usdc?.issuer, asset = new Asset("USDC", issuer);
    const b = new TransactionBuilder(acc, { fee: "1000", networkPassphrase: NETWORK });
    if (!acc.balances.some((x) => x.asset_code === "USDC" && x.asset_issuer === issuer)) b.addOperation(Operation.changeTrust({ asset }));
    b.addOperation(Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: "50", destination: spon.me, destAsset: asset, destMin: "0.0000001", path: [] }));
    const signed = await sign(v, b.setTimeout(120).build().toXDR());
    await horizon.submitTransaction(TransactionBuilder.fromXDR(signed, NETWORK));
    spon.ok = t.fauDone(money(await usdcOf(spon.me, issuer)));
  } catch (e) { spon.err = t.fauFail + e.message; }
  spon.busy = false;
  drawSpon();
}

// ---------- language ----------
document.documentElement.lang = LANG;
for (const el of document.querySelectorAll("[data-t]")) el.textContent = t[el.dataset.t];
const lb = $("langBtn");
if (lb) { const u = new URLSearchParams(location.search); u.set("lang", t.otherLang); lb.href = `?${u}`; lb.textContent = t.other; lb.setAttribute("aria-label", t.otherLang === "en" ? "English" : "Español"); }

// ---------- load ----------
let last = boot.challenge ?? null;
async function load() {
  const r = await fetch(`/api/challenge?id=${ID}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error ?? `HTTP ${r.status}`), { notFound: /not found/i.test(j.error ?? "") });
  return j;
}
async function refresh() {
  try { last = await load(); draw(last); loadSpon(); }
  catch (e) { if (!last) e.notFound ? message(t.notFound, t.notFoundText(ID)) : message(t.error.replace(/: $/, ""), e.message); }
}
if (!Number.isInteger(ID) || ID <= 0) message(t.notFound, t.notFoundText("?"));
else {
  if (last) { draw(last); loadSpon(); } else await refresh();
  // keep a live challenge fresh while the page is open
  setInterval(() => { if (document.visibilityState === "visible" && last && !settled(last)) refresh(); }, 60_000);
}
