// Play now on a TV (AirPlay): the subtitles have to be in the picture, and the TV fetches the stream without a sign-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

const run = (cmd, args) => spawnSync(cmd, args, { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
const FF = process.env.FFMPEG || 'ffmpeg';
const hasFfmpeg = run(FF, ['-version']).status === 0 && run(process.env.FFPROBE || 'ffprobe', ['-version']).status === 0
  && /\bsubtitles\b/.test(run(FF, ['-hide_banner', '-filters']).stdout?.toString() || '');

test('a video still downloading goes to a TV with its subtitles in the picture', { skip: !hasFfmpeg && 'ffmpeg not installed', timeout: 60000 }, async (t) => {
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-partial-burn-'));
  const root = fileURLToPath(new URL('../', import.meta.url));
  const media = path.join(app, 'media'); await fs.mkdir(media);
  const hash = 'e'.repeat(40), name = 'Example.Film.2024.mkv', file = path.join(media, name);
  assert.equal(run(FF, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=640x360:r=24:d=24', '-f', 'lavfi', '-i', 'sine=d=24', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '24', '-c:a', 'aac', file]).status, 0);
  await fs.writeFile(path.join(media, 'Example.Film.2024.en.srt'), '1\n00:00:08,500 --> 00:00:11,500\nHELLO FROM THE TV\n');
  // A finished film with subtitles at 8 s, captions for its dub at 12 s and foreign lines (the forced track) at 16 s.
  await fs.copyFile(file, path.join(media, 'Foreign.Film.2023.mkv'));
  for (const [kind, from, to] of [['en', '08,500', '11,500'], ['en.dub', '12,500', '15,500'], ['en.forced', '16,500', '19,500']]) {
    await fs.writeFile(path.join(media, `Foreign.Film.2023.${kind}.srt`), `1\n00:00:${from} --> 00:00:${to}\nHELLO FROM THE TV\n`);
  }
  const { size } = await fs.stat(file);
  const pieces = Math.ceil(size / 16384);
  let added = false;
  const mock = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/api/v2/auth/login') { res.setHeader('Set-Cookie', 'SID=test'); res.end('Ok.'); return; }
    if (req.method === 'POST') { if (pathname.endsWith('/add')) added = true; req.resume(); res.end('Ok.'); return; }
    res.setHeader('Content-Type', 'application/json');
    const about = { hash, name, tags: '', progress: 0.99, state: 'downloading', save_path: media, content_path: file, size, total_size: size, amount_left: 1, dlspeed: 5e6 };
    res.end(JSON.stringify(pathname.endsWith('/torrents/info') ? (added ? [about] : [])
      : pathname.endsWith('/torrents/files') ? [{ index: 0, name, size, priority: 1, progress: 0.99, piece_range: [0, pieces - 1] }]
      : pathname.endsWith('/torrents/properties') ? { piece_size: 16384 }
      : pathname.endsWith('/torrents/pieceStates') ? Array(pieces).fill(2) : []));
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  for (const entry of await fs.readdir(root)) if (entry.endsWith('.js') || entry === 'package.json') await fs.copyFile(path.join(root, entry), path.join(app, entry));
  for (const dir of ['public', 'src']) await fs.cp(path.join(root, dir), path.join(app, dir), { recursive: true });
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env: { PATH: process.env.PATH, HOME: app, PORT: '0', MEDIA_DIR: media, ADMIN_EMAILS: 'owner@test.local',
    QBIT_URL: `http://127.0.0.1:${mock.address().port}`, QBIT_USER: 'test', PLAY_NOW_ENGINE: 'qbit', CONVERT: 'off', SUBSYNC: 'off', TORRENTS: 'off', CAST_APPLETV: 'off',
    SERVER_IP: '127.0.0.1', PREPARE_NEXT_EPISODES: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; child.stdout.on('data', (c) => { logs += c; }); child.stderr.on('data', (c) => { logs += c; });
  t.after(async () => {
    killTree(child); await new Promise((r) => (child.exitCode !== null ? r() : child.once('exit', r)));
    mock.closeAllConnections(); await new Promise((r) => mock.close(r));
    await fs.rm(app, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  let port = 0;
  for (let i = 0; i < 300 && !port; i++) { port = Number(/Lilin is running: http:\/\/localhost:(\d+)/.exec(logs)?.[1]) || 0; if (!port) await new Promise((r) => setTimeout(r, 100)); }
  assert.ok(port, logs);
  const base = `http://127.0.0.1:${port}`;
  const call = async (endpoint, body) => { const r = await fetch(base + endpoint, { method: body ? 'POST' : 'GET', headers: { 'cf-access-authenticated-user-email': 'member@test.local', 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  assert.equal((await call('/api/downloads/add', { link: `magnet:?xt=urn:btih:${hash}`, name })).status, 200);
  const open = async (more = '') => { let link; for (let i = 0; i < 60; i++) { link = await call(`/api/part/open?id=${hash}-0${more}`); if (link.ready || link.error) break; await new Promise((r) => setTimeout(r, 250)); } return link; };
  const plain = await open(), subbed = await open('&sub=en');
  assert.ok(plain.ready, JSON.stringify(plain) + logs);
  assert.equal(plain.burned, undefined);
  assert.equal(subbed.burned, 'en', JSON.stringify(subbed));
  assert.match(subbed.url, /-sen\//);
  // As the TV does: no cookie, no account. The brightest pixel of a black film says whether there's text in it (8 to 12 s).
  const brightest = async (url, n = 2) => {
    const playlist = await fetch(base + url);
    assert.equal(playlist.status, 200);
    assert.match(await playlist.text(), /s00002\.ts/);
    const piece = await fetch(base + url.replace('index.m3u8', `s0000${n}.ts`));
    assert.equal(piece.status, 200);
    const ts = path.join(app, 'piece.ts'); await fs.writeFile(ts, Buffer.from(await piece.arrayBuffer()));
    const { stdout } = run(FF, ['-v', 'error', '-i', ts, '-map', '0:v', '-r', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
    assert.ok(stdout.length, 'the piece has a picture');
    return stdout.reduce((max, v) => Math.max(max, v), 0);
  };
  const [without, withSubs] = [await brightest(plain.url), await brightest(subbed.url)];
  assert.ok(without < 60 && withSubs > 180, `brightest pixel ${without} without, ${withSubs} with subtitles`);
  // The finished film: each kind of subtitles shows its own lines and nobody else's.
  const id = Buffer.from('Foreign.Film.2023.mkv').toString('base64url');
  const lines = async (more) => {
    const link = await call(`/api/play-link?kind=lib&id=${id}&variant=tv&cast=1&sub=en${more}`);
    assert.equal(link.burned, 'en', JSON.stringify(link));
    const seen = []; for (const n of [2, 3, 4]) seen.push(await brightest(link.url, n) > 180);
    return seen;
  };
  assert.deepEqual(await lines(''), [true, false, false]);
  assert.deepEqual(await lines('&dub=1'), [false, true, false], 'the dub’s own captions while the dub is heard');
  assert.deepEqual(await lines('&forced=1'), [false, false, true], 'only the foreign lines with subtitles off');
  assert.equal((await fetch(base + subbed.url.replace('-sen/', '-ssv/'))).status, 403, 'a link is only good for what it was made for');
});
