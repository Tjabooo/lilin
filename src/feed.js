// Friends (the Friends tab): what your friends have been up to, a bit like Letterboxd's activity feed, plus a few
// things that give having friends on Lilin a point:
//
//   - the feed: films and episodes they watched to the end (with their stars, like, rewatch mark and review), reviews written later,
//     books finished and comic chapters read, newest first, over the last FEED_DAYS days. Anyone can give a line a
//     heart; the friend it belongs to gets told (push kind 'comment');
//   - right now: friends playing or reading something at this moment (activity.js nowFor / readingFor);
//   - this week: you and your friends ranked by hours watched and read in the last 7 days;
//   - friends' picks: titles your friends liked (thumbs up, or 4+ stars on a written review) that you haven't
//     watched yet, the ones most friends agree on first.
//
// Privacy follows the profiles (profiles.js access + sections): a friend only shows when their profile is open to you
// (public, or friends-only), and each part only while its profile section is on: watching needs 'recent', reviews
// 'reviews', likes 'liked', the weekly numbers 'stats'. Titles they hide from their profile stay out of individual activity,
// "right now" included. Stars follow the Ratings setting; This week uses aggregate time when Stats is on. Restricted
// people have no friends (friends.js), so they get an empty page.
import { database, userById, isRestricted } from './accounts.js';
import { friendIds, areFriends } from './friends.js';
import * as profiles from './profiles.js';
import { hiddenKeys } from './profile-hidden.js';
import { localDay, validTitleKey } from './social.js';

export const FEED_DAYS = 30;
const DAY = 86400000;
const PAGE_SIZE = 24;
const FILTERS = new Set(['all', 'watch', 'review', 'read']);
const db = () => database();

// The season an activity line or a playing episode is in (the last one, for a line that runs over two), or null.
export function seasonOf(item) {
  const season = item?.season ?? item?.episodes?.at(-1)?.[0] ?? null;
  return Number.isInteger(season) ? season : null;
}
// That season's own poster path: TMDB gives a show its newest season's poster, wrong for someone still on season 1.
export function seasonPosterPath(item, show) {
  const season = seasonOf(item);
  return season == null ? null : show?.seasons?.find((s) => s.season_number === season)?.poster_path || null;
}
// Playback is only known by its name, "True Detective S1 E5".
const seasonInTitle = (title) => { const m = /\bS(\d{1,4}) ?E\d/.exec(String(title || '')); return m ? Number(m[1]) : null; };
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

function sourceOf(user, profile = profiles.profileOf(user)) {
  return { user, handle: profile.handle, on: new Set(profile.sections.filter((s) => s.on).map((s) => s.id)), hide: hiddenKeys(user.id) };
}

// The friends whose profile is shared with the viewer in the Friends tab.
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
    if (p.visibility !== 'private') out.push(sourceOf(u, p));
  }
  return out;
}
const personOf = (f) => ({ id: f.user.id, name: f.user.name || 'Someone', avatar: f.user.avatar || null, handle: f.handle });

// The feed, newest first. Comic lines come back with mangaId and no title: the server names them (manga.titlesOf).
function collectItems(friends, now, filter = 'all') {
  const since = now - FEED_DAYS * DAY;
  const out = [];
  for (const f of friends) {
    const who = personOf(f);
    const until = profiles.quietFrom(f.user.id) ?? Infinity; // private mode: nothing from since it began
    const watched = [];
    const showStars = f.on.has('ratings'), showLikes = f.on.has('liked');
    if (filter !== 'read' && f.on.has('recent')) {
      const { entries } = profiles.diary(f.user.id, { hide: f.hide, recentSince: since, quiet: true, endedOnly: true });
      for (const e of entries) {
        watched.push({ id: `w|${e.key}|${e.day}`, kind: 'watch', who, at: e.at, key: e.key, type: e.type, title: e.title, day: e.day,
          episodes: e.episodes, rewatch: e.rewatch, stars: showStars ? e.stars ?? null : null, liked: showLikes && Boolean(e.liked), letterboxd: e.letterboxd && !e.lilin });
      }
    }
    if (filter !== 'read' && f.on.has('reviews')) {
      let offset = 0;
      outer: for (;;) {
        const { reviews, more } = profiles.reviewsBy(f.user.id, { offset, limit: 40, others: true });
        for (const r of reviews) {
          if (r.created < since) break outer;
          if (f.hide.has(r.key)) continue;
          const stars = showStars ? r.stars ?? null : null;
          const review = { text: r.text, spoiler: r.spoiler, stars };
          // A diary line can grow as more episodes are watched. Only join an earlier watch on the
          // review's diary day, and date the combined post by when the review was actually written.
          const reviewDay = localDay(r.created);
          const line = watched.find((w) => w.key === r.key && w.day === reviewDay && w.at <= r.created);
          if (line) {
            line.review = review;
            line.stars = stars ?? line.stars;
            line.at = r.created;
            continue;
          }
          if (filter === 'watch') continue;
          out.push({ id: `r|${r.key}`, kind: 'review', who, at: r.created, key: r.key, title: r.title, review, stars,
            liked: showLikes && Boolean(db().prepare('SELECT 1 FROM ratings WHERE user_id = ? AND title_key = ? AND value = 1').get(f.user.id, r.key)) });
        }
        if (!more) break;
        offset += 40;
      }
    }
    out.push(...(filter === 'review' ? watched.filter((w) => w.review) : watched));
    if ((filter === 'all' || filter === 'read') && f.on.has('recent')) {
      let books = [];
      try { books = db().prepare("SELECT item_id, title, at FROM read_done WHERE user_id = ? AND kind = 'book' AND at >= ? ORDER BY at DESC").all(f.user.id, since); } catch { /* nobody has read here yet: no table */ }
      for (const b of books) if (b.at < until) out.push({ id: `b|${b.item_id}`, kind: 'book', who, at: b.at, bookId: b.item_id, title: b.title, cover: `/api/books/cover/${b.item_id}` });
      // Comics: one line per series per day, with how many chapters were finished in the reader. Chapters with no page
      // count weren't read here: a MyAnimeList/AniList import or "mark as read" (ebi 2026-12-16: uwu "read" 14 series,
      // 1,613 chapters, the day her list came in).
      let rows = [];
      try {
        rows = db().prepare(`SELECT manga_id, COUNT(*) AS n, MAX(at) AS at, MIN(at) AS first FROM manga_read WHERE user_id = ? AND done = 1 AND pages > 0 AND at >= ?
          GROUP BY manga_id, date(at / 1000, 'unixepoch', 'localtime') ORDER BY at DESC`).all(f.user.id, since);
      } catch { /* Comics never set up: no table */ }
      for (const c of rows) if (c.at < until) out.push({ id: `c|${c.manga_id}|${localDay(c.at)}`, kind: 'comic', who, at: c.at, mangaId: c.manga_id, chapters: c.n, cover: `/api/manga/cover/${c.manga_id}` });
    }
  }
  return out.sort(compareItems);
}

const compareItems = (a, b) => (b.at - a.at) || (a.who.id - b.who.id) || a.id.localeCompare(b.id);

export function page(viewer, { filter = 'all', before = null, now = Date.now(), friends = visibleFriends(viewer) } = {}) {
  ensure();
  if (!FILTERS.has(filter)) throw fail(400, 'Unknown activity filter.');
  let cursor = null;
  if (before != null) {
    const match = /^(\d{1,16}):(\d{1,16}):(.+)$/.exec(String(before));
    if (!match || !ITEM.test(match[3])) throw fail(400, 'Invalid activity page.');
    cursor = { at: Number(match[1]), who: { id: Number(match[2]) }, id: match[3] };
  }
  const list = collectItems(friends, now, filter).filter((it) => !cursor || compareItems(it, cursor) > 0).slice(0, PAGE_SIZE + 1);
  const last = list.length > PAGE_SIZE ? list[PAGE_SIZE - 1] : null;
  if (last) list.pop();
  addHearts(viewer, list);
  return { items: list, next: last ? `${last.at}:${last.who.id}:${last.id}` : null };
}

// A notification points to the recipient's own entry. The viewer can only resolve a link to their own activity.
export function ownItem(viewer, id, now = Date.now()) {
  ensure();
  if (!ITEM.test(String(id || '')) || !viewer?.id || isRestricted(viewer)) return null;
  const source = sourceOf(viewer);
  source.on = new Set(['recent', 'reviews', 'ratings', 'liked']);
  if (id.startsWith('r|')) source.on.delete('recent'); // a review can move onto a watch line after the notification
  const it = collectItems([source], now).find((row) => row.id === id);
  if (!it) return null;
  addHearts(viewer, [it]);
  return it;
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
  const friend = visibleFriends(viewer).find((f) => f.user.id === ownerId);
  const entry = friend && collectItems([friend], now).find((row) => row.id === item);
  if (!entry) throw fail(404, 'That activity is no longer available.');
  let fresh = false;
  if (on) fresh = db().prepare('INSERT OR IGNORE INTO feed_hearts (owner_id, item, from_id, at) VALUES (?, ?, ?, ?)').run(ownerId, item, viewer.id, now).changes > 0;
  else db().prepare('DELETE FROM feed_hearts WHERE owner_id = ? AND item = ? AND from_id = ?').run(ownerId, item, viewer.id);
  addHearts(viewer, [entry]);
  return { ...entry.hearts, fresh, entry };
}

// This week: the viewer and each friend who shows their numbers, by time watched + read in the last 7 days.
export function week(viewer, { now = Date.now(), friends = visibleFriends(viewer) } = {}) {
  const from = localDay(now - 6 * DAY);
  // Private mode: a friend's numbers stop at when it began (the viewer still sees their own).
  const row = (u, handle, until = u.id === viewer.id ? null : profiles.quietFrom(u.id)) => {
    const end = until ?? 8.64e15, endDay = until == null ? '9999-12-31' : localDay(until);
    const w = db().prepare('SELECT COALESCE(SUM(seconds), 0) AS s FROM watch_log WHERE user_id = ? AND day >= ? AND last_at < ?').get(u.id, from, end).s;
    const films = db().prepare("SELECT COUNT(DISTINCT title_key) AS n FROM watch_log WHERE user_id = ? AND day >= ? AND title_key LIKE 'movie:%' AND (seconds >= 2400 OR finished = 1) AND last_at < ?").get(u.id, from, end).n;
    const eps = db().prepare("SELECT COUNT(DISTINCT ref) AS n FROM watch_log WHERE user_id = ? AND day >= ? AND title_key LIKE 'tv:%' AND (seconds >= 900 OR finished = 1) AND last_at < ?").get(u.id, from, end).n;
    let read = 0;
    try { read = db().prepare('SELECT COALESCE(SUM(secs), 0) AS s FROM read_log WHERE user_id = ? AND day >= ? AND day < ?').get(u.id, from, endDay).s; } catch { /* no reading yet */ }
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
  const add = (f, key, title, at, reason) => {
    if (!key || seen.has(key) || f.hide.has(key)) return;
    let x = by.get(key);
    if (!x) { x = { key, title, by: [], at: 0 }; by.set(key, x); }
    if (x.by.some((p) => p.id === f.user.id)) return;
    x.by.push({ ...personOf(f), reason });
    x.at = Math.max(x.at, at || 0);
    x.title ||= title;
  };
  for (const f of friends) {
    if (f.on.has('liked')) for (const r of db().prepare('SELECT title_key, title, updated_at FROM ratings WHERE user_id = ? AND value = 1 ORDER BY updated_at DESC LIMIT 200').all(f.user.id)) add(f, r.title_key, r.title, r.updated_at, 'liked');
    if (f.on.has('reviews') && f.on.has('ratings')) for (const r of db().prepare("SELECT title_key, title, created_at FROM reviews WHERE user_id = ? AND text != '' AND stars >= 4 ORDER BY created_at DESC LIMIT 100").all(f.user.id)) add(f, r.title_key, r.title, r.created_at, 'rated');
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
    // Room listings are set by the host. Personal playback and reading also need Recent activity.
    const recent = f.on.has('recent') && f.user.settings?.shareLiveActivity !== false;
    if (!recent && !roomOf.has(f.user.id)) continue;
    const who = personOf(f);
    const p = recent ? nowFor(f.user.email) : null;
    const key = p && (validTitleKey(p.titleKey) ? p.titleKey : keyOf.get(f.user.id, p.ref)?.title_key) || null;
    const mayShow = (titleKey) => titleKey ? !f.hide.has(titleKey) : f.hide.size === 0;
    const room = roomOf.get(f.user.id);
    const roomKey = validTitleKey(room?.media?.titleKey) ? room.media.titleKey : null;
    const r = recent ? readingFor(f.user.email) : null;
    if (room && mayShow(roomKey)) {
      const playback = key && key === roomKey ? p : null;
      out.push({ kind: 'watch', who, key: roomKey, season: room.media.season ?? null, title: playback?.title || room.media.title, paused: !room.playing,
        time: playback?.time ?? null, duration: playback?.duration ?? null, at: playback?.at ?? Date.now(),
        since: playback?.since ?? null, room: join(room) });
      continue;
    }
    if (p && mayShow(key) && (!p.paused || !r || p.at > r.at)) {
      out.push({ kind: 'watch', who, key, season: seasonInTitle(p.title), title: p.title, paused: p.paused, time: p.time, duration: p.duration, at: p.at, since: p.since });
      continue;
    }
    if (r) out.push({ kind: r.kind, who, title: r.title, id: r.id, part: r.part, percent: r.percent, at: r.at,
      cover: r.id == null ? null : r.kind === 'book' ? `/api/books/cover/${r.id}` : `/api/manga/cover/${r.id}` });
  }
  return out.sort((a, b) => Number(a.paused || 0) - Number(b.paused || 0) || b.at - a.at);
}
