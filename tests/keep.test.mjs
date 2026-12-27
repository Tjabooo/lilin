import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { travelArgs, QUALITIES } from '../src/travel.js';
import { createKeep, hevcWorks, keepEstimate } from '../public/keep.js';

const KEY = 'a'.repeat(24);
const read = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');

// Enough of the browser's private file system for the worker and sw.js.
function fakeDisk({ room = Infinity } = {}) {
  const files = new Map(), open = new Set();
  const dir = {
    getFileHandle: async (name, { create } = {}) => {
      if (!files.has(name)) { if (!create) throw new Error('NotFoundError'); files.set(name, new Uint8Array()); }
      return {
        getFile: async () => new Blob([files.get(name)]),
        createSyncAccessHandle: async () => {
          if (open.has(name)) throw Object.assign(new Error('locked'), { name: 'NoModificationAllowedError' });
          open.add(name);
          return {
            getSize: () => files.get(name).length, flush: () => {}, close: () => { open.delete(name); },
            truncate: (n) => { files.set(name, files.get(name).slice(0, n)); },
            write: (data, { at }) => {
              if (at + data.byteLength > room) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
              const next = new Uint8Array(Math.max(files.get(name).length, at + data.byteLength));
              next.set(files.get(name)); next.set(new Uint8Array(data.buffer ? data : new Uint8Array(data)), at); files.set(name, next);
              return data.byteLength;
            },
          };
        },
      };
    },
  };
  return { files, open, storage: { getDirectory: async () => ({ getDirectoryHandle: async () => dir }) } };
}

function saver(disk, fetch) {
  const said = [], waits = [];
  const self = { addEventListener() {}, removeEventListener() {}, postMessage: (m) => { said.push(m); for (const w of [...waits]) if (w.type.includes(m.type)) { waits.splice(waits.indexOf(w), 1); w.resolve(m); } } };
  vm.runInNewContext(read('keep-worker.js').replace('16 << 20', '1000'), { self, fetch, navigator: { storage: disk.storage }, AbortController, TextEncoder, Uint8Array,
    clearTimeout, setTimeout: (fn) => setTimeout(fn, 1), console });
  return { said, send: (data) => self.onmessage({ data }), until: (...type) => new Promise((resolve) => waits.push({ type, resolve })) };
}
const video = (size, seed = 0) => Uint8Array.from({ length: size }, (_, i) => (i * 7 + seed) % 251);
const serve = (body, log = []) => async (url, { headers }) => {
  const [, a, b] = /bytes=(\d+)-(\d+)/.exec(headers.Range).map(Number);
  log.push(a);
  const end = Math.min(b, body.length - 1);
  return new Response(body.slice(a, end + 1), { status: 206, headers: { 'Content-Range': `bytes ${a}-${end}/${body.length}` } });
};

test('keep-worker.js saves a video in pieces and goes on after a dropped connection', async () => {
  const disk = fakeDisk(), body = video(3500), log = [];
  let n = 0;
  const good = serve(body, log);
  const w = saver(disk, async (...a) => { if (++n === 3) throw new TypeError('Failed to fetch'); return good(...a); });
  const done = w.until('done', 'error');
  w.send({ cmd: 'save', key: KEY, url: '/x', size: 3500 });
  assert.equal((await done).type, 'done');
  assert.deepEqual(log, [0, 1000, 2000, 3000]);
  assert.ok(w.said.some((m) => m.type === 'waiting' && m.have === 2000));
  assert.deepEqual(Buffer.from(disk.files.get(`${KEY}.mp4`)), Buffer.from(body));
  assert.equal(disk.open.size, 0);
});

test('keep-worker.js goes on from what is already there, and starts over when the copy was made again', async () => {
  const disk = fakeDisk(), body = video(2500), log = [];
  disk.files.set(`${KEY}.mp4`, body.slice(0, 1200));
  let w = saver(disk, serve(body, log)), done = w.until('done', 'error');
  w.send({ cmd: 'save', key: KEY, url: '/x', size: 2500 });
  assert.equal((await done).type, 'done');
  assert.equal(log[0], 1200);
  assert.deepEqual(Buffer.from(disk.files.get(`${KEY}.mp4`)), Buffer.from(body));

  const remade = video(2700, 5);
  disk.files.set(`${KEY}.mp4`, body.slice(0, 1200));
  w = saver(disk, serve(remade)); done = w.until('done', 'error');
  w.send({ cmd: 'save', key: KEY, url: '/x', size: 2500 });
  const end = await done;
  assert.equal(end.type, 'done'); assert.equal(end.size, 2700);
  assert.deepEqual(Buffer.from(disk.files.get(`${KEY}.mp4`)), Buffer.from(remade));
});

test('keep-worker.js says why it stopped: full device, copy gone, signed out', async () => {
  for (const [code, disk, fetch] of [
    ['full', fakeDisk({ room: 1500 }), serve(video(3000))],
    ['gone', fakeDisk(), async () => new Response('', { status: 404 })],
    ['signin', fakeDisk(), async () => new Response('', { status: 401 })],
  ]) {
    const w = saver(disk, fetch), end = w.until('done', 'error');
    w.send({ cmd: 'save', key: KEY, url: '/x', size: 3000 });
    assert.equal((await end).code, code);
    assert.equal(disk.open.size, 0, 'the file is let go of');
  }
});

function worker({ stored = {}, disk = fakeDisk(), network }) {
  const handlers = {}, store = new Map(Object.entries(stored));
  const cache = { match: async (u) => store.get(u)?.clone(), put: async (u, r) => { store.set(u, r); } };
  vm.runInNewContext(read('sw.js'), {
    self: { location: { origin: 'https://lilin.test' }, addEventListener: (t, fn) => { handlers[t] = fn; }, registration: {}, clients: {}, skipWaiting() {} },
    caches: { open: async () => cache, match: async (u) => store.get(u)?.clone() }, navigator: { storage: disk.storage }, URL, Response, console, atob, Uint8Array, setTimeout, clearTimeout,
    fetch: async (r) => network(typeof r === 'string' ? r : r.url),
  });
  return async (url, { mode = 'navigate', range } = {}) => {
    let answer;
    handlers.fetch({ request: { method: 'GET', mode, url: `https://lilin.test${url}`, headers: new Headers(range ? { range } : {}) }, respondWith: (p) => { answer = p; }, waitUntil() {} });
    return answer;
  };
}

test('sw.js opens the kept videos page with no connection, and never swaps it for the offline page', async () => {
  const get = worker({ stored: { '/offline.html': new Response('OFFLINE'), '/kept.html': new Response('KEPT') }, network: () => new Promise(() => {}) });
  assert.equal(await (await get('/kept.html')).text(), 'KEPT'); // a network that hangs (a plane's Wi-Fi) doesn't matter
});

test('sw.js hands out a kept video in ranges', async () => {
  const disk = fakeDisk(), body = video(1000);
  disk.files.set(`${KEY}.mp4`, body);
  const get = worker({ disk, network: () => { throw new TypeError('offline'); } });
  const part = async (range) => { const r = await get(`/kept/${KEY}.mp4`, { mode: 'no-cors', range }); return [r.status, r.headers.get('content-range'), (await r.arrayBuffer()).byteLength]; };
  assert.deepEqual(await part('bytes=0-1'), [206, 'bytes 0-1/1000', 2]); // what Safari asks first
  assert.deepEqual(await part('bytes=900-'), [206, 'bytes 900-999/1000', 100]);
  assert.deepEqual(await part('bytes=-10'), [206, 'bytes 990-999/1000', 10]);
  assert.deepEqual(await part('bytes=1000-'), [416, 'bytes */1000', 0]);
  assert.equal((await part())[0], 200);
  assert.equal((await get(`/kept/${'b'.repeat(24)}.mp4`, { mode: 'no-cors' })).status, 404);
});

test('the HEVC copy is tagged for Apple players and stays out of the normal sizes', () => {
  const info = { streams: [{ index: 0, codec_type: 'video' }, { index: 1, codec_type: 'audio', tags: { language: 'eng' } }] };
  for (const encoder of ['nvenc', 'x264']) {
    const args = travelArgs({ input: 'a', output: 'b', info, quality: 'hevc', encoder }).join(' ');
    assert.match(args, /-c:v (hevc_nvenc|libx265) /); assert.match(args, /-tag:v hvc1 -profile:v main -g 240/);
    assert.doesNotMatch(travelArgs({ input: 'a', output: 'b', info, quality: 'full', encoder }).join(' '), /hvc1|265|hevc/);
  }
  assert.equal(QUALITIES.hevc.keepOnly, true);
  assert.ok(keepEstimate('hevc', 2700) < keepEstimate('full', 2700) * .65);
});

test('HEVC is picked only where the device decodes it in hardware', async () => {
  const nav = (r) => ({ mediaCapabilities: { decodingInfo: async () => r } });
  assert.equal(await hevcWorks(nav({ supported: true, smooth: true, powerEfficient: true })), true);
  assert.equal(await hevcWorks(nav({ supported: true, smooth: true, powerEfficient: false })), false);
  assert.equal(await hevcWorks(nav({ supported: false })), false);
  assert.equal(await hevcWorks({}), false);
});

function phone({ store = {}, quota = 50e9, userAgent = 'iPhone', standalone = true, api = async () => ({}), extra = {}, caches = { match: async () => true }, fetch = async () => ({ ok: false }) } = {}) {
  let worker;
  const said = [], offers = [], posts = [];
  const data = new Map(Object.entries(store).map(([k, v]) => [k, JSON.stringify(v)]));
  const h = (tag, props, ...kids) => ({ tag, props: props || {}, text: kids.flat(9).filter((k) => k && k !== true).map((k) => (typeof k === 'string' ? k : k.text || '')).join(' ') });
  const env = { document: { documentElement: { lang: 'en' }, addEventListener() {}, querySelectorAll: () => [], hidden: false }, caches,
    navigator: { userAgent, standalone, serviceWorker: { ready: Promise.resolve() }, storage: { getDirectory: async () => ({}), estimate: async () => ({ quota, usage: 0 }) } },
    localStorage: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }, matchMedia: () => ({ matches: false }),
    Worker: class { constructor() { worker = this; } postMessage(m) { posts.push(m); } }, fetch };
  const keep = createKeep({ h, icon: () => '', toast: (t) => said.push(t), actionToast: (t, label, run) => offers.push({ t, label, run }), fmtBytes: (b) => `${(b / 1e9).toFixed(1)} GB`,
    api, jsonPost: (b) => b, me: () => ({ id: 7, settings: {} }), redraw() {}, languageName: (l) => l, onResume: () => offers.shown = true, env, ...extra });
  return { keep, said, offers, posts, finish: ({ key, size }) => worker.onmessage({ data: { type: 'done', key, size, have: size } }), read: (k) => JSON.parse(data.get(k) || '{}') };
}
const ready = { kind: 'lib', id: 'x', title: 'Film (2006)', quality: 'hevc', url: '/file', state: 'ready', key: KEY, size: 2e9 };
const tick = () => new Promise((r) => setTimeout(r, 5));

test('leaving the film sheet still saves the exact requested copy once it is ready', async () => {
  const p = phone();
  p.keep.request({ ...ready, state: 'making' }, { subs: [] });
  assert.equal(p.keep.waiting(), true);
  p.keep.sync([{ ...ready, state: 'making' }, { ...ready, key: 'b'.repeat(24) }]);
  assert.equal(p.posts.length, 0);
  p.keep.sync([ready]); p.keep.sync([ready]); await tick();
  assert.equal(p.keep.waiting(), false);
  assert.deepEqual(p.posts.map((m) => [m.cmd, m.key]), [['save', KEY]]);
  assert.deepEqual(p.read('lilin:offline:pending'), {});
});

test('after closing Lilin the phone offers a save once and waits for a tap', async () => {
  const first = phone();
  first.keep.request({ ...ready, state: 'queued' });
  const pending = first.read('lilin:offline:pending');
  assert.equal(pending[KEY].title, ready.title);
  const reopened = phone({ store: { 'lilin:offline:pending': pending } });
  reopened.keep.sync([ready]); reopened.keep.sync([ready]);
  assert.equal(reopened.offers.length, 1);
  assert.equal(reopened.posts.length, 0);
  reopened.offers[0].run(); await tick();
  assert.equal(reopened.posts[0].cmd, 'save');
  assert.equal(reopened.offers.shown, true, 'the tap shows the list with it saving');
  const removed = phone({ store: { 'lilin:offline:pending': pending } });
  removed.keep.sync([]); removed.keep.sync([ready]);
  assert.equal(removed.offers.length, 0);
});

test('a ready server copy from before the fix can be saved from the phone list', async () => {
  const p = phone();
  p.keep.sync([ready]);
  assert.equal(p.posts.length, 0);
  const row = p.keep.row(ready);
  assert.match(row.text, /Save in Lilin/);
  row.props.onclick(); await tick();
  assert.equal(p.posts[0].key, KEY);
  assert.match(p.keep.status(ready), /Saving in Lilin/);
  for (const [done, paused, label] of [[false, true, 'Go on saving'], [true, false, 'Watch']]) {
    const saved = phone({ store: { 'lilin:offline:videos': { [KEY]: { done, paused, have: 500, size: 1000 } } } });
    saved.keep.sync([ready]);
    assert.equal(saved.offers.length, 0);
    assert.ok(saved.keep.row(ready).text.includes(label));
  }
});

test('every phone size can be saved, including a queued copy from a season', async () => {
  for (const quality of Object.keys(QUALITIES)) {
    const p = phone(), item = { ...ready, quality };
    assert.match(p.keep.row(item).text, /Save in Lilin/);
    p.keep.row({ ...item, state: 'queued' }).props.onclick();
    assert.equal(p.posts.length, 0);
    p.keep.sync([item]);
    await tick();
    assert.equal(p.posts[0].key, item.key);
    assert.equal(p.read('lilin:offline:videos')[item.key].quality, quality);
  }
});

test('a video waiting its turn says what it is behind', async () => {
  const p = phone(), [a, b, c] = ['a', 'b', 'c'].map((x, i) => ({ ...ready, key: x.repeat(24), title: ['Superbad', 'Candy', 'Orange'][i] }));
  for (const item of [a, b, c]) p.keep.request(item);
  await tick();
  assert.equal(p.keep.status(a), 'Saving in Lilin');
  assert.equal(p.keep.status(b), 'Next up, after Superbad');
  assert.equal(p.keep.status(c), 'Waiting its turn · 2 before it');
  assert.match(p.keep.choice({ item: b, height: 720 }).text, /Next up, after Superbad/);
  assert.match(p.keep.listHint([a, b, c]).text, /Keep Lilin open/);
  assert.equal(p.keep.summary([a, b, c]), 'Saving in Lilin');
  for (const item of [a, b, c]) { p.finish(item); await tick(); }
  assert.equal(p.keep.saving(), false);
  assert.equal(p.keep.summary([a, b, c]), '3 on this device');
  assert.match(p.keep.listHint([a, b, c]).text, /^Saved\./);
});

test('a reservation follows its own file through renaming, reload and cancellation', async () => {
  const wait = { kind: 'wait', id: 'one', title: 'Same title', state: 'waiting', quality: 'small', fromWait: { id: 'one', at: 20 } };
  const wrong = { ...ready, title: wait.title, quality: 'small', fromWait: { id: 'two', at: 20 } };
  const mine = { ...ready, key: 'b'.repeat(24), quality: 'small', fromWait: wait.fromWait };
  const p = phone();
  p.keep.request(wait);
  const pending = p.read('lilin:offline:pending');
  p.keep.sync([wait, wrong, { ...wrong, fromWait: { id: 'one', at: 19 } }]);
  assert.equal(p.posts.length, 0);
  p.keep.sync([wrong, { ...mine, state: 'making' }]);
  assert.deepEqual(Object.keys(p.read('lilin:offline:pending')), [mine.key]);
  p.keep.sync([wrong, mine]);
  await tick();
  assert.deepEqual(p.posts.map((m) => m.key), [mine.key]);
  const reopened = phone({ store: { 'lilin:offline:pending': pending } });
  reopened.keep.sync([wrong, mine]);
  assert.equal(reopened.offers.length, 1);
  assert.equal(reopened.posts.length, 0);
  reopened.offers[0].run(); await tick();
  assert.equal(reopened.posts[0].key, mine.key);
  const cancelled = phone();
  cancelled.keep.request(wait);
  cancelled.keep.row(wait).props.onclick();
  cancelled.keep.sync([mine]); await tick();
  assert.equal(cancelled.posts.length, 0);
  assert.deepEqual(cancelled.read('lilin:offline:pending'), {});
});

test('season saves transfer one at a time, skip finished episodes and respect cancellation', async () => {
  const episodes = ['a', 'b', 'c', 'd'].map((letter) => ({ ...ready, key: letter.repeat(24), quality: 'standard', id: letter }));
  const p = phone({ store: { 'lilin:offline:videos': { [episodes[0].key]: { done: true } } } });
  episodes.forEach((item) => p.keep.request(item));
  p.keep.sync(episodes);
  await tick();
  assert.deepEqual(p.posts.map((m) => m.key), [episodes[1].key]);
  p.keep.row(episodes[2]).props.onclick();
  p.finish(episodes[1]); await tick();
  assert.deepEqual(p.posts.map((m) => m.key), [episodes[1].key, episodes[3].key]);
  p.finish(episodes[3]); await tick();
  assert.equal(p.keep.waiting(), false);
  assert.deepEqual(p.read('lilin:offline:pending'), {});
});

test('sw.js: a page load that hangs (plane Wi-Fi) opens the offline page for someone with something saved, nobody else', async () => {
  const src = read('sw.js').replace('SLOW_MS = 10_000', 'SLOW_MS = 5'); assert.match(src, /SLOW_MS = 5;/);
  for (const saved of [true, false]) {
    const handlers = {}, disk = { getDirectory: async () => ({ getDirectoryHandle: async () => ({ async* keys() { if (saved) yield `${KEY}.mp4`; } }) }) };
    let answer;
    vm.runInNewContext(src, { self: { location: { origin: 'https://lilin.test' }, addEventListener: (t, fn) => { handlers[t] = fn; }, registration: {}, clients: {} }, URL, Response, console, setTimeout, clearTimeout,
      caches: { has: async () => false, open: async () => ({ match: async () => true }), match: async () => new Response('OFFLINE') }, navigator: { storage: disk },
      fetch: () => new Promise((r) => { setTimeout(() => r(new Response('LILIN')), 60); }) });
    handlers.fetch({ request: { method: 'GET', mode: 'navigate', url: 'https://lilin.test/' }, respondWith: (p) => { answer = p; }, waitUntil() {} });
    assert.equal(await (await answer).text(), saved ? 'OFFLINE' : 'LILIN');
  }
});

test('sw.js: an update that can’t fetch its pages keeps the ones from before', async () => {
  const handlers = {}, stores = { 'lilin-offline-v1': new Map([['/kept.html', new Response('KEPT')], ['/offline.html', new Response('OLD')]]) };
  const open = async (n) => { const m = stores[n] ||= new Map(); return { match: async (u) => m.get(u)?.clone(), put: async (u, r) => { m.set(u, r); } }; };
  vm.runInNewContext(read('sw.js'), { self: { location: { origin: 'https://lilin.test' }, addEventListener: (t, fn) => { handlers[t] = fn; }, registration: {}, clients: { claim: async () => {} }, skipWaiting() {} },
    caches: { open, keys: async () => Object.keys(stores), delete: async (n) => delete stores[n] }, URL, Response, console, setTimeout, clearTimeout, fetch: async () => { throw new TypeError('offline'); } });
  for (const type of ['install', 'activate']) { let done; handlers[type]({ waitUntil: (p) => { done = p; } }); await done; }
  const [name] = Object.keys(stores); assert.notEqual(name, 'lilin-offline-v1'); assert.equal(Object.keys(stores).length, 1);
  assert.equal(await stores[name].get('/kept.html').text(), 'KEPT');
});

const said = (n) => (typeof n === 'string' ? n : n?.text || '');
test('a film that isn’t here: how long it can take, when it’s on the phone, and a warning in Safari', () => {
  const p = phone(), wait = { kind: 'wait', id: 'one', title: 'Candy (2006)', state: 'waiting', quality: 'standard', fromWait: { id: 'one', at: 20 } };
  assert.match(said(p.keep.choice({ item: null, away: true, height: 720, make() {} })), /Save in Lilin · 720p.*minutes or hours.*once it says Watch/s);
  p.keep.request(wait);
  assert.equal(p.keep.wanted(wait), true);
  assert.equal(p.keep.choice({ item: wait, away: true, height: 720, make() {} }), '');
  assert.match(p.keep.progressHint(wait), /once it says Watch/); // its progress and Cancel stand above, with this under them
  // Its download failed: the list says that, not that it will be saved, and trying again still saves it afterwards.
  const failed = { ...wait, state: 'failed' };
  p.keep.sync([failed]);
  assert.equal(p.keep.status(failed), ''); assert.equal(p.keep.row(failed), null); assert.equal(p.keep.wanted(failed), true);
  assert.match(said(phone({ standalone: false }).keep.choice({ item: null, away: true, height: 720, make() {} })), /You’re in Safari/);
  assert.doesNotMatch(said(phone({ standalone: false, userAgent: 'Android' }).keep.choice({ item: null, away: true, height: 720, make() {} })), /You’re in Safari/);
});

test('a device without room says so when the copy is asked for, before it’s made', async () => {
  const p = phone({ quota: 1e8 });
  p.keep.request({ ...ready, state: 'queued', size: null, estimate: 2e9 }); await tick();
  assert.match(p.said[0], /needs 2\.0 GB and there’s 0\.1 GB free/);
});

test('a saved episode keeps its name on the device, and a hidden one is taken away again', () => {
  const ep = { ...ready, title: 'The Queens Gambit S01 E04' }, store = { 'lilin:offline:videos': { [KEY]: { done: true, title: ep.title, size: 1e9 } } };
  let name = 'Middle Game';
  const p = phone({ store, extra: { episodeName: () => name } });
  p.keep.sync([ep]);
  assert.equal(p.read('lilin:offline:videos')[KEY].name, 'Middle Game');
  assert.match(said(p.keep.savedList([])), /The Queens Gambit\s+S01 E04\s+· Middle Game/);
  name = ''; p.keep.sync([ep]);
  assert.match(said(p.keep.savedList([])), /Middle Game/);
  name = null; p.keep.sync([ep]);
  assert.equal(p.read('lilin:offline:videos')[KEY].name, undefined);
  assert.doesNotMatch(said(p.keep.savedList([])), /Middle Game/);
});

test('what the server has cleared away is still listed on the device that saved it', () => {
  const p = phone({ store: { 'lilin:offline:videos': { [KEY]: { done: true, title: 'Candy (2006)', size: 1e9 } } } });
  assert.match(said(p.keep.savedList([])), /Candy \(2006\)/);
  assert.equal(p.keep.savedList([ready]), '');
  assert.match(said(p.keep.offlineLine()), /1 video is saved/);
});

test('one button for the picked size: save, go on, watch, and a copy saved before the server cleared it', () => {
  const p = phone(), at = (o) => said(p.keep.choice({ height: 720, make() {}, ...o }));
  assert.match(at({ item: { state: 'none' } }), /^Save in Lilin · 720p The server makes your copy first/);
  assert.match(at({ item: ready, height: 1080 }), /^Save in Lilin · 1080p Keep Lilin open/);
  assert.match(at({ item: { ...ready, state: 'making' } }), /^Save in Lilin when it’s ready$/);
  assert.equal(at({ item: { ...ready, state: 'failed' } }), ''); // the error and Try again stand above
  const store = (e) => phone({ store: { 'lilin:offline:videos': { [KEY]: { kind: 'lib', id: 'x', quality: 'hevc', size: 1000, ...e } } } }).keep;
  const half = store({ have: 400 }); assert.match(said(half.choice({ item: ready, height: 1080, make() {} })), /^Go on saving · 40%/);
  const done = store({ done: true }), here = done.local({ item: null, kind: 'lib', id: 'x', quality: 'hevc' });
  assert.equal(done.badge(here), 'On this device'); assert.match(said(done.choice({ item: { state: 'none' }, local: here, height: 1080, make() {} })), /^Watch Remove from this device/);
  assert.equal(done.badge(done.local({ item: null, kind: 'lib', id: 'x', quality: 'small' })), '');
});

test('the saved videos’ player: sw.js stores every file it uses, and the pages it opens come from that set', async () => {
  const listed = new Set([...read('sw.js').match(/KEPT_FILES = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
  const used = new Set([...read('kept.html').matchAll(/(?:href|src)="\/kept\/([^"]+)"/g)].map((m) => m[1]));
  for (const name of used) if (name.endsWith('.js')) for (const m of read(name).matchAll(/(?:^import\b[^;]*?from |^export \{[^}]*\} from |import\()['"`]\.\/([^'"`]+)['"`]/gm)) used.add(m[1].replace('${lang}', 'sv'));
  assert.deepEqual([...used].sort(), [...listed].sort());
  // A stylesheet stored under /kept/ would look for a relative file there too.
  for (const name of used) if (name.endsWith('.css')) assert.doesNotMatch(read(name), /url\(["']?(?!["']?(?:data:|\/|#))/, name);
  const get = worker({ stored: { '/kept/style.css': new Response('SET') }, network: () => new Promise(() => {}) });
  assert.equal(await (await get('/kept/style.css', { mode: 'no-cors' })).text(), 'SET'); // from the set, however the network does
  assert.equal(await get('/style.css', { mode: 'no-cors' }), undefined); // the app's own go to the server as always
});

test('sw.js: half a player is never stored, and a full one is', async () => {
  for (const missing of ['/player-subs.js', null]) {
    const handlers = {}, store = new Map();
    const cache = { match: async (u) => store.get(u), put: async (u, r) => { store.set(u, r); } };
    vm.runInNewContext(read('sw.js'), { self: { location: { origin: 'https://lilin.test' }, addEventListener: (t, fn) => { handlers[t] = fn; }, registration: {}, clients: {}, skipWaiting() {} }, URL, Response, Promise, console, setTimeout, clearTimeout,
      caches: { open: async () => cache, match: async (u) => store.get(u) }, fetch: async (u) => new Response(u, { status: u === missing ? 502 : 200 }) });
    let answer, done;
    handlers.message({ data: { type: 'lilin:keep-player' }, ports: [{ postMessage: (ok) => { answer = ok; } }], waitUntil: (p) => { done = p; } }); await done;
    assert.equal(answer, !missing); assert.equal(store.has('/kept.html'), !missing); assert.equal(store.has('/kept/style.css'), !missing); assert.ok(store.has('/offline.html'));
    if (!missing) assert.equal(await store.get('/kept/style.css').text(), '/style.css');
  }
});

test('the times for Skip intro and the next episode are saved with an episode, also one saved earlier', async () => {
  const asked = [], entry = { kind: 'lib', id: 'e1', title: 'Show S01 E01', done: true, size: 1 };
  const api = async (url) => { asked.push(url); return url.endsWith('/intro') ? { intro: { start: 30, end: 90 } } : url.endsWith('/credits') ? { creditsAt: 2500 } : { recap: null }; };
  const p = phone({ api, store: { 'lilin:offline:videos': { [KEY]: entry, ['b'.repeat(24)]: { ...entry, id: 'film', title: 'Film (2006)' } } } });
  p.keep.sync([]); await tick();
  const { cues } = p.read('lilin:offline:videos')[KEY];
  assert.deepEqual([cues.intro, cues.recap, cues.creditsAt], [{ start: 30, end: 90 }, null, 2500]);
  p.keep.sync([]); await tick(); assert.equal(asked.length, 3, 'once, and not for a film');
  const down = phone({ api: async () => { throw new Error('offline'); }, store: { 'lilin:offline:videos': { [KEY]: entry } } });
  down.keep.sync([]); await tick(); assert.equal(down.read('lilin:offline:videos')[KEY].cues, undefined, 'no connection: asked again next time');
});

// ---------- watched on the plane, told at home ----------
const VIDEOS = 'lilin:offline:videos', PLACES = 'lilin:offline:places', K2 = 'b'.repeat(24), K3 = 'c'.repeat(24);
const about = (kind, id) => (id === 'gone' ? null : { ref: `m:${id}`, about: { titleKey: 'tv:9', title: 'Show', season: 1, episode: Number(id.slice(1)) } });
const home = (places, videos, { fail = null, ...rest } = {}) => {
  const calls = [], sent = [];
  const p = phone({ store: { [PLACES]: places, [VIDEOS]: videos }, api: async (url, body) => {
    if (url !== '/api/me/progress/offline') return {};
    if (fail) throw Object.assign(new Error('no'), { status: fail });
    calls.push(body); return { ok: true };
  }, extra: { about, onSent: (s) => sent.push(...s), ...rest } });
  return { ...p, calls, sent };
};
const clipOf = (id) => ({ kind: 'lib', id, title: id, done: true, size: 1, have: 1 });

test('places from the plane go to Lilin once, oldest first, with when they were', async () => {
  const p = home({ [KEY]: { t: 600, d: 2700, at: 5000, watched: 590 }, [K2]: { t: 0, d: 2700, seen: true, done: 3000, at: 3000, watched: 2600 } }, { [KEY]: clipOf('e2'), [K2]: clipOf('e1') });
  const mine = [{ key: KEY, state: 'ready' }, { key: K2, state: 'ready' }];
  p.keep.sync(mine); await tick();
  assert.deepEqual(p.calls.map((c) => [c.ref, c.time, c.at, c.watched, c.duration]), [['m:e1', null, 3000, 2600, 2700], ['m:e2', 600, 5000, 590, 2700]]);
  assert.deepEqual(p.sent, [{ id: 'e1', finished: true }, { id: 'e2', finished: false }]);
  assert.deepEqual([p.read(PLACES)[KEY].t, p.read(PLACES)[KEY].sent, p.read(PLACES)[KEY].watched], [600, 5000, 0], 'the place stays on the phone');
  assert.deepEqual([p.read(VIDEOS)[KEY].who, p.read(VIDEOS)[KEY].ref], [7, 'm:e2']);
  p.keep.sync(mine); await tick();
  assert.equal(p.calls.length, 2, 'not twice');
});

test('finished and begun again tells both, and a place from before this counts by its last save', async () => {
  const p = home({ [KEY]: { t: 90, d: 2700, seen: true, done: 4000, at: 6000, watched: 100 }, [K2]: { t: 0, d: 2700, seen: true, at: 2000 } }, { [KEY]: clipOf('e2'), [K2]: clipOf('e1') });
  p.keep.sync([{ key: KEY }, { key: K2 }]); await tick();
  assert.deepEqual(p.calls.map((c) => [c.ref, c.time, c.at, c.watched]), [['m:e1', null, 2000, 0], ['m:e2', null, 4000, 100], ['m:e2', 90, 6000, 0]]);
});

test('no connection or a server without it yet: kept for next time; an answer of no isn’t asked again', async () => {
  for (const [fail, kept] of [[404, true], [undefined, true], [400, false]]) {
    const p = home({ [KEY]: { t: 600, d: 2700, at: 5000, watched: 5 } }, { [KEY]: clipOf('e2') }, { fail: fail ?? 502 });
    p.keep.sync([{ key: KEY }]); await tick();
    assert.equal(p.read(PLACES)[KEY].sent === undefined, kept, String(fail));
  }
});

test('someone else’s video, or one nobody can name, isn’t sent; removed after watching still is', async () => {
  const p = home({ [KEY]: { t: 600, d: 2700, at: 5000 }, [K2]: { t: 600, d: 2700, at: 5000 }, [K3]: { t: 0, d: 2700, seen: true, done: 5000, at: 5000, watched: 9, of: { kind: 'lib', id: 'x', who: 7, ref: 'm:x', about: { title: 'X' } } } },
    { [KEY]: { ...clipOf('e2'), who: 8, ref: 'm:e2' }, [K2]: clipOf('gone') });
  p.keep.sync([{ key: KEY }, { key: K2 }]); await tick();
  assert.deepEqual(p.calls.map((c) => c.ref), ['m:x']);
  assert.equal(p.read(PLACES)[K3], undefined, 'nothing left of it on the phone');
  const viewing = home({ [KEY]: { t: 600, d: 2700, at: 5000 } }, { [KEY]: clipOf('e2') }, { self: () => false });
  viewing.keep.sync([{ key: KEY }]); await tick();
  assert.deepEqual([viewing.calls.length, viewing.read(VIDEOS)[KEY].who], [0, undefined], 'not while viewing as someone else');
});

test('the pictures for the offline page are saved once, and go with their video', async () => {
  const stored = new Map(), asked = [], got = [], entry = { kind: 'lib', id: 'x', title: 'Show S01 E01', done: true, size: 1, cues: { creditsAt: 5 } };
  const cache = { match: async (u) => stored.get(u), put: async (u, r) => { stored.set(u, r); }, keys: async () => [...stored.keys()].map((u) => ({ url: `https://lilin.test${u}` })),
    delete: async (r) => { const u = new URL(r.url); return stored.delete(u.pathname + u.search); } };
  const p = phone({ store: { 'lilin:offline:videos': { [KEY]: entry } }, api: async (u) => { asked.push(u); return u.startsWith('/api/travel/art') ? { art: { name: 'Show', poster: '/t/p/w185/abcd.jpg', wide: '/t/p/w780/efgh.jpg' } } : {}; },
    caches: { match: async () => true, open: async () => cache }, fetch: async (u) => { got.push(u); return { ok: true }; } });
  p.keep.sync([]); await tick();
  assert.equal(stored.size, 2);
  assert.equal(p.read('lilin:offline:videos')[KEY].art.name, 'Show');
  p.keep.sync([]); await tick();
  assert.equal(asked.filter((u) => u.startsWith('/api/travel/art')).length, 1);
  assert.equal(got.length, 2);
  const other = 'b'.repeat(24), again = phone({ store: { 'lilin:offline:videos': { [other]: { ...entry, title: 'Film', art: { poster: '/t/p/w185/zzzz.jpg', wide: null, at: Date.now() } } } },
    caches: { match: async () => true, open: async () => cache }, fetch: async () => ({ ok: true }) });
  again.keep.sync([]); await tick();
  assert.deepEqual([...stored.keys()], ['/api/art?path=%2Ft%2Fp%2Fw185%2Fzzzz.jpg'], 'pictures of videos that are gone are cleared');
});

test('the pictures over the seek bar are saved with a video, once, and go when the video does', async () => {
  const store = new Map(), asked = [], B = 'b'.repeat(24), GONE = 'c'.repeat(24);
  const cache = { match: async (u) => store.get(u), put: async (u, r) => { store.set(u, r); }, delete: async (r) => store.delete(new URL(r.url).pathname), keys: async () => [...store.keys()].map((u) => ({ url: `https://lilin.test${u}` })) };
  store.set(`/kept/previews/${GONE}/0.jpg`, new Response('old'));
  const film = { kind: 'lib', title: 'Film (2006)', done: true, size: 1, art: { poster: null, at: Date.now() } };
  const api = async (url) => {
    if (!url.endsWith('/preview')) return {};
    asked.push(url);
    if (url.includes('/left/')) throw Object.assign(new Error('gone'), { status: 404 });
    return { key: 'k1', done: true, cols: 5, rows: 5, w: 240, h: 136, times: [0, 4], sheets: 2 };
  };
  const p = phone({ api, caches: { match: async () => true, open: async () => cache }, fetch: async (url) => ({ ok: true, url }),
    store: { 'lilin:offline:videos': { [KEY]: { ...film, id: 'left' }, [B]: { ...film, id: 'here' } } } });
  p.keep.sync([]); await tick();
  const kept = p.read('lilin:offline:videos');
  assert.equal(kept[KEY].pics, 0, 'it has left the server: nothing to ask for again');
  assert.equal(kept[B].pics, 2);
  assert.deepEqual([...store.keys()].filter((u) => u.startsWith('/kept/previews/')).sort(), ['0.jpg', '1.jpg', 'index.json'].map((n) => `/kept/previews/${B}/${n}`));
  assert.equal(store.get(`/kept/previews/${B}/1.jpg`).url, '/api/media/lib/here/preview/1.jpg?k=k1');
  assert.deepEqual((await store.get(`/kept/previews/${B}/index.json`).json()).times, [0, 4]);
  p.keep.sync([]); await tick(); assert.equal(asked.length, 2, 'once each');
});
