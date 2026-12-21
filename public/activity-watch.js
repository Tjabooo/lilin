// Activity: the facts about one watch (src/activity-sittings.js puts them on play, exit and finished lines), in words.
// A line shows the two or three that matter; the rest opens under it. No page in here, so tests can read the words.
import { T } from './i18n.js';
import { spanText, sourceText } from './pulse.js';

const MIN = 60000;
export function longSpan(ms) {
  const m = Math.round(ms / MIN);
  return m < 60 ? spanText(ms) : m % 60 ? T('{0} h {1} min', Math.floor(m / 60), m % 60) : T('{0} h', m / 60);
}
// Worth a warning colour: Play now has to fetch the start of the video first, so it gets longer.
const slowStart = (w) => w.startMs > (w.sources?.[0] === 'partial' ? 60000 : 10000);

// The tags on the line itself: [{ text, hint, warn }]. started: the clock time it began, for a line that is about its end.
export function watchTags(w, { action, time = null, started = null } = {}) {
  const out = [];
  const took = w?.startMs != null && !w.room;
  if (started && !took) out.push({ text: T('started {0}', started) });
  if (!w) return out;
  // In a Watch Together room the start waits for the others, so the number says nothing about the video.
  if (took) out.push({ text: started ? T('started {0}, took {1}', started, spanText(w.startMs)) : T('took {0} to start', spanText(w.startMs)), hint: T('From pressing Play to the first picture'), warn: slowStart(w) });
  // Only when the spot in the video doesn't already say it: they began partway, skipped, or watched some twice.
  if (action !== 'play' && w.played >= 60 && (time == null || Math.abs(time - w.played) > Math.max(120, w.played * 0.1))) {
    out.push({ text: T('watched for {0}', longSpan(Math.floor(w.played / 60) * MIN)), hint: T('How long it actually played this time') });
  }
  return out;
}

const pictureName = (h) => (h > 1100 ? '4K' : h > 720 ? '1080p' : h > 480 ? '720p' : `${h}p`); // widescreen films are less tall than their name
// What opens under a line: [[name, value], …]. at: when it ended; clock: ms → "17:35:37".
export function watchRows(w, { action, at, duration = null, device = null, clock } = {}) {
  if (!w) return [];
  const rows = [[T('Pressed Play'), clock(w.from)]];
  if (w.startMs != null) rows.push([T('Started playing'), w.room ? T('{0}, after {1} (the room waited for everyone)', clock(w.from + w.startMs), spanText(w.startMs)) : T('{0}, after {1}', clock(w.from + w.startMs), spanText(w.startMs))]);
  else if (w.waitedMs > 0) rows.push([T('Started playing'), T('never, waited {0}', spanText(w.waitedMs))]);
  const ended = action !== 'play';
  if (ended && w.startMs != null && w.played != null) {
    rows.push([T('Time watched'), duration > 0 ? T('{0} of {1}', longSpan(w.played * 1000), longSpan(duration * 1000)) : longSpan(w.played * 1000)]);
    const idle = at - w.from - w.startMs - w.played * 1000 - (w.stallMs || 0);
    if (idle >= MIN) rows.push([T('Time paused'), longSpan(idle)]);
  }
  if (w.startMs != null && w.stalls != null && (ended || w.stalls > 0)) {
    rows.push([T('Froze'), !w.stalls ? T('never') : w.stalls === 1 ? T('once, {0}', spanText(w.stallMs)) : T('{0} times, {1} in all, longest {2}', w.stalls, spanText(w.stallMs), spanText(w.longestMs))]);
  }
  if (w.recovered > 0) rows.push([T('Broke off'), w.recovered === 1 ? T('once, and came back') : T('{0} times, and came back', w.recovered)]);
  if (w.sources?.length) rows.push([T('Played from'), w.sources.map(sourceText).join(' → ')]);
  if (w.height) rows.push([T('Picture'), pictureName(w.height)]);
  if (w.mbps) rows.push([T('Their connection'), `${w.mbps >= 10 ? Math.round(w.mbps) : w.mbps} Mbit/s`]);
  if (w.room) rows.push([T('Watch Together'), T('yes')]);
  if (device) rows.push([T('Device'), device]);
  return rows;
}
