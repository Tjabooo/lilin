// HEVC videos with a damaged codec header: the quick copy gets a new one instead of the whole video being encoded.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { buildHeader, setsInHeader, repairHeader } from '../src/hevc-header.js';

process.env.MIN_FREE_GB = '0';
const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG || 'ffmpeg', FFPROBE = process.env.FFPROBE || 'ffprobe';
const headerOf = async (file) => {
  const { stdout } = await run(FFPROBE, ['-v', 'quiet', '-show_streams', '-show_data', '-select_streams', 'v', '-of', 'json', file]);
  return Buffer.from(JSON.parse(stdout).streams[0].extradata.split('\n').map((l) => l.slice(10, 50).replace(/\s/g, '')).join(''), 'hex');
};
const pictures = async (file) => (await run(FFMPEG, ['-v', 'error', '-i', file, '-map', '0:v', '-f', 'framemd5', '-'])).stdout
  .split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop().trim());

async function film(t, { tenBit = false } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-hevc-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const mkv = path.join(dir, 'Show.S01E01.mkv');
  try {
    await run(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=12:d=4', '-f', 'lavfi', '-i', 'sine=d=4', '-c:v', 'libx265', '-pix_fmt', tenBit ? 'yuv420p10le' : 'yuv420p',
      '-x265-params', 'log-level=none:repeat-headers=1:keyint=12', '-c:a', 'aac', '-y', mkv]);
  } catch { t.skip('FFmpeg without libx265'); return null; }
  return { dir, mkv, mp4: path.join(dir, 'Show.S01E01.mp4') };
}
// Damages: the parts are gone from the header, or it carries the version number old programs wrote.
const DAMAGE = { 'its parts missing': (d, at) => { d[at + 22] = 0; }, 'an old version number': (d, at) => { d[at] = 0; } };

for (const [what, damage] of Object.entries(DAMAGE)) for (const tenBit of [false, true]) {
  test(`${tenBit ? '10' : '8'}-bit, ${what}: the converter's copy plays, picture for picture, without encoding`, { timeout: 60000 }, async (t) => {
    const f = await film(t, { tenBit });
    if (!f) return;
    const good = await pictures(f.mkv);
    const d = await fs.readFile(f.mkv);
    const at = d.indexOf(await headerOf(f.mkv));
    assert.ok(at > 0);
    damage(d, at);
    await fs.writeFile(f.mkv, d);
    await run(FFMPEG, ['-v', 'error', '-i', f.mkv, '-map', '0:v', '-c', 'copy', '-tag:v', 'hvc1', '-y', path.join(f.dir, 'plain.mp4')]).catch(() => {});
    await assert.rejects(run(FFPROBE, ['-v', 'error', path.join(f.dir, 'plain.mp4')]), 'a plain copy can’t be opened: otherwise this tests nothing');
    await fs.rm(path.join(f.dir, 'plain.mp4'));
    const convert = await import(`../src/convert.js?hevc-${encodeURIComponent(what)}-${tenBit}`);
    await convert.startConverter({ dataDir: f.dir, listCandidates: async () => [{ file: f.mkv, deleteOriginal: false }] });
    const deadline = Date.now() + 45000;
    while (!existsSync(f.mp4) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
    const { stdout } = await run(FFPROBE, ['-v', 'error', '-show_entries', 'stream=codec_name,codec_tag_string', '-of', 'csv=p=0', f.mp4]);
    assert.match(stdout, /^hevc,hvc1/);
    assert.deepEqual(await pictures(f.mp4), good);
  });
}

test('a header is only made when every part is there, and a file it doesn’t fit is left alone', async (t) => {
  const nal = (type, ...rest) => Buffer.from([type << 1, 1, ...rest]);
  const sps = nal(33, 1, 2, 0x20, 0, 0, 3, 0, 0x90, 0, 0, 3, 0, 0, 3, 0, 0x78, 0xa0);
  assert.equal(buildHeader([nal(32, 9), sps]), null, 'no PPS');
  const h = buildHeader([nal(32, 9), sps, nal(34, 7), nal(34, 7), nal(39, 5)], { depth: 10 });
  assert.equal(h[0], 1);
  assert.deepEqual([...h.subarray(1, 13)], [2, 0x20, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 0x78], 'profile and level, without the 03 bytes');
  assert.equal(h[17] & 7, 2, '10 bits');
  assert.equal(setsInHeader(h).length, 3, 'one of each, no messages');
  assert.equal(setsInHeader(h.subarray(0, h.length - 2)).length, 2, 'cut short: what is whole');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-hevc-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'x.mp4');
  for (const bytes of [Buffer.alloc(0), Buffer.from('not a video at all, just some text'), Buffer.alloc(4096)]) {
    await fs.writeFile(file, bytes);
    assert.equal(repairHeader(file), false);
    assert.ok((await fs.readFile(file)).equals(bytes));
  }
});
