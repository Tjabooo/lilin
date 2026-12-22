import test from 'node:test';
import assert from 'node:assert/strict';
import { createTwinFinder, sameVideo } from '../src/twin-copy.js';

const film = (o = {}) => ({ title: 'Deadpool 2', year: 2018, season: null, episode: null, ...o });

test('only the same film or episode counts', () => {
  assert.ok(sameVideo(film(), film({ title: 'deadpool 2', year: null })));
  assert.ok(!sameVideo(film(), film({ title: 'Deadpool', year: 2016 })));
  assert.ok(!sameVideo(film(), film({ year: 2019 })));
  const ep = { title: 'Severance', season: 2, episode: 8 };
  assert.ok(sameVideo(ep, { ...ep }) && !sameVideo(ep, { ...ep, episode: 9 }) && !sameVideo(ep, film({ title: 'Severance' })));
});

test('a slow download hands over to a finished copy of the same cut, and looks again only now and then', async () => {
  const infos = { slow: film(), other: film(), short: film() }, lengths = { other: 8039.6, short: 7150 };
  let list = [{ id: 'short', full: 'short' }], probes = 0;
  const twin = createTwinFinder({ items: async () => list, infoOf: (f) => infos[f], probe: async (f) => { probes++; return lengths[f]; } });
  const user = { id: 6 }, entry = { id: 'h-0', file: 'slow' }, slow = { done: false, keepsUp: false, duration: 8039.6 };
  assert.equal(await twin(user, entry, { ...slow, keepsUp: true }, 0), null, 'it keeps up: left alone');
  assert.equal(probes, 0);
  assert.equal(await twin(user, entry, slow, 0), null, 'another cut');
  list = [...list, { id: 'full', full: 'other' }];
  assert.equal(await twin(user, entry, slow, 1000), null, 'asked a second ago');
  assert.equal(await twin(user, entry, slow, 40_000), 'full');
  list = [];
  assert.equal(await twin(user, entry, slow, 41_000), 'full', 'remembered');
});
