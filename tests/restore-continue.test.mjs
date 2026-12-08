import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { continueWanted } from '../src/restore-continue.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
function fakeDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE watch_log (user_id INTEGER, ref TEXT, title_key TEXT, title TEXT, season INTEGER, episode INTEGER, finished INTEGER DEFAULT 0, last_at INTEGER);
    CREATE TABLE progress (user_id INTEGER, ref TEXT, position REAL, duration REAL, updated_at INTEGER);
    CREATE TABLE continue_hidden (user_id INTEGER, key TEXT, at INTEGER);`);
  return db;
}
const DAY = 86400000;
const now = 100 * DAY;

test('partway videos become their title and episode through the watch log; finished and hidden ones stay out', () => {
  const db = fakeDb();
  const log = db.prepare('INSERT INTO watch_log VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  log.run(1, 'm:tv/house s05/house.s05e14', 'tv:1408', 'House', 5, 14, 0, now - DAY);
  log.run(1, 'm:movies/dune/dune', 'movie:438631', 'Dune', null, null, 0, now - DAY);
  log.run(1, 'm:movies/9/9', 'movie:12244', '9', null, null, 0, now - DAY);
  log.run(1, 'm:movies/spy/spy', 'movie:238713', 'Spy', null, null, 0, now - DAY);
  const prog = db.prepare('INSERT INTO progress VALUES (?, ?, ?, ?, ?)');
  prog.run(1, 'm:tv/house s05/house.s05e14', 1900, 2500, now - 2 * DAY);
  prog.run(1, 'm:movies/dune/dune', 8000, 9000, now - 3 * DAY);  // 89 %: still partway
  prog.run(1, 'm:movies/9/9', 4500, 4700, now - 3 * DAY);        // 96 %: finished
  prog.run(1, 'm:movies/spy/spy', 600, 6000, now - 4 * DAY);
  prog.run(1, 'm:movies/unknown/x', 600, 6000, now - DAY);        // never logged: no title to fetch
  db.prepare('INSERT INTO continue_hidden VALUES (?, ?, ?)').run(1, 'movie:238713', now - DAY); // taken out after watching
  const got = continueWanted({ now, db, finishedOf: () => ({}) });
  assert.deepEqual(got.map((x) => [x.key, x.kind, x.season, x.episode]), [['tv:1408', 'resume', 5, 14], ['movie:438631', 'resume', null, null]]);
});

test('Up next comes from the last finished episode, only recent ones, one card per show, newest first, capped per person', () => {
  const db = fakeDb();
  db.prepare('INSERT INTO watch_log VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(2, 'm:x', 'tv:1', 'X', 1, 1, 1, now);
  const finished = { 'tv:1': { season: 1, episode: 3, at: now - DAY }, 'tv:2': { season: 2, episode: 9, at: now - 90 * DAY } };
  const got = continueWanted({ now, db, finishedOf: () => finished });
  assert.deepEqual(got.map((x) => [x.userId, x.key, x.kind, x.season, x.episode]), [[2, 'tv:1', 'next', 1, 3]]);
  const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`tv:${i + 1}`, { season: 1, episode: 1, at: now - i * 1000 }]));
  assert.equal(continueWanted({ now, db, finishedOf: () => many }).length, 12);
  assert.equal(continueWanted({ now, db, finishedOf: () => many, limit: Infinity }).length, 20);
});
