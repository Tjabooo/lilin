// Books without a connection (public/books-offline.js, sw.js): saving, reading from the saved copy, and sending what waited.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createOffline, FONTS, isAway } from '../public/books-offline.js';
import { searchTexts, mentions } from '../public/book-text.js';

const read = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const info = (over = {}) => ({ id: 7, title: 'Emma', authors: ['Jane Austen'], format: 'epub', size: 500, cover: '/api/books/cover/7?v=1', chapters: [{}, {}, {}], progress: null, ...over });
const chapters = [{ base: 'Text/a.xhtml', html: '<p>Emma Woodhouse, handsome, clever, and rich.</p><img src="../Images/p%201.jpg"/>' }, { base: 'Text/b.xhtml', html: '<p>Mr. Knightley came.</p><p>Emma laughed.</p>' }, { base: 'Text/c.xhtml', html: '<p>The end.</p>' }];

// A browser with a cache, storage and a server that can go away.
function phone({ book = info(), fail = () => null, page = true } = {}) {
  const disk = new Map(), ls = new Map(), asked = [];
  const strip = (u) => (typeof u === 'string' ? u : u.url).replace('https://lilin.test', '');
  const cache = { match: async (u) => disk.get(strip(u))?.clone(), put: async (u, r) => { disk.set(strip(u), r); }, delete: async (u) => disk.delete(strip(u)), keys: async () => [...disk.keys()].map((k) => ({ url: `https://lilin.test${k}` })) };
  const env = {
    localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k), key: (i) => [...ls.keys()][i] ?? null, get length() { return ls.size; } },
    caches: { open: async () => cache, match: async (u) => (page && /kept-book|offline\.html/.test(u) ? new Response('page') : undefined) },
    navigator: { serviceWorker: { ready: Promise.resolve({ active: { postMessage(_, [p]) { p.reply(false); } } }) }, storage: { persist: async () => true } },
    MessageChannel: class { constructor() { this.port1 = {}; this.port2 = { reply: (ok) => this.port1.onmessage({ data: ok }) }; } },
    setTimeout: (fn, ms) => setTimeout(fn, ms > 1000 ? 5 : 0), clearTimeout, Response, DOMParser: class { parseFromString(s) { return { body: { textContent: s.replace(/<[^>]+>/g, '') } }; } },
    fetch: async (url, opts) => {
      asked.push(url);
      assert.equal(opts.headers['X-Lilin-Save'], '1');
      const bad = fail(url, asked.filter((x) => x === url).length);
      if (bad === 'drop') throw new TypeError('Failed to fetch');
      if (bad) return new Response('', { status: bad });
      const ch = /chapter\/(\d+)$/.exec(url);
      return new Response(ch ? JSON.stringify(chapters[ch[1]]) : /\/7$/.test(url) ? JSON.stringify(book) : /marks$/.test(url) ? JSON.stringify(/book/.test(url.slice(11)) ? { bookmarks: [] } : { mine: [], shared: [] }) : 'x', { headers: { 'Content-Type': 'application/json' } });
    },
  };
  return { shelf: createOffline(env), env, disk, ls, asked, json: (k) => JSON.parse(ls.get(k) ?? 'null') };
}
const post = (body) => ({ method: 'POST', body: JSON.stringify(body) });
const down = async () => { throw Object.assign(new Error('No connection'), { offline: true }); };

test('saving a book keeps its chapters, pictures, cover, marks and the typefaces, and says how big it is', async () => {
  const p = phone(), seen = [];
  p.shelf.onChange((id) => seen.push([id, p.shelf.job(id)?.have]));
  assert.deepEqual(await p.shelf.save({ id: 7, title: 'Emma' }), { ok: true });
  for (const k of ['/api/books/7', '/api/books/7/chapter/2', '/api/books/7/res?p=Images%2Fp%201.jpg', '/api/books/cover/7?v=1', '/api/books/7/marks', '/api/books/7/bookmarks', ...FONTS]) assert.ok(p.disk.has(k), k);
  const e = p.shelf.entry(7);
  assert.equal(e.done, true); assert.equal(e.have, 3); assert.ok(e.bytes > 200);
  assert.ok(seen.some(([, have]) => have === 1) && seen.at(-1)[1] === undefined, 'said as it went, and at the end');
  assert.ok(FONTS.every((f) => fs.existsSync(new URL(`../public${f}`, import.meta.url))), 'every typeface is there');
});

test('a wobbly connection is tried again; a lost one keeps what came, and the next save goes on from there', async () => {
  let off = true;
  const p = phone({ fail: (url, n) => (/chapter\/1$/.test(url) && off ? 'drop' : /chapter\/0$/.test(url) && n < 3 ? 'drop' : null) });
  const r = await p.shelf.save({ id: 7 });
  assert.equal(r.ok, false); assert.equal(r.offline, true);
  assert.equal(p.shelf.isSaved(7), false); assert.ok(p.shelf.entry(7), 'listed as not finished');
  off = false;
  const before = p.asked.filter((u) => /chapter\/0$/.test(u)).length;
  assert.equal((await p.shelf.save({ id: 7 })).ok, true);
  assert.equal(p.asked.filter((u) => /chapter\/0$/.test(u)).length, before, 'chapter 1 wasn’t fetched again');
  assert.equal(p.shelf.isSaved(7), true);
});

test('a picture the book doesn’t have is no reason to stop; a full device and a missing page are said', async () => {
  assert.equal((await phone({ fail: (u) => (/res/.test(u) ? 404 : null) }).shelf.save({ id: 7 })).ok, true);
  const full = phone(); const c = await full.env.caches.open(); c.put = async () => { throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); };
  assert.equal((await full.shelf.save({ id: 7 })).full, true);
  assert.equal((await phone({ page: false }).shelf.save({ id: 7 })).page, true);
});

test('stopping, and removing a book, leaves nothing of it behind', async () => {
  const p = phone(), going = p.shelf.save({ id: 7 }); p.shelf.stop(7);
  assert.equal((await going).stopped, true);
  await p.shelf.save({ id: 7 }); p.disk.set('/api/books/70', new Response('other')); await p.shelf.drop(7);
  assert.deepEqual([...p.disk.keys()], ['/api/books/70']); assert.equal(p.shelf.entry(7), null);
});

test('a book saved before saves said when they were done still counts, and follows a new file', async () => {
  const p = phone(); p.ls.set('lilin:offline:books', JSON.stringify({ 7: { title: 'Emma', at: 1 } }));
  assert.equal(p.shelf.isSaved(7), true);
  p.shelf.follow(info()); assert.equal(p.shelf.isSaved(7), true, 'the old copy opens meanwhile'); await p.shelf.job(7).promise;
  const n = p.asked.length; p.shelf.follow(info()); assert.equal(p.asked.length, n, 'nothing new, nothing fetched');
});

test('without a connection: chapters, search and Who’s this? come from the saved copy', async () => {
  const p = phone(); await p.shelf.save({ id: 7 });
  const api = p.shelf.api(down);
  assert.equal((await api('/api/books/7')).title, 'Emma');
  assert.match((await api('/api/books/7/chapter/1')).html, /Knightley/);
  assert.deepEqual((await api('/api/books/7/search?q=emma')).results.map((r) => [r.chapter, r.index]), [[0, 0], [1, 0]]);
  const w = await api('/api/books/7/who?name=Emma&upto=0'); assert.equal(w.count, 1); assert.match(w.first.snippet, /^Emma Woodhouse/);
  await assert.rejects(api('/api/books/8/chapter/0'), isAway); // not saved: said as before
  let asked = 0; const kept = p.shelf.api(async () => { asked++; return {}; }, { keptFirst: true });
  assert.equal((await kept('/api/books/7')).title, 'Emma'); assert.equal(asked, 0, 'the offline page never waits for the network');
});

test('a refusal is still a refusal, connection or not', async () => {
  const api = phone().shelf.api(async () => { throw Object.assign(new Error('Pick some words first.'), { status: 400 }); });
  await assert.rejects(api('/api/books/7/marks', post({ op: 'add' })), /Pick some words/);
});

test('highlights and bookmarks made on a plane show at once, can be changed, and reach Lilin in order', async () => {
  const p = phone(); await p.shelf.save({ id: 7 });
  const api = p.shelf.api(down);
  const a = (await api('/api/books/7/marks', post({ op: 'add', chapter: 1, start: 4, end: 9, text: 'Knigh', color: 'yellow', note: '' }))).mark;
  const b = (await api('/api/books/7/marks', post({ op: 'add', chapter: 0, start: 0, end: 4, text: 'Emma', color: 'pink', note: '' }))).mark;
  assert.ok(a.id < 0 && b.id < 0 && a.id !== b.id);
  assert.equal((await api('/api/books/7/marks', post({ op: 'edit', id: a.id, note: 'him!' }))).mark.note, 'him!');
  await api('/api/books/7/marks', post({ op: 'delete', id: b.id }));
  assert.deepEqual((await api('/api/books/7/marks')).mine.map((m) => m.note), ['him!']);
  const bm = (await api('/api/books/7/bookmarks', post({ op: 'add', chapter: 2, offset: 3, percent: 90, snippet: 'end' }))).bookmarks;
  assert.equal(bm.length, 1);
  for (let i = 0; i < 40; i++) await api('/api/reading/time', post({ kind: 'book', id: 7, secs: 60, day: '2026-12-20' }));
  assert.deepEqual(await api('/api/reading/left', post({ id: 7 })), {});

  const sent = [];
  const server = async (path, o) => { const body = JSON.parse(o.body); sent.push([path, body]); return /\/marks$/.test(path) && /books\/7\/marks/.test(path) ? { mark: { id: 55, ...body } } : /bookmarks/.test(path) ? { bookmarks: [{ id: 9, chapter: 2, offset: 3 }] } : { ok: true }; };
  await p.shelf.sync(server);
  assert.deepEqual(sent.map(([path, x]) => [path.split('/').pop(), x.op ?? x.secs, x.note ?? x.late]), [['marks', 'add', 'him!'], ['bookmarks', 'add', undefined], ['time', 1800, true], ['time', 600, true]]);
  assert.deepEqual(p.json('lilin:books:outbox'), []);
  // the page still knows them by the names it gave them
  const live = p.shelf.api(server);
  await live('/api/books/7/marks', post({ op: 'delete', id: a.id })); assert.equal(sent.at(-1)[1].id, 55);
  await live('/api/books/7/bookmarks', post({ op: 'delete', id: bm[0].id })); assert.equal(sent.at(-1)[1].id, 9);
});

test('a sync that’s cut off keeps the rest; a change the server refuses isn’t tried for ever', async () => {
  const p = phone(), api = p.shelf.api(down);
  for (const start of [1, 2, 3]) await api('/api/books/7/marks', post({ op: 'add', chapter: 0, start, end: 9, text: 'x' }));
  let n = 0;
  await p.shelf.sync(async (_, o) => { if (++n === 2) throw Object.assign(new Error(''), { status: 502 }); return { mark: { id: n, ...JSON.parse(o.body) } }; });
  assert.equal(p.json('lilin:books:outbox').length, 2);
  await p.shelf.sync(async () => { throw Object.assign(new Error('gone'), { status: 404 }); });
  assert.equal(p.json('lilin:books:outbox').length, 0);
});

test('your place: the latest reading wins, whichever device it was on', async () => {
  const p = phone(), sent = [];
  p.shelf.keepPlace(7, { chapter: 5, pos: 0.5, percent: 40 }, 1000);
  const t = p.shelf.placeOf(7).t;
  const server = (at) => async (path, o) => { const b = JSON.parse(o.body); sent.push(b); return b.base < at ? { ok: false, stale: true, progress: { chapter: 2, at } } : { ok: true, at: at + 1 }; };
  await p.shelf.sync(server(2000)); // the laptop read a bit, before this phone did
  assert.deepEqual(sent.map((b) => [b.chapter, b.base, b.t]), [[5, 1000, undefined], [5, 2000, undefined]]); assert.equal(p.shelf.placeOf(7), null);
  sent.length = 0; p.shelf.keepPlace(7, { chapter: 5, pos: 0.5, percent: 40 }, 1000);
  await p.shelf.sync(server(t + 1e6)); // the laptop read on afterwards: its place stays
  assert.equal(sent.length, 1); assert.equal(p.shelf.placeOf(7), null);
  p.shelf.keepPlace(7, { chapter: 5 }, null); await p.shelf.sync(server(1), { open: 7 }); assert.ok(p.shelf.placeOf(7), 'the open book’s reader sends its own');
});

test('finished on a plane stays finished when you page back; another person’s reading isn’t sent as yours', async () => {
  const p = phone();
  p.shelf.keepPlace(7, { chapter: 2, finished: true }, 1); p.shelf.keepPlace(7, { chapter: 0 }, 1);
  assert.equal(p.shelf.placeOf(7).finished, true);
  const q = phone(); await q.shelf.sync(async () => ({}), { me: 1 }); q.shelf.keepPlace(7, { chapter: 1 }, 1);
  const sent = []; await q.shelf.sync(async (x) => { sent.push(x); return {}; }, { me: 2 });
  assert.deepEqual(sent, []); assert.ok(q.shelf.placeOf(7));
});

test('search and names: quotes match plain ones, two hundred at most, nothing past the chapter you’re in', () => {
  assert.equal(searchTexts(['It’s — fine'], "it's - fine").results.length, 1);
  const r = searchTexts([Array(300).fill('cat').join(' ')], 'cat'); assert.equal(r.results.length, 200); assert.equal(r.more, true);
  const hit = searchTexts([`${'alphabet '.repeat(20)}needle ${'haystack '.repeat(20)}`], 'needle').results[0];
  assert.match(hit.before, /^…(alphabet )+$/); assert.match(hit.after, /^( haystack)+…$/, 'whole words either side');
  assert.equal(searchTexts(['a'], 'a').results.length, 0);
  assert.equal(mentions(['Ann sat.', 'Ann left. Joanna stayed.'], 'Ann', 1).count, 2);
  assert.throws(() => mentions(['x'], '!', 0), (e) => e.status === 400);
});

test('a place Lilin has is in the saved copy too, for the next time there’s no connection', async () => {
  const p = phone(); await p.shelf.save({ id: 7 });
  const saved = async () => (await p.disk.get('/api/books/7').clone().json()).progress;
  assert.equal(await saved(), null);
  p.shelf.keepPlace(7, { chapter: 2, pos: 0.5, offset: 40, percent: 80 });
  assert.equal(await p.shelf.sync(async () => ({ ok: true, at: 900 })), 1);
  assert.deepEqual(await saved(), { chapter: 2, pos: 0.5, offset: 40, percent: 80, done: 0, at: 900 });
  assert.equal(p.shelf.placeOf(7), null);
  await p.shelf.api(async () => ({ ok: false, stale: true, at: 950, progress: { chapter: 1, pos: 0, offset: 3, percent: 40, done: 0, at: 950 } }))('/api/books/7/progress', post({ chapter: 0, pos: 0, offset: 1, percent: 2, base: 900 }));
  assert.equal((await saved()).chapter, 1, 'read on elsewhere: that place');
});

// ---------- the page and sw.js ----------

test('the offline reader: sw.js stores every file it uses', () => {
  const listed = new Set([...read('sw.js').match(/BOOK_FILES = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
  const used = new Set([...read('kept-book.html').matchAll(/(?:href|src)="\/kept\/([^"]+)"/g)].map((m) => m[1]));
  for (const name of used) if (name.endsWith('.js')) for (const m of read(name).matchAll(/(?:^import\b[^;]*?from |^export \{[^}]*\} from |import\()['"`]\.\/([^'"`]+)['"`]/gm)) used.add(m[1].replace('${lang}', 'sv'));
  assert.deepEqual([...used].sort(), [...listed].sort());
  for (const name of used) if (name.endsWith('.css')) assert.doesNotMatch(read(name), /url\(["']?(?!["']?(?:data:|\/|#))/, name);
});

function worker({ kept = {}, network }) {
  const handlers = {}, store = new Map(Object.entries(kept)), waits = [];
  const key = (u) => (typeof u === 'string' ? u : u.url).replace('https://lilin.test', '');
  const cache = { match: async (u) => store.get(key(u))?.clone(), put: async (u, r) => { store.set(key(u), r); } };
  vm.runInNewContext(read('sw.js').replace('HANG_MS = 4000', 'HANG_MS = 20'), { self: { location: { origin: 'https://lilin.test' }, addEventListener: (t, fn) => { handlers[t] = fn; }, registration: {}, clients: {}, skipWaiting() {} },
    caches: { open: async () => cache, match: async (u) => cache.match(u) }, URL, Response, console, setTimeout, clearTimeout, fetch: async (r) => network(key(r)) });
  return { store, get: async (url, headers = {}, mode = 'cors') => { let a; handlers.fetch({ request: { method: 'GET', mode, url: `https://lilin.test${url}`, headers: new Headers(headers) }, respondWith: (p) => { a = p; }, waitUntil: (p) => waits.push(p) }); const r = await a; await Promise.all(waits); return r; } };
}

test('sw.js: a saved book answers when the network fails, errors or hangs; saving goes past it', async () => {
  const kept = () => ({ '/api/books/7/chapter/1': new Response('KEPT'), '/kept-book.html': new Response('PAGE'), '/fonts/literata-normal-latin.woff2': new Response('FONT') });
  for (const network of [async () => { throw new TypeError('offline'); }, async () => new Response('', { status: 502 }), () => new Promise(() => {})]) {
    const w = worker({ kept: kept(), network });
    assert.equal(await (await w.get('/api/books/7/chapter/1')).text(), 'KEPT');
    assert.equal(await (await w.get('/kept-book.html', {}, 'navigate')).text(), 'PAGE');
    assert.equal(await (await w.get('/fonts/literata-normal-latin.woff2')).text(), 'FONT');
    assert.equal(await w.get('/api/books/7/chapter/1', { 'X-Lilin-Save': '1' }), undefined, 'straight to the server');
  }
});

test('sw.js: a saved book’s newer answers are stored, never someone else’s and never for books that aren’t saved', async () => {
  const w = worker({ kept: { '/api/books/7': new Response('OLD') }, network: async () => new Response('NEW') });
  await w.get('/api/books/7', { 'X-Lilin-View-As': '3' }); assert.equal(await w.store.get('/api/books/7').clone().text(), 'OLD');
  assert.equal(await (await w.get('/api/books/7')).text(), 'NEW'); assert.equal(await w.store.get('/api/books/7').clone().text(), 'NEW');
  await w.get('/api/books/8'); assert.equal(w.store.has('/api/books/8'), false);
});
