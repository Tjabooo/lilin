import test from 'node:test';
import assert from 'node:assert/strict';
import { watchTags, watchRows } from '../public/activity-watch.js';

const w = { from: 1_000_000, startMs: 51501, waitedMs: 0, played: 2733, stalls: 0, stallMs: 0, longestMs: 0, recovered: 0, sources: ['partial', 'stream'], height: 800, mbps: 19.7, room: false };
const texts = (...a) => watchTags(...a).map((t) => t.text);
const rows = (...a) => Object.fromEntries(watchRows(...a));

test('the line says how long it took, and how long they watched only when the spot doesn’t', () => {
  assert.deepEqual(texts(w, { action: 'exit', time: 2657 }), ['took 52 s to start']);
  assert.deepEqual(texts(w, { action: 'exit', time: 7000 }), ['took 52 s to start', 'watched for 45 min']);
  assert.deepEqual(texts(w, { action: 'finished' }), ['took 52 s to start', 'watched for 45 min']);
  assert.deepEqual(texts({ ...w, room: true }, { action: 'exit', time: 2657 }), [], 'a room’s start waits for people');
  assert.deepEqual(texts({ ...w, played: null }, { action: 'finished' }), ['took 52 s to start']);
  assert.equal(watchTags(w, { action: 'exit', time: 2657 })[0].warn, false, 'Play now may take a minute');
  assert.equal(watchTags({ ...w, sources: ['direct'] }, { action: 'exit', time: 2657 })[0].warn, true);
  assert.deepEqual(texts(w, { action: 'exit', time: 2657, started: '17:35' }), ['started 17:35, took 52 s']);
  assert.deepEqual(texts(null, { started: '17:35' }), ['started 17:35'], 'TV apps don’t say how it went');
  assert.deepEqual(texts(null, {}), []);
});

test('the details hold only what is known', () => {
  const full = rows(w, { action: 'exit', at: w.from + 60 * 60000, duration: 8576, clock: String });
  assert.equal(full['Pressed Play'], '1000000');
  assert.equal(full['Started playing'], '1051501, after 52 s');
  assert.equal(full['Time watched'], '45 min of 2 h 23 min');
  assert.equal(full['Time paused'], '13 min');
  assert.equal(full.Froze, 'never');
  assert.equal(full['Played from'], 'partial stream while downloading → lighter stream');
  assert.equal(full.Picture, '1080p');
  const never = rows({ from: 1, startMs: null, waitedMs: 20000, played: 0, stalls: 0, sources: ['partial'] }, { action: 'exit', at: 30000, clock: String });
  assert.deepEqual(Object.keys(never), ['Pressed Play', 'Started playing', 'Played from']);
  const unsure = rows({ from: 1, startMs: 900, waitedMs: 0, room: false, played: null }, { action: 'exit', at: 5000, clock: String });
  assert.deepEqual(Object.keys(unsure), ['Pressed Play', 'Started playing']);
});
