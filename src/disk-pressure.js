// The ordinary clean-up owns expiry and movie-park owns resume points. Under pressure
// we can also drop younger downloads, but never borrow space from a saved place.
import { groupOf } from './cleanup.js';

export const PROTECTED_DAYS = 7; // watched within this = never evicted
const WEEK = PROTECTED_DAYS * 86400e3;

// A show being watched gets to keep its next episodes until other unopened downloads
// run out. Watching a deleted episode still counts. Ties are stable across scans.
export function evictionOrder(videos, watched, now = Date.now(), group = groupOf) {
  const active = new Set();
  for (const [key, at] of watched) if (at >= now - WEEK) active.add(group(key));
  const candidates = [];
  for (const v of videos) {
    const last = watched.get(v.key) || 0;
    if (!v.download || v.existing || v.partway || last >= now - WEEK) continue;
    const rank = last ? 2 : active.has(group(v.key)) ? 1 : 0;
    candidates.push({ key: v.key, rank, age: last || v.addedAt });
  }
  return candidates.sort((a, b) => a.rank - b.rank || a.age - b.age || a.key.localeCompare(b.key)).map(v => v.key);
}

// Check all accounts, including people who no longer hold a library entry. A watch
// log without a saved position still buys a week. Recheck after async file/torrent
// lookups, just before deletion, so a newly started stream wins the race.
export function canEvict(db, key, now = Date.now()) {
  const rows = db.prepare('SELECT source FROM library WHERE media_key = ?').all(key);
  if (!rows.some(r => r.source === 'download') || rows.some(r => r.source === 'existing')) return false;
  const ref = 'm:' + key;
  return !db.prepare('SELECT 1 FROM progress WHERE ref = ? AND (position > 0 OR updated_at >= ?) LIMIT 1').get(ref, now - WEEK)
    && !db.prepare('SELECT 1 FROM watch_log WHERE ref = ? AND last_at >= ? LIMIT 1').get(ref, now - WEEK);
}

export function candidates(accounts) {
  const { videos, watched } = accounts.cleanupFacts();
  const db = accounts.database();
  const downloads = new Set(db.prepare("SELECT DISTINCT media_key FROM library WHERE source = 'download'").all().map(r => r.media_key));
  const partway = new Set(db.prepare("SELECT DISTINCT ref FROM progress WHERE ref LIKE 'm:%' AND position > 0").all().map(r => r.ref.slice(2)));
  return evictionOrder(videos.map(v => ({ ...v, download: downloads.has(v.key), partway: partway.has(v.key) })), watched);
}

// Read the filesystem again after each successful removal. Never count the size of
// a sparse file, an open handle, or an asynchronous torrent deletion as free space.
export async function makeRoom({ free, target, list, remove }) {
  let left = await free();
  if (!target || left == null || left >= target) return left;
  for (const key of await list()) {
    if (!await remove(key)) continue;
    const before = left;
    left = await free();
    if (left == null || left >= target || left <= before) break;
  }
  return left;
}
