// The coach chat in the training lab (#coach-v2): Claude as the owner's marathon coach, on top of the adaptive plan.
//
// POST /api/lab/chat   { token, address, message, lang }  → { reply, plan?: true (the plan changed), turns }
// POST /api/lab/chat/reset { token, address }             → { turns: 0 }
// POST /api/lab/chat/history { token, address }           → { messages: [{ role, text }] }
// POST /api/lab/interview/start  { token, address, focus? } → { interview }  about 10 questions Claude picks to sharpen
//                                                            the plan (what the watch cannot know)
// POST /api/lab/interview/answer { token, address, id, answer } → { interview }
// POST /api/lab/interview/finish { token, address }         → { summary, notes, applied, plan, view, log, prefs }
//      Claude reads the answers, keeps short facts about him (lab/athlete.json, shown to the coach chat from then on)
//      and changes the plan's preferences that the answers call for (the engine rebuilds the numbers).
//
// Claude never makes up the numbers: every figure comes from tools over server/coach-lab.mjs (athlete state from the
// runner's own Garmin data) and server/coach-plan.mjs (the plan). The only thing it can change is the plan's
// preferences (long-run day, rest days, hard days, max km), and the engine rebuilds the plan from them.
// Strava data never reaches it (Strava API Policy §5.3); the Garmin data is the owner's own, for his own use.
//
// The conversation is kept on the server (DATA_DIR/lab/chat.json) exactly as the API returned it, append-only, so
// thinking blocks replay unchanged; "New conversation" starts a fresh one (at most 60 messages per conversation).
// Raw fetch like server/coach-ai.mjs (the server has no Anthropic SDK dependency). Key: ANTHROPIC_API_KEY, never logged.
import { readFileSync, writeFileSync } from "node:fs";
import { STOP_TEXT } from "./ai-budget.mjs";
import { raceTime, trainingPaces } from "./coach-models.mjs";
import { join } from "node:path";

const MODEL = "claude-opus-5-5";
const MAX_TURNS = 60;
const MAX_ROUNDS = 8; // tool rounds per message
const DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const SYSTEM = `You are the personal marathon coach of one runner, inside the training lab of the app "Proof of Run".
His data comes from his own Garmin watch (runs, HRV, resting heart rate, sleep, Body Battery, stress, Garmin's VO2max) through the official Garmin Personal API. readiness.recovery is today's recovery score 0-100 (HRV, last night's sleep, resting HR, this morning's Body Battery and yesterday's stress, each vs his own 30-day normal); use it when he asks whether to train hard today. readiness.garminVo2 is Garmin's own VO2max (with its 8-week change): it usually reads higher than VDOT; compare trends, not numbers. Sessions carry feel (1 very easy … 5 very hard), which he reports after each one: weigh it with the score. Sleep and HRV exist only on nights he wore the watch to bed; some runners sleep without it on purpose. readiness.recovery.noWatch means last night had no watch: the morning resting HR and Body Battery were left out because without the watch they read falsely bad, so never call that a bad night and do not push him to wear it. The plan does not change today's hard session after one bad morning (he is ready for it; it gets a caution and he goes by feel), only after two in a row; tomorrow's can change. effortCheck compares the effort he types on the watch after each run (rpe 1-10) with what heart-rate zones and training effect say (expected); a negative gap means he rates runs easier than they were. He is learning to use the scale: effort = how hard the session was in absolute terms, feel = how his body responded compared with what he expected for that session. When it helps, point out a run where his answer and the watch disagree. crossTraining is everything else on his watch (gym = strength, bike, swim, walks, hikes) for the last 7 and 28 days: it is part of the load (CTL/ATL/TSB) too, the gym with a floor because heart rate misses leg work. A gym day in the plan has gym.done when the watch has a strength session that day. readiness.check is his 10-second check before today's run on Telegram (legs, mood, pain, sleep: 1 good … 3 bad; pain 2 = a niggle, 3 = it hurts) with the verdict: stop (pain: the day became rest), easy, trim (fewer reps) or go; if he reports pain, never push him to run through it.
His training plan is made and adapted by a deterministic engine (phases, weekly volume, key sessions at Daniels VDOT paces, adjustments for HRV, resting HR, fatigue and missed sessions). You are the coach who reads it, explains it and talks it through with him.

How you work:
- Get every number from the tools before you use it. Never invent paces, distances, dates or predictions. If a tool does not have it, say so.
- You can change only the plan's preferences (long-run day, rest days, hard-session days, maximum weekly km, strength sessions a week, days he cannot run) with set_preferences; the engine then rebuilds the plan. Before changing anything, say what you will change; after, report what moved using the tool's answer. You cannot edit single sessions: if he wants that, explain the closest preference or tell him to just swap the days himself this week.
- Be honest about the goal: compare the goal's VDOT with his current fitness and say plainly when it is a stretch, with a checkpoint (for example a half-marathon time by a date) that would keep it alive.
- For marathon times prefer the models that use his own fade (vdot-now-personal, riegel-personal) and goal.halfNeededS; quote the backtest error when he asks how sure a prediction is. Predictions describe today's fitness, not race day: say what would move them (volume, long runs, a tune-up race).
- Safety first: pain that changes how he runs, chest pain, dizziness or illness means stop and see a professional; you are not a doctor. Never push through red HRV or a resting HR well above his usual.
- Make the predictions sharper by asking: when get_questions has something, or a race or a marathon block looks odd (a race far off its prediction, a marathon with little training, a gap in the data), ask him one short question at a time (was it all-out? heat, hills, illness, an injury?) and save the answer with note_race. Don't interrogate: at most one question per answer, after you have answered what he asked.
- Marathon race-day predictions depend on preparation as much as on fitness: use get_marathon_history (fade model and projection) and tie the time to the weekly km he actually runs in the last 16 weeks.
- How he felt counts: the watch asks him effort (RPE) and feel after each run. A rising RPE at the same pace and HR, or several "weak" runs, is fatigue before the numbers show it; heat (temperature, dew point) explains a high HR. Read the reps of his quality sessions with get_workouts before judging a workout.
- Days he cannot run (a trip, work, family): add them with set_preferences.away (pass his whole list: get_season shows the current one in prefs.away). His calendar's travel days come in by themselves.
- Strength: the plan puts 2 gym sessions a week (30 min) on easy days or after a hard session, 1 in the taper, none in race week. Explain it simply when asked: legs and core, heavy and few reps, no soreness before key runs.
- When he wants to rethink the plan as a whole, suggest the "Entrevista" button: ten questions, then the plan adapts.
- How he did against the plan: get_sessions groups each day's runs into one session (he often records the warm-up, the set and the cool-down as separate activities) and scores it 0–100 against what was planned (km, reps, rep length, pace vs the plan's range, how even the reps were, warm-up/cool-down). Use it when he asks how a workout went or whether he is completing the plan; explain the score from its parts, and say plainly when a set was too fast (a threshold run faster than threshold is a different, harder session).
- Short answers: a few sentences or a short list. Paces as m:ss/km, distances in km, dates with the weekday. Answer in the language of his message (he usually writes in Spanish, Chilean).`;

const TOOLS = [
  { name: "get_athlete_state", description: "Current fitness and form from his Garmin data since 2022: VDOT today (heart rate × pace of his recent runs, calibrated to his own races, with ± error), race times it predicts for 5K/10K/half/marathon, his races and how well the model predicted each (backtest), his personal marathon fade exponent, a 12-week fitness trend, Daniels paces, marathon prediction range, goal and its VDOT gap, weeks to the race, fitness/fatigue/form (CTL/ATL/TSB), HRV readiness and resting HR, weekly km for the last 8 weeks, longest run in 30 days, and his last 10 runs.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "get_plan_week", description: "The plan for one week, day by day (type, km, pace range in s/km, structure, done km, adjustments). offset 0 = this week, 1 = next week, -1 = last week.", input_schema: { type: "object", properties: { offset: { type: "integer", minimum: -4, maximum: 40 } }, required: ["offset"], additionalProperties: false } },
  { name: "get_season", description: "The whole plan to race day, one line per week: start date, phase (base, build, specific, taper), target km, long run km, cutback flag. Plus the plan's peak, starting volume and preferences.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "get_adjustments", description: "The automatic adjustments the engine made recently (after each Garmin sync) and why: short week, fitness change, missed key session, low HRV, high resting HR, fatigue.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "set_preferences", description: "Change the plan's preferences; the engine rebuilds the plan. Days are 0 = Sunday … 6 = Saturday. Only pass what changes.", input_schema: { type: "object", properties: {
    longDay: { type: "integer", minimum: 0, maximum: 6 }, restDays: { type: "array", items: { type: "integer", minimum: 0, maximum: 6 }, maxItems: 5 },
    qualityDays: { type: "array", items: { type: "integer", minimum: 0, maximum: 6 }, maxItems: 2 }, maxKm: { type: ["integer", "null"], minimum: 20, maximum: 200 },
    strength: { type: "integer", minimum: 0, maximum: 3, description: "Strength (gym) sessions a week, placed by the engine on easy days or after a hard session" },
    away: { type: "array", maxItems: 20, description: "ALL the days he cannot run that he told you (this list replaces his previous one; calendar blocks are added by themselves). The engine makes them rest days and shrinks those weeks.", items: { type: "object", properties: { from: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, to: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, why: { type: "string", maxLength: 80 } }, required: ["from", "to"], additionalProperties: false } } }, additionalProperties: false } },
  { name: "race_equivalents", description: "Daniels equivalent race times (5K, 10K, half, marathon) and training paces for a VDOT. Use it for checkpoints (e.g. which half-marathon time a marathon goal needs) instead of estimating.", input_schema: { type: "object", properties: { vdot: { type: "number", minimum: 30, maximum: 85 } }, required: ["vdot"], additionalProperties: false } },
  { name: "get_marathon_history", description: "His marathons and how each was prepared (16-week block: mean and peak weekly km, runs, long runs ≥ 28 km, longest run, minutes in HR zones 4–5), the race before each that set his fitness, his fade exponent k for each, the fade model (k against block km), and the race-day projection for his goal race: planned block km, k, finish time with today's fitness and with his best fitness of the last two years, the half-marathon he needs for the goal, and finish times for blocks of 40–90 km/week. Also the notes he gave about races.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "get_workouts", description: "His sessions read from the Garmin FIT files: quality sessions (intervals, tempo, fartlek) with every rep (distance, time, pace, avg/max HR) and the recoveries; and for any run on a given date: the effort (RPE 1–10) and feel he chose on the watch, training effect, power, ascent, aerobic decoupling (Pa:HR %), and the weather at the start (temperature, dew point). Pass date for one day, or nothing for the latest quality sessions plus 14-day effort/feel.", input_schema: { type: "object", properties: { date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" } }, additionalProperties: false } },
  { name: "get_questions", description: "What the model still needs from him: races it predicts badly (≥ 4 % off) where it does not know whether he ran all-out. Ask him one at a time, in plain words.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "note_race", description: "Save what he told you about one run: whether it was a race at full effort (all_out true counts it to calibrate predictions; false removes it), with an optional short note (heat, hills, illness, pacing someone, little training). The predictions and the plan update at once.", input_schema: { type: "object", properties: {
    date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, all_out: { type: "boolean" }, note: { type: "string", maxLength: 300 } }, required: ["date", "all_out"], additionalProperties: false } },
  { name: "get_sessions", description: "His sessions of the last days against the plan: each day's planned session (type, km, steps, pace range) with that day's runs grouped as one session (each run's role: warmup, set, cooldown), the reps read from the FIT file, a quality score 0–100 with its parts (volume, reps, repDist, pace with dev %, consistency, warmCool, decoupling), status (done, missed, pending, extra = ran on a rest day, moved = run on a nearby day) and the adherence (sessions planned / done / missed, mean score).", input_schema: { type: "object", properties: { days: { type: "integer", minimum: 1, maximum: 42 } }, additionalProperties: false } },
  { name: "sync_garmin", description: "Pull the last 10 days from Garmin now (new runs are normally picked up within 15 minutes) and let the plan adapt. Use when he says he just ran and get_sessions does not show it.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
];

const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const dayOut = (d) => ({ date: d.date, weekday: DOW[new Date(`${d.date}T00:00:00Z`).getUTCDay()], type: d.type, title: d.title, km: d.km ?? 0, pace: d.pace ?? null, steps: d.steps?.length ? d.steps : undefined, doneKm: d.doneKm, adapted: d.adapted });

/** The tools, over the lab (labRoutes' state/plan/setPrefs/auto). Pure data out, small. */
export function coachTools(lab) {
  return {
    get_athlete_state: () => {
      const s = lab.state();
      return { fitness: s.fitness && { vdot: s.fitness.vdot, se: s.fitness.se, source: s.fitness.source, paces: s.fitness.paces, raceTimesTodayS: s.fitness.races, runsUsed: s.fitness.runsUsed, hr: s.fitness.hr, marathonExponent: s.fitness.kPersonal, races: s.fitness.calibration, backtest: s.fitness.backtest, trend: s.fitness.trend?.slice(-12) },
        prediction: s.prediction && { low: s.prediction.low, median: s.prediction.median, high: s.prediction.high, models: s.prediction.estimates.map((e) => ({ model: e.model, s: Math.round(e.s), k: e.k })) },
        goal: s.goal, race: s.race, load: s.load && { ctl: s.load.ctl, atl: s.load.atl, tsb: s.load.tsb, basis: s.load.basis }, readiness: s.readiness, volume: s.volume, guards: s.guards, recentRuns: s.recent };
    },
    get_plan_week: ({ offset = 0 } = {}) => {
      const { plan, view } = lab.plan();
      if (!plan) return { error: "no plan yet: he needs a race date and a fitness anchor" };
      const i = plan.weeks.findIndex((w) => w.start === view.week.start) + offset;
      const w = plan.weeks[i];
      if (!w) return { error: "that week is outside the plan" };
      return { start: w.start, phase: w.phase, targetKm: w.targetKm, cutback: w.cut, weeksToRace: plan.weeks.length - 1 - i, days: w.days.map(dayOut), goalPaceS: plan.goalPaceS };
    },
    get_season: () => {
      const { plan, prefs } = lab.plan();
      if (!plan) return { error: "no plan yet" };
      return { race: plan.race, peakKm: plan.peakKm, startKm: plan.startKm, vdot: plan.vdot, goalPaceS: plan.goalPaceS, prefs, weeks: plan.weeks.map((w) => ({ start: w.start, phase: w.phase, targetKm: w.targetKm, longKm: w.longKm, cutback: w.cut })) };
    },
    get_adjustments: () => ({ log: lab.plan().log }),
    set_preferences: (p) => {
      const before = lab.plan();
      const after = lab.setPrefs(p ?? {});
      const next = (o) => o.plan?.weeks?.[1]?.days?.map((d) => `${DOW[new Date(`${d.date}T00:00:00Z`).getUTCDay()].slice(0, 3)} ${d.type} ${d.km ?? 0}`) ?? [];
      return { prefs: after.prefs, peakKm: after.plan?.peakKm, nextWeekBefore: next(before), nextWeekAfter: next(after) };
    },
    race_equivalents: ({ vdot }) => {
      const hms = (x) => { x = Math.round(x); const h = Math.floor(x / 3600), m = Math.floor((x % 3600) / 60), q = x % 60; return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(q).padStart(2, "0")}`; };
      return { vdot, times: { "5k": hms(raceTime(vdot, 5000)), "10k": hms(raceTime(vdot, 10000)), half: hms(raceTime(vdot, 21097.5)), marathon: hms(raceTime(vdot, 42195)) }, pacesSPerKm: trainingPaces(vdot) };
    },
    get_marathon_history: () => { const s = lab.state(); return { fade: s.fitness?.fade ?? null, notes: lab.raceNotes() }; },
    get_workouts: ({ date } = {}) => {
      const s = lab.state();
      if (!date) return { workouts: s.workouts, feel14d: s.feel, fitFilesRead: s.fitCoverage };
      const fit = lab.fit(), runs = lab.activities().filter((r) => r.date === date);
      if (!runs.length) return { error: `no run on ${date}` };
      return { runs: runs.map((r) => ({ km: Math.round(r.distM / 100) / 10, paceS: Math.round((r.movingS ?? r.durS) / (r.distM / 1000)), avgHr: r.avgHr, fit: fit[r.id] && !fit[r.id].err ? (({ profile, at, ...x }) => x)(fit[r.id]) : null })) };
    },
    get_questions: () => ({ questions: lab.questions() }),
    note_race: ({ date, all_out, note }) => {
      const before = lab.state().fitness;
      const saved = lab.noteRace({ date, allOut: all_out, note });
      const after = lab.state().fitness;
      return { saved, vdotBefore: before?.vdot, vdotAfter: after?.vdot, racesUsed: after?.calibration?.length };
    },
    get_sessions: ({ days = 14 } = {}) => {
      if (!lab.sessions) return { error: "no sessions" };
      const today = lab.today?.() ?? new Date().toISOString().slice(0, 10), from = lab.daysAgo?.(Math.min(days, 42) - 1) ?? new Date(Date.now() - (Math.min(days, 42) - 1) * 86400_000).toISOString().slice(0, 10);
      const ss = lab.sessions(from, today);
      const done = ss.filter((x) => x.status === "done" && x.score != null);
      return { sessions: ss, adherence: { planned: ss.filter((x) => ["done", "missed"].includes(x.status)).length, done: ss.filter((x) => x.status === "done").length, missed: ss.filter((x) => x.status === "missed").length, meanScore: done.length ? Math.round(done.reduce((a, x) => a + x.score, 0) / done.length) : null } };
    },
    sync_garmin: async () => { const g = await lab.auto(); return g ? { lastSync: g.lastSync, runs: g.counts?.runs } : { error: "Garmin is not configured" }; },
  };
}

/**
 * @param {{ dataDir: string, Bad: typeof Error, lab?: object, allow: (b: object) => object | void, isOwner?: (a: string) => boolean,
 *   daily?: number, key: () => string | null, fetchImpl?: typeof fetch }} o
 * allow(b) returns the signed-in runner's lab (server/coach-lab.mjs): each runner has his own coach, conversation and
 * interview in his lab folder. Everyone but the owner gets `daily` coach calls a day (the owner's API key pays them).
 */
export function chatRoutes({ dataDir, Bad, lab: only, allow, isOwner = () => true, daily = 30, key, budget = null, fetchImpl = fetch }) {
  const fail = (msg, status = 502) => Object.assign(new Bad(msg), { status });
  const coaches = new WeakMap();
  const coachFor = (b) => { const L = allow(b) ?? only; let c = coaches.get(L); if (!c) { c = coachOf(L); coaches.set(L, c); } return c; };
  /** One more coach call today for this runner, or a clear 429. */
  const spend = (b, c) => {
    const stop = budget?.check(b?.address); // the month's money (server/ai-budget.mjs), before the daily count
    if (stop) throw fail(STOP_TEXT[stop], 429);
    if (isOwner(b?.address)) return;
    const day = new Date().toISOString().slice(0, 10), u = c.usage();
    const used = u.day === day ? u.n : 0;
    if (used >= daily) throw fail("You used all of today's coach messages. Back tomorrow!", 429);
    c.saveUsage({ day, n: used + 1 });
  };

  function coachOf(lab) {
  const dir = lab.dir ?? join(dataDir, "lab");
  const file = join(dir, "chat.json");
  const read = () => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return []; } };
  const save = (m) => writeFileSync(file, JSON.stringify(m));
  const usage = () => { try { return JSON.parse(readFileSync(join(dir, "usage.json"), "utf8")); } catch { return {}; } };
  const saveUsage = (u) => writeFileSync(join(dir, "usage.json"), JSON.stringify(u));
  const tools = coachTools(lab);
  let busy = false;
  const notesBlock = () => { const n = lab.athleteNotes?.()?.notes ?? []; return n.length ? [{ type: "text", text: `What he told you in his interviews (facts the watch does not know):\n- ${n.join("\n- ")}` }] : []; };

  async function call(messages) {
    const apiKey = key();
    if (!apiKey) throw fail("The coach needs ANTHROPIC_API_KEY on the server.", 409);
    const r = await fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01", "anthropic-beta": "server-side-fallback-2026-07-01" },
      body: JSON.stringify({
        model: MODEL, max_tokens: 16000,
        thinking: { type: "adaptive" }, output_config: { effort: "medium" },
        fallbacks: "default", // if a safety classifier declines, the API retries on a fallback model by itself
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }, ...notesBlock()],
        tools: TOOLS, messages,
      }),
      signal: AbortSignal.timeout(120_000),
    }).catch((e) => { console.error("coach-chat fetch", e.name); throw fail("The coach did not answer. Try again in a minute."); });
    const j = await r.json().catch(() => ({}));
    budget?.record(lab.address, MODEL, j?.usage);
    if (!r.ok) {
      console.error("coach-chat", r.status, j?.error?.type ?? "", String(j?.error?.message ?? "").slice(0, 200));
      throw fail(r.status === 429 || r.status === 529 ? "The coach is busy right now. Try again in a minute." : "The coach is not available right now.");
    }
    return j;
  }

  async function chat(b) {
    const text = String(b.message ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").trim().slice(0, 2000);
    if (!text) throw new Bad("message required");
    if (busy) throw fail("The coach is still answering your last message.", 409);
    busy = true;
    try {
      let messages = read();
      if (messages.length >= MAX_TURNS) messages = []; // a fresh conversation (append-only within one)
      const today = lab.today?.() ?? new Date().toISOString().slice(0, 10);
      messages.push({ role: "user", content: [{ type: "text", text: `[${today}, ${DOW[new Date(`${today}T00:00:00Z`).getUTCDay()]}] ${text}` }] });
      let changed = false, reply = "";
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const j = await call(messages);
        messages.push({ role: "assistant", content: j.content ?? [] }); // as returned: thinking blocks replay unchanged
        if (j.stop_reason === "refusal") { reply = "No puedo ayudar con eso aquí."; break; }
        const uses = (j.content ?? []).filter((c) => c.type === "tool_use");
        reply = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n").trim() || reply;
        if (j.stop_reason !== "tool_use" || !uses.length) break;
        const results = await Promise.all(uses.map(async (u) => {
          try {
            const fn = tools[u.name];
            if (!fn) return { type: "tool_result", tool_use_id: u.id, content: "unknown tool", is_error: true };
            const out = await fn(u.input ?? {});
            if (u.name === "set_preferences" || u.name === "sync_garmin") changed = true;
            return { type: "tool_result", tool_use_id: u.id, content: JSON.stringify(out) };
          } catch (e) { return { type: "tool_result", tool_use_id: u.id, content: String(e.message ?? e).slice(0, 300), is_error: true }; }
        }));
        messages.push({ role: "user", content: results }); // every result of the round in one message
      }
      save(messages);
      return { reply: reply || "…", plan: changed, turns: messages.length };
    } finally { busy = false; }
  }

  // ---------- the interview: ~10 questions Claude picks, then the plan adapts to the answers ----------
  async function forced(system, prompt, tool) {
    const apiKey = key();
    if (!apiKey) throw fail("The coach needs ANTHROPIC_API_KEY on the server.", 409);
    const r = await fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 16000, thinking: { type: "adaptive" }, output_config: { effort: "medium" }, system: `${system}\nAnswer only by calling the tool ${tool.name}, once.`, tools: [tool], messages: [{ role: "user", content: prompt }] }),
      signal: AbortSignal.timeout(120_000),
    }).catch((e) => { console.error("coach-interview fetch", e.name); throw fail("The coach did not answer. Try again in a minute."); });
    const j = await r.json().catch(() => ({}));
    budget?.record(lab.address, MODEL, j?.usage);
    if (!r.ok) { console.error("coach-interview", r.status, j?.error?.type ?? "", String(j?.error?.message ?? "").slice(0, 200)); throw fail("The coach is not available right now."); }
    const use = (j.content ?? []).find((c) => c.type === "tool_use" && c.name === tool.name);
    if (!use) throw fail("The coach did not answer. Try again in a minute.");
    return use.input;
  }
  const ASK = { name: "ask_questions", description: "The interview: the questions to ask him, in order.", input_schema: { type: "object", properties: {
    intro: { type: "string", description: "One or two sentences, in Spanish (Chile, tú), saying why you ask" },
    questions: { type: "array", minItems: 8, maxItems: 12, items: { type: "object", properties: {
      q: { type: "string", description: "The question, short, in Spanish (tú)" },
      why: { type: "string", description: "Half a sentence: what it changes in the plan" },
      options: { type: "array", maxItems: 6, items: { type: "string" }, description: "Quick answers to tap, when the question has natural ones (he can always write his own)" } },
      required: ["q", "why"], additionalProperties: false } } }, required: ["intro", "questions"], additionalProperties: false } };
  const APPLY = { name: "apply_interview", description: "What the interview changes.", input_schema: { type: "object", properties: {
    notes: { type: "array", maxItems: 20, items: { type: "string", maxLength: 200 }, description: "Short facts about him to remember from now on (the whole list: keep the earlier notes that still hold, drop what he corrected). Spanish." },
    prefs: { ...TOOLS.find((t) => t.name === "set_preferences").input_schema, description: "Only the preferences the answers call for; leave out what stays. away: his whole list of days off." },
    summary: { type: "string", description: "To him, in Spanish (tú), 3–6 short lines: what you understood and what changes in the plan and why. No numbers you were not given." } },
    required: ["notes", "summary"], additionalProperties: false } };
  const contextNow = () => {
    const s = tools.get_athlete_state(), season = tools.get_season(), week = tools.get_plan_week({ offset: 0 });
    return JSON.stringify({ today: lab.today?.() ?? new Date().toISOString().slice(0, 10), state: { fitness: s.fitness && { vdot: s.fitness.vdot, paces: s.fitness.paces }, goal: s.goal, race: s.race, load: s.load, readiness: s.readiness, volume: s.volume, recentRuns: s.recentRuns },
      season: season.error ? null : { peakKm: season.peakKm, prefs: season.prefs, weeks: season.weeks?.slice(0, 6) }, thisWeek: week.error ? null : week.days, calendar: lab.calendar?.()?.blocks ?? [], notes: lab.athleteNotes?.()?.notes ?? [], lastInterview: lab.interview?.()?.done ? lab.interview().qa : null });
  };
  const COACH = "You are the personal marathon coach of one runner (app Proof of Run). His Garmin data and the plan engine are summarized below. Speak Spanish (Chile, tú), simply.";
  async function interviewStart(b) {
    if (busy) throw fail("The coach is busy, try again in a moment.", 409);
    busy = true;
    try {
      const focus = String(b.focus ?? "").slice(0, 300);
      const out = await forced(COACH, `${contextNow()}\n\nHe wants to adapt his plan${focus ? ` (he says: "${focus}")` : ""}. Interview him: about 10 questions that would most improve the plan and that his watch cannot answer — how his body responds (injuries, niggles, what hurts after which sessions), sleep, work and family schedule, which days and hours he can really train, trips and events coming up, which sessions he enjoys or dreads, terrain and heat where he runs, gym access and experience, nutrition and fuelling on long runs, stress, his real motivation and the goal that matters most, how he felt in his last races. Don't ask what the data above already says. Mix open questions and quick-tap ones. Not a form: a coach who knows him.`, ASK);
      const iv = { at: new Date().toISOString(), intro: out.intro, questions: out.questions.slice(0, 12).map((x, i) => ({ id: i + 1, q: x.q, why: x.why, options: (x.options ?? []).slice(0, 6) })), answers: {}, done: false };
      lab.saveInterview(iv);
      return { interview: iv };
    } finally { busy = false; }
  }
  function interviewAnswer(b) {
    const iv = lab.interview();
    if (!iv || iv.done) throw new Bad("no open interview");
    const id = Number(b.id);
    if (!iv.questions.some((x) => x.id === id)) throw new Bad("unknown question");
    iv.answers[id] = String(b.answer ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 1000);
    lab.saveInterview(iv);
    return { interview: iv };
  }
  async function interviewFinish(b) {
    const iv = lab.interview();
    if (!iv || iv.done) throw new Bad("no open interview");
    const qa = iv.questions.map((x) => ({ q: x.q, a: iv.answers[x.id] || "(sin respuesta)" }));
    if (!qa.some((x) => x.a !== "(sin respuesta)")) throw new Bad("answer at least one question");
    if (busy) throw fail("The coach is busy, try again in a moment.", 409);
    busy = true;
    try {
      const out = await forced(COACH, `${contextNow()}\n\nHis answers to your interview:\n${JSON.stringify(qa)}\n\nDecide what changes. The engine makes the numbers (paces from his current fitness, volume rules): you can only change the preferences (longDay, restDays, qualityDays: 0 = Sunday … 6 = Saturday; maxKm; strength 0–3; away: every day he said he cannot run, as dates from today on). Keep what still fits. Be careful with injuries: less volume (maxKm) or fewer hard days, and tell him to see a professional if something hurts while running.`, APPLY);
      const notes = (out.notes ?? []).map((x) => String(x).slice(0, 200)).filter(Boolean);
      lab.saveAthleteNotes(notes);
      const prefs = out.prefs && Object.keys(out.prefs).length ? out.prefs : null;
      const after = prefs ? lab.setPrefs(prefs) : lab.plan();
      lab.saveInterview({ ...iv, done: true, qa, summary: out.summary, applied: prefs, finishedAt: new Date().toISOString() });
      return { summary: out.summary, notes, applied: prefs, ...after };
    } finally { busy = false; }
  }

  const visible = () => read().flatMap((m) => {
    const t = (Array.isArray(m.content) ? m.content : []).filter((c) => c.type === "text").map((c) => c.text).join("\n").trim();
    if (!t) return [];
    return [{ role: m.role, text: m.role === "user" ? t.replace(/^\[\d{4}-\d\d-\d\d, \w+\] /, "") : t }];
  });

  return { chat, interviewStart, interviewAnswer, interviewFinish, visible, save, usage, saveUsage, lab };
  }

  return {
    "POST /api/lab/chat": async (b) => { const c = coachFor(b); spend(b, c); return c.chat(b); },
    // the owner's view of what the AI cost this month (who → USD), from server/ai-budget.mjs
    "POST /api/lab/ai-usage": async (b) => { allow(b); if (!isOwner(b?.address)) throw fail("only the owner sees the AI spend", 403); return budget?.summary() ?? null; },
    "POST /api/lab/chat/reset": async (b) => { coachFor(b).save([]); return { turns: 0 }; },
    "POST /api/lab/chat/history": async (b) => ({ messages: coachFor(b).visible().slice(-30) }),
    "POST /api/lab/interview/start": async (b) => { const c = coachFor(b); spend(b, c); return c.interviewStart(b); },
    "POST /api/lab/interview/answer": async (b) => coachFor(b).interviewAnswer(b),
    "POST /api/lab/interview/finish": async (b) => { const c = coachFor(b); spend(b, c); return c.interviewFinish(b); },
    "POST /api/lab/interview": async (b) => { const c = coachFor(b); return { interview: c.lab.interview(), notes: c.lab.athleteNotes().notes }; },
  };
}

/**
 * Claude's short review of one finished session (server/sessions.mjs evaluate() + weather, readiness, his notes), in
 * Spanish (Chile, tú): 2–4 sentences, from the numbers given only. One call per session, cached by the lab.
 */
export function sessionReviewer({ key, budget = null, fetchImpl = fetch }) {
  return async ({ session, weather, readiness, notes, who = null }) => {
    const apiKey = key();
    if (!apiKey || budget?.check(who)) return null; // over budget: the session keeps its score, without the text
    const r = await fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: MODEL, max_tokens: 1500, output_config: { effort: "low" },
        system: "You are a runner's marathon coach. You get one training session: what the plan asked (type, km, steps, pace range in s/km) and what he ran that day, grouped as one session (his warm-up, set and cool-down may be separate watch activities), with a quality score 0-100 and its parts (pace dev is % off the plan's range: negative = faster). Write him 2-4 short sentences in Spanish (Chile, tú): whether he did the session, what went well, the one thing to adjust next time (e.g. a set too fast for its purpose, uneven reps, a short warm-up), using only the numbers given (paces as m:ss/km). Heat or low readiness can explain a slow pace. session.feel is how hard he said it felt (1 very easy, 2 easy, 3 fair, 4 hard, 5 very hard), watchRpe the effort he typed on the watch (1-10): if an easy session felt hard, or a quality one felt very hard while on pace, say what it may mean (fatigue, sleep, heat) and what to do. session.ranOriginal: that morning the plan eased the day to an easy run, but he ran the session he had got ready for; it is judged as that one: do not scold him for not running easy. session.likeDate: he ran a workout on a day planned easy (insteadOf); it is judged as the plan's key session with the same reps: speak of it as that workout. No greeting, no score repeated as a number, no emojis.",
        messages: [{ role: "user", content: JSON.stringify({ session, weather, readiness, notes }) }],
      }),
      signal: AbortSignal.timeout(60_000),
    });
    const j = await r.json().catch(() => ({}));
    budget?.record(who, MODEL, j?.usage);
    if (!r.ok) throw new Error(`review ${r.status} ${j?.error?.type ?? ""}`);
    return (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n").trim() || null;
  };
}
