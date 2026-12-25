// The Finished bookshelf on a profile (public/spines.js, books.js finishedBy).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { contrast, readable, spineColors, spineTitle, READS } from '../public/spines.js';

test('every title colour reads on its spine, whatever the cover', () => {
  for (let r = 0; r <= 255; r += 51) for (let g = 0; g <= 255; g += 51) for (let b = 0; b <= 255; b += 51)
    for (const ink of [[r, g, b], [255, 0, 0], [0, 80, 200], [128, 128, 128], [255, 255, 255], [0, 0, 0]])
      assert.ok(contrast([r, g, b], readable([r, g, b], ink)) >= READS, `${r},${g},${b} with ${ink}`);
  const px = []; for (let i = 0; i < 24 * 36; i++) px.push(...(i % 5 ? [90, 90, 88] : [120, 118, 119]), 255);
  const c = spineColors(px, 24);
  assert.deepEqual(c.bg, [90, 90, 88]);
  assert.ok(contrast(c.bg, c.ink) >= READS);
});

test('spines leave out editions, subtitles and the series they belong to', () => {
  assert.equal(spineTitle('Sunrise on the Reaping (A Hunger Games Novel) (The Hunger Games)'), 'Sunrise on the Reaping');
  assert.equal(spineTitle('Frankenstein; or, The Modern Prometheus'), 'Frankenstein');
  assert.equal(spineTitle('Harry Potter and the Chamber of Secrets', 'Harry Potter'), 'Chamber of Secrets');
  assert.equal(spineTitle('Dune Messiah', 'Dune'), 'Messiah');
  assert.equal(spineTitle('Dune', 'Dune'), 'Dune');
  assert.equal(spineTitle('(Untitled)'), '(Untitled)');
});

test('the shelf holds the 15 latest finished books, newest first, without books that are gone', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-spines-'));
  process.env.BOOKS_DIR = path.join(dir, 'books'); fs.mkdirSync(process.env.BOOKS_DIR);
  const { initAccounts, database } = await import('../src/accounts.js');
  initAccounts({ dataDir: dir, adminEmails: [], mediaDir: dir });
  const books = await import('../src/books.js'); const reading = await import('../src/reading.js');
  assert.deepEqual(books.finishedBy(1), []);
  books.initBooks({ cacheDir: dir }); reading.initReading();
  const add = database().prepare("INSERT INTO books (id, path, size, mtime, format, title, authors, added_at) VALUES (?, ?, 1, 1, 'epub', ?, '[\"A\"]', 1)");
  const done = database().prepare("INSERT INTO read_done (user_id, kind, item_id, title, at) VALUES (?, 'book', ?, ?, ?)");
  for (let i = 1; i <= 18; i++) { if (i !== 17) add.run(i, `${i}.epub`, `Book ${i}`); done.run(1, i, `Book ${i}`, i); }
  done.run(2, 1, 'Book 1', 1);
  const list = books.finishedBy(1);
  assert.equal(list.length, 15);
  assert.deepEqual(list.slice(0, 3).map((b) => b.id), [18, 16, 15]);
  assert.equal(books.finishedBy(2).length, 1);
});
test.after(() => setTimeout(() => process.exit(), 50)); // the Books folder's watcher keeps the process alive
