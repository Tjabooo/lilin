import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';
import { openAuthStore, createAuth, addressBucket, safeNext } from '../src/auth.js';

const PASSWORD = 'a long password here';

// Lilin as it runs behind Cloudflare with its own sign-in, against a stand-in for Cloudflare's list API.
async function start(t, extra = {}) {
  const list = new Set(['pal@signin.test', 'leaver@signin.test']);
  const cf = http.createServer(async (rq, rs) => {
    let body = ''; for await (const c of rq) body += c;
    await new Promise((r) => setTimeout(r, 60)); // Cloudflare takes a moment, as it does
    if (rq.method === 'PATCH') { const b = JSON.parse(body); for (const i of b.append || []) list.add(i.value); for (const v of b.remove || []) list.delete(v); }
    rs.writeHead(200, { 'Content-Type': 'application/json' });
    rs.end(JSON.stringify({ success: true, result: rq.method === 'GET' ? [...list].map((value) => ({ value })) : {} }));
  });
  await new Promise((r) => cf.listen(0, '127.0.0.1', r));
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-signin-hardening-'));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  const store = openAuthStore(app);
  for (const e of ['owner', 'pal', 'leaver']) await store.setPassword(`${e}@signin.test`, PASSWORD);
  store.close();
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', ADMIN_EMAILS: 'owner@signin.test', PUBLIC_URL: 'https://lilin.signin.test', CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off', SERVER_IP: '127.0.0.1',
    CF_API_BASE: `http://127.0.0.1:${cf.address().port}`, CF_API_TOKEN: 't', CF_ACCOUNT_ID: 'a', CF_ACCESS_LIST_ID: 'l',
    OIDC_CLIENT_ID: 'cloudflare', OIDC_CLIENT_SECRET: 'a-long-enough-secret', OIDC_REDIRECT_URIS: 'https://proxy.signin.test/callback', ...extra };
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((r) => child.once('exit', r));
  t.after(async () => { cf.close(); await killTree(child); await exited; await fs.rm(app, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  const port = await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 50000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { clearTimeout(timer); resolve(Number(ready[1])); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('error', reject); child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  // http.request, not fetch: fetch tidies the path up before sending it.
  const send = (method, route, { from = 9, headers = {}, json, form } = {}) => new Promise((resolve, reject) => {
    const body = json !== undefined ? JSON.stringify(json) : form !== undefined ? new URLSearchParams(form).toString() : null;
    const r = http.request({ host: '127.0.0.1', port, method, path: route, headers: { host: 'lilin.signin.test', 'cf-ray': '8f00test-ARN', 'cf-connecting-ip': `203.0.113.${from}`,
      ...(body != null && { 'content-type': json !== undefined ? 'application/json' : 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) }), ...headers } }, (s) => {
      let b = ''; s.on('data', (c) => { b += c; });
      s.on('end', () => resolve({ status: s.statusCode, headers: s.headers, body: b, cookie: String(s.headers['set-cookie'] || '').split(';')[0], json: () => JSON.parse(b) }));
    });
    r.on('error', reject); r.end(body ?? undefined);
  });
  const signIn = async (email, from = 9) => (await send('POST', '/api/auth/login', { from, json: { email, password: PASSWORD } })).cookie;
  return { send, signIn, app };
}

test('who is asking can’t be typed in, however the address is written', { timeout: 60000 }, async (t) => {
  const { send, app } = await start(t);
  const headers = { 'cf-access-authenticated-user-email': 'owner@signin.test' };
  assert.equal((await send('GET', '/api/status', { headers })).status, 200, 'a trusted proxy’s word counts');
  for (const route of ['//c/api/auth/status', '/c/..\\api\\auth\\status', '/c/../api/auth/status', '/c/%2e%2e/api/auth/status', '/c/.%2E/api/auth/status']) {
    assert.equal((await send('GET', route, { headers })).status, 404, route);
  }
  // Under /c Cloudflare signs nobody in, so while Lilin is closed a typed-in owner gets no further than anyone else.
  await fs.writeFile(path.join(app, 'owners-only.json'), '{}');
  assert.equal((await send('GET', '/c/lists/x', { headers })).status, 503);
  await fs.rm(path.join(app, 'owners-only.json'));
  // The shared home account's inner name isn't a person a proxy can name.
  assert.equal((await send('GET', '/api/me', { headers: { 'cf-access-authenticated-user-email': 'home' } })).status, 401);
});

test('with Lilin as Access’s sign-in, a bare identity header counts for nothing', { timeout: 60000 }, async (t) => {
  const { send, signIn } = await start(t, { OIDC_REDIRECT_URIS: 'https://team.cloudflareaccess.com/cdn-cgi/access/callback' });
  for (const who of ['owner@signin.test', 'home']) assert.equal((await send('GET', '/api/me', { headers: { 'cf-access-authenticated-user-email': who } })).status, 401, who);
  const cookie = await signIn('pal@signin.test');
  const me = await send('GET', '/api/me', { headers: { cookie, 'cf-access-authenticated-user-email': 'owner@signin.test' } });
  assert.equal(me.json().me.isOwner, false, 'a signed-in person stays themselves');
});

test('guessing passwords: side-by-side tries are counted, and don’t lock the owner of the account out', { timeout: 60000 }, async (t) => {
  const { send, signIn } = await start(t);
  const cookie = await signIn('pal@signin.test', 20);
  const tries = await Promise.all(Array.from({ length: 40 }, (_, i) => send('POST', '/api/auth/login', { from: 66, json: { email: 'pal@signin.test', password: `wrong guess ${i}` } })));
  assert.equal(tries.filter((r) => r.status === 401).length, 5);
  assert.equal(tries.filter((r) => r.status === 429).length, 35);
  // Where pal is signed in already, pal can still sign in; from somewhere new the account waits.
  assert.equal((await send('POST', '/api/auth/login', { from: 20, json: { email: 'pal@signin.test', password: PASSWORD } })).status, 200);
  assert.equal((await send('POST', '/api/auth/login', { from: 21, json: { email: 'pal@signin.test', password: PASSWORD } })).status, 429);
  // Change password is a password box too.
  const change = [];
  for (let i = 0; i < 8; i++) change.push((await send('POST', '/api/auth/password', { from: 20, headers: { cookie }, json: { current: `nope nope ${i}`, next: 'another long one' } })).status);
  assert.deepEqual(change, [403, 403, 403, 403, 403, 429, 429, 429]);
});

test('a scanned sign-in is only handed to the sign-in page itself', { timeout: 60000 }, async (t) => {
  const { send, signIn } = await start(t);
  const cookie = await signIn('owner@signin.test');
  const code = (await send('POST', '/c/qr/start', { json: {} })).json();
  assert.equal((await send('POST', '/api/tv/pair/approve', { headers: { cookie }, json: { code: code.code, on: 'web' } })).status, 200);
  const elsewhere = await send('GET', `/c/qr/poll?id=${code.poll}`, { headers: { 'sec-fetch-site': 'cross-site' } });
  assert.equal(elsewhere.status, 403);
  assert.equal(elsewhere.headers['set-cookie'], undefined);
  const page = await send('GET', `/c/qr/poll?id=${code.poll}`, { headers: { 'sec-fetch-site': 'same-origin' } });
  assert.match(page.cookie, /^lilin_session=./, 'and the code still works there');
});

test('an invite lets one person in, and removing someone closes the links that would let them back', { timeout: 60000 }, async (t) => {
  const { send, signIn, app } = await start(t);
  const cookie = await signIn('owner@signin.test');
  const owner = (route, json) => send('POST', route, { headers: { cookie }, json });
  const open = new URL((await owner('/api/access/invite', { note: 'Pal' })).json().url).pathname;
  const both = await Promise.all([1, 2, 3].map((i) => send('POST', open, { form: { username: `racer${i}`, password: `long enough ${i}x`, again: `long enough ${i}x` } })));
  assert.equal(both.filter((r) => r.status === 303).length, 1);
  assert.equal(both.filter((r) => r.cookie).length, 1);

  if (process.platform !== 'win32') assert.equal((await fs.stat(path.join(app, '.lilin-invites.json'))).mode & 0o777, 0o600, 'open links are for Lilin’s eyes only');
  const link = new URL((await owner('/api/access/password-link', { email: 'leaver@signin.test', reset: true })).json().url).pathname;
  assert.equal((await owner('/api/access/remove', { email: 'leaver@signin.test' })).status, 200);
  const back = await send('POST', link, { form: { password: 'let me back in 1', again: 'let me back in 1' } });
  assert.equal(back.headers['set-cookie'], undefined);
  assert.match(back.body, /doesn’t work any more/);
});

test('safeNext refuses what a browser would read as another site', () => {
  for (const bad of ['/\t/evil.example', '\t//evil.example', '/\u0000/evil.example', '/\u007f/x']) assert.equal(safeNext(bad), '/');
  assert.equal(safeNext('/book/3?x=1#p'), '/book/3?x=1#p');
});

test('one IPv6 home counts as one address', () => {
  assert.equal(addressBucket('2001:db8:1:2:3:4:5:6'), addressBucket('2001:0db8:0001:0002::1'));
  assert.notEqual(addressBucket('2001:db8:1:2::1'), addressBucket('2001:db8:1:3::1'));
  assert.equal(addressBucket('::ffff:203.0.113.9'), '203.0.113.9');
});

test('changing the password still works while strangers keep the account waiting', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-change-'));
  const auth = createAuth({ dataDir });
  t.after(async () => { auth.store.close(); await fs.rm(dataDir, { recursive: true, force: true }); });
  const req = (ip, cookie) => ({ headers: { 'cf-ray': 'x', 'cf-connecting-ip': ip, ...(cookie && { cookie }) }, socket: { remoteAddress: '127.0.0.1' } });
  await auth.store.setPassword('pal@signin.test', PASSWORD);
  const mine = req('203.0.113.20', (await auth.signIn(req('203.0.113.20'), 'pal@signin.test', PASSWORD)).setCookie.split(';')[0]);
  for (let i = 0; i < 6; i++) await auth.signIn(req(`203.0.113.${60 + i}`), 'pal@signin.test', 'wrong guess').catch(() => {});
  auth.identify(mine);
  const { setCookie } = await auth.changePassword(mine, PASSWORD, 'another long one');
  assert.match(setCookie, /^lilin_session=./);
});
