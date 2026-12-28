// Telegram bot @RunOrPayChileBot: link a wallet to a Telegram chat, ask for status, and get notified when something
// happens to your challenges, duels, events and stamps.
//
//   POST /api/telegram/link   {address}  → { code, url }: a one-time code (15 min) and the deep link t.me/<bot>?start=<code>
//   GET  /api/telegram/status ?address=  → { enabled, linked, username? }
//   POST /api/telegram/unlink {address}  → { linked: false }
//
// Linking needs no wallet signature on purpose: the bot only reads public on-chain data (challenges, escrows, stamps)
// and this server's public lists (events, duels, sponsors), so a chat linked to someone else's address learns nothing
// that the explorer would not show. It never signs or moves anything.
//
// The bot uses long polling (getUpdates, timeout 25 s), so only ONE process may run it: it is off when the token is
// missing, when NO_TELEGRAM=1, and on a NO_JUDGE=1 test server unless TELEGRAM_TEST=1.
//
// Notifications: every 60 s the bot reads the state of each linked address (the same view()/API handlers the app
// uses, in-process) and turns it into "facts", each with a stable key ("met:12", "run:12:3", "r48:12"…). A fact whose
// key is not in the sent-log is sent once, then logged. The first time an address is seen, its current facts are
// logged without sending (so linking does not replay history), except actionable ones (reminders, witness duty).
// Links, codes, the sent-log, the last snapshot and the getUpdates offset live in DATA_DIR/telegram.json.
import { randomInt } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { challengeTag } from "../web/src/goals.js";

const CODE_TTL = 15 * 60_000;
const TICK = 60_000;
const SENT_TTL = 120 * 86400_000; // forget sent-log entries after 120 days
const H = 3600, DAY = 86400;
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const TZ = process.env.TELEGRAM_TZ ?? "America/Santiago";

// ---------- formatting (pure) ----------
export const langOf = (from) => (!from?.language_code || String(from.language_code).toLowerCase().startsWith("es") ? "es" : "en");
const loc = (lang) => (lang === "es" ? "es-CL" : "en-US");
export const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
export const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
export const kmT = (m, lang) => (m / 1000).toLocaleString(loc(lang), { maximumFractionDigits: 1 });
const money = (n, lang) => Number(n).toLocaleString(loc(lang), { maximumFractionDigits: 2 });
const dayT = (t, lang) => new Date(t * 1000).toLocaleDateString(loc(lang), { weekday: "short", day: "numeric", month: "short", timeZone: TZ }).replace(/,/g, "").replace(/\./g, "");
const whenT = (t, lang) => new Date(t * 1000).toLocaleString(loc(lang), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TZ }).replace(/,/g, "").replace(/\./g, "");

/** "2 días", "1 día y 4 h", "12 horas", "45 min" (or English). */
export function leftT(s, lang) {
  const es = lang === "es";
  if (s <= 0) return es ? "nada" : "no time";
  const d = Math.floor(s / DAY), h = Math.floor((s % DAY) / H), m = Math.max(1, Math.floor((s % H) / 60));
  if (d >= 2) return es ? `${d} días` : `${d} days`;
  if (d === 1) return es ? `1 día${h ? ` y ${h} h` : ""}` : `1 day${h ? ` ${h} h` : ""}`;
  if (h >= 1) return es ? `${h} hora${h === 1 ? "" : "s"}` : `${h} hour${h === 1 ? "" : "s"}`;
  return `${m} min`;
}

/** "Te quedan 2 días y 6 km · ~3 km por día" */
export function remindText(c, now, lang) {
  const es = lang === "es", s = c.t_end - now, leftM = Math.max(0, c.goal_m - c.proven_m);
  const perDay = s > DAY ? ` · ~${kmT(leftM / (s / DAY), lang)} ${es ? "km por día" : "km a day"}` : "";
  const head = es ? `⏰ Te quedan ${leftT(s, lang)} y ${kmT(leftM, lang)} km${perDay}` : `⏰ ${leftT(s, lang)} and ${kmT(leftM, lang)} km left${perDay}`;
  return `${head}\n${es ? "Desafío" : "Challenge"} #${c.id}: ${kmT(c.proven_m, lang)} ${es ? "de" : "of"} ${kmT(c.goal_m, lang)} km ${es ? "probados" : "proven"}.`;
}

const destT = (c, lang) => {
  const es = lang === "es", k = c.dest;
  if (c.event && !c.amount) return "";
  if (k === "duel") return es ? " Tu apuesta se liquida con el duelo." : " Your stake settles with the duel.";
  if (k === "pool") return es ? " La apuesta va al pozo del club." : " The stake goes to the club pool.";
  return c.amount ? (es ? ` Tus ${money(c.amount, lang)} USDC van a la causa.` : ` Your ${money(c.amount, lang)} USDC go to the cause.`) : "";
};

/** One challenge from view(), reduced to what the bot needs. Pure. */
export function slim(v, stamp = null) {
  return {
    id: v.id, runner: v.runner, witness: v.witness ?? null, goal_m: v.goal_m, proven_m: v.proven_m ?? 0, runs: v.runs ?? 0,
    t_start: v.t_start, t_end: v.t_end, met: Boolean(v.met), released: Boolean(v.flags?.released), disputed: Boolean(v.flags?.disputed),
    resolved: Boolean(v.flags?.resolved), amount: v.amount != null ? Number(v.amount) : null, dest: v.destination?.kind ?? null,
    event: v.event?.name ?? null, stamp: stamp ?? null,
    ...(v.sport && v.sport !== "run" ? { sport: v.sport } : {}), ...(v.goal ? { goal: v.goal } : {}),
  };
}

/**
 * Everything notifiable that is true right now for one address. Pure: `st` is the gathered state, `prev` the last
 * snapshot ({ ch: { id: { runs, proven_m } } }) for run deltas. Returns [{ key, text, keep? }]; `keep` facts are sent
 * even on an address's first look (they ask for action).
 */
export function facts(addr, st, prev, now, lang, url) {
  const es = lang === "es", out = [], add = (key, text, keep = false) => out.push({ key, text, keep });
  const cl = (id) => `${url}/c/${id}`;
  for (const c of st.challenges ?? []) {
    if (c.runner !== addr) continue;
    const tag = challengeTag(c, lang), name = c.event ? `«${esc(c.event)}»` : `#${c.id}${tag ? ` (${esc(tag)})` : ""}`;
    const p = prev?.ch?.[c.id];
    if (c.runs > 0 && (!p || c.runs > p.runs)) {
      const delta = c.proven_m - (p?.proven_m ?? 0);
      add(`run:${c.id}:${c.runs}`, es
        ? `🏃 Carrera probada en ${name}: +${kmT(delta, lang)} km · ${kmT(c.proven_m, lang)} de ${kmT(c.goal_m, lang)} km\n${cl(c.id)}`
        : `🏃 Run proven on ${name}: +${kmT(delta, lang)} km · ${kmT(c.proven_m, lang)} of ${kmT(c.goal_m, lang)} km\n${cl(c.id)}`);
    }
    if (c.met) add(`met:${c.id}`, es
      ? `🎉 ¡Meta cumplida! ${kmT(c.goal_m, lang)} km en ${name}.${c.amount && c.dest !== "pool" ? ` El juez te devuelve tus ${money(c.amount, lang)} USDC.` : ""}\n${cl(c.id)}`
      : `🎉 Goal met! ${kmT(c.goal_m, lang)} km on ${name}.${c.amount && c.dest !== "pool" ? ` The judge returns your ${money(c.amount, lang)} USDC.` : ""}\n${cl(c.id)}`);
    if (c.released && c.amount) add(`back:${c.id}`, es
      ? `💸 Tus ${money(c.amount, lang)} USDC de ${name} volvieron a tu wallet.`
      : `💸 Your ${money(c.amount, lang)} USDC from ${name} are back in your wallet.`);
    if (!c.met && now > c.t_end) add(`miss:${c.id}`, es
      ? `⌛ Se venció el plazo de ${name} con ${kmT(c.proven_m, lang)} de ${kmT(c.goal_m, lang)} km.${destT(c, lang)}\n${cl(c.id)}`
      : `⌛ The deadline of ${name} passed at ${kmT(c.proven_m, lang)} of ${kmT(c.goal_m, lang)} km.${destT(c, lang)}\n${cl(c.id)}`);
    const s = c.t_end - now;
    if (!c.met && c.goal_m > c.proven_m && s > 0) {
      // a reminder only if the challenge was already running when its window opened (no "2 days left" on a 1-day goal)
      if (s <= 12 * H && c.t_end - c.t_start > 12 * H) add(`r12:${c.id}`, `${remindText(c, now, lang)}\n${cl(c.id)}`, true);
      else if (s <= 48 * H && s > 12 * H && c.t_end - c.t_start > 48 * H) add(`r48:${c.id}`, `${remindText(c, now, lang)}\n${cl(c.id)}`, true);
    }
    if (c.stamp) add(`stamp-fin:${c.id}`, es
      ? `🏅 Nuevo sello en tu pasaporte: finisher de ${kmT(c.goal_m, lang)} km (${name}).\n${url}/p/${addr}`
      : `🏅 New stamp in your passport: ${kmT(c.goal_m, lang)} km finisher (${name}).\n${url}/p/${addr}`);
    for (const sp of st.sponsors?.[c.id] ?? []) add(`spon:${sp.contractId}`, es
      ? `🤝 ${short(sp.sponsor)} patrocina tu desafío ${name}: ${money(sp.ratePerKm, lang)} USDC por km para la causa, hasta ${money(sp.cap, lang)} USDC.${sp.note ? `\n«${esc(sp.note)}»` : ""}\n${cl(c.id)}`
      : `🤝 ${short(sp.sponsor)} sponsors your challenge ${name}: ${money(sp.ratePerKm, lang)} USDC per km to the cause, up to ${money(sp.cap, lang)} USDC.${sp.note ? `\n“${esc(sp.note)}”` : ""}\n${cl(c.id)}`);
    // someone backs the runner: a YES bet on their challenge (their own bets and NO bets are not news)
    for (const b of st.bets?.[c.id] ?? []) if (b.side === "yes" && b.bettor !== addr) add(`bet:${b.contractId}`, es
      ? `🙌 ${short(b.bettor)} apostó ${money(b.amount, lang)} USDC a que cumples ${name}.\n${cl(c.id)}`
      : `🙌 ${short(b.bettor)} bet ${money(b.amount, lang)} USDC that you make it on ${name}.\n${cl(c.id)}`);
  }
  for (const c of st.challenges ?? []) {
    if (c.witness !== addr || c.runner === addr || !c.disputed || c.resolved) continue;
    add(`wit:${c.id}`, es
      ? `⚖️ Eres testigo del desafío #${c.id} de ${short(c.runner)}: no llegó a la meta (${kmT(c.proven_m, lang)} de ${kmT(c.goal_m, lang)} km). Entra a la app para liquidarlo:\n${url}/`
      : `⚖️ You are the witness of challenge #${c.id} by ${short(c.runner)}: the goal was missed (${kmT(c.proven_m, lang)} of ${kmT(c.goal_m, lang)} km). Open the app to settle it:\n${url}/`, true);
  }
  for (const d of st.duels ?? []) {
    const dl = `${url}/d/${d.id}`, mine = d.sides?.find((x) => x.runner === addr), rival = d.sides?.find((x) => x.runner !== addr);
    if (d.creator === addr && d.sides?.length === 2) add(`duel-acc:${d.id}`, es
      ? `⚔️ ${short(rival?.runner)} aceptó tu duelo: ${kmT(d.goal_m, lang)} km, ${money(d.stake, lang)} USDC cada uno, hasta el ${dayT(d.t_end, lang)}.\n${dl}`
      : `⚔️ ${short(rival?.runner)} accepted your duel: ${kmT(d.goal_m, lang)} km, ${money(d.stake, lang)} USDC each, by ${dayT(d.t_end, lang)}.\n${dl}`);
    if (d.settled && mine) {
      const o = d.outcome, won = mine.met;
      const t = o === "draw" ? (es ? "los dos cumplieron: cada uno recupera su apuesta" : "you both made it: each stake comes back")
        : o === "won" ? (won ? (es ? "¡ganaste! Recuperas tu apuesta y te llevas la del rival" : "you won! Your stake comes back and the rival's is yours") : (es ? "tu rival cumplió y tú no: tu apuesta fue al rival" : "your rival made it and you did not: your stake went to the rival"))
          : o === "nobody" ? (es ? "ninguno cumplió: las dos apuestas fueron a la causa" : "neither made it: both stakes went to the cause")
            : won ? (es ? "nadie aceptó; cumpliste y tu apuesta volvió" : "nobody accepted; you made it and your stake came back") : (es ? "nadie aceptó; no cumpliste y tu apuesta fue a la causa" : "nobody accepted; you missed and your stake went to the cause");
      add(`duel-set:${d.id}`, `🏁 ${es ? "Duelo liquidado" : "Duel settled"}: ${t}.\n${dl}`);
    }
  }
  for (const ev of st.events ?? []) {
    const el = eventUrl(ev, url);
    if (ev.organizer === addr) for (const a of ev.attendees ?? []) {
      if (a.runner === addr) continue;
      add(`ev-join:${ev.id}:${a.runner}`, es
        ? `🙋 ${short(a.runner)} se inscribió en «${esc(ev.name)}» (${ev.attendees.length} inscrito${ev.attendees.length === 1 ? "" : "s"}).\n${el}`
        : `🙋 ${short(a.runner)} joined “${esc(ev.name)}” (${ev.attendees.length} signed up).\n${el}`);
    }
    const me = ev.attendees?.find((a) => a.runner === addr);
    if (me?.stamped && !me.stamped.pending) add(`stamp-ev:${ev.id}`, es
      ? `🏅 Nuevo sello en tu pasaporte: asististe a «${esc(ev.name)}».\n${url}/p/${addr}`
      : `🏅 New stamp in your passport: you attended “${esc(ev.name)}”.\n${url}/p/${addr}`);
    if (ev.organizer === addr && ev.organizerStamp && !ev.organizerStamp.pending) add(`stamp-org:${ev.id}`, es
      ? `🏅 Nuevo sello de organizador: «${esc(ev.name)}».\n${url}/p/${addr}`
      : `🏅 New organizer stamp: “${esc(ev.name)}”.\n${url}/p/${addr}`);
  }
  return out;
}

/** Which facts to send now, given the sent-log (a Set of keys) and whether this address was seen before. Pure. */
export function toSend(list, sent, firstLook) {
  return list.filter((f) => !sent.has(f.key) && (!firstLook || f.keep));
}

export const eventUrl = (ev, url) => `${url}/e/${ev.id}${ev.public || !ev.code ? "" : `?code=${encodeURIComponent(ev.code)}`}`;

/** The /estado answer: running challenges with km proven, km left, time left and the link. Pure. */
export function statusText(addr, challenges, now, lang, url) {
  const es = lang === "es";
  const run = challenges.filter((c) => c.runner === addr && !c.met && now < c.t_end).sort((a, b) => a.t_end - b.t_end);
  const head = `<b>${short(addr)}</b>`;
  if (!run.length) {
    const met = challenges.filter((c) => c.runner === addr && c.met).length;
    return `${head}\n${es ? "No tienes desafíos en curso." : "No challenges running."}${met ? (es ? ` Metas cumplidas: ${met}.` : ` Goals met: ${met}.`) : ""}\n${es ? "Crea uno en" : "Start one at"} ${url}/`;
  }
  const rows = run.map((c) => {
    const tag = challengeTag(c, lang), name = c.event ? `«${esc(c.event)}»` : `#${c.id}${tag ? ` (${esc(tag)})` : ""}`;
    const leftM = Math.max(0, c.goal_m - c.proven_m), s = c.t_end - now;
    const perDay = s > DAY && leftM > 0 ? ` · ~${kmT(leftM / (s / DAY), lang)} ${es ? "km/día" : "km/day"}` : "";
    return es
      ? `<b>${name}</b> · ${kmT(c.goal_m, lang)} km hasta el ${whenT(c.t_end, lang)}${c.amount ? ` · ${money(c.amount, lang)} USDC` : ""}\n${kmT(c.proven_m, lang)} km probados · faltan ${kmT(leftM, lang)} km · quedan ${leftT(s, lang)}${perDay}\n${url}/c/${c.id}`
      : `<b>${name}</b> · ${kmT(c.goal_m, lang)} km by ${whenT(c.t_end, lang)}${c.amount ? ` · ${money(c.amount, lang)} USDC` : ""}\n${kmT(c.proven_m, lang)} km proven · ${kmT(leftM, lang)} km to go · ${leftT(s, lang)} left${perDay}\n${url}/c/${c.id}`;
  });
  return `${head}\n\n${rows.join("\n\n")}`;
}

export function helpText(lang) {
  return lang === "es"
    ? "Soy el bot de <b>Proof of Run</b>: te aviso cuando pruebas una carrera, cumples tu meta, se acerca el plazo, alguien te patrocina, aceptan tu duelo o se inscriben en tu evento.\n\n/estado · tus desafíos en curso\n/pasaporte · tu pasaporte de corredor\n/eventos · tus eventos con su link\n/desvincular · dejar de recibir avisos\n/ayuda · esta ayuda\n\nPara vincular tu wallet: en la app, «Conectar Telegram»."
    : "I am the <b>Proof of Run</b> bot: I tell you when a run is proven, you meet your goal, a deadline is near, someone sponsors you, your duel is accepted or someone joins your event.\n\n/status · your running challenges\n/passport · your runner passport\n/events · your events with their links\n/unlink · stop the notifications\n/help · this help\n\nTo link your wallet: in the app, “Connect Telegram”.";
}

export const COMMANDS = {
  es: [["estado", "Tus desafíos en curso"], ["pasaporte", "Tu pasaporte de corredor"], ["eventos", "Tus eventos"], ["ayuda", "Ayuda"], ["desvincular", "Dejar de recibir avisos"]],
  en: [["status", "Your running challenges"], ["passport", "Your runner passport"], ["events", "Your events"], ["help", "Help"], ["unlink", "Stop the notifications"]],
};
const DESCRIPTION = {
  es: { short: "Avisos de Proof of Run: tus carreras, metas, plazos, duelos y eventos.", long: "Proof of Run: apuesta USDC a tu meta de running y prueba cada km con conocimiento cero en Stellar. Este bot te avisa de tus carreras probadas, metas, plazos, patrocinios, duelos y eventos. Vincúlalo desde la app con «Conectar Telegram»." },
  en: { short: "Proof of Run notifications: your runs, goals, deadlines, duels and events.", long: "Proof of Run: stake USDC on your running goal and prove every km with zero knowledge on Stellar. This bot tells you about proven runs, goals, deadlines, sponsors, duels and events. Link it from the app with “Connect Telegram”." },
};

/** "/estado@RunOrPayChileBot abc" → { cmd: "estado", arg: "abc" }. */
export function parseCommand(text) {
  const m = /^\/([a-zA-Z_]+)(?:@\w+)?(?:\s+(.*))?$/s.exec(String(text ?? "").trim());
  return m ? { cmd: m[1].toLowerCase(), arg: (m[2] ?? "").trim() } : null;
}

// ---------- the bot ----------
const emptyStore = () => ({ chats: {}, codes: {}, sent: {}, snap: {}, offset: 0 });

/**
 * The bot, without HTTP or timers of its own, so tests can drive it. `tg(method, params)` calls the Bot API,
 * `file` is telegram.json (or null: memory only), `data` reads state: challenges(addresses) → slim[], and
 * sponsors(id), duels(addr), events(addr), passport(addr) through the server's own handlers.
 */
export function createBot({ tg, file = null, url, botName = "RunOrPayChileBot", data, log = console.log, now = () => Date.now() / 1000 }) {
  const store = file && existsSync(file) ? { ...emptyStore(), ...JSON.parse(readFileSync(file, "utf8")) } : emptyStore();
  const save = () => { if (file) writeFileSync(file, JSON.stringify(store, null, 1)); };
  const chatsOf = (addr) => Object.entries(store.chats).filter(([, c]) => c.addresses.includes(addr));
  const linked = () => [...new Set(Object.values(store.chats).flatMap((c) => c.addresses))];

  async function send(chatId, text, extra = {}) {
    try {
      await tg("sendMessage", { chat_id: Number(chatId), text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra });
      return true;
    } catch (e) {
      if (e.code === 403) { delete store.chats[chatId]; save(); log("telegram: chat", chatId, "blocked the bot; unlinked"); }
      else log("telegram: send failed", e.message);
      return false;
    }
  }

  // ---- linking ----
  function link(address) {
    const t = Date.now();
    for (const [c, v] of Object.entries(store.codes)) if (v.exp < t) delete store.codes[c];
    let code;
    do code = Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(""); while (store.codes[code]);
    store.codes[code] = { address, exp: t + CODE_TTL };
    save();
    return { code, url: `https://t.me/${botName}?start=${code}`, expires: Math.floor((t + CODE_TTL) / 1000) };
  }
  function status(address) {
    const cs = chatsOf(address).sort((a, b) => (b[1].at ?? "").localeCompare(a[1].at ?? ""));
    return cs.length ? { linked: true, username: cs[0][1].username ?? null } : { linked: false };
  }
  function unlink(address) {
    for (const [id, c] of chatsOf(address)) {
      c.addresses = c.addresses.filter((a) => a !== address);
      if (!c.addresses.length) delete store.chats[id];
    }
    delete store.snap[address];
    save();
    return { linked: false };
  }

  // ---- commands ----
  // what other modules answer: hooks.onFeel(address, date, n) → { label } (the training lab's "how did it feel?")
  const hooks = {};
  async function handleUpdate(u) {
    if (u.callback_query) return callback(u.callback_query);
    const msg = u.message;
    if (!msg?.chat?.id || typeof msg.text !== "string") return;
    const chatId = String(msg.chat.id), lang = langOf(msg.from), es = lang === "es";
    const chat = store.chats[chatId];
    if (chat && chat.lang !== lang) { chat.lang = lang; save(); }
    const c = parseCommand(msg.text);
    const mine = chat?.addresses ?? [];
    const notLinked = es ? "Este chat no tiene una wallet vinculada. En la app de Proof of Run, toca «Conectar Telegram»." : "No wallet is linked to this chat. In the Proof of Run app, tap “Connect Telegram”.";
    if (!c) return send(chatId, es ? "No entendí. Prueba /estado o /ayuda." : "I did not get that. Try /status or /help.");
    switch (c.cmd) {
      case "start": {
        if (c.arg) {
          const rec = store.codes[c.arg];
          delete store.codes[c.arg];
          if (!rec || rec.exp < Date.now()) { save(); return send(chatId, es ? "Ese link ya expiró o se usó. Genera otro en la app con «Conectar Telegram»." : "That link expired or was already used. Make a new one in the app with “Connect Telegram”."); }
          const ch = (store.chats[chatId] ??= { addresses: [] });
          if (!ch.addresses.includes(rec.address)) ch.addresses.push(rec.address);
          Object.assign(ch, { username: msg.from?.username ?? msg.from?.first_name ?? msg.chat.title ?? null, lang, at: new Date().toISOString() });
          delete store.snap[rec.address]; // a fresh first look: no replay of old news
          save();
          return send(chatId, es
            ? `✅ Listo: te avisaré aquí sobre la wallet <b>${short(rec.address)}</b>: carreras probadas, metas, plazos (48 y 12 h antes), patrocinios, duelos, eventos y sellos.\n\n/estado · /pasaporte · /eventos · /ayuda`
            : `✅ Done: I will tell you here about wallet <b>${short(rec.address)}</b>: proven runs, goals, deadlines (48 and 12 h before), sponsors, duels, events and stamps.\n\n/status · /passport · /events · /help`);
        }
        return send(chatId, mine.length ? `${es ? "Wallet vinculada" : "Linked wallet"}: ${mine.map((a) => `<b>${short(a)}</b>`).join(", ")}\n\n${helpText(lang)}` : helpText(lang));
      }
      case "ayuda": case "help": return send(chatId, helpText(lang));
      case "estado": case "status": {
        if (!mine.length) return send(chatId, notLinked);
        const all = await data.challenges(mine, { latest: false });
        return send(chatId, mine.map((a) => statusText(a, all, now(), lang, url)).join("\n\n— — —\n\n"));
      }
      case "pasaporte": case "passport": {
        if (!mine.length) return send(chatId, notLinked);
        const parts = [];
        for (const a of mine) {
          const p = await data.passport(a).catch(() => null), t = p?.totals;
          parts.push(t
            ? (es
              ? `🪪 <b>Pasaporte de ${short(a)}</b>\n${kmT(t.proven_m, lang)} km probados · ${t.met} de ${t.challenges} metas cumplidas · ${t.stamps} sello${t.stamps === 1 ? "" : "s"}${t.streak >= 2 ? ` · racha de ${t.streak}` : ""}${t.events ? ` · ${t.events} evento${t.events === 1 ? "" : "s"}` : ""}\n${url}/p/${a}`
              : `🪪 <b>Passport of ${short(a)}</b>\n${kmT(t.proven_m, lang)} km proven · ${t.met} of ${t.challenges} goals met · ${t.stamps} stamp${t.stamps === 1 ? "" : "s"}${t.streak >= 2 ? ` · streak of ${t.streak}` : ""}${t.events ? ` · ${t.events} event${t.events === 1 ? "" : "s"}` : ""}\n${url}/p/${a}`)
            : `🪪 ${url}/p/${a}`);
        }
        return send(chatId, parts.join("\n\n"));
      }
      case "eventos": case "events": {
        if (!mine.length) return send(chatId, notLinked);
        const t0 = now(), rows = [];
        for (const a of mine) {
          for (const ev of (await data.events(a).catch(() => [])).filter((e) => e.ends > t0 - 7 * DAY).slice(0, 8)) {
            rows.push(`<b>${esc(ev.name)}</b> · ${ev.organizer === a ? (es ? "organizas" : "organizer") : (es ? "inscrito" : "joined")} · ${kmT(ev.distance_m, lang)} km · ${whenT(ev.meet ?? ev.starts, lang)}${ev.place ? ` · ${esc(ev.place)}` : ""} · ${ev.count ?? ev.attendees?.length ?? 0} ${es ? "inscritos" : "signed up"}\n${eventUrl(ev, url)}`);
          }
        }
        return send(chatId, rows.length ? rows.join("\n\n") : (es ? `No tienes eventos próximos. Crea uno en ${url}/` : `No upcoming events. Create one at ${url}/`));
      }
      case "desvincular": case "unlink": {
        if (!mine.length) return send(chatId, notLinked);
        delete store.chats[chatId];
        for (const a of mine) if (!chatsOf(a).length) delete store.snap[a];
        save();
        return send(chatId, es ? "Listo: este chat ya no recibe avisos. Vuelve a vincularlo desde la app cuando quieras." : "Done: this chat gets no more notifications. Link it again from the app any time.");
      }
      default: return send(chatId, es ? "No conozco ese comando. /ayuda" : "I do not know that command. /help");
    }
  }

  // ---- notifications ----
  let ticking = false;
  async function tick() {
    if (ticking) return 0;
    ticking = true;
    let n = 0;
    try {
      const addrs = linked();
      if (!addrs.length) return 0;
      const all = await data.challenges(addrs);
      const failed = all.failed ?? [];
      const t = now();
      for (const addr of addrs) {
        const prev = store.snap[addr], first = !prev;
        let broken = failed.some((f) => f.runner === addr);
        const safe = (p) => p.catch(() => { broken = true; return []; });
        const sponsors = {}, bets = {};
        for (const c of all.filter((x) => x.runner === addr)) { sponsors[c.id] = await safe(data.sponsors(c.id)); bets[c.id] = data.bets ? await safe(data.bets(c.id)) : []; }
        const st = { challenges: all, sponsors, bets,duels: await safe(data.duels(addr)), events: await safe(data.events(addr)) };
        // a first look with a failed read would log an incomplete baseline, and the rest would arrive later as news
        if (first && broken) continue;
        const sentKeys = new Set(Object.keys(store.sent).filter((k) => k.startsWith(`${addr}|`)).map((k) => k.slice(addr.length + 1)));
        const list = facts(addr, st, prev, t, "es", url);
        const out = toSend(list, sentKeys, first);
        const chats = chatsOf(addr);
        const en = out.length && chats.some(([, ch]) => ch.lang === "en") ? new Map(facts(addr, st, prev, t, "en", url).map((f) => [f.key, f.text])) : null;
        for (const f of out) {
          let ok = false;
          for (const [chatId, ch] of chats) ok = (await send(chatId, ch.lang === "en" ? en?.get(f.key) ?? f.text : f.text)) || ok;
          if (ok) { store.sent[`${addr}|${f.key}`] = Date.now(); n++; }
        }
        // first look: log every current fact as sent; afterwards only what went out (a failed send is retried)
        if (first) for (const f of list) store.sent[`${addr}|${f.key}`] ??= Date.now();
        // challenges that failed to load keep their last snapshot, so the next run delta is still right
        const ch = { ...(prev?.ch ?? {}) };
        for (const c of all) if (c.runner === addr) ch[c.id] = { runs: c.runs, proven_m: c.proven_m };
        store.snap[addr] = { ch, at: new Date().toISOString() };
      }
      const old = Date.now() - SENT_TTL;
      for (const [k, v] of Object.entries(store.sent)) if (v < old) delete store.sent[k];
      save();
      return n;
    } finally { ticking = false; }
  }

  // ---- Bot API setup and long polling ----
  async function setup() {
    for (const [lang, list] of Object.entries(COMMANDS)) {
      const commands = list.map(([command, description]) => ({ command, description }));
      await tg("setMyCommands", lang === "en" ? { commands } : { commands, language_code: lang });
      await tg("setMyShortDescription", lang === "en" ? { short_description: DESCRIPTION.en.short } : { short_description: DESCRIPTION[lang].short, language_code: lang });
      await tg("setMyDescription", lang === "en" ? { description: DESCRIPTION.en.long } : { description: DESCRIPTION[lang].long, language_code: lang });
    }
  }
  let running = false;
  async function poll() {
    running = true;
    let warned = false;
    while (running) {
      try {
        const ups = await tg("getUpdates", { offset: store.offset || undefined, timeout: 25, allowed_updates: ["message", "callback_query"] }, 40_000);
        warned = false;
        for (const u of ups) {
          store.offset = u.update_id + 1;
          save();
          await handleUpdate(u).catch((e) => log("telegram: update failed", e.message));
        }
      } catch (e) {
        if (!warned) log("telegram: getUpdates failed", e.message, e.code === 409 ? "(another process polls this bot)" : "");
        warned = true;
        await new Promise((r) => setTimeout(r, e.code === 409 ? 30_000 : 5_000));
      }
    }
  }
  const stop = () => { running = false; };

  /** A message to every chat linked to this address (the training lab's morning session); `buttons` → inline keyboard. */
  async function sendTo(address, text, buttons = null) {
    let ok = false;
    for (const [chatId] of chatsOf(address)) ok = (await send(chatId, text, buttons ? { reply_markup: { inline_keyboard: buttons } } : {})) || ok;
    return ok;
  }
  /** A tap on an inline button: "feel|YYYY-MM-DD|1..5" from the lab's question after a session, "chk|YYYY-MM-DD|key|1..3" from the check before a run. */
  async function callback(q) {
    const chatId = String(q.message?.chat?.id ?? ""), chat = store.chats[chatId];
    const k = /^chk\|(\d{4}-\d{2}-\d{2})\|(legs|mood|pain|sleep)\|([1-3])$/.exec(q.data ?? "");
    if (k) return checkTap(q, chatId, chat, k);
    const m = /^feel\|(\d{4}-\d{2}-\d{2})\|([1-5])$/.exec(q.data ?? "");
    let label = null;
    if (m && chat && hooks.onFeel) for (const a of chat.addresses ?? []) {
      try { label = (await hooks.onFeel(a, m[1], Number(m[2])))?.label ?? label; } catch (e) { log("telegram: feel", e.message); }
    }
    await tg("answerCallbackQuery", { callback_query_id: q.id, text: label ? `Anotado: ${label}` : "No pude anotarlo" }).catch(() => {});
    if (label && q.message) {
      await tg("editMessageReplyMarkup", { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
      await send(chatId, `Anotado: <b>${label}</b>. El coach lo toma en cuenta para tus próximas sesiones.`);
    }
  }
  async function checkTap(q, chatId, chat, [, date, key, v]) {
    let out = null, err = null;
    if (chat && hooks.onCheck) for (const a of chat.addresses ?? []) {
      try { out = (await hooks.onCheck(a, date, key, Number(v))) ?? out; } catch (e) { err = e.message; log("telegram: check", e.message); }
    }
    await tg("answerCallbackQuery", { callback_query_id: q.id, text: out ? out.label : err && /another day/.test(err) ? "Ese chequeo ya pasó" : "No pude anotarlo" }).catch(() => {});
    if (!out || !q.message) return;
    await tg("editMessageReplyMarkup", { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: { inline_keyboard: out.done ? [] : out.buttons } }).catch(() => {});
    if (out.done && out.text) await send(chatId, out.text);
  }
  return { store, link, status, unlink, handleUpdate, tick, setup, poll, stop, send, sendTo, hooks };
}

/** A Bot API client. The token never appears in errors or logs. */
export function botApi(token) {
  return async function tg(method, params = {}, timeoutMs = 15_000) {
    let r, j;
    try {
      r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(params), signal: AbortSignal.timeout(timeoutMs) });
      j = await r.json().catch(() => ({}));
    } catch (e) { throw new Error(`${method}: ${String(e.message ?? e).split(token).join("***")}`); }
    if (!j.ok) {
      if (j.error_code === 429 && j.parameters?.retry_after && method === "sendMessage") {
        await new Promise((res) => setTimeout(res, j.parameters.retry_after * 1000));
        return tg(method, params, timeoutMs);
      }
      const err = new Error(`${method}: ${j.description ?? `HTTP ${r.status}`}`.split(token).join("***"));
      err.code = j.error_code ?? r.status;
      throw err;
    }
    return j.result;
  };
}

/**
 * Wires the bot into server.mjs: adds the /api/telegram routes to `api` and, when enabled, starts long polling and
 * the 60 s notification loop. `view(id)` and `db` are the server's own; `api` already holds the passport, events,
 * duels and sponsors handlers, which the bot calls in-process.
 */
export function startTelegram({ api, db, view, env = {}, dataDir, publicUrl, need, isG, noJudge }) {
  const token = process.env.TELEGRAM_BOT_TOKEN ?? env.TELEGRAM_BOT_TOKEN;
  const botName = process.env.TELEGRAM_BOT_USERNAME ?? env.TELEGRAM_BOT_USERNAME ?? "RunOrPayChileBot";
  const on = (k) => /^(1|true|yes)$/i.test(process.env[k] ?? "");
  const enabled = Boolean(token) && !on("NO_TELEGRAM") && (!noJudge || on("TELEGRAM_TEST"));
  const q = (o) => new URLSearchParams(o);
  const data = {
    // the 30 latest challenges (witness duty included) plus every challenge of a linked runner
    async challenges(addrs, { latest = true } = {}) {
      const ids = Object.keys(db.challenges).sort((a, b) => b - a);
      const pick = new Set(latest ? ids.slice(0, 30) : []);
      for (const id of ids) if (addrs.includes(db.challenges[id].runner)) pick.add(id);
      const list = [...pick];
      const rows = await Promise.all(list.map((id) => view(id).catch(() => view(id)).catch(() => null)));
      const out = rows.filter(Boolean).map((v) => slim(v, db.challenges[v.id]?.stamp?.id ?? null));
      out.failed = list.filter((_, i) => !rows[i]).map((id) => ({ id: Number(id), runner: db.challenges[id]?.runner }));
      return out;
    },
    sponsors: async (id) => (await api["GET /api/sponsors"]({}, q({ challenge: String(id) }))).sponsors ?? [],
    bets: async (id) => (api["GET /api/bets"] ? (await api["GET /api/bets"]({}, q({ challenge: String(id) }))).bets : null) ?? [],
    duels: (addr) => api["GET /api/duels"]({}, q({ address: addr })),
    events: (addr) => api["GET /api/events"]({}, q({ address: addr })),
    passport: (addr) => api["GET /api/passport"]({}, q({ address: addr })),
  };
  const bot = createBot({ tg: token ? botApi(token) : async () => { throw new Error("no token"); }, file: join(dataDir, "telegram.json"), url: publicUrl, botName, data, log: (...a) => console.log(new Date().toISOString(), ...a) });

  Object.assign(api, {
    "POST /api/telegram/link": async ({ address }) => {
      need(isG(address), "address must be a Stellar account (G...)");
      need(enabled, "the Telegram bot is not running on this server");
      return bot.link(address);
    },
    "GET /api/telegram/status": async (_b, qs) => {
      const address = qs.get("address");
      need(isG(address), "address must be a Stellar account (G...)");
      return { enabled, bot: botName, ...bot.status(address) };
    },
    "POST /api/telegram/unlink": async ({ address }) => {
      need(isG(address), "address must be a Stellar account (G...)");
      return { enabled, ...bot.unlink(address) };
    },
  });

  if (enabled) {
    bot.setup().catch((e) => console.error("telegram setup", e.message));
    bot.poll();
    setTimeout(() => bot.tick().catch((e) => console.error("telegram tick", e.message)), 10_000);
    setInterval(() => bot.tick().catch((e) => console.error("telegram tick", e.message)), TICK);
    console.log(`Telegram bot @${botName}: polling`);
  }
  return bot;
}
