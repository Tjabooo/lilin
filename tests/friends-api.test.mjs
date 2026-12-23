import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

// Friends (friends.js): search by name, requests need a yes, removing works both ways, and
// restricted people can neither be found nor have friends.
test('Friends API', { timeout: 20000 }, async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-friends-'));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  let port = 0;
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', TZ: 'Europe/Stockholm', ADMIN_EMAILS: 'owner@f.test', CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off', SERVER_IP: '127.0.0.1' };
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((r) => child.once('exit', r));
  await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  const request = async (route, body, email = 'owner@f.test', status = 200) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { headers: { 'cf-access-authenticated-user-email': email, 'content-type': 'application/json' },
      method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json(); assert.equal(response.status, status, JSON.stringify(data)); return data;
  };
  try {
    await request('/api/me');
    const alva = (await request('/api/me', { name: 'Alva' }, 'alva@f.test')).me;
    const bo = (await request('/api/me', { name: 'Bo' }, 'bo@f.test')).me;
    const mum = (await request('/api/me', { name: 'Mamma' }, 'mum@f.test')).me;
    await request(`/api/admin/users/${mum.id}`, { restricted: true });

    // Search: by part of the name, never yourself, never restricted people, needs two letters.
    assert.deepEqual((await request('/api/friends/search?q=b', undefined, 'alva@f.test')).people, []);
    assert.deepEqual((await request('/api/friends/search?q=bo', undefined, 'alva@f.test')).people.map((p) => [p.name, p.state]), [['Bo', null]]);
    assert.deepEqual((await request('/api/friends/search?q=mam', undefined, 'alva@f.test')).people, []);
    assert.deepEqual((await request('/api/friends/search?q=alv', undefined, 'alva@f.test')).people, []);

    // A request waits for a yes.
    const sent = await request('/api/friends/request', { id: bo.id }, 'alva@f.test');
    assert.equal(sent.state, 'sent');
    assert.deepEqual(sent.outgoing.map((p) => p.name), ['Bo']);
    assert.deepEqual(sent.friends, []);
    assert.equal((await request('/api/friends/request', { id: bo.id }, 'alva@f.test')).state, 'sent', 'asking twice changes nothing');
    const bosView = await request('/api/friends', undefined, 'bo@f.test');
    assert.deepEqual(bosView.incoming.map((p) => p.name), ['Alva']);
    assert.equal((await request('/api/friends/search?q=alva', undefined, 'bo@f.test')).people[0].state, 'received');
    await request('/api/friends/accept', { id: alva.id }, 'alva@f.test', 404); // you can't accept your own
    const accepted = await request('/api/friends/accept', { id: alva.id }, 'bo@f.test');
    assert.equal(accepted.state, 'friend');
    assert.deepEqual(accepted.friends.map((p) => p.name), ['Alva']);
    assert.deepEqual((await request('/api/friends', undefined, 'alva@f.test')).friends.map((p) => p.name), ['Bo']);

    // Restricted people can't ask, be asked or see friends.
    await request('/api/friends/request', { id: mum.id }, 'alva@f.test', 404);
    await request('/api/friends/request', { id: alva.id }, 'mum@f.test', 403);
    assert.deepEqual((await request('/api/friends/search?q=alva', undefined, 'mum@f.test')).people, []);
    assert.equal((await request('/api/friends', undefined, 'mum@f.test')).restricted, true);

    // Restricting a friend hides the friendship (kept for if it's lifted); a request to someone who asked you accepts it.
    await request(`/api/admin/users/${bo.id}`, { restricted: true });
    assert.deepEqual((await request('/api/friends', undefined, 'alva@f.test')).friends, []);
    await request(`/api/admin/users/${bo.id}`, { restricted: false });
    assert.deepEqual((await request('/api/friends', undefined, 'alva@f.test')).friends.map((p) => p.name), ['Bo']);
    await request('/api/friends/remove', { id: alva.id }, 'bo@f.test');
    assert.deepEqual((await request('/api/friends', undefined, 'alva@f.test')).friends, []);
    await request('/api/friends/remove', { id: alva.id }, 'bo@f.test', 404);
    await request('/api/friends/request', { id: alva.id }, 'bo@f.test');
    assert.equal((await request('/api/friends/request', { id: bo.id }, 'alva@f.test')).state, 'friend');

    await t.test('a late-night review keeps its date when the friend watches more episodes', async () => {
      const key = 'tv:9001';
      const title = 'Review Date Fixture';
      const text = 'Review written before the next episodes.';
      // The late-night review and the new episodes share the server's diary day, but the
      // browser must receive the original instant to put the review under the reader's day.
      const midnightUtc = new Date().setUTCHours(0, 0, 0, 0) - 2 * 86400e3;
      const reviewedAt = midnightUtc - 36 * 60e3;
      const firstWatch = midnightUtc - 9 * 3600e3;
      const nextWatch = midnightUtc + 16 * 3600e3;
      await request('/api/reviews', { key, title, text, stars: 4.5 }, 'bo@f.test');
      const db = new DatabaseSync(path.join(app, '.lilin.db'));
      try {
        db.prepare('UPDATE reviews SET created_at = ?, updated_at = ?, text_at = ? WHERE user_id = ? AND title_key = ?')
          .run(reviewedAt, reviewedAt, reviewedAt, bo.id, key);
        const putWatch = db.prepare(`INSERT INTO watch_log
          (user_id, day, ref, title_key, title, season, episode, seconds, finished, first_at, last_at, finished_at)
          VALUES (?, ?, ?, ?, ?, 1, ?, 1200, 1, ?, ?, ?)`);
        const watch = (ep, at) => putWatch.run(bo.id, new Date(at).toISOString().slice(0, 10), `x:date:${ep}`, key, title, ep, at - 1200e3, at, at);
        const feed = (suffix = '') => request(`/api/feed${suffix}`, undefined, 'alva@f.test');
        const reviewPost = { id: `r|${key}`, kind: 'review', at: reviewedAt, text };
        const reviewSummary = ({ id, kind, at, review }) => ({ id, kind, at, text: review?.text });
        const [before] = (await feed('/items?filter=review')).items;
        assert.deepEqual(reviewSummary(before), reviewPost);

        watch(5, firstWatch);
        watch(8, nextWatch - 2000);
        watch(9, nextWatch);
        const { items } = await feed();
        assert.deepEqual(items.map((it) => [it.kind, it.at]), [
          ['watch', nextWatch], ['review', reviewedAt], ['watch', firstWatch],
        ]);
        assert.deepEqual(items[0].episodes, [[1, 8], [1, 9]]);
        assert.equal(items[0].review, undefined);
        assert.deepEqual(reviewSummary(items[1]), reviewPost);
        assert.deepEqual((await feed('/items?filter=review')).items.map(reviewSummary), [reviewPost]);
        assert.deepEqual((await feed('/items?filter=watch')).items.map((it) => [it.kind, it.at, Boolean(it.review)]), [
          ['watch', nextWatch, false], ['watch', firstWatch, false],
        ]);
      } finally { db.close(); }
    });
  } finally {
    killTree(child);
    await exited;
    await fs.rm(app, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // Windows keeps the dead server's files locked briefly
  }
});

test('areFriends and friendIds', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-friends-unit-'));
  const accounts = await import('../src/accounts.js');
  const friends = await import('../src/friends.js');
  accounts.initAccounts({ dataDir: dir, adminEmails: ['own@u.test'], mediaDir: dir });
  friends.initFriends();
  const user = (email, name) => { const req = { headers: { 'cf-access-authenticated-user-email': email }, auth: { via: 'proxy', email } }; return accounts.updateMe(accounts.userFor(req), { name }); };
  const a = user('a@u.test', 'A'), b = user('b@u.test', 'B'), c = user('c@u.test', 'C');
  // Search works without profiles too, and finds people by @username once they have one.
  const found = (q) => friends.search(a, q).map((p) => [p.name, p.handle]);
  assert.deepEqual(found('bo_b'), []);
  const profiles = await import('../src/profiles.js');
  profiles.initProfiles();
  accounts.updateMe(b, { name: 'Robert' });
  await profiles.save(b, { handle: 'bo_b' });
  assert.deepEqual(found('@bo_b'), [['Robert', 'bo_b']]);
  assert.deepEqual(found('bo_'), [['Robert', 'bo_b']]);
  assert.deepEqual(found('rob'), [['Robert', 'bo_b']]);
  assert.deepEqual(found('@b'), [], 'one letter is too short, @ or not');
  friends.request(a, b.id);
  assert.equal(friends.areFriends(a.id, b.id), false);
  friends.accept(b, a.id);
  assert.equal(friends.areFriends(a.id, b.id), true);
  assert.equal(friends.areFriends(b.id, a.id), true);
  assert.deepEqual(friends.friendIds(a.id), [b.id]);
  assert.deepEqual(friends.friendIds(c.id), []);
  accounts.updateUser(b.id, { restricted: true });
  assert.equal(friends.areFriends(a.id, b.id), false);
  assert.deepEqual(friends.friendIds(a.id), []);
  assert.deepEqual(friends.friendIds(b.id), []);
  // the accounts database stays open, so Windows may refuse to delete it: leave the temp dir then
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
});
