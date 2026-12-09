import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';
import { statTiles, ledeText, kickerText, matchText, cardColours, timeText, starsText } from '../public/finish-card.js';

// The card's words and colours (public/finish-card.js), in English outside a browser.
test('the card’s numbers, lines and colours', () => {
  const c = { ended: true, season: 2, stats: { seconds: 31 * 3600 + 20 * 60, days: 24, episodes: 62, seasons: 5, span: { first: '2026-11-03', last: '2026-12-09', days: 37 }, binge: { day: '2026-12-03', episodes: 5, seconds: 14000 } } };
  const tiles = statTiles(c);
  assert.deepEqual(tiles.map((t) => t.value), ['31 h 20 min', '62', '5', '37']);
  assert.equal(tiles[0].label, 'Across 24 days');
  assert.equal(tiles[1].label, 'Episodes in 5 seasons');
  assert.match(tiles[2].label, /^Most in a day: /);
  assert.equal(tiles[3].label, 'Days from start to finish');
  // One sitting, nothing really played (ticked off): no time tile, no biggest day.
  const quick = statTiles({ stats: { seconds: 0, days: 0, episodes: 1, seasons: 1, span: { first: '2026-12-09', last: '2026-12-09', days: 1 }, binge: null } });
  assert.deepEqual(quick.map((t) => [t.value, t.label]), [['1', 'Episode'], ['1', 'Day from start to finish']]);
  assert.equal(statTiles({ stats: { seconds: 2700, days: 1, episodes: 1, seasons: 1, span: null, binge: null } })[0].label, 'In one day');
  assert.equal(timeText(45 * 60), '45 min');
  assert.equal(starsText(4.5), '★★★★½');
  assert.equal(starsText(null), '');
  assert.equal(kickerText(c), 'Finished');
  assert.equal(kickerText({ ended: false, season: 3 }), 'Season 3 finished');
  assert.match(ledeText(c), /^You started on .+ and finished on .+\.$/);
  assert.match(ledeText({ ...c, ended: false }), /^You started on .+ and finished season 2 on .+\.$/);
  assert.match(ledeText({ ...c, person: { name: 'Ebi' } }), /^Ebi finished it on .+\.$/);
  assert.match(ledeText({ ...c, ended: false, person: { name: 'Ebi' } }), /^Ebi finished season 2 on .+\.$/);
  assert.equal(ledeText({ ended: true, stats: { span: null } }), 'You finished it.');
  assert.equal(matchText({ kind: 'same', name: 'Ebi', stars: 4.5 }), 'You and Ebi both gave it ★★★★½.');
  assert.equal(matchText({ kind: 'close', name: 'Ebi', stars: 4 }), 'You and Ebi rated it within half a star.');
  assert.equal(matchText({ kind: 'split', name: 'Ebi', stars: 1 }), 'You and Ebi see this one differently.');
  assert.equal(matchText(null), null);
  // Colours: the picture's hue, bright on the dark card and deep on the light one; a grey picture keeps the theme.
  const col = cardColours([200, 60, 40]);
  assert.match(col.litDark, /^hsl\(\d+ \d+% 72%\)$/);
  assert.match(col.litLight, /^hsl\(\d+ \d+% 34%\)$/);
  assert.ok(col.h < 20 || col.h > 340, 'red stays red');
  assert.equal(cardColours([120, 122, 119]), null);
  assert.equal(cardColours(null), null);
});

// The server end to end with a pretend TMDB: a show is finished, its card and stamp, and who may see the shelf.
test('finish cards over HTTP: the card, seen, the shelf and its privacy', { timeout: 30000 }, async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-wrap-api-'));
  const show = (id, name) => ({ id, name, status: 'Ended', first_air_date: '2020-01-01', poster_path: '/poster.jpg', backdrop_path: '/backdrop.jpg',
    seasons: [{ season_number: 1, episode_count: 4, air_date: '2020-01-01' }], last_episode_to_air: { season_number: 1, episode_number: 4, air_date: '2020-02-01' }, next_episode_to_air: null,
    images: { logos: [{ file_path: '/logo.png', iso_639_1: 'en', aspect_ratio: 2 }], backdrops: [] },
    recommendations: { results: [{ id: 77, name: 'Next Thing', media_type: 'tv', poster_path: '/n.jpg', first_air_date: '2021-01-01' }] } });
  const mock = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let body = { page: 1, total_pages: 1, results: [] }, m;
    if ((m = url.pathname.match(/^\/tv\/(\d+)$/))) body = show(Number(m[1]), m[1] === '9' ? 'Signal' : 'Other');
    else if (/^\/tv\/\d+\/season\/1$/.test(url.pathname)) body = { episodes: [1, 2, 3, 4].map((n) => ({ episode_number: n, name: `Part ${n}`, air_date: '2020-01-10', vote_count: 50, vote_average: n === 3 ? 9.5 : 8, still_path: `/still${n}.jpg` })) };
    else if (/external_ids$/.test(url.pathname)) body = {};
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  const source = await fs.readFile(path.join(app, 'src', 'server.js'), 'utf8');
  await fs.writeFile(path.join(app, 'src', 'server.js'), source.replace('https://api.themoviedb.org/3', `http://127.0.0.1:${mock.address().port}`));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', ADMIN_EMAILS: 'owner@w.test', TMDB_TOKEN: 'test', CONVERT: 'off', SUBSYNC: 'off', TORRENTS: 'off', SVT_PLAY: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off',
    IMDB_RATINGS: 'off', SERVER_IP: '127.0.0.1', PREPARE_NEXT_EPISODES: '0',
  }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let logs = '', port = 0;
  child.stdout.on('data', (c) => { logs += c; });
  child.stderr.on('data', (c) => { logs += c; });
  t.after(async () => {
    killTree(child);
    await new Promise((r) => (child.exitCode !== null ? r() : child.once('exit', r)));
    mock.closeAllConnections();
    await new Promise((r) => mock.close(r));
    await fs.rm(app, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(`Startup timeout: ${logs}`)), 60000);
    child.stdout.on('data', (c) => { const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(String(c)); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.once('error', reject);
    child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  const request = async (route, body, email = 'owner@w.test', status = 200) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { headers: { 'cf-access-authenticated-user-email': email, 'content-type': 'application/json' },
      method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json(); assert.equal(response.status, status, `${route}: ${JSON.stringify(data)}`); return data;
  };
  const KEY = 'tv:9';
  const owner = (await request('/api/me', { name: 'Oliver' })).me;
  const ebi = (await request('/api/me', { name: 'Ebi' }, 'ebi@w.test')).me;
  const mum = (await request('/api/me', { name: 'Mamma' }, 'mum@w.test')).me;

  // Three of four episodes: not finished. Bad keys are refused.
  await request('/api/me/seen', { key: KEY, season: 1, episodes: [1, 2, 3], seen: true, title: 'Signal' });
  assert.deepEqual(await request(`/api/me/wrap?key=${KEY}`), { key: KEY, finished: false });
  await request('/api/me/wrap?key=movie:9', undefined, 'owner@w.test', 400);
  assert.equal((await request('/api/me/wrap/unseen')).wrap, null);

  // The finale: finished, with the card's data from the log and TMDB.
  await request('/api/me/seen', { key: KEY, season: 1, episode: 4, seen: true, title: 'Signal' });
  const card = await request(`/api/me/wrap?key=${KEY}&just=1:4`);
  assert.equal(card.finished, true);
  assert.equal(card.fresh, true);
  assert.equal(card.title, 'Signal');
  assert.equal(card.ended, true);
  assert.equal(card.season, 1);
  assert.equal(card.stats.episodes, 4);
  assert.equal(card.logo.url, 'https://image.tmdb.org/t/p/w500/logo.png');
  assert.deepEqual([card.top.kind, card.top.episode, card.top.name, card.top.rating], ['rated', 3, 'Part 3', 9.5]);
  assert.equal(card.top.still, 'https://image.tmdb.org/t/p/w780/still3.jpg');
  assert.deepEqual(card.next.map((x) => x.title), ['Next Thing']);
  assert.deepEqual(card.friends, []);
  assert.equal(card.mine.canRate, true);
  assert.equal((await request(`/api/me/wrap?key=${KEY}&just=1:2`)).fresh, false, 'an earlier episode again is not the moment');

  // Unseen until the card was shown; the POST gets through the request guard.
  assert.equal((await request('/api/me/wrap/unseen')).wrap.key, KEY);
  await request('/api/me/wrap/seen', { key: KEY });
  assert.equal((await request('/api/me/wrap/unseen')).wrap, null);
  assert.equal((await request(`/api/me/wrap?key=${KEY}&just=1:4`)).fresh, false);
  assert.equal((await request(`/api/me/wrap?key=${KEY}`)).seen, true);

  // The progress save stamps a finale by itself (the TV apps never ask for the card).
  await request('/api/me/seen', { key: KEY, season: 1, episodes: [1, 2, 3, 4], seen: true, title: 'Signal' }, 'ebi@w.test');
  assert.equal((await request('/api/me/wrap/unseen', undefined, 'ebi@w.test')).wrap, null, 'ticking off alone makes no stamp');
  await request('/api/me/progress', { ref: 'l:signal-s1e4', time: null, duration: 2400, watched: 20, about: { titleKey: KEY, title: 'Signal', season: 1, episode: 4 } }, 'ebi@w.test');
  let stamped = null;
  for (let i = 0; i < 40 && !stamped; i++) { stamped = (await request('/api/me/wrap/unseen', undefined, 'ebi@w.test')).wrap; if (!stamped) await new Promise((r) => setTimeout(r, 50)); }
  assert.equal(stamped?.key, KEY);

  // Profiles: the Finished shelf is part of the page; a stranger gets the locked page, so no shelf and no card.
  const mine = await request('/api/profiles/me');
  assert.deepEqual(mine.finished.items.map((i) => [i.key, i.season, i.ended, i.card.title]), [[KEY, 1, true, 'Signal']]);
  assert.ok(mine.sections.some((s) => s.id === 'finished' && s.on));
  await request(`/api/wraps/${owner.id}`, undefined, 'ebi@w.test', 404);
  await request(`/api/wraps/${owner.id}?key=${KEY}`, undefined, 'ebi@w.test', 404);
  await request('/api/wraps/999', undefined, 'ebi@w.test', 404);
  // Friends: the shelf, the card (theirs: no friends, no picks), and each other on the card.
  await request('/api/friends/request', { id: ebi.id });
  await request('/api/friends/accept', { id: owner.id }, 'ebi@w.test');
  await request('/api/reviews', { key: KEY, title: 'Signal', stars: 4.5, text: '' }, 'ebi@w.test');
  await request('/api/reviews', { key: KEY, title: 'Signal', stars: 4, text: '' });
  assert.equal((await request(`/api/profiles/${owner.id}`, undefined, 'ebi@w.test')).finished.total, 1);
  assert.equal((await request(`/api/wraps/${owner.id}`, undefined, 'ebi@w.test')).items[0].stars, 4);
  const theirs = await request(`/api/wraps/${owner.id}?key=${KEY}`, undefined, 'ebi@w.test');
  assert.equal(theirs.person.name, 'Oliver');
  assert.equal(theirs.theirs.stars, 4);
  assert.equal(theirs.friends, undefined);
  assert.equal(theirs.mine, undefined);
  const withFriend = await request(`/api/me/wrap?key=${KEY}`);
  assert.deepEqual(withFriend.friends.map((f) => [f.name, f.stars]), [['Ebi', 4.5]]);
  assert.deepEqual(withFriend.match, { id: ebi.id, name: 'Ebi', kind: 'close', stars: 4.5 });
  // Ebi hides the show from her profile: off Oliver's card. Oliver hides it from his: off his shelf for her.
  await request('/api/profiles/me/hidden', { key: KEY, hidden: true }, 'ebi@w.test');
  assert.deepEqual((await request(`/api/me/wrap?key=${KEY}`)).friends, []);
  await request('/api/profiles/me/hidden', { key: KEY, hidden: true });
  assert.deepEqual((await request(`/api/wraps/${owner.id}`, undefined, 'ebi@w.test')).items, []);
  await request(`/api/wraps/${owner.id}?key=${KEY}`, undefined, 'ebi@w.test', 404);
  assert.equal((await request('/api/profiles/me')).finished.total, 1, 'he still sees it himself');
  await request('/api/profiles/me/hidden', { key: KEY, hidden: false });
  // Restricted people see nobody's shelf.
  await request(`/api/admin/users/${mum.id}`, { restricted: true });
  await request(`/api/wraps/${owner.id}`, undefined, 'mum@w.test', 404);
  // The section switched off: gone for a friend, the card too.
  await request('/api/profiles/me', { sections: mine.sections.map((s) => ({ ...s, on: s.id !== 'finished' })) });
  await request(`/api/wraps/${owner.id}`, undefined, 'ebi@w.test', 404);
  await request(`/api/wraps/${owner.id}?key=${KEY}`, undefined, 'ebi@w.test', 404);
  assert.equal((await request(`/api/profiles/${owner.id}`, undefined, 'ebi@w.test')).finished, null);

  // The web app ships its files.
  const index = await (await fetch(`http://127.0.0.1:${port}/`, { headers: { 'cf-access-authenticated-user-email': 'owner@w.test' } })).text();
  assert.match(index, /href="\/finish-card\.css/);
  const js = await fetch(`http://127.0.0.1:${port}/finish-card.js`, { headers: { 'cf-access-authenticated-user-email': 'owner@w.test' } });
  assert.equal(js.status, 200);
});
