// /api/search with forgiving search (search-forgive.js) on a real server against a fake TMDB: a typo is searched as
// what it meant and says so, exact=1 searches as typed, an episode jump comes with the episode, a query encoded twice
// is read as typed, and Activity's own lookups are never corrected.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';

const mickey = { id: 696506, media_type: 'movie', title: 'Mickey 17', original_title: 'Mickey 17', release_date: '2025-02-28', vote_count: 4372, popularity: 14, overview: 'An expendable.' };
const bleach = { id: 30984, media_type: 'tv', name: 'Bleach', original_name: 'BLEACH', first_air_date: '2004-10-05', vote_count: 1800, popularity: 150, overview: 'Ichigo.' };
const onePiece = { id: 37854, media_type: 'tv', name: 'One Piece', original_name: 'ワンピース', first_air_date: '1999-10-20', vote_count: 5000, popularity: 120, overview: 'Luffy.' };

test('forgiving search over HTTP: corrections, exact, episode jumps, double encoding', { timeout: 60000 }, async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-forgive-api-'));
  const media = path.join(app, 'media'); await fs.mkdir(media);
  const queries = [];
  const mock = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const q = url.searchParams.get('query');
    if (url.pathname === '/search/multi') queries.push(q);
    let body = { results: [] };
    if (url.pathname === '/search/multi' || url.pathname === '/search/movie' || url.pathname === '/search/tv') {
      const all = { 'mickey 17': [mickey], bleach: [bleach], 'one piece': [onePiece] }[String(q).toLowerCase()] || [];
      body = { page: 1, total_pages: 1, results: url.pathname === '/search/multi' ? all : all.filter((x) => x.media_type === url.pathname.split('/')[2]) };
    } else if (url.pathname === '/tv/30984') {
      body = { ...bleach, seasons: [{ season_number: 0, episode_count: 4, name: 'Specials' }, { season_number: 1, episode_count: 366, name: 'Bleach' },
        { season_number: 2, episode_count: 50, name: 'Thousand-Year Blood War' }] };
    } else if (url.pathname === '/tv/30984/season/2') {
      body = { episodes: Array.from({ length: 50 }, (_, i) => ({ episode_number: i + 1, name: i === 44 ? 'DEFEND YOU' : `Episode ${i + 1}`, air_date: '2024-12-01', still_path: '/still.jpg' })) };
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const mockBase = `http://127.0.0.1:${mock.address().port}`;

  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  const source = await fs.readFile(path.join(app, 'src', 'server.js'), 'utf8');
  await fs.writeFile(path.join(app, 'src', 'server.js'), source.replace('https://api.themoviedb.org/3', mockBase));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  // What earlier searches found (title-index.js): Mickey 17 is known, so "mikey17" is near it.
  await fs.writeFile(path.join(app, '.lilin-search-learned.json'), JSON.stringify([
    { type: 'movie', id: 696506, names: ['Mickey 17'], weight: 87, year: 2025, at: Date.now() },
    { type: 'tv', id: 37854, names: ['One Piece'], weight: 120, year: 1999, at: Date.now() },
  ]));

  const child = spawn(process.execPath, ['server.js'], { cwd: app, env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', MEDIA_DIR: media, ADMIN_EMAILS: 'owner@test.local', TMDB_TOKEN: 'test', SEARCH_INDEX: 'local',
    CONVERT: 'off', SUBSYNC: 'off', TORRENTS: 'off', SVT_PLAY: 'off', CAST_APPLETV: 'off',
    SERVER_IP: '127.0.0.1', PREPARE_NEXT_EPISODES: '0',
  }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let logs = '';
  child.stdout.on('data', (c) => { logs += c; });
  child.stderr.on('data', (c) => { logs += c; });
  t.after(async () => {
    killTree(child);
    await new Promise((r) => child.exitCode !== null ? r() : child.once('exit', r));
    mock.closeAllConnections();
    await new Promise((r) => mock.close(r));
    await fs.rm(app, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  let port = 0;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 60000);
    child.stdout.on('data', (c) => { const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(String(c)); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.once('error', reject);
    child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  const search = async (rawQuery) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/search?q=${rawQuery}`, { headers: { 'cf-access-authenticated-user-email': 'owner@test.local' } });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data;
  };

  let data = await search('mikey17');
  assert.equal(data.results[0]?.title, 'Mickey 17');
  assert.deepEqual(data.corrected, { query: 'Mickey 17', from: 'mikey17' });

  // "Search for “mikey17” instead"
  queries.length = 0;
  data = await search('mikey17&exact=1');
  assert.equal(data.corrected, undefined);
  assert.deepEqual(data.results, []);
  assert.deepEqual(queries, ['mikey17']);
  assert.equal(data.suggestions?.[0]?.title, 'Mickey 17', 'nothing found: the closest titles');

  // Activity looks titles up by name: never corrected
  data = await search('mikey17&from=activity');
  assert.equal(data.corrected, undefined);

  // a client that encoded twice: "one%20piece" arrives as one%2520piece
  queries.length = 0;
  data = await search(encodeURIComponent('one%20piece'));
  assert.equal(data.results[0]?.title, 'One Piece');
  assert.equal(data.corrected, undefined);
  assert.deepEqual(queries, ['one piece']);

  // glued words
  data = await search('onepiece');
  assert.equal(data.results[0]?.title, 'One Piece');
  assert.equal(data.corrected?.query, 'One Piece');

  // an episode jump
  data = await search(encodeURIComponent('Bleach season 2, episode 45'));
  assert.equal(data.results[0]?.title, 'Bleach');
  assert.equal(data.episode?.show?.id, 30984);
  assert.equal(data.episode.show.type, 'tv');
  assert.equal(data.episode.season, 2);
  assert.equal(data.episode.episode, 45);
  assert.equal(data.episode.name, 'DEFEND YOU');
  assert.equal(data.episode.seasonName, 'Thousand-Year Blood War');
  assert.match(data.episode.still, /^https:\/\/image\.tmdb\.org\/t\/p\/w300\/still\.jpg$/);
  assert.equal(data.episode.upcoming, false);

  data = await search(encodeURIComponent('bleach s9e1'));
  assert.deepEqual(data.episode?.missing, { season: 9, episode: 1 });
});
