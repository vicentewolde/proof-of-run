// Proof of Run for AI agents (an AgentPey agent, Claude, any MCP client): read-only tools plus "prepare to sign".
//
//   GET  /.well-known/run-or-pay.json   the manifest: network, contracts, endpoints with examples, the signing rule
//   GET  /api/agent                     the same manifest
//   POST /api/mcp                       a small MCP server (JSON-RPC 2.0 over HTTP, "streamable HTTP" without SSE):
//                                       initialize, ping, tools/list, tools/call
//
// Tools: get_challenge, get_passport, list_events, suggest_goal (coach v0 from web/src/coach.js, run here) and
// prepare_sponsor, which calls the existing POST /api/sponsors handler in-process and returns its UNSIGNED Trustless
// Work deploy transaction. The rule for every write: the agent prepares, the human signs in their own wallet. Agents
// never hold keys and this module never signs, sends or stores anything.
//
// No auth (read-only, testnet). Rate limit per IP: 60 calls a minute on these routes, 10 prepare_sponsor calls every
// 10 minutes (each one asks Trustless Work to build a transaction). CORS is open so browser agents can call it.
//
// server.mjs: `const agent = agentRoutes({...})` after the other routes are in `api`, then `if (agent.route(req, res,
// url)) return;` before its own dispatcher.
import { suggestChallenges, summarizeHistory } from "../web/src/coach.js";

const NAME = "run-or-pay";
const VERSION = "0.1.0";
const PASSPHRASE = "Test SDF Network ; September 2015";
const MINUTE = 60_000;

/** Coach v0 input from whatever an agent has: the coach summary (weeklyKm…), or raw Strava summary activities. */
export function normalizeSummary(input, nowSec = Math.floor(Date.now() / 1000)) {
  if (input == null) return null;
  if (Array.isArray(input)) return summarizeHistory(input.slice(0, 400), nowSec); // Strava summary activities
  if (typeof input !== "object") throw new Error("summary must be an object (or an array of Strava activities)");
  if (Array.isArray(input.activities)) return summarizeHistory(input.activities.slice(0, 400), nowSec);
  const num = (x, max) => (Number.isFinite(Number(x)) ? Math.min(max, Math.max(0, Number(x))) : 0);
  const w = Array.isArray(input.weeklyKm) ? input.weeklyKm.slice(-8).map((x) => num(x, 1000)) : null;
  if (!w || !w.length) throw new Error("summary.weeklyKm: up to 8 weekly totals in km, oldest first, the last one is the most recent 7 days");
  const weeklyKm = [...Array(8 - w.length).fill(0), ...w].map((x) => Math.round(x * 10) / 10);
  const rIn = Array.isArray(input.weeklyRuns) ? input.weeklyRuns.slice(-8).map((x) => Math.round(num(x, 50))) : null;
  // without run counts, assume one run per active week (and more on bigger weeks, ~8 km a run)
  const weeklyRuns = rIn && rIn.length ? [...Array(8 - rIn.length).fill(0), ...rIn] : weeklyKm.map((k) => (k > 0 ? Math.max(1, Math.round(k / 8)) : 0));
  const runCount = Number.isInteger(input.runCount) ? Math.max(0, input.runCount) : weeklyRuns.reduce((a, b) => a + b, 0);
  const last4 = weeklyKm.slice(-4), sorted = [...last4].sort((a, b) => a - b);
  let streakWeeks = 0;
  for (let i = 7; i >= 0 && weeklyRuns[i] > 0; i--) streakWeeks++;
  const r1 = (x) => Math.round(x * 10) / 10;
  return {
    weeklyKm, weeklyRuns,
    avgWeeklyKm4: r1(last4.reduce((a, b) => a + b, 0) / 4),
    medianWeeklyKm4: r1((sorted[1] + sorted[2]) / 2),
    bestWeekKm: Math.max(...weeklyKm),
    longestRunKm: num(input.longestRunKm, 500),
    runCount, runsPerWeek: r1(runCount / 8),
    typicalPaceSecPerKm: Number.isFinite(Number(input.typicalPaceSecPerKm)) ? Number(input.typicalPaceSecPerKm) : null,
    activeWeeks: weeklyRuns.filter((n) => n > 0).length, streakWeeks,
    lastRunSec: null,
    daysSinceLastRun: Number.isInteger(input.daysSinceLastRun) ? Math.max(0, input.daysSinceLastRun) : null,
  };
}

/**
 * @param {object} o
 * @param {object} o.api        the server's route table (read at call time, so routes added later show up too)
 * @param {string} o.publicUrl  o.registry  o.usdcIssuer
 * @param {() => string} o.judge        the judge's public key
 * @param {() => string|null} o.stamps  the stamps contract id, if any
 * @param {typeof Error} o.Bad  the server's 400 error; anything else is reported as "upstream error"
 * @param {(e: Error) => string} o.explain  turns a Soroban/Trustless Work error into a readable line
 */
export function agentRoutes({ api, publicUrl, registry, registries = [], usdcIssuer, judge, stamps, Bad, explain = (e) => e.message }) {
  const q = (o) => new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)]));
  const toolError = (msg) => Object.assign(new Error(msg), { tool: true });
  const callRoute = async (key, b, qs) => {
    const fn = api[key];
    if (!fn) throw toolError(`${key} is not available on this server`);
    try { return await fn(b ?? {}, qs ?? new URLSearchParams(), null); }
    catch (e) { throw toolError(e instanceof Bad ? e.message : `upstream error: ${explain(e).slice(0, 300)}`); }
  };

  // ---------- the tools ----------
  const TOOLS = [
    {
      name: "get_challenge",
      description: "One running challenge from the on-chain registry: goal, km proven with zero-knowledge proofs, runs, deadline, stake (USDC in a Trustless Work escrow), where the stake goes if missed, and a progress digest (km left, days left, km per day). Public data; routes are never stored anywhere.",
      inputSchema: { type: "object", properties: { id: { type: "integer", minimum: 1, description: "Challenge id (the number in /c/<id>)" } }, required: ["id"], additionalProperties: false },
      annotations: { readOnlyHint: true, openWorldHint: false },
      run: async ({ id }) => {
        if (!Number.isInteger(id) || id < 1) throw toolError("id must be a positive integer");
        const v = await callRoute("GET /api/challenge", {}, q({ id }));
        const now = Date.now() / 1000, left = Math.max(0, v.goal_m - v.proven_m), days = Math.max(0, (v.t_end - now) / 86400);
        const status = v.flags?.released ? "met_and_released" : v.met ? "met" : v.flags?.resolved ? "missed_and_settled" : now > v.t_end ? "missed" : "running";
        return {
          progress: {
            status, km_goal: v.goal_m / 1000, km_proven: Math.round(v.proven_m) / 1000, km_left: Math.round(left) / 1000,
            pct: Math.min(100, Math.round((v.proven_m / v.goal_m) * 1000) / 10), runs: v.runs,
            deadline: new Date(v.t_end * 1000).toISOString(), days_left: Math.round(days * 10) / 10,
            km_per_day_needed: status === "running" && days > 0 ? Math.round((left / 1000 / Math.max(days, 1)) * 10) / 10 : null,
            stake_usdc: v.amount != null ? Number(v.amount) : null, if_missed: v.destination?.kind ?? null,
          },
          url: `${publicUrl}/c/${v.id}`,
          challenge: v,
        };
      },
    },
    {
      name: "get_passport",
      description: "A runner's passport: their challenges on this server (met / missed / running), streak, totals and soulbound stamps on Stellar (finisher, event attendance, organizer). Read-only.",
      inputSchema: { type: "object", properties: { address: { type: "string", pattern: "^G[A-Z2-7]{55}$", description: "The runner's Stellar account (G...)" } }, required: ["address"], additionalProperties: false },
      annotations: { readOnlyHint: true, openWorldHint: false },
      run: async ({ address }) => ({ ...(await callRoute("GET /api/passport", {}, q({ address: address ?? "" }))), url: `${publicUrl}/p/${address}` }),
    },
    {
      name: "list_events",
      description: "Races and social runs an address organizes or joined: name, place, dates, distance, stake per runner (club pool), attendee count. Invite codes are left out: an agent that needs one asks the human.",
      inputSchema: { type: "object", properties: { address: { type: "string", pattern: "^G[A-Z2-7]{55}$", description: "Stellar account (G...)" } }, required: ["address"], additionalProperties: false },
      annotations: { readOnlyHint: true, openWorldHint: false },
      run: async ({ address }) => {
        const list = await callRoute("GET /api/events", {}, q({ address: address ?? "" }));
        return { events: list.map(({ code: _code, ...ev }) => ({ ...ev, url: ev.public ? `${publicUrl}/e/${ev.id}` : null })) };
      },
    },
    {
      name: "suggest_goal",
      description: "Coach v0: three challenge options (comfortable, push, stretch) with km, days and a suggested stake, from aggregated training numbers only. Pass `summary` with `weeklyKm` (up to 8 weekly totals in km, oldest first, the last one is the most recent 7 days) and optionally weeklyRuns, runCount, daysSinceLastRun; or pass Strava summary activities as `summary.activities`. No GPS, no routes. Without a summary it returns beginner goals.",
      inputSchema: {
        type: "object",
        properties: {
          summary: {
            type: "object",
            properties: {
              weeklyKm: { type: "array", items: { type: "number" }, maxItems: 8 },
              weeklyRuns: { type: "array", items: { type: "integer" }, maxItems: 8 },
              runCount: { type: "integer" }, daysSinceLastRun: { type: "integer" }, longestRunKm: { type: "number" }, typicalPaceSecPerKm: { type: "number" },
              activities: { type: "array", description: "Strava summary activities (sport_type, distance, moving_time, start_date)" },
            },
          },
          lang: { type: "string", enum: ["es", "en"], default: "en" },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
      run: async ({ summary, lang }) => {
        let s;
        try { s = normalizeSummary(summary); } catch (e) { throw toolError(e.message); }
        const r = suggestChallenges(s, lang === "es" ? "es" : "en");
        return { ...r, basedOn: s ? { weeklyKm: s.weeklyKm, runCount: s.runCount, avgWeeklyKm4: s.avgWeeklyKm4, bestWeekKm: s.bestWeekKm } : null, createAt: publicUrl };
      },
    },
    {
      name: "prepare_sponsor",
      description: "Prepares a per-km sponsorship of a challenge: `sponsor` pledges `ratePerKm` USDC for each km the runner proves, up to `cap` USDC, to the challenge's cause; what is not used goes back to the sponsor. Returns the UNSIGNED Trustless Work escrow deploy transaction (base64 XDR, Stellar testnet). Nothing is signed, sent or stored: the sponsor (a human) signs it in their own wallet. Easiest for the human: open the returned `url` and press Sponsor.",
      inputSchema: {
        type: "object",
        properties: {
          challengeId: { type: "integer", minimum: 1 },
          sponsor: { type: "string", pattern: "^G[A-Z2-7]{55}$", description: "The sponsor's Stellar account (the human who will sign)" },
          ratePerKm: { type: "number", exclusiveMinimum: 0, maximum: 100, description: "USDC per km proven" },
          cap: { type: "integer", minimum: 1, maximum: 1000, description: "Most USDC the cause can receive (the deposit)" },
        },
        required: ["challengeId", "sponsor", "ratePerKm", "cap"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      limit: { n: 10, ms: 10 * MINUTE },
      run: async ({ challengeId, sponsor, ratePerKm, cap }) => {
        const r = await callRoute("POST /api/sponsors", { challengeId, sponsor, ratePerKm, cap });
        return {
          unsignedTransaction: r.unsignedTransaction, engagementId: r.engagementId, network: "testnet", networkPassphrase: PASSPHRASE,
          signer: sponsor, signedByServer: false,
          url: `${publicUrl}/c/${challengeId}`,
          nextSteps: [
            "1. The sponsor signs unsignedTransaction in their own wallet (Varial / Freighter, testnet). The agent never signs.",
            "2. POST /api/tw/send {signedXdr} → the escrow's contractId.",
            "3. POST /api/sponsors/fund {contractId, sponsor} → another unsigned transaction (the deposit of `cap` USDC): the sponsor signs it, then POST /api/tw/send.",
            "4. POST /api/sponsors/confirm {contractId, note?} → the pledge is listed on the challenge and the judge settles it when the challenge ends.",
            `Or simply: send the human to ${publicUrl}/c/${challengeId}, which does all of this with two wallet signatures.`,
          ],
        };
      },
    },
  ];
  const byName = new Map(TOOLS.map((t) => [t.name, t]));
  const listed = TOOLS.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations }));

  // ---------- the manifest ----------
  const DOCUMENTED = {
    "GET /api/config": ["Network config: registry, judge, witness, causes, USDC issuer, max stake.", "GET /api/config"],
    "GET /api/challenge": ["One challenge: goal, km proven, runs, deadline, stake, escrow flags, judge decision.", "GET /api/challenge?id=12"],
    "GET /api/challenges": ["The latest challenges on this server, optionally for one runner or witness.", "GET /api/challenges?address=G..."],
    "GET /api/recent": ["Public board: totals and the latest challenges (cached a minute).", "GET /api/recent"],
    "GET /api/passport": ["A runner's passport: challenges, streak, stamps on chain.", "GET /api/passport?address=G..."],
    "GET /api/events": ["Events an address organizes or joined.", "GET /api/events?address=G..."],
    "GET /api/event": ["One event (public, or with its invite code).", "GET /api/event?id=3&code=abcdefghjk"],
    "GET /api/sponsors": ["Per-km pledges on a challenge, or counts for several.", "GET /api/sponsors?challenge=12"],
    "GET /api/duel": ["A 1-to-1 duel (needs its code).", "GET /api/duel?id=2&code=..."],
    "GET /api/duels": ["Duels of an address.", "GET /api/duels?address=G..."],
    "POST /api/coach/plan": ["AI coach: a day-by-day plan from aggregated numbers (5 per IP every 10 min; 503 if not set up).", 'POST /api/coach/plan {"lang":"en","options":[{"key":"comfortable","km":15,"days":7},{"key":"push","km":17,"days":7},{"key":"stretch","km":19,"days":7}],"summary":{"weeklyKm":[10,12,0,14,15,13,16,18]}} (options: the three from suggest_goal)'],
    "POST /api/sponsors": ["Write, prepare only: the UNSIGNED sponsor escrow deploy (the sponsor signs).", 'POST /api/sponsors {"challengeId":12,"sponsor":"G...","ratePerKm":1,"cap":20}'],
    "POST /api/sponsors/fund": ["Write, prepare only: the UNSIGNED deposit of the cap.", 'POST /api/sponsors/fund {"contractId":"C...","sponsor":"G..."}'],
    "POST /api/sponsors/confirm": ["After the human signed and funded it: lists the pledge on the challenge; the judge settles it at the end.", 'POST /api/sponsors/confirm {"contractId":"C...","note":"Go!"}'],
    "POST /api/tw/send": ["Relays a transaction the human already signed to Trustless Work.", 'POST /api/tw/send {"signedXdr":"AAAA..."}'],
  };
  const SKIP = /^GET \/api\/(agent|strava|telegram)/;
  function manifest() {
    const endpoints = Object.entries(DOCUMENTED).filter(([k]) => api[k]).map(([k, [description, example]]) => {
      const [method, path] = k.split(" ");
      return { method, path, description, example };
    });
    // read routes added by other modules (a leaderboard, bounties…) are listed too, without a description
    const more = Object.keys(api).filter((k) => k.startsWith("GET /api/") && !DOCUMENTED[k] && !SKIP.test(k)).map((k) => k.slice(4));
    return {
      schema: "run-or-pay/agent-manifest/v1",
      name: "Proof of Run",
      description: "Stake USDC on a running goal and prove every run with a zero-knowledge proof on Stellar. The route never leaves the runner's phone; the chain only learns km. Met: the stake comes back. Missed: it goes to a cause or the club pool. Friends and brands can sponsor per km for a cause.",
      url: publicUrl,
      network: { name: "testnet", passphrase: PASSPHRASE, rpc: "https://soroban-testnet.stellar.org", horizon: "https://horizon-testnet.stellar.org" },
      // registry: where new challenges open; registries: every one the app reads (a challenge id is base + its id on chain)
      contracts: { registry: registry, registries: registries.map((r) => ({ key: r.key, contract: r.contract, circuit: r.circuit, idBase: r.base })), stamps: stamps() ?? null, escrow: "Trustless Work single-release escrows, one per challenge / pledge", usdc: { code: "USDC", issuer: usdcIssuer } },
      judge: judge(),
      signing: {
        rule: "Agents never hold keys. Every write returns an UNSIGNED transaction (base64 XDR) that the human signs in their own wallet; this server never signs for a user.",
        wallets: ["Varial (Freighter)", "any Stellar wallet that signs testnet XDR"],
      },
      privacy: "Run proofs carry km and time window only: no GPS, no route, no heart rate. The coach tools take weekly totals, never activities' tracks.",
      mcp: {
        endpoint: `${publicUrl}/api/mcp`, transport: "JSON-RPC 2.0 over HTTP POST (MCP streamable HTTP, JSON responses, no SSE)",
        methods: ["initialize", "ping", "tools/list", "tools/call"],
        tools: listed.map((t) => ({ name: t.name, description: t.description.split(". ")[0] + "." })),
        example: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_challenge", arguments: { id: 1 } } },
      },
      endpoints,
      otherReadEndpoints: more,
      pages: { challenge: "/c/<id>", passport: "/p/<G...>", event: "/e/<id>?code=…", duel: "/d/<id>?code=…", organizations: "/empresas" },
      limits: { perIpPerMinute: 60, prepareSponsorPer10Min: 10, auth: "none (read-only, testnet)" },
      related: { agentpey: "https://agentpey.com (identity credentials and payments for AI agents on Stellar)", verning: "https://verning.cl (race certificates)" },
      source: "https://github.com/vicentewolde/proof-of-run",
    };
  }

  // ---------- JSON-RPC ----------
  const rpcErr = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
  async function rpc(msg, ip) {
    if (!msg || typeof msg !== "object" || Array.isArray(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcErr(msg?.id, -32600, "invalid request: expected a JSON-RPC 2.0 object");
    const { id, method, params = {} } = msg;
    if (id === undefined) return null; // a notification (notifications/initialized…): nothing to answer
    const ok = (result) => ({ jsonrpc: "2.0", id, result });
    switch (method) {
      case "initialize":
        return ok({
          protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-06-18",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: NAME, title: "Proof of Run", version: VERSION },
          instructions: "Read-only tools for Proof of Run (Stellar testnet) plus prepare_sponsor, which returns an UNSIGNED transaction for the human to sign. Never ask a user for a secret key.",
        });
      case "ping": return ok({});
      case "tools/list": return ok({ tools: listed });
      case "tools/call": {
        const tool = byName.get(params?.name);
        if (!tool) return rpcErr(id, -32602, `unknown tool: ${params?.name}`);
        const args = params.arguments ?? {};
        if (typeof args !== "object" || Array.isArray(args)) return rpcErr(id, -32602, "arguments must be an object");
        if (tool.limit && !allow(`${tool.name}:${ip}`, tool.limit.n, tool.limit.ms)) {
          return ok({ content: [{ type: "text", text: `rate limit: ${tool.limit.n} ${tool.name} calls every ${tool.limit.ms / MINUTE} minutes` }], isError: true });
        }
        try {
          const data = await tool.run(args);
          return ok({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, isError: false });
        } catch (e) {
          if (!e.tool) console.error("mcp", tool.name, e.message);
          return ok({ content: [{ type: "text", text: e.tool ? e.message : "internal error" }], isError: true });
        }
      }
      default: return rpcErr(id, -32601, `method not found: ${method}`);
    }
  }

  // ---------- rate limit, HTTP ----------
  const hits = new Map(); // key -> [timestamps]
  function allow(key, n, ms) {
    const now = Date.now(), times = (hits.get(key) ?? []).filter((t) => now - t < ms);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 10 * MINUTE)) hits.delete(k);
    if (times.length >= n) { hits.set(key, times); return false; }
    times.push(now); hits.set(key, times);
    return true;
  }
  const ipOf = (req) => String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() || req.socket?.remoteAddress || "?";
  const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "content-type, accept, mcp-protocol-version, mcp-session-id" };
  const json = (res, status, out) => res.writeHead(status, { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(out, null, status === 200 && out?.schema ? 2 : 0));
  async function readJson(req) {
    let s = "";
    for await (const chunk of req) { s += chunk; if (s.length > 200_000) throw Object.assign(new Error("body too large"), { code: -32600 }); }
    try { return JSON.parse(s); } catch { throw Object.assign(new Error("parse error: invalid JSON"), { code: -32700 }); }
  }

  const PATHS = new Set(["/.well-known/run-or-pay.json", "/api/agent", "/api/mcp"]);
  /** Serves the agent routes; returns false for any other path. */
  function route(req, res, url) {
    if (!PATHS.has(url.pathname)) return false;
    if (req.method === "OPTIONS") { res.writeHead(204, CORS).end(); return true; }
    const ip = ipOf(req);
    if (!allow(`all:${ip}`, 60, MINUTE)) { json(res, 429, { error: "rate limit: 60 requests a minute" }); return true; }
    if (url.pathname !== "/api/mcp") {
      if (req.method !== "GET") json(res, 405, { error: "GET only" });
      else json(res, 200, manifest());
      return true;
    }
    if (req.method !== "POST") { json(res, 405, rpcErr(null, -32600, "POST a JSON-RPC 2.0 message (see /.well-known/run-or-pay.json)")); return true; }
    (async () => {
      let msg;
      try { msg = await readJson(req); } catch (e) { return json(res, 400, rpcErr(null, e.code ?? -32700, e.message)); }
      if (Array.isArray(msg)) return json(res, 400, rpcErr(null, -32600, "batches are not supported: send one message per request"));
      const out = await rpc(msg, ip);
      if (out === null) return res.writeHead(202, CORS).end();
      json(res, 200, out);
    })().catch((e) => { console.error("mcp", e.message); if (!res.headersSent) json(res, 500, rpcErr(null, -32603, "internal error")); });
    return true;
  }

  return { route, manifest, rpc, tools: listed };
}
