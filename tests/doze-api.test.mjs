import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

// "You dozed off" through the API (src/doze.js): progress saves build the chain, the 90 % rule and the auto flag
// keep working as before, /api/me/doze answers an offer for the signed-in person only.
test('autoplay chains, the offer, Go back and I watched them over the API', { timeout: 30000 }, async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-doze-api-'));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  let port = 0;
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', ADMIN_EMAILS: 'owner@d.test', CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off', SERVER_IP: '127.0.0.1' };
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((r) => child.once('exit', r));
  await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  const request = async (route, body, email = 'anna@d.test', status = 200, method = body === undefined ? 'GET' : 'POST') => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { headers: { 'cf-access-authenticated-user-email': email, 'content-type': 'application/json' },
      method, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json(); assert.equal(response.status, status, JSON.stringify(data)); return data;
  };
  const KEY = 'tv:1399', LEN = 2700;
  const ref = (n) => `m:show/e${n}`;
  const save = (n, body, email) => request('/api/me/progress', { ref: ref(n), duration: LEN, watched: 15, about: { titleKey: KEY, title: 'Show', season: 1, episode: n }, ...body }, email);
  const progress = (email) => request('/api/me/progress', undefined, email);
  // An evening: E5 with the last input at 23:40, played to its end, then E6 and E7 by themselves and part of E8.
  const evening = async (email) => {
    await save(5, { time: 1500, touch: { pos: 1420, ago: 80 } }, email);
    await save(5, { time: null, why: 'next', touch: { pos: 1420, ago: 1280 } }, email);
    await save(6, { time: 600, auto: true }, email);
    await save(6, { time: null, why: 'next', auto: true }, email);
    await save(7, { time: 600, auto: true }, email);
    await save(7, { time: LEN * 0.95, auto: true }, email);               // a TV app's save at 95 %: autoplay, so not finished
    await save(8, { time: 1200, auto: true, rest: 'asked', watched: 0 }, email);
  };
  try {
    assert.equal((await request('/api/me')).me.settings.stillWatching, 3, 'asks after 3 episodes unless changed');
    assert.equal((await request('/api/me', { stillWatching: 2 })).me.settings.stillWatching, 2);
    assert.equal((await request('/api/me', { stillWatching: 9 })).me.settings.stillWatching, 2);
    assert.deepEqual((await progress()).doze, { offers: {}, undone: [] });

    // The rules that were there before: 90 % in is finished, unless autoplay started it and nobody touched anything.
    await save(4, { time: LEN * 0.93, touch: { pos: 2000, ago: 500 } });
    let p = await progress();
    assert.deepEqual(p.seen[KEY], ['1:4'], 'stopped at 93 %: finished');
    assert.equal(p.progress[ref(4)], undefined);

    await evening();
    p = await progress();
    assert.deepEqual(p.seen[KEY].sort(), ['1:4', '1:5'], 'the episode a person started is finished, the autoplayed ones are not');
    assert.equal(p.finished[KEY].episode, 5);
    assert.equal(p.progress[ref(6)], undefined);
    assert.ok(Math.abs(p.progress[ref(7)].time - LEN * 0.95) < 1, 'autoplay at 95 % keeps its place instead of finishing');
    assert.equal(p.progress[ref(8)].time, 1200);
    const offer = p.doze.offers[KEY];
    assert.deepEqual({ ...offer, at: 0 }, { season: 1, episode: 5, time: 1420, episodes: [[1, 6], [1, 7], [1, 8]], by: 'asked', at: 0 });
    assert.deepEqual(await request('/api/me/doze'), p.doze);

    // Only your own offers, and only real answers.
    assert.deepEqual((await progress('ben@d.test')).doze.offers, {});
    assert.equal((await request('/api/me/doze', { key: KEY, answer: 'back' }, 'ben@d.test')).answered, null);
    await request('/api/me/doze', { key: KEY, answer: 'sideways' }, 'anna@d.test', 400);
    await request('/api/me/doze', { key: 'movie:5', answer: 'back' }, 'anna@d.test', 400);
    await request('/api/me/doze', { key: KEY, answer: 'back' }, 'anna@d.test', 405, 'PUT');
    assert.ok((await progress()).doze.offers[KEY], 'still there');

    // Go back.
    const back = await request('/api/me/doze', { key: KEY, answer: 'back' });
    assert.equal(back.answered, 'back');
    assert.deepEqual(back.resume, { season: 1, episode: 5, time: 1405, ref: ref(5) });
    assert.deepEqual(Object.keys(back.progress), [ref(5)]);
    assert.equal(back.progress[ref(5)].time, 1405);
    assert.deepEqual(back.seen[KEY], ['1:4'], 'E5 is not watched to the end after all');
    assert.equal(back.finished[KEY].episode, 4);
    assert.deepEqual(back.doze.offers, {});
    assert.deepEqual(back.doze.undone.sort(), [ref(6), ref(7), ref(8)]);
    assert.equal((await request('/api/me/doze', { key: KEY, answer: 'back' })).answered, null, 'nothing left to answer');
    const feed = await request('/api/activity', undefined, 'owner@d.test');
    const rewind = feed.events.find((e) => e.action === 'rewind');
    assert.equal(rewind.detail, 'Show S01 E05');
    assert.deepEqual(rewind.meta, { time: 1405, episodes: 3 });

    // I watched them (someone else's evening).
    await evening('cleo@d.test');
    const keep = await request('/api/me/doze', { key: KEY, answer: 'keep' }, 'cleo@d.test');
    assert.equal(keep.answered, 'keep');
    assert.deepEqual(keep.seen[KEY].sort(), ['1:5', '1:6', '1:7']);
    assert.equal(keep.finished[KEY].episode, 7);
    assert.equal(keep.progress[ref(8)].time, 1200, 'the one that was still playing keeps its place');
    assert.deepEqual(keep.doze, { offers: {}, undone: [] });

    // Ticking the chained episodes by hand answers it; a Watch Together room makes no chain at all.
    await evening('dan@d.test');
    assert.ok((await progress('dan@d.test')).doze.offers[KEY]);
    await request('/api/me/seen', { key: KEY, season: 1, episodes: [6, 7], seen: true, title: 'Show' }, 'dan@d.test');
    assert.deepEqual((await progress('dan@d.test')).doze.offers, {});
    const room = 'r'.repeat(24);
    await save(5, { time: null, touch: { pos: 1420, ago: 1280 }, room }, 'eve@d.test');
    await save(6, { time: null, auto: true, room }, 'eve@d.test');
    await save(7, { time: 1200, auto: true, rest: 'asked', room }, 'eve@d.test');
    assert.deepEqual((await progress('eve@d.test')).doze.offers, {});
  } finally {
    await killTree(child); await exited;
    await fs.rm(app, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
