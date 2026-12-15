// Comics thumbs (manga.js rate / ratingFor): same shape as films and shows, thumbs down private.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import * as manga from '../src/manga.js';

test('manga thumbs: likes are shared, thumbs down stay private, 0 clears', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-mlike-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  const name = (id) => `p${id}`;
  manga.rate(1, 'manga:42', 1, 'Solo Leveling');
  manga.rate(2, 'manga:42', -1);
  manga.rate(3, 'manga:42', 1);
  let r = manga.ratingFor(3, 'manga:42', name);
  assert.equal(r.mine, 1);
  assert.deepEqual(r.likedBy, ['p1']);
  assert.equal(r.likes, 2);
  assert.equal(manga.ratingFor(2, 'manga:42', name).mine, -1);
  assert.deepEqual(manga.ratingFor(2, 'manga:42', name, () => null, { hide: new Set([3]) }).likedBy, ['p1']);
  manga.rate(1, 'manga:42', 0);
  r = manga.ratingFor(3, 'manga:42', name);
  assert.equal(r.likes, 1);
  assert.deepEqual(r.likedBy, []);
  manga.rate(1, 'manga:7', 1, 'Goodnight Punpun');
  assert.deepEqual(manga.likedSeries(1).map((m) => [m.id, m.title, m.cover]), [[7, 'Goodnight Punpun', '/api/manga/cover/7']]);
  assert.deepEqual(manga.likedSeries(2), []); // a thumbs down is not a like
  assert.throws(() => manga.rate(1, 'movie:603', 1), /series/);
  assert.throws(() => manga.rate(1, 'manga:42', 5), /thumbs/);
});

test('manga Popular on Lilin: readers and likes count, your thumbs down stays off', () => {
  const d = accounts.database();
  const now = Date.now();
  const read = d.prepare('INSERT INTO manga_read (user_id, manga_id, chapter_id, page, pages, done, at) VALUES (?, ?, ?, 0, 0, 1, ?)');
  read.run(4, 100, 1, now); read.run(5, 100, 2, now); read.run(4, 101, 3, now);
  const rows = manga.popularRows({ id: 9 }, now);
  const ids = rows.map((r) => r.id);
  assert.equal(ids[0], 100); // two readers beat one
  assert.ok(ids.includes(101) && ids.includes(7));
  manga.rate(9, 'manga:100', -1);
  assert.ok(!manga.popularRows({ id: 9 }, now).some((r) => r.id === 100));
});


test('manga readers: everyone else with their latest chapter, restricted people hidden and blind', () => {
  // Same database as the test above (manga.js makes its tables once).
  assert.deepEqual(manga.readersOf(1, 7, (id) => `p${id}`), []);
  const put = accounts.database().prepare('INSERT INTO manga_read (user_id, manga_id, chapter_id, page, pages, done, at) VALUES (?, 7, ?, 0, 0, ?, ?)');
  put.run(1, 100, 1, 10); put.run(2, 100, 1, 20); put.run(2, 105, 0, 30); put.run(3, 101, 1, 25); put.run(4, 90, 1, 5);
  const name = (id) => `p${id}`;
  const r = manga.readersOf(1, 7, name);
  assert.deepEqual(r.map((x) => [x.id, x.chapterId, x.done]), [[2, 105, false], [3, 101, true], [4, 90, true]]);
  assert.deepEqual(manga.readersOf(1, 7, name, () => null, { hide: new Set([3]) }).map((x) => x.id), [2, 4]);
  assert.deepEqual(manga.readersOf(1, 7, name, () => null, { blind: true }), []);
});

test('manga Continue reading: remove hides a series, Undo puts it back, bad ids refused', () => {
  // the first test's database (manga.js makes its tables once per process)
  assert.deepEqual(manga.hideFromShelf({ id: 1 }, { mangaId: 42 }), { ok: true, hidden: true });
  assert.deepEqual(manga.hideFromShelf({ id: 1 }, { mangaId: 42 }), { ok: true, hidden: true }); // twice: still one row
  assert.deepEqual(manga.hideFromShelf({ id: 1 }, { mangaId: 42, on: false }), { ok: true, hidden: false });
  assert.throws(() => manga.hideFromShelf({ id: 1 }, { mangaId: 'x' }), /Which series/);
});
