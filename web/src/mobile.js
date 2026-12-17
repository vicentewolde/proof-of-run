// The phone layout of the app (≤ 700 px, see mobile.css): a launch screen with the logo when opened from the home
// screen, a bottom tab bar (Home, Challenges, Passport, Activity, More) that shows one part of the app at a time, and
// on Home a hero card with the challenge you are on now: a progress ring, the stake and the days left, and one button
// to prove a run. On a computer none of this shows and the page stays one long scroll.
import { t } from "./i18n.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const MARK = '<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="#39ff14"/><path d="M9 22l5-12 4 7 2-3 3 8" stroke="#050810" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const TABS = [
  { id: "home", label: "Home", icon: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>' },
  { id: "challenges", label: "Challenges", icon: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/>' },
  { id: "club", label: "Club", icon: '<circle cx="8.5" cy="8" r="3"/><circle cx="16.5" cy="9" r="2.4"/><path d="M3 19c.6-3.6 2.8-5.4 5.5-5.4s4.9 1.8 5.5 5.4M14.2 13.9c2.6-.4 5.6.6 6.3 4.6"/>' },
  { id: "passport", label: "Passport", icon: '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="11" r="3.2"/><path d="M9 17h6"/>' },
  { id: "more", label: "More", icon: '<circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/>' },
];

/** Once the app (signed in) shows: the tab bar, the hero's place, and the tab that opens a hidden part when it shows. */
export function setupMobile() {
  if ($("tabbar")) return;
  const bar = document.createElement("nav");
  bar.id = "tabbar";
  bar.className = "tabbar";
  bar.setAttribute("aria-label", t("Sections"));
  bar.innerHTML = TABS.map((x) => `<button type="button" data-tab="${x.id}"><svg viewBox="0 0 24 24" aria-hidden="true">${x.icon}</svg><span>${esc(t(x.label))}</span></button>`).join("");
  $("app").before(bar); // on a computer it sits on top of the app (sticky); on a phone it is fixed at the bottom
  bar.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tab]");
    if (b) show(b.dataset.tab);
  });
  const hero = document.createElement("section");
  hero.id = "hero";
  hero.className = "hero-ch";
  hero.innerHTML = '<div class="hc hc-wait"><div class="skeleton"></div></div>'; // until the challenges load
  ($("nextStrip") ?? document.querySelector("#app .account"))?.before(hero);
  // the coach and the new-challenge form open from buttons anywhere: show the tab they live in
  for (const id of ["create", "coachSec"]) {
    const el = $(id);
    if (el) new MutationObserver(() => { if (!el.hidden) show("challenges", false); }).observe(el, { attributes: true, attributeFilter: ["hidden"] });
  }
  let initial = "home";
  try { const s = sessionStorage.getItem("rop-tab"); if (TABS.some((x) => x.id === s)) initial = s; } catch { /* fine */ }
  show(initial, false);
}

/** Shows one tab (phone only; on a computer the attribute changes nothing). */
export function show(tab, top = true) {
  document.body.dataset.tab = tab;
  document.querySelectorAll("#tabbar button").forEach((b) => b.setAttribute("aria-current", b.dataset.tab === tab ? "page" : "false"));
  try { sessionStorage.setItem("rop-tab", tab); } catch { /* fine */ }
  if (top && matchMedia("(max-width: 700px)").matches) window.scrollTo({ top: 0 });
}

/** A ring with `pct` of it lit. */
const ring = (pct) => {
  const r = 52, c = 2 * Math.PI * r, f = Math.max(0, Math.min(100, pct)) / 100;
  return `<svg class="ring" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="${r}" class="ring-track"/><circle cx="60" cy="60" r="${r}" class="ring-fill" style="stroke-dasharray:${(c * f).toFixed(1)} ${c.toFixed(1)}"/></svg>`;
};

/** When this phone first saw each challenge as met (the chain has no "met at"): a goal met leads Home for 12 hours. */
const MET = "rop-met-seen";
export function metSeen(ids, nowS) {
  let m = null;
  try { m = JSON.parse(localStorage.getItem(MET) ?? "null"); } catch { /* fine */ }
  const first = !m; // the first time on this phone: the goals already met are old news
  m ??= {};
  if (first && !ids.length) return m; // nothing loaded yet
  let changed = first;
  for (const id of ids) if (!m[id]) { m[id] = first ? 1 : nowS; changed = true; }
  if (changed) try { localStorage.setItem(MET, JSON.stringify(m)); } catch { /* fine */ }
  return m;
}
/** A goal this phone first saw met less than 12 hours ago (it leads Home and the Challenges list). */
export const recentlyMet = (c, nowS, seen) => !!c.met && !!seen[c.id] && nowS - seen[c.id] < 12 * 3600;

/**
 * The hero on Home: every challenge of yours that is live, one card each, swiped sideways (dots below, arrows on a
 * computer). Order: a goal met in the last 12 hours, then the running ones ending soonest, then the ones about to start.
 * With none live, the last goal met. `h` = { me, km, money, now, left, when, title }.
 */
export function drawHero(rows, h) {
  const box = $("hero");
  if (!box) return;
  const mine = rows.filter((c) => c.runner === h.me && !c.error && c.destination?.kind !== "duel");
  const now = h.now();
  const live = (c) => !c.flags?.disputed && !c.flags?.resolved && now <= c.t_end;
  const done = mine.filter((c) => c.met).sort((a, b) => b.t_end - a.t_end);
  const seen = metSeen(done.map((c) => c.id), now);
  const fresh = done.filter((c) => recentlyMet(c, now, seen));
  const open = mine.filter((c) => !c.met && live(c) && now >= c.t_start).sort((a, b) => a.t_end - b.t_end);
  const soon = mine.filter((c) => !c.met && live(c) && now < c.t_start).sort((a, b) => a.t_start - b.t_start);
  let cards = [...fresh, ...open, ...soon];
  if (!cards.length && done[0]) cards = [done[0]];
  if (!cards.length && h.usdc != null && h.usdc < 20) {
    // a new account with no test USDC yet (a wallet brought from elsewhere): get it first, one tap
    box.hidden = false;
    box.innerHTML = `<div class="hc-empty"><div class="hc-kicker">${t("Step 1 of 2")}</div><h2>${t("Get free test USDC")}</h2><p>${t("Run or Pay runs on Stellar testnet: the money is for practice. One approval and you have 100+ USDC to stake.")}</p><button type="button" class="btn primary wide" data-hero-faucet="1">${t("Get test USDC")}</button></div>`;
    return;
  }
  if (!cards.length) {
    box.hidden = false;
    box.innerHTML = `<div class="hc-empty"><div class="hc-kicker">${t("Your goal")}</div><h2>${t("Put money on your next run")}</h2><p>${t("Pick a distance and a date, stake a few USDC. Hit it and the money comes back.")}</p><button type="button" class="btn primary wide" data-hero-new="1">${t("Create a challenge")}</button></div>`;
    return;
  }
  const keep = box.querySelector(".hc-track")?.dataset.at; // stay on the card you swiped to when the list redraws
  const n = cards.length;
  box.hidden = false;
  box.innerHTML = `<div class="hc-car${n > 1 ? " many" : ""}">
      <div class="hc-track">${cards.map((c, i) => heroCard(c, h, now, i, n)).join("")}</div>
      ${n > 1 ? `<button type="button" class="hc-arrow prev" aria-label="${esc(t("Previous"))}">‹</button><button type="button" class="hc-arrow next" aria-label="${esc(t("Next"))}">›</button>
      <div class="hc-dots" role="tablist">${cards.map((c, i) => `<button type="button" role="tab" aria-label="${esc(h.title(c))}" data-dot="${i}"></button>`).join("")}</div>` : ""}
    </div>`;
  const track = box.querySelector(".hc-track"), dots = [...box.querySelectorAll("[data-dot]")];
  const go = (i, smooth = true) => { i = Math.max(0, Math.min(n - 1, i)); track.scrollTo({ left: i * track.clientWidth, behavior: smooth ? "smooth" : "auto" }); };
  const mark = () => {
    const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    track.dataset.at = String(cards[i]?.id ?? "");
    dots.forEach((d, j) => d.setAttribute("aria-selected", String(i === j)));
    box.querySelector(".hc-arrow.prev")?.toggleAttribute("disabled", i === 0);
    box.querySelector(".hc-arrow.next")?.toggleAttribute("disabled", i === n - 1);
  };
  track.addEventListener("scroll", () => requestAnimationFrame(mark), { passive: true });
  dots.forEach((d, j) => d.addEventListener("click", () => go(j)));
  box.querySelector(".hc-arrow.prev")?.addEventListener("click", () => go(Math.round(track.scrollLeft / track.clientWidth) - 1));
  box.querySelector(".hc-arrow.next")?.addEventListener("click", () => go(Math.round(track.scrollLeft / track.clientWidth) + 1));
  const at = cards.findIndex((c) => String(c.id) === keep);
  requestAnimationFrame(() => { if (at > 0) go(at, false); mark(); });
}

function heroCard(c, h, now, i, n) {
  const pct = Math.min(100, (100 * c.proven_m) / c.goal_m);
  const state = c.met ? "met" : now < c.t_start ? "soon" : "open";
  const kind = c.bounty ? t("Brand challenge") : c.event ? t("Race") : t("Your challenge");
  const kicker = state === "met" ? t("Goal met") : state === "soon" ? t("Starts soon") : kind;
  const when = state === "open" ? h.left(c.t_end) : state === "soon" ? t("starts {when}", { when: h.when(c.t_start) }) : c.amount != null ? t("Stake returned") : t("Done");
  const title = c.bounty?.name || c.event?.name || h.title(c);
  const money = c.amount != null ? `<div><dt>${t("At stake")}</dt><dd>${h.money(c.amount)} <small>USDC</small></dd></div>`
    : c.bounty?.reward ? `<div><dt>${t("Reward")}</dt><dd>${h.money(c.bounty.reward)} <small>USDC</small></dd></div>` : "";
  const sub = title !== h.title(c) ? `<div class="hc-sub">${esc(h.title(c))}</div>` : "";
  return `<article class="hc is-${state}" aria-roledescription="slide" aria-label="${i + 1} / ${n}">
      <div class="hc-kicker">${kicker}${n > 1 ? `<span class="hc-count">${i + 1}/${n}</span>` : ""}</div>
      <div class="hc-title">${esc(title)}</div>${sub}
      <div class="hc-ring">${ring(pct)}<div class="hc-ring-in"><b>${h.km(c.proven_m)}</b><span>${t("of {g} km", { g: h.km(c.goal_m) })}</span></div></div>
      <dl class="hc-facts${money ? "" : " one"}">
        ${money}
        <div><dt>${state === "open" ? t("Time left") : t("Status")}</dt><dd class="hc-when">${esc(when)}</dd></div>
      </dl>
      ${state === "open" ? `<button type="button" class="btn primary wide" data-hero-prove="${c.id}">${t("Prove a run")}</button>` : state === "met" ? `<button type="button" class="btn dark wide" data-hero-new="1">${t("New challenge")}</button>` : ""}
    </article>`;
}

/** The hero's buttons, acting through the challenge cards (the same code as on a computer). */
export function heroActions({ newChallenge }) {
  document.addEventListener("click", (e) => {
    const go = e.target.closest("[data-tab-go]");
    if (go) return show(go.dataset.tabGo);
    if (e.target.closest("[data-hero-new]")) { show("challenges"); return newChallenge(); }
    if (e.target.closest("[data-hero-faucet]")) return $("faucet")?.click();
    const p = e.target.closest("[data-hero-prove]");
    if (!p) return;
    const card = document.querySelector(`[data-card="${p.dataset.heroProve}"]`);
    const strava = card?.querySelector("[data-strava]");
    if (strava) return strava.click();
    show("challenges");
    card?.scrollIntoView({ block: "start" });
  });
}

/** The launch screen: the logo for a moment when the app opens from the home screen (or with ?splash). */
export function splash() {
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const asked = new URLSearchParams(location.search).has("splash");
  let seen = false;
  try { seen = sessionStorage.getItem("rop-splash") === "1"; sessionStorage.setItem("rop-splash", "1"); } catch { /* fine */ }
  let el = $("splash"); // drawn by the inline script in index.html, before the page
  if (!el && !asked && (!standalone || seen)) return;
  if (!el) {
    el = document.createElement("div");
    el.className = "splash";
    el.innerHTML = `<div class="splash-mark">${MARK}</div><div class="splash-word">Run or Pay</div><div class="splash-tag"></div>`;
    document.body.appendChild(el);
  }
  el.querySelector(".splash-tag").textContent = t("Run it, or pay it.");
  // the name comes in once its font is here (in the fallback font it is wider and the first frame looked cut)
  const fonts = document.fonts?.ready ?? Promise.resolve();
  Promise.race([fonts, new Promise((r) => setTimeout(r, 900))]).then(() => {
    el.classList.add("ready");
    setTimeout(() => el.classList.add("out"), 1400);
    setTimeout(() => el.remove(), 2000);
  });
}

/** "Get the app" on the landing: shows when the header's install button would (not installed yet), and presses it. */
export function getApp() {
  const btn = $("installBtn"), cta = $("getApp");
  if (!btn || !cta) return;
  const sync = () => { cta.hidden = btn.hidden; };
  sync();
  new MutationObserver(sync).observe(btn, { attributes: true, attributeFilter: ["hidden"] });
  cta.addEventListener("click", () => btn.click());
}

/**
 * The landing's moving picture on a phone: a run drawn on a map (the route, the runner's dot, the km counting up to the
 * goal), then "Goal met · proof verified · 10 USDC back" stamps in, and it starts again. The whole idea in 5 seconds.
 * Still (the finished run) when the phone asks for reduced motion.
 */
export function runDemo() {
  const box = $("runDemo"), route = $("rdRoute"), dot = $("rdDot"), kmEl = $("rdKm"), lane = $("rdLane");
  if (!box || !route) return;
  const len = route.getTotalLength(), GOAL = 10, RUN = 3600, HOLD = 2600;
  const at = (f) => {
    const p = route.getPointAtLength(len * f);
    dot.setAttribute("transform", `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`);
    route.style.strokeDashoffset = String(100 - 100 * f);
    kmEl.textContent = (GOAL * f).toFixed(1);
    lane.style.width = `${(100 * f).toFixed(1)}%`;
  };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { at(1); box.classList.add("done"); return; }
  let t0 = null;
  const ease = (x) => 1 - Math.pow(1 - x, 2.2);
  const frame = (now) => {
    if ($("landing")?.hidden) return; // signed in: stop
    t0 ??= now;
    const e = now - t0;
    if (e < RUN) { box.classList.remove("done"); at(ease(e / RUN)); }
    else if (e < RUN + HOLD) { at(1); box.classList.add("done"); }
    else t0 = now;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
