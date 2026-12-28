import "./style.css";
import * as W from "./wallet.js";
import { Asset, Horizon, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { circuitInput, parseGpx, summarize } from "../../circuits/gpx.mjs";
import { averageHr, circuitInputV2, N_V2 } from "../../circuits/gpx_v2.mjs";
import { encodeProof, encodePublic, encodePublicV2 } from "../../circuits/encode.mjs";
import { carCheat, CHEAT_SECONDS, HONEST_SECONDS, honestRun, pacedRun, pacedSeconds } from "../../circuits/samples.mjs";
import { isOutdoorActivity, streamsToPoints } from "../../circuits/strava.mjs";
import { NETWORK, chainId, currentRegistry, explain, openTx, registryOf, send } from "./registry.js";
import { lang, locale, setLang, t, translatePage } from "./i18n.js";
import { openCoach, setupCoach } from "./coach-ui.js";
import { forgetActivities, renderActivities, renderProfile } from "./profile.js";
import "./home.css";
import { streak } from "./streak.js";
import { createDuel, duelCard, duelMode, duelSummary, loadDuels, setupDuelForm } from "./duel-app.js";
import { bountyCard, bountyListCard, bountyStatus } from "./bounty-app.js";
import { setupBoardRanking } from "./ranking-view.js";
import { challengeTag, sportName, sportOf, ymd } from "./goals.js";
import { formGoal, formProblem, formSport, formTerms, formTitle, formType, goalSummary, resetGoalForm, setupGoalForm } from "./goal-form.js";
import { addressOf, attachPicker, hydrateNames, lookupName, openContacts, setAddress, who } from "./contacts.js";
import { stravaLinks } from "./strava-link.js";
import { rememberInvite, renderClub } from "./club.js";
import { installed, registerSW, setupInstall, shareLabel, shareLink } from "./pwa.js";
import { qr } from "./qr.js";
import { apiJson } from "./net.js";
import { drawAgenda, loadAgenda, setupAgenda } from "./agenda.js";
import { addTicket } from "./ticket-app.js";
import { pickPlace } from "./place-map.js";
import { COLORS, COLOR_NAMES, ICON_NAMES, iconSvg, medalFoot, medalFor, medalSvg } from "./medal.js";
import "./mobile.css";
import { renderHomeFeed, setupHomeFeed } from "./home-feed.js";
import { drawHero, getApp, metSeen, recentlyMet, heroActions, runDemo, setupMobile, show as showTab, splash } from "./mobile.js";

const $ = (id) => document.getElementById(id);
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const EXPERT = "https://stellar.expert/explorer/testnet";
const MIN_RUN_M = 1000;
/** What to run so the proof clears the goal: the v2 circuit joins 256 points in straight lines and floors each stretch
 *  to the decimetre, ~0.2–0.5% under the GPS on a normal route (v1 floored to the metre, ~1–2%). */
const safeMeters = (goal) => Math.ceil((goal * (currentRegistry().circuit === 2 ? 1.01 : 1.02) + 100) / 100) * 100;
let me = null, cfg = null, usdc = null, rows = [], events = [], rowsOf = null; // rowsOf: whose challenges `rows` holds

// ---------- small helpers ----------
/** The server's API: GETs are retried once on 502/503/504 with a friendly message (net.js). A linked phone sends its
 *  device token only where it matters (proofs and its own device routes), never to the rest. */
const api = (path, body) => {
  const tok = W.deviceToken();
  return apiJson(path, body, tok && /^\/api\/(runs|devices\/)/.test(path) ? { headers: { Authorization: `Bearer ${tok}` } } : undefined);
};
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const km = (m, d = 1) => (m / 1000).toLocaleString(locale, { minimumFractionDigits: 0, maximumFractionDigits: d });
const day = (t) => new Date(t * 1000).toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const money = (n) => Number(n).toLocaleString(locale, { maximumFractionDigits: 2 });
const now = () => Date.now() / 1000;
function left(tEnd) {
  const s = tEnd - now();
  if (s <= 0) return t("ended");
  if (s < 3600) return t("{n} min left", { n: Math.ceil(s / 60) });
  if (s < 86400 * 2) return t("{n} h left", { n: Math.round(s / 3600) });
  return t("{n} days left", { n: Math.floor(s / 86400) });
}

function toast(msg, kind = "", ms = 6000) {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.innerHTML = `<p>${esc(msg)}</p><button aria-label="Dismiss">✕</button>`;
  el.querySelector("button").onclick = () => el.remove();
  $("toasts").append(el);
  if (ms) setTimeout(() => el.remove(), kind === "bad" ? ms * 2 : ms);
}

const sign = (xdrText) => W.sign(xdrText);  // Varial or the passkey (web/src/wallet.js)
const wl = (s) => W.relabel(s);             // "Approve in Varial…" → "… your passkey" for passkey wallets

// ---------- the public board (landing) ----------
function status(c) {
  if (c.bounty?.reward != null) return bountyStatus(c);
  if (c.event) {
    if (c.event.stamped) return [t("Stamp ✓"), "ok"];
    if (c.met) return [t("Proven · stamping"), "ok"];
    if (now() > c.t_end) return [t("Event over"), "warn"];
    if (now() < c.t_start) return [t("Upcoming"), "run"];
    return [t("On now"), "run"];
  }
  if (c.flags?.released) return [t("Met · stake returned"), "ok"];
  if (c.flags?.resolved) return [t("Missed · stake donated"), "bad"];
  if (c.flags?.disputed) return [t("Missed · waiting for witness"), "warn"];
  if (c.met) return [t("Goal met · releasing"), "ok"];
  if (now() > c.t_end) return [t("Deadline passed"), "warn"];
  return [t("Running"), "run"];
}

async function loadBoard() {
  setupBoardRanking({ recentEl: $("boardRecent"), rankEl: $("boardRank") });
  try {
    const { stats, rows: recent } = await api("/api/recent");
    if (!recent.length) return;
    $("board").hidden = false;
    $("stats").innerHTML = [
      [t("Challenges"), stats.challenges, ""], [t("Runs proven"), stats.runs, ""],
      [t("Distance proven"), km(stats.proven_m, 0), "km"], [t("USDC staked"), money(stats.staked), ""],
    ].map(([k, v, u]) => `<div><dt>${k}</dt><dd>${v}${u ? `<small>${u}</small>` : ""}</dd></div>`).join("");
    $("recent").innerHTML = recent.map((c) => {
      const [label, cls] = status(c), pct = Math.min(100, (100 * c.proven_m) / c.goal_m);
      return `<article class="ch mini is-${cls}">
        <div class="head"><div><div class="goal">${km(c.goal_m)}<small>km</small></div><div class="sub">${who(c.runner)} · ${c.event ? esc(c.event.name ?? t("Event")) : c.bounty ? esc(c.bounty.name ?? "") : `${money(c.amount ?? 0)} USDC`} · ${t("by {date}", { date: day(c.t_end) })}</div></div><span class="tag ${cls}">${label}</span></div>
        <div class="lane"><i style="width:${pct}%"></i></div>
        <div class="links"><span>${t(c.runs === 1 ? "{p} of {g} km in 1 run" : "{p} of {g} km in {r} runs", { p: km(c.proven_m), g: km(c.goal_m), r: c.runs })}</span>${c.event ? `<span>${t("Event")}</span>` : c.bounty ? `<a href="/b/${c.bounty.id}">${esc(c.bounty.name ?? "")} ↗</a>` : `<a href="${EXPERT}/contract/${c.escrow}" target="_blank" rel="noopener">Escrow ↗</a>`}</div>
      </article>`;
    }).join("");
    hydrateNames($("recent"));
  } catch { /* the board is a nice-to-have */ }
}

// ---------- wallet ----------
/** Connect with Varial or a passkey (`k`), or the wallet this browser prefers. A passkey without one remembered
 * here asks first: create a new passkey wallet, or sign in with an existing one. */
async function connect(k) {
  if (!(await needConfig())) return;
  k = typeof k === "string" ? k : await W.preferred();
  if (k === "passkey" && !window.PublicKeyCredential) return toast(noPrfText(), "bad", 0); // no PRF is fine (a key kept here), no WebAuthn is not
  if (k === "passkey" && !W.remembered()) return $("pkDialog").showModal();
  return connectWith(k, "auto");
}
const noPrfText = () => (lang === "es"
  ? "Este navegador o teléfono no puede derivar una llave de la passkey (no tiene WebAuthn PRF). Usa Varial, o prueba Chrome / Safari 18+ en un teléfono reciente."
  : "This browser or phone can't derive a key from a passkey (no WebAuthn PRF). Use Varial, or try Chrome / Safari 18+ on a recent phone.");
async function connectWith(k, mode) {
  if (!(await needConfig())) return;
  const busy = [...document.querySelectorAll(`[data-connect="${k}"], #pkCreate, #pkSignin`)];
  busy.forEach((b) => (b.disabled = true));
  try {
    me = await W.connect(k, { mode, usdc: cfg.usdc, onStep: (m) => toast(m, "", 4000) });
  } catch (e) {
    toast(e.message, "bad", /network|Red|red\b/.test(e.message) ? 0 : 6000);
    if (k === "varial" && /varialwallet/.test(e.message)) $("setup").scrollIntoView({ behavior: "smooth" });
    return;
  } finally { busy.forEach((b) => (b.disabled = false)); }
  if ($("pkDialog").open) $("pkDialog").close();
  if (W.kind === "passkey" && mode !== "auto") toast(t("Passkey wallet ready: {addr}", { addr: short(me) }), "ok");
  await enter();
}
async function enter() {
  $("landing").hidden = true; $("app").hidden = false;
  $("connect").hidden = true; $("who").hidden = false;
  $("whoAddr").textContent = short(me);
  $("addr").textContent = short(me) + "  ";
  $("addr").title = `${me} (click to copy)`;
  $("passLink").href = $("navPass").href = `/p/${me}`;
  try { localStorage.setItem("rop-me", me); } catch { /* fine */ } // the passport marks what you share with another runner
  $("walletKind").textContent = W.kind === "passkey" ? "Passkey" : W.kind === "device" ? t("Linked phone") : W.kind === "walletconnect" ? "WalletConnect" : "Varial";
  $("signOut").hidden = false;
  setupMobile();
  setupHomeFeed({ api, me: () => me, asOwner });
  if (W.kind === "device") $("signOut").textContent = t("Unlink this phone");
  document.body.classList.toggle("phone-link", W.kind === "device");
  renderPhoneBox();
  $("faucetBox").querySelector("p").textContent = wl($("faucetBox").querySelector("p").textContent);
  window.scrollTo({ top: 0 });
  lookupName(me).then((n) => { if (n) $("whoAddr").textContent = n; });
  renderStrava();
  renderTelegram();
  renderClub(clubCtx());
  homeOn = true;
  loadBounties();
  renderHome(); // in parallel with the challenges (the activities' "counted for" lines update when they arrive)
  await Promise.all([balance(), refresh()]);
  let after = null;
  try { after = sessionStorage.getItem("rop-after-strava"); sessionStorage.removeItem("rop-after-strava"); } catch { /* fine */ }
  if (after && stravaGet()?.access_token && rows.some((r) => r.id === Number(after))) stravaPicker(Number(after));
}

// ---------- the home: runner profile and recent activities (profile.js) ----------
let homeOn = false;
const homeCtx = () => ({ me, api, cfg, stravaFetch, stravaGet, provenGet, rows: () => rows, inWindow, prove: proveActivity });
function renderHome(fresh = false) {
  if (fresh) forgetActivities();
  renderProfile(homeCtx(), { fresh }).then(stampNotice).catch(() => {});
  renderActivities(homeCtx(), { force: fresh }).catch(() => {});
  renderHomeFeed().catch(() => {});
}
/** The profile's totals again (a proof landed), and the new-stamp notice if one appeared. */
function refreshProfile() { if (me && homeOn) renderProfile(homeCtx(), { fresh: true }).then(stampNotice).catch(() => {}); }

// ---------- "New stamp in your passport": stamps not seen in this browser yet (the passport's book vs localStorage) ----------
const seenKey = () => `rop-stamps-seen-${me}`;
const stampId = (b) => `${b.kind}:${b.ref}`;
function stampNotice(p) {
  const book = p?.book;
  if (!me || !Array.isArray(book) || p.address !== me) return;
  let seen = null;
  try { seen = JSON.parse(localStorage.getItem(seenKey()) ?? "null"); } catch { /* private mode */ }
  // the first visit after this feature: only stamps from the last 3 days are news
  const fresh = book.filter((b) => (Array.isArray(seen) ? !seen.includes(stampId(b)) : Math.max(b.date ?? 0, b.until ?? 0) > now() - 3 * DAY));
  try { localStorage.setItem(seenKey(), JSON.stringify([...new Set([...(Array.isArray(seen) ? seen : []), ...book.map(stampId)])])); } catch { /* fine */ }
  if (!fresh.length) return;
  const b = fresh[0];
  const name = (b.title || "").replace(/\s*#\d+/g, "") || (b.kind === "finisher" ? t("{km} km finisher", { km: km(b.goal_m ?? b.distance_m ?? 0) }) : b.kind === "event" ? t("Event") : b.kind === "organizer" ? t("Organizer") : t("Stamp"));
  document.querySelector(".stamp-toast")?.remove();
  const el = document.createElement("div");
  el.className = "toast ok stamp-toast";
  el.setAttribute("role", "status");
  el.innerHTML = `<span class="stamp-disc" aria-hidden="true">★</span><p><b>${fresh.length === 1 ? t("New stamp in your passport!") : t("{n} new stamps in your passport!", { n: fresh.length })}</b><span>${esc(name)}${fresh.length > 1 ? ` ${t("and {n} more", { n: fresh.length - 1 })}` : ""}</span></p><a class="btn sm dark" href="/p/${me}">${t("See my passport →")}</a><button aria-label="Dismiss">✕</button>`;
  el.querySelector("button").onclick = () => el.remove();
  $("toasts").append(el);
  setTimeout(() => el.remove(), 20_000);
}
/** "Prove →" on a recent activity: its streams from Strava, then the usual proof dialog. */
async function proveActivity(id, a, btn) {
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span>'; }
  try {
    const streams = await stravaFetch(`/activities/${a.id}/streams?keys=latlng,time,heartrate&key_by_type=true`);
    await proveDialog(id, streamsToPoints(a, streams), t("Strava: {name}", { name: a.name }), (cid) => { markProven(cid, a.id); renderActivities(homeCtx()); }, { act: a });
  } catch (err) { toast(err.message, "bad"); }
  finally { if (btn?.isConnected) { btn.disabled = false; btn.textContent = t("Prove →"); } }
}

/** Phones and browsers without Varial: the passkey is the main button. */
async function walletButtons() {
  W.passkeySupport(); // warm up: asked once, and it can take a moment
  if (await W.hasVarial()) return;
  document.querySelectorAll(".pk-btn").forEach((b) => { b.classList.replace("ghost", "primary"); b.parentElement.prepend(b); });
  document.querySelectorAll(".vr-btn").forEach((b) => b.classList.replace("primary", "ghost"));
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
  if (rowsOf === me && !rows.some((c) => c.runner === me)) drawHero(rows, heroCtx()); // the first-challenge card asks for test USDC first
}

/** Testnet only: friendbot XLM if needed, a USDC trustline, and 50 XLM swapped to USDC on the testnet DEX. */
async function faucet() {
  const btn = $("faucet");
  btn.disabled = true; btn.innerHTML = '<span class="spin"></span> ' + (W.kind === "passkey" ? t("Waiting for your passkey…") : wl(t("Waiting for Varial…")));
  try {
    let acc = await horizon.loadAccount(me).catch(() => null);
    if (!acc) {
      btn.innerHTML = '<span class="spin"></span> ' + t("Creating your testnet account…");
      await fetch(`https://friendbot.stellar.org/?addr=${me}`);
      acc = await horizon.loadAccount(me);
    }
    const asset = new Asset(cfg.usdc.code, cfg.usdc.issuer);
    const b = new TransactionBuilder(acc, { fee: "1000", networkPassphrase: NETWORK });
    if (!acc.balances.some((x) => x.asset_code === "USDC" && x.asset_issuer === cfg.usdc.issuer)) b.addOperation(Operation.changeTrust({ asset }));
    b.addOperation(Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: "50", destination: me, destAsset: asset, destMin: "0.0000001", path: [] }));
    btn.innerHTML = '<span class="spin"></span> ' + wl(t("Approve in Varial…"));
    const signed = await sign(b.setTimeout(120).build().toXDR());
    btn.innerHTML = '<span class="spin"></span> ' + t("Swapping test XLM for USDC…");
    await horizon.submitTransaction(TransactionBuilder.fromXDR(signed, NETWORK));
    await balance();
    toast(t("You have {n} test USDC.", { n: money(usdc) }), "ok");
  } catch (e) {
    toast(t("Could not get test USDC: ") + e.message, "bad");
  } finally { btn.disabled = false; btn.textContent = t("Get test USDC"); }
}

// ---------- create a challenge ----------
let goalKm = 10;
const destName = () => {
  const pool = document.querySelector("input[name=dest]:checked").value === "pool";
  return pool ? t("your club's pool") : $("cause").selectedOptions[0]?.textContent ?? t("the cause");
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
// The window: a start date (today, or a later day to schedule it, e.g. next week) and an end date, both local.
// Starting today means "from now": runs before the challenge exists never count. A later day starts at 00:00.
const todayYmd = () => ymd(new Date());
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + Number(n)); return ymd(d); };
const startYmd = () => (!duelMode() && $("startDate").value > todayYmd() ? $("startDate").value : todayYmd());
function setDays(n) { $("deadline").value = addDays(startYmd(), n); }
/** "This week" (0): from now to Sunday. "Next week" (1): Monday 00:00 to Sunday 23:59. */
function setWeek(off) {
  const d = new Date(), mon = new Date(d);
  mon.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7 * off);
  const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
  $("startDate").value = off ? ymd(mon) : todayYmd();
  $("deadline").value = ymd(sun);
}
function windowStart() {
  const s = startYmd();
  if (s > todayYmd()) return Math.floor(Date.parse(`${s}T00:00:00`) / 1000);
  // lenient launch mode (server LENIENT, /api/config): today's window opens at 00:00, so this morning's run counts.
  // Not for duels: the rival has to start from the same line.
  if (cfg?.lenient && !duelMode()) return Math.floor(Date.parse(`${todayYmd()}T00:00:00`) / 1000);
  return Math.floor(now()) - 60;
}
function terms() {
  const end = new Date($("deadline").value + "T23:59:59");
  // a time trial or an early-bird slot reshapes the window (goal-form.js)
  return formTerms({ goal_m: Math.round(goalKm * 1000), t_start: windowStart(), t_end: Math.floor(end.getTime() / 1000), vmax10: Number($("pace").value) });
}
const kmProblem = () => (!(goalKm >= 1 && goalKm <= 1000) ? t("Type a distance between 1 and 1000 km.") : null);
const stakeProblem = (amount) => (!(amount > 0) ? t("Choose a stake.") : cfg && amount > cfg.maxStake ? t("The stake can be up to {max} USDC.", { max: money(cfg.maxStake) }) : null);
function updateSummary() {
  const terms_ = terms(), amount = Number($("amount").value) || 0;
  const valid = Number.isFinite(terms_.t_end) && terms_.t_end > now() && terms_.t_end - terms_.t_start >= 600;
  const later = valid && terms_.t_start > now() && formType() === "distance" && !duelMode();
  let html = !valid ? t("Pick an end date on or after the start date, in the future.")
    : later ? t("You stake <b>{amount} USDC</b> to run <b>{km} km</b> between <b>{from}</b> and <b>{to}</b> ({n} days). Runs before {from} do not count. Miss it and it goes to <b>{dest}</b>.", { amount: money(amount), km: km(terms_.goal_m), from: day(terms_.t_start), to: day(terms_.t_end), n: Math.round((terms_.t_end - terms_.t_start) / DAY), dest: esc(destName()) })
    : t("You stake <b>{amount} USDC</b> to run <b>{km} km</b> by <b>{date}</b> ({left}). Miss it and it goes to <b>{dest}</b>.", { amount: money(amount), km: km(terms_.goal_m), date: day(terms_.t_end), left: left(terms_.t_end), dest: esc(destName()) });
  const special = !duelMode() && !later && goalSummary({ amount, terms: terms_, dest: esc(destName()), money, day, left });
  if (special && (valid || special.includes('class="warn"'))) html = special;
  const problem = kmProblem() ?? stakeProblem(amount);
  if (problem) html = `<span class="warn">${esc(problem)}</span>`;
  whenHint(terms_, valid);
  const duel = duelMode() && duelSummary({ amount, terms: terms_, valid, causeName: $("cause").selectedOptions[0]?.textContent ?? t("the cause") });
  if (duel) html = duel.html;
  if (valid && !duel && terms_.min_hr) html += `<span class="tip">${t("Heart-rate floor: average of {hr} bpm or more per run. Your watch's file must include heart rate.", { hr: terms_.min_hr })}</span>`;
  if (valid && !duel) html += `<span class="tip">${t("Tip: the proof counts a little less than your GPS (about 0.5%: GPS points are joined in straight lines and each stretch is rounded down to the decimetre). Aim for {km} km.", { km: km(safeMeters(terms_.goal_m), 1) })}</span>`;
  if (usdc != null && amount > usdc) html += `<span class="warn">${t("You have {n} USDC. Get test USDC above first.", { n: money(usdc) })}</span>`;
  $("summary").innerHTML = html;
  $("go").textContent = duel ? duel.go : amount ? t("Stake {n} USDC and start", { n: money(amount) }) : t("Stake and start");
}
/** Under the dates: exactly which runs count. */
function whenHint(terms_, valid) {
  const el = $("whenHint");
  if (!el) return;
  const from = cfg?.lenient ? terms_.t_start : Math.max(terms_.t_start, Math.floor(now()));
  el.textContent = valid && formType() === "distance" && !duelMode()
    ? t("Runs between {from} and {to} count ({n} days).", { from: when(from), to: when(terms_.t_end), n: Math.max(1, Math.round((terms_.t_end - from) / DAY)) })
      + (cfg?.lenient && from < now() ? " " + t("A run from earlier today counts too.") : "")
    : "";
}
function setupForm() {
  chipGroup("km", "data-km", (v) => { goalKm = Number(v); $("kmCustom").value = ""; });
  chipGroup("days", "data-days", (v) => { setDays(v); $("weekChips").querySelectorAll("button").forEach((x) => x.classList.remove("on")); });
  chipGroup("weekChips", "data-week", (v) => { setWeek(Number(v)); $("days").querySelectorAll("button").forEach((x) => x.classList.remove("on")); });
  chipGroup("stake", "data-usdc", (v) => ($("amount").value = v));
  $("startDate").value = todayYmd();
  setDays(7);
  $("startDate").min = $("deadline").min = todayYmd();
  $("deadline").addEventListener("input", () => { ["days", "weekChips"].forEach((id) => $(id).querySelectorAll("button").forEach((x) => x.classList.remove("on"))); updateSummary(); });
  $("startDate").addEventListener("input", () => {
    $("weekChips").querySelectorAll("button").forEach((x) => x.classList.remove("on"));
    const on = $("days").querySelector("button.on");
    if (on) setDays(on.dataset.days); else if ($("deadline").value < startYmd()) $("deadline").value = startYmd();
    $("deadline").min = startYmd();
    updateSummary();
  });
  $("kmCustom").addEventListener("input", () => {
    if ($("kmCustom").value !== "") { goalKm = Math.round(Number($("kmCustom").value) * 10) / 10; $("km").querySelectorAll("button").forEach((x) => x.classList.remove("on")); }
    else if (!$("km").querySelector("button.on")) pickGoal(Number($("km").querySelector("button")?.dataset.km ?? 10));
    updateSummary();
  });
  if (cfg.maxStake) $("amount").max = cfg.maxStake;
  $("stakeHint").textContent = t("Any amount from 1 up to {max} USDC (test money).", { max: money(cfg.maxStake ?? 1000) });
  document.querySelectorAll("input[name=mode]").forEach((r) => r.addEventListener("change", () => {
    const duel = duelMode();
    $("startWrap").hidden = duel; $("weekChips").hidden = duel;
    updateSummary();
  }));
  $("amount").addEventListener("input", () => { $("stake").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.usdc === $("amount").value)); updateSummary(); });
  $("cause").innerHTML = cfg.causes.map((c) => `<option value="${c.address}">${esc(t(c.name))}</option>`).join("");
  $("cause").addEventListener("change", updateSummary);
  $("witness").placeholder = t("Empty: {addr} (Proof of Run test witness)", { addr: short(cfg.witness) });
  attachPicker($("witness"), { kinds: ["friend", "club"], onChange: updateSummary });
  attachPicker($("pool"), { kinds: ["club", "friend"], onChange: updateSummary });
  document.querySelectorAll("[data-contacts]").forEach((b) => b.addEventListener("click", openContacts));
  document.querySelectorAll("input[name=dest]").forEach((r) => r.addEventListener("change", () => {
    const pool = document.querySelector("input[name=dest]:checked").value === "pool";
    $("pool").hidden = !pool; $("cause").hidden = pool;
    updateSummary();
  }));
  $("form").addEventListener("submit", (e) => { e.preventDefault(); create(); });
  setupDuelForm(updateSummary);
  setupGoalForm({ getKm: () => goalKm, pickGoal, onChange: updateSummary });
  $("newBtn").addEventListener("click", () => showCreate(true));
  $("closeCreate").addEventListener("click", () => showCreate(false));
  updateSummary();
}
const clubCtx = () => ({ me, api, km, money, toast, locale, newRace: () => { showTab("more"); $("evNewBtn")?.click(); } });
const heroCtx = () => ({ me, usdc, km, money, now, left, when, title: (c) => challengeTag(c, lang) || t("{g} km challenge", { g: km(c.goal_m) }) });

function showCreate(on) {
  if (on && W.kind === "device") return toast(W.phoneSignText(), "", 8000);
  $("create").hidden = !on;
  $("newBtn").hidden = on;
  if (on) $("create").scrollIntoView({ behavior: "smooth", block: "start" });
}

// ---------- the coach (coach-ui.js): its own section, reached from the app nav or from the form ----------
/** A coach goal → the New challenge form (distance, days from the form's start, stake). */
function useCoachGoal(o) {
  resetGoalForm("run");
  pickGoal(o.km);
  $("weekChips").querySelectorAll("button").forEach((x) => x.classList.remove("on"));
  setDays(o.days);
  $("days").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.days === String(o.days)));
  $("amount").value = o.stakeUsdc;
  $("stake").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.usdc === String(o.stakeUsdc)));
  showCreate(true);
  updateSummary();
  toast(t("Goal set in the form: {km} km in {d} days. Check it and stake.", { km: km(o.km * 1000), d: o.days }), "ok", 4000);
}
/** The distance goal in the open form, for a plan that aims at it; null when the form is closed or not a distance goal. */
function formGoalForCoach() {
  if ($("create").hidden || formType() !== "distance" || duelMode() || kmProblem()) return null;
  const tr = terms();
  if (!(tr.t_end > now())) return null;
  const start = startYmd(), end = $("deadline").value;
  const days = Math.round((Date.parse(`${end}T12:00:00`) - Date.parse(`${start}T12:00:00`)) / 864e5) + 1;
  return { km: goalKm, start, end, days };
}

/** Select a distance chip, or type the distance in "Other distance" when no chip has it. */
function pickGoal(kmValue) {
  goalKm = kmValue;
  const chip = $("km").querySelector(`button[data-km="${kmValue}"]`);
  $("kmCustom").value = chip ? "" : String(kmValue);
  $("km").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === chip));
}

function step(list, name, state) {
  const li = $(list).querySelector(`[data-s=${name}]`);
  if (li) li.className = state;
}

async function create() {
  const amount = Number($("amount").value);
  if (duelMode() && kmProblem()) return toast(kmProblem(), "bad");
  if (duelMode()) return createDuel({ me, api, sign, terms: terms(), amount, cause: $("cause").value, usdc, toast, explain, done: async () => { showCreate(false); await Promise.all([balance(), refresh()]); } });
  const kind = document.querySelector("input[name=dest]:checked").value;
  let poolAddr = "", witness = "";
  try { poolAddr = kind === "pool" ? await addressOf($("pool")) : ""; } catch (e) { return toast(e.message, "bad"); }
  try { witness = await addressOf($("witness")); } catch (e) { return toast(t("Witness: ") + e.message, "bad"); }
  const destination = { kind, address: kind === "pool" ? poolAddr : $("cause").value };
  const terms_ = terms();
  if (kmProblem() ?? stakeProblem(amount)) return toast(kmProblem() ?? stakeProblem(amount), "bad");
  if (usdc == null || usdc < amount) return toast(t("You need {n} USDC on testnet. Use \"Get test USDC\" first.", { n: amount }), "bad");
  if (!(terms_.t_end >= terms_.t_start + 600 && terms_.t_end > now())) return toast(t("Pick an end date on or after the start date, in the future."), "bad");
  if (formProblem(terms_)) return toast(formProblem(terms_), "bad");
  const sport = formSport(), goal = formGoal();
  if (kind === "pool" && !/^G[A-Z2-7]{55}$/.test(destination.address)) return toast(t("Pick the club pool from your contacts, or paste its Stellar address (starts with G)."), "bad");

  const dlg = $("flow");
  $("fTitle").textContent = formTitle(terms_, t("{km} km by {date}", { km: km(terms_.goal_m), date: day(terms_.t_end) }));
  $("fSub").textContent = wl(t("Approve each step in Varial. Your {n} USDC goes into a Trustless Work escrow, not to Proof of Run.", { n: money(amount) }));
  $("fSteps").querySelectorAll("li").forEach((li) => (li.className = ""));
  $("fDone").hidden = true; $("fClose").hidden = true;
  dlg.showModal();
  let cur = "escrow";
  try {
    step("fSteps", "escrow", "now");
    const dep = await api("/api/escrow", { runner: me, terms: terms_, amount, witness: witness || undefined, destination, sport, goal });
    const created = await api("/api/tw/send", { signedXdr: await sign(dep.unsignedTransaction) });
    const escrow = created.contractId;
    if (!escrow) throw new Error("Trustless Work did not return the escrow address");
    step("fSteps", "escrow", "done"); cur = "fund"; step("fSteps", "fund", "now");
    const fund = await api("/api/escrow/fund", { contractId: escrow, runner: me, amount });
    await api("/api/tw/send", { signedXdr: await sign(fund.unsignedTransaction) });
    step("fSteps", "fund", "done"); cur = "open"; step("fSteps", "open", "now");
    const tx = await openTx(me, terms_, escrow);
    const { value: id } = await send(await sign(tx.toXDR()));
    await api("/api/challenges", { id, destination, sport, goal });
    step("fSteps", "open", "done");
    $("fDone").innerHTML = `<div class="win"><span class="num acc">${t("Go run.")}</span><p>${t("Challenge #{id} is live. Upload your GPX after each run.", { id })}</p>
      <a href="${EXPERT}/contract/${escrow}" target="_blank" rel="noopener">${t("See the escrow on Stellar Expert ↗")}</a></div>`;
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
  if (c.event) return eventCard(c);
  if (c.bounty) return bountyCard(c, { me, runActs });
  if (c.destination?.kind === "duel") return duelCard(c, { me, runActs });
  const [label, cls] = status(c);
  const pct = Math.min(100, (100 * c.proven_m) / c.goal_m);
  const mine = c.runner === me, witness = c.witness === me;
  const upcoming = now() < c.t_start;
  // a challenge scheduled for later (e.g. next week) takes runs only once its window opens
  const canRun = mine && !c.met && !c.flags?.disputed && now() <= c.t_end && !upcoming;
  const canResolve = witness && c.flags?.disputed && !c.flags?.resolved;
  const to = c.destination?.kind === "pool" ? t("the club pool") : t("the cause");
  let note = "";
  if (c.flags?.released) note = `<div class="note ok">${t(mine ? "Goal met. {n} USDC went back to your wallet (Trustless Work keeps 0.3%)." : "Goal met. {n} USDC went back to the runner.", { n: money(c.amount) })}</div>`;
  else if (c.met) note = `<div class="note ok">${t("Goal met. The judge releases your stake within a minute.")}</div>`;
  else if (c.flags?.resolved) note = `<div class="note">${t("The deadline passed. The stake went to {to}.", { to })}</div>`;
  else if (c.flags?.disputed) note = `<div class="note">${t("The deadline passed short of the goal. The witness sends the stake to {to}.", { to })}</div>`;
  else if (upcoming) note = `<div class="note">${t("Starts {when}. Only runs from then until {end} count; come back then to prove them.", { when: when(c.t_start), end: when(c.t_end) })}</div>`;
  const running = !c.met && !c.flags?.disputed && !c.flags?.released && !c.flags?.resolved && now() <= c.t_end && !upcoming;
  return `<article class="ch is-${cls}${witness && !mine ? " is-witness" : ""}" data-card="${c.id}">
    ${witness && !mine ? witnessTag(c) : ""}
    <div class="head"><div><div class="goal">${km(c.goal_m)}<small>km</small></div><div class="sub">${c.t_end - c.t_start < DAY ? `${day(c.t_start)} ${hm(c.t_start)}–${hm(c.t_end)}` : t("by {date}", { date: day(c.t_end) })} · ${c.flags?.released || c.flags?.resolved ? t("settled") : now() < c.t_start ? t("starts {when}", { when: when(c.t_start) }) : now() <= c.t_end ? left(c.t_end) : t("ended")}</div>${challengeTag(c, lang) ? `<div class="kind">${esc(challengeTag(c, lang))}</div>` : ""}</div><span class="tag ${cls}">${label}</span></div>
    <div class="lane" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
    <div class="lane-legend"><span>${km(c.proven_m)} ${t("km proven")}</span><span>${Math.round(pct)}%</span></div>
    <dl class="meta">
      <div><dt>${t("Stake")}</dt><dd>${c.amount != null ? money(c.amount) : "?"} USDC</dd></div>
      <div><dt>${t("Runs")}</dt><dd>${c.runs}</dd></div>
      <div><dt>${t("If missed")}</dt><dd>${c.destination?.kind === "pool" ? t("Club pool") : t("Cause")}</dd></div>
    </dl>
    ${c.min_hr ? `<p class="hint">♥ ${t("Heart rate: at least {hr} bpm on average per run", { hr: c.min_hr })}</p>` : ""}
    ${running ? countdown(c, mine) : ""}
    ${note}
    ${canRun ? `<div class="newslot" data-new="${c.id}" hidden></div>` : ""}
    ${canRun ? runActs(c) : ""}
    ${mine && isLatestSettled(c) ? repeatActs(c) : ""}
    ${canResolve ? `<div class="acts"><button class="btn primary" data-resolve="${c.id}">${t("Send the stake to {to}", { to })}</button></div>` : ""}
    <div class="spon-line" data-spon="${c.id}" hidden></div>
    <div class="spon-line" data-bets="${c.id}" hidden></div>
    <div class="pub-acts"><a class="btn sm dark" href="/c/${c.id}" target="_blank" rel="noopener">${t("Public page")} ↗</a><button type="button" class="btn sm ghost" data-share="/c/${c.id}">${shareLabel(t)}</button>${mine && (running || upcoming) ? `<button type="button" class="btn sm ghost" data-ticket="${c.id}" title="${esc(t("A ticket in your wallet (Varial, LOBSTR) as a reminder"))}">${t("Add to my wallet")}</button>` : ""}<span class="hint">${t("Friends can follow, sponsor or bet on it there.")}</span></div>
    <div class="links"><span>#${c.id}</span><a href="${EXPERT}/contract/${c.escrow}" target="_blank" rel="noopener">Escrow ↗</a><a href="${EXPERT}/contract/${c.contract ?? registryOf(c.id).contract}" target="_blank" rel="noopener">${t("Run registry ↗")}</a></div>
  </article>`;
}

/** Run actions shared by challenge and event cards: upload a GPX, pick from Strava, try a sample. */
const runActs = (c) => `<div class="acts">
      <label class="btn primary">${t("⬆ Upload a run (GPX)")}<input type="file" accept=".gpx,application/gpx+xml" data-run="${c.id}" hidden></label>
      ${cfg.strava ? `<button class="btn sm strava" data-strava="${c.id}">${t("From Strava")}</button>` : ""}
      <div class="menu"><button class="btn sm" data-menu="${c.id}" aria-haspopup="true">${t("Try a sample")}</button></div>
    </div>`;
const eventUrl = (ev) => `${location.origin}/e/${ev.id}${ev.public || !ev.code ? "" : `?code=${encodeURIComponent(ev.code)}`}`;

/** A challenge opened for an event: no stake, no escrow; proving it earns the attendance stamp. */
function eventCard(c) {
  const ev = c.event, full = events.find((x) => x.id === ev.id);
  const [label, cls] = status(c);
  const pct = Math.min(100, (100 * c.proven_m) / c.goal_m);
  const canRun = c.runner === me && !c.met && now() <= c.t_end;
  let note = "";
  const pool = ev.pool, paid = pool ? payoutNote(pool.mine) : "";
  if (paid) note = paid;
  else if (pool?.settling) note = `<div class="note">${t("Settling the pool on Stellar…")}</div>`;
  else if (ev.stamped) note = `<div class="note ok">${ev.stamped.pending ? t("Stamp ✓ You proved the run. The stamp is minted on Stellar as soon as the stamps contract is live.") : t("Stamp ✓ Your attendance stamp is on Stellar.")}</div>`;
  else if (c.met) note = `<div class="note ok">${t("Proven. Your attendance stamp is on its way.")}</div>`;
  else if (now() < c.t_start) note = `<div class="note">${t("Run it between {from} and {to}, then prove it here.", { from: when(c.t_start), to: new Date(c.t_start * 1000).toDateString() === new Date(c.t_end * 1000).toDateString() ? hm(c.t_end) : when(c.t_end) })}</div>`;
  return `<article class="ch ev-ch is-${cls}">
    <div class="head"><div><div class="goal">${km(c.goal_m)}<small>km</small></div><div class="sub"><b class="ev-title">${esc(ev.name ?? t("Event"))}</b> · ${when(ev.meet ?? c.t_start)}</div><div class="sub ev-counts">${esc(countsLine(c.t_start, c.t_end))}</div></div><span class="tag ${cls}">${label}</span></div>
    <div class="lane" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
    <div class="lane-legend"><span>${km(c.proven_m)} ${t("km proven")}</span><span>${Math.round(pct)}%</span></div>
    <dl class="meta">
      <div><dt>${t("Event")}</dt><dd>${ev.kind === "race" ? t("Race") : t("Social run")}</dd></div>
      <div><dt>${t("Runs")}</dt><dd>${c.runs}</dd></div>
      <div><dt>${t("Stake")}</dt><dd>${pool ? `${money(pool.stake)} USDC · ${t("pool")}` : t("No stake")}</dd></div>
    </dl>
    ${pool && !pool.settled && !pool.settling ? `<p class="hint ev-poolline">${t("Pool: {n} USDC each · {k} joined · finishers split the stakes of those who don't finish.", { n: money(pool.stake), k: pool.staked })}</p>` : ""}
    ${note}
    ${canRun ? `<div class="newslot" data-new="${c.id}" hidden></div>${runActs(c)}` : ""}
    <div class="links"><span>#${c.id}</span>${full ? `<a href="${esc(eventUrl(full))}" target="_blank" rel="noopener">${t("Event page ↗")}</a>` : ""}<a href="${EXPERT}/contract/${c.contract ?? registryOf(c.id).contract}" target="_blank" rel="noopener">${t("Run registry ↗")}</a></div>
  </article>`;
}

/** "You got 7.50 USDC: your 5 back + 2.50 from the pool", once the club pool is settled. */
function payoutText(x) {
  if (!x) return "";
  if (x.outcome === "refund") return t("Nobody finished: your {n} USDC went back to your wallet.", { n: money(x.back) });
  if (x.outcome === "missed") return t("You did not finish: your {n} USDC was split among the finishers.", { n: money(x.lost) });
  return x.fromPool ? t("You got {total} USDC: your {back} back + {from} from the pool.", { total: money2(x.total), back: money2(x.back), from: money2(x.fromPool) }) : t("You got your {n} USDC back.", { n: money(x.back) });
}
const payoutNote = (x) => (x ? `<div class="note${x.outcome === "missed" ? "" : " ok"}">${payoutText(x)}</div>` : "");
const money2 = (n) => Number(n).toLocaleString(locale, { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 });

async function refresh() {
  const list = $("list");
  if (!rows.length) list.innerHTML = '<div class="skeleton"></div>';
  try {
    const [all] = await Promise.all([api(`/api/challenges?address=${me}`), loadEvents(), loadDuels(me, api)]);
    rows = all.filter((c) => c.runner === me || c.witness === me);
    rowsOf = me;
    loadAgenda({ me, api, rows: () => rows, status }).catch(() => drawAgenda());
    if (!rows.length && W.kind === "device") {
      if ($("hero")) $("hero").hidden = true;
      $("mineTitle").textContent = t("Your challenges");
      list.innerHTML = `<p class="hint">${t("No challenges yet. Create one on your computer (Varial) or with a passkey; it shows up here to prove your runs.")}</p>`;
      return;
    }
    if (!rows.length) {
      $("mineTitle").textContent = t("Your first challenge");
      drawHero([], heroCtx());
      list.innerHTML = "";
      $("newBtn").hidden = true;
      showCreate(true);
      $("closeCreate").hidden = true;
      return;
    }
    $("mineTitle").textContent = t("Your challenges");
    $("closeCreate").hidden = false;
    if ($("create").hidden) $("newBtn").hidden = false;
    // the ones running now first (ending soonest), then the ones about to start, then the finished ones (newest first)
    const seen = metSeen(rows.filter((c) => c.met && c.runner === me).map((c) => c.id), now());
    const rank = (c) => (recentlyMet(c, now(), seen) ? 0 : c.met || c.flags?.resolved || now() > c.t_end ? 2 : now() < c.t_start ? 1 : 0); // met today: first
    const ordered = [...rows].sort((a, b) => rank(a) - rank(b) || (rank(a) === 2 ? b.t_end - a.t_end : a.t_end - b.t_end));
    // finished ones fold away: only what still needs him stays open
    const live = ordered.filter((c) => rank(c) < 2), done = ordered.filter((c) => rank(c) === 2);
    const metN = done.filter((c) => c.met).length;
    list.innerHTML = live.map(card).join("") + (done.length
      ? `<details class="done-fold"${live.length ? "" : " open"}><summary>${t("Finished ({n})", { n: done.length })}${metN ? ` · ${t("{m} goals met", { m: metN })}` : ""}</summary><div class="list">${done.map(card).join("")}</div></details>` : "");
    drawHero(rows, heroCtx());
    stravaNew();
    sponsorLines();
    betLines();
    witnessInbox();
    streakBadge();
    hydrateNames($("list"));
    if (homeOn) renderActivities(homeCtx()).catch(() => {});
  } catch (e) {
    list.innerHTML = `<div class="errbox">${t("Could not load your challenges: ")}${esc(e.message)}</div>`;
  }
}

/** "Sponsors: 2 · up to 30 USDC for the cause" on cards that have sponsors (one request for all cards). */
async function sponsorLines() {
  const ids = rows.filter((c) => !c.event && !c.bounty && !c.error).map((c) => c.id);
  if (!ids.length) return;
  try {
    const sums = await api(`/api/sponsors?challenges=${ids.join(",")}`);
    for (const [id, s] of Object.entries(sums)) {
      const el = document.querySelector(`[data-spon="${id}"]`);
      if (!el) continue;
      el.innerHTML = `<a href="/c/${id}" target="_blank" rel="noopener">${t(s.paid > 0 ? "Sponsors: {n} · {paid} USDC paid to the cause" : "Sponsors: {n} · up to {max} USDC for the cause", { n: s.count, max: money(s.max), paid: money(s.paid) })}</a>`;
      el.hidden = false;
    }
  } catch { /* sponsors are a nice-to-have on the card */ }
}

/** "Bets: 12 USDC on YES · 5 on NO" on cards that friends bet on (one request for all cards; see server/backers.mjs). */
async function betLines() {
  const ids = rows.filter((c) => !c.event && !c.error).map((c) => c.id);
  if (!ids.length) return;
  try {
    const sums = await api(`/api/bets?challenges=${ids.join(",")}`);
    for (const [id, s] of Object.entries(sums)) {
      const el = document.querySelector(`[data-bets="${id}"]`);
      if (!el) continue;
      const vars = { y: money(s.yes), n: money(s.no), w: s.winner === "yes" ? t("YES") : t("NO") };
      el.innerHTML = `<a href="/c/${id}" target="_blank" rel="noopener">${t(s.winner ? "Bets: {w} won · {y} USDC on YES · {n} on NO" : "Bets: {y} USDC on YES · {n} on NO", vars)}</a>`;
      el.hidden = false;
    }
  } catch { /* bets are a nice-to-have on the card */ }
}

async function resolve(id, btn) {
  btn.disabled = true; btn.innerHTML = '<span class="spin"></span> ' + wl(t("Approve in Varial…"));
  try {
    const r = await api("/api/escrow/resolve", { id, witness: me });
    await api("/api/tw/send", { signedXdr: await sign(r.unsignedTransaction) });
    toast(t("Challenge #{id} settled: the stake went to its destination.", { id }), "ok");
    await refresh();
  } catch (e) { toast(t("Could not resolve: ") + explain(e), "bad"); btn.disabled = false; btn.textContent = t("Try again"); }
}

/** A sample that fits the challenge, for a walk, a ride, a time trial or an early-bird slot (null: the 10.2 km run). */
function pacedSample(c) {
  const sport = sportOf(c), type = c.goal?.type;
  if (sport === "run" && !type) return null;
  // a bit past the goal, at the target pace (a little faster) for a time trial, else an easy pace for the sport
  const meters = Math.round(c.goal_m * 1.04 + 100);
  const secPerKm = type === "tt" ? Math.floor((c.goal.time_s * 1000 / c.goal_m) * 0.95) : { run: 330, walk: 600, bike: 144 }[sport];
  const secs = pacedSeconds(meters, secPerKm);
  const start = type ? c.t_start + 60 : Math.min(Math.max(c.t_start + 60, Math.floor(now()) - secs - 60), c.t_end - secs - 1);
  const pace = sport === "bike" ? `${(3600 / secPerKm).toLocaleString(locale, { maximumFractionDigits: 1 })} km/h` : `${Math.floor(secPerKm / 60)}:${String(secPerKm % 60).padStart(2, "0")} min/km`;
  return {
    title: t("An honest {km} km sample ({sport})", { km: km(meters, 1), sport: sportName(sport, lang).toLowerCase() }),
    sub: t("Steady at {pace}, inside the window", { pace }),
    gpx: () => pacedRun(start, meters, secPerKm, { name: "Sample", step: sport === "bike" ? 2 : 1 }),
  };
}
function sampleMenu(btn) {
  document.querySelector(".menu-list")?.remove();
  const id = Number(btn.dataset.menu);
  const m = document.createElement("div");
  m.className = "menu-list";
  const c0 = rows.find((r) => r.id === id), paced = pacedSample(c0);
  m.innerHTML = `${paced ? `<button data-sample="paced"><b>${esc(paced.title)}</b><span>${esc(paced.sub)}</span></button>` : `<button data-sample="honest"><b>${t("An honest 10.2 km run")}</b><span>${t("6 laps of a park at 5:30 min/km")}</span></button>`}
    ${sportOf(c0) === "run" ? `<button data-sample="cheat"><b>${t("A cheat: 3 km run + 12 km by car")}</b><span>${t("See how much the proof accepts")}</span></button>` : ""}`;
  btn.parentElement.append(m);
  m.addEventListener("click", (e) => {
    const b = e.target.closest("[data-sample]");
    if (!b) return;
    m.remove();
    const c = rows.find((r) => r.id === id);
    if (b.dataset.sample === "paced") return proveDialog(id, paced.gpx(), paced.title).catch((err) => toast(err.message, "bad"));
    const cheat = b.dataset.sample === "cheat", secs = cheat ? CHEAT_SECONDS : HONEST_SECONDS;
    // date it inside the window: ending now if the challenge is old enough, otherwise just after it opened
    const start = Math.min(Math.max(c.t_start + 60, Math.floor(now()) - secs - 60), c.t_end - secs - 1);
    proveDialog(id, cheat ? carCheat(start) : honestRun(start), cheat ? t("Sample: car cheat") : t("Sample: 10.2 km")).catch((err) => toast(err.message, "bad"));
  });
  setTimeout(() => document.addEventListener("click", function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener("click", off); } }), 0);
}


// ---------- countdown, calendar reminders, witness inbox, weekly repeat, streak ----------
const DAY = 86400;
/** "2 days" / "5 h" / "40 min": the time left, in words. */
function leftWords(s) {
  if (s < 3600) return t("{n} min", { n: Math.max(1, Math.ceil(s / 60)) });
  if (s < DAY) return t("{n} h", { n: Math.max(1, Math.floor(s / 3600)) });
  const d = Math.floor(s / DAY);
  return d === 1 ? t("1 day") : t("{n} days", { n: d });
}
/** "2 days and 6.3 km left · ~3.2 km a day"; urgent (warn colour) in the last 24 hours. */
function countdown(c, mine) {
  const s = c.t_end - now(), leftM = Math.max(0, c.goal_m - c.proven_m);
  if (s <= 0 || leftM <= 0) return "";
  const perDay = s >= DAY ? leftM / (s / DAY) : 0;
  const line = leftM < MIN_RUN_M
    ? t("{time} and {m} m left · any run of 1 km or more finishes it", { time: leftWords(s), m: Math.ceil(leftM) })
    : t("{time} and {km} km left", { time: leftWords(s), km: km(leftM) }) + (perDay > 0 ? ` · ${t("~{km} km a day", { km: km(perDay) })}` : "");
  return `<div class="countdown${s < DAY ? " urgent" : ""}"><span>${line}</span>${mine ? `<button type="button" class="btn sm ghost" data-ics="${c.id}">${t("Add reminders to my calendar")}</button>` : ""}</div>`;
}

/** An .ics file made in this browser: the deadline, the evening before, and the halfway point. */
function icsFor(c) {
  const stamp = (sec) => new Date(Math.floor(sec) * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const text = (v) => String(v).replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");
  const enc = new TextEncoder();
  // lines longer than 75 octets are folded (RFC 5545 3.1)
  const fold = (line) => {
    const out = []; let cur = "", n = 0;
    for (const ch of line) {
      const b = enc.encode(ch).length;
      if (n + b > (out.length ? 74 : 75)) { out.push(cur); cur = ""; n = 0; }
      cur += ch; n += b;
    }
    return out.concat(cur).join("\r\n ");
  };
  const url = `${location.origin}/c/${c.id}`, goal = km(c.goal_m);
  const evening = new Date(c.t_end * 1000); evening.setDate(evening.getDate() - 1); evening.setHours(19, 0, 0, 0);
  const events = [
    { key: "deadline", at: c.t_end - 3600, end: c.t_end, title: t("Proof of Run: deadline for your {km} km", { km: goal }) },
    { key: "evening", at: Math.floor(evening.getTime() / 1000), title: t("Proof of Run: your {km} km are due tomorrow", { km: goal }) },
    { key: "halfway", at: Math.floor((c.t_start + c.t_end) / 2), title: t("Proof of Run: halfway to your {km} km", { km: goal }) },
  ].filter((e) => e.key === "deadline" || (e.at > now() && e.at < c.t_end - 3600));
  const desc = t("Challenge #{id}: {km} km by {date}, {amount} USDC at stake. Prove your runs here: {url}", { id: c.id, km: goal, date: day(c.t_end), amount: money(c.amount ?? 0), url });
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Proof of Run//Reminders//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const e of events) {
    lines.push("BEGIN:VEVENT", `UID:rop-${c.id}-${e.key}@run-or-pay`, `DTSTAMP:${stamp(now())}`, `DTSTART:${stamp(e.at)}`, `DTEND:${stamp(e.end ?? e.at + 900)}`,
      `SUMMARY:${text(e.title)}`, `DESCRIPTION:${text(desc)}`, `URL:${url}`,
      "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${text(e.title)}`, "TRIGGER:PT0M", "END:VALARM", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
function downloadIcs(c) {
  if (!c) return;
  const href = URL.createObjectURL(new Blob([icsFor(c)], { type: "text/calendar;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href, download: `run-or-pay-${c.id}.ics` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
  toast(t("Calendar file downloaded. Open it to add the reminders."), "ok", 4000);
}

/** On cards where this wallet is only the witness. */
const witnessTag = (c) => `<div class="wtag"><span>${t("You are the witness")}</span><span>${t("runner {addr}", { addr: who(c.runner) })}</span></div>`;
/** The banner at the top of the app: missed challenges waiting for this wallet, as witness, to settle them. */
function witnessInbox() {
  const box = $("inbox");
  const todo = rows.filter((c) => !c.event && !c.error && c.witness === me && c.flags?.disputed && !c.flags?.resolved);
  box.hidden = !todo.length;
  box.innerHTML = todo.length ? `<span class="dot"></span><p>${todo.length === 1 ? t("You have 1 challenge to settle as a witness") : t("You have {n} challenges to settle as a witness", { n: todo.length })}</p>
    <button type="button" class="btn sm dark" data-goto="${todo[0].id}">${t("Go to it ↓")}</button>` : "";
}
function gotoCard(id) {
  const el = document.querySelector(`[data-card="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
}

/** My own challenges (not events), newest first. */
const myChallenges = () => rows.filter((c) => c.runner === me && !c.event && !c.bounty && !c.error).sort((a, b) => b.id - a.id);
/** Settled (met and released, or missed and resolved) and the newest of the runner's challenges. */
const isLatestSettled = (c) => Boolean(c.flags?.released || c.flags?.resolved) && myChallenges()[0]?.id === c.id;
const repeatActs = (c) => `<div class="acts"><button type="button" class="btn sm dark" data-repeat="${c.id}">${t("Repeat for next week")}</button></div>`;
/** Open the New challenge form with the same distance, stake, destination, witness and pace, due in 7 days. */
function repeatChallenge(c) {
  if (!c) return;
  resetGoalForm(sportOf(c));
  pickGoal(c.goal_m / 1000);
  $("startDate").value = todayYmd(); setDays(7);
  $("weekChips").querySelectorAll("button").forEach((x) => x.classList.remove("on"));
  $("days").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.days === "7"));
  if (c.amount != null) {
    $("amount").value = Number(c.amount);
    $("stake").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.usdc === String(Number(c.amount))));
  }
  const kind = c.destination?.kind === "pool" ? "pool" : "cause";
  const radio = document.querySelector(`input[name=dest][value=${kind}]`);
  radio.checked = true; radio.dispatchEvent(new Event("change"));
  if (kind === "pool") setAddress($("pool"), c.destination.address);
  else if ([...$("cause").options].some((o) => o.value === c.destination?.address)) $("cause").value = c.destination.address;
  setAddress($("witness"), c.witness && c.witness !== cfg.witness ? c.witness : "");
  if (c.vmax10) {
    if (![...$("pace").options].some((o) => o.value === String(c.vmax10))) $("pace").append(new Option(`${(c.vmax10 / 10).toLocaleString(locale, { minimumFractionDigits: 1 })} m/s`, String(c.vmax10)));
    $("pace").value = String(c.vmax10);
  }
  showCreate(true);
  updateSummary();
}

/** "Streak: 3 goals in a row" in the account box, from 2 up (same rule as the passport, web/src/streak.js). */
function streakBadge() {
  const n = streak(myChallenges().map((c) => ({ t_start: c.t_start, t_end: c.t_end, met: Boolean(c.met || c.flags?.released),
    running: !c.met && !c.flags?.disputed && !c.flags?.resolved && now() <= c.t_end })));
  $("streak").hidden = n < 2;
  $("streak").textContent = t("Streak: {n} goals in a row", { n });
}

// ---------- Strava: activities read in the browser, straight from Strava ----------
const STRAVA_KEY = "rop-strava";
const stravaGet = () => { try { return JSON.parse(localStorage.getItem(STRAVA_KEY) ?? "null"); } catch { return null; } };
const stravaSet = (v) => { try { v ? localStorage.setItem(STRAVA_KEY, JSON.stringify(v)) : localStorage.removeItem(STRAVA_KEY); } catch { /* private window */ } };
// one refresh at a time: parallel calls share it (two refreshes at once can leave this browser with a stale token)
let stravaRefreshing = null;
function stravaRefresh(s) {
  stravaRefreshing ??= api("/api/strava/refresh", { refresh_token: s.refresh_token })
    .then((tok) => { const n = { ...stravaGet(), ...tok, athlete: s.athlete }; stravaSet(n); return n; })
    .finally(() => { stravaRefreshing = null; });
  return stravaRefreshing;
}
async function stravaFetch(path, retried = false) {
  let s = stravaGet();
  if (!s?.access_token) throw new Error(t("not connected to Strava"));
  if (s.expires_at * 1000 < Date.now() + 60_000) s = await stravaRefresh(s);
  const r = await fetch(`https://www.strava.com/api/v3${path}`, { headers: { Authorization: `Bearer ${s.access_token}` } });
  if (r.status === 401) {
    // an access token can die early (another device signed in, a clock off): renew once before giving up
    if (!retried) { try { await stravaRefresh(s); return stravaFetch(path, true); } catch { /* the refresh token is gone too */ } }
    stravaSet(null); renderStrava(); throw new Error(t("Strava access ended. Connect Strava again."));
  }
  if (r.status === 429) throw new Error(t("Strava's rate limit was hit. Try again in 15 minutes."));
  if (!r.ok) throw new Error(`Strava answered ${r.status}`);
  return r.json();
}
function renderStrava() {
  const s = stravaGet(), box = $("stravaBox");
  if (!box) return;
  box.hidden = !cfg?.strava;
  box.innerHTML = s?.access_token
    ? `<span class="dot"></span><span>${t("Strava connected")}${s.athlete?.name ? t(" as <b>{name}</b>", { name: esc(s.athlete.name) }) : ""}<label class="auto-sw"><input type="checkbox" id="stravaAuto" ${autoOn() ? "checked" : ""}> ${t("Count new runs automatically")}</label></span><button class="btn link" id="stravaOff">${t("Disconnect")}</button>`
    : `<span>${t("Connect Strava to prove runs without exporting files.")}</span><a class="btn sm strava" href="/api/strava/login">${t("Connect Strava")}</a>`;
  $("stravaAuto")?.addEventListener("change", (e) => { try { localStorage.setItem(AUTO_KEY, e.target.checked ? "on" : "off"); } catch { /* fine */ } if (e.target.checked) stravaNew(); });
  $("stravaOff")?.addEventListener("click", () => { stravaSet(null); renderStrava(); toast(t("Strava disconnected from this browser."), "ok", 3000); });
}
// ---------- Telegram: reminders and results from @RunOrPayChileBot (server/telegram.mjs) ----------
let tgWatch = null;
async function renderTelegram() {
  let box = $("tgBox");
  if (!box) { box = document.createElement("div"); box.id = "tgBox"; box.className = "strava-box tg-box"; box.hidden = true; $("stravaBox").after(box); }
  const s = await api(`/api/telegram/status?address=${me}`).catch(() => null);
  box.hidden = !s || (!s.enabled && !s.linked);
  if (box.hidden) return s;
  box.innerHTML = s.linked
    ? `<span class="dot"></span><span>${t("Telegram connected")}${s.username ? t(" as <b>{name}</b>", { name: esc(s.username) }) : ""}</span><button class="btn link" id="tgOff">${t("Disconnect")}</button>`
    : `<span>${t("Get reminders and results on Telegram.")}</span><button class="btn sm tg" id="tgOn">${t("Connect Telegram")}</button>`;
  $("tgOn")?.addEventListener("click", connectTelegram);
  $("tgOff")?.addEventListener("click", async () => {
    await api("/api/telegram/unlink", { address: me }).catch((e) => toast(e.message, "bad"));
    renderTelegram(); toast(t("Telegram disconnected."), "ok", 3000);
  });
  return s;
}
async function connectTelegram() {
  const w = window.open("", "_blank"); // opened inside the click, so the browser does not block it
  try {
    const r = await api("/api/telegram/link", { address: me });
    if (w) w.location.href = r.url; else location.href = r.url;
  } catch (e) { w?.close(); return toast(e.message, "bad"); }
  // the bot links the chat when the runner taps Start in Telegram: check every 5 s for up to 2 min
  clearInterval(tgWatch);
  const until = Date.now() + 120_000;
  tgWatch = setInterval(async () => {
    const s = await renderTelegram();
    if (s?.linked) { clearInterval(tgWatch); toast(t("Telegram connected. The bot will write to you there."), "ok"); }
    else if (Date.now() > until) clearInterval(tgWatch);
  }, 5000);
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
    stravaRuns = (await stravaFetch(`/athlete/activities?after=${after - STRAVA_LEAD}&per_page=50`)).filter((a) => open.some((c) => isOutdoorActivity(a, sportOf(c))));
  } catch { return; }
  const proven = provenGet();
  if (autoOn()) autoProve(open, proven); // counts them by itself; the "new run" button below stays as the manual way
  for (const c of open) {
    const fresh = stravaRuns.filter((a) => isOutdoorActivity(a, sportOf(c)) && inWindow(a, c) && !(proven[c.id] ?? []).includes(String(a.id)));
    const slot = document.querySelector(`[data-new="${c.id}"]`);
    if (!slot || !fresh.length) continue;
    const kmSum = fresh.reduce((t, a) => t + a.distance, 0);
    slot.innerHTML = `<button class="newruns" data-strava="${c.id}"><span class="dot"></span><span><b>${fresh.length === 1 ? t("1 new run on Strava") : t("{n} new runs on Strava", { n: fresh.length })}</b> · ${t("{km} km not counted yet", { km: km(kmSum, 1) })}</span><span class="go">${t("Prove →")}</span></button>`;
    slot.hidden = false;
  }
}

/**
 * New Strava runs count by themselves: when the app opens (or the list refreshes) every new run that fits an open
 * challenge is proven in this browser, one after another, with no dialog: the route never leaves the phone, only the
 * proof goes to the server. A small bar on Home says what is happening; a toast says what was counted. Runs that
 * cannot count (outside the hours, too short, overlap) are set aside quietly; a failure is retried next time.
 * Off with the switch under Strava (rop-strava-auto = "off").
 */
const AUTO_KEY = "rop-strava-auto", TRIED_KEY = "rop-strava-skip";
const autoOn = () => { try { return localStorage.getItem(AUTO_KEY) !== "off"; } catch { return true; } };
let autoBusy = false;
async function autoProve(open, proven) {
  if (autoBusy || document.hidden || !window.snarkjs) return;
  let skip = {};
  try { skip = JSON.parse(localStorage.getItem(TRIED_KEY) ?? "{}"); } catch { /* fine */ }
  const todo = [];
  for (const a of [...stravaRuns].sort((x, y) => Date.parse(x.start_date) - Date.parse(y.start_date))) {
    const cs = open.filter((c) => !c.met && !c.flags?.released && isOutdoorActivity(a, sportOf(c)) && inWindow(a, c) && (a.distance ?? 0) >= MIN_RUN_M
      && !(proven[c.id] ?? []).includes(String(a.id)) && !(skip[c.id] ?? []).includes(String(a.id)));
    if (cs.length) todo.push({ a, cs });
  }
  if (!todo.length) return;
  autoBusy = true;
  const bar = autoBar();
  const set = (html) => { bar.hidden = false; bar.innerHTML = html; };
  const setAside = (cid, aid) => { (skip[cid] ??= []).push(String(aid)); try { localStorage.setItem(TRIED_KEY, JSON.stringify(skip)); } catch { /* fine */ } };
  const counted = [];
  let anyMet = false;
  try {
    for (const { a, cs } of todo) {
      set(`<span class="spin"></span><span>${t("Counting your run from Strava")} · <b>${esc(a.name)}</b> · ${km(a.distance, 1)} km</span>`);
      const raw = streamsToPoints(a, await stravaFetch(`/activities/${a.id}/streams?keys=latlng,time,heartrate&key_by_type=true`));
      if (raw.length < 2) { cs.forEach((c) => setAside(c.id, a.id)); continue; }
      for (const c of cs) {
        const plan = await planRun(c, raw);
        if (plan.problem) { setAside(c.id, a.id); continue; }
        const { r } = await proveOne(plan, (stage, d) => {
          if (stage === "key" && !d.cached) set(`<span class="spin"></span><span>${t("Getting the prover ready (once): {p}%", { p: Math.round(100 * d.f) })}</span>`);
          if (stage === "prove") set(`<span class="spin"></span><span>${t("Proving {km} km for {name} on this phone…", { km: km(plan.provable, 1), name: esc(c.bounty?.name || c.event?.name || t("{g} km challenge", { g: km(c.goal_m) })) })}</span>`);
        });
        markProven(c.id, a.id);
        counted.push({ c, m: plan.provable, met: r.challenge?.met });
        anyMet ||= !!r.challenge?.met;
      }
    }
  } catch (e) {
    console.warn("auto-prove", e); // offline, Strava's limit, memory: the next refresh tries again
  } finally {
    autoBusy = false;
    bar.hidden = true;
  }
  if (!counted.length) return;
  const met = counted.filter((x) => x.met);
  toast(met.length
    ? t("Goal met! Your Strava run counted: {name}.", { name: met.map((x) => x.c.bounty?.name || x.c.event?.name || t("{g} km challenge", { g: km(x.c.goal_m) })).join(", ") })
    : t("Your Strava run counted: +{km} km.", { km: km(Math.max(...counted.map((x) => x.m)), 1) }), "ok", 8000);
  afterProofs(anyMet);
}
function autoBar() {
  let el = $("autoBar");
  if (!el) { el = document.createElement("div"); el.id = "autoBar"; el.className = "auto-bar"; el.setAttribute("role", "status"); el.hidden = true; ($("hero") ?? $("mine")).before(el); }
  return el;
}

/** Strava activities that overlap a challenge's window (a time trial or an early-bird slot may start before it opens:
 *  only the part inside counts, see proveDialog). */
const STRAVA_LEAD = 6 * 3600;
const inWindow = (a, c) => { const s = Date.parse(a.start_date) / 1000; return s < c.t_end && s + (a.elapsed_time ?? 0) > c.t_start; };
/** "11:00–14:00" on one day (with the day unless `bare`), else "Mon Dec 15 07:00 – Sun Dec 21 23:59". */
function spanText(a, b, bare = false) {
  return new Date(a * 1000).toDateString() === new Date(b * 1000).toDateString() ? `${bare ? "" : `${day(a)} `}${hm(a)}–${hm(b)}` : `${when(a)} – ${when(b)}`;
}
/** In a sentence: "on Mon Dec 14, from 11:00 to 14:00" / "from Mon Dec 14 07:00 to Sun Dec 20 23:59". */
const spanWords = (a, b) => (new Date(a * 1000).toDateString() === new Date(b * 1000).toDateString()
  ? t("on {day}, from {from} to {to}", { day: day(a), from: hm(a), to: hm(b) })
  : t("from {from} to {to}", { from: when(a), to: when(b) }));
/** "of the event" / "of the challenge" / "of the bounty" (Spanish: del evento, del desafío, de la recompensa). */
const ofWhat = (c) => (c.event ? t("of the event") : c.bounty ? t("of the bounty") : t("of the challenge"));
/** The share of a Strava activity inside a window, by time (Strava's summary has no points): metres, roughly. */
function insideMeters(a, c) {
  const s = Date.parse(a.start_date) / 1000, e = s + (a.elapsed_time || a.moving_time || 0);
  if (!(e > s)) return a.distance ?? 0;
  const o = Math.max(0, Math.min(e, c.t_end) - Math.max(s, c.t_start));
  return (a.distance ?? 0) * Math.min(1, o / (e - s));
}
/** Why an activity cannot be proven for a challenge (shown on it, greyed out), or "" when it can. */
function actProblem(a, c) {
  if (!isOutdoorActivity(a, sportOf(c))) return a.manual || a.trainer || !a.start_latlng?.length ? t("No GPS route (treadmill, indoor or manual entry): nothing to prove.") : t("Another sport: this challenge counts {sport} only.", { sport: sportName(sportOf(c), lang).toLowerCase() });
  if (!inWindow(a, c)) return t("Outside the hours {what}: it counts what you run {span}.", { what: ofWhat(c), span: spanWords(c.t_start, c.t_end) });
  if ((a.distance ?? 0) < MIN_RUN_M) return t("Too short: the minimum per run is 1 km.");
  return "";
}
async function stravaPicker(id) {
  if (!stravaGet()?.access_token) {
    try { sessionStorage.setItem("rop-after-strava", String(id)); } catch { /* fine */ }
    const a = document.createElement("a"); a.href = "/api/strava/login"; a.hidden = true; document.body.append(a); a.click(); a.remove(); // through stravaLinks()
    return;
  }
  const c = rows.find((r) => r.id === id);
  const dlg = $("strava");
  $("sList").innerHTML = '<div class="skeleton" style="height:160px"></div>';
  $("sSub").textContent = t("It counts what you run {span}. Your route goes from Strava to this browser only.", { span: spanWords(c.t_start, c.t_end) });
  dlg.showModal();
  try {
    // shorter runs, runs outside the window and other sports are listed too, greyed out with the reason
    const acts = (await stravaFetch(`/athlete/activities?after=${c.t_start - STRAVA_LEAD}&per_page=50`))
      .sort((x, y) => Date.parse(y.start_date) - Date.parse(x.start_date));
    if (!acts.length) {
      $("sList").innerHTML = `<div class="empty"><b>${sportOf(c) === "run" ? t("No runs yet") : t("No {sport} activities yet", { sport: sportName(sportOf(c), lang).toLowerCase() })}</b><span>${t("Nothing on Strava since this challenge started.")}${t(" Go run, let your watch sync to Strava, then come back.")}</span></div>`;
      return;
    }
    const done = provenGet()[id] ?? [];
    const items = acts.map((a) => ({ a, counted: done.includes(String(a.id)), why: actProblem(a, c), inside: insideMeters(a, c) }));
    const usable = items.filter((x) => !x.counted && !x.why).length;
    $("sList").innerHTML = (usable ? "" : `<p class="hint act-none">${t("None of these can count for this challenge yet: the reason is under each one.")}</p>`) + items.map(({ a, counted, why, inside }) => {
      const pace = a.distance ? a.moving_time / 60 / (a.distance / 1000) : 0;
      const off = counted || why;
      const part = !off && inside < (a.distance ?? 0) * 0.97
        ? `<span class="act-why warn">${t("Only about {in} of its {all} km fall within the hours {what}.", { in: km(inside, 1), all: km(a.distance, 1), what: ofWhat(c) })}</span>` : "";
      return `<button class="act${counted ? " counted" : ""}${why ? " off" : ""}" data-act="${a.id}" ${off ? "disabled" : ""}><span class="act-main"><b>${esc(a.name)}</b><span>${new Date(a.start_date).toLocaleString(locale, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>${why ? `<span class="act-why">${esc(why)}</span>` : part}</span>
        <span class="act-km">${km(a.distance ?? 0, 2)}<small>km</small></span><span class="act-pace">${counted ? t("counted ✓") : pace ? `${Math.floor(pace)}:${String(Math.round((pace % 1) * 60)).padStart(2, "0")} /km` : "–"}</span></button>`;
    }).join("");
    $("sList").onclick = async (e) => {
      const b = e.target.closest("[data-act]");
      if (!b || b.disabled) return;
      const a = acts.find((x) => String(x.id) === b.dataset.act);
      b.disabled = true; b.querySelector(".act-pace").innerHTML = '<span class="spin"></span>';
      try {
        const streams = await stravaFetch(`/activities/${a.id}/streams?keys=latlng,time,heartrate&key_by_type=true`);
        dlg.close();
        await proveDialog(id, streamsToPoints(a, streams), t("Strava: {name}", { name: a.name }), (cid) => markProven(cid, a.id), { act: a });
      } catch (err) { toast(err.message, "bad"); b.disabled = false; }
    };
  } catch (e) {
    $("sList").innerHTML = `<div class="errbox">${esc(e.message)}</div>`;
  }
}

// ---------- proving a run, in the browser ----------
// Each registry has its prover files (/api/config registries[].zk): v1 /zk/run.wasm + /zk/run.zkey (80 MB), v2
// /zk/<key>/run.wasm + /zk/<key>/run.zkey?v=<sha> (45 MB). A key is downloaded once, only when a run of one of its
// challenges is proven, and kept in Cache Storage: "run-or-pay-zk-v1" for v1, "run-or-pay-zk-v2" for v2 keys (the
// service worker serves those copies and never stores a second one; a stale v2 key is dropped when a new one lands).
const zkeyBytes = new Map(); // zkey url -> bytes
const zkOf = (id) => {
  const reg = registryOf(id), info = cfg?.registries?.find((r) => r.key === reg.key)?.zk;
  return { reg, ...(info ?? (reg.circuit === 2 ? { wasm: `/zk/${reg.key}/run.wasm`, zkey: `/zk/${reg.key}/run.zkey` } : { wasm: "/zk/run.wasm", zkey: "/zk/run.zkey", bytes: 79_575_750 })) };
};
async function loadZkey(zk, onProgress) {
  if (zkeyBytes.has(zk.zkey)) return zkeyBytes.get(zk.zkey);
  const cacheName = zk.reg.circuit === 2 ? "run-or-pay-zk-v2" : "run-or-pay-zk-v1";
  let res = null, cache = null;
  try { cache = await caches.open(cacheName); res = await cache.match(zk.zkey); } catch { /* no Cache Storage */ }
  const fromCache = !!res;
  if (!res) res = await fetch(zk.zkey);
  if (!res.ok) throw new Error("could not download the proving key");
  const total = Number(res.headers.get("Content-Length")) || zk.bytes || 45_000_000;
  const reader = res.clone().body.getReader();
  const out = new Uint8Array(total);
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out.set(value, got); got += value.length;
    onProgress(got / total, fromCache);
  }
  if (!fromCache && cache) {
    // one copy per registry key: drop an older key of the same registry (another ?v=) before keeping this one
    const path = zk.zkey.split("?")[0];
    for (const old of await cache.keys().catch(() => [])) if (new URL(old.url).pathname === path && !old.url.endsWith(zk.zkey)) cache.delete(old).catch(() => {});
    cache.put(zk.zkey, res).catch(() => {});
  }
  const bytes = out.subarray(0, got);
  zkeyBytes.set(zk.zkey, bytes);
  return bytes;
}

/** What one run can prove for one challenge: the points inside its window, the circuit input, and what stands in the
 *  way ("outside", "short", "single", "hr", "overlap", or null). Each registry and window needs its own proof, so a
 *  run that counts for three challenges gets three plans from the same parsed route. */
async function planRun(c, raw) {
  const id = c.id;
  const inside = raw.filter((p) => p.time >= c.t_start && p.time <= c.t_end);
  const pts = inside.length >= 2 ? inside : raw, clipped = inside.length >= 2 && inside.length < raw.length;
  const s = summarize(pts);
  const zk = zkOf(id), v2 = zk.reg.circuit === 2;
  const plan = { c, id, pts, s, clipped, zk, v2, provable: 0, problem: null };
  if (!(pts[0].time >= c.t_start && pts[pts.length - 1].time <= c.t_end)) { plan.problem = "outside"; return plan; }
  // the circuit of the challenge's registry: v1 challenges (opened before the switch) keep run.circom; v2 ones prove
  // run_v2.circom, whose `challenge` input is the id on chain (web/src/contracts.js)
  const terms_ = { goal: MIN_RUN_M, tStart: c.t_start, tEnd: c.t_end, vmax10: c.vmax10, challenge: chainId(id) };
  const { input, provable } = v2 ? circuitInputV2(pts, { ...terms_, minHr: c.min_hr ?? 0 }) : circuitInput(pts, terms_);
  Object.assign(plan, { input, provable });
  if (provable < MIN_RUN_M) plan.problem = "short";
  // a "single run" bounty: a shorter run would only add up (the server refuses it too, see server/bounties.mjs)
  else if (c.bounty?.mode === "single" && provable < c.goal_m) plan.problem = "single";
  // v2: say it before proving, instead of letting the proof (heart rate) or the contract (#6, overlap) fail
  else if (v2 && c.min_hr && averageHr(pts) < c.min_hr) { plan.problem = "hr"; plan.avgHr = averageHr(pts); }
  else if (v2) {
    const span = { startMin: Math.floor(Number(input.t[0]) / 60), endMin: Math.ceil(Number(input.t[Number(input.n) - 1]) / 60) };
    const spans = await api(`/api/spans?id=${id}`).catch(() => []);
    const hit = spans.find((x) => span.startMin < x.end_min && x.start_min < span.endMin);
    if (hit) { plan.problem = "overlap"; plan.hit = hit; }
  }
  return plan;
}
/** The reason a plan cannot be proven, in words. */
function problemText(p) {
  const c = p.c;
  switch (p.problem) {
    case "outside": return t("This run is outside the hours {what} ({span}): none of it counts.", { what: ofWhat(c), span: spanText(c.t_start, c.t_end) })
      + (!c.event && !c.bounty && !cfg?.lenient ? " " + t("Only runs after you created the challenge count.") : "");
    case "short": return p.clipped ? t("Only {in} km of this run fall within the hours {what} ({span}); a run must prove at least 1 km.", { in: km(p.provable, 2), what: ofWhat(c), span: spanText(c.t_start, c.t_end) }) : t("A run must prove at least 1 km.");
    case "single": return t("This bounty counts one run of {km} km; this one proves {p} km. Upload the whole run.", { km: km(c.goal_m), p: km(p.provable, 2) });
    case "hr": return t("This challenge asks for an average heart rate of at least {hr} bpm per run; this file averages {avg} bpm{none}.", { hr: c.min_hr, avg: p.avgHr, none: p.avgHr ? "" : t(" (it has no heart rate)") });
    case "overlap": return t("This run overlaps in time with a run already counted for this challenge ({from}–{to}). The same hours count once.", { from: hm(p.hit.start_min * 60), to: hm(p.hit.end_min * 60) });
    default: return "";
  }
}
/** The name of a challenge in a list: the event or bounty name, or "#12 · 10 km". */
const chName = (c) => (c.event ? `${esc(c.event.name ?? t("Event"))} (#${c.id})` : c.bounty ? `${esc(c.bounty.name ?? t("Bounty"))} (#${c.id})` : `#${c.id} · ${km(c.goal_m)} km${challengeTag(c, lang) ? ` · ${esc(challengeTag(c, lang))}` : ""}`);
/** "Of your 10.27 km, only 3.97 km fall within the hours of the event (11:00–14:00)", and whether that reaches the goal. */
function windowNote(p, fileM) {
  const c = p.c, need = Math.max(0, c.goal_m - c.proven_m), vars = { all: km(fileM, 2), in: km(p.provable, 2), what: ofWhat(c), span: spanText(c.t_start, c.t_end, true) };
  if (!p.clipped || p.problem) return "";
  const head = cfg?.lenient
    ? t("Heads-up: this counts what you run within the hours {what} ({span}). Of your {all} km, {in} km fall in that time, and that is what this proof adds.", vars)
    : t("Of your {all} km, only {in} km fall within the hours {what} ({span}).", vars);
  const short = need > p.provable ? " " + t("<b>Not enough for the goal:</b> {left} km would still be missing after this run.", { left: km(need - p.provable, 2) }) : "";
  return `<div class="warnbox">${head}${short}</div>`;
}
/** Other open challenges of this runner (events and bounties too) this run may also count for. */
function alsoCandidates(id, raw, act, sport) {
  const s = raw[0].time, e = raw[raw.length - 1].time;
  return rows.filter((o) => o.id !== id && o.runner === me && !o.error && !o.met && !o.flags?.disputed && !o.flags?.resolved && !o.flags?.released
    && now() <= o.t_end && s < o.t_end && e > o.t_start && (act ? isOutdoorActivity(act, sportOf(o)) : sportOf(o) === sport));
}

/** Prove one plan in this browser and submit it. `on(stage, data)`: "key" {f, cached, mb}, "prove" {s}, "proved" {s}, "chain". */
async function proveOne(p, on, { checkin = true } = {}) {
  const mb = Math.round((p.zk.bytes ?? (p.v2 ? 44_566_276 : 79_575_750)) / 1e6);
  const zkey = await loadZkey(p.zk, (f, cached) => on("key", { f, cached, mb }));
  on("prove", { s: 0 });
  const t0 = performance.now();
  const tick = setInterval(() => on("prove", { s: (performance.now() - t0) / 1000 }), 500);
  await new Promise((r) => setTimeout(r, 60));
  let res;
  try { res = await window.snarkjs.groth16.fullProve(p.input, p.zk.wasm, { type: "mem", data: zkey }); } finally { clearInterval(tick); }
  on("proved", { s: (performance.now() - t0) / 1000 });
  on("chain");
  const pub = p.v2 ? encodePublicV2(res.publicSignals) : encodePublic(res.publicSignals);
  const r = await api("/api/runs", { id: p.id, public: pub, proof: encodeProof(res.proof) });
  // an event challenge: check in right away (the server also does it every 30 s)
  if (checkin && r.challenge.met && p.c.event) api("/api/events/checkin", { id: p.c.event.id, runner: me, challengeId: p.id }).catch(() => null).then(() => refresh());
  return { r, pub };
}
/** After proofs land: the list, the balance, and the profile (km, stamps) once the judge and the check-in have run. */
function afterProofs(anyMet) {
  refresh();
  if (homeOn) setTimeout(() => refreshProfile(), 4000);
  if (anyMet) { setTimeout(() => { refresh(); balance(); refreshProfile(); }, 25_000); setTimeout(() => refreshProfile(), 70_000); }
}

/**
 * The proof dialog for one run (GPX text or Strava points) and challenge `id`. `onProven(challengeId)` runs after each
 * proof lands. `opts.act`: the Strava activity, so other challenges are matched by sport. When the run also counts for
 * other open challenges, events or bounties of this runner, it offers to prove it in all of them in a row.
 */
async function proveDialog(id, gpxText, source, onProven, opts = {}) {
  const dlg = $("prove"), go = $("pGo"), all = $("pAll");
  $("pTitle").textContent = source ?? t("Prove a run");
  $("pBody").innerHTML = '<div class="skeleton" style="height:120px"></div>';
  $("pSteps").hidden = true; $("pBarWrap").hidden = true; $("pResult").innerHTML = ""; $("pMulti").innerHTML = ""; $("pMulti").hidden = true;
  $("pSteps").querySelectorAll("li").forEach((li) => (li.className = ""));
  go.hidden = true; go.disabled = false; go.className = "btn primary"; all.hidden = true; all.disabled = false; $("pClose").textContent = t("Close");
  dlg.showModal();
  const c = await api(`/api/challenge?id=${id}`);
  const raw = Array.isArray(gpxText) ? gpxText : parseGpx(gpxText);
  if (raw.length < 2) { $("pBody").innerHTML = `<div class="errbox">${t("That file has no track points with times. Export the GPX again from Strava (activity → ⋯ → Export GPX).")}</div>`; return; }
  const fileM = summarize(raw).meters;
  const plan = await planRun(c, raw);
  const { s, provable, v2 } = plan;
  const pace = s.paceMinKm ? `${Math.floor(s.paceMinKm)}:${String(Math.round((s.paceMinKm % 1) * 60)).padStart(2, "0")}` : "–";
  const capped = provable && provable < s.meters * 0.95;
  $("pBody").innerHTML = `<dl class="facts">
      <div class="${plan.clipped ? "lo" : ""}"><dt>${t("In the file")}</dt><dd>${km(fileM, 2)} km</dd></div>
      <div class="hi"><dt>${t("Provable")}</dt><dd>${km(provable, 2)} km</dd></div>
      <div><dt>${t("Avg pace")}</dt><dd>${pace} /km</dd></div>
      <div><dt>${t("Started")}</dt><dd>${new Date(raw[0].time * 1000).toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</dd></div>
    </dl>
    ${windowNote(plan, fileM)}
    ${capped ? `<div class="warnbox">${t("Only {p} of {f} km counts. Stretches faster than the pace limit ({v} m/s) are capped, and long gaps between points count as a straight line.", { p: km(provable, 2), f: km(s.meters, 2), v: (c.vmax10 / 10).toLocaleString(locale, { minimumFractionDigits: 1 }) })}</div>` : ""}
    ${!capped && provable && provable < s.meters ? `<p class="privacy tech">${v2 ? t("The proof joins {n} points in straight lines and counts whole decimetres per stretch, so it is a little less than the file.", { n: N_V2 }) : t("The proof counts whole metres per stretch between {n} points, so it is a little less than the file.", { n: 256 })}</p>` : ""}
    ${(() => { const need = c.goal_m - c.proven_m; return !plan.clipped && need > provable && need <= s.meters ? `<div class="warnbox">${t("This run leaves {m} m to go: after it, any run of 1 km or more finishes the goal.", { m: Math.ceil(need - provable) })}</div>` : ""; })()}
    <p class="privacy">${t("Read on this device. Only the proof and a commitment are sent; the route stays here.")}</p>`;
  if (plan.problem) { $("pResult").innerHTML = `<div class="errbox">${problemText(plan)}</div>`; return; }

  // the same run in other open challenges, events and bounties of this runner (each one needs its own proof)
  const others = await Promise.all(alsoCandidates(id, raw, opts.act, sportOf(c)).map((o) => planRun(o, raw).catch(() => null)));
  const ok = others.filter((p) => p && !p.problem), notOk = others.filter((p) => p?.problem && p.problem !== "outside");
  if (ok.length || notOk.length) {
    $("pMulti").hidden = false;
    $("pMulti").innerHTML = `<div class="multi-box"><b>${ok.length ? (ok.length === 1 ? t("This run also counts for 1 more of your challenges:") : t("This run also counts for {n} more of your challenges:", { n: ok.length })) : t("Your other open challenges:")}</b>
      <ul>${ok.map((p) => `<li data-m="${p.id}"><span>${chName(p.c)}</span><span class="m-km">${km(p.provable, 2)} km</span></li>`).join("")}
      ${notOk.map((p) => `<li class="off"><span>${chName(p.c)}</span><span class="m-why">${esc(problemText(p).replace(/<[^>]+>/g, ""))}</span></li>`).join("")}</ul></div>`;
  }
  const plans = [plan, ...ok];
  go.hidden = false;
  go.textContent = ok.length ? t("Only this one ({km} km)", { km: km(provable, 2) }) : t("Prove {km} km", { km: km(provable, 2) });
  if (ok.length) {
    go.className = "btn ghost";
    all.hidden = false;
    all.textContent = t("Prove it in the {n} challenges where it counts", { n: plans.length });
    all.onclick = (e) => { e.preventDefault(); proveMany(plans, onProven); };
  }
  go.onclick = async (e) => {
    e.preventDefault();
    go.disabled = true; all.hidden = true; $("pMulti").hidden = true;
    go.innerHTML = '<span class="spin"></span> ' + t("Working…");
    $("pSteps").hidden = false;
    let cur = "key";
    step("pSteps", "read", "done"); step("pSteps", "key", "now");
    const bar = $("pBar");
    try {
      $("pBarWrap").hidden = false;
      const { r, pub } = await proveOne(plan, (stage, d) => {
        if (stage === "key") { bar.style.width = `${Math.round(d.f * 100)}%`; $("pKey").textContent = d.cached ? t("from this browser's cache") : t("downloading {mb} MB… {p}%", { mb: d.mb, p: Math.round(d.f * 100) }); }
        if (stage === "prove" && cur === "key") { $("pBarWrap").hidden = true; $("pKey").textContent = t("ready"); step("pSteps", "key", "done"); cur = "prove"; step("pSteps", "prove", "now"); }
        if (stage === "prove") $("pProve").textContent = t("in your browser… {s} s", { s: d.s.toFixed(0) });
        if (stage === "proved") $("pProve").textContent = t("done in {s} s", { s: d.s.toFixed(1) });
        if (stage === "chain") { step("pSteps", "prove", "done"); cur = "chain"; step("pSteps", "chain", "now"); }
      });
      step("pSteps", "chain", "done");
      onProven?.(id);
      const met = r.challenge.met;
      $("pResult").innerHTML = `<div class="win"><span class="num">+${km(pub.meters, 2)} km</span>
        <p>${met ? (c.event ? t("<b>Proven!</b> Your attendance stamp for {name} is on its way.", { name: esc(c.event.name ?? "") }) : c.bounty ? t("<b>Goal met!</b> {name} pays the finishers in order when the window closes.", { name: esc(c.bounty.name ?? "") }) : t("<b>Goal met!</b> The judge releases your stake within a minute.")) : t("{p} of {g} km. Keep going.", { p: km(r.challenge.proven_m), g: km(r.challenge.goal_m) }) + (r.challenge.goal_m - r.challenge.proven_m < MIN_RUN_M ? " " + t("Any run of 1 km or more finishes it.") : "")}</p>
        <a href="${EXPERT}/tx/${r.hash}" target="_blank" rel="noopener">${t("See the verification on Stellar Expert ↗")}</a></div>`;
      go.hidden = true; $("pClose").textContent = t("Done");
      afterProofs(met);
    } catch (err) {
      step("pSteps", cur, "fail");
      if (/already counted/i.test(explain(err))) onProven?.(id);
      $("pBarWrap").hidden = true;
      $("pResult").innerHTML = `<div class="errbox">${esc(explain(err))}</div>`;
      go.disabled = false; go.textContent = t("Try again");
    }
  };
}

/** "Prove it in the N challenges where it counts": one proof per challenge, in a row, in one progress list. */
async function proveMany(plans, onProven) {
  const go = $("pGo"), all = $("pAll"), bar = $("pBar");
  go.hidden = true; all.disabled = true; all.innerHTML = '<span class="spin"></span> ' + t("Working…");
  $("pResult").innerHTML = ""; // a retry: the last round's verdict goes until this round has one
  $("pMulti").hidden = false;
  $("pMulti").innerHTML = `<ol class="multi-run">${plans.map((p) => `<li data-m="${p.id}"><span class="m-name">${chName(p.c)}</span><span class="m-st">${t("waiting")}</span></li>`).join("")}</ol>`;
  const row = (id) => $("pMulti").querySelector(`li[data-m="${id}"]`);
  const say = (id, text, cls = "") => { const li = row(id); li.className = cls; li.querySelector(".m-st").innerHTML = text; };
  const results = [], failed = [];
  for (const p of plans) {
    say(p.id, `<span class="spin"></span> ${t("starting…")}`, "now");
    try {
      const { r, pub } = await proveOne(p, (stage, d) => {
        if (stage === "key") { $("pBarWrap").hidden = d.f >= 1; bar.style.width = `${Math.round(d.f * 100)}%`; say(p.id, d.cached ? t("proving key: from this browser's cache") : t("proving key: downloading {mb} MB… {p}%", { mb: d.mb, p: Math.round(d.f * 100) }), "now"); }
        if (stage === "prove") { $("pBarWrap").hidden = true; say(p.id, `<span class="spin"></span> ${t("in your browser… {s} s", { s: d.s.toFixed(0) })}`, "now"); }
        if (stage === "chain") say(p.id, `<span class="spin"></span> ${t("verifying on Stellar…")}`, "now");
      }, { checkin: false }); // event check-ins (they mint stamps) wait until every proof is in, see below
      onProven?.(p.id);
      results.push({ p, r, pub });
      const ch = r.challenge;
      say(p.id, `+${km(pub.meters, 2)} km · ${ch.met ? t("goal met ✓") : t("{p} of {g} km", { p: km(ch.proven_m), g: km(ch.goal_m) })} · <a href="${EXPERT}/tx/${r.hash}" target="_blank" rel="noopener">${t("tx ↗")}</a>`, "done");
    } catch (err) {
      if (/already counted/i.test(explain(err))) { onProven?.(p.id); say(p.id, esc(explain(err)), "done"); continue; }
      failed.push(p);
      say(p.id, esc(explain(err)), "fail");
    }
  }
  $("pBarWrap").hidden = true;
  $("pClose").textContent = t("Done");
  // the events met: check in now, one after the other (the server also does it every 30 s)
  (async () => {
    for (const x of results) if (x.r.challenge.met && x.p.c.event) await api("/api/events/checkin", { id: x.p.c.event.id, runner: me, challengeId: x.p.id }).catch(() => null);
    refresh(); refreshProfile();
  })();
  // a network hiccup or a slow confirmation: try the ones that failed again (the proofs are made again, the route is here)
  all.hidden = !failed.length; all.disabled = false;
  if (failed.length) {
    all.textContent = failed.length === 1 ? t("Try the one that failed again") : t("Try the {n} that failed again", { n: failed.length });
    all.onclick = (e) => { e.preventDefault(); proveMany(failed, onProven); };
  }
  const met = results.filter((x) => x.r.challenge.met);
  $("pResult").innerHTML = results.length
    ? `<div class="win"><span class="num">${results.length === 1 ? t("1 proof") : t("{n} proofs", { n: results.length })}</span><p>${t("The same run now counts in {n} of {m} challenges.", { n: results.length, m: plans.length })}${met.length ? " " + t("<b>Goals met:</b> {list}.", { list: met.map((x) => chName(x.p.c)).join(", ") }) : ""}</p></div>`
    : `<div class="errbox">${t("None of the proofs went through. The reason is next to each challenge.")}</div>`;
  afterProofs(met.length > 0);
}

// ---------- events: races and social runs shared by invite link ----------
const when = (s) => new Date(s * 1000).toLocaleString(locale, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).replace(/,/g, "").replace(/\./g, "");
const hm = (s) => new Date(s * 1000).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
let evKm = 10, evStake = 5;
const meetOf = (ev) => ev.meet ?? ev.starts;
const KIND_LABEL = { race: "Race", marathon: "Marathon", trail: "Trail run", social: "Social run", club: "Club training" };
const kindLabel = (k) => t(KIND_LABEL[k] ?? "Event");
const evLine = (ev) => [kindLabel(ev.kind), `${km(ev.distance_m)} km`, when(meetOf(ev)), ev.place].filter(Boolean).join(" · ");
/** "Counts what you run between Sat Dec 20 00:00 and 23:59": the window an event (or its challenge) proves. */
const countsLine = (a, b) => t("Counts what you run between {from} and {to}", { from: when(a), to: new Date(a * 1000).toDateString() === new Date(b * 1000).toDateString() ? hm(b) : when(b) });
const waLink = (ev) => `https://wa.me/?text=${encodeURIComponent(`${t("Run with me: {line}. Join on Proof of Run:", { line: evLine(ev) })} ${eventUrl(ev)}`)}`;
/** The window that counts: "day" (00:00–23:59 of the date), "week" (that day and the 6 after), "hour" (3 h from the
 *  meeting time) or "custom" (hours from the meeting time). The meeting time is kept apart, to show people. */
function evTimes() {
  const date = $("evDate").value, span = $("evSpan").value;
  const meet = Math.floor(new Date(`${date}T${$("evTime").value || "07:00"}`).getTime() / 1000);
  let starts = meet, ends;
  if (span === "day" || span === "week") {
    starts = Math.floor(Date.parse(`${date}T00:00:00`) / 1000);
    ends = Math.floor(Date.parse(`${span === "week" ? addDays(date, 6) : date}T23:59:59`) / 1000);
  } else ends = meet + Math.round((span === "hour" ? 3 : Number($("evHours").value)) * 3600);
  return { starts, ends, meet, span, hours: (ends - starts) / 3600 };
}
let evSpanTouched = false;
/** New social events count the whole day; races only at the time, unless the server is lenient (launch mode). */
function evDefaultSpan() {
  if (evSpanTouched) return;
  const race = ["race", "marathon", "trail"].includes(document.querySelector("input[name=evKind]:checked")?.value);
  $("evSpan").value = race && !cfg?.lenient ? "hour" : "day";
  $("evHoursWrap").hidden = true;
}
function evSummary() {
  const { starts, ends, hours, meet, span } = evTimes();
  const ok = Number.isFinite(starts) && Number.isFinite(ends) && hours >= 1 && ends > now();
  $("evWindow").textContent = ok ? `${countsLine(starts, ends)}.${span === "day" || span === "week" ? " " + t("Meeting time {hm}: whoever can't make it runs on their own any time in that window.", { hm: hm(meet) }) : ""}` : "";
  $("evSummary").innerHTML = ok
    ? t("<b>{name}</b>: {km} km, {when}. Attendees run it between {from} and {to} and prove it here.", { name: esc($("evName").value.trim() || t("Your event")), km: km(evKm * 1000), when: esc(when(meet)), from: when(starts), to: new Date(starts * 1000).toDateString() === new Date(ends * 1000).toDateString() ? hm(ends) : when(ends) })
      + ($("evPoolOn").checked ? ` ${t("Pool: {n} USDC each. Finishers get theirs back and split the stakes of those who don't finish; if nobody finishes, every stake goes back.", { n: money(evStake) })}` : "")
    : t("Pick a date and a start time in the future, and at least 1 hour.");
  $("evHint").textContent = $("evPoolOn").checked
    ? t("Creating it needs no signature. Each attendee signs three times to join: their own escrow, the {n} USDC deposit, the event challenge.", { n: money(evStake) })
    : t("Creating it needs no signature. Each attendee signs once to join; nobody stakes anything.");
}
/** The collectible picker: color and icon, with a live medal. Follows the kind until the organizer picks. */
let evMedal = null, evMedalTouched = false;
function drawEvMedal() {
  const kind = document.querySelector("input[name=evKind]:checked")?.value;
  if (!evMedalTouched) evMedal = medalFor({ kind });
  const { starts, meet } = evTimes();
  $("evMedal").innerHTML = `<div class="md-prev">${medalSvg({ medal: evMedal, name: $("evName").value.trim() || t("Your event"), bottom: medalFoot({ date: meet || starts, distance_m: evKm * 1000, locale }), edition: 1 })}</div>
    <div class="md-opts"><div class="md-colors" role="radiogroup" aria-label="${esc(t("Color"))}">${COLOR_NAMES.map((c) => `<button type="button" data-mc="${c}" class="${c === evMedal.color ? "on" : ""}" style="background:linear-gradient(135deg,${COLORS[c][0]},${COLORS[c][1]})" aria-label="${c}"></button>`).join("")}</div>
    <div class="md-icons" role="radiogroup" aria-label="${esc(t("Icon"))}">${ICON_NAMES.map((i) => `<button type="button" data-mi="${i}" class="${i === evMedal.icon ? "on" : ""}" aria-label="${i}">${iconSvg(i)}</button>`).join("")}</div></div>`;
}
let placePicker = null; // the map in the New event form (place-map.js), made the first time the form opens
function showEvCreate(on) {
  $("evCreate").hidden = !on;
  $("evNewBtn").hidden = on;
  if (on) {
    placePicker ??= pickPlace($("evGeo"), { lang, onChange: (g) => { if (g?.address && !$("evPlace").value.trim()) $("evPlace").value = g.address.split(",")[0].slice(0, 80); } });
    placePicker.refresh();
  }
  if (on) { $("evShare").hidden = true; $("evCreate").scrollIntoView({ behavior: "smooth", block: "start" }); $("evName").focus({ preventScroll: true }); }
}
function setupEvents() {
  const d = new Date(); d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7)); // next Saturday
  $("evDate").value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  $("evDate").min = new Date().toISOString().slice(0, 10);
  chipGroup("evKm", "data-km", (v) => (evKm = Number(v)));
  $("evKm").addEventListener("click", evSummary);
  chipGroup("evStake", "data-usdc", (v) => (evStake = Number(v)));
  $("evStake").addEventListener("click", evSummary);
  $("evPoolOn").addEventListener("change", () => { $("evPoolBox").hidden = !$("evPoolOn").checked; evSummary(); });
  ["evName", "evDate", "evTime", "evHours"].forEach((id) => $(id).addEventListener("input", evSummary));
  ["evName", "evDate", "evTime"].forEach((id) => $(id).addEventListener("input", drawEvMedal));
  $("evKm").addEventListener("click", drawEvMedal);
  $("evMedal").addEventListener("click", (e) => {
    const b = e.target.closest("[data-mc],[data-mi]");
    if (!b) return;
    evMedalTouched = true;
    evMedal = { ...evMedal, ...(b.dataset.mc ? { color: b.dataset.mc } : { icon: b.dataset.mi }) };
    drawEvMedal();
  });
  // a door check-in suits social runs and club trainings; races prove the run
  const doorDefault = () => { const k = document.querySelector("input[name=evKind]:checked")?.value; $("evDoor").checked = k === "social" || k === "club"; };
  $("evPoolOn").addEventListener("change", () => { if ($("evPoolOn").checked) $("evDoor").checked = false; });
  $("evDoor").addEventListener("change", () => { if ($("evDoor").checked && $("evPoolOn").checked) { $("evPoolOn").checked = false; $("evPoolBox").hidden = true; evSummary(); } });
  $("evSpan").addEventListener("change", () => { evSpanTouched = true; $("evHoursWrap").hidden = $("evSpan").value !== "custom"; evSummary(); });
  document.querySelectorAll("input[name=evKind]").forEach((r) => r.addEventListener("change", () => { evDefaultSpan(); evSummary(); doorDefault(); drawEvMedal(); }));
  drawEvMedal();
  evDefaultSpan();
  $("evNewBtn").addEventListener("click", () => showEvCreate(true));
  $("evCancel").addEventListener("click", () => showEvCreate(false));
  $("evForm").addEventListener("submit", (e) => { e.preventDefault(); createEvent(); });
  $("evList").addEventListener("click", copyClick);
  $("evList").addEventListener("click", (e) => { const b = e.target.closest("[data-door]"); if (b) openDoor(Number(b.dataset.door)); });
  $("evShare").addEventListener("click", copyClick);
  evSummary();
}
/** A share/copy button (data-copy or data-share): the phone's share sheet where there is one, else the clipboard. */
async function copyClick(e) {
  const b = e.target.closest("button[data-copy],button[data-share]");
  if (!b) return;
  const url = new URL(b.dataset.copy ?? b.dataset.share, location.origin).href;
  const cid = /^\/c\/(\d+)$/.exec(b.dataset.share ?? "")?.[1];
  const c = cid && rows.find((r) => r.id === Number(cid));
  if (c) {
    const done = Boolean(c.met || c.flags?.released), es = lang === "es";
    const { shareSheet } = await import("./social.js");
    return shareSheet({ url, lang, title: `Proof of Run · ${km(c.goal_m)} km`,
      text: es ? `Me comprometí a ${km(c.goal_m)} km. Sígueme, patrocíname o apuesta si lo cumplo:` : `I committed to ${km(c.goal_m)} km. Follow, sponsor me or bet on it:`,
      story: { kicker: `${es ? "DESAFÍO" : "CHALLENGE"} #${c.id} · PROOF OF RUN`, big: km(c.proven_m ?? 0), unit: "KM",
        line: es ? `de ${km(c.goal_m)} km` : `of ${km(c.goal_m)} km`, progress: Math.min(1, (c.proven_m ?? 0) / c.goal_m),
        who: short(c.runner ?? me), status: done ? (es ? "CUMPLIDO" : "DONE") : (es ? "EN CURSO" : "IN PROGRESS"), url,
        foot: es ? "Probado en Stellar con conocimiento cero" : "Proven on Stellar with zero knowledge" } });
  }
  try { if ((await shareLink(url)) === "copied") b.textContent = t("Link copied!"); }
  catch { toast(url, "", 10000); }
  setTimeout(() => (b.textContent = shareLabel(t)), 2000);
}
async function createEvent() {
  const name = $("evName").value.trim(), { starts, ends, hours, meet } = evTimes();
  if (name.length < 3) return toast(t("Give the event a name (3 characters or more)."), "bad");
  if (!Number.isFinite(starts) || !(hours >= 1) || ends <= now()) return toast(t("Pick a date and a start time in the future, and at least 1 hour."), "bad");
  const go = $("evGo");
  go.disabled = true; go.innerHTML = '<span class="spin"></span> ' + t("Creating…");
  try {
    let tz; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* fine */ }
    const ev = await api("/api/events", {
      organizer: me, name, kind: document.querySelector("input[name=evKind]:checked").value, starts, ends, meet, distance_m: Math.round(evKm * 1000),
      place: $("evPlace").value.trim(), description: $("evDesc").value.trim(), public: $("evPublic").checked, tz,
      stake: $("evPoolOn").checked ? evStake : 0, geo: placePicker?.get() ?? undefined,
      medal: evMedal ?? undefined, door: $("evDoor").checked && !$("evPoolOn").checked,
    });
    $("evForm").reset(); setupEventsReset();
    showEvCreate(false);
    $("evShare").innerHTML = `<div class="kicker">${t("Event created")} · #${ev.id}</div>
      <h3>${esc(ev.name)}</h3><p class="hint">${esc(evLine(ev))}</p>
      <p>${wl(ev.stake ? t("Share the invite link. Each runner stakes {n} USDC in their own escrow (three Varial signatures), runs it, proves it, and gets a stamp. Finishers split the stakes of those who don't finish.", { n: money(ev.stake) }) : t("Share the invite link. Each runner joins with one Varial signature, runs it, proves it, and gets a stamp."))}</p>
      <div class="ev-link"><input readonly value="${esc(eventUrl(ev))}" aria-label="${t("Invite link")}" onclick="this.select()"><button type="button" class="btn dark" data-copy="${esc(eventUrl(ev))}">${shareLabel(t)}</button></div>
      <div class="row"><a class="btn wa" href="${esc(waLink(ev))}" target="_blank" rel="noopener">${t("Share on WhatsApp")}</a><a class="btn link" href="${esc(eventUrl(ev))}" target="_blank" rel="noopener">${t("Open the invite page ↗")}</a></div>
      <p class="hint">${t("Running it too? Open the invite page and join like everyone else.")}</p>`;
    $("evShare").hidden = false;
    await loadEvents(true);
    $("evShare").scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (e) { toast(t("Could not create the event: ") + e.message, "bad"); }
  finally { go.disabled = false; go.textContent = t("Create event"); }
}
function setupEventsReset() {
  evKm = 10; evStake = 5;
  $("evKm").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.km === "10"));
  $("evStake").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.usdc === "5"));
  $("evPoolBox").hidden = true;
  placePicker?.reset();
  $("evTime").value = "07:00"; $("evHours").value = "3";
  evSpanTouched = false; evDefaultSpan();
  evMedalTouched = false; $("evDoor").checked = true; drawEvMedal();
  const d = new Date(); d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7));
  $("evDate").value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  evSummary();
}
function evStatus(ev) {
  if (ev.role === "organizer") return ev.stamps ? [ev.stamps === 1 ? t("1 stamp") : t("{n} stamps", { n: ev.stamps }), "ok"] : now() > ev.ends ? [t("Event over"), "warn"] : [t("Organizer"), "run"];
  const a = ev.attendees.find((x) => x.runner === me);
  if (a?.payout) return a.payout.outcome === "missed" ? [t("Missed · stake split"), "bad"] : [t("+{n} USDC", { n: money2(a.payout.total) }), "ok"];
  if (a?.stamped) return [t("Stamp ✓"), "ok"];
  if (now() > ev.ends) return [t("Event over"), "warn"];
  return [a?.challengeId ? t("Joined") : t("Joined · not registered"), "run"];
}
function eventItem(ev) {
  const [label, cls] = evStatus(ev);
  const url = eventUrl(ev);
  return `<article class="ch ev-item is-${cls}">
    <div class="head"><div><div class="ev-kind label">${kindLabel(ev.kind)} · ${ev.role === "organizer" ? t("you organize") : t("you joined")}${ev.public ? "" : ` · ${t("private")}`}</div>
      <div class="ev-title">${esc(ev.name)}</div><div class="sub">${esc(when(meetOf(ev)))}${ev.place ? ` · ${esc(ev.place)}` : ""}</div><div class="sub ev-counts">${esc(countsLine(ev.starts, ev.ends))}</div></div><span class="tag ${cls}">${label}</span></div>
    <dl class="meta">
      <div><dt>${t("Distance")}</dt><dd>${km(ev.distance_m)} km</dd></div>
      <div><dt>${t("Going")}</dt><dd>${ev.count}</dd></div>
      <div><dt>${t("Stamps")}</dt><dd>${ev.stamps}${ev.role === "organizer" && ev.organizerStamp ? ` <span class="hint">${t("+ yours")}</span>` : ""}</dd></div>
      ${ev.pool ? `<div><dt>${t("Pool")}</dt><dd>${money(ev.pool.stake)} USDC × ${ev.pool.staked}</dd></div>` : ""}
    </dl>
    ${ev.pool ? evPoolNote(ev) : ""}
    <div class="links"><span>#${ev.id}</span><a href="${esc(url)}" target="_blank" rel="noopener">${t("Invite page ↗")}</a><button type="button" class="btn link" data-copy="${esc(url)}">${shareLabel(t)}</button><a href="${esc(waLink(ev))}" target="_blank" rel="noopener">WhatsApp ↗</a>${now() < ev.ends ? `<button type="button" class="btn link" data-ticket="${ev.id}">${t("Add to my wallet")}</button>` : ""}</div>
    ${ev.door && ev.role === "organizer" && now() <= ev.ends + 3600 ? `<button type="button" class="btn primary wide ev-doorbtn" data-door="${ev.id}">${t("Open check-in QR")}</button>` : ""}
  </article>`;
}
/** The pool line on an event in the list: its rule before, the result after settlement. */
function evPoolNote(ev) {
  const p = ev.pool, a = ev.attendees.find((x) => x.runner === me);
  if (a?.payout) return payoutNote(a.payout);
  if (p.settled) {
    if (!p.finishers) return `<div class="note">${t("Pool settled: nobody finished, so every stake went back to its runner.")}</div>`;
    if (!p.missed) return `<div class="note ok">${t("Pool settled: everyone finished, so everyone got their stake back.")}</div>`;
    return `<div class="note ok">${t("Pool settled: {f} finisher(s) got {each} USDC each ({back} back + {from} from the pool).", { f: p.finishers, each: money2(p.perFinisher.total), back: money2(p.perFinisher.back), from: money2(p.perFinisher.fromPool) })}</div>`;
  }
  if (p.settling) return `<div class="note">${t("Settling the pool on Stellar…")}</div>`;
  return `<p class="hint ev-poolline">${t("Pool: {n} USDC each · {k} joined · finishers split the stakes of those who don't finish.", { n: money(p.stake), k: p.staked })}</p>`;
}
async function loadEvents(render = true) {
  try { events = await api(`/api/events?address=${me}`); } catch { return events; }
  // past events fold away like finished challenges
  const upcoming = events.filter((ev) => now() <= ev.ends), past = events.filter((ev) => now() > ev.ends);
  if (render) $("evList").innerHTML = events.length
    ? upcoming.map(eventItem).join("") + (past.length ? `<details class="done-fold"${upcoming.length ? "" : " open"}><summary>${t("Finished ({n})", { n: past.length })}</summary><div class="list">${past.map(eventItem).join("")}</div></details>` : "")
    : `<p class="hint ev-empty">${t("No events yet. Create one and send the link to your club.")}</p>`;
  return events;
}

// ---------- brand bounties open now (GET /api/bounties), in the app's "Bounties de marcas" section ----------
async function loadBounties() {
  const box = $("bnList");
  if (!box) return;
  try {
    const list = (await api("/api/bounties")).filter((b) => b.status === "open" && now() < b.t_end);
    box.innerHTML = list.length ? list.map(bountyListCard).join("") : `<p class="hint">${t("No open bounties right now. Brands can post one in two minutes.")}</p>`;
  } catch { box.innerHTML = ""; }
}

// ---------- the phone: "Open on my phone" here, and a linked phone there (server/devices.mjs) ----------
/** An owner session (server/owner.mjs): one wallet signature of a challenge that is never sent, good for 30 minutes.
 *  Shared with the passport's owner tools (same sessionStorage key). A 401 (server restart) signs once more. */
let ownerSess = null;
async function ownerToken(fresh = false) {
  const key = `rop-owner-${me}`, ok = (s) => s?.address === me && s.expires * 1000 > Date.now() + 60_000;
  if (!fresh && ok(ownerSess)) return ownerSess.token;
  if (!fresh) try { const s = JSON.parse(sessionStorage.getItem(key) ?? "null"); if (ok(s)) { ownerSess = s; return s.token; } } catch { /* none */ }
  const { xdr } = await api(`/api/names/challenge?address=${me}`);
  ownerSess = await api("/api/owner/session", { address: me, xdr: await sign(xdr) });
  try { sessionStorage.setItem(key, JSON.stringify(ownerSess)); } catch { /* private mode */ }
  return ownerSess.token;
}
async function asOwner(fn) {
  try { return await fn(await ownerToken()); } catch (e) { if (e.status !== 401) throw e; return fn(await ownerToken(true)); }
}
/** The address the phone opens: this page's own, unless it is localhost (then the server's public URL). */
const phoneBase = () => (/^(localhost|127\.|\[::1\])/.test(location.hostname) && cfg?.publicUrl ? cfg.publicUrl : location.origin).replace(/\/$/, "");
function qrSvg(text) {
  const q = qr(text), n = q.size + 8;
  let d = "";
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.dark(x, y)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  return `<svg class="ph-qrsvg" viewBox="0 0 ${n} ${n}" role="img" aria-label="${esc(t("QR code with the link for your phone"))}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#111"/></svg>`;
}
/**
 * The organizer's check-in screen: a big QR that changes every 30 s (server/events.mjs door codes), the event's
 * collectible and how many have checked in. Runners scan it with the phone camera: the invite page checks them in.
 */
let doorTimer = null;
async function openDoor(id) {
  const ev = events.find((e) => e.id === id);
  if (!ev) return;
  let dlg = $("doorDlg");
  if (!dlg) {
    dlg = document.createElement("dialog"); dlg.id = "doorDlg"; dlg.className = "door-dlg";
    dlg.addEventListener("close", () => clearTimeout(doorTimer));
    dlg.addEventListener("click", (e) => { if (e.target.closest("[data-door-close]")) dlg.close(); });
    document.body.append(dlg);
  }
  clearTimeout(doorTimer);
  const head = `<button type="button" class="door-x" data-door-close aria-label="${esc(t("Close"))}">✕</button>
    <div class="door-kicker">${esc(kindLabel(ev.kind))} · ${t("Check-in")}</div><h2>${esc(ev.name)}</h2>`;
  dlg.innerHTML = `${head}<p class="hint">${t("One signature shows the event is yours (nothing is sent).")}</p><div class="skeleton" style="height:280px"></div>`;
  if (!dlg.open) dlg.showModal();
  const tick = async () => {
    try {
      const d = await asOwner((token) => api("/api/events/door", { id, organizer: me, token }));
      const url = `${phoneBase()}/e/${id}?${ev.public ? "" : `code=${encodeURIComponent(d.code)}&`}door=${d.door}`;
      const left = Math.max(1, d.next - Math.floor(Date.now() / 1000));
      dlg.innerHTML = `${head}
        <div class="door-qr">${qrSvg(url)}</div>
        <div class="door-bar"><i style="animation-duration:${left}s"></i></div>
        <p class="door-tip">${d.open ? t("Runners scan this with their phone camera. It changes every 30 seconds, so a photo of it is no good later.") : t("The check-in opens 2 hours before the meeting time.")}</p>
        <div class="door-foot"><div class="door-medal">${medalSvg({ medal: medalFor(ev), name: ev.name, bottom: medalFoot({ date: meetOf(ev), distance_m: ev.distance_m, locale }) })}</div>
          <div><b class="door-n">${d.checked}</b><span>${t("checked in")}</span></div></div>`;
      doorTimer = setTimeout(tick, left * 1000 + 300);
    } catch (e) {
      dlg.innerHTML = `${head}<div class="errbox">${esc(e.message)}</div>`;
    }
  };
  tick();
}
let phoneTimer = null;
async function openPhone() {
  const dlg = $("phoneDlg"), body = $("phBody");
  clearInterval(phoneTimer);
  body.innerHTML = `<p class="hint">${wl(t("One signature in Varial shows that this account is yours (no transaction is sent). Then scan the code with your phone."))}</p><div class="skeleton" style="height:220px"></div>`;
  if (!dlg.open) dlg.showModal();
  try {
    const pair = await asOwner((token) => api("/api/devices/pair", { token, address: me }));
    const link = `${phoneBase()}/#pair=${pair.code}`, code = pair.code.replace(/(.{4})(?=.)/g, "$1-");
    body.innerHTML = `<div class="ph-grid">
        <div class="ph-qr">${qrSvg(link)}</div>
        <div class="ph-how">
          <p><b>${t("Scan it with your phone's camera and open the link.")}</b> ${t("That phone stays linked to this account for {d} days; you can unlink it here any time.", { d: Math.round(pair.ttl / 86400) })}</p>
          <p class="hint">${t("Installed app on the phone? Open it, tap “Link this phone with a code” and type:")} <code class="ph-code">${code}</code></p>
          <p class="hint" id="phLeft"></p>
        </div>
      </div>
      <div class="ph-can">
        <div><b>${t("On the phone")}</b><ul><li>${t("your challenges, progress, passport and agenda")}</li><li>${t("connect Strava there and prove your runs")}</li></ul></div>
        <div><b>${t("Stays on this computer")}</b><ul><li>${t("stakes, bets, sponsoring, new challenges and joining events")}</li><li>${t("Those are signed here (Varial) or with a passkey.")}</li></ul></div>
      </div>
      <p class="hint">${t("Want to sign on the phone too? Sign in there with a passkey (Face ID / fingerprint): it is a separate account with its own balance.")}</p>
      <div id="phList"></div>`;
    const tick = () => {
      const s = pair.expires - now();
      if (!$("phLeft")) return clearInterval(phoneTimer);
      if (s <= 0) { clearInterval(phoneTimer); $("phLeft").innerHTML = `${t("This code expired.")} <button class="btn link" id="phNew">${t("Make a new one")}</button>`; $("phNew").onclick = openPhone; return; }
      $("phLeft").textContent = t("The link works once, for {m} more minutes.", { m: Math.ceil(s / 60) });
    };
    tick(); phoneTimer = setInterval(tick, 15_000);
    listPhones();
  } catch (e) {
    body.innerHTML = `<div class="errbox">${esc(explain(e))}</div><div class="row end"><button class="btn primary" id="phRetry">${t("Try again")}</button></div>`;
    $("phRetry").onclick = openPhone;
  }
}
async function listPhones() {
  const box = $("phList");
  if (!box) return;
  try {
    const { devices } = await asOwner((token) => api("/api/devices/list", { token, address: me }));
    box.innerHTML = devices.length ? `<div class="ph-devs"><b>${t("Linked phones")}</b>${devices.map((d) => `<div class="ph-dev"><span>${esc(d.label)} · ${t("linked {date}", { date: day(d.created) })} · ${t("until {date}", { date: day(d.expires) })}</span><button class="btn link" data-unlink="${esc(d.id)}">${t("Unlink")}</button></div>`).join("")}${devices.length > 1 ? `<button class="btn sm ghost" data-unlink="all">${t("Unlink all")}</button>` : ""}</div>` : "";
    box.onclick = async (e) => {
      const b = e.target.closest("button[data-unlink]");
      if (!b) return;
      b.disabled = true;
      try {
        await asOwner((token) => api("/api/devices/revoke", { token, address: me, ...(b.dataset.unlink === "all" ? {} : { id: b.dataset.unlink }) }));
        toast(t("Unlinked. That phone no longer opens your account."), "ok", 4000);
        listPhones();
      } catch (err) { toast(err.message, "bad"); b.disabled = false; }
    };
  } catch { box.innerHTML = ""; }
}
/** The box in the account card: "Open on my phone" on a computer, "Linked phone until …" on a linked phone. */
function renderPhoneBox() {
  const box = $("phoneBox");
  if (!box) return;
  box.hidden = false;
  if (W.kind === "device") {
    const d = W.device();
    box.innerHTML = `<span class="dot"></span><span>${t("Phone linked until {date}: you see everything and prove runs here. Stakes, bets and new challenges are signed on your computer (Varial) or with a passkey.", { date: day(d?.expires ?? now()) })}</span>`;
  } else {
    box.innerHTML = `<span>${t("See it and prove runs from your phone, without a wallet there.")}</span><button type="button" class="btn sm dark" id="phOpen">${t("Open on my phone")}</button>`;
    $("phOpen").onclick = openPhone;
  }
}
const deviceLabel = () => {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android" : /Mac OS/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Phone";
  const br = /EdgA?\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "";
  return `${os}${br ? ` · ${br}` : ""}${installed() ? " · app" : ""}`;
};
/** Link this browser to a runner with a one-time code (from the QR link or typed in the installed app). */
async function claimPhone(code) {
  try {
    const d = await api("/api/devices/claim", { code, label: deviceLabel() });
    me = W.useDevice(d);
    // a code made on the server (server/link-phone.mjs) also brings a 30-day key to his training lab
    if (d.lab) try { localStorage.setItem(`rop-lab-${me}`, JSON.stringify({ key: d.lab, expires: Date.now() + 29 * 86400_000 })); } catch { /* private mode */ }
    toast(t("This phone is linked to {addr}. You can see your challenges and prove your runs here.", { addr: short(me) }), "ok", 8000);
    await enter();
    return true;
  } catch (e) { toast(t("Could not link this phone: ") + t(e.message), "bad", 0); return false; }
}
/** #pair=<code> in the address (the QR link): claim it once, and take it out of the address bar and the history. */
function pairInLink() {
  const m = /(?:^|[#&?])pair=([A-Za-z0-9-]{12,20})/.exec(location.hash) ?? /(?:^|[?&])pair=([A-Za-z0-9-]{12,20})/.exec(location.search);
  if (!m) return null;
  try { history.replaceState(null, "", location.pathname); } catch { /* fine */ }
  return m[1];
}
/** A linked phone checks its token at start: unlinked from the computer (or expired) → back to the landing. */
async function phoneStillLinked() {
  try { await api("/api/devices/me"); return true; }
  catch (e) {
    if (e.status !== 401 && e.status !== 403) return true; // offline or restarting: keep going
    W.signOut();
    toast(t("This phone was unlinked from your account. Open a new link from your computer to link it again."), "bad", 0);
    return false;
  }
}

// ---------- boot ----------
/** /api/config, retried with backoff while the server is (re)starting. The buttons work from the first paint: a click
 * before the config arrives asks for it once more and says so instead of doing nothing. */
let cfgWait = null, cfgTry = 0, cfgReady = null, cfgResolve = null;
function loadConfig() {
  return (cfgWait ??= new Promise((resolve) => {
    cfgResolve = resolve;
    const attempt = async () => {
      if (cfg) return resolve(cfg);
      cfgTry++;
      try {
        cfg = await api("/api/config");
        $("srvBanner").hidden = true;
        resolve(cfg);
      } catch {
        const wait = Math.min(15, 2 ** Math.min(cfgTry - 1, 4));
        serverDown(wait);
        setTimeout(attempt, wait * 1000);
      }
    };
    attempt();
  }));
}
function serverDown(wait) {
  const b = $("srvBanner");
  b.hidden = false;
  b.innerHTML = `<span class="spin"></span><p>${t("The Proof of Run server is restarting or unreachable. Retrying in {s} s…", { s: wait })}</p><button type="button" class="btn sm dark" id="srvRetry">${t("Retry now")}</button>`;
  $("srvRetry").onclick = () => { b.querySelector("p").textContent = t("Connecting…"); retryConfig(); };
}
/** One immediate try (on a click), on top of the backoff loop. */
async function retryConfig() {
  if (cfg) return cfg;
  try { cfg = await api("/api/config"); $("srvBanner").hidden = true; cfgResolve?.(cfg); return cfg; } catch { return null; }
}
/** Wait for the config at a click: ready → go on; not yet → one more try, else a clear message. */
async function needConfig() {
  if (cfg) { await cfgReady; return true; }
  if (await retryConfig()) { await cfgReady; return true; }
  toast(t("The server is not answering yet, so this button cannot work right now. It retries by itself: try again in a few seconds."), "bad", 8000);
  return false;
}
async function boot() {
  translatePage();
  registerSW();
  splash();
  heroActions({ newChallenge: () => showCreate(true) });
  setupInstall($("installBtn"), toast, t); getApp(); runDemo(); rememberInvite();
  $("langBtn")?.addEventListener("click", () => setLang(lang === "es" ? "en" : "es"));
  if ($("langBtn")) $("langBtn").textContent = lang === "es" ? "EN" : "ES";
  loadBoard();
  // every button is wired right away, before /api/config answers (it may be restarting)
  document.querySelectorAll("[data-connect]").forEach((b) => b.addEventListener("click", () => connect(b.dataset.connect)));
  $("connect").addEventListener("click", () => connect());
  $("pkCreate").addEventListener("click", () => connectWith("passkey", "create"));
  $("pkSignin").addEventListener("click", () => connectWith("passkey", "signin"));
  $("pkX").addEventListener("click", () => $("pkDialog").close());
  $("signOut").addEventListener("click", (e) => { e.stopPropagation(); signOutHere(); });
  walletButtons();
  $("who").addEventListener("click", () => { $("app").scrollIntoView({ behavior: "smooth" }); });
  $("addr").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(me); toast(t("Address copied."), "ok", 2000); } catch { toast(me, "", 8000); }
  });
  $("faucet").addEventListener("click", faucet);
  $("refresh").addEventListener("click", () => { refresh(); balance(); if (homeOn) renderHome(true); });
  // the app nav: jump to a section, open the coach or the address book
  $("appNav").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-nav]");
    if (!b) return;
    const to = b.dataset.nav;
    if (to === "coach") return openCoach();
    if (to === "contacts") return openContacts();
    $(to)?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  document.querySelectorAll("[data-open-coach]").forEach((b) => b.addEventListener("click", openCoach));
  setupCoach({ cfg: () => cfg, api, stravaFetch, stravaGet, useGoal: useCoachGoal, formGoal: formGoalForCoach, me: () => me, asOwner });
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
    if (e.target.closest("button[data-share]")) return copyClick(e);
    const ics = e.target.closest("button[data-ics]");
    if (ics) return downloadIcs(rows.find((c) => c.id === Number(ics.dataset.ics)));
    const rp = e.target.closest("button[data-repeat]");
    if (rp) return repeatChallenge(rows.find((c) => c.id === Number(rp.dataset.repeat)));
    const r = e.target.closest("button[data-resolve]");
    if (r) return resolve(Number(r.dataset.resolve), r);
    const m = e.target.closest("button[data-menu]");
    if (m) sampleMenu(m);
    const st = e.target.closest("button[data-strava]");
    if (st) stravaPicker(Number(st.dataset.strava));
  });
  $("sClose").addEventListener("click", () => $("strava").close());
  $("inbox").addEventListener("click", (e) => { const b = e.target.closest("button[data-goto]"); if (b) gotoCard(Number(b.dataset.goto)); });
  setupEvents();
  // "Mi agenda": calendar files, and "Agregar a mi wallet" (a ticket asset, ticket-app.js) on challenges and events
  const ticket = (kind, id, btn) => addTicket({ kind, id, me, api, sign, toast, btn });
  setupAgenda({ toast, onTicket: ticket });
  $("list").addEventListener("click", (e) => { const b = e.target.closest("button[data-ticket]"); if (b) ticket("c", Number(b.dataset.ticket), b); });
  $("evList").addEventListener("click", (e) => { const b = e.target.closest("button[data-ticket]"); if (b) ticket("e", Number(b.dataset.ticket), b); });
  stravaLinks((p) => {
    if (p.error) return toast(p.error, "bad");
    stravaSet({ ...p, seen: true }); renderStrava(); if (me) renderHome(true);
    toast(t("Strava connected{name}.", { name: p.athlete?.name ? (lang === "es" ? ` como ${p.athlete.name}` : ` as ${p.athlete.name}`) : "" }), "ok");
    let after = null;
    try { after = sessionStorage.getItem("rop-after-strava"); sessionStorage.removeItem("rop-after-strava"); } catch { /* fine */ }
    if (after && me && rows.some((r) => r.id === Number(after))) stravaPicker(Number(after));
  });
  const back = stravaGet();
  if (back?.error) { toast(back.error, "bad"); stravaSet(null); }
  else if (back?.access_token && !back.seen) { stravaSet({ ...back, seen: true }); toast(t("Strava connected{name}.", { name: back.athlete?.name ? (lang === "es" ? ` como ${back.athlete.name}` : ` as ${back.athlete.name}`) : "" }), "ok"); }
  // keep "Met · releasing" cards moving while the page is open
  setInterval(() => { if (me && rows.some((c) => c.met && !c.flags?.released && !c.event?.stamped)) { refresh(); balance(); } }, 20_000);
  // the parts that need the server's config wait for it (retried with backoff), then the session is restored
  cfgReady = loadConfig().then(() => { setupForm(); evDefaultSpan(); evSummary(); });
  // the phone: the QR link's one-time code, the code typed in the installed app, and the dialog on the computer
  $("phX").addEventListener("click", () => { clearInterval(phoneTimer); $("phoneDlg").close(); });
  $("pairCode")?.addEventListener("click", () => {
    const c = prompt(t("The 12-letter code shown on your computer under “Open on my phone”:"));
    if (c?.trim()) claimPhone(c.trim());
  });
  const pair = pairInLink();
  await cfgReady;
  if (pair && (await claimPhone(pair))) return;
  // already signed in here (Varial allowed this site, a remembered passkey, or a linked phone)
  if (!me && (me = await W.restore())) {
    if (W.kind === "device" && !(await phoneStillLinked())) { me = null; return; }
    await enter();
  }
}
/** "Switch wallet / Sign out": forgets this browser's wallet choice (Varial or passkey), so the next load starts as a
 * visitor without a wallet. Varial is not restored again until someone connects it here. */
async function signOutHere() {
  const was = W.kind;
  if (was === "device") await api("/api/devices/unlink", {}).catch(() => null); // the token stops working on the server too
  W.signOut();
  toast(was === "device" ? t("This phone is unlinked. Link it again any time from your computer.") : was === "passkey"
    ? t("Signed out. The passkey stays on this device: sign in with it again any time.")
    : was === "walletconnect" ? t("Signed out. Connect your wallet again any time.")
    : t("Varial is disconnected in this browser. Connect it again any time, or try the passkey wallet as someone without a wallet."), "ok");
  setTimeout(() => location.reload(), 1400);
}
boot();
