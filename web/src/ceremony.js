// The open trusted-setup ceremony (/ceremonia, /ceremony): anyone adds a phase-2 contribution to the v2 proving key
// from the browser. One click takes a turn (server/ceremony.mjs keeps one person at a time, with a queue), downloads
// the latest key, mixes crypto.getRandomValues with mouse/keyboard/touch timing and an optional phrase, runs
// snarkjs.zKey.contribute in a Web Worker (web/src/ceremony-worker.js), uploads the new key, and the server verifies
// the whole chain before accepting it. The entropy never leaves this tab and is dropped right after.
import "./style.css";
import "./topbar.js"; // back to the app, "Mi agenda", "Mi pasaporte"
import "./ceremony.css";
import { registerSW } from "./pwa.js";
registerSW();

const T = {
  es: {
    testnet: "Testnet", foot: "Run or Pay · Build Your Bridge · solo testnet", source: "Código ↗", home: "App", other: "EN", otherLang: "en",
    kicker: "Clave de pruebas v2 · ceremonia abierta", title: "Ceremonia",
    why1: "Las pruebas de Run or Pay usan una clave que nace de números aleatorios secretos. Quien conociera esos números podría falsificar carreras.",
    why2: "Por eso la clave se arma entre muchas personas: cada una mezcla su propia aleatoriedad encima de la anterior y la borra.",
    why3: "Si al menos una persona fue honesta y borró su aleatoriedad, nadie puede falsificar pruebas.",
    chainTitle: "La cadena", chainMeta: (n) => `${n} ${n === 1 ? "aporte" : "aportes"} · clave v2 (run_v2)`,
    howTitle: "Cómo se verifica",
    how1: "Tu navegador descarga la última clave, le aplica tu aporte con snarkjs (zKey.contribute) y la sube. Tu aleatoriedad no sale de esta pestaña.",
    how2: "El servidor verifica la cadena entera contra el circuito y los powers of tau (snarkjs zkey verify) y que tu clave sea la anterior más exactamente un aporte. Si no, la rechaza.",
    how3: "Al final, un faro público (el hash de un ledger de Stellar testnet posterior al último aporte) cierra la ceremonia. Cualquiera puede descargar cada clave y repetir la verificación.",
    nameLabel: "Tu nombre (opcional, queda público en la cadena)", namePh: "anónimo", phraseLabel: "Una frase secreta (opcional, se mezcla y se olvida)", phrasePh: "escribe cualquier cosa",
    entropy: "Aleatoriedad reunida", entropyHint: "Mueve el mouse, toca la pantalla o escribe: cada movimiento suma.",
    btn: "Aportar mi aleatoriedad", btnBusy: "Aportando…",
    queue: (n) => `En la fila: ${n === 1 ? "eres el siguiente" : `hay ${n} antes que tú`}. Espera tu turno sin cerrar esta pestaña.`,
    turn: (m) => `Tu turno: ${m} min para aportar.`,
    s_lock: "Pidiendo turno…", s_download: "Descargando la última clave", s_compute: "Mezclando tu aleatoriedad en la clave (en un Web Worker)…", s_upload: "Subiendo tu clave", s_verify: "El servidor verifica la cadena entera…",
    doneTitle: "¡Tu aporte está en la cadena!", doneIndex: (i) => `Aporte #${i}`,
    save: "Guarda este hash: con él puedes comprobar que tu aporte está en la clave final.", copy: "Copiar hash", copied: "Copiado", again: "Listo",
    fail: "No se pudo aportar: ", cancel: "Cancelar",
    notReady: "La ceremonia se está preparando (se reconstruye la clave inicial). Vuelve en un minuto.", unavailable: "La ceremonia no está disponible en este servidor: ",
    closed: "Ceremonia cerrada", closedText: (l) => `El faro aleatorio fue el hash del ledger ${l} de Stellar testnet, cerrado después del último aporte.`,
    finalKey: "Clave final (.zkey) ↗", finalVkey: "Clave de verificación ↗", ledger: "Ledger ↗",
    start: "Clave inicial (configuración de una parte)", verified: (s) => `verificado ✓ ${s} s`, you: "tu aporte", beacon: "Faro",
    full: "hash completo", dl: ".zkey ↗", mb: (n) => `${n} MB`,
  },
  en: {
    testnet: "Testnet", foot: "Run or Pay · Build Your Bridge · testnet only", source: "Source ↗", home: "App", other: "ES", otherLang: "es",
    kicker: "v2 proving key · open ceremony", title: "Ceremony",
    why1: "Run or Pay's proofs use a key born from secret random numbers. Whoever knew those numbers could forge runs.",
    why2: "So the key is built by many people: each one mixes their own randomness on top of the previous key and deletes it.",
    why3: "If at least one person was honest and deleted their randomness, nobody can forge proofs.",
    chainTitle: "The chain", chainMeta: (n) => `${n} ${n === 1 ? "contribution" : "contributions"} · v2 key (run_v2)`,
    howTitle: "How it is checked",
    how1: "Your browser downloads the latest key, applies your contribution with snarkjs (zKey.contribute) and uploads it. Your randomness never leaves this tab.",
    how2: "The server verifies the whole chain against the circuit and the powers of tau (snarkjs zkey verify), and that your key is the previous one plus exactly one contribution. Otherwise it refuses it.",
    how3: "At the end a public beacon (the hash of a Stellar testnet ledger closed after the last contribution) closes the ceremony. Anyone can download every key and repeat the check.",
    nameLabel: "Your name (optional, public in the chain)", namePh: "anonymous", phraseLabel: "A secret phrase (optional, mixed in and forgotten)", phrasePh: "type anything",
    entropy: "Randomness gathered", entropyHint: "Move the mouse, touch the screen or type: every movement adds some.",
    btn: "Add my randomness", btnBusy: "Contributing…",
    queue: (n) => `In line: ${n === 1 ? "you are next" : `${n} people ahead of you`}. Keep this tab open.`,
    turn: (m) => `Your turn: ${m} min to contribute.`,
    s_lock: "Taking a turn…", s_download: "Downloading the latest key", s_compute: "Mixing your randomness into the key (in a Web Worker)…", s_upload: "Uploading your key", s_verify: "The server is verifying the whole chain…",
    doneTitle: "Your contribution is in the chain!", doneIndex: (i) => `Contribution #${i}`,
    save: "Save this hash: with it you can check that your contribution is in the final key.", copy: "Copy hash", copied: "Copied", again: "Done",
    fail: "Could not contribute: ", cancel: "Cancel",
    notReady: "The ceremony is getting ready (rebuilding the initial key). Come back in a minute.", unavailable: "The ceremony is not available on this server: ",
    closed: "Ceremony closed", closedText: (l) => `The random beacon was the hash of Stellar testnet ledger ${l}, closed after the last contribution.`,
    finalKey: "Final key (.zkey) ↗", finalVkey: "Verification key ↗", ledger: "Ledger ↗",
    start: "Starting key (single-party setup)", verified: (s) => `verified ✓ ${s} s`, you: "your contribution", beacon: "Beacon",
    full: "full hash", dl: ".zkey ↗", mb: (n) => `${n} MB`,
  },
};
const q = new URLSearchParams(location.search);
const LANG = ["es", "en"].includes(q.get("lang")) ? q.get("lang") : /^es\b/i.test(navigator.language ?? "") ? "es" : "en";
const t = T[LANG];
const LOCALE = LANG === "es" ? "es-CL" : "en-US";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const when = (iso) => new Date(iso).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(/\./g, "");
/** A 128-hex hash in the 4 × 4 groups of 8 that `snarkjs zkey verify` prints. */
const groups = (h) => h.match(/.{1,32}/g).map((l) => l.match(/.{1,8}/g).join(" ")).join("\n");

// ---------- language ----------
document.documentElement.lang = LANG;
for (const el of document.querySelectorAll("[data-t]")) if (typeof t[el.dataset.t] === "string") el.textContent = t[el.dataset.t];
const lb = $("langBtn");
if (lb) { const u = new URLSearchParams(location.search); u.set("lang", t.otherLang); lb.href = `?${u}`; lb.textContent = t.other; }

// ---------- my contributions (this browser only, to mark them in the chain) ----------
const MINE = "rop-ceremony-mine";
const mine = () => { try { return JSON.parse(localStorage.getItem(MINE) ?? "[]"); } catch { return []; } };
const remember = (h) => { try { localStorage.setItem(MINE, JSON.stringify([...new Set([...mine(), h])].slice(-20))); } catch { /* private mode */ } };

// ---------- entropy: timing and position of every input event, mixed at contribution time and then dropped ----------
let pool = [], events = 0;
const ENOUGH = 64;
function feed(e) {
  pool.push(performance.now(), e.clientX ?? e.touches?.[0]?.clientX ?? 0, e.clientY ?? e.touches?.[0]?.clientY ?? 0, e.key ? e.key.charCodeAt(0) : 0);
  if (pool.length > 4096) pool = pool.slice(-2048);
  events++;
  if (events <= ENOUGH + 1) drawMeter();
}
for (const ev of ["mousemove", "pointerdown", "touchmove", "keydown", "scroll"]) addEventListener(ev, feed, { passive: true });
async function entropy(phrase) {
  const rnd = crypto.getRandomValues(new Uint8Array(64));
  const timing = new Float64Array([...pool, performance.now(), Date.now()]);
  const parts = [rnd, new Uint8Array(timing.buffer), new TextEncoder().encode(phrase ?? "")];
  const buf = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
  const h = new Uint8Array(await crypto.subtle.digest("SHA-512", buf));
  buf.fill(0); rnd.fill(0); pool = []; // forget it
  return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join(""); // snarkjs mixes in its own random bytes too
}

// ---------- server ----------
async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers ?? {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}
let status = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- the action card ----------
const ui = { phase: "idle", pct: 0, msg: "", err: "", done: null, until: null, ahead: 0, ticket: null, token: null };
function drawMeter() {
  const m = $("meter");
  if (!m) return;
  const pct = Math.min(100, Math.round((events / ENOUGH) * 100));
  m.style.setProperty("--p", `${pct}%`);
  $("meterPct").textContent = `${pct}%`;
}
function drawAct() {
  const el = $("act");
  if (!status) return;
  if (!status.ready) { el.innerHTML = `<p class="hint">${esc(status.reason === "preparing" ? t.notReady : t.unavailable + status.reason)}</p>`; return; }
  if (status.final) {
    const f = status.final;
    el.innerHTML = `<div class="cer-closed"><p class="kicker">${esc(t.closed)}</p><p>${esc(t.closedText(f.ledger))}</p>
      <div class="row"><a class="btn dark sm" href="/api/ceremony/final.zkey">${esc(t.finalKey)}</a><a class="btn dark sm" href="/api/ceremony/vkey.json" target="_blank">${esc(t.finalVkey)}</a>
      <a class="btn link sm" href="https://stellar.expert/explorer/testnet/ledger/${f.ledger}" target="_blank" rel="noopener">${esc(t.ledger)}</a></div></div>`;
    return;
  }
  if (ui.phase === "done") {
    const d = ui.done;
    el.innerHTML = `<div class="cer-done"><p class="kicker">${esc(t.doneIndex(d.index))}</p><h2>${esc(t.doneTitle)}</h2>
      <p class="cer-save">${esc(t.save)}</p><pre class="cer-hash big" id="myHash">${esc(groups(d.hash))}</pre>
      <div class="row"><button class="btn primary" id="copyBtn">${esc(t.copy)}</button><button class="btn ghost" id="againBtn">${esc(t.again)}</button></div></div>`;
    $("copyBtn").onclick = async () => { try { await navigator.clipboard.writeText(d.hash); $("copyBtn").textContent = t.copied; } catch { getSelection().selectAllChildren($("myHash")); } };
    $("againBtn").onclick = () => { ui.phase = "idle"; drawAct(); };
    return;
  }
  const busy = ui.phase !== "idle" && ui.phase !== "error";
  const steps = { lock: t.s_lock, download: t.s_download, compute: t.s_compute, upload: t.s_upload, verify: t.s_verify };
  const showPct = ui.phase === "download" || ui.phase === "upload";
  el.innerHTML = `
    <div class="cer-form">
      <label class="cer-field"><span class="label">${esc(t.nameLabel)}</span><input id="name" maxlength="40" autocomplete="nickname" placeholder="${esc(t.namePh)}" ${busy ? "disabled" : ""}></label>
      <label class="cer-field"><span class="label">${esc(t.phraseLabel)}</span><input id="phrase" type="password" autocomplete="off" placeholder="${esc(t.phrasePh)}" ${busy ? "disabled" : ""}></label>
      <div class="cer-meter-row"><span class="label">${esc(t.entropy)}</span><span class="mono small" id="meterPct">0%</span></div>
      <div class="cer-meter" id="meter"><i></i></div>
      <p class="hint">${esc(t.entropyHint)}</p>
    </div>
    <button class="btn primary cer-go" id="goBtn" ${busy ? "disabled" : ""}>${busy ? `<span class="spin"></span>${esc(t.btnBusy)}` : esc(t.btn)}</button>
    ${ui.phase === "queue" ? `<p class="cer-status">${esc(t.queue(ui.ahead))}</p><button class="btn link sm" id="cancelBtn">${esc(t.cancel)}</button>` : ""}
    ${busy && ui.phase !== "queue" ? `<div class="cer-step"><p class="cer-status">${esc(steps[ui.phase] ?? "")}${showPct ? ` · <b id="pctText">${ui.pct}%</b>` : ""}</p>
      ${showPct ? `<div class="cer-bar"><i id="bar" style="width:${ui.pct}%"></i></div>` : `<div class="cer-bar indet"><i></i></div>`}
      ${ui.until ? `<p class="hint" id="turnLeft">${esc(t.turn(Math.max(0, Math.ceil((ui.until - Date.now()) / 60_000))))}</p>` : ""}</div>` : ""}
    ${ui.phase === "error" ? `<p class="cer-err">${esc(t.fail + ui.err)}</p>` : ""}`;
  if (saved.name) $("name").value = saved.name;
  if (saved.phrase) $("phrase").value = saved.phrase;
  $("name").oninput = (e) => { saved.name = e.target.value; };
  $("phrase").oninput = (e) => { saved.phrase = e.target.value; };
  $("goBtn").onclick = go;
  if ($("cancelBtn")) $("cancelBtn").onclick = cancel;
  drawMeter();
}
const saved = { name: "", phrase: "" };
function progress(pct) {
  ui.pct = pct;
  if ($("bar")) $("bar").style.width = `${pct}%`;
  if ($("pctText")) $("pctText").textContent = `${pct}%`;
}
const set = (phase) => { ui.phase = phase; ui.pct = 0; drawAct(); };

let cancelled = false;
async function cancel() {
  cancelled = true;
  await api("/api/ceremony/release", { method: "POST", body: JSON.stringify({ token: ui.ticket }) }).catch(() => {});
  ui.ticket = null; set("idle");
}

/** Take a turn: wait in the queue (polling keeps the place) until the server grants it. */
async function takeTurn() {
  set("lock");
  cancelled = false;
  for (;;) {
    const r = await api("/api/ceremony/lock", { method: "POST", body: JSON.stringify({ ticket: ui.ticket }) });
    if (r.granted) { ui.token = r.token; ui.until = r.until; return; }
    ui.ticket = r.ticket; ui.ahead = r.ahead;
    if (ui.phase !== "queue") set("queue"); else drawAct();
    await sleep(4000);
    if (cancelled) throw Object.assign(new Error("cancelled"), { cancelled: true });
  }
}
async function download() {
  set("download");
  const r = await fetch("/api/ceremony/latest.zkey", { cache: "no-store" });
  if (!r.ok) throw new Error(`download failed (${r.status})`);
  const total = Number(r.headers.get("content-length")) || 0;
  const reader = r.body.getReader(), chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length;
    if (total) progress(Math.round((got / total) * 100));
  }
  const buf = new Uint8Array(got);
  let o = 0; for (const c of chunks) { buf.set(c, o); o += c.length; }
  return buf;
}
function contribute(prev, name, ent) {
  set("compute");
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./ceremony-worker.js", import.meta.url));
    w.onmessage = (e) => { w.terminate(); e.data.ok ? resolve(e.data) : reject(new Error(e.data.error)); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage({ prev: prev.buffer, name, entropy: ent }, [prev.buffer]);
  });
}
function upload(data) {
  set("upload");
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", "/api/ceremony/contribute");
    x.setRequestHeader("Content-Type", "application/octet-stream");
    x.setRequestHeader("X-Ceremony-Token", ui.token);
    x.upload.onprogress = (e) => { if (e.lengthComputable) progress(Math.round((e.loaded / e.total) * 100)); };
    x.upload.onload = () => set("verify");
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch { /* below */ } x.status === 200 ? resolve(j) : reject(new Error(j.error ?? `HTTP ${x.status}`)); };
    x.onerror = () => reject(new Error("network error"));
    x.send(new Blob([data]));
  });
}

async function go() {
  const name = saved.name.trim().slice(0, 40), phrase = saved.phrase;
  ui.err = ""; ui.ticket = null; ui.token = null; ui.until = null;
  const tick = setInterval(() => { if ($("turnLeft") && ui.until) $("turnLeft").textContent = t.turn(Math.max(0, Math.ceil((ui.until - Date.now()) / 60_000))); }, 15_000);
  try {
    await takeTurn();
    const prev = await download();
    const ent = await entropy(phrase);
    saved.phrase = "";
    const r = await contribute(prev, name, ent);
    const res = await upload(r.data);
    if (res.hash !== r.hash) console.warn("server hash differs", res.hash, r.hash);
    remember(res.hash);
    ui.done = res;
    console.log("ceremony contribution", res.index, res.hash, `contribute ${r.ms} ms`);
    set("done");
    await refresh();
  } catch (e) {
    if (e.cancelled) return;
    if (ui.token) await api("/api/ceremony/release", { method: "POST", body: JSON.stringify({ token: ui.token }) }).catch(() => {});
    ui.err = e.message; set("error");
  } finally { clearInterval(tick); ui.token = null; ui.until = null; }
}

// ---------- the chain ----------
function drawChain() {
  const list = status.contributions ?? [];
  $("chainMeta").textContent = t.chainMeta(Math.max(0, list.length - 1));
  const me = new Set(mine());
  const f = status.final;
  $("final").innerHTML = f ? `<div class="cer-link beacon"><div class="cer-link-head"><span class="cer-idx">${esc(t.beacon)}</span><b>${esc(f.name)}</b><span class="hint">${esc(when(f.at))}</span></div>
    <pre class="cer-hash">${esc(groups(f.hash))}</pre><p class="hint mono small">ledger hash ${esc(f.ledgerHash)} · vkey sha256 ${esc(f.vkeySha256.slice(0, 16))}…</p></div>` : "";
  $("chain").innerHTML = [...list].reverse().map((c) => `
    <li class="cer-link${me.has(c.hash) ? " mine" : ""}${c.index === 0 ? " start" : ""}">
      <div class="cer-link-head"><span class="cer-idx">#${c.index}</span><b>${esc(c.index === 0 ? t.start : c.name)}</b>${me.has(c.hash) ? `<span class="cer-you">${esc(t.you)}</span>` : ""}
        <span class="hint">${esc(when(c.at))}</span></div>
      <pre class="cer-hash">${esc(groups(c.hash))}</pre>
      <div class="row small hint"><span class="cer-ok">${esc(t.verified((c.verified?.ms / 1000).toFixed(1)))}</span><span>${esc(t.mb((c.bytes / 1048576).toFixed(1)))}</span><a href="/api/ceremony/zkey/${c.index}">${esc(t.dl)}</a></div>
    </li>`).join("");
}

async function refresh() {
  try { status = await api("/api/ceremony"); } catch (e) { status = { ready: false, reason: e.message, contributions: [] }; }
  if (ui.phase === "idle" || ui.phase === "error" || ui.phase === "done" || status.final) drawAct();
  drawChain();
}
await refresh();
setInterval(() => { if (document.visibilityState === "visible" && ["idle", "done", "error"].includes(ui.phase)) refresh(); }, 15_000);
