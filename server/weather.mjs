// Weather at the start of a run (#coach-v1), from Open-Meteo (free, no key, no account). It receives only a point
// rounded to 0.1° (≈ 11 km) and a date: never the route. Heat and humidity raise heart rate and slow races, so the lab
// keeps temperature, humidity, dew point and wind next to each run.

const ARCHIVE = "https://archive-api.open-meteo.com/v1/archive";
const RECENT = "https://api.open-meteo.com/v1/forecast";
const VARS = "temperature_2m,relative_humidity_2m,dew_point_2m,wind_speed_10m";

/** { tempC, rh, dewC, windKmh } at `hour` ("YYYY-MM-DDTHH", UTC) near lat/lon, or null. */
export async function weatherAt({ lat, lon, hour }, { fetchImpl = fetch, now = Date.now() } = {}) {
  if (!(Number.isFinite(lat) && Number.isFinite(lon)) || !/^\d{4}-\d{2}-\d{2}T\d{2}$/.test(hour ?? "")) return null;
  const day = hour.slice(0, 10), recent = now - Date.parse(day) < 6 * 864e5;
  const q = new URLSearchParams({ latitude: lat.toFixed(1), longitude: lon.toFixed(1), hourly: VARS, timezone: "GMT",
    ...(recent ? { past_days: "7", forecast_days: "1" } : { start_date: day, end_date: day }) });
  const r = await fetchImpl(`${recent ? RECENT : ARCHIVE}?${q}`, { headers: { Accept: "application/json" } });
  if (!r.ok) throw Object.assign(new Error(`weather ${r.status}`), { status: r.status });
  const j = await r.json();
  const i = j?.hourly?.time?.indexOf(`${hour}:00`) ?? -1;
  if (i < 0) return null;
  const h = j.hourly, pick = (k) => (h[k]?.[i] == null ? null : Math.round(h[k][i] * 10) / 10);
  return { tempC: pick("temperature_2m"), rh: pick("relative_humidity_2m"), dewC: pick("dew_point_2m"), windKmh: pick("wind_speed_10m") };
}
