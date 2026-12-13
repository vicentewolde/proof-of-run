// Does an official results page show this runner with this time? Pure functions, no I/O (server/results.mjs uses
// them on the fetched page; server/results.test.mjs tests them).
//
//   pageText(buf, contentType)       → the visible text of an HTML (or JSON / plain) page, entities decoded
//   fold(s)                          → lowercase, no accents, punctuation as spaces (keeps ':' '.' ',' for times)
//   parseTime("3:15:22")             → 11722 seconds (also "03:15:22", "3:15:22.4", "3h15m22s", "45:12") or null
//   fmtTime(11722)                   → "3:15:22"
//   checkPage(text, { name, time })  → { nameFound, timeFound, together, verified, nameAt, timeAt }
//
// "verified" needs the name and the time close together (≤ 400 characters apart, about one row of a results table),
// so a common time elsewhere on a long page does not count. Times match to the second: chip times with tenths
// ("3:15:22.4") count as 3:15:22, and one second either way is accepted (sites round differently).

const ENT = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ntilde: "ñ", Ntilde: "Ñ", aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", uuml: "ü", Uuml: "Ü", ccedil: "ç", Ccedil: "Ç", auml: "ä", ouml: "ö", Auml: "Ä", Ouml: "Ö", szlig: "ß", egrave: "è", agrave: "à", ograve: "ò", ecirc: "ê", ocirc: "ô", acirc: "â", icirc: "î", ucirc: "û", atilde: "ã", otilde: "õ", oslash: "ø", aring: "å", hellip: "…", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", middot: "·", deg: "°", ordm: "º", ordf: "ª", prime: "′", Prime: "″" };

export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(n); } catch { return " "; } }
    return ENT[e] ?? m;
  });
}

export function pageText(buf, contentType = "") {
  const charset = /charset=([\w-]+)/i.exec(contentType)?.[1]?.toLowerCase();
  let s = Buffer.isBuffer(buf) ? buf.toString(charset && /8859|latin|1252/.test(charset) ? "latin1" : "utf8") : String(buf ?? "");
  // JSON results APIs: "é" escapes become letters, quotes and braces become spaces later
  s = s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  s = s.replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d|\/td|\/th)\b[^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(s).replace(/\s+/g, " ").trim();
}

export function fold(s) {
  return String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[’'`´]/g, "").replace(/[^a-z0-9:.,]+/g, " ").replace(/\s+/g, " ").trim();
}

export function parseTime(raw) {
  const s = String(raw ?? "").trim().toLowerCase().replace(/\s+/g, "");
  let m = /^(\d{1,2}):(\d{1,2}):(\d{1,2})(?:[.,]\d+)?$/.exec(s);
  if (m) return ok(+m[1], +m[2], +m[3]);
  m = /^(?:(\d{1,2})h)?(\d{1,2})(?:m|min|'|′)(?:(\d{1,2})(?:s|"|″|'')?)?$/.exec(s);
  if (m) return ok(+(m[1] ?? 0), +m[2], +(m[3] ?? 0));
  m = /^(\d{1,2})h(\d{1,2})?$/.exec(s);
  if (m) return ok(+m[1], +(m[2] ?? 0), 0);
  m = /^(\d{1,3}):(\d{1,2})(?:[.,]\d+)?$/.exec(s); // mm:ss (a 5k, a 10k)
  if (m) return +m[1] < 60 ? ok(0, +m[1], +m[2]) : null;
  return null;
  function ok(h, mi, se) { return mi < 60 && se < 60 && h < 100 && h * 3600 + mi * 60 + se > 0 ? h * 3600 + mi * 60 + se : null; }
}

export function fmtTime(sec) {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Every time written in (folded) text: [{ at, sec }]. h:mm:ss, mm:ss and 3h15m22s styles. */
export function findTimes(text) {
  const out = [];
  const hms = /(?<![\d:])(\d{1,2}):(\d{2}):(\d{2})(?:[.,]\d{1,3})?(?![\d:])/g;
  for (const m of text.matchAll(hms)) out.push({ at: m.index, sec: +m[1] * 3600 + +m[2] * 60 + +m[3] });
  const ms = /(?<![\d:])(\d{1,2}):(\d{2})(?:[.,]\d{1,3})?(?![\d:])/g;
  for (const m of text.matchAll(ms)) if (+m[1] < 60 && +m[2] < 60) out.push({ at: m.index, sec: +m[1] * 60 + +m[2] });
  const hm = /(?<!\d)(\d{1,2}) ?h ?(\d{1,2}) ?(?:m|min) ?(\d{1,2}) ?s?(?![\d])/g;
  for (const m of text.matchAll(hm)) out.push({ at: m.index, sec: +m[1] * 3600 + +m[2] * 60 + +m[3] });
  return out;
}

/** Where the name shows in (folded) text: every token (≥ 2 letters) of it within 60 characters, any order
 *  ("Vicente Wolde" matches "WOLDE, Vicente" and "Wolde Vicente A."). Returns the positions. */
export function findName(text, name) {
  const tokens = [...new Set(fold(name).split(" ").filter((x) => x.length >= 2 && !/^\d+$/.test(x)))];
  if (!tokens.length) return [];
  const where = tokens.map((tk) => [...text.matchAll(new RegExp(`(?<![a-z0-9])${tk.replace(/[.]/g, "\\.")}(?![a-z0-9])`, "g"))].map((m) => m.index));
  if (where.some((w) => !w.length)) return [];
  const [first, ...rest] = where.map((w, i) => ({ w, n: w.length, i })).sort((a, b) => a.n - b.n);
  return first.w.filter((p) => rest.every((r) => r.w.some((q) => Math.abs(q - p) <= 60)));
}

export function checkPage(rawText, { name, time }) {
  const text = fold(rawText);
  const want = typeof time === "number" ? time : parseTime(time);
  const names = name ? findName(text, name) : [];
  const times = want ? findTimes(text).filter((x) => Math.abs(x.sec - want) <= 1) : [];
  let together = false, nameAt = names[0] ?? null, timeAt = times[0]?.at ?? null;
  for (const p of names) {
    const near = times.find((x) => Math.abs(x.at - p) <= 400);
    if (near) { together = true; nameAt = p; timeAt = near.at; break; }
  }
  // a short quote of the row: from just before the first of the two to just after the second (≤ 240 characters)
  const from = together ? Math.max(0, Math.min(nameAt, timeAt) - 30) : 0;
  const snippet = together ? text.slice(from, Math.min(Math.max(nameAt, timeAt) + 40, from + 240)).trim() : null;
  return { nameFound: names.length > 0, timeFound: times.length > 0, together, verified: together, nameAt, timeAt, snippet };
}

/** A page that is mostly a JavaScript app (its results load later, so a plain fetch sees an empty shell). */
export function looksLikeJsApp(html, text) {
  const h = String(html ?? "");
  return text.length < 400 || /<div id="(root|app|__next|__nuxt)"[^>]*>\s*<\/div>/i.test(h) || /enable javascript|habilita javascript|activa javascript/i.test(text);
}
