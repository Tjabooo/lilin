import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decodeSubtitle, normalizeSrt, sidecarLanguage } from '../src/subtitle-text.js';
import { findSidecar, readSubtitle, srtToVtt } from '../src/subtitles.js';
import { parseCues } from '../src/subsync.js';
import { SubDoctor } from '../src/subdoctor.js';

const cue = '1\r\n00:00:01,000 --> 00:00:02,500\r\nYippee-ki-yay, café\r\n';
const utf16be = (s) => { const b = Buffer.from(s, 'utf16le'); for (let i = 0; i < b.length; i += 2) [b[i], b[i + 1]] = [b[i + 1], b[i]]; return b; };

test('UTF-16 subtitles read with or without a byte-order mark', () => {
  const want = '1\n00:00:01,000 --> 00:00:02,500\nYippee-ki-yay, café\n';
  assert.equal(decodeSubtitle(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(cue, 'utf16le')])), want);
  assert.equal(decodeSubtitle(Buffer.concat([Buffer.from([0xfe, 0xff]), utf16be(cue)])), want);
  assert.equal(decodeSubtitle(Buffer.from(cue, 'utf16le')), want);
  assert.equal(decodeSubtitle(utf16be(cue)), want);
  assert.equal(decodeSubtitle(Buffer.from(`﻿${cue}`)), want);
});

test('a file that isn’t UTF-8 is read in its language’s old code page, line by line', () => {
  const polish = Buffer.from([0x5a, 0xb3, 0x6f, 0x9c, 0xe6]); // "Złość" in windows-1250
  assert.equal(decodeSubtitle(polish, 'pl'), 'Złość');
  assert.equal(decodeSubtitle(Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]), 'ru'), 'Привет');
  assert.equal(decodeSubtitle(Buffer.from([0x63, 0x61, 0x66, 0xe9])), 'café', 'no language: Windows-1252');
  // UTF-8 with one pasted-in Windows-1252 line keeps the UTF-8 lines' accents.
  const mixed = Buffer.concat([Buffer.from('Där är du.\n'), Buffer.from([0x52, 0xe9, 0x73, 0x75, 0x6d, 0xe9])]);
  assert.equal(decodeSubtitle(mixed, 'sv'), 'Där är du.\nRésumé');
  // A real replacement character in a UTF-8 file is no reason to read the rest as Windows-1252.
  assert.equal(decodeSubtitle(Buffer.from('Ö�Ä')), 'Ö�Ä');
});

test('the language a sidecar name gives', () => {
  assert.equal(sidecarLanguage('Movie.pl.srt'), 'pl');
  assert.equal(sidecarLanguage('Movie.zh-CN.sdh.srt'), 'zh-cn');
  assert.equal(sidecarLanguage('Movie.en.2.srt'), 'en');
  assert.equal(sidecarLanguage('Movie.srt'), '');
});

const stamp = (s) => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')},000`;
const english = (n) => Array.from({ length: n }, (_, i) => `${i + 1}\r\n${stamp(i * 5)} --> ${stamp(i * 5 + 1)}\r\nWhat is it that you want to do with the rest of this ${i}?`).join('\r\n\r\n');

// Die Hard's "Judas" release ships its English subtitles as UTF-16: never adopted, and the doctor would have set it aside.
test('a UTF-16 release subtitle is adopted, served and not called unreadable', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-utf16-'));
  try {
    const video = path.join(dir, 'Die.Hard.BluRay.1080p.x264.5.1.Judas.mp4');
    fs.writeFileSync(video, '');
    fs.writeFileSync(path.join(dir, 'Die.Hard.BluRay.1080p.x264.5.1.Judas.srt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(english(300), 'utf16le')]));
    const srt = findSidecar(video, 'en');
    assert.equal(path.basename(srt), 'Die.Hard.BluRay.1080p.x264.5.1.Judas.en.srt');
    assert.match(await readSubtitle(video, 'en'), /rest of this 299\?/);
    assert.equal(parseCues(decodeSubtitle(fs.readFileSync(srt))).length, 300);
    const doctor = new SubDoctor({ dataDir: null, parseCues, duration: async () => 30 * 60, infoFor: () => ({ tmdbId: 1 }), log: () => {} });
    assert.deepEqual(await doctor.check(video, 'v', srt), { status: 'ok' });
    assert.ok(fs.existsSync(srt), 'kept where it is');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Real files on the server: Eureka S01E01 and JAG S01E01 end with tvsubtitles.net's ad stuck to the last line, Journey
// to the West (2013) numbers repeated lines "156.1" with no blank line, Oldboy writes a timing without milliseconds.
test('cues without blank lines between them, odd times and ads stuck to the last line', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-srt-shape-'));
  try {
    const video = path.join(dir, 'Eureka.S01E01.mp4');
    fs.writeFileSync(video, '');
    fs.writeFileSync(path.join(dir, 'Eureka.S01E01.en.srt'), [
      '1', '00:00:53,572 --> 00:00:54,869', 'Walter?', '',
      '156', '00:18:08,166 --> 00:18:12,874', "I'll go!", '156.1', '00:18:22,080 --> 00:18:25,152', "I'll go again!", '',
      '157', '00:20:00,000 --> 00:20:01,000', '3', '',
      '158', '01:58:00 --> 01:59:00', 'No milliseconds', '',
      '1294', '01:23:13,774 --> 01:23:15,503', 'Jo, call Henry.', '9999', '00:00:0,500 --> 00:00:2,00',
      '<font color="#ffff00" size=14>www.tvsubtitles.net</font>', '',
    ].join('\r\n'));
    const vtt = srtToVtt(await readSubtitle(video, 'en'));
    assert.match(vtt, /00:18:08\.166 --> 00:18:12\.874\nI'll go!\n\n/, 'the next cue’s number is not shown as text');
    assert.match(vtt, /00:18:22\.080 --> 00:18:25\.152\nI'll go again!/);
    assert.match(vtt, /00:20:00\.000 --> 00:20:01\.000\n3\n/, 'a line that is only a number stays');
    assert.match(vtt, /01:58:00\.000 --> 01:59:00\.000\nNo milliseconds/);
    assert.match(vtt, /Jo, call Henry\./, 'the last line stays when the ad goes');
    assert.doesNotMatch(vtt, /tvsubtitles|9999/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an arrow inside a line doesn’t end the cue in WebVTT', () => {
  const vtt = srtToVtt('1\n00:00:01,000 --> 00:00:02,000\n"beast people" --> "beastkin"\n');
  assert.match(vtt, /00:00:01\.000 --> 00:00:02\.000\n"beast people" --&gt; "beastkin"/);
});

test('normalizeSrt leaves text that has no SRT timings alone', () => {
  assert.equal(normalizeSrt('WEBVTT\n\n00:01.000 --> 00:02.000\nHi'), 'WEBVTT\n\n00:01.000 --> 00:02.000\nHi');
});
