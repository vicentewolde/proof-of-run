// His calendar, read so the plan knows the days he cannot run (#coach-v3).
//
// The owner pastes the "secret address in iCal format" of his Google Calendar (or any .ics link: Outlook, iCloud).
// The server fetches it (server/safe-fetch.mjs: no private addresses, ≤ 3 MB) on every Garmin sync and keeps only
// the days that block a run, never the rest of the calendar:
//   - an event whose title says travel or a day off running: viaje, vuelo, trip, flight, travel, congreso, conference,
//     cirugía, surgery, hospital, "sin correr", "no corro", #nocorro;
//   - an event of 10 hours or more (a long work day out, a wedding all day), as "ocupado".
// Each block can be ignored from the lab (he still runs that day). The plan treats a block like a day he marked away.
//
// The link is a secret (anyone with it reads the calendar): it is stored in DATA_DIR/lab/calendar.json, never sent
// back whole (only its host and last 4 characters), never logged.

const DAY = 86400_000;
const ymd = (t) => new Date(t).toISOString().slice(0, 10);
const TZ = "America/Santiago";
const TRAVEL = /\b(viaje|viajo|vuelo|trip|flight|travel|congreso|conference|cirug[ií]a|surgery|hospital|sin correr|no corro|no running)\b|#nocorro/i;

/** Unfolds an .ics text and returns its VEVENTs as { from, to, summary, allDay, hours } (dates YYYY-MM-DD, local). */
export function parseIcs(text, tz = TZ) {
  const lines = String(text).replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "").split(/\r?\n/);
  const out = [];
  let ev = null;
  const localDay = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(ms));
  const when = (key, val) => {
    const v = val.trim();
    if (/VALUE=DATE(?!-)/.test(key) || /^\d{8}$/.test(v)) return { day: `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`, allDay: true };
    const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(Z?)$/.exec(v);
    if (!m) return null;
    if (m[7]) { const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]); return { day: localDay(ms), ms }; }
    // a local time (TZID=… or floating): the date as written; the length is close enough without the zone's offset
    return { day: `${m[1]}-${m[2]}-${m[3]}`, ms: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) };
  };
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { ev = {}; continue; }
    if (line === "END:VEVENT") {
      if (ev?.start) {
        const s = ev.start, e = ev.end ?? s;
        let to = e.day;
        if (s.allDay) to = ev.end ? ymd(Date.parse(`${e.day}T00:00:00Z`) - DAY) : s.day; // DTEND of an all-day event is exclusive
        if (to < s.day) to = s.day;
        const hours = s.ms != null && e.ms != null ? (e.ms - s.ms) / 3600_000 : null;
        if (!ev.cancelled) out.push({ from: s.day, to, summary: (ev.summary ?? "").slice(0, 80), allDay: !!s.allDay, hours });
      }
      ev = null;
      continue;
    }
    if (!ev) continue;
    const i = line.indexOf(":");
    if (i < 0) continue;
    const key = line.slice(0, i), val = line.slice(i + 1), name = key.split(";")[0];
    if (name === "DTSTART") ev.start = when(key, val);
    else if (name === "DTEND") ev.end = when(key, val);
    else if (name === "SUMMARY") ev.summary = val.replace(/\\([,;\\])/g, "$1").replace(/\\n/gi, " ");
    else if (name === "STATUS" && /CANCELLED/i.test(val)) ev.cancelled = true;
  }
  return out;
}

/** The events that block running, from today on (≤ 120 days ahead): [{ from, to, why, src: "calendar", key }]. */
export function blocks(events, today, { ignore = [] } = {}) {
  const end = ymd(Date.parse(`${today}T00:00:00Z`) + 120 * DAY);
  const out = [];
  for (const e of events) {
    if (e.to < today || e.from > end) continue;
    if ((Date.parse(e.to) - Date.parse(e.from)) / DAY > 60) continue; // a "whole semester" kind of entry
    const travel = TRAVEL.test(e.summary), long = e.hours != null && e.hours >= 10;
    if (!travel && !long) continue;
    const key = `${e.from}|${e.to}|${e.summary}`.slice(0, 120);
    out.push({ from: e.from < today ? today : e.from, to: e.to, why: travel ? e.summary : `ocupado: ${e.summary}`.slice(0, 80), src: "calendar", key, ignored: ignore.includes(key) });
  }
  return out.sort((a, b) => a.from.localeCompare(b.from)).slice(0, 40);
}

/** A calendar link he may paste: https (webcal:// is the same thing), no spaces. */
export function cleanCalUrl(u) {
  const s = String(u ?? "").trim().replace(/^webcal:\/\//i, "https://");
  if (!s) return null;
  let url;
  try { url = new URL(s); } catch { return undefined; }
  if (url.protocol !== "https:") return undefined;
  return url.toString();
}
export const maskUrl = (u) => { try { const x = new URL(u); return `${x.host}/…${u.slice(-4)}`; } catch { return null; } };
