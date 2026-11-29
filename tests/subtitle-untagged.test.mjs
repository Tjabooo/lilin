import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findSidecar, localLanguages } from '../src/subtitles.js';

const stamp = (s) => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')},000`;
const english = (n) => Array.from({ length: n }, (_, i) => `${i + 1}\n${stamp(i * 2)} --> ${stamp(i * 2 + 1)}\nWhat is it that you want to do with the rest of this ${i}?`).join('\n\n');

test('an untagged English .srt from the release becomes the English subtitles', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-untagged-'));
  const video = path.join(dir, 'Show.S01E01.mp4');
  fs.writeFileSync(video, '');
  fs.writeFileSync(path.join(dir, 'Show.S01E01.srt'), english(300));
  assert.ok(localLanguages(video).has('en'));
  assert.equal(findSidecar(video, 'en'), path.join(dir, 'Show.S01E01.en.srt'));
  assert.ok(!fs.existsSync(path.join(dir, 'Show.S01E01.srt')));
});

test('a clearly fuller release file replaces a download, which is kept; a similar one does not', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-untagged-'));
  const a = path.join(dir, 'A.mp4');
  const b = path.join(dir, 'B.mp4');
  for (const v of [a, b]) fs.writeFileSync(v, '');
  fs.writeFileSync(path.join(dir, 'A.en.srt'), english(200));
  fs.writeFileSync(path.join(dir, 'A.srt'), english(300));
  fs.writeFileSync(path.join(dir, 'B.en.srt'), english(290));
  fs.writeFileSync(path.join(dir, 'B.srt'), english(300));
  findSidecar(a, 'en');
  findSidecar(b, 'en');
  assert.equal((fs.readFileSync(path.join(dir, 'A.en.srt'), 'utf8').match(/-->/g) || []).length, 300);
  assert.ok(fs.existsSync(path.join(dir, 'A.en.download.srt')));
  assert.equal((fs.readFileSync(path.join(dir, 'B.en.srt'), 'utf8').match(/-->/g) || []).length, 290);
  assert.ok(fs.existsSync(path.join(dir, 'B.srt')));
});

test('a download that only names the foreign language loses to a release file that translates it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-untagged-'));
  const v = path.join(dir, 'C.mp4');
  fs.writeFileSync(v, '');
  fs.writeFileSync(path.join(dir, 'C.en.srt'), `${english(290)}\n\n291\n00:20:00,000 --> 00:20:02,000\nÁLVARO [IN SPANISH]:\n`);
  fs.writeFileSync(path.join(dir, 'C.srt'), `${english(290)}\n\n291\n00:20:00,000 --> 00:20:02,000\n[IN SPANISH]\nFamily!\n`);
  findSidecar(v, 'en');
  assert.match(fs.readFileSync(path.join(dir, 'C.en.srt'), 'utf8'), /Family!/);
});

test('the forced track is served on its own, and never mixed into itself', async () => {
  const { readSubtitle } = await import('../src/subtitles.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-forced-'));
  const v = path.join(dir, 'D.mp4');
  fs.writeFileSync(v, '');
  fs.writeFileSync(path.join(dir, 'D.en.forced.srt'), '1\n00:00:05,000 --> 00:00:07,000\nFamily!\n');
  assert.match(await readSubtitle(v, 'en', { forced: true }), /Family!/);
  await assert.rejects(readSubtitle(v, 'en'), /aren’t on the server/);
});
