import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { once } from 'node:events';
import { pageCount, pageBytes, page, listing } from '../src/manga.js';

const manifest = (...pages) => Response.json({ data: { fetchChapterPages: { pages } } });
const picture = () => new Response(Uint8Array.of(10, 11), { headers: { 'Content-Type': 'image/jpeg' } });

test('concurrent reader and EPUB lookups share one manifest and release failed lookups', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (!url.endsWith('graphql')) return picture();
    if (++calls === 1) throw new Error('offline');
    return manifest('/first', '/second');
  });
  const first = await Promise.allSettled(Array.from({ length: 10 }, () => pageCount(12001)));
  assert.equal(first.filter((r) => r.status === 'rejected').length, 10);
  assert.equal(calls, 1);
  const counts = await Promise.all(Array.from({ length: 10 }, () => pageCount(12001)));
  assert.ok(counts.every((n) => n === 2));
  assert.deepEqual(await pageBytes(12001, 0), Buffer.from([10, 11]));
  assert.equal(calls, 2);
});

test('one coordinated refresh recovers stale comic images before any headers go out', async (t) => {
  let lookups = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('graphql')) return manifest(++lookups === 1 ? '/expired' : '/fresh');
    if (url.endsWith('/expired')) return new Response('gone', { status: 404 });
    return picture();
  });
  await pageCount(12002);
  const res = new PassThrough();
  let headers = 0;
  res.writeHead = (status) => { headers++; assert.equal(status, 200); };
  const end = once(res, 'end');
  res.resume();
  const [, bytes] = await Promise.all([page(res, 12002, 0), pageBytes(12002, 0), end]);
  assert.deepEqual(bytes, Buffer.from([10, 11]));
  assert.equal(lookups, 2);
  assert.equal(headers, 1);
});

test('missing pages retry at most once and an HTML error cannot go into an EPUB', async (t) => {
  let lookups = 0, images = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('graphql')) { lookups++; return manifest('/missing', '/html'); }
    images++;
    if (url.endsWith('/html')) return new Response('bad', { headers: { 'Content-Type': 'text/html' } });
    return new Response(null, { status: 404 });
  });
  await pageCount(12003);
  await assert.rejects(pageBytes(12003, 0), { status: 404 });
  assert.equal(lookups, 2);
  assert.equal(images, 2);
  await assert.rejects(pageBytes(12003, 1), { status: 502 });
  assert.equal(images, 3);
});

test('a stale listing survives a source outage with bounded refreshes and recovers', async (t) => {
  let now = Date.now(), calls = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    if (calls === 2) throw new Error('unavailable');
    return Response.json({ data: { fetchSourceManga: { mangas: [{ id: calls }], hasNextPage: false } } });
  });
  const load = () => listing('42', 'POPULAR');
  assert.equal((await load()).items[0].id, 1);
  now += 21 * 60000;
  for (let i = 0; i < 10; i++) {
    await load();
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(calls, 2);
  assert.equal((await load()).items[0].id, 1);
  now += 61000;
  await load();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await load()).items[0].id, 3);
});

test('a cold listing failure backs off by source and page, then shares a single retry', async t => {
  let now = Date.now(), calls = 0, down = true;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { s, t: type, p } = JSON.parse(options.body).variables;
    if (s === '51' && type === 'POPULAR' && p === 1) {
      calls++;
      if (down) throw new Error('unavailable');
    }
    return Response.json({ data: { fetchSourceManga: { mangas: [{ id: 1 }], hasNextPage: false } } });
  });
  const load = () => listing('51', 'POPULAR');
  for (let i = 0; i < 10; i++) await assert.rejects(load(), { status: 502 });
  assert.equal(calls, 1);
  for (const other of [listing('52', 'POPULAR'), listing('51', 'LATEST'), listing('51', 'POPULAR', 2)]) {
    assert.equal((await other).items.length, 1);
  }
  now += 61000;
  down = false;
  assert.ok((await Promise.all(Array.from({ length: 10 }, load))).every(result => result.items.length === 1));
  assert.equal(calls, 2);
});

test('leaving during the chapter lookup releases the image response', async (t) => {
  let cancelled = 0;
  t.mock.method(globalThis, 'fetch', async (url) => url.endsWith('graphql') ? manifest('/gone')
    : new Response(new ReadableStream({ cancel() { cancelled++; } }), { headers: { 'Content-Type': 'image/png' } }));
  await page({ destroyed: true }, 12004, 0);
  assert.equal(cancelled, 1);
});
