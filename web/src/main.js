import "./style.css";
import { isAllowed, isConnected, requestAccess, getNetwork, signTransaction } from "@stellar/varial-sdk";
import { Asset, Horizon, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { circuitInput, parseGpx, summarize } from "../../circuits/gpx.mjs";
import { encodeProof, encodePublic } from "../../circuits/encode.mjs";
import { carCheat, CHEAT_SECONDS, HONEST_SECONDS, honestRun } from "../../circuits/samples.mjs";
import { isOutdoorRun, streamsToPoints } from "../../circuits/strava.mjs";
import { NETWORK, REGISTRY, explain, openTx, send } from "./registry.js";

const $ = (id) => document.getElementById(id);
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const EXPERT = "https://stellar.expert/explorer/testnet";
const MIN_RUN_M = 1000;
let me = null, cfg = null, usdc = null, rows = [];

// ---------- small helpers ----------
async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const km = (m, d = 1) => (m / 1000).toLocaleString("en", { minimumFractionDigits: 0, maximumFractionDigits: d });
const day = (t) => new Date(t * 1000).toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric" });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const money = (n) => Number(n).toLocaleString("en", { maximumFractionDigits: 2 });
const now = () => Date.now() / 1000;
function left(tEnd) {
  const s = tEnd - now();
  if (s <= 0) return "ended";
  if (s < 3600) return `${Math.ceil(s / 60)} min left`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h left`;
  return `${Math.floor(s / 86400)} days left`;
}

function toast(msg, kind = "", ms = 6000) {
  const t = document.createElement("div");
  t.className = `toast ${kind}`;
  t.innerHTML = `<p>${esc(msg)}</p><button aria-label="Dismiss">✕</button>`;
  t.querySelector("button").onclick = () => t.remove();
  $("toasts").append(t);
  if (ms) setTimeout(() => t.remove(), kind === "bad" ? ms * 2 : ms);
}

async function sign(xdrText) {
  const r = await signTransaction(xdrText, { networkPassphrase: NETWORK, address: me });
  if (r.error) throw new Error(/reject|declin|denied/i.test(r.error.message ?? "") ? "you declined the signature in Varial" : r.error.message ?? "signature declined");
  return r.signedTxXdr;
}

// ---------- the public board (landing) ----------
function status(c) {
  if (c.flags?.released) return ["Met · stake returned", "ok"];
  if (c.flags?.resolved) return ["Missed · stake donated", "bad"];
  if (c.flags?.disputed) return ["Missed · waiting for witness", "warn"];
  if (c.met) return ["Goal met · releasing", "ok"];
  if (now() > c.t_end) return ["Deadline passed", "warn"];
  return ["Running", "run"];
}

async function loadBoard() {
  try {
    const { stats, rows: recent } = await api("/api/recent");
    if (!recent.length) return;
    $("board").hidden = false;
    $("stats").innerHTML = [
      ["Challenges", stats.challenges, ""], ["Runs proven", stats.runs, ""],
      ["Distance proven", km(stats.proven_m, 0), "km"], ["USDC staked", money(stats.staked), ""],
    ].map(([k, v, u]) => `<div><dt>${k}</dt><dd>${v}${u ? `<small>${u}</small>` : ""}</dd></div>`).join("");
    $("recent").innerHTML = recent.map((c) => {
      const [label, cls] = status(c), pct = Math.min(100, (100 * c.proven_m) / c.goal_m);
      return `<article class="ch mini is-${cls}">
        <div class="head"><div><div class="goal">${km(c.goal_m)}<small>km</small></div><div class="sub">${short(c.runner)} · ${money(c.amount ?? 0)} USDC · by ${day(c.t_end)}</div></div><span class="tag ${cls}">${label}</span></div>
        <div class="lane"><i style="width:${pct}%"></i></div>
        <div class="links"><span>${km(c.proven_m)} of ${km(c.goal_m)} km in ${c.runs} run${c.runs === 1 ? "" : "s"}</span><a href="${EXPERT}/contract/${c.escrow}" target="_blank" rel="noopener">Escrow ↗</a></div>
      </article>`;
    }).join("");
  } catch { /* the board is a nice-to-have */ }
}

// ---------- wallet ----------
async function connect() {
  let c;
  try { c = await isConnected(); } catch { c = { isConnected: false }; }
  if (!c.isConnected) {
    toast("Varial is not installed in this browser. Install it from varialwallet.com, switch it to Testnet, then connect.", "bad");
    $("setup").scrollIntoView({ behavior: "smooth" });
    return;
  }
  const a = await requestAccess();
  if (a.error) return toast(a.error.message ?? "Wallet access declined", "bad");
  const n = await getNetwork();
  if (n.networkPassphrase !== NETWORK) return toast("Varial is on another network. Open Varial → Settings → Network → Testnet, then connect again.", "bad", 0);
  me = a.address;
  $("landing").hidden = true; $("app").hidden = false;
  $("connect").hidden = true; $("who").hidden = false;
  $("whoAddr").textContent = short(me);
  $("addr").textContent = short(me) + "  ";
  $("addr").title = `${me} (click to copy)`;
  window.scrollTo({ top: 0 });
  renderStrava();
  await Promise.all([balance(), refresh()]);
  let after = null;
  try { after = sessionStorage.getItem("rop-after-strava"); sessionStorage.removeItem("rop-after-strava"); } catch { /* fine */ }
  if (after && stravaGet()?.access_token && rows.some((r) => r.id === Number(after))) stravaPicker(Number(after));
}

async function balance() {
  try {
    const acc = await horizon.loadAccount(me);
    const b = acc.balances.find((x) => x.asset_code === "USDC" && x.asset_issuer === cfg.usdc.issuer);
    usdc = b ? Number(b.balance) : 0;
  } catch { usdc = 0; }
  $("usdc").textContent = money(usdc);
  $("whoBal").textContent = `${money(usdc)} USDC`;
  $("faucetBox").hidden = usdc >= 20;
  updateSummary();
}

/** Testnet only: friendbot XLM if needed, a USDC trustline, and 50 XLM swapped to USDC on the testnet DEX. */
async function faucet() {
  const btn = $("faucet");
  btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Waiting for Varial…';
  try {
    let acc = await horizon.loadAccount(me).catch(() => null);
    if (!acc) {
      btn.innerHTML = '<span class="spin"></span> Creating your testnet account…';
      await fetch(`https://friendbot.stellar.org/?addr=${me}`);
      acc = await horizon.loadAccount(me);
    }
    const asset = new Asset(cfg.usdc.code, cfg.usdc.issuer);
    const b = new TransactionBuilder(acc, { fee: "1000", networkPassphrase: NETWORK });
    if (!acc.balances.some((x) => x.asset_code === "USDC" && x.asset_issuer === cfg.usdc.issuer)) b.addOperation(Operation.changeTrust({ asset }));
    b.addOperation(Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: "50", destination: me, destAsset: asset, destMin: "0.0000001", path: [] }));
    btn.innerHTML = '<span class="spin"></span> Approve in Varial…';
    const signed = await sign(b.setTimeout(120).build().toXDR());
    btn.innerHTML = '<span class="spin"></span> Swapping test XLM for USDC…';
    await horizon.submitTransaction(TransactionBuilder.fromXDR(signed, NETWORK));
    await balance();
    toast(`You have ${money(usdc)} test USDC.`, "ok");
  } catch (e) {
    toast("Could not get test USDC: " + e.message, "bad");
  } finally { btn.disabled = false; btn.textContent = "Get test USDC"; }
}

// ---------- create a challenge ----------
let goalKm = 10;
const destName = () => {
  const pool = document.querySelector("input[name=dest]:checked").value === "pool";
  return pool ? "your club's pool" : $("cause").selectedOptions[0]?.textContent ?? "the cause";
};
function chipGroup(id, attr, onPick) {
  $(id).addEventListener("click", (e) => {
    const b = e.target.closest(`button[${attr}]`);
    if (!b) return;
    [...$(id).querySelectorAll("button")].forEach((x) => x.classList.toggle("on", x === b));
    onPick(b.getAttribute(attr));
    updateSummary();
  });
}
function setDays(n) {
  const d = new Date(); d.setDate(d.getDate() + Number(n));
  $("deadline").value = d.toISOString().slice(0, 10);
}
function terms() {
  const end = new Date($("deadline").value + "T23:59:59");
  return { goal_m: Math.round(goalKm * 1000), t_start: Math.floor(now()) - 60, t_end: Math.floor(end.getTime() / 1000), vmax10: Number($("pace").value) };
}
function updateSummary() {
  const t = terms(), amount = Number($("amount").value) || 0;
  const valid = Number.isFinite(t.t_end) && t.t_end > now();
  let html = valid
    ? `You stake <b>${money(amount)} USDC</b> to run <b>${km(t.goal_m)} km</b> by <b>${day(t.t_end)}</b> (${left(t.t_end)}). Miss it and it goes to <b>${esc(destName())}</b>.`
    : "Pick a deadline in the future.";
  if (usdc != null && amount > usdc) html += `<span class="warn">You have ${money(usdc)} USDC. Get test USDC above first.</span>`;
  $("summary").innerHTML = html;
  $("go").textContent = amount ? `Stake ${money(amount)} USDC and start` : "Stake and start";
}
function setupForm() {
  chipGroup("km", "data-km", (v) => (goalKm = Number(v)));
  chipGroup("days", "data-days", setDays);
  chipGroup("stake", "data-usdc", (v) => ($("amount").value = v));
  setDays(7);
  $("deadline").min = new Date().toISOString().slice(0, 10);
  $("deadline").addEventListener("input", () => { $("days").querySelectorAll("button").forEach((x) => x.classList.remove("on")); updateSummary(); });
  $("amount").addEventListener("input", () => { $("stake").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.usdc === $("amount").value)); updateSummary(); });
  $("cause").innerHTML = cfg.causes.map((c) => `<option value="${c.address}">${esc(c.name)}</option>`).join("");
  $("cause").addEventListener("change", updateSummary);
  $("witness").placeholder = `${short(cfg.witness)} (Run or Pay test witness)`;
  document.querySelectorAll("input[name=dest]").forEach((r) => r.addEventListener("change", () => {
    const pool = document.querySelector("input[name=dest]:checked").value === "pool";
    $("pool").hidden = !pool; $("cause").hidden = pool;
    updateSummary();
  }));
  $("form").addEventListener("submit", (e) => { e.preventDefault(); create(); });
  $("newBtn").addEventListener("click", () => showCreate(true));
  $("closeCreate").addEventListener("click", () => showCreate(false));
  updateSummary();
}
function showCreate(on) {
  $("create").hidden = !on;
  $("newBtn").hidden = on;
  if (on) $("create").scrollIntoView({ behavior: "smooth", block: "start" });
}

function step(list, name, state) {
  const li = $(list).querySelector(`[data-s=${name}]`);
  if (li) li.className = state;
}

async function create() {
  const amount = Number($("amount").value);
  const kind = document.querySelector("input[name=dest]:checked").value;
  const destination = { kind, address: kind === "pool" ? $("pool").value.trim() : $("cause").value };
  const t = terms();
  if (!(amount > 0)) return toast("Choose a stake.", "bad");
  if (usdc == null || usdc < amount) return toast(`You need ${amount} USDC on testnet. Use "Get test USDC" first.`, "bad");
  if (!(t.t_end > t.t_start)) return toast("Pick a deadline in the future.", "bad");
  if (kind === "pool" && !/^G[A-Z2-7]{55}$/.test(destination.address)) return toast("Paste the club pool's Stellar address (starts with G).", "bad");

  const dlg = $("flow");
  $("fTitle").textContent = `${km(t.goal_m)} km by ${day(t.t_end)}`;
  $("fSub").textContent = `Approve each step in Varial. Your ${money(amount)} USDC goes into a Trustless Work escrow, not to Run or Pay.`;
  $("fSteps").querySelectorAll("li").forEach((li) => (li.className = ""));
  $("fDone").hidden = true; $("fClose").hidden = true;
  dlg.showModal();
  let cur = "escrow";
  try {
    step("fSteps", "escrow", "now");
    const dep = await api("/api/escrow", { runner: me, terms: t, amount, witness: $("witness").value.trim() || undefined, destination });
    const created = await api("/api/tw/send", { signedXdr: await sign(dep.unsignedTransaction) });
    const escrow = created.contractId;
    if (!escrow) throw new Error("Trustless Work did not return the escrow address");
    step("fSteps", "escrow", "done"); cur = "fund"; step("fSteps", "fund", "now");
    const fund = await api("/api/escrow/fund", { contractId: escrow, runner: me, amount });
    await api("/api/tw/send", { signedXdr: await sign(fund.unsignedTransaction) });
    step("fSteps", "fund", "done"); cur = "open"; step("fSteps", "open", "now");
    const tx = await openTx(me, t, escrow);
    const { value: id } = await send(await sign(tx.toXDR()));
    await api("/api/challenges", { id, destination });
    step("fSteps", "open", "done");
    $("fDone").innerHTML = `<div class="win"><span class="num acc">Go run.</span><p>Challenge #${id} is live. Upload your GPX after each run.</p>
      <a href="${EXPERT}/contract/${escrow}" target="_blank" rel="noopener">See the escrow on Stellar Expert ↗</a></div>`;
    $("fDone").hidden = false;
    showCreate(false);
    await Promise.all([balance(), refresh()]);
  } catch (e) {
    step("fSteps", cur, "fail");
    $("fDone").innerHTML = `<div class="errbox">${esc(explain(e))}</div>`;
    $("fDone").hidden = false;
  } finally { $("fClose").hidden = false; }
}

// ---------- the list ----------
function card(c) {
  if (c.error) return `<article class="ch"><span class="hint">#${c.id}: ${esc(c.error)}</span></article>`;
  const [label, cls] = status(c);
  const pct = Math.min(100, (100 * c.proven_m) / c.goal_m);
  const mine = c.runner === me, witness = c.witness === me;
  const canRun = mine && !c.met && !c.flags?.disputed && now() <= c.t_end;
  const canResolve = witness && c.flags?.disputed && !c.flags?.resolved;
  const to = c.destination?.kind === "pool" ? "the club pool" : "the cause";
  let note = "";
  if (c.flags?.released) note = `<div class="note ok">Goal met. ${money(c.amount)} USDC went back to your wallet (Trustless Work keeps 0.3%).</div>`;
  else if (c.met) note = `<div class="note ok">Goal met. The judge releases your stake within a minute.</div>`;
  else if (c.flags?.resolved) note = `<div class="note">The deadline passed. The stake went to ${to}.</div>`;
  else if (c.flags?.disputed) note = `<div class="note">The deadline passed short of the goal. The witness sends the stake to ${to}.</div>`;
  return `<article class="ch is-${cls}">
    <div class="head"><div><div class="goal">${km(c.goal_m)}<small>km</small></div><div class="sub">by ${day(c.t_end)} · ${c.flags?.released || c.flags?.resolved ? "settled" : now() <= c.t_end ? left(c.t_end) : "ended"}</div></div><span class="tag ${cls}">${label}</span></div>
    <div class="lane" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
    <div class="lane-legend"><span>${km(c.proven_m)} km proven</span><span>${Math.round(pct)}%</span></div>
    <dl class="meta">
      <div><dt>Stake</dt><dd>${c.amount != null ? money(c.amount) : "?"} USDC</dd></div>
      <div><dt>Runs</dt><dd>${c.runs}</dd></div>
      <div><dt>If missed</dt><dd>${c.destination?.kind === "pool" ? "Club pool" : "Cause"}</dd></div>
    </dl>
    ${note}
    ${canRun ? `<div class="newslot" data-new="${c.id}" hidden></div>` : ""}
    ${canRun ? `<div class="acts">
      <label class="btn primary">⬆ Upload a run (GPX)<input type="file" accept=".gpx,application/gpx+xml" data-run="${c.id}" hidden></label>
      ${cfg.strava ? `<button class="btn sm strava" data-strava="${c.id}">From Strava</button>` : ""}
      <div class="menu"><button class="btn sm" data-menu="${c.id}" aria-haspopup="true">Try a sample</button></div>
    </div>` : ""}
    ${canResolve ? `<div class="acts"><button class="btn primary" data-resolve="${c.id}">Send the stake to ${to}</button></div>` : ""}
    <div class="links"><span>#${c.id}</span>${witness && !mine ? "<span>you are the witness</span>" : ""}<a href="${EXPERT}/contract/${c.escrow}" target="_blank" rel="noopener">Escrow ↗</a><a href="${EXPERT}/contract/${REGISTRY}" target="_blank" rel="noopener">Run registry ↗</a></div>
  </article>`;
}

async function refresh() {
  const list = $("list");
  if (!rows.length) list.innerHTML = '<div class="skeleton"></div>';
  try {
    rows = (await api(`/api/challenges?address=${me}`)).filter((c) => c.runner === me || c.witness === me);
    if (!rows.length) {
      $("mineTitle").textContent = "Your first challenge";
      list.innerHTML = "";
      $("newBtn").hidden = true;
      showCreate(true);
      $("closeCreate").hidden = true;
      return;
    }
    $("mineTitle").textContent = "Your challenges";
    $("closeCreate").hidden = false;
    if ($("create").hidden) $("newBtn").hidden = false;
    list.innerHTML = rows.map(card).join("");
    stravaNew();
  } catch (e) {
    list.innerHTML = `<div class="errbox">Could not load your challenges: ${esc(e.message)}</div>`;
  }
}

async function resolve(id, btn) {
  btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Approve in Varial…';
  try {
    const r = await api("/api/escrow/resolve", { id, witness: me });
    await api("/api/tw/send", { signedXdr: await sign(r.unsignedTransaction) });
    toast(`Challenge #${id} settled: the stake went to its destination.`, "ok");
    await refresh();
  } catch (e) { toast("Could not resolve: " + explain(e), "bad"); btn.disabled = false; btn.textContent = "Try again"; }
}

function sampleMenu(btn) {
  document.querySelector(".menu-list")?.remove();
  const id = Number(btn.dataset.menu);
  const m = document.createElement("div");
  m.className = "menu-list";
  m.innerHTML = `<button data-sample="honest"><b>An honest 10.2 km run</b><span>6 laps of a park at 5:30 min/km</span></button>
    <button data-sample="cheat"><b>A cheat: 3 km run + 12 km by car</b><span>See how much the proof accepts</span></button>`;
  btn.parentElement.append(m);
  m.addEventListener("click", (e) => {
    const b = e.target.closest("[data-sample]");
    if (!b) return;
    m.remove();
    const c = rows.find((r) => r.id === id);
    const cheat = b.dataset.sample === "cheat", secs = cheat ? CHEAT_SECONDS : HONEST_SECONDS;
    // date it inside the window: ending now if the challenge is old enough, otherwise just after it opened
    const start = Math.min(Math.max(c.t_start + 60, Math.floor(now()) - secs - 60), c.t_end - secs - 1);
    proveDialog(id, cheat ? carCheat(start) : honestRun(start), cheat ? "Sample: car cheat" : "Sample: 10.2 km").catch((err) => toast(err.message, "bad"));
  });
  setTimeout(() => document.addEventListener("click", function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener("click", off); } }), 0);
}


// ---------- Strava: activities read in the browser, straight from Strava ----------
const STRAVA_KEY = "rop-strava";
const stravaGet = () => { try { return JSON.parse(localStorage.getItem(STRAVA_KEY) ?? "null"); } catch { return null; } };
const stravaSet = (v) => { try { v ? localStorage.setItem(STRAVA_KEY, JSON.stringify(v)) : localStorage.removeItem(STRAVA_KEY); } catch { /* private window */ } };
async function stravaFetch(path) {
  let s = stravaGet();
  if (!s?.access_token) throw new Error("not connected to Strava");
  if (s.expires_at * 1000 < Date.now() + 60_000) {
    const t = await api("/api/strava/refresh", { refresh_token: s.refresh_token });
    s = { ...s, ...t, athlete: s.athlete }; stravaSet(s);
  }
  const r = await fetch(`https://www.strava.com/api/v3${path}`, { headers: { Authorization: `Bearer ${s.access_token}` } });
  if (r.status === 401) { stravaSet(null); renderStrava(); throw new Error("Strava access ended. Connect Strava again."); }
  if (r.status === 429) throw new Error("Strava's rate limit was hit. Try again in 15 minutes.");
  if (!r.ok) throw new Error(`Strava answered ${r.status}`);
  return r.json();
}
function renderStrava() {
  const s = stravaGet(), box = $("stravaBox");
  if (!box) return;
  box.hidden = !cfg?.strava;
  box.innerHTML = s?.access_token
    ? `<span class="dot"></span><span>Strava connected${s.athlete?.name ? ` as <b>${esc(s.athlete.name)}</b>` : ""}</span><button class="btn link" id="stravaOff">Disconnect</button>`
    : `<span>Connect Strava to prove runs without exporting files.</span><a class="btn sm strava" href="/api/strava/login">Connect Strava</a>`;
  $("stravaOff")?.addEventListener("click", () => { stravaSet(null); renderStrava(); toast("Strava disconnected from this browser.", "ok", 3000); });
}
const PROVEN_KEY = "rop-proven";
const provenGet = () => { try { return JSON.parse(localStorage.getItem(PROVEN_KEY) ?? "{}"); } catch { return {}; } };
function markProven(id, actId) {
  const all = provenGet(); all[id] = [...new Set([...(all[id] ?? []), String(actId)])];
  try { localStorage.setItem(PROVEN_KEY, JSON.stringify(all)); } catch { /* fine */ }
}
let stravaRuns = null; // outdoor runs since the oldest running challenge, fetched once per refresh
async function stravaNew() {
  const open = rows.filter((c) => c.runner === me && !c.met && !c.flags?.disputed && now() <= c.t_end);
  if (!cfg?.strava || !stravaGet()?.access_token || !open.length) return;
  try {
    const after = Math.min(...open.map((c) => c.t_start));
    stravaRuns = (await stravaFetch(`/athlete/activities?after=${after}&per_page=50`)).filter(isOutdoorRun);
  } catch { return; }
  const proven = provenGet();
  for (const c of open) {
    const fresh = stravaRuns.filter((a) => Date.parse(a.start_date) / 1000 >= c.t_start && !(proven[c.id] ?? []).includes(String(a.id)));
    const slot = document.querySelector(`[data-new="${c.id}"]`);
    if (!slot || !fresh.length) continue;
    const kmSum = fresh.reduce((t, a) => t + a.distance, 0);
    slot.innerHTML = `<button class="newruns" data-strava="${c.id}"><span class="dot"></span><span><b>${fresh.length} new run${fresh.length === 1 ? "" : "s"} on Strava</b> · ${km(kmSum, 1)} km not counted yet</span><span class="go">Prove →</span></button>`;
    slot.hidden = false;
  }
}

async function stravaPicker(id) {
  if (!stravaGet()?.access_token) {
    try { sessionStorage.setItem("rop-after-strava", String(id)); } catch { /* fine */ }
    location.href = "/api/strava/login";
    return;
  }
  const c = rows.find((r) => r.id === id);
  const dlg = $("strava");
  $("sList").innerHTML = '<div class="skeleton" style="height:160px"></div>';
  $("sSub").textContent = `Runs since ${day(c.t_start)}. Your route goes from Strava to this browser only.`;
  dlg.showModal();
  try {
    const acts = (await stravaFetch(`/athlete/activities?after=${c.t_start}&per_page=50`)).filter((a) => Date.parse(a.start_date) / 1000 >= c.t_start);
    const runs = acts.filter(isOutdoorRun);
    if (!runs.length) {
      $("sList").innerHTML = `<div class="empty"><b>No runs yet</b><span>${acts.length ? "Only activities without a GPS run (treadmill, bike…) since this challenge started." : "Nothing on Strava since this challenge started."} Go run, let your watch sync to Strava, then come back.</span></div>`;
      return;
    }
    const done = provenGet()[id] ?? [];
    $("sList").innerHTML = runs.map((a) => {
      const counted = done.includes(String(a.id));
      const pace = a.distance ? a.moving_time / 60 / (a.distance / 1000) : 0;
      return `<button class="act${counted ? " counted" : ""}" data-act="${a.id}" ${counted ? "disabled" : ""}><span class="act-main"><b>${esc(a.name)}</b><span>${new Date(a.start_date).toLocaleString("en", { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span></span>
        <span class="act-km">${km(a.distance, 2)}<small>km</small></span><span class="act-pace">${counted ? "counted ✓" : `${Math.floor(pace)}:${String(Math.round((pace % 1) * 60)).padStart(2, "0")} /km`}</span></button>`;
    }).join("");
    $("sList").onclick = async (e) => {
      const b = e.target.closest("[data-act]");
      if (!b) return;
      const a = runs.find((x) => String(x.id) === b.dataset.act);
      b.disabled = true; b.querySelector(".act-pace").innerHTML = '<span class="spin"></span>';
      try {
        const streams = await stravaFetch(`/activities/${a.id}/streams?keys=latlng,time,heartrate&key_by_type=true`);
        dlg.close();
        await proveDialog(id, streamsToPoints(a, streams), `Strava: ${a.name}`, () => markProven(id, a.id));
      } catch (err) { toast(err.message, "bad"); b.disabled = false; }
    };
  } catch (e) {
    $("sList").innerHTML = `<div class="errbox">${esc(e.message)}</div>`;
  }
}

// ---------- proving a run, in the browser ----------
let zkeyBytes = null;
async function loadZkey(onProgress) {
  if (zkeyBytes) return zkeyBytes;
  let res = null, cache = null;
  try { cache = await caches.open("run-or-pay-zk-v1"); res = await cache.match("/zk/run.zkey"); } catch { /* no Cache Storage */ }
  const fromCache = !!res;
  if (!res) res = await fetch("/zk/run.zkey");
  if (!res.ok) throw new Error("could not download the proving key");
  const total = Number(res.headers.get("Content-Length")) || 79_575_750;
  const reader = res.clone().body.getReader();
  const out = new Uint8Array(total);
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out.set(value, got); got += value.length;
    onProgress(got / total, fromCache);
  }
  if (!fromCache && cache) cache.put("/zk/run.zkey", res).catch(() => {});
  return (zkeyBytes = out.subarray(0, got));
}

async function proveDialog(id, gpxText, source, onProven) {
  const dlg = $("prove"), go = $("pGo");
  $("pTitle").textContent = source ?? "Prove a run";
  $("pBody").innerHTML = '<div class="skeleton" style="height:120px"></div>';
  $("pSteps").hidden = true; $("pBarWrap").hidden = true; $("pResult").innerHTML = "";
  $("pSteps").querySelectorAll("li").forEach((li) => (li.className = ""));
  go.hidden = true; go.disabled = false; $("pClose").textContent = "Close";
  dlg.showModal();
  const c = await api(`/api/challenge?id=${id}`);
  const pts = Array.isArray(gpxText) ? gpxText : parseGpx(gpxText);
  if (pts.length < 2) { $("pBody").innerHTML = '<div class="errbox">That file has no track points with times. Export the GPX again from Strava (activity → ⋯ → Export GPX).</div>'; return; }
  const s = summarize(pts);
  const inWindow = pts[0].time >= c.t_start && pts[pts.length - 1].time <= c.t_end;
  const { input, provable } = circuitInput(pts, { goal: MIN_RUN_M, tStart: c.t_start, tEnd: c.t_end, vmax10: c.vmax10, challenge: id });
  const pace = s.paceMinKm ? `${Math.floor(s.paceMinKm)}:${String(Math.round((s.paceMinKm % 1) * 60)).padStart(2, "0")}` : "–";
  const capped = provable < s.meters * 0.95;
  $("pBody").innerHTML = `<dl class="facts">
      <div class="${capped ? "lo" : ""}"><dt>In the file</dt><dd>${km(s.meters, 2)} km</dd></div>
      <div class="hi"><dt>Provable</dt><dd>${km(provable, 2)} km</dd></div>
      <div><dt>Avg pace</dt><dd>${pace} /km</dd></div>
      <div><dt>Started</dt><dd>${new Date(pts[0].time * 1000).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</dd></div>
    </dl>
    ${capped ? `<div class="warnbox">Only ${km(provable, 2)} of ${km(s.meters, 2)} km counts. Stretches faster than the pace limit (${(c.vmax10 / 10).toFixed(1)} m/s) are capped, and long gaps between points count as a straight line.</div>` : ""}
    <p class="privacy">Read on this device. Only the proof and a commitment are sent; the route stays here.</p>`;
  if (!inWindow) { $("pResult").innerHTML = `<div class="errbox">This run is outside the challenge window (${day(c.t_start)} to ${day(c.t_end)}). Only runs after you created the challenge count.</div>`; return; }
  if (provable < MIN_RUN_M) { $("pResult").innerHTML = '<div class="errbox">A run must prove at least 1 km.</div>'; return; }
  go.hidden = false;
  go.textContent = `Prove ${km(provable, 2)} km`;
  go.onclick = async (e) => {
    e.preventDefault();
    go.disabled = true; go.innerHTML = '<span class="spin"></span> Working…';
    $("pSteps").hidden = false;
    let cur = "key";
    step("pSteps", "read", "done"); step("pSteps", "key", "now");
    const bar = $("pBar");
    try {
      $("pBarWrap").hidden = false;
      const zkey = await loadZkey((f, cached) => { bar.style.width = `${Math.round(f * 100)}%`; $("pKey").textContent = cached ? "from this browser's cache" : `downloading 80 MB… ${Math.round(f * 100)}%`; });
      $("pBarWrap").hidden = true; $("pKey").textContent = "ready";
      step("pSteps", "key", "done"); cur = "prove"; step("pSteps", "prove", "now");
      const t0 = performance.now();
      const tick = setInterval(() => ($("pProve").textContent = `in your browser… ${((performance.now() - t0) / 1000).toFixed(0)} s`), 500);
      await new Promise((r) => setTimeout(r, 60));
      let res;
      try { res = await window.snarkjs.groth16.fullProve(input, "/zk/run.wasm", { type: "mem", data: zkey }); } finally { clearInterval(tick); }
      $("pProve").textContent = `done in ${((performance.now() - t0) / 1000).toFixed(1)} s`;
      step("pSteps", "prove", "done"); cur = "chain"; step("pSteps", "chain", "now");
      const pub = encodePublic(res.publicSignals);
      const r = await api("/api/runs", { id, public: pub, proof: encodeProof(res.proof) });
      step("pSteps", "chain", "done");
      onProven?.();
      const met = r.challenge.met;
      $("pResult").innerHTML = `<div class="win"><span class="num">+${km(pub.meters, 2)} km</span>
        <p>${met ? "<b>Goal met!</b> The judge releases your stake within a minute." : `${km(r.challenge.proven_m)} of ${km(r.challenge.goal_m)} km. Keep going.`}</p>
        <a href="${EXPERT}/tx/${r.hash}" target="_blank" rel="noopener">See the verification on Stellar Expert ↗</a></div>`;
      go.hidden = true; $("pClose").textContent = "Done";
      refresh();
      if (met) setTimeout(() => { refresh(); balance(); }, 25_000);
    } catch (err) {
      step("pSteps", cur, "fail");
      if (/already counted/i.test(explain(err))) onProven?.();
      $("pBarWrap").hidden = true;
      $("pResult").innerHTML = `<div class="errbox">${esc(explain(err))}</div>`;
      go.disabled = false; go.textContent = "Try again";
    }
  };
}

// ---------- boot ----------
async function boot() {
  loadBoard();
  cfg = await api("/api/config").catch(() => null);
  if (!cfg) return toast("The Run or Pay server is not reachable right now.", "bad", 0);
  setupForm();
  document.querySelectorAll("[data-connect]").forEach((b) => b.addEventListener("click", connect));
  $("connect").addEventListener("click", connect);
  $("who").addEventListener("click", () => { $("app").scrollIntoView({ behavior: "smooth" }); });
  $("addr").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(me); toast("Address copied.", "ok", 2000); } catch { toast(me, "", 8000); }
  });
  $("faucet").addEventListener("click", faucet);
  $("refresh").addEventListener("click", () => { refresh(); balance(); });
  $("pClose").addEventListener("click", () => $("prove").close());
  $("pX").addEventListener("click", () => $("prove").close());
  $("fClose").addEventListener("click", () => $("flow").close());
  $("list").addEventListener("change", async (e) => {
    const inp = e.target.closest("input[data-run]");
    if (inp?.files?.[0]) {
      const f = inp.files[0];
      proveDialog(Number(inp.dataset.run), await f.text(), f.name).catch((err) => toast(err.message, "bad"));
    }
    if (inp) inp.value = "";
  });
  $("list").addEventListener("click", (e) => {
    const r = e.target.closest("button[data-resolve]");
    if (r) return resolve(Number(r.dataset.resolve), r);
    const m = e.target.closest("button[data-menu]");
    if (m) sampleMenu(m);
    const st = e.target.closest("button[data-strava]");
    if (st) stravaPicker(Number(st.dataset.strava));
  });
  $("sClose").addEventListener("click", () => $("strava").close());
  const back = stravaGet();
  if (back?.error) { toast(back.error, "bad"); stravaSet(null); }
  else if (back?.access_token && !back.seen) { stravaSet({ ...back, seen: true }); toast(`Strava connected${back.athlete?.name ? ` as ${back.athlete.name}` : ""}.`, "ok"); }
  // keep "Met · releasing" cards moving while the page is open
  setInterval(() => { if (me && rows.some((c) => c.met && !c.flags?.released)) { refresh(); balance(); } }, 20_000);
  try { if ((await isConnected()).isConnected && (await isAllowed()).isAllowed) await connect(); } catch { /* not connected yet */ }
}
boot();
