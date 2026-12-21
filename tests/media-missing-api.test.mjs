// Media routes asked about a file that isn't there (an old card, a made-up id): a plain 404 or 400, never a 500 with a
// stack trace in the log. (2026-12-21: 138 traces from /still in a few minutes, from ids like "f1" and "e10".)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

async function startServer(t) {
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-missing-api-'));
  const root = fileURLToPath(new URL('../', import.meta.url));
  const media = path.join(app, 'media');
  await fs.mkdir(path.join(media, 'Folder'), { recursive: true });
  for (const entry of await fs.readdir(root)) if (entry.endsWith('.js') || entry === 'package.json') await fs.copyFile(path.join(root, entry), path.join(app, entry));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', MEDIA_DIR: media, ADMIN_EMAILS: 'owner@test.local', CONVERT: 'off', SUBSYNC: 'off', TORRENTS: 'off', CAST_APPLETV: 'off', SERVER_IP: '127.0.0.1', PREPARE_NEXT_EPISODES: '0',
  }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let logs = ''; child.stdout.on('data', (c) => { logs += c; }); child.stderr.on('data', (c) => { logs += c; });
  t.after(async () => {
    killTree(child); await new Promise((r) => child.exitCode !== null ? r() : child.once('exit', r));
    await fs.rm(app, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(String(c)); if (ready) { clearTimeout(timer); resolve(Number(ready[1])); } });
    child.once('error', reject); child.once('exit', () => { clearTimeout(timer); reject(new Error(logs)); });
  });
  return { base: `http://127.0.0.1:${port}`, logs: () => logs };
}

const id = (name) => Buffer.from(name).toString('base64url');
const IDS = { 'made-up': 'f1', 'made-up too': 'e10', gone: id('Gone.Film.2020.mkv'), folder: id('Folder'), 'a zero byte': id('a\0b.mkv') };
const headers = { 'cf-access-authenticated-user-email': 'owner@test.local' };

test('no media route answers a missing file with a 500 or a stack trace', { timeout: 120000 }, async (t) => {
  const { base, logs } = await startServer(t);
  const routes = ['still?t=60', 'preview', 'preview?peek=1', 'preview/0.jpg', 'credits', 'intro', 'recap', 'theme', 'audio?plays=', 'travel', 'original', 'original/x.mkv'];
  const seen = {};
  // (0: the server hung up without an answer.)
  const ask = async (what, url, init = {}) => {
    try { const res = await fetch(base + url, { headers, ...init }); await res.arrayBuffer(); seen[what] = res.status; } catch { seen[what] = 0; }
  };
  const post = (body) => ({ method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  for (const [what, file] of Object.entries(IDS)) {
    for (const route of routes) await ask(`${what}: ${route}`, `/api/media/lib/${file}/${route}`);
    await ask(`${what}: POST sync`, `/api/media/lib/${file}/sync`, post({ shift: 1 }));
    await ask(`${what}: POST audio-language`, `/api/media/lib/${file}/audio-language`, post({ language: 'en' }));
    await ask(`${what}: subtitles`, `/api/subs/file/lib/${file}/en.vtt`);
    await ask(`${what}: stream`, `/api/stream/lib/${file}`);
    await ask(`${what}: stream?browser`, `/api/stream/lib/${file}?browser`);
    await ask(`${what}: play-link`, `/api/play-link?kind=lib&id=${file}&variant=browser&quality=original`);
  }
  assert.deepEqual(Object.entries(seen).filter(([, status]) => !status || status >= 500), []);
  for (const what of Object.keys(IDS)) {
    for (const route of ['still?t=60', 'preview', 'preview/0.jpg', 'original']) assert.ok([400, 404].includes(seen[`${what}: ${route}`]), `${what}: ${route} → ${seen[`${what}: ${route}`]}`);
  }
  assert.doesNotMatch(logs(), /offline Gone Film/, 'nothing was downloaded, so Activity says nothing');
  assert.doesNotMatch(logs(), /^\s+at .*(?:src|node:)/m);
});
