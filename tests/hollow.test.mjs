import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isHollow } from '../src/hollow.js';

const MB = 1024 * 1024;

test('a file that is mostly holes is hollow, a whole one is not', () => {
  assert.equal(isHollow({ size: 1200 * MB, blocks: 40 * MB / 512 }), true);
  assert.equal(isHollow({ size: 1200 * MB, blocks: 1200 * MB / 512 }), false);
  assert.equal(isHollow({ size: 1200 * MB, blocks: 1190 * MB / 512 }), false, 'a little slack');
  assert.equal(isHollow({ size: 4 * MB, blocks: 8 }), false, 'too small to say');
});

test('no usable block count is never called hollow', () => {
  for (const st of [undefined, null, { size: 1200 * MB }, { size: 1200 * MB, blocks: 0 }, { size: 0, blocks: 0 }]) assert.equal(isHollow(st), false);
});

test('a hollow episode is not converted, and its file is left alone', { timeout: 60000 }, async (t) => {
  const FFMPEG = process.env.FFMPEG || 'ffmpeg';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-hollow-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mkv = path.join(dir, 'Show.S01E12.mkv');
  try {
    execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=128x128:r=4:d=4', '-c:v', 'libx264', '-y', mkv]);
  } catch { t.skip('FFmpeg without libx264'); return; }
  fs.truncateSync(mkv, 64 * MB); // the rest never came
  if (!isHollow(fs.statSync(mkv))) { t.skip('this disk has no sparse files'); return; }
  process.env.MIN_FREE_GB = '0'; // a small /tmp would keep the converter waiting for room
  const convert = await import('../src/convert.js?hollow-test');
  await convert.startConverter({ dataDir: dir, listCandidates: async () => [{ file: mkv, deleteOriginal: true }] });
  const state = path.join(dir, '.lilin-convert.json');
  const failed = () => fs.existsSync(state) && /most of the video is missing/.test(fs.readFileSync(state, 'utf8'));
  for (let i = 0; i < 150 && !failed(); i++) await new Promise((r) => setTimeout(r, 200));
  assert.ok(failed(), 'the reason is recorded');
  assert.ok(fs.existsSync(mkv));
  assert.equal(fs.existsSync(mkv.replace('.mkv', '.mp4')), false, 'no MP4 copy was made');
});

// Rick and Morty S07E03, Malcolm in the Middle S02E01: the pack downloaded again put an empty original back beside the MP4.
test('an empty original beside its whole MP4 copy goes; beside a broken one it stays', { timeout: 60000 }, async (t) => {
  const FFMPEG = process.env.FFMPEG || 'ffmpeg';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-hollow-twin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const good = path.join(dir, 'Show.S01E01.mkv'), bad = path.join(dir, 'Show.S01E02.mkv');
  try {
    execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=128x128:r=4:d=4', '-f', 'lavfi', '-i', 'anullsrc=d=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-y', good.replace('.mkv', '.mp4')]);
  } catch { t.skip('FFmpeg without libx264'); return; }
  fs.writeFileSync(bad.replace('.mkv', '.mp4'), 'not a video');
  for (const f of [good, bad]) { fs.writeFileSync(f, 'x'); fs.truncateSync(f, 64 * MB); }
  if (!isHollow(fs.statSync(good))) { t.skip('this disk has no sparse files'); return; }
  process.env.MIN_FREE_GB = '0';
  const convert = await import('../src/convert.js?hollow-twin');
  await convert.startConverter({ dataDir: dir, listCandidates: async () => [good, bad].map((file) => ({ file, deleteOriginal: true })) });
  for (let i = 0; i < 100 && fs.existsSync(good); i++) await new Promise((r) => setTimeout(r, 200));
  assert.equal(fs.existsSync(good), false, 'the empty one is gone');
  assert.ok(fs.existsSync(good.replace('.mkv', '.mp4')), 'its MP4 copy stays');
  await new Promise((r) => setTimeout(r, 500));
  assert.ok(fs.existsSync(bad), 'nothing whole to fall back on: left alone');
});
