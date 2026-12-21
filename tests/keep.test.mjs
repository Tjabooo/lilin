import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { travelArgs, QUALITIES } from '../src/travel.js';
import { hevcWorks, keepEstimate } from '../public/keep.js';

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
    caches: { open: async () => cache, match: async (u) => store.get(u)?.clone() }, navigator: { storage: disk.storage }, URL, Response, console, atob, Uint8Array,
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
