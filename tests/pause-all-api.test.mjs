import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

test('Pause all downloads and Open on TV, through the server', { timeout: 60000 }, async (t) => {
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-pause-'));
  const root = fileURLToPath(new URL('../', import.meta.url));
  const media = path.join(data, 'media'); await fs.mkdir(media);
  const hash = (c) => c.repeat(40);
  const torrent = (c, state) => [hash(c), { hash: hash(c), name: `Film.${c}.2020.1080p.WEB.mkv`, tags: '', progress: 0.5, state, save_path: media, content_path: path.join(media, c), size: 1000, added_on: Math.floor(Date.now() / 1000), num_seeds: 5, dlspeed: 10 }];
  const list = new Map([torrent('a', 'downloading'), torrent('b', 'stalledDL'), torrent('c', 'stoppedDL')]);
  const mock = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let body = ''; for await (const chunk of req) body += chunk;
    if (url.pathname === '/api/v2/auth/login') { res.setHeader('Set-Cookie', 'SID=test'); res.end('Ok.'); return; }
    const change = /^\/api\/v2\/torrents\/(stop|start)$/.exec(url.pathname);
    if (change) {
      for (const h of new URLSearchParams(body).get('hashes').split('|')) if (list.has(h)) list.get(h).state = change[1] === 'stop' ? 'stoppedDL' : 'downloading';
      res.end('Ok.'); return;
    }
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/api/v2/torrents/info') {
      const only = url.searchParams.get('hashes')?.split('|');
      res.end(JSON.stringify([...list.values()].filter((x) => !only || only.includes(x.hash)))); return;
    }
    if (url.pathname === '/api/v2/transfer/info') { res.end('{"connection_status":"connected","dht_nodes":9}'); return; }
    res.end('[]');
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env: {
    PATH: process.env.PATH, HOME: data, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', DATA_DIR: data, MEDIA_DIR: media, ADMIN_EMAILS: 'owner@test.local', QBIT_URL: `http://127.0.0.1:${mock.address().port}`,
    QBIT_USER: 'test', CONVERT: 'off', SUBSYNC: 'off', TORRENTS: 'off', CAST_APPLETV: 'off', SERVER_IP: '127.0.0.1', PREPARE_NEXT_EPISODES: '0',
  }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let port = 0, logs = '';
  child.stderr.on('data', (c) => { logs += c; });
  t.after(async () => {
    killTree(child); await new Promise((r) => child.exitCode !== null ? r() : child.once('exit', r));
    mock.closeAllConnections(); await new Promise((r) => mock.close(r));
    await fs.rm(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Startup timeout: ' + logs)), 40000);
    child.stdout.on('data', (c) => { logs += c; const m = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (m) { port = Number(m[1]); clearTimeout(timer); resolve(); } });
    child.once('exit', () => { clearTimeout(timer); reject(new Error(logs)); });
  });
  const call = async (endpoint, { body, email = 'owner@test.local', headers = {}, expected = 200 } = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${endpoint}`, { method: body ? 'POST' : 'GET',
      headers: { 'cf-access-authenticated-user-email': email, 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json(); assert.equal(r.status, expected, `${endpoint} ${JSON.stringify(j)}`); return j;
  };
  const states = () => [...list.values()].map((x) => x.state);
  await call('/api/me');

  await call('/api/downloads/pause-all', { body: { choice: '1h' }, email: 'member@test.local', expected: 403 });
  await call('/api/downloads/pause-all', { body: { choice: 'ever' }, expected: 400 });
  const { pausedUntil } = await call('/api/downloads/pause-all', { body: { choice: '1h' } });
  assert.ok(Math.abs(pausedUntil - Date.now() - 3600_000) < 5000);
  assert.deepEqual(states(), ['stoppedDL', 'stoppedDL', 'stoppedDL']);
  assert.equal((await call('/api/downloads')).pausedUntil, pausedUntil);

  // An owner starts one anyway and it keeps running; the others wait.
  await call(`/api/downloads/${hash('b')}/resume`, { body: {} });
  assert.equal(list.get(hash('b')).state, 'downloading');
  list.set(...torrent('d', 'downloading')); // Lilin adds one by itself meanwhile
  for (let i = 0; i < 40 && list.get(hash('d')).state !== 'stoppedDL'; i++) await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(states(), ['stoppedDL', 'downloading', 'stoppedDL', 'stoppedDL']);

  // Over: what the pause stopped starts again, what was paused before it doesn't.
  assert.equal((await call('/api/downloads/start-all', { body: {} })).pausedUntil, null);
  assert.deepEqual(states(), ['downloading', 'downloading', 'stoppedDL', 'downloading']);

  const { rows } = await call('/api/house/checkup', { body: {} });
  assert.equal(rows.find((x) => x.id === 'downloads').code, 'downloads-running');
  await call('/api/house/checkup', { body: {}, email: 'member@test.local', expected: 403 });

  // Open on TV: the TV waits as the same person, the page sends a title, both hear about it.
  const lg = { 'user-agent': 'Mozilla/5.0 (Web0S; Linux/SmartTV) Chrome/120.0' };
  const { device } = await call('/api/tv/profiles/inbox', { headers: lg });
  const tv = { ...lg, 'x-lilin-tv-device': device };
  await call('/api/tv/open', { expected: 404 });
  const waiting = call('/api/tv/open', { headers: tv });
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual((await call('/api/tv/reach', { email: 'member@test.local' })).tvs, []);
  const { tvs } = await call('/api/tv/reach');
  assert.equal(tvs[0].name, 'LG TV');
  const title = { type: 'movie', id: 603, title: 'The Matrix', year: 1999 };
  await call('/api/tv/send', { body: { tv: tvs[0].id, title }, email: 'member@test.local', expected: 404 });
  const sent = call('/api/tv/send', { body: { tv: tvs[0].id, title } });
  const { open } = await waiting;
  assert.equal(open.id, 603);
  const next = call(`/api/tv/open?got=${open.id_sent}`, { headers: tv });
  assert.equal((await sent).opened, true);
  assert.equal((await call('/api/me')).me.tv, true);
  await call('/api/tv/version?app=0123456789abcdef&on=video', { headers: tv });
  const { list: shown } = (await call('/api/house')).tvs;
  assert.deepEqual([shown.length, shown[0].kind, shown[0].playing], [1, 'LG TV', true]);
  const again = call('/api/tv/open', { headers: tv }); // asking again ends the ask before it
  assert.equal((await next).open, null);
  again.catch(() => {});
});
