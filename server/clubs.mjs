// Running clubs: a coach and their runners, in one place. The coach starts a club (a name), shares the invite link
// (/?club=<id>&code=<code>), and runners join with their wallet. The club page shows, for this week: the km the club
// ran together, how many goals were met, the USDC on the line, every member's current goal and how they are doing
// (goal met / on track / behind), their streak, and the club's races (the events the coach organizes).
//
//   POST /api/clubs        { coach, name }            → { id, code }
//   POST /api/clubs/join   { id, code, address }      → { id, name }
//   POST /api/clubs/leave  { id, address }            → { ok }
//   POST /api/clubs/nick   { id, coach, member, nick } → { ok }  (the coach's label for a runner: "Martina")
//   GET  /api/clubs        ?address=G…                → [{ id, name, coach, members, role }]
//   GET  /api/club         ?id=…&address=G…           → the club, with members' week (members only see invite codes)
//
// Like events, nothing here needs a signature (testnet, and a club only reads public on-chain data: challenges and
// proven km). Clubs live in DATA_DIR/clubs.json.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { streak } from "../web/src/streak.js";
import { eventsBy } from "./events.mjs";

const WEEK = 7 * 86400;
const MAX_MEMBERS = 200;

export function clubRoutes({ dataDir, need, isG, all }) {
  const file = join(dataDir, "clubs.json");
  const store = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { next: 1, clubs: {} };
  const save = () => writeFileSync(file, JSON.stringify(store, null, 1));
  const text = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const find = (id) => { const c = store.clubs[Number(id)]; need(c, "club not found"); return c; };
  const role = (c, a) => (a === c.coach ? "coach" : c.members.includes(a) ? "member" : null);

  /** One member's week, from their challenge views. */
  function memberWeek(address, list, now) {
    const mine = list.filter((c) => c.runner === address && !c.error);
    const week = mine.filter((c) => c.t_end >= now - WEEK && c.t_start <= now);
    const open = mine.filter((c) => !c.met && now >= c.t_start && now <= c.t_end && !c.event && !c.bounty).sort((a, b) => a.t_end - b.t_end);
    const metWeek = week.filter((c) => c.met);
    const cur = open[0] ?? metWeek.sort((a, b) => b.t_end - a.t_end)[0] ?? null;
    let status = "idle";
    if (cur?.met) status = "met";
    else if (cur) {
      const elapsed = Math.min(1, Math.max(0, (now - cur.t_start) / Math.max(1, cur.t_end - cur.t_start)));
      status = cur.proven_m / cur.goal_m + 0.15 >= elapsed ? "on-track" : "behind";
    }
    const staked = mine.filter((c) => !c.event && !c.bounty).map((c) => ({ t_start: c.t_start, t_end: c.t_end, met: c.met, running: !c.met && now <= c.t_end }));
    return {
      address, km_m: week.reduce((a, c) => a + (c.proven_m ?? 0), 0), runs: week.reduce((a, c) => a + (c.runs ?? 0), 0),
      met: metWeek.length, goals: week.filter((c) => !c.event && !c.bounty).length, streak: streak(staked), status,
      at_stake: open.reduce((a, c) => a + Number(c.amount ?? 0), 0),
      current: cur ? { id: cur.id, goal_m: cur.goal_m, proven_m: cur.proven_m, t_end: cur.t_end, met: Boolean(cur.met), amount: cur.amount ?? null } : null,
    };
  }

  return {
    "POST /api/clubs": async (b) => {
      need(isG(b.coach), "coach must be a Stellar account (G...)");
      const name = text(b.name);
      need(name.length >= 3 && name.length <= 40, "name: 3 to 40 characters");
      const id = store.next++, code = randomBytes(6).toString("hex");
      store.clubs[id] = { id, name, coach: b.coach, members: [b.coach], code, created: Math.floor(Date.now() / 1000) };
      save();
      return { id, code, name };
    },
    "POST /api/clubs/join": async (b) => {
      need(isG(b.address), "address must be a Stellar account (G...)");
      const c = find(b.id);
      need(b.code === c.code, "this club needs its invite link");
      if (!c.members.includes(b.address)) { need(c.members.length < MAX_MEMBERS, "this club is full"); c.members.push(b.address); save(); }
      return { id: c.id, name: c.name };
    },
    "POST /api/clubs/leave": async (b) => {
      need(isG(b.address), "address must be a Stellar account (G...)");
      const c = find(b.id);
      need(b.address !== c.coach, "the coach cannot leave their own club");
      c.members = c.members.filter((m) => m !== b.address); save();
      return { ok: true };
    },
    "POST /api/clubs/nick": async (b) => {
      const c = find(b.id);
      need(b.coach === c.coach, "only the club's coach can name its runners");
      need(c.members.includes(b.member), "not a member of this club");
      const nick = text(b.nick);
      need(nick.length <= 24, "nick: up to 24 characters");
      c.nicks ??= {};
      if (nick) c.nicks[b.member] = nick; else delete c.nicks[b.member];
      save();
      return { ok: true };
    },
    /** Club rewards: "collect N of the club's medals, get a perk" (a free coffee, a shirt, a discount at the sponsor). */
    "POST /api/clubs/reward": async (b) => {
      const c = find(b.id);
      need(b.coach === c.coach, "only the club's coach sets its rewards");
      c.rewards ??= [];
      if (b.remove != null) { c.rewards = c.rewards.filter((x) => x.id !== b.remove); save(); return { ok: true }; }
      const perk = text(b.perk);
      need(Number.isInteger(b.need) && b.need >= 1 && b.need <= 50, "need: 1 to 50 collectibles");
      need(perk.length >= 3 && perk.length <= 60, "perk: 3 to 60 characters");
      need(c.rewards.length < 6, "up to 6 rewards per club");
      c.rewards.push({ id: (c.rewards.at(-1)?.id ?? 0) + 1, need: b.need, perk });
      c.rewards.sort((x, y) => x.need - y.need);
      save();
      return { ok: true };
    },
    "GET /api/clubs": async (_b, q) => {
      const a = q.get("address");
      need(isG(a), "address must be a Stellar account (G...)");
      return Object.values(store.clubs).filter((c) => role(c, a)).map((c) => ({ id: c.id, name: c.name, coach: c.coach, members: c.members.length, role: role(c, a) }));
    },
    "GET /api/club": async (_b, q) => {
      const c = find(q.get("id")), a = q.get("address"), r = isG(a) ? role(c, a) : null;
      const now = Date.now() / 1000, list = await all();
      const members = c.members.map((m) => ({ ...memberWeek(m, list, now), coach: m === c.coach, nick: c.nicks?.[m] ?? null }))
        .sort((x, y) => y.km_m - x.km_m || y.met - x.met || y.streak - x.streak);
      const evs = eventsBy(c.coach);
      // each member's collectibles from this club's events (attendance stamps), for the rewards
      const medals = new Map(c.members.map((m) => [m, evs.filter((e) => e.attendees.some((a) => a.runner === m && a.stamped)).length]));
      for (const m of members) m.medals = medals.get(m.address) ?? 0;
      const races = evs.filter((e) => e.ends > now - 86400).sort((x, y) => x.starts - y.starts).slice(0, 6)
        .map((e) => ({ id: e.id, name: e.name, kind: e.kind, starts: e.starts, ends: e.ends, meet: e.meet ?? e.starts, distance_m: e.distance_m, place: e.place, count: e.count, stake: e.stake, medal: e.medal, door: e.door, ...(r ? { code: e.code } : {}) }));
      const past = evs.filter((e) => e.stamps > 0).sort((x, y) => y.starts - x.starts).slice(0, 12).map((e) => ({ id: e.id, name: e.name, kind: e.kind, meet: e.meet ?? e.starts, distance_m: e.distance_m, medal: e.medal, stamps: e.stamps }));
      return {
        id: c.id, name: c.name, coach: c.coach, role: r, created: c.created, ...(r ? { code: c.code } : {}),
        week: { km_m: members.reduce((s, m) => s + m.km_m, 0), runs: members.reduce((s, m) => s + m.runs, 0), met: members.reduce((s, m) => s + m.met, 0),
          goals: members.reduce((s, m) => s + m.goals, 0), at_stake: members.reduce((s, m) => s + m.at_stake, 0), active: members.filter((m) => m.km_m > 0 || m.current).length },
        members, races, past, rewards: c.rewards ?? [], mine: r ? medals.get(a) ?? 0 : null,
      };
    },
  };
}
