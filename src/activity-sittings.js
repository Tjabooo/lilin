// Activity: what each "stopped watching" line really was. The log says when a player closed; the playback records
// (pulse.js, table playback_health) say how the video went. Put together, a line can tell how long the picture took
// after Play was pressed and how much was watched, and lines that aren't an end at all can be left out:
//   - the player closed one file and carried on with another (Play now → the finished download, another version, a
//     reloaded page): the same video by the same person began again within seconds. That is one watch.
//   - a tap that opened a video twice, or looked at it for a second right after finishing it.
// Pure: no database and no clock, so tests/activity-sittings.test.mjs can walk through all of it.
import { healthOf, problemsOf } from './pulse-rules.js';

const SEC = 1000;
const MIN = 60 * SEC;
const CARRY_MS = 20 * SEC;          // the next sitting began this soon after the last one closed: one watch
const OVERLAP_MS = MIN;             // clocks and late records; two that overlap for longer are two screens
const LATE_MS = 4 * 3600 * SEC;     // an end line may come this long after the last record (it never got to send one)
const STALE_MS = MIN;               // records that end this far from the line can't say how much was watched by then
const NEXT_END_MS = 3 * 3600 * SEC; // where a watch's own end line can turn up after its last record (paused for hours)
const DOUBLE_MS = MIN;
const CREDITS_MS = 10 * MIN;        // "finished" is logged with up to a tenth left; pausing in that last bit adds a little
const PREPARING_MS = 30 * MIN;      // Play now's start line comes when the stream is ready, long after they may have looked away
const isEnd = (e) => e.action === 'exit' || e.action === 'finished';

// The same video under any of its names: case, punctuation and a "(2007)" year don't count (public/app.js videoKey).
export const videoKey = (title) => String(title || '').replace(/ \((?:19|20)\d\d\)(?=$| S\d+ E\d+)/, '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
const keyOf = (user, title) => `${user}\n${videoKey(title)}`;
const group = (list, key) => {
  const out = new Map();
  for (const x of list) { const k = key(x); if (out.has(k)) out.get(k).push(x); else out.set(k, [x]); }
  return out;
};

// Sittings that follow each other within seconds on the same screen are one watch: [[sitting, …], …], oldest first.
export function watchesOf(sittings) {
  const out = [];
  for (const s of [...sittings].sort((a, b) => a.at - b.at)) {
    const into = out.findLast((w) => {
      const gap = s.at - w.at(-1).updated;
      return w.at(-1).device === s.device && w.at(-1).browser === s.browser && gap <= CARRY_MS && gap > -OVERLAP_MS;
    });
    if (into) into.push(s); else out.push([s]);
  }
  return out;
}

const sum = (list, f) => list.reduce((n, x) => n + (f(x) || 0), 0);
// One watch as Activity shows it. startMs: from pressing Play to the first picture, also when the first try gave up.
function factsOf(parts) {
  const first = parts.findIndex((s) => s.startMs != null);
  const began = first >= 0;
  const waited = sum(began ? parts.slice(0, first) : parts, (s) => s.waitedMs);
  const last = parts.at(-1);
  const whole = {
    source: parts[0].source, startMs: began ? waited + parts[first].startMs : null, waitedMs: began ? 0 : waited,
    stalls: sum(parts, (s) => s.stalls), stallMs: sum(parts, (s) => s.stallMs), longestMs: Math.max(...parts.map((s) => s.longestMs || 0)),
    recovered: sum(parts, (s) => s.recovered), fatal: last.fatal, code: last.code, room: parts.some((s) => s.room), played: sum(parts, (s) => s.played),
  };
  const worst = healthOf(whole) === 'rough' ? problemsOf(whole).find((p) => p.rough) : null;
  const facts = {
    from: parts[0].at, startMs: whole.startMs, waitedMs: whole.waitedMs, played: whole.played,
    stalls: whole.stalls, stallMs: whole.stallMs, longestMs: whole.longestMs, recovered: whole.recovered,
    sources: [...new Set(parts.map((s) => s.source))], height: Math.max(0, ...parts.map((s) => s.height || 0)) || null,
    mbps: parts.findLast((s) => s.mbps)?.mbps ?? null, room: whole.room,
  };
  const lag = worst && { kind: worst.kind, ...(worst.ms != null ? { ms: worst.ms } : {}), ...(worst.n != null ? { n: worst.n } : {}),
    ...(worst.kind === 'failed' ? { code: worst.code || 0 } : {}), played: whole.played };
  return { facts, lag: lag || null };
}

// events: play / exit / finished lines ({ user, action, detail, at, meta }); sittings: pulse-rules.js sessionFromRow.
// stillOn(user, title): they're in that video now, so it has no end yet.
// → Map(event → { drop } | { watch, lag, at, meta, end }); at and meta only when the line belongs somewhere else.
// end: { at, meta, watch, lag } on a start whose stop never got a line; meta.idle: a start that never showed a picture.
export function readWatches(events, sittings, { stillOn = () => false } = {}) {
  const out = new Map();
  const watches = new Map([...group(sittings.filter((s) => !s.live), (s) => keyOf(s.user, s.title))].map(([k, list]) => [k, watchesOf(list)]));
  for (const [key, unsorted] of group(events, (e) => keyOf(e.user, e.detail))) {
    const lines = [...unsorted].sort((a, b) => a.at - b.at);
    const ends = lines.filter(isEnd);
    const mine = watches.get(key) || [];
    const ended = new Set(ends.map((e) => placeOf(e, mine)?.watch).filter(Boolean));
    const on = stillOn(lines[0].user, lines[0].detail);
    const closedAt = new Map(); // a watch → where its finished line went
    for (const e of lines) {
      if (e.action === 'exit' && nothingNew(e, ends)) { out.set(e, { drop: true }); continue; }
      const found = placeOf(e, mine);
      if (!found) continue;
      const { watch, i } = found;
      if (e.action === 'finished') {
        // Logged at 90 % or as the credits began; they stopped when the player closed, also when they opened it again for the rest.
        const until = watch.at(-1).updated;
        const later = !on && until - e.at > 5 * SEC && until - e.at <= (e.meta?.duration || 0) * SEC * 0.15 + CREDITS_MS;
        if (later) closedAt.set(watch, until);
        out.set(e, { ...factsLine(watch, e), ...(later ? { at: until, meta: e.meta } : {}) });
        continue;
      }
      if (e.action === 'play') {
        if (closedAt.get(watch) > e.at) { out.set(e, { drop: true }); continue; } // reopened for the last bit: the finished line has it
        const line = factsLine(watch, e);
        if (!on && !ended.has(watch)) {
          ended.add(watch); // one end per watch, however many starts it logged
          if (watch.some((s) => s.startMs != null)) line.end = { at: Math.max(e.at, watch.at(-1).updated), meta: spotOf(watch), ...factsLine(watch) };
          else line.meta = { idle: true };
        }
        out.set(e, line);
        continue;
      }
      const rest = watch.slice(i + 1);
      if (!rest.some((s) => s.startMs != null)) { out.set(e, factsLine(watch.slice(0, i + 1), e)); continue; }
      // It went on after this line. Its own end says where it stopped; one that got lost is worked out from the records.
      const last = watch.at(-1);
      const more = sum(rest, (s) => s.played);
      if (ends.some((o) => o !== e && o.at > e.at && o.at >= rest[0].at && o.at <= last.updated + NEXT_END_MS) || stillOn(e.user, e.detail)) out.set(e, { drop: true });
      else if (more < 60) out.set(e, factsLine(watch));
      else {
        const m = e.meta || {};
        const time = Math.min((m.time || 0) + more, m.duration || Infinity);
        out.set(e, { ...factsLine(watch), at: Math.max(e.at, last.updated), meta: { time, ...(m.duration ? { duration: m.duration } : {}), about: true } });
      }
    }
  }
  return out;
}
// Where a watch without an end line got to: where its picture began plus what played, when the trail says where that was.
function spotOf(watch) {
  const pos = watch.find((s) => s.startMs != null)?.trail?.find((x) => x.k === 'start')?.pos;
  return { about: true, ...(Number.isFinite(pos) ? { time: pos + sum(watch, (s) => s.played) } : {}) };
}
function factsLine(parts, e = null) {
  const { facts, lag } = factsOf(parts);
  const off = e && isEnd(e) ? parts.at(-1).updated - e.at : 0;
  if (off < -STALE_MS) return { watch: { ...facts, played: null }, lag };
  // The player stayed open and went on hours later (a long pause): its numbers are for the whole of it, not up to here.
  if (e?.action === 'exit' && off > STALE_MS) return { watch: { from: facts.from, startMs: facts.startMs, waitedMs: facts.waitedMs, room: facts.room, played: null }, lag: null };
  return { watch: facts, lag };
}

// An exit that adds nothing: a second open that never loaded right beside another end of the same video, or a look at
// its first seconds after finishing it.
function nothingNew(e, ends) {
  const m = e.meta || {};
  if (m.loaded === false) {
    return (m.waited || 0) < 10 && ends.some((o) => o !== e && Math.abs(o.at - e.at) <= DOUBLE_MS
      && (o.action === 'finished' || o.meta?.loaded !== false || (o.meta.waited || 0) > (m.waited || 0)
        || ((o.meta.waited || 0) === (m.waited || 0) && o.at > e.at)));
  }
  return (m.time || 0) < 15 && ends.some((o) => o.action === 'finished' && o.at <= e.at && e.at - o.at <= 10 * MIN);
}

// Which watch a line is about, and which of its sittings: the one that closed as the line was written, else the newest
// that had begun by then and was still reporting.
function placeOf(e, watches) {
  let best = null;
  for (const watch of watches) {
    watch.forEach((s, i) => {
      if (e.action === 'play') { // logged when the stream opens, a while after Play was pressed
        const slack = s.source === 'partial' && s.startMs == null ? PREPARING_MS : 5 * SEC;
        if (s.at <= e.at + 5 * SEC && s.updated >= e.at - slack && (!best || s.at > best.s.at)) best = { watch, i, s };
        return;
      }
      const closes = Math.abs(s.updated - e.at) <= 5 * SEC && s.at < e.at;
      if (s.at > e.at || s.updated < e.at - LATE_MS) return;
      if (!best || (closes && !best.closes) || (closes === best.closes && s.at > best.s.at)) best = { watch, i, s, closes };
    });
  }
  return best;
}
