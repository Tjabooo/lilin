// Who each API route answers, asked of the real server. The routes are read from the router itself (handleApi in
// src/server.js), so one added later is swept without anyone listing it here:
//   * without an account every route says 401, except the ones in PUBLIC (each has a check of its own);
//   * the owner's areas (OWNER) refuse an ordinary account, whatever the method;
//   * a route in an area this file doesn't know fails the test until someone writes down who it's for.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';
import { mutatingRoutes, samplesOf } from './view-as-routes.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const OWNER_EMAIL = 'owner@access.test', MEMBER = 'member@access.test';

// Answers without an account. What each checks instead: a token, the home network, a device key, or nothing private.
const PUBLIC = [/^\/api\/house\/(report|summary|load|boot)$/, /^\/api\/screentime$/, /^\/api\/agent\/notify$/, /^\/api\/scout\/ideas(\/|$)/,
  /^\/api\/tv\/pair\/(start|poll)$/, /^\/api\/tv\/version$/, /^\/api\/tv\/profiles\/inbox$/];
// The owner's: an ordinary account is refused.
const OWNER = [/^\/api\/admin(\/|$)/, /^\/api\/house(\/|$)/, /^\/api\/access(\/|$)/, /^\/api\/invites(\/|$)/, /^\/api\/clips(\/|$)/, /^\/api\/editor(\/|$)/,
  /^\/api\/activity$/, /^\/api\/pulse$/, /^\/api\/exitwhy(\/handled)?$/, /^\/api\/live\/(channels|[^/]+\/chat\/delete)$/, /^\/api\/me\/(history-cleanup|fits\/forget)$/,
  /^\/api\/library\/identify$/, /^\/api\/books\/scan$/, /^\/api\/notices$/, /^\/api\/notices\/[^/]+\/(stop|delete)$/, /^\/api\/scout(\/|$)/];
// Areas for everyone with an account (each person's own things, or what the whole house shares).
const AREAS = new Set(['activity', 'art', 'avatar', 'bitrates', 'books', 'card', 'cast', 'client', 'convert', 'discover', 'docs', 'downloads', 'events', 'exitwhy', 'feed',
  'filler', 'friends', 'ghosts', 'ideas', 'invite-requests', 'jellyfin', 'library', 'lines', 'lists', 'live', 'magic-search', 'manga', 'match', 'me', 'media', 'medialog',
  'moments', 'network', 'notices', 'pacts', 'part', 'person', 'play-link', 'profiles', 'pulse', 'push', 'reading', 'reviews', 'search', 'social', 'speedtest', 'status', 'stream',
  'stream-info', 'subs', 'svt', 'title', 'torrents', 'travel', 'tv', 'vibes', 'waits', 'watch', 'watchlist', 'whats-new', 'wraps']);
// Not fired here: signing in (tests/auth*.test.mjs), what reaches the TVs at home, and megabytes of nothing.
const SKIP = /^\/api\/(auth\/.*|cast\/(devices|play)|speedtest)$/;

function routesOf(src) {
  const from = src.indexOf('async function handleApi('), to = src.indexOf('\n}\n', from);
  assert.ok(from > 0 && to > from, 'handleApi has moved: update tests/access-routes.test.mjs');
  const text = src.slice(from, to), found = new Set();
  for (const m of text.matchAll(/'(\/api\/[^'\s]*[^'\s/])'/g)) found.add(m[1]);
  for (const m of text.matchAll(/\/(\^\\\/api(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+)\/i?[.,)]/g)) for (const p of samplesOf(m[1])) found.add(p);
  for (const r of mutatingRoutes(src)) for (const p of r.paths) if (p.startsWith('/api/')) found.add(p);
  return [...found].filter((p) => !SKIP.test(p)).sort();
}

async function start() {
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-access-'));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  await fs.mkdir(path.join(app, 'media', 'Dune (2021)'), { recursive: true });
  await fs.writeFile(path.join(app, 'media', 'Dune (2021)', 'Dune.2021.1080p.mp4'), Buffer.alloc(4096, 1));
  await fs.writeFile(path.join(app, 'media', 'private.txt'), 'not a video');
  // No request leaves this machine; "what's my address" gets a made-up home network.
  await fs.writeFile(path.join(app, 'stub.mjs'), `const real = globalThis.fetch;
    globalThis.fetch = async (url, init) => { const u = new URL(String(url?.url || url));
      if (u.hostname === '127.0.0.1') return real(url, init);
      if (u.hostname === 'ipv4.icanhazip.com') return new Response('198.51.100.7');
      throw new Error('offline'); };`);
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP, HOME: app,
    PORT: '0', ADMIN_EMAILS: OWNER_EMAIL, MEDIA_DIR: path.join(app, 'media'), QBIT_URL: 'http://127.0.0.1:9', HOUSE_TOKEN: 'a-token', SCOUT_TOKEN: 'b-token', SCREENTIME_TOKEN: 'c-token',
    CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off', SERVER_IP: '127.0.0.1' };
  const child = spawn(process.execPath, ['--import', './stub.mjs', 'server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((r) => child.once('exit', r));
  const port = await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { clearTimeout(timer); resolve(Number(ready[1])); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  return { port, stop: async () => { killTree(child); await exited; await fs.rm(app, { recursive: true, force: true }).catch(() => {}); } };
}

test('every API route answers only the people it’s for', { timeout: 120000 }, async (t) => {
  const server = await start();
  // From the internet, through the proxy in front. `as`: the account it signed in, or nobody.
  const call = async (method, route, { as = null, body = '{}', headers = {} } = {}) => {
    const ctl = new AbortController();
    try {
      const r = await fetch(`http://127.0.0.1:${server.port}${route}`, { method, redirect: 'manual', signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(20000)]),
        headers: { 'cf-ray': 'test', 'cf-connecting-ip': '203.0.113.9', ...(as ? { 'cf-access-authenticated-user-email': as } : {}), ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...headers },
        ...(method === 'POST' ? { body } : {}) });
      if (/event-stream/.test(r.headers.get('content-type') || '')) return { status: r.status, text: '', data: null };
      const text = await r.text();
      let data = null; try { data = JSON.parse(text); } catch { /* not JSON */ }
      return { status: r.status, text, data };
    } finally { ctl.abort(); }
  };
  const sweep = async (jobs, work) => { let i = 0; const bad = []; await Promise.all(Array.from({ length: 8 }, async () => { while (i < jobs.length) { const why = await work(...jobs[i++]); if (why) bad.push(why); } })); return bad.sort(); };
  try {
    const routes = routesOf(fsSync.readFileSync(path.join(root, 'src/server.js'), 'utf8'));
    const both = (list) => list.flatMap((p) => [['GET', p], ['POST', p]]);
    await call('GET', '/api/me', { as: OWNER_EMAIL });

    await t.test('the routes were found, and every area says who it’s for', () => {
      assert.ok(routes.length > 300, `only ${routes.length} routes found`);
      assert.deepEqual(routes.filter((p) => !AREAS.has(p.split('/')[2]) && ![...PUBLIC, ...OWNER].some((r) => r.test(p))), [], 'add the new area to PUBLIC, OWNER or AREAS');
    });
    await t.test('no account: signed out, or the route’s own check', async () => {
      const bad = await sweep(both(routes), async (method, p) => {
        const { status, text } = await call(method, p);
        if (PUBLIC.some((r) => r.test(p))) return p === '/api/tv/version' || [401, 403, 404, 405].includes(status) ? null : `${method} ${p} → ${status}`;
        return status === 401 && !/@access\.test/.test(text) ? null : `${method} ${p} → ${status}`;
      });
      assert.deepEqual(bad, []);
    });
    await t.test('the owner’s areas refuse an ordinary account', async () => {
      const owners = routes.filter((p) => OWNER.some((r) => r.test(p)));
      assert.ok(owners.length > 60, `only ${owners.length} of the owner’s routes found`);
      const bad = await sweep(both(owners), async (method, p) => {
        const { status } = await call(method, p, { as: MEMBER });
        if (method === 'GET' && p === '/api/notices') return null; // answered per person
        return [403, 404, 405].includes(status) ? null : `${method} ${p} → ${status}`;
      });
      assert.deepEqual(bad, []);
      for (const p of ['/api/house', '/api/activity', '/api/pulse', '/api/access', '/api/admin/users', '/api/admin/storage', '/api/clips', '/api/exitwhy']) {
        assert.equal((await call('GET', p, { as: MEMBER })).status, 403, p);
        assert.equal((await call('GET', p, { as: OWNER_EMAIL })).status, 200, `${p} still opens for the owner`);
      }
    });
    await t.test('an account can’t make itself more than it is', async () => {
      const r = await call('POST', '/api/me', { as: MEMBER, body: JSON.stringify({ isOwner: true, is_owner: 1, canInvite: true, canSeeActivity: true, canSeeNotes: true, canSeeClips: true, email: OWNER_EMAIL, id: 1 }) });
      assert.equal(r.status, 200);
      const { me } = (await call('GET', '/api/me', { as: MEMBER })).data;
      assert.deepEqual([me.isOwner, me.canInvite, me.canSeeActivity, me.canSeeNotes, me.email], [false, false, false, false, MEMBER]);
    });
    await t.test('a TV at home is steered from home, or by whoever started it', async () => {
      for (const [method, p] of [['GET', '/api/cast/tv1/status'], ['POST', '/api/cast/tv1/control'], ['POST', '/api/cast/tv1/subtitles']]) {
        assert.equal((await call(method, p, { as: MEMBER, body: '{"action":"pause"}' })).status, 403, `${p} from away`);
        assert.notEqual((await call(method, p, { as: MEMBER, body: '{"action":"pause"}', headers: { 'cf-connecting-ip': '198.51.100.7' } })).status, 403, `${p} at home`);
      }
    });
    await t.test('the home network’s address stays with the owner and the people on it', async () => {
      const away = (await call('GET', '/api/network', { as: MEMBER })).data;
      assert.deepEqual([away.atHome, away.homeIPv4 ?? null, away.homeIPv6 ?? null], [false, null, null]);
      assert.equal((await call('GET', '/api/network', { as: OWNER_EMAIL })).data.homeIPv4, '198.51.100.7');
      assert.equal((await call('GET', '/api/network', { as: MEMBER, headers: { 'cf-connecting-ip': '198.51.100.7' } })).data.homeIPv4, '198.51.100.7');
    });
    await t.test('ids open videos, not other files in the media folder', async () => {
      const id = (p) => Buffer.from(p).toString('base64url');
      for (const p of ['private.txt', 'Dune (2021)', '../package.json']) for (const u of [`/api/stream/lib/${id(p)}`, `/api/media/lib/${id(p)}/original`, `/api/play-link?kind=lib&id=${id(p)}&variant=tv`, `/api/library/delete-info?id=${id(p)}`]) {
        const r = await call('GET', u, { as: MEMBER });
        assert.equal(r.status, 400, `${p}: ${u.split('?')[0]}`);
        assert.doesNotMatch(r.text, /not a video/);
      }
      const film = id('Dune (2021)/Dune.2021.1080p.mp4');
      assert.equal((await call('GET', `/api/stream/lib/${film}`, { as: MEMBER })).status, 200);
      assert.equal((await call('GET', `/api/play-link?kind=lib&id=${film}&variant=tv`, { as: MEMBER })).status, 200);
    });
    await t.test('an address inside the house isn’t part of an error', async () => {
      const r = await call('GET', '/api/downloads', { as: MEMBER });
      assert.equal(r.status, 503);
      assert.doesNotMatch(r.text, /127\.0\.0\.1/);
    });
    await t.test('a name typed into a header counts for nothing on an address the proxy may read differently', async () => {
      // Sent byte for byte: fetch() would tidy the dots away.
      const raw = (target) => new Promise((resolve, reject) => {
        const s = net.connect(server.port, '127.0.0.1', () => s.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\nCF-Ray: test\r\nCF-Connecting-IP: 203.0.113.9\r\nCf-Access-Authenticated-User-Email: ${OWNER_EMAIL}\r\nConnection: close\r\n\r\n`));
        let d = ''; s.on('data', (c) => { d += c; }); s.on('end', () => resolve(Number(/^HTTP\/1\.1 (\d+)/.exec(d)?.[1]))); s.on('error', reject);
      });
      for (const p of ['/c/../api/house', '/c/%2e%2e/api/house', '/c/.%2E/api/house', '/c/x/../../api/house', '/c\\..\\api\\house']) assert.equal(await raw(p), 404, p);
      assert.equal(await raw('/api/house'), 200, 'a path the proxy guards');
    });
  } finally { await server.stop(); }
});
