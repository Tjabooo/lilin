import test from 'node:test';
import assert from 'node:assert/strict';
import { rankForYou, createTvForYou } from '../src/tv-for-you.js';

const film = (id, extra = {}) => ({ type: 'movie', id, title: `Film ${id}`, genres: [], ...extra });
const range = (a, n) => Array.from({ length: n }, (_, i) => film(a + i));

test('For you: what several seeds recommend comes first; Because rows never repeat it', () => {
  const groups = [
    { seed: { title: 'Dune' }, weight: 1, items: [film(1), film(2), ...range(100, 14)] },
    { seed: { title: 'Alien' }, weight: 0.8, items: [film(2), film(3), ...range(200, 14)] },
  ];
  const { forYou, because } = rankForYou(groups);
  assert.equal(forYou[0].id, 2);
  assert.equal(forYou.length, 20);
  const shown = new Set(forYou.map((t) => t.id));
  for (const row of because) for (const t of row.items) assert.ok(!shown.has(t.id));
});

test('For you: too little to go on is no row at all', () => {
  assert.deepEqual(rankForYou([{ seed: { title: 'Dune' }, items: range(1, 3) }]), { forYou: [], because: [] });
  assert.deepEqual(rankForYou([]), { forYou: [], because: [] });
});

test('For you: leaves out what they have and watch, keeps to the tab, and follows their taste', async () => {
  const list = [film(1), film(2), film(3, { genres: [27] }), { type: 'tv', id: 9, title: 'Show', genres: [] }, ...range(10, 30)];
  const forYou = createTvForYou({
    seeds: () => [{ type: 'movie', id: 2, title: 'Seed', weight: 1 }],
    similar: async () => ({ title: 'Seed', similar: list }),
    genres: async () => [{ name: 'Horror', movie: 27, tv: null }],
    popular: async () => [],
  });
  const out = await forYou({ id: 1, settings: { taste: { love: [], nope: [27], titles: [] } } }, { type: 'movie', owned: new Set(['movie:1']) });
  const ids = out.forYou.map((t) => t.id);
  assert.ok(![1, 2, 3, 9].some((id) => ids.includes(id)), ids.join());
  assert.equal(out.because[0].title, 'Seed');
});

test('For you: one title page that can’t be had doesn’t take the rows with it', async () => {
  const forYou = createTvForYou({
    seeds: () => [{ type: 'movie', id: 1, title: 'A' }, { type: 'movie', id: 2, title: 'B' }],
    similar: async (type, id) => { if (id === 1) throw new Error('TMDB is down'); return { title: 'B', similar: range(10, 8) }; },
    genres: async () => [], popular: async () => [],
  });
  assert.equal((await forYou({ id: 1, settings: {} })).forYou.length, 8);
});

test('For you on the Anime tab: anime only, from the anime you watch', async () => {
  const anime = (id) => film(id, { type: 'tv', lang: 'ja', genres: [16] });
  const asked = [];
  const forYou = createTvForYou({
    seeds: async (id, type) => { asked.push(type); return [{ type: 'tv', id: 1, title: 'Frieren' }]; },
    similar: async () => ({ title: 'Frieren', similar: [film(50), film(51, { genres: [16], lang: 'en' }), ...Array.from({ length: 12 }, (_, i) => anime(100 + i))] }),
    genres: async () => [], popular: async () => [],
  });
  const out = await forYou({ id: 1, settings: {} }, { type: 'anime' });
  assert.deepEqual(asked, ['anime']);
  assert.equal(out.forYou.length, 12);
  assert.ok(out.forYou.every((t) => t.lang === 'ja'));
});
