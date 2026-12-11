import "./style.css";
import { isAllowed, isConnected, requestAccess, getNetwork, signTransaction } from "@stellar/freighter-api";
import { Asset, Horizon, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { circuitInput, parseGpx, summarize } from "../../circuits/gpx.mjs";
import { encodeProof, encodePublic } from "../../circuits/encode.mjs";
import { NETWORK, explain, openTx, send } from "./registry.js";

const $ = (id) => document.getElementById(id);
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const MIN_RUN_M = 1000;
let me = null, cfg = null, usdc = null;

// ---------- small helpers ----------
async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}
function notice(msg, bad = false) {
  const n = $("notice");
  n.hidden = !msg;
  n.className = "notice" + (bad ? " bad" : "");
  n.textContent = msg ?? "";
  if (msg) n.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const km = (m) => (m / 1000).toLocaleString("en", { maximumFractionDigits: 2 });
const day = (t) => new Date(t * 1000).toLocaleDateString("en", { month: "short", day: "numeric" });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

async function sign(xdrText) {
  const r = await signTransaction(xdrText, { networkPassphrase: NETWORK, address: me });
  if (r.error) throw new Error(r.error.message ?? "signature declined");
  return r.signedTxXdr;
}

// ---------- wallet ----------
async function connect() {
  const c = await isConnected();
  if (!c.isConnected) return notice("Install Freighter (freighter.app) and switch it to Testnet to use Run or Pay.", true);
  const a = await requestAccess();
  if (a.error) return notice(a.error.message ?? "Wallet access declined", true);
  const n = await getNetwork();
  if (n.networkPassphrase !== NETWORK) return notice("Switch Freighter to Testnet, then connect again.", true);
  me = a.address;
  $("connect").textContent = short(me);
  $("addr").textContent = me;
  ["account", "mine", "create"].forEach((id) => ($(id).hidden = false));
  $("hero").classList.add("compact");
  notice(null);
  await Promise.all([balance(), refresh()]);
}

async function balance() {
  try {
    const acc = await horizon.loadAccount(me);
    const b = acc.balances.find((x) => x.asset_code === "USDC" && x.asset_issuer === cfg.usdc.issuer);
    usdc = b ? Number(b.balance) : null;
  } catch { usdc = null; }
  $("usdc").textContent = usdc == null ? "–" : usdc.toFixed(2);
  $("faucet").hidden = usdc != null && usdc >= 20;
}

/** Testnet only: friendbot XLM if needed, a USDC trustline, and 50 XLM swapped to USDC on the testnet DEX. */
async function faucet() {
  const btn = $("faucet");
  btn.disabled = true;
  try {
    let acc = await horizon.loadAccount(me).catch(() => null);
    if (!acc) {
      notice("Funding your testnet account with friendbot…");
      await fetch(`https://friendbot.stellar.org/?addr=${me}`);
      acc = await horizon.loadAccount(me);
    }
    const asset = new Asset(cfg.usdc.code, cfg.usdc.issuer);
    const b = new TransactionBuilder(acc, { fee: "1000", networkPassphrase: NETWORK });
    if (!acc.balances.some((x) => x.asset_code === "USDC" && x.asset_issuer === cfg.usdc.issuer)) b.addOperation(Operation.changeTrust({ asset }));
    b.addOperation(Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: "50", destination: me, destAsset: asset, destMin: "0.0000001", path: [] }));
    notice("Sign in Freighter: a USDC trustline and 50 test XLM swapped to test USDC.");
    const signed = await sign(b.setTimeout(120).build().toXDR());
    await horizon.submitTransaction(TransactionBuilder.fromXDR(signed, NETWORK));
    notice("You have test USDC.");
    await balance();
  } catch (e) {
    notice("Could not get test USDC: " + e.message, true);
  } finally { btn.disabled = false; }
}

// ---------- create a challenge ----------
let goalKm = 10;
function setupForm() {
  $("km").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-km]");
    if (!b) return;
    goalKm = Number(b.dataset.km);
    [...$("km").children].forEach((x) => x.classList.toggle("on", x === b));
  });
  const d = new Date(); d.setDate(d.getDate() + 7);
  $("deadline").value = d.toISOString().slice(0, 10);
  $("deadline").min = new Date().toISOString().slice(0, 10);
  $("cause").innerHTML = cfg.causes.map((c) => `<option value="${c.address}">${esc(c.name)}</option>`).join("");
  $("witness").placeholder = `${short(cfg.witness)} (Run or Pay test witness)`;
  document.querySelectorAll("input[name=dest]").forEach((r) => r.addEventListener("change", () => {
    const pool = document.querySelector("input[name=dest]:checked").value === "pool";
    $("pool").hidden = !pool; $("cause").hidden = pool;
  }));
  $("form").addEventListener("submit", (e) => { e.preventDefault(); create(); });
}

function step(name, state) {
  $("steps").hidden = false;
  const li = $("steps").querySelector(`[data-s=${name}]`);
  li.className = state;
}

async function create() {
  const go = $("go");
  const amount = Number($("amount").value);
  const kind = document.querySelector("input[name=dest]:checked").value;
  const destination = { kind, address: kind === "pool" ? $("pool").value.trim() : $("cause").value };
  const end = new Date($("deadline").value + "T23:59:59");
  const terms = { goal_m: Math.round(goalKm * 1000), t_start: Math.floor(Date.now() / 1000) - 60, t_end: Math.floor(end.getTime() / 1000), vmax10: Number($("pace").value) };
  if (usdc == null || usdc < amount) return notice(`You need ${amount} USDC on testnet. Use "Get test USDC" first.`, true);
  if (terms.t_end <= terms.t_start) return notice("Pick a deadline in the future.", true);
  go.disabled = true;
  $("steps").querySelectorAll("li").forEach((li) => (li.className = ""));
  try {
    step("escrow", "now");
    const dep = await api("/api/escrow", { runner: me, terms, amount, witness: $("witness").value.trim() || undefined, destination });
    const created = await api("/api/tw/send", { signedXdr: await sign(dep.unsignedTransaction) });
    const escrow = created.contractId;
    if (!escrow) throw new Error("Trustless Work did not return the escrow address");
    step("escrow", "done"); step("fund", "now");
    const fund = await api("/api/escrow/fund", { contractId: escrow, runner: me, amount });
    await api("/api/tw/send", { signedXdr: await sign(fund.unsignedTransaction) });
    step("fund", "done"); step("open", "now");
    const tx = await openTx(me, terms, escrow);
    const { value: id } = await send(await sign(tx.toXDR()));
    await api("/api/challenges", { id, destination });
    step("open", "done");
    notice(`Challenge #${id} is live: ${goalKm} km by ${day(terms.t_end)}, ${amount} USDC at stake. Go run.`);
    await Promise.all([balance(), refresh()]);
  } catch (e) {
    notice("Could not create the challenge: " + explain(e), true);
  } finally { go.disabled = false; }
}

// ---------- the list ----------
function status(c) {
  if (c.flags?.released) return ["Met · stake returned", "ok"];
  if (c.flags?.resolved) return ["Missed · stake donated", "bad"];
  if (c.flags?.disputed) return ["Missed · waiting for witness", "warn"];
  if (c.met) return ["Met · releasing", "ok"];
  if (Date.now() / 1000 > c.t_end) return ["Deadline passed", "warn"];
  return ["Running", ""];
}

async function refresh() {
  const list = $("list");
  list.innerHTML = '<p class="hint">Loading…</p>';
  try {
    const rows = await api(`/api/challenges?address=${me}`);
    if (!rows.length) { list.innerHTML = '<p class="hint">No challenges yet. Create one below.</p>'; return; }
    list.innerHTML = rows.map((c) => {
      if (c.error) return `<div class="ch"><span class="hint">#${c.id}: ${esc(c.error)}</span></div>`;
      const [label, cls] = status(c);
      const pct = Math.min(100, (100 * c.proven_m) / c.goal_m);
      const mine = c.runner === me, witness = c.witness === me;
      const canRun = mine && !c.met && !c.flags?.disputed && Date.now() / 1000 <= c.t_end;
      const canResolve = witness && c.flags?.disputed && !c.flags?.resolved;
      return `<article class="ch">
        <div class="head"><span class="goal">${km(c.goal_m)} km</span><span class="tag ${cls}">${label}</span></div>
        <div class="lane" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
        <div class="meta"><span><b>${km(c.proven_m)}</b> km proven in ${c.runs} run${c.runs === 1 ? "" : "s"}</span><span>by <b>${day(c.t_end)}</b></span><span><b>${c.amount ?? "?"}</b> USDC</span><span>#${c.id}</span>${witness && !mine ? "<span>you are the witness</span>" : ""}</div>
        ${canRun ? `<label class="btn primary">Upload a run (GPX)<input type="file" accept=".gpx,application/gpx+xml" data-run="${c.id}" hidden></label>` : ""}
        ${canResolve ? `<button class="btn primary" data-resolve="${c.id}">Send the stake to ${c.destination?.kind === "pool" ? "the club pool" : "the cause"}</button>` : ""}
      </article>`;
    }).join("");
  } catch (e) {
    list.innerHTML = `<p class="hint">Could not load: ${esc(e.message)}</p>`;
  }
}

async function resolve(id, btn) {
  btn.disabled = true;
  try {
    const r = await api("/api/escrow/resolve", { id, witness: me });
    await api("/api/tw/send", { signedXdr: await sign(r.unsignedTransaction) });
    notice(`Challenge #${id} settled: the stake went to its destination.`);
    await refresh();
  } catch (e) { notice("Could not resolve: " + e.message, true); btn.disabled = false; }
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

async function proveDialog(id, file) {
  const c = await api(`/api/challenge?id=${id}`);
  const pts = parseGpx(await file.text());
  const dlg = $("prove"), go = $("pGo");
  $("pTitle").textContent = `Prove a run for #${id}`;
  $("pBarWrap").hidden = true; $("pStatus").textContent = "";
  go.hidden = true; go.disabled = false;
  dlg.showModal();
  if (pts.length < 2) { $("pBody").innerHTML = "<p>That file has no track points with times.</p>"; return; }
  const s = summarize(pts);
  const inWindow = pts[0].time >= c.t_start && pts[pts.length - 1].time <= c.t_end;
  const { input, provable } = circuitInput(pts, { goal: MIN_RUN_M, tStart: c.t_start, tEnd: c.t_end, vmax10: c.vmax10, challenge: id });
  const pace = s.paceMinKm ? `${Math.floor(s.paceMinKm)}:${String(Math.round((s.paceMinKm % 1) * 60)).padStart(2, "0")} /km` : "–";
  $("pBody").innerHTML = `<dl class="facts">
      <div><dt>In the file</dt><dd>${km(s.meters)} km</dd></div>
      <div><dt>Provable</dt><dd>${km(provable)} km</dd></div>
      <div><dt>Pace</dt><dd>${pace}</dd></div>
      <div><dt>Date</dt><dd>${new Date(pts[0].time * 1000).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</dd></div>
    </dl>
    <p class="hint">Read on this device. Only the proof and a commitment are sent; the route stays here.${provable < s.meters * 0.95 ? " Some of the file does not count: straight-line distance between sampled points, or faster than the pace limit." : ""}</p>`;
  if (!inWindow) { $("pStatus").textContent = `This run is outside the challenge window (${day(c.t_start)} to ${day(c.t_end)}).`; return; }
  if (provable < MIN_RUN_M) { $("pStatus").textContent = "A run must prove at least 1 km."; return; }
  go.hidden = false;
  go.onclick = async (e) => {
    e.preventDefault();
    go.disabled = true;
    const bar = $("pBar"), st = $("pStatus");
    $("pBarWrap").hidden = false;
    try {
      const zkey = await loadZkey((f, cached) => { bar.style.width = `${Math.round(f * 100)}%`; st.textContent = cached ? "Loading the proving key…" : `Downloading the proving key (80 MB)… ${Math.round(f * 100)}%`; });
      st.textContent = "Proving on this device… (10–60 s)";
      bar.style.width = "100%";
      await new Promise((r) => setTimeout(r, 50));
      const t0 = performance.now();
      const { proof, publicSignals } = await window.snarkjs.groth16.fullProve(input, "/zk/run.wasm", { type: "mem", data: zkey });
      st.textContent = `Proved in ${((performance.now() - t0) / 1000).toFixed(1)} s. Verifying on Stellar…`;
      const r = await api("/api/runs", { id, public: encodePublic(publicSignals), proof: encodeProof(proof) });
      st.textContent = `Verified on chain: +${km(encodePublic(publicSignals).meters)} km. ${r.challenge.met ? "Goal met! The judge will release your stake." : `${km(r.challenge.proven_m)} of ${km(r.challenge.goal_m)} km.`}`;
      go.hidden = true;
      refresh();
    } catch (err) {
      st.textContent = "Could not prove this run: " + explain(err);
      go.disabled = false;
    }
  };
}

// ---------- boot ----------
async function boot() {
  cfg = await api("/api/config").catch(() => null);
  if (!cfg) return notice("The Run or Pay server is not reachable.", true);
  setupForm();
  $("connect").addEventListener("click", connect);
  $("faucet").addEventListener("click", faucet);
  $("refresh").addEventListener("click", refresh);
  $("pClose").addEventListener("click", () => $("prove").close());
  $("list").addEventListener("change", (e) => {
    const inp = e.target.closest("input[data-run]");
    if (inp?.files?.[0]) proveDialog(Number(inp.dataset.run), inp.files[0]).catch((err) => notice(err.message, true));
    if (inp) inp.value = "";
  });
  $("list").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-resolve]");
    if (b) resolve(Number(b.dataset.resolve), b);
  });
  try { if ((await isConnected()).isConnected && (await isAllowed()).isAllowed) await connect(); } catch { /* not connected yet */ }
}
boot();
