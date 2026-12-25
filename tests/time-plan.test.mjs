// Lilin understands your time: the sums (public/time-plan.js) and what the server makes of one person's watching
// (src/time-plan.js): "Got 40 minutes?", a show's time to finish, and the Up next card's "Next one ends at".
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as plan from '../public/time-plan.js';
import { createTimePlan, titleInfo, seasonInfo, onTab, tzOf } from '../src/time-plan.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const TZ = -60; // Stockholm in winter: local = UTC + 1 h
// A local wall-clock moment as ms: at(day, 'HH:MM') in the TZ above.
const at = (day, clock) => { const [h, m] = clock.split(':').map(Number); return day * DAY + h * HOUR + m * MIN + TZ * MIN; };

// ---------- what fits ----------
test('people round their time: a little over still fits, the open length takes anything', () => {
  assert.equal(plan.fitsIn(24, 20), true);   // an anime episode in "20 minutes"
  assert.equal(plan.fitsIn(50, 45), true);
  assert.equal(plan.fitsIn(58, 45), false);
  assert.equal(plan.fitsIn(100, 90), true);
  assert.equal(plan.fitsIn(102, 90), false);
  assert.equal(plan.fitsIn(210, 150, true), true);
  assert.equal(plan.fitsIn(0, 45), false);
});

test('episodes in a row: as many as fit, none when the first is too long', () => {
  assert.deepEqual(plan.episodesThatFit([22, 22, 22, 22, 22], 45), { count: 2, minutes: 44 });
  assert.deepEqual(plan.episodesThatFit([22, 22, 22, 22, 22], 90), { count: 4, minutes: 88 });
  assert.deepEqual(plan.episodesThatFit([58, 58], 45), { count: 0, minutes: 0 });
  assert.deepEqual(plan.episodesThatFit([24, 0, 24], 90), { count: 1, minutes: 24 }); // an unknown running time ends the run
  assert.equal(plan.episodesThatFit(Array(20).fill(10), 150).count, 6);
});

test('ranking: what you are in first, then My list, then picks; instant before fetched; picks that fill the time', () => {
  const c = [
    { kind: 'pick', key: 'movie:1', minutes: 88, score: 1, instant: false },
    { kind: 'pick', key: 'movie:2', minutes: 30, score: 9, instant: false },   // barely dents 90 minutes
    { kind: 'pick', key: 'movie:3', minutes: 85, score: 0.5, instant: true },
    { kind: 'pick', key: 'movie:9', minutes: 140, score: 5 },                  // too long
    { kind: 'list', key: 'movie:4', minutes: 95, score: 10 },
    { kind: 'next', key: 'tv:5', runtimes: [45, 45, 45], at: 50, instant: true },
    { kind: 'finish', key: 'movie:6', minutes: 12, at: 10, instant: true },
    { kind: 'finish', key: 'tv:7', minutes: 30, at: 99, instant: true },
    { kind: 'finish', key: 'movie:8', minutes: 20, at: 500, instant: false },  // the file is gone: after the ones that play
    { kind: 'nonsense', key: 'x', minutes: 5 },
  ];
  const got = plan.rankFits(c, { minutes: 90 });
  assert.deepEqual(got.map((x) => x.key), ['tv:7', 'movie:6', 'movie:8', 'tv:5', 'movie:4', 'movie:3', 'movie:1', 'movie:2']);
  assert.deepEqual(got.find((x) => x.key === 'tv:5'), { kind: 'next', key: 'tv:5', runtimes: [45, 45, 45], at: 50, instant: true, minutes: 90, episodes: 2 });
  // 2½ h+: nothing is too long, and the long ones lead the picks
  const open = plan.rankFits(c, { minutes: 150, open: true });
  assert.deepEqual(open.filter((x) => x.kind === 'pick').map((x) => x.key), ['movie:3', 'movie:9', 'movie:1', 'movie:2']);
  assert.equal(open.find((x) => x.key === 'tv:5').episodes, 3);
});

test('ranking: one card per title, a few of each kind, new shows offer one episode', () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ kind: 'pick', key: `movie:${i}`, minutes: 40, score: i }));
  const got = plan.rankFits([...many, { kind: 'pick', key: 'movie:11', minutes: 41, score: 99 }, { kind: 'list', key: 'tv:1', runtimes: [22, 22, 22] }], { minutes: 45 });
  assert.equal(got.filter((x) => x.kind === 'pick').length, 6);
  assert.equal(got.filter((x) => x.key === 'movie:11').length, 1);
  assert.equal(got[0].key, 'tv:1');
  assert.equal(got[0].episodes, 1);
  assert.equal(got[0].minutes, 22);
  assert.deepEqual(plan.rankFits([], { minutes: 45 }), []);
});

// ---------- the clock ----------
test('local time comes from the viewer’s time zone, and a night runs to 05:00', () => {
  assert.equal(plan.localMinute(at(10, '22:30'), TZ), 22 * 60 + 30);
  assert.equal(plan.localMinute(at(10, '00:10'), TZ), 10);
  assert.equal(plan.localMinute(Date.UTC(2026, 0, 5, 23, 0), 300), 18 * 60); // New York: UTC - 5 h
  assert.equal(plan.nightKey(at(10, '23:59'), TZ), plan.nightKey(at(11, '04:59'), TZ));
  assert.notEqual(plan.nightKey(at(11, '04:59'), TZ), plan.nightKey(at(11, '05:00'), TZ));
  assert.equal(plan.isLate(21 * 60 + 59), false);
  assert.equal(plan.isLate(22 * 60), true);
  assert.equal(plan.isLate(30), true);
  assert.equal(plan.isLate(3 * 60 + 59), true);
  assert.equal(plan.isLate(4 * 60), false);
  assert.equal(plan.isLate(14 * 60), false);
});

test('usual bedtime: the middle of when the last nights ended, past midnight included; too little = unknown', () => {
  const now = at(20, '22:15');
  const stamps = [
    at(19, '20:00'), at(19, '23:40'),      // yesterday: stopped 23:40
    at(18, '00:20'),                        // the night of day 17: 00:20
    at(16, '23:10'),
    at(15, '14:00'),                        // an afternoon film: says nothing
    at(14, '23:50'),
    at(20, '22:10'),                        // tonight isn't over
  ];
  assert.equal(plan.usualBedtime(stamps, { tz: TZ, now }), Math.round((23 * 60 + 40 + 23 * 60 + 50) / 2)); // 23:45
  assert.equal(plan.usualBedtime(stamps.slice(0, 3), { tz: TZ, now }), null); // two nights only
  assert.equal(plan.usualBedtime([at(18, '00:20'), at(17, '00:40'), at(16, '01:00')], { tz: TZ, now }), 40); // 00:40
  assert.equal(plan.usualBedtime([], { tz: TZ, now }), null);
  // the same moments seen from another time zone are daytime there
  assert.equal(plan.usualBedtime(stamps, { tz: 480, now }), null);
  assert.equal(plan.minutesUntil(23 * 60 + 45, 22 * 60 + 15), 90);
  assert.equal(plan.minutesUntil(30, 23 * 60 + 30), 60);
  assert.equal(plan.minutesUntil(23 * 60, 0 * 60 + 30), -90);
});

test('the time to plan for: until bedtime only when it is late, known and far enough off', () => {
  const bedtime = 23 * 60 + 45;
  assert.deepEqual(plan.budgetFor({ asked: 'auto', or: 90, bedtime, minute: 22 * 60 + 15 }), { choice: 'bed', minutes: 90, open: false, bedMinutes: 90 });
  assert.deepEqual(plan.budgetFor({ asked: 'bed', bedtime, minute: 22 * 60 + 15 }), { choice: 'bed', minutes: 90, open: false, bedMinutes: 90 });
  // by day, without a bedtime, or minutes before it: the length this device asked for instead
  assert.deepEqual(plan.budgetFor({ asked: 'auto', or: 90, bedtime, minute: 15 * 60 }), { choice: '90', minutes: 90, open: false, bedMinutes: null });
  assert.deepEqual(plan.budgetFor({ asked: 'auto', or: 20, bedtime: null, minute: 23 * 60 }), { choice: '20', minutes: 20, open: false, bedMinutes: null });
  assert.deepEqual(plan.budgetFor({ asked: 'bed', bedtime, minute: 23 * 60 + 35 }), { choice: '45', minutes: 45, open: false, bedMinutes: null });
  // a length picked by hand wins, and still says whether bedtime is on offer
  assert.deepEqual(plan.budgetFor({ asked: '20', bedtime, minute: 22 * 60 }), { choice: '20', minutes: 20, open: false, bedMinutes: 105 });
  assert.deepEqual(plan.budgetFor({ asked: '150' }), { choice: '150', minutes: 150, open: true, bedMinutes: null });
  assert.deepEqual(plan.budgetFor({ asked: '9999', or: 'x' }), { choice: '45', minutes: 45, open: false, bedMinutes: null });
});

test('what a device asks for: its last pick by day; late at night until bedtime, unless picked tonight', () => {
  const noon = at(20, '12:00'), late = at(20, '23:10'), small = at(21, '01:30');
  assert.deepEqual(plan.lengthToAsk(null, { now: noon, tz: TZ }), { asked: '45', or: 45 });
  assert.deepEqual(plan.lengthToAsk({ v: 90, at: noon - 5 * DAY }, { now: noon, tz: TZ }), { asked: '90', or: 90 });
  assert.deepEqual(plan.lengthToAsk({ v: 'bed', at: noon - DAY }, { now: noon, tz: TZ }), { asked: '45', or: 45 });
  assert.deepEqual(plan.lengthToAsk(null, { now: late, tz: TZ }), { asked: 'auto', or: 45 });
  assert.deepEqual(plan.lengthToAsk({ v: 90, at: noon }, { now: late, tz: TZ }), { asked: 'auto', or: 90 }); // picked this afternoon: bedtime still leads
  assert.deepEqual(plan.lengthToAsk({ v: 20, at: late }, { now: small, tz: TZ }), { asked: '20', or: 20 });   // picked tonight: kept past midnight
  assert.deepEqual(plan.lengthToAsk({ v: 'bed', at: late }, { now: small, tz: TZ }), { asked: 'bed', or: 45 });
  assert.deepEqual(plan.lengthToAsk({ v: 20, at: late - DAY }, { now: late, tz: TZ }), { asked: 'auto', or: 20 });
});

// ---------- pace ----------
test('pace: episodes over the days since the first of them, none from one episode or an old habit', () => {
  const now = at(30, '20:00');
  // 6 episodes on 3 evenings in the last 6 days, none today
  const stamps = [at(25, '21:00'), at(25, '21:45'), at(27, '21:00'), at(27, '22:00'), at(29, '21:00'), at(30, '00:30')];
  const pace = plan.paceOf(stamps, { now, tz: TZ });
  assert.deepEqual(pace, { episodes: 6, activeDays: 3, span: 6, perActiveDay: 2, perDay: 1, today: false });
  assert.equal(plan.finishInDays(6, pace), 5);
  assert.equal(plan.finishInDays(1, pace), 0);  // tonight's episode
  assert.equal(plan.finishInDays(0, pace), null);
  // watched today already: the count starts tomorrow
  const today = plan.paceOf([...stamps, at(30, '19:00')], { now, tz: TZ });
  assert.equal(today.today, true);
  assert.equal(plan.finishInDays(1, today), 1);
  assert.equal(plan.paceOf([at(29, '21:00')], { now, tz: TZ }), null);
  assert.equal(plan.paceOf([at(12, '21:00'), at(13, '21:00')], { now, tz: TZ }), null);   // 17 days quiet
  assert.equal(plan.paceOf([at(2, '21:00'), at(3, '21:00')], { now, tz: TZ }), null);     // outside three weeks
  assert.equal(plan.finishInDays(400, plan.paceOf([at(10, '21:00'), at(29, '21:00')], { now, tz: TZ })), null); // years away
  assert.equal(plan.finishInDays(5, null), null);
});

test('how the finish day is said, and which day it is on the viewer’s calendar', () => {
  assert.deepEqual([0, 1, 2, 6, 7, 70, 71, 300].map(plan.finishKind), ['today', 'tomorrow', 'weekday', 'weekday', 'date', 'date', 'month', 'month']);
  const day = (ms) => plan.nightKey(ms, TZ);
  // at 01:00 "in 2 days" counts from the evening that's still going
  assert.equal(day(plan.finishDay(2, at(21, '01:00'))) - day(at(21, '01:00')), 2);
  assert.equal(new Date(plan.finishDay(2, at(21, '01:00')) - TZ * MIN).getUTCDate(), new Date(at(22, '12:00') - TZ * MIN).getUTCDate());
});

// ---------- binge budget ----------
test('next one ends at: its running time from now, at the playback speed; said only late', () => {
  const now = at(20, '23:55');
  assert.equal(plan.nextEndsAt({ now, minutes: 52 }), at(21, '00:47'));
  assert.equal(plan.nextEndsAt({ now, minutes: 60, rate: 1.5 }), now + 40 * MIN);
  assert.equal(plan.nextEndsAt({ now, minutes: null }), null);
  assert.deepEqual([22, 23, 0, 4, 5, 12].map(plan.bingeHour), [false, true, true, true, false, false]);
});

// ---------- the server ----------
const IMG = 'https://image.tmdb.org/t/p/';
test('titleInfo, seasonInfo, onTab, tzOf', () => {
  const film = titleInfo('movie', { id: 603, title: 'The Matrix', release_date: '1999-03-31', runtime: 136, status: 'Released', poster_path: '/p.jpg', backdrop_path: '/b.jpg',
    vote_average: 8.23, genres: [{ id: 28 }], original_language: 'en' }, '2026-12-09');
  assert.deepEqual(film, { type: 'movie', id: 603, title: 'The Matrix', year: 1999, rating: 8.2, poster: `${IMG}w342/p.jpg`, backdrop: `${IMG}w780/b.jpg`,
    genres: [28], lang: 'en', runtime: 136, out: true });
  assert.equal(titleInfo('movie', { id: 1, title: 'Soon', release_date: '2027-05-01', runtime: 100, status: 'Released' }, '2026-12-09').out, false);
  assert.equal(titleInfo('movie', null, '2026-12-09'), null);
  const show = titleInfo('tv', { id: 1, name: 'Show', first_air_date: '2020-01-01', episode_run_time: [], last_episode_to_air: { season_number: 2, episode_number: 3, runtime: 47 },
    next_episode_to_air: { season_number: 2, episode_number: 4 }, seasons: [{ season_number: 0, episode_count: 4 }, { season_number: 2, episode_count: 8 }, { season_number: 1, episode_count: 10 }] }, '2026-12-09');
  assert.equal(show.runtime, 47);
  assert.deepEqual(show.seasons, [{ n: 1, count: 10 }, { n: 2, count: 8 }]);
  assert.deepEqual([show.last, show.next], [{ season: 2, episode: 3 }, { season: 2, episode: 4 }]);
  assert.deepEqual(seasonInfo({ episodes: [{ episode_number: 2, name: 'B', runtime: 40, air_date: '2020-01-08', still_path: '/s.jpg' }, { episode_number: 1 }] }),
    [{ n: 1, name: null, runtime: null, air: null, still: null }, { n: 2, name: 'B', runtime: 40, air: '2020-01-08', still: `${IMG}w300/s.jpg` }]);
  assert.equal(onTab({ type: 'tv', genres: [16], lang: 'ja' }, 'anime'), true);
  assert.equal(onTab({ type: 'tv', genres: [16], lang: 'en' }, 'anime'), false);
  assert.equal(onTab({ type: 'tv', genres: [18], lang: 'ko' }, 'drama'), true);
  assert.equal(onTab({ type: 'tv', genres: [16], lang: 'ja' }, 'drama'), false);
  assert.equal(onTab({ type: 'movie' }, 'tv'), false);
  assert.equal(onTab({ type: 'movie' }, 'all'), true);
  assert.equal(tzOf('-60', 0), -60);
  assert.equal(tzOf('', 120), 120);
  assert.equal(tzOf('9999', 120), 120);
  assert.equal(tzOf('1.5', 120), 120);
});

// A small world: one person (1), TMDB with a few titles, a library with some of them.
const NOW = at(20000, '20:00');
const TODAY = new Date(NOW).toISOString().slice(0, 10);
const dayBefore = (n) => new Date(NOW - n * DAY).toISOString().slice(0, 10);
function world({ library = [], list = [], seeds = [], similar = {}, hidden = {}, disliked = [], now = NOW } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE watch_log (user_id INTEGER, day TEXT, ref TEXT, title_key TEXT, title TEXT, season INTEGER, episode INTEGER, seconds REAL DEFAULT 0,
      finished INTEGER DEFAULT 0, last_at INTEGER, finished_at INTEGER);
    CREATE TABLE progress (user_id INTEGER, ref TEXT, position REAL, duration REAL, updated_at INTEGER);`);
  const calls = [];
  const eps = (n, runtime, { from = 1, unaired = 0 } = {}) => ({ episodes: Array.from({ length: n }, (_, i) => ({ episode_number: from + i, name: `Ep ${from + i}`, runtime,
    air_date: i >= n - unaired ? '2999-01-01' : dayBefore(400 - i), still_path: `/s${from + i}.jpg` })) });
  const tmdbData = {
    '/movie/10': { id: 10, title: 'Half Film', release_date: '2010-01-01', runtime: 120, status: 'Released', backdrop_path: '/hf.jpg' },
    '/movie/11': { id: 11, title: 'Short List Film', release_date: '2011-01-01', runtime: 85, status: 'Released' },
    '/movie/12': { id: 12, title: 'Long List Film', release_date: '2012-01-01', runtime: 170, status: 'Released' },
    '/movie/13': { id: 13, title: 'Not Out', release_date: '2999-01-01', runtime: 100, status: 'Post Production' },
    '/movie/14': { id: 14, title: 'Pick Film', release_date: '2014-01-01', runtime: 92, status: 'Released' },
    '/movie/15': { id: 15, title: 'Seen Pick', release_date: '2015-01-01', runtime: 90, status: 'Released' },
    '/movie/16': { id: 16, title: 'Anime Film', release_date: '2016-01-01', runtime: 95, status: 'Released', genres: [{ id: 16 }], original_language: 'ja' },
    '/tv/20': { id: 20, name: 'Sitcom', first_air_date: '2015-01-01', episode_run_time: [22], seasons: [{ season_number: 1, episode_count: 3 }, { season_number: 2, episode_count: 6 }],
      last_episode_to_air: { season_number: 2, episode_number: 4 }, next_episode_to_air: { season_number: 2, episode_number: 5 } },
    '/tv/20/season/1': eps(3, 22),
    '/tv/20/season/2': eps(6, 23, { unaired: 2 }),
    '/tv/21': { id: 21, name: 'New Show', first_air_date: '2020-01-01', episode_run_time: [50], seasons: [{ season_number: 1, episode_count: 8 }], last_episode_to_air: { season_number: 1, episode_number: 8 } },
    '/tv/21/season/1': eps(8, 50),
    '/tv/22': { id: 22, name: 'Long Anime', first_air_date: '2000-01-01', episode_run_time: [24], genres: [{ id: 16 }], original_language: 'ja',
      seasons: [{ season_number: 21, episode_count: 3 }, { season_number: 22, episode_count: 4 }], last_episode_to_air: { season_number: 22, episode_number: 1092 } },
    '/tv/22/season/21': eps(3, 24, { from: 1086 }),
    '/tv/22/season/22': eps(4, 24, { from: 1089 }),
  };
  const tp = createTimePlan({
    tmdb: async (endpoint) => { calls.push(endpoint); if (!tmdbData[endpoint]) throw new Error(`TMDB 404 ${endpoint}`); return tmdbData[endpoint]; },
    library: async () => library, watchlist: () => list, seeds: () => seeds, similar: async (type, id) => similar[`${type}:${id}`] || [],
    lastFinished: (userId) => {
      const out = {};
      for (const r of db.prepare(`SELECT title_key, season, episode, COALESCE(finished_at, last_at) AS at FROM watch_log WHERE user_id = ? AND finished = 1 AND episode IS NOT NULL ORDER BY at`).all(userId)) out[r.title_key] = { season: r.season, episode: r.episode, at: r.at };
      return out;
    },
    finishedEpisodes: (userId) => {
      const out = {};
      for (const r of db.prepare('SELECT DISTINCT title_key, season, episode FROM watch_log WHERE user_id = ? AND finished = 1 AND episode IS NOT NULL').all(userId)) (out[r.title_key] ||= []).push(`${r.season}:${r.episode}`);
      return out;
    },
    hiddenOf: () => hidden, disliked: () => new Set(disliked), db: () => db, now: () => now, deadline: 2000,
  });
  const log = (key, { ref = `m:${key}`, season = null, episode = null, seconds = 1200, finished = 0, when = NOW - DAY, user = 1 } = {}) =>
    db.prepare('INSERT INTO watch_log VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(user, new Date(when).toISOString().slice(0, 10), ref, key, key, season, episode, seconds, finished, when, finished ? when : null);
  const progress = (ref, position, duration, when = NOW - DAY, user = 1) => db.prepare('INSERT INTO progress VALUES (?, ?, ?, ?, ?)').run(user, ref, position, duration, when);
  return { tp, log, progress, calls, db };
}

test('fits: the rest of a film, next episodes that play at once, My list, then picks; the time each takes and why', async () => {
  const w = world({
    library: [{ titleKey: 'movie:10' }, { titleKey: 'tv:20', season: 1, episode: 3 }, { titleKey: 'tv:20', season: 2, episode: 1 }, { titleKey: 'movie:14' }],
    list: [{ type: 'movie', id: 11, saved: true, addedAt: 5 }, { type: 'movie', id: 12, saved: true, addedAt: 9 }, { type: 'movie', id: 13, saved: true, addedAt: 7 },
      { type: 'tv', id: 21, saved: true, follow: true, addedAt: 3 }],
    seeds: [{ type: 'movie', id: 10, weight: 1 }],
    similar: { 'movie:10': [{ type: 'movie', id: 15 }, { type: 'movie', id: 14 }, { type: 'movie', id: 11 }, { type: 'movie', id: 99 }] },
  });
  w.log('movie:10'); w.progress('m:movie:10', 100 * 60, 120 * 60, NOW - 2 * HOUR);     // 20 minutes left
  w.log('tv:20', { ref: 'm:s1e2', season: 1, episode: 2, finished: 1, when: NOW - 3 * HOUR });
  w.log('movie:15', { finished: 1 });                                                   // seen: no pick
  const got = await w.tp.fits(1, { min: '90', tz: TZ });
  assert.deepEqual(got.budget, { choice: '90', minutes: 90, open: false, bedMinutes: null });
  assert.deepEqual(got.items.map((x) => [x.kind, x.title, x.minutes, x.instant]), [
    ['finish', 'Half Film', 20, true],
    ['next', 'Sitcom', 45, true],           // S1E3 + S2E1 are here; S2E2 isn't, so the run stops at two
    ['list', 'Short List Film', 85, false], // the 170-minute one doesn't fit, the unreleased one never does
    ['list', 'New Show', 50, false],
    ['pick', 'Pick Film', 92, true],
  ]);
  const next = got.items[1];
  assert.deepEqual([next.season, next.episode, next.episodes, next.episodeName, next.still], [1, 3, 2, null, `${IMG}w300/s3.jpg`]);
  assert.deepEqual([got.items[0].percent, got.items[0].backdrop, got.items[3].season, got.items[3].episode], [83, `${IMG}w780/hf.jpg`, 1, 1]);
  assert.equal(got.total, 6); // the long film counts as something to offer with more time
  // 20 minutes: only the rest of the film (and one sitcom episode, rounded up)
  const short = await w.tp.fits(1, { min: '20', tz: TZ });
  assert.deepEqual(short.items.map((x) => [x.kind, x.minutes, x.episodes]), [['finish', 20, null], ['next', 22, 1]]);
  assert.equal(short.items[1].episodeName, 'Ep 3');
  // 2½ h+: the long film is in, and leads My list
  const open = await w.tp.fits(1, { min: '150', tz: TZ });
  assert.deepEqual(open.items.filter((x) => x.kind === 'list').map((x) => x.title), ['Long List Film', 'Short List Film', 'New Show']);
  // TMDB was asked once per title: the second and third time came from what's kept
  assert.equal(w.calls.filter((c) => c === '/movie/10').length, 1);
});

test('fits: one person’s own, hidden titles stay out, a show is the newer of half-watched and next', async () => {
  const w = world({ hidden: { 'movie:10': NOW }, library: [] });
  w.log('movie:10'); w.progress('m:movie:10', 600, 7200);
  w.log('movie:11', { user: 2 }); w.progress('m:movie:11', 600, 5100, NOW - DAY, 2);       // someone else's
  // Sitcom: finished S1E1 yesterday, then stopped halfway into S1E2 an hour ago
  w.log('tv:20', { ref: 'm:s1e1', season: 1, episode: 1, finished: 1, when: NOW - DAY });
  w.log('tv:20', { ref: 'm:s1e2', season: 1, episode: 2, when: NOW - HOUR }); w.progress('m:s1e2', 11 * 60, 22 * 60, NOW - HOUR);
  w.progress('m:unknown', 600, 6000);                                                        // never logged: no title
  const got = await w.tp.fits(1, { min: '45', tz: TZ });
  assert.deepEqual(got.items.map((x) => [x.kind, x.title, x.season, x.episode, x.minutes, x.instant]), [['finish', 'Sitcom', 1, 2, 11, false]]);
  assert.equal((await w.tp.fits(2, { min: '90', tz: TZ })).items[0].title, 'Short List Film');
  assert.deepEqual((await w.tp.fits(3, { min: '90', tz: TZ })), { budget: { choice: '90', minutes: 90, open: false, bedMinutes: null }, total: 0, items: [] });
});

test('fits: caught up = no card, an old show only when followed, tabs keep to their own', async () => {
  const w = world({ list: [{ type: 'tv', id: 22, saved: true, follow: true }] });
  w.log('tv:20', { ref: 'm:s2e4', season: 2, episode: 4, finished: 1 });                     // S2E5 hasn't aired
  w.log('tv:22', { ref: 'm:op', season: 21, episode: 1088, finished: 1, when: NOW - 200 * DAY }); // long ago, but followed
  w.log('tv:21', { ref: 'm:ns', season: 1, episode: 2, finished: 1, when: NOW - 200 * DAY });     // long ago, not followed
  const got = await w.tp.fits(1, { min: '45', tz: TZ });
  // the season ends at 1088 in TMDB's numbering: the next one is season 22's 1089
  assert.deepEqual(got.items.map((x) => [x.kind, x.title, x.season, x.episode, x.episodes, x.minutes]), [['next', 'Long Anime', 22, 1089, 2, 48]]);
  assert.equal((await w.tp.fits(1, { min: '45', tz: TZ, type: 'anime' })).items.length, 1);
  assert.equal((await w.tp.fits(1, { min: '45', tz: TZ, type: 'movie' })).items.length, 0);
  assert.equal((await w.tp.fits(1, { min: '45', tz: TZ, type: 'nonsense' })).items.length, 1);
});

test('fits: late at night the length is until this person’s usual bedtime', async () => {
  const late = at(20000, '22:30');
  const w = world({ now: late });
  for (const [n, clock] of [[1, '23:55'], [2, '23:40'], [3, '00:10'], [4, '23:50']]) w.log('movie:11', { ref: `m:n${n}`, when: at(20000 - n, clock) + (clock < '05:00' ? DAY : 0) });
  w.log('movie:10', { when: late - DAY }); w.progress('m:movie:10', 60 * 60, 120 * 60, late - DAY);
  const got = await w.tp.fits(1, { min: 'auto', or: '20', tz: TZ });
  assert.deepEqual(got.budget, { choice: 'bed', minutes: 83, open: false, bedMinutes: 83 }); // 23:53 is the middle night
  assert.deepEqual(got.items.map((x) => [x.kind, x.minutes]), [['finish', 60]]);
  // by day the same question gets the device's own length
  const day = world({ now: at(20000, '15:00') });
  assert.equal((await day.tp.fits(1, { min: 'auto', or: '20', tz: TZ })).budget.choice, '20');
});

test('time left: episodes ahead, their minutes, what is still coming and the day at your pace', async () => {
  const w = world();
  assert.deepEqual(await w.tp.timeLeft(1, 20, { tz: TZ }), { started: false });
  // Sitcom (3 + 6 episodes, S2E5 and E6 not out): S1E1 and S1E2 finished on two evenings, halfway into S1E3
  w.log('tv:20', { ref: 'm:s1e1', season: 1, episode: 1, finished: 1, when: NOW - 2 * DAY });
  w.log('tv:20', { ref: 'm:s1e2', season: 1, episode: 2, finished: 1, when: NOW - DAY });
  w.log('tv:20', { ref: 'm:s1e3', season: 1, episode: 3, when: NOW - DAY }); w.progress('m:s1e3', 11 * 60, 22 * 60);
  // left: S1E3 (11 of 22 min), S2E1–E4 (23 each) = 5 episodes, 103 min; 2 episodes over 3 days, none today → 5 left take 7 more days
  assert.deepEqual(await w.tp.timeLeft(1, 20, { tz: TZ }), { started: true, left: 5, minutes: 103, coming: 2, days: 7 });
  // an episode ticked off by hand is not ahead any more, and doesn't count as pace
  w.log('tv:20', { ref: 'manual', season: 2, episode: 1, finished: 1, seconds: 0, when: NOW - 3 * DAY });
  assert.deepEqual(await w.tp.timeLeft(1, 20, { tz: TZ }), { started: true, left: 4, minutes: 80, coming: 2, days: 5 });
  // someone else has nothing of it
  assert.deepEqual(await w.tp.timeLeft(2, 20, { tz: TZ }), { started: false });
});

test('time left: only half-watched the first episode, caught up, a place TMDB can’t tell, TMDB down', async () => {
  const w = world();
  w.log('tv:21', { ref: 'm:e1', season: 1, episode: 1, when: NOW - HOUR }); w.progress('m:e1', 20 * 60, 50 * 60, NOW - HOUR);
  assert.deepEqual(await w.tp.timeLeft(1, 21, { tz: TZ }), { started: true, left: 8, minutes: 380, coming: 0, days: null }); // no pace yet
  w.log('tv:20', { ref: 'm:s2e4', season: 2, episode: 4, finished: 1 });
  assert.deepEqual(await w.tp.timeLeft(1, 20, { tz: TZ }), { started: true, left: 0, minutes: 0, coming: 2, days: null });
  w.log('tv:22', { ref: 'm:abs', season: 1, episode: 1088, finished: 1 }); // a season TMDB doesn't have
  assert.deepEqual(await w.tp.timeLeft(1, 22, { tz: TZ }), { started: true, left: null, minutes: null, coming: 0, days: null });
  w.log('tv:404', { ref: 'm:gone', season: 1, episode: 1, finished: 1 });
  assert.deepEqual(await w.tp.timeLeft(1, 404, { tz: TZ }), { started: true, left: null, minutes: null, coming: 0, days: null });
});

// ---------- the web app's words (public/time-plan-ui.js) ----------
const { createTimePlanUi, fmtMinutes, whyOf, headingFor } = await import('../public/time-plan-ui.js');
// Just enough of an element for the module: children, text, hidden, a click.
function fakeH(tag, props = {}, ...kids) {
  const el = { tag, props: props || {}, kids: kids.flat(Infinity).filter((k) => k != null && k !== false), hidden: Boolean(props?.hidden),
    append(...more) { this.kids.push(...more); },
    get textContent() { return this.kids.map((k) => (typeof k === 'object' ? k.textContent : String(k))).join(''); },
    set textContent(v) { this.kids = v ? [String(v)] : []; },
    find(cls) { return [this, ...this.kids.filter((k) => typeof k === 'object').flatMap((k) => k.find(cls) || [])].filter((k) => k && String(k.props?.class || '').split(' ').includes(cls))[0] || null; } };
  return el;
}
const uiDeps = (more = {}) => ({ h: fakeH, icon: (name) => fakeH('svg', { class: `icon-${name}` }), api: async () => ({}), wideArt: (sources) => fakeH('div', { class: 'wide-art', sources }),
  episodeLabel: (f) => `S${f.season} E${f.episode}`, clock: (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }), locale: 'en-GB', ...more });

test('words: minutes, why a card is there, the question in the heading', () => {
  assert.deepEqual([38, 60, 120, 252].map(fmtMinutes), ['38 min', '1 h', '2 h', '4 h 12 min']);
  assert.deepEqual(['finish', 'next', 'list', 'pick'].map((kind) => whyOf({ kind, episodes: 1 })), ['Finish this', 'Next episode', 'From My list', 'For you']);
  assert.equal(whyOf({ kind: 'next', episodes: 3 }), 'Next 3 episodes');
  assert.deepEqual(['20', '45', '90', '150', 'bed', '?'].map(headingFor), ['Got 20 minutes?', 'Got 45 minutes?', 'Got an hour and a half?', 'Got a few hours?', 'Something before bed?', 'Got some time?']);
});

test('a card: what you are in plays when it is here, anything else opens its page; time and reason on it', () => {
  const did = [];
  const ui = createTimePlanUi(uiDeps({ play: (x) => did.push(['play', x.title]), open: (x) => did.push(['open', x.title]), fileFor: () => ({ still: '/mine.jpg', episodeName: 'From the library' }) }));
  const click = (li) => li.find('title-card').props.onclick({ currentTarget: {} });
  const next = ui.card({ kind: 'next', type: 'tv', id: 1, title: 'Sitcom', season: 1, episode: 3, episodes: 2, minutes: 44, instant: true, still: '/s3.jpg', backdrop: '/b.jpg' });
  assert.equal(next.find('fit-time').textContent, '44 min');
  assert.equal(next.kids[0].kids.at(-1).textContent, 'Next 2 episodes · S1 E3');
  assert.ok(next.find('instant-mark') && next.find('play-glyph'));
  assert.equal(next.find('continue-episode'), null); // two episodes: no single episode name
  assert.deepEqual(next.find('wide-art').props.sources.slice(0, 2), ['/s3.jpg', '/b.jpg']);
  click(next);
  const finish = ui.card({ kind: 'finish', type: 'tv', id: 1, title: 'Sitcom', season: 1, episode: 2, episodes: null, minutes: 11, percent: 50, instant: false, backdrop: '/b.jpg' });
  assert.equal(finish.find('continue-episode').textContent, 'From the library');
  assert.equal(finish.find('wide-art').props.sources[0], '/mine.jpg');
  assert.ok(finish.find('poster-progress') && !finish.find('play-glyph') && !finish.find('instant-mark'));
  click(finish); // the file is gone: its page gets it ready again
  const pick = ui.card({ kind: 'pick', type: 'movie', id: 2, title: 'Pick Film', minutes: 92, instant: true });
  assert.equal(pick.kids[0].kids.at(-1).textContent, 'For you');
  click(pick);   // new to you: the page first, even though it plays at once
  assert.deepEqual(did, [['play', 'Sitcom'], ['open', 'Sitcom'], ['open', 'Pick Film']]);
});

test('time to finish in words: what is left, what is coming, and the day on this device’s calendar', () => {
  const ui = createTimePlanUi(uiDeps());
  const wed = new Date(2026, 11, 9, 20, 0).getTime(); // Wednesday 9 December 2026, 20:00 here
  assert.deepEqual(ui.finishParts({ started: true, left: 6, minutes: 252, coming: 2, days: 4 }, wed),
    { left: '6 episodes left · 4 h 12 min · and 2 more coming', pace: 'At your pace you’ll finish around Sunday' });
  assert.deepEqual(ui.finishParts({ started: true, left: 1, minutes: null, coming: 1, days: null }, wed), { left: '1 episode left · and 1 more coming', pace: null });
  assert.equal(ui.finishParts({ started: false }, wed), null);
  assert.equal(ui.finishParts({ started: true, left: 0, coming: 2 }, wed), null);
  assert.equal(ui.finishParts({ started: true, left: null }, wed), null);
  assert.equal(ui.finishText(0, wed), 'At your pace you’ll finish tonight');
  assert.equal(ui.finishText(0, new Date(2026, 11, 9, 11, 0).getTime()), 'At your pace you’ll finish today');
  assert.equal(ui.finishText(1, wed), 'At your pace you’ll finish tomorrow');
  assert.equal(ui.finishText(12, wed), 'At your pace you’ll finish around 21 December');
  assert.equal(ui.finishText(100, wed), 'At your pace you’ll finish around March 2027');
  // 01:00 is still Wednesday's evening: "in 4 days" is Sunday, not Monday
  assert.equal(ui.finishText(4, new Date(2026, 11, 10, 1, 0).getTime()), 'At your pace you’ll finish around Sunday');
});

test('Up next: a quiet "ends at" line after 23:00 only, once the running time is known', async () => {
  const ui = createTimePlanUi(uiDeps());
  const box = fakeH('div');
  let redraws = 0;
  const opts = (hour, minute) => ({ now: new Date(2026, 11, 9, hour, minute).getTime(), rate: 1, runtime: async () => 52, redraw: () => { redraws++; } });
  assert.equal(ui.upNextNote(box, { id: 'e2' }, opts(21, 0)), '');
  assert.equal(box.kids.length, 0); // nothing added by day
  assert.equal(ui.upNextNote(box, { id: 'e2' }, opts(23, 55)), ''); // asked for the running time
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(redraws, 1);
  assert.equal(ui.upNextNote(box, { id: 'e2' }, opts(23, 55)), 'Next one ends at 00:47');
  assert.equal(box.kids.length, 1);
  assert.equal(box.kids[0].hidden, false);
  assert.equal(ui.upNextNote(box, { id: 'e2' }, { ...opts(23, 55), rate: 2 }), 'Next one ends at 00:21');
  assert.equal(ui.upNextNote(box, null, opts(23, 56)), '');
  assert.equal(box.kids[0].hidden, true);
  // an episode without a running time says nothing
  const quiet = createTimePlanUi(uiDeps());
  quiet.upNextNote(box, { id: 'e9' }, { ...opts(0, 30), runtime: async () => null });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(quiet.upNextNote(box, { id: 'e9' }, { ...opts(0, 30), runtime: async () => null }), '');
});

test('fits: a light account still gets short things that play on the server, from their first episode', async () => {
  const w = world({ library: [{ titleKey: 'tv:20', season: 1, episode: 1 }, { titleKey: 'tv:21', season: 1, episode: 2 }, { titleKey: 'movie:14' }] });
  const short = await w.tp.fits(1, { min: '20', tz: TZ });
  assert.deepEqual(short.items.map((x) => [x.kind, x.title, x.season, x.episode, x.minutes]), [['here', 'Sitcom', 1, 1, 22]]); // New Show's S1E1 isn't here
  const long = await w.tp.fits(1, { min: '90', tz: TZ });
  assert.deepEqual(long.items.map((x) => x.title).sort(), ['Pick Film', 'Sitcom']);
});

test('what’s on the server can be asked for on top of the limit, so a busy account still sees it', () => {
  const own = ['finish', 'next', 'list', 'pick'].flatMap((kind) => Array.from({ length: 6 }, (_, i) => ({ kind, key: `${kind}:${i}`, minutes: 40 })));
  const here = Array.from({ length: 10 }, (_, i) => ({ kind: 'here', key: `here:${i}`, minutes: 40, instant: true }));
  const count = (o) => plan.rankFits([...here, ...own], { minutes: 45, ...o }).filter((c) => c.kind === 'here').length;
  assert.equal(count({}), 0, 'the row itself: as before');
  assert.equal(count({ here: 8 }), 8);
  assert.equal(plan.rankFits([...here, ...own], { minutes: 45, here: 8 }).length, 16 + 8);
});

test('the row skips what Continue watching already shows, unless nothing else is left', () => {
  const items = [{ key: 'tv:87739' }, { key: 'movie:603' }, { key: 'tv:1399' }];
  assert.deepEqual(plan.withoutRepeats(items, new Set(['tv:87739', 'movie:603'])).map((i) => i.key), ['tv:1399']);
  assert.equal(plan.withoutRepeats(items, new Set(items.map((i) => i.key))).length, 3);
  assert.equal(plan.withoutRepeats(items, undefined).length, 3);
  assert.deepEqual(plan.withoutRepeats(null, new Set()), []);
});
