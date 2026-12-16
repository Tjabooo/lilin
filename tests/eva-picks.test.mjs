import test from 'node:test';
import assert from 'node:assert/strict';
import { packFirst, sdSingle } from '../src/smart-download.js';
import { planEpisodeOrder } from '../src/episode-order.js';

test('a lively 480p single loses to a lively 1080p pack (Evangelion E02)', () => {
  const one = { name: '[ɐ] Neon Genesis Evangelion - 02 [480p].mkv', seeders: 40 };
  const pack = { name: '[Sephirotic] Neon Genesis Evangelion 1-26 DC+EoE [MULTI][BD 1080p 8bits v2.22] COMPLETE', seeders: 200 };
  assert.equal(sdSingle(one), true);
  assert.equal(packFirst(one, pack), true);
  assert.equal(packFirst({ name: 'Show - 02 [1080p].mkv', seeders: 40 }, pack), false, 'an HD single that is lively stays');
  assert.equal(packFirst(one, { name: '[2D4U] Neon Genesis Evangelion - Complete Batch', seeders: 200 }), false, 'a pack of unknown quality does not win on quality');
  assert.equal(packFirst(one, { ...pack, seeders: 3 }), false, 'a dead HD pack does not win');
});

test('a nearly finished pack is never held back by the episode order', () => {
  const files = (n, progress) => Array.from({ length: n }, (_, i) => ({ index: i, name: `[Grp] Show - ${String(i + 1).padStart(2, '0')} [1080p].mkv`, progress: progress(i + 1), priority: 1 }));
  const group = { season: 1, from: 5, torrents: [
    // The Blu-ray pack: 97 %, episodes 1-4 short of a few pieces, stalled.
    { hash: 'bd', name: '[Grp] Show 1-26 [1080p]', state: 'stoppedDL', progress: 0.97, wasStalled: true, files: files(26, (e) => (e <= 4 ? 0.95 : 1)) },
    // A DVD batch going on from episode 5.
    { hash: 'dvd', name: '[Dvd] Show Batch', state: 'downloading', progress: 0.1, files: files(26, (e) => (e === 5 ? 0.5 : 0)) },
  ] };
  const plan = planEpisodeOrder(group, new Set(['bd']));
  assert.ok(!plan.stop.includes('bd'), 'not stopped');
  assert.ok(plan.start.includes('bd'), 'started again');
});

test("a Director's Cut prime after the episode number still reads as that episode", async () => {
  const { episodesIn } = await import('../src/season.js');
  const { parseName } = await import('../src/release-name.js');
  assert.deepEqual(episodesIn("[Sephirotic] Evangelion - 21' [MULTI][BD 1080p 8bits 5.1 AAC][D128B2D3].mkv", 1), [21]);
  assert.equal(parseName("[Sephirotic] Evangelion - 24’ [BD 1080p].mkv", { allowEmpty: true }).episode, 24);
  assert.equal(parseName("Ocean's Eleven (2001).mkv", { allowEmpty: true }).episode, null);
});
