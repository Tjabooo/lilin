// Activity: a Download told as one line (src/download-story.js puts `story` on it), in words. The line says how it went;
// the arrow has the times, the size, the release and every release that was given up on. No page in here, so tests can read it.
import { T } from './i18n.js';
import { longSpan } from './activity-watch.js';

const WHY = { slow: 'too slow', dead: 'nobody was sharing it', fake: 'a fake', film: 'a different film', blocked: 'blocked by the content filter' };
const span = (ms) => (ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))} s` : longSpan(ms));
const whyText = (t) => (t.speed != null && t.need ? T('too slow, {0} of {1} MB/s', t.speed, t.need) : T(WHY[t.why] || 'given up on'));

// Several downloads folded into one line (episodes asked for one by one) → one story.
export function joinStories(list) {
  const all = list.filter(Boolean);
  if (!all.length) return null;
  if (all.length === 1) return all[0];
  const states = new Set(all.map((s) => s.state));
  const at = all.map((s) => s.at).filter(Boolean);
  return {
    asked: Math.min(...all.map((s) => s.asked)), ...(at.length ? { at: Math.max(...at) } : {}),
    files: all.reduce((n, s) => n + s.files, 0), done: all.reduce((n, s) => n + s.done, 0),
    size: all.reduce((n, s) => n + (s.size || 0), 0) || null, tries: all.flatMap((s) => s.tries), names: [...new Set(all.flatMap((s) => s.names))],
    state: states.size === 1 ? [...states][0] : [...states].every((s) => s === 'here' || s === 'had') ? 'here' : all.some((s) => s.done) ? 'part' : 'coming',
  };
}

// Lines that ended differently stay apart, so one that failed isn't hidden among those that came.
export const storyGroup = (s) => (!s ? '' : s.state === 'failed' || s.state === 'cancelled' || s.state === 'had' ? s.state : 'ok');

export function storySays(d, s, better = false) {
  switch (s?.state) {
    case 'here': return better ? T('got a better copy of {0}', d) : T('downloaded {0}', d);
    case 'had': return T('asked for {0}, which was already here', d);
    case 'failed': return T('asked for {0}, but no copy worked', d);
    case 'cancelled': return T('cancelled the download of {0}', d);
    default: return better ? T('started downloading a better copy of {0}', d) : T('started downloading {0}', d);
  }
}

// [{ text, hint, warn }]
export function storyTags(s) {
  if (!s) return [];
  const out = [];
  if (s.state === 'here' && s.at) out.push({ text: T('took {0}', span(Math.max(0, s.at - s.asked))), hint: T('From asking for it to all of it being here') });
  if (s.state === 'part') out.push({ text: T('{0} of {1} here', s.done, s.files) });
  if (s.state === 'coming') out.push({ text: T('on its way') });
  if (s.tries.length && s.state !== 'had') out.push({ text: s.tries.length === 1 ? T('1 bad copy skipped') : T('{0} bad copies skipped', s.tries.length), hint: s.tries.map((t) => `${t.name}: ${whyText(t)}`).join('\n'), warn: true });
  return out;
}

// What opens under the line: [[name, value, wide]]
export function storyRows(s, { clock, bytes }) {
  if (!s) return [];
  const rows = [[T('Asked for'), clock(s.asked)]];
  if (s.at) {
    rows.push([s.state === 'part' ? T('Newest part here') : T('All here'), T('{0}, after {1}', clock(s.at), span(Math.max(0, s.at - s.asked)))]);
  }
  if (s.size) rows.push([T('Size'), bytes(s.size)]);
  if (s.message) rows.push([T('Why'), s.message, true]);
  if (s.names.length) rows.push([s.names.length === 1 ? T('Release') : T('Releases'), s.names, true]);
  if (s.tries.length) rows.push([T('Skipped'), s.tries.map((t) => `${t.name} (${whyText(t)})`), true]);
  return rows;
}
