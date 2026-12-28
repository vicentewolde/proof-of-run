// What the AI costs the owner, and where it stops. Every Claude call on the server (the lab's coach chat, its session
// reviews, the public plan on /api/coach/plan) records its real token usage here; before a call, `check` says whether
// it may run. The owner is never stopped (his key, his choice) but is counted. Everyone else stops when:
//   what everyone but the owner spent this month reaches AI_MONTHLY_USD (his own use never locks his friends out), or that runner's own month reaches AI_PERSON_MONTHLY_USD;
//   the public plan (no login) also stops when today's public spend reaches AI_PUBLIC_DAILY_USD.
// Prices: USD per million tokens [input, output, cache read]; a cache write is 1.25 × input.
import { readFileSync, writeFileSync } from "node:fs";

const PRICE = { "claude-opus-5-5": [4, 20, 0.2], "claude-sonnet-5-5": [2, 10, 0.2] };

/** What one response cost, from its `usage`. */
export function costOf(model, u) {
  const [i, o, r] = PRICE[model] ?? PRICE["claude-opus-5-5"];
  if (!u) return 0;
  const n = (x) => (Number.isFinite(x) ? x : 0);
  return (n(u.input_tokens) * i + n(u.output_tokens) * o + n(u.cache_read_input_tokens) * r + n(u.cache_creation_input_tokens) * i * 1.25) / 1e6;
}

/**
 * @param {{ file?: string | null, monthlyUsd?: number, personUsd?: number, publicDailyUsd?: number, isOwner?: (who: string) => boolean, now?: () => number }} o
 */
export function aiBudget({ file = null, monthlyUsd = 10, personUsd = 2, publicDailyUsd = 0.5, isOwner = () => false, now = () => Date.now() } = {}) {
  let mem = null;
  const load = () => { if (mem) return mem; try { mem = JSON.parse(readFileSync(file, "utf8")); } catch { mem = {}; } return mem; };
  const today = () => new Date(now()).toISOString().slice(0, 10);
  /** The current month's numbers (a new month or day starts from zero). */
  function state() {
    const s = load(), d = today(), m = d.slice(0, 7);
    if (s.month !== m) Object.assign(s, { month: m, usd: 0, others: 0, who: {}, calls: 0 });
    if (s.day !== d) Object.assign(s, { day: d, publicUsd: 0, dayUsd: 0 });
    return s;
  }
  /** null when the call may run, else why not: "month" | "person" | "public". */
  function check(who) {
    if (who && isOwner(who)) return null;
    const s = state();
    if ((s.others ?? 0) >= monthlyUsd) return "month";
    if (who === "public") return s.publicUsd >= publicDailyUsd ? "public" : null;
    return (s.who[who ?? "?"] ?? 0) >= personUsd ? "person" : null;
  }
  function record(who, model, usage) {
    const c = costOf(model, usage);
    if (!(c > 0)) return 0;
    const s = state(), k = who ?? "?";
    s.usd += c; s.dayUsd += c; s.calls += 1;
    s.who[k] = (s.who[k] ?? 0) + c;
    if (k === "public") s.publicUsd += c;
    if (!isOwner(k)) s.others = (s.others ?? 0) + c;
    if (file) try { writeFileSync(file, JSON.stringify(s)); } catch (e) { console.error("ai-budget save", e.message); }
    return c;
  }
  const r2 = (x) => Math.round(x * 100) / 100;
  /** For the owner: this month so far, today, and the caps. */
  function summary() {
    const s = state();
    return { month: s.month, usd: r2(s.usd), others: r2(s.others ?? 0), today: r2(s.dayUsd), calls: s.calls, caps: { monthlyUsd, personUsd, publicDailyUsd },
      who: Object.entries(s.who).map(([k, v]) => ({ who: k.length > 12 ? `${k.slice(0, 4)}…${k.slice(-4)}` : k, usd: r2(v) })).sort((a, b) => b.usd - a.usd) };
  }
  return { check, record, summary };
}

/** The message a stopped runner reads. */
export const STOP_TEXT = {
  month: "The AI coach reached this month's limit. It is back on the 1st; the plan, the scores and Telegram keep working.",
  person: "You used this month's AI coach allowance. It is back on the 1st; the plan, the scores and Telegram keep working.",
  public: "The AI plan is resting until tomorrow. Try again then.",
};
