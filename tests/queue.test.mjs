// Tonight's queue and Shuffle: the queue's rules (public/queue-model.js), its storage per account (src/queue.js),
// Shuffle's weighting with a seeded random generator, and the rule that a shuffled episode never moves a show's
// place back (queue-model.js placeAfter in the app, social.js lastFinished on the server).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import * as social from '../src/social.js';
import * as queue from '../src/queue.js';
import { titleModel } from '../public/title-model.js';
import { QUEUE_MAX, queueOp, cleanQueueItem, playingKey, placeAfter, episodicShow, mulberry32, twoParter, shuffleWeight, pickShuffle, seasonEnds } from '../public/queue-model.js';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-queue-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  queue.initQueue();
  const make = (email, name) => accounts.updateMe(accounts.userFor({ headers: { 'cf-access-authenticated-user-email': email } }), { name });
  return { anna: make('anna@example.test', 'Anna'), ben: make('ben@example.test', 'Ben') };
}
const ep = (season, episode, more = {}) => ({ type: 'tv', id: 1399, title: 'Example Show', season, episode, ...more });
const film = (id, title = `Film ${id}`) => ({ type: 'movie', id, title, year: 1999, poster: 'https://image.tmdb.org/t/p/w342/abc.jpg' });
const keys = (list) => list.map((i) => i.key);

test('queue items: keys, and only plain facts are kept', () => {
  assert.equal(cleanQueueItem(ep(3, 7)).key, 'tv:1399:3:7');
  assert.equal(cleanQueueItem(film(603)).key, 'movie:603');
  assert.equal(cleanQueueItem({ type: 'file', mediaKey: 'films/home video', title: 'Home video' }).key, 'm:films/home video');
  const clean = cleanQueueItem({ ...ep(1, 2), title: '  Example\n Show ', episodeName: 'Pilot', still: 'https://image.tmdb.org/t/p/w300/still.jpg',
    backdrop: 'https://evil.example/x.jpg', poster: 'javascript:alert(1)', html: '<script>', addedAt: 5 }, 1000);
  assert.deepEqual(clean, { key: 'tv:1399:1:2', type: 'tv', id: 1399, season: 1, episode: 2, title: 'Example Show', addedAt: 5, still: 'https://image.tmdb.org/t/p/w300/still.jpg', episodeName: 'Pilot' });
  for (const bad of [null, 'x', {}, { type: 'tv', id: 1, title: 'No episode' }, { type: 'movie', title: 'No id' }, { type: 'movie', id: 5 }, { type: 'file', title: 'No file' },
    { type: 'tv', id: 1, season: 1, episode: 0, title: 'Episode zero' }, { type: 'other', id: 1, title: 'x' }]) assert.equal(cleanQueueItem(bad), null);
  assert.equal(playingKey({ titleKey: 'tv:1399', season: 3, episode: 7 }), 'tv:1399:3:7');
  assert.equal(playingKey({ titleKey: 'movie:603', season: null, episode: null }), 'movie:603');
  assert.equal(playingKey({ titleKey: undefined }, 'films/home video'), 'm:films/home video');
  assert.equal(playingKey({ titleKey: 'tv:1399', season: null, episode: null }), null);
  assert.equal(playingKey({}, null), null);
});

test('queue: Add to queue goes last, Play next goes first, nothing is in twice', () => {
  let q = [];
  q = queueOp(q, { op: 'add', item: film(1) });
  q = queueOp(q, { op: 'add', item: ep(1, 1) });
  q = queueOp(q, { op: 'add', item: film(2) });
  assert.deepEqual(keys(q), ['movie:1', 'tv:1399:1:1', 'movie:2']);
  const same = queueOp(q, { op: 'add', item: film(1) });
  assert.equal(same, q, 'adding one that is already in changes nothing');
  q = queueOp(q, { op: 'next', item: ep(1, 2) });
  assert.deepEqual(keys(q), ['tv:1399:1:2', 'movie:1', 'tv:1399:1:1', 'movie:2']);
  q = queueOp(q, { op: 'next', item: film(2) }); // already in: it moves to the front
  assert.deepEqual(keys(q), ['movie:2', 'tv:1399:1:2', 'movie:1', 'tv:1399:1:1']);
  assert.equal(q.length, 4);
  assert.throws(() => queueOp(q, { op: 'add', item: { type: 'movie', title: 'no id' } }), (e) => e.status === 400);
  assert.throws(() => queueOp(q, { op: 'dance' }), (e) => e.status === 400);
});

test('queue: reorder, remove, played, clear', () => {
  let q = [film(1), film(2), film(3), film(4)].reduce((list, item) => queueOp(list, { op: 'add', item }), []);
  q = queueOp(q, { op: 'order', keys: ['movie:3', 'movie:1', 'movie:99', 'movie:3'] }); // unknown and repeated keys are ignored
  assert.deepEqual(keys(q), ['movie:3', 'movie:1', 'movie:2', 'movie:4'], 'named ones first, the rest keep their order');
  q = queueOp(q, { op: 'order', keys: ['movie:4', 'movie:2', 'movie:1', 'movie:3'] });
  assert.deepEqual(keys(q), ['movie:4', 'movie:2', 'movie:1', 'movie:3']);
  q = queueOp(q, { op: 'remove', key: 'movie:2' });
  q = queueOp(q, { op: 'played', key: 'movie:4' });
  q = queueOp(q, { op: 'remove', key: 'movie:nope' });
  assert.deepEqual(keys(q), ['movie:1', 'movie:3']);
  assert.deepEqual(queueOp(q, { op: 'clear' }), []);
});

test('queue: holds 50, then takes nothing new (moving one that is in still works)', () => {
  let q = [];
  for (let i = 1; i <= QUEUE_MAX; i++) q = queueOp(q, { op: 'add', item: film(i) });
  assert.equal(q.length, 50);
  assert.throws(() => queueOp(q, { op: 'add', item: film(51) }), (e) => e.status === 409 && /full/.test(e.message));
  assert.throws(() => queueOp(q, { op: 'next', item: film(51) }), (e) => e.status === 409);
  const moved = queueOp(q, { op: 'next', item: film(50) });
  assert.equal(moved.length, 50);
  assert.equal(moved[0].key, 'movie:50');
  assert.equal(queueOp(queueOp(q, { op: 'remove', key: 'movie:1' }), { op: 'add', item: film(51) }).length, 50);
});

test('the server keeps one queue per account, and a finished video leaves it', () => {
  const { anna, ben } = setup();
  assert.deepEqual(queue.queueOf(anna.id), []);
  queue.updateQueue(anna.id, { op: 'add', item: film(603, 'The Matrix') });
  queue.updateQueue(anna.id, { op: 'add', item: ep(3, 7) });
  queue.updateQueue(anna.id, { op: 'next', item: ep(3, 8) });
  queue.updateQueue(ben.id, { op: 'add', item: film(550) });
  assert.deepEqual(keys(queue.queueOf(anna.id)), ['tv:1399:3:8', 'movie:603', 'tv:1399:3:7']);
  assert.deepEqual(keys(queue.queueOf(ben.id)), ['movie:550'], 'Ben only has his own');
  assert.deepEqual(keys(queue.updateQueue(anna.id, { op: 'order', keys: ['movie:603'] })), ['movie:603', 'tv:1399:3:8', 'tv:1399:3:7']);
  assert.throws(() => queue.updateQueue(anna.id, { op: 'add', item: { type: 'tv', title: 'x' } }), (e) => e.status === 400);

  assert.equal(queue.dropPlayed(anna.id, { titleKey: 'tv:1399', season: 3, episode: 7 }), true);
  assert.equal(queue.dropPlayed(anna.id, { titleKey: 'tv:1399', season: 3, episode: 7 }), false, 'already gone');
  assert.equal(queue.dropPlayed(ben.id, { titleKey: 'movie:603' }), false, 'someone else finishing it changes nothing for Anna');
  assert.equal(queue.dropPlayed(anna.id, { titleKey: 'movie:603', season: null, episode: null }), true);
  assert.deepEqual(keys(queue.queueOf(anna.id)), ['tv:1399:3:8']);
  queue.updateQueue(anna.id, { op: 'clear' });
  assert.deepEqual(queue.queueOf(anna.id), []);
});

// ---------- Shuffle ----------
const DAY = 24 * 3600 * 1000;
const NOW = Date.UTC(2026, 11, 9);
// Two seasons of ten: S1E10 and S2E10 are finales, S1E5/S1E6 a two-parter.
const POOL = [1, 2].flatMap((s) => Array.from({ length: 10 }, (_, i) => ({ season: s, episode: i + 1,
  name: s === 1 && (i === 4 || i === 5) ? `The Heist (Part ${i - 3})` : `Episode ${i + 1}` })));
const tally = (ctx, seed, n = 20000) => {
  const rng = mulberry32(seed), counts = new Map();
  for (let i = 0; i < n; i++) { const e = pickShuffle(POOL, ctx, rng); const tag = `${e.season}:${e.episode}`; counts.set(tag, (counts.get(tag) || 0) + 1); }
  return (tag) => counts.get(tag) || 0;
};

test('shuffle: a seed replays the same picks', () => {
  const ctx = { ...seasonEnds(POOL), now: NOW };
  const run = (seed) => { const rng = mulberry32(seed); return Array.from({ length: 12 }, () => { const e = pickShuffle(POOL, ctx, rng); return `${e.season}:${e.episode}`; }); };
  assert.deepEqual(run(42), run(42));
  assert.notDeepEqual(run(42), run(43));
  assert.equal(pickShuffle([], ctx, mulberry32(1)), null);
});

test('shuffle weights: unseen over seen, long ago over lately, finales and two-parters rarely', () => {
  const ends = seasonEnds(POOL);
  assert.deepEqual(ends, { lastOf: { 1: 10, 2: 10 }, finalSeason: 2 });
  const ctx = { ...ends, now: NOW, last: { '1:1': NOW - 2 * DAY, '1:2': NOW - 20 * DAY, '1:3': NOW - 200 * DAY, '1:4': NOW - 800 * DAY }, seen: ['1:7'] };
  const w = (s, e) => shuffleWeight(POOL.find((x) => x.season === s && x.episode === e), ctx);
  assert.ok(w(1, 1) < w(1, 2) && w(1, 2) < w(1, 3) && w(1, 3) < w(1, 4), 'the longer ago, the likelier');
  assert.ok(w(1, 8) > w(1, 7), 'never watched beats watched at some point');
  assert.ok(w(1, 10) < w(1, 8) / 3, 'a season finale is rare');
  assert.ok(w(2, 10) < w(1, 10), 'the last episode of all is rarest');
  assert.ok(w(1, 5) < w(1, 8) / 3 && w(1, 6) < w(1, 8) / 3, 'halves of a two-parter are rare');

  const count = tally(ctx, 7);
  assert.ok(count('1:1') < count('1:8') / 15, `watched two days ago: ${count('1:1')} vs ${count('1:8')}`);
  assert.ok(count('1:2') < count('1:3') && count('1:3') < count('1:8'));
  assert.ok(count('1:10') < count('1:9') / 2.5 && count('2:10') < count('2:9') / 5, 'finales');
  assert.ok(count('1:5') + count('1:6') < count('1:8'), 'the two-parter');
  // The ordinary unseen episodes come out about evenly.
  const plain = ['1:8', '1:9', '2:1', '2:2', '2:3', '2:4', '2:5', '2:6', '2:7', '2:8', '2:9'].map(count);
  assert.ok(Math.max(...plain) / Math.min(...plain) < 1.25, `even: ${plain}`);
});

test('shuffle: never the one playing or one already played this sitting, until the round is done', () => {
  const ctx = { ...seasonEnds(POOL), now: NOW };
  const rng = mulberry32(99), played = new Set();
  let playing = null;
  for (let i = 0; i < POOL.length; i++) {
    const e = pickShuffle(POOL, { ...ctx, skip: played, playing }, rng);
    const tag = `${e.season}:${e.episode}`;
    assert.ok(!played.has(tag), `${tag} twice in one round`);
    played.add(tag); playing = tag;
  }
  assert.equal(played.size, POOL.length, 'every episode once');
  const again = pickShuffle(POOL, { ...ctx, skip: played, playing }, rng); // the round starts over, but not with the same one
  assert.notEqual(`${again.season}:${again.episode}`, playing);
  const one = [{ season: 1, episode: 1 }];
  assert.deepEqual(pickShuffle(one, { skip: new Set(['1:1']), playing: '1:1' }, rng), one[0], 'a pool of one can only give that one');
});

test('shuffle: two-parters by name or by file, season ends from TMDB when known', () => {
  for (const name of ['The Heist (Part 1)', 'Goodbye, Pt. II', 'Finale Part Two', 'The Job (2)', 'Two Cathedrals 1/2']) assert.ok(twoParter(name), name);
  for (const name of ['Pilot', 'The One with the Party', 'Apartment 23', 'Department', '', null]) assert.ok(!twoParter(name), String(name));
  assert.ok(shuffleWeight({ season: 1, episode: 3, episodeEnd: 4 }, {}) < shuffleWeight({ season: 1, episode: 3 }, {}), 'a double-episode file');
  // You have half of season 1: its finale is still episode 22, so episode 11 isn't treated as one.
  const half = Array.from({ length: 11 }, (_, i) => ({ season: 1, episode: i + 1 }));
  assert.deepEqual(seasonEnds(half, [{ number: 1, first: 1, episodes: 22 }, { number: 0, episodes: 3 }]).lastOf, { 1: 22 });
  assert.deepEqual(seasonEnds(half).lastOf, { 1: 11 });
  // Absolute numbering: season 22 runs from 1089.
  assert.deepEqual(seasonEnds([], [{ number: 22, first: 1089, total: 30 }]), { lastOf: { 22: 1118 }, finalSeason: 22 });
});

test('which shows get the Shuffle button', () => {
  const yes = (x, why) => assert.equal(episodicShow(x), true, why), no = (x, why) => assert.equal(episodicShow(x), false, why);
  yes({ genreIds: [35], showType: 'Scripted', episodes: 236, seasons: 10 }, 'a sitcom');
  yes({ genreIds: [16, 35], showType: 'Scripted', episodes: 700, seasons: 34 }, 'a cartoon comedy');
  yes({ genreIds: [16, 10762, 10751], episodes: 150, seasons: 3 }, 'a kids’ cartoon');
  yes({ genreIds: [35, 18], episodes: 182, seasons: 9 }, 'a comedy-drama with sitcom-length seasons');
  yes({ genreIds: [18, 9648], showType: 'Scripted', episodes: 177, seasons: 8 }, 'a case-of-the-week procedural');
  yes({ genreIds: [35, 10767], showType: 'Talk Show', episodes: 400, seasons: 9 }, 'a talk show');
  yes({ genreIds: [35] }, 'a comedy TMDB gives no counts for');
  no({ genreIds: [35], showType: 'Miniseries', episodes: 14, seasons: 1 }, 'a miniseries');
  no({ genreIds: [35, 18], episodes: 34, seasons: 3 }, 'a short-season comedy-drama is one story');
  no({ genreIds: [18, 80], episodes: 62, seasons: 5 }, 'a crime serial');
  no({ genreIds: [16, 35, 10759], anime: true, episodes: 1100, seasons: 22 }, 'anime, comedy tag or not');
  no({ genreIds: [16, 10759, 10765], episodes: 61, seasons: 3 }, 'an animated serial');
  no({ genreIds: [35], episodes: 6, seasons: 1 }, 'too short to need it');
  no({ genreIds: [99], showType: 'Documentary', episodes: 40, seasons: 4 }, 'a documentary');
  no({ genreIds: [10764, 35], showType: 'Reality', episodes: 200, seasons: 12 }, 'reality seasons are a competition in order');
  no({}, 'nothing known');
});

test('title pages: Shuffle beside Play for episodic shows, in ⋯ for the rest; films queue from ⋯', () => {
  const member = { canGet: false, tmdb: true, search: true, owner: false, admin: false };
  const tv = (more) => titleModel({ type: 'tv', mine: 4, preparing: false, play: 'next', onServer: 0, transfers: 0, ...member, ...more });
  assert.ok(tv({ shuffle: true }).secondary.includes('shuffle'));
  assert.ok(!tv({ shuffle: true }).more.includes('shuffleMore'), 'not twice');
  assert.ok(!tv({ shuffle: false }).secondary.includes('shuffle'));
  assert.ok(tv({ shuffle: false }).more.includes('shuffleMore'), 'every show has it in ⋯');
  assert.ok(tv({ mine: 0, onServer: 3, shuffle: true }).secondary.includes('shuffle'), 'someone else’s copies count');
  const nothing = tv({ mine: 0, play: null, shuffle: true });
  assert.ok(!nothing.secondary.includes('shuffle') && !nothing.more.includes('shuffleMore'), 'nothing here and no way to get it: no Shuffle');
  const film = (more) => titleModel({ type: 'movie', mine: 1, preparing: false, play: 'play', onServer: 0, transfers: 0, ...member, ...more });
  for (const id of ['queueNext', 'queueAdd']) {
    assert.ok(film({}).more.includes(id), id);
    assert.ok(film({ mine: 0, onServer: 1 }).more.includes(id), `${id}: a copy on the server`);
    assert.ok(film({ mine: 0, canGet: true }).more.includes(id), `${id}: Play can fetch it`);
    assert.ok(!film({ mine: 0 }).more.includes(id), `${id}: not here, can’t be fetched`);
    assert.ok(!film({ mine: 0, canGet: true, unreleased: true }).more.includes(id), `${id}: not out yet`);
    assert.ok(!tv({}).more.includes(id), `${id}: shows queue by episode`);
  }
});

// ---------- the show's place ----------
test('a shuffled episode never moves the show’s place back (the app’s copy of the rule)', () => {
  const place = { season: 5, episode: 3, at: 100 };
  assert.deepEqual(placeAfter(place, { season: 3, episode: 7 }, { shuffled: true, at: 200 }), place, 'behind: the place stays');
  assert.deepEqual(placeAfter(place, { season: 5, episode: 3 }, { shuffled: true, at: 200 }), { season: 5, episode: 3, at: 200 }, 'the same episode: only the time');
  assert.deepEqual(placeAfter(place, { season: 6, episode: 1 }, { shuffled: true, at: 200 }), { season: 6, episode: 1, at: 200 }, 'ahead: it moves on');
  assert.deepEqual(placeAfter(null, { season: 3, episode: 7 }, { shuffled: true, at: 200 }), { season: 3, episode: 7, at: 200 }, 'no place yet');
  assert.deepEqual(placeAfter(place, { season: 3, episode: 7 }, { at: 200 }), { season: 3, episode: 7, at: 200 }, 'a normal rewatch still moves it back');
  assert.deepEqual(placeAfter(place, { season: null, episode: null }, { at: 200 }), place);
});

test('the server: shuffled finishes count as watched, the place stays the furthest in order', () => {
  const { anna } = setup();
  const about = (season, episode) => ({ title: 'Example Show', titleKey: 'tv:1399', season, episode });
  const ref = (season, episode) => `m:example show/s${season}e${episode}`;
  const t0 = Date.UTC(2026, 10, 1, 12);
  const watch = (season, episode, at, more = {}) => social.logWatch(anna.id, { ref: ref(season, episode), about: about(season, episode), watched: 25, finished: true, now: at, ...more });
  watch(5, 3, t0); // watched in order up to S5E3
  assert.deepEqual(social.lastFinished(anna.id)['tv:1399'], { season: 5, episode: 3, at: t0 });

  watch(3, 7, t0 + DAY, { shuffled: true });
  watch(1, 2, t0 + DAY + 1000, { shuffled: true });
  assert.deepEqual(social.lastFinished(anna.id)['tv:1399'], { season: 5, episode: 3, at: t0 }, 'shuffled episodes behind the place leave it alone');
  assert.deepEqual(social.finishedEpisodes(anna.id)['tv:1399'].sort(), ['1:2', '3:7', '5:3'], 'and still count as watched');
  assert.equal(queue.lastWatched(anna.id, 'tv:1399')['3:7'], t0 + DAY, 'Shuffle remembers when');

  watch(6, 1, t0 + 2 * DAY, { shuffled: true });
  assert.deepEqual(social.lastFinished(anna.id)['tv:1399'], { season: 6, episode: 1, at: t0 + 2 * DAY }, 'a shuffled episode further on moves it forward');

  watch(2, 4, t0 + 3 * DAY); // a normal rewatch: back, as before
  assert.deepEqual(social.lastFinished(anna.id)['tv:1399'], { season: 2, episode: 4, at: t0 + 3 * DAY });

  // The same episode shuffled, then watched normally the same day: the row is a normal finish.
  watch(1, 9, t0 + 4 * DAY, { shuffled: true });
  assert.equal(social.lastFinished(anna.id)['tv:1399'].episode, 4);
  watch(1, 9, t0 + 4 * DAY + 3600 * 1000);
  assert.deepEqual(social.lastFinished(anna.id)['tv:1399'], { season: 1, episode: 9, at: t0 + 4 * DAY + 3600 * 1000 });
  // And a shuffle landing on one finished normally earlier that day doesn't undo that.
  watch(1, 9, t0 + 4 * DAY + 7200 * 1000, { shuffled: true });
  assert.equal(social.lastFinished(anna.id)['tv:1399'].episode, 9);
  assert.deepEqual(queue.lastWatched(anna.id, 'movie:603'), {});
});

test('the server: a shuffled episode left partway is marked, a normal play of it clears the mark', () => {
  const { anna } = setup();
  accounts.saveProgress(anna.id, 'm:example show/s3e7', 600, 1300, { loose: true });
  accounts.saveProgress(anna.id, 'm:example show/s5e4', 300, 1300);
  const p = accounts.progressOf(anna.id);
  assert.equal(p['m:example show/s3e7'].loose, true);
  assert.equal('loose' in p['m:example show/s5e4'], false);
  accounts.saveProgress(anna.id, 'm:example show/s3e7', 700, 1300);
  assert.equal('loose' in accounts.progressOf(anna.id)['m:example show/s3e7'], false);
});
