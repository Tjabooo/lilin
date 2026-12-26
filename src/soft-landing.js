// Soft landing: a video picked up again after a day away starts where the talking last paused before the saved second,
// so nobody lands in the middle of a sentence they no longer remember the beginning of. Only the TV apps ask
// (/api/play-link?at=SECONDS); the lines come from the subtitles saved beside the video, whether they're shown or not.
export const AWAY_MS = 12 * 3600_000; // yesterday evening to this evening is under 24 hours
export const MOST_BACK_S = 45;
export const PLAIN_BACK_S = 10; // nothing saved, or nobody has spoken for a while
const PAUSE_S = 3; // this long without a word: a conversation ended
const BREATH_S = 1.2; // no such pause: the longest one at least this long
const LEAST_BACK_S = 4;
const QUIET_S = 20;

// cues: [{ start, end }] in seconds, sorted. at: the saved second. introEnd: when the opening titles end, if known.
export function landing(cues, at, { introEnd = null } = {}) {
  if (!(at > 0)) return 0;
  const floor = Math.max(0, at - MOST_BACK_S);
  const near = (cues || []).filter((c) => c.start <= at && c.end >= floor - 60);
  let to = null;
  const last = near[near.length - 1];
  if (last && at - last.end < QUIET_S) {
    let best = null, end = null; // end: how far the talking before a line reached (two people can talk at once)
    for (const c of near) {
      const gap = end == null ? Infinity : c.start - end;
      if (c.start >= floor && c.start <= at - LEAST_BACK_S) {
        if (gap >= PAUSE_S) best = { gap: Infinity, start: c.start, lead: Math.min(1, gap / 2) };
        else if (gap >= BREATH_S && (!best || gap > best.gap)) best = { gap, start: c.start, lead: gap / 2 };
      }
      end = Math.max(end ?? 0, c.end);
    }
    if (best) to = Math.max(floor, best.start - best.lead);
  }
  to ??= at - PLAIN_BACK_S;
  if (introEnd != null && introEnd <= at) to = Math.max(to, introEnd);
  return Math.max(0, Math.round(to * 10) / 10);
}

// saved: this person's progress for the video ({ time, at }). The place to start, or null for exactly where they asked
// (they were here a moment ago, or `at` isn't where they stopped: another line, a place picked on the timeline).
export function softPoint(saved, at, { cues = [], introEnd = null, now = Date.now() } = {}) {
  if (!saved || !(at > 0) || !(Number(saved.at) > 0) || now - saved.at < AWAY_MS || Math.abs(Number(saved.time) - at) > 2) return null;
  const to = landing(cues, at, { introEnd });
  return to < at ? to : null;
}
