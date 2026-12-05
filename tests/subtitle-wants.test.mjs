import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.OPENSUBTITLES_API_KEY = 'test-key';
const subtitles = await import('../src/subtitles.js?wants');

const fullSrt = Array.from({ length: 60 }, (_, i) => `${i + 1}\n00:${String(i).padStart(2, '0')}:01,000 --> 00:${String(i).padStart(2, '0')}:03,000\nRad ${i + 1}\n`).join('\n');
// OpenSubtitles with Swedish subtitles for every episode but the third.
function fakeApi() {
  const saved = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/subtitles')) {
      const ep = Number(u.searchParams.get('episode_number'));
      const data = ep === 3 ? [] : [{ attributes: { language: 'sv', release: `Show.S01E0${ep}`, feature_details: { season_number: 1, episode_number: ep }, files: [{ file_id: ep, file_name: `Show.S01E0${ep}.srt` }] } }];
      return { ok: true, status: 200, json: async () => ({ data }) };
    }
    if (u.pathname.endsWith('/download')) return { ok: true, status: 200, json: async () => ({ link: `https://dl.invalid/${JSON.parse(opts.body).file_id}`, remaining: 50 }) };
    return { ok: true, status: 200, arrayBuffer: async () => Buffer.from(fullSrt) };
  };
  return () => { globalThis.fetch = saved; };
}

// A season pack asked for with Swedish subtitles got them for its biggest episode only.
test('subtitles asked for with a season pack go beside every episode', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-wants-'));
  const restore = fakeApi();
  try {
    subtitles.initSubtitles({ dataDir: dir });
    const hash = 'a'.repeat(40);
    assert.ok(subtitles.wantSubtitles(`magnet:?xt=urn:btih:${hash}`, ['sv'], 'Show S01'));
    const episodes = [1, 2, 3].map((n) => {
      const file = path.join(dir, `Show.S01E0${n}.mkv`);
      fs.writeFileSync(file, Buffer.alloc(200 * 1024, n));
      return { file, info: { title: 'Show', season: 1, episode: n } };
    });
    await subtitles.processWants(async () => episodes);
    assert.ok(fs.existsSync(path.join(dir, 'Show.S01E01.sv.srt')));
    assert.ok(fs.existsSync(path.join(dir, 'Show.S01E02.sv.srt')));
    assert.ok(!fs.existsSync(path.join(dir, 'Show.S01E03.sv.srt')));
    assert.deepEqual(subtitles.subtitleWants(hash), [{ code: 'sv', name: 'Swedish', state: 'ready' }], 'one episode without them doesn’t make the pack "missing"');
  } finally { restore(); fs.rmSync(dir, { recursive: true, force: true }); }
});
