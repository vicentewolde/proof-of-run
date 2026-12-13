// Fetching a URL a user typed in, without letting it reach inside our network (SSRF guard).
//
//   safeFetch(url, { timeoutMs, maxBytes, maxRedirects }) → { url, finalUrl, status, contentType, body: Buffer,
//                                                             truncated, sha256, fetchedAt, ip }
//
// Rules: http or https only, ports 80/443 (or none), no user:password@, no IP literals or hostnames that resolve to a
// private, loopback, link-local, CGNAT (Tailscale), multicast or reserved address (v4 or v6, v4-mapped too). The
// connection goes to the exact address we checked (custom lookup), so a DNS answer cannot change between the check
// and the connect (rebinding). Redirects are followed by hand (≤ 3), each one checked again. The body stops at
// maxBytes (the hash then covers what was read and `truncated` is true); the whole fetch has a hard timeout.
import { createHash } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";

/** IPv4 dotted string → 32-bit unsigned int, or null. */
function v4num(ip) {
  const p = ip.split(".");
  if (p.length !== 4 || p.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255)) return null;
  return ((Number(p[0]) << 24) >>> 0) + (Number(p[1]) << 16) + (Number(p[2]) << 8) + Number(p[3]);
}
const V4_BLOCKED = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
].map(([a, bits]) => [v4num(a), bits]);

/** true when an IP address (v4 or v6 text) must not be fetched. Anything unparseable counts as blocked. */
export function isBlockedIp(ip) {
  ip = String(ip ?? "").trim().replace(/^\[|\]$/g, "");
  if (isIP(ip) === 4) {
    const n = v4num(ip);
    return V4_BLOCKED.some(([base, bits]) => (n >>> (32 - bits)) === (base >>> (32 - bits)));
  }
  if (isIP(ip) !== 6) return true;
  const x = ip.toLowerCase().split("%")[0];
  // v4-mapped / v4-compatible / NAT64-embedded: judge the v4 part
  const tail = /(?:^::ffff:|^::|^64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(x);
  if (tail) return isBlockedIp(tail[1]);
  const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(x);
  if (hexMapped) { const a = parseInt(hexMapped[1], 16), b = parseInt(hexMapped[2], 16); return isBlockedIp(`${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`); }
  if (x === "::" || x === "::1") return true;
  const first = parseInt(x.split(":")[0] || "0", 16);
  if ((first & 0xfe00) === 0xfc00) return true;  // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true;  // fe80::/10 link-local
  if ((first & 0xffc0) === 0xfec0) return true;  // fec0::/10 site-local (deprecated)
  if ((first & 0xff00) === 0xff00) return true;  // ff00::/8 multicast
  if (x.startsWith("2001:db8:") || x.startsWith("2001:0db8:")) return true; // documentation
  if (x.startsWith("100::")) return true;        // discard-only
  return false;
}

/** Checks the URL's shape (not its DNS). Returns a URL object or throws with a message for the user. */
export function checkUrl(raw) {
  let u;
  try { u = new URL(String(raw ?? "").trim()); } catch { throw new Error("that is not a valid link"); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("only http:// and https:// links");
  if (u.username || u.password) throw new Error("links with a user or password are not allowed");
  if (u.port && !["80", "443"].includes(u.port)) throw new Error("only the standard web ports (80, 443)");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || /\.(localhost|local|internal|lan|home|corp|ts\.net)$/i.test(host)) throw new Error("that address is not public");
  if (isIP(host) && isBlockedIp(host)) throw new Error("that address is not public");
  if (String(raw).length > 2000) throw new Error("the link is too long");
  return u;
}

/** Resolves a hostname to one public address, or throws when any answer is private (all answers are checked). */
export async function resolvePublic(host, lookup = dnsLookup) {
  host = host.replace(/^\[|\]$/g, "");
  if (isIP(host)) { if (isBlockedIp(host)) throw new Error("that address is not public"); return { address: host, family: isIP(host) }; }
  let all;
  try { all = await lookup(host, { all: true, verbatim: true }); } catch { throw new Error(`could not find ${host}`); }
  if (!all?.length) throw new Error(`could not find ${host}`);
  if (all.some((a) => isBlockedIp(a.address))) throw new Error("that address is not public");
  return all[0];
}

function once(u, ip, { timeoutMs, maxBytes, signal }) {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === "https:" ? https : http;
    const req = mod.request(u, {
      method: "GET", signal,
      headers: { "User-Agent": "RunOrPay-ResultCheck/1.0 (+testnet hackathon; checks one official result page)", Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5", "Accept-Encoding": "identity" },
      // connect to the address we checked, never to a fresh DNS answer
      lookup: (_h, opts, cb) => (opts?.all ? cb(null, [{ address: ip.address, family: ip.family }]) : cb(null, ip.address, ip.family)),
      timeout: timeoutMs,
    }, (res) => {
      const chunks = []; let n = 0, truncated = false;
      res.on("data", (c) => {
        if (truncated) return;
        if (n + c.length > maxBytes) { chunks.push(c.subarray(0, maxBytes - n)); n = maxBytes; truncated = true; res.destroy(); finish(); return; }
        chunks.push(c); n += c.length;
      });
      let done = false;
      const finish = () => { if (done) return; done = true; resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks), truncated }); };
      res.on("end", finish);
      res.on("close", finish);
      res.on("error", (e) => { if (!done) { done = true; reject(e); } });
    });
    req.on("timeout", () => req.destroy(new Error("the page took too long to answer")));
    req.on("error", reject);
    req.end();
  });
}

export async function safeFetch(raw, { timeoutMs = 8000, maxBytes = 3_000_000, maxRedirects = 3, lookup = dnsLookup } = {}) {
  let u = checkUrl(raw);
  const signal = AbortSignal.timeout(timeoutMs + 2000);
  for (let hop = 0; ; hop++) {
    const ip = await resolvePublic(u.hostname, lookup);
    const r = await once(u, ip, { timeoutMs, maxBytes, signal });
    if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.location) {
      if (hop >= maxRedirects) throw new Error("too many redirects");
      u = checkUrl(new URL(r.headers.location, u).toString());
      continue;
    }
    return {
      url: String(raw), finalUrl: u.toString(), status: r.status, contentType: String(r.headers["content-type"] ?? "").slice(0, 120),
      body: r.body, truncated: r.truncated, sha256: createHash("sha256").update(r.body).digest("hex"), fetchedAt: Math.floor(Date.now() / 1000), ip: ip.address,
    };
  }
}
