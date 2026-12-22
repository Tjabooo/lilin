import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

// Watched without a connection (public/kept.js), told afterwards: POST /api/me/progress/offline.
test('what was watched offline lands where and when it was watched, and never over something newer', { timeout: 30000 }, async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-offline-progress-'));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  let port = 0;
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', ADMIN_EMAILS: 'owner@o.test', CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off', SERVER_IP: '127.0.0.1' };
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((r) => child.once('exit', r));
  await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  const request = async (route, body, email = 'anna@o.test', status = 200, method = body === undefined ? 'GET' : 'POST') => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { headers: { 'cf-access-authenticated-user-email': email, 'content-type': 'application/json' },
      method, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json(); assert.equal(response.status, status, JSON.stringify(data)); return data;
  };
  const KEY = 'tv:1399', LEN = 2700, HOUR = 3600000, now = Date.now();
  const video = (n) => ({ ref: `m:show/e${n}`, duration: LEN, about: { titleKey: KEY, title: 'Show', season: 1, episode: n } });
  const offline = (n, body, email, status) => request('/api/me/progress/offline', { ...video(n), ...body }, email, status);
  const online = (n, body) => request('/api/me/progress', { ...video(n), watched: 15, ...body });
  const progress = (email) => request('/api/me/progress', undefined, email);
  try {
    // Two episodes on a flight that landed an hour ago.
    assert.deepEqual(await offline(1, { time: null, watched: 2600, at: now - 3 * HOUR }), { ok: true, newer: false });
    await offline(2, { time: 900, watched: 890, at: now - 2 * HOUR });
    let p = await progress();
    assert.deepEqual(p.seen[KEY], ['1:1']);
    assert.equal(p.finished[KEY].at, now - 3 * HOUR);
    assert.deepEqual([p.progress['m:show/e2'].time, p.progress['m:show/e2'].at], [900, now - 2 * HOUR]);
    assert.deepEqual((await progress('ben@o.test')).progress, {});

    // The same again (the answer got lost): no change.
    await offline(2, { time: 900, watched: 890, at: now - 2 * HOUR });
    // Watched on at home since: a place from before that doesn't move it back.
    await online(2, { time: 1500 });
    assert.equal((await offline(2, { time: 1000, watched: 100, at: now - HOUR })).newer, true);
    p = await progress();
    assert.equal(p.progress['m:show/e2'].time, 1500);
    // Nor does an old place come back for an episode finished here.
    await online(2, { time: null, why: 'end' });
    assert.equal((await offline(2, { time: 1000, watched: 0, at: now - HOUR })).newer, true);
    p = await progress();
    assert.equal(p.progress['m:show/e2'], undefined);
    assert.equal(p.finished[KEY].episode, 2);

    // 90 % in is finished, as everywhere else; a clock that's ahead counts as now.
    await offline(3, { time: LEN * 0.92, watched: 60, at: now + 9 * HOUR });
    p = await progress();
    assert.equal(p.finished[KEY].episode, 3);
    assert.ok(p.finished[KEY].at <= Date.now());
    assert.equal(p.progress['m:show/e3'], undefined);

    await offline(4, { time: 'x', at: now }, 'anna@o.test', 400);
    await offline(4, { time: 60 }, 'anna@o.test', 400);
    await offline(4, { time: 60, at: now, ref: 'nonsense' }, 'anna@o.test', 400);

    // Nobody is shown as watching now, and the watch time is all there: 2600 + 890 + 100 + 60, plus the two saves from home (the second is
    // capped: it came right after the first).
    const { DatabaseSync } = await import('node:sqlite');
    const file = (await fs.readdir(app)).find((n) => /\.(db|sqlite)$/.test(n));
    const db = new DatabaseSync(path.join(app, file), { readOnly: true });
    const rows = db.prepare('SELECT SUM(seconds) AS s FROM watch_log').get(); db.close();
    assert.ok(rows.s >= 3650 + 15 && rows.s <= 3650 + 30, `${rows.s}`);
  } finally {
    await killTree(child); await exited;
    await fs.rm(app, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
