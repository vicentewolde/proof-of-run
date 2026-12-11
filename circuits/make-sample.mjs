// A synthetic 10.2 km run around Parque Bicentenario (Santiago) at about 5:30 min/km, one point per second, with heart rate.
import { writeFileSync } from "node:fs";

const start = Date.parse("2026-12-12T10:00:00Z") / 1000;
const lat0 = -33.4005, lon0 = -70.6032, R = 6371008.8;
const lapMeters = 1700, laps = 6, speed = 1000 / 330; // m/s
const total = lapMeters * laps, secs = Math.round(total / speed);
let out = '<?xml version="1.0"?><gpx version="1.1" creator="run-or-pay sample" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"><trk><name>Muestra 10K</name><trkseg>\n';
for (let s = 0; s <= secs; s++) {
  const along = (s * speed) % lapMeters, ang = (along / lapMeters) * 2 * Math.PI, r = lapMeters / (2 * Math.PI);
  const dy = r * Math.sin(ang), dx = r * (1 - Math.cos(ang));
  const lat = lat0 + (dy / R) * (180 / Math.PI), lon = lon0 + (dx / (R * Math.cos((lat0 * Math.PI) / 180))) * (180 / Math.PI);
  out += `<trkpt lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}"><time>${new Date((start + s) * 1000).toISOString()}</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${150 + (s % 7)}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>\n`;
}
out += "</trkseg></trk></gpx>\n";
writeFileSync(new URL("./sample-10k.gpx", import.meta.url), out);
console.log("sample-10k.gpx", total, "m,", secs, "s");
