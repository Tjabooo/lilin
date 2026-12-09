// Tonight's queue: each account's own list of films and episodes to play next, from any title, in play order. Kept
// here so it follows the person between devices (GET/POST /api/me/queue). The rules (keys, no doubles, the 50 cap,
// Play next / Add to queue / reorder) are public/queue-model.js, shared with the app. An item leaves when it starts
// playing (the app says so) or is finished anywhere (a progress save, Mark as watched).
//
// Also Shuffle's memory: when this person last watched each episode of a show, so a shuffle leans toward the ones
// they haven't seen lately (GET /api/me/shuffle?key=tv:ID).
import { database as db } from './accounts.js';
import { queueOp, playingKey } from '../public/queue-model.js';

export function initQueue() {
  db().exec(`
    CREATE TABLE IF NOT EXISTS play_queue (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      items TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
}

export function queueOf(userId) {
  if (userId == null) return [];
  const row = db().prepare('SELECT items FROM play_queue WHERE user_id = ?').get(userId);
  if (!row) return [];
  try { const list = JSON.parse(row.items); return Array.isArray(list) ? list : []; } catch { return []; }
}

function save(userId, items, now) {
  if (!items.length) { db().prepare('DELETE FROM play_queue WHERE user_id = ?').run(userId); return; }
  db().prepare(`INSERT INTO play_queue (user_id, items, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET items = excluded.items, updated_at = excluded.updated_at`).run(userId, JSON.stringify(items), now);
}

// One change ({ op, item | key | keys }, see queueOp). Returns the queue after it.
export function updateQueue(userId, body, now = Date.now()) {
  const had = queueOf(userId);
  const items = queueOp(had, body, now);
  if (items !== had) save(userId, items, now);
  return items;
}

// Finished (or ticked off as watched): it has no place in the queue any more. about: { titleKey, season, episode }.
export function dropPlayed(userId, about, mediaKey = null) {
  const key = playingKey(about, mediaKey);
  if (!key || userId == null) return false;
  const had = queueOf(userId);
  if (!had.some((i) => i.key === key)) return false;
  save(userId, had.filter((i) => i.key !== key), Date.now());
  return true;
}

// When this person last watched each episode of a show: { "3:7": ms }. Counts a finish, or five minutes of it.
export function lastWatched(userId, titleKey) {
  if (userId == null || !/^tv:\d+$/.test(String(titleKey || ''))) return {};
  const rows = db().prepare(`SELECT season, episode, MAX(COALESCE(finished_at, last_at)) AS at FROM watch_log
    WHERE user_id = ? AND title_key = ? AND season IS NOT NULL AND episode IS NOT NULL AND (finished = 1 OR seconds >= 300)
    GROUP BY season, episode`).all(userId, String(titleKey));
  return Object.fromEntries(rows.map((r) => [`${r.season}:${r.episode}`, r.at]));
}
