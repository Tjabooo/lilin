import test from 'node:test';
import assert from 'node:assert/strict';
import { imageSize, lightPage } from '../src/manga-pages.js';

const png = (w, h, extra = 0) => { const b = Buffer.alloc(33 + extra); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };

test('a page\'s size is read from its first bytes', () => {
  assert.deepEqual(imageSize(png(1125, 1600)), [1125, 1600]);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0x39, 0x90, 0x03, 0x20, 3, 0, 0, 0]);
  assert.deepEqual(imageSize(jpg), [800, 14736]);
  const webp = Buffer.alloc(40); webp.write('RIFF', 0); webp.write('WEBPVP8X', 8); webp.writeUIntLE(899, 24, 3); webp.writeUIntLE(15999, 27, 3);
  assert.deepEqual(imageSize(webp), [900, 16000]);
  assert.equal(imageSize(Buffer.from('not a picture at all')), null);
});

test('one fetch for everyone asking for the same page; light pages go through as they are; a failure is asked again', async () => {
  let n = 0; const sizes = [];
  const load = async () => { n++; return new Response(png(10, 20), { headers: { 'content-type': 'image/png' } }); };
  const [a, b] = await Promise.all([lightPage(1, 0, load, (s) => sizes.push(s)), lightPage(1, 0, load)]);
  assert.equal(n, 1); assert.equal(a, b); assert.equal(a.type, 'image/png'); assert.deepEqual(a.buf, png(10, 20)); assert.deepEqual(sizes, [[10, 20]]);
  await assert.rejects(lightPage(1, 1, async () => { throw new Error('down'); }));
  assert.equal((await lightPage(1, 1, load)).type, 'image/png');
});
