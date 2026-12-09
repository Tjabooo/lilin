// pulse: the beacon and the page over HTTP: everyone's player may report, only owners and people who may see
// Activity read it, and a drive's forecast rides on what owners already get (House, Storage).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

test('pulse over HTTP: anyone’s player reports, owners and Activity readers see it', { timeout: 30000 }, async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-pulse-api-'));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  const media = path.join(app, 'media');
  await fs.mkdir(media);
  let port = 0;
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', ADMIN_EMAILS: 'owner@pulse.test', MEDIA_DIR: media, CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off', LOAD_SAMPLER: 'off', SERVER_IP: '127.0.0.1' };
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((r) => child.once('exit', r));
  await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  const base = () => `http://127.0.0.1:${port}`;
  const request = async (route, body, email = 'owner@pulse.test', status = 200, headers = {}) => {
    const response = await fetch(`${base()}${route}`, { headers: { 'cf-access-authenticated-user-email': email, 'content-type': 'application/json', ...headers },
      method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const data = await response.json(); assert.equal(response.status, status, JSON.stringify(data)); return data;
  };
  const ipad = 'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
  const sitting = { sid: 'apitestapi01', seq: 1, age: 90000, kind: 'part', id: 'p1', about: { title: 'A Film (2024)', titleKey: 'movie:603' }, start: 20000,
    stalls: 4, stallMs: 38000, longest: 15000, src: 'partial', h: 1080, played: 600 };
  try {
    const member = (await request('/api/me', undefined, 'member@pulse.test')).me;
    // the way navigator.sendBeacon sends it: a text/plain body, the page's own Origin
    assert.deepEqual(await request('/api/pulse/beacon', JSON.stringify({ sessions: [sitting] }), 'member@pulse.test', 200,
      { 'content-type': 'text/plain;charset=UTF-8', origin: base(), 'user-agent': ipad }), { ok: true });
    // another website can't make someone's browser report
    await request('/api/pulse/beacon', { sessions: [{ ...sitting, sid: 'fromelsewhere' }] }, 'member@pulse.test', 403, { origin: 'https://elsewhere.example' });
    // junk is swallowed, not an error the player would have to handle
    assert.deepEqual(await request('/api/pulse/beacon', { sessions: [{ nope: true }, null] }, 'member@pulse.test'), { ok: true });
    await request('/api/pulse/beacon', '{not json', 'member@pulse.test', 400);

    // reading it: owners, and members the owner lets see Activity
    await request('/api/pulse', undefined, 'member@pulse.test', 403);
    const page = await request('/api/pulse');
    assert.deepEqual([page.day.sessions, page.day.rough, page.day.score], [1, 1, 0]);
    assert.equal(page.sessions.length, 1);
    const s = page.sessions[0];
    assert.deepEqual([s.title, s.key, s.user, s.uid, s.device, s.browser, s.source, s.health, s.away], ['A Film (2024)', 'movie:603', 'member@pulse.test', member.id, 'ipad', 'Safari', 'partial', 'rough', false]);
    assert.deepEqual(s.problems, [{ kind: 'stalls', rough: true, n: 4, ms: 38000 }]);
    assert.deepEqual(page.day.devices.map((d) => [d.key, d.rough]), [['ipad', 1]]);
    await request(`/api/admin/users/${member.id}`, { canSeeActivity: true });
    assert.equal((await request('/api/pulse', undefined, 'member@pulse.test')).sessions.length, 1);
    await request(`/api/admin/users/${member.id}`, { canSeeActivity: false });
    await request('/api/pulse', undefined, 'member@pulse.test', 403);

    // the drives' forecast: on House and Storage, which stay the owner's
    const house = await request('/api/house');
    const drive = house.server.disks.find((d) => d.label === 'Media');
    assert.deepEqual(drive.forecast, { state: 'learning' }, 'a fresh server has no readings yet');
    const storage = await request('/api/admin/storage');
    assert.equal(storage.disk.label, 'Media'); assert.ok(storage.disk.size > 0); assert.deepEqual(storage.disk.forecast, { state: 'learning' });
    await request('/api/house', undefined, 'member@pulse.test', 403);
    await request('/api/admin/storage', undefined, 'member@pulse.test', 403);
  } finally {
    killTree(child);
    await exited;
    await fs.rm(app, { recursive: true, force: true }).catch(() => {});
  }
});
