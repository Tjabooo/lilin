import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { zipWriter, cutAt, fileName, fetchAll } from '../src/manga-epub.js';

test('zip: stored entries, mimetype first and readable back', async () => {
  const parts = [];
  const zip = zipWriter(async (b) => { parts.push(b); });
  await zip.add('mimetype', 'application/epub+zip');
  await zip.add('OEBPS/a.txt', 'hello');
  await zip.finish();
  const buf = Buffer.concat(parts);
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  assert.equal(buf.toString('latin1', 30, 38), 'mimetype');
  assert.equal(buf.toString('latin1', 38, 58), 'application/epub+zip');
  const end = buf.length - 22;
  assert.equal(buf.readUInt32LE(end), 0x06054b50);
  assert.equal(buf.readUInt16LE(end + 10), 2);
  const cd = buf.readUInt32LE(end + 16);
  assert.equal(buf.readUInt32LE(cd), 0x02014b50);
  assert.equal(buf.readUInt32LE(cd + 16), zlib.crc32(Buffer.from('application/epub+zip')) >>> 0);
});

test('cutAt: cuts at a blank gutter in the lower part of the screen', () => {
  const w = 8, h = 100;
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[(y * w + x) * 3] = (x % 8 < 4) * 255; // busy rows
  for (let y = 70; y < 75; y++) raw.fill(255, y * w * 3, (y + 1) * w * 3); // a white gutter
  assert.equal(cutAt(raw, w, h, 0, 90), 75);
  for (let y = 70; y < 75; y++) for (let x = 0; x < w; x++) raw[(y * w + x) * 3] = (x % 8 < 4) * 255;
  assert.ok(cutAt(raw, w, h, 0, 90) <= 90);
});

test('fileName: series and chapter span, no path characters', () => {
  assert.equal(fileName({ title: 'A/B: C' }, [{ name: 'Chapter 1' }, { name: 'Chapter 10' }]), 'A B C - Ch 1 – Ch 10.fxl.kepub.epub');
  assert.equal(fileName({ title: 'X' }, [{ name: 'Chapter 5' }]), 'X - Ch 5.fxl.kepub.epub');
});

test('fetchAll: keeps order, a failed page is null', async () => {
  const got = await fetchAll(6, async (i) => { if (i === 3) throw new Error('x'); await new Promise((r) => setTimeout(r, (6 - i) * 2)); return i; });
  assert.deepEqual(got, [0, 1, 2, null, 4, 5]);
});
