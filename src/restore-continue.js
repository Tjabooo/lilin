// Restore Continue watching: when the library's files are gone (a wiped or dead drive), everyone's
// Continue watching row empties, because its cards come from files in the library. Progress and the
// watch log survive, so this rebuilds what each row held (partway titles + Up next, newest first, at
// most 12 per person, the way the app picks them) as a list of downloads. server.js starts them.
import { database } from './accounts.js';
import { lastFinished } from './social.js';

const FINISHED_SHARE = 0.9;        // public/app.js: watched this far = finished
export const PER_PERSON = 12;      // public/app.js: continueItems keeps at most 12 cards
const UP_NEXT_DAYS = 60;           // an Up next card older than this is not worth fetching again
const DAY = 86400000;

const partlyWatched = (p) => p.duration > 0 && (p.position >= 60 || p.position / p.duration > 0.01) && p.position / p.duration < FINISHED_SHARE;

// [{ userId, key: "tv:1408" | "movie:557", title, season, episode, kind: 'resume' | 'next', at }]
// limit: cards per person (server.js passes Infinity and counts only the ones that still have an episode to fetch).
export function continueWanted({ now = Date.now(), db = database(), finishedOf = lastFinished, limit = PER_PERSON } = {}) {
  const byRef = new Map();
  for (const r of db.prepare('SELECT ref, title_key, title, season, episode FROM watch_log WHERE title_key IS NOT NULL ORDER BY last_at').all()) byRef.set(r.ref, r);
  const hidden = new Map(db.prepare('SELECT user_id, key, at FROM continue_hidden').all().map((r) => [`${r.user_id}|${r.key}`, r.at]));
  const isHidden = (userId, key, at) => (hidden.get(`${userId}|${key}`) ?? -1) >= at;
  const per = new Map();
  const add = (userId, x) => { if (!per.has(userId)) per.set(userId, []); per.get(userId).push(x); };
  for (const p of db.prepare('SELECT user_id, ref, position, duration, updated_at FROM progress').all()) {
    if (!partlyWatched(p)) continue;
    const w = byRef.get(p.ref);
    if (!w || isHidden(p.user_id, w.title_key, p.updated_at)) continue;
    add(p.user_id, { key: w.title_key, title: w.title, season: w.season, episode: w.episode, kind: 'resume', at: p.updated_at });
  }
  for (const { user_id: userId } of db.prepare('SELECT DISTINCT user_id FROM watch_log WHERE finished = 1').all()) {
    for (const [key, f] of Object.entries(finishedOf(userId))) {
      if (now - f.at > UP_NEXT_DAYS * DAY || isHidden(userId, key, f.at)) continue;
      add(userId, { key, title: null, season: f.season, episode: f.episode, kind: 'next', at: f.at });
    }
  }
  const out = [];
  for (const [userId, list] of per) {
    list.sort((a, b) => b.at - a.at);
    const seen = new Set();
    for (const x of list) {
      if (seen.has(x.key) || seen.size >= limit) continue;
      seen.add(x.key);
      out.push({ userId, ...x });
    }
  }
  return out.sort((a, b) => b.at - a.at);
}
