import test from 'node:test';
import assert from 'node:assert/strict';
import { animeSections, ANIME_ROWS } from '../public/anime-home.js';

const items = (n) => Array.from({ length: n }, (_, i) => ({ id: i, type: 'tv', title: `t${i}` }));
const rows = [
  { key: 'anime-season', title: 'New this season', items: items(8) },
  { key: 'anime-popular-tv', title: 'Popular anime', items: items(8) },
  { key: 'anime-airing', title: 'New episodes this week', items: items(8) },
  { key: 'anime-upcoming', title: 'Upcoming next season', items: items(8) },
  { key: 'anime-shounen', title: 'Shōnen', items: items(8) },
  { key: 'anime-seinen', title: 'Seinen', items: items(8) },
  { key: 'anime-romance', title: 'Romance', items: items(3) },
  { key: 'anime-popular-movie', title: 'Anime films', items: items(8) },
  { key: 'anime-top-tv', title: 'Top rated series', items: items(8) },
  { key: 'anime-top-movie', title: 'Top rated films', items: items(8) },
];

test('anime home: fixed sections in AniList order, categories become genres', () => {
  const s = animeSections(rows);
  assert.deepEqual(s.main.map((r) => r.key), ANIME_ROWS.map(([k]) => k));
  assert.equal(s.main[0].title, 'Airing this week');
  assert.deepEqual(s.genres.map((g) => g.key), ['anime-shounen', 'anime-seinen', 'anime-romance']);
  assert.deepEqual(s.liked, []);
});

test('anime home: genres you watch lead and get rows (two at most, enough titles)', () => {
  const s = animeSections(rows, [{ key: 'anime-romance', score: 9 }, { key: 'anime-seinen', score: 4 }, { key: 'anime-shounen', score: 0 }]);
  assert.deepEqual(s.genres.map((g) => [g.key, g.mine]), [['anime-romance', true], ['anime-seinen', true], ['anime-shounen', false]]);
  assert.deepEqual(s.liked.map((r) => r.key), ['anime-seinen']); // Romance has only 3 titles
});

test('anime home: empty sections drop out', () => {
  const s = animeSections(rows.filter((r) => r.key !== 'anime-airing'));
  assert.equal(s.main[0].key, 'anime-season');
});

test('anime home: Upcoming next season follows the season calendar', async () => {
  const { nextAnimeSeason } = await import('../src/anime-season.js');
  assert.deepEqual(nextAnimeSeason(new Date('2026-12-10T12:00:00Z')), { 'first_air_date.gte': '2027-01-01', 'first_air_date.lte': '2027-03-31' });
  assert.deepEqual(nextAnimeSeason(new Date('2026-02-01T12:00:00Z')), { 'first_air_date.gte': '2026-04-01', 'first_air_date.lte': '2026-06-30' });
  assert.deepEqual(nextAnimeSeason(new Date('2026-08-31T12:00:00Z')), { 'first_air_date.gte': '2026-10-01', 'first_air_date.lte': '2026-12-31' });
});
