// "Mi agenda": everything the connected address is in, in one list, with dates, status, what is next and a link to
// each page; and the "Próximo" strip at the top of the home (the next three things due).
//
// Sources (all already on the server): the app's challenge rows (own challenges, witness of, event, duel and bounty
// challenges), GET /api/events?address (organized or joined, also without a challenge yet), GET /api/duels?address
// (links with the invite code), GET /api/bets?bettor ("¿Cumplirá?"), GET /api/sponsors?sponsor (pledges given) and
// GET /api/bounties (bounties this address posted as a brand). Each item can go to the calendar as an .ics made here.
import "./agenda.css";
import { locale, t } from "./i18n.js";
import { who } from "./contacts.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const km = (m) => (m / 1000).toLocaleString(locale, { maximumFractionDigits: 1 });
const money = (n) => Number(n).toLocaleString(locale, { maximumFractionDigits: 2 });
const now = () => Date.now() / 1000;
const DAY = 86400;
const when = (s) => new Date(s * 1000).toLocaleString(locale, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).replace(/,/g, "").replace(/\./g, "");
const dayS = (s) => new Date(s * 1000).toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" }).replace(/,/g, "").replace(/\./g, "");

/** "2 días" / "5 h" / "40 min". */
function leftWords(s) {
  if (s < 3600) return t("{n} min", { n: Math.max(1, Math.ceil(s / 60)) });
  if (s < DAY) return t("{n} h", { n: Math.max(1, Math.floor(s / 3600)) });
  const d = Math.floor(s / DAY);
  return d === 1 ? t("1 day") : t("{n} days", { n: d });
}
/** "faltan 2 días y 6 km" for a challenge still running; "" otherwise. */
function nextFor(c) {
  if (c.met || c.flags?.released || c.flags?.resolved) return "";
  const s = c.t_end - now(), leftM = Math.max(0, c.goal_m - c.proven_m);
  if (now() < c.t_start) return t("starts {when}", { when: when(c.t_start) });
  if (s <= 0 || leftM <= 0) return "";
  return t("{time} and {km} km to go", { time: leftWords(s), km: km(leftM) });
}

let ctx = null, items = [], extra = { events: [], duels: [], bets: [], sponsors: [], brand: [] };

/** One agenda entry: { key, kind, title, sub, next, start, end, href, status: [label, cls], done, ics }. */
function fromChallenge(c) {
  const { me, status } = ctx;
  const [label, cls] = status(c);
  const done = Boolean(c.flags?.released || c.flags?.resolved || c.event?.stamped || c.bounty?.status === "settled" || (now() > c.t_end && !c.flags?.disputed));
  if (c.event) {
    const ev = extra.events.find((e) => e.id === c.event.id);
    return { key: `e${c.event.id}`, kind: "event", title: c.event.name ?? t("Event"), sub: `${km(c.goal_m)} km · ${when(c.t_start)}`, next: c.met ? "" : now() < c.t_start ? t("starts {when}", { when: when(c.t_start) }) : nextFor(c),
      start: c.t_start, end: c.t_end, href: ev ? eventHref(ev) : `/e/${c.event.id}`, status: [label, cls], done, ics: true, ticket: { kind: "e", id: c.event.id } };
  }
  if (c.bounty) {
    return { key: `c${c.id}`, kind: "bounty", title: c.bounty.name ?? t("Bounty"), sub: `${km(c.goal_m)} km · ${t("by {date}", { date: dayS(c.t_end) })}`, next: nextFor(c),
      start: c.t_start, end: c.t_end, href: `/b/${c.bounty.id}`, status: [label, cls], done, ics: true };
  }
  if (c.destination?.kind === "duel") {
    const d = extra.duels.find((x) => x.sides?.some((s) => s.challengeId === c.id));
    return { key: `c${c.id}`, kind: "duel", title: t("Duel · {km} km", { km: km(c.goal_m) }), sub: t("by {date}", { date: dayS(c.t_end) }), next: nextFor(c),
      start: c.t_start, end: c.t_end, href: d ? `/d/${d.id}${d.code ? `?code=${encodeURIComponent(d.code)}` : ""}` : `/c/${c.id}`, status: [label, cls], done, ics: true };
  }
  const witness = c.witness === me && c.runner !== me;
  const settle = witness && c.flags?.disputed && !c.flags?.resolved;
  return { key: `c${c.id}`, kind: witness ? "witness" : "challenge",
    title: witness ? t("Witness · {km} km", { km: km(c.goal_m) }) : t("Challenge · {km} km", { km: km(c.goal_m) }),
    sub: witness ? `${t("by {date}", { date: dayS(c.t_end) })}` : `${money(c.amount ?? 0)} USDC · ${t("by {date}", { date: dayS(c.t_end) })}`,
    subHtml: witness ? `${t("runner {addr}", { addr: who(c.runner) })} · ${esc(t("by {date}", { date: dayS(c.t_end) }))}` : null,
    next: settle ? t("Your turn: send the stake to its destination") : witness ? "" : nextFor(c),
    start: c.t_start, end: c.t_end, href: `/c/${c.id}`, status: [label, cls], done: done && !settle, urgent: settle, ics: true, ticket: witness ? null : { kind: "c", id: c.id } };
}
const eventHref = (ev) => `/e/${ev.id}${ev.public || !ev.code ? "" : `?code=${encodeURIComponent(ev.code)}`}`;

function build() {
  const { rows } = ctx;
  const out = rows().filter((c) => !c.error).map(fromChallenge);
  const seen = new Set(out.map((x) => x.key));
  for (const ev of extra.events) {
    if (seen.has(`e${ev.id}`)) continue;
    const org = ev.role === "organizer";
    out.push({ key: `e${ev.id}`, kind: "event", title: ev.name, sub: `${km(ev.distance_m)} km · ${when(ev.starts)}${ev.place ? ` · ${ev.place}` : ""}`,
      next: now() < ev.starts ? (org ? t("You organize it · {n} going", { n: ev.count }) : t("Joined: open the event page to register your run")) : "",
      start: ev.starts, end: ev.ends, href: eventHref(ev), status: org ? [t("Organizer"), "run"] : [t("Joined"), "run"], done: now() > ev.ends, ics: true, ticket: { kind: "e", id: ev.id } });
  }
  for (const b of extra.bets) {
    const c = b.challenge ?? {};
    const st = { open: [t("Bet open"), "run"], closed: [t("Bets closed"), "run"], settling: [t("Settling"), "warn"], won: [t("Won"), "ok"], refund: [t("Refunded"), "ok"], lost: [t("Lost"), "bad"] }[b.status] ?? [b.status, "run"];
    out.push({ key: `b${b.contractId}`, kind: "bet", title: t("Bet {side} · {n} USDC", { side: b.side === "yes" ? t("YES") : t("NO"), n: money(b.amount) }),
      sub: c.goal_m ? `${t("Will they make it?")} · #${c.id} · ${km(c.goal_m)} km · ${t("by {date}", { date: dayS(c.t_end) })}` : `#${c.id}`,
      next: c.t_end && now() < c.t_end && !c.met ? t("{p} of {g} km so far", { p: km(c.proven_m ?? 0), g: km(c.goal_m) }) : b.final != null ? t("Paid: {n} USDC", { n: money(b.final) }) : "",
      start: c.t_start ?? 0, end: c.t_end ?? 0, href: `/c/${c.id}`, status: st, done: ["won", "refund", "lost"].includes(b.status), ics: Boolean(c.t_end) });
  }
  for (const s of extra.sponsors) {
    const c = s._c ?? rows().find((r) => r.id === s.challengeId) ?? {};
    const paid = s.settlement;
    out.push({ key: `s${s.contractId}`, kind: "sponsor", title: t("Sponsor · {rate} USDC/km", { rate: money(s.ratePerKm) }),
      sub: `#${s.challengeId}${c.goal_m ? ` · ${km(c.goal_m)} km · ${t("by {date}", { date: dayS(c.t_end) })}` : ""} · ${t("up to {n} USDC", { n: money(s.cap) })}`,
      next: paid ? t("{n} USDC went to the cause", { n: money(paid.payout) }) : c.goal_m ? t("{p} of {g} km so far", { p: km(c.proven_m ?? 0), g: km(c.goal_m) }) : "",
      start: c.t_start ?? 0, end: c.t_end ?? 0, href: `/c/${s.challengeId}`, status: paid ? [t("Settled"), "ok"] : [t("Sponsoring"), "run"], done: Boolean(paid), ics: Boolean(c.t_end) });
  }
  for (const b of extra.brand) {
    out.push({ key: `bb${b.id}`, kind: "bounty", title: t("Your bounty · {name}", { name: b.name }), sub: `${km(b.goal_m)} km · ${money(b.reward)} USDC × ${b.max} · ${dayS(b.t_start)}–${dayS(b.t_end)}`,
      next: b.status === "settled" ? "" : t("{f} finished · {j} joined", { f: b.finishers ?? 0, j: b.joined ?? 0 }),
      start: b.t_start, end: b.t_end, href: `/b/${b.id}`, status: b.status === "settled" ? [t("Settled"), "ok"] : [t("Brand"), "run"], done: b.status === "settled", ics: true });
  }
  // what is coming first: open items by their next date (the start if it has not started, else the end); then the rest
  const due = (x) => (now() < x.start ? x.start : x.end);
  const open = out.filter((x) => !x.done).sort((a, b) => (b.urgent ? 1 : 0) - (a.urgent ? 1 : 0) || due(a) - due(b));
  const past = out.filter((x) => x.done).sort((a, b) => b.end - a.end);
  return { open, past };
}

const KIND = () => ({ challenge: t("Challenge"), witness: t("Witness"), event: t("Event"), duel: t("Duel"), bet: t("Bet"), sponsor: t("Sponsor"), bounty: t("Bounty") });
function itemHtml(x) {
  return `<article class="ag-item is-${x.status[1]}${x.urgent ? " is-urgent" : ""}">
    <div class="ag-when"><b>${esc(dayS(now() < x.start ? x.start : x.end).split(" ").slice(0, 3).join(" "))}</b><span>${esc(now() < x.start ? t("starts") : x.done ? t("ended") : t("due"))}</span></div>
    <div class="ag-main">
      <div class="ag-kind">${esc(KIND()[x.kind] ?? x.kind)}</div>
      <a class="ag-title" href="${esc(x.href)}">${esc(x.title)}</a>
      <div class="ag-sub">${x.subHtml ?? esc(x.sub)}</div>
      ${x.next ? `<div class="ag-next">${esc(x.next)}</div>` : ""}
      <div class="ag-acts">${x.ics && !x.done ? `<button type="button" class="btn sm ghost" data-ag-ics="${esc(x.key)}">${t("Add to calendar")}</button>` : ""}${x.ticket && !x.done ? `<button type="button" class="btn sm ghost" data-ag-ticket="${x.ticket.kind}:${x.ticket.id}">${t("Add to my wallet")}</button>` : ""}<a class="btn sm dark" href="${esc(x.href)}">${t("Open")} →</a></div>
    </div>
    <span class="tag ${x.status[1]}">${esc(x.status[0])}</span>
  </article>`;
}

/** The agenda section and the "Próximo" strip, from what is loaded now. Cheap: call it after every refresh. */
export function drawAgenda() {
  if (!ctx) return;
  const { open, past } = build();
  items = open.concat(past);
  const box = $("agList");
  if (box) {
    box.innerHTML = open.length || past.length
      ? `${open.length ? open.map(itemHtml).join("") : `<p class="hint">${t("Nothing coming up. Start a challenge or join an event.")}</p>`}
        ${past.length ? `<details class="ag-past"><summary>${t("Finished ({n})", { n: past.length })}</summary>${past.slice(0, 30).map(itemHtml).join("")}</details>` : ""}`
      : `<p class="hint">${t("Nothing yet. What you join (challenges, events, duels, bets, sponsorships, bounties) shows up here.")}</p>`;
    $("agAll").hidden = !open.some((x) => x.ics);
  }
  const strip = $("nextStrip");
  if (strip) {
    const next = open.slice(0, 3);
    strip.hidden = !next.length;
    strip.innerHTML = next.length ? `<span class="label">${t("Next")}</span>${next.map((x) => `<a class="ns-item${x.urgent ? " is-urgent" : ""}" href="${esc(x.href)}"><b>${esc(x.title)}</b><span>${esc(x.next || `${now() < x.start ? t("starts") : t("due")} ${dayS(now() < x.start ? x.start : x.end)}`)}</span></a>`).join("")}<a class="ns-all" href="#agenda">${t("My schedule")} ↓</a>` : "";
  }
}

/** Fetch the parts the app does not load itself, then draw. `c` = { me, api, rows, status, onTicket }. */
export async function loadAgenda(c) {
  ctx = c;
  const { me, api } = c;
  drawAgenda(); // what the challenge list already has
  const [events, duels, bets, sponsors, bounties] = await Promise.all([
    api(`/api/events?address=${me}`).catch(() => []),
    api(`/api/duels?address=${me}`).catch(() => []),
    api(`/api/bets?bettor=${me}`).then((r) => r.bets ?? []).catch(() => []),
    api(`/api/sponsors?sponsor=${me}`).catch(() => []),
    api("/api/bounties").catch(() => []),
  ]);
  // pledges on challenges the app does not list: read those challenges (a few)
  const known = new Set(c.rows().map((r) => r.id));
  await Promise.all(sponsors.filter((s) => !known.has(s.challengeId)).slice(0, 8).map(async (s) => { s._c = await api(`/api/challenge?id=${s.challengeId}`).catch(() => null); }));
  extra = { events, duels, bets, sponsors, brand: bounties.filter((b) => b.brand === me) };
  drawAgenda();
}

// ---------- calendar (.ics), made in this browser ----------
const stamp = (sec) => new Date(Math.floor(sec) * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (v) => String(v).replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");
function fold(line) {
  const enc = new TextEncoder(), out = [];
  let cur = "", n = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (n + b > (out.length ? 74 : 75)) { out.push(cur); cur = ""; n = 0; }
    cur += ch; n += b;
  }
  return out.concat(cur).join("\r\n ");
}
/** VEVENTs for one agenda item: an event or a not-yet-started window gets its start; everything gets its deadline,
 *  with an alarm the evening before. */
function vevents(x) {
  const url = new URL(x.href, location.origin).href, out = [];
  const add = (key, at, end, title) => out.push("BEGIN:VEVENT", `UID:rop-ag-${x.key}-${key}@run-or-pay`, `DTSTAMP:${stamp(now())}`, `DTSTART:${stamp(at)}`, `DTEND:${stamp(end)}`,
    `SUMMARY:${icsText(title)}`, `DESCRIPTION:${icsText(`${x.title} · ${x.sub}\n${url}`)}`, `URL:${url}`,
    "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsText(title)}`, "TRIGGER:-PT12H", "END:VALARM", "END:VEVENT");
  if (x.kind === "event") add("event", x.start, x.end, `Proof of Run · ${x.title}`);
  else {
    if (x.start > now()) add("start", x.start, x.start + 1800, t("Proof of Run: {title} starts", { title: x.title }));
    if (x.end > now()) add("end", Math.max(x.start, x.end - 3600), x.end, t("Proof of Run: {title} is due", { title: x.title }));
  }
  return out;
}
function download(list, name) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Proof of Run//Agenda//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", ...list.flatMap(vevents), "END:VCALENDAR"];
  const href = URL.createObjectURL(new Blob([lines.map(fold).join("\r\n") + "\r\n"], { type: "text/calendar;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/** Wire the buttons once (the section's markup is in index.html). */
export function setupAgenda({ toast, onTicket }) {
  const click = (e) => {
    const b = e.target.closest("button[data-ag-ics]");
    if (b) {
      const x = items.find((i) => i.key === b.dataset.agIcs);
      if (x) { download([x], `run-or-pay-${x.key}.ics`); toast(t("Calendar file downloaded. Open it to add the reminders."), "ok", 4000); }
      return;
    }
    const tk = e.target.closest("button[data-ag-ticket]");
    if (tk) { const [kind, id] = tk.dataset.agTicket.split(":"); onTicket(kind, Number(id), tk); }
  };
  $("agList")?.addEventListener("click", click);
  $("agAll")?.addEventListener("click", () => {
    const list = items.filter((x) => !x.done && x.ics);
    if (!list.length) return;
    download(list, "run-or-pay-agenda.ics");
    toast(t("Calendar file downloaded. Open it to add the reminders."), "ok", 4000);
  });
}
