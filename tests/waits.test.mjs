// "Get it when it's out" (src/waits.js): the swarm verdict a Download leaves behind (smart-download.js), the
// re-check schedule, the found it → download → "it's here" path with the torrent layer mocked, and waits surviving a
// restart.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseTpb } from '../src/torrents.js';
import { parseName } from '../src/release-name.js';
import { startSmartJob, smartJob, slowFound, onJobDone, NOBODY_SHARING } from '../src/smart-download.js';
import { WaitStore, runWaits, nextCheckAt, targetKey, playUrl, hereMessage, BACKOFF, FRESH_CAP, GIVE_UP_DAYS, MAX_SEARCHES, VERDICT_TTL } from '../src/waits.js';

const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
const GB = 1024 ** 3;
let n = 0;
const results = (rows) => parseTpb(rows.map(([name, seeders, size = 2 * GB]) => ({
  info_hash: (++n).toString(16).padStart(40, '0'), name, seeders, leechers: 0, size, category: '207', status: 'member',
})), 'all');
const settle = async (id) => {
  for (let i = 0; i < 400 && smartJob(id).state === 'running'; i++) await new Promise((r) => setTimeout(r, 5));
  return smartJob(id);
};
const filmDeps = (rows, extra = {}) => ({ parseName, searchTorrents: async () => ({ results: results(rows) }), addDownload: async () => ({ existing: false }), ...extra });

// ---------- the verdict: why a Download found nothing ----------
test('every copy of a film with no seeders: "out, but nobody’s sharing it", not "no release matches"', async () => {
  const job = await settle(startSmartJob({ type: 'movie', title: 'Baddies', year: 2025, want: {} },
    filmDeps([['Baddies.2025.1080p.WEB.x264', 0], ['Baddies.2025.720p.WEB.x264', 1], ['Baddies.2025.2160p.WEB', 0]])));
  assert.equal(job.outcome, 'none');
  assert.deepEqual(job.verdict, { reason: 'no-seeders' });
  assert.equal(job.message, NOBODY_SHARING);
});

test('nothing of the film at all is "not found"; a size limit or a lively copy is no verdict (waiting won’t fix it)', async () => {
  const none = await settle(startSmartJob({ type: 'movie', title: 'Arrival', year: 2016, want: {} }, filmDeps([['Arrivals.2016.1080p', 900]])));
  assert.deepEqual(none.verdict, { reason: 'not-found' });
  assert.match(none.message, /No release clearly matches/, 'the old words stay: the page words the wait itself');
  const big = await settle(startSmartJob({ type: 'movie', title: 'Dune', year: 2021, want: { maxBytes: 4 * GB } },
    filmDeps([['Dune.2021.1080p.BluRay.x264', 900, 9 * GB]])));
  assert.equal(big.outcome, 'none'); assert.equal(big.verdict, undefined); assert.match(big.message, /limit/);
});

test('a release that died on Lilin today counts as dead for the verdict, even if the site still lists seeders', async () => {
  const rows = [['Gone.Girl.2014.1080p.BluRay.x264', 40]];
  const list = results(rows);
  slowFound(list[0].magnet.match(/btih:([a-f0-9]{40})/i)[1]);
  const job = await settle(startSmartJob({ type: 'movie', title: 'Gone Girl', year: 2014, want: {} },
    { parseName, searchTorrents: async () => ({ results: list }), addDownload: async () => ({ existing: false }) }));
  assert.deepEqual(job.verdict, { reason: 'no-seeders' });
});

const showDeps = (extra = {}) => ({
  parseName, haveEpisodes: async () => Object.assign(new Set(), { queued: new Set() }),
  seasonEpisodes: async () => ({ episodes: [{ episode: 1, aired: true, airDate: '2025-06-01' }, { episode: 2, aired: true, airDate: '2025-06-08' },
    { episode: 3, aired: false, airDate: '2027-01-09' }] }),
  addDownload: async () => ({ existing: false }), ...extra,
});
test('an episode whose releases all have no seeders says so, with a verdict', async () => {
  const job = await settle(startSmartJob({ type: 'tv', title: 'Baddies West', season: 1, episodes: [1], want: {} }, showDeps({
    searchTorrents: async (q) => ({ results: /E01|1x01/.test(q) ? results([['Baddies.West.S01E01.1080p.WEB', 0], ['Baddies.West.S01E01.720p.HDTV', 0]]) : [] }),
  })));
  assert.equal(job.outcome, 'none');
  assert.deepEqual(job.verdict, { reason: 'no-seeders' });
  assert.match(job.message, /Episode 1 is out, but nobody’s sharing it right now/);
});

test('an episode that hasn’t aired is "not out" with its air date (it used to say "ready to watch")', async () => {
  let searched = 0;
  const job = await settle(startSmartJob({ type: 'tv', title: 'Baddies West', season: 1, episodes: [3], want: {} }, showDeps({
    searchTorrents: async () => { searched++; return { results: [] }; },
  })));
  assert.equal(job.outcome, 'none'); assert.equal(searched, 0);
  assert.deepEqual(job.verdict, { reason: 'not-out', date: '2027-01-09' });
  assert.match(job.message, /hasn’t aired yet/);
});

test('jobs that end are told to listeners with their spec (server.js learns verdicts from them)', async () => {
  const seen = [];
  const off = onJobDone((job, spec) => seen.push([job.outcome, job.verdict?.reason, spec.tmdbId]));
  await settle(startSmartJob({ type: 'movie', title: 'Baddies', year: 2025, tmdbId: 7, want: {} }, filmDeps([['Baddies.2025.1080p.WEB', 0]])));
  off();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(seen, [['none', 'no-seeders', 7]]);
});

// ---------- the schedule ----------
test('not out yet: TMDB once a day and on the day itself; episodes six hours after the date (the evening broadcast)', () => {
  const now = Date.parse('2027-01-01T12:00:00Z');
  const film = { id: 'a', type: 'movie', reason: 'not-out', date: '2027-01-09' };
  assert.equal(nextCheckAt(film, now), now + DAY);
  const tomorrow = { ...film, date: '2027-01-02' };
  assert.equal(nextCheckAt(tomorrow, now), Date.parse('2027-01-02T00:00:00Z'));
  const episode = { id: 'b', type: 'tv', reason: 'not-out', date: '2027-01-02' };
  assert.equal(nextCheckAt(episode, now), Date.parse('2027-01-02T06:00:00Z'));
  assert.equal(nextCheckAt({ ...film, date: null }, now), now + DAY, 'no date at all: a daily look');
});

test('out: 30 min, 1, 2, 4, 8, 12 h, then daily, within ±10 %; under three days old, at most every two hours', () => {
  const now = Date.parse('2027-03-01T12:00:00Z');
  const old = { id: 'c', type: 'movie', reason: 'no-seeders', date: '2026-01-01' };
  const gaps = [1, 2, 3, 4, 5, 6, 7, 30].map((tries) => nextCheckAt({ ...old, tries }, now) - now);
  const want = [...BACKOFF, DAY, DAY];
  gaps.forEach((g, i) => assert.ok(g >= want[i] * 0.9 && g <= want[i] * 1.1, `try ${i + 1}: ${g / MIN} min`));
  for (let i = 1; i < gaps.length - 2; i++) assert.ok(gaps[i] > gaps[i - 1], 'it backs off');
  const fresh = { ...old, date: '2027-02-28', tries: 6 };
  assert.ok(nextCheckAt(fresh, now) - now <= FRESH_CAP * 1.1, 'a fresh release is looked at more often');
  // The same wait gets the same jitter: a restart doesn't reshuffle the schedule.
  assert.equal(nextCheckAt({ ...old, tries: 3 }, now), nextCheckAt({ ...old, tries: 3 }, now));
});

test('one key per thing waited for, and the play link opens it ready to play', () => {
  assert.equal(targetKey({ type: 'movie', tmdbId: '603' }), 'movie:603');
  assert.equal(targetKey({ type: 'tv', tmdbId: 1399, season: 3, episode: 5 }), 'tv:1399:3:5');
  assert.equal(targetKey({ type: 'tv', tmdbId: 1399, season: 3 }), 'tv:1399:3');
  assert.equal(playUrl({ type: 'tv', tmdbId: 1399, season: 3, episode: 5 }), '/?title=tv%3A1399&s=3&e=5&autoplay=1');
  assert.equal(playUrl({ type: 'movie', tmdbId: 603 }), '/?title=movie%3A603&autoplay=1');
  assert.match(hereMessage({ type: 'tv', title: 'Baddies West', season: 1, episode: 1 }).title, /^Baddies West S01E01 is here$/);
});

// ---------- the runner, with the torrent layer mocked ----------
const clock = (start) => { let t = start; return { now: () => t, add: (ms) => { t += ms; } }; };
const users = { 1: { id: 1, name: 'ebi' }, 2: { id: 2, name: 'Leon' }, 3: { id: 3, name: 'Guest', noDownloads: true } };
const deps = (c, extra = {}) => {
  const calls = { download: [], notify: [], release: 0 };
  return {
    calls,
    user: (id) => users[id] || null, canDownload: (u) => !u.noDownloads, now: c.now,
    release: async () => { calls.release++; return { out: true, date: '2026-12-01' }; },
    download: async (u, body) => { calls.download.push([u.id, body]); return { state: 'done', outcome: 'none', verdict: { reason: 'no-seeders' }, message: 'nobody' }; },
    present: async () => true,
    notify: (w, msg) => calls.notify.push([w.userId, msg]),
    ...extra,
  };
};
const film = { type: 'movie', tmdbId: 42 };
const meta = { title: 'Baddies', year: 2025 };

test('nobody sharing yet: one search for everyone waiting on the same thing, both back off', async () => {
  const c = clock(Date.parse('2026-12-21T12:00:00Z'));
  const store = new WaitStore(null, { now: c.now });
  const a = store.add(1, film, meta, { reason: 'no-seeders' });
  const b = store.add(2, film, meta, { reason: 'no-seeders' });
  c.add(3 * MIN);
  const d = deps(c);
  assert.equal(await runWaits(store, d), 1);
  assert.equal(d.calls.download.length, 1, 'one search serves both');
  for (const w of [a, b]) {
    assert.equal(w.state, 'waiting'); assert.equal(w.tries, 2); assert.equal(w.reason, 'no-seeders');
    assert.ok(w.checkAt - c.now() >= HOUR * 0.9 && w.checkAt - c.now() <= HOUR * 1.1);
  }
  assert.equal(await runWaits(store, d), 0, 'nothing due until the backoff passes');
  assert.equal(store.verdictFor('movie:42').reason, 'no-seeders', 'said up front on the title page for a while');
  c.add(VERDICT_TTL + MIN);
  assert.equal(store.verdictFor('movie:42'), null);
});

test('found it → download → it lands → "here" with a play link; a waiter with it already is told at once', async () => {
  const c = clock(Date.parse('2026-12-21T12:00:00Z'));
  const store = new WaitStore(null, { now: c.now });
  const a = store.add(1, film, meta, { reason: 'no-seeders' });
  const b = store.add(2, film, meta, { reason: 'no-seeders' });
  c.add(3 * MIN);
  const d = deps(c, {
    download: async (u, body) => {
      d.calls.download.push([u.id, body]);
      return u.id === 1 ? { state: 'done', outcome: 'started', added: [{ hash: 'ABC123' }] } : { state: 'done', outcome: 'have' };
    },
  });
  await runWaits(store, d);
  assert.deepEqual(d.calls.download.map((x) => x[0]), [1, 2]);
  assert.deepEqual(d.calls.download[0][1], { type: 'movie', tmdbId: 42 });
  assert.equal(a.state, 'coming'); assert.deepEqual(a.hashes, ['abc123']);
  assert.equal(b.state, 'here'); assert.equal(d.calls.notify.length, 1);
  assert.equal(d.calls.notify[0][1].url, '/?title=movie%3A42&autoplay=1');
  // The download lands (server.js announceArrivals → store.arrived by its hash).
  const hit = store.arrived(1, 'abc123');
  assert.deepEqual(hit.map((w) => w.id), [a.id]); assert.equal(a.state, 'here');
  assert.deepEqual(store.arrived(1, 'abc123'), [], 'told once');
  c.add(4 * DAY); store.prune();
  assert.equal(store.list(1).length, 0, 'a wait that came true leaves the list after a few days');
});

test('an episode wait matches what lands by name when the hash is another (the server’s own retry found it)', () => {
  const store = new WaitStore(null);
  const w = store.add(1, { type: 'tv', tmdbId: 9, season: 1, episode: 1 }, { title: 'Baddies West' }, { reason: 'stalled' });
  assert.deepEqual(store.arrived(1, 'zzz', (x) => x.episode === 1 && x.season === 1).map((x) => x.id), [w.id]);
});

test('not out yet: no torrent search, the date follows TMDB; on its day the search starts', async () => {
  const c = clock(Date.parse('2027-01-01T12:00:00Z'));
  const store = new WaitStore(null, { now: c.now });
  const w = store.add(1, { type: 'tv', tmdbId: 9, season: 2, episode: 4 }, { title: 'Severance' }, { reason: 'not-out', date: '2027-01-09' });
  assert.equal(w.checkAt, c.now() + DAY);
  let out = false;
  const d = deps(c, { release: async () => (out ? { out: true, date: '2027-01-10' } : { out: false, date: '2027-01-10' }) });
  c.add(DAY);
  await runWaits(store, d);
  assert.equal(d.calls.download.length, 0, 'TMDB only before it’s out');
  assert.equal(w.date, '2027-01-10', 'the date moved');
  out = true;
  c.add(9 * DAY);
  await runWaits(store, d);
  assert.equal(d.calls.download.length, 1);
  assert.deepEqual(d.calls.download[0][1], { type: 'tv', tmdbId: 9, season: 2, episodes: [4] });
  assert.equal(w.reason, 'no-seeders', 'out now, and what the search found decides');
});

test('a search that fails says nothing about the title: no try counted, again in an hour', async () => {
  const c = clock(Date.parse('2026-12-21T12:00:00Z'));
  const store = new WaitStore(null, { now: c.now });
  const w = store.add(1, film, meta, { reason: 'no-seeders', checked: true });
  c.add(HOUR);
  await runWaits(store, deps(c, { download: async () => ({ state: 'failed', error: 'The torrent sites aren’t answering.' }) }));
  assert.equal(w.tries, 1); assert.equal(w.checkAt, c.now() + HOUR); assert.match(w.note, /aren’t answering/);
});

test('at most a few searches a round; people who can’t download don’t trigger any', async () => {
  const c = clock(Date.parse('2026-12-21T12:00:00Z'));
  const store = new WaitStore(null, { now: c.now });
  for (let i = 0; i < MAX_SEARCHES + 2; i++) store.add(1, { type: 'movie', tmdbId: 100 + i }, { title: `Film ${i}` }, { reason: 'not-found' });
  store.add(3, { type: 'movie', tmdbId: 999 }, { title: 'Guest film' }, { reason: 'not-found' });
  c.add(5 * MIN);
  const d = deps(c);
  assert.equal(await runWaits(store, d), MAX_SEARCHES);
  assert.ok(d.calls.download.every(([id]) => id === 1));
  assert.equal(await runWaits(store, d), 2, 'the rest next round');
});

test('a coming download that went dead, or left without landing, makes the wait wait again', async () => {
  const c = clock(Date.parse('2026-12-21T12:00:00Z'));
  const store = new WaitStore(null, { now: c.now });
  const a = store.add(1, film, meta, { reason: 'no-seeders' });
  store.patch(a, { state: 'coming', comingAt: c.now(), hashes: ['dead1'] });
  assert.equal(store.wentDead('DEAD1').length, 1);
  assert.equal(a.state, 'waiting'); assert.equal(a.reason, 'stalled');
  const b = store.add(2, film, meta, { reason: 'no-seeders' });
  store.patch(b, { state: 'coming', comingAt: c.now(), hashes: ['gone1'] });
  c.add(7 * HOUR);
  await runWaits(store, deps(c, { present: async () => false, download: async () => ({ state: 'done', outcome: 'none', message: 'x' }) }));
  assert.equal(b.state, 'waiting');
});

test('after two months of nobody sharing it, Lilin stops and says so once', async () => {
  const c = clock(Date.parse('2026-10-01T12:00:00Z'));
  const store = new WaitStore(null, { now: c.now });
  const w = store.add(1, film, { ...meta }, { reason: 'no-seeders' });
  c.add((GIVE_UP_DAYS + 1) * DAY);
  const d = deps(c, { release: async () => ({ out: true, date: '2026-09-01' }) });
  await runWaits(store, d);
  assert.equal(w.state, 'gave-up');
  assert.match(d.calls.notify[0][1].title, /stopped looking/i);
});

test('cancel: your own, or anyone’s for an owner', () => {
  const store = new WaitStore(null);
  const w = store.add(1, film, meta, {});
  assert.equal(store.cancel(w.id, { id: 2 }), null);
  assert.equal(store.cancel(w.id, { id: 2, isOwner: true })?.id, w.id);
  assert.equal(store.list(1).length, 0);
  const again = store.add(1, film, meta, { reason: 'not-found' });
  assert.equal(store.add(1, film, meta, { reason: 'no-seeders' }).id, again.id, 'waiting twice for the same thing is one wait');
});

// ---------- restarts ----------
test('waits, their schedule and what Lilin last found survive a restart; a look cut off mid-way is due again', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-waits-'));
  const file = path.join(dir, '.lilin-waits.json');
  const c = clock(Date.parse('2026-12-21T12:00:00Z'));
  const one = new WaitStore(file, { now: c.now });
  const w = one.add(1, { type: 'tv', tmdbId: 9, season: 1, episode: 1 }, { title: 'Baddies West' }, { reason: 'no-seeders', checked: true });
  one.noteVerdict({ type: 'tv', tmdbId: 9, season: 1, episode: 1 }, { reason: 'no-seeders' });
  one.save();
  w.state = 'checking'; one.save(); // the process dies in the middle of a look
  const two = new WaitStore(file, { now: c.now });
  const back = two.get(w.id);
  assert.equal(back.state, 'waiting');
  assert.equal(back.checkAt, w.checkAt);
  assert.equal(back.title, 'Baddies West');
  assert.equal(two.verdictFor('tv:9:1:1').reason, 'no-seeders');
  assert.ok(!fs.existsSync(`${file}.tmp`), 'written whole (state-file.js)');
  fs.rmSync(dir, { recursive: true, force: true });
});

// The whole path with only the torrent site and qBittorrent faked: the real Download job (smart-download.js) runs
// inside the runner, the way server.js wires it (finishedSmartJob, notify(..., 'mylist', { ...hereMessage, tag })).
test('fake end to end: nobody shares it → a healthy copy turns up → the real Download adds it → it lands → push with the play link', async () => {
  const c = clock(Date.parse('2026-12-21T12:00:00Z'));
  const store = new WaitStore(null, { now: c.now });
  const w = store.add(1, { type: 'movie', tmdbId: 77 }, { title: 'Wait Fodder', year: 2025 }, { reason: 'no-seeders' });
  let healthy = false;
  const searched = [], added = [], pushes = [];
  const smartDeps = filmDeps([], {
    searchTorrents: async (q) => {
      searched.push(q);
      return { results: results([['Wait.Fodder.2025.1080p.WEB.x264', 0], ...(healthy ? [['Wait.Fodder.2025.1080p.BluRay.x264', 40]] : [])]) };
    },
    addDownload: async (d) => { added.push(d); return { existing: false }; },
  });
  const d = deps(c, {
    download: async (u, body) => settle(startSmartJob({ ...body, title: 'Wait Fodder', year: 2025, want: {}, requester: u.id, background: true }, smartDeps)),
    notify: (x, msg) => pushes.push({ to: [x.userId], kind: 'mylist', ...msg, tag: `wait-${x.id}` }),
  });
  c.add(3 * MIN);
  await runWaits(store, d);
  assert.ok(searched.length > 0, 'the first look searched');
  assert.equal(added.length, 0, 'a dead copy is never added');
  assert.equal(w.state, 'waiting'); assert.equal(w.reason, 'no-seeders');
  healthy = true;
  await runWaits(store, d);
  assert.equal(added.length, 0, 'nothing searched again before the backoff is up');
  c.add(2 * HOUR);
  await runWaits(store, d);
  assert.equal(added.length, 1, 'the healthy copy is added once');
  assert.match(added[0].name, /BluRay/); assert.equal(added[0].mediaType, 'movie');
  assert.equal(w.state, 'coming'); assert.equal(w.hashes.length, 1);
  assert.deepEqual(pushes, [], 'no push until it has actually landed');
  for (const x of store.arrived(1, w.hashes[0])) pushes.push({ to: [x.userId], kind: 'mylist', ...hereMessage(x), tag: `wait-${x.id}` });
  assert.deepEqual(pushes, [{ to: [1], kind: 'mylist', title: 'Wait Fodder is here', body: 'The one you were waiting for. Tap to play.',
    url: '/?title=movie%3A77&autoplay=1', tag: `wait-${w.id}` }]);
  assert.equal(w.state, 'here');
  assert.deepEqual(store.arrived(1, w.hashes[0]), [], 'told once');
});
