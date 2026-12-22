// Download to phone for something that isn't here yet: what the list says about its download.
import test from 'node:test';
import assert from 'node:assert/strict';
import { waitProgress, waitFetch, QUIET_MS } from '../src/travel-waits.js';

const now = 1_000_000_000, at = { askedAt: now - 5000, now };

test('a download on its way: percent, time left, and whether anything is coming in', () => {
  assert.deepEqual(waitProgress([{ progress: .435, eta: 600, speed: 2e6 }], at), { step: 'downloading', percent: 43, eta: 600, slow: false });
  assert.deepEqual(waitProgress([{ progress: .1, eta: 8640000, speed: 0, state: 'stalledDL' }], at), { step: 'downloading', percent: 10, eta: null, slow: true });
  assert.equal(waitProgress([{ progress: .1 }, { progress: .7, speed: 1, eta: 9 }], at).percent, 70, 'the one that is furthest');
  assert.equal(waitProgress([{ progress: .999, speed: 1, eta: 1 }], at).percent, 99, 'never 100% while it is still coming');
  assert.deepEqual(waitProgress([{ progress: 1 }], at), { step: 'finishing' });
});

test('nothing fetching it: still looking at first, failed after a while, never during a swap or right after a restart', () => {
  assert.deepEqual(waitProgress([], at), { step: 'searching' });
  const long = now - QUIET_MS - 1;
  assert.deepEqual(waitProgress([], { askedAt: long, now }), { state: 'failed' });
  assert.deepEqual(waitProgress([{ progress: .5, state: 'missingFiles' }], { askedAt: long, now }), { state: 'failed' });
  assert.deepEqual(waitProgress([], { askedAt: long, seenAt: now - 60000, now }), { step: 'searching' });
  assert.deepEqual(waitProgress([], { askedAt: long, startedAt: now - 60000, now }), { step: 'searching' });
});

test('trying again asks for the same film or the one episode', () => {
  assert.deepEqual(waitFetch({ tmdb_id: 4441, season: -1, episode: -1 }), { type: 'movie', tmdbId: 4441 });
  assert.deepEqual(waitFetch({ tmdb_id: 95396, season: 2, episode: 3 }), { type: 'tv', tmdbId: 95396, season: 2, episodes: [3] });
  assert.equal(waitFetch({ tmdb_id: null, season: 1, episode: 1 }), null);
});
