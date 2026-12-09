// Title doctor (src/title-doctor.js, public/title-doctor.js): which copies belong to a title, what is gathered about
// each one (from stand-ins for the converter, subsync, the subtitle doctor and credits.js), and the sheet's words.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTitleDoctor, pickCopies, sidecarsOf } from '../src/title-doctor.js';
import { initCredits, storedMarkers } from '../src/credits.js';
import { attention, timingWords, doctorQuery, langName } from '../public/title-doctor.js';

const film = (id, extra = {}) => ({ id, file: `${id}.mp4`, season: null, tmdbId: 603, versionKey: 'film:603', size: 10, ...extra });
const episode = (id, season, ep, extra = {}) => ({ id, file: `${id}.mkv`, season, episode: ep, show: 'tmdb-1399', versionKey: `ep:tmdb-1399:${season}:${ep}`, size: 5, ...extra });

test('the copies of a title: every version of a film, every episode of a show, mine and other people’s', () => {
  const view = {
    items: [
      { ...film('matrix-4k', { size: 60 }), versions: [film('matrix-4k', { size: 60 }), film('matrix-1080', { size: 9 })] }, // collapsed, as the library sends it
      film('other-film', { tmdbId: 11, versionKey: 'film:11' }),
      film('maybe-matrix', { movieAmbiguous: true, versionKey: 'film:matrix:1999' }), // could be either Matrix film: versions go by its name
      episode('got-s1e2', 1, 2), episode('got-s1e1', 1, 1),
      { id: 'home-video', file: 'home.mp4', season: null, size: 1 },
    ],
    server: [film('matrix-720', { size: 3 }), episode('got-s2e1', 2, 1), episode('unmatched-s1e1', 1, 1, { show: 'name-thing', versionKey: 'ep:name-thing:1:1' })],
    shows: [{ id: 'tmdb-1399', tmdbId: 1399, title: 'Game of Thrones' }, { id: 'name-thing', tmdbId: null, title: 'Thing' }],
  };
  const ids = (q) => pickCopies(view, q).map((c) => `${c.item.id}${c.mine ? '' : '*'}`);
  assert.deepEqual(ids({ type: 'movie', tmdbId: '603' }), ['matrix-4k', 'matrix-1080', 'matrix-720*'], 'best first; * = not in the owner’s library; the ambiguous file isn’t claimed');
  assert.deepEqual(ids({ type: 'tv', tmdbId: 1399 }), ['got-s1e1', 'got-s1e2', 'got-s2e1*'], 'in episode order');
  assert.deepEqual(ids({ type: 'tv', tmdbId: 1399, show: 'name-thing' }), ['got-s1e1', 'got-s1e2', 'got-s2e1*'], 'the TMDB id wins when it matches');
  assert.deepEqual(ids({ show: 'name-thing' }), ['unmatched-s1e1*'], 'a show TMDB doesn’t know, by its library id');
  assert.deepEqual(ids({ type: 'tv', tmdbId: 5, show: 'name-thing' }), ['unmatched-s1e1*'], 'the library id when the TMDB id matches nothing');
  assert.deepEqual(ids({ file: 'matrix-1080' }), ['matrix-4k', 'matrix-1080', 'matrix-720*'], 'one file brings its other versions');
  assert.deepEqual(ids({ file: 'home-video' }), ['home-video']);
  assert.deepEqual(ids({ type: 'movie', tmdbId: 999 }), []);
  assert.deepEqual(ids({}), []);
  assert.deepEqual(ids({ type: 'movie', tmdbId: 'x; drop' }), []);
});

function tree() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-title-doctor-'));
  const put = (name, text = 'x') => { const p = path.join(dir, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  return { dir, put };
}

test('subtitle files beside a video are listed as they are, and nothing is touched', () => {
  const { dir, put } = tree();
  const video = put('Film (2020)/Film.2020.1080p.mkv');
  for (const n of ['Film.2020.1080p.en.srt', 'Film.2020.1080p.en.forced.srt', 'Film.2020.1080p.sv.ai.srt', 'Film.2020.1080p.en.sdh.srt', 'Film.2020.1080p.pt-br.srt',
    'Film.2020.1080p.en.lilin-tmp.srt', 'Film.2020.1080p.srt', 'Film.2020.1080p.nfo', 'Film.2020.1080p.commentary.srt', 'Other.Film.en.srt']) put(`Film (2020)/${n}`, '1\n00:00:01,000 --> 00:00:02,000\nHi\n');
  const before = fs.readdirSync(path.join(dir, 'Film (2020)')).sort();
  const found = sidecarsOf(video);
  assert.deepEqual(found.map((s) => [s.name.replace('Film.2020.1080p.', ''), s.lang, s.main, s.forced, s.ai, s.sdh]), [
    ['en.srt', 'en', true, false, false, false],
    ['en.forced.srt', 'en', false, true, false, false],
    ['en.sdh.srt', 'en', false, false, false, true],
    ['pt-br.srt', 'pt-br', true, false, false, false],
    ['sv.ai.srt', 'sv', false, false, true, false],
  ], 'a file still being written, an untagged one and another film’s are left out');
  assert.ok(found.every((s) => s.size > 0 && s.path.startsWith(dir)));
  assert.deepEqual(fs.readdirSync(path.join(dir, 'Film (2020)')).sort(), before, 'nothing renamed or adopted');
  assert.deepEqual(sidecarsOf(path.join(dir, 'nowhere', 'x.mkv')), []);
});

// Stand-ins for the parts the doctor reads from. `conv` mimics convert.js for one converted film: an MKV release,
// its MP4 copy (the listed file), a stereo-sound copy and an H.264 copy in the cache.
function clinic({ fix = true, h264 = true, jobs = { active: [], queued: [], failures: [] }, failures = {}, timings = {}, notes = {}, marks = {}, aniskip = null, enabled = true } = {}) {
  const { dir, put } = tree();
  const release = put('media/Dune (2021)/Dune.2021.2160p.mkv', 'r'.repeat(900));
  const listed = put('media/Dune (2021)/Dune.2021.2160p.mp4', 'm'.repeat(700));
  const srt = put('media/Dune (2021)/Dune.2021.2160p.en.srt');
  const fixed = path.join(dir, 'cache', 'abc.mp4'), small = path.join(dir, 'cache', 'abc-h264.mp4');
  if (fix) put('cache/abc.mp4', 'f'.repeat(600));
  if (h264) put('cache/abc-h264.mp4', 'h'.repeat(300));
  const raw = put('media/Raw/Raw.Film.mkv', 'q'.repeat(100)); // not converted yet
  const files = { dune: listed, raw, gone: path.join(dir, 'media', 'gone.mp4') };
  const calls = { probe: [], aniskip: [] };
  const exists = (f) => fs.existsSync(f);
  const converter = {
    needsConversion: (f) => f.endsWith('.mkv'),
    originalFor: (f) => (f.endsWith('.mkv') ? f : f === listed ? release : null),
    fixPath: (f) => (f === listed ? fixed : null),
    h264Path: (f) => (f === listed ? small : null),
    preferConverted: (f, { browser = false, hevc = false } = {}) => (f !== listed || !browser ? f : !hevc && exists(small) ? small : exists(fixed) ? fixed : f),
    jobFiles: () => jobs,
    failureOf: (f) => failures[path.basename(f)] || null,
    converterStatus: () => ({ enabled, reason: enabled ? null : 'ffmpeg wasn’t found', queued: jobs.queued.length }),
    probeDetails: async (f) => { calls.probe.push(path.basename(f)); if (f === raw) throw new Error('unreadable'); return { container: 'test', duration: 100, video: { codec: 'hevc' }, audio: [], subtitles: [] }; },
  };
  const doctor = createTitleDoctor({
    library: async (user) => ({ items: [{ id: 'dune', season: null, tmdbId: 438631, versionKey: 'film:438631', versionLabel: '4K · WEB-DL', versionQuality: '2160p', size: 700, added: 5, title: 'Dune' }],
      server: user?.id === 1 ? [{ id: 'raw', season: null, title: 'Raw Film', size: 100 }] : [], shows: [] }),
    source: (id) => { if (!files[id]) throw Object.assign(new Error('Invalid file.'), { status: 400 }); return files[id]; },
    converter,
    timing: (s) => timings[path.basename(s)] || { state: null, canSync: true, canUndo: false },
    subDoctor: (f) => notes[path.basename(f)] || null,
    markers: (f) => marks[path.basename(f)] ?? null,
    aniskip: async (f) => { calls.aniskip.push(path.basename(f)); return aniskip; },
    holders: (f) => (f === listed ? ['Oliver', 'ebi'] : []),
    subtitlesOn: () => true,
  });
  return { doctor, calls, release, listed, srt, raw };
}

test('one copy: its files, who is sent which, the subtitles beside it and who has it', async () => {
  const { doctor, listed } = clinic({
    timings: { 'Dune.2021.2160p.en.srt': { state: 'synced', offset: -1.25, parts: 1, manual: 0, error: null, at: 77, canSync: true, canUndo: true } },
    notes: { 'Dune.2021.2160p.mp4': { status: 'ok', at: 123, note: 'replaced by a better upload', video: 'x', srt: 'y' } },
    marks: { 'Dune.2021.2160p.mkv': { duration: 9000, intro: null, credits: { at: 8700, from: 'chapter' }, recap: null, compared: { intro: 0, credits: 0 } } },
  });
  const r = await doctor.report({ type: 'movie', tmdbId: 438631 }, { id: 2 });
  assert.equal(r.kind, 'movie'); assert.equal(r.title, 'Dune'); assert.equal(r.subtitlesOn, true);
  assert.deepEqual(r.converter, { enabled: true, reason: null, queued: 0 });
  assert.equal(r.copies.length, 1);
  const c = r.copies[0];
  assert.equal(c.path, listed); assert.equal(c.name, 'Dune.2021.2160p.mp4'); assert.equal(c.mine, true); assert.equal(c.label, '4K · WEB-DL');
  assert.deepEqual(c.holders, ['Oliver', 'ebi']);
  assert.deepEqual(c.files.map((f) => [f.role, f.name, f.size]), [['original', 'Dune.2021.2160p.mkv', 900], ['mp4', 'Dune.2021.2160p.mp4', 700], ['sound', 'abc.mp4', 600], ['h264', 'abc-h264.mp4', 300]]);
  assert.deepEqual(c.plays, { tv: 'mp4', browser: 'sound', noHevc: 'h264' }, 'TVs the MP4 copy, HEVC browsers the stereo copy, Firefox the H.264 copy');
  assert.deepEqual(c.conversion, { waiting: false, state: null, kind: null, percent: null, error: null, failedAt: null, retryAt: null });
  assert.equal(c.subtitles.length, 1);
  assert.equal(c.subtitles[0].lang, 'en'); assert.equal(c.subtitles[0].path, undefined, 'the sheet gets names, not more paths');
  assert.deepEqual(c.subtitles[0].timing, { state: 'synced', offset: -1.25, manual: 0, parts: 1, error: null, at: 77, growing: false, canSync: true, canUndo: true });
  assert.deepEqual(c.subDoctor, { status: 'ok', note: 'replaced by a better upload', at: 123 });
  assert.deepEqual(c.markers.credits, { at: 8700, from: 'chapter' }, 'marks are kept under the release the copy was made from');
});

test('without the cache copies every screen gets the MP4; an unconverted file waits; jobs and failures show', async () => {
  const plain = await clinic({ fix: false, h264: false }).doctor.report({ type: 'movie', tmdbId: 438631 }, { id: 2 });
  assert.deepEqual(plain.copies[0].plays, { tv: 'mp4', browser: 'mp4', noHevc: 'mp4' });
  assert.deepEqual(plain.copies[0].files.map((f) => f.role), ['original', 'mp4']);

  const c1 = clinic();
  const busy = clinic({ jobs: { active: [{ file: c1.raw.replace(c1.raw, 'x'), kind: 'mp4', slot: { percent: 5 } }], queued: [], failures: [] } });
  const jobs = { active: [{ file: busy.raw, kind: 'mp4', slot: { percent: 41.6 } }], queued: [{ file: busy.listed, kind: 'h264' }], failures: [] };
  const run = clinic({ jobs });
  jobs.active[0].file = run.raw; jobs.queued[0].file = run.listed;
  const r = await run.doctor.report({ file: 'raw' }, { id: 1 });
  const raw = r.copies[0];
  assert.equal(raw.mine, false, 'on the server, in nobody’s library');
  assert.deepEqual(raw.holders, []);
  assert.deepEqual(raw.files.map((f) => [f.role, f.name]), [['original', 'Raw.Film.mkv']], 'not converted yet: the release is all there is');
  assert.deepEqual(raw.plays, { tv: 'original', browser: 'original', noHevc: 'original' });
  assert.equal(raw.conversion.waiting, true); assert.equal(raw.conversion.state, 'converting'); assert.equal(raw.conversion.kind, 'mp4'); assert.equal(raw.conversion.percent, 41.6);
  const dune = (await run.doctor.report({ type: 'movie', tmdbId: 438631 }, { id: 1 })).copies[0];
  assert.equal(dune.conversion.state, 'queued'); assert.equal(dune.conversion.kind, 'h264');

  const failed = await clinic({ failures: { 'Dune.2021.2160p.mkv': { error: 'ffmpeg: Invalid data found', at: 99, retryAt: null } }, enabled: false }).doctor.report({ file: 'dune' }, { id: 2 });
  assert.equal(failed.copies[0].conversion.error, 'ffmpeg: Invalid data found'); assert.equal(failed.copies[0].conversion.failedAt, 99);
  assert.deepEqual(failed.converter, { enabled: false, reason: 'ffmpeg wasn’t found', queued: 0 });
  assert.deepEqual((await clinic().doctor.report({ type: 'movie', tmdbId: 1 }, { id: 2 })).copies, [], 'a title with nothing on the server');
});

test('opening a copy reads its streams once asked, and asks AniSkip only when Lilin has no marks of its own', async () => {
  const own = { duration: 1400, intro: { start: 30, end: 110, from: 'episodes' }, credits: { at: 1300, from: 'picture' }, recap: null, compared: { intro: 2, credits: 2 } };
  const a = clinic({ marks: { 'Dune.2021.2160p.mkv': own }, aniskip: { intro: { start: 1, end: 90 } } });
  assert.deepEqual(a.calls.probe, [], 'the report itself probes nothing');
  await a.doctor.report({ file: 'dune' }, { id: 2 });
  assert.deepEqual(a.calls.probe, []);
  const d = await a.doctor.details('dune');
  assert.deepEqual(a.calls.probe.sort(), ['Dune.2021.2160p.mkv', 'Dune.2021.2160p.mp4'], 'the copy and the release it came from');
  assert.equal(d.file.name, 'Dune.2021.2160p.mp4'); assert.equal(d.release.name, 'Dune.2021.2160p.mkv');
  assert.deepEqual(d.markers, own); assert.equal(d.aniskip, null); assert.deepEqual(a.calls.aniskip, []);

  const b = clinic({ aniskip: { intro: { start: 1, end: 90 }, credits: 1290, recap: null } });
  const viaAniskip = await b.doctor.details('dune');
  assert.deepEqual(b.calls.aniskip, ['Dune.2021.2160p.mkv']);
  assert.deepEqual(viaAniskip.aniskip, { intro: { start: 1, end: 90 }, credits: 1290, recap: null });
  assert.equal((await clinic({ aniskip: { intro: null, credits: null, recap: null } }).doctor.details('dune')).aniskip, null);

  const raw = await clinic().doctor.details('raw');
  assert.equal(raw.file, null, 'a file ffprobe can’t read: said so, not an error');
  assert.equal(raw.release, null);
  await assert.rejects(() => clinic().doctor.details('gone'), (e) => e.status === 404);
  await assert.rejects(() => clinic().doctor.details('../../etc/passwd'), (e) => e.status === 400, 'ids go through the library’s own path check');
});

test('stored intro, recap and credits marks say where they came from', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-title-doctor-credits-'));
  const entry = (extra) => ({ key: 'k', tok: 'k', duration: 1400, chapter: null, intro: null, recap: null, marks: [], vs: {}, ivs: {}, ifar: {}, itpl: {}, rvs: {}, roll: {}, ...extra });
  fs.writeFileSync(path.join(dir, '.lilin-credits.json'), JSON.stringify({ files: {
    '/m/chapters.mkv': entry({ chapter: 1290.5, intro: { start: 60, end: 150 }, recap: { start: 0, end: 45 } }),
    '/m/matched.mkv': entry({ vs: { 'a|/m/e2': 1301.2, 'b|/m/e3': 1300.1, 'c|/m/e4': null }, ivs: { 'a|/m/e2': { start: 31, end: 118 }, 'b|/m/e3': { start: 30, end: 120 } }, recapAt: { start: 2, end: 50 } }),
    '/m/rolled.mkv': entry({ vs: { 'a|/m/e2': 1301.2 }, roll: { '1301.2': 1288 }, itpl: { t1: { start: 200, end: 290 } } }),
    '/m/nothing.mkv': entry({ vs: { 'a|/m/e2': null }, ivs: { 'a|/m/e2': null } }),
  } }));
  initCredits({ dataDir: dir });
  assert.equal(storedMarkers('/m/never-seen.mkv'), null, 'nobody has looked at it');
  assert.deepEqual(storedMarkers('/m/chapters.mkv'), { duration: 1400, intro: { start: 60, end: 150, from: 'chapter' }, credits: { at: 1290.5, from: 'chapter' }, recap: { start: 0, end: 45, from: 'chapter' }, compared: { intro: 0, credits: 0 } });
  const matched = storedMarkers('/m/matched.mkv');
  assert.deepEqual(matched.intro, { start: 31, end: 118, from: 'episodes' }, 'the part both neighbours agree on');
  assert.deepEqual(matched.credits, { at: 1301.2, from: 'episodes' }, 'the later of the two matches');
  assert.deepEqual(matched.recap, { start: 2, end: 50, from: 'episodes' });
  assert.deepEqual(matched.compared, { intro: 2, credits: 3 });
  const rolled = storedMarkers('/m/rolled.mkv');
  assert.deepEqual(rolled.credits, { at: 1288, from: 'picture' }, 'moved to where the roll starts in the picture');
  assert.deepEqual(rolled.intro, { start: 200, end: 290, from: 'theme' });
  const none = storedMarkers('/m/nothing.mkv');
  assert.equal(none.intro, null); assert.equal(none.credits, null); assert.equal(none.recap, null);
  assert.deepEqual(none.compared, { intro: 1, credits: 1 }, 'looked for, not found');
  initCredits({});
});

// ---------- the sheet's words (public/title-doctor.js) ----------
test('what needs a look on a copy', () => {
  const fine = { conversion: { state: null, waiting: false, error: null }, subtitles: [{ lang: 'en', main: true, forced: false, timing: { state: 'ok' } }], subDoctor: { status: 'ok' } };
  assert.deepEqual(attention(fine, { subtitlesOn: true }), []);
  const kinds = (copy, ctx = { subtitlesOn: true }) => attention(copy, ctx).map((f) => `${f.kind}:${f.text}`);
  assert.deepEqual(kinds({ ...fine, conversion: { error: 'boom' } }), ['bad:Couldn’t be made playable']);
  assert.deepEqual(kinds({ ...fine, conversion: { state: 'converting', percent: 41.6 } }), ['busy:Being made playable · 42%']);
  assert.deepEqual(kinds({ ...fine, conversion: { state: 'queued' } }), ['busy:Waiting to be made playable']);
  assert.deepEqual(kinds({ ...fine, conversion: { waiting: true } }), ['busy:Waiting to be made playable']);
  assert.deepEqual(kinds({ ...fine, subtitles: [] }), ['warn:No English subtitles']);
  assert.deepEqual(kinds({ ...fine, subtitles: [{ lang: 'en', forced: true, timing: {} }, { lang: 'sv', timing: {} }], subDoctor: { status: 'missing' } }), ['warn:No English subtitles'], 'said once, not twice');
  assert.deepEqual(kinds({ ...fine, subtitles: [] }, { subtitlesOn: false }), [], 'no subtitle service: nothing to miss');
  assert.deepEqual(kinds({ ...fine, subtitles: [{ lang: 'en', timing: { state: 'unsure' } }] }), ['warn:Subtitle timing unsure']);
  assert.deepEqual(kinds({ ...fine, subDoctor: { status: 'short' } }), ['warn:Subtitles stop long before the video ends']);
  assert.deepEqual(kinds({ ...fine, subDoctor: { status: 'waiting' } }), []);
});

test('a subtitle file’s timing in words', () => {
  assert.equal(timingWords(null), 'Timing not checked');
  assert.equal(timingWords({ state: null }), 'Timing not checked');
  assert.equal(timingWords({ state: 'trusted' }), 'From the video itself, already in time');
  assert.equal(timingWords({ state: 'synced', offset: -1.26, parts: 1 }), 'Timing fixed (-1.3 s)');
  assert.equal(timingWords({ state: 'synced', offset: 2, parts: 1 }), 'Timing fixed (+2 s)');
  assert.equal(timingWords({ state: 'synced', offset: 2, parts: 3 }), 'Timing fixed, in 3 parts');
  assert.equal(timingWords({ state: 'ok' }), 'Timing checked: fine');
  assert.equal(timingWords({ state: 'unsure' }), 'Timing checked, but Lilin wasn’t sure');
  assert.equal(timingWords({ state: 'failed', error: 'no speech found' }), 'Timing check failed: no speech found');
  assert.equal(timingWords({ state: 'queued' }), 'Timing check under way');
  assert.equal(timingWords({ state: 'undone' }), 'Timing fix undone by hand');
  assert.equal(timingWords({ state: 'ok', manual: -0.5 }), 'Timing checked: fine · nudged by hand -0.5 s');
});

test('the question a title page asks, and language names', () => {
  const q = (c) => doctorQuery(c).toString();
  assert.equal(q({ t: { id: 603 }, tv: false, file: () => ({ id: 'abc', kind: 'lib' }) }), 'type=movie&tmdbId=603&file=abc');
  assert.equal(q({ t: { id: 1399 }, tv: true, showId: 'tmdb-1399', file: () => null }), 'type=tv&tmdbId=1399&show=tmdb-1399');
  assert.equal(q({ t: { id: null }, tv: true, showId: 'name-thing' }), 'show=name-thing');
  assert.equal(q({ t: { id: null }, tv: false, file: () => ({ id: 'abc', kind: 'lib' }) }), 'file=abc');
  assert.equal(q({ t: { id: 603 }, tv: false, file: () => ({ id: 'hash', kind: 'dl' }) }), 'type=movie&tmdbId=603', 'a download isn’t a library file yet');
  assert.equal(q({ t: { id: 603 }, tv: false, file: () => null }), 'type=movie&tmdbId=603');
  assert.equal(langName('eng'), 'English'); assert.equal(langName('ja'), 'Japanese'); assert.equal(langName('und'), 'Unknown language'); assert.equal(langName(''), 'Unknown language');
});
