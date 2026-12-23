// ratings: the Episode ratings grid on show pages (src/episode-ratings.js, public/episode-ratings.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MIN_VOTES, MAX_EPISODES, ratedSeasons, seasonRow, episodeRatings } from '../src/episode-ratings.js';
import { STEPS, stepOf, stepLabel, seasonAverage, cellLabel, worthAGrid } from '../public/episode-ratings.js';
import { killTree } from './kill-tree.mjs';

const ep = (n, avg, votes, air = '2020-01-01', name = `Episode ${n}`) => ({ episode_number: n, name, vote_average: avg, vote_count: votes, air_date: air });

test('a season row: scores need enough votes and an air date in the past', () => {
  const row = seasonRow(2, 'Season 2', { episodes: [
    ep(3, 7.95, 40), ep(1, 9.36, 312, '2013-09-29', 'Ozymandias'), ep(2, 10, MIN_VOTES - 1), ep(4, 0, 0, '2099-01-01'), ep(5, 8, 20, null), { name: 'no number' },
  ] }, '2026-11-29');
  assert.equal(row.number, 2);
  assert.deepEqual(row.episodes.map((e) => e.n), [1, 2, 3, 4, 5]); // sorted, the one without a number left out
  assert.deepEqual(row.episodes[0], { n: 1, name: 'Ozymandias', rating: 9.4, votes: 312, airDate: '2013-09-29' });
  assert.equal(row.episodes[1].rating, null); // a lone 10 from too few people says nothing
  assert.equal(row.episodes[1].votes, MIN_VOTES - 1);
  assert.equal(row.episodes[2].rating, 8); // 7.95 rounds to 8.0, and the cell's step follows the number shown
  assert.equal(stepOf(row.episodes[2].rating), 'g1');
  assert.equal(row.episodes[3].upcoming, true);
  assert.equal(row.episodes[3].rating, null);
  assert.equal(row.episodes[4].upcoming, true); // no air date yet: not out
});

test('the seasons worth a row: numbered, with episodes, in order', () => {
  const list = ratedSeasons({ seasons: [
    { season_number: 2, episode_count: 10 }, { season_number: 0, episode_count: 4, name: 'Specials' }, { season_number: 1, episode_count: 8 }, { season_number: 3, episode_count: 0 },
  ] });
  assert.deepEqual(list.map((s) => s.season_number), [1, 2]);
  assert.deepEqual(ratedSeasons(null), []);
});

test('the grid for a show: every season, a few at a time; a failed season makes it partial', async () => {
  const asked = [];
  let running = 0, most = 0;
  const show = { seasons: Array.from({ length: 9 }, (_, i) => ({ season_number: i + 1, name: `Season ${i + 1}`, episode_count: 3 })) };
  const deps = {
    today: '2026-11-29',
    show: async () => show,
    season: async (id, n) => {
      asked.push([id, n]);
      running++; most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      if (n === 4) throw Error('TMDB responded with 500.');
      return { episodes: [ep(1, 7 + n / 10, 50), ep(2, 8, 50), ep(3, 8.5, 50)] };
    },
  };
  const grid = await episodeRatings('1396', deps);
  assert.equal(asked.length, 9);
  assert.ok(most <= 4, `at most four at a time, saw ${most}`);
  assert.equal(grid.minVotes, MIN_VOTES);
  assert.deepEqual(grid.seasons.map((s) => s.number), [1, 2, 3, 5, 6, 7, 8, 9]);
  assert.equal(grid.partial, true);
  assert.equal(grid.seasons[0].episodes[0].rating, 7.1);

  // Everything failing is an error (TMDB's own words), not an empty grid.
  await assert.rejects(episodeRatings('1', { ...deps, season: async () => { throw Error('Could not reach TMDB. Check the server’s internet connection.'); } }), /Could not reach TMDB/);
  // A show with no rated seasons at all: an empty grid, not an error.
  assert.deepEqual(await episodeRatings('1', { ...deps, show: async () => ({ seasons: [] }) }), { minVotes: MIN_VOTES, seasons: [], sources: ['tmdb'] });
});

test('a daily soap stops at the cell budget', async () => {
  const show = { seasons: Array.from({ length: 12 }, (_, i) => ({ season_number: i + 1, episode_count: 250 })) };
  const asked = [];
  const grid = await episodeRatings('7', { today: '2026-11-29', show: async () => show, season: async (id, n) => { asked.push(n); return { episodes: [ep(1, 6, 9)] }; } });
  assert.equal(asked.length, Math.floor(MAX_EPISODES / 250));
  assert.equal(grid.partial, true);
});

test('cell colours: seven steps around a neutral 7.5-7.9', () => {
  assert.equal(STEPS.length, 7);
  assert.deepEqual([3.2, 5.9, 6, 6.9, 7, 7.4, 7.5, 7.9, 8, 8.4, 8.5, 8.9, 9, 10].map(stepOf),
    ['p3', 'p3', 'p2', 'p2', 'p1', 'p1', 'n', 'n', 'g1', 'g1', 'g2', 'g2', 'g3', 'g3']);
  assert.equal(stepOf(null), null);
  assert.equal(stepOf(NaN), null);
  assert.deepEqual(STEPS.map((_, i) => stepLabel(i)), ['<6', '6', '7', '7.5', '8', '8.5', '9+']);
});

test('season averages, cell labels and which shows get the fold', () => {
  assert.equal(seasonAverage([{ rating: 8 }, { rating: 9 }, { rating: null }, { rating: 8.4 }]), 8.5);
  assert.equal(seasonAverage([{ rating: null }]), null);
  assert.equal(seasonAverage(undefined), null);
  assert.equal(cellLabel(5, { n: 14, name: 'Ozymandias', rating: 9.4, votes: 312 }, { seen: true, here: true }),
    'Season 5, episode 14: Ozymandias · 9.4 on TMDB, 312 votes · Watched · Plays instantly');
  assert.equal(cellLabel(1, { n: 2, rating: null, votes: 1 }), 'Season 1, episode 2 · Too few votes yet');
  assert.equal(cellLabel(3, { n: 1, name: 'Soon', rating: null, votes: 0, upcoming: true }), 'Season 3, episode 1: Soon · Not out yet');
  assert.equal(worthAGrid([{ number: 1, episodes: 6 }]), true);
  assert.equal(worthAGrid([{ number: 0, episodes: 9 }, { number: 1, episodes: 2 }]), false); // specials don't count
  assert.equal(worthAGrid([{ number: 1, episodes: 2500 }]), false);
  assert.equal(worthAGrid(null), false);
});

test('GET /api/tv/:id/ratings against a running server', { timeout: 60000 }, async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-ratings-api-'));
  const seasonsAsked = [];
  const mock = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let body = {};
    if (url.pathname === '/3/tv/1396') body = { id: 1396, name: 'Breaking Bad', seasons: [{ season_number: 0, episode_count: 9 }, { season_number: 1, episode_count: 3, name: 'Season 1' }, { season_number: 2, episode_count: 2, name: 'Season 2' }] };
    else if (url.pathname === '/3/tv/1396/season/1') { seasonsAsked.push(1); body = { episodes: [ep(1, 8.47, 585, '2008-01-20', 'Pilot'), ep(2, 8.3, 312), ep(3, 8.4, 2)] }; }
    else if (url.pathname === '/3/tv/1396/season/2') { seasonsAsked.push(2); body = { episodes: [ep(1, 8.6, 246), ep(2, 9.3, 418)] }; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const mockBase = `http://127.0.0.1:${mock.address().port}`;
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name.endsWith('.json')) await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  const server = await fs.readFile(path.join(app, 'src', 'server.js'), 'utf8');
  await fs.writeFile(path.join(app, 'src', 'server.js'), server.replace('https://api.themoviedb.org/3', `${mockBase}/3`));

  const child = spawn(process.execPath, ['server.js'], { cwd: app, env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', ADMIN_EMAILS: 'owner@test.local', TMDB_TOKEN: 'test', CONVERT: 'off', SUBSYNC: 'off', TORRENTS: 'off', SVT_PLAY: 'off',
    CAST_APPLETV: 'off', NOTES_OCR: 'off', SERVER_IP: '127.0.0.1', PREPARE_NEXT_EPISODES: '0', TITLE_MUSIC: 'off', FILLER_GUIDE: 'off',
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
    child.stdout.on('data', () => { const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { port = Number(ready[1]); clearTimeout(timer); resolve(); } });
    child.once('exit', () => { clearTimeout(timer); reject(Error(logs)); });
  });
  const get = async (p) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { headers: { 'cf-access-authenticated-user-email': 'owner@test.local' } });
    return { status: r.status, body: await r.json() };
  };

  let r = await get('/api/tv/1396/ratings');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const { ratings } = r.body;
  assert.equal(ratings.minVotes, MIN_VOTES);
  assert.equal(ratings.partial, undefined);
  assert.deepEqual(ratings.seasons.map((s) => s.number), [1, 2]); // no Specials row
  assert.deepEqual(ratings.seasons[0].episodes[0], { n: 1, name: 'Pilot', rating: 8.5, votes: 585, airDate: '2008-01-20' });
  assert.equal(ratings.seasons[0].episodes[2].rating, null); // two votes: a blank cell
  assert.equal(ratings.seasons[1].episodes[1].rating, 9.3);
  // The episode list's season route reads the same cached season details: no second TMDB request.
  r = await get('/api/tv/1396/season/1');
  assert.equal(r.body.episodes.length, 3);
  await get('/api/tv/1396/ratings');
  assert.deepEqual(seasonsAsked.sort(), [1, 2]);
  r = await get('/api/tv/abc/ratings');
  assert.equal(r.status, 404);
});

// imdb: IMDb's scores fill TMDB's blanks (src/imdb-ratings.js, imdbMatch/mergeImdb in src/episode-ratings.js).
test('the IMDb datasets join while streaming: rated episodes and every season\'s count', async () => {
  const { build, use, episodesOf, titleKey } = await import('../src/imdb-ratings.js');
  assert.equal(titleKey('Episode #1.3'), 0); // says nothing
  assert.equal(titleKey('Pokémon, I Choose You!'), titleKey('pokemon i choose you'));
  const lines = (list) => (async function* () { yield* list; })();
  const db = await build(lines(['tconst\tparentTconst\tseasonNumber\tepisodeNumber',
    'tt01\ttt9\t1\t1', 'tt02\ttt9\t1\t2', 'tt03\ttt9\t2\t1', 'tt04\ttt8\t1\t1', 'tt05\ttt9\t\\N\t\\N', 'tt06\ttt9\t2\t2']),
  lines(['tconst\taverageRating\tnumVotes', 'tt00\t5.0\t3', 'tt01\t8.4\t120', 'tt03\t7.1\t40', 'tt06\t9.0\t15']), Date.now(),
  lines(['tconst\ttitleType\tprimaryTitle', 'tt01\ttvEpisode\tThe Fall of Shiganshina', 'tt02\ttvEpisode\tX', 'tt03\ttvEpisode\tEpisode #2.1']));
  use(db);
  assert.deepEqual(episodesOf('tt9'), {
    rows: [{ s: 1, e: 1, rating: 8.4, votes: 120, t: titleKey('the fall of shiganshina!') }, { s: 2, e: 1, rating: 7.1, votes: 40, t: 0 }, { s: 2, e: 2, rating: 9, votes: 15, t: 0 }],
    seasons: [{ s: 1, count: 2, max: 2 }, { s: 2, count: 2, max: 2 }],
  });
  assert.equal(episodesOf('tt8'), null); // nothing rated
  assert.equal(episodesOf('nonsense'), null);
});

const row = (number, count, rated = () => null) => ({ number, name: null, episodes: Array.from({ length: count }, (_, i) => ({ n: i + 1, rating: rated(i), votes: 0, airDate: '2010-01-01' })) });
const imdbOf = (counts) => ({
  seasons: counts.map((c, i) => ({ s: i + 1, count: c, max: c })),
  rows: counts.flatMap((c, i) => Array.from({ length: c }, (_, k) => ({ s: i + 1, e: k + 1, rating: 8 + (i + k) / 100, votes: 50 }))),
});

test('IMDb lines up season by season, in order across seasons when only the split differs, never when counts differ', async () => {
  const { imdbMatch } = await import('../src/episode-ratings.js');
  assert.equal(imdbMatch([row(1, 12), row(2, 13)], imdbOf([12, 13])).size, 25);
  const across = imdbMatch([row(1, 3), row(2, 2)], imdbOf([5])); // Naruto: TMDB's seasons, one long season on IMDb
  assert.equal(across.get('2:2').rating, 8.04);
  const off = imdbMatch([row(1, 25), row(2, 25)], imdbOf([25, 26])); // IMDb counts an OVA: that season stays blank
  assert.equal(off.size, 25);
  assert.equal(off.has('2:1'), false);
  assert.equal(imdbMatch([row(1, 4)], null).size, 0);
  // Frieren: one TMDB season of 38, IMDb 28 + 10 and a coming season already listed.
  const coming = imdbMatch([row(1, 38)], imdbOf([28, 10, 1]));
  assert.equal(coming.size, 38);
  assert.deepEqual([coming.get('1:29').s, coming.get('1:29').e], [2, 1]);
});

test('seasons that don\'t line up go by title: anchors, the episodes between them, and the ends', async () => {
  const { imdbMatch } = await import('../src/episode-ratings.js');
  const { titleKey } = await import('../src/imdb-ratings.js');
  // TMDB 6 episodes; IMDb 7, with a recap inserted after episode 3.
  const tmdb = [{ number: 1, episodes: ['A start', 'B road', 'C hill', 'D sea', 'E ship', 'F home'].map((name, i) => ({ n: i + 1, name })) }];
  const imdbNames = ['A start', 'B road', 'C hill', 'Recap', 'D sea', 'E ship', 'F home'];
  const imdb = { seasons: [{ s: 1, count: 7, max: 7 }], rows: imdbNames.map((name, i) => ({ s: 1, e: i + 1, rating: 7 + i / 10, votes: 40, t: i === 1 || i === 5 ? 0 : titleKey(name) })) };
  const m = imdbMatch(tmdb, imdb);
  assert.deepEqual([...m].map(([k, r]) => `${k}=${r.e}`).sort(), ['1:1=1', '1:2=2', '1:3=3', '1:4=5', '1:5=6', '1:6=7']);
  // Titles alone never guess across a gap that doesn't agree.
  imdb.rows[0].t = 0; imdb.rows[2].t = 0;
  const gap = imdbMatch(tmdb, imdb);
  assert.equal(gap.has('1:1'), false); // the first anchor (D sea) sits one off from the start, so the start stays blank
  assert.equal(gap.has('1:3'), false);
  assert.equal(gap.get('1:6').e, 7); // F home: after the last anchor both count to the end
});

test('IMDb leads when TMDB leaves a quarter blank, and only fills gaps when TMDB rates most of a show', async () => {
  const { mergeImdb } = await import('../src/episode-ratings.js');
  const thin = [row(1, 4, (i) => (i === 0 ? 6 : null))];
  assert.deepEqual(mergeImdb(thin, imdbOf([4])), ['imdb']);
  assert.ok(thin[0].episodes.every((e) => e.src === 'imdb' && e.votes === 50));
  const rich = [row(1, 4, (i) => (i < 3 ? 6 : null))];
  assert.deepEqual(mergeImdb(rich, imdbOf([4])), ['tmdb', 'imdb']);
  assert.deepEqual(rich[0].episodes.map((e) => e.src || 'tmdb'), ['tmdb', 'tmdb', 'tmdb', 'imdb']);
  assert.equal(cellLabel(1, rich[0].episodes[3]).includes('IMDb'), true);
});
