import test from 'node:test';
import assert from 'node:assert/strict';
import { readWatches, videoKey, watchesOf } from '../src/activity-sittings.js';

const S = 1000, M = 60 * S;
const T0 = 1_800_000_000_000;
const sitting = (o) => ({ user: 'a', title: 'Games (2012)', device: 'computer', browser: 'Chrome', source: 'direct', height: 1080, startMs: 1000, waitedMs: 0,
  stalls: 0, stallMs: 0, longestMs: 0, recovered: 0, fatal: false, code: 0, mbps: 20, room: false, live: false, played: 0, ...o });
const line = (action, at, meta, o = {}) => ({ user: 'a', action, detail: 'Games (2012)', at, ...(meta ? { meta } : {}), ...o });

test('one video under its different names has one key', () => {
  assert.equal(videoKey('The Good, the Bad and the Ugly'), videoKey('The Good the Bad and the Ugly (1966)'));
  assert.equal(videoKey('Severance (2022) S02 E03'), videoKey('severance S02 E03'));
  assert.notEqual(videoKey('Severance S02 E03'), videoKey('Severance S02 E04'));
});

test('Play now handing over to the finished file is one watch, and only its real end stays', () => {
  const part = sitting({ title: 'Games', source: 'partial', at: T0, updated: T0 + 230 * S, startMs: 51500, played: 87 });
  const file = sitting({ source: 'stream', at: T0 + 230 * S + 40, updated: T0 + 53 * M, startMs: 3000, played: 2646, stalls: 1, stallMs: 2000, longestMs: 2000 });
  const play = line('play', T0 + 46 * S), swap = line('exit', T0 + 230 * S - 200, { time: 30, duration: 8576 });
  const end = line('exit', T0 + 53 * M, { time: 2657, duration: 8576, lost: true });
  const got = readWatches([play, swap, end], [file, part]);
  assert.deepEqual(got.get(swap), { drop: true });
  const { watch, lag } = got.get(end);
  assert.equal(watch.from, T0);
  assert.equal(watch.startMs, 51500, 'the wait after pressing Play, not the second file’s');
  assert.equal(watch.played, 2733);
  assert.deepEqual([watch.stalls, watch.stallMs, watch.sources], [1, 2000, ['partial', 'stream']]);
  assert.equal(lag, null);
  assert.equal(got.get(play).watch.startMs, 51500);
});

test('an end that was never logged is worked out, unless they are still watching', () => {
  const sittings = [sitting({ at: T0, updated: T0 + 5 * M, played: 290 }), sitting({ at: T0 + 5 * M + S, updated: T0 + 40 * M, played: 2000 })];
  const swap = line('exit', T0 + 5 * M, { time: 300, duration: 8000 });
  const moved = readWatches([swap], sittings).get(swap);
  assert.equal(moved.at, T0 + 40 * M);
  assert.deepEqual(moved.meta, { time: 2300, duration: 8000, about: true });
  assert.deepEqual(readWatches([swap], sittings, { stillOn: () => true }).get(swap), { drop: true });
});

test('coming back later, or on another screen, is a watch of its own', () => {
  const one = sitting({ at: T0, updated: T0 + 5 * M, played: 290 });
  assert.equal(watchesOf([one, sitting({ at: T0 + 10 * M, updated: T0 + 12 * M })]).length, 2);
  assert.equal(watchesOf([one, sitting({ at: T0 + 5 * M + S, updated: T0 + 12 * M, device: 'iphone', browser: 'Safari' })]).length, 2);
  const exit = line('exit', T0 + 5 * M, { time: 300, duration: 8000 });
  const got = readWatches([exit], [one, sitting({ at: T0 + 10 * M, updated: T0 + 12 * M, played: 100 })]).get(exit);
  assert.equal(got.drop, undefined);
  assert.equal(got.watch.played, 290);
});

test('a reopen that never showed a picture does not hide where they stopped', () => {
  const exit = line('exit', T0 + 5 * M, { time: 300, duration: 8000 });
  const again = line('exit', T0 + 5 * M + 8 * S, { loaded: false, waited: 5, why: 'loading' });
  const got = readWatches([exit, again], [sitting({ at: T0, updated: T0 + 5 * M, played: 290 }),
    sitting({ at: T0 + 5 * M + 3 * S, updated: T0 + 5 * M + 8 * S, startMs: null, waitedMs: 5000 })]);
  assert.equal(got.get(exit).watch.played, 290);
  assert.deepEqual(got.get(again), { drop: true });
});

test('a peek at the start right after finishing is not a stop; two real tries both stay', () => {
  const done = line('finished', T0, { why: 'credits' }), peek = line('exit', T0 + M, { time: 2, duration: 1400 });
  assert.deepEqual(readWatches([done, peek], []).get(peek), { drop: true });
  const a = line('exit', T0, { loaded: false, waited: 17 }), b = line('exit', T0 + 40 * S, { loaded: false, waited: 20 });
  assert.equal(readWatches([a, b], []).size, 0);
  const c = line('exit', T0, { loaded: false, waited: 0 }), d = line('exit', T0 + S, { loaded: false, waited: 0 });
  assert.equal([...readWatches([c, d], []).values()].filter((x) => x.drop).length, 1, 'one of two equal ones stays');
});

test('numbers that belong to another moment are left out', () => {
  const s = sitting({ at: T0, updated: T0 + 3 * 60 * M, played: 1261, stalls: 9, stallMs: 60000 });
  const paused = line('exit', T0 + 20 * M, { time: 650, duration: 1300, lost: true });
  const got = readWatches([paused], [s]).get(paused);
  assert.equal(got.watch.played, null);
  assert.equal(got.lag, null);
  const quiet = line('exit', T0 + 90 * M, { time: 5000, duration: 8000, lost: true });
  assert.equal(readWatches([quiet], [sitting({ at: T0, updated: T0 + 2 * M, played: 1 })]).get(quiet).watch.played, null);
});

test('a finished line says when the player closed, also when the last bit was opened again', () => {
  const film = sitting({ at: T0, updated: T0 + 129 * M, played: 6800 }), rest = sitting({ at: T0 + 129 * M + S, updated: T0 + 134 * M, played: 213 });
  const done = line('finished', T0 + 128 * M, { why: 'most', duration: 7600 }), again = line('play', T0 + 129 * M + S);
  const got = readWatches([done, again], [film, rest]);
  assert.equal(got.get(done).at, T0 + 134 * M);
  assert.deepEqual(got.get(done).meta, done.meta);
  assert.deepEqual(got.get(again), { drop: true });
  const still = readWatches([done, again], [film, rest], { stillOn: () => true });
  assert.equal(still.get(done).at, undefined, 'still in the credits');
  assert.equal(still.get(again).drop, undefined);
  const asleep = readWatches([done], [sitting({ at: T0, updated: T0 + 9 * 60 * M, played: 7000 })]).get(done);
  assert.equal(asleep.at, undefined, 'left open all night: the line stays where it was');
});

test('a start whose stop never came gets one from the records, once', () => {
  const s = sitting({ at: T0, updated: T0 + 14 * M, played: 800, trail: [{ k: 'start', pos: 60 }] });
  const play = line('play', T0 + 2 * S), twice = line('play', T0 + 3 * S);
  const got = readWatches([play, twice], [s]);
  assert.equal(got.get(play).end.at, T0 + 14 * M);
  assert.deepEqual(got.get(play).end.meta, { about: true, time: 860 });
  assert.equal(got.get(twice).end, undefined);
  assert.equal(readWatches([play], [s], { stillOn: () => true }).get(play).end, undefined);
  assert.equal(readWatches([play, line('exit', T0 + 14 * M, { time: 860, duration: 7600 })], [s]).get(play).end, undefined);
});

test('Play now that got ready behind another tab was opened, not watched', () => {
  const s = sitting({ source: 'partial', at: T0, updated: T0 + 25 * S, startMs: null, waitedMs: 25000 });
  const play = line('play', T0 + 6 * M);
  assert.deepEqual(readWatches([play], [s]).get(play).meta, { idle: true });
  assert.equal(readWatches([play], [s], { stillOn: () => true }).get(play).meta, undefined);
});
