// node --test server/telegram.test.mjs   (no network: the Bot API is mocked)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBot, facts, langOf, leftT, parseCommand, remindText, slim, statusText, toSend } from "./telegram.mjs";

const URL_ = "https://run.example";
const A = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const B = "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const NOW = 1_800_000_000;
const ch = (o = {}) => ({ id: 7, runner: A, witness: B, goal_m: 10000, proven_m: 4000, runs: 1, t_start: NOW - 5 * 86400, t_end: NOW + 2 * 86400, met: false, released: false, disputed: false, resolved: false, amount: 10, dest: "cause", event: null, stamp: null, ...o });
const keys = (l) => l.map((f) => f.key).sort();

test("language: Spanish unless Telegram says another language", () => {
  assert.equal(langOf({ language_code: "es" }), "es");
  assert.equal(langOf({ language_code: "es-419" }), "es");
  assert.equal(langOf({}), "es");
  assert.equal(langOf({ language_code: "en" }), "en");
  assert.equal(langOf({ language_code: "pt-br" }), "en");
});

test("commands parse with or without the bot's name", () => {
  assert.deepEqual(parseCommand("/start abc123"), { cmd: "start", arg: "abc123" });
  assert.deepEqual(parseCommand("/Estado@RunOrPayChileBot"), { cmd: "estado", arg: "" });
  assert.equal(parseCommand("hola"), null);
});

test("time left and the reminder text", () => {
  assert.equal(leftT(2 * 86400, "es"), "2 días");
  assert.equal(leftT(86400 + 4 * 3600, "es"), "1 día y 4 h");
  assert.equal(leftT(12 * 3600, "es"), "12 horas");
  assert.equal(leftT(1800, "en"), "30 min");
  const r = remindText(ch(), NOW, "es");
  assert.match(r, /^⏰ Te quedan 2 días y 6 km · ~3 km por día/);
  assert.match(r, /4 de 10 km probados/);
  assert.match(remindText(ch(), NOW, "en"), /2 days and 6 km left · ~3 km a day/);
});

test("slim keeps what the bot needs from view()", () => {
  const v = { id: 3, runner: A, witness: B, goal_m: 5000, proven_m: 5100, runs: 2, t_start: 1, t_end: 2, met: true, amount: "5", flags: { released: true }, destination: { kind: "pool" }, event: { name: "Parque" } };
  assert.deepEqual(slim(v, 9), { id: 3, runner: A, witness: B, goal_m: 5000, proven_m: 5100, runs: 2, t_start: 1, t_end: 2, met: true, released: true, disputed: false, resolved: false, amount: 5, dest: "pool", event: "Parque", stamp: 9 });
});

test("a new run: +km since the last snapshot", () => {
  const prev = { ch: { 7: { runs: 1, proven_m: 4000 } } };
  const l = facts(A, { challenges: [ch({ runs: 2, proven_m: 6500 })] }, prev, NOW, "es", URL_);
  const run = l.find((f) => f.key === "run:7:2");
  assert.ok(run);
  assert.match(run.text, /\+2,5 km · 6,5 de 10 km/);
  assert.match(run.text, /run\.example\/c\/7/);
  // same snapshot, nothing new
  assert.equal(facts(A, { challenges: [ch()] }, { ch: { 7: { runs: 1, proven_m: 4000 } } }, NOW, "es", URL_).some((f) => f.key.startsWith("run:")), false);
});

test("goal met, stake back, finisher stamp", () => {
  const l = facts(A, { challenges: [ch({ met: true, released: true, proven_m: 10200, runs: 3, stamp: 4 })] }, { ch: { 7: { runs: 3, proven_m: 10200 } } }, NOW, "en", URL_);
  assert.deepEqual(keys(l), ["back:7", "met:7", "stamp-fin:7"]);
  assert.match(l.find((f) => f.key === "met:7").text, /Goal met! 10 km on #7\. The judge returns your 10 USDC/);
  assert.match(l.find((f) => f.key === "back:7").text, /10 USDC from #7 are back/);
});

test("missed deadline, and the witness is asked to settle", () => {
  const c = ch({ t_end: NOW - 100, disputed: true });
  const runner = facts(A, { challenges: [c] }, { ch: {} }, NOW, "es", URL_);
  assert.ok(runner.find((f) => f.key === "miss:7").text.includes("Se venció el plazo de #7 con 4 de 10 km. Tus 10 USDC van a la causa."));
  const wit = facts(B, { challenges: [c] }, { ch: {} }, NOW, "es", URL_);
  assert.deepEqual(keys(wit), ["wit:7"]);
  assert.equal(wit[0].keep, true);
  assert.match(wit[0].text, /Eres testigo del desafío #7/);
  assert.deepEqual(facts(B, { challenges: [{ ...c, resolved: true }] }, null, NOW, "es", URL_), []);
});

test("reminders 48 h and 12 h before, only when km are left and the window was open", () => {
  const at = (s, o) => keys(facts(A, { challenges: [ch({ t_end: NOW + s, ...o })] }, { ch: { 7: { runs: 1, proven_m: 4000 } } }, NOW, "es", URL_));
  assert.deepEqual(at(3 * 86400), []);
  assert.deepEqual(at(40 * 3600), ["r48:7"]);
  assert.deepEqual(at(10 * 3600), ["r12:7"]);
  assert.deepEqual(at(10 * 3600, { proven_m: 10000 }), []);
  assert.deepEqual(at(40 * 3600, { t_start: NOW - 3600 }), []); // a 41 h challenge never gets the 48 h one
});

test("sponsors, duels, events and event stamps", () => {
  const st = {
    challenges: [ch({ t_end: NOW + 3 * 86400 })],
    sponsors: { 7: [{ contractId: "CSPON", sponsor: B, ratePerKm: 1, cap: 20, note: "¡vamos!" }] },
    duels: [{ id: "d1", creator: A, goal_m: 10000, stake: 5, t_end: NOW + 86400, sides: [{ runner: A, met: true }, { runner: B, met: false }], settled: true, outcome: "won" }],
    events: [{ id: 101, name: "Cerro <San> Cristóbal", organizer: A, code: "abc", public: false, organizerStamp: { id: 3 }, attendees: [{ runner: A }, { runner: B, stamped: { id: 2 } }] }],
  };
  const l = facts(A, st, { ch: { 7: { runs: 1, proven_m: 4000 } } }, NOW, "es", URL_);
  assert.deepEqual(keys(l), ["duel-acc:d1", "duel-set:d1", `ev-join:101:${B}`, "spon:CSPON", "stamp-org:101"]);
  assert.match(l.find((f) => f.key === "spon:CSPON").text, /GBBB…BBBB patrocina tu desafío #7: 1 USDC por km para la causa, hasta 20 USDC\.\n«¡vamos!»/);
  assert.match(l.find((f) => f.key === "duel-set:d1").text, /ganaste/);
  const join = l.find((f) => f.key.startsWith("ev-join")).text;
  assert.match(join, /Cerro &lt;San&gt; Cristóbal/);
  assert.match(join, /\/e\/101\?code=abc/);
  // B attended: an event stamp, and B lost the duel
  const lb = facts(B, st, null, NOW, "es", URL_);
  assert.deepEqual(keys(lb), ["duel-set:d1", "stamp-ev:101"]);
  assert.match(lb.find((f) => f.key === "duel-set:d1").text, /tu apuesta fue al rival/);
});

test("first look sends only actionable facts; later only what is not in the sent-log", () => {
  const l = [{ key: "met:1" }, { key: "r12:2", keep: true }, { key: "run:3:1" }];
  assert.deepEqual(toSend(l, new Set(), true).map((f) => f.key), ["r12:2"]);
  assert.deepEqual(toSend(l, new Set(["met:1"]), false).map((f) => f.key), ["r12:2", "run:3:1"]);
});

test("/estado lists running challenges with km left, time left and the link", () => {
  const txt = statusText(A, [ch(), ch({ id: 8, met: true }), ch({ id: 9, runner: B })], NOW, "es", URL_);
  assert.match(txt, /<b>#7<\/b> · 10 km hasta el/);
  assert.match(txt, /4 km probados · faltan 6 km · quedan 2 días · ~3 km\/día/);
  assert.match(txt, /run\.example\/c\/7/);
  assert.doesNotMatch(txt, /#8|#9/);
  assert.match(statusText(A, [], NOW, "en", URL_), /No challenges running/);
});

// ---------- the bot, driven with fake updates and a mocked Bot API ----------
function fakeBot(state = {}) {
  const sent = [];
  const tg = async (method, params) => { if (method === "sendMessage") sent.push(params); return true; };
  const data = {
    challenges: async () => Object.assign([...(state.challenges ?? [])], { failed: [] }),
    sponsors: async (id) => state.sponsors?.[id] ?? [],
    duels: async () => state.duels ?? [],
    events: async () => state.events ?? [],
    passport: async () => ({ totals: { proven_m: 23400, met: 3, challenges: 4, stamps: 5, streak: 2, events: 1 } }),
  };
  const bot = createBot({ tg, file: null, url: URL_, data, log: () => {}, now: () => NOW });
  return { bot, sent, state };
}
const msg = (text, lang = "es", chat = 424242) => ({ update_id: 1, message: { message_id: 1, chat: { id: chat, type: "private" }, from: { id: chat, username: "corredora", language_code: lang }, text } });

test("/start <code> links the chat; status and unlink follow", async () => {
  const { bot, sent } = fakeBot({ challenges: [ch()] });
  const { code, url } = bot.link(A);
  assert.equal(url, `https://t.me/RunOrPayChileBot?start=${code}`);
  assert.deepEqual(bot.status(A), { linked: false });
  await bot.handleUpdate(msg(`/start ${code}`));
  assert.match(sent.at(-1).text, /Listo: te avisaré aquí sobre la wallet <b>GAAA…AAAA<\/b>/);
  assert.equal(sent.at(-1).chat_id, 424242);
  assert.deepEqual(bot.status(A), { linked: true, username: "corredora" });
  // the code is single use
  await bot.handleUpdate(msg(`/start ${code}`, "en", 99));
  assert.match(sent.at(-1).text, /expired or was already used/);
  await bot.handleUpdate(msg("/estado"));
  assert.match(sent.at(-1).text, /faltan 6 km/);
  await bot.handleUpdate(msg("/pasaporte"));
  assert.match(sent.at(-1).text, /23,4 km probados · 3 de 4 metas cumplidas · 5 sellos · racha de 2/);
  await bot.handleUpdate(msg("/desvincular"));
  assert.deepEqual(bot.status(A), { linked: false });
  await bot.handleUpdate(msg("/estado"));
  assert.match(sent.at(-1).text, /no tiene una wallet vinculada/);
});

test("notifications: no replay on the first look, then each new fact once", async () => {
  const far = { t_end: NOW + 3 * 86400 };
  const { bot, sent, state } = fakeBot({ challenges: [ch({ id: 5, met: true, released: true, runs: 3, proven_m: 10000 }), ch(far)] });
  await bot.handleUpdate(msg(`/start ${bot.link(A).code}`, "en"));
  const before = sent.length;
  assert.equal(await bot.tick(), 0); // old news (challenge 5 met) is logged, not sent; 3 days left: no reminder yet
  assert.equal(sent.length, before);
  state.challenges = [state.challenges[0], ch({ ...far, runs: 2, proven_m: 7000 })];
  assert.equal(await bot.tick(), 1);
  assert.match(sent.at(-1).text, /Run proven on #7: \+3 km · 7 of 10 km/); // English: the chat's language
  assert.equal(await bot.tick(), 0); // nothing new, nothing sent
  // 40 h left with 3 km to go: the 48 h reminder, once
  state.challenges = [state.challenges[0], ch({ t_end: NOW + 40 * 3600, runs: 2, proven_m: 7000 })];
  assert.equal(await bot.tick(), 1);
  assert.match(sent.at(-1).text, /⏰ 1 day 16 h and 3 km left · ~1\.8 km a day/);
  assert.equal(await bot.tick(), 0);
  state.challenges = [state.challenges[0], ch({ t_end: NOW + 40 * 3600, runs: 3, proven_m: 10100, met: true })];
  state.sponsors = { 7: [{ contractId: "CX", sponsor: B, ratePerKm: 0.5, cap: 10, note: "" }] };
  assert.equal(await bot.tick(), 3);
  assert.equal(await bot.tick(), 0);
  const mine = Object.keys(bot.store.sent).map((k) => k.split("|")[1]).filter((k) => /:7(:|$)|CX/.test(k)).sort();
  assert.deepEqual(mine, ["met:7", "r48:7", "run:7:1", "run:7:2", "run:7:3", "spon:CX"]); // run:7:1 is the first look's baseline
});

test("someone backs the runner (YES bets only, not the runner's own)", () => {
  const st = {
    challenges: [ch({ t_end: NOW + 3 * 86400 })],
    bets: { 7: [{ contractId: "CBETY", side: "yes", amount: 3, bettor: B }, { contractId: "CBETN", side: "no", amount: 2, bettor: B }, { contractId: "CBETA", side: "yes", amount: 1, bettor: A }] },
  };
  const prev = { ch: { 7: { runs: 1, proven_m: 4000 } } };
  const l = facts(A, st, prev, NOW, "es", URL_);
  assert.deepEqual(keys(l).filter((k) => k.startsWith("bet:")), ["bet:CBETY"]);
  assert.match(l.find((f) => f.key === "bet:CBETY").text, /GBBB…BBBB apostó 3 USDC a que cumples #7\./);
  assert.match(facts(A, st, prev, NOW, "en", URL_).find((f) => f.key === "bet:CBETY").text, /bet 3 USDC that you make it on #7/);
});

test("a tap on the check before a run: the row gets its tick, the last tap clears the buttons and answers", async () => {
  const calls = [];
  const tg = async (method, params) => { calls.push([method, params]); return true; };
  const bot = createBot({ tg, file: null, url: URL_, data: {}, log: () => {}, now: () => NOW });
  bot.store.chats["777"] = { addresses: [A], lang: "es" };
  const answers = [{ done: false, label: "🦵 pesadas", buttons: [[{ text: "✅ Pesadas", callback_data: "x" }]] }, { done: true, label: "🩹 sin dolor", text: "🟡 Ojo: piernas pesadas." }];
  bot.hooks.onCheck = async (a, date, key, v) => { assert.equal(a, A); assert.equal(date, "2026-12-28"); return answers.shift(); };
  const tap = (data) => bot.handleUpdate({ update_id: 2, callback_query: { id: "q", data, message: { message_id: 9, chat: { id: 777 } } } });
  await tap("chk|2026-12-28|legs|3");
  assert.deepEqual(calls.map((c) => c[0]), ["answerCallbackQuery", "editMessageReplyMarkup"]);
  assert.equal(calls[1][1].reply_markup.inline_keyboard[0][0].text, "✅ Pesadas");
  calls.length = 0;
  await tap("chk|2026-12-28|pain|1");
  assert.deepEqual(calls.map((c) => c[0]), ["answerCallbackQuery", "editMessageReplyMarkup", "sendMessage"]);
  assert.deepEqual(calls[1][1].reply_markup.inline_keyboard, []);
  assert.match(calls[2][1].text, /piernas pesadas/);
});
