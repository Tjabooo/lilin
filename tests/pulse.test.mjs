// pulse: playback health (src/pulse-rules.js, src/pulse.js, public/pulse-beacon.js, public/pulse.js) and the
// drives' fill forecast (src/disk-forecast.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import * as pulse from '../src/pulse.js';
import * as janitor from '../src/janitor.js';
import * as disks from '../src/disk-forecast.js';
import { cleanBeacon, deviceClass, problemsOf, healthOf, severity, describe, spanText, summarise, roughNights, RULES, DAY } from '../src/pulse-rules.js';
import { createTracker, sourceKind, signature, worthSending, createPlaybackPulse } from '../public/pulse-beacon.js';
import { problemText, sessionText, mixText, forecastText, forecastSoon, groupByDay, stateOf, spanText as pageSpan } from '../public/pulse.js';

const NOW = Date.UTC(2026, 11, 9, 21, 0, 0);
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const PIXEL = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
const TIZEN = 'Mozilla/5.0 (SMART-TV; Linux; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) 94.0.4606.31/7.0 TV Safari/537.36';

const beacon = (extra = {}) => ({ sid: 'abcdefgh1234', seq: 1, age: 60000, kind: 'lib', id: 'U2hvdy9TMDFFMDQubWt2', about: { title: 'Show', season: 1, episode: 4, titleKey: 'tv:1399' },
  start: 1800, stalls: 0, stallMs: 0, src: 'direct', served: 'S01E04.mkv', h: 1080, played: 40, ...extra });
// A session as the rules read it (a row of playback_health).
const session = (extra = {}) => ({ sid: 's1', user: 'ebi@x.test', at: NOW - 3600000, title: 'Show S01 E04', device: 'ipad', source: 'direct', away: true,
  startMs: 1800, waitedMs: 0, stalls: 0, stallMs: 0, recovered: 0, fatal: false, code: 0, room: false, ...extra });

// ---------- beacons: validation and normalisation ----------
test('cleanBeacon: keeps an honest record, and works the time out from its age', () => {
  const s = cleanBeacon(beacon({ stalls: 4, stallMs: 38000, longest: 21000, fit: true, mbps: 7.84, touch: true, done: true }), NOW);
  assert.equal(s.sid, 'abcdefgh1234'); assert.equal(s.at, NOW - 60000); assert.equal(s.kind, 'lib');
  assert.deepEqual(s.about, { title: 'Show', season: 1, episode: 4 }); assert.equal(s.key, 'tv:1399');
  assert.equal(s.startMs, 1800); assert.equal(s.waitedMs, 0);
  assert.deepEqual([s.stalls, s.stallMs, s.longestMs], [4, 38000, 21000]);
  assert.deepEqual([s.source, s.served, s.height, s.fit, s.mbps, s.touch, s.done], ['direct', 'S01E04.mkv', 1080, true, 7.8, true, true]);
});

test('cleanBeacon: refuses what isn’t a record', () => {
  for (const bad of [null, 'x', [], {}, beacon({ sid: 'short' }), beacon({ sid: 'UPPERCASE1234' }), beacon({ sid: 'a'.repeat(25) }), beacon({ sid: 42 }),
    beacon({ kind: 'clip' }), beacon({ kind: undefined }), beacon({ id: '../etc/passwd', about: {} }), beacon({ id: null, about: { title: '   ' } })]) {
    assert.equal(cleanBeacon(bad, NOW), null, JSON.stringify(bad));
  }
  // Play now has no library id yet: its own words name it
  assert.ok(cleanBeacon(beacon({ kind: 'part', id: 'part:not a file id', about: { title: 'Film' } }), NOW));
});

test('cleanBeacon: clamps numbers and drops what can’t be true', () => {
  const s = cleanBeacon(beacon({ age: 9e12, start: 9e12, stalls: 1e9, stallMs: 9e12, longest: 9e13, errors: -3, code: 9, h: 99999, played: 9e9, mbps: 'fast',
    about: { title: `A\u0000B  ${'x'.repeat(400)}`, season: 'two', episode: 4.4, titleKey: 'tv:1399; DROP TABLE' }, served: '../../secret/S01E04.mp4' }), NOW);
  assert.equal(s.at, NOW - 2 * DAY); assert.equal(s.startMs, 30 * 60000);
  assert.equal(s.stalls, 500); assert.equal(s.stallMs, 6 * 3600000); assert.equal(s.longestMs, s.stallMs, 'the longest stall can’t outlast them all');
  assert.equal(s.errors, 0); assert.equal(s.code, 0); assert.equal(s.height, 4320); assert.equal(s.played, 2 * 86400); assert.equal(s.mbps, null);
  assert.equal(s.about.title.length, 200); assert.ok(!s.about.title.includes('\u0000')); assert.equal(s.about.season, null); assert.equal(s.about.episode, 4);
  assert.equal(s.key, null); assert.equal(s.served, 'S01E04.mp4', 'only a file name, never a path');
  // never started: there is nothing that could have stalled, and the wait is what counts
  const never = cleanBeacon(beacon({ start: null, waited: 42000, stalls: 3, stallMs: 9000, recovered: 2 }), NOW);
  assert.deepEqual([never.startMs, never.waitedMs, never.stalls, never.stallMs, never.recovered], [null, 42000, 0, 0, 0]);
  // stall time without a stall isn't stall time
  assert.equal(cleanBeacon(beacon({ stalls: 0, stallMs: 5000 }), NOW).stallMs, 0);
  // only real booleans count
  const loose = cleanBeacon(beacon({ fatal: 'yes', fit: 1, room: 'true', done: 1 }), NOW);
  assert.deepEqual([loose.fatal, loose.fit, loose.room, loose.done], [false, false, false, false]);
});

test('cleanBeacon: what was sent', () => {
  assert.equal(cleanBeacon(beacon({ src: 'stream' }), NOW).source, 'stream');
  assert.equal(cleanBeacon(beacon({ src: 'cast' }), NOW).source, 'cast');
  assert.equal(cleanBeacon(beacon({ src: 'something' }), NOW).source, 'direct');
  assert.equal(cleanBeacon(beacon({ kind: 'part', src: 'direct' }), NOW).source, 'partial', 'a video still downloading is a partial stream whatever the player says');
  assert.equal(cleanBeacon(beacon({ kind: 'part', src: 'cast' }), NOW).source, 'cast');
  assert.equal(cleanBeacon(beacon({ src: 'copy' }), NOW).source, 'direct', 'only the server decides it was a converted copy');
});

test('deviceClass: coarse, and an iPad asking for desktop pages is still an iPad', () => {
  assert.equal(deviceClass(IPHONE), 'iphone'); assert.equal(deviceClass(IPAD), 'ipad'); assert.equal(deviceClass(PIXEL), 'android');
  assert.equal(deviceClass(WINDOWS), 'computer'); assert.equal(deviceClass(IPAD_DESKTOP), 'computer'); assert.equal(deviceClass(IPAD_DESKTOP, true), 'ipad');
  assert.equal(deviceClass(WINDOWS, true), 'computer', 'a touch laptop is a computer');
  assert.equal(deviceClass(TIZEN), 'tv'); assert.equal(deviceClass('curl/8.0'), 'other'); assert.equal(deviceClass(''), 'other');
});

// ---------- health: smooth, bumpy, rough ----------
test('health: smooth is a start under 5 s with no stalls', () => {
  assert.equal(healthOf(session()), 'smooth');
  assert.deepEqual(problemsOf(session()), []);
  assert.equal(healthOf(session({ startMs: 4999 })), 'smooth');
  assert.equal(healthOf(session({ startMs: 5000 })), 'bumpy', '5 s is not "under 5 s"');
  assert.equal(healthOf(session({ stalls: 1, stallMs: 900 })), 'bumpy');
  assert.equal(healthOf(session({ recovered: 1, stalls: 1, stallMs: 4000 })), 'bumpy');
});

test('health: the rough rules: 3 stalls, 20 s stalled, over 30 s to start, or an error', () => {
  assert.equal(healthOf(session({ stalls: 2, stallMs: 6000 })), 'bumpy');
  assert.equal(healthOf(session({ stalls: 3, stallMs: 6000 })), 'rough');
  assert.equal(healthOf(session({ stalls: 1, stallMs: 19999 })), 'bumpy');
  assert.equal(healthOf(session({ stalls: 1, stallMs: 20000 })), 'rough', 'one long stall is as bad as three short ones');
  assert.equal(healthOf(session({ startMs: 30000 })), 'bumpy');
  assert.equal(healthOf(session({ startMs: 30001 })), 'rough');
  assert.equal(healthOf(session({ fatal: true, code: 2 })), 'rough');
  assert.equal(healthOf(session({ startMs: null, fatal: true })), 'rough', 'an error before the first frame');
  assert.deepEqual(problemsOf(session({ startMs: 41000, stalls: 4, stallMs: 38000 })).map((p) => [p.kind, p.rough]), [['slow', true], ['stalls', true]]);
  assert.equal(RULES.roughStalls, 3); assert.equal(RULES.roughStartMs, 30000); assert.equal(RULES.smoothStartMs, 5000);
});

test('health: never started: a quick change of mind doesn’t count, a long wait does', () => {
  assert.equal(healthOf(session({ startMs: null, waitedMs: 2000 })), null);
  assert.equal(problemsOf(session({ startMs: null, waitedMs: 7999 })), null);
  assert.equal(healthOf(session({ startMs: null, waitedMs: 12000 })), 'bumpy');
  assert.equal(healthOf(session({ startMs: null, waitedMs: 45000 })), 'rough');
  assert.deepEqual(problemsOf(session({ startMs: null, waitedMs: 45000 })), [{ kind: 'never', rough: true, ms: 45000 }]);
});

test('health: a video still downloading gets a minute to start, three before it’s rough', () => {
  const part = (extra) => session({ source: 'partial', ...extra });
  assert.equal(healthOf(part({ startMs: 41000 })), 'smooth');
  assert.equal(healthOf(session({ startMs: 41000 })), 'rough', 'the same start from a finished file is rough');
  assert.equal(healthOf(part({ startMs: 90000 })), 'bumpy');
  assert.equal(healthOf(part({ startMs: 200000 })), 'rough');
  assert.equal(healthOf(part({ startMs: 41000, stalls: 3, stallMs: 5000 })), 'rough', 'stalls count the same');
  assert.equal(healthOf(part({ startMs: null, waitedMs: 100000 })), 'bumpy');
});

test('health: in a Watch Together room the start belongs to the room', () => {
  assert.equal(healthOf(session({ room: true, startMs: 50000 })), 'smooth');
  assert.equal(healthOf(session({ room: true, startMs: 50000, stalls: 3, stallMs: 4000 })), 'rough');
});

test('severity: an error beats never starting beats lost time', () => {
  const order = [session({ stalls: 1, stallMs: 2000 }), session({ stalls: 4, stallMs: 38000 }), session({ startMs: null, waitedMs: 60000 }), session({ fatal: true })];
  const ranked = [...order].sort((a, b) => severity(b) - severity(a));
  assert.deepEqual(ranked, [order[3], order[2], order[1], order[0]]);
  assert.ok(severity(session({ startMs: 41000 })) > severity(session({ startMs: 8000 })));
  assert.equal(severity(session()), 0);
});

test('describe: plain words, the way the brief wants them', () => {
  assert.equal(describe(session({ source: 'partial', startMs: 20000, stalls: 4, stallMs: 38000 })), 'Stalled 4× (38 s) · partial stream while downloading');
  assert.equal(describe(session({ source: 'copy', startMs: 41000 })), 'Took 41 s to start · converted copy');
  assert.equal(describe(session({ fatal: true, code: 2 })), 'Stopped with an error (lost the connection) · original file');
  assert.equal(describe(session({ startMs: null, waitedMs: 200000, source: 'stream' })), 'Never started (gave up after 3 min 20 s) · lighter stream');
  assert.equal(describe(session({ stalls: 1, stallMs: 9000, recovered: 1, source: 'cast' })), 'Stalled 1× (9 s) · Broke off once and came back · cast to a TV');
  assert.equal(spanText(400), '1 s'); assert.equal(spanText(59400), '59 s'); assert.equal(spanText(125000), '2 min 5 s'); assert.equal(spanText(900000), '15 min');
});

// ---------- the page's numbers ----------
test('summarise: scores for 24 hours and 7 days, breakdowns, and the mix that goes wrong', () => {
  const list = [];
  const add = (n, extra) => { for (let i = 0; i < n; i++) list.push(session({ sid: `s${list.length}`, at: NOW - 3600000 - list.length * 1000, ...extra })); };
  add(6, { device: 'ipad', source: 'partial', startMs: 20000, stalls: 4, stallMs: 38000 }); // rough
  add(3, { device: 'ipad', source: 'partial', startMs: 20000 });                             // smooth for a partial stream
  add(10, { device: 'computer', source: 'direct', away: false });                            // smooth
  add(1, { device: 'computer', source: 'copy', startMs: 9000, away: false });                // bumpy
  add(1, { device: 'iphone', startMs: null, waitedMs: 1000 });                               // not counted
  add(2, { device: 'iphone', at: NOW - 3 * DAY });                                            // smooth, earlier this week
  add(1, { device: 'iphone', at: NOW - 9 * DAY, fatal: true });                               // too old for the page
  const r = summarise(list, NOW);
  assert.deepEqual([r.day.sessions, r.day.smooth, r.day.bumpy, r.day.rough, r.day.score], [20, 13, 1, 6, 65]);
  assert.deepEqual([r.week.sessions, r.week.smooth, r.week.rough, r.week.score], [22, 15, 6, 68]);
  assert.equal(r.day.people, 1);
  assert.equal(r.sessions.length, 22, 'what doesn’t count and what is older than a week stays out');
  assert.ok(r.sessions.every((s, i) => i === 0 || s.at <= r.sessions[i - 1].at), 'newest first');
  assert.deepEqual(r.day.devices.map((d) => [d.key, d.sessions, d.rough]), [['ipad', 9, 6], ['computer', 11, 0]]);
  assert.deepEqual(r.week.devices.map((d) => d.key), ['iphone', 'ipad', 'computer'], 'devices keep their order whatever the numbers');
  assert.deepEqual(r.day.sources.map((d) => [d.key, d.sessions, d.rough]), [['direct', 10, 0], ['copy', 1, 0], ['partial', 9, 6]]);
  assert.deepEqual(r.day.places.map((d) => [d.key, d.sessions, d.rough]), [['home', 11, 0], ['away', 9, 6]]);
  assert.deepEqual(r.day.worst, { device: 'ipad', source: 'partial', sessions: 9, rough: 6 });
  const one = r.sessions.find((s) => s.health === 'rough');
  assert.deepEqual(one.problems.map((p) => p.kind), ['stalls']); assert.ok(one.severity > 0);
});

test('summarise: nothing played, one rough session, and everything rough are not patterns', () => {
  const empty = summarise([], NOW);
  assert.deepEqual([empty.day.sessions, empty.day.score, empty.day.worst], [0, null, null]);
  assert.equal(summarise([session({ fatal: true })], NOW).day.worst, null, 'one bad session isn’t a pattern');
  const all = summarise([session({ sid: 'a', fatal: true }), session({ sid: 'b', fatal: true })], NOW);
  assert.equal(all.day.worst, null, 'when every session shares a mix it explains nothing');
});

// ---------- the janitor's "Rough nights" ----------
test('roughNights: counts, who, and the three worst', () => {
  const list = [
    session({ sid: 'a', name: 'ebi', title: 'Show S01 E04', source: 'partial', startMs: 20000, stalls: 4, stallMs: 38000, updated: NOW - 3000 }),
    session({ sid: 'b', name: 'ebi', title: 'Show S01 E05', stalls: 3, stallMs: 4000, updated: NOW - 2000 }),
    session({ sid: 'c', name: 'Pappa', title: 'Film (1999)', device: 'computer', source: 'copy', startMs: 41000, updated: NOW - 1000 }),
    session({ sid: 'd', name: 'Anita', title: 'Other (2001)', device: 'tv', fatal: true, code: 4, updated: NOW - 500 }),
    session({ sid: 'e', name: 'Oliver', updated: NOW - 100 }),
    session({ sid: 'f', name: 'Oliver', at: NOW - 3 * DAY, updated: NOW - 3 * DAY, fatal: true }), // before this night
  ];
  const r = roughNights(list, { since: NOW - DAY, now: NOW });
  assert.equal(r.sessions, 5); assert.equal(r.rough, 4);
  assert.equal(r.line, 'Playback: 5 sessions in the last 24 h, 1 smooth (20 %), 4 rough');
  assert.deepEqual(r.alert.split('\n'), [
    'Rough nights: 4 rough sessions of 5 (ebi 2, Anita 1, Pappa 1)',
    '• Anita · TV · Other (2001): Stopped with an error (this browser can’t play it) · original file',
    '• ebi · iPad · Show S01 E04: Stalled 4× (38 s) · partial stream while downloading',
    '• Pappa · computer · Film (1999): Took 41 s to start · converted copy',
    '…and 1 more in House → Pulse',
  ]);
  const quiet = roughNights([session({ updated: NOW - 100 })], { since: NOW - DAY, now: NOW });
  assert.equal(quiet.alert, null); assert.equal(quiet.line, 'Playback: 1 session in the last 24 h, 1 smooth (100 %), 0 rough');
  assert.equal(roughNights([], { since: NOW - DAY, now: NOW }).line, 'Playback: no sessions reported in the last 24 h');
});

test('roughNights: a film that began before last night’s run and went wrong after it still counts', () => {
  const late = session({ name: 'ebi', at: NOW - 30 * 3600000, updated: NOW - 20 * 3600000, stalls: 5, stallMs: 60000 });
  assert.equal(roughNights([late], { since: NOW - DAY, now: NOW }).rough, 1);
  assert.equal(roughNights([{ ...late, updated: NOW - 26 * 3600000 }], { since: NOW - DAY, now: NOW }).rough, 0);
});

test('roughNights: a name or a Play now title can’t ping, link or format in the chat the summary goes to', () => {
  const r = roughNights([session({ name: '@everyone', title: 'Free   stuff https://evil.example `rm -rf`\nnew line', fatal: true, updated: NOW })], { since: NOW - DAY, now: NOW });
  assert.ok(!r.alert.includes('@everyone')); assert.ok(!/https?:\/\//.test(r.alert)); assert.ok(!r.alert.includes('`'));
  assert.equal(r.alert.split('\n').length, 2, 'still one line per session');
  assert.match(r.alert, /Free stuff evil\.example rm -rf new line: Stopped with an error/);
});

test('janitor.pulse: a line every night, an alert only for rough ones, and the window follows the last run', () => {
  const asked = [];
  const rough = session({ name: 'ebi', stalls: 4, stallMs: 38000, updated: NOW - 1000 });
  const state = {};
  const first = janitor.pulse({ state, sessions: (since) => { asked.push(since); return [rough, session({ sid: 's2', updated: NOW - 1000 })]; }, now: NOW });
  assert.equal(asked[0], NOW - DAY, 'no run before: the last day');
  assert.match(first.lines[0], /^Playback: 2 sessions/); assert.equal(first.alerts.length, 1); assert.match(first.alerts[0], /^Rough nights: 1 rough session of 2 \(ebi 1\)/);
  assert.deepEqual(state.pulse, { at: NOW, sessions: 2, rough: 1 });
  const next = janitor.pulse({ state, sessions: (since) => { asked.push(since); return []; }, now: NOW + DAY });
  assert.equal(asked[1], NOW, 'then from the last run'); assert.deepEqual(next.alerts, []);
  janitor.pulse({ state: { pulse: { at: NOW - 30 * DAY } }, sessions: (since) => { asked.push(since); return []; }, now: NOW });
  assert.equal(asked[2], NOW - 3 * DAY, 'never further back than three days');
  // a dry run changes nothing; a database without the table (the server hasn't run with Pulse) says nothing
  const dry = {};
  janitor.pulse({ state: dry, sessions: () => [rough], dryRun: true, now: NOW });
  assert.deepEqual(dry, {});
  assert.deepEqual(janitor.pulse({ state: {}, sessions: () => { throw new Error('no such table: playback_health'); }, now: NOW }), { lines: [], alerts: [] });
});

// ---------- the table ----------
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-pulse-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  pulse.initPulse({ nameForUser: accounts.displayNameFor, avatarForUser: accounts.avatarForEmail, idForUser: accounts.idForEmail });
  const req = (email, ua = IPAD, extra = {}) => ({ headers: { 'cf-access-authenticated-user-email': email, 'user-agent': ua, ...extra } });
  const ebi = accounts.updateMe(accounts.userFor(req('ebi@x.test')), { name: 'ebi' });
  const titleOf = async ({ kind, about }) => (kind === 'lib' ? 'Show S01 E04' : about.title || null);
  const fileOf = async () => '/media/Show/S01E04.mkv';
  return { req, ebi, titleOf, fileOf, rows: () => accounts.database().prepare('SELECT * FROM playback_health ORDER BY started').all() };
}

test('accept: stores a session, and a later beacon of the same sitting replaces it', async () => {
  const { req, ebi, titleOf, fileOf, rows } = setup();
  const r = req('ebi@x.test', IPAD, { 'cf-ray': 'abc' });
  assert.equal(await pulse.accept(r, { sessions: [beacon()] }, { userId: ebi.id, titleOf, fileOf, now: NOW }), 1);
  let [row] = rows();
  assert.deepEqual([row.user, row.user_id, row.title, row.title_key, row.device, row.browser, row.away, row.source, row.start_ms, row.stalls, row.done],
    ['ebi@x.test', ebi.id, 'Show S01 E04', 'tv:1399', 'ipad', 'Safari', 1, 'direct', 1800, 0, 0]);
  assert.equal(row.started, NOW - 60000);
  await pulse.accept(r, { sessions: [beacon({ seq: 2, age: 600000, stalls: 4, stallMs: 38000, done: true })] }, { userId: ebi.id, titleOf, fileOf, now: NOW + 540000 });
  [row] = rows();
  assert.equal(rows().length, 1);
  assert.deepEqual([row.stalls, row.stall_ms, row.done, row.seq], [4, 38000, 1, 2]);
  assert.equal(row.started, NOW - 60000, 'the sitting keeps the time it began');
  // an earlier beacon that arrives late (they can overtake each other) changes nothing
  await pulse.accept(r, { sessions: [beacon({ seq: 1 })] }, { userId: ebi.id, titleOf, fileOf, now: NOW + 541000 });
  assert.equal(rows()[0].stalls, 4);
});

test('a stall reported by an open sitting holds background work for a few minutes; a finished sitting doesn’t', async () => {
  const { req, ebi, titleOf, fileOf } = setup();
  const r = req('ebi@x.test');
  const T = NOW + 10 * DAY;
  await pulse.accept(r, { sessions: [beacon({ sid: 'stallhold001' })] }, { userId: ebi.id, titleOf, fileOf, now: T });
  assert.equal(pulse.recentStall(T), false, 'a first frame is no stall');
  await pulse.accept(r, { sessions: [beacon({ sid: 'stallhold001', seq: 2, stalls: 1, stallMs: 7000 })] }, { userId: ebi.id, titleOf, fileOf, now: T + 1000 });
  assert.equal(pulse.recentStall(T + 1000), true);
  assert.equal(pulse.recentStall(T + 1000 + 3 * 60 * 1000 + 1), false, 'it lets go after a few minutes');
  await pulse.accept(r, { sessions: [beacon({ sid: 'stallhold001', seq: 3 })] }, { userId: ebi.id, titleOf, fileOf, now: T + DAY });
  await pulse.accept(r, { sessions: [beacon({ sid: 'stallhold002', stalls: 5, stallMs: 9000, done: true })] }, { userId: ebi.id, titleOf, fileOf, now: T + DAY });
  assert.equal(pulse.recentStall(T + DAY), false, 'old stalls in a closing record are history');
});

test('accept: someone else can’t write over a sitting, junk is dropped, and a missing title means no row', async () => {
  const { req, ebi, titleOf, fileOf, rows } = setup();
  await pulse.accept(req('ebi@x.test'), { sessions: [beacon()] }, { userId: ebi.id, titleOf, fileOf, now: NOW });
  assert.equal(await pulse.accept(req('mallory@x.test'), { sessions: [beacon({ seq: 9, stalls: 99, stallMs: 99000 })] }, { userId: 77, titleOf, fileOf, now: NOW }), 0);
  assert.equal(rows()[0].stalls, 0);
  assert.equal(await pulse.accept(req('ebi@x.test'), { sessions: [{ sid: 'nope' }, null, 'x', beacon({ sid: 'zzzzzzzz0001', kind: 'part', id: 'p', about: {} })] }, { userId: ebi.id, titleOf, fileOf, now: NOW }), 0);
  assert.equal(await pulse.accept(req('ebi@x.test'), { sessions: 'not a list' }, { userId: ebi.id, titleOf, fileOf, now: NOW }), 0);
  assert.equal(await pulse.accept(req('ebi@x.test'), null, { userId: ebi.id, titleOf, fileOf, now: NOW }), 0);
  assert.equal(rows().length, 1);
  // at most 8 sittings in one beacon
  const many = Array.from({ length: 12 }, (_, i) => beacon({ sid: `manymany${String(i).padStart(4, '0')}` }));
  assert.equal(await pulse.accept(req('ebi@x.test'), { sessions: many }, { userId: ebi.id, titleOf, fileOf, now: NOW }), 8);
});

test('accept: a different file having been sent is a converted copy; the home network and a desktop-mode iPad', async () => {
  const { req, ebi, titleOf, fileOf, rows } = setup();
  const opts = { userId: ebi.id, titleOf, fileOf, now: NOW };
  await pulse.accept(req('ebi@x.test', IPAD_DESKTOP), { sessions: [beacon({ sid: 'copycopy0001', served: '0123456789abcdef01234567-h264.mp4', touch: true })] }, opts);
  await pulse.accept(req('', WINDOWS), { sessions: [beacon({ sid: 'homehome0001', src: 'stream', served: 'S01E04.mkv' })] }, { ...opts, userId: 1 });
  await pulse.accept(req('ebi@x.test', PIXEL), { sessions: [beacon({ sid: 'partpart0001', kind: 'part', id: 'abc', about: { title: 'Film (2024)' }, start: 41000 })] }, opts);
  const by = Object.fromEntries(rows().map((r) => [r.sid, r]));
  assert.deepEqual([by.copycopy0001.source, by.copycopy0001.device], ['copy', 'ipad']);
  assert.deepEqual([by.homehome0001.user, by.homehome0001.source, by.homehome0001.device, by.homehome0001.away], ['Home network', 'stream', 'computer', 0]);
  assert.deepEqual([by.partpart0001.source, by.partpart0001.title, by.partpart0001.device], ['partial', 'Film (2024)', 'android']);
});

test('accept: a handful a minute per person, and rows older than 30 days go', async () => {
  const { req, ebi, titleOf, fileOf, rows } = setup();
  const opts = { userId: ebi.id, titleOf, fileOf };
  await pulse.accept(req('ebi@x.test'), { sessions: [beacon({ sid: 'oldoldold001', age: 0 })] }, { ...opts, now: NOW - 31 * DAY });
  await pulse.accept(req('ebi@x.test'), { sessions: [beacon({ sid: 'recent000001', age: 0 })] }, { ...opts, now: NOW - 29 * DAY });
  assert.equal(rows().length, 2);
  let written = 0;
  for (let i = 0; i < 50; i++) written += await pulse.accept(req('ebi@x.test'), { sessions: [beacon({ sid: `burstburst${String(i).padStart(2, '0')}` })] }, { ...opts, now: NOW + i });
  assert.equal(written, 40, 'the rest of that minute is dropped');
  assert.equal(await pulse.accept(req('ben@x.test'), { sessions: [beacon({ sid: 'benbenben001' })] }, { ...opts, userId: 9, now: NOW + 60 }), 1, 'someone else isn’t held back');
  assert.ok(!rows().some((r) => r.sid === 'oldoldold001'), 'pruned on insert');
  assert.ok(rows().some((r) => r.sid === 'recent000001'));
});

test('accept: a person can’t fill the table: 500 new sittings a day, updates still land', async () => {
  const { req, ebi, titleOf, fileOf, rows } = setup();
  const opts = { userId: ebi.id, titleOf, fileOf };
  let written = 0;
  for (let i = 0; i < 70; i++) {
    const batch = Array.from({ length: 8 }, (_, j) => beacon({ sid: `floodflood${String(i * 8 + j).padStart(4, '0')}`, age: 0 }));
    written += await pulse.accept(req('ebi@x.test'), { sessions: batch }, { ...opts, now: NOW + i * 61000 });
  }
  assert.equal(written, 500); assert.equal(rows().length, 500);
  const later = NOW + 71 * 61000;
  assert.equal(await pulse.accept(req('ebi@x.test'), { sessions: [beacon({ sid: 'onemoreone01', age: 0 })] }, { ...opts, now: later }), 0);
  assert.equal(await pulse.accept(req('ebi@x.test'), { sessions: [beacon({ sid: 'floodflood0000', seq: 2, stalls: 3, stallMs: 9000 })] }, { ...opts, now: later + 61000 }), 1, 'a sitting already there can still be updated');
  assert.equal(await pulse.accept(req('ben@x.test'), { sessions: [beacon({ sid: 'benbenben002', age: 0 })] }, { ...opts, userId: 9, now: later }), 1, 'someone else still has room');
  assert.equal(await pulse.accept(req('ebi@x.test'), { sessions: [beacon({ sid: 'nextdaynext1', age: 0 })] }, { ...opts, now: NOW + 26 * 3600000 }), 1, 'and so do they, a day later');
});

test('report: the page’s numbers, with names looked up now and no bookkeeping', async () => {
  const { req, ebi, titleOf, fileOf } = setup();
  const opts = { userId: ebi.id, titleOf, fileOf, now: NOW };
  await pulse.accept(req('ebi@x.test', IPAD, { 'cf-ray': 'x' }), { sessions: [beacon({ sid: 'roughrough01', stalls: 4, stallMs: 38000 }), beacon({ sid: 'smoothsmooth' }),
    beacon({ sid: 'leftearly001', start: null, waited: 900 })] }, opts);
  const r = pulse.report(NOW + 1000);
  assert.deepEqual([r.day.sessions, r.day.smooth, r.day.rough, r.day.score], [2, 1, 1, 50]);
  assert.equal(r.rules.roughStalls, 3);
  const rough = r.sessions.find((s) => s.sid === 'roughrough01');
  assert.deepEqual([rough.name, rough.user, rough.uid, rough.health, rough.title, rough.key, rough.device, rough.away], ['ebi', 'ebi@x.test', ebi.id, 'rough', 'Show S01 E04', 'tv:1399', 'ipad', true]);
  assert.deepEqual(rough.problems, [{ kind: 'stalls', rough: true, n: 4, ms: 38000 }]);
  for (const key of ['userId', 'done', 'errors', 'longestMs', 'severity', 'updated']) assert.ok(!(key in rough), key);
  assert.ok(rough.rank > 0);
  assert.deepEqual(pulse.sessionsSince(NOW - DAY).map((s) => s.sid).sort(), ['leftearly001', 'roughrough01', 'smoothsmooth']);
});

// ---------- the player's side: what the video's events add up to ----------
test('tracker: time to the first frame, from the press on Play', () => {
  const t = createTracker(1000);
  t.loadstart(1200); t.play(1250); t.metadata(1900, false); t.waiting(2000, {}); t.playing(2600);
  assert.equal(t.snapshot(9000).start, 1600);
  assert.equal(t.snapshot(9000).stalls, 0, 'waiting before the first frame is the start, not a stall');
  assert.equal(t.snapshot(9000).played, 6);
});

test('tracker: a video that is ready and waits for a tap doesn’t count the person’s time', () => {
  const t = createTracker(0);
  t.metadata(1500, true);            // autoplay refused: loaded, paused
  assert.equal(t.snapshot(60000).waited, 1500, 'the clock stopped when it was ready');
  t.play(61000); t.playing(61700);   // they tap a minute later
  assert.equal(t.snapshot(70000).start, 2200);
  // paused again before the first frame, after metadata: same thing
  const u = createTracker(0);
  u.play(100); u.metadata(800, false); u.pause(1000); u.play(31000); u.playing(31500);
  assert.equal(u.snapshot(40000).start, 1500);
});

test('tracker: stalls are waiting while playing: not seeking, not paused, not a blink', () => {
  const t = createTracker(0);
  t.playing(1000);
  t.waiting(5000, {}); t.playing(9000);                       // a real stall: 4 s
  t.waiting(10000, { seeking: true }); t.playing(10400);      // a jump
  t.seek(12000); t.waiting(12300, {}); t.playing(13500);      // buffering right after a jump
  t.waiting(20000, { paused: true });                         // paused
  t.waiting(21000, {}); t.playing(21100);                     // 100 ms: nobody saw it
  t.waiting(30000, {}); t.waiting(30500, {}); t.playing(31500); // one stall, not two
  const s = t.snapshot(40000);
  assert.deepEqual([s.stalls, s.stallMs, s.longest], [2, 5500, 4000]);
  // a stall still going on counts up to now; a pause ends it
  t.waiting(50000, {});
  assert.deepEqual([t.snapshot(53000).stalls, t.snapshot(53000).stallMs], [3, 8500]);
  t.pause(54000);
  assert.deepEqual([t.snapshot(90000).stalls, t.snapshot(90000).stallMs], [3, 9500]);
});

test('tracker: an error that comes back is an interruption; one that stays is fatal', () => {
  const t = createTracker(0);
  t.playing(1000);
  t.error(60000, 2); t.failed(60010, true);     // "Reconnecting…"
  assert.deepEqual([t.snapshot(63000).fatal, t.snapshot(63000).stalls, t.snapshot(63000).stallMs], [false, 1, 3000], 'counted while it lasts');
  t.carryOn(64000); t.loadstart(64100); t.waiting(64500, {}); t.playing(69000);
  let s = t.snapshot(80000);
  assert.deepEqual([s.errors, s.code, s.recovered, s.stalls, s.stallMs, s.fatal], [1, 2, 1, 1, 9000, false]);
  t.error(100000, 3); t.failed(100020, false);  // an error card they have to answer
  s = t.snapshot(400000);
  assert.deepEqual([s.fatal, s.errors, s.code, s.stalls, s.stallMs], [true, 2, 3, 1, 9000], 'time staring at the card isn’t stalling');
  t.carryOn(410000); t.playing(412000);         // Try again worked
  s = t.snapshot(420000);
  assert.deepEqual([s.fatal, s.recovered, s.stalls], [false, 2, 2]);
  assert.equal(s.stallMs, 9000 + 120000, 'one interruption counts for two minutes at most');
});

test('tracker: an error before the first frame, then Try again; and switching quality isn’t a stall', () => {
  const t = createTracker(0);
  t.error(3000, 4); t.failed(3010, false);
  assert.deepEqual([t.snapshot(5000).start, t.snapshot(5000).fatal, t.snapshot(5000).waited], [null, true, 5000]);
  t.carryOn(8000); t.playing(11000);
  assert.deepEqual([t.snapshot(12000).start, t.snapshot(12000).fatal, t.snapshot(12000).stalls], [11000, false, 0]);
  const u = createTracker(0);
  u.playing(1000);
  u.carryOn(20000); u.loadstart(20100); u.waiting(20500, {}); u.playing(23000); // the person picked another quality
  assert.deepEqual([u.snapshot(30000).stalls, u.snapshot(30000).recovered], [0, 0]);
  u.loadstart(40000); u.waiting(40200, {}); u.playing(42000);                    // a source swap inside the same session (sound track)
  assert.equal(u.snapshot(50000).stalls, 0);
});

test('tracker: a hidden page stops the clocks', () => {
  const t = createTracker(0);
  t.play(100); t.hidden(2000); t.shown(600000); t.playing(601000);
  assert.equal(t.snapshot(700000).start, 3000);
  const u = createTracker(0);
  u.playing(500); u.waiting(10000, {}); u.hidden(12000);
  assert.deepEqual([u.snapshot(900000).stalls, u.snapshot(900000).stallMs], [1, 2000]);
  // Got ready behind another tab (2026-12-22, Deadpool 2: a 28-minute "start"): loading there doesn't start the clock.
  const w = createTracker(0);
  w.hidden(25000); w.carryOn(370000); w.play(370100);
  assert.equal(w.snapshot(1_700_000).waited, 25000);
  w.shown(2_000_000); w.playing(2_002_000);
  assert.equal(w.snapshot(2_100_000).start, 27000);
  const v = createTracker(0);
  v.left(4000);
  assert.equal(v.snapshot(999000).waited, 4000, 'leaving stops the wait');
});

test('beacon helpers: what was sent, what is worth sending, and when to send again', () => {
  assert.equal(sourceKind({ kind: 'lib', quality: 'original' }), 'direct'); assert.equal(sourceKind({ kind: 'lib' }), 'direct');
  assert.equal(sourceKind({ kind: 'lib', quality: '720' }), 'stream'); assert.equal(sourceKind({ kind: 'part', quality: 'original' }), 'partial');
  assert.equal(sourceKind({ kind: 'part', cast: true }), 'cast');
  const t = createTracker(0);
  assert.equal(worthSending(t.snapshot(1000)), false, 'opened and closed again');
  assert.equal(worthSending(t.snapshot(3500)), true);
  t.playing(4000);
  const a = signature(t.snapshot(5000));
  assert.equal(signature(t.snapshot(900000)), a, 'seconds ticking by are no news');
  t.waiting(10000, {}); t.playing(12000);
  assert.notEqual(signature(t.snapshot(13000)), a);
});

test('recorder: one record per sitting, sent on pause when there is news and once more when it closes', async () => {
  const video = Object.assign(new EventTarget(), { paused: false, ended: false, seeking: false, videoHeight: 1080, error: null });
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  globalThis.window = new EventTarget();
  let now = 0;
  const sent = [];
  const sessionA = { kind: 'lib', id: 'QQ', name: 'a' };
  const rec = createPlaybackPulse({ video, clock: () => now, wall: () => 1_700_000_000_000 + now, post: (body) => sent.push(structuredClone(body)),
    facts: (s) => ({ kind: s.kind, id: s.id, about: { title: 'Film' }, quality: s.quality || 'original', served: 'Film.mkv', fit: true }) });
  const fire = (name) => video.dispatchEvent(new Event(name));
  rec.opening(); now = 2500; rec.begin(sessionA, { fitted: true });   // the connection check took 2.5 s
  now = 4000; fire('playing');
  now = 60000; video.paused = true; fire('pause');
  assert.equal(sent.length, 1);
  let s = sent[0].sessions[0];
  assert.match(s.sid, /^[a-z0-9]{12}$/);
  assert.deepEqual([s.start, s.kind, s.id, s.src, s.served, s.h, s.fit, s.done, s.seq, s.age, s.played], [4000, 'lib', 'QQ', 'direct', 'Film.mkv', 1080, true, undefined, 1, 60000, 56]);
  video.paused = false; fire('play'); now = 61000; fire('playing');
  now = 120000; video.paused = true; fire('pause');
  assert.equal(sent.length, 1, 'nothing new to say: no second beacon');
  video.paused = false; now = 121000; fire('playing'); now = 130000; fire('waiting'); now = 134000; fire('playing');
  assert.equal(sent.length, 2, 'a stall goes out as soon as it ends (the server holds background work)');
  now = 140000; video.paused = true; fire('pause');
  assert.equal(sent.length, 2, 'and the pause after it has nothing new'); assert.deepEqual([sent[1].sessions[0].stalls, sent[1].sessions[0].stallMs, sent[1].sessions[0].sid], [1, 4000, s.sid]);
  // the next episode: the first sitting closes (done), the new one is its own record
  rec.leave(sessionA);
  const sessionB = { kind: 'lib', id: 'RR' };
  rec.opening(); rec.begin(sessionB, {});
  assert.equal(sent.length, 3);
  s = sent[2].sessions[0];
  assert.deepEqual([s.id, s.done, s.stalls, s.seq], ['QQ', true, 1, 3]);
  // clips and notes aren't Pulse's business
  rec.leave(sessionB);
  rec.begin({ kind: 'clip', id: 'c1' }, {});
  assert.equal(sent.length, 3, 'the second sitting never got anywhere: not worth a request');
  assert.ok(cleanBeacon(sent[0].sessions[0], NOW), 'what the player sends is what the server accepts');
  delete globalThis.document; delete globalThis.window;
});

test('recorder: Try again and a reconnect carry the same sitting on; the page being hidden sends what is known', async () => {
  const video = Object.assign(new EventTarget(), { paused: false, ended: false, seeking: false, videoHeight: 720, error: null });
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  globalThis.window = new EventTarget();
  let now = 0;
  const sent = [];
  const rec = createPlaybackPulse({ video, clock: () => now, wall: () => 1_700_000_000_000 + now, post: (body) => sent.push(structuredClone(body)),
    facts: (s) => ({ kind: s.kind, id: s.id, about: { title: 'Film' }, quality: s.quality, pressedAt: s.pressedAt }) });
  const fire = (name) => video.dispatchEvent(new Event(name));
  // Play now: Play was pressed 40 s before the stream could even be tried (the Getting it ready screen)
  now = 100000;
  const first = { kind: 'part', id: 'p1', pressedAt: 1_700_000_000_000 + 60000 };
  rec.begin(first, {});
  now = 101000; fire('playing');
  now = 200000; video.error = { code: 2 }; fire('error'); rec.failed(true);
  rec.leave(first);
  const again = { kind: 'part', id: 'p1' };
  now = 205000; rec.begin(again, { prepared: {}, startAt: 99 });
  now = 209000; fire('playing');
  globalThis.document.hidden = true; globalThis.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(sent.length, 1);
  const s = sent[0].sessions[0];
  assert.deepEqual([s.start, s.src, s.errors, s.code, s.recovered, s.stalls, s.stallMs, s.fatal, s.done], [41000, 'partial', 1, 2, 1, 1, 9000, false, undefined]);
  // closing it: the same record, final
  globalThis.document.hidden = false;
  rec.leave(again);
  globalThis.window.dispatchEvent(new Event('pagehide'));
  assert.equal(sent.length, 2); assert.deepEqual([sent[1].sessions[0].sid, sent[1].sessions[0].done], [s.sid, true]);
  delete globalThis.document; delete globalThis.window;
});

// ---------- the page's words ----------
test('page words: problems, sessions and the mix (English outside a browser)', () => {
  const s = { source: 'partial', problems: [{ kind: 'stalls', rough: true, n: 4, ms: 38000 }] };
  assert.equal(sessionText(s), 'Stalled 4× (38 s) · partial stream while downloading');
  assert.equal(sessionText({ source: 'copy', problems: [{ kind: 'slow', rough: true, ms: 41000 }] }), 'Took 41 s to start · converted copy');
  assert.equal(sessionText({ source: 'direct', problems: [] }), 'original file');
  assert.equal(problemText({ kind: 'failed', code: 2 }), 'Stopped with an error (lost the connection)');
  assert.equal(problemText({ kind: 'failed', code: 0 }), 'Stopped with an error');
  assert.equal(problemText({ kind: 'never', ms: 200000 }), 'Never started (gave up after 3 min 20 s)');
  assert.equal(problemText({ kind: 'dropped', n: 1 }), 'Broke off once and came back');
  assert.equal(problemText({ kind: 'dropped', n: 3 }), 'Broke off 3× and came back');
  assert.equal(mixText({ device: 'ipad', source: 'partial', rough: 6, sessions: 9 }), 'iPad + partial stream while downloading: 6 of 9 rough');
  assert.equal(pageSpan(125000), spanText(125000), 'the page and the janitor say times the same way');
  // the server's words and the page's agree, problem for problem
  for (const x of [session({ source: 'partial', startMs: 20000, stalls: 4, stallMs: 38000 }), session({ source: 'copy', startMs: 41000 }), session({ fatal: true, code: 4 }),
    session({ startMs: null, waitedMs: 50000, source: 'stream' }), session({ stalls: 1, stallMs: 9000, recovered: 2, source: 'cast' })]) {
    assert.equal(sessionText({ ...x, problems: problemsOf(x) }), describe(x));
  }
});

test('page: the readout’s state and the strip’s days', () => {
  assert.equal(stateOf({ sessions: 0 }), 'none'); assert.equal(stateOf(null), 'none');
  assert.equal(stateOf({ sessions: 10, rough: 1, score: 90 }), 'rough');
  assert.equal(stateOf({ sessions: 10, rough: 0, score: 90 }), 'smooth');
  assert.equal(stateOf({ sessions: 10, rough: 0, score: 70 }), 'bumps');
  const at = (d, h) => new Date(2026, 11, d, h).getTime();
  const days = groupByDay([{ sid: 'c', at: at(9, 21) }, { sid: 'b', at: at(9, 8) }, { sid: 'a', at: at(8, 23) }]);
  assert.deepEqual(days.map((d) => d.list.map((s) => s.sid)), [['b', 'c'], ['a']], 'newest day first, each day left to right');
  assert.equal(days[0].day, at(9, 0));
});

// ---------- the drives' forecast ----------
const GB = 1e9;
const hourly = (hours, usedAt, size = 8000 * GB, end = NOW) => Array.from({ length: hours + 1 }, (_, i) => ({ at: end - (hours - i) * 3600000, used: usedAt(i), size }));

test('forecast: days until full at the week’s rate', () => {
  // 24 GB a day for a week, 240 GB free now
  const f = disks.forecast(hourly(168, (i) => 7760 * GB - (168 - i) * GB), NOW);
  assert.equal(f.state, 'filling'); assert.equal(f.days, 10); assert.equal(f.perDay, 24 * GB); assert.equal(f.spanDays, 7);
  // "about 23 days": 552 GB free at 24 GB a day
  assert.equal(disks.forecast(hourly(168, (i) => 7448 * GB - (168 - i) * GB), NOW).days, 23);
  // only the last 7 days count: a month ago it grew ten times faster
  const month = [...hourly(480, (i) => 1000 * GB + i * 10 * GB, 8000 * GB, NOW - 8 * DAY), ...hourly(168, (i) => 7760 * GB - (168 - i) * GB)];
  assert.equal(disks.forecast(month, NOW).days, 10);
});

test('forecast: not enough readings, level, shrinking, and years away', () => {
  assert.deepEqual(disks.forecast([], NOW), { state: 'learning' });
  assert.deepEqual(disks.forecast(null, NOW), { state: 'learning' });
  assert.equal(disks.forecast(hourly(12, (i) => 1000 * GB + i * GB), NOW).state, 'learning', 'half a day says nothing about a rate');
  assert.equal(disks.forecast(hourly(24, (i) => 1000 * GB + i * GB).filter((_, i) => i === 0 || i === 24), NOW).state, 'learning', 'two readings a day apart aren’t a trend');
  assert.equal(disks.forecast(hourly(26, (i) => 1000 * GB + i * GB), NOW).state, 'filling', 'a day is enough');
  assert.equal(disks.forecast(hourly(168, () => 5000 * GB), NOW).state, 'steady');
  assert.equal(disks.forecast(hourly(168, (i) => 5000 * GB - i * GB), NOW).state, 'steady', 'shrinking');
  assert.equal(disks.forecast(hourly(168, (i) => 1000 * GB + i * 0.01 * GB), NOW).state, 'steady', '7000 GB free at 0.24 GB a day is 80 years');
  // junk readings are left out
  assert.equal(disks.forecast([{ at: NOW, used: NaN, size: 1 }, { at: NOW + DAY, used: 1, size: 2 }, null], NOW).state, 'learning');
});

test('forecast: one big delete or one big download doesn’t swing it', () => {
  const steady = (i) => 7000 * GB + i * GB;                              // 24 GB a day
  const base = disks.forecast(hourly(168, steady), NOW);
  const deleted = disks.forecast(hourly(168, (i) => steady(i) - (i >= 160 ? 60 * GB : 0)), NOW); // 60 GB deleted last evening
  assert.equal(base.state, 'filling'); assert.equal(deleted.state, 'filling');
  assert.ok(Math.abs(deleted.perDay - base.perDay) / base.perDay < 0.35, `${deleted.perDay} vs ${base.perDay}`);
  // first-to-last would have said 24 - 60/7 = 15.4 GB a day (-36 %); the fit stays closer and the deleted space counts as free
  assert.ok(deleted.days > base.days);
  // a week of nothing and then one 300 GB download isn't "full tomorrow"
  const burst = disks.forecast(hourly(168, (i) => 7000 * GB + (i >= 166 ? 300 * GB : 0)), NOW);
  assert.ok(burst.state === 'steady' || burst.days > 30, JSON.stringify(burst));
});

test('forecast words', () => {
  const week = (days) => ({ state: 'filling', days, perDay: 24 * GB, spanDays: 7 });
  assert.equal(forecastText(week(23.4)), 'Full in about 23 days at this week’s rate');
  assert.equal(forecastText(week(0.4)), 'Full in less than a day at this week’s rate');
  assert.equal(forecastText(week(1.2)), 'Full in about a day at this week’s rate');
  assert.equal(forecastText(week(200)), 'Full in about 7 months at this week’s rate');
  assert.equal(forecastText({ ...week(9), spanDays: 1.5 }), 'Full in about 9 days at the rate so far');
  assert.equal(forecastText({ state: 'steady' }), 'Not filling up');
  assert.equal(forecastText({ state: 'learning' }), 'Forecast after a day of readings');
  assert.equal(forecastText(null), '');
  assert.equal(forecastSoon(week(9)), true); assert.equal(forecastSoon(week(30)), false); assert.equal(forecastSoon({ state: 'steady' }), false);
});

test('disk readings: one an hour per drive, kept in the database, forecast by label', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-disks-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  disks.initDiskForecast({ dirs: [{ label: 'Media', dir }, { label: 'Clips', dir: null }], sample: false });
  const count = () => accounts.database().prepare('SELECT COUNT(*) AS n FROM disk_usage').get().n;
  await disks.sampleDisks(NOW);
  assert.equal(count(), 1, 'the folder that isn’t set up has no drive');
  await disks.sampleDisks(NOW + 10 * 60000);
  assert.equal(count(), 1, 'a restart ten minutes later adds nothing');
  await disks.sampleDisks(NOW + 3600000);
  assert.equal(count(), 2);
  assert.deepEqual(disks.forecastFor('Media', NOW + 3600000), { state: 'learning' });
  accounts.database().exec('DELETE FROM disk_usage');
  for (const s of hourly(168, (i) => 7448 * GB - (168 - i) * GB)) disks.record('Media', s);
  assert.equal(disks.forecastFor('Media', NOW).days, 23);
  const [media, other] = disks.withForecasts([{ label: 'Media', size: 8000 * GB, used: 7448 * GB }, { label: 'Backup', size: 1, used: 0 }], NOW);
  assert.equal(media.forecast.state, 'filling'); assert.equal(other.forecast, undefined, 'only drives that are sampled get one');
  const main = await disks.mainDisk(NOW);
  assert.equal(main.label, 'Media'); assert.ok(main.size > 0); assert.equal(main.forecast.state, main.size === 8000 * GB ? 'filling' : 'learning',
    'before the next hourly sample a new drive cannot inherit the old forecast');
  // readings older than 90 days go with the next sample
  disks.record('Media', { at: NOW - 100 * DAY, used: 1, size: 2 });
  await disks.sampleDisks(NOW + 2 * 3600000);
  assert.equal(accounts.database().prepare('SELECT COUNT(*) AS n FROM disk_usage WHERE at < ?').get(NOW - 91 * DAY).n, 0);
});

test('disk forecast starts a new trend after a drive change, even if a previous capacity returns', () => {
  const older = hourly(72, () => 2700 * GB, 7450 * GB, NOW - 3 * DAY);
  const recent = hourly(48, (i) => (50 + i) * GB, 916 * GB);
  const switched = [...older, ...recent];
  assert.deepEqual(disks.forecast(switched, NOW), disks.forecast(recent, NOW));
  assert.equal(disks.forecast(switched, NOW).perDay, 24 * GB);
  assert.deepEqual(disks.forecast([...switched, { at: NOW + 1, size: 7450 * GB, used: 2800 * GB }], NOW + 1),
    { state: 'learning' });
  assert.deepEqual(disks.forecast(switched, NOW, 915 * GB), { state: 'learning' });
  assert.equal(switched.length, 122, 'the input history is preserved');
});

test('Play Now measures each milestone once on the same foreground clock and stores only numerical observations', async () => {
  const { req, rows, titleOf } = setup();
  const video = Object.assign(new EventTarget(), { paused: false });
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  globalThis.window = new EventTarget();
  let now = 0, saved;
  const rec = createPlaybackPulse({ video, facts: s => s, post: body => { saved = structuredClone(body); },
    clock: () => now, wall: () => NOW + now });
  const session = { kind: 'part', id: 'fixture', about: { title: 'Fixture' } };
  rec.opening();
  now = 700; rec.begin(session); rec.milestone(session, 'open');
  now = 1250; rec.milestone(session, 'bytes');
  now = 1300; document.hidden = true; document.dispatchEvent(new Event('visibilitychange'));
  now = 6300; document.hidden = false; document.dispatchEvent(new Event('visibilitychange'));
  now = 7000; rec.milestone(session, 'probe'); rec.milestone(session, 'bytes');
  now = 7100; rec.milestone({}, 'lead');
  now = 9200; rec.milestone(session, 'lead');
  now = 9600; rec.milestone(session, 'fragment');
  now = 9700; video.dispatchEvent(new Event('playing'));
  now = 10000; rec.milestone(session, 'fragment'); video.dispatchEvent(new Event('pause'));
  assert.equal(saved.sessions[0].start, 4700);
  const expected = { open: 700, bytes: 1250, probe: 2000, lead: 4200, fragment: 4600 };
  assert.deepEqual(saved.sessions[0].startup, expected);
  saved.sessions[0].startup.extra = 'ignored';
  const request = req('');
  await pulse.accept(request, saved, { titleOf, userId: 1, now: NOW });
  assert.deepEqual(JSON.parse(rows()[0].startup), expected);
  assert.deepEqual(cleanBeacon(beacon({ kind: 'part', startup: { open: 0, bytes: -1, probe: 'bad', lead: 1e12 } })).startup, { open: 0, lead: 1800000 });
  assert.equal(cleanBeacon(beacon({ src: 'stream', startup: { stream: 'unknown' } })).startup, null);
  const ordinary = { kind: 'lib', id: 'other', quality: 'copy' };
  rec.begin(ordinary);
  video.dispatchEvent(new Event('playing'));
  ordinary.quality = 'hd';
  video.dispatchEvent(new Event('playing'));
  video.dispatchEvent(new Event('pause'));
  assert.deepEqual(cleanBeacon(saved.sessions[0]).startup, { stream: 'copy' });
});

// 12-21: 32 of 46 sittings on a live stream had no type: only copy and hd were named, and only at the first frame.
test('a sitting on a lighter stream names it, and a switch keeps each stall with the stream that stalled', () => {
  const video = Object.assign(new EventTarget(), { paused: false });
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  globalThis.window = new EventTarget();
  let now = 0, saved;
  const rec = createPlaybackPulse({ video, facts: s => s, post: body => { saved = structuredClone(body).sessions.at(-1); }, clock: () => now, wall: () => NOW + now });
  const fire = (name, at) => { now = at; video.dispatchEvent(new Event(name)); };
  const startup = () => cleanBeacon(saved).startup;
  for (const quality of ['1080', '720', '480', 'copy', 'hd']) {
    rec.begin({ kind: 'lib', id: `on-${quality}`, about: { title: 'Fixture' }, quality });
    fire('playing', now + 500); fire('pause', now + 5000);
    assert.deepEqual(startup(), { stream: quality });
  }
  rec.begin({ kind: 'lib', id: 'file', about: { title: 'Fixture' }, quality: 'original' });
  fire('playing', now + 500); fire('waiting', now + 5000); fire('playing', now + 2000); fire('pause', now + 5000);
  assert.equal(saved.stalls, 1);
  assert.equal(startup(), null, 'the file itself has no stream type');

  // The file stalls, the line steps down to 720 mid-stall, and the lighter stream stalls once more.
  const session = { kind: 'lib', id: 'switched', about: { title: 'Fixture' }, quality: 'original' };
  rec.begin(session);
  fire('playing', now + 500);
  fire('waiting', now + 10000);
  session.quality = '720';
  fire('loadstart', now + 2000); fire('playing', now + 1000);
  fire('waiting', now + 60000); fire('playing', now + 400); fire('pause', now + 1000);
  assert.equal(saved.src, 'stream');
  assert.deepEqual([saved.stalls, saved.stallMs], [2, 3400]);
  assert.deepEqual(startup(), { stream: 'original', stalls: { 720: [1, 400], original: [1, 3000] } });
  assert.deepEqual(cleanBeacon({ ...saved, startup: { stream: '1080', stalls: { evil: [1, 2], 720: 'x', hd: [-1, 5] } } }).startup, { stream: '1080' });
});
