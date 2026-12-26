// Films started and left: a film someone started but nobody has played for a day (MOVIE_PARK_HOURS, e.g. 24) leaves the
// disk, and each person's place in it is kept here. Their Continue watching row keeps the card; pressing play on the
// film again downloads it (Play now) and starts where they left off (public/app.js savedProgress reads `parked`).
//
// Kept on the disk while:
// - anyone played it in the last MOVIE_PARK_HOURS (counted from the last play, not from the start: a film watched over
//   two evenings stays), or a Watch Together room has it (server.js);
// - someone has it in their library, hasn't started it, and added it within the clean-up window (cleanup.js idle
//   days): they want to watch it, so it stays theirs until the clean-up's own rule takes it;
// - it was copied in by hand (source 'existing'): never touched, like the clean-up.
// Episodes never: shows have Keep ahead and the clean-up.
//
// The place is dropped once they play the film again (any copy: server.js on the next save), finish it, or take it
// off Continue watching.
import { database } from './accounts.js';
import { mediaFreeTarget, MIN_IDLE_DAYS } from './disk-space.js';
import { groupOf } from './cleanup.js';

const HOUR = 3600e3;
const DAY = 86400e3;
const FINISHED_SHARE = 0.9;   // public/app.js: watched this far = finished
const STARTED_SECONDS = 60;   // less than a minute in is trying it out, not watching it
const num = (v, fallback) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : fallback; };

export function rules() {
  const hours = num(process.env.MOVIE_PARK_HOURS, 0);
  return {
    idleHours: hours && mediaFreeTarget() ? Math.max(MIN_IDLE_DAYS * 24, hours) : hours,
    graceDays: num(process.env.CLEANUP_IDLE_DAYS, 30),
  };
}

const started = (p) => p.duration > 0 && p.position >= STARTED_SECONDS && p.position / p.duration < FINISHED_SHARE;
const isFilm = (key) => groupOf(key) === key; // an episode's group is its show

// films: [{ key, existing }]; holders: Map(key -> [{ userId, addedAt }]); progress: Map(key -> [{ userId, position,
// duration, at }]); lastPlayed: Map(key -> ms, a saved position or a day of watch time by anyone).
// Returns [{ key, lastPlayed, places: [{ userId, position, duration, at }] }].
export function findParkable({ films, holders, progress, lastPlayed, watchedBy = new Map(), now = Date.now(), idleHours = 24, graceDays = 30, isFilmKey = isFilm }) {
  const out = [];
  for (const f of films) {
    if (f.existing || !isFilmKey(f.key)) continue;
    const rows = progress.get(f.key) || [];
    const places = rows.filter(started);
    if (!places.length) continue;
    const last = Math.max(lastPlayed.get(f.key) || 0, ...rows.map((r) => r.at || 0));
    if (now - last < idleHours * HOUR) continue;
    // Someone who finished it has no place any more (finishing clears it) but is in the watch log: they've watched it,
    // they aren't still waiting to start it.
    const touched = new Set([...rows.filter((r) => r.position >= STARTED_SECONDS).map((r) => r.userId), ...(watchedBy.get(f.key) || [])]);
    const waiting = (holders.get(f.key) || []).some((h) => !touched.has(h.userId) && now - h.addedAt < graceDays * DAY);
    if (waiting) continue;
    out.push({ key: f.key, lastPlayed: last, places: places.map((p) => ({ userId: p.userId, position: p.position, duration: p.duration, at: p.at })) });
  }
  return out;
}

// Its table, made once at start-up (server.js), so reading places never changes the database.
export function initMoviePark() { db(); }
let ready = false;
function db() {
  const d = database();
  if (!ready) {
    d.exec(`CREATE TABLE IF NOT EXISTS parked_films (
      user_id INTEGER NOT NULL,
      tmdb_id INTEGER NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      media_key TEXT,
      poster TEXT,
      backdrop TEXT,
      position REAL NOT NULL,
      duration REAL NOT NULL,
      at INTEGER NOT NULL,
      parked_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, tmdb_id)
    )`);
    // Shows the same way: the episode someone was partway through (position > 0) or the one up next (position 0), with
    // the show's art, for a show whose files are gone (2026-12-20: everyone's Continue watching after the 8 TB drive died).
    d.exec(`CREATE TABLE IF NOT EXISTS parked_shows (
      user_id INTEGER NOT NULL,
      tmdb_id INTEGER NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      poster TEXT,
      backdrop TEXT,
      season INTEGER NOT NULL,
      episode INTEGER NOT NULL,
      position REAL NOT NULL DEFAULT 0,
      duration REAL NOT NULL DEFAULT 0,
      at INTEGER NOT NULL,
      parked_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, tmdb_id)
    )`);
    ready = true;
  }
  return d;
}

// What findParkable needs, from Lilin's database (accounts.js cleanupFacts for when each video was last played).
export function facts(accounts) {
  const d = db();
  const { videos, watched } = accounts.cleanupFacts();
  const holders = new Map();
  for (const r of d.prepare('SELECT user_id, media_key, added_at FROM library').all()) {
    if (!holders.has(r.media_key)) holders.set(r.media_key, []);
    holders.get(r.media_key).push({ userId: r.user_id, addedAt: Number(r.added_at) });
  }
  const progress = new Map();
  for (const r of d.prepare("SELECT user_id, ref, position, duration, updated_at FROM progress WHERE ref LIKE 'm:%'").all()) {
    const key = r.ref.slice(2);
    if (!progress.has(key)) progress.set(key, []);
    progress.get(key).push({ userId: r.user_id, position: r.position, duration: r.duration, at: Number(r.updated_at) });
  }
  const watchedBy = new Map();
  for (const r of d.prepare("SELECT DISTINCT user_id, ref FROM watch_log WHERE ref LIKE 'm:%'").all()) {
    const key = r.ref.slice(2);
    if (!watchedBy.has(key)) watchedBy.set(key, new Set());
    watchedBy.get(key).add(r.user_id);
  }
  return { films: videos, holders, progress, lastPlayed: watched, watchedBy };
}

// The films to take off the disk now (server.js deletes them through the clean-up queue).
export function sweep(accounts, { now = Date.now(), protects = () => false } = {}) {
  if (!rules().idleHours) return [];
  return findParkable({ ...facts(accounts), now, ...rules() }).filter((f) => !protects(f.key));
}

// Keep each person's place: film { tmdbId, title, poster, backdrop }.
export function park(found, film, now = Date.now()) {
  const put = db().prepare(`INSERT INTO parked_films (user_id, tmdb_id, title, media_key, poster, backdrop, position, duration, at, parked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, tmdb_id) DO UPDATE SET title = excluded.title, media_key = excluded.media_key,
    poster = excluded.poster, backdrop = excluded.backdrop, position = excluded.position, duration = excluded.duration, at = excluded.at,
    parked_at = excluded.parked_at WHERE excluded.at >= parked_films.at`);
  for (const p of found.places) {
    put.run(p.userId, film.tmdbId, String(film.title || ''), found.key, film.poster || null, film.backdrop || null, p.position, p.duration, p.at || now, now);
  }
}

export function parkedOf(userId) {
  return db().prepare('SELECT * FROM parked_films WHERE user_id = ? ORDER BY at DESC LIMIT 50').all(userId).map((r) => ({
    tmdbId: r.tmdb_id, title: r.title, mediaKey: r.media_key, poster: r.poster, backdrop: r.backdrop,
    time: r.position, duration: r.duration, at: r.at, parkedAt: r.parked_at,
  }));
}

// Played again, finished or taken off Continue watching: the kept place has done its job.
export function unpark(userId, tmdbId) {
  return db().prepare('DELETE FROM parked_films WHERE user_id = ? AND tmdb_id = ?').run(userId, Number(tmdbId)).changes > 0;
}

// Shows whose files are gone, with the episode to go on from (see parked_shows above).
export function parkedShowsOf(userId) {
  return db().prepare('SELECT * FROM parked_shows WHERE user_id = ? ORDER BY at DESC LIMIT 50').all(userId).map((r) => ({
    tmdbId: r.tmdb_id, title: r.title, poster: r.poster, backdrop: r.backdrop, season: r.season, episode: r.episode,
    time: r.position, duration: r.duration, at: r.at,
  }));
}
export function parkShow(userId, show, now = Date.now()) {
  db().prepare(`INSERT INTO parked_shows (user_id, tmdb_id, title, poster, backdrop, season, episode, position, duration, at, parked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, tmdb_id) DO UPDATE SET title = excluded.title, poster = excluded.poster,
    backdrop = excluded.backdrop, season = excluded.season, episode = excluded.episode, position = excluded.position,
    duration = excluded.duration, at = excluded.at, parked_at = excluded.parked_at WHERE excluded.at >= parked_shows.at`)
    .run(userId, Number(show.tmdbId), String(show.title || ''), show.poster || null, show.backdrop || null, Number(show.season),
      Number(show.episode), Number(show.time) || 0, Number(show.duration) || 0, show.at || now, now);
}
// Any episode of the show played again, or its card taken off Continue watching.
export function unparkShow(userId, tmdbId) {
  return db().prepare('DELETE FROM parked_shows WHERE user_id = ? AND tmdb_id = ?').run(userId, Number(tmdbId)).changes > 0;
}
