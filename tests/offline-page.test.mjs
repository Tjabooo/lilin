import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createServer, parseUntil, parseArgs } from '../maintenance.js';

// ---------- sw.js: page loads fall back to the stored offline page ----------

function loadWorker({ network }) {
  const handlers = {};
  const store = new Map();
  const cache = {
    match: async (url) => store.get(url)?.clone(),
    put: async (url, res) => { store.set(url, res); },
  };
  const self = {
    location: { origin: 'https://lilin.test' },
    addEventListener: (type, fn) => { handlers[type] = fn; },
    registration: { navigationPreload: { enable: async () => {} } },
    clients: { claim: async () => {} },
    skipWaiting: () => {},
  };
  const ctx = {
    self, URL, Response, console,
    caches: { open: async () => cache, keys: async () => [], delete: async () => true, match: async (url) => store.get(url)?.clone() },
    fetch: async (req) => network(typeof req === 'string' ? req : req.url),
    atob, Uint8Array, setTimeout, clearTimeout,
  };
  vm.runInNewContext(fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), ctx);
  return { handlers, store };
}

async function install(worker) {
  let done;
  worker.handlers.install({ waitUntil: (p) => { done = p; } });
  await done;
}

async function navigate(worker, url = 'https://lilin.test/title/1') {
  let response;
  const waits = [];
  worker.handlers.fetch({
    request: { method: 'GET', mode: 'navigate', url },
    preloadResponse: Promise.resolve(undefined),
    respondWith: (p) => { response = p; },
    waitUntil: (p) => waits.push(p),
  });
  const res = await response;
  await Promise.all(waits);
  return res;
}

test('sw.js stores the offline page and shows it when Lilin is down or unreachable', async () => {
  let mode = 'up';
  const worker = loadWorker({ network: async (url) => {
    if (mode === 'offline') throw new TypeError('Failed to fetch');
    if (mode === 'down' && !url.includes('offline')) return new Response('cloudflare 502', { status: 502 });
    return new Response(url.endsWith('/offline.html') ? 'OFFLINE PAGE' : 'app', { status: 200 });
  } });
  await install(worker);
  assert.ok(worker.store.has('/offline.html'));

  assert.equal(await (await navigate(worker)).text(), 'app');
  mode = 'down';
  assert.equal(await (await navigate(worker)).text(), 'OFFLINE PAGE');
  mode = 'offline';
  assert.equal(await (await navigate(worker)).text(), 'OFFLINE PAGE');
});

test('sw.js passes normal errors through and fills the page in later if install could not', async () => {
  let failOffline = true;
  const worker = loadWorker({ network: async (url) => {
    if (url.endsWith('/offline.html') && failOffline) throw new TypeError('signed out');
    return new Response(url.includes('missing') ? 'not found' : 'app', { status: url.includes('missing') ? 404 : 200 });
  } });
  await install(worker); // must not throw: push has to keep working
  assert.ok(!worker.store.has('/offline.html'));
  assert.equal((await navigate(worker, 'https://lilin.test/missing')).status, 404);
  failOffline = false;
  await navigate(worker);
  assert.ok(worker.store.has('/offline.html'));
});

test('sw.js leaves API calls and other sites alone', () => {
  const worker = loadWorker({ network: async () => new Response('x') });
  for (const request of [
    { method: 'GET', mode: 'cors', url: 'https://lilin.test/api/library' },
    { method: 'POST', mode: 'navigate', url: 'https://lilin.test/login' },
    { method: 'GET', mode: 'navigate', url: 'https://elsewhere.test/' },
  ]) {
    let called = false;
    worker.handlers.fetch({ request, respondWith: () => { called = true; }, waitUntil: () => {} });
    assert.equal(called, false, request.url);
  }
});

// ---------- maintenance.js ----------

test('parseUntil reads clock times, durations and dates', () => {
  const now = new Date(2026, 11, 11, 12, 0);
  assert.equal(parseUntil('18:30', now).getHours(), 18);
  assert.equal(parseUntil('18:30', now).getDate(), 11);
  assert.equal(parseUntil('09:00', now).getDate(), 12); // already passed today: tomorrow
  assert.equal(parseUntil('2h', now) - now, 2 * 3600e3);
  assert.equal(parseUntil('45m', now) - now, 45 * 60e3);
  assert.equal(parseUntil('', now), null);
  assert.throws(() => parseUntil('soonish', now));
  assert.deepEqual(parseArgs(['on', '--note', 'New disk']).note, 'New disk');
});

test('the maintenance stand-in answers pages with offline.html and the API with maintenance JSON', async () => {
  const until = new Date(Date.now() + 3600e3);
  const server = createServer({ note: 'Swapping a disk', until });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 503);
    const data = await health.json();
    assert.equal(data.status, 'maintenance');
    assert.equal(data.note, 'Swapping a disk');
    assert.equal(data.until, until.toISOString());
    assert.ok(Number(health.headers.get('retry-after')) >= 30);

    const page = await fetch(`${base}/title/5`);
    assert.equal(page.status, 503);
    assert.match(await page.text(), /lilin:offline-reload/);

    const font = await fetch(`${base}/fonts/bricolage-grotesque-latin.woff2`);
    assert.equal(font.status, 200);
    assert.equal(font.headers.get('content-type'), 'font/woff2');
  } finally {
    server.close();
  }
});

test("closed mode: the stand-in says kind closed and carries the Swedish note", async () => {
  const opts = parseArgs(["owners", "--closed", "--note", "Disk died", "--note-sv", "Disken dog"]);
  assert.equal(opts.closed, true);
  assert.equal(opts.noteSv, "Disken dog");
  const server = createServer({ note: opts.note, noteSv: opts.noteSv, closed: true });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const res = await fetch(`${base}/title/5`);
    assert.equal(res.status, 403); // not a 503: old service workers would swap it for their maintenance page
    assert.equal(res.headers.get("x-lilin-closed"), "1");
    // An old maintenance page polling with ?t= is told to reload; TV apps (no ?t=) keep the 503.
    assert.equal((await fetch(`${base}/api/health?t=1`)).status, 403);
    const tv = await fetch(`${base}/api/health`);
    assert.equal(tv.status, 503);
    assert.equal((await tv.json()).kind, "closed");
    const text = await res.text();
    assert.match(text, /<p lang="en">Disk died<\/p>/);
    assert.match(text, /<p lang="sv" hidden>Disken dog<\/p>/);
    assert.doesNotMatch(text, /Try now|Scheduled/i);
    assert.match(text, /<span lang="sv" hidden>om du vill veta när Lilin är tillbaka:<\/span>/);
    const data = await (await fetch(`http://127.0.0.1:${server.address().port}/api/health`)).json();
    assert.equal(data.kind, "closed");
    assert.equal(data.note, "Disk died");
    assert.equal(data.note_sv, "Disken dog");
    assert.equal(data.until, null);
  } finally {
    server.close();
  }
  const page = await import("../src/owners-only.js");
  const src = fs.readFileSync(new URL("../public/closed.html", import.meta.url), "utf8");
  const html = page.closedPage(src, { note: "hi <b>x</b>", note_sv: "hej" }, "en");
  assert.match(html, /<p lang="en">hi &lt;b&gt;x&lt;\/b&gt;<\/p>/);
  assert.match(html, /<p lang="sv" hidden>hej<\/p>/);
  const sv = page.closedPage(src, { note: "hi", note_sv: "hej" }, "sv");
  assert.match(sv, /<html lang="sv">/);
  assert.match(sv, /<p lang="sv">hej<\/p>/);
  assert.match(sv, /<p lang="en" hidden>hi<\/p>/);
  assert.equal(page.visitorLang({ headers: { cookie: "a=1; lilin_lang=sv" } }), "sv");
  assert.equal(page.visitorLang({ headers: { "accept-language": "sv-SE,sv;q=0.9" } }), "sv");
  assert.equal(page.visitorLang({ headers: { "accept-language": "en-GB" } }), "en");
  assert.doesNotMatch(html, /Try now|Scheduled/i);
});

test("owners --everyone shuts sign-in too; static files stay open", async () => {
  const { openPath } = await import("../src/owners-only.js");
  assert.equal(parseArgs(["owners", "--everyone"]).everyone, true);
  assert.equal(openPath("/signin"), true);
  assert.equal(openPath("/signin", true), false);
  assert.equal(openPath("/api/auth/login", true), false);
  assert.equal(openPath("/fonts/bricolage-grotesque-latin.woff2", true), true);
  assert.equal(openPath("/api/health", true), false);
});

test("owners --everyone --allow keeps a list of account ids", () => {
  const o = parseArgs(["owners", "--closed", "--everyone", "--allow", "1, 7,x"]);
  assert.deepEqual(o.allow, [1, 7]);
  assert.equal(o.everyone, true);
});

test("closed: shared clip pages and their player files stay open, the rest of /c/ doesn't", async () => {
  const { closedClipPath } = await import("../src/owners-only.js");
  for (const p of ["/c/AbCdEfGhIjKlMnOp", "/c/AbCdEfGhIjKlMnOp/video.mp4", "/c/AbCdEfGhIjKlMnOp/thumb.jpg", "/c/AbCdEfGhIjKlMnOp/preview/3.jpg",
    "/c/player.js", "/c/style.css", "/c/i18n-sv.js", "/c/fonts/literata-normal-latin.woff2", "/c/lilin.jpg"]) assert.equal(closedClipPath(p), true, p);
  for (const p of ["/c", "/c/", "/c/m/AbCdEfGhIjKlMnOp", "/c/oidc/login", "/c/jf/v1/pair/start", "/c/AbCdEfGhIjKlMnOp/../x", "/c/short", "/api/clips", "/"])
    assert.equal(closedClipPath(p), false, p);
});

test('a closed Lilin with an allow list still lets a TV ask for its sign-in code', async () => {
  const { closedTvSignIn } = await import('../src/owners-only.js');
  assert.equal(closedTvSignIn('/api/tv/pair/start'), true);
  assert.equal(closedTvSignIn('/api/tv/pair/poll'), true);
  assert.equal(closedTvSignIn('/api/tv/pair/approve'), false);
  assert.equal(closedTvSignIn('/api/library'), false);
});

test('the offline page: every script parses, and it reads the pictures keep.js stores', () => {
  const page = fs.readFileSync(new URL('../public/offline.html', import.meta.url), 'utf8');
  const keep = fs.readFileSync(new URL('../public/keep.js', import.meta.url), 'utf8');
  for (const [, code] of page.matchAll(/<script>([^]*?)<\/script>/g)) assert.doesNotThrow(() => new vm.Script(code));
  const cache = /const ART = '([^']+)'/.exec(keep)[1];
  assert.ok(page.includes(`cacheName: '${cache}'`));
  assert.ok(!cache.startsWith('lilin-offline-'), 'sw.js clears those when it updates');
});

test('a saved video finds its pictures by title, once its file is gone too', async () => {
  const { initShows, artForTitle } = await import('../src/shows.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-art-')), img = 'https://image.tmdb.org/t/p/';
  fs.writeFileSync(path.join(dir, '.lilin-shows.json'), JSON.stringify({
    shows: { 1: { id: 1, title: "The Queen's Gambit", poster: `${img}w342/poster.jpg`, backdrop: `${img}w780/wide.jpg` } },
    filmFiles: { x: { id: 2, title: 'Superbad', year: 2007, poster: `${img}w342/bad.jpg`, backdrop: null } } }));
  initShows({ dataDir: dir });
  assert.deepEqual(artForTitle('The Queens Gambit S01 E04'), { name: "The Queen's Gambit", poster: '/t/p/w185/poster.jpg', wide: '/t/p/w780/wide.jpg' });
  assert.deepEqual(artForTitle('Superbad (2007)'), { name: 'Superbad', poster: '/t/p/w185/bad.jpg', wide: null });
  assert.deepEqual(artForTitle('Superbad (1999)'), {});
  assert.deepEqual(artForTitle(''), {});
  fs.rmSync(dir, { recursive: true });
});
