// previously: "Last time" (src/previously.js, public/previously.js): which lines may be quoted, and from where.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { STALE_DAYS, LINES, parseCues, spoken, pickLines, cuesOf, lastWatched, quoteLimit, daysSince, initPreviously, noteStop, createPreviously } from '../src/previously.js';
import { STALE_DAYS as PAGE_STALE_DAYS, isStale, agoText, worthShowing } from '../public/previously.js';
import { killTree } from './kill-tree.mjs';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const fixture = (name) => fs.readFileSync(new URL(`./fixtures/previously/${name}`, import.meta.url), 'utf8');
const SRT = fixture('last-episode.en.srt'), VTT = fixture('last-episode.en.vtt');
const DAY = 86400000;
const texts = (lines) => lines.map((l) => l.text);

// ---------- reading subtitles ----------
test('SRT and WebVTT both become timed cues; headers, notes and styles are not cues', () => {
  const srt = parseCues(SRT);
  assert.equal(srt.length, 17);
  assert.deepEqual([srt[3].start, srt[3].end], [73, 75.4]);
  assert.equal(srt[3].raw, 'MARTA: You said the boat left at six.');
  const vtt = parseCues(VTT);
  assert.equal(vtt.length, 7);
  assert.deepEqual([vtt[0].start, vtt[0].end], [73, 75.4]);       // "01:13.000", no hours, cue settings after it
  assert.deepEqual([vtt[4].start, vtt[4].end], [590, 593.5]);     // "00:09:50.000"
  assert.deepEqual(parseCues('1\n00:00:01,000 --> 00:00:00,500\nbackwards\n\n2\nno timing here\n'), []);
  assert.deepEqual(parseCues(''), []);
});

test('what a line says: tags, sounds and speaker names go; songs, signs and credits are not dialogue', () => {
  assert.equal(spoken('MARTA: You said the boat left at six.'), 'You said the boat left at six.');
  assert.equal(spoken('- It did.\n- Then why are you still here?'), '- It did. - Then why are you still here?');
  assert.equal(spoken('<i>Because somebody had to tell you.</i>'), 'Because somebody had to tell you.');
  assert.equal(spoken('(sighs) I never opened the letter.'), 'I never opened the letter.');
  assert.equal(spoken('<v Marta>You said the boat left at six.'), 'You said the boat left at six.');
  assert.equal(spoken('It&#39;s still in the drawer,\nunder your father&apos;s watch.'), 'It\'s still in the drawer, under your father\'s watch.');
  assert.equal(spoken('{\\i1}He knows.{\\i0}'), 'He knows.');
  for (const not of ['♪ Somewhere past the harbour lights ♪', '# and the tide came in for us all #', '[door slams]', '(SIGHS)',
    '{\\an8}HARBOUR OFFICE · CLOSED', '{\\pos(320,40)}Tokyo, 1998', 'Subtitles by harbourfan42', 'Downloaded from www.example.org', '...', '']) {
    assert.equal(spoken(not), '', not);
  }
  assert.ok(spoken(`${'word '.repeat(80)}end`).length <= 180);
  assert.match(spoken(`${'word '.repeat(80)}end`), /…$/);
});

// ---------- the window ----------
test('the last few dialogue lines before the stop, oldest first, never one from after it', () => {
  const cues = parseCues(SRT);
  // stopped at 10:01.5: "Then we open it tonight." (9:58) had come up; the reveal at 10:02.5 had not
  const at = pickLines(cues, 601.5);
  assert.deepEqual(texts(at), ['I never opened the letter.', 'It\'s still in the drawer, under your father\'s watch.', 'Then we open it tonight.']);
  assert.deepEqual(at.map((l) => l.at), [580, 590, 598]);
  for (const stop of [30, 74, 100, 590.5, 601.5, 603, 1291, 5000]) {
    for (const l of pickLines(cues, stop)) assert.ok(l.at < stop, `a line at ${l.at} for a stop at ${stop}`);
  }
  // a second later the next line is out
  assert.equal(texts(pickLines(cues, 603)).at(-1), 'The letter was never from him, Marta.');
  // the song over the scene (9:43) is skipped, not quoted
  assert.ok(!texts(at).some((t) => /tide/.test(t)));
});

test('the quote stays in one scene, drops a line shown twice, and keeps to the count', () => {
  const cues = parseCues(SRT);
  // 1:30 in: the door slam, the sign and the repeat are out; four lines at most
  const early = pickLines(cues, 90);
  assert.deepEqual(texts(early), ['You said the boat left at six.', '- It did. - Then why are you still here?', 'Because somebody had to tell you.']);
  assert.equal(early.at(-1).at, 82); // the repeated line counts from when it first came up
  // 21:35: the last line before the credits stands alone (the scene before it ended eleven minutes earlier)
  assert.deepEqual(texts(pickLines(cues, 1295)), ['Whoever wrote it knew about the fire.']);
  // to the very end: still that line, not the credits song or the subtitle maker's name
  assert.deepEqual(texts(pickLines(cues, 99999)), ['Whoever wrote it knew about the fire.']);
  assert.equal(pickLines(cues, 606.5, { count: 2 }).length, 2);
  assert.ok(pickLines(cues, 610).length <= LINES);
  // a tighter scene: the line a second and a half before the last two is left out
  assert.deepEqual(texts(pickLines(cues, 610, { stretch: 1.2 })), ['The letter was never from him, Marta.', 'It was from the harbour master.']);
});

test('no stop point, no lines', () => {
  const cues = parseCues(SRT);
  for (const stop of [0, -5, NaN, null, undefined, Infinity]) assert.deepEqual(pickLines(cues, stop), []);
  assert.deepEqual(pickLines([], 600), []);
  assert.deepEqual(pickLines(null, 600), []);
  assert.deepEqual(pickLines(cues, 1.5), []); // two seconds in: only the opening song so far
});

test('the WebVTT fixture gives the same lines as the SRT one', () => {
  assert.deepEqual(texts(pickLines(cuesOf(VTT), 601.5)), texts(pickLines(cuesOf(SRT), 601.5)));
  assert.deepEqual(texts(pickLines(cuesOf(VTT), 603)).at(-1), 'The letter was never from him, Marta.');
});

test('fansub signs in another font are told apart from dialogue', () => {
  const srt = [
    ['00:00:10,000', '00:00:12,000', '<font face="Open Sans">Did you read the notice?</font>'],
    ['00:00:12,500', '00:00:14,000', '<font face="Chinacat">SCHOOL FESTIVAL · CANCELLED</font>'],
    ['00:00:14,500', '00:00:16,000', '<font face="Open Sans">I did. Twice.</font>'],
    ['00:00:16,500', '00:00:18,000', '<font face="Open Sans">Then you know why I am here.</font>'],
    ['00:00:18,500', '00:00:20,000', '<font face="Open Sans">I do.</font>'],
    ['00:00:20,500', '00:00:22,000', '<font face="Open Sans">Good.</font>'],
  ].map(([a, b, t], i) => `${i + 1}\n${a} --> ${b}\n${t}\n`).join('\n');
  assert.deepEqual(texts(pickLines(cuesOf(srt), 17)), ['Did you read the notice?', 'I did. Twice.', 'Then you know why I am here.']);
});

// ---------- which episode, and how far ----------
test('the last episode watched: a resume point first, else the last one finished; a few seconds of the next one don’t count', () => {
  const log = (ref, season, episode, seconds, finished, last_at) => ({ ref, season, episode, seconds, finished, last_at });
  // finished E3 on day 10, then let E4 run for 20 seconds on day 10
  const rows = [log('m:show/e3', 1, 3, 1500, 1, 10 * DAY), log('m:show/e4', 1, 4, 20, 0, 10 * DAY + 60000), log('m:show/e2', 1, 2, 1500, 1, 9 * DAY)];
  const peek = lastWatched(rows, { 'm:show/e4': { time: 20, duration: 1500, at: 10 * DAY + 60000 } }, { 'm:show/e3': { position: 1380, duration: 1500, at: 10 * DAY } });
  assert.deepEqual(peek, { season: 1, episode: 3, at: 10 * DAY + 60000, finished: true, played: true, stop: 1380, duration: 1500, seconds: 1500, sure: true });
  // 14 minutes into E4: that's the one, and where
  const mid = lastWatched(rows, { 'm:show/e4': { time: 840, duration: 1500, at: 11 * DAY } }, {});
  assert.deepEqual([mid.season, mid.episode, mid.finished, mid.stop, mid.sure, mid.at], [1, 4, false, 840, true, 11 * DAY]);
  // finished before stop points were kept: no place they surely were
  const old = lastWatched(rows.slice(0, 1), {}, {});
  assert.deepEqual([old.episode, old.finished, old.played, old.stop, old.sure], [3, true, true, null, false]);
  // marked as watched by hand, never played here
  const hand = lastWatched([log('x:tv:9:1:5', 1, 5, 0, 1, 12 * DAY)], {}, {});
  assert.deepEqual([hand.episode, hand.finished, hand.played], [5, true, false]);
  assert.equal(lastWatched([log('m:show/e1', 1, 1, 15, 0, DAY)], {}, {}), null); // tried it for 15 seconds
  assert.equal(lastWatched([], {}, {}), null);
});

test('how far the quote may reach: where they really were, else no further than what they sat through', () => {
  const cues = parseCues(SRT); // the last cue ends at 21:54 (1314 s)
  assert.equal(quoteLimit({ played: true, sure: true, stop: 840, finished: false }, cues), 840);
  assert.equal(quoteLimit({ played: true, sure: true, stop: 1380, finished: true }, cues), 1380);
  // finished long ago, 25 minutes spent on it: 90 % of the subtitles' length
  assert.equal(quoteLimit({ played: true, sure: false, stop: null, finished: true, seconds: 1500 }, cues), 0.9 * 1314);
  // "finished" by pressing Next episode ten minutes in: only what they watched
  assert.equal(quoteLimit({ played: true, sure: false, stop: null, finished: true, seconds: 600 }, cues), 600);
  assert.equal(quoteLimit({ played: false, sure: false, stop: null, finished: true, seconds: 0 }, cues), null); // marked by hand
  assert.equal(quoteLimit({ played: true, sure: false, stop: null, finished: true, seconds: 900 }, []), null);
  assert.equal(quoteLimit(null, cues), null);
});

test('ten days away is long enough, on the server and on the page alike', () => {
  assert.equal(STALE_DAYS, 10);
  assert.equal(PAGE_STALE_DAYS, STALE_DAYS);
  const now = 100 * DAY;
  assert.equal(daysSince(now - 12 * DAY - 5000, now), 12);
  assert.equal(isStale(now - 10 * DAY, now), true);
  assert.equal(isStale(now - 10 * DAY + 1000, now), false);
  assert.equal(isStale(0, now), false);      // never watched
  assert.equal(isStale(undefined, now), false);
  assert.equal(agoText(12), '12 days ago');
  assert.equal(agoText(21), '3 weeks ago');
  assert.equal(agoText(120), '4 months ago');
  assert.equal(agoText(400), 'over a year ago');
  assert.equal(agoText(800), '2 years ago');
  assert.equal(worthShowing({ days: 12, type: 'tv', overview: 'A letter.', lines: [] }), true);
  assert.equal(worthShowing({ days: 12, type: 'tv', overview: '', lines: [{ at: 1, text: 'Hi.' }] }), true);
  assert.equal(worthShowing({ days: 12, type: 'tv', overview: '', lines: [] }), false);
  assert.equal(worthShowing({ days: 12, type: 'movie', lines: [] }, { overview: 'A heist.' }), true); // a film without subtitles: its description
  assert.equal(worthShowing({ days: 3, type: 'tv', overview: 'A letter.', lines: [] }), false);        // the server says it's been 3 days
  assert.equal(worthShowing(null), false);
});

// ---------- the store ----------
function fakeDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY);
    CREATE TABLE progress (user_id INTEGER, ref TEXT, position REAL, duration REAL, updated_at INTEGER, PRIMARY KEY (user_id, ref));
    CREATE TABLE watch_log (user_id INTEGER, day TEXT, ref TEXT, title_key TEXT, title TEXT, season INTEGER, episode INTEGER,
      seconds REAL DEFAULT 0, finished INTEGER DEFAULT 0, first_at INTEGER, last_at INTEGER, finished_at INTEGER);
    INSERT INTO users VALUES (1), (2);`);
  initPreviously(db);
  return db;
}
const stopOf = (db, user, ref) => db.prepare('SELECT position, duration, at FROM watch_stops WHERE user_id = ? AND ref = ?').get(user, ref);

test('where a video was when it ended is kept, and later "finished" saves leave it alone', () => {
  const db = fakeDb();
  const ref = 'm:tv/harbour/s01e03';
  // the credits: the player's last resume point was 23:00, then it says "finished" without a position
  db.prepare('INSERT INTO progress VALUES (1, ?, 1380, 1500, 5)').run(ref);
  assert.equal(noteStop(1, ref, null, 1500, { db, now: 1000 }), true);
  assert.deepEqual({ ...stopOf(db, 1, ref) }, { position: 1380, duration: 1500, at: 1000 });
  db.prepare('DELETE FROM progress WHERE user_id = 1 AND ref = ?').run(ref); // what the progress save does next
  assert.equal(noteStop(1, ref, null, 1500, { db, now: 2000 }), false);      // the credits say "finished" again 15 s later
  assert.deepEqual({ ...stopOf(db, 1, ref) }, { position: 1380, duration: 1500, at: 1000 });
  // a "90 % in" save carries its own position
  assert.equal(noteStop(1, 'm:tv/harbour/s01e04', 1361, 1500, { db, now: 3000 }), true);
  assert.equal(stopOf(db, 1, 'm:tv/harbour/s01e04').position, 1361);
  // watched again later: the newer place replaces the old one
  assert.equal(noteStop(1, ref, 1420, 1500, { db, now: 4000 }), true);
  assert.equal(stopOf(db, 1, ref).position, 1420);
  // nothing to go by, or nonsense: nothing kept
  assert.equal(noteStop(1, 'm:tv/harbour/s01e05', null, 0, { db }), false);
  assert.equal(noteStop(1, 'not a ref', 100, 200, { db }), false);
  assert.equal(noteStop(null, ref, 100, 200, { db }), false);
  assert.equal(stopOf(db, 2, ref), undefined); // one person's place is theirs alone
});

test('the answer for a show: the episode, its description and the lines, scoped to the person asking', async () => {
  const db = fakeDb();
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'lilin-previously-'));
  const srt = path.join(dir, 'Harbour.S01E03.en.srt');
  await fsp.writeFile(srt, SRT);
  const now = 100 * DAY;
  const ref = 'm:tv/harbour/harbour.s01e03';
  db.prepare('INSERT INTO watch_log (user_id, day, ref, title_key, title, season, episode, seconds, finished, first_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(1, '2026-01-01', ref, 'tv:77', 'Harbour', 1, 3, 590, 0, now - 12 * DAY, now - 12 * DAY);
  const progress = { 1: { [ref]: { time: 601.5, duration: 1320, at: now - 12 * DAY } }, 2: {} };
  const asked = [];
  const previously = createPreviously({ db: () => db, now: () => now,
    items: async () => [{ key: 'tv/harbour/harbour.s01e03', id: 'abc', kind: 'episode', titleKey: 'tv:77', season: 1, episode: 3, episodeName: 'File name', art: '/still.jpg' }],
    progressOf: (id) => progress[id],
    subtitle: async (id, langs) => { asked.push([id, langs]); return { lang: 'en', file: srt }; },
    episode: async (id, season, episode) => ({ name: 'The Letter', overview: 'Marta finds a letter.', still: `/t/p/w300/${id}-${season}-${episode}.jpg` }) });
  try {
    const d = await previously.lookup({ id: 1 }, { key: 'tv:77' }, ['sv', 'en']);
    assert.deepEqual({ ...d, lines: texts(d.lines) }, { type: 'tv', key: 'tv:77', at: now - 12 * DAY, days: 12, season: 1, episode: 3, name: 'The Letter',
      overview: 'Marta finds a letter.', still: '/t/p/w300/77-1-3.jpg', finished: false, stoppedAt: 601.5, duration: 1320, lang: 'en',
      lines: ['I never opened the letter.', 'It\'s still in the drawer, under your father\'s watch.', 'Then we open it tonight.'] });
    assert.deepEqual(asked, [['abc', ['sv', 'en']]]);
    assert.equal(await previously.lookup({ id: 2 }, { key: 'tv:77' }), null, 'someone who never watched it gets nothing');
    assert.equal(await previously.lookup({ id: 1 }, { key: 'tv:78' }), null);
    assert.equal(await previously.lookup({ id: 1 }, { key: 'tv:77; DROP' }), null);
    assert.equal(await previously.lookup({ id: 1 }, {}), null);

    // Finished long ago (no place kept) after 25 minutes of watching: lines only up to 90 % of the subtitles.
    db.prepare('UPDATE watch_log SET finished = 1, seconds = 1500').run();
    progress[1] = {};
    const done = await previously.lookup({ id: 1 }, { key: 'tv:77' });
    assert.equal(done.finished, true);
    assert.equal(done.stoppedAt, null);
    // 0.9 × 21:54 = 19:42: the scene at ten minutes, not the last line at 21:30 they may never have reached
    assert.deepEqual(texts(done.lines), ['It\'s still in the drawer, under your father\'s watch.', 'Then we open it tonight.', 'The letter was never from him, Marta.', 'It was from the harbour master.']);
    assert.ok(done.lines.every((l) => l.at < 0.9 * 1314));
    // Marked as watched by hand and never played: the description alone.
    db.prepare('UPDATE watch_log SET seconds = 0').run();
    const hand = await previously.lookup({ id: 1 }, { key: 'tv:77' });
    assert.deepEqual([hand.overview, hand.lines], ['Marta finds a letter.', []]);
    // A film by its resume point; the file's subtitles are gone: no lines, still an answer.
    progress[1] = { 'm:movies/heist/heist': { time: 2820, duration: 6000, at: now - 30 * DAY } };
    await fsp.rm(srt);
    const film = await previously.lookup({ id: 1 }, { ref: 'm:movies/heist/heist' });
    assert.deepEqual(film, { type: 'movie', ref: 'm:movies/heist/heist', at: now - 30 * DAY, days: 30, stoppedAt: 2820, duration: 6000, finished: false, lines: [], lang: null });
    assert.equal(await previously.lookup({ id: 1 }, { ref: 'm:movies/other/other' }), null);
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
});

// ---------- over HTTP ----------
// A half-watched film with subtitles beside it: the progress save, then GET /api/me/previously answers with the lines
// before that point for the person who watched it, and nothing for anyone else. The settings save and come back.
test('previously API: the last lines before where a film was left, per account', { timeout: 60000 }, async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fsp.mkdtemp(path.join(os.tmpdir(), 'lilin-previously-api-'));
  for (const name of await fsp.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fsp.copyFile(path.join(root, name), path.join(app, name));
  await fsp.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fsp.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  const data = path.join(app, 'data'), media = path.join(app, 'media');
  fs.mkdirSync(path.join(media, 'Movies', 'Harbour'), { recursive: true });
  fs.mkdirSync(data, { recursive: true });
  const film = path.join(media, 'Movies', 'Harbour', 'The.Harbour.2019.mp4');
  fs.writeFileSync(film, '');
  fs.writeFileSync(film.replace(/\.mp4$/, '.en.srt'), SRT);
  const ref = 'm:movies/harbour/the.harbour.2019';

  let port = 0;
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', DATA_DIR: data, MEDIA_DIR: media, ADMIN_EMAILS: 'owner@t.test', CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off',
    SERVER_IP: '127.0.0.1' };
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((r) => child.once('exit', r));
  await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  const call = async (who, route, body) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { method: body ? 'POST' : 'GET',
      headers: { 'cf-access-authenticated-user-email': who, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const json = await response.json(); assert.equal(response.status, 200, `${route}: ${JSON.stringify(json)}`); return json;
  };
  try {
    assert.equal((await call('ebi@t.test', `/api/me/previously?ref=${encodeURIComponent(ref)}`)).previously, null, 'nothing watched yet');
    await call('ebi@t.test', '/api/me/progress', { ref, time: 601.5, duration: 1320, watched: 20, about: { title: 'The Harbour' } });
    const { previously: d } = await call('ebi@t.test', `/api/me/previously?ref=${encodeURIComponent(ref)}`);
    assert.equal(d.type, 'movie');
    assert.equal(d.stoppedAt, 601.5);
    assert.equal(d.days, 0);
    assert.equal(d.lang, 'en');
    assert.deepEqual(texts(d.lines), ['I never opened the letter.', 'It\'s still in the drawer, under your father\'s watch.', 'Then we open it tonight.']);
    assert.equal(JSON.stringify(d).includes(media), false, 'no server paths');
    // someone else, same film: their own progress only
    assert.equal((await call('friend@t.test', `/api/me/previously?ref=${encodeURIComponent(ref)}`)).previously, null);
    assert.equal((await call('ebi@t.test', '/api/me/previously?key=tv:1')).previously, null);
    assert.equal((await call('ebi@t.test', '/api/me/previously')).previously, null);

    // settings: on by default, saved per account, junk refused
    const me = (await call('ebi@t.test', '/api/me')).me;
    assert.deepEqual([me.settings.spoilers, me.settings.recap], ['off', true]);
    const saved = (await call('ebi@t.test', '/api/me', { spoilers: 'titles', recap: false })).me;
    assert.deepEqual([saved.settings.spoilers, saved.settings.recap], ['titles', false]);
    assert.equal((await call('ebi@t.test', '/api/me', { spoilers: 'everything' })).me.settings.spoilers, 'titles');
    assert.deepEqual([(await call('friend@t.test', '/api/me')).me.settings.spoilers, (await call('friend@t.test', '/api/me')).me.settings.recap], ['off', true]);
  } finally {
    killTree(child);
    await exited;
    await fsp.rm(app, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});
