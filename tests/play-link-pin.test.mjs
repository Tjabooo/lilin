import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { killTree } from './kill-tree.mjs';

test('a play link keeps serving its file when an MP4 copy appears mid-playback; empty files answer cleanly', { timeout: 30000 }, async (t) => {
  const run = promisify(execFile);
  try { await run(process.env.FFMPEG || 'ffmpeg', ['-version']); await run(process.env.FFPROBE || 'ffprobe', ['-version']); }
  catch { t.skip('FFmpeg unavailable'); return; }
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-play-pin-'));
  const root = fileURLToPath(new URL('../', import.meta.url));
  const media = path.join(app, 'media'); await fs.mkdir(media);
  const name = 'Example.Show.S01E02.mkv', file = path.join(media, name);
  await fs.writeFile(file, Buffer.alloc(3000, 1)); // only its bytes matter here
  await fs.writeFile(path.join(media, 'Empty.Film.2020.mp4'), '');
  let port = 0; // 0 = the server picks a free port and prints it (see the ready line below)
  for (const entry of await fs.readdir(root)) if (entry.endsWith('.js') || entry === 'package.json') await fs.copyFile(path.join(root, entry), path.join(app, entry));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: String(port), MEDIA_DIR: media, ADMIN_EMAILS: 'owner@test.local',
    CONVERT: 'off', SUBSYNC: 'off', TORRENTS: 'off', CAST_APPLETV: 'off', SERVER_IP: '127.0.0.1', PREPARE_NEXT_EPISODES: '0',
  }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let logs = ''; child.stdout.on('data', (c) => { logs += c; }); child.stderr.on('data', (c) => { logs += c; });
  t.after(async () => {
    killTree(child); await new Promise((r) => child.exitCode !== null ? r() : child.once('exit', r));
    await fs.rm(app, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(String(c)); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.once('error', reject); child.once('exit', () => { clearTimeout(timer); reject(new Error(logs)); });
  });
  const base = `http://127.0.0.1:${port}`;
  const request = async (url, status = 200) => {
    const response = await fetch(base + url, { headers: { 'cf-access-authenticated-user-email': 'owner@test.local' } });
    const data = await response.json(); assert.equal(response.status, status, JSON.stringify(data)); return data;
  };
  const id = Buffer.from(name).toString('base64url');
  const link = await request(`/api/play-link?kind=lib&id=${id}&variant=browser`);
  assert.match(link.url, /\/Example\.Show\.S01E02\.mkv$/);
  // The MP4 copy finishes while the MKV plays: the MKV's link still gets the MKV's bytes.
  await fs.writeFile(path.join(media, 'Example.Show.S01E02.mp4'), Buffer.alloc(5000, 2));
  let piece = await fetch(base + link.url, { headers: { Range: 'bytes=1000-1009' } });
  assert.equal(piece.status, 206);
  assert.equal(piece.headers.get('content-range'), 'bytes 1000-1009/3000');
  assert.deepEqual([...new Uint8Array(await piece.arrayBuffer())], Array(10).fill(1));
  const fresh = await request(`/api/play-link?kind=lib&id=${id}&variant=browser`);
  assert.match(fresh.url, /\/Example\.Show\.S01E02\.mp4$/, 'new links name the copy');
  // The original gone (deleted after converting): the link carries on with what there is.
  await fs.rm(file);
  piece = await fetch(base + link.url, { headers: { Range: 'bytes=0-' } });
  assert.equal(piece.status, 206); assert.equal(piece.headers.get('content-range'), 'bytes 0-4999/5000'); await piece.body.cancel();

  const empty = await request(`/api/play-link?kind=lib&id=${Buffer.from('Empty.Film.2020.mp4').toString('base64url')}&variant=browser`);
  const whole = await fetch(base + empty.url);
  assert.equal(whole.status, 200); assert.equal((await whole.arrayBuffer()).byteLength, 0);
  const ranged = await fetch(base + empty.url, { headers: { Range: 'bytes=0-' } });
  assert.equal(ranged.status, 416); await ranged.body.cancel();
});
