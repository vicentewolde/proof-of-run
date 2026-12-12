// Synthetic runs for demos and tests, as GPX text. Used by make-sample.mjs / make-cheat.mjs and by the web app's
// "Try a sample run" button (which dates the run inside the challenge window).
const lat0 = -33.4005, lon0 = -70.6032, R = 6371008.8;
const toLat = (north) => lat0 + (north / R) * (180 / Math.PI);
const head = (name) => `<?xml version="1.0"?><gpx version="1.1" creator="run-or-pay sample" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"><trk><name>${name}</name><trkseg>\n`;
const iso = (t) => new Date(t * 1000).toISOString();

/** 10.2 km in six laps of Parque Bicentenario (Santiago) at about 5:30 min/km, one point per second, with heart rate. */
export const HONEST_SECONDS = Math.round((1700 * 6) / (1000 / 330));
export function honestRun(start) {
  const lapMeters = 1700, speed = 1000 / 330;
  let out = head("Sample 10K");
  for (let s = 0; s <= HONEST_SECONDS; s++) {
    const along = (s * speed) % lapMeters, ang = (along / lapMeters) * 2 * Math.PI, r = lapMeters / (2 * Math.PI);
    const dy = r * Math.sin(ang), dx = r * (1 - Math.cos(ang));
    const lon = lon0 + (dx / (R * Math.cos((lat0 * Math.PI) / 180))) * (180 / Math.PI);
    out += `<trkpt lat="${toLat(dy).toFixed(7)}" lon="${lon.toFixed(7)}"><time>${iso(start + s)}</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${150 + (s % 7)}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>\n`;
  }
  return out + "</trkseg></trk></gpx>\n";
}

/** A steady effort of `meters` at `secPerKm` around the same park, one point every `step` seconds (with heart rate
 *  when `hr`). For time trials, walks and rides: e.g. pacedRun(start, 3100, 330) is 3.1 km at 5:30 min/km. */
export const pacedSeconds = (meters, secPerKm) => Math.round((meters / 1000) * secPerKm);
export function pacedRun(start, meters, secPerKm, { name = "Sample", step = 1, hr = true } = {}) {
  const lapMeters = 1700, speed = 1000 / secPerKm, secs = pacedSeconds(meters, secPerKm), r = lapMeters / (2 * Math.PI);
  let out = head(name);
  for (let s = 0; s <= secs; s += step) {
    const ang = (((s * speed) % lapMeters) / lapMeters) * 2 * Math.PI;
    const dy = r * Math.sin(ang), dx = r * (1 - Math.cos(ang));
    const lon = lon0 + (dx / (R * Math.cos((lat0 * Math.PI) / 180))) * (180 / Math.PI);
    const ext = hr ? `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${140 + (s % 9)}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>` : "";
    out += `<trkpt lat="${toLat(dy).toFixed(7)}" lon="${lon.toFixed(7)}"><time>${iso(start + s)}</time>${ext}</trkpt>\n`;
  }
  return out + "</trkseg></trk></gpx>\n";
}

/** A cheat: 3 km jogged at 5:30 min/km, then 12 km in a car at 50 km/h. The file says 15 km. */
export const CHEAT_SECONDS = Math.round(3000 / (1000 / 330)) + Math.round(12000 / (50 / 3.6));
export function carCheat(start) {
  let out = head("Car cheat"), t = 0, north = 0;
  for (const [m, v] of [[3000, 1000 / 330], [12000, 50 / 3.6]]) {
    for (let s = 0; s < Math.round(m / v); s += 2) {
      north += 2 * v; t += 2;
      out += `<trkpt lat="${toLat(north).toFixed(7)}" lon="${lon0}"><time>${iso(start + t)}</time></trkpt>\n`;
    }
  }
  return out + "</trkseg></trk></gpx>\n";
}
