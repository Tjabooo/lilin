// Films started and left for a day (movie-park.js): which leave the disk, and which stay.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findParkable } from '../src/movie-park.js';

const H = 3600e3, D = 86400e3, NOW = Date.parse('2026-12-20T12:00:00Z');
const film = 'movies/dune (2021)/dune.2021.1080p.bluray.mkv';
const run = ({ holders = [], progress = [], last = 0, films = [{ key: film }], ...rest } = {}) => findParkable({
  films, holders: new Map([[film, holders]]), progress: new Map([[film, progress]]), lastPlayed: new Map([[film, last]]),
  now: NOW, idleHours: 24, graceDays: 14, ...rest,
});
const at = (msAgo) => NOW - msAgo;

test('started and nobody played it for a day: off the disk, the place kept', () => {
  const out = run({ holders: [{ userId: 1, addedAt: at(3 * D) }], progress: [{ userId: 1, position: 1800, duration: 6000, at: at(25 * H) }] });
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].places, [{ userId: 1, position: 1800, duration: 6000, at: at(25 * H) }]);
});

test('played in the last day (by anyone): stays; counted from the last play, not the start', () => {
  assert.equal(run({ progress: [{ userId: 1, position: 1800, duration: 6000, at: at(23 * H) }] }).length, 0);
  assert.equal(run({ progress: [{ userId: 1, position: 1800, duration: 6000, at: at(30 * H) }], last: at(2 * H) }).length, 0, 'watch time today');
});

test('someone added it, never started it, recently: stays for them', () => {
  const progress = [{ userId: 1, position: 1800, duration: 6000, at: at(2 * D) }];
  assert.equal(run({ progress, holders: [{ userId: 1, addedAt: at(5 * D) }, { userId: 2, addedAt: at(3 * D) }] }).length, 0);
  assert.equal(run({ progress, holders: [{ userId: 1, addedAt: at(5 * D) }, { userId: 2, addedAt: at(20 * D) }] }).length, 1, 'added long ago: the clean-up window is over');
});

test('not started (under a minute), finished, copied in by hand, or an episode: not this rule', () => {
  assert.equal(run({ progress: [{ userId: 1, position: 30, duration: 6000, at: at(3 * D) }] }).length, 0);
  assert.equal(run({ progress: [{ userId: 1, position: 5700, duration: 6000, at: at(3 * D) }] }).length, 0);
  assert.equal(run({ films: [{ key: film, existing: true }], progress: [{ userId: 1, position: 1800, duration: 6000, at: at(3 * D) }] }).length, 0);
  assert.equal(run({ progress: [{ userId: 1, position: 1800, duration: 6000, at: at(3 * D) }], isFilmKey: () => false }).length, 0);
});

test('the one who already finished it is not someone still waiting to start it', () => {
  const progress = [{ userId: 2, position: 2700, duration: 6500, at: at(3 * D) }]; // finishing cleared user 1's place
  const holders = [{ userId: 1, addedAt: at(3 * D) }, { userId: 2, addedAt: at(3 * D) }];
  assert.equal(run({ progress, holders }).length, 0, 'without the watch log user 1 looks like they never started');
  assert.equal(run({ progress, holders, watchedBy: new Map([[film, new Set([1])]]) }).length, 1);
});

test('two people partway: both places kept', () => {
  const out = run({ progress: [{ userId: 1, position: 1800, duration: 6000, at: at(3 * D) }, { userId: 2, position: 600, duration: 6000, at: at(2 * D) }] });
  assert.deepEqual(out[0].places.map((p) => p.userId), [1, 2]);
});
