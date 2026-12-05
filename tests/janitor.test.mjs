import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as janitor from '../src/janitor.js';

const DAY = 86400000;
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `lilin-janitor-${name}-`));
const cfgFor = (extra = {}) => ({ ...janitor.settings({}, { dataDir: tmp('data') }), ...extra });
const age = (p, days) => { const t = new Date(Date.now() - days * DAY); fs.utimesSync(p, t, t); };
const ymd = (daysAgo) => { const d = new Date(Date.now() - daysAgo * DAY); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; };

test('settings: defaults, and .env overrides', () => {
  const d = janitor.settings({ MEDIA_DIR: '/m', ADMIN_EMAILS: 'A@x.test, b@x.test' }, { cacheDir: '/c' });
  assert.equal(d.seatsMax, 45); assert.equal(d.seatIdleDays, 15); assert.equal(d.quarantineDays, 14);
  assert.deepEqual(d.sweepDirs, ['/m']); assert.deepEqual(d.admins, ['a@x.test', 'b@x.test']);
  assert.equal(d.stateDir, path.join('/c', 'janitor')); assert.equal(d.quarantineDir, ''); assert.equal(d.subdoctor, false);
  const o = janitor.settings({ JANITOR_SEATS_MAX: '40', JANITOR_SWEEP: 'off', JANITOR_SWEEP_DIRS: '/a;/b', JANITOR_QUARANTINE_DIR: '/q' }, {});
  assert.equal(o.seatsMax, 40); assert.equal(o.sweep, false); assert.deepEqual(o.sweepDirs, ['/a', '/b']); assert.equal(o.quarantineDir, '/q');
});

test('folderDate reads a trailing date, nothing else', () => {
  assert.equal(janitor.folderDate('broken-downloads-20261205'), new Date(2026, 11, 5).getTime());
  assert.equal(janitor.folderDate('x-2026-12-05'), new Date(2026, 11, 5).getTime());
  for (const n of ['jttw-mandarin', 'broken-20261340', 'season-12345678x', '20261205more']) assert.equal(janitor.folderDate(n), null, n);
});

test('quarantine: deletes only old dated folders with a manifest; reports the rest once a week', () => {
  const q = tmp('q');
  const cfg = cfgFor({ quarantineDir: q });
  const mk = (rel, bytes = 10) => { fs.mkdirSync(path.dirname(path.join(q, rel)), { recursive: true }); fs.writeFileSync(path.join(q, rel), Buffer.alloc(bytes)); return path.join(q, rel); };
  const oldDone = `broken-${ymd(20)}`; age(mk(`${oldDone}/MANIFEST.tsv`), 20); mk(`${oldDone}/TV/a.mkv`, 1000);
  const young = `broken-${ymd(3)}`; mk(`${young}/MANIFEST.tsv`); mk(`${young}/b.mkv`);
  const noManifest = `old-${ymd(30)}`; age(mk(`${noManifest}/c.mkv`), 30);
  const freshManifest = `late-${ymd(30)}`; mk(`${freshManifest}/MANIFEST.tsv`); // manifest written today: wait
  const loose = mk('backup.mkv', 500); age(loose, 20);

  const state = {};
  const dry = janitor.quarantine({ cfg, state, dryRun: true });
  assert.ok(fs.existsSync(path.join(q, oldDone)), 'dry run deletes nothing');
  assert.match(dry.lines.join('\n'), /would delete/);
  assert.deepEqual(state, {});

  const real = janitor.quarantine({ cfg, state });
  assert.ok(!fs.existsSync(path.join(q, oldDone)));
  for (const keep of [young, noManifest, freshManifest, 'backup.mkv']) assert.ok(fs.existsSync(path.join(q, keep)), keep);
  assert.match(real.alerts[0], new RegExp(`deleted ${oldDone}`));
  assert.match(real.alerts[1], /backup\.mkv/); assert.match(real.alerts[1], new RegExp(noManifest)); assert.doesNotMatch(real.alerts[1], new RegExp(young));
  assert.match(real.lines[0], /in 4 items/);

  // the same leftovers again tomorrow: no summary; a week later: once more
  assert.deepEqual(janitor.quarantine({ cfg, state, now: Date.now() + DAY }).alerts, []);
  assert.equal(janitor.quarantine({ cfg, state, now: Date.now() + 8 * DAY }).alerts.length, 1);
  // no folder configured: nothing at all
  assert.deepEqual(janitor.quarantine({ cfg: cfgFor(), state: {} }), { lines: [], alerts: [] });
});

test('sweep: finds zero headers and zero-filled files, reads each file once, reports only what is new', async () => {
  const lib = tmp('lib');
  const cfg = cfgFor({ sweepDirs: [lib] });
  const write = (rel, buf) => { const p = path.join(lib, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, buf); age(p, 1); return p; };
  const noise = (n) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 7 + 3) & 255 || 1; return b; };
  const MB = 1024 * 1024;
  write('Films/good.mkv', noise(21 * MB));
  write('Films/zero-head.mkv', Buffer.concat([Buffer.alloc(65536), noise(1000)]));
  const holes = noise(21 * MB); holes.fill(0, 4 * MB, 14 * MB); write('TV/S01/holes.mkv', holes);
  write('TV/S01/small.mp4', noise(5000));
  write('TV/notes.txt', Buffer.alloc(100));
  write('TV/S01/partial.mkv.!qB', Buffer.alloc(100));
  const recent = path.join(lib, 'new.mkv'); fs.writeFileSync(recent, Buffer.alloc(100)); // still being written

  const reads = [];
  const inspect = (f, s) => { reads.push(path.basename(f)); return janitor.inspectVideo(f, s); };
  const state = {};
  const first = await janitor.sweep({ cfg, state, inspect });
  assert.deepEqual(reads.sort(), ['good.mkv', 'holes.mkv', 'small.mp4', 'zero-head.mkv']);
  assert.equal(first.alerts.length, 1);
  assert.match(first.alerts[0], /2 new/); assert.match(first.alerts[0], /zero-head\.mkv.*starts with zeros/); assert.match(first.alerts[0], /holes\.mkv.*\/16 samples are zeros/);
  assert.match(first.lines[0], /checked 4 new or changed; 2 broken in total/);

  reads.length = 0;
  const second = await janitor.sweep({ cfg, state, inspect });
  assert.deepEqual(reads, [], 'unchanged files are not read again');
  assert.deepEqual(second.alerts, [], 'known breakage is not announced twice');
  assert.match(second.lines.join('\n'), /2 broken in total/);

  // a fixed file drops out; a replaced one is read again
  fs.rmSync(path.join(lib, 'Films/zero-head.mkv'));
  write('Films/good.mkv', noise(22 * MB));
  const third = await janitor.sweep({ cfg, state, inspect });
  assert.deepEqual(reads, ['good.mkv']);
  assert.match(third.lines[0], /1 broken in total/);
});

test('sweep: a cap leaves the rest for the next night, newest first; a dry run keeps no state', async () => {
  const lib = tmp('cap');
  const cfg = cfgFor({ sweepDirs: [lib] });
  for (let i = 0; i < 5; i++) { const p = path.join(lib, `e${i}.mkv`); fs.writeFileSync(p, Buffer.from('x')); age(p, 10 - i); }
  const state = {};
  const reads = [];
  const inspect = async (f) => { reads.push(path.basename(f)); return null; };
  const dry = await janitor.sweep({ cfg, state, dryRun: true, maxFiles: 2, inspect });
  assert.deepEqual(reads, ['e4.mkv', 'e3.mkv']);
  assert.match(dry.lines[0], /3 left for the next nights/);
  assert.deepEqual(state, {});
  reads.length = 0;
  await janitor.sweep({ cfg, state, maxFiles: 2, inspect });
  await janitor.sweep({ cfg, state, maxFiles: 2, inspect });
  await janitor.sweep({ cfg, state, maxFiles: 2, inspect });
  assert.deepEqual(reads, ['e4.mkv', 'e3.mkv', 'e2.mkv', 'e1.mkv', 'e0.mkv']);
});

test('subdoctor: says so only when rounds stopped; counts move night to night', () => {
  const cfg = cfgFor({ subdoctor: true });
  const file = path.join(cfg.dataDir, '.lilin-subdoctor.json');
  const state = {};
  assert.match(janitor.subdoctor({ cfg, state }).alerts[0], /no state file/);
  fs.writeFileSync(file, JSON.stringify({ a: { status: 'ok' }, b: { status: 'ok' }, c: { status: 'missing' } }));
  const fresh = janitor.subdoctor({ cfg, state });
  assert.deepEqual(fresh.alerts, []);
  assert.match(fresh.lines[0], /2 ok, 1 missing$/);
  fs.writeFileSync(file, JSON.stringify({ a: { status: 'ok' }, b: { status: 'ok' }, c: { status: 'ok' } }));
  age(file, 0.5);
  const stale = janitor.subdoctor({ cfg, state });
  assert.match(stale.lines[0], /3 ok \(\+1\)/);
  assert.match(stale.alerts[0], /no round finished for 12 h/);
  assert.deepEqual(janitor.subdoctor({ cfg: cfgFor(), state: {} }), { lines: [], alerts: [] }, 'off without subtitles set up');
});

test('seats: nothing below the limit; above it frees idle and account-less seats (a dry run only lists them)', async () => {
  Object.assign(process.env, { CF_API_TOKEN: 't', CF_ACCOUNT_ID: 'a' });
  const now = Date.now();
  const ago = (d) => new Date(now - d * DAY).toISOString();
  const users = [
    ...Array.from({ length: 44 }, (_, i) => ({ email: `u${i}@x.test`, seat_uid: `s${i}`, access_seat: true, last_successful_login: ago(1) })),
    { email: 'idle@x.test', seat_uid: 'si', access_seat: true, last_successful_login: ago(20) },
  ];
  const freed = [];
  const api = { accessUsers: async () => users, unseatUsers: async (rows) => { freed.push(...rows.map((r) => r.email)); return rows.length; } };
  const knownEmails = async () => users.map((u) => u.email);
  const cfg = cfgFor({ stateDir: tmp('state') });
  const below = await janitor.seats({ cfg, knownEmails, api, now });
  assert.deepEqual(below.alerts, []); assert.match(below.lines[0], /45 taken of 45/);

  users.push({ email: 'gone@x.test', seat_uid: 'sg', gateway_seat: true, last_successful_login: ago(2) }); // 46 seated, no account
  const dry = await janitor.seats({ cfg, knownEmails: async () => users.slice(0, 45).map((u) => u.email), api, now, dryRun: true });
  assert.deepEqual(freed, []); assert.match(dry.lines.join('\n'), /would free 2/);

  const real = await janitor.seats({ cfg, knownEmails: async () => users.slice(0, 45).map((u) => u.email), api, now });
  assert.deepEqual(freed.sort(), ['gone@x.test', 'idle@x.test']);
  assert.match(real.alerts[0], /46 were taken, freed 2 \(1 idle 15\+ days, 1 without a Lilin account\) → 44/);
  assert.ok(fs.readdirSync(cfg.stateDir).some((f) => f.startsWith('cf-access-users-')), 'the user list is backed up first');

  const failing = await janitor.seats({ cfg, knownEmails, api: { accessUsers: async () => { throw new Error('HTTP 403'); } }, now });
  assert.match(failing.alerts[0], /couldn't read the Access users \(HTTP 403\)/);
});
