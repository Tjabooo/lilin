import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

// Something off? through the API (src/exit-why.js): the page asks first (once a day, once per title), one tap answers
// with the player's facts, owners read Early exits and mark a title fixed; an answer lands in Activity.
test('Something off?: ask, answer, Early exits and Activity', { timeout: 30000 }, async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-exitwhy-api-'));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  let port = 0;
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', ADMIN_EMAILS: 'owner@xw.test', CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off', SERVER_IP: '127.0.0.1' };
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((r) => child.once('exit', r));
  await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  const request = async (route, body, email = 'a@xw.test', status = 200) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { headers: { 'cf-access-authenticated-user-email': email, 'content-type': 'application/json',
      'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' },
      method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json(); assert.equal(response.status, status, JSON.stringify(data)); return data;
  };
  try {
    for (const who of ['owner@xw.test', 'a@xw.test', 'b@xw.test']) await request('/api/me', undefined, who);
    const film = { kind: 'lib', id: 'gone1', about: { titleKey: 'movie:603', title: 'The Matrix', season: null, episode: null } };

    const asked = await request('/api/exitwhy/ask', film);
    assert.equal(asked.ask, true);
    assert.match(asked.id, /^[a-f0-9]{10}$/);
    // once a day per person; another person is asked as usual
    assert.deepEqual(await request('/api/exitwhy/ask', { ...film, about: { ...film.about, titleKey: 'movie:604' } }), { ask: false, why: 'today' });
    const bAsk = await request('/api/exitwhy/ask', film, 'b@xw.test');
    assert.equal(bAsk.ask, true);

    // answers: only your own, only known reasons
    await request('/api/exitwhy/answer', { id: asked.id, reason: 'stutter' }, 'b@xw.test', 404);
    await request('/api/exitwhy/answer', { id: asked.id, reason: 'bogus' }, 'a@xw.test', 400);
    const diag = { pos: 41.2, dur: 8160, played: 38, stalls: 3, stallMs: 14000, src: 'stream', quality: '1080', h: 1080, sub: 'en', subName: 'English', subSync: 'synced',
      audio: 'English', audioN: 2, net: '4g', mbps: 6.5, screen: '430x932@3', touch: true, junk: 'x' };
    assert.deepEqual(await request('/api/exitwhy/answer', { id: asked.id, reason: 'stutter', diag, kind: 'lib', mediaId: 'gone1' }), { ok: true, reason: 'stutter' });
    await request('/api/exitwhy/answer', { id: bAsk.id, reason: 'wrong', diag: { pos: 12 } }, 'b@xw.test');

    // owners only
    await request('/api/exitwhy', undefined, 'a@xw.test', 403);
    await request('/api/exitwhy/handled', { key: 'movie:603' }, 'a@xw.test', 403);
    const report = await request('/api/exitwhy', undefined, 'owner@xw.test');
    assert.equal(report.asked, 2);
    assert.equal(report.answered, 2);
    assert.equal(report.fresh, 2);
    assert.equal(report.byReason.stutter, 1);
    assert.equal(report.byReason.wrong, 1);
    assert.equal(report.titles.length, 1);
    assert.equal(report.titles[0].title, 'The Matrix');
    assert.equal(report.titles[0].count, 2);
    const mine = report.recent.find((r) => r.reason === 'stutter');
    assert.equal(mine.device, 'iPhone · Safari');
    assert.equal(mine.diag.stalls, 3);
    assert.equal(mine.diag.subName, 'English');
    assert.equal('junk' in mine.diag, false);

    // Activity: one line per first answer
    const act = await request('/api/activity?limit=50', undefined, 'owner@xw.test');
    const lines = (act.events || act.entries || []).filter((e) => e.action === 'exitwhy');
    assert.equal(lines.length, 2, JSON.stringify(Object.keys(act)));
    assert.deepEqual(lines.map((e) => e.meta?.reason).sort(), ['stutter', 'wrong']);

    // fixed: the title leaves the list
    assert.equal((await request('/api/exitwhy/handled', { key: 'movie:603' }, 'owner@xw.test')).changed, 2);
    const after = await request('/api/exitwhy', undefined, 'owner@xw.test');
    assert.equal(after.titles.length, 0);
    assert.equal(after.fresh, 0);
    // never twice about the same title, even after a day (checked through the stored record's age being fresh here)
    assert.equal((await request('/api/exitwhy/ask', film, 'b@xw.test')).ask, false);
  } finally {
    killTree(child);
    await exited;
    await fs.rm(app, { recursive: true, force: true }).catch(() => {});
  }
});
