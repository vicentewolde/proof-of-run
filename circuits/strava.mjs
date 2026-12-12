// Strava activity streams -> the same track points parseGpx returns. Runs in the browser: the route goes from
// Strava straight to this device and never through the Run or Pay server.

/** The Strava activity types that count for each sport (no e-bikes, no virtual rides). */
export const STRAVA_TYPES = { run: ["Run", "TrailRun"], walk: ["Walk", "Hike"], bike: ["Ride", "GravelRide", "MountainBikeRide"] };

/** Activities of this sport that carry a GPS route (a treadmill, trainer or manual entry has no route to prove). */
export const isOutdoorActivity = (a, sport = "run") =>
  (STRAVA_TYPES[sport] ?? STRAVA_TYPES.run).includes(a.sport_type ?? a.type) && !a.trainer && !a.manual && a.start_latlng?.length === 2;
/** Outdoor runs only (the coach and older callers). */
export const isOutdoorRun = (a) => isOutdoorActivity(a, "run");

/** [{lat, lon, time, hr}] from an activity and its streams fetched with key_by_type=true. */
export function streamsToPoints(activity, streams) {
  const start = Math.floor(Date.parse(activity.start_date) / 1000);
  const ll = streams.latlng?.data ?? [], t = streams.time?.data ?? [], hr = streams.heartrate?.data ?? [];
  const pts = [];
  for (let i = 0; i < Math.min(ll.length, t.length); i++) {
    const [lat, lon] = ll[i];
    if (Number.isFinite(lat) && Number.isFinite(lon)) pts.push({ lat, lon, time: start + t[i], hr: hr[i] ?? null });
  }
  return pts;
}
