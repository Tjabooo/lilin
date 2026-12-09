// Watch-along pacts over HTTP (src/pacts-api.js, wired in src/server.js): asking a friend, the yes, how the two
// stand as they watch, "Watch anyway", Discover's row, the "also on this episode" line, and who is kept out.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

test('watch-along pacts: ask, yes, progress, notes, the friends row and the people kept out', { timeout: 40000 }, async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-pacts-api-'));
  // TMDB, as far as pacts need it: one finished show with two seasons (10 + 3), and one still running.
  const show = (id, name, extra) => ({ id, name, first_air_date: '2011-04-17', poster_path: `/p${id}.jpg`, backdrop_path: `/b${id}.jpg`, overview: `About ${name}.`,
    original_language: 'en', genres: [{ id: 18 }], seasons: [{ season_number: 0, episode_count: 2 }, { season_number: 1, episode_count: 10 }, { season_number: 2, episode_count: 3 }], ...extra });
  const mock = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const body = url.pathname === '/tv/1399' ? show(1399, 'Thrones', { status: 'Ended', next_episode_to_air: null, last_episode_to_air: { season_number: 2, episode_number: 3 } })
      : url.pathname === '/tv/60625' ? show(60625, 'Mortys', { status: 'Returning Series', last_episode_to_air: { season_number: 2, episode_number: 1 }, next_episode_to_air: { season_number: 2, episode_number: 2 } })
        : null;
    res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body || { status_message: 'not found' }));
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  const source = await fs.readFile(path.join(app, 'src', 'server.js'), 'utf8');
  await fs.writeFile(path.join(app, 'src', 'server.js'), source.replace('https://api.themoviedb.org/3', `http://127.0.0.1:${mock.address().port}`));
  let port = 0;
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', ADMIN_EMAILS: 'owner@p.test', TMDB_TOKEN: 'test', CONVERT: 'off', SUBSYNC: 'off', TORRENTS: 'off', SVT_PLAY: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off',
    SERVER_IP: '127.0.0.1', PREPARE_NEXT_EPISODES: '0' };
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const exited = new Promise((r) => child.once('exit', r));
  t.after(async () => {
    killTree(child);
    await exited;
    mock.closeAllConnections();
    await new Promise((r) => mock.close(r));
    await fs.rm(app, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  const request = async (route, body, email, status = 200) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { headers: { 'cf-access-authenticated-user-email': email, 'content-type': 'application/json' },
      method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json(); assert.equal(response.status, status, `${route}: ${JSON.stringify(data)}`); return data;
  };
  const A = 'alva@p.test', B = 'bo@p.test', C = 'cy@p.test', M = 'mum@p.test', O = 'owner@p.test';
  await request('/api/me', undefined, O);
  const alva = (await request('/api/me', { name: 'Alva' }, A)).me;
  const bo = (await request('/api/me', { name: 'Bo' }, B)).me;
  const cy = (await request('/api/me', { name: 'Cy' }, C)).me;
  const mum = (await request('/api/me', { name: 'Mamma' }, M)).me;
  const befriend = async (x, xe, y, ye) => { await request('/api/friends/request', { id: y.id }, xe); await request('/api/friends/accept', { id: x.id }, ye); };
  await befriend(alva, A, bo, B);
  await befriend(alva, A, mum, M);
  await request(`/api/admin/users/${mum.id}`, { restricted: true }, O);
  const seen = (email, key, season, episodes) => request('/api/me/seen', { key, season, episodes, seen: true, title: 'Thrones' }, email);
  const until = async (check, what) => { // things that settle a moment after the answer went out
    for (let i = 0; i < 40; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 50)); }
    assert.fail(`never happened: ${what}`);
  };

  // Nothing yet. The switch for its notifications is the person's own.
  assert.deepEqual(await request('/api/pacts', undefined, A), { can: true, pace: 'together', notes: [], pacts: [] });
  assert.equal(alva.settings.pushPact, true);
  assert.equal((await request('/api/me', { pushPact: false }, C)).me.settings.pushPact, false);

  // Who can't: restricted people (both ways), people who aren't friends, and it has to be a show.
  assert.equal((await request('/api/pacts', undefined, M)).can, false);
  await request('/api/pacts', { tmdbId: 1399, friendId: alva.id }, M, 403);
  await request('/api/pacts', { tmdbId: 1399, friendId: mum.id }, A, 403);
  await request('/api/pacts', { tmdbId: 1399, friendId: cy.id }, A, 403);
  await request('/api/pacts', { tmdbId: 'x', friendId: bo.id }, A, 400);
  assert.deepEqual((await request('/api/pacts/home?type=all', undefined, M)).cards, []);
  assert.equal((await request('/api/pacts/sync?show=1399', undefined, M)).sync, null);

  // Alva asks Bo: TMDB names it; nobody's place shows before the yes.
  await seen(A, 'tv:1399', 1, [1, 2, 3, 4, 5]);
  await seen(B, 'tv:1399', 1, [1, 2, 3, 4]);
  const asked = await request('/api/pacts', { tmdbId: 1399, friendId: bo.id, title: 'typed by the page' }, A);
  const id = asked.pact.id;
  assert.equal(asked.pact.title, 'Thrones');
  assert.equal(asked.pact.status, 'pending');
  assert.deepEqual(asked.pacts.map((p) => [p.id, p.asked, p.me, p.them, p.state, p.track]), [[id, true, null, null, null, null]]);
  const bos = await request('/api/pacts', undefined, B);
  assert.deepEqual(bos.pacts.map((p) => [p.status, p.asked, p.partner.name, p.t.title, p.t.year, p.t.poster]),
    [['pending', false, 'Alva', 'Thrones', 2011, 'https://image.tmdb.org/t/p/w342/p1399.jpg']]);
  assert.deepEqual((await request('/api/pacts/home?type=tv', undefined, B)).cards.map((c) => [c.kind, c.person.name, c.t.title]), [['ask', 'Alva', 'Thrones']]);
  assert.deepEqual((await request('/api/pacts/home?type=tv', undefined, A)).cards, [], 'your own unanswered ask is not a card');
  assert.deepEqual((await request('/api/pacts/home?type=anime', undefined, B)).cards, [], 'not an anime: not on that tab');
  // only the one who was asked can say yes; a stranger can do nothing with it
  await request(`/api/pacts/${id}/accept`, {}, A, 404);
  await request(`/api/pacts/${id}/accept`, {}, C, 404);
  await request(`/api/pacts/${id}/end`, {}, C, 404);
  await request(`/api/pacts/${id}/ahead`, { season: 1, episode: 6 }, A, 404);

  // Bo says yes: both see the same pact from their own side, with the track from TMDB's seasons.
  const yes = await request(`/api/pacts/${id}/accept`, {}, B);
  assert.deepEqual(yes.pacts.map((p) => [p.status, p.state, p.me, p.them, p.next, p.theirNext, p.track]),
    [['active', 'behind', { season: 1, episode: 4 }, { season: 1, episode: 5 }, { season: 1, episode: 5 }, { season: 1, episode: 6 }, { total: 13, me: 4, them: 5 }]]);
  const alvas = (await request('/api/pacts', undefined, A)).pacts[0];
  assert.deepEqual([alvas.state, alvas.me, alvas.them, alvas.track, alvas.ack], ['ahead', { season: 1, episode: 5 }, { season: 1, episode: 4 }, { total: 13, me: 5, them: 4 }, null]);
  assert.deepEqual((await request('/api/pacts/home?type=all', undefined, B)).cards.map((c) => [c.kind, c.state, c.next]), [['pact', 'behind', { season: 1, episode: 5 }]]);
  assert.deepEqual((await request('/api/pacts/home?type=all', undefined, A)).cards.map((c) => [c.kind, c.state]), [['pact', 'ahead']]);

  // "Watch anyway" on S01 E06: a quiet note for Bo, and Alva isn't asked about it again.
  await request(`/api/pacts/${id}/ahead`, { season: 0, episode: 6 }, A, 400);
  const went = await request(`/api/pacts/${id}/ahead`, { season: 1, episode: 6 }, A);
  assert.deepEqual(went.pacts[0].ack, { season: 1, episode: 6 });
  assert.deepEqual(went.notes, []);
  const note = (await request('/api/pacts', undefined, B)).notes;
  assert.deepEqual(note.map((n) => [n.kind, n.from.name, n.season, n.episode, n.title, n.pactId]), [['ahead', 'Alva', 1, 6, 'Thrones', id]]);
  await request('/api/pacts/seen', { ids: [note[0].id] }, A); // not hers to put away
  assert.equal((await request('/api/pacts', undefined, B)).notes.length, 1);
  assert.deepEqual((await request('/api/pacts/seen', { ids: [note[0].id] }, B)).notes, []);

  // Bo finishes S01 E05 in the player: level, the same next episode for both.
  await request('/api/me/progress', { ref: 'm:tv/thrones/s01e05', time: null, duration: 3300, watched: 20, why: 'end', about: { titleKey: 'tv:1399', title: 'Thrones', season: 1, episode: 5 } }, B);
  const level = (await request('/api/pacts', undefined, B)).pacts[0];
  assert.deepEqual([level.state, level.next, level.theirNext, level.track], ['level', { season: 1, episode: 6 }, { season: 1, episode: 6 }, { total: 13, me: 5, them: 5 }]);

  // A room that isn't there, and a room invite from someone who isn't in it.
  await request('/api/pacts/room', { token: 'nope', clientId: 'c'.repeat(20), friendId: bo.id, key: 'tv:1399' }, A, 400);
  await request('/api/pacts/room', { token: 'r'.repeat(24), clientId: 'c'.repeat(20), friendId: bo.id, key: 'tv:1399' }, A, 410);

  // Friends who share what they watch: Cy is on the same episode as Alva, with no pact.
  await befriend(alva, A, cy, C);
  await seen(C, 'tv:1399', 1, [1, 2, 3, 4, 5]);
  const sync = (await request('/api/pacts/sync?show=1399', undefined, A)).sync;
  assert.deepEqual([sync.person.name, sync.season, sync.episode, sync.key], ['Cy', 1, 6, 'tv:1399']);
  assert.equal((await request('/api/pacts/sync?show=1399', undefined, B)).sync, null, 'Bo and Cy aren’t friends');
  assert.equal((await request('/api/pacts/sync?show=60625', undefined, A)).sync, null);
  // … and Discover's row: the pact first, then the friend part-way through a show you've started too
  await seen(A, 'tv:60625', 1, [1, 2]);
  await seen(C, 'tv:60625', 1, [1, 2, 3, 4]);
  const row = (await request('/api/pacts/home?type=all', undefined, A)).cards;
  assert.deepEqual(row.map((c) => [c.kind, c.person.name, c.t.title]), [['pact', 'Bo', 'Thrones'], ['friend', 'Cy', 'Mortys']]);
  assert.deepEqual([row[1].next, row[1].theirNext], [{ season: 1, episode: 3 }, { season: 1, episode: 5 }]);
  // Cy keeps one show off their profile, then makes their page private: neither is ever shown to Alva
  await request('/api/profiles/me/hidden', { key: 'tv:60625', hidden: true }, C);
  assert.deepEqual((await request('/api/pacts/home?type=all', undefined, A)).cards.map((c) => c.kind), ['pact']);
  await request('/api/profiles/me/hidden', { key: 'tv:60625', hidden: false }, C);
  assert.equal((await request('/api/pacts/home?type=all', undefined, A)).cards.length, 2);
  await request('/api/profiles/me', { visibility: 'private' }, C);
  assert.deepEqual((await request('/api/pacts/home?type=all', undefined, A)).cards.map((c) => c.kind), ['pact']);
  assert.equal((await request('/api/pacts/sync?show=1399', undefined, A)).sync, null);
  // the owner of the server sees no more than anyone: not a friend, no row
  assert.deepEqual((await request('/api/pacts/home?type=all', undefined, O)).cards, []);

  // Both watch the last episode: the pact ends by itself and each gets a note.
  await seen(A, 'tv:1399', 2, [1, 2, 3]);
  assert.equal((await request('/api/pacts', undefined, A)).pacts.length, 1, 'Bo has some to go');
  await seen(B, 'tv:1399', 2, [1, 2, 3]);
  await until(async () => (await request('/api/pacts', undefined, A)).pacts.length === 0, 'the pact ending by itself');
  assert.deepEqual((await request('/api/pacts', undefined, A)).notes.map((n) => [n.kind, n.from.name, n.title]), [['done', 'Bo', 'Thrones']]);
  assert.deepEqual((await request('/api/pacts', undefined, B)).notes.map((n) => [n.kind, n.from.name]), [['done', 'Alva']]);

  // A show still running stays a pact when both are caught up; ending it tells the other; unfriending ends the rest.
  const again = await request('/api/pacts', { tmdbId: 60625, friendId: alva.id }, B);
  await request(`/api/pacts/${again.pact.id}/accept`, {}, A);
  await seen(A, 'tv:60625', 2, [1]);
  await seen(B, 'tv:60625', 2, [1]);
  await new Promise((r) => setTimeout(r, 300));
  const caught = (await request('/api/pacts', undefined, A)).pacts;
  assert.deepEqual(caught.map((p) => [p.t.title, p.state, p.next]), [['Mortys', 'done', null]]);
  assert.equal((await request('/api/pacts/home?type=all', undefined, A)).cards.some((c) => c.kind === 'pact'), false, 'nothing to do: no card');
  const ended = await request(`/api/pacts/${again.pact.id}/end`, {}, A);
  assert.deepEqual(ended.pacts, []);
  assert.deepEqual((await request('/api/pacts', undefined, B)).notes.map((n) => n.kind).sort(), ['done', 'ended']);
  const third = await request('/api/pacts', { tmdbId: 1399, friendId: bo.id }, A);
  assert.equal(third.pact.status, 'pending');
  await request('/api/friends/remove', { id: bo.id }, A);
  assert.deepEqual((await request('/api/pacts', undefined, A)).pacts, []);
  assert.deepEqual((await request('/api/pacts', undefined, B)).pacts, []);
  await request(`/api/pacts/${third.pact.id}/accept`, {}, B, 404);
});
