// Keep ahead: the episodes after the one being watched, in TMDB's numbering (season.js episodesAfter).
import test from 'node:test';
import assert from 'node:assert/strict';
import { episodesAfter } from '../src/season.js';
import { alignEntries } from '../src/anime.js';
import { showKey } from '../src/shows.js';

const ctxOf = (counts, entries, continuous = false) => {
  let start = 1;
  const seasons = counts.map((count, i) => { const s = { n: i + 1, count, start, first: continuous ? start : 1 }; start += count; return s; });
  return { type: 'tv', keys: [], seasons, entries: alignEntries(seasons, entries.map(([t, e]) => ({ titles: [t], keys: [showKey(t)], episodes: e }))) };
};
const list = (xs) => xs.map((x) => `S${x.season}E${x.episode}`).join(',');

test('plain shows: on through the season, into the next, never past what TMDB lists', () => {
  const counts = { 1: 10, 2: 8 };
  assert.equal(list(episodesAfter({ season: 1, episode: 3, n: 2, counts })), 'S1E4,S1E5');
  assert.equal(list(episodesAfter({ season: 1, episode: 10, n: 2, counts })), 'S2E1,S2E2');
  assert.equal(list(episodesAfter({ season: 2, episode: 8, n: 2, counts })), '');
  assert.equal(list(episodesAfter({ season: 1, episode: 1, episodeEnd: 2, n: 2, counts })), 'S1E3,S1E4', 'after a two-episode file');
  assert.equal(list(episodesAfter({ season: 1, episode: 176, n: 2, counts })), '', 'an episode the season doesn’t have: no guess');
});

test('anime: TMDB numbering that carries on, and absolute numbers still on a library item', () => {
  const onePiece = ctxOf([61, 16, 14], [['One Piece', null]], true); // seasons start at 1, 62, 78
  assert.equal(list(episodesAfter({ season: 2, episode: 77, n: 2, ctx: onePiece })), 'S3E78,S3E79', 'not S3E1');
  const clover = ctxOf([170, 26], [['Black Clover', 170], ['Black Clover 2nd Season', null]]);
  assert.equal(list(episodesAfter({ season: 1, episode: 176, n: 2, ctx: clover })), 'S2E7,S2E8', 'Black Clover - 176 not placed yet');
  assert.equal(list(episodesAfter({ season: 1, episode: 169, n: 2, ctx: clover })), 'S1E170,S2E1');
  assert.equal(list(episodesAfter({ season: 2, episode: 5, n: 2, ctx: clover })), 'S2E6,S2E7');
});
