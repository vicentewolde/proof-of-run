import { test } from "node:test";
import assert from "node:assert/strict";
import { blocks, cleanCalUrl, parseIcs } from "./calendar.mjs";

const ICS = `BEGIN:VCALENDAR
BEGIN:VEVENT
DTSTART;VALUE=DATE:20270109
DTEND;VALUE=DATE:20270113
SUMMARY:Viaje a Buenos
 Aires
END:VEVENT
BEGIN:VEVENT
DTSTART:20270115T120000Z
DTEND:20270115T130000Z
SUMMARY:Dentista
END:VEVENT
BEGIN:VEVENT
DTSTART;TZID=America/Santiago:20270120T070000
DTEND;TZID=America/Santiago:20270120T200000
SUMMARY:Matrimonio
END:VEVENT
BEGIN:VEVENT
DTSTART;VALUE=DATE:20270125
SUMMARY:Cumpleaños Ana
END:VEVENT
END:VCALENDAR`;

test("calendar: travel and long days block a run, the rest does not; all-day DTEND is exclusive", () => {
  const ev = parseIcs(ICS);
  assert.equal(ev.length, 4);
  assert.deepEqual(ev[0], { from: "2027-01-09", to: "2027-01-12", summary: "Viaje a BuenosAires", allDay: true, hours: null });
  const b = blocks(ev, "2027-01-01", { ignore: [] });
  assert.deepEqual(b.map((x) => [x.from, x.to]), [["2027-01-09", "2027-01-12"], ["2027-01-20", "2027-01-20"]]);
  assert.match(b[1].why, /^ocupado/);
  const ig = blocks(ev, "2027-01-01", { ignore: [b[0].key] });
  assert.equal(ig[0].ignored, true);
  assert.equal(cleanCalUrl("webcal://x.com/a.ics"), "https://x.com/a.ics");
  assert.equal(cleanCalUrl("http://x.com/a.ics"), undefined);
  assert.equal(cleanCalUrl(""), null);
});
