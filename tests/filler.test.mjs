// Filler guide: reading Anime Filler List (src/filler.js), placing it on TMDB's seasons, Skip filler in Up next
// (public/player-next.js) and the episode tags / Up next line (public/filler.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filler from '../src/filler.js';
import { nextLibraryEpisode } from '../public/player-next.js';
import { kindOf, skipper, seasonCounts, countsText, skippedText, createFiller } from '../public/filler.js';

const DAY = 24 * 60 * 60 * 1000;

// Pages shaped like the site's: an index of links, a heading, summary lines and the episode table.
const index = (entries) => `<html><body><div class="Group"><ul>${entries.map(([slug, name]) => `<li><a href="/shows/${slug}">${name}</a></li>`).join('\n')}</ul></div>
  ${Array.from({ length: 25 }, (_, i) => `<a href="/shows/other-${i}">Other Show ${i}</a>`).join('')}</body></html>`;
const row = (n, cls, label) => `<tr class="${cls} ${n % 2 ? 'odd' : 'even'}" id="eps-${n}"><td class="Number">${n}</td><td class="Title"><a href="/shows/x/ep-${n}">Ep ${n}</a></td><td class="Type"><span>${label}</span></td><td class="Date">2004-01-01</td> </tr>`;
function page(heading, kinds) {
  const label = { manga_canon: 'Manga Canon', 'mixed_canon/filler': 'Mixed Canon/Filler', filler: 'Filler', anime_canon: 'Anime Canon' };
  return `<html><h1>${heading} Filler List</h1><div class="manga_canon"><span class="Label">Manga Canon Episodes:</span><span class="Episodes"><a href="javascript://">1</a></span></div>
    <table class="EpisodeList"><tbody>${kinds.map((k, i) => row(i + 1, k, label[k])).join('\n')}</tbody></table></html>`;
}
const C = 'manga_canon', F = 'filler', M = 'mixed_canon/filler', A = 'anime_canon';

test('filler: the show index keeps names, Japanese names and years apart', () => {
  const list = filler.parseIndex(index([['naruto', 'Naruto'], ['certain-magical-index', 'A Certain Magical Index (Toaru Majutsu No Index)'],
    ['hunter-x-hunter-2011', 'Hunter x Hunter (2011)'], ['kuroko%E2%80%99s-basketball', 'Kuroko&#039;s Basketball']]));
  assert.deepEqual(list.slice(0, 4), [
    { slug: 'naruto', name: 'Naruto', alt: null, year: null },
    { slug: 'certain-magical-index', name: 'A Certain Magical Index', alt: 'Toaru Majutsu No Index', year: null },
    { slug: 'hunter-x-hunter-2011', name: 'Hunter x Hunter', alt: null, year: 2011 },
    { slug: 'kuroko%E2%80%99s-basketball', name: "Kuroko's Basketball", alt: null, year: null },
  ]);
});

test('filler: a page gives filler and mixed spans by episode, anime canon counts as canon', () => {
  const g = filler.parsePage(page('Naruto', [C, C, F, F, M, C, A, F]));
  assert.equal(g.heading, 'Naruto');
  assert.equal(g.last, 8);
  assert.deepEqual(g.filler, [[3, 4], [8, 8]]);
  assert.deepEqual(g.mixed, [[5, 5]]);
  assert.equal(g.canon, 4);
  // No table: the summary lines above it.
  const lines = '<h1>Bleach Filler List</h1><div class="filler"><span class="Label">Filler Episodes:</span><span class="Episodes"><a href="javascript://" onclick="jumpToNum(33);">33</a>, <a href="javascript://">64-109</a></span></div>'
    + '<div class="mixed_canon/filler"><span class="Label">Mixed:</span><span class="Episodes"><a>50</a></span></div>';
  const b = filler.parsePage(lines);
  assert.deepEqual(b.filler, [[33, 33], [64, 109]]);
  assert.deepEqual(b.mixed, [[50, 50]]);
  assert.equal(filler.parsePage('<h1>Nothing</h1>'), null);
});

test('filler: candidates by name, alt name and year; a dated entry is only that year', () => {
  const list = filler.parseIndex(index([['hxh', 'Hunter x Hunter'], ['hxh-2011', 'Hunter x Hunter (2011)'], ['naruto-films', 'Naruto Films'],
    ['naruto', 'Naruto'], ['index', 'A Certain Magical Index (Toaru Majutsu No Index)']]));
  const ctx = (title, year, keys = []) => ({ title, year, keys });
  assert.deepEqual(filler.candidates(list, ctx('Hunter x Hunter', 2011, ['hunterxhunter'])).map((e) => e.slug), ['hxh-2011', 'hxh']);
  assert.deepEqual(filler.candidates(list, ctx('Hunter x Hunter', 1999, ['hunterxhunter'])).map((e) => e.slug), ['hxh']);
  assert.deepEqual(filler.candidates(list, ctx('Naruto', 2002, ['naruto'])).map((e) => e.slug), ['naruto']);
  assert.deepEqual(filler.candidates(list, ctx('Toaru Majutsu no Index', 2008, ['toarumajutsunoindex'])).map((e) => e.slug), ['index']);
  assert.deepEqual(filler.candidates(list, ctx('Frieren', 2023, ['frieren', 'sousounofrieren'])), []);
});

test('filler: absolute spans land on TMDB seasons, numbered per season or counting on (One Piece)', () => {
  const perSeason = [{ n: 1, start: 1, count: 10, first: 1 }, { n: 2, start: 11, count: 10, first: 1 }];
  assert.deepEqual(filler.onSeasons([[3, 4], [9, 12], [25, 26]], perSeason), [[1, 3, 4], [1, 9, 10], [2, 1, 2], [2, 15, 16]]);
  const countingOn = [{ n: 20, start: 1, count: 891, first: 1 }, { n: 21, start: 892, count: 197, first: 892 }];
  assert.deepEqual(filler.onSeasons([[895, 896]], countingOn), [[21, 895, 896]]);
  assert.deepEqual(filler.onSeasons([[5, 6]], []), [[1, 5, 6]]);
});

function serve(routes) {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    const body = routes[url];
    if (body instanceof Error) throw body;
    return body == null ? new Response('', { status: 404 }) : new Response(body, { status: 200 });
  };
  return { fetch, calls };
}
const SITE = filler.SITE;
const ctxOf = (over = {}) => ({ type: 'tv', id: 46260, title: 'Naruto', year: 2002, keys: ['naruto'], at: 1, ttl: 30 * DAY,
  seasons: [{ n: 1, start: 1, count: 4, first: 1 }, { n: 2, start: 5, count: 4, first: 1 }], ...over });

test('filler: learn reads the index once, checks the page heading, caches, and attach puts it on library shows', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'filler-'));
  const site = serve({
    [`${SITE}/shows`]: index([['blue-lock', 'Naruto'], ['naruto', 'Naruto']]), // the first link is a wrong one (the site has some)
    [`${SITE}/shows/blue-lock`]: page('Blue Lock', [C, C]),
    [`${SITE}/shows/naruto`]: page('Naruto', [C, C, F, F, M, C, F, C]),
  });
  filler.initFiller({ cacheDir: dir, fetch: site.fetch, gap: 0 });
  const ctx = ctxOf();
  const entry = await filler.learn(ctx, { now: 1000 });
  assert.equal(entry.slug, 'naruto');
  assert.deepEqual(filler.guideOf(ctx), { filler: [[1, 3, 4], [2, 3, 3]], mixed: [[2, 1, 1]], url: `${SITE}/shows/naruto` });
  // Cached: a second ask reads nothing.
  const before = site.calls.length;
  await filler.learn(ctx, { now: 2000 });
  assert.equal(site.calls.length, before);
  const shows = [{ id: 'a', anime: true, tmdbId: 46260 }, { id: 'b', anime: false, tmdbId: 1 }, { id: 'c', anime: true, tmdbId: 9 }];
  filler.attach(shows, (type, id) => (id === 46260 ? ctx : null), { now: 3000 });
  assert.deepEqual(shows[0].fillerGuide.filler, [[1, 3, 4], [2, 3, 3]]);
  assert.equal(shows[1].fillerGuide, undefined);
  assert.equal(shows[2].fillerGuide, undefined);
  // Saved to CACHE_DIR/filler.json and read back on the next start.
  await new Promise((ok) => setTimeout(ok, 700));
  filler.initFiller({ cacheDir: dir, fetch: async () => { throw new Error('offline'); }, gap: 0 });
  assert.deepEqual(filler.guideOf(ctx).mixed, [[2, 1, 1]]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('filler: a show the site lacks is a miss for a week; a list far longer than the show is another show', async () => {
  const site = serve({ [`${SITE}/shows`]: index([['naruto', 'Naruto']]), [`${SITE}/shows/naruto`]: page('Naruto', Array(200).fill(F)) });
  filler.initFiller({ fetch: site.fetch, gap: 0 });
  const tiny = ctxOf(); // 8 episodes on TMDB, 200 on the list
  assert.equal((await filler.learn(tiny, { now: 1000 })).miss, true);
  assert.equal(filler.guideOf(tiny), null);
  const calls = site.calls.length;
  await filler.learn(tiny, { now: 1000 + 6 * DAY });
  assert.equal(site.calls.length, calls, 'asked again only after a week');
  const frieren = ctxOf({ id: 2, title: 'Frieren', keys: ['frieren'] });
  assert.equal((await filler.learn(frieren, { now: 1000 })).miss, true);
});

test('filler: the site being down stores nothing, keeps what was known and waits an hour', async () => {
  const site = serve({ [`${SITE}/shows`]: new Error('down') });
  filler.initFiller({ fetch: site.fetch, gap: 0 });
  const ctx = ctxOf();
  assert.equal(await filler.learn(ctx, { now: 1000 }), null);
  const calls = site.calls.length;
  assert.equal(await filler.learn(ctx, { now: 1000 + 60 * 1000 }), null);
  assert.equal(site.calls.length, calls);
  filler.initFiller({ enabled: false, fetch: site.fetch });
  assert.equal(await filler.learn(ctx), null);
  assert.equal(filler.guideOf(ctx), null);
});

test('filler: airing shows are read again after a week, finished ones after two months', async () => {
  let fillerAt = 3;
  const site = { fetch: async (url) => new Response(url.endsWith('/shows') ? index([['naruto', 'Naruto']]) : page('Naruto', [C, C, C, C, C, C, C, C].map((k, i) => (i + 1 === fillerAt ? F : k)))) };
  filler.initFiller({ fetch: site.fetch, gap: 0 });
  const airing = ctxOf({ ttl: 2 * DAY });
  await filler.learn(airing, { now: 0 });
  assert.deepEqual(filler.guideOf(airing).filler, [[1, 3, 3]]);
  fillerAt = 4;
  await filler.learn(airing, { now: 8 * DAY });
  assert.deepEqual(filler.guideOf(airing).filler, [[1, 4, 4]]);
  const done = ctxOf({ id: 7 });
  await filler.learn(done, { now: 0 });
  fillerAt = 5;
  await filler.learn(done, { now: 30 * DAY });
  assert.deepEqual(filler.guideOf(done).filler, [[1, 4, 4]], 'a finished show isn’t read again within two months');
});

// ---- Up next ----
const ep = (id, season, episode) => ({ id, show: 'naruto', title: 'Naruto', season, episode, file: `${id}.mp4` });
const guide = { filler: [[1, 3, 4], [1, 10, 12], [2, 1, 1]], mixed: [[1, 6, 6]] };
const shows = [{ id: 'naruto', fillerGuide: guide, seasons: [{ number: 1, total: 12, first: 1 }, { number: 2, total: 10, first: 1 }] }];
const skip = skipper(guide, true);

test('Skip filler: Up next passes over filler episodes, here or not, and says how many', () => {
  const lib = [ep('e2', 1, 2), ep('e3', 1, 3), ep('e5', 1, 5), ep('e6', 1, 6), ep('e7', 1, 7)];
  const playing = { kind: 'lib', id: 'e2' };
  const next = nextLibraryEpisode(playing, lib, shows, [], { skip });
  assert.equal(next.id, 'e5');
  assert.equal(next.skipped, 2);
  // Mixed episodes play.
  assert.equal(nextLibraryEpisode({ kind: 'lib', id: 'e5' }, lib, shows, [], { skip }).id, 'e6');
  assert.equal(nextLibraryEpisode({ kind: 'lib', id: 'e5' }, lib, shows, [], { skip }).skipped, undefined);
  // Off: the very next one, filler or not.
  assert.equal(nextLibraryEpisode(playing, lib, shows, [], { skip: null }).id, 'e3');
  assert.equal(nextLibraryEpisode(playing, lib, shows).id, 'e3');
  // The canon episode after the filler isn't here: nothing (a missing canon episode is never skipped).
  assert.equal(nextLibraryEpisode(playing, [ep('e2', 1, 2), ep('e7', 1, 7)], shows, [], { skip }), null);
});

test('Skip filler: across the end of a season, and on TMDB numbering that counts on', () => {
  const lib = [ep('e9', 1, 9), ep('s2e2', 2, 2)];
  const next = nextLibraryEpisode({ kind: 'lib', id: 'e9' }, lib, shows, [], { skip });
  assert.equal(next.id, 's2e2');
  assert.equal(next.skipped, 4);
  // One Piece style: season 21 is 892-1088 and season 22 starts at 1089.
  const op = { filler: [[21, 1088, 1088], [22, 1089, 1089]] };
  const opShows = [{ id: 'naruto', seasons: [{ number: 21, total: 197, first: 892 }, { number: 22, total: 50, first: 1089 }] }];
  const opLib = [ep('a', 21, 1087), ep('b', 22, 1090)];
  const n = nextLibraryEpisode({ kind: 'lib', id: 'a' }, opLib, opShows, [], { skip: skipper(op, true) });
  assert.equal(n.id, 'b');
  assert.equal(n.skipped, 2);
  // Someone else's copy on the server counts, as without Skip filler.
  const server = nextLibraryEpisode({ kind: 'lib', id: 'e2' }, [ep('e2', 1, 2)], shows, [ep('srv5', 1, 5)], { skip });
  assert.equal(server.id, 'srv5');
  assert.equal(server.fromServer, true);
  assert.equal(server.skipped, 2);
});

test('filler UI: kinds, counts and lines', () => {
  assert.equal(kindOf(guide, 1, 3), 'filler');
  assert.equal(kindOf(guide, 1, 6), 'mixed');
  assert.equal(kindOf(guide, 1, 7), null);
  assert.equal(kindOf(null, 1, 3), null);
  assert.equal(skipper(guide, false), null);
  assert.equal(skipper({ filler: [], mixed: [[1, 1, 1]] }, true), null);
  assert.deepEqual(seasonCounts(guide, 1), { filler: 5, mixed: 1 });
  assert.equal(countsText(seasonCounts(guide, 1)), '5 filler · 1 mixed');
  assert.equal(countsText(seasonCounts(guide, 3)), 'No filler this season');
  assert.equal(skippedText(1), 'Skipping 1 filler episode');
  assert.equal(skippedText(3), 'Skipping 3 filler episodes');
  assert.equal(skippedText(0), '');
});

test('filler UI: nextOptions and Continue watching follow the person’s switch and the playing show', () => {
  let settings = { skipFiller: 'play' };
  const library = [ep('e2', 1, 2), ep('e3', 1, 3)];
  const ui = createFiller({ h: () => null, cachedFor: async () => ({}), prefs: () => settings, saveMe: async () => {}, toggle: () => null,
    shows: () => shows, library: () => library });
  assert.equal(ui.nextOptions({ id: 'e2' }).skip, null);
  assert.equal(ui.skips(ep('e3', 1, 3)), false);
  settings = { skipFiller: 'skip' };
  assert.equal(typeof ui.nextOptions({ id: 'e2' }).skip, 'function');
  assert.equal(ui.nextOptions({ id: 'gone' }).skip, null);
  assert.equal(ui.skips(ep('e3', 1, 3)), true);
  assert.equal(ui.skips(ep('e5', 1, 5)), false);
});
