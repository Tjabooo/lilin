import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

// The TV gateway (/c/tv/<path>) sits under the path Cloudflare Access lets through without a sign-in, so nothing
// vouches for an identity header on a request that comes in there: Cloudflare passes on whatever the visitor
// typed. Only the TV's own session (X-Lilin-Session) may say who is asking.
test('an identity header typed by the visitor means nothing through the TV gateway', { timeout: 60000 }, async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-gateway-identity-'));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  let port = 0; // 0 = the server picks a free port and prints it (see the ready line below)
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: String(port), ADMIN_EMAILS: 'owner@gateway.test', CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off', SERVER_IP: '127.0.0.1' };
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((r) => child.once('exit', r));
  t.after(async () => { await killTree(child); await exited; await fs.rm(app, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 50000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('error', reject); child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  // As cloudflared hands a visit from the internet to Lilin: from this machine, with Cloudflare's own headers.
  const viaCloudflare = { 'cf-ray': '8f00test-ARN', 'cf-connecting-ip': '203.0.113.9' };
  const get = (route, headers = {}) => fetch(`http://127.0.0.1:${port}${route}`, { headers: { ...viaCloudflare, ...headers } });
  const asOwner = { 'cf-access-authenticated-user-email': 'owner@gateway.test' };

  // Behind the Access login the header is Cloudflare's word, and counts.
  const real = await get('/api/status', asOwner);
  assert.equal(real.status, 200);
  assert.equal((await real.json()).admin, true);

  // Through the gateway it is the visitor's own claim: every call answers as it does for a signed-out visitor.
  for (const route of ['/c/tv/api/status', '/c/tv/api/notices/pending', '/c/tv/api/library', '/c/tv/api/downloads', '/c/tv/api/search?q=x']) {
    const r = await get(route, asOwner);
    assert.equal(r.status, 401, route);
    assert.equal((await r.json()).signin, true, route);
  }
  // What a TV may do before it has signed in still works.
  assert.equal((await get('/c/tv/api/health', asOwner)).status, 200);

  // The TV app's Settings: only what a TV may change is taken, and it's saved to the account.
  const set = (route, body, headers = asOwner) => fetch(`http://127.0.0.1:${port}${route}`, { method: 'POST', headers: { ...viaCloudflare, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const saved = await set('/api/tv/settings', { tvAnime: 'off', name: 'Someone else' });
  assert.equal(saved.status, 200);
  const { me } = await saved.json();
  assert.equal(me.settings.tvAnime, 'off');
  assert.notEqual(me.name, 'Someone else');
  assert.equal((await set('/api/tv/settings', { name: 'Someone else' })).status, 400);
  assert.equal((await (await set('/api/tv/settings', { tvAnime: 'sideways' })).json()).me.settings.tvAnime, 'off');
  assert.equal((await set('/c/tv/api/tv/settings', { tvAnime: 'on' })).status, 401);
});
