import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findDubSidecar, findSidecar, readSubtitle } from '../src/subtitles.js';

// ebi 2026-12-14: English subtitles over the dub read like the Japanese translation; dub captions win while it plays.
test('dub captions are found for the dub and never taken for the plain English track', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-dubcap-'));
  const video = path.join(dir, 'Show - 01.mp4');
  fs.writeFileSync(video, '');
  const cue = (t) => `1\n00:00:01,000 --> 00:00:02,000\n${t}\n`;
  assert.equal(findDubSidecar(video), null);
  fs.writeFileSync(path.join(dir, 'Show - 01.en.dub.srt'), cue('You weren\'t still asleep, were you?'));
  assert.equal(findSidecar(video, 'en'), path.join(dir, 'Show - 01.en.dub.srt')); // the only English there is
  fs.writeFileSync(path.join(dir, 'Show - 01.en.srt'), cue('Jinwoo, are you still asleep?!'));
  assert.equal(findSidecar(video, 'en'), path.join(dir, 'Show - 01.en.srt'));
  assert.equal(findDubSidecar(video), path.join(dir, 'Show - 01.en.dub.srt'));
  assert.match(await readSubtitle(video, 'en', { dub: true }), /weren.t still asleep/);
  assert.match(await readSubtitle(video, 'en'), /still asleep\?!/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Crunchyroll closed captions count as dub captions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-dubcap-'));
  const video = path.join(dir, 'Show.S02E01.mp4');
  fs.writeFileSync(path.join(dir, 'Show.S02E01.en.sdh.srt'), '1\n00:00:01,000 --> 00:00:02,000\n[phone vibrating]\n');
  assert.equal(findDubSidecar(video), path.join(dir, 'Show.S02E01.en.sdh.srt'));
  fs.rmSync(dir, { recursive: true, force: true });
});
