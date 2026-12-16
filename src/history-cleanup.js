// Clean up history (owners, You → Clean up history): everything someone has played, read in Comics or opened in
// Books, one line per title, newest first, each with Remove. Owners click on a lot just to test things; without
// this those clicks come back in Continue watching, "Got some time?", Continue reading, For you, the profile and
// Wrapped. Remove takes the person's own record of that title away:
//   watch  every watch_log row of the title (the diary, Wrapped, the profile, For you's seeds, Next episode); the
//          caller clears the resume points (refs) and hides the title from Continue watching.
//   comic  every chapter read of the series (manga_read: Continue reading, chapter ticks, profile numbers).
//   book   where they are in the book and that they finished it (book_progress, read_done). It stays on their shelf.
//   Both also take the title's reading time off the reading cards and week graph (reading.forgetTime; ebi 12-16).
// Deliberate things stay: ratings, likes, follows, highlights, My list.
import { database, userById } from './accounts.js';
import { titlesOf } from './manga.js';
import { forgetTime } from './reading.js';
import { readTouches } from './activity.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const MAX = 2000;
const has = (name) => Boolean(database().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

// [{ kind: 'watch'|'comic'|'book', key, title, at, ...what to say about it }], newest first.
export async function list(userId, { mangaTitles = titlesOf } = {}) {
  const db = database();
  const out = [];
  // Watched: per title (TMDB key), or per file when the title wasn't known.
  for (const r of db.prepare(`SELECT COALESCE(title_key, 'file:' || ref) AS key, MAX(title) AS title, SUM(seconds) AS seconds,
      MAX(finished) AS finished, MAX(last_at) AS at, COUNT(DISTINCT CASE WHEN episode IS NOT NULL THEN season || ':' || episode END) AS episodes
      FROM watch_log WHERE user_id = ? GROUP BY COALESCE(title_key, 'file:' || ref) ORDER BY at DESC LIMIT ?`).all(userId, MAX)) {
    out.push({ kind: 'watch', key: r.key, title: r.title || '', at: r.at, seconds: Math.round(r.seconds || 0), finished: Boolean(r.finished),
      episodes: r.episodes || 0, show: r.key.startsWith('tv:') });
  }
  if (has('manga_read')) {
    const rows = db.prepare(`SELECT manga_id AS id, COUNT(*) AS chapters, SUM(done) AS done, MAX(at) AS at FROM manga_read
      WHERE user_id = ? GROUP BY manga_id ORDER BY at DESC LIMIT ?`).all(userId, MAX);
    const names = await mangaTitles(rows.map((r) => r.id)).catch(() => new Map());
    const rated = has('manga_rating') ? new Map(db.prepare('SELECT manga_id, title FROM manga_rating WHERE user_id = ?').all(userId).map((r) => [r.manga_id, r.title])) : new Map();
    for (const r of rows) {
      out.push({ kind: 'comic', key: `manga:${r.id}`, title: names.get(r.id) || rated.get(r.id) || '', at: r.at, chapters: r.chapters, done: r.done || 0,
        cover: `/api/manga/cover/${r.id}` });
    }
  }
  if (has('book_progress')) {
    const rows = db.prepare(`SELECT b.id, b.title, b.has_cover, p.percent, p.done, p.at FROM book_progress p JOIN books b ON b.id = p.book_id
      WHERE p.user_id = ? ORDER BY p.at DESC LIMIT ?`).all(userId, MAX);
    const seen = new Set(rows.map((r) => r.id));
    // Finished long ago with no place kept any more: the finish alone still counts on the profile.
    const done = has('read_done') ? db.prepare("SELECT item_id AS id, title, at FROM read_done WHERE user_id = ? AND kind = 'book'").all(userId).filter((r) => !seen.has(r.id)) : [];
    for (const r of rows) {
      out.push({ kind: 'book', key: `book:${r.id}`, title: r.title || '', at: r.at, percent: Math.round(r.percent || 0),
        finished: Boolean(r.done), cover: r.has_cover > 0 ? `/api/books/cover/${r.id}?v=${r.has_cover}` : null });
    }
    for (const r of done) out.push({ kind: 'book', key: `book:${r.id}`, title: r.title || '', at: r.at, percent: 100, finished: true, cover: null });
  }
  return out.sort((a, b) => (b.at || 0) - (a.at || 0));
}

// Remove one line. Returns { refs } (watch: the progress refs to clear) for the caller.
export function remove(userId, key) {
  const db = database();
  key = String(key || '');
  let m;
  if ((m = /^(movie|tv):(\d{1,9})$/.exec(key))) {
    const refs = db.prepare('SELECT DISTINCT ref FROM watch_log WHERE user_id = ? AND title_key = ?').all(userId, key).map((r) => r.ref);
    db.prepare('DELETE FROM watch_log WHERE user_id = ? AND title_key = ?').run(userId, key);
    return { kind: 'watch', refs, hide: key };
  }
  if ((m = /^file:(.{1,1000})$/s.exec(key))) {
    db.prepare('DELETE FROM watch_log WHERE user_id = ? AND title_key IS NULL AND ref = ?').run(userId, m[1]);
    return { kind: 'watch', refs: [m[1]], hide: null };
  }
  if ((m = /^manga:(\d{1,9})$/.exec(key))) {
    // every series' chapter saves count as touches too (comics rarely have Activity lines)
    const saves = has('manga_read') ? db.prepare('SELECT manga_id AS id, at FROM manga_read WHERE user_id = ?').all(userId).map((r) => ({ at: r.at, id: r.id, ms: 0 })) : [];
    forgetTime(userId, 'comic', Number(m[1]), [...readTouches(userById(userId)?.email, 'comic'), ...saves]);
    if (has('manga_read')) db.prepare('DELETE FROM manga_read WHERE user_id = ? AND manga_id = ?').run(userId, Number(m[1]));
    return { kind: 'comic', refs: [] };
  }
  if ((m = /^book:(\d{1,9})$/.exec(key))) {
    const saves = has('book_progress') ? db.prepare('SELECT book_id AS id, at FROM book_progress WHERE user_id = ?').all(userId).map((r) => ({ at: r.at, id: r.id, ms: 0 })) : [];
    forgetTime(userId, 'book', Number(m[1]), [...readTouches(userById(userId)?.email, 'book'), ...saves]);
    if (has('book_progress')) db.prepare('DELETE FROM book_progress WHERE user_id = ? AND book_id = ?').run(userId, Number(m[1]));
    if (has('read_done')) db.prepare("DELETE FROM read_done WHERE user_id = ? AND kind = 'book' AND item_id = ?").run(userId, Number(m[1]));
    return { kind: 'book', refs: [] };
  }
  throw fail(400, 'Which film or show?');
}
