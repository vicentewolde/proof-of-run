// The public ranking: runners ranked by km proven on the run registry, with goals met and the goal streak.
//
//   GET /api/ranking?period=week|month|all[&event=<id>][&bounty=<id>][&address=G…][&limit=50]
//
// It reads the server's challenges (DATA_DIR/challenges.json) through view(), the same state the app shows, cached a
// minute per challenge. A challenge counts in a period when its window overlaps it. Addresses go out shortened: the
// ranking is public, like everything on Stellar, but the routes never are (only proofs reach the chain). With
// ?address=G…, that runner's row is marked `me`. ?event=<id> ranks the attendees of one event (a club's run);
// ?bounty=<id> the runners of one brand bounty.
//
// server.mjs registers rankingRoutes(...).api and calls route() for the page /r (web/dist/ranking.html).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { streak } from "../web/src/streak.js";

const PERIODS = { week: 7 * 86400, month: 30 * 86400, all: Infinity };
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");

/** Ranks runners from challenge views. Pure: `list` is [{ runner, proven_m, runs, met, t_start, t_end, event?, bounty?, stake? }]. */
export function rank(list, { period = "all", now = Date.now() / 1000, event = null, bounty = null, address = null, limit = 50 } = {}) {
  const since = Number.isFinite(PERIODS[period]) ? now - PERIODS[period] : 0;
  const by = new Map();
  for (const c of list) {
    if (!c?.runner) continue;
    const r = by.get(c.runner) ?? { runner: c.runner, km_m: 0, runs: 0, met: 0, challenges: 0, all: [] };
    by.set(c.runner, r);
    // the streak looks at the runner's whole history (staked goals only, as in the passport)
    if (!c.event && !c.bounty) r.all.push({ t_start: c.t_start, t_end: c.t_end, met: c.met, running: !c.met && now <= c.t_end });
    if (event != null && c.event?.id !== event) continue;
    if (bounty != null && c.bounty?.id !== bounty) continue;
    if (c.t_end < since || c.t_start > now) continue;
    r.km_m += c.proven_m ?? 0; r.runs += c.runs ?? 0; r.met += c.met ? 1 : 0; r.challenges += 1;
  }
  const rows = [...by.values()].filter((r) => r.challenges && (r.km_m > 0 || event != null || bounty != null))
    .map((r) => ({ runner: r.runner, km_m: r.km_m, runs: r.runs, met: r.met, challenges: r.challenges, streak: streak(r.all) }))
    .sort((a, b) => b.km_m - a.km_m || b.met - a.met || b.streak - a.streak || b.runs - a.runs);
  let place = 0, prev = null;
  const out = rows.map((r, i) => {
    if (!prev || r.km_m !== prev.km_m || r.met !== prev.met) place = i + 1; // ties share a place
    prev = r;
    return { rank: place, runner: short(r.runner), km_m: r.km_m, runs: r.runs, met: r.met, challenges: r.challenges, streak: r.streak, ...(address && r.runner === address ? { me: true } : {}) };
  });
  return {
    period, since: since ? Math.floor(since) : null, updated: new Date(now * 1000).toISOString(),
    totals: { runners: rows.length, km_m: rows.reduce((a, r) => a + r.km_m, 0), runs: rows.reduce((a, r) => a + r.runs, 0), met: rows.reduce((a, r) => a + r.met, 0) },
    rows: out.slice(0, limit), mine: address ? out.find((r) => r.me) ?? null : null,
  };
}

/**
 * `db` is the server's challenge store, `view(id)` one challenge's state (chain + escrow + event), `need(ok, msg)`
 * throws a 400. Views are cached 60 s per challenge and read six at a time.
 */
export function rankingRoutes({ db, view, need }) {
  const cache = new Map(); // id -> { at, v }
  let loading = null;
  async function views() {
    const ids = Object.keys(db.challenges), out = [], todo = [];
    for (const id of ids) {
      const hit = cache.get(id);
      if (hit && Date.now() - hit.at < 60_000) out.push(hit.v); else todo.push(id);
    }
    for (let i = 0; i < todo.length; i += 6) {
      const got = await Promise.all(todo.slice(i, i + 6).map((id) => view(id).then((v) => [id, v], () => [id, cache.get(id)?.v ?? null])));
      for (const [id, v] of got) { cache.set(id, { at: Date.now(), v }); out.push(v); }
    }
    return out.filter(Boolean).map((v) => ({ ...v, bounty: v.bounty ?? (db.challenges[v.id]?.bounty ? { id: db.challenges[v.id].bounty } : null) }));
  }
  const api = {
    "GET /api/ranking": async (_b, q) => {
      const period = q.get("period") ?? "week";
      need(Object.hasOwn(PERIODS, period), "period must be week, month or all");
      const num = (k) => { const v = q.get(k); if (v == null || v === "") return null; need(/^\d{1,9}$/.test(v), `${k} must be a number`); return Number(v); };
      const event = num("event"), bounty = num("bounty");
      const limit = Math.min(100, Math.max(1, Number(q.get("limit")) || 50));
      const address = q.get("address");
      loading ??= views().finally(() => { loading = null; });
      const list = await loading;
      const out = rank(list, { period, event, bounty, address: /^G[A-Z2-7]{55}$/.test(address ?? "") ? address : null, limit });
      const ev = event != null ? list.find((c) => c.event?.id === event)?.event : null;
      return { ...out, event: event != null ? { id: event, name: ev?.name ?? null } : null, bounty: bounty != null ? { id: bounty } : null };
    },
  };
  /** /r: the ranking page (web/dist/ranking.html), Open Graph in Spanish like the other shared pages. */
  function route(req, res, url, { root, publicUrl }) {
    if (!(req.method === "GET" && /^\/r\/?$/.test(url.pathname))) return false;
    const file = join(root, "web/dist/ranking.html");
    if (!existsSync(file)) { res.writeHead(404).end("ranking page not built (cd web && npx vite build)"); return true; }
    const title = "Ranking · Proof of Run", desc = "Corredores ordenados por km probados en Stellar con conocimiento cero. Todo es público en Stellar; la ruta no.";
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const tags = [["og:type", "website"], ["og:site_name", "Proof of Run"], ["og:title", title], ["og:description", desc], ["og:url", `${publicUrl}/r`]]
      .map(([k, c]) => `<meta property="${k}" content="${esc(c)}">`).concat([["description", desc], ["twitter:card", "summary"]].map(([k, c]) => `<meta name="${k}" content="${esc(c)}">`)).join("\n  ");
    const html = readFileSync(file, "utf8")
      .replace(/<meta (?:property="og:[^"]*"|name="(?:description|twitter:[^"]*)") content="[^"]*">\s*/g, "")
      .replace("</head>", () => `  ${tags}\n</head>`);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }).end(html);
    return true;
  }
  /** Every challenge's view (cached), for other modules (clubs.mjs). */
  const all = () => (loading ??= views().finally(() => { loading = null; }));
  return { api, route, all };
}
