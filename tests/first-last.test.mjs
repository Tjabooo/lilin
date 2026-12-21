import test from 'node:test';
import assert from 'node:assert/strict';
import { FirstLastKeeper } from '../src/first-last.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('first/last piece priority is switched off and on again once after file priority changes', async (t) => {
  const hash = 'a'.repeat(40);
  const toggles = [];
  const torrents = { [hash]: { f_l_piece_prio: true, progress: 0.4 }, ['b'.repeat(40)]: { f_l_piece_prio: false, progress: 0.1 } };
  const k = new FirstLastKeeper({ info: async (h) => torrents[h] || null, toggle: async (h) => { toggles.push(h); }, delay: 20, log: {} });
  t.after(() => k.close());
  k.touch(hash.toUpperCase()); k.touch(hash); k.touch(hash);
  k.touch('b'.repeat(40));
  k.touch('not a hash');
  await wait(60);
  assert.deepEqual(toggles, [hash, hash], 'one off+on for three changes; flag off or bad hash: nothing');
  torrents[hash].progress = 1;
  assert.equal(await k.reapply(hash), false, 'finished: nothing to fetch');
});
