// A pack's trim when its file list comes later than the 45 s the Download waits for it (late-trim.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { LateTrims } from '../src/late-trim.js';

const pad = (n) => String(n).padStart(2, '0');
const pack = Array.from({ length: 12 }, (_, i) => ({ name: `Dexter.S02.1080p/Dexter.S02E${pad(i + 1)}.1080p.mkv`, index: i, priority: 1 }));
const harness = (state) => {
  const log = { skipped: [], removed: [], lines: [] };
  const trims = new LateTrims({
    exists: async (hash) => state.exists !== false && hash === 'abc',
    files: async () => { if (state.down) throw new Error('qBittorrent is down'); return state.files; },
    skip: async (hash, indexes) => log.skipped.push([hash, indexes]),
    remove: async (hash) => log.removed.push(hash),
    isVideo: (n) => n.endsWith('.mkv'), log: (l) => log.lines.push(l),
  });
  return { trims, log };
};

test('the trim waits for the file list, then switches off everything that was not asked for, once', async () => {
  const state = { files: [] };
  const { trims, log } = harness(state);
  trims.add('ABC', { seasonNo: 2, owned: new Set(), only: [1, 2], name: 'Dexter.S02.1080p' }, 1000);
  await trims.round(2000);
  assert.equal(trims.size, 1, 'no file list yet: kept');
  state.down = true;
  await trims.round(3000);
  assert.equal(trims.size, 1, 'qBittorrent not answering: kept');
  state.down = false; state.files = pack;
  await trims.round(4000);
  assert.deepEqual(log.skipped, [['abc', [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]]]);
  assert.equal(trims.size, 0);
  assert.match(log.lines[0], /file list came late, 10 file\(s\)/);
  await trims.round(5000);
  assert.equal(log.skipped.length, 1);
});

test('a season pack with owned episodes: those go off; a pack without the chosen episodes is removed', async () => {
  const state = { files: pack };
  const a = harness(state);
  a.trims.add('abc', { seasonNo: 2, owned: new Set([1, 2, 3]) });
  await a.trims.round();
  assert.deepEqual(a.log.skipped, [['abc', [0, 1, 2]]]);
  const b = harness(state);
  b.trims.add('abc', { seasonNo: 2, owned: new Set(), only: [20, 21] });
  await b.trims.round();
  assert.deepEqual([b.log.removed, b.log.skipped], [['abc'], []]);
});

test('a download that is gone, or a day old, is forgotten', async () => {
  const gone = harness({ files: pack, exists: false });
  gone.trims.add('abc', { seasonNo: 2, owned: new Set(), only: 1 });
  await gone.trims.round();
  assert.deepEqual([gone.trims.size, gone.log.skipped.length], [0, 0]);
  const old = harness({ files: [] });
  old.trims.add('abc', { seasonNo: 2, owned: new Set(), only: 1 }, 0);
  await old.trims.round(25 * 3600e3);
  assert.equal(old.trims.size, 0);
});
