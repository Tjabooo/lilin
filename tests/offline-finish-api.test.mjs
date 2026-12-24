import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

// Activity: a video saved as a file says when it started and when all of it had gone out (server.js logSaving).
test('a download has a line for its start, and one for its end only when all of it went out', { timeout: 60000 }, async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-offline-finish-'));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  const media = path.join(app, 'media'), SIZE = 48 << 20; // more than the sockets hold, so a dropped download is cut off
  await fs.mkdir(media);
  for (const name of ['Whole.2001.mp4', 'Broken.2002.mp4']) { const f = await fs.open(path.join(media, name), 'w'); await f.truncate(SIZE); await f.close(); }
  const child = spawn(process.execPath, ['server.js'], { cwd: app, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR || '', PORT: '0', MEDIA_DIR: media,
    ADMIN_EMAILS: 'owner@o.test', CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off', TORRENTS: 'off', QBIT_URL: 'http://127.0.0.1:9', SERVER_IP: '127.0.0.1' } });
  const exited = new Promise((r) => child.once('exit', r));
  t.after(async () => { killTree(child); await exited; await fs.rm(app, { recursive: true, force: true, maxRetries: 5 }); });
  const port = await new Promise((resolve, reject) => {
    let logs = '';
    const read = (c) => { logs += c; const m = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (m) resolve(Number(m[1])); };
    child.stdout.on('data', read); child.stderr.on('data', read);
    child.once('exit', () => reject(Error(logs)));
  });
  const headers = { 'cf-access-authenticated-user-email': 'owner@o.test' };
  // Reads the answer to its end, or hangs up after `stopAt` bytes.
  const download = (name, { range, stopAt = Infinity } = {}) => new Promise((resolve, reject) => {
    const url = `http://127.0.0.1:${port}/api/media/lib/${Buffer.from(name).toString('base64url')}/original/${name}`;
    http.get(url, { headers: { ...headers, ...(range ? { range } : {}) }, agent: false }, (res) => {
      let got = 0;
      res.on('data', (c) => { got += c.length; if (got >= stopAt) { res.destroy(); resolve(got); } });
      res.on('end', () => (res.statusCode < 300 ? resolve(got) : reject(Error(`status ${res.statusCode}`))));
      res.on('error', () => {});
    }).on('error', reject);
  });
  const lines = async (word) => {
    await new Promise((r) => setTimeout(r, 300));
    const feed = await (await fetch(`http://127.0.0.1:${port}/api/activity`, { headers })).json();
    return feed.events.filter((e) => e.action === 'offline' && e.detail.includes(word)).map((e) => e.meta.done).reverse();
  };
  assert.equal(await download('Whole.2001.mp4'), SIZE);
  assert.deepEqual(await lines('Whole'), [false, true]);
  await download('Broken.2002.mp4', { stopAt: 1 << 20 });
  assert.deepEqual(await lines('Broken'), [false], 'cut off: started, never finished');
  assert.equal(await download('Broken.2002.mp4', { range: `bytes=${1 << 20}-` }), SIZE - (1 << 20));
  assert.deepEqual(await lines('Broken'), [false, true], 'it went on and arrived');
});
