import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import * as social from '../src/social.js';
import * as medialog from '../src/medialog.js';

process.env.MEDIALOG_URL = 'https://medialog.test';
process.env.MEDIALOG_CLIENT_ID = 'lilin-client';
process.env.MEDIALOG_CLIENT_SECRET = 'lilin-secret';
const CALLBACK = 'https://lilin.test/api/medialog/callback';

// A Medialog that keeps its library in memory and behaves like the real /api/v1 (a progress that reaches the length
// completes the entry). catalog: what TMDB has, `movie:1` → runtime minutes, `tv:5:1` → episodes in season 1.
function fakeMedialog({ catalog = {}, library = [] } = {}) {
  const calls = [];
  const entries = new Map(library.map((e) => [`${e.type}:${e.tmdbId}:${e.season ?? ''}`, { ...e }]));
  let access = 'access-1', refresh = 'refresh-1', n = 1, failNext = 0;
  const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const fetch = async (url, opts = {}) => {
    const u = new URL(url);
    const body = opts.body && (opts.headers?.['Content-Type'] === 'application/json' ? JSON.parse(opts.body) : Object.fromEntries(new URLSearchParams(opts.body)));
    calls.push({ method: opts.method || 'GET', path: u.pathname + u.search, body });
    if (failNext > 0) { failNext--; throw new Error('down'); }
    if (u.pathname === '/api/oauth/token') {
      if (opts.headers.Authorization !== `Basic ${Buffer.from('lilin-client:lilin-secret').toString('base64')}`) return json(401, { error: 'invalid_client' });
      if (body.grant_type === 'authorization_code' && body.code === 'good-code' && body.code_verifier && body.redirect_uri === CALLBACK) {
        return json(200, { access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: 3600, user: { id: 7, username: 'willem' } });
      }
      if (body.grant_type === 'refresh_token' && body.refresh_token === refresh) {
        n++; access = `access-${n}`; refresh = `refresh-${n}`;
        return json(200, { access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: 3600 });
      }
      return json(400, { error: 'invalid_grant' });
    }
    if (u.pathname === '/api/oauth/revoke') return json(200, {});
    if (opts.headers?.Authorization !== `Bearer ${access}`) return json(401, { error: 'Unauthorized' });
    if (u.pathname === '/api/v1/me') return json(200, { id: 7, username: 'willem', theme: 'rose', ratingStyle: 'stars', url: 'https://medialog.test/@willem' });
    if (u.pathname === '/api/v1/library') return json(200, { entries: [...entries.values()] });
    if (u.pathname === '/api/v1/embed') return json(200, { url: 'https://medialog.test/embed/user-entry?ticket=abc' });
    if (u.pathname === '/api/v1/entry' && opts.method === 'POST') {
      const id = `${body.type}:${body.tmdbId}:${body.type === 'tv' ? body.season : ''}`;
      const length = catalog[body.type === 'tv' ? `tv:${body.tmdbId}:${body.season}` : `movie:${body.tmdbId}`];
      if (length == null) return json(404, { error: 'Not on TMDB' });
      let e = entries.get(id);
      if (!e) {
        e = { userEntryId: entries.size + 1, entryId: entries.size + 100, type: body.type, tmdbId: body.tmdbId, season: body.type === 'tv' ? body.season : null,
          title: body.type === 'tv' ? `Show: Season ${body.season}` : 'A Film', posterPath: 'https://image.tmdb.org/t/p/original/p.jpg', backdropPath: '',
          length, status: 'planning', progress: 0, rating: null, notes: '', watchedAt: null, updatedAt: new Date().toISOString() };
        entries.set(id, e);
      }
      if (body.progress != null) { e.progress = body.progress; if (e.progress >= e.length) { e.status = 'completed'; e.watchedAt = new Date().toISOString(); } }
      if (body.status) { e.status = body.status; if (body.status === 'completed') e.watchedAt = new Date().toISOString(); }
      if (body.rating != null) e.rating = body.rating;
      if (body.notes != null) e.notes = body.notes;
      e.updatedAt = new Date().toISOString();
      return json(200, { entry: { ...e } });
    }
    return json(404, { error: 'Not found' });
  };
  return { fetch, calls, entries, expireToken: () => { access = 'expired-on-server'; }, down: (k = 1) => { failNext = k; } };
}

let counter = 0;
async function setup(opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-medialog-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  medialog.initMedialog();
  const ml = fakeMedialog(opts);
  medialog.useFetch(ml.fetch);
  const user = accounts.updateMe(accounts.userFor({ headers: { 'cf-access-authenticated-user-email': `p${++counter}@example.test` } }), { name: 'P' });
  const url = new URL(medialog.authorizeUrl(user.id, CALLBACK));
  await medialog.finishLink({ code: 'good-code', state: url.searchParams.get('state') }, { userId: user.id });
  return { user, ml };
}

test('medialog: connecting goes through Medialog\'s consent page with PKCE and a one-time state', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-medialog-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  medialog.initMedialog();
  const ml = fakeMedialog();
  medialog.useFetch(ml.fetch);
  const user = accounts.userFor({ headers: { 'cf-access-authenticated-user-email': 'c@example.test' } });
  const other = accounts.userFor({ headers: { 'cf-access-authenticated-user-email': 'd@example.test' } });
  const url = new URL(medialog.authorizeUrl(user.id, CALLBACK));
  assert.equal(url.origin + url.pathname, 'https://medialog.test/oauth/authorize');
  assert.equal(url.searchParams.get('client_id'), 'lilin-client');
  assert.equal(url.searchParams.get('redirect_uri'), CALLBACK);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.match(url.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
  const state = url.searchParams.get('state');
  await assert.rejects(medialog.finishLink({ code: 'good-code', state }, { userId: other.id }), /someone else/);
  // the state was used up by that attempt
  await assert.rejects(medialog.finishLink({ code: 'good-code', state }, { userId: user.id }), /expired/);
  const again = new URL(medialog.authorizeUrl(user.id, CALLBACK)).searchParams.get('state');
  await assert.rejects(medialog.finishLink({ error: 'access_denied', state: again }, { userId: user.id }), /didn’t allow/);
  const third = new URL(medialog.authorizeUrl(user.id, CALLBACK)).searchParams.get('state');
  assert.equal(await medialog.finishLink({ code: 'good-code', state: third }, { userId: user.id }), user.id);
  const s = medialog.status(user.id);
  assert.equal(s.linked, true);
  assert.equal(s.username, 'willem');
  assert.equal(s.theme, 'rose');
  assert.equal(s.url, 'https://medialog.test/@willem');
  assert.equal(s.palette.split(' ').length, 11);
  assert.equal(medialog.status(other.id).linked, false);
});

test('medialog: the library comes over as watched films and ticked-off episodes, once, and goes with Disconnect', async () => {
  const { user, ml } = await setup({ library: [
    { userEntryId: 1, entryId: 1, type: 'movie', tmdbId: 603, season: null, title: 'The Matrix', length: 136, status: 'completed', progress: 136, rating: 90, notes: '', watchedAt: '2026-05-01T20:00:00Z', updatedAt: '2026-05-01T20:00:00Z' },
    { userEntryId: 2, entryId: 2, type: 'movie', tmdbId: 604, season: null, title: 'Reloaded', length: 138, status: 'watching', progress: 40, rating: null, notes: '', watchedAt: null, updatedAt: '2026-05-02T20:00:00Z' },
    { userEntryId: 3, entryId: 3, type: 'tv', tmdbId: 1399, season: 1, title: 'Game of Thrones: Season 1', length: 10, status: 'completed', progress: 10, rating: null, notes: '', watchedAt: '2026-04-01T20:00:00Z', updatedAt: '2026-04-01T20:00:00Z' },
    { userEntryId: 4, entryId: 4, type: 'tv', tmdbId: 1399, season: 2, title: 'Game of Thrones: Season 2', length: 10, status: 'watching', progress: 3, rating: null, notes: '', watchedAt: null, updatedAt: '2026-04-10T20:00:00Z' },
  ] });
  const titleOf = async (key, fallback) => (key === 'tv:1399' ? 'Game of Thrones' : fallback);
  assert.deepEqual(await medialog.sync(user.id, { titleOf }), { films: 1, episodes: 13 });
  const seen = social.finishedEpisodes(user.id)['tv:1399'];
  assert.equal(seen.length, 13);
  assert.ok(seen.includes('1:10') && seen.includes('2:3') && !seen.includes('2:4'));
  assert.deepEqual(social.lastFinished(user.id)['tv:1399'] && { s: social.lastFinished(user.id)['tv:1399'].season, e: social.lastFinished(user.id)['tv:1399'].episode }, { s: 2, e: 3 });
  const rows = accounts.database().prepare("SELECT title, ref FROM watch_log WHERE user_id = ? AND title_key = 'tv:1399' LIMIT 1").get(user.id);
  assert.equal(rows.title, 'Game of Thrones');
  assert.ok(rows.ref.startsWith('x:ml:'));
  assert.equal(medialog.status(user.id).films, 2);
  assert.equal(medialog.status(user.id).seasons, 2);

  // Nothing changed on Medialog: nothing new. A season that moved on there: only the new episodes.
  assert.deepEqual(await medialog.sync(user.id, { titleOf }), { films: 0, episodes: 0 });
  Object.assign(ml.entries.get('tv:1399:2'), { progress: 5, updatedAt: '2026-04-12T20:00:00Z' });
  assert.deepEqual(await medialog.sync(user.id, { titleOf }), { films: 0, episodes: 2 });

  // Episodes already watched in Lilin aren't added twice.
  const mine = accounts.database().prepare("SELECT COUNT(*) AS n FROM watch_log WHERE user_id = ? AND ref LIKE 'x:ml:%'").get(user.id).n;
  assert.equal(mine, 16);

  await medialog.unlink(user.id);
  assert.equal(medialog.status(user.id).linked, false);
  assert.equal(accounts.database().prepare("SELECT COUNT(*) AS n FROM watch_log WHERE user_id = ? AND ref LIKE 'x:ml:%'").get(user.id).n, 0);
  assert.ok(ml.calls.some((c) => c.path === '/api/oauth/revoke'));
});

test('medialog: a film is imported as Watching, follows the minutes, and closing in the last 30 minutes completes it', async () => {
  const { user, ml } = await setup({ catalog: { 'movie:603': 136 } });
  const about = { titleKey: 'movie:603', title: 'The Matrix', season: null, episode: null };
  assert.equal(await medialog.track(user.id, about, { time: 20, duration: 8160 }), null); // just opened
  let e = await medialog.track(user.id, about, { time: 125, duration: 8160 });
  assert.equal(e.status, 'watching');
  e = await medialog.track(user.id, about, { time: 900, duration: 8160 });
  assert.equal(e.progress, 0); // under 20 minutes moved: not sent (each update is a line in their Medialog activity)
  e = await medialog.track(user.id, about, { time: 1260, duration: 8160 });
  assert.equal(e.progress, 21);
  const posts = ml.calls.filter((c) => c.path === '/api/v1/entry').length;
  // Closed with 45 minutes left: still Watching, minutes saved.
  e = await medialog.track(user.id, about, { time: 5460, duration: 8160, closing: true });
  assert.equal(e.status, 'watching');
  assert.equal(e.progress, 91);
  assert.equal(ml.calls.filter((c) => c.path === '/api/v1/entry').length, posts + 1);
  // Closed with 20 minutes left: Completed, and the rating popup is due once.
  const out = await medialog.settle(user.id, about, { time: 6960, duration: 8160, closing: true });
  assert.equal(out.prompt.status, 'completed');
  assert.equal(out.prompt.title, 'A Film');
  assert.equal(out.prompt.palette.split(' ').length, 11);
  assert.equal(ml.entries.get('movie:603:').status, 'completed');
  assert.deepEqual(await medialog.settle(user.id, about, { time: 6970, duration: 8160, closing: true }), { prompt: null });
  // Watching it again later doesn't touch the completed entry.
  const before = ml.calls.length;
  await medialog.track(user.id, about, { time: 900, duration: 8160 });
  assert.equal(ml.calls.length, before);
  // The popup's rating and notes go to Medialog.
  const saved = await medialog.review(user.id, { key: 'movie:603', rating: 84, notes: 'Whoa.' });
  assert.equal(saved.rating, 84);
  assert.equal(ml.entries.get('movie:603:').notes, 'Whoa.');
  await assert.rejects(medialog.review(user.id, { key: 'movie:603', rating: 140 }), /0 to 5/);
});

test('medialog: a film played to the end is completed even when it was never seen playing', async () => {
  const { user, ml } = await setup({ catalog: { 'movie:11': 121 } });
  const out = await medialog.settle(user.id, { titleKey: 'movie:11', title: 'Star Wars' }, { finished: true });
  assert.equal(out.prompt.status, 'completed');
  assert.equal(ml.entries.get('movie:11:').status, 'completed');
});

test('medialog: a season follows the episode being played and completes on its last one', async () => {
  const { user, ml } = await setup({ catalog: { 'tv:1399:1': 3 } });
  const ep = (episode) => ({ titleKey: 'tv:1399', title: 'Game of Thrones', season: 1, episode });
  let e = await medialog.track(user.id, ep(1), { time: 30, duration: 3000 });
  assert.equal(e.status, 'watching');
  assert.equal(e.progress, 1);
  e = await medialog.track(user.id, ep(1), { time: null, duration: 3000, finished: true });
  assert.equal(e.progress, 1);
  assert.deepEqual(await medialog.settle(user.id, ep(1), { finished: true }), { prompt: null });
  e = await medialog.track(user.id, ep(2), { time: 30, duration: 3000 });
  assert.equal(e.progress, 2);
  // the last episode: progress stays under the season's length until it's finished
  e = await medialog.track(user.id, ep(3), { time: 30, duration: 3000 });
  assert.equal(e.progress, 2);
  assert.equal(e.status, 'watching');
  // an episode that autoplay started while nobody touched anything doesn't count as finished
  assert.equal(await medialog.track(user.id, ep(3), { time: null, duration: 3000, finished: false }), null);
  // going back to an earlier episode doesn't move Medialog backwards
  e = await medialog.track(user.id, ep(1), { time: 30, duration: 3000 });
  assert.equal(e.progress, 2);
  const out = await medialog.settle(user.id, ep(3), { finished: true });
  assert.equal(out.prompt.status, 'completed');
  assert.equal(out.prompt.season, 1);
  assert.equal(ml.entries.get('tv:1399:1').progress, 3);
  assert.equal(ml.entries.get('tv:1399:1').status, 'completed');
});

test('medialog: an expired token is refreshed, Medialog being down pauses pushes, unknown titles are left alone', async () => {
  const { user, ml } = await setup({ catalog: { 'movie:603': 136 } });
  const about = { titleKey: 'movie:603', title: 'The Matrix' };
  ml.expireToken();
  const e = await medialog.track(user.id, about, { time: 200, duration: 8160 });
  assert.equal(e.status, 'watching');
  assert.ok(ml.calls.some((c) => c.body?.grant_type === 'refresh_token'));
  ml.down(1);
  assert.equal(await medialog.track(user.id, about, { time: 1200, duration: 8160 }), null);
  assert.match(medialog.status(user.id).error, /didn’t answer/);
  const before = ml.calls.length;
  assert.equal(await medialog.track(user.id, about, { time: 1500, duration: 8160 }), null); // backing off
  assert.equal(ml.calls.length, before);
  // a film Medialog can't find isn't asked for again on every save
  const other = await setup({ catalog: {} });
  assert.equal(await medialog.track(other.user.id, { titleKey: 'movie:1', title: 'X' }, { time: 200, duration: 6000 }), null);
  const n = other.ml.calls.length;
  assert.equal(await medialog.track(other.user.id, { titleKey: 'movie:1', title: 'X' }, { time: 230, duration: 6000 }), null);
  assert.equal(other.ml.calls.length, n);
});

test('medialog: the entry editor address must be Medialog\'s own', async () => {
  const { user, ml } = await setup();
  assert.deepEqual(await medialog.embed(user.id, { key: 'tv:1399', season: 2 }), { url: 'https://medialog.test/embed/user-entry?ticket=abc' });
  // Medialog behind a proxy may name its inside address: the page and ticket are kept, on MEDIALOG_URL
  medialog.useFetch(async (url, opts) => (String(url).endsWith('/api/v1/embed') ? { ok: true, status: 200, json: async () => ({ url: 'http://localhost:3000/embed/user-entry?ticket=xyz' }) } : ml.fetch(url, opts)));
  assert.deepEqual(await medialog.embed(user.id, { key: 'movie:603' }), { url: 'https://medialog.test/embed/user-entry?ticket=xyz' });
  medialog.useFetch(async (url, opts) => (String(url).endsWith('/api/v1/embed') ? { ok: true, status: 200, json: async () => ({ url: 'https://evil.test/phish' }) } : ml.fetch(url, opts)));
  await assert.rejects(medialog.embed(user.id, { key: 'movie:603' }), /unexpected address/);
  medialog.useFetch(ml.fetch);
  await assert.rejects(medialog.embed(user.id, { key: 'tv:1399' }), /season/);
  await assert.rejects(medialog.embed(user.id, { key: 'nope' }), /film or show/);
});

test('medialog: without MEDIALOG_URL, Lilin goes to medialog.keii.dev', () => {
  const was = process.env.MEDIALOG_URL;
  try {
    delete process.env.MEDIALOG_URL;
    assert.equal(medialog.settings().url, 'https://medialog.keii.dev');
    assert.equal(medialog.origin(), 'https://medialog.keii.dev');
    assert.equal(medialog.configured(), true); // the client id and secret are what switch it on
    process.env.MEDIALOG_URL = 'https://my-medialog.test/';
    assert.equal(medialog.settings().url, 'https://my-medialog.test');
  } finally { process.env.MEDIALOG_URL = was; }
});
