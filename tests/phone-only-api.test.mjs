import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const MEMBER = 'member@test.local', OTHER = 'other@test.local';

// DELETE_AFTER_PHONE: what was fetched for a phone copy only leaves the server once the copy is on the phone.
test('a video fetched for a phone only is deleted once the copy is saved; anything someone wants here stays', { timeout: 120000, skip: !hasFfmpeg && 'ffmpeg not installed' }, async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-phone-only-')), media = path.join(app, 'media');
  await fs.mkdir(media);
  const state = { torrents: [] };
  const mock = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost'), json = (x) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(x)); };
    const chunks = []; for await (const c of req) chunks.push(c);
    if (url.pathname === '/api/v2/torrents/info') { const want = url.searchParams.get('hashes')?.split('|'); return json(state.torrents.filter((x) => !want || want.includes(x.hash))); }
    if (url.pathname === '/api/v2/torrents/files') { const x = state.torrents.find((v) => v.hash === url.searchParams.get('hash')); return json(x ? [{ index: 0, name: x.name, size: x.size, progress: 1, priority: 1 }] : []); }
    if (url.pathname === '/api/v2/torrents/delete') {
      const body = new URLSearchParams(Buffer.concat(chunks).toString());
      for (const x of state.torrents.filter((v) => v.hash === body.get('hashes'))) { if (body.get('deleteFiles') === 'true') await fs.rm(path.join(media, x.name), { force: true }); }
      state.torrents = state.torrents.filter((v) => v.hash !== body.get('hashes'));
      return res.end('Ok.');
    }
    if (url.pathname.startsWith('/api/v2/')) return res.end('Ok.');
    json(url.pathname === '/tv/42' ? { id: 42, name: 'Example Show', first_air_date: '2020-01-01', seasons: [] } : url.pathname === '/search/tv' ? { results: [{ id: 42, name: 'Example Show' }] } : url.pathname.startsWith('/tv/42/season/') ? { episodes: [] } : {});
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const mockBase = `http://127.0.0.1:${mock.address().port}`;
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  // The same rules without the ten minutes.
  const patch = async (file, pairs) => {
    let s = await fs.readFile(path.join(app, 'src', file), 'utf8');
    for (const [a, b] of pairs) { assert.ok(s.includes(a), a); s = s.replace(a, b); }
    await fs.writeFile(path.join(app, 'src', file), s);
  };
  await patch('travel.js', [['graceMs = 10 * 60_000', 'graceMs = 0']]);
  // (And not a first run, when every file found counts as here from before.)
  const settled = ['const first = !accounts.migrated();', 'const first = false;'];
  await patch('server.js', [settled, settled, ['https://api.themoviedb.org/3', mockBase], ['console.warn(`[travel] ${e.message}`)), 60_000)', 'console.warn(`[travel] ${e.message}`)), 500)'], ['function kickTravelWaits(delay = 15_000)', 'function kickTravelWaits(delay = 500)']]);
  const child = spawn(process.execPath, ['server.js'], { cwd: app, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR || '', PORT: '0', MEDIA_DIR: media,
    ADMIN_EMAILS: 'owner@test.local', TMDB_TOKEN: 'test', QBIT_URL: mockBase, DELETE_AFTER_PHONE: '1', CONVERT: 'off', SUBSYNC: 'off', TORRENTS: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off', SERVER_IP: '127.0.0.1', PREPARE_NEXT_EPISODES: '0' } });
  let logs = ''; const exited = new Promise((r) => child.once('exit', r));
  t.after(async () => { killTree(child); await exited; mock.closeAllConnections(); await new Promise((r) => mock.close(r)); await fs.rm(app, { recursive: true, force: true, maxRetries: 10 }); });
  const port = await new Promise((resolve, reject) => {
    const read = (c) => { logs += c; const m = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (m) resolve(Number(m[1])); };
    child.stdout.on('data', read); child.stderr.on('data', read);
    child.once('exit', () => reject(Error(logs)));
  });
  const call = (route, body, email = MEMBER) => fetch(`http://127.0.0.1:${port}${route}`, { method: body ? 'POST' : 'GET', headers: { 'cf-access-authenticated-user-email': email, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const json = async (...args) => { const r = await call(...args), data = await r.json(); assert.ok(r.ok, JSON.stringify(data)); return data; };
  const until = async (what, fn) => { for (let i = 0; i < 160; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } throw Error(`${what}\n${logs}\n${JSON.stringify(state)}`); };
  const ids = {}; for (const email of [MEMBER, OTHER]) ids[email] = (await json('/api/me', undefined, email)).me.id;
  const name = (n) => `Example.Show.S01E0${n}.1080p.mkv`;
  const ask = (n, extra = {}) => json('/api/travel/wait', { show: 'Example Show', tmdbId: 42, season: 1, episode: n, title: `Example Show S01 E0${n}`, quality: 'small', phoneOnly: true, ...extra });
  const land = async (n, who) => {
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=d=2:s=320x180:r=10', '-f', 'lavfi', '-i', 'sine=d=2', '-c:v', 'mpeg4', '-c:a', 'aac', path.join(media, name(n))]);
    assert.equal(made.status, 0, String(made.stderr));
    const { size } = await fs.stat(path.join(media, name(n)));
    state.torrents.push({ hash: String(n).repeat(40), name: name(n), progress: 1, state: 'stalledUP', save_path: media, content_path: path.join(media, name(n)), tags: `lilin-u${ids[who]}`, size, added_on: Math.floor(Date.now() / 1000) });
    await json('/api/downloads', undefined, who); // Lilin looks at its downloads: this one goes into their library
  };
  const save = async (n) => {
    const item = await until(`copy ${n}`, async () => (await json('/api/travel')).items.find((i) => i.title.endsWith(`E0${n}`) && i.state === 'ready'));
    await (await call(item.url)).arrayBuffer();
  };
  const here = (n) => fs.access(path.join(media, name(n))).then(() => true, () => false);

  assert.equal((await json('/api/status')).phoneOnly, true);
  // 1: for the phone only. 2: the page didn't say so (a normal Download is running). 3: Download pressed too, afterwards.
  await ask(1); await ask(2, { phoneOnly: false }); await ask(3);
  await call('/api/downloads/smart', { type: 'tv', tmdbId: 42, season: 1, episodes: [3] });
  for (const n of [1, 2, 3]) await land(n, MEMBER);
  // 4: on the server before it was asked for, as someone else's.
  await land(4, OTHER); await ask(4);
  await json('/api/library/add', { ids: [Buffer.from(name(4)).toString('base64url')] });
  await until('copy 1', async () => (await json('/api/travel')).items.some((i) => i.title.endsWith('E01') && i.state === 'ready'));
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(await here(1), true, 'the copy is made but not on the phone yet: the video stays');
  for (const n of [1, 2, 3, 4]) await save(n);
  await until('episode 1 deleted', async () => !await here(1));
  await new Promise((r) => setTimeout(r, 2500));
  assert.deepEqual([await here(2), await here(3), await here(4)], [true, true, true]);
  const left = (await json('/api/travel')).items.find((i) => i.title.endsWith('E01'));
  assert.equal(left.state, 'ready', 'the phone copy can still be saved again');
});
