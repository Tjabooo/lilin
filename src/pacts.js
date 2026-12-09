// Watch-along pacts: two friends agree to watch a show together even when they aren't in the same room, and that
// no one goes ahead. One asks from the show's page, the other says yes; from then on both see how far each has got,
// Play asks first before it takes you past your partner, and whoever is behind hears (once a day at most, never at
// night) that the other is waiting. Either of them can end it; it ends by itself when both have seen the last episode.
//
// Two tables in the accounts database (.lilin.db):
//   pacts       one per pair of people and show. a_id < b_id are the two, asked_by is the one who asked. pending
//               until the other says yes, then active; ended rows stay, with who ended it and why.
//   pact_notes  the quiet in-app notes one of them leaves the other: went ahead, watching now (a Watch Together
//               room), ended it, finished it together. pact_id is NULL for a room invite between friends who have
//               no pact (the show page's "also on this episode" line).
//
// Where someone is in a show: the furthest numbered episode they have finished (watch_log, written by social.js).
// Specials (season 0) never count. Episodes compare by (season, episode), which needs no TMDB; counting places on
// the progress track and finding "the next one" uses a show map built from TMDB by server.js (showMapFrom).
//
// Friends only, and never restricted people (accounts.isRestricted) or the shared Home network account, like
// friends.js. A pact is hidden, not ended, while one of the two is restricted. What a pact shows the other person
// (how far you are in that one show) is what both agreed to; the friends row and the "also on this episode" line
// only use what a friend already shares on their profile (profiles.js: a page friends may see, with Recently
// watched on) and never a title they keep off it (profile-hidden.js).
import { database, userById, isRestricted } from './accounts.js';
import { areFriends, friendIds } from './friends.js';
import { hiddenKeys } from './profile-hidden.js';
import { profileOf } from './profiles.js';

const HOME = 'home';                    // the shared Home network account (accounts.js): no friends, no pacts
const SHOW_KEY = /^tv:\d{1,9}$/;
const DAY = 86400000;
export const MAX_OPEN = 40;             // shows one person can be watching with friends at a time
export const MAX_ASKED = 12;            // asks one person can have waiting for an answer
export const MAX_ASKS_A_DAY = 30;       // asks one person can send in 24 hours, answered or not
export const ASK_AGAIN_MS = DAY;        // after a "not now", the same ask waits a day; taken back and asked again, it's quiet for a day
export const NUDGE_EVERY_MS = DAY;      // "is waiting for you": one a day per pact
export const QUIET_FROM = 23;           // … and none from 23:00
export const QUIET_TO = 9;              // … to 09:00, by the server's own clock
export const ROOM_NOTE_MS = 6 * 3600000; // a "watching now" note is old news after this
export const OVERLAP_DAYS = 60;         // friends row: a friend counts as part-way through for this long after their last episode
export const SYNC_DAYS = 30;            // "also on this episode": the friend watched their last one this recently
// How strict the promise is. 'together': Play asks before any episode your partner hasn't seen. 'turns': going one
// episode ahead is fine (you take turns), it only asks once you're already ahead. The page reads it from /api/pacts.
export const PACE = 'together';

const fail = (status, message) => Object.assign(new Error(message), { status });
const int = (v) => (Number.isSafeInteger(Number(v)) && v !== null && v !== '' ? Number(v) : null);
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const TMDB_IMAGE = /^https:\/\/image\.tmdb\.org\/t\/p\/[a-z0-9]+\/[A-Za-z0-9_-]{1,64}\.(jpg|jpeg|png|webp)$/;

// ---------- pure: episode order, the show map, the gate, the nudge ----------

// Episodes in show order. Nothing seen yet (null) comes before everything.
export const cmpEpisode = (a, b) => ((a?.season ?? 0) - (b?.season ?? 0)) || ((a?.episode ?? 0) - (b?.episode ?? 0));

// A show's numbered seasons from TMDB's details: { seasons: [{ n, first, count }], last, over }. starts
// (anime.seasonStarts) says where a season's numbering begins when it runs on across seasons (One Piece's season 22
// starts at 1089). last: the newest episode that's out; over: no more are coming. null when TMDB gave nothing.
export function showMapFrom(details, starts = []) {
  if (!details || !Array.isArray(details.seasons)) return null;
  const seasons = details.seasons.filter((s) => s && s.season_number > 0 && s.episode_count > 0)
    .map((s) => ({ n: s.season_number, first: Number(starts.find((c) => c.n === s.season_number)?.first) || 1, count: s.episode_count }))
    .sort((a, b) => a.n - b.n);
  if (!seasons.length) return null;
  const l = details.last_episode_to_air;
  const last = l && l.season_number > 0 && Number.isInteger(l.episode_number) ? { season: l.season_number, episode: l.episode_number } : null;
  return { seasons, last, over: ['Ended', 'Canceled'].includes(details.status) && !details.next_episode_to_air };
}

// An episode's place among the numbered episodes, counted from 1 (0: nothing seen). null without a map.
export function placeOf(map, ep) {
  if (!ep) return 0;
  if (!map?.seasons?.length) return null;
  let n = 0;
  for (const s of map.seasons) {
    if (s.n < ep.season) { n += s.count; continue; }
    if (s.n === ep.season) n += Math.max(1, Math.min(s.count, ep.episode - s.first + 1));
    break;
  }
  return n;
}
// How many episodes are out so far (the length of the progress track).
export const airedCount = (map) => (!map?.seasons?.length ? 0 : map.last ? placeOf(map, map.last) : map.seasons.reduce((t, s) => t + s.count, 0));

// The episode after this one (the first, after nothing), or null when it was the newest one out. Without a map
// it's a guess (the next number), which is still right inside a season.
export function episodeAfter(map, ep) {
  if (!map?.seasons?.length) return ep ? { season: ep.season, episode: ep.episode + 1 } : { season: 1, episode: 1 };
  const firstOf = (s) => ({ season: s.n, episode: s.first });
  let next;
  if (!ep) next = firstOf(map.seasons[0]);
  else {
    const s = map.seasons.find((x) => x.n === ep.season);
    const later = map.seasons.find((x) => x.n > ep.season);
    next = s && ep.episode < s.first + s.count - 1 ? { season: s.n, episode: ep.episode + 1 } : later ? firstOf(later) : null;
  }
  return next && !(map.last && cmpEpisode(next, map.last) > 0) ? next : null; // not past the newest one that's out
}

// How two people stand: 'ahead' (you have seen more), 'behind', 'level', or 'done' when both have seen all that's out.
export function standing(mine, theirs, map = null) {
  const c = cmpEpisode(mine, theirs);
  if (c) return c > 0 ? 'ahead' : 'behind';
  return map?.seasons?.length && mine && !episodeAfter(map, mine) ? 'done' : 'level';
}

// Both saw the last episode there will ever be: the pact has done its job.
export const finishedByBoth = (mine, theirs, map) => Boolean(map?.over && map.last
  && cmpEpisode(mine, map.last) >= 0 && cmpEpisode(theirs, map.last) >= 0);

// The gate before Play. target: the episode about to start; mine / theirs: the furthest each has finished; ack:
// the furthest episode this person already chose "Watch anyway" for (it never asks twice about the same one).
// true = ask first. Specials never ask. public/together.js runs the same rule in the browser.
export function gateFor(target, mine, theirs, { ack = null, pace = PACE } = {}) {
  if (!target || !(target.season > 0) || !Number.isInteger(target.episode)) return false;
  if (cmpEpisode(target, theirs) <= 0) return false;            // they have seen it: nothing to wait for
  if (ack && cmpEpisode(target, ack) <= 0) return false;        // already answered for this one
  if (pace === 'turns' && cmpEpisode(mine, theirs) <= 0) return false; // taking turns: one ahead is fine
  return true;
}

// The night, by the server's clock: no "is waiting for you" between 23:00 and 09:00.
export const quietHour = (now) => { const h = new Date(now).getHours(); return h >= QUIET_FROM || h < QUIET_TO; };
// 'send' it now, 'later' (it's night: it goes out after 09:00 if it still holds) or 'no' (they had one within a day).
export function nudgeDecision({ lastAt = 0, now }) {
  if (lastAt && now - lastAt < NUDGE_EVERY_MS) return 'no';
  return quietHour(now) ? 'later' : 'send';
}

// ---------- the tables ----------
const ready = new WeakSet(); // databases that already have the tables (tests open fresh ones)
function db() {
  const d = database();
  if (!ready.has(d)) {
    d.exec(`
      CREATE TABLE IF NOT EXISTS pacts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title_key TEXT NOT NULL,
        title TEXT NOT NULL,
        poster TEXT,
        a_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        b_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        asked_by INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL,
        answered_at INTEGER,
        ended_at INTEGER,
        ended_by INTEGER,
        ended_why TEXT,
        nudged_at INTEGER,
        nudge_to INTEGER,
        CHECK (a_id < b_id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS pacts_open ON pacts(title_key, a_id, b_id) WHERE status != 'ended';
      CREATE INDEX IF NOT EXISTS pacts_a ON pacts(a_id, status);
      CREATE INDEX IF NOT EXISTS pacts_b ON pacts(b_id, status);
      CREATE TABLE IF NOT EXISTS pact_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        to_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        from_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        pact_id INTEGER REFERENCES pacts(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        title_key TEXT NOT NULL,
        title TEXT NOT NULL,
        season INTEGER,
        episode INTEGER,
        room TEXT,
        created_at INTEGER NOT NULL,
        seen_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS pact_notes_to ON pact_notes(to_id, seen_at);
    `);
    ready.add(d);
  }
  return d;
}
export const initPacts = () => { db(); };

// ---------- who, and how far ----------
// May this account watch along with friends at all? (Not restricted people, not the Home network account.)
export const canPact = (user) => Boolean(user) && !isRestricted(user) && user.email !== HOME && user.email !== null;
const pairOf = (x, y) => (x < y ? [x, y] : [y, x]);
const otherOf = (p, userId) => (p.a_id === userId ? p.b_id : p.a_id);
const isParty = (p, userId) => p.a_id === userId || p.b_id === userId;
const person = (id) => { const u = userById(id); return { id, name: u?.name || 'Someone', avatar: u?.avatar || null }; };
const row = (id) => (int(id) ? db().prepare('SELECT * FROM pacts WHERE id = ?').get(int(id)) || null : null);

// The furthest numbered episode this person has finished of a show, or null.
export function furthest(userId, key) {
  const r = db().prepare(`SELECT season, episode FROM watch_log WHERE user_id = ? AND title_key = ? AND finished = 1
    AND season > 0 AND episode IS NOT NULL ORDER BY season DESC, episode DESC LIMIT 1`).get(userId, key);
  return r ? { season: r.season, episode: r.episode } : null;
}
// The same for every show at once: Map(key → { ep, at, title }), at = when they last finished an episode of it.
function positions(userId) {
  const rows = db().prepare(`SELECT title_key AS key, title, season, episode, COALESCE(finished_at, last_at) AS at FROM watch_log
    WHERE user_id = ? AND finished = 1 AND season > 0 AND episode IS NOT NULL AND title_key LIKE 'tv:%'`).all(userId);
  const out = new Map();
  for (const r of rows) {
    const cur = out.get(r.key);
    const ep = { season: r.season, episode: r.episode };
    if (!cur) { out.set(r.key, { ep, at: r.at, title: r.title }); continue; }
    if (cmpEpisode(ep, cur.ep) > 0) cur.ep = ep;
    if (r.at > cur.at) { cur.at = r.at; cur.title = r.title; }
  }
  return out;
}
// The furthest episode this person said "Watch anyway" for in a pact.
function ackOf(pactId, userId) {
  const r = db().prepare(`SELECT season, episode FROM pact_notes WHERE pact_id = ? AND from_id = ? AND kind = 'ahead'
    ORDER BY season DESC, episode DESC LIMIT 1`).get(pactId, userId);
  return r ? { season: r.season, episode: r.episode } : null;
}

// One pact as its two people see it. Nobody's place shows before the other has said yes.
function shape(p, userId) {
  const other = otherOf(p, userId), on = p.status === 'active';
  return { id: p.id, key: p.title_key, tmdbId: Number(p.title_key.slice(3)), title: p.title, poster: p.poster || null,
    status: p.status, asked: p.asked_by === userId, partner: person(other), at: p.answered_at || p.created_at,
    me: on ? furthest(userId, p.title_key) : null, them: on ? furthest(other, p.title_key) : null, ack: on ? ackOf(p.id, userId) : null };
}
// What the map adds to a pact: how they stand, each one's next episode, and their places on the track.
export function progressOf(pact, map) {
  const total = airedCount(map);
  const place = (ep) => Math.min(total, placeOf(map, ep) ?? 0);
  return { state: pact.status === 'active' ? standing(pact.me, pact.them, map) : null,
    next: episodeAfter(map, pact.me), theirNext: episodeAfter(map, pact.them),
    track: total && pact.status === 'active' ? { total, me: place(pact.me), them: place(pact.them) } : null };
}

// Your pacts: asks waiting (yours and theirs) and the ones going on, newest first. Hidden while either is restricted.
export function list(user) {
  if (!canPact(user)) return [];
  const rows = db().prepare(`SELECT * FROM pacts WHERE status != 'ended' AND (a_id = ? OR b_id = ?)
    ORDER BY COALESCE(answered_at, created_at) DESC, id DESC`).all(user.id, user.id);
  const friends = new Set(friendIds(user.id));
  return rows.filter((p) => friends.has(otherOf(p, user.id))).map((p) => shape(p, user.id));
}

// ---------- asking, answering, ending ----------
// Ask a friend to watch a show with you. Returns { pact, notify }: notify 'asked' (tell the friend with a
// notification), 'quiet' (the same ask again within a day: it shows in the app, no second notification), 'accepted'
// (they had asked you the same: that's a yes), or null when nothing changed.
export function invite(user, friendId, { key, title, poster = null, now = Date.now() } = {}) {
  friendId = int(friendId);
  if (!canPact(user)) throw fail(403, 'Watching with a friend isn’t available on this account.');
  if (!SHOW_KEY.test(String(key || ''))) throw fail(400, 'Which show?');
  if (!friendId || !userById(friendId) || !areFriends(user.id, friendId)) throw fail(403, 'You can only ask your friends.');
  const [a, b] = pairOf(user.id, friendId);
  const open = db().prepare("SELECT * FROM pacts WHERE title_key = ? AND a_id = ? AND b_id = ? AND status != 'ended'").get(key, a, b);
  if (open?.status === 'pending' && open.asked_by === friendId) return accept(user, open.id, { now });
  if (open) return { pact: shape(open, user.id), notify: null };
  const mine = db().prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(status = 'pending' AND asked_by = ?), 0) AS asked FROM pacts
    WHERE status != 'ended' AND (a_id = ? OR b_id = ?)`).get(user.id, user.id, user.id);
  if (mine.n >= MAX_OPEN) throw fail(400, 'That’s as many shows as you can watch with friends at once. End one first.');
  if (mine.asked >= MAX_ASKED) throw fail(429, 'You have a lot of asks waiting. Wait for some answers first.');
  if (db().prepare('SELECT COUNT(*) AS n FROM pacts WHERE asked_by = ? AND created_at > ?').get(user.id, now - DAY).n >= MAX_ASKS_A_DAY) {
    throw fail(429, 'That’s a lot of asks for one day. Try again tomorrow.');
  }
  // the same ask to the same friend before: a "not now" stands for a day, and an ask taken back doesn't ring twice
  const before = db().prepare(`SELECT ended_why, ended_at, created_at FROM pacts WHERE title_key = ? AND a_id = ? AND b_id = ? AND status = 'ended'
    AND asked_by = ? ORDER BY id DESC LIMIT 1`).get(key, a, b, user.id);
  if (before?.ended_why === 'declined' && now - before.ended_at < ASK_AGAIN_MS) throw fail(429, 'They said not now. Ask again tomorrow.');
  const id = db().prepare(`INSERT INTO pacts (title_key, title, poster, a_id, b_id, asked_by, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`)
    .run(key, clean(title, 200) || 'A show', TMDB_IMAGE.test(String(poster || '')) ? poster : null, a, b, user.id, now).lastInsertRowid;
  return { pact: shape(row(id), user.id), notify: before && now - before.created_at < ASK_AGAIN_MS ? 'quiet' : 'asked' };
}

// Say yes to an ask someone sent you.
export function accept(user, id, { now = Date.now() } = {}) {
  if (!canPact(user)) throw fail(403, 'Watching with a friend isn’t available on this account.');
  const p = row(id);
  if (!p || p.status !== 'pending' || !isParty(p, user.id) || p.asked_by === user.id || !areFriends(p.a_id, p.b_id)) throw fail(404, 'That ask is gone.');
  db().prepare("UPDATE pacts SET status = 'active', answered_at = ? WHERE id = ?").run(now, p.id);
  return { pact: shape(row(p.id), user.id), notify: 'accepted' };
}

function close(p, why, by, now) {
  db().prepare("UPDATE pacts SET status = 'ended', ended_at = ?, ended_by = ?, ended_why = ?, nudge_to = NULL WHERE id = ?").run(now, by, why, p.id);
  db().prepare('UPDATE pact_notes SET seen_at = ? WHERE pact_id = ? AND seen_at IS NULL').run(now, p.id); // what was waiting is moot now
}
function note(toId, fromId, kind, p, { season = null, episode = null, room = null, now }) {
  db().prepare(`INSERT INTO pact_notes (to_id, from_id, pact_id, kind, title_key, title, season, episode, room, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(toId, fromId, p.id ?? null, kind, p.title_key, p.title, season, episode, room, now);
}

// "Not now" to an ask, taking your own ask back, or ending a pact that's going on. The first two are quiet; ending
// leaves the other person a note. Returns { why, other }.
export function end(user, id, { now = Date.now() } = {}) {
  const p = row(id);
  if (!p || p.status === 'ended' || !isParty(p, user.id)) throw fail(404, 'That’s already over.');
  const why = p.status === 'active' ? 'ended' : p.asked_by === user.id ? 'cancelled' : 'declined';
  close(p, why, user.id, now);
  if (why === 'ended') note(otherOf(p, user.id), user.id, 'ended', p, { now });
  return { ok: true, why, other: otherOf(p, user.id) };
}

// Two people stopped being friends: what they were watching together ends without a word.
export function endBetween(x, y, { now = Date.now() } = {}) {
  x = int(x); y = int(y);
  if (!x || !y || x === y) return 0;
  const [a, b] = pairOf(x, y);
  const rows = db().prepare("SELECT * FROM pacts WHERE a_id = ? AND b_id = ? AND status != 'ended'").all(a, b);
  for (const p of rows) close(p, 'unfriended', x, now);
  db().prepare('UPDATE pact_notes SET seen_at = ? WHERE seen_at IS NULL AND ((to_id = ? AND from_id = ?) OR (to_id = ? AND from_id = ?))').run(now, a, b, b, a);
  return rows.length;
}

function activePact(user, id) {
  const p = row(id);
  if (!canPact(user) || !p || p.status !== 'active' || !isParty(p, user.id) || !areFriends(p.a_id, p.b_id)) throw fail(404, 'You aren’t watching that together.');
  return p;
}
// The pact two people have going on a show, or null.
export function between(x, y, key) {
  const [a, b] = pairOf(Number(x), Number(y));
  return db().prepare("SELECT * FROM pacts WHERE title_key = ? AND a_id = ? AND b_id = ? AND status = 'active'").get(String(key), a, b) || null;
}

// ---------- notes ----------
// "Watch anyway": this person starts an episode their partner hasn't seen. The partner gets one quiet note (the
// furthest episode, if several pile up unread), and Play stops asking about episodes up to this one.
export function ahead(user, id, { season, episode, now = Date.now() } = {}) {
  const p = activePact(user, id);
  season = int(season); episode = int(episode);
  if (!(season > 0) || episode == null || episode < 0) throw fail(400, 'Which episode?');
  const other = otherOf(p, user.id), ep = { season, episode };
  if (cmpEpisode(ep, furthest(other, p.title_key)) <= 0) return { ok: true, other, told: false }; // they've seen it meanwhile
  const unread = db().prepare("SELECT * FROM pact_notes WHERE pact_id = ? AND from_id = ? AND kind = 'ahead' AND seen_at IS NULL").get(p.id, user.id);
  if (!unread) note(other, user.id, 'ahead', p, { season, episode, now });
  else if (cmpEpisode(ep, unread) > 0) db().prepare('UPDATE pact_notes SET season = ?, episode = ?, created_at = ? WHERE id = ?').run(season, episode, now, unread.id);
  return { ok: true, other, told: true };
}

// "Watching now": a Watch Together room this person opened and asked a friend into. One per pair at a time.
export function roomNote(user, friendId, { key, title, season = null, episode = null, room, now = Date.now() } = {}) {
  friendId = int(friendId);
  if (!canPact(user)) throw fail(403, 'Watching with a friend isn’t available on this account.');
  if (!friendId || !areFriends(user.id, friendId)) throw fail(403, 'You can only ask your friends.');
  if (!SHOW_KEY.test(String(key || '')) || !/^[A-Za-z0-9_-]{24}$/.test(String(room || ''))) throw fail(400, 'Which room?');
  const p = between(user.id, friendId, key);
  db().prepare("UPDATE pact_notes SET seen_at = ? WHERE to_id = ? AND from_id = ? AND kind = 'room' AND seen_at IS NULL").run(now, friendId, user.id);
  note(friendId, user.id, 'room', p || { id: null, title_key: key, title: clean(title, 200) || 'A show' }, { season: int(season), episode: int(episode), room, now });
  return { ok: true, pact: p?.id ?? null };
}

// The notes waiting for someone. roomOpen(token): is that room still going? A note that no longer holds (the room
// closed, or they have seen that episode since) is put away instead of shown.
export function notesFor(user, { roomOpen = () => true, now = Date.now() } = {}) {
  if (!canPact(user)) return [];
  const rows = db().prepare('SELECT * FROM pact_notes WHERE to_id = ? AND seen_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 40').all(user.id);
  const friends = new Set(friendIds(user.id));
  const out = [], stale = [];
  for (const n of rows) {
    if (n.kind === 'room' && (now - n.created_at > ROOM_NOTE_MS || !roomOpen(n.room))) { stale.push(n.id); continue; }
    if (n.kind === 'ahead' && cmpEpisode(furthest(user.id, n.title_key), n) >= 0) { stale.push(n.id); continue; }
    if (!friends.has(n.from_id) && (n.kind === 'room' || n.kind === 'ahead')) continue; // not while one of them is restricted
    out.push({ id: n.id, kind: n.kind, pactId: n.pact_id, key: n.title_key, tmdbId: Number(n.title_key.slice(3)), title: n.title,
      season: n.season, episode: n.episode, room: n.kind === 'room' ? n.room : null, at: n.created_at, from: person(n.from_id) });
  }
  if (stale.length) db().prepare(`UPDATE pact_notes SET seen_at = ? WHERE id IN (${stale.map(() => '?').join(',')})`).run(now, ...stale);
  return out;
}
// Read: these notes are done with.
export function seen(user, ids, { now = Date.now() } = {}) {
  const list = [...new Set((Array.isArray(ids) ? ids : []).map(int).filter(Boolean))].slice(0, 100);
  if (!list.length) return 0;
  return db().prepare(`UPDATE pact_notes SET seen_at = ? WHERE to_id = ? AND seen_at IS NULL AND id IN (${list.map(() => '?').join(',')})`)
    .run(now, user.id, ...list).changes;
}

// ---------- when someone finishes an episode ----------
// Returns { partners, nudges }: partners = the people whose pact pages changed; nudges = [{ pact, to, from, at }],
// "from is waiting for you at <at>" to send now. Behind the scenes a nudge that falls in the night is kept for the
// morning (dueNudges). quiet: marked watched by hand, which is not finishing an episode: nobody is nudged.
export function finished(user, key, { now = Date.now(), quiet = false } = {}) {
  const out = { partners: [], nudges: [] };
  if (!SHOW_KEY.test(String(key || '')) || !canPact(user)) return out;
  const rows = db().prepare("SELECT * FROM pacts WHERE title_key = ? AND status = 'active' AND (a_id = ? OR b_id = ?)").all(key, user.id, user.id);
  if (!rows.length) return out;
  const friends = new Set(friendIds(user.id));
  const mine = furthest(user.id, key);
  for (const p of rows) {
    const other = otherOf(p, user.id);
    if (!friends.has(other)) continue;
    out.partners.push(other);
    const lead = cmpEpisode(mine, furthest(other, key));
    // caught up with the one who was waiting: nothing to send them in the morning any more
    if (lead >= 0 && p.nudge_to === user.id) db().prepare('UPDATE pacts SET nudge_to = NULL WHERE id = ?').run(p.id);
    if (quiet || lead <= 0) continue;
    const what = nudgeDecision({ lastAt: p.nudged_at || 0, now });
    if (what === 'send') {
      db().prepare('UPDATE pacts SET nudged_at = ?, nudge_to = NULL WHERE id = ?').run(now, p.id);
      out.nudges.push({ pact: { id: p.id, key: p.title_key, title: p.title }, to: other, from: user.id, at: mine });
    } else if (what === 'later') db().prepare('UPDATE pacts SET nudge_to = ? WHERE id = ?').run(other, p.id);
  }
  return out;
}

// The nudges that waited for the morning: sent now when they still hold (still friends, still behind, none since).
export function dueNudges(now = Date.now()) {
  if (quietHour(now)) return [];
  const out = [];
  for (const p of db().prepare("SELECT * FROM pacts WHERE status = 'active' AND nudge_to IS NOT NULL").all()) {
    const to = p.nudge_to, from = otherOf(p, to);
    const at = isParty(p, to) ? furthest(from, p.title_key) : null;
    const holds = isParty(p, to) && areFriends(p.a_id, p.b_id) && cmpEpisode(at, furthest(to, p.title_key)) > 0
      && nudgeDecision({ lastAt: p.nudged_at || 0, now }) === 'send';
    db().prepare('UPDATE pacts SET nudge_to = NULL, nudged_at = ? WHERE id = ?').run(holds ? now : p.nudged_at, p.id);
    if (holds) out.push({ pact: { id: p.id, key: p.title_key, title: p.title }, to, from, at });
  }
  return out;
}

// Pacts on a show end by themselves once both have seen its last episode. map: the show's map (showMapFrom).
// Returns the pacts that ended ([{ id, a, b }]); each of the two gets a note.
export function settle(key, map, { now = Date.now() } = {}) {
  if (!map?.over || !map.last || !SHOW_KEY.test(String(key || ''))) return [];
  const out = [];
  for (const p of db().prepare("SELECT * FROM pacts WHERE title_key = ? AND status = 'active'").all(key)) {
    if (!finishedByBoth(furthest(p.a_id, key), furthest(p.b_id, key), map)) continue;
    close(p, 'finished', null, now);
    note(p.a_id, p.b_id, 'done', p, { now });
    note(p.b_id, p.a_id, 'done', p, { now });
    out.push({ id: p.id, a: p.a_id, b: p.b_id });
  }
  return out;
}

// The shows with a pact going on (the timer's settle round).
export const activeKeys = () => db().prepare("SELECT DISTINCT title_key AS key FROM pacts WHERE status = 'active'").all().map((r) => r.key);

// ---------- what friends already share ----------
// Does this friend show what they watch? Their page is one friends may see (not "Only me") and Recently watched is on
// it. Being friends is the caller's check (friendIds); the server's owners get no extra sight here.
function sharesWatching(friend) {
  if (!friend || !canPact(friend)) return false;
  const p = profileOf(friend);
  return p.visibility !== 'private' && p.sections.some((s) => s.id === 'recent' && s.on);
}

// Friends who are part-way through a show you have started too: [{ key, title, friend, me, them, at }], the one
// who watched most recently first, one line per show. Never a title the friend keeps off their profile, never one
// you already watch together with them (that's a pact card).
export function overlap(user, { now = Date.now(), days = OVERLAP_DAYS, limit = 24 } = {}) {
  if (!canPact(user)) return [];
  const mine = positions(user.id);
  if (!mine.size) return [];
  const paired = new Set(db().prepare("SELECT title_key, a_id, b_id FROM pacts WHERE status != 'ended' AND (a_id = ? OR b_id = ?)")
    .all(user.id, user.id).map((p) => `${otherOf(p, user.id)}|${p.title_key}`));
  const found = [];
  for (const id of friendIds(user.id)) {
    const friend = userById(id);
    if (!sharesWatching(friend)) continue;
    const hidden = hiddenKeys(id);
    for (const [key, pos] of positions(id)) {
      if (!mine.has(key) || hidden.has(key) || paired.has(`${id}|${key}`) || now - pos.at > days * DAY) continue;
      found.push({ key, title: pos.title, friend: person(id), me: mine.get(key).ep, them: pos.ep, at: pos.at });
    }
  }
  found.sort((a, b) => b.at - a.at);
  const shows = new Set();
  return found.filter((x) => !shows.has(x.key) && shows.add(x.key)).slice(0, limit);
}

// Friends who have seen exactly as much of a show as you (so the same episode is next for both), most recent first:
// [{ friend, at }]. The same sharing rules as overlap; a friend you have a pact with on it is left out.
export function inStep(user, key, { now = Date.now(), days = SYNC_DAYS } = {}) {
  if (!canPact(user) || !SHOW_KEY.test(String(key || ''))) return { mine: null, friends: [] };
  const mine = furthest(user.id, key);
  if (!mine) return { mine, friends: [] };
  const out = [];
  for (const id of friendIds(user.id)) {
    const r = db().prepare(`SELECT season, episode, COALESCE(finished_at, last_at) AS at FROM watch_log WHERE user_id = ? AND title_key = ?
      AND finished = 1 AND season > 0 AND episode IS NOT NULL ORDER BY season DESC, episode DESC LIMIT 1`).get(id, key);
    if (!r || cmpEpisode(r, mine) !== 0) continue;
    const last = db().prepare(`SELECT MAX(COALESCE(finished_at, last_at)) AS at FROM watch_log WHERE user_id = ? AND title_key = ? AND finished = 1`).get(id, key).at || r.at;
    if (now - last > days * DAY) continue;
    const friend = userById(id);
    if (!sharesWatching(friend) || hiddenKeys(id).has(key)) continue;
    const pact = db().prepare("SELECT 1 FROM pacts WHERE title_key = ? AND a_id = ? AND b_id = ? AND status != 'ended'").get(key, ...pairOf(user.id, id));
    if (pact) continue;
    out.push({ friend: person(id), at: last });
  }
  return { mine, friends: out.sort((a, b) => b.at - a.at) };
}
