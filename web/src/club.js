// The Club tab: a coach and their runners (server/clubs.mjs). Without a club: start one, or open an invite link to
// join. With one: this week for the whole club (km together, goals met, USDC on the line), every runner's current goal
// with a progress bar and how they are doing (goal met / on track / behind), their streak, and the club's races.
// The coach invites runners with a link, labels them ("Martina") and creates club races (the Events form).
import "./club.css";
import { t } from "./i18n.js";
import { lookupName, nameOf } from "./contacts.js";
import { medalFoot, medalSvg } from "./medal.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const JOIN = "rop-club-join";

let ctx = null; // { me, api, km, money, toast, locale, newRace }
let club = null;

/** The invite link's ?club=&code= is kept until the runner has signed in, then offered as "Join <club>". */
export function rememberInvite() {
  const q = new URLSearchParams(location.search);
  const id = q.get("club"), code = q.get("code");
  if (!/^\d{1,9}$/.test(id ?? "") || !/^[0-9a-f]{12}$/.test(code ?? "")) return;
  try { sessionStorage.setItem(JOIN, JSON.stringify({ id: Number(id), code })); } catch { /* fine */ }
  history.replaceState(null, "", location.pathname + location.hash);
}
const invite = () => { try { return JSON.parse(sessionStorage.getItem(JOIN) ?? "null"); } catch { return null; } };

export async function renderClub(c) {
  ctx = c;
  const box = $("clubSec");
  if (!box || !ctx.me) return;
  const inv = invite();
  let list = [];
  try { list = await ctx.api(`/api/clubs?address=${ctx.me}`); } catch { /* offline: the empty state */ }
  if (inv && !list.some((x) => x.id === inv.id)) return drawInvite(box, inv);
  if (!list.length) return drawEmpty(box);
  try { club = await ctx.api(`/api/club?id=${list[0].id}&address=${ctx.me}`); } catch (e) { box.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  drawClub(box);
}

function drawEmpty(box) {
  box.innerHTML = `<div class="cl-empty">
    <div class="cl-kicker">${t("Running clubs")}</div>
    <h2>${t("Run together, keep each other honest")}</h2>
    <p>${t("Start your club: invite your runners with a link, see everyone's goal for the week, who is on track and who needs a push.")}</p>
    <form id="clNew" class="cl-new"><input id="clName" maxlength="40" placeholder="${esc(t("Club name"))}" autocomplete="off" required><button class="btn primary" type="submit">${t("Start a club")}</button></form>
    <p class="hint">${t("Got an invite link from your coach? Open it and you join in one tap.")}</p>
  </div>`;
  $("clNew").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("clName").value.trim();
    if (name.length < 3) return ctx.toast(t("Club name: 3 to 40 characters"), "bad");
    try { await ctx.api("/api/clubs", { coach: ctx.me, name }); ctx.toast(t("Club ready. Invite your runners."), "ok"); renderClub(ctx); }
    catch (err) { ctx.toast(err.message, "bad"); }
  });
}

async function drawInvite(box, inv) {
  let c = null;
  try { c = await ctx.api(`/api/club?id=${inv.id}`); } catch { /* gone */ }
  if (!c) { try { sessionStorage.removeItem(JOIN); } catch { /* fine */ } return drawEmpty(box); }
  const coach = (await lookupName(c.coach).catch(() => null)) || short(c.coach);
  box.innerHTML = `<div class="cl-empty cl-invite">
    <div class="cl-kicker">${t("You're invited")}</div>
    <h2>${esc(c.name)}</h2>
    <p>${t("Coach {name} · {n} runners · {km} km this week", { name: esc(coach), n: c.members.length, km: ctx.km(c.week.km_m) })}</p>
    <button class="btn primary wide" id="clJoin" type="button">${t("Join the club")}</button>
  </div>`;
  $("clJoin").addEventListener("click", async () => {
    try {
      await ctx.api("/api/clubs/join", { id: inv.id, code: inv.code, address: ctx.me });
      try { sessionStorage.removeItem(JOIN); } catch { /* fine */ }
      ctx.toast(t("You're in {club}.", { club: c.name }), "ok");
      renderClub(ctx);
    } catch (err) { ctx.toast(err.message, "bad"); }
  });
}

const STATUS = {
  met: ["Goal met", "ok"], "on-track": ["On track", "go"], behind: ["Behind", "warn"], idle: ["No goal yet", "idle"],
};

function drawClub(box) {
  const c = club, w = c.week, isCoach = c.role === "coach";
  const link = c.code ? `${location.origin}/?club=${c.id}&code=${c.code}` : "";
  const rows = c.members.map((m, i) => {
    const [label, cls] = STATUS[m.status] ?? STATUS.idle;
    const cur = m.current, pct = cur ? Math.min(100, (100 * cur.proven_m) / cur.goal_m) : 0;
    const name = m.nick ? esc(m.nick) : `<span data-club-name="${esc(m.address)}">${esc(nameOf(m.address) || short(m.address))}</span>`;
    return `<li class="cl-row${m.address === ctx.me ? " is-me" : ""}">
      <span class="cl-pos">${i + 1}</span>
      <span class="cl-av" aria-hidden="true">${esc((m.nick || nameOf(m.address) || "R").slice(0, 1).toUpperCase())}</span>
      <div class="cl-who">
        <div class="cl-name">${name}${m.coach ? `<span class="cl-badge">${t("Coach")}</span>` : ""}${m.address === ctx.me ? `<span class="cl-badge me">${t("You")}</span>` : ""}
          ${isCoach && !m.coach ? `<button class="cl-edit" type="button" data-nick="${esc(m.address)}" aria-label="${esc(t("Rename"))}">✎</button>` : ""}</div>
        ${cur ? `<div class="cl-goal"><div class="cl-lane"><i style="width:${pct.toFixed(1)}%"></i></div><span>${ctx.km(cur.proven_m)} / ${ctx.km(cur.goal_m)} km</span></div>` : `<div class="cl-goal none">${t("No goal this week")}</div>`}
      </div>
      <div class="cl-side">
        <span class="cl-chip ${cls}">${t(label)}</span>
        <span class="cl-meta">${ctx.km(m.km_m)} km${m.streak ? ` · ${m.streak} ${t("in a row")}` : ""}${m.medals ? ` · ${m.medals} ${t("medals")}` : ""}</span>
      </div>
    </li>`;
  }).join("");
  const races = c.races.map((r) => `<a class="cl-race" href="/e/${r.id}${r.code ? `?code=${r.code}` : ""}">
      <span class="cl-date"><b>${new Date(r.meet * 1000).toLocaleDateString(ctx.locale, { day: "numeric" })}</b>${new Date(r.meet * 1000).toLocaleDateString(ctx.locale, { month: "short" })}</span>
      <span class="cl-race-t"><b>${esc(r.name)}</b><span>${ctx.km(r.distance_m)} km${r.place ? ` · ${esc(r.place)}` : ""} · ${t(r.count === 1 ? "1 going" : "{n} going", { n: r.count })}</span></span>
      <span class="cl-rmedal">${medalSvg({ medal: r.medal, name: r.name })}</span></a>`).join("");
  const mineN = c.mine ?? 0;
  const rewards = (c.rewards ?? []).map((x) => {
    const got = mineN >= x.need;
    return `<li class="cl-rw${got ? " got" : ""}"><span class="cl-rw-n">${x.need}</span><div><b>${esc(x.perk)}</b>
      <span>${isCoach ? t("Collect {n} club collectibles", { n: x.need }) : got ? t("Unlocked: show this to your coach") : t("{have} of {n} collected", { have: mineN, n: x.need })}</span>
      ${isCoach ? "" : `<div class="cl-lane"><i style="width:${Math.min(100, (100 * mineN) / x.need)}%"></i></div>`}</div>
      ${isCoach ? `<button class="cl-edit" type="button" data-rw-del="${x.id}" aria-label="${esc(t("Remove"))}">✕</button>` : got ? `<span class="cl-chip ok">✓</span>` : ""}</li>`;
  }).join("");
  const past = (c.past ?? []).map((e) => `<a class="cl-coll" href="/e/${e.id}">${medalSvg({ medal: e.medal, name: e.name, bottom: medalFoot({ date: e.meet, distance_m: e.distance_m, locale: ctx.locale }) })}<b>${esc(e.name)}</b><span>${t(e.stamps === 1 ? "1 collected" : "{n} collected", { n: e.stamps })}</span></a>`).join("");
  box.innerHTML = `<div class="cl">
    <header class="cl-head">
      <div><div class="cl-kicker">${isCoach ? t("Your club · coach") : t("Your club")}</div><h2>${esc(c.name)}</h2>
        <p class="cl-sub">${t("{n} runners", { n: c.members.length })}</p></div>
      ${link ? `<button class="btn primary" id="clInvite" type="button">＋ ${t("Invite runners")}</button>` : ""}
    </header>
    <dl class="cl-stats">
      <div><dt>${t("Km together")}</dt><dd>${ctx.km(w.km_m)}<small>km</small></dd></div>
      <div><dt>${t("Goals met")}</dt><dd>${w.met}<small>/${w.goals}</small></dd></div>
      <div><dt>${t("On the line")}</dt><dd>${ctx.money(w.at_stake)}<small>USDC</small></dd></div>
      <div><dt>${t("Active runners")}</dt><dd>${w.active}<small>/${c.members.length}</small></dd></div>
    </dl>
    <section class="cl-block"><div class="cl-bh"><h3>${t("This week")}</h3><span class="hint">${t("Goal, progress and streak of each runner")}</span></div><ol class="cl-list">${rows}</ol></section>
    <section class="cl-block cl-rewards"><div class="cl-bh"><h3>${t("Club rewards")}</h3><span class="hint">${isCoach ? t("Perks for showing up: they unlock with the club's collectibles") : t("You have {n} club collectibles", { n: mineN })}</span></div>
      ${rewards ? `<ol class="cl-rws">${rewards}</ol>` : `<p class="hint">${isCoach ? t("Add a perk: a coffee after 3 runs, the club shirt after 10.") : t("No rewards yet.")}</p>`}
      ${isCoach ? `<form class="cl-rwform" id="clRw"><input type="number" id="clRwN" min="1" max="50" value="5" aria-label="${esc(t("Collectibles needed"))}" inputmode="numeric"><input id="clRwP" maxlength="60" placeholder="${esc(t("Free coffee at the café"))}" autocomplete="off"><button class="btn sm primary" type="submit">＋ ${t("Add")}</button></form>` : ""}</section>
    ${past ? `<section class="cl-block"><div class="cl-bh"><h3>${t("Club collection")}</h3><span class="hint">${t("Every event of the club, as a collectible")}</span></div><div class="cl-colls">${past}</div></section>` : ""}
    <section class="cl-block"><div class="cl-bh"><h3>${t("Club races")}</h3>${isCoach ? `<button class="btn sm dark" id="clRace" type="button">＋ ${t("Club race")}</button>` : ""}</div>
      ${races || `<p class="hint">${isCoach ? t("Create a club race: everyone joins with one tap, proves the run and gets the finisher stamp.") : t("No club races yet.")}</p>`}</section>
  </div>`;
  for (const el of box.querySelectorAll("[data-club-name]")) lookupName(el.dataset.clubName).then((n) => { if (n && el.isConnected) el.textContent = n; }).catch(() => {});
  $("clInvite")?.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(link); ctx.toast(t("Invite link copied. Send it to your runners."), "ok"); }
    catch { ctx.toast(link, "", 12000); }
  });
  $("clRace")?.addEventListener("click", () => ctx.newRace());
  $("clRw")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try { await ctx.api("/api/clubs/reward", { id: c.id, coach: ctx.me, need: Number($("clRwN").value), perk: $("clRwP").value.trim() }); renderClub(ctx); }
    catch (err) { ctx.toast(err.message, "bad"); }
  });
  box.querySelectorAll("[data-rw-del]").forEach((b) => b.addEventListener("click", async () => {
    try { await ctx.api("/api/clubs/reward", { id: c.id, coach: ctx.me, remove: Number(b.dataset.rwDel) }); renderClub(ctx); }
    catch (err) { ctx.toast(err.message, "bad"); }
  }));
  box.querySelectorAll("[data-nick]").forEach((b) => b.addEventListener("click", () => rename(b.dataset.nick)));
}

function rename(member) {
  const m = club?.members.find((x) => x.address === member);
  if (!m) return;
  // A small sheet of its own: the row never changes until the name is saved, Cancel leaves everything as it was.
  document.getElementById("nickDlg")?.remove();
  const dlg = document.createElement("dialog");
  dlg.id = "nickDlg";
  dlg.className = "nick-dlg";
  dlg.innerHTML = `<form method="dialog" class="nick-f">
      <h3>${t("Runner's name")}</h3>
      <p class="hint">${esc(short(member))}</p>
      <input maxlength="24" autocomplete="off" enterkeyhint="done" value="${esc(m.nick ?? "")}" placeholder="${esc(t("Runner's name"))}">
      <div class="nick-btns"><button class="btn" type="button" value="cancel">${t("Cancel")}</button><button class="btn primary" type="submit" value="save">${t("Save")}</button></div>
    </form>`;
  document.body.append(dlg);
  const f = dlg.querySelector("form"), inp = f.querySelector("input"), save = f.querySelector("[value=save]");
  const close = () => { inp.blur(); dlg.close(); dlg.remove(); };
  f.querySelector("[value=cancel]").addEventListener("click", close);
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) close(); }); // tap outside the sheet
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nick = inp.value.trim();
    save.disabled = true; save.textContent = t("Saving…");
    try {
      await ctx.api("/api/clubs/nick", { id: club.id, coach: ctx.me, member, nick });
      m.nick = nick || undefined;
      close();
      drawClub($("clubSec")); // the new name right away, from what we already have
      renderClub(ctx); // then the fresh club in the background
    } catch (err) { save.disabled = false; save.textContent = t("Save"); ctx.toast(err.message, "bad"); }
  });
  dlg.showModal();
  inp.focus();
}
