import test from 'node:test';
import assert from 'node:assert/strict';
import { createAirDates } from '../src/air-dates.js';

const NOW = Date.parse('2026-12-23T22:30:00Z');
const ep = (n, air_date) => ({ season_number: 1, episode_number: n, air_date });
const maze = (list, asked = []) => async (url) => {
  asked.push(url);
  return { ok: true, status: 200, json: async () => (url.includes('/lookup/') ? { id: 7 } : list.map(([number, airdate]) => ({ season: 1, number, airdate }))) };
};
const make = (get, more = {}) => createAirDates({ externalIds: async () => ({ imdb_id: 'tt1' }), fetch: get, now: () => NOW, ...more });
const season = { episodes: [ep(9, '2026-12-17'), ep(10, '2026-12-24')] };

test('an episode that came out before TMDB’s date gets the real one', async () => {
  const fix = make(maze([[9, '2026-12-18'], [10, '2026-12-23']]));
  assert.equal((await fix('/tv/5/season/1', season)).episodes[1].air_date, '2026-12-23');
  assert.equal(season.episodes[1].air_date, '2026-12-24', 'TMDB’s own answer is left as it was');
  const show = await fix('/tv/5', { last_episode_to_air: ep(9, '2026-12-17'), next_episode_to_air: ep(10, '2026-12-24') });
  assert.equal(show.next_episode_to_air.air_date, '2026-12-23');
});

test('a later date, a big jump or another numbering changes nothing', async () => {
  for (const list of [[[9, '2026-12-17'], [10, '2026-12-25']], [[9, '2026-12-17'], [10, '2026-12-19']], [[9, '2026-12-10'], [10, '2026-12-23']], []]) {
    assert.equal((await make(maze(list))('/tv/5/season/1', season)).episodes[1].air_date, '2026-12-24');
  }
});

test('TVmaze is only asked when an episode is days away, once per show', async () => {
  const asked = [];
  const fix = make(maze([[10, '2026-12-23']], asked));
  await fix('/tv/5/season/1', { episodes: [ep(1, '2026-12-01'), ep(2, '2027-01-20'), ep(3, null)] });
  await fix('/movie/5', { title: 'x' });
  await fix('/search/tv', { results: [] });
  assert.equal(asked.length, 0);
  await Promise.all([fix('/tv/5/season/1', season), fix('/tv/5/season/1', season)]);
  assert.equal(asked.length, 2); // the lookup + the episodes
});

test('TVmaze down or slow: TMDB’s date stands', async () => {
  assert.equal((await make(async () => { throw new Error('down'); })('/tv/5/season/1', season)).episodes[1].air_date, '2026-12-24');
  assert.equal((await make(() => new Promise((r) => { setTimeout(r, 200); }), { wait: 5 })('/tv/5/season/1', season)).episodes[1].air_date, '2026-12-24');
});
