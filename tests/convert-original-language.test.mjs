// A release with a dub first (Harry Potter S01: Italian, then English) gets its MP4 copy with the title's own language first.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

process.env.MIN_FREE_GB = '0';
const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const FFPROBE = process.env.FFPROBE || 'ffprobe';

for (const [original, expected] of [
  ['en', ['eng', 'eng', 'ita']],
  [null, ['ita', 'ita', 'eng']], // unknown: the release's own order
  ['sv', ['ita', 'ita', 'eng']], // not in the file
]) {
  test(`Italian first, made in ${original || 'an unknown language'}: ${expected.join(', ')}`, { timeout: 40000 }, async (t) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-original-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const mkv = path.join(dir, 'Show.S01E01.mkv'), mp4 = path.join(dir, 'Show.S01E01.mp4');
    try {
      await run(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=128x128:r=4:d=4',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=4',
        '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-g', '4', '-c:a', 'eac3',
        '-metadata:s:a:0', 'language=ita', '-metadata:s:a:1', 'language=eng', '-disposition:a:0', 'default', '-disposition:a:1', '0', '-y', mkv]);
    } catch { t.skip('FFmpeg without libx264'); return; }
    const convert = await import(`../src/convert.js?original-language-${original}`);
    await convert.startConverter({ dataDir: dir, listCandidates: async () => [{ file: mkv, deleteOriginal: false }], originalLanguage: async () => original });
    const deadline = Date.now() + 30000;
    while (!existsSync(mp4) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
    const { stdout } = await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-select_streams', 'a', mp4]);
    const audio = JSON.parse(stdout).streams;
    assert.deepEqual(audio.map((a) => a.tags.language), expected);
    assert.deepEqual(audio.map((a) => a.codec_name), ['aac', 'eac3', 'eac3']);
    assert.deepEqual(audio.map((a) => a.disposition.default), [1, 0, 0]);
  });
}
