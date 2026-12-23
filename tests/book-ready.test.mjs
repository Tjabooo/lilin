// A book's tidied chapters kept on disk (src/book-ready.js), pictures' sizes, and the chapter fetched ahead.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initReady, readReady, writeReady } from '../src/book-ready.js';
import { imageSize } from '../src/book-files.js';
import { openingAt } from '../public/reading-time.js';

test('book-ready: kept for the same file only, and only when every chapter is there', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-ready-'));
  try {
    initReady(dir);
    const row = { id: 7, path: 'a.epub', mtime: 5, size: 9, source: null }, book = { chapters: [{}, {}] };
    const data = { html: ['<p>a</p>', '<p>b</p>'], words: [1, 1], entryWords: [2] };
    assert.equal(await readReady(row, book), null);
    await writeReady(row, book, data);
    assert.deepEqual((await readReady(row, book)).html, data.html);
    assert.equal(await readReady({ ...row, mtime: 6 }, book), null, 'the file changed');
    assert.equal(await readReady(row, { chapters: [{}, {}], split: true }), null, 'cut another way');
    fs.writeFileSync(path.join(dir, 'book-ready', '7.gz'), 'broken');
    assert.equal(await readReady(row, book), null, 'a damaged file is made again');
  } finally { initReady(null); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('imageSize: PNG, GIF, JPEG (one stored on its side shows turned), WebP', () => {
  const pad = (b) => Buffer.concat([b, Buffer.alloc(40)]);
  const png = Buffer.alloc(40); png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(640, 16); png.writeUInt32BE(480, 20);
  assert.deepEqual(imageSize(png), { w: 640, h: 480 });
  const gif = Buffer.alloc(40); gif.write('GIF89a'); gif.writeUInt16LE(30, 6); gif.writeUInt16LE(20, 8);
  assert.deepEqual(imageSize(gif), { w: 30, h: 20 });
  const sof = Buffer.from([0xff, 0xc0, 0, 17, 8, 0, 100, 0, 200, 3]);
  assert.deepEqual(imageSize(pad(Buffer.concat([Buffer.from([0xff, 0xd8]), sof]))), { w: 200, h: 100 });
  const exif = Buffer.from([0xff, 0xe1, 0, 34, ...Buffer.from('Exif\0\0MM'), 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(imageSize(pad(Buffer.concat([Buffer.from([0xff, 0xd8]), exif, sof]))), { w: 100, h: 200 });
  const webp = Buffer.alloc(40); webp.write('RIFF'); webp.write('WEBPVP8X', 8); webp.writeUIntLE(799, 24, 3); webp.writeUIntLE(599, 27, 3);
  assert.deepEqual(imageSize(webp), { w: 800, h: 600 });
  assert.equal(imageSize(pad(Buffer.from('<svg xmlns="x"></svg>'))), null);
});

test('openingAt: the chapter a book most likely opens at', () => {
  assert.equal(openingAt({}), null, 'from the start: firstSection says where');
  assert.equal(openingAt({ progress: { chapter: 4, percent: 30, at: 5 } }), 4);
  assert.equal(openingAt({ progress: { chapter: 9, percent: 100, done: 1 } }), null, 'finished: from the start');
  assert.equal(openingAt({ progress: { chapter: 3, percent: 20, done: 1 } }), 3, 'read again');
  assert.equal(openingAt({ progress: { chapter: 4, percent: 30, at: 5 } }, { chapter: 2 }), 2);
  assert.equal(openingAt({ progress: { chapter: 4, percent: 30, at: 5 } }, null, { chapter: 6, t: 9 }), 6, 'a place not sent yet');
  assert.equal(openingAt({ progress: { chapter: 4, percent: 30, at: 10 } }, null, { chapter: 6, t: 9 }), 4);
});
