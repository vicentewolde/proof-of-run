// Images: the runner's profile photo and photos attached to a proven challenge as extra evidence that the run was
// real. The browser crops and re-encodes every image through a canvas (web/src/media.js), which drops EXIF, and reads
// EXIF itself before that (time taken, whether GPS was there). The server strips any metadata segment again (APP1…
// APP15, COM) so no GPS coordinate is ever published, whatever the client sent.
//
//   POST /api/avatar { token, address, data }                       data: base64 JPEG, square, ≤ 512 px, ≤ 400 KB
//   POST /api/avatar/delete { token, address }
//   GET  /api/avatar?address=G…                                     → { url } or { url: null }
//   POST /api/photos { token, owner, challenge, data, takenAt?, tzKnown?, hadGps?, originalSha256, originalBytes? }
//        data: base64 JPEG ≤ 1.5 MB; ≤ 12 per challenge; only the challenge's runner, once it has a proven run
//   POST /api/photos/delete { token, owner, id }
//   GET  /api/photos?challenge=<id>   → { challenge, window, photos: [{ id, url, takenAt, tzKnown, inWindow, hadGps,
//                                        originalSha256, sha256, w, h, uploadedAt }] }
//   GET  /api/photos?owner=G…         → the same rows for every challenge of that runner (newest first)
//   GET  /media/avatars/<G…>.jpg, /media/photos/<challenge>/<id>.jpg
//
// Files under DATA_DIR/media/; metadata in DATA_DIR/photos.json and DATA_DIR/avatars.json.
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { StrKey } from "@stellar/stellar-sdk";

export const MAX_PHOTO_BYTES = 1_500_000, MAX_AVATAR_BYTES = 400_000, MAX_PER_CHALLENGE = 12;
const isG = (a) => typeof a === "string" && StrKey.isValidEd25519PublicKey(a);
const sha = (b) => createHash("sha256").update(b).digest("hex");

/**
 * A JPEG with every metadata segment removed (APP1–APP15: EXIF, XMP, IPTC…; COM), and its size. Throws when the
 * bytes are not a baseline/progressive JPEG.
 */
export function stripJpeg(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error("not a JPEG image");
  const out = [buf.subarray(0, 2)];
  let i = 2, w = 0, h = 0;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new Error("broken JPEG");
    const marker = buf[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xd9) { out.push(buf.subarray(i, i + 2)); break; }
    if (marker === 0xda) { out.push(buf.subarray(i)); break; } // start of scan: the image data, kept as is
    if (marker >= 0xd0 && marker <= 0xd7) { out.push(buf.subarray(i, i + 2)); i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) throw new Error("broken JPEG");
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
      h = buf.readUInt16BE(i + 5); w = buf.readUInt16BE(i + 7);
    }
    const drop = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!drop) out.push(buf.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  if (!w || !h) throw new Error("not a JPEG image");
  return { jpeg: Buffer.concat(out), w, h };
}

function decode(data, max) {
  if (typeof data !== "string") throw new Error("data (a base64 JPEG) required");
  const b64 = data.replace(/^data:image\/jpeg;base64,/, "");
  if (b64.length > Math.ceil((max * 4) / 3) + 8) throw new Error(`the image is too big (max ${Math.round(max / 1000)} KB)`);
  const buf = Buffer.from(b64, "base64");
  if (buf.length > max) throw new Error(`the image is too big (max ${Math.round(max / 1000)} KB)`);
  return stripJpeg(buf);
}

/**
 * @param {object} o
 * @param {{ challenges: object }} o.db     the server's challenge store (runner of each challenge)
 * @param {(id) => Promise<object>} o.view  the on-chain state (window, runs)
 */
export function mediaRoutes({ dataDir, Bad, owners, db, view }) {
  const DIR = join(dataDir, "media");
  mkdirSync(join(DIR, "avatars"), { recursive: true });
  mkdirSync(join(DIR, "photos"), { recursive: true });
  const PF = join(dataDir, "photos.json"), AF = join(dataDir, "avatars.json");
  const photos = existsSync(PF) ? JSON.parse(readFileSync(PF, "utf8")) : { photos: {} };
  photos.photos ??= {};
  const avatars = existsSync(AF) ? JSON.parse(readFileSync(AF, "utf8")) : {};
  const savePhotos = () => writeFileSync(PF, JSON.stringify(photos, null, 1));
  const saveAvatars = () => writeFileSync(AF, JSON.stringify(avatars, null, 1));
  const fail = (msg, status = 400) => Object.assign(new Bad(msg), { status });

  const avatarUrl = (a) => (avatars[a] ? `/media/avatars/${a}.jpg?v=${avatars[a].sha256.slice(0, 10)}` : null);
  const row = (p) => ({ id: p.id, challenge: p.challenge, owner: p.owner, url: `/media/photos/${p.challenge}/${p.id}.jpg`, takenAt: p.takenAt, tzKnown: p.tzKnown, inWindow: p.inWindow, hadGps: p.hadGps, originalSha256: p.originalSha256, sha256: p.sha256, w: p.w, h: p.h, bytes: p.bytes, uploadedAt: p.uploadedAt });
  const ofChallenge = (id) => Object.values(photos.photos).filter((p) => p.challenge === id).sort((a, b) => (a.takenAt ?? a.uploadedAt) - (b.takenAt ?? b.uploadedAt));

  async function addPhoto(b) {
    if (!isG(b.owner)) throw fail("owner must be a Stellar account (G...)");
    owners.check(b.token, b.owner);
    const id = Number(b.challenge);
    const meta = db.challenges[id];
    if (!meta) throw fail("unknown challenge", 404);
    if (meta.runner !== b.owner) throw fail("only the challenge's runner can add photos", 403);
    if (ofChallenge(id).length >= MAX_PER_CHALLENGE) throw fail(`at most ${MAX_PER_CHALLENGE} photos per challenge`);
    if (!/^[0-9a-f]{64}$/.test(b.originalSha256 ?? "")) throw fail("originalSha256 (sha256 of the original file) required");
    const v = await view(id);
    if (!(v.runs > 0)) throw fail("photos go on a challenge with at least one proven run");
    let img;
    try { img = decode(b.data, MAX_PHOTO_BYTES); } catch (e) { throw fail(e.message); }
    const takenAt = Number.isFinite(Number(b.takenAt)) && Number(b.takenAt) > 946684800 ? Math.floor(Number(b.takenAt)) : null;
    let pid;
    do pid = randomBytes(6).toString("hex"); while (photos.photos[pid]);
    mkdirSync(join(DIR, "photos", String(id)), { recursive: true });
    writeFileSync(join(DIR, "photos", String(id), `${pid}.jpg`), img.jpeg);
    const p = {
      id: pid, challenge: id, owner: b.owner, takenAt, tzKnown: Boolean(b.tzKnown), hadGps: Boolean(b.hadGps),
      inWindow: takenAt == null ? null : takenAt >= v.t_start && takenAt <= v.t_end,
      originalSha256: b.originalSha256, originalBytes: Number(b.originalBytes) || null, sha256: sha(img.jpeg), bytes: img.jpeg.length, w: img.w, h: img.h,
      uploadedAt: Math.floor(Date.now() / 1000),
    };
    photos.photos[pid] = p;
    savePhotos();
    return row(p);
  }

  async function setAvatar(b) {
    if (!isG(b.address)) throw fail("address must be a Stellar account (G...)");
    owners.check(b.token, b.address);
    let img;
    try { img = decode(b.data, MAX_AVATAR_BYTES); } catch (e) { throw fail(e.message); }
    if (img.w > 512 || img.h > 512 || Math.abs(img.w - img.h) > 1) throw fail("the photo must be square, at most 512 px");
    writeFileSync(join(DIR, "avatars", `${b.address}.jpg`), img.jpeg);
    avatars[b.address] = { sha256: sha(img.jpeg), at: Math.floor(Date.now() / 1000) };
    saveAvatars();
    return { url: avatarUrl(b.address) };
  }

  function serve(res, file) {
    if (!existsSync(file)) { res.writeHead(404).end("not found"); return true; }
    res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": statSync(file).size, "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" });
    createReadStream(file).pipe(res);
    return true;
  }

  return {
    addPhoto, setAvatar, avatarUrl,
    /** GET /media/…; returns true when it answered. */
    route(req, res, url) {
      if (req.method !== "GET") return false;
      let m = /^\/media\/avatars\/(G[A-Z2-7]{55})\.jpg$/.exec(url.pathname);
      if (m) return serve(res, join(DIR, "avatars", `${m[1]}.jpg`));
      m = /^\/media\/photos\/(\d{1,12})\/([0-9a-f]{12})\.jpg$/.exec(url.pathname);
      if (m) return serve(res, join(DIR, "photos", m[1], `${m[2]}.jpg`));
      return false;
    },
    api: {
      "GET /api/avatar": async (_b, q) => ({ url: avatarUrl(q.get("address")) }),
      "POST /api/avatar/delete": async ({ token, address }) => {
        owners.check(token, address);
        rmSync(join(DIR, "avatars", `${address}.jpg`), { force: true });
        delete avatars[address];
        saveAvatars();
        return { url: null };
      },
      "GET /api/photos": async (_b, q) => {
        if (q.get("owner")) {
          const owner = q.get("owner");
          if (!isG(owner)) throw fail("owner must be a Stellar account (G...)");
          return { owner, photos: Object.values(photos.photos).filter((p) => p.owner === owner).sort((a, b) => b.challenge - a.challenge || (a.takenAt ?? a.uploadedAt) - (b.takenAt ?? b.uploadedAt)).map(row) };
        }
        const id = Number(q.get("challenge"));
        if (!Number.isInteger(id) || id <= 0) throw fail("challenge required");
        const list = ofChallenge(id);
        const v = list.length ? await view(id).catch(() => null) : null;
        return { challenge: id, window: v ? { t_start: v.t_start, t_end: v.t_end } : null, photos: list.map(row) };
      },
      "POST /api/photos/delete": async ({ token, owner, id }) => {
        owners.check(token, owner);
        const p = photos.photos[id];
        if (!p || p.owner !== owner) throw fail("no such photo", 404);
        rmSync(join(DIR, "photos", String(p.challenge), `${p.id}.jpg`), { force: true });
        delete photos.photos[id];
        savePhotos();
        return { ok: true };
      },
    },
  };
}
