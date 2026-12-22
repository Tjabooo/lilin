// Social: thumbs up/down on titles, the watch-time log behind "Popular on Lilin" and Lilin
// Wrapped, and the planned watch parties that have to outlive a restart. Tables live in the accounts
// database (created in initAccounts); this module only reads and writes them.
//
// Watch time is logged per person, local day and video (watch_log), from the seconds the player
// actually played between two progress saves. Progress rows are deleted when a video is finished,
// so they can't answer "how much did I watch this year"; this log can. Time watched in a Watch
// Together room is also credited to each pair of people in it (watch_company).
import { tr } from './i18n.js';
import { database } from './accounts.js';
import { hiddenBy } from './profile-hidden.js'; // hide from profile: no face on the title page

const TITLE_KEY = /^(movie|tv):\d{1,9}$/;
const REF = /^[a-z]:[^\u0000-\u001f]{1,400}$/i;
const DAY = 86400000;
const pad2 = (n) => String(n).padStart(2, '0');
export const localDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const db = () => database();
const fail = (status, message) => Object.assign(new Error(message), { status });
export const validTitleKey = (key) => TITLE_KEY.test(String(key || ''));
const cleanText = (s, max) => String(s ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const int = (v) => (Number.isSafeInteger(Number(v)) && v !== null && v !== '' ? Number(v) : null);

// ---------- thumbs ----------
// value: 1 (thumbs up), -1 (thumbs down) or 0 (clear). Thumbs down stay private: other people only
// ever see who liked a title, and the Popular shelf uses dislikes to rank it lower.
export function rate(userId, key, value, title = '') {
  if (!validTitleKey(key)) throw fail(400, 'Which film or show?');
  value = Number(value);
  if (![1, -1, 0].includes(value)) throw fail(400, 'Rate with thumbs up or down.');
  if (!value) { db().prepare('DELETE FROM ratings WHERE user_id = ? AND title_key = ?').run(userId, key); return; }
  db().prepare(`INSERT INTO ratings (user_id, title_key, value, title, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, title_key) DO UPDATE SET value = excluded.value, title = COALESCE(excluded.title, title), updated_at = excluded.updated_at`)
    .run(userId, key, value, cleanText(title, 200) || null, Date.now());
}

// The last episode this person finished of each show: { "tv:1399": { season, episode, at } }. Progress
// rows are deleted when an episode ends, so this is what "play the next one" goes by. Playing an older
// episode to the end moves it back (a rewatch), but marking one watched by hand (nothing played that day,
// e.g. clearing an old card off Continue watching) only ever moves it forward: otherwise ticking off S01E08
// after the finale brings back S02E01 as Up next, and so on down the show. The same goes for a shuffled episode
// (queue: Shuffle plays them out of order on purpose): watched, but the furthest one in order stays the show's place.
export function lastFinished(userId) {
  if (userId == null) return {};
  const rows = db().prepare(`SELECT title_key, season, episode, seconds, shuffled, COALESCE(finished_at, last_at) AS at FROM watch_log
    WHERE user_id = ? AND finished = 1 AND season IS NOT NULL AND episode IS NOT NULL AND title_key LIKE 'tv:%'
    ORDER BY at`).all(userId);
  const out = {};
  for (const r of rows) {
    const cur = out[r.title_key];
    const behind = cur && (r.season < cur.season || (r.season === cur.season && r.episode < cur.episode));
    if (behind && (!(r.seconds > 0) || r.shuffled)) continue;
    out[r.title_key] = { season: r.season, episode: r.episode, at: r.at };
  }
  return out;
}

// Progress refs of a show's episodes that come before an episode (season, episode), from this person's own
// watch log (the refs they played). Finishing that episode makes these resume points stale.
export function episodeRefsBefore(userId, titleKey, season, episode) {
  if (userId == null || !/^tv:\d+$/.test(String(titleKey || ''))) return [];
  return db().prepare(`SELECT DISTINCT ref FROM watch_log WHERE user_id = ? AND title_key = ? AND season IS NOT NULL
    AND episode IS NOT NULL AND (season < ? OR (season = ? AND episode < ?))`).all(userId, titleKey, season, season, episode).map((r) => r.ref);
}

// Every episode this person has finished, per show: { "tv:1399": ["1:1", "1:2"] }. The show page ticks them off.
export function finishedEpisodes(userId) {
  if (userId == null) return {};
  const rows = db().prepare(`SELECT DISTINCT title_key, season, episode FROM watch_log
    WHERE user_id = ? AND finished = 1 AND season IS NOT NULL AND episode IS NOT NULL AND title_key LIKE 'tv:%'`).all(userId);
  const out = {};
  for (const r of rows) (out[r.title_key] ||= []).push(`${r.season}:${r.episode}`);
  return out;
}

// Everyone who has finished at least one episode of a show ("tv:1399"): the people a new episode is news to.
export function showWatchers(titleKey) {
  return db().prepare('SELECT DISTINCT user_id FROM watch_log WHERE title_key = ? AND finished = 1 AND episode IS NOT NULL')
    .all(String(titleKey)).map((r) => r.user_id);
}

// Mark one episode watched (a finished, zero-time watch_log row, so Wrapped's hours don't change) or not watched
// (every finished row for it goes back to unfinished; the watch time stays).
export function markEpisode(userId, { key, season, episode, seen, title, now = Date.now() }) {
  if (!/^tv:\d+$/.test(key)) throw fail(400, 'Which show?');
  season = int(season); episode = int(episode);
  if (season == null || episode == null || season < 0 || episode < 0) throw fail(400, 'Which episode?');
  if (!seen) {
    db().prepare('UPDATE watch_log SET finished = 0 WHERE user_id = ? AND title_key = ? AND season = ? AND episode = ? AND finished = 1')
      .run(userId, key, season, episode);
    return;
  }
  logWatch(userId, { ref: `x:${key}:${season}:${episode}`, about: { title: cleanText(title, 200) || key, titleKey: key, season, episode }, watched: 0, finished: true, now });
}

// Everything one person gave a thumbs down: "movie:603", "tv:1399". Discover leaves these out for them.
export function dislikedKeys(userId) {
  if (userId == null) return new Set();
  return new Set(db().prepare('SELECT title_key FROM ratings WHERE user_id = ? AND value = -1').all(userId).map((r) => r.title_key));
}

// Everything one person gave a thumbs up (same shape as dislikedKeys): their Live TV picks channel plays these.
export function likedKeys(userId) {
  if (userId == null) return new Set();
  return new Set(db().prepare('SELECT title_key FROM ratings WHERE user_id = ? AND value = 1').all(userId).map((r) => r.title_key));
}

// What one person sees on a title: their own thumb and who else liked it (likedBy: names; people:
// { id, name, avatar } for the faces beside them, when avatarOf is given; the id lets a face open the profile).
// sight (friends: Restrict): { blind } shows nobody else, { hide: Set of ids } leaves those people out.
export function ratingFor(userId, key, nameOf, avatarOf = () => null, sight = {}) {
  if (!validTitleKey(key)) throw fail(400, 'Which film or show?');
  const rows = db().prepare('SELECT user_id, value FROM ratings WHERE title_key = ? ORDER BY updated_at DESC').all(key);
  const mine = rows.find((r) => r.user_id === userId)?.value || 0;
  const hid = sight.blind ? null : hiddenBy(key); // people who keep this title off their profile
  const others = sight.blind ? [] : rows.filter((r) => r.value === 1 && r.user_id !== userId && !sight.hide?.has(r.user_id) && !hid.has(r.user_id));
  const likedBy = others.map((r) => nameOf(r.user_id));
  const people = others.slice(0, 40).map((r, i) => ({ id: r.user_id, name: likedBy[i], avatar: avatarOf(r.user_id) }));
  return { key, mine, likedBy, people, likes: rows.filter((r) => r.value === 1).length };
}

// Thumbs for many titles at once (Popular shelf cards, library cards): { key: { mine, likes } }.
export function ratingsFor(userId, keys) {
  const out = {};
  const wanted = [...new Set(keys)].filter(validTitleKey).slice(0, 500);
  if (!wanted.length) return out;
  const rows = db().prepare(`SELECT title_key, user_id, value FROM ratings WHERE title_key IN (${wanted.map(() => '?').join(',')})`).all(...wanted);
  for (const r of rows) {
    const o = out[r.title_key] ||= { mine: 0, likes: 0 };
    if (r.user_id === userId) o.mine = r.value;
    if (r.value === 1) o.likes++;
  }
  return out;
}

// ---------- watch log ----------
const lastLog = new Map(); // `${userId}|${ref}` -> ms of the previous logged save

// Credits `watched` seconds of playback to today's row for this video. The player sends how long it
// really played since its last save; that can't be more than about twice the time that passed (2x
// playback speed), which keeps a stuck or replayed request from inflating anyone's year.
// about: { titleKey?, title, season?, episode? }. companions: other people's user ids in the same
// Watch Together room. shuffled (queue): played by Shuffle; the row keeps that when the finish was a shuffled one.
// Returns the seconds logged.
// When this person last finished this video: any copy of the same episode or film counts (0: never).
export function finishedAt(userId, ref, about = {}) {
  const key = validTitleKey(about.titleKey) ? about.titleKey : null;
  return db().prepare(`SELECT MAX(COALESCE(finished_at, last_at)) AS at FROM watch_log WHERE user_id = ? AND finished = 1
    AND (ref = ? OR (title_key = ? AND season IS ? AND episode IS ?))`).get(userId, String(ref || ''), key, int(about.season), int(about.episode))?.at || 0;
}
// away: watched without a connection and told afterwards, all in one go (POST /api/me/progress/offline); now = when it was.
export function logWatch(userId, { ref, about = {}, watched, finished = false, companions = [], shuffled = false, away = false, now = Date.now() }) {
  ref = String(ref || '');
  if (!REF.test(ref)) return 0;
  const seconds = Number(watched);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    if (!finished) return 0;
  }
  const k = `${userId}|${ref}`;
  const prev = lastLog.get(k);
  const allowed = away ? Infinity : prev ? Math.min(180, Math.max(0, (now - prev) / 1000) * 2.1 + 3) : 30;
  const credit = Math.max(0, Math.min(Number.isFinite(seconds) ? seconds : 0, allowed));
  if (!away) lastLog.set(k, now);
  if (lastLog.size > 5000) lastLog.delete(lastLog.keys().next().value);
  const title = cleanText(about.title, 200);
  if (!title || (credit <= 0 && !finished)) return 0;
  const titleKey = validTitleKey(about.titleKey) ? about.titleKey : null;
  const season = int(about.season), episode = int(about.episode);
  const day = localDay(now);
  const others = [...new Set(companions.map(Number))].filter((id) => Number.isSafeInteger(id) && id !== userId).slice(0, 12);
  const together = others.length ? credit : 0;
  // shuffled describes the play that finished it: a normal finish the same day makes the row a normal one again.
  db().prepare(`INSERT INTO watch_log (user_id, day, ref, title_key, title, season, episode, seconds, together, finished, first_at, last_at, finished_at, shuffled)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, day, ref) DO UPDATE SET seconds = seconds + excluded.seconds, together = together + excluded.together,
      finished = MAX(finished, excluded.finished), title = excluded.title, title_key = COALESCE(excluded.title_key, title_key),
      first_at = MIN(first_at, excluded.first_at), last_at = MAX(last_at, excluded.last_at),
      finished_at = CASE WHEN finished_at > excluded.finished_at THEN finished_at ELSE COALESCE(excluded.finished_at, finished_at) END,
      shuffled = CASE WHEN excluded.finished = 1 AND finished = 1 THEN MIN(shuffled, excluded.shuffled)
        WHEN excluded.finished = 1 THEN excluded.shuffled WHEN finished = 1 THEN shuffled ELSE excluded.shuffled END`)
    .run(userId, day, ref, titleKey, title, season, episode, credit, together, finished ? 1 : 0, now, now, finished ? now : null, shuffled ? 1 : 0);
  const company = db().prepare(`INSERT INTO watch_company (user_id, other_id, day, seconds) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, other_id, day) DO UPDATE SET seconds = seconds + excluded.seconds`);
  if (credit > 0) for (const other of others) {
    try { company.run(userId, other, day, credit); } catch { /* that account was removed */ }
  }
  return credit;
}

// ---------- Popular on Lilin ----------
// Titles ranked by the household over the last `days`: likes count most, then how many people
// watched, then (a little) hours watched; dislikes pull a title down. Only titles with a TMDB id
// can be shown as cards. Returns [{ key, likes, viewers, hours, likedBy: [userId], watchedBy: [userId] }].
// Kept balanced so one busy person (say a big Letterboxd import) can't fill the shelf: everyone's likes
// share LIKE_BUDGET votes between them (5 likes count fully, 50 likes count a tenth each), and at most
// SOLO_PER_PERSON titles that only one person backs (liked or watched) make it in per person.
const LIKE_BUDGET = 5, SOLO_PER_PERSON = 3;
export function popular({ days = 60, limit = 20, now = Date.now(), type = 'all' } = {}) {
  const since = now - days * DAY;
  const t = new Map();
  const get = (key) => {
    if (!t.has(key)) t.set(key, { key, likes: 0, dislikes: 0, viewers: 0, seconds: 0, likedBy: [], watchedBy: [] });
    return t.get(key);
  };
  const ratings = db().prepare('SELECT title_key, user_id, value FROM ratings WHERE updated_at >= ?').all(since)
    .filter((r) => type === 'all' || r.title_key.startsWith(`${type}:`));
  const likesBy = new Map();
  for (const r of ratings) if (r.value === 1) likesBy.set(r.user_id, (likesBy.get(r.user_id) || 0) + 1);
  for (const r of ratings) {
    const o = get(r.title_key);
    if (r.value === 1) { o.likes++; o.likedBy.push(r.user_id); o.likeVotes = (o.likeVotes || 0) + Math.min(1, LIKE_BUDGET / likesBy.get(r.user_id)); } else o.dislikes++;
  }
  for (const r of db().prepare(`SELECT title_key, user_id, SUM(seconds) AS s FROM watch_log
      WHERE title_key IS NOT NULL AND day >= ? GROUP BY title_key, user_id`).all(localDay(since))) {
    if (r.s < 300) continue; // a five-minute look isn't a vote
    const o = get(r.title_key);
    o.viewers++; o.seconds += r.s; o.watchedBy.push(r.user_id);
  }
  return [...t.values()]
    .filter((o) => type === 'all' || o.key.startsWith(`${type}:`))
    .map((o) => ({ ...o, hours: Math.round(o.seconds / 360) / 10,
      score: (o.likeVotes || 0) * 3 - o.dislikes * 2 + o.viewers * 2 + Math.min(o.seconds / 3600, 10) * 0.3 }))
    .filter((o) => o.score > 0 && (o.likes > 0 || o.viewers > 0))
    .sort((a, b) => b.score - a.score || b.seconds - a.seconds || a.key.localeCompare(b.key))
    .filter(((solo) => (o) => {
      const backers = new Set([...o.likedBy, ...o.watchedBy]);
      if (backers.size !== 1) return true;
      const [who] = backers;
      solo.set(who, (solo.get(who) || 0) + 1);
      return solo.get(who) <= SOLO_PER_PERSON;
    })(new Map()))
    .slice(0, limit)
    .map(({ key, likes, viewers, hours, likedBy, watchedBy }) => ({ key, likes, viewers, hours, likedBy, watchedBy }));
}

// ---------- Lilin Wrapped ----------
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function wrappedYears(userId) {
  return db().prepare("SELECT DISTINCT substr(day, 1, 4) AS y FROM watch_log WHERE user_id = ? AND seconds > 0 ORDER BY y DESC")
    .all(userId).map((r) => Number(r.y));
}

// One person's year on Lilin. nameOf(userId) -> display name.
export function wrapped(userId, year, nameOf, avatarOf = () => null) {
  year = Number(year);
  if (!Number.isSafeInteger(year) || year < 2000 || year > 3000) throw fail(400, 'Which year?');
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const rows = db().prepare('SELECT * FROM watch_log WHERE user_id = ? AND day BETWEEN ? AND ? AND seconds > 0 ORDER BY first_at').all(userId, from, to);
  const seconds = rows.reduce((s, r) => s + r.seconds, 0);
  const base = { year, years: wrappedYears(userId), seconds: Math.round(seconds) };
  if (seconds < 60) return { ...base, empty: true };

  // Titles: a show is one title however many episodes; films without a TMDB id group by name.
  const titles = new Map();
  for (const r of rows) {
    const id = r.title_key || `name:${r.title.toLowerCase()}`;
    const t = titles.get(id) || { key: r.title_key, title: r.title, seconds: 0, episodes: new Set(), tv: r.season != null || r.title_key?.startsWith('tv:') };
    t.seconds += r.seconds; t.title = r.title;
    if (r.season != null && r.episode != null) t.episodes.add(`${r.season}x${r.episode}`);
    titles.set(id, t);
  }
  const ranked = [...titles.values()].sort((a, b) => b.seconds - a.seconds);
  const top = ranked.slice(0, 5).map((t) => ({ key: t.key, title: t.title, seconds: Math.round(t.seconds), episodes: t.episodes.size, tv: t.tv }));
  const shows = ranked.filter((t) => t.tv);
  const topShow = shows.toSorted((a, b) => b.episodes.size - a.episodes.size || b.seconds - a.seconds)[0];

  // Days: busiest day, month, weekday and the longest run of days in a row.
  const byDay = new Map();
  for (const r of rows) byDay.set(r.day, (byDay.get(r.day) || 0) + r.seconds);
  const days = [...byDay.keys()].sort();
  let streak = { days: 0, from: null, to: null }, run = 0, runFrom = null, prev = null;
  for (const d of days) {
    const t = new Date(`${d}T12:00:00`).getTime();
    run = prev != null && Math.round((t - prev) / DAY) === 1 ? run + 1 : 1;
    if (run === 1) runFrom = d;
    if (run > streak.days) streak = { days: run, from: runFrom, to: d };
    prev = t;
  }
  const [busyDay, busySeconds] = [...byDay].sort((a, b) => b[1] - a[1])[0];
  const months = Array(12).fill(0), weekdays = Array(7).fill(0);
  for (const [d, s] of byDay) {
    months[Number(d.slice(5, 7)) - 1] += s;
    weekdays[new Date(`${d}T12:00:00`).getDay()] += s;
  }
  const maxIdx = (a) => a.indexOf(Math.max(...a));

  const company = db().prepare(`SELECT other_id, SUM(seconds) AS s FROM watch_company WHERE user_id = ? AND day BETWEEN ? AND ?
    GROUP BY other_id ORDER BY s DESC LIMIT 5`).all(userId, from, to)
    .filter((r) => r.s >= 60).map((r) => ({ name: nameOf(r.other_id), avatar: avatarOf(r.other_id), seconds: Math.round(r.s) }));
  const together = rows.reduce((s, r) => s + r.together, 0);

  // Where this person ranks among everyone who watched that year (1 = watched the most).
  const totals = db().prepare('SELECT user_id, SUM(seconds) AS s FROM watch_log WHERE day BETWEEN ? AND ? GROUP BY user_id HAVING s >= 60 ORDER BY s DESC')
    .all(from, to);
  const rank = totals.findIndex((r) => r.user_id === userId) + 1;

  const fromMs = new Date(`${year}-01-01T00:00:00`).getTime(), toMs = new Date(`${year + 1}-01-01T00:00:00`).getTime();
  const liked = db().prepare('SELECT title FROM ratings WHERE user_id = ? AND value = 1 AND updated_at >= ? AND updated_at < ? ORDER BY updated_at DESC')
    .all(userId, fromMs, toMs);
  const first = rows[0];

  // Hours of the day: each row's seconds spread evenly over the span it was watched in (first to last save).
  const hours = Array(24).fill(0);
  const spread = (start, ms, sec) => {
    const steps = Math.min(96, Math.max(1, Math.ceil(ms / (15 * 60000))));
    for (let i = 0; i < steps; i++) hours[new Date(start + (ms * (i + 0.5)) / steps).getHours()] += sec / steps;
  };
  for (const r of rows) {
    const ms = Math.max(r.seconds * 1000, 60000), span = r.last_at - r.first_at;
    // Watched in one go: over the span. Paused and picked up hours later: half at the start, half at the end.
    if (span <= ms * 2.5) spread(r.first_at, Math.max(span, ms), r.seconds);
    else { spread(r.first_at, ms / 2, r.seconds / 2); spread(r.last_at - ms / 2, ms / 2, r.seconds / 2); }
  }
  const night = [22, 23, 0, 1, 2, 3].reduce((s, h) => s + hours[h], 0) / seconds;
  const weekend = (weekdays[0] + weekdays[6]) / seconds;

  // Biggest binge: the most episodes of one show on one day.
  const perDay = new Map();
  for (const r of rows) {
    if (r.season == null || r.episode == null) continue;
    const k = `${r.day}|${r.title_key || r.title.toLowerCase()}`;
    const b = perDay.get(k) || { day: r.day, key: r.title_key, title: r.title, eps: new Set(), seconds: 0 };
    b.eps.add(`${r.season}x${r.episode}`); b.seconds += r.seconds; b.title = r.title;
    perDay.set(k, b);
  }
  const bingeRow = [...perDay.values()].sort((a, b) => b.eps.size - a.eps.size || b.seconds - a.seconds)[0];
  const binge = bingeRow && bingeRow.eps.size >= 3
    ? { day: bingeRow.day, key: bingeRow.key, title: bingeRow.title, episodes: bingeRow.eps.size, seconds: Math.round(bingeRow.seconds) } : null;

  // Everyone's year, for the "Lilin's year" slide: totals only, nothing about anyone in particular.
  const everyone = db().prepare(`SELECT title_key, MAX(title) AS title, SUM(seconds) AS s, COUNT(DISTINCT user_id) AS n FROM watch_log
    WHERE day BETWEEN ? AND ? AND seconds > 0 AND title_key IS NOT NULL GROUP BY title_key ORDER BY n DESC, s DESC LIMIT 1`).get(from, to);
  const allSeconds = totals.reduce((s, r) => s + r.s, 0);
  // Wrapped only counts from the day watch time started being logged: say so in that first year.
  const since = db().prepare('SELECT MIN(day) AS d FROM watch_log').get()?.d;

  const share = ranked[0] ? ranked[0].seconds / seconds : 0;
  // The titles that make up most of the year, for the genre slide (the server looks their genres up).
  const genreKeys = ranked.filter((t) => t.key).slice(0, 12).map((t) => ({ key: t.key, seconds: Math.round(t.seconds) }));
  return {
    ...base,
    titles: titles.size,
    films: ranked.filter((t) => !t.tv).length,
    episodes: rows.filter((r) => r.season != null && r.episode != null).reduce((set, r) => set.add(`${r.title_key || r.title}|${r.season}x${r.episode}`), new Set()).size,
    finished: rows.filter((r) => r.finished).length,
    top,
    topShow: topShow ? { key: topShow.key, title: topShow.title, episodes: topShow.episodes.size, seconds: Math.round(topShow.seconds) } : null,
    first: { title: first.title, season: first.season, episode: first.episode, day: first.day },
    busiestDay: { day: busyDay, seconds: Math.round(busySeconds) },
    busiestMonth: tr(MONTHS[maxIdx(months)]),
    busiestWeekday: tr(WEEKDAYS[maxIdx(weekdays)]),
    months: months.map(Math.round),
    activeDays: days.length,
    streak,
    together: Math.round(together),
    company,
    rank, people: totals.length,
    likes: liked.length,
    liked: liked.slice(0, 5).map((r) => r.title).filter(Boolean),
    genreKeys,
    hours: hours.map(Math.round),
    peakHour: maxIdx(hours),
    night: Math.round(night * 100) / 100,
    weekend: Math.round(weekend * 100) / 100,
    binge,
    persona: personaFor({ night, weekend, binge, together: together / seconds, share, titles: titles.size, seconds }),
    countingSince: since && since > from && since.startsWith(String(year)) ? since : null,
    lilin: { seconds: Math.round(allSeconds), people: totals.length,
      top: everyone && everyone.n > 1 ? { key: everyone.title_key, title: everyone.title, people: everyone.n } : null },
  };
}

// The kind of watcher someone was this year: the trait that stands out most against its threshold.
// Ids only; the app words them. 'regular' when nothing stands out.
export function personaFor({ night = 0, weekend = 0, binge = null, together = 0, share = 0, titles = 0, seconds = 0 }) {
  if (seconds < 3600) return 'regular';
  const scores = {
    owl: night / 0.4,
    binger: (binge?.episodes || 0) / 5,
    social: together / 0.3,
    loyal: titles > 1 ? share / 0.5 : 0,
    explorer: titles / 15,
    weekend: weekend / 0.55,
  };
  const [id, score] = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  return score >= 1 ? id : 'regular';
}

// ---------- Wrapped season ----------
// Wrapped comes out on the home screen once a year: from WRAPPED_FROM (MM-DD, default 12-01) to the end of
// January, showing the year it was released in. The notification goes out on release day from 18:00.
export function wrappedSeason(now = Date.now(), from = process.env.WRAPPED_FROM) {
  const m = String(from || '12-01').match(/^(\d{2})-(\d{2})$/);
  const [month, day] = m ? [Number(m[1]), Number(m[2])] : [12, 1];
  const d = new Date(now);
  const y = d.getFullYear();
  const release = (year) => new Date(year, month - 1, day).getTime();
  if (now >= release(y)) return { year: y, release: release(y) };
  // January (and anything before this year's release date that's still in January) shows last year.
  if (d.getMonth() === 0 && release(y - 1) < now) return { year: y - 1, release: release(y - 1) };
  return null;
}

// Whether the "your Wrapped is here" push should go out now: release day (or the two days after, if the
// server was down), from 18:00, for a year that hasn't been sent yet.
export function wrappedPushDue(sentYears, now = Date.now(), from = process.env.WRAPPED_FROM) {
  const season = wrappedSeason(now, from);
  if (!season || sentYears.includes(season.year)) return null;
  const at = season.release + 18 * 3600000;
  return now >= at && now < at + 3 * DAY ? season.year : null;
}

// ---------- planned watch parties ----------
// Only rooms with a start time are stored: a room someone is watching in right now lives in memory,
// but a party planned for tonight has to survive a restart in between.
export const partyStore = {
  save(room) {
    db().prepare(`INSERT INTO watch_parties (token, creator, media, starts_at, people, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(token) DO UPDATE SET media = excluded.media, starts_at = excluded.starts_at, people = excluded.people`)
      .run(room.token, room.creator, JSON.stringify({ media: room.media, creatorName: room.creatorName, position: room.position, listed: room.listed }),
        room.startsAt, JSON.stringify([...room.people]), room.created);
  },
  remove(token) { db().prepare('DELETE FROM watch_parties WHERE token = ?').run(token); },
  load() {
    return db().prepare('SELECT * FROM watch_parties').all().map((r) => {
      try {
        const { media, creatorName, position, listed } = JSON.parse(r.media);
        return { token: r.token, creator: r.creator, media, creatorName, position: Number(position) || 0, listed,
          startsAt: r.starts_at, people: JSON.parse(r.people), created: r.created_at };
      }
      catch { return null; }
    }).filter(Boolean);
  },
};
