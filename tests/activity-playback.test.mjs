import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initActivity, seen, playing, record, report, cleanMeta } from '../src/activity.js';

const req = (email) => ({ headers: { 'cf-access-authenticated-user-email': email, 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/605.1' } });

// Activity shows where someone left a video, that one never loaded, how a finish happened and what was searched.
test('exit, finished and search lines keep their small facts, in memory and after a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-activity-playback-'));
  initActivity({ dataDir: dir });
  record(req('ann@example.test'), 'exit', 'Dune (2021)', { meta: { time: 1394.27, duration: 9300 } });
  record(req('ann@example.test'), 'exit', 'House S04 E08', { meta: { loaded: false, waited: 41, why: 'loading' } });
  record(req('ann@example.test'), 'finished', 'House S04 E07', { quietMs: 3 * 3600 * 1000, meta: { why: 'credits', duration: 2640 } });
  record(req('ann@example.test'), 'finished', 'House S04 E07', { quietMs: 3 * 3600 * 1000, meta: { why: 'credits' } }); // credits keep saving
  record(req('ann@example.test'), 'search', 'severance', { meta: { results: 0 } });

  const check = () => {
    const events = report({ user: 'ann@example.test' }).events;
    assert.deepEqual(events.map((e) => [e.action, e.detail]), [
      ['search', 'severance'], ['finished', 'House S04 E07'], ['exit', 'House S04 E08'], ['exit', 'Dune (2021)']]);
    assert.deepEqual(events[3].meta, { time: 1394.3, duration: 9300 });
    assert.deepEqual(events[2].meta, { loaded: false, waited: 41, why: 'loading' });
    assert.equal(events[1].meta.why, 'credits');
    assert.equal(events[0].meta.results, 0);
  };
  check();
  initActivity({ dataDir: dir }); // read back from the file
  check();
});

test('meta from a client stays small: known-short keys, finite numbers, short strings', () => {
  assert.equal(cleanMeta(null), null);
  assert.equal(cleanMeta({}), null);
  assert.equal(cleanMeta({ time: Infinity, nope: undefined }), null);
  const big = cleanMeta({ why: 'x'.repeat(500), 'bad key': 1, nested: { a: 1 }, loaded: false, time: 12.345, ['k'.repeat(40)]: 1 });
  assert.deepEqual(Object.keys(big).sort(), ['loaded', 'time', 'why']);
  assert.equal(big.why.length, 40);
  assert.equal(big.time, 12.3);
  assert.equal(cleanMeta({ why: 'a\u0000b\nc' }).why, 'abc');
});

test('AirPlay and Chromecast: marked on Watching now, one line in the feed however often Safari reports it', () => {
  initActivity({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-activity-tv-')) });
  const eva = req('eva@example.test');
  seen(eva);
  const save = (time, tv) => playing(eva, { ref: 'lib:heat', title: 'Heat (1995)', time, duration: 10200, tv });
  const now = () => report({ user: 'eva@example.test' }).people.find((p) => p.user === 'eva@example.test')?.now;
  const casts = () => report({ user: 'eva@example.test' }).events.filter((e) => e.action === 'cast');
  save(10);
  assert.equal(now().tv, undefined);
  save(25, 'airplay');
  assert.equal(now().tv, 'airplay');
  save(26); save(27, 'airplay'); // off and on again for a new source
  assert.deepEqual(casts().map((e) => [e.detail, e.meta.via]), [['Heat (1995)', 'airplay']]);
  save(40);
  assert.equal(now().tv, undefined, 'back on the phone');
  save(50, 'fridge');
  assert.equal(now().tv, undefined, 'only what the player can say');
  assert.equal(casts().length, 1);
});
