import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pickTimes, createAniSkip, LENGTH_SLACK } from '../src/aniskip.js';
import { entryEpisode } from '../src/anime.js';

// Frieren E01 as AniSkip answers it: two releases, the opening 2 minutes apart.
const r = (skipType, startTime, endTime, episodeLength) => ({ interval: { startTime, endTime }, skipType, episodeLength });
const results = [r('op', 3.221, 93.221, 1559.949), r('op', 116.748, 206.748, 1510.092), r('ed', 1417.135, 1507.135, 1510.102), r('recap', 0, 40, 1510)];

test('only times submitted for a file as long as ours count', () => {
  assert.deepEqual(pickTimes(results, 1510.5), { intro: { start: 116.7, end: 206.7 }, credits: 1417, creditsEnd: 1507.1, recap: { start: 0, end: 40 } });
  assert.deepEqual(pickTimes(results, 1559), { intro: { start: 3.2, end: 93.2 }, credits: null, creditsEnd: null, recap: null });
  assert.deepEqual(pickTimes(results, 1510 + LENGTH_SLACK + 1), { intro: null, credits: null, creditsEnd: null, recap: null });
  assert.deepEqual(pickTimes([r('mixed-op', 60, 150, 1440)], 1440), { intro: { start: 60, end: 150 }, credits: null, creditsEnd: null, recap: null });
  assert.deepEqual(pickTimes([r('ed', 100, 190, 1440), r('op', 1000, 1090, 1440)], 1440), { intro: null, credits: null, creditsEnd: null, recap: null });
});

test('TMDB numbering is placed on the AniList season it belongs to', () => {
  const ctx = { seasons: [{ n: 1, start: 1, count: 24 }, { n: 2, start: 25, count: 12 }],
    entries: [{ id: 10, from: 1, episodes: 12 }, { id: 11, from: 13, episodes: 12 }, { id: 12, from: 25, episodes: 12 }] };
  assert.deepEqual(entryEpisode(ctx, 1, 5), { anilistId: 10, episode: 5 });
  assert.deepEqual(entryEpisode(ctx, 1, 14), { anilistId: 11, episode: 2 });
  assert.deepEqual(entryEpisode(ctx, 2, 1), { anilistId: 12, episode: 1 });
  assert.equal(entryEpisode(ctx, 3, 1), null);
  assert.equal(entryEpisode(null, 1, 1), null);
});

test('answers are cached on disk and the MAL id is asked once', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aniskip-'));
  let calls = 0, malCalls = 0;
  const fetch = async (url) => { calls++; assert.match(url, /\/skip-times\/52991\/1\?types=op&.*episodeLength=1510\.500$/); return { status: 200, json: async () => ({ found: true, results }) }; };
  const a = createAniSkip({ dataDir: dir, fetch, malIdOf: async () => { malCalls++; return 52991; } });
  const want = { intro: { start: 116.7, end: 206.7 }, credits: 1417, creditsEnd: 1507.1, recap: { start: 0, end: 40 } };
  assert.deepEqual(await a.timesFor({ anilistId: 154587, episode: 1 }, 1510.5), want);
  assert.deepEqual(await a.timesFor({ anilistId: 154587, episode: 1 }, 1510.5), want);
  assert.equal(calls, 1); assert.equal(malCalls, 1);
  await new Promise((ok) => setTimeout(ok, 1100));
  const b = createAniSkip({ dataDir: dir, fetch: async () => { throw new Error('offline'); }, malIdOf: async () => { throw new Error('offline'); } });
  assert.deepEqual(await b.timesFor({ anilistId: 154587, episode: 1 }, 1510.5), want);
  assert.equal(await b.timesFor({ anilistId: 1, episode: 1 }, 1510.5), null); // offline and unknown: nothing, no throw
});
