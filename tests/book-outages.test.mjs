import test from 'node:test';
import assert from 'node:assert/strict';
import { home, writer, clearCache, olStatus, resetOpenLibraryGate } from '../src/book-catalogue.js';

test.beforeEach(() => { clearCache(); resetOpenLibraryGate(); });

test('an expired work stays available for five minutes after a failed refresh', async (t) => {
  let now = Date.now(), hits = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async () => {
    if (++hits > 1) return new Response(null, { status: 503 });
    return Response.json({ authors: [] });
  });
  const read = () => writer('OL8101W');
  assert.equal(await read(), null);
  now += 25 * 3600000;
  for (let i = 0; i < 10; i++) assert.equal(await read(), null);
  assert.equal(hits, 2);
  now += 300001;
  assert.equal(await read(), null);
  assert.equal(hits, 3);
});

test('a 429 stops queued lookups and earlier successful replies cannot reopen the gate', async (t) => {
  let now = Date.now(), hits = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async () => {
    if (++hits === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
    return Response.json({ authors: [] });
  });
  const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => writer('OL' + (8200 + i) + 'W')));
  assert.equal(hits, 4);
  assert.equal(results.filter((r) => r.status === 'rejected').length, 7);
  assert.equal(olStatus().active, 0);
  assert.equal(olStatus().queued, 0);
  assert.equal(olStatus().down, true);
  now += 61000;
  await writer('OL8299W');
  assert.equal(hits, 5);
  assert.equal(olStatus().down, false);
});

test('slow optional descriptions do not hold up the whole catalogue and enrich the next visit', async (t) => {
  const works = [8301, 8302].map((n) => ({ key: '/works/OL' + n + 'W', title: 'Test ' + n, cover_i: n }));
  const slow = Promise.withResolvers();
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests++;
    if (url.includes('/trending/')) return Response.json({ works });
    if (url.includes('/works/OL8302W.json')) await slow.promise;
    if (url.includes('/works/')) return Response.json({ description: 'A new book' });
    return Response.json({ docs: works });
  });
  const start = performance.now();
  const fallback = setTimeout(slow.resolve, 1500);
  const first = await home();
  const elapsed = Math.round(performance.now() - start);
  t.diagnostic('time to rows with one delayed description in ms = ' + elapsed);
  clearTimeout(fallback);
  slow.resolve();
  await new Promise((ok) => setImmediate(ok));
  const before = requests;
  const second = await home();
  assert.ok(elapsed < 1200);
  assert.ok(first.rows.length);
  assert.deepEqual(first.hero.map((c) => c.description), ['A new book', '']);
  assert.deepEqual(second.hero.map((c) => c.description), ['A new book', 'A new book']);
  assert.equal(requests, before);
});
