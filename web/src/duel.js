// The page of one 1-to-1 duel (/d/<id>?code=…): both runners in lanes side by side, the stake, the deadline, the rule
// in one line, "Accept with Varial" for whoever has the invite link (three signatures: B's escrow, B's stake, B's
// registry challenge), and the result once the judge has settled both stakes.
import "./style.css";
import "./share.css";
import "./duel.css";
import { getAddress, isAllowed, isConnected, requestAccess, getNetwork, signTransaction } from "@stellar/varial-sdk";
import { NETWORK, explain, openTx, send, server } from "./registry.js";

const EXPERT = "https://stellar.expert/explorer/testnet";
const HORIZON = "https://horizon-testnet.stellar.org";

// ---------- strings ----------
const T = {
  es: {
    testnet: "Testnet", foot: "Run or Pay · Build Your Bridge · solo testnet", source: "Código ↗", other: "EN", otherLang: "en",
    duel: "Duelo", each: "cada uno", by: (d) => `hasta el ${d}`, pot: "En juego", stake: "Apuesta", deadline: "Plazo", pace: "Ritmo límite",
    challenger: "Retador", rival: "Rival", you: "tú", vs: "VS", you2: "¿Tú?", waitingRival: "Esperando rival",
    kmOf: (p, g) => `${p} de ${g} km`, runs: (n) => (n === 1 ? "1 carrera" : `${n} carreras`), window: (d) => `cuenta desde ${d}`,
    rule: (cause) => `El que no cumpla le paga al otro. Si ninguno cumple, las dos apuestas van a ${cause}.`,
    ruleSolo: "Si nadie acepta antes del plazo, el retador corre solo: si cumple recupera su apuesta, si no va a la causa.",
    live: "En curso", open: "Abierto", over: "Terminado", settled: "Liquidado", met: "Cumplió ✓", missed: "No cumplió", left: (s) => s,
    acceptTitle: "Acepta el duelo", accept: (n) => `Aceptar y apostar ${n} USDC`, acceptNote: "Varial te pide 3 firmas. Tus USDC van a un escrow de Trustless Work, no a Run or Pay.",
    steps: [["Crear tu escrow", "Contrato de Trustless Work con los términos del duelo"], ["Depositar tu apuesta", "Los USDC entran al escrow"], ["Registrar en Stellar", "El registro de carreras empieza a contar"]],
    connecting: "Conectando Varial…", sign: "Aprueba en Varial…", opening: "Registrando en Stellar…",
    low: (have, need) => `Tienes ${have} USDC y necesitas ${need}. Toma USDC de prueba primero.`, faucet: "Tomar USDC de prueba", fauWorking: "Cambiando XLM de prueba por USDC…",
    fauDone: (n) => `Tienes ${n} USDC de prueba.`, fauFail: "No se pudo tomar USDC de prueba: ",
    inTitle: "Estás en el duelo", inText: "Corre, después prueba cada carrera en Run or Pay: sube el GPX, elígela de Strava o prueba con una muestra.",
    openApp: "Abrir Run or Pay", needLink: "Para aceptar necesitas el link de invitación completo. Pídeselo a quien te desafió.",
    full: "Este duelo ya tiene dos corredores.", late: "Ya no se puede aceptar: el plazo está por terminar.",
    resultTitle: "Resultado", draw: "Empate: los dos cumplieron. Cada uno recuperó su apuesta.",
    won: (w) => `Ganó ${w}: recupera su apuesta y se lleva la del otro.`, nobody: (c) => `Nadie cumplió: las dos apuestas van a ${c}.`,
    soloMet: (w) => `Nadie aceptó. ${w} cumplió y recuperó su apuesta.`, soloMissed: (c) => `Nadie aceptó y el retador no cumplió: su apuesta va a ${c}.`,
    pendingSettle: "El juez liquida las apuestas en un minuto.",
    went: { back: "volvió a su dueño", rival: "pasó al rival", cause: "fue a la causa" },
    copy: "Copiar invitación", copied: "¡Link copiado!", copyFail: "No se pudo copiar: ", whatsapp: "WhatsApp",
    invite: (km, s, d) => `Te desafío: ${km} km ${d}, ${s} USDC cada uno. El que no cumpla le paga al otro.`,
    shareTitle: "Manda el desafío", shareView: "Comparte el duelo",
    noWallet: "Varial no está instalada en este navegador. Instálala desde varialwallet.com, pásala a Testnet y vuelve.",
    wrongNet: "Varial está en otra red. Abre Varial → Settings → Network → Testnet y vuelve a intentar.",
    declined: "Rechazaste la firma en Varial.", failed: "No se pudo aceptar: ",
    notFound: "Duelo no encontrado", notFoundText: "Este duelo no existe o todavía no está listo.", error: "No se pudo cargar el duelo: ",
    zk: "La ruta nunca sale de tu teléfono: solo la prueba llega a Stellar.", testCause: "la causa de prueba",
  },
  en: {
    testnet: "Testnet", foot: "Run or Pay · Build Your Bridge · testnet only", source: "Source ↗", other: "ES", otherLang: "es",
    duel: "Duel", each: "each", by: (d) => `by ${d}`, pot: "At stake", stake: "Stake", deadline: "Deadline", pace: "Pace limit",
    challenger: "Challenger", rival: "Rival", you: "you", vs: "VS", you2: "You?", waitingRival: "Waiting for a rival",
    kmOf: (p, g) => `${p} of ${g} km`, runs: (n) => `${n} run${n === 1 ? "" : "s"}`, window: (d) => `counts from ${d}`,
    rule: (cause) => `Whoever misses pays the other. If both miss, both stakes go to ${cause}.`,
    ruleSolo: "If nobody accepts before the deadline, the challenger runs alone: met, the stake comes back; missed, it goes to the cause.",
    live: "On", open: "Open", over: "Over", settled: "Settled", met: "Made it ✓", missed: "Missed", left: (s) => s,
    acceptTitle: "Accept the duel", accept: (n) => `Accept and stake ${n} USDC`, acceptNote: "Varial asks you to sign 3 times. Your USDC goes into a Trustless Work escrow, not to Run or Pay.",
    steps: [["Create your escrow", "Trustless Work contract with the duel's terms"], ["Deposit your stake", "USDC moves into the escrow"], ["Register on Stellar", "The run registry starts counting"]],
    connecting: "Connecting Varial…", sign: "Approve in Varial…", opening: "Registering on Stellar…",
    low: (have, need) => `You have ${have} USDC and need ${need}. Get test USDC first.`, faucet: "Get test USDC", fauWorking: "Swapping test XLM for USDC…",
    fauDone: (n) => `You have ${n} test USDC.`, fauFail: "Could not get test USDC: ",
    inTitle: "You're in the duel", inText: "Run, then prove each run in Run or Pay: upload the GPX, pick it from Strava, or try a sample.",
    openApp: "Open Run or Pay", needLink: "To accept you need the full invite link. Ask whoever challenged you.",
    full: "This duel already has two runners.", late: "Too late to accept: the deadline is about to pass.",
    resultTitle: "Result", draw: "A draw: both made it. Each got their stake back.",
    won: (w) => `${w} won: their stake comes back and they take the other's.`, nobody: (c) => `Nobody made it: both stakes go to ${c}.`,
    soloMet: (w) => `Nobody accepted. ${w} made it and got the stake back.`, soloMissed: (c) => `Nobody accepted and the challenger missed: the stake goes to ${c}.`,
    pendingSettle: "The judge settles the stakes within a minute.",
    went: { back: "went back to its owner", rival: "went to the rival", cause: "went to the cause" },
    copy: "Copy invite", copied: "Link copied!", copyFail: "Could not copy: ", whatsapp: "WhatsApp",
    invite: (km, s, d) => `I challenge you: ${km} km ${d}, ${s} USDC each. Whoever misses pays the other.`,
    shareTitle: "Send the challenge", shareView: "Share the duel",
    noWallet: "Varial is not installed in this browser. Install it from varialwallet.com, switch it to Testnet, and come back.",
    wrongNet: "Varial is on another network. Open Varial → Settings → Network → Testnet, then try again.",
    declined: "You declined the signature in Varial.", failed: "Could not accept: ",
    notFound: "Duel not found", notFoundText: "This duel does not exist or is not ready yet.", error: "Could not load the duel: ",
    zk: "Your route never leaves your phone: only the proof reaches Stellar.", testCause: "the test cause",
  },
};
const q = new URLSearchParams(location.search);
const LANG = ["es", "en"].includes(q.get("lang")) ? q.get("lang") : (() => { try { const s = localStorage.getItem("rop-lang"); if (s === "es" || s === "en") return s; } catch { /* fine */ } return /^es\b/i.test(navigator.language ?? "") ? "es" : "en"; })();
const t = T[LANG];
const LOCALE = LANG === "es" ? "es-CL" : "en-US";

// ---------- data ----------
let boot = {};
try { boot = JSON.parse(document.getElementById("boot")?.textContent ?? "{}") ?? {}; } catch { boot = {}; }
const ID = String(boot.id ?? /^\/d\/([a-z0-9]+)/.exec(location.pathname)?.[1] ?? q.get("id") ?? "");
const CODE = q.get("code") ?? "";
let d = boot.duel ?? null, me = null;
const ui = { busy: false, step: -1, msg: "", err: "", ok: "", low: false };

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const km = (m) => (m / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const money = (n) => Number(n).toLocaleString(LOCALE, { maximumFractionDigits: 2 });
const now = () => Date.now() / 1000;
const tz = () => (d?.tz ? { timeZone: d.tz } : {});
const fmt = (s, o) => new Date(s * 1000).toLocaleString(LOCALE, { ...o, ...tz() }).replace(/\./g, "").replace(/,/g, "");
const dayShort = (s) => fmt(s, { weekday: "short", day: "numeric", month: "short" });
const whenShort = (s) => fmt(s, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function left(tEnd) {
  const s = tEnd - now();
  if (s <= 0) return t.over;
  const es = LANG === "es";
  if (s < 3600) return es ? `quedan ${Math.ceil(s / 60)} min` : `${Math.ceil(s / 60)} min left`;
  if (s < 86400 * 2) return es ? `quedan ${Math.round(s / 3600)} h` : `${Math.round(s / 3600)} h left`;
  return es ? `quedan ${Math.floor(s / 86400)} días` : `${Math.floor(s / 86400)} days left`;
}
const causeName = () => (d.cause?.name ? (/test cause/i.test(d.cause.name) ? t.testCause : d.cause.name) : short(d.cause?.address));
const code = () => d?.code || CODE;
const inviteUrl = () => `${location.origin}/d/${ID}${code() ? `?code=${encodeURIComponent(code())}` : ""}`;
const mine = () => (me ? d.sides.find((s) => s.runner === me) : null);
const settledSide = (s) => Boolean(s.settlement?.tx || s.flags?.released || s.flags?.resolved);

function phase() {
  if (d.settled) return [t.settled, d.outcome === "nobody" || d.outcome === "solo-missed" ? "bad" : "ok"];
  if (d.over) return [t.over, "warn"];
  if (d.waiting) return [t.open, "run"];
  return [t.live, "run"];
}

// ---------- drawing ----------
function lane(s, i) {
  if (!s) {
    return `<div class="du-lane is-empty"><div class="du-who"><span class="label">${esc(t.rival)}</span><b>${esc(t.you2)}</b></div>
      <div class="lane"><i style="width:0"></i></div><p class="hint">${esc(d.over ? "—" : t.waitingRival)}</p></div>`;
  }
  const pct = Math.min(100, (100 * s.proven_m) / d.goal_m);
  const done = d.over || s.met;
  const st = s.met ? `<span class="tag ok">${esc(t.met)}</span>` : done ? `<span class="tag bad">${esc(t.missed)}</span>` : "";
  return `<div class="du-lane${s.met ? " is-met" : ""}${s.runner === me ? " is-me" : ""}">
    <div class="du-who"><span class="label">${esc(i === 0 ? t.challenger : t.rival)}${s.runner === me ? ` · ${esc(t.you)}` : ""}</span>
      <a class="mono" href="${EXPERT}/account/${esc(s.runner)}" target="_blank" rel="noopener" title="${esc(s.runner)}">${esc(short(s.runner))}</a></div>
    <div class="du-km"><span class="sh-proven">${esc(km(s.proven_m))}</span><span class="hint">/ ${esc(km(d.goal_m))} km</span></div>
    <div class="lane" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
    <div class="du-foot"><span class="hint">${esc(t.runs(s.runs))} · ${esc(t.window(dayShort(s.t_start)))}</span>${st}</div>
    ${s.settlement?.tx && s.settlement.tx !== "on-chain" ? `<a class="hint du-tx" href="${EXPERT}/tx/${esc(s.settlement.tx)}" target="_blank" rel="noopener">${esc(money(s.settlement.amount))} USDC ${esc(t.went[s.settlement.kind] ?? "")} ↗</a>` : ""}
  </div>`;
}

function resultText() {
  const w = d.sides.find((s) => s.met);
  return { draw: t.draw, won: w && t.won(short(w.runner)), nobody: t.nobody(causeName()), "solo-met": w && t.soloMet(short(w.runner)), "solo-missed": t.soloMissed(causeName()) }[d.outcome] ?? "";
}

function panel() {
  if (d.outcome) {
    return `<aside class="panel dark du-panel"><div class="kicker">${esc(t.resultTitle)}</div>
      <p class="du-result">${esc(resultText())}</p>
      ${d.settled ? "" : `<p class="hint">${esc(t.pendingSettle)}</p>`}
      <a class="btn dark" href="/">${esc(t.openApp)}</a></aside>`;
  }
  if (mine()) {
    return `<aside class="panel dark du-panel"><div class="kicker">${esc(t.inTitle)} ✓</div><p>${esc(t.inText)}</p>
      <a class="btn primary big" href="/">${esc(t.openApp)}</a><p class="hint">${esc(t.zk)}</p></aside>`;
  }
  if (!d.waiting) return `<aside class="panel dark du-panel"><p>${esc(t.full)}</p><a class="btn dark" href="/">${esc(t.openApp)}</a></aside>`;
  if (!d.open) return `<aside class="panel dark du-panel"><p>${esc(t.late)}</p><a class="btn dark" href="/">${esc(t.openApp)}</a></aside>`;
  if (!d.code) return `<aside class="panel dark du-panel"><div class="kicker">${esc(t.acceptTitle)}</div><p>${esc(t.needLink)}</p></aside>`;
  const steps = t.steps.map(([b, s], i) => `<li class="${ui.step > i ? "done" : ui.step === i ? (ui.err ? "fail" : "now") : ""}"><b>${esc(b)}</b><span>${esc(s)}</span></li>`).join("");
  return `<aside class="panel dark du-panel">
    <div class="kicker">${esc(t.acceptTitle)}</div>
    <ol class="stepper du-steps">${steps}</ol>
    <button class="btn primary big" id="acceptBtn" type="button" ${ui.busy ? "disabled" : ""}>${ui.busy ? `<span class="spin"></span> ${esc(ui.msg)}` : esc(t.accept(money(d.stake)))}</button>
    <p class="hint">${esc(t.acceptNote)}</p>
    ${ui.low ? `<button class="btn link du-faucet" id="faucetBtn" type="button" ${ui.busy ? "disabled" : ""}>${esc(t.faucet)}</button>` : ""}
    ${ui.ok ? `<div class="note ok">${esc(ui.ok)}</div>` : ""}
    ${ui.err ? `<div class="errbox">${esc(ui.err)}</div>` : ""}
  </aside>`;
}

function draw() {
  const [label, cls] = phase();
  const [a, b] = d.sides;
  $("main").innerHTML = `
    <section class="sh-hero du-hero">
      <div class="kicker">${esc(t.duel)} · Run or Pay</div>
      <h1 class="sh-goal">${esc(km(d.goal_m))}<small>km</small></h1>
      <p class="sh-by"><b>${esc(money(d.stake))} USDC ${esc(t.each)}</b> · ${esc(t.by(dayShort(d.t_end)))} · ${esc(left(d.t_end))}</p>
      <span class="tag ${cls} sh-tag">${esc(label)}</span>
    </section>
    <div class="sh-grid du-grid">
      <article class="ch sh-card du-card is-${cls}">
        <div class="du-lanes">${lane(a, 0)}<div class="du-vs" aria-hidden="true">${esc(t.vs)}</div>${lane(b, 1)}</div>
        <p class="du-rule">${esc(t.rule(causeName()))}</p>
        <dl class="meta sh-meta du-meta">
          <div><dt>${esc(t.stake)}</dt><dd>${esc(money(d.stake))} USDC ${esc(t.each)}</dd></div>
          <div><dt>${esc(t.pot)}</dt><dd>${esc(money(d.stake * Math.max(2, d.sides.length)))} USDC</dd></div>
          <div><dt>${esc(t.deadline)}</dt><dd>${esc(whenShort(d.t_end))}</dd></div>
          <div><dt>${esc(t.pace)}</dt><dd>${esc((d.vmax10 / 10).toLocaleString(LOCALE, { minimumFractionDigits: 1 }))} m/s</dd></div>
        </dl>
        ${d.waiting && !d.over ? `<p class="hint">${esc(t.ruleSolo)}</p>` : ""}
      </article>
      ${panel()}
    </div>
    ${d.outcome ? "" : `<section class="sh-cta du-share">
      <div class="sh-cta-copy"><h2>${esc(d.code && d.waiting ? t.shareTitle : t.shareView)}</h2><p class="hint">${esc(t.invite(km(d.goal_m), money(d.stake), t.by(dayShort(d.t_end))))}</p></div>
      <div class="sh-cta-btns">
        <button class="btn dark" id="copyBtn" type="button">${esc(t.copy)}</button>
        <a class="btn dark" href="https://wa.me/?text=${encodeURIComponent(`${t.invite(km(d.goal_m), money(d.stake), t.by(dayShort(d.t_end)))} ${inviteUrl()}`)}" target="_blank" rel="noopener">${esc(t.whatsapp)}</a>
      </div>
    </section>`}`;
  wire();
}

function message(title, text) {
  $("main").innerHTML = `<section class="sh-hero"><div class="kicker">${esc(t.duel)}</div><h2>${esc(title)}</h2><p class="hint">${esc(text)}</p></section>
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
  $("acceptBtn")?.addEventListener("click", accept);
  $("faucetBtn")?.addEventListener("click", faucet);
}

// ---------- accepting: three signatures ----------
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
async function sign(xdr) {
  const r = await signTransaction(xdr, { networkPassphrase: NETWORK, address: me });
  if (r.error) throw new Error(/reject|declin|denied/i.test(r.error.message ?? "") ? t.declined : r.error.message ?? t.declined);
  return r.signedTxXdr;
}
async function usdc() {
  const r = await fetch(`${HORIZON}/accounts/${me}`);
  if (!r.ok) return 0;
  const b = (await r.json()).balances?.find((x) => x.asset_code === "USDC" && x.asset_issuer === d.usdc?.issuer);
  return b ? Number(b.balance) : 0;
}
const say = (msg, step = ui.step) => { ui.msg = msg; ui.step = step; draw(); };

async function accept() {
  if (ui.busy) return;
  Object.assign(ui, { busy: true, err: "", ok: "", low: false, step: -1 });
  try {
    say(t.connecting);
    me = await wallet();
    if (mine()) { ui.busy = false; return draw(); }
    try { await server.getAccount(me); } catch { await fetch(`https://friendbot.stellar.org/?addr=${me}`); }
    const have = await usdc();
    if (have < d.stake) { ui.low = true; throw new Error(t.low(money(have), money(d.stake))); }
    say(t.sign, 0);
    const dep = await api("/api/duels/accept", { id: ID, code: code(), runner: me });
    const { contractId } = await api("/api/tw/send", { signedXdr: await sign(dep.unsignedTransaction) });
    if (!contractId) throw new Error("Trustless Work did not return the escrow address");
    say(t.sign, 1);
    const f = await api("/api/duels/fund", { id: ID, runner: me, contractId });
    await api("/api/tw/send", { signedXdr: await sign(f.unsignedTransaction) });
    say(t.sign, 2);
    const tx = await openTx(me, dep.terms, contractId);
    const signed = await sign(tx.toXDR());
    say(t.opening, 2);
    const { value: challengeId } = await send(signed);
    d = await api("/api/duels/confirm", { id: ID, runner: me, challengeId });
    ui.step = 3;
  } catch (e) { ui.err = t.failed + explain(e); }
  ui.busy = false;
  draw();
}

/** Testnet only: friendbot XLM if needed, a USDC trustline, and 50 XLM swapped to USDC on the testnet DEX (as in the app). */
async function faucet() {
  if (ui.busy) return;
  Object.assign(ui, { busy: true, err: "", ok: "" });
  try {
    say(t.connecting);
    me = await wallet();
    say(t.fauWorking);
    const { Asset, Horizon, Operation, TransactionBuilder } = await import("@stellar/stellar-sdk");
    const horizon = new Horizon.Server(HORIZON);
    let acc = await horizon.loadAccount(me).catch(() => null);
    if (!acc) { await fetch(`https://friendbot.stellar.org/?addr=${me}`); acc = await horizon.loadAccount(me); }
    const issuer = d.usdc.issuer, asset = new Asset("USDC", issuer);
    const b = new TransactionBuilder(acc, { fee: "1000", networkPassphrase: NETWORK });
    if (!acc.balances.some((x) => x.asset_code === "USDC" && x.asset_issuer === issuer)) b.addOperation(Operation.changeTrust({ asset }));
    b.addOperation(Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: "50", destination: me, destAsset: asset, destMin: "0.0000001", path: [] }));
    const signed = await sign(b.setTimeout(120).build().toXDR());
    await horizon.submitTransaction(TransactionBuilder.fromXDR(signed, NETWORK));
    const n = await usdc();
    ui.ok = t.fauDone(money(n));
    ui.low = n < d.stake;
  } catch (e) { ui.err = t.fauFail + e.message; }
  ui.busy = false;
  draw();
}

// ---------- language ----------
document.documentElement.lang = LANG;
for (const el of document.querySelectorAll("[data-t]")) el.textContent = t[el.dataset.t];
const lb = $("langBtn");
if (lb) { const u = new URLSearchParams(location.search); u.set("lang", t.otherLang); lb.href = `?${u}`; lb.textContent = t.other; lb.setAttribute("aria-label", t.otherLang === "en" ? "English" : "Español"); }

// ---------- load ----------
async function refresh() {
  try { d = await api(`/api/duel?id=${encodeURIComponent(ID)}&code=${encodeURIComponent(CODE)}`); if (!ui.busy) draw(); }
  catch (e) {
    if (d) return;
    if (/not found/i.test(e.message)) message(t.notFound, t.notFoundText);
    else message(t.error.replace(/: $/, ""), e.message);
  }
}
if (!/^[a-z0-9]{4,16}$/.test(ID)) message(t.notFound, t.notFoundText);
else {
  if (d) draw(); else await refresh();
  // a wallet that already allowed this site: show "you're in" without a click
  try {
    if (d && (await isConnected()).isConnected && (await isAllowed()).isAllowed) {
      const a = await getAddress();
      if (!a.error && a.address) { me = a.address; if (!ui.busy) draw(); }
    }
  } catch { /* not connected yet */ }
  setInterval(() => { if (document.visibilityState === "visible" && d && !d.settled && !ui.busy) refresh(); }, 30_000);
}
