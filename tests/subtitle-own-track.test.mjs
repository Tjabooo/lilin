// The video's own subtitle track beats downloads, also while a Play now video is still arriving,
// and a downloaded file that can't be lined up is swapped for another upload that can.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as subsync from '../src/subsync.js';

const hasFfmpeg = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-version']).status === 0;
const stamp = (t) => {
  const ms = Math.round(t * 1000);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
// Irregular lines over `length` seconds, so the timing can only match one way.
function srt(length, shift = 0, { from = 0, word = 'Line' } = {}) {
  const out = [];
  let t = 2;
  let n = 0;
  while (t < length - 4) {
    const dur = 1 + ((n * 7) % 5) * 0.4;
    if (t >= from) out.push(`${out.length + 1}\n${stamp(t + shift)} --> ${stamp(t + shift + dur)}\n${word} ${n}\n`);
    t += dur + 0.6 + ((n * 13) % 7) * 0.35;
    n++;
  }
  return out.join('\n');
}
// Scenes in another order: what a broadcast cut of the same episode looks like next to the release.
function otherCut(text) {
  const blocks = text.trim().split(/\n\n+/);
  const half = Math.floor(blocks.length / 2);
  const parse = (b) => b.split('\n');
  const first = blocks.slice(0, half).map(parse);
  const second = blocks.slice(half).map(parse);
  const shiftBlock = (b, d) => b.map((line, i) => (i === 1 ? line.replace(/(\d\d):(\d\d):(\d\d),(\d\d\d)/g, (_, h, m, s2, ms) => stamp(Number(h) * 3600 + Number(m) * 60 + Number(s2) + Number(ms) / 1000 + d)) : line));
  const len = 300;
  return [...second.map((b) => shiftBlock(b, -len / 2)), ...first.map((b) => shiftBlock(b, len / 2))].map((b) => b.join('\n')).join('\n\n');
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-own-'));
  subsync.initSubsync({ dataDir: dir, cacheDir: path.join(dir, 'cache') });
  return dir;
}
function makeVideo(dir, name, subs) {
  const src = path.join(dir, 'track.srt');
  fs.writeFileSync(src, subs);
  const out = path.join(dir, name);
  const r = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x36:r=5:d=300',
    '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-i', src, '-t', '300', '-map', '0:v', '-map', '1:a', '-map', '2:s',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-c:s', 'srt', '-metadata:s:s:0', 'language=eng', '-y', out]);
  assert.equal(r.status, 0, String(r.stderr));
  return out;
}

test('the video’s own track is used and replaces a downloaded file', { skip: !hasFfmpeg }, async () => {
  const dir = setup();
  const video = makeVideo(dir, 'Show.S01E01.mkv', srt(300));
  assert.deepEqual([...await subsync.embeddedLanguages(video)], ['en']);
  const side = path.join(dir, 'Show.S01E01.en.srt');
  fs.writeFileSync(side, otherCut(srt(300)));
  subsync.queueSync(side, path.join(dir, 'missing.mkv')); // downloaded while the video wasn't there yet
  assert.equal(subsync.stateOf(side).state, 'waiting');
  assert.equal(subsync.replaceable(side), true);
  assert.equal(await subsync.useOwnTrack(video, side, 'en'), side);
  assert.match(fs.readFileSync(side, 'utf8'), /00:00:02,000 --> /);
  assert.equal(subsync.stateOf(side).state, 'trusted');
  assert.equal(subsync.replaceable(side), false, 'an extracted track is final');
  assert.equal(await subsync.useOwnTrack(video, path.join(dir, 'Show.S01E01.sv.srt'), 'sv'), null, 'no Swedish track');
});

test('a track read from a downloading file is read again once the download is complete', { skip: !hasFfmpeg }, async () => {
  const dir = setup();
  const partial = makeVideo(dir, 'partial.mkv', srt(300).split('\n\n').slice(0, 20).join('\n\n'));
  const final = path.join(dir, 'Film.mkv');
  const side = path.join(dir, 'Film.en.srt');
  assert.equal(await subsync.useOwnTrack(partial, side, 'en', { growing: true }), side);
  const state = subsync.stateOf(side);
  assert.equal(state.growing, true);
  assert.equal(subsync.replaceable(side), true, 'a conversion may still replace a partial read');
  assert.equal(await subsync.refreshOwnTrack(side, partial, true), false, 'not again within two minutes');
  makeVideo(dir, 'Film.mkv', srt(300));
  assert.equal(await subsync.refreshOwnTrack(side, final, false), true);
  assert.equal(subsync.stateOf(side).growing, false);
  assert.ok(subsync.parseCues(fs.readFileSync(side, 'utf8')).length > 20);
});

test('the timing buttons during a download don’t stop the rest of the lines from coming (JJK E57)', { skip: !hasFfmpeg }, async () => {
  for (const steps of [[-0.5, 0.5], [-0.5]]) {
    const dir = setup();
    const partial = makeVideo(dir, 'partial.mkv', srt(300).split('\n\n').slice(0, 20).join('\n\n'));
    const side = path.join(dir, 'Film.en.srt');
    await subsync.useOwnTrack(partial, side, 'en', { growing: true });
    for (const s of steps) subsync.nudge(side, s);
    const moved = steps.length === 1;
    assert.equal(subsync.stateOf(side).growing, true, 'still read again after the buttons');
    assert.equal(subsync.stateOf(side).state, moved ? 'synced' : 'trusted');
    const final = makeVideo(dir, 'Film.mkv', srt(300));
    assert.equal(await subsync.refreshOwnTrack(side, final, false), true);
    const cues = subsync.parseCues(fs.readFileSync(side, 'utf8'));
    assert.ok(cues.length > 20);
    assert.equal(cues[0].start, moved ? 1.5 : 2, 'the viewer’s move is kept');
    assert.equal(subsync.stateOf(side).growing, false);
    if (moved) {
      assert.equal(subsync.undoSync(side).state, 'trusted');
      const back = subsync.parseCues(fs.readFileSync(side, 'utf8'));
      assert.equal(back[0].start, 2);
      assert.equal(back.length, cues.length, 'undo keeps the new lines');
    }
  }
});

test('a download made for another cut is swapped for an upload that fits', { skip: !hasFfmpeg }, async () => {
  const dir = setup();
  // The release has a Swedish track only, so the English download is checked against that.
  const words = srt(300, 0, { word: 'Rad' });
  const video = makeVideo(dir, 'Movie.mkv', words);
  spawnSync('ffmpeg', ['-v', 'error', '-i', video, '-map', '0', '-c', 'copy', '-metadata:s:s:0', 'language=swe', '-y', path.join(dir, 'Movie2.mkv')]);
  const movie = path.join(dir, 'Movie2.mkv');
  const side = path.join(dir, 'Movie2.en.srt');
  fs.writeFileSync(side, otherCut(srt(300)));
  let asked = 0;
  subsync.setOtherUploads(async () => { asked++; return [{ text: srt(300, 3.5), label: 'Movie.BluRay' }]; });
  subsync.queueSync(side, movie);
  for (let i = 0; i < 200 && ['queued', 'syncing'].includes(subsync.stateOf(side).state); i++) await new Promise((r) => setTimeout(r, 100));
  const s = subsync.stateOf(side);
  assert.equal(asked, 1);
  assert.equal(s.state, 'synced');
  assert.equal(s.replaced, true);
  assert.equal(s.canUndo, true);
  assert.match(fs.readFileSync(side, 'utf8'), /00:00:02,000 --> /, 'the other upload, moved 3.5 s earlier');
  subsync.setOtherUploads(null);
});

// What the MP4 conversion leaves of an original it deletes: the MP4 copy (no subtitle tracks) and the subtitle
// tracks + attachments in "<name>.subtitles.mks". With a Blu-ray picture track or an attachment ffmpeg can't name
// in it, ffmpeg takes the archive to start at its first line (a third of the real archives are like that).
function retire(dir, name, subs) {
  const src = makeVideo(dir, `${name}.src.mkv`, subs);
  const blob = path.join(dir, 'blob.bin');
  fs.writeFileSync(blob, Buffer.alloc(2000, 7));
  const mkv = path.join(dir, `${name}.mkv`);
  const ff = (args) => assert.equal(spawnSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y', ...args]).status, 0, args.join(' '));
  ff(['-i', src, '-map', '0', '-c', 'copy', '-attach', blob, '-metadata:s:t', 'mimetype=application/x-lilin-test', '-metadata:s:t', 'filename=blob.bin', mkv]);
  ff(['-i', mkv, '-map', '0:s', '-map', '0:t?', '-c', 'copy', '-f', 'matroska', path.join(dir, `${name}.subtitles.mks`)]);
  const mp4 = path.join(dir, `${name}.mp4`);
  ff(['-i', mkv, '-map', '0:v', '-map', '0:a', '-c', 'copy', mp4]);
  fs.rmSync(mkv);
  fs.rmSync(src);
  return mp4;
}

test('after the original is deleted, the saved .subtitles.mks still counts as the own track', { skip: !hasFfmpeg }, async () => {
  const dir = setup();
  const mp4 = retire(dir, 'Show.S01E03', srt(300)); // convert deleted the original; the MP4 copy has no subtitle tracks
  const out = path.join(dir, 'Show.S01E03.en.srt');
  assert.equal(await subsync.useOwnTrack(mp4, out, 'en'), out);
  assert.ok(fs.readFileSync(out, 'utf8').includes('Line 5'));
  // The archive holds subtitles only, so it "starts" at its first line (2.0 s here): the lines must keep their
  // own times, not come out early by that much (In the Mood for Love: every line 10.3 s early).
  assert.match(fs.readFileSync(out, 'utf8'), /^1\n00:00:02,000 --> /, 'the first line is still at 0:02');
  assert.deepEqual(subsync.parseCues(fs.readFileSync(out, 'utf8')).map((c) => c.start.toFixed(3)), subsync.parseCues(srt(300)).map((c) => c.start.toFixed(3)));
});

// A download checked against the archive's track must come out where that track really is.
test('a download is timed against the .subtitles.mks at its real times', { skip: !hasFfmpeg }, async () => {
  const dir = setup();
  const mp4 = retire(dir, 'Show.S01E04', srt(300, 0, { from: 40 })); // the first line at 0:40 or so
  const side = path.join(dir, 'Show.S01E04.sv.srt');
  fs.writeFileSync(side, srt(300, 0, { from: 40, word: 'Rad' })); // a Swedish download, already in sync
  subsync.queueSync(side, mp4);
  for (let i = 0; i < 200 && ['queued', 'syncing'].includes(subsync.stateOf(side).state); i++) await new Promise((r) => setTimeout(r, 50));
  const state = subsync.stateOf(side);
  assert.equal(state.state, 'ok', `left alone, not moved ${state.offset} s`);
  assert.match(state.reference, /embedded/);
});

// Makes a video with several subtitle tracks: [{ text, lang, forced, title }].
function makeTracks(dir, name, tracks) {
  const args = ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x36:r=5:d=300', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono'];
  tracks.forEach((t, i) => { const f = path.join(dir, `t${i}.srt`); fs.writeFileSync(f, t.text); args.push('-i', f); });
  args.push('-t', '300', '-map', '0:v', '-map', '1:a');
  tracks.forEach((t, i) => {
    args.push('-map', `${i + 2}:s`);
    if (t.lang) args.push(`-metadata:s:s:${i}`, `language=${t.lang}`);
    if (t.title) args.push(`-metadata:s:s:${i}`, `title=${t.title}`);
    args.push(`-disposition:s:${i}`, t.forced ? 'forced' : '0');
  });
  const out = path.join(dir, name);
  const r = spawnSync(process.env.FFMPEG || 'ffmpeg', [...args, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-c:s', 'srt', '-y', out]);
  assert.equal(r.status, 0, String(r.stderr));
  return out;
}
// n lines of plain English / Swedish dialogue.
const talk = (n, lines) => Array.from({ length: n }, (_, i) => `${i + 1}\n${stamp(2 + i * 1.5)} --> ${stamp(3 + i * 1.5)}\n${lines[i % lines.length]}\n`).join('\n');
const ENGLISH = ['I waited and waited, but you never came.', 'What do you think she would have said about that?', 'There is nothing you can do with them now.', 'We should have been there before it was too late.'];
const SWEDISH = ['Jag väntade och väntade men du kom aldrig.', 'Vad tror du att hon skulle ha sagt om det?', 'Det finns inget du kan göra med dem nu.', 'Vi borde ha varit där innan det var för sent.'];

test('a track with no language tag that reads as English is the English subtitles', { skip: !hasFfmpeg }, async () => {
  const dir = setup();
  // TrollHD's Gilmore Girls and MeGusta's packs: full subtitles, no language tag (the first one here is Swedish).
  const video = makeTracks(dir, 'Show.S02E16.mkv', [{ text: talk(180, SWEDISH) }, { text: talk(180, ENGLISH) }]);
  const out = path.join(dir, 'Show.S02E16.en.srt');
  assert.equal(await subsync.useOwnTrack(video, out, 'en'), out);
  assert.ok(fs.readFileSync(out, 'utf8').includes('I waited and waited'));
  assert.equal(subsync.stateOf(out).state, 'trusted');
  assert.equal(await subsync.useOwnTrack(video, path.join(dir, 'Show.S02E16.sv.srt'), 'sv'), null, 'other languages are never guessed');
});

test('a full track flagged forced is the subtitles, a real forced track is not', { skip: !hasFfmpeg }, async () => {
  const dir = setup();
  // Netflix marks the English track of a Korean show forced; HorribleSubs did it to its only track.
  const full = makeTracks(dir, 'Anime.01.mkv', [{ text: talk(200, ENGLISH), lang: 'eng', forced: true, title: 'English' }]);
  const out = path.join(dir, 'Anime.01.en.srt');
  assert.equal(await subsync.useOwnTrack(full, out, 'en'), out);
  assert.ok(subsync.parseCues(fs.readFileSync(out, "utf8")).length >= 190);
  assert.equal(await subsync.saveForcedTrack(full, 'en', path.join(dir, 'Anime.01.en.forced.srt')), null, 'never shown as the forced track while subtitles are off');
  // Only the odd foreign line: stays a forced track.
  const few = makeTracks(dir, 'Film.mkv', [{ text: talk(12, ENGLISH), lang: 'eng', forced: true }]);
  assert.equal(await subsync.useOwnTrack(few, path.join(dir, 'Film.en.srt'), 'en'), null);
  const forced = path.join(dir, 'Film.en.forced.srt');
  assert.equal(await subsync.saveForcedTrack(few, 'en', forced), forced);
  // Named forced or signs: never the full subtitles, however long.
  const signs = makeTracks(dir, 'Anime.02.mkv', [{ text: talk(200, ENGLISH), lang: 'eng', forced: true, title: 'Signs/Songs' }]);
  assert.equal(await subsync.useOwnTrack(signs, path.join(dir, 'Anime.02.en.srt'), 'en'), null);
});

test('a read that fails says so, so it is tried again', { skip: !hasFfmpeg }, async () => {
  const dir = setup();
  const video = makeVideo(dir, 'Broken.mkv', srt(300));
  const size = fs.statSync(video).size;
  await subsync.embeddedLanguages(video); // the tracks are known...
  const fd = fs.openSync(video, 'r+');
  fs.writeSync(fd, Buffer.alloc(size - 64), 0, size - 64, 64); // ...then the file turns to junk of the same size
  fs.closeSync(fd);
  await assert.rejects(subsync.useOwnTrack(video, path.join(dir, 'Broken.en.srt'), 'en'), (e) => e.retry === true);
});

test('a downloading file missing its first pieces still gives lines at their own times', { skip: !hasFfmpeg }, async () => {
  const dir = setup();
  const video = makeVideo(dir, 'Anime.01.mkv', srt(300));
  // Blank the first cluster, as when the torrent hasn't fetched the start yet (Overgeared E01 came out 2.0 s early).
  const buf = fs.readFileSync(video);
  const id = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);
  const a = buf.indexOf(id);
  const b = buf.indexOf(id, a + 4);
  assert.ok(a > 0 && b > a, 'two clusters');
  buf.fill(0, a, b);
  fs.writeFileSync(video, buf);
  const side = path.join(dir, 'Anime.01.en.srt');
  assert.equal(await subsync.useOwnTrack(video, side, 'en', { growing: true }), side);
  const want = new Set(subsync.parseCues(srt(300)).map((c) => c.start.toFixed(3)));
  const got = subsync.parseCues(fs.readFileSync(side, 'utf8'));
  assert.ok(got.length > 0);
  for (const c of got) assert.ok(want.has(c.start.toFixed(3)), `line at ${c.start} isn't one of the track's own times`);
});

// [a-S] Initial D: the English dialogue is tagged "jpn", the dub's signs "eng". Leon pressed Play now on 4th Stage
// E08 and got only the signs: the swap was only checked once the file was complete.
test('English dialogue tagged as another language is found while the video is still downloading', { skip: !hasFfmpeg }, async () => {
  const dir = setup();
  const signs = srt(300, 0, { word: 'SIGN' }).split('\n\n').slice(0, 8).join('\n\n');
  const said = ['I think we should go now', 'Where are you going tonight', 'That was the best race of my life', 'He is driving down the mountain again'];
  const dialogue = srt(300).replace(/Line (\d+)/g, (_, n) => `${said[n % said.length]}, and that is all ${n}`);
  fs.writeFileSync(path.join(dir, 'signs.srt'), signs);
  fs.writeFileSync(path.join(dir, 'dialogue.srt'), dialogue);
  const video = path.join(dir, 'partial.mkv');
  const r = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x36:r=5:d=300',
    '-i', path.join(dir, 'signs.srt'), '-i', path.join(dir, 'dialogue.srt'), '-t', '300', '-map', '0:v', '-map', '1:s', '-map', '2:s',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:s', 'srt', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:1', 'language=jpn', '-y', video]);
  assert.equal(r.status, 0, String(r.stderr));
  const side = path.join(dir, 'Initial D.en.srt');
  assert.equal(await subsync.useOwnTrack(video, side, 'en', { growing: true }), side);
  const text = fs.readFileSync(side, 'utf8');
  assert.match(text, /best race of my life/);
  assert.doesNotMatch(text, /SIGN/);
});

// Leon's 4th Stage E07: Play now read the file so early that the dialogue track held too few lines to tell, and the
// reads every two minutes after that kept taking the 8-line "eng" signs track until the episode was done.
test('a later read of a downloading video still finds English dialogue tagged as another language', { skip: !hasFfmpeg }, async () => {
  const dir = setup();
  const said = ['I think we should go now', 'Where are you going tonight', 'That was the best race of my life', 'He is driving down the mountain again'];
  const make = (name, dialogueLines) => {
    const signs = srt(300, 0, { word: 'SIGN' }).split('\n\n').slice(0, 8).join('\n\n');
    const dialogue = srt(300).replace(/Line (\d+)/g, (_, n) => `${said[n % said.length]}, and that is all ${n}`).split('\n\n').slice(0, dialogueLines).join('\n\n');
    fs.writeFileSync(path.join(dir, `${name}.signs.srt`), signs);
    fs.writeFileSync(path.join(dir, `${name}.dialogue.srt`), dialogue);
    const video = path.join(dir, `${name}.mkv`);
    const r = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x36:r=5:d=300',
      '-i', path.join(dir, `${name}.signs.srt`), '-i', path.join(dir, `${name}.dialogue.srt`), '-t', '300', '-map', '0:v', '-map', '1:s', '-map', '2:s',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:s', 'srt', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:1', 'language=jpn', '-y', video]);
    assert.equal(r.status, 0, String(r.stderr));
    return video;
  };
  const early = make('early', 10); // too few dialogue lines yet to tell
  const side = path.join(dir, 'Initial D E07.en.srt');
  assert.equal(await subsync.useOwnTrack(early, side, 'en', { growing: true }), side);
  assert.match(fs.readFileSync(side, 'utf8'), /SIGN/);
  const done = make('done', 300);
  assert.equal(await subsync.refreshOwnTrack(side, done, false), true);
  const text = fs.readFileSync(side, 'utf8');
  assert.match(text, /best race of my life/);
  assert.doesNotMatch(text, /SIGN/);
});
