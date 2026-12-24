// Subtitle files a release ships as files of its own (RARBG's "Subs/<episode>/2_English.srt", a bare "English.srt"
// in a film's folder) are the video's subtitles: no OpenSubtitles download is spent on them, and they're there
// when the day's downloads are used up.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findSidecar, localLanguages, ensureSubtitle, readingOwn, setOwnTracks } from '../src/subtitles.js';

const stamp = (s) => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')},000`;
const srt = (n, line) => Array.from({ length: n }, (_, i) => `${i + 1}\n${stamp(i * 2)} --> ${stamp(i * 2 + 1)}\n${line(i)}`).join('\n\n');
const english = (n) => srt(n, (i) => `What is it that you want to do with the rest of this ${i}?`);
const englishSdh = (n) => srt(n, (i) => (i % 3 ? `What is it that you want to do with the rest of this ${i}?` : '[door slams]'));
const swedish = (n) => srt(n, (i) => `Vad är det du vill göra med resten av det här ${i}?`);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-release-subs-'));
const lines = (f) => (fs.readFileSync(f, 'utf8').match(/-->/g) || []).length;

test('a season pack’s Subs/<episode>/ files are used, the plain English one before the one for the hard of hearing', () => {
  const dir = tmp();
  const names = ['Show.S01E01.1080p.WEBRip.x265-RARBG', 'Show.S01E02.1080p.WEBRip.x265-RARBG'];
  for (const n of names) {
    fs.writeFileSync(path.join(dir, `${n}.mp4`), '');
    fs.mkdirSync(path.join(dir, 'Subs', n), { recursive: true });
  }
  const subs = path.join(dir, 'Subs', names[0]);
  fs.writeFileSync(path.join(subs, '2_English.srt'), english(300));
  fs.writeFileSync(path.join(subs, '3_English.srt'), englishSdh(420));
  fs.writeFileSync(path.join(subs, '4_English.srt'), english(12)); // forced only
  fs.writeFileSync(path.join(subs, '36_Swedish.srt'), swedish(300));
  fs.writeFileSync(path.join(subs, '9_German.srt'), english(300)); // not what its name says
  const video = path.join(dir, `${names[0]}.mp4`);
  assert.deepEqual([...localLanguages(video)].sort(), ['de', 'en', 'sv'], 'listed as saved before anything is copied');
  assert.equal(fs.existsSync(path.join(dir, `${names[0]}.en.srt`)), false);
  const en = findSidecar(video, 'en');
  assert.equal(en, path.join(dir, `${names[0]}.en.srt`));
  assert.equal(lines(en), 300, 'the plain English file');
  assert.equal(lines(findSidecar(video, 'sv')), 300);
  assert.equal(findSidecar(video, 'de'), null, 'English text under a German name is not German subtitles');
  assert.ok(fs.existsSync(path.join(subs, '2_English.srt')), 'the release’s file stays where it was');
  // The other episode has no files of its own: it must not take its neighbour's.
  assert.equal(findSidecar(path.join(dir, `${names[1]}.mp4`), 'en'), null);
});

test('a film alone in its folder takes Subs/English.srt or a bare English.srt beside it', () => {
  const a = tmp();
  fs.writeFileSync(path.join(a, 'Film.2015.1080p.BRRip.x264.AAC-ETRG.mp4'), '');
  fs.writeFileSync(path.join(a, 'English.srt'), english(900));
  const film = path.join(a, 'Film.2015.1080p.BRRip.x264.AAC-ETRG.mp4');
  assert.ok(localLanguages(film).has('en'));
  assert.equal(lines(findSidecar(film, 'en')), 900);

  const b = tmp();
  fs.writeFileSync(path.join(b, 'Other.Film.2015.1080p.BluRay.x264-JYK.mkv'), '');
  fs.mkdirSync(path.join(b, 'Subs'));
  fs.writeFileSync(path.join(b, 'Subs', 'English(SDH).srt'), englishSdh(1400));
  fs.writeFileSync(path.join(b, 'Subs', 'English.srt'), english(1000));
  fs.writeFileSync(path.join(b, 'Subs', 'Spanish.srt'), swedish(1000));
  assert.equal(lines(findSidecar(path.join(b, 'Other.Film.2015.1080p.BluRay.x264-JYK.mkv'), 'en')), 1000);
});

test('loose subtitle files in a folder with several videos belong to nobody', () => {
  const dir = tmp();
  for (const n of ['One.mp4', 'Two.mp4']) fs.writeFileSync(path.join(dir, n), '');
  fs.writeFileSync(path.join(dir, 'English.srt'), english(900));
  assert.equal(findSidecar(path.join(dir, 'One.mp4'), 'en'), null);
  assert.equal(localLanguages(path.join(dir, 'One.mp4')).has('en'), false);
  // The MP4 copy of the same video and a sample don't make it "several videos".
  const solo = tmp();
  for (const n of ['Film.mkv', 'Film.mp4', 'film-sample.mkv']) fs.writeFileSync(path.join(solo, n), '');
  fs.writeFileSync(path.join(solo, 'Film 2013 1080p EN.srt'), english(900));
  assert.equal(lines(findSidecar(path.join(solo, 'Film.mp4'), 'en')), 900);
});

test('a subtitle already beside the video is never replaced by a release file', () => {
  const dir = tmp();
  const video = path.join(dir, 'Film.mp4');
  fs.writeFileSync(video, '');
  fs.writeFileSync(path.join(dir, 'Film.en.srt'), english(500));
  fs.writeFileSync(path.join(dir, 'English.srt'), english(900));
  assert.equal(lines(findSidecar(video, 'en')), 500);
});

test('with the download limit used up, the release’s file is still found and nothing is downloaded', async () => {
  const dir = tmp();
  const video = path.join(dir, 'Film.mp4');
  fs.writeFileSync(video, '');
  setOwnTracks(null);
  await assert.rejects(ensureSubtitle(video, { title: 'Film' }, 'en', { download: false }), (e) => e.quota === true && e.status === 429);
  fs.writeFileSync(path.join(dir, 'English.srt'), english(900));
  const later = new Date(Date.now() + 5000); fs.utimesSync(dir, later, later); // coarse folder times (Windows CI) must not keep the cached listing
  assert.equal(await ensureSubtitle(video, { title: 'Film' }, 'en', { download: false }), path.join(dir, 'Film.en.srt'));
});

test('the video’s own track is used without a download, and a failed read is tried again', async (t) => {
  const dir = tmp();
  const video = path.join(dir, 'Show.S01E01.mkv');
  fs.writeFileSync(video, '');
  const out = path.join(dir, 'Show.S01E01.en.srt');
  let reads = 0;
  let broken = true;
  setOwnTracks({
    languages: async () => ['en'],
    use: async () => {
      reads++;
      if (broken) throw Object.assign(new Error('ffmpeg took longer than 5 min and was stopped'), { retry: true });
      fs.writeFileSync(out, english(400));
      return out;
    },
    replaceable: () => false,
  });
  t.after(() => setOwnTracks(null));
  // The read fails: no download is allowed, so there is nothing yet. It isn't written off as "has no track".
  await assert.rejects(ensureSubtitle(video, { title: 'Show' }, 'en', { download: false, patient: true }), (e) => e.quota === true);
  assert.equal(reads, 1);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  await assert.rejects(ensureSubtitle(video, { title: 'Show' }, 'en', { download: false, patient: true }), (e) => e.quota === true);
  assert.equal(reads, 1, 'not hammered: asked again after a while');
  t.mock.timers.tick(11 * 60 * 1000);
  broken = false;
  assert.equal(await ensureSubtitle(video, { title: 'Show' }, 'en', { download: false, patient: true }), out);
  assert.equal(reads, 2);
});

// A 24 GB film on a busy drive takes minutes to read: the viewer gets what's there (or a download) after a short
// wait, and the video's own track still lands when the read is done.
test('a viewer doesn’t wait for a slow read of the video’s own track; it arrives afterwards', async (t) => {
  const dir = tmp();
  const video = path.join(dir, 'Film.2000.2160p.mkv');
  fs.writeFileSync(video, '');
  const out = path.join(dir, 'Film.2000.2160p.en.srt');
  let finish;
  setOwnTracks({
    languages: async () => ['en'],
    use: () => new Promise((resolve) => { finish = () => { fs.writeFileSync(out, english(400)); resolve(out); }; }),
    replaceable: () => false,
  });
  t.after(() => setOwnTracks(null));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asked = ensureSubtitle(video, { title: 'Film' }, 'en', { download: false });
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(26_000);
  await assert.rejects(asked, (e) => e.quota === true, 'gave up waiting (a download would stand in here)');
  finish();
  await new Promise((r) => setImmediate(r));
  assert.equal(await ensureSubtitle(video, { title: 'Film' }, 'en', { download: false }), out);
});

// ebi 2026-12-24 (The Florida Project): downloaded subtitles were on, she pressed "Switch now", and the finished 9 GB
// file's own track took so long to read that the picture stood without any for half a minute.
test('a player gets the subtitles that are already saved at once, while the video’s own track is read', async (t) => {
  const dir = tmp();
  const video = path.join(dir, 'Film.2017.1080p.mkv');
  fs.writeFileSync(video, '');
  const out = path.join(dir, 'Film.2017.1080p.en.srt');
  fs.writeFileSync(out, english(300));
  let finish, reads = 0;
  setOwnTracks({
    languages: async () => ['en'],
    use: () => { reads++; return new Promise((resolve) => { finish = () => { fs.writeFileSync(out, english(400)); resolve(out); }; }); },
    replaceable: () => true,
  });
  t.after(() => setOwnTracks(null));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tick = () => new Promise((r) => setImmediate(r));
  let waited = null;
  ensureSubtitle(video, { title: 'Film' }, 'en', { download: false }).then((f) => { waited = f; });
  const asked = ensureSubtitle(video, { title: 'Film' }, 'en', { download: false, showNow: true });
  await tick();
  assert.ok(readingOwn(video, 'en'), 'the server knows better subtitles are on their way');
  t.mock.timers.tick(1600);
  assert.equal(await asked, out);
  assert.equal(lines(out), 300, 'the saved ones, for now');
  assert.equal(waited, null, 'without showNow (subtitles burned into a copy) the own track is still waited for');
  finish();
  await tick(); await tick();
  assert.equal(readingOwn(video, 'en'), null);
  assert.equal(waited, out);
  assert.equal(lines(out), 400);
  assert.equal(reads, 1, 'read once, however many ask');
});
