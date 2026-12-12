// Goal streak: the same rule in the browser (account box) and on the server (passport totals).
//
// Counting back from the most recent challenge: consecutive met challenges whose windows follow one another
// with a gap of no more than 3 days. Challenges still running (not met yet, deadline ahead) are skipped, so a
// fresh weekly goal does not break the streak; a missed one ends it.
//
// Each challenge: { t_start, t_end, met: boolean, running: boolean } (seconds).
export const STREAK_GAP = 3 * 86400;

export function streak(challenges) {
  const list = challenges.filter((c) => c && Number.isFinite(c.t_start) && Number.isFinite(c.t_end) && !(c.running && !c.met))
    .sort((a, b) => b.t_end - a.t_end || b.t_start - a.t_start);
  let n = 0, next = null; // next: the later challenge already counted
  for (const c of list) {
    if (!c.met) break;
    if (next && next.t_start - c.t_end > STREAK_GAP) break;
    n++;
    next = c;
  }
  return n;
}
