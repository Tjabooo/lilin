// Discover → Anime / Asian drama from your own history (src/tab-taste.js): which tab a title belongs to, the
// tab's For you seeds and its categories ranked by what you watch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tabOf, tabSeeds, categoryOf, rankMoods } from '../src/tab-taste.js';

test('tabOf: anime, Asian drama or neither', () => {
  assert.equal(tabOf({ genres: [{ id: 16 }, { id: 10759 }], original_language: 'ja' }), 'anime');
  assert.equal(tabOf({ genre_ids: [16], original_language: 'en', origin_country: ['JP'] }), 'anime');
  assert.equal(tabOf({ genres: [{ id: 16 }], original_language: 'en', origin_country: ['US'] }), null); // Arcane
  assert.equal(tabOf({ genres: [{ id: 18 }], original_language: 'ko' }), 'drama');
  assert.equal(tabOf({ genres: [{ id: 10764 }], original_language: 'ko' }), null); // reality
  assert.equal(tabOf({ genres: [{ id: 18 }], original_language: 'en' }), null);
  assert.equal(tabOf(null), null);
});

test('tabSeeds keeps the tab and rescales the weights', () => {
  const seeds = [{ type: 'tv', id: 1, weight: 1 }, { type: 'tv', id: 2, weight: 0.5 }, { type: 'tv', id: 3, weight: 0.25 }];
  const details = [{ genres: [{ id: 18 }], original_language: 'en' }, { genres: [{ id: 16 }], original_language: 'ja' }, null];
  assert.deepEqual(tabSeeds(seeds, details, 'anime'), [{ type: 'tv', id: 2, weight: 1 }]);
  assert.deepEqual(tabSeeds(seeds, details, 'drama'), []);
});

test('categoryOf reads keywords; genres only off Anime', () => {
  assert.deepEqual(categoryOf('anime-psychological', 'Psychological', { with_genres: '16', with_keywords: '272553|12565' }, 'anime'),
    { key: 'anime-psychological', title: 'Psychological', keywords: [272553, 12565], genres: [] });
  assert.deepEqual(categoryOf('drama-crime', 'Crime', { with_genres: '80|9648' }, 'drama').genres, [80, 9648]);
});

test('rankMoods: what you watch leads, ties keep the tab order', () => {
  const cats = [categoryOf('a', 'A', { with_keywords: '1' }), categoryOf('b', 'B', { with_keywords: '2' }), categoryOf('c', 'C', { with_keywords: '3' })];
  const seeds = [{ title: 'Frieren', weight: 1, keywords: [3], genres: [] }, { title: 'Re:Zero', weight: 0.4, keywords: [2, 3], genres: [] }];
  const out = rankMoods(cats, seeds);
  assert.deepEqual(out.map((m) => m.key), ['c', 'b', 'a']);
  assert.equal(out[0].score, 1.4);
  assert.equal(out[0].because, 'Frieren');
  assert.equal(out[2].because, null);
  assert.deepEqual(rankMoods(cats, []).map((m) => m.key), ['a', 'b', 'c']);
});
