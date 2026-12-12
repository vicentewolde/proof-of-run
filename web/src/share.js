// The public page of one challenge (/c/<id>): goal, progress, stake, and a finisher certificate once the goal is met.
// The server fills in Open Graph tags and a #boot JSON (the challenge, cached 30 s); this script draws it and keeps
// it fresh from /api/challenge. No wallet, no Stellar SDK: it only reads.
import "./style.css";
import "./share.css";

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
      <p class="sh-by">${esc(t.by)} ${esc(day(c.t_end))} · <b>${money(c.amount)} USDC</b></p>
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
    ${actions()}`;
  wire();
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
  try { last = await load(); draw(last); }
  catch (e) { if (!last) e.notFound ? message(t.notFound, t.notFoundText(ID)) : message(t.error.replace(/: $/, ""), e.message); }
}
if (!Number.isInteger(ID) || ID <= 0) message(t.notFound, t.notFoundText("?"));
else {
  if (last) draw(last); else await refresh();
  // keep a live challenge fresh while the page is open
  setInterval(() => { if (document.visibilityState === "visible" && last && !settled(last)) refresh(); }, 60_000);
}
