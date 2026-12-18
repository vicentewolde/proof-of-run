// The runner passport: every challenge, event and stamp of one Stellar account, for the public page /p/<G...>.
//
//   GET /api/passport?address=G...   challenges (from this server's db + chain), on-chain stamps (STAMPS_CONTRACT,
//                                    read by simulation), events (DATA_DIR/events.json), totals. Cached 30 s per address.
//   GET /p/<G...>                    web/dist/passport.html with Open Graph tags and the passport as #boot JSON.
//
// server.mjs wires it in with passport({ ... }), passing what it already has (db, view, ...), so nothing is duplicated.
import { editions, medalOf } from "./events.mjs";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Account, BASE_FEE, Contract, TransactionBuilder, nativeToScVal, rpc, scValToNative, StrKey, Address } from "@stellar/stellar-sdk";
import { NETWORK, server } from "../web/src/registry.js";
import { streak } from "../web/src/streak.js";

const TTL = 30_000;
export const STAMP_KINDS = { 1: "finisher", 2: "event", 3: "organizer", 4: "bounty", 5: "result" }; // 5: official race result (server/results.mjs)

/** bigint -> number, so everything is plain JSON. */
function plain(v) {
  if (typeof v === "bigint") return Number(v);
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object" && v.constructor === Object) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

/** One read-only call to a Soroban contract, by simulation (nothing is signed or sent). */
async function simulate(contract, source, method, args) {
  const tx = new TransactionBuilder(new Account(source, "0"), { fee: BASE_FEE, networkPassphrase: NETWORK })
    .addOperation(new Contract(contract).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${method}: ${sim.error}`);
  return plain(scValToNative(sim.result.retval));
}

/** The stamps an account holds in the stamps contract: stamps_of(owner) -> Vec<u64>, then get(id) -> Stamp. */
async function readStamps(contract, source, owner) {
  const ids = await simulate(contract, source, "stamps_of", [new Address(owner).toScVal()]);
  const out = await Promise.all((ids ?? []).map((id) =>
    simulate(contract, source, "get", [nativeToScVal(BigInt(id), { type: "u64" })]).catch(() => null)));
  return out.filter(Boolean).map((s) => ({
    id: Number(s.id), owner: s.owner, kind: Number(s.kind), kindName: STAMP_KINDS[Number(s.kind)] ?? "stamp", ref_id: Number(s.ref_id),
    title: String(s.title ?? ""), date: Number(s.date), issuer: s.issuer, revoked: Boolean(s.revoked),
  }));
}

/** events.json, tolerant: { events: { id: {...} } }, { id: {...} }, or an array of events with an id each. */
function readEvents(dataDir, address) {
  const file = join(dataDir, "events.json");
  if (!existsSync(file)) return [];
  let raw;
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch { return []; }
  let list = raw?.events ?? raw;
  list = Array.isArray(list) ? list.map((e, i) => [e?.id ?? i, e]) : list && typeof list === "object" ? Object.entries(list) : [];
  const out = [];
  for (const [id, e] of list) {
    if (!e || typeof e !== "object") continue;
    const att = e.attendees;
    const mine = Array.isArray(att) ? att.find((a) => a === address || a?.address === address || a?.runner === address) : att?.[address];
    const organizer = typeof e.organizer === "string" ? e.organizer : e.organizer?.address;
    const organized = organizer === address;
    if (!mine && !organized) continue;
    const a = mine && typeof mine === "object" ? mine : {};
    const sec = (v) => (v == null ? null : typeof v === "number" ? (v > 1e12 ? Math.floor(v / 1000) : v) : Math.floor(Date.parse(v) / 1000) || null);
    out.push({
      id: String(e.id ?? id), name: String(e.name ?? e.title ?? `#${id}`), kind: e.kind ?? null, starts: sec(e.starts), ends: sec(e.ends),
      distance_m: Number(e.distance_m) || null, place: e.place ?? null, organizer: organizer ?? null,
      role: organized ? (mine ? "both" : "organizer") : "attendee",
      challengeId: a.challengeId != null ? Number(a.challengeId) : null, stamped: Boolean(a.stamped),
      medal: e.attendees ? medalOf(e) : null, edition: Array.isArray(att) && mine ? editions(e).get(address) ?? null : null,
      count: Array.isArray(att) ? att.length : null, organizerName: null,
    });
  }
  return out.sort((x, y) => (y.starts ?? 0) - (x.starts ?? 0));
}

/** settled / met / missed / running, in one word. */
function outcome(v, now = Date.now() / 1000) {
  if (v.flags?.released) return "released";
  if (v.flags?.resolved) return "missed";
  if (v.flags?.disputed) return "missed";
  if (v.met) return "met";
  if (now > v.t_end) return "missed";
  return "running";
}

/**
 * @param {object} o
 * @param {{challenges: object}} o.db        the server's challenge store
 * @param {(id) => Promise<object>} o.view   the state of one stored challenge
 * @param {() => string} o.source            any funded account, used as the simulation source
 * @param {string} o.dataDir  o.root  o.publicUrl
 * @param {typeof Error} o.Bad               the server's 400 error
 */
export function passport({ db, view, source, dataDir, root, publicUrl, Bad }) {
  const STAMPS = process.env.STAMPS_CONTRACT || null;
  const cache = new Map(); // address -> { at, p }

  async function build(address) {
    const ids = Object.entries(db.challenges).filter(([, m]) => m.runner === address).map(([id]) => id).sort((a, b) => b - a);
    // one retry: the RPC sometimes drops a read, and a passport missing a challenge would be cached for 30 s
    const rows = await Promise.all(ids.map((id) => view(id).catch(() => view(id)).catch(() => null)));
    const failed = ids.filter((_, i) => !rows[i]).map(Number);
    const challenges = rows.filter((v) => v && v.runner === address).map((v) => ({
      id: v.id, goal_m: v.goal_m, sport: v.sport ?? "run", goal: v.goal ?? null, proven_m: v.proven_m, runs: v.runs, t_start: v.t_start, t_end: v.t_end, met: Boolean(v.met || v.flags?.released),
      released: Boolean(v.flags?.released), missed: outcome(v) === "missed", status: outcome(v), amount: v.amount != null ? Number(v.amount) : null,
      destination: v.destination?.kind ?? null, escrow: v.escrow, created: db.challenges[v.id]?.at ?? null,
    }));
    let stamps = [], stampsError = null;
    if (STAMPS) {
      try { stamps = (await readStamps(STAMPS, source(), address)).filter((s) => !s.revoked); }
      catch (e) { stampsError = e.message.slice(0, 200); }
    }
    const events = readEvents(dataDir, address);

    // the book: on-chain stamps first, then met challenges and events with no stamp minted yet ("verified")
    const byCh = new Map(challenges.map((c) => [c.id, c]));
    const byEv = new Map(events.map((e) => [e.id, e]));
    const book = stamps.map((s) => {
      const c = s.kind === 1 ? byCh.get(s.ref_id) : null, e = s.kind === 2 || s.kind === 3 ? byEv.get(String(s.ref_id)) : null;
      return { kind: s.kindName, onchain: true, stampId: s.id, ref: s.ref_id, title: e?.name || s.title || (c ? `#${c.id}` : ""), date: s.date,
        distance_m: c?.proven_m ?? e?.distance_m ?? null, place: e?.place ?? null, challenge: c ? c.id : null,
        ...(e ? { event: e.id, eventKind: e.kind, medal: e.medal, edition: s.kind === 2 ? e.edition : null, count: e.count } : {}) };
    });
    const minted = (kind, ref) => book.some((b) => b.kind === kind && String(b.ref) === String(ref));
    for (const c of challenges) if (c.met && !minted("finisher", c.id)) {
      // the registry keeps no "met at" time, so the stamp carries the challenge window
      book.push({ kind: "finisher", onchain: false, ref: c.id, title: null, date: c.t_start, until: c.t_end, distance_m: c.proven_m, goal_m: c.goal_m, challenge: c.id });
    }
    for (const e of events) {
      const done = e.role !== "organizer" && (e.stamped || (e.challengeId && byCh.get(e.challengeId)?.met));
      const ex = { event: e.id, eventKind: e.kind, medal: e.medal, count: e.count };
      if (done && !minted("event", e.id)) book.push({ kind: "event", onchain: false, ref: e.id, title: e.name, date: e.ends ?? e.starts, distance_m: e.distance_m, place: e.place, challenge: e.challengeId, ...ex, edition: e.edition });
      if (e.role !== "attendee" && !minted("organizer", e.id) && (e.ends ?? 0) < Date.now() / 1000) book.push({ kind: "organizer", onchain: false, ref: e.id, title: e.name, date: e.ends ?? e.starts, distance_m: e.distance_m, place: e.place, ...ex });
    }
    book.sort((a, b) => (b.date ?? 0) - (a.date ?? 0));

    const sum = (xs) => Math.round(xs.reduce((a, x) => a + (x ?? 0), 0) * 100) / 100;
    const starts = challenges.map((c) => c.t_start).concat(challenges.map((c) => c.created && Date.parse(c.created) / 1000), events.map((e) => e.starts), stamps.map((s) => s.date)).filter((x) => x > 0);
    return {
      address, stampsContract: STAMPS, ...(stampsError ? { stampsError } : {}), ...(failed.length ? { failed } : {}),
      memberSince: starts.length ? Math.floor(Math.min(...starts)) : null,
      challenges, stamps, events, book,
      totals: {
        proven_m: challenges.reduce((a, c) => a + (c.proven_m ?? 0), 0),
        challenges: challenges.length,
        met: challenges.filter((c) => c.met).length,
        missed: challenges.filter((c) => c.missed).length,
        running: challenges.filter((c) => c.status === "running").length,
        events: events.length,
        stamps: book.length,
        // consecutive met challenges, windows no more than 3 days apart (web/src/streak.js); event challenges do not count
        streak: streak(challenges.filter((c) => !db.challenges[c.id]?.event).map((c) => ({ ...c, running: c.status === "running" }))),
        onchain: stamps.length,
        wonBack: sum(challenges.filter((c) => c.released).map((c) => c.amount)),
        donated: sum(challenges.filter((c) => c.missed && c.destination !== "pool").map((c) => c.amount)),
        toPool: sum(challenges.filter((c) => c.missed && c.destination === "pool").map((c) => c.amount)),
      },
      at: Math.floor(Date.now() / 1000),
    };
  }

  function get(address) {
    const hit = cache.get(address);
    if (hit && Date.now() - hit.at < TTL) return hit.p;
    if (cache.size > 500) for (const [k, v] of cache) if (Date.now() - v.at >= TTL) cache.delete(k);
    const p = build(address);
    cache.set(address, { at: Date.now(), p });
    // an incomplete passport (a read failed) is kept only 5 s, a failed one not at all
    p.then((r) => { if (r.failed || r.stampsError) cache.set(address, { at: Date.now() - TTL + 5000, p }); }, () => cache.delete(address));
    return p;
  }

  // ---------- the page ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
  const km = (m) => (m / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 });
  const pl = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  function meta(address, p) { // English, like the app by default (the page itself switches with ES/EN)
    let title = `Runner passport · ${short(address)} · Proof of Run`;
    let desc = "Every goal met is a stamp, proven on Stellar with zero knowledge. Your effort is forever.";
    if (p) {
      const t = p.totals;
      title = `Runner passport · ${pl(t.stamps, "stamp")} · ${km(t.proven_m)} km proven`;
      desc = `${short(address)}: ${t.met} of ${pl(t.challenges, "goal")} met${t.events ? `, ${pl(t.events, "event")}` : ""}. Every kilometre proven on Stellar with zero knowledge; the route was never revealed.`;
    }
    const prop = [["og:type", "profile"], ["og:site_name", "Proof of Run"], ["og:title", title], ["og:description", desc], ["og:url", `${publicUrl}/p/${address}`]];
    const name = [["description", desc], ["twitter:card", "summary"], ["twitter:title", title], ["twitter:description", desc]];
    const tags = prop.map(([k, c]) => `<meta property="${k}" content="${esc(c)}">`).concat(name.map(([k, c]) => `<meta name="${k}" content="${esc(c)}">`));
    return { title, tags: tags.join("\n  ") };
  }
  async function page(res, address) {
    const file = join(root, "web/dist/passport.html");
    if (!existsSync(file)) return res.writeHead(404).end("passport page not built (cd web && npx vite build)");
    const valid = StrKey.isValidEd25519PublicKey(address);
    const p = valid ? await get(address).catch(() => null) : null;
    const { title, tags } = meta(valid ? address : "G???????", p);
    const boot = JSON.stringify({ address, passport: p }).replace(/</g, "\\u003c");
    const html = readFileSync(file, "utf8")
      .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`)
      .replace(/<meta (?:property="og:[^"]*"|name="(?:description|twitter:[^"]*)") content="[^"]*">\s*/g, "")
      .replace("</head>", () => `  ${tags}\n  <script id="boot" type="application/json">${boot}</script>\n</head>`);
    res.writeHead(valid ? 200 : 404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=30" }).end(html);
  }

  return {
    api: {
      "GET /api/passport": async (_b, q) => {
        const address = q.get("address") ?? "";
        if (!StrKey.isValidEd25519PublicKey(address)) throw new Bad("address must be a Stellar account (G...)");
        return get(address);
      },
    },
    /** Drop a cached passport (a run just landed: its totals and stamps change). */
    forget(address) { cache.delete(address); },
    /** Serves /p/<G...>; returns false when the path is not a passport. */
    route(req, res, url) {
      const m = req.method === "GET" && /^\/p\/([A-Z0-9]{56})\/?$/.exec(url.pathname);
      if (!m) return false;
      page(res, m[1]).catch((e) => { console.error("passport", e.message); if (!res.headersSent) res.writeHead(500).end("error"); });
      return true;
    },
  };
}
