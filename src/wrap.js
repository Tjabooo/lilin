// Finish cards: a small "Wrapped" for every show you finish. When someone finishes the last episode of a show (or of
// its latest season, once that season has aired in full), Lilin makes them a card: how long they spent on it, across
// how many days, when they started and finished, their biggest day, the episode they kept going back to (or the
// best-rated one they saw), friends who finished it too, and three things to watch next. The web app draws it
// (public/finish-card.js); profiles get a Finished shelf of them.
//
// Everything on a card is worked out from the watch log (social.js logWatch) when it's asked for; the only thing kept
// is a stamp per person and show (table `wraps`): which season's finale they finished, when, and whether they have
// seen the card. The stamp is what the profile shelf lists, so a profile never has to ask TMDB about every show
// someone ever watched. Stamps are made when a finale is finished (the progress save, any app), and once at startup
// for everything finished before this existed (backfill, marked as seen so nothing pops up late).
//
// An episode counts as finished the way a profile's diary counts it (profiles.js): played to the end with at least five
// minutes really played, or ticked off by hand. So a stamp never says more than the diary already does.
//
// Who sees what: the card is yours. Friends on it are friends whose profile you can see, who keep their Finished shelf
// on and don't hide this show from their profile ("Hide from my profile"); their stars are the ones that shelf shows.
// A profile's shelf follows the profile's own rules (locked pages have none; hidden titles stay out for visitors).
// Restricted people get their own card, without friends.
import { database, userById, isRestricted } from './accounts.js';
import { friendIds } from './friends.js';
import { localDay } from './social.js';
import { hiddenKeys, isHidden } from './profile-hidden.js';
import { profileOf } from './profiles.js';

export const SHOW_KEY = /^tv:\d{1,9}$/;
export const SECTION = 'finished';      // the profile section (profiles.js SECTIONS)
export const SHELF_PAGE = 12;
const PLAYED = 5 * 60;                  // seconds of real play before "finished" counts (profiles.js FINISHED_EPISODE_SECONDS)
const WATCHED = 15 * 60;                // an episode counts for a day once this much of it played that day (profiles.js)
const ACTIVE = 60;                      // seconds before a day counts as a day you watched
const MAX_FRIENDS = 12;
const DAY_MS = 86400000;
const BACKFILL_FLAG = 'wraps_backfilled';

const fail = (status, message) => Object.assign(new Error(message), { status });
const ep = (season, episode) => `${season}:${episode}`;
const byHand = (ref) => String(ref || '').startsWith('x:'); // ticked off (or brought over from Medialog): nothing played
const dayMs = (day) => Date.parse(`${day}T12:00:00Z`);

const ready = new WeakSet(); // databases that already have the table (tests open fresh ones)
function db() {
  const d = database();
  if (!ready.has(d)) {
    d.exec(`CREATE TABLE IF NOT EXISTS wraps (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title_key TEXT NOT NULL,
      season INTEGER NOT NULL,
      episode INTEGER NOT NULL,
      ended INTEGER NOT NULL DEFAULT 0,
      title TEXT,
      finished_at INTEGER NOT NULL,
      seen_at INTEGER,
      PRIMARY KEY (user_id, title_key)
    )`);
    ready.add(d);
  }
  return d;
}
export const initWraps = () => { db(); };

// ---------- pure: is it finished? ----------
// TMDB's /tv/{id} → the finale that counts: the last episode of the newest season, once that season has aired in
// full. { season, episode, count (episodes in that season), ended (the show itself is over) }, or null while the
// season is still coming out (a weekly show gets its card at the season's end, not every week).
// today: 'YYYY-MM-DD'. TMDB's answer can be a day old, so a "next" episode dated today or earlier has aired.
export function finaleOf(details, today = localDay(Date.now())) {
  if (!details) return null;
  let last = details.last_episode_to_air || null;
  let next = details.next_episode_to_air || null;
  if (next?.air_date && next.air_date <= today) { last = next; next = null; }
  if (!last) return null;
  const seasons = (details.seasons || []).filter((s) => Number.isInteger(s.season_number) && s.season_number > 0 && (s.episode_count || 0) > 0);
  let season = last.season_number, episode = last.episode_number;
  if (!(season > 0)) {
    // The last thing out was a special: the newest regular season that has started stands, at its last episode.
    const s = seasons.filter((x) => x.air_date && x.air_date <= today).sort((a, b) => b.season_number - a.season_number)[0];
    if (!s) return null;
    season = s.season_number; episode = s.episode_count;
  }
  if (!Number.isInteger(season) || !Number.isInteger(episode) || episode < 1) return null;
  if (next && next.season_number === season) return null; // more of this season is on its way
  const listed = seasons.find((s) => s.season_number === season)?.episode_count || 0;
  // TMDB lists more episodes in this season than have aired (no dates yet). Shows that number on across seasons
  // (season 2 = episodes 13 to 24) have a last number above the count: those go by `next` alone.
  if (listed > episode) return null;
  const ended = !next && ['Ended', 'Canceled'].includes(details.status);
  return { season, episode, count: listed || episode, ended };
}

// seen: a Set of "season:episode" this person finished. Finished = the finale, and at least half of that season
// (the finale alone, opened to see how it ends, is not finishing a show).
export function isFinished(finale, seen) {
  if (!finale || !seen?.has(ep(finale.season, finale.episode))) return false;
  let n = 0;
  for (const k of seen) if (k.startsWith(`${finale.season}:`)) n++;
  return n >= Math.ceil(finale.count / 2);
}

// ---------- pure: the numbers ----------
// rows: one show's watch_log rows for one person ({ day, ref, season, episode, seconds, finished, first_at, last_at,
// finished_at }), any order.
const numbered = (r) => r.season != null && r.episode != null;
const secondsOf = (r) => Number(r.seconds) || 0;

// The episodes finished, as the diary counts them: Set of "season:episode".
export function finishedSet(rows) {
  const played = new Map(); // ref → seconds in all
  for (const r of rows) played.set(r.ref, (played.get(r.ref) || 0) + secondsOf(r));
  const out = new Set();
  for (const r of rows) {
    if (!r.finished || !numbered(r)) continue;
    if (byHand(r.ref) || played.get(r.ref) >= PLAYED) out.add(ep(r.season, r.episode));
  }
  return out;
}

// Time spent, rewatches and all: { seconds, days } (days: the days something was really watched).
export function timeSpent(rows) {
  let seconds = 0;
  const days = new Set();
  for (const r of rows) {
    seconds += secondsOf(r);
    if (secondsOf(r) >= ACTIVE) days.add(r.day);
  }
  return { seconds: Math.round(seconds), days: days.size };
}

// From the first day to the day it was finished: { first, last, days } ('YYYY-MM-DD'; days counts both ends), or null.
// first: the first day something really played (ticked-off episodes only say when they were ticked), else the first
// row. last: the first day the finale was finished when one is given (watching it again later doesn't move it),
// else the last day anything was finished or played.
export function dateSpan(rows, finale = null) {
  if (!rows.length) return null;
  const days = (list) => list.map((r) => r.day).sort();
  const played = days(rows.filter((r) => secondsOf(r) >= ACTIVE));
  const first = played[0] || days(rows)[0];
  const done = finale ? days(rows.filter((r) => r.finished && r.season === finale.season && r.episode === finale.episode)) : [];
  const last = done.find((d) => d >= first) || done[0] || days(rows.filter((r) => r.finished || secondsOf(r) >= ACTIVE)).pop() || first;
  const from = first <= last ? first : last;
  return { first: from, last, days: Math.round((dayMs(last) - dayMs(from)) / DAY_MS) + 1 };
}

// An episode counts for a day when most of it played that day, or it was finished that day with a real part played.
const watchedThatDay = (r) => numbered(r) && !byHand(r.ref) && (secondsOf(r) >= WATCHED || (r.finished && secondsOf(r) >= PLAYED));

// The biggest day: { day, episodes, seconds }, or null when no day had two episodes. Most episodes wins, then the
// most time, then the earlier day.
export function bingePeak(rows) {
  const byDay = new Map();
  for (const r of rows) {
    if (!watchedThatDay(r)) continue;
    const d = byDay.get(r.day) || { day: r.day, eps: new Set(), seconds: 0 };
    d.eps.add(ep(r.season, r.episode)); d.seconds += secondsOf(r);
    byDay.set(r.day, d);
  }
  const best = [...byDay.values()].sort((a, b) => b.eps.size - a.eps.size || b.seconds - a.seconds || a.day.localeCompare(b.day))[0];
  return best && best.eps.size >= 2 ? { day: best.day, episodes: best.eps.size, seconds: Math.round(best.seconds) } : null;
}

// The episode watched to the end most often (on different days): { season, episode, times, seconds }, or null when
// nothing was watched twice. Most times wins, then the most time spent, then the later episode.
export function mostRewatched(rows) {
  const by = new Map();
  for (const r of rows) {
    if (!numbered(r) || byHand(r.ref)) continue;
    const k = ep(r.season, r.episode);
    const e = by.get(k) || { season: r.season, episode: r.episode, times: 0, seconds: 0 };
    e.seconds += secondsOf(r);
    if (r.finished && secondsOf(r) >= PLAYED) e.times++;
    by.set(k, e);
  }
  const best = [...by.values()].filter((e) => e.times >= 2)
    .sort((a, b) => b.times - a.times || b.seconds - a.seconds || b.season - a.season || b.episode - a.episode)[0];
  return best ? { ...best, seconds: Math.round(best.seconds) } : null;
}

// The episode the card puts forward. rewatched: mostRewatched(); grid: the show page's Ratings grid
// (episode-ratings.js: { seasons: [{ number, episodes: [{ n, name, rating, votes, src }] }] }) or null; seen: finishedSet().
// Yours first ({ kind: 'rewatched', times }), else the best-rated episode you saw ({ kind: 'rated', rating, src }).
export function topEpisode({ rewatched = null, grid = null, seen = new Set() } = {}) {
  const all = [];
  for (const s of grid?.seasons || []) for (const e of s.episodes || []) all.push({ season: s.number, episode: e.n, name: e.name || null, rating: e.rating ?? null, votes: e.votes || 0, src: e.src || 'tmdb' });
  if (rewatched) {
    const known = all.find((e) => e.season === rewatched.season && e.episode === rewatched.episode);
    return { kind: 'rewatched', season: rewatched.season, episode: rewatched.episode, times: rewatched.times, name: known?.name || null, rating: known?.rating ?? null };
  }
  const best = all.filter((e) => e.rating != null && seen.has(ep(e.season, e.episode)))
    .sort((a, b) => b.rating - a.rating || b.votes - a.votes || b.season - a.season || b.episode - a.episode)[0];
  return best ? { kind: 'rated', season: best.season, episode: best.episode, name: best.name, rating: best.rating, src: best.src } : null;
}

// One line about your stars next to a friend's: { id, name, kind: 'same' | 'close' | 'split', stars } for the friend
// whose stars sit closest to yours (the same, within half a star, or two or more apart), else null.
export function matchLine(mine, friends = []) {
  if (mine == null) return null;
  const rated = friends.filter((f) => f.stars != null).map((f) => ({ f, gap: Math.abs(f.stars - mine) })).sort((a, b) => a.gap - b.gap);
  const near = rated[0];
  if (!near) return null;
  const kind = near.gap === 0 ? 'same' : near.gap <= 0.5 ? 'close' : near.gap >= 2 ? 'split' : null;
  return kind ? { id: near.f.id, name: near.f.name, kind, stars: near.f.stars } : null;
}

// Everything the card says about one person's watching of one show, from their rows.
export function showStats(rows, finale = null) {
  const seen = finishedSet(rows);
  const time = timeSpent(rows);
  const seasons = new Set([...seen].map((k) => k.split(':')[0]));
  return { seconds: time.seconds, days: time.days, episodes: seen.size, seasons: seasons.size, span: dateSpan(rows, finale), binge: bingePeak(rows), rewatched: mostRewatched(rows) };
}

// ---------- stamps ----------
const rowsFor = (userId, key) => db().prepare(`SELECT day, ref, season, episode, seconds, finished, first_at, last_at, finished_at
  FROM watch_log WHERE user_id = ? AND title_key = ? ORDER BY first_at`).all(userId, key);
const stampRow = (userId, key) => db().prepare('SELECT * FROM wraps WHERE user_id = ? AND title_key = ?').get(userId, key) || null;
const titleOf = (userId, key) => db().prepare('SELECT title FROM watch_log WHERE user_id = ? AND title_key = ? ORDER BY last_at DESC LIMIT 1').get(userId, key)?.title || null;

// The stamp while its finale still stands as finished (unticking the finale, or deleting it from the diary, takes
// the stamp with it).
function stampOf(userId, key, seen = finishedSet(rowsFor(userId, key))) {
  const s = stampRow(userId, key);
  if (!s) return null;
  if (seen.has(ep(s.season, s.episode))) return s;
  db().prepare('DELETE FROM wraps WHERE user_id = ? AND title_key = ?').run(userId, key);
  return null;
}

// Finishing a later season moves the stamp on (and its card is new again); the same finale again changes nothing.
function record(userId, key, finale, rows, { title = null, seen = false, now = Date.now() } = {}) {
  const old = stampRow(userId, key);
  const same = old && old.season === finale.season && old.episode === finale.episode;
  if (same) {
    if (Boolean(old.ended) !== finale.ended) db().prepare('UPDATE wraps SET ended = ? WHERE user_id = ? AND title_key = ?').run(finale.ended ? 1 : 0, userId, key);
    return { ...old, ended: finale.ended ? 1 : 0 };
  }
  const finishes = rows.filter((r) => r.finished && r.season === finale.season && r.episode === finale.episode).map((r) => r.finished_at || r.last_at).filter(Boolean);
  const at = finishes.length ? Math.min(...finishes) : now;
  db().prepare(`INSERT INTO wraps (user_id, title_key, season, episode, ended, title, finished_at, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, title_key) DO UPDATE SET season = excluded.season, episode = excluded.episode, ended = excluded.ended,
      title = COALESCE(excluded.title, title), finished_at = excluded.finished_at, seen_at = excluded.seen_at`)
    .run(userId, key, finale.season, finale.episode, finale.ended ? 1 : 0, title || titleOf(userId, key), at, seen ? at : null);
  return stampRow(userId, key);
}

// Looks at what this person has finished of a show and what TMDB says has aired, and keeps their stamp right.
// deps.show(id) → TMDB's /tv/{id}. Returns the stamp, or null when they haven't finished it. TMDB not answering
// leaves things as they are.
export async function check(userId, key, deps, { seen = false, today = localDay(Date.now()) } = {}) {
  if (!SHOW_KEY.test(String(key || ''))) return null;
  const rows = rowsFor(userId, key);
  const done = finishedSet(rows);
  if (!done.size) return stampOf(userId, key, done);
  let details = null;
  try { details = await deps.show(Number(key.slice(3))); } catch { return stampOf(userId, key, done); }
  const finale = finaleOf(details, today);
  if (finale && isFinished(finale, done)) return record(userId, key, finale, rows, { title: details?.name || null, seen });
  return stampOf(userId, key, done);
}

// The progress save's hook: an episode was just finished. about: { titleKey, season, episode } (the player's).
export async function noteFinish(userId, about, deps) {
  const key = String(about?.titleKey || '');
  if (!SHOW_KEY.test(key) || about.season == null || about.episode == null) return null;
  return check(userId, key, deps);
}

export function markSeen(userId, key, now = Date.now()) {
  if (!SHOW_KEY.test(String(key || ''))) throw fail(400, 'Which show?');
  db().prepare('UPDATE wraps SET seen_at = COALESCE(seen_at, ?) WHERE user_id = ? AND title_key = ?').run(now, userId, key);
}

// A finish whose card hasn't been seen yet (finished on the TV, or the app was closed at the credits): the newest
// one from the last few days, { key, title, season, ended, finishedAt }, or null.
export function unseen(userId, { days = 3, now = Date.now() } = {}) {
  const rows = db().prepare('SELECT * FROM wraps WHERE user_id = ? AND seen_at IS NULL AND finished_at >= ? ORDER BY finished_at DESC LIMIT 5').all(userId, now - days * DAY_MS);
  for (const r of rows) if (stampOf(userId, r.title_key)) return stampView(r);
  return null;
}
const stampView = (s) => ({ key: s.title_key, title: s.title || '', season: s.season, ended: Boolean(s.ended), finishedAt: s.finished_at });

// ---------- the card ----------
const starsOf = (userId, key) => {
  try { return db().prepare('SELECT stars, text, spoiler FROM reviews WHERE user_id = ? AND title_key = ?').get(userId, key) || null; } catch { return null; } // no reviews table (tests)
};
const thumbOf = (userId, key) => db().prepare('SELECT value FROM ratings WHERE user_id = ? AND title_key = ?').get(userId, key)?.value || 0;
const sharesShelf = (user) => {
  const p = profileOf(user);
  return p.visibility !== 'private' && p.sections.some((s) => s.id === SECTION && s.on);
};

// Friends who finished it too (this season or a later one), with the stars their shelf shows. Newest finish first.
export function friendsWhoFinished(user, key, season) {
  if (!user || isRestricted(user)) return [];
  const out = [];
  for (const id of friendIds(user.id)) {
    const friend = userById(id);
    if (!friend || !sharesShelf(friend) || isHidden(id, key)) continue;
    const s = stampOf(id, key);
    if (!s || s.season < season) continue;
    out.push({ id, name: friend.name, avatar: friend.avatar || null, stars: starsOf(id, key)?.stars ?? null, liked: thumbOf(id, key) === 1, finishedAt: s.finished_at });
  }
  return out.sort((a, b) => b.finishedAt - a.finishedAt).slice(0, MAX_FRIENDS);
}

// What the person has watched or turned down already: not a suggestion.
function knownKeys(userId) {
  const keys = new Set(db().prepare('SELECT DISTINCT title_key FROM watch_log WHERE user_id = ? AND title_key IS NOT NULL').all(userId).map((r) => r.title_key));
  for (const r of db().prepare('SELECT title_key FROM ratings WHERE user_id = ? AND value = -1').all(userId)) keys.add(r.title_key);
  return keys;
}

// The numbers and pictures both kinds of card share. deps:
//   page(id)  → { card: { id, type, title, year, poster, backdrop }, logo, backdrop, similar: [cards] } (TMDB), or null
//   grid(id)  → the Ratings grid (episode-ratings.js), or null
//   still(id, season, episode) → that episode's picture, or null
async function build(userId, key, stamp, deps) {
  const id = Number(key.slice(3));
  const rows = rowsFor(userId, key);
  const finale = { season: stamp.season, episode: stamp.episode };
  const stats = showStats(rows, finale);
  const [page, grid] = await Promise.all([deps.page(id).catch(() => null), deps.grid(id).catch(() => null)]);
  const top = topEpisode({ rewatched: stats.rewatched, grid, seen: finishedSet(rows) });
  if (top) top.still = await deps.still(id, top.season, top.episode).catch(() => null);
  const { rewatched, ...numbers } = stats;
  return {
    data: {
      key, finished: true, season: stamp.season, ended: Boolean(stamp.ended), finishedAt: stamp.finished_at,
      title: page?.card?.title || stamp.title || titleOf(userId, key) || '', year: page?.card?.year ?? null,
      poster: page?.card?.poster || null, backdrop: page?.backdrop || page?.card?.backdrop || null, logo: page?.logo || null,
      card: page?.card || null,
      stats: numbers, top,
    },
    page,
  };
}

// Your card for a show: { key, finished: false } until you've finished it. just: { season, episode } from the
// player, right after an episode ended: the answer then says whether this is the moment for the card (fresh: this
// was the finale and the card hasn't been seen), and skips the rest when it isn't.
export async function card(user, key, deps, { just = null } = {}) {
  if (!SHOW_KEY.test(String(key || ''))) throw fail(400, 'Which show?');
  const stamp = await check(user.id, key, deps);
  if (!stamp) return { key, finished: false };
  if (just) {
    const fresh = !stamp.seen_at && stamp.season === Number(just.season) && stamp.episode === Number(just.episode);
    if (!fresh) return { key, finished: true, fresh: false };
  }
  const { data, page } = await build(user.id, key, stamp, deps);
  const mine = starsOf(user.id, key);
  const friends = friendsWhoFinished(user, key, stamp.season);
  const known = knownKeys(user.id);
  return {
    ...data, fresh: just ? true : undefined, seen: Boolean(stamp.seen_at),
    mine: { stars: mine?.stars ?? null, text: mine?.text || '', spoiler: Boolean(mine?.spoiler), liked: thumbOf(user.id, key) === 1, canRate: !isRestricted(user) },
    friends, match: matchLine(mine?.stars ?? null, friends),
    next: (page?.similar || []).filter((t) => t?.id != null && !known.has(`${t.type}:${t.id}`)).slice(0, 3),
  };
}

// ---------- profiles: the Finished shelf ----------
// view: profiles.view(viewer, target). The shelf shows on your own page, and on a page you can see whose owner
// keeps the section on.
export const shelfVisible = (view) => Boolean(view) && !view.locked && (view.me || (view.sections || []).some((s) => s.id === SECTION && s.on));

function shelfRows(userId, { hide = null, offset = 0, limit = SHELF_PAGE } = {}) {
  // Only stamps whose finale is still finished (the cheap check; stampOf does the careful one when a card opens).
  const rows = db().prepare(`SELECT s.* FROM wraps s WHERE s.user_id = ?
    AND EXISTS (SELECT 1 FROM watch_log w WHERE w.user_id = s.user_id AND w.title_key = s.title_key AND w.season = s.season AND w.episode = s.episode AND w.finished = 1)
    ORDER BY s.finished_at DESC`).all(userId).filter((s) => !hide?.has(s.title_key));
  offset = Math.max(0, Number(offset) || 0);
  const page = rows.slice(offset, offset + limit);
  const stars = new Map();
  try {
    for (const r of db().prepare('SELECT title_key, stars FROM reviews WHERE user_id = ? AND stars IS NOT NULL').all(userId)) stars.set(r.title_key, r.stars);
  } catch { /* no reviews table (tests) */ }
  return { items: page.map((s) => ({ ...stampView(s), stars: stars.get(s.title_key) ?? null })), total: rows.length, more: rows.length > offset + limit };
}

// The shelf for target's profile as viewer sees it: { items: [{ key, title, season, ended, finishedAt, stars, card }],
// total, more }, or null when it isn't shown. withCards adds { card } from TMDB (server.js).
export async function forProfile(viewer, target, view, { withCards, offset = 0 } = {}) {
  if (!shelfVisible(view)) return null;
  const shelf = shelfRows(target.id, { hide: view.me ? null : hiddenKeys(target.id), offset });
  return { ...shelf, items: await withCards(shelf.items) };
}

// Someone else's card, opened from their shelf: their numbers and their stars, nothing about you or their friends.
// view: profiles.view(viewer, target) (it throws for pages that don't exist).
export async function cardFor(viewer, target, key, view, deps) {
  if (!SHOW_KEY.test(String(key || ''))) throw fail(400, 'Which show?');
  if (!shelfVisible(view) || (!view.me && isHidden(target.id, key))) throw fail(404, 'Not found.');
  const stamp = stampOf(target.id, key);
  if (!stamp) throw fail(404, 'Not found.');
  const { data } = await build(target.id, key, stamp, deps);
  return { ...data, person: { id: target.id, name: target.name, avatar: target.avatar || null }, theirs: { stars: starsOf(target.id, key)?.stars ?? null, liked: thumbOf(target.id, key) === 1 } };
}

// ---------- once: stamps for what was finished before this existed ----------
// Every show someone has finished an episode of is looked up once (deps.show, one at a time, `pause` ms apart) and
// stamped where it's finished, as already seen. Done once per database; a run where TMDB mostly failed tries again
// at the next start.
export async function backfill(deps, { pause = 250, today = localDay(Date.now()), log = () => {} } = {}) {
  if (db().prepare('SELECT 1 FROM meta WHERE key = ?').get(BACKFILL_FLAG)) return null;
  const pairs = db().prepare(`SELECT DISTINCT user_id, title_key FROM watch_log
    WHERE finished = 1 AND season IS NOT NULL AND episode IS NOT NULL AND title_key LIKE 'tv:%'`).all().filter((r) => SHOW_KEY.test(r.title_key));
  const byShow = new Map();
  for (const r of pairs) (byShow.get(r.title_key) || byShow.set(r.title_key, []).get(r.title_key)).push(r.user_id);
  let stamped = 0, failed = 0;
  for (const [key, users] of byShow) {
    let details = null;
    try { details = await deps.show(Number(key.slice(3))); } catch { failed++; }
    const finale = details && finaleOf(details, today);
    if (finale) for (const userId of users) {
      if (stampRow(userId, key)) continue;
      const rows = rowsFor(userId, key);
      if (isFinished(finale, finishedSet(rows))) { record(userId, key, finale, rows, { title: details.name || null, seen: true }); stamped++; }
    }
    if (pause) await new Promise((r) => setTimeout(r, pause));
  }
  const ok = failed <= byShow.size * 0.1;
  if (ok) db().prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(BACKFILL_FLAG, String(Date.now()));
  log(`[wrap] ${stamped} finished shows stamped from ${byShow.size} watched${failed ? `, ${failed} lookups failed` : ''}${ok ? '' : ' (will try again at the next start)'}`);
  return { shows: byShow.size, stamped, failed, done: ok };
}
