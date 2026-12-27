// Comics without a connection (public/comics-offline.js, sw.js, kept-comic.html): the saved copy, your place, and sending what waited.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createComicsOffline } from '../public/comics-offline.js';

const read = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const chapter = (id, n, { prev = null, next = null, read: r = null } = {}) => ({ chapter: { id, name: `Chapter ${n}` }, series: { id: 9, title: 'Punpun', kind: 'Manga' },
  pages: [0, 1, 2, 3].map((i) => `/api/manga/page/${id}/${i}`), prev: prev && { id: prev[0], name: `Chapter ${prev[1]}` }, next: next && { id: next[0], name: `Chapter ${next[1]}` }, read: r });
// Saved: chapters 5, 6 and 8 (ids 105, 106, 108); 7 isn't. 8 was the newest when it was saved.
function phone(saved = [chapter(105, 5, { prev: [104, 4], next: [106, 6] }), chapter(106, 6, { prev: [105, 5], next: [107, 7] }), chapter(108, 8, { prev: [107, 7] })]) {
  const disk = new Map(), ls = new Map();
  const strip = (u) => (typeof u === 'string' ? u : u.url).replace('https://lilin.test', '');
  const cache = { match: async (u) => disk.get(strip(u))?.clone(), put: async (u, r) => { disk.set(strip(u), r); }, delete: async (u) => disk.delete(strip(u)), keys: async () => [...disk.keys()].map((k) => ({ url: `https://lilin.test${k}` })) };
  const list = {};
  for (const c of saved) {
    disk.set(`/api/manga/chapter/${c.chapter.id}`, new Response(JSON.stringify(c)));
    for (const p of c.pages) disk.set(p, new Response('x'));
    list[c.chapter.id] = { series: 'Punpun', seriesId: 9, kind: 'Manga', name: c.chapter.name, num: null, pages: 4, bytes: 10, cover: '/api/manga/cover/9', at: 1 };
  }
  disk.set('/api/manga/cover/9', new Response('x'));
  ls.set('lilin:offline:comics', JSON.stringify(list));
  const env = { localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)) }, caches: { open: async () => cache }, navigator: {} };
  return { shelf: createComicsOffline(env), disk, ls, json: (k) => JSON.parse(ls.get(k) ?? '{}') };
}
const post = (body) => ({ method: 'POST', body: JSON.stringify(body) });
const away = () => Object.assign(new Error('No connection'), { offline: true });
const down = async () => { throw away(); };
const never = async (path) => { throw new Error(`asked the network for ${path}`); };

test('on the offline page the saved copy answers and the network isn’t asked', async () => {
  const p = phone(), api = p.shelf.api(never, { keptOnly: true });
  const five = await api('/api/manga/chapter/105');
  assert.equal(five.next.id, 106); assert.equal(five.prev, null, 'the one before isn’t here');
  const six = await api('/api/manga/chapter/106');
  assert.equal(six.next, null); assert.equal(six.missing.id, 107); assert.equal(six.skipTo.id, 108);
  const eight = await api('/api/manga/chapter/108');
  assert.equal(eight.next, null); assert.equal(eight.last, true); assert.equal(eight.prev, null);
  assert.deepEqual((await api('/api/manga/series/9')).chapters.map((c) => c.id), [108, 106, 105], 'newest first, as the server’s picker');
  assert.deepEqual(await api('/api/reading/left', post({ kind: 'comic' })), {});
  await assert.rejects(p.shelf.api(down, { keptOnly: true })('/api/manga/chapter/107'), /No connection/);
});

test('a chapter saved after the newest one follows it', async () => {
  const p = phone([chapter(108, 8), chapter(109, 9, { prev: [108, 8] })]);
  assert.equal((await p.shelf.api(never, { keptOnly: true })('/api/manga/chapter/108')).next.id, 109);
});

test('your place is kept, opens there, and is sent once with when it was read', async () => {
  const p = phone(), api = p.shelf.api(never, { keptOnly: true }), t = Date.now();
  await api('/api/manga/progress', post({ chapterId: 106, page: 2, pages: 4, pos: 0.25 }));
  assert.equal((await api('/api/manga/chapter/106')).read.page, 2);
  assert.deepEqual([(await p.shelf.readOf(106)).page, await p.shelf.readOf(105)], [2, null]);
  await api('/api/reading/time', post({ kind: 'comic', id: 9, secs: 60, day: '2026-12-27' }));
  await api('/api/reading/time', post({ kind: 'comic', id: 9, secs: 2000, day: '2026-12-27' }));
  assert.equal(await p.shelf.sync(down), 0);
  const sent = [], server = async (path, o) => { sent.push([path, JSON.parse(o.body)]); return { ok: true }; };
  assert.equal(await p.shelf.sync(server, { me: 3 }), 3);
  assert.equal(sent[0][1].chapterId, 106); assert.ok(sent[0][1].at >= t); assert.equal(sent[0][1].pos, 0.25);
  assert.deepEqual(sent.slice(1).map(([, b]) => [b.secs, b.late, b.kind, b.id]), [[1800, true, 'comic', 9], [260, true, 'comic', 9]]);
  assert.equal(await p.shelf.sync(server, { me: 3 }), 0, 'only once');
  assert.equal((await api('/api/manga/chapter/106')).read.page, 2, 'and the next flight still opens there');
});

test('someone else’s place on a shared tablet waits for them', async () => {
  const p = phone();
  await p.shelf.sync(async () => ({}), { me: 3 });
  await p.shelf.api(never, { keptOnly: true })('/api/manga/progress', post({ chapterId: 105, page: 1, pages: 4 }));
  const sent = [];
  await p.shelf.sync(async (x, o) => { sent.push(o.body); return {}; }, { me: 4 });
  assert.equal(sent.length, 0); assert.equal(p.shelf.placeOf(105), null);
  await p.shelf.sync(async (x, o) => { sent.push(o.body); return {}; }, { me: 3 });
  assert.equal(sent.length, 1);
});

test('in Lilin itself: a lost connection keeps the place, a sent one leaves nothing, a refusal changes nothing', async () => {
  const p = phone(), save = (id, page) => post({ chapterId: id, page, pages: 4, pos: 0 });
  assert.equal((await p.shelf.api(down)('/api/manga/progress', save(500, 1))).kept, true);
  assert.equal(p.shelf.placeOf(500).page, 1);
  await p.shelf.api(async () => ({ ok: true }))('/api/manga/progress', save(500, 2));
  assert.equal(p.shelf.placeOf(500), null, 'not saved here: the server has it');
  await p.shelf.api(async () => ({ ok: true }))('/api/manga/progress', save(105, 1));
  await assert.rejects(p.shelf.api(async () => { throw Object.assign(new Error('gone'), { status: 404 }); })('/api/manga/progress', save(105, 3)));
  assert.equal(p.shelf.placeOf(105).page, 1);
  await assert.rejects(p.shelf.api(async () => { throw Object.assign(new Error('sign in'), { status: 401 }); })('/api/manga/progress', save(105, 2)));
  assert.equal(p.shelf.placeOf(105).page, 2, 'signed out: it waits');
  // read further on another device since
  const later = Date.now() + 5000;
  const c = await p.shelf.api(async () => chapter(105, 5, { read: { page: 3, pos: 0, done: true, at: later } }))('/api/manga/chapter/105');
  assert.equal(c.read.page, 3); assert.equal(p.shelf.placeOf(105).page, 3);
  await p.shelf.api(async () => ({ ok: true }))('/api/manga/mark', post({ mangaId: 9, chapterIds: [105], done: false }));
  assert.equal(p.shelf.placeOf(105), null, 'marked unread by hand');
  assert.equal((await p.shelf.api(down)('/api/manga/chapter/106')).skipTo.id, 108, 'the saved copy when Lilin can’t be reached');
});

test('removing chapters takes their pages, and the cover with the last one', async () => {
  const p = phone();
  await p.shelf.drop(['105', '106']);
  assert.ok(![...p.disk.keys()].some((k) => /10[56]/.test(k))); assert.ok(p.disk.has('/api/manga/cover/9'));
  await p.shelf.drop(['108']);
  assert.equal(p.disk.size, 0); assert.deepEqual(p.shelf.list(), []);
});

test('sw.js keeps every file kept-comic.html uses', () => {
  const listed = new Set([...read('sw.js').match(/COMIC_FILES = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
  const need = new Set([...read('kept-comic.html').matchAll(/\/kept\/([\w.-]+)/g)].map((m) => m[1]));
  for (const f of need) if (f.endsWith('.js')) for (const m of read(f).matchAll(/(?:from|import) '\.\/([\w.-]+)'/g)) need.add(m[1]);
  assert.deepEqual([...need].filter((f) => !listed.has(f)), []);
  for (const f of listed) assert.ok(fs.existsSync(new URL(`../public/${f}`, import.meta.url)), f);
});

test('Read in Offline downloads goes on where you are', async () => {
  const p = phone(), api = p.shelf.api(never, { keptOnly: true }), next = async () => (await p.shelf.resume(p.shelf.list()[0])).id;
  assert.equal(await next(), 105);
  await api('/api/manga/progress', post({ chapterId: 105, page: 2, pages: 4 })); assert.equal(await next(), 105);
  await api('/api/manga/progress', post({ chapterId: 105, page: 3, pages: 4 })); assert.equal(await next(), 106, 'finished: the one after');
});
