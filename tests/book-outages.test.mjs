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

test('one stalled genre cannot hold the other rows, and its result is reused', async t => {
  const slow = Promise.withResolvers();
  let genreRequests = 0;
  const docs = Array.from({ length: 10 }, (_, n) => ({ key: '/works/OL' + (8500 + n) + 'W', title: 'Fixture ' + n, cover_i: n + 1 }));
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/trending/')) return Response.json({ works: docs });
    if (url.includes('/works/')) return Response.json({ description: 'Fixture text' });
    if (new URL(url).searchParams.get('q')?.includes('subject_key:mystery')) { genreRequests++; await slow.promise; }
    return Response.json({ docs });
  });
  const start = performance.now();
  const fallback = setTimeout(slow.resolve, 2200);
  let page;
  try { page = await home(); } finally { clearTimeout(fallback); slow.resolve(); }
  t.diagnostic('cold catalogue with one stalled genre = ' + Math.round(performance.now() - start) + ' ms');
  assert.equal(page.rows.length, 4);
  assert.equal(page.top.length, 10);
  assert.equal(page.trending.length, 10);
  assert.equal((await home()).rows.length, 5);
  assert.equal(genreRequests, 1);
});

test('the front page gives a slow writer a short head start then uses the catalogue spelling', async t => {
  const slow = Promise.withResolvers();
  const { named, namedHome } = await import('../src/book-catalogue.js');
  const data = { rows: [{ items: [{ authorKeys: ['OL9300A'], authors: ['Initial'] }] }] };
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/authors/')) { await slow.promise; return Response.json({ name: 'Updated' }); }
    return Response.json({ search: [] });
  });
  const start = performance.now();
  const fallback = setTimeout(slow.resolve, 1700);
  let page;
  try { page = await namedHome(data); } finally { clearTimeout(fallback); slow.resolve(); }
  t.diagnostic('front page writer wait = ' + Math.round(performance.now() - start) + ' ms');
  assert.equal(page.rows[0].items[0].authors[0], 'Initial');
  assert.equal((await named(data)).rows[0].items[0].authors[0], 'Updated');
});

test('if all rows miss the deadline the first useful one wins, without caching an empty result', async t => {
  const lag = Promise.withResolvers(), last = Promise.withResolvers();
  const fallback = setTimeout(last.resolve, 2400);
  const first = setTimeout(lag.resolve, 900);
  const docs = [{ key: '/works/OL9420W', title: 'Fixture', cover_i: 1 }];
  t.mock.method(globalThis, 'fetch', async url => {
    const q = new URL(url).searchParams.get('q');
    if (q?.includes('subject_key:fantasy')) await lag.promise;
    else await last.promise;
    return Response.json({ docs });
  });
  let firstPage;
  try { firstPage = await home(); }
  finally { clearTimeout(first); clearTimeout(fallback); lag.resolve(); last.resolve(); }
  assert.deepEqual(firstPage.rows.map(r => r.id), ['fantasy']);
  assert.equal((await home()).rows.length, 5);
});
