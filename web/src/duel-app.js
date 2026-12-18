// Duels in the app: the "Duel a friend" mode of the New challenge form, the three-signature creation with its invite
// link, and the duel challenge cards ("Duel vs GD2M…"). main.js calls these through a few small hooks; the invite page
// itself is duel.js. Strings go through t() (i18n.js DYN).
import "./duel.css";
import { t, locale } from "./i18n.js";
import { shareLabel, shareLink } from "./pwa.js";
import { openTx, send } from "./registry.js";
import { relabel } from "./wallet.js";
import { lookupName, nameOf } from "./contacts.js";

const $ = (id) => document.getElementById(id);
const EXPERT = "https://stellar.expert/explorer/testnet";
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const km = (m) => (m / 1000).toLocaleString(locale, { maximumFractionDigits: 1 });
const money = (n) => Number(n).toLocaleString(locale, { maximumFractionDigits: 2 });
const day = (s) => new Date(s * 1000).toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" });
const tag4 = (a) => (a ? `${a.slice(0, 4)}…` : "");
const now = () => Date.now() / 1000;

let byChallenge = new Map(); // challengeId -> duel (from /api/duels?address=)

export const duelMode = () => document.querySelector("input[name=mode]:checked")?.value === "duel";
export const duelUrl = (d) => `${location.origin}/d/${d.id}${d.code ? `?code=${encodeURIComponent(d.code)}` : ""}`;
const inviteText = (d) => t("I challenge you: {km} km by {date}, {s} USDC each. Whoever misses pays the other.", { km: km(d.goal_m), date: day(d.t_end), s: money(d.stake) });
const waLink = (d) => `https://wa.me/?text=${encodeURIComponent(`${inviteText(d)} ${duelUrl(d)}`)}`;

/** The Solo / Duel a friend switch: in duel mode the stake can only go to the rival (or the cause if both miss). */
export function setupDuelForm(onChange) {
  const sync = () => {
    const duel = duelMode();
    $("destSeg").hidden = duel;
    $("pool").hidden = duel || document.querySelector("input[name=dest]:checked").value !== "pool";
    $("cause").hidden = !duel && document.querySelector("input[name=dest]:checked").value === "pool";
    $("witness").closest("label").hidden = duel;
    $("duelHint").hidden = !duel;
    $("destLabel").textContent = duel ? t("If you both miss, both stakes go to") : t("If you miss it, the stake goes to");
    onChange();
  };
  document.querySelectorAll("input[name=mode]").forEach((r) => r.addEventListener("change", sync));
  document.querySelectorAll("input[name=dest]").forEach((r) => r.addEventListener("change", () => duelMode() && sync()));
}

/** The summary line and button text in duel mode. */
export function duelSummary({ amount, terms, valid, causeName }) {
  return {
    html: valid
      ? t("You and a friend each stake <b>{amount} USDC</b> to run <b>{km} km</b> by <b>{date}</b>. Whoever misses pays the other; if you both miss, both stakes go to <b>{dest}</b>.", { amount: money(amount), km: km(terms.goal_m), date: day(terms.t_end), dest: esc(causeName) })
      : t("Pick a deadline in the future."),
    go: amount ? t("Stake {n} USDC and get the invite link", { n: money(amount) }) : t("Stake and start"),
  };
}

/** Creates the duel: A's escrow, A's stake, A's registry challenge (the same three signatures), then the invite link. */
export async function createDuel({ me, api, sign, terms, amount, cause, usdc, toast, explain, done }) {
  if (!(amount > 0) || !Number.isInteger(amount)) return toast(t("Choose a whole number of USDC."), "bad");
  if (usdc == null || usdc < amount) return toast(t("You need {n} USDC on testnet. Use \"Get test USDC\" first.", { n: amount }), "bad");
  if (!(terms.t_end > now() + 300)) return toast(t("Pick a deadline in the future."), "bad");
  const step = (name, state) => { const li = $("fSteps").querySelector(`[data-s=${name}]`); if (li) li.className = state; };
  $("fTitle").textContent = t("Duel: {km} km by {date}", { km: km(terms.goal_m), date: day(terms.t_end) });
  $("fSub").textContent = relabel(t("Approve each step in Varial. Your {n} USDC goes into a Trustless Work escrow, not to Proof of Run.", { n: money(amount) }));
  $("fSteps").querySelectorAll("li").forEach((li) => (li.className = ""));
  $("fDone").hidden = true; $("fClose").hidden = true;
  $("flow").showModal();
  let cur = "escrow";
  try {
    step("escrow", "now");
    let tz; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* fine */ }
    const dep = await api("/api/duels", { creator: me, goal_m: terms.goal_m, t_end: terms.t_end, vmax10: terms.vmax10, stake: amount, cause, tz });
    const created = await api("/api/tw/send", { signedXdr: await sign(dep.unsignedTransaction) });
    if (!created.contractId) throw new Error("Trustless Work did not return the escrow address");
    step("escrow", "done"); cur = "fund"; step("fund", "now");
    const fund = await api("/api/duels/fund", { id: dep.id, runner: me, contractId: created.contractId });
    await api("/api/tw/send", { signedXdr: await sign(fund.unsignedTransaction) });
    step("fund", "done"); cur = "open"; step("open", "now");
    const tx = await openTx(me, dep.terms, created.contractId);
    const { value: challengeId } = await send(await sign(tx.toXDR()));
    const d = await api("/api/duels/confirm", { id: dep.id, runner: me, challengeId });
    step("open", "done");
    $("fDone").innerHTML = `<div class="win du-made"><span class="num acc">${t("Now send it.")}</span>
      <p>${t("Your side of the duel is live (challenge #{id}). Send the invite: your friend accepts with Varial and stakes the same.", { id: challengeId })}</p>
      <div class="ev-link"><input readonly value="${esc(duelUrl(d))}" aria-label="${esc(t("Invite link"))}" onclick="this.select()"><button type="button" class="btn dark" data-copy="${esc(duelUrl(d))}">${shareLabel(t)}</button></div>
      <div class="row"><a class="btn wa" href="${esc(waLink(d))}" target="_blank" rel="noopener">${t("Share on WhatsApp")}</a><a class="btn link" href="${esc(duelUrl(d))}" target="_blank" rel="noopener">${t("Open the duel page ↗")}</a></div></div>`;
    $("fDone").hidden = false;
    $("fDone").onclick = async (e) => {
      const b = e.target.closest("button[data-copy]");
      if (!b) return;
      try { if ((await shareLink(b.dataset.copy)) === "copied") b.textContent = t("Link copied!"); } catch { toast(b.dataset.copy, "", 10000); }
    };
    await done();
  } catch (e) {
    step(cur, "fail");
    $("fDone").innerHTML = `<div class="errbox">${esc(explain(e))}</div>`;
    $("fDone").hidden = false;
  } finally { $("fClose").hidden = false; }
}

/** The duels this runner is in, keyed by their challenge ids (one request per refresh). */
export async function loadDuels(me, api) {
  try {
    const list = await api(`/api/duels?address=${me}`);
    byChallenge = new Map(list.flatMap((d) => d.sides.map((s) => [s.challengeId, d])));
    // rivals by name (address book or names directory), waiting at most a moment
    const names = Promise.all(list.flatMap((d) => d.sides.map((s) => lookupName(s.runner))));
    await Promise.race([names, new Promise((r) => setTimeout(r, 1500))]);
  } catch { /* the cards fall back to the challenge alone */ }
}

function duelStatus(c, d, mineSide, rival) {
  const st = mineSide?.settlement;
  if (st?.tx) {
    if (st.kind === "back") return rival?.settlement?.kind === "rival" ? [t("Won the duel"), "ok"] : [t("Met · stake returned"), "ok"];
    return st.kind === "rival" ? [t("Missed · paid the rival"), "bad"] : [t("Missed · stake to the cause"), "bad"];
  }
  if (c.met) return [t("Goal met · releasing"), "ok"];
  if (now() > c.t_end) return [t("Deadline passed · settling"), "warn"];
  if (d?.waiting) return [t("Waiting for a rival"), "run"];
  return [t("Running"), "run"];
}
const miniLane = (label, s, goal) => {
  const pct = Math.min(100, (100 * (s?.proven_m ?? 0)) / goal);
  return `<div class="du-mini"><span class="label">${label}</span><div class="lane"><i style="width:${pct}%"></i></div><span class="du-mini-km">${s ? `${km(s.proven_m)} km` : "—"}</span></div>`;
};

/** A duel challenge card: both runners' lanes, the rule, the run actions and the invite link. */
export function duelCard(c, { me, runActs }) {
  const d = byChallenge.get(c.id);
  const mineSide = d?.sides.find((s) => s.challengeId === c.id) ?? { ...c, settlement: null };
  const rival = d?.sides.find((s) => s.challengeId !== c.id) ?? null;
  const [label, cls] = duelStatus(c, d, mineSide, rival);
  const canRun = c.runner === me && !c.met && now() <= c.t_end;
  const title = rival ? t("Duel vs {who}", { who: nameOf(rival.runner) ?? tag4(rival.runner) }) : t("Duel · waiting for a rival");
  let note = "";
  const st = mineSide.settlement;
  if (st?.tx) {
    note = st.kind === "back"
      ? (rival?.settlement?.kind === "rival" ? t("You won: your {n} USDC came back and the rival's stake went to you (Trustless Work keeps 0.3%).", { n: money(d.stake) }) : t("Goal met. {n} USDC went back to your wallet (Trustless Work keeps 0.3%).", { n: money(d.stake) }))
      : st.kind === "rival" ? t("The deadline passed short of the goal. Your stake went to the rival.") : t("The deadline passed short of the goal. Your stake went to the cause.");
    note = `<div class="note${st.kind === "back" ? " ok" : ""}">${note}</div>`;
  } else if (d?.waiting && now() <= c.t_end) note = `<div class="note">${t("Send the invite link. If nobody accepts, this works as a normal challenge: met, the stake comes back; missed, it goes to the cause.")}</div>`;
  const rule = d ? `<p class="du-card-rule">${t("Whoever misses pays the other. If both miss, both stakes go to the cause.")}</p>` : "";
  const link = d ? duelUrl(d) : null;
  return `<article class="ch du-ch is-${cls}">
    <div class="head"><div><div class="goal">${km(c.goal_m)}<small>km</small></div><div class="sub"><b class="du-title">${esc(title)}</b> · ${t("by {date}", { date: day(c.t_end) })}</div></div><span class="tag ${cls}">${label}</span></div>
    <div class="du-minis">${miniLane(t("You"), d ? mineSide : c, c.goal_m)}${miniLane(rival ? esc(nameOf(rival.runner) ?? tag4(rival.runner)) : t("Rival"), rival, c.goal_m)}</div>
    <dl class="meta">
      <div><dt>${t("Stake")}</dt><dd>${d ? money(d.stake) : c.amount != null ? money(c.amount) : "?"} USDC</dd></div>
      <div><dt>${t("Runs")}</dt><dd>${c.runs}</dd></div>
      <div><dt>${t("If missed")}</dt><dd>${rival ? t("Rival") : t("Cause")}</dd></div>
    </dl>
    ${rule}${note}
    ${canRun ? `<div class="newslot" data-new="${c.id}" hidden></div>${runActs(c)}` : ""}
    <div class="links"><span>#${c.id}</span>${link ? `<a href="${esc(link)}" target="_blank" rel="noopener">${t("Duel page ↗")}</a>` : ""}${d?.waiting && link ? `<a href="${esc(waLink(d))}" target="_blank" rel="noopener">WhatsApp ↗</a>` : ""}<a href="${EXPERT}/contract/${c.escrow}" target="_blank" rel="noopener">Escrow ↗</a></div>
  </article>`;
}
