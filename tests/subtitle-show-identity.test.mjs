import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.OPENSUBTITLES_API_KEY = 'test-key';
const { ensureSubtitle, selectSubtitle } = await import('../src/subtitles.js?show-identity');

// What a title search for "Gotham" S01E02 really returns (OpenSubtitles, 2026-12-05): Gotham Knights' episode
// scores higher on release words ("Gotham", "S01E02", "x265") than Gotham's own.
const upload = (id, show, parent, release, extra = {}) => ({ attributes: {
  language: 'en', release, download_count: 100,
  feature_details: { parent_title: show, parent_tmdb_id: parent, season_number: 1, episode_number: 2 },
  files: [{ file_id: id, file_name: `${release}.srt` }], ...extra,
} });
const knights = upload(1, 'Gotham Knights', 195868, 'Gotham.Knights.S01E02.720p.HDTV.x265-MiNX', { download_count: 5000 });
const gotham = upload(2, 'Gotham', 60708, 'Gotham.S01E02.HDTV.x264-LOL');
const video = 'Gotham.S01E02.1080p.x265-ZMNT.mp4';
const info = { title: 'Gotham', season: 1, episode: 2, parentTmdbId: 60708 };

test('an episode of another show with a similar name is never picked', () => {
  assert.equal(selectSubtitle([knights, gotham], video, info, 'en').entry.file_id, 2);
  assert.equal(selectSubtitle([knights], video, info, 'en'), null);
  // Uploads OpenSubtitles hasn't linked to a show still count; an unidentified show takes what it gets.
  const unlinked = upload(3, null, null, 'Gotham.S01E02.WEB');
  assert.equal(selectSubtitle([knights, unlinked], video, info, 'en').entry.file_id, 3);
  assert.equal(selectSubtitle([knights, gotham], video, { ...info, parentTmdbId: null }, 'en').entry.file_id, 1);
});

const fullSrt = Array.from({ length: 60 }, (_, i) => `${i + 1}\n00:${String(i).padStart(2, '0')}:01,000 --> 00:${String(i).padStart(2, '0')}:03,000\nLine ${i + 1}\n`).join('\n');
async function withApi(answer, run) {
  const savedFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, opts) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/subtitles')) { asked.push(u.searchParams); return { ok: true, status: 200, json: async () => ({ data: answer(u.searchParams) }) }; }
    if (u.pathname.endsWith('/download')) return { ok: true, status: 200, json: async () => ({ link: `https://dl.invalid/${JSON.parse(opts.body).file_id}`, remaining: 50 }) };
    return { ok: true, status: 200, arrayBuffer: async () => Buffer.from(`${fullSrt}\n${u.pathname}`) };
  };
  try { return await run(asked); } finally { globalThis.fetch = savedFetch; }
}
function tempVideo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-show-'));
  const file = path.join(dir, video);
  fs.writeFileSync(file, Buffer.alloc(200 * 1024));
  return { dir, file };
}

test('an identified show is searched by its TMDB ID, not by its name', async () => {
  const v = tempVideo();
  try {
    await withApi((q) => (q.get('parent_tmdb_id') === '60708' ? [gotham] : [knights, gotham]), async (asked) => {
      const out = await ensureSubtitle(v.file, info, 'en');
      assert.match(fs.readFileSync(out, 'utf8'), /\/2$/);
      assert.ok(asked.every((q) => q.get('parent_tmdb_id') === '60708' && !q.has('query')), 'every search names the show by its ID');
    });
  } finally { fs.rmSync(v.dir, { recursive: true, force: true }); }
});

test('a show OpenSubtitles has under no TMDB ID is still found by name, without the look-alikes', async () => {
  const v = tempVideo();
  try {
    await withApi((q) => (q.has('parent_tmdb_id') ? [] : [knights, gotham]), async (asked) => {
      const out = await ensureSubtitle(v.file, info, 'en');
      assert.match(fs.readFileSync(out, 'utf8'), /\/2$/);
      assert.ok(asked.some((q) => q.get('query') === 'gotham'), 'fell back to the name');
    });
  } finally { fs.rmSync(v.dir, { recursive: true, force: true }); }
});
