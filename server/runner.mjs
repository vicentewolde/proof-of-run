// The runner profile behind the passport (/p/<G…>): owner sessions, profile photo, run photos, Strava history and
// official race results, wired into server.mjs with one call:
//
//   const runner = runnerRoutes({ dataDir, publicUrl, Bad, serverKey: judgeKey, db, view, chain: !NO_JUDGE });
//   Object.assign(api, runner.api);   and   if (runner.route(req, res, url)) return;   before the other routes
//
//   GET /api/runner?address=G…   everything the passport shows beyond /api/passport: { avatar, history, results,
//                                organizers, photos } in one request
//
// The JSON API goes through server.mjs (body ≤ 200 KB); uploads that can be bigger (images, a Strava history of
// thousands of activities) are read here, up to 4 MB: POST /api/avatar, /api/photos, /api/history.
// See server/owner.mjs, media.mjs, history.mjs and results.mjs.
import { StrKey } from "@stellar/stellar-sdk";
import { anchorHash } from "./anchor.mjs";
import { historyRoutes } from "./history.mjs";
import { mediaRoutes } from "./media.mjs";
import { ownerSessions } from "./owner.mjs";
import { resultRoutes } from "./results.mjs";
import { mintStamp } from "./stamps.mjs";

const BIG = 4_000_000;

export function runnerRoutes({ dataDir, publicUrl, Bad, serverKey, db, view, chain = false, log = (...a) => console.log(new Date().toISOString(), ...a) }) {
  const owners = ownerSessions({ serverKey, publicUrl, Bad });
  const media = mediaRoutes({ dataDir, Bad, owners, db, view });
  const history = historyRoutes({ dataDir, Bad, owners });
  const results = resultRoutes({ dataDir, publicUrl, Bad, serverKey, owners, chain, anchor: anchorHash, mint: mintStamp, log });
  if (chain) {
    setInterval(() => results.settle().catch((e) => log("results settle", e.message)), 45_000);
    setTimeout(() => results.settle().catch(() => {}), 5_000);
  }

  const api = {
    ...owners.api, ...media.api, ...history.api, ...results.api,
    "GET /api/runner": async (_b, q) => {
      const address = q.get("address");
      if (!StrKey.isValidEd25519PublicKey(address ?? "")) throw new Bad("address must be a Stellar account (G...)");
      const [h, r, p] = await Promise.all([
        history.api["GET /api/history"](null, q),
        results.api["GET /api/results"](null, new URLSearchParams({ owner: address })),
        media.api["GET /api/photos"](null, new URLSearchParams({ owner: address })),
      ]);
      return { address, avatar: media.avatarUrl(address), history: h, results: r.results, organizers: r.organizers, photos: p.photos };
    },
  };

  const BIG_POST = { "/api/avatar": media.setAvatar, "/api/photos": media.addPhoto, "/api/history": history.save, "/api/history/fit": history.saveFit };

  async function bigBody(req) {
    const chunks = [];
    let n = 0;
    for await (const c of req) { n += c.length; if (n > BIG) throw new Bad("body too large"); chunks.push(c); }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { throw new Bad("invalid JSON"); }
  }

  /** Big uploads and /media files; returns true when it answered. */
  function route(req, res, url) {
    if (media.route(req, res, url)) return true;
    const fn = req.method === "POST" && BIG_POST[url.pathname];
    if (!fn) return false;
    (async () => {
      try {
        const out = await fn(await bigBody(req));
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(out));
      } catch (e) {
        const bad = e instanceof Bad;
        if (!bad) log(req.method, url.pathname, e.message);
        res.writeHead(bad ? e.status ?? 400 : 502, { "Content-Type": "application/json" }).end(JSON.stringify({ error: String(e.message).slice(0, 300) }));
      }
    })();
    return true;
  }

  return { api, route, settle: results.settle, owners, history };
}
