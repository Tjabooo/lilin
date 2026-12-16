// Friends (the Friends tab): what your friends have been up to, a bit like Letterboxd's activity feed, plus a few
// things that give having friends on Lilin a point:
//
//   - the feed: films and shows they watched (with their stars, like, rewatch mark and review), reviews written later,
//     books finished and comic chapters read, newest first, over the last FEED_DAYS days. Anyone can give a line a
//     heart; the friend it belongs to gets told (push kind 'comment');
//   - right now: friends playing or reading something at this moment (activity.js nowFor / readingFor);
//   - this week: you and your friends ranked by hours watched and read in the last 7 days;
//   - friends' picks: titles your friends liked (thumbs up, or 4+ stars on a written review) that you haven't
//     watched yet, the ones most friends agree on first.
//
// Privacy follows the profiles (profiles.js access + sections): a friend only shows when their profile is open to you
// (public, or friends-only), and each part only while its profile section is on: watching needs 'recent', reviews
// 'reviews', likes 'liked', the weekly numbers 'stats'. Titles they hide from their profile stay out everywhere,
// "right now" included. A line's stars show as they do in the profile's diary. Restricted
// people have no friends (friends.js), so they get an empty page.
import { database, userById, isRestricted } from './accounts.js';
import { friendIds, areFriends } from './friends.js';
import * as profiles from './profiles.js';
import { hiddenKeys } from './profile-hidden.js';
import { localDay } from './social.js';

export const FEED_DAYS = 30;
const DAY = 86400000;
const MAX_ITEMS = 160;
const PER_FRIEND = 80; // diary lines read per friend
const db = () => database();
const fail = (status, message) => Object.assign(new Error(message), { status });
const ITEM = /^[wrbc]\|[^\u0000-\u001f]{1,220}$/;

let ready = false;
const ensure = () => {
  if (ready) return;
  db().exec(`
    CREATE TABLE IF NOT EXISTS feed_hearts (
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      item TEXT NOT NULL,
      from_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      at INTEGER NOT NULL,
      PRIMARY KEY (owner_id, item, from_id)
    );
    CREATE INDEX IF NOT EXISTS feed_hearts_owner ON feed_hearts(owner_id, at);
  `);
  ready = true;
};
export function initFeed() { ensure(); }

// The friends whose profile the viewer may see, with which of its sections are on.
export function visibleFriends(viewer) {
  if (!viewer?.id || isRestricted(viewer)) return [];
  const out = [];
  for (const id of friendIds(viewer.id)) {
    const u = userById(id);
    if (!u) continue;
    let sight;
    try { sight = profiles.access(viewer, u); } catch { continue; }
    if (sight !== 'full') continue;
    const p = profiles.profileOf(u);
    const on = new Set(p.sections.filter((s) => s.on).map((s) => s.id));
    out.push({ user: u, handle: p.handle, on, hide: hiddenKeys(u.id) });
  }
  return out;
}
const personOf = (f) => ({ id: f.user.id, name: f.user.name || 'Someone', avatar: f.user.avatar || null, handle: f.handle });

// A review written within this long of a watch belongs to that line ("watched and reviewed").
const REVIEW_JOINS = 36 * 3600000;

// The feed, newest first. Comic lines come back with mangaId and no title: the server names them (manga.titlesOf).
export function items(viewer, { now = Date.now(), friends = visibleFriends(viewer) } = {}) {
  ensure();
  const since = now - FEED_DAYS * DAY;
  const out = [];
  for (const f of friends) {
    const who = personOf(f);
    const watched = [];
    if (f.on.has('recent')) {
      let offset = 0;
      outer: for (;;) {
        const { entries, more } = profiles.diary(f.user.id, { offset, limit: 60, hide: f.hide });
        for (const e of entries) {
          if (e.at < since || watched.length >= PER_FRIEND) break outer;
          watched.push({ id: `w|${e.key}|${e.day}`, kind: 'watch', who, at: e.at, key: e.key, type: e.type, title: e.title, day: e.day,
            episodes: e.episodes, rewatch: e.rewatch, stars: e.stars ?? null, liked: Boolean(e.liked), letterboxd: e.letterboxd && !e.lilin });
        }
        if (!more) break;
        offset += 60;
      }
    }
    if (f.on.has('reviews')) {
      const { reviews } = profiles.reviewsBy(f.user.id, { limit: 30, others: true });
      for (const r of reviews) {
        if (r.created < since || f.hide.has(r.key)) continue;
        const review = { text: r.text, spoiler: r.spoiler, stars: r.stars ?? null };
        const line = watched.find((w) => w.key === r.key && !w.review && Math.abs(w.at - r.created) < REVIEW_JOINS);
        if (line) { line.review = review; line.stars = r.stars ?? line.stars; continue; }
        out.push({ id: `r|${r.key}`, kind: 'review', who, at: r.created, key: r.key, title: r.title, review, stars: r.stars ?? null,
          liked: Boolean(db().prepare('SELECT 1 FROM ratings WHERE user_id = ? AND title_key = ? AND value = 1').get(f.user.id, r.key)) });
      }
    }
    out.push(...watched);
    if (f.on.has('stats') || f.on.has('recent')) {
      let books = [];
      try { books = db().prepare("SELECT item_id, title, at FROM read_done WHERE user_id = ? AND kind = 'book' AND at >= ? ORDER BY at DESC LIMIT 20").all(f.user.id, since); } catch { /* nobody has read here yet: no table */ }
      for (const b of books) out.push({ id: `b|${b.item_id}`, kind: 'book', who, at: b.at, bookId: b.item_id, title: b.title, cover: `/api/books/cover/${b.item_id}` });
      // Comics: one line per series per day, with how many chapters were finished.
      let rows = [];
      try {
        rows = db().prepare(`SELECT manga_id, COUNT(*) AS n, MAX(at) AS at, MIN(at) AS first FROM manga_read WHERE user_id = ? AND done = 1 AND at >= ?
          GROUP BY manga_id, date(at / 1000, 'unixepoch', 'localtime') ORDER BY at DESC LIMIT 40`).all(f.user.id, since);
      } catch { /* Comics never set up: no table */ }
      for (const c of rows) out.push({ id: `c|${c.manga_id}|${localDay(c.at)}`, kind: 'comic', who, at: c.at, mangaId: c.manga_id, chapters: c.n, cover: `/api/manga/cover/${c.manga_id}` });
    }
  }
  out.sort((a, b) => b.at - a.at);
  const page = out.slice(0, MAX_ITEMS);
  addHearts(viewer, page);
  return page;
}

// Hearts on each line: how many, the first few names, and whether the viewer gave one.
function addHearts(viewer, list) {
  if (!list.length) return;
  const byOwner = new Map();
  for (const it of list) {
    if (!byOwner.has(it.who.id)) byOwner.set(it.who.id, new Map());
    byOwner.get(it.who.id).set(it.id, it);
    it.hearts = { n: 0, mine: false, names: [] };
  }
  const get = db().prepare('SELECT item, from_id FROM feed_hearts WHERE owner_id = ? ORDER BY at');
  for (const [owner, wanted] of byOwner) {
    for (const r of get.all(owner)) {
      const it = wanted.get(r.item);
      if (!it) continue;
      it.hearts.n++;
      if (r.from_id === viewer.id) it.hearts.mine = true;
      else if (it.hearts.names.length < 3) {
        const u = userById(r.from_id);
        if (u && !isRestricted(u)) it.hearts.names.push(u.name || 'Someone');
      }
    }
  }
}

// Give (on) or take back a heart on one of a friend's lines. Returns { n, mine, fresh } (fresh: a new heart, worth
// telling them about).
export function heart(viewer, ownerId, item, on, now = Date.now()) {
  ensure();
  ownerId = Number(ownerId);
  item = String(item || '');
  if (!ITEM.test(item)) throw fail(400, 'Which line?');
  if (!viewer?.id || isRestricted(viewer)) throw fail(403, 'Friends aren’t available on your account.');
  if (ownerId === viewer.id) throw fail(400, 'That one’s yours.');
  if (!areFriends(viewer.id, ownerId)) throw fail(403, 'Only friends can give hearts.');
  let fresh = false;
  if (on) fresh = db().prepare('INSERT OR IGNORE INTO feed_hearts (owner_id, item, from_id, at) VALUES (?, ?, ?, ?)').run(ownerId, item, viewer.id, now).changes > 0;
  else db().prepare('DELETE FROM feed_hearts WHERE owner_id = ? AND item = ? AND from_id = ?').run(ownerId, item, viewer.id);
  const n = db().prepare('SELECT COUNT(*) AS n FROM feed_hearts WHERE owner_id = ? AND item = ?').get(ownerId, item).n;
  return { n, mine: Boolean(on), fresh };
}

// This week: the viewer and each friend who shows their numbers, by time watched + read in the last 7 days.
export function week(viewer, { now = Date.now(), friends = visibleFriends(viewer) } = {}) {
  const from = localDay(now - 6 * DAY);
  const row = (u, handle) => {
    const w = db().prepare('SELECT COALESCE(SUM(seconds), 0) AS s FROM watch_log WHERE user_id = ? AND day >= ?').get(u.id, from).s;
    const films = db().prepare("SELECT COUNT(DISTINCT title_key) AS n FROM watch_log WHERE user_id = ? AND day >= ? AND title_key LIKE 'movie:%' AND (seconds >= 2400 OR finished = 1)").get(u.id, from).n;
    const eps = db().prepare("SELECT COUNT(DISTINCT ref) AS n FROM watch_log WHERE user_id = ? AND day >= ? AND title_key LIKE 'tv:%' AND (seconds >= 900 OR finished = 1)").get(u.id, from).n;
    let read = 0;
    try { read = db().prepare('SELECT COALESCE(SUM(secs), 0) AS s FROM read_log WHERE user_id = ? AND day >= ?').get(u.id, from).s; } catch { /* no reading yet */ }
    return { id: u.id, name: u.name || 'Someone', avatar: u.avatar || null, handle, me: u.id === viewer.id, watched: Math.round(w), read: Math.round(read), films, episodes: eps };
  };
  const rows = [row(viewer, profiles.profileOf(viewer).handle), ...friends.filter((f) => f.on.has('stats')).map((f) => row(f.user, f.handle))];
  return rows.filter((r) => r.me || r.watched + r.read > 0).sort((a, b) => (b.watched + b.read) - (a.watched + a.read));
}

// Friends' picks: titles friends liked that the viewer hasn't watched or rated yet. [{ key, title, by: [person] }]
export function picks(viewer, { friends = visibleFriends(viewer), limit = 16 } = {}) {
  const seen = new Set(db().prepare('SELECT DISTINCT title_key FROM watch_log WHERE user_id = ? AND title_key IS NOT NULL').all(viewer.id).map((r) => r.title_key));
  for (const r of db().prepare('SELECT title_key FROM ratings WHERE user_id = ?').all(viewer.id)) seen.add(r.title_key);
  const by = new Map();
  const add = (f, key, title, at) => {
    if (!key || seen.has(key) || f.hide.has(key)) return;
    let x = by.get(key);
    if (!x) { x = { key, title, by: [], at: 0 }; by.set(key, x); }
    if (x.by.some((p) => p.id === f.user.id)) return;
    x.by.push(personOf(f));
    x.at = Math.max(x.at, at || 0);
    x.title ||= title;
  };
  for (const f of friends) {
    if (f.on.has('liked')) for (const r of db().prepare('SELECT title_key, title, updated_at FROM ratings WHERE user_id = ? AND value = 1 ORDER BY updated_at DESC LIMIT 200').all(f.user.id)) add(f, r.title_key, r.title, r.updated_at);
    if (f.on.has('reviews')) for (const r of db().prepare("SELECT title_key, title, created_at FROM reviews WHERE user_id = ? AND text != '' AND stars >= 4 ORDER BY created_at DESC LIMIT 100").all(f.user.id)) add(f, r.title_key, r.title, r.created_at);
  }
  return [...by.values()].sort((a, b) => b.by.length - a.by.length || b.at - a.at).slice(0, limit);
}

// Right now: friends with something playing or open. nowFor/readingFor come from activity.js; keyOf(userId, ref)
// finds the title a video belongs to (its watch log), so hidden titles stay hidden and the card can open the title.
// rooms: the Watch Together rooms this viewer may join (watch.js openRooms, same rule as Live's Watch with someone);
// a friend in one gets a Join on their card, and a friend in a room with no playback of their own yet still shows.
export function now(viewer, { nowFor, readingFor, friends = visibleFriends(viewer), rooms = [] } = {}) {
  const keyOf = db().prepare('SELECT title_key FROM watch_log WHERE user_id = ? AND ref = ? AND title_key IS NOT NULL ORDER BY last_at DESC LIMIT 1');
  const roomOf = new Map();
  for (const r of rooms) for (const id of [r.hostId, ...(r.faces || []).map((x) => x.id)]) if (id != null && !roomOf.has(id)) roomOf.set(id, r);
  const join = (r) => r && { token: r.token, viewers: r.viewers, full: Boolean(r.full), host: r.host, hostId: r.hostId,
    faces: (r.faces || []).filter((x) => x.id !== viewer.id).slice(0, 4) };
  const out = [];
  for (const f of friends) {
    if (!f.on.has('recent')) continue;
    const who = personOf(f);
    const p = nowFor(f.user.email);
    const room = roomOf.get(f.user.id);
    if (p) {
      const key = keyOf.get(f.user.id, p.ref)?.title_key || null;
      if (!(key && f.hide.has(key))) out.push({ kind: 'watch', who, key, title: p.title, paused: p.paused, time: p.time, duration: p.duration, at: p.at, since: p.since, room: join(room) || null });
      continue;
    }
    if (room) {
      out.push({ kind: 'watch', who, key: null, title: room.media.title, paused: !room.playing, time: null, duration: null, at: Date.now(), since: null, room: join(room) });
      continue;
    }
    const r = readingFor(f.user.email);
    if (r) out.push({ kind: r.kind, who, title: r.title, id: r.id, part: r.part, percent: r.percent, at: r.at,
      cover: r.id == null ? null : r.kind === 'book' ? `/api/books/cover/${r.id}` : `/api/manga/cover/${r.id}` });
  }
  return out.sort((a, b) => Number(a.paused || 0) - Number(b.paused || 0) || b.at - a.at);
}
