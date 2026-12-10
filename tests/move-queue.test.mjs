import test from 'node:test';
import assert from 'node:assert/strict';
import { noteMoving, queueJumpCandidate, waitingMove } from '../src/move-queue.js';

const GiB = 1024 ** 3;
const S = '/srv/scratch', M = '/srv/media/Movies';
const tor = (hash, size, extra = {}) => ({
  hash, name: hash, size, state: 'moving', progress: 1, auto_tmm: false,
  download_path: S, content_path: `${S}/${hash}`, save_path: M, ...extra,
});

test('waitingMove: finished, on the scratch drive, going elsewhere', () => {
  assert.equal(waitingMove(tor('a', GiB), S), true);
  assert.equal(waitingMove(tor('a', GiB, { state: 'stalledUP' }), S), false);
  assert.equal(waitingMove(tor('a', GiB, { progress: 0.99 }), S), false);
  assert.equal(waitingMove(tor('a', GiB, { download_path: '' }), S), false);
  assert.equal(waitingMove(tor('a', GiB, { save_path: `${S}/x` }), S), false);
  assert.equal(waitingMove(tor('a', GiB, { content_path: `${M}/a` }), S), false); // already moved
});

test('Vanilla Sky behind the Ippo remux gets copied ahead after a minute', () => {
  const big = tor('ippo', 239 * GiB), small = tor('vanilla', 2.5 * GiB);
  const since = noteMoving(new Map(), [big, small], 0);
  const args = { torrents: [big, small], scratchDir: S, since, started: new Set(['ippo']) };
  assert.equal(queueJumpCandidate({ ...args, now: 30_000 }), null); // not long enough in line yet
  assert.equal(queueJumpCandidate({ ...args, now: 61_000 })?.hash, 'vanilla');
});

test('never the move qBittorrent is on, and only when another one is visibly running', () => {
  const a = tor('a', GiB), b = tor('b', 2 * GiB);
  const since = new Map([['a', 0], ['b', 0]]);
  const base = { scratchDir: S, since, now: 120_000 };
  assert.equal(queueJumpCandidate({ ...base, torrents: [a] , started: new Set() }), null); // alone: it's the one moving
  assert.equal(queueJumpCandidate({ ...base, torrents: [a, b], started: new Set() }), null); // can't tell which is running
  assert.equal(queueJumpCandidate({ ...base, torrents: [a, b], started: new Set(['a']) })?.hash, 'b');
  assert.equal(queueJumpCandidate({ ...base, torrents: [a, b], started: new Set(['a', 'b']) }), null);
});

test('big ones, skipped ones and smallest first', () => {
  const run = tor('run', 100 * GiB), huge = tor('huge', 60 * GiB), s1 = tor('s1', 5 * GiB), s2 = tor('s2', 3 * GiB);
  const since = new Map([['run', 0], ['huge', 0], ['s1', 0], ['s2', 0]]);
  const base = { torrents: [run, huge, s1, s2], scratchDir: S, since, started: new Set(['run']), now: 120_000 };
  assert.equal(queueJumpCandidate(base)?.hash, 's2');
  assert.equal(queueJumpCandidate({ ...base, skip: new Set(['s2']) })?.hash, 's1');
  assert.equal(queueJumpCandidate({ ...base, skip: new Set(['s1', 's2']) }), null); // 60 GiB waits its turn
});

test('noteMoving forgets torrents that stopped moving', () => {
  const since = noteMoving(new Map(), [tor('a', 1), tor('b', 1)], 5);
  noteMoving(since, [tor('a', 1), tor('b', 1, { state: 'stalledUP' })], 10);
  assert.deepEqual([...since], [['a', 5]]);
});

test('moveStatus: the running copy, the line behind it, and copies made ahead', async () => {
  const { moveStatus } = await import('../src/move-queue.js');
  const ippo = tor('ippo', 200 * GiB, { completion_on: 1 }), vs = tor('vs', 2 * GiB, { completion_on: 3 }), ep = tor('ep', 1 * GiB, { completion_on: 2 });
  const st = moveStatus({ moving: [vs, ippo, ep], started: new Set(['ippo']), moved: new Map([['ippo', 150 * GiB]]),
    rate: 100 * 1024 ** 2, title: (t) => t.hash.toUpperCase() });
  assert.deepEqual(st.get('ippo'), { phase: 'copying', progress: 0.75, eta: 512 });
  assert.deepEqual(st.get('ep'), { phase: 'waiting', ahead: 1, behind: 'IPPO', eta: 522 });
  assert.deepEqual(st.get('vs'), { phase: 'waiting', ahead: 2, behind: 'IPPO', eta: 543 });
  const jumped = moveStatus({ moving: [ippo, vs], started: new Set(['ippo']), jumping: new Map([['vs', { done: 1, total: 2 }]]) });
  assert.deepEqual(jumped.get('vs'), { phase: 'jumping', progress: 0.5 });
  assert.equal(jumped.get('ippo').eta, null); // rate unknown
  // Nothing at its save path yet: the first one is the one being copied.
  assert.equal(moveStatus({ moving: [vs] }).get('vs').phase, 'copying');
});
