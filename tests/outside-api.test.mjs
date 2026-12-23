import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

// What the real server tells a visitor from the internet: headers, addresses, versions, files.
test('what a visitor from the internet is told', { timeout: 60000 }, async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-outside-api-'));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  const pre = path.join(app, 'preview'); await fs.mkdir(pre);
  await fs.writeFile(path.join(pre, 'draft.js'), 'draft'); await fs.writeFile(path.join(pre, 'pages.css'), 'body{color:red}');
  let port = 0;
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP, HOST: '127.0.0.1',
    PORT: '0', ADMIN_EMAILS: 'owner@out.test', PUBLIC_URL: 'https://lilin.example.com', PREVIEW_DIR: pre, QBIT_URL: 'http://127.0.0.1:9',
    CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off', SERVER_IP: '127.0.0.1' };
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((r) => child.once('exit', r));
  t.after(async () => { killTree(child); await exited; await fs.rm(app, { recursive: true, force: true }).catch(() => {}); });
  await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 45000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('error', reject); child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  // node:http, so the path goes out exactly as written and Host can be set.
  const get = (p, headers = {}, { method = 'GET', body } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => {
      let text = ''; res.setEncoding('utf8'); res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject); req.end(body);
  });
  const outside = { host: 'lilin.example.com', 'cf-ray': 'x', 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-proto': 'https' };
  const member = { ...outside, 'cf-access-authenticated-user-email': 'member@out.test' };

  // Headers: HTTPS is remembered for the public address only, never for a visit at home over plain HTTP.
  let r = await get('/signin', outside);
  assert.equal(r.status, 200);
  assert.equal(r.headers['strict-transport-security'], 'max-age=2592000');
  assert.match(r.headers['permissions-policy'], /camera=\(\).*microphone=\(\).*geolocation=\(\)/);
  assert.match(r.headers['content-security-policy'], /object-src 'none'/);
  assert.equal((await get('/signin', { ...outside, 'x-forwarded-proto': 'http' })).headers['strict-transport-security'], undefined);
  assert.equal((await get('/', {})).headers['strict-transport-security'], undefined, 'at home over HTTP');
  assert.equal((await get('/', { host: '192.168.1.20:8080', 'x-forwarded-proto': 'https' })).headers['strict-transport-security'], undefined, 'another name');

  // The release number is for this machine and the home network.
  assert.deepEqual(JSON.parse((await get('/api/health', outside)).text), { status: 'ok' });
  assert.match(JSON.parse((await get('/api/health')).text).version, /^\d+\.\d+/);

  // An address that isn't one is the visitor's mistake, not a crash.
  assert.equal((await get('//', outside)).status, 400);

  // qBittorrent's own address stays out of what members are told.
  r = await get('/api/downloads', member);
  assert.equal(r.status, 503);
  assert.match(r.text, /qBittorrent isn’t reachable/);
  assert.doesNotMatch(r.text, /127\.0\.0\.1|:9\b/);

  // Deeply nested JSON is turned away before it is parsed, signed in or not.
  r = await get('/api/auth/login', { ...outside, 'content-type': 'application/json' }, { method: 'POST', body: '['.repeat(1000) });
  assert.equal(r.status, 400);

  // The preview folder's drafts: not for someone who only typed the cookie. Its sign-in page's stylesheet is.
  const cookie = 'lilin_preview=1';
  assert.equal((await get('/draft.js', { ...outside, cookie })).status, 404);
  assert.equal((await get('/pages.css', { ...outside, cookie })).text, 'body{color:red}');
  assert.equal((await get('/draft.js', { ...member, cookie })).text, 'draft');

  // Files about people are made for Lilin's own account only.
  if (process.platform !== 'win32') {
    const mode = async (name) => (await fs.stat(path.join(app, name))).mode & 0o777;
    assert.equal(await mode('.lilin-secret'), 0o600);
    assert.equal(await mode('.lilin.db'), 0o600);
  }
});
