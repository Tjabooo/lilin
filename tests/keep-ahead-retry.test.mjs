import test from 'node:test';
import assert from 'node:assert/strict';
import { KeepAhead, RETRY, AIRING_MS, WATCHING_DAYS, AGAIN_MS } from '../src/keep-ahead.js';
import { episodesAfter } from '../src/season.js';

const DAY = 86400_000;
// A show with two seasons; aired and here are what the tests change. fetch gets what `finds` allows.
function rig({ counts = { 1: 10, 2: 8 }, aired = { 1: 10, 2: 8 }, dub = false, finds = () => true, count = 3 } = {}) {
  const s = { now: 1e12, counts, aired, dub, finds, here: new Set(), asked: [], disk: {}, hidden: -1 };
  s.make = () => new KeepAhead({ count, now: () => s.now, load: () => JSON.parse(JSON.stringify(s.disk)), save: (x) => { s.disk = JSON.parse(JSON.stringify(x)); },
    next: async (r) => ({ name: 'Show', episodes: episodesAfter({ season: r.season, episode: r.episode, episodeEnd: r.end, n: count, counts: s.counts }) }),
    dub: () => s.dub, hiddenAt: () => s.hidden,
    aired: async (r, n) => new Set(Array.from({ length: s.aired[n] || 0 }, (_, i) => i + 1)),
    have: async (r, n, o) => new Set([...s.here].filter((x) => x.startsWith(`${n}:`) && (!o.dub || x.endsWith('d'))).map((x) => parseInt(x.split(':')[1], 10))),
    fetch: async (r, n, eps, o) => {
      s.asked.push(`S${n}E${eps.join(',')}${o.dub ? ' dub' : ''}`);
      const ok = eps.filter((e) => s.finds(n, e, o)); ok.forEach((e) => s.here.add(`${n}:${e}${o.dub ? 'd' : ''}`));
      return { state: 'done', added: ok.map((episode) => ({ episode })), message: 'x' };
    } });
  s.k = s.make();
  s.watch = (season, episode) => s.k.note({ userId: 1, key: 'tv:5', season, episode });
  s.later = async (ms) => { s.now += ms; s.asked.length = 0; await s.k.sweep(); };
  return s;
}

test('the first episode (Get it ready, then watched) brings the next three', async () => {
  const s = rig(); s.here.add('1:1');
  await s.watch(1, 1);
  assert.deepEqual(s.asked, ['S1E2,3,4']);
});

test('the end of a season runs into the next one', async () => {
  const s = rig();
  await s.watch(1, 9);
  assert.deepEqual(s.asked, ['S1E10', 'S2E1,2']);
  s.asked.length = 0; await s.watch(1, 10);
  assert.deepEqual(s.asked, ['S2E3'], 'what is on its way is not asked for twice');
});

test('a search that finds nothing is tried again soon, also after a reload', async () => {
  const s = rig({ finds: () => false });
  await s.watch(1, 1);
  await s.later(RETRY[0] - 1); assert.deepEqual(s.asked, []);
  s.k = s.make(); s.finds = (n, e) => e !== 3;
  await s.later(1); assert.deepEqual(s.asked, ['S1E2,3,4']);
  s.finds = () => true;
  await s.later(RETRY[1]); assert.deepEqual(s.asked, ['S1E3'], 'only the one still missing');
  await s.later(DAY); assert.deepEqual(s.asked, []);
});

test('no dub of the next episodes: the usual copy comes instead of nothing', async () => {
  const s = rig({ dub: true, finds: (n, e, o) => !o.dub || e === 2 });
  await s.watch(1, 1);
  assert.deepEqual(s.asked, ['S1E2,3,4 dub', 'S1E3,4']);
  await s.later(DAY); assert.deepEqual(s.asked, []);
});

test('caught up on a weekly show, or on a season: the next episode comes once it airs', async () => {
  const s = rig({ counts: { 1: 10 }, aired: { 1: 5 } });
  await s.watch(1, 5);
  assert.deepEqual(s.asked, []);
  await s.later(6 * DAY); assert.deepEqual(s.asked, []);
  s.aired = { 1: 6 };
  await s.later(AIRING_MS); assert.deepEqual(s.asked, ['S1E6']);
  s.counts = { 1: 10 }; s.aired = { 1: 10 }; await s.watch(1, 10); s.asked.length = 0;
  s.counts = { 1: 10, 2: 8 }; s.aired = { 1: 10, 2: 1 };
  await s.later(AIRING_MS); assert.deepEqual(s.asked, ['S2E1'], 'a season that was not even listed');
});

test('what came and was taken away stays away until they watch on', async () => {
  const s = rig({ counts: { 1: 10 }, aired: { 1: 3 } });
  await s.watch(1, 1); s.here.clear();
  await s.later(AIRING_MS); assert.deepEqual(s.asked, []);
  await s.watch(1, 2); assert.deepEqual(s.asked, ['S1E3']);
});

test('playing on in the same episode asks once; someone who stopped watching, or removed it, is left alone', async () => {
  const s = rig({ counts: { 1: 10 }, aired: { 1: 5 } });
  await s.watch(1, 2); await s.watch(1, 2);
  assert.equal(s.asked.length, 1);
  s.now += AGAIN_MS; s.here.clear(); await s.watch(1, 2); assert.equal(s.asked.length, 2);
  await s.watch(1, 5); s.aired = { 1: 9 };
  s.hidden = s.now; await s.later(AIRING_MS); assert.deepEqual(s.asked, []); assert.equal(s.k.recs.size, 0);
  s.hidden = -1; s.aired = { 1: 9 }; s.here.clear(); s.aired = { 1: 5 }; await s.watch(1, 5); s.aired = { 1: 9 };
  await s.later((WATCHING_DAYS + 1) * DAY); assert.deepEqual(s.asked, []);
});

test('shows from before the list: only what airs from now on', async () => {
  const s = rig({ counts: { 1: 10 }, aired: { 1: 5 } });
  s.k.seed([{ userId: 1, key: 'tv:5', season: 1, episode: 3, at: s.now }]);
  await s.later(0); assert.deepEqual(s.asked, []);
  s.aired = { 1: 6 };
  await s.later(AIRING_MS); assert.deepEqual(s.asked, ['S1E6']);
});

test('a UHD screen upgrades only upcoming HD episodes and follows the viewer across a reload and season change', async () => {
  const s = rig();
  const play = { userId: 1, key: 'tv:5', season: 1, episode: 7 };
  const improved = [];
  const screen = { screen: 'uhd', budget: 5000000 };
  s.k.deps.have = async () => Object.assign(new Set([8, 9, 10]), {
    hd: new Set([7, 8, 9, 10]), uhd: new Set([9]), queued: new Set([10]),
  });
  s.k.deps.improve = async (rec, n, eps) => improved.push([n, eps]);
  await s.k.note({ ...play, screen: 'hd' });
  assert.deepEqual(improved, []);
  await s.k.note({ ...play, ...screen });
  await s.k.note({ ...play, ...screen });
  assert.deepEqual(improved, [[1, [8]]]);
  s.k = s.make();
  const requests = [];
  s.k.deps.fetch = async (r, n, eps) => { requests.push([r.screen, r.budget, n]); return { have: eps }; };
  await s.watch(1, 10);
  assert.deepEqual(requests, [['uhd', 5000000, 2]]);
  await s.k.note({ ...play, episode: 10, screen: 'hd', budget: 1000000 });
  assert.deepEqual(requests.at(-1), ['hd', 1000000, 2]);
});

test('an optional 4K lookup failing does not retry or delay missing episodes', async () => {
  const s = rig(), order = [];
  s.k.deps.have = async () => Object.assign(new Set([2]), { hd: new Set([2]) });
  s.k.deps.fetch = async (r, n, eps) => { order.push(eps); return { have: eps }; };
  s.k.deps.improve = async (r, n, eps) => { order.push(eps); throw Error('unavailable'); };
  const result = await s.k.note({ userId: 1, key: 'tv:5', season: 1, episode: 1, screen: 'uhd' });
  assert.deepEqual(order, [[3, 4], [2]]);
  assert.deepEqual(result.failed, []);
});
