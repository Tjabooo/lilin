import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { killTree } from './kill-tree.mjs';

// The server's half of what the TV app does with lines (soft-landing.js, one-line.js) and of the phone keyboard (tv-type.js).
test('a TV resumes at a pause after a day away, hears what a phone types, and gets an answer for One line', { timeout: 90000 }, async (t) => {
  const run = promisify(execFile);
  try { await run(process.env.FFMPEG || 'ffmpeg', ['-version']); } catch { t.skip('FFmpeg unavailable'); return; }
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-tv-lines-'));
  const root = fileURLToPath(new URL('../', import.meta.url)), media = path.join(app, 'media');
  await fs.mkdir(media);
  const name = 'Example.Show.S01E01.mp4';
  await run(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:r=1:d=200', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=200',
    '-c:v', 'libx264', '-c:a', 'aac', '-metadata:s:a:0', 'language=eng', '-y', path.join(media, name)]);
  await fs.writeFile(path.join(media, 'Example.Show.S01E01.en.srt'), '1\n00:01:00,000 --> 00:01:10,000\nWe should leave.\n\n2\n00:01:30,000 --> 00:01:36,000\nWhere were you\n\n3\n00:01:36,500 --> 00:01:44,000\nwhen the lights went out?\n');
  for (const entry of await fs.readdir(root)) if (entry.endsWith('.js') || entry === 'package.json') await fs.copyFile(path.join(root, entry), path.join(app, entry));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', MEDIA_DIR: media, ADMIN_EMAILS: 'owner@test.local', CONVERT: 'off', SUBSYNC: 'off', TORRENTS: 'off', CAST_APPLETV: 'off', SERVER_IP: '127.0.0.1', PREPARE_NEXT_EPISODES: '0' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  t.after(async () => {
    killTree(child); await new Promise((r) => (child.exitCode !== null ? r() : child.once('exit', r)));
    await fs.rm(app, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const port = await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(new Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { clearTimeout(timer); resolve(Number(ready[1])); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('error', reject); child.once('exit', () => { clearTimeout(timer); reject(new Error(logs)); });
  });
  const call = async (url, { body, headers = {} } = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${url}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'cf-access-authenticated-user-email': 'owner@test.local', ...(body && { 'content-type': 'application/json' }), ...headers } });
    return { status: r.status, data: await r.json() };
  };
  const id = Buffer.from(name).toString('base64url');

  // Soft landing. A minute ago: exactly where they were. A day ago: where the talk they were in began.
  const item = (await call('/api/library')).data;
  const file = [...item.items, ...item.server].find((i) => i.id === id);
  assert.ok(file?.mediaKey);
  const ref = `m:${file.mediaKey}`;
  assert.equal((await call('/api/me/progress', { body: { ref, time: 100, duration: 200 } })).status, 200);
  const link = `/api/play-link?kind=lib&id=${id}&variant=browser`;
  assert.equal((await call(`${link}&at=100`)).data.soft, undefined);
  const dbs = (await fs.readdir(app, { recursive: true })).filter((f) => /\.db$/.test(f));
  let changed = 0;
  for (const f of dbs) {
    const db = new DatabaseSync(path.join(app, f));
    try { changed += db.prepare('UPDATE progress SET updated_at = updated_at - ? WHERE ref = ?').run(24 * 3600_000, ref).changes; } catch { /* another database */ }
    db.close();
  }
  assert.equal(changed, 1);
  assert.equal((await call(`${link}&at=100`)).data.soft, 89);
  assert.equal((await call(link)).data.soft, undefined);

  // Lines read quietly, for Last lines: the account's subtitle language stays as it was.
  const subs = await call('/api/subs/fetch', { body: { kind: 'lib', id, lang: 'en', remember: false, quiet: true } });
  assert.equal(subs.status, 200);
  assert.ok(!(await call('/api/status')).data.me.settings.subLang);

  // One line: no film here, and it says so instead of failing.
  assert.deepEqual((await call('/api/tv/line?not=1,2')).data, { line: null });

  // Phone keyboard: a TV that has checked in asks, the phone finds it and types.
  assert.equal((await call('/api/tv/type', { headers: { 'x-lilin-tv-device': 'made-up' } })).status, 404);
  const { data: { device } } = await call('/api/tv/profiles/inbox', { headers: { 'x-lilin-tv': '1' } });
  const tv = { 'x-lilin-tv': '1', 'x-lilin-tv-device': device };
  const ask = call('/api/tv/type?q=ma&got=', { headers: tv });
  let tvs = [];
  for (let n = 0; n < 50 && !tvs.length; n++) { await new Promise((r) => setTimeout(r, 40)); ({ data: { tvs } } = await call('/api/tv/typing')); }
  assert.equal(tvs[0]?.q, 'ma');
  assert.equal((await call('/api/tv/type', { body: { tv: tvs[0].id, text: 'matrix' } })).status, 200);
  assert.equal((await ask).data.typed.text, 'matrix');
  await call('/api/tv/type?done=1', { headers: tv });
  assert.deepEqual((await call('/api/tv/typing')).data.tvs, []);
  assert.equal((await call('/api/tv/type', { body: { tv: tvs[0].id, text: 'x' } })).status, 404);
});
