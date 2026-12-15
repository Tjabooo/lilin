import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initSubsync, markTrusted, queueSync, stateOf, setWrongFilm, wrongFilm } from '../src/subsync.js';

const stamp = (t) => { const ms = Math.round(t * 1000); const p = (n, w = 2) => String(n).padStart(w, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
// Irregular, reproducible dialogue lines; another seed = another film.
function dialogue(offset, { n = 300, seed: s = 7 } = {}) {
  let seed = s, t = 30;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  return Array.from({ length: n }, (_, i) => {
    const len = 0.8 + rand() * 3.2; const start = t; t += len + 0.2 + rand() * 2.8;
    return `${i + 1}\n${stamp(start + offset)} --> ${stamp(start + len + offset)}\nLine ${i}\n`;
  }).join('\n');
}
const settle = async (srt) => {
  for (let i = 0; i < 400 && ['queued', 'syncing'].includes(stateOf(srt).state); i++) await new Promise((r) => setTimeout(r, 25));
};

// Oliver 2026-12-15: The Death of Robin Hood got the Swedish subtitles of Masters of the Universe (and English and
// Swedish files of two more films); the timing check left them in place as "unsure".
test('another film’s subtitles are set aside and reported, the right film’s are kept', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-wrong-film-'));
  try {
    const video = path.join(dir, 'Film.2026.mp4');
    const ref = path.join(dir, 'Film.2026.ar.srt');
    const wrong = path.join(dir, 'Film.2026.sv.srt');
    const right = path.join(dir, 'Film.2026.en.srt');
    fs.writeFileSync(video, '');
    fs.writeFileSync(ref, dialogue(0));
    fs.writeFileSync(wrong, dialogue(0, { seed: 4242 }));
    fs.writeFileSync(right, dialogue(2));
    initSubsync({ dataDir: dir });
    markTrusted(ref);
    const reported = [];
    setWrongFilm((srt, v, lang) => reported.push([path.basename(srt), lang]));
    queueSync(wrong, video);
    await settle(wrong);
    assert.equal(fs.existsSync(wrong), false, 'the wrong film’s file is gone from beside the video');
    assert.deepEqual(reported, [['Film.2026.sv.srt', 'sv']]);
    assert.equal(stateOf(wrong).state, null);
    queueSync(right, video);
    await settle(right);
    assert.equal(stateOf(right).state, 'synced');
    assert.ok(fs.existsSync(right));
    assert.deepEqual(reported.length, 1, 'the right one is not reported');
  } finally { setWrongFilm(null); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('while the video is still on its way, subtitles already checked against it are the reference', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-wrong-film-'));
  try {
    const video = path.join(dir, 'Film.2026.mkv'); // not here yet (Play now)
    const checked = path.join(dir, 'Film.2026.en.srt');
    const wrong = path.join(dir, 'Film.2026.sv.srt');
    fs.writeFileSync(checked, dialogue(0));
    fs.writeFileSync(wrong, dialogue(0, { seed: 991 }));
    initSubsync({ dataDir: dir });
    markTrusted(checked);
    const reported = [];
    setWrongFilm((srt) => reported.push(path.basename(srt)));
    queueSync(wrong, video);
    await settle(wrong);
    assert.deepEqual(reported, ['Film.2026.sv.srt']);
    assert.equal(fs.existsSync(wrong), false);
  } finally { setWrongFilm(null); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a weak match against bitmap captions or the sound alone is never called another film', () => {
  assert.equal(wrongFilm([{ kind: 'subtitles', reference: 'embedded eng bitmap track', z: 2, distinct: 1 }, { kind: 'audio', reference: 'audio', z: 2, distinct: 1 }]), false);
  assert.equal(wrongFilm([{ kind: 'subtitles', reference: 'embedded ara track', z: 2.9, distinct: 1.01 }]), true);
  assert.equal(wrongFilm([{ kind: 'subtitles', reference: 'embedded ara track', z: 7, distinct: 1.1 }]), false, 'a hard-to-time file of the right film');
});
