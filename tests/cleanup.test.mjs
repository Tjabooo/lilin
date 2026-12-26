import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import { findStale, groupOf, sweep, upNext } from '../src/cleanup.js';

const DAY = 86400000;
const NOW = Date.UTC(2026, 10, 22, 12);
const keys = (list) => list.map((v) => v.key).sort();

test('episodes group by show, films stay on their own', () => {
  assert.equal(groupOf('tv/atlanta (2016) season 1/atlanta (2016) - s01e01 - the big bang'), 'show:atlanta');
  assert.equal(groupOf('tv/atlanta (2016) season 2/atlanta.s02e04.1080p.web'), 'show:atlanta');
  assert.equal(groupOf('south park season 25/s25e01'), 'show:southpark', 'the folder names a show the file does not');
  assert.equal(groupOf('movies/dune.part.two.2024.1080p'), 'movies/dune.part.two.2024.1080p');
});

test('a download goes once it is over a month old and nobody watched it in 30 days', () => {
  const videos = [
    { key: 'old-unwatched', addedAt: NOW - 40 * DAY },
    { key: 'old-watched', addedAt: NOW - 40 * DAY },
    { key: 'old-watched-long-ago', addedAt: NOW - 90 * DAY },
    { key: 'new-unwatched', addedAt: NOW - 10 * DAY },
    { key: 'hand-copied', addedAt: NOW - 400 * DAY, existing: true },
  ];
  const watched = new Map([['old-watched', NOW - 3 * DAY], ['old-watched-long-ago', NOW - 45 * DAY]]);
  const stale = findStale(videos, watched, { now: NOW });
  assert.deepEqual(keys(stale), ['old-unwatched', 'old-watched-long-ago']);
  assert.equal(stale[0].key, 'old-watched-long-ago', 'oldest first');
  assert.equal(stale.find((v) => v.key === 'old-unwatched').lastWatched, 0);
});

test('a show stays while anyone watches any of it, even episodes already gone', () => {
  const ep = (n) => `tv/the bear season 1/the.bear.s01e0${n}`;
  const videos = [1, 2, 3].map((n) => ({ key: ep(n), addedAt: NOW - 60 * DAY }));
  const other = { key: 'tv/fargo season 1/fargo.s01e01', addedAt: NOW - 60 * DAY };
  assert.deepEqual(keys(findStale([...videos, other], new Map([[ep(1), NOW - DAY]]), { now: NOW })), [other.key]);
  // e04 was deleted earlier, but watching it yesterday still counts for the show
  assert.deepEqual(findStale(videos, new Map([[ep(4), NOW - DAY]]), { now: NOW }), []);
  assert.equal(findStale(videos, new Map([[ep(1), NOW - 31 * DAY]]), { now: NOW }).length, 3);
});

test('with a place for each viewer, only opened episodes and their next three stay', () => {
  const ep = (n, s = 1) => `tv/the bear season ${s}/the.bear.s0${s}e${String(n).padStart(2, '0')}`;
  const videos = [...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ep(n)), ep(1, 2), ep(2, 2)].map((key) => ({ key, addedAt: NOW - 10 * DAY }));
  const run = (places, extra = {}) => {
    const watched = new Map(places.map((p) => [p.key, p.at]));
    return keys(findStale(extra.videos || videos, watched, { now: NOW, minAgeDays: 3, idleDays: 3, next: upNext(videos, places, { now: NOW, ahead: 3 }) }));
  };
  const at = (userId, key, d) => ({ userId, key, at: NOW - d * DAY });
  // At episode 2: 3, 4 and 5 stay. 1 is behind them and never opened.
  assert.deepEqual(run([at(1, ep(2), 1)]), keys([ep(1), ...[6, 7, 8, 9, 10].map((n) => ep(n)), ep(1, 2), ep(2, 2)].map((key) => ({ key }))));
  // The next ones run on into the next season; someone slower keeps theirs, and what they opened stays.
  assert.deepEqual(run([at(1, ep(9), 1), at(2, ep(2), 10)]), [ep(1), ep(6), ep(7), ep(8)].sort());
  // The place is the last one watched, also when its file is gone.
  assert.deepEqual(run([at(1, ep(8), 2), at(1, ep(9), 1)], { videos: videos.filter((v) => v.key !== ep(9)) }).includes(ep(2, 2)), false);
  // Fresh arrivals wait their days, hand-copied ones always stay, and nobody in the show for days means all of it goes.
  assert.deepEqual(run([at(1, ep(2), 1)], { videos: [{ key: ep(9), addedAt: NOW - DAY }, { key: ep(10), addedAt: NOW - 99 * DAY, existing: true }] }), []);
  assert.equal(run([at(1, ep(2), 5)]).length, videos.length);
  // Watched, but nobody's place is known: the whole show stays, as before.
  assert.deepEqual(findStale(videos, new Map([[ep(2), NOW - DAY]]), { now: NOW, minAgeDays: 3, idleDays: 3, next: upNext(videos, [], { now: NOW }) }), []);
});

test('the sweep only lets unopened episodes go when it is switched on', (t) => {
  const env = ['CLEANUP_UNOPENED_EPISODES', 'CLEANUP_MIN_AGE_DAYS', 'CLEANUP_IDLE_DAYS', 'KEEP_AHEAD_EPISODES', 'MEDIA_FREE_GB'];
  const old = env.map((k) => process.env[k]);
  t.after(() => env.forEach((k, i) => { if (old[i] == null) delete process.env[k]; else process.env[k] = old[i]; }));
  for (const k of env) delete process.env[k];
  Object.assign(process.env, { CLEANUP_MIN_AGE_DAYS: '3', CLEANUP_IDLE_DAYS: '3' });
  accounts.initAccounts({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-cleanup-')), adminEmails: ['owner@example.test'], mediaDir: null });
  const owner = accounts.userFor({ headers: { 'cf-access-authenticated-user-email': 'owner@example.test' } });
  const ep = (n) => `tv/fargo/fargo.s01e0${n}`;
  for (let n = 1; n <= 7; n++) accounts.addEntry(owner.id, ep(n), 'download');
  const db = accounts.database();
  db.prepare('UPDATE library SET added_at = ?').run(Date.now() - 9 * DAY);
  db.prepare('UPDATE media SET first_seen = ?').run(Date.now() - 9 * DAY);
  db.prepare("INSERT OR REPLACE INTO progress (user_id, ref, position, duration, updated_at) VALUES (?, ?, 600, 3000, ?)").run(owner.id, 'm:' + ep(1), Date.now() - DAY);
  assert.deepEqual(sweep(accounts), []);
  process.env.CLEANUP_UNOPENED_EPISODES = '1';
  assert.deepEqual(keys(sweep(accounts)), [ep(5), ep(6), ep(7)]);
});

test('the sweep reads the database, takes stale videos out of every library and queues the files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-cleanup-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: ['owner@example.test'], mediaDir: null });
  const owner = accounts.userFor({ headers: { 'cf-access-authenticated-user-email': 'owner@example.test' } });
  const dad = accounts.userFor({ headers: { 'cf-access-authenticated-user-email': 'dad@example.test' } });
  accounts.addEntry(owner.id, 'films/old', 'download');
  accounts.addEntry(dad.id, 'films/old', 'added');
  accounts.addEntry(owner.id, 'films/seen', 'download');
  accounts.addEntry(owner.id, 'films/fresh', 'download');
  accounts.addEntry(owner.id, 'films/by-hand', 'existing');
  const db = accounts.database();
  db.prepare("UPDATE library SET added_at = ? WHERE media_key != 'films/fresh'").run(Date.now() - 45 * DAY);
  db.prepare("UPDATE media SET first_seen = ? WHERE key != 'films/fresh'").run(Date.now() - 45 * DAY);
  db.prepare("INSERT OR REPLACE INTO progress (user_id, ref, position, duration, updated_at) VALUES (?, 'm:films/seen', 100, 6000, ?)").run(dad.id, Date.now() - 2 * DAY);

  assert.deepEqual(keys(sweep(accounts)), ['films/old'], 'a dry run only reports');
  assert.ok(accounts.hasEntry(dad.id, 'films/old'));
  assert.deepEqual(keys(sweep(accounts, { run: true })), ['films/old']);
  assert.equal(accounts.hasEntry(owner.id, 'films/old') || accounts.hasEntry(dad.id, 'films/old'), false);
  assert.deepEqual(accounts.pendingDeletes(), ['films/old']);
  assert.ok(accounts.hasEntry(owner.id, 'films/by-hand') && accounts.hasEntry(owner.id, 'films/seen') && accounts.hasEntry(owner.id, 'films/fresh'));
});
