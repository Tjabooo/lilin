import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initSubsync, markTrusted, queueSync, stateOf } from '../src/subsync.js';

const stamp = (t) => { const ms = Math.round(t * 1000); const p = (n, w = 2) => String(n).padStart(w, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
// Irregular, reproducible dialogue lines, shifted by `offset` seconds.
function dialogue(offset, n = 300) {
  let seed = 7, t = 30;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  return Array.from({ length: n }, (_, i) => {
    const len = 0.8 + rand() * 3.2; const start = t; t += len + 0.2 + rand() * 2.8;
    return `${i + 1}\n${stamp(start + offset)} --> ${stamp(start + len + offset)}\nLine ${i}\n`;
  }).join('\n');
}

// A downloaded subtitle waiting for its timing check was replaced by the video's own track (the MP4 conversion
// finishing, or a new pick); the check then wrote the retimed download over the own track.
test('a timing check never writes over a file that was replaced while it ran', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-subsync-replaced-'));
  try {
    const video = path.join(dir, 'Show.S01E01.mp4');
    const srt = path.join(dir, 'Show.S01E01.en.srt');
    const ref = path.join(dir, 'Show.S01E01.sv.srt');
    fs.writeFileSync(video, '');
    fs.writeFileSync(ref, dialogue(0));
    fs.writeFileSync(srt, dialogue(3.5)); // the download, 3.5 s late
    initSubsync({ dataDir: dir });
    markTrusted(ref);
    queueSync(srt, video); // the check has read the file and is now working
    const own = `${dialogue(0, 320)}\n`;
    fs.writeFileSync(srt, own); // ... when the video's own track lands
    for (let i = 0; i < 200 && ['queued', 'syncing'].includes(stateOf(srt).state); i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal(fs.readFileSync(srt, 'utf8'), own);
    assert.equal(stateOf(srt).state, null, 'no record of a check that didn’t happen');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('without a replacement the check still fixes the file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-subsync-replaced-'));
  try {
    const video = path.join(dir, 'Show.S01E01.mp4');
    const srt = path.join(dir, 'Show.S01E01.en.srt');
    const ref = path.join(dir, 'Show.S01E01.sv.srt');
    fs.writeFileSync(video, '');
    fs.writeFileSync(ref, dialogue(0));
    fs.writeFileSync(srt, dialogue(3.5));
    initSubsync({ dataDir: dir });
    markTrusted(ref);
    queueSync(srt, video);
    for (let i = 0; i < 200 && ['queued', 'syncing'].includes(stateOf(srt).state); i++) await new Promise((r) => setTimeout(r, 25));
    const s = stateOf(srt);
    assert.equal(s.state, 'synced');
    assert.ok(Math.abs(s.offset + 3.5) < 0.05, `offset ${s.offset}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
