import test from 'node:test';
import assert from 'node:assert/strict';
import { cycleGenre, genreState, toggleFave, tasteLevel, tasteSets, rankWithTaste, tasteSeeds, rotate, MAX_FAVES, hasTaste } from '../public/taste.js';

const empty = () => ({ love: [], nope: [], titles: [] });
const action = { name: 'Action', movie: 28, tv: 10759 };
const kids = { name: 'Kids', movie: null, tv: 10762 };

test('a genre chip cycles love → skip → clear', () => {
  let t = cycleGenre(empty(), action);
  assert.equal(genreState(t, action), 'love');
  t = cycleGenre(t, action);
  assert.equal(genreState(t, action), 'nope');
  assert.deepEqual(t.love, []);
  t = cycleGenre(t, action);
  assert.equal(genreState(t, action), '');
  assert.equal(hasTaste(t), false);
  assert.equal(genreState(cycleGenre(empty(), kids), kids), 'love', 'TV-only genres use their TV id');
});

test('favourites toggle and stop at the cap', () => {
  let t = empty();
  for (let i = 1; i <= MAX_FAVES + 3; i++) t = toggleFave(t, { type: 'movie', id: i, title: `F${i}` });
  assert.equal(t.titles.length, MAX_FAVES);
  t = toggleFave(t, { type: 'movie', id: 1 });
  assert.equal(t.titles.length, MAX_FAVES - 1);
  assert.ok(tasteLevel(t) > tasteLevel(empty()));
  assert.equal(tasteLevel(empty()), 0);
});

test('For you ranking: skipped genres drop, loved genres rise, favourites themselves go', () => {
  const taste = { love: [28], nope: [27], titles: [{ type: 'movie', id: 9, title: 'Fave' }] };
  const sets = tasteSets(taste, [action, { name: 'Horror', movie: 27, tv: null }]);
  assert.ok(sets.love.has(10759), 'loved Action matches TV Action & Adventure');
  const hits = [
    { t: { type: 'movie', id: 1, genres: [18] }, n: 1 },
    { t: { type: 'tv', id: 2, genres: [10759] }, n: 1 },
    { t: { type: 'movie', id: 3, genres: [27, 28] }, n: 3 },
    { t: { type: 'movie', id: 9, genres: [28] }, n: 2 },
  ];
  const out = rankWithTaste(hits, taste, sets);
  assert.deepEqual(out.map((x) => x.t.id), [1, 2]);
  assert.equal(out[1].n, 1.5);
});

test('favourite seeds rotate by day and stay few', () => {
  const taste = { love: [], nope: [], titles: [1, 2, 3, 4, 5].map((id) => ({ type: 'tv', id, title: `S${id}` })) };
  assert.deepEqual(tasteSeeds(taste, 3, 0).map((x) => x.id), [1, 2, 3]);
  assert.deepEqual(tasteSeeds(taste, 3, 4).map((x) => x.id), [5, 1, 2]);
  assert.ok(tasteSeeds(taste, 3, 1).every((x) => x.fave));
  assert.deepEqual(rotate([1, 2], 3, 7), [1, 2]);
});
