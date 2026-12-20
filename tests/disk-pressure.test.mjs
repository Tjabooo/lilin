import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import * as cleanup from '../src/cleanup.js';
import * as moviePark from '../src/movie-park.js';
import { GB, mediaFreeTarget } from '../src/disk-space.js';
import { candidates, canEvict, evictionOrder, makeRoom } from '../src/disk-pressure.js';

const now = Date.now();
const day = 86400e3;
const WEEK = 7 * day;
const video = (key, days, flags = {}) => ({ key, addedAt: now - days * day, download: true, ...flags });

test('unopened oldest first, then the rest of an active show, then least recently watched', () => {
  const next = 'tv/fargo.s02e02';
  const watched = new Map([['tv/fargo.s02e01', now - day], ['replay', now - 8 * day], ['older', now - 10 * day]]);
  const rows = [video('replay', 30), video(next, 20), video('fresh', 1), video('older', 12), video('first', 3)];
  const order = ['first', 'fresh', next, 'older', 'replay'];
  assert.deepEqual(evictionOrder(rows, watched, now), order);
  assert.deepEqual(evictionOrder(rows.reverse(), watched, now), order);
});

test('manual copies, unknown provenance, saved places and the entire last week are protected', () => {
  const rows = [video('mixed', 50, { existing: true }), video('added', 50, { download: false }),
    video('mid', 50, { partway: true }), video('today', 30), video('boundary', 30)];
  assert.deepEqual(evictionOrder(rows, new Map([['mid', now - 20 * day], ['today', now], ['boundary', now - WEEK]]), now), []);
});

test('only the required prefix goes, skipping a busy file and measuring actual space', async () => {
  let left = 60;
  const attempted = [];
  const opts = { free: async () => left, target: 100, list: async () => ['busy', 'old', 'second', 'new'],
    remove: async key => { attempted.push(key); if (key === 'busy') return false; left += 23; return true; } };
  assert.equal(await makeRoom(opts), 106);
  assert.deepEqual(attempted, ['busy', 'old', 'second']);
  for (const free of [100, 101, null]) {
    await makeRoom({ ...opts, free: async () => free, list: () => assert.fail('no scan needed') });
  }
  await makeRoom({ ...opts, target: 0, free: async () => 1, list: () => assert.fail('disabled') });
});

test('no safe files or no confirmed space gain stops eviction', async () => {
  const opts = { free: async () => 10, target: 100, list: async () => ['a', 'b'] };
  assert.equal(await makeRoom({ ...opts, remove: async () => false }), 10);
  const removed = [];
  await makeRoom({ ...opts, remove: async k => { removed.push(k); return true; } });
  assert.deepEqual(removed, ['a']);
});

test('all libraries contribute protection, including a save during the torrent lookup', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-pressure-'));
  // Windows can't delete an open database file: close it first.
  t.after(() => { try { accounts.database().close(); } catch {} fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  accounts.initAccounts({ dataDir: dir, adminEmails: ['owner@example.test'], mediaDir: null });
  const user = email => accounts.userFor({ headers: { 'cf-access-authenticated-user-email': email } }).id;
  const owner = user('owner@example.test'), guest = user('guest@example.test');
  const db = accounts.database();
  for (const key of ['shared', 'mixed', 'half', 'unopened']) accounts.addEntry(owner, key, 'download');
  accounts.addEntry(guest, 'shared', 'added');
  accounts.addEntry(guest, 'mixed', 'existing');
  accounts.addEntry(guest, 'manual', 'added');
  accounts.saveProgress(guest, 'm:half', 123, 900);
  db.prepare('UPDATE progress SET updated_at = ?').run(now - 9 * day);
  assert.deepEqual(candidates(accounts).sort(), ['shared', 'unopened']);
  assert.ok(canEvict(db, 'shared'));
  accounts.saveProgress(guest, 'm:shared', 10, 900);
  for (const key of ['mixed', 'half', 'shared', 'manual', 'unknown']) assert.equal(canEvict(db, key), false, key);
  assert.deepEqual(candidates(accounts), ['unopened']);
  assert.equal(accounts.progressOf(guest)['m:half'].time, 123);
  assert.ok(accounts.hasEntry(owner, 'shared'));

  const env = ['MEDIA_FREE_GB', 'CLEANUP_IDLE_DAYS', 'MOVIE_PARK_HOURS', 'CLEANUP_MIN_AGE_DAYS'];
  const old = env.map(k => process.env[k]);
  t.after(() => env.forEach((k, i) => { if (old[i] == null) delete process.env[k]; else process.env[k] = old[i]; }));
  Object.assign(process.env, { MEDIA_FREE_GB: '100', CLEANUP_IDLE_DAYS: '1', MOVIE_PARK_HOURS: '24', CLEANUP_MIN_AGE_DAYS: '1' });
  assert.equal(mediaFreeTarget(), 100 * GB);
  assert.equal(cleanup.rules().idleDays, 7);
  assert.equal(moviePark.rules().idleHours, 168);
  db.prepare('UPDATE library SET added_at = ?').run(now - 12 * day);
  assert.ok(!cleanup.sweep(accounts).some(v => v.key === 'half'), 'ordinary expiry must not bypass parking');
  assert.deepEqual(moviePark.sweep(accounts).map(v => v.key), ['half']);
  process.env.MOVIE_PARK_HOURS = '0';
  assert.equal(moviePark.rules().idleHours, 0);
  for (const value of ['0', '-1', 'Infinity', 'typo']) {
    process.env.MEDIA_FREE_GB = value;
    assert.equal(mediaFreeTarget(), 0);
    assert.equal(cleanup.rules().idleDays, 1);
  }
});
