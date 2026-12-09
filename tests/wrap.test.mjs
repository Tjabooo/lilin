import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import * as social from '../src/social.js';
import * as reviews from '../src/reviews.js';
import * as friends from '../src/friends.js';
import * as profiles from '../src/profiles.js';
import * as letterboxd from '../src/letterboxd.js';
import * as lists from '../src/lists.js';
import * as hidden from '../src/profile-hidden.js';
import * as wrap from '../src/wrap.js';

// ---------- the pure parts ----------
const season = (n, count, air = '2020-01-01') => ({ season_number: n, episode_count: count, air_date: air });
const show = (over = {}) => ({ name: 'Signal', status: 'Ended', seasons: [season(0, 2), season(1, 10), season(2, 8)],
  last_episode_to_air: { season_number: 2, episode_number: 8, air_date: '2021-03-01' }, next_episode_to_air: null, ...over });

test('finaleOf: the last episode of the newest season, once that season is out in full', () => {
  assert.deepEqual(wrap.finaleOf(show(), '2026-12-09'), { season: 2, episode: 8, count: 8, ended: true });
  assert.equal(wrap.finaleOf(null), null);
  assert.equal(wrap.finaleOf({ seasons: [] }), null, 'nothing has aired');
  // A returning show between seasons: finished for now, not ended.
  assert.deepEqual(wrap.finaleOf(show({ status: 'Returning Series' }), '2026-12-09'), { season: 2, episode: 8, count: 8, ended: false });
  // Next season announced: season 2 still stands.
  const nextSeason = show({ status: 'Returning Series', next_episode_to_air: { season_number: 3, episode_number: 1, air_date: '2027-01-10' } });
  assert.deepEqual(wrap.finaleOf(nextSeason, '2026-12-09'), { season: 2, episode: 8, count: 8, ended: false });
  // Mid-season (weekly): no card every week.
  const weekly = show({ status: 'Returning Series', last_episode_to_air: { season_number: 2, episode_number: 5 }, next_episode_to_air: { season_number: 2, episode_number: 6, air_date: '2026-12-14' } });
  assert.equal(wrap.finaleOf(weekly, '2026-12-09'), null);
  // TMDB lists eight episodes but only five have aired, and says nothing about the next one.
  assert.equal(wrap.finaleOf(show({ last_episode_to_air: { season_number: 2, episode_number: 5 } }), '2026-12-09'), null);
  // The answer is a day old: the "next" episode aired today and is the season's last.
  const stale = show({ status: 'Returning Series', last_episode_to_air: { season_number: 2, episode_number: 7 }, next_episode_to_air: { season_number: 2, episode_number: 8, air_date: '2026-12-09' } });
  assert.deepEqual(wrap.finaleOf(stale, '2026-12-09'), { season: 2, episode: 8, count: 8, ended: false });
  assert.equal(wrap.finaleOf(stale, '2026-12-08'), null, 'not before it airs');
  // Episodes numbered on across seasons (season 2 = 11 to 18): trusted when nothing more is coming.
  assert.deepEqual(wrap.finaleOf(show({ last_episode_to_air: { season_number: 2, episode_number: 18 } }), '2026-12-09'), { season: 2, episode: 18, count: 8, ended: true });
  // A special aired last: the newest regular season that has started stands.
  assert.deepEqual(wrap.finaleOf(show({ last_episode_to_air: { season_number: 0, episode_number: 2 } }), '2026-12-09'), { season: 2, episode: 8, count: 8, ended: true });
});

test('isFinished: the finale and at least half of its season', () => {
  const finale = { season: 2, episode: 8, count: 8 };
  assert.equal(wrap.isFinished(finale, new Set(['2:8'])), false, 'the finale alone');
  assert.equal(wrap.isFinished(finale, new Set(['2:5', '2:6', '2:7', '2:8'])), true);
  assert.equal(wrap.isFinished(finale, new Set(['1:1', '1:2', '1:3', '1:4', '2:7', '2:8'])), false, 'other seasons don’t count');
  assert.equal(wrap.isFinished(finale, new Set(['2:1', '2:2', '2:3', '2:4', '2:5', '2:6', '2:7'])), false, 'not the finale yet');
  assert.equal(wrap.isFinished(null, new Set(['2:8'])), false);
});

// One day's row for an episode. min: minutes played that day.
const row = (day, s, e, min, { finished = true, ref = `l:show-s${s}e${e}`, at = null } = {}) => {
  const ms = Date.parse(`${day}T20:00:00`) + e * 60000;
  return { day, ref, season: s, episode: e, seconds: min * 60, finished: finished ? 1 : 0, first_at: ms, last_at: ms, finished_at: finished ? at ?? ms : null };
};
const ROWS = [
  row('2026-11-03', 1, 1, 42), row('2026-11-03', 1, 2, 44), row('2026-11-04', 1, 3, 20, { finished: false }), row('2026-11-05', 1, 3, 23),
  row('2026-11-20', 1, 4, 45), row('2026-11-20', 1, 5, 45), row('2026-11-20', 1, 6, 44), row('2026-11-20', 1, 7, 46), row('2026-11-21', 1, 8, 50),
  row('2026-11-25', 1, 2, 44), row('2026-11-28', 1, 2, 43), // a favourite, twice more
  row('2026-11-26', 1, 9, 0, { ref: 'x:tv:9:1:9' }),       // ticked off by hand
  row('2026-11-27', 1, 8, 1),                               // opened at the end to look around
];

test('time spent counts everything played, rewatches too, and only the days something played', () => {
  const t = wrap.timeSpent(ROWS);
  assert.equal(t.seconds, (42 + 44 + 20 + 23 + 45 + 45 + 44 + 46 + 50 + 44 + 43 + 1) * 60);
  assert.equal(t.days, 8, 'the ticked-off day isn’t a day of watching');
  assert.deepEqual(wrap.timeSpent([]), { seconds: 0, days: 0 });
});

test('finishedSet counts an episode like the diary: finished after real play, or ticked off', () => {
  const seen = wrap.finishedSet(ROWS);
  assert.deepEqual([...seen].sort(), ['1:1', '1:2', '1:3', '1:4', '1:5', '1:6', '1:7', '1:8', '1:9']);
  // Opened near the end and "finished" with a minute played: not watched.
  assert.equal(wrap.finishedSet([row('2026-11-01', 1, 1, 1)]).size, 0);
  // Half one day, the rest the next: the two days add up.
  assert.equal(wrap.finishedSet([row('2026-11-01', 1, 1, 4, { finished: false }), row('2026-11-02', 1, 1, 3)]).has('1:1'), true);
});

test('date span: from the first day of real play to the day the finale was first finished', () => {
  assert.deepEqual(wrap.dateSpan(ROWS, { season: 1, episode: 8 }), { first: '2026-11-03', last: '2026-11-21', days: 19 });
  assert.deepEqual(wrap.dateSpan(ROWS), { first: '2026-11-03', last: '2026-11-28', days: 26 }, 'no finale: the last day of anything');
  assert.equal(wrap.dateSpan([]), null);
  // Only ticked off: the day they were ticked is all there is.
  assert.deepEqual(wrap.dateSpan([row('2026-11-26', 1, 9, 0, { ref: 'x:tv:9:1:9' })], { season: 1, episode: 9 }), { first: '2026-11-26', last: '2026-11-26', days: 1 });
});

test('binge peak: the day with the most episodes, and none without two in a day', () => {
  assert.deepEqual(wrap.bingePeak(ROWS), { day: '2026-11-20', episodes: 4, seconds: (45 + 45 + 44 + 46) * 60 });
  assert.equal(wrap.bingePeak([row('2026-11-01', 1, 1, 40), row('2026-11-02', 1, 2, 40)]), null);
  // Ticked-off episodes are no binge, and a tie goes to the day with more time.
  assert.equal(wrap.bingePeak([1, 2, 3, 4].map((e) => row('2026-11-01', 1, e, 0, { ref: `x:tv:9:1:${e}` }))), null);
  const tie = [row('2026-11-01', 1, 1, 20), row('2026-11-01', 1, 2, 20), row('2026-11-02', 1, 3, 40), row('2026-11-02', 1, 4, 40)];
  assert.equal(wrap.bingePeak(tie).day, '2026-11-02');
});

test('most rewatched and the top episode', () => {
  assert.deepEqual(wrap.mostRewatched(ROWS), { season: 1, episode: 2, times: 3, seconds: (44 + 44 + 43) * 60 });
  assert.equal(wrap.mostRewatched(ROWS.slice(0, 4)), null, 'nothing watched twice');
  const grid = { seasons: [{ number: 1, episodes: [{ n: 1, name: 'Pilot', rating: 8.1, votes: 90 }, { n: 2, name: 'Carrier', rating: 7.4, votes: 60 },
    { n: 8, name: 'Lock', rating: 9.3, votes: 120 }, { n: 10, name: 'Unseen', rating: 9.9, votes: 500 }, { n: 3, name: 'Quiet', rating: null }] }] };
  const seen = wrap.finishedSet(ROWS);
  // Yours first: the one you went back to, with its name and score from the grid.
  assert.deepEqual(wrap.topEpisode({ rewatched: wrap.mostRewatched(ROWS), grid, seen }), { kind: 'rewatched', season: 1, episode: 2, times: 3, name: 'Carrier', rating: 7.4 });
  // Nothing rewatched: the best-rated episode you actually saw (not episode 10).
  assert.deepEqual(wrap.topEpisode({ grid, seen }), { kind: 'rated', season: 1, episode: 8, name: 'Lock', rating: 9.3, src: 'tmdb' });
  assert.equal(wrap.topEpisode({ grid: null, seen }), null);
  assert.equal(wrap.topEpisode({ rewatched: { season: 4, episode: 1, times: 2 }, grid: null }).name, null, 'no grid: still yours');
});

test('showStats puts it together', () => {
  const s = wrap.showStats(ROWS, { season: 1, episode: 8 });
  assert.equal(s.episodes, 9);
  assert.equal(s.seasons, 1);
  assert.equal(s.days, 8);
  assert.equal(s.span.days, 19);
  assert.equal(s.binge.episodes, 4);
  assert.equal(s.rewatched.episode, 2);
});

test('matchLine: your stars next to the closest friend’s', () => {
  const f = (name, stars) => ({ id: name.length, name, stars });
  assert.deepEqual(wrap.matchLine(4.5, [f('Ebi', 4.5), f('Bo', 2)]), { id: 3, name: 'Ebi', kind: 'same', stars: 4.5 });
  assert.equal(wrap.matchLine(4.5, [f('Ebi', 4)]).kind, 'close');
  assert.equal(wrap.matchLine(4.5, [f('Ebi', 2)]).kind, 'split');
  assert.equal(wrap.matchLine(4.5, [f('Ebi', 3.5)]), null, 'a star apart says nothing');
  assert.equal(wrap.matchLine(null, [f('Ebi', 4)]), null);
  assert.equal(wrap.matchLine(4, [f('Ebi', null)]), null);
});

// ---------- stamps, cards and privacy, on a real database ----------
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-wrap-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  reviews.initReviews();
  friends.initFriends();
  profiles.initProfiles();
  letterboxd.initLetterboxd();
  lists.initLists();
  wrap.initWraps();
  const make = (email, name) => accounts.updateMe(accounts.userFor({ headers: { 'cf-access-authenticated-user-email': email } }), { name });
  return { anna: make('anna@example.test', 'Anna'), ben: make('ben@example.test', 'Ben'), cleo: make('cleo@example.test', 'Cleo') };
}
const db = () => accounts.database();
const KEY = 'tv:9';
const T0 = Date.parse('2026-11-01T20:00:00');
// Watches an episode for 40 minutes on day n (0 = 1 Nov) and finishes it. logWatch credits at most 3 minutes a save,
// so the time is written straight into the log, the way many saves would have.
function watch(user, s, e, dayN, { key = KEY, min = 40 } = {}) {
  const now = T0 + dayN * 86400000 + e * 60000;
  social.logWatch(user.id, { ref: `l:${key}-s${s}e${e}`, about: { titleKey: key, title: 'Signal', season: s, episode: e }, watched: 1, finished: true, now });
  db().prepare('UPDATE watch_log SET seconds = ? WHERE user_id = ? AND ref = ? AND day = ?').run(min * 60, user.id, `l:${key}-s${s}e${e}`, social.localDay(now));
}
const star = (userId, key, stars) => db().prepare(`INSERT INTO reviews (user_id, title_key, stars, text, title, created_at, updated_at)
  VALUES (?, ?, ?, '', ?, ?, ?) ON CONFLICT(user_id, title_key) DO UPDATE SET stars = excluded.stars`).run(userId, key, stars, key, T0, T0);
const befriend = (a, b) => { friends.request(a, b.id); friends.accept(b, a.id); };
const DETAILS = { name: 'Signal', status: 'Ended', seasons: [season(1, 4)], last_episode_to_air: { season_number: 1, episode_number: 4 }, next_episode_to_air: null };
const card = (id, title) => ({ id, type: 'tv', title, year: 2020, poster: null, backdrop: null });
const deps = (details = DETAILS) => ({
  show: async () => details,
  page: async (id) => ({ card: card(id, 'Signal'), logo: null, backdrop: null, similar: [card(1, 'Seen already'), card(2, 'Turned down'), card(3, 'Three'), card(4, 'Four'), card(5, 'Five'), card(6, 'Six')] }),
  grid: async () => ({ seasons: [{ number: 1, episodes: [{ n: 1, name: 'Pilot', rating: 8 }, { n: 3, name: 'Peak', rating: 9.5 }, { n: 4, name: 'Lock', rating: 9 }] }] }),
  still: async (id, s, e) => `still-${s}-${e}`,
});
const withCards = async (list) => list.map((x) => ({ ...x, card: card(Number(x.key.slice(3)), x.title) }));

test('a finale stamps the show, the card comes up once, and a later season makes it new again', async () => {
  const { anna } = setup();
  for (const e of [1, 2, 3]) watch(anna, 1, e, 0);
  assert.deepEqual(await wrap.card(anna, KEY, deps()), { key: KEY, finished: false }, 'three of four');
  assert.equal(await wrap.noteFinish(anna.id, { titleKey: KEY, season: 1, episode: 3 }, deps()), null);
  watch(anna, 1, 4, 2);
  const stamp = await wrap.noteFinish(anna.id, { titleKey: KEY, season: 1, episode: 4 }, deps());
  assert.equal(stamp.season, 1);
  assert.equal(stamp.seen_at, null);
  // The player asks right after an episode: only the finale is the moment.
  assert.deepEqual(await wrap.card(anna, KEY, deps(), { just: { season: 1, episode: 2 } }), { key: KEY, finished: true, fresh: false });
  const c = await wrap.card(anna, KEY, deps(), { just: { season: 1, episode: 4 } });
  assert.equal(c.fresh, true);
  assert.equal(c.title, 'Signal');
  assert.equal(c.ended, true);
  assert.equal(c.stats.seconds, 4 * 40 * 60);
  assert.equal(c.stats.episodes, 4);
  assert.deepEqual(c.stats.span, { first: '2026-11-01', last: '2026-11-03', days: 3 });
  assert.deepEqual(c.stats.binge, { day: '2026-11-01', episodes: 3, seconds: 3 * 40 * 60 });
  assert.deepEqual(c.top, { kind: 'rated', season: 1, episode: 3, name: 'Peak', rating: 9.5, src: 'tmdb', still: 'still-1-3' });
  assert.deepEqual(wrap.unseen(anna.id, { now: T0 + 3 * 86400000 }), { key: KEY, title: 'Signal', season: 1, ended: true, finishedAt: stamp.finished_at });
  wrap.markSeen(anna.id, KEY);
  assert.equal(wrap.unseen(anna.id, { now: T0 + 3 * 86400000 }), null);
  assert.equal((await wrap.card(anna, KEY, deps(), { just: { season: 1, episode: 4 } })).fresh, false, 'the finale again: no second card');
  assert.equal((await wrap.card(anna, KEY, deps())).seen, true, 'still there when asked for');
  // Season 2 comes out and she finishes it: a new card.
  const two = { ...DETAILS, seasons: [season(1, 4), season(2, 2)], last_episode_to_air: { season_number: 2, episode_number: 2 } };
  assert.equal((await wrap.card(anna, KEY, deps(two))).season, 1, 'season 2 not watched yet: the season 1 stamp stays');
  watch(anna, 2, 1, 30); watch(anna, 2, 2, 30);
  const again = await wrap.card(anna, KEY, deps(two), { just: { season: 2, episode: 2 } });
  assert.equal(again.fresh, true);
  assert.equal(again.season, 2);
  assert.equal(again.stats.seasons, 2);
  // Unticking the finale takes the stamp with it.
  social.markEpisode(anna.id, { key: KEY, season: 2, episode: 2, seen: false });
  assert.deepEqual(await wrap.card(anna, KEY, deps({ ...two, status: 'Returning Series', next_episode_to_air: { season_number: 2, episode_number: 3, air_date: '2099-01-01' } })), { key: KEY, finished: false });
  await assert.rejects(() => wrap.card(anna, 'movie:5', deps()), /Which show/);
});

test('up next leaves out what you watched or turned down, and TMDB failing still gives a card', async () => {
  const { anna } = setup();
  for (const e of [1, 2, 3, 4]) watch(anna, 1, e, 0);
  watch(anna, 1, 1, 0, { key: 'tv:1' });
  social.rate(anna.id, 'tv:2', -1, 'Turned down');
  const c = await wrap.card(anna, KEY, deps());
  assert.deepEqual(c.next.map((t) => t.id), [3, 4, 5]);
  assert.equal(c.mine.canRate, true);
  // Pictures and the grid fail: the numbers are still there.
  const broken = { show: deps().show, page: async () => { throw new Error('TMDB'); }, grid: async () => { throw new Error('TMDB'); }, still: async () => null };
  const bare = await wrap.card(anna, KEY, broken);
  assert.equal(bare.finished, true);
  assert.equal(bare.title, 'Signal');
  assert.equal(bare.top, null);
  assert.deepEqual(bare.next, []);
  // TMDB not answering at all leaves the stamp as it is.
  assert.equal((await wrap.card(anna, KEY, { ...broken, show: async () => { throw new Error('down'); } })).finished, true);
});

test('friends on the card: only friends who share it on their profile', async () => {
  const { anna, ben, cleo } = setup();
  for (const u of [anna, ben, cleo]) { for (const e of [1, 2, 3, 4]) watch(u, 1, e, 0); await wrap.check(u.id, KEY, deps()); }
  star(anna.id, KEY, 4.5); star(ben.id, KEY, 4); star(cleo.id, KEY, 5);
  assert.deepEqual((await wrap.card(anna, KEY, deps())).friends, [], 'not friends yet');
  befriend(anna, ben);
  let c = await wrap.card(anna, KEY, deps());
  assert.deepEqual(c.friends.map((f) => [f.name, f.stars]), [['Ben', 4]]);
  assert.deepEqual(c.match, { id: ben.id, name: 'Ben', kind: 'close', stars: 4 });
  assert.equal(c.mine.stars, 4.5);
  // Ben hides the show from his profile: gone from Anna's card.
  hidden.setHidden(ben.id, KEY, true);
  c = await wrap.card(anna, KEY, deps());
  assert.deepEqual(c.friends, []);
  assert.equal(c.match, null);
  hidden.setHidden(ben.id, KEY, false);
  // A private profile, or the Finished shelf switched off: not shown either.
  await profiles.save(ben, { visibility: 'private' });
  assert.deepEqual((await wrap.card(anna, KEY, deps())).friends, []);
  await profiles.save(ben, { visibility: 'friends', sections: profiles.SECTIONS.map((id) => ({ id, on: id !== 'finished' })) });
  assert.deepEqual((await wrap.card(anna, KEY, deps())).friends, []);
  await profiles.save(ben, { sections: profiles.SECTIONS });
  assert.equal((await wrap.card(anna, KEY, deps())).friends.length, 1);
  // Restricted: Anna gets her card without friends and can't rate; Ben restricted disappears from hers.
  db().prepare('UPDATE users SET restricted = 1 WHERE id = ?').run(ben.id);
  assert.deepEqual((await wrap.card(anna, KEY, deps())).friends, []);
  const benCard = await wrap.card(accounts.userById(ben.id), KEY, deps());
  assert.deepEqual(benCard.friends, []);
  assert.equal(benCard.mine.canRate, false);
  // A friend who only finished an earlier season isn't "finished it too".
  db().prepare('UPDATE users SET restricted = 0 WHERE id = ?').run(ben.id);
  db().prepare('UPDATE wraps SET season = 2 WHERE user_id = ?').run(anna.id);
  assert.deepEqual(wrap.friendsWhoFinished(anna, KEY, 2), []);
});

test('the Finished shelf follows the profile: locked pages have none, hidden titles stay out, cards open for visitors', async () => {
  const { anna, ben, cleo } = setup();
  for (const e of [1, 2, 3, 4]) { watch(ben, 1, e, 0); watch(ben, 1, e, 5, { key: 'tv:12' }); }
  await wrap.check(ben.id, KEY, deps());
  await wrap.check(ben.id, 'tv:12', deps());
  star(ben.id, KEY, 3.5);
  const mine = await wrap.forProfile(ben, ben, profiles.view(ben, ben), { withCards });
  assert.deepEqual(mine.items.map((i) => i.key), ['tv:12', KEY], 'newest finish first');
  assert.equal(mine.items[1].stars, 3.5);
  assert.equal(mine.total, 2);
  // Friends-only by default: Anna (no friend) gets the locked page, so no shelf and no card.
  assert.equal(await wrap.forProfile(anna, ben, profiles.view(anna, ben), { withCards }), null);
  await assert.rejects(() => wrap.cardFor(anna, ben, KEY, profiles.view(anna, ben), deps()), /Not found/);
  befriend(anna, ben);
  hidden.setHidden(ben.id, 'tv:12', true);
  const seen = await wrap.forProfile(anna, ben, profiles.view(anna, ben), { withCards });
  assert.deepEqual(seen.items.map((i) => i.key), [KEY], 'the hidden one stays out for visitors');
  assert.equal((await wrap.forProfile(ben, ben, profiles.view(ben, ben), { withCards })).total, 2, 'he still sees both');
  await assert.rejects(() => wrap.cardFor(anna, ben, 'tv:12', profiles.view(anna, ben), deps()), /Not found/);
  const theirs = await wrap.cardFor(anna, ben, KEY, profiles.view(anna, ben), deps());
  assert.equal(theirs.person.name, 'Ben');
  assert.equal(theirs.theirs.stars, 3.5);
  assert.equal(theirs.stats.episodes, 4);
  assert.equal(theirs.friends, undefined, 'nothing about his friends');
  assert.equal(theirs.next, undefined);
  // Section off: gone for visitors, still there for him.
  await profiles.save(ben, { sections: profiles.SECTIONS.map((id) => ({ id, on: id !== 'finished' })) });
  assert.equal(await wrap.forProfile(anna, ben, profiles.view(anna, ben), { withCards }), null);
  assert.ok(await wrap.forProfile(ben, ben, profiles.view(ben, ben), { withCards }));
  // Cleo never finished anything.
  assert.deepEqual((await wrap.forProfile(cleo, cleo, profiles.view(cleo, cleo), { withCards })).items, []);
});

test('backfill stamps old finishes once, as already seen', async () => {
  const { anna, ben } = setup();
  for (const e of [1, 2, 3, 4]) watch(anna, 1, e, 0);
  for (const e of [1, 2]) watch(ben, 1, e, 0);
  watch(anna, 1, 1, 0, { key: 'tv:77' });
  const asked = [];
  const lookup = { show: async (id) => { asked.push(id); if (id === 77) throw new Error('gone'); return DETAILS; } };
  const first = await wrap.backfill(lookup, { pause: 0 });
  assert.deepEqual(first, { shows: 2, stamped: 1, failed: 1, done: false }, 'half the lookups failed: it tries again next start');
  assert.equal(wrap.unseen(anna.id, { now: T0 + 86400000 }), null, 'old finishes never pop up');
  assert.equal((await wrap.forProfile(anna, anna, profiles.view(anna, anna), { withCards })).total, 1);
  assert.equal((await wrap.forProfile(ben, ben, profiles.view(ben, ben), { withCards })).total, 0);
  const second = await wrap.backfill({ show: async () => DETAILS }, { pause: 0 });
  assert.equal(second.done, true);
  assert.equal(second.stamped, 0, 'nothing stamped twice');
  assert.equal(await wrap.backfill({ show: async () => { throw new Error('must not be asked'); } }, { pause: 0 }), null, 'only once per database');
});

test('the shelf comes a page at a time, newest finish first', async () => {
  const { ben } = setup();
  for (let n = 1; n <= wrap.SHELF_PAGE + 1; n++) {
    for (const e of [1, 2, 3, 4]) watch(ben, 1, e, n, { key: `tv:${100 + n}` });
    await wrap.check(ben.id, `tv:${100 + n}`, deps());
  }
  const view = profiles.view(ben, ben);
  const first = await wrap.forProfile(ben, ben, view, { withCards });
  assert.equal(first.items.length, wrap.SHELF_PAGE);
  assert.equal(first.total, wrap.SHELF_PAGE + 1);
  assert.equal(first.more, true);
  assert.equal(first.items[0].key, `tv:${100 + wrap.SHELF_PAGE + 1}`);
  const rest = await wrap.forProfile(ben, ben, view, { withCards, offset: wrap.SHELF_PAGE });
  assert.deepEqual(rest.items.map((i) => i.key), ['tv:101']);
  assert.equal(rest.more, false);
});
