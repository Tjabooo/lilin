// Forgiving search (src/search-forgive.js, src/title-index.js): the searches that found nothing in December 2026
// (from the activity log) land on what was meant. TMDB's answers and the index rows they touch were recorded from the
// real TMDB (tests/fixtures/search-forgive.json), so nothing here goes to the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  cleanQuery, parseEpisodeQuery, resolveEpisode, distance, prefixLength, soundKey, ruleVariants, splitGlued, keyOf,
  fits, namePrefix, createForgivingSearch,
} from '../src/search-forgive.js';
import { createTitleIndex } from '../src/title-index.js';
import { parseCatalogueSearch, mergeCatalogueResults } from '../src/title-search.js';

const fx = JSON.parse(fs.readFileSync(new URL('./fixtures/search-forgive.json', import.meta.url), 'utf8'));

function rig({ rows = fx.rows, known = () => [] } = {}) {
  const asked = [];
  const search = async (text) => {
    const s = parseCatalogueSearch(text);
    asked.push(s.title);
    return mergeCatalogueResults(s, [fx.searches[s.title.toLowerCase()] || []]);
  };
  const index = createTitleIndex({ mode: 'local', rows, known });
  const forgiving = createForgivingSearch({ index,
    showDetails: async (id) => { if (!fx.tv[id]) throw new Error(`no /tv/${id}`); return fx.tv[id]; },
    seasonDetails: async (id, n) => fx.seasons[`${id}/${n}`] || null });
  const fetchItem = async (type, id) => fx.items[`${type}/${id}`] || null;
  const run = async (q, opts = {}) => {
    const out = await forgiving.run(cleanQuery(q), { search, fetchItem, ...opts });
    const ranked = mergeCatalogueResults(parseCatalogueSearch(out.corrected?.text || out.text), [out.items]);
    return { ...out, top: ranked.map((x) => x.title || x.name) };
  };
  return { run, asked, index };
}

test('a query encoded twice is read as typed', () => {
  assert.equal(cleanQuery('one%20piece'), 'one piece');
  assert.equal(cleanQuery('home%20videos'), 'home videos');
  assert.equal(cleanQuery('100% Wolf'), '100% Wolf');
  assert.equal(cleanQuery('  the   office '), 'the office');
  assert.equal(cleanQuery('50%off%'), '50%off%');
});

test('episode jumps are read from the ways people write them', () => {
  const ep = (q) => { const r = parseEpisodeQuery(q); return r && [r.title, r.season, r.episode, r.firm]; };
  assert.deepEqual(ep('Bleach season 2, episode 45'), ['Bleach', 2, 45, true]);
  assert.deepEqual(ep('Initial D season 3, episode 8'), ['Initial D', 3, 8, true]);
  assert.deepEqual(ep('initial d s3e8'), ['initial d', 3, 8, true]);
  assert.deepEqual(ep('Breaking Bad S01E05'), ['Breaking Bad', 1, 5, true]);
  assert.deepEqual(ep('the office s2 e3'), ['the office', 2, 3, true]);
  assert.deepEqual(ep('the office s2 ep 3'), ['the office', 2, 3, true]);
  assert.deepEqual(ep('true detective 1x03'), ['true detective', 1, 3, true]);
  assert.deepEqual(ep('dark season 2 ep 4'), ['dark', 2, 4, true]);
  assert.deepEqual(ep('Breaking Bad säsong 2 avsnitt 3'), ['Breaking Bad', 2, 3, true]);
  assert.deepEqual(ep('one piece episode 1000'), ['one piece', null, 1000, false]);
  assert.deepEqual(ep('dark season 2'), ['dark', 2, null, false]);
  for (const title of ['Mickey 17', 'Apollo 13', 'Se7en', '2x4', 'Ocean’s 11', 'season 2', 'Blade Runner 2049', 'S1m0ne']) assert.equal(parseEpisodeQuery(title), null, title);
});

test('an asked-for episode is found where TMDB has it', () => {
  const bleach = fx.tv[30984];
  assert.deepEqual(resolveEpisode({ season: 2, episode: 45 }, bleach), { season: 2, episode: 45, nth: 45, overflow: null });
  // season 1 has 366: the 380th overall is the 14th of the Thousand-Year Blood War
  assert.deepEqual(resolveEpisode({ season: null, episode: 380 }, bleach), { season: 2, nth: 14 });
  assert.equal(resolveEpisode({ season: 9, episode: 1 }, bleach), null);
  assert.equal(resolveEpisode({ season: 2, episode: 999 }, bleach).overflow, null);
  assert.deepEqual(resolveEpisode({ season: 2, episode: null }, bleach), { season: 2, nth: 1 });
});

test('spelling distance: swaps count once, starts of titles, sounds', () => {
  assert.equal(distance('mikey17', 'mickey17', 2), 1);
  assert.equal(distance('amitvy', 'amityville', 2), 3);
  assert.equal(distance('amitvy', 'amityvillehorror', 2, true), 1);
  assert.equal(prefixLength(), 6);
  assert.equal(distance('abc', 'xyz', 1), 2);
  assert.equal(soundKey('pinochio'), soundKey('pinocchio'));
  assert.equal(soundKey('mikey17'), soundKey('mickey17'));
  assert.equal(namePrefix('The Amityville Horror', 6), 'The Amityville');
  assert.equal(namePrefix('Fullmetal Alchemist: Brotherhood', 9), 'Fullmetal');
  assert.equal(keyOf('The Office'), 'office');
});

test('spelling rules: stuck keys, doubled endings, stray letters, glued words, British spelling', () => {
  const v = (q) => ruleVariants(q).map((r) => r.text);
  assert.ok(v('horrorror').includes('horror'));
  assert.ok(v('breakingbbb').includes('breakingb'));
  assert.ok(v('white nightse').includes('white nights'));
  assert.ok(v('breakingg').includes('breaking'));
  assert.ok(v('onepiece').includes('one piece'));
  assert.ok(v('onepieceb').includes('one piece'));
  assert.ok(v('mickey17').includes('mickey 17'));
  assert.ok(v('Colourful stage').includes('colorful stage'));
  assert.equal(splitGlued('gameofthrones'), 'game of thrones');
  assert.equal(splitGlued('pinochio'), null, 'no "pin och io"');
  assert.deepEqual(v('four hours'), [], 'real words stay');
});

test('a result fits when its name has the typed words (the last may be half typed)', () => {
  assert.ok(fits('hunger gam', { title: 'The Hunger Games' }));
  assert.ok(fits('onepiece', { name: 'One-Piece' }));
  assert.ok(!fits('onepiece', { title: 'Cursed One-Piece' }));
  assert.ok(!fits('breakingg', { name: 'Breaking Bad' }));
});

// Every title search that found nothing (or nothing that fit) in the activity log, and what it finds now.
const LANDS = [
  ['mikey17', 'Mickey 17', 'Mickey 17'],
  ['pinochio', 'Pinocchio', 'Pinocchio'],
  ['abott elementary', 'Abbott Elementary', 'Abbott Elementary'],
  ['the amitvy', 'The Amityville', 'The Amityville Horror'],
  ['onepiece', 'One Piece', 'One Piece'],
  ['onepieceb', 'One Piece', 'One Piece'],
  ['breakingg', 'Breaking', 'Breaking Bad'],
  ['breakingbbb', 'Breaking Bad', 'Breaking Bad'],
  ['horrorror', 'Horror', null],
  ['white nightse', 'White Nights', 'White Nights'],
  ['Colourful stage', 'colorful stage', 'COLORFUL STAGE! The Movie: A Miku Who Can\'t Sing'],
];
for (const [q, fixed, first] of LANDS) {
  test(`"${q}" is searched as "${fixed}"`, async () => {
    const { run } = rig();
    const r = await run(q);
    assert.equal(r.corrected?.text, fixed, JSON.stringify(r.corrected));
    assert.equal(r.corrected.from, q);
    if (first) assert.equal(r.top[0], first);
    assert.ok(r.top.length > 0);
  });
}

// These found their title all along (flcl and marty supreme logged 0 only because the activity log once kept the
// quote search's empty answer instead of the title search's: fixed in c044865); nothing is corrected.
for (const [q, first] of [['mickey17', 'Mickey 17'], ['flcl', 'FLCL'], ['marty supreme', 'Marty Supreme'], ['overgeared', 'Overgeared'],
  ['Horimi', 'Horimiya'], ['eternals', 'Eternals'], ['hunger gam', 'The Hunger Games'], ['one%20piece', 'One Piece']]) {
  test(`"${q}" finds ${first} as typed`, async () => {
    const { run } = rig();
    const r = await run(q);
    assert.equal(r.corrected, undefined);
    assert.equal(r.top[0], first);
  });
}

test('"full metal" also brings the Fullmetal titles TMDB\'s word search misses', async () => {
  const { run } = rig();
  const r = await run('full metal');
  assert.equal(r.corrected, undefined);
  assert.equal(r.top[0], 'Full Metal Jacket');
  assert.ok(r.top.slice(0, 4).includes('Fullmetal Alchemist: Brotherhood'), r.top.join(' | '));
});

test('"eternals" doesn\'t pull in Eternal Sunshine (the typed letters end inside a word)', async () => {
  const { run } = rig();
  const r = await run('eternals');
  assert.ok(!r.top.includes('Eternal Sunshine of the Spotless Mind'), r.top.join(' | '));
});

test('nothing near enough: no correction, the closest known titles instead', async () => {
  const { run } = rig();
  const r = await run('Milosodi');
  assert.equal(r.corrected, undefined);
  assert.equal(r.items.length, 0);
  assert.ok(r.suggestions.length > 0);
  assert.ok(r.suggestions.every((s) => s.title && s.type && s.id));
});

test('"Search for … instead": exact searches as typed', async () => {
  const { run, asked } = rig();
  const r = await run('mikey17', { exact: true });
  assert.equal(r.corrected, undefined);
  assert.deepEqual(asked, ['mikey17']);
});

test('corrections stay bounded: a few TMDB searches at most, then remembered', async () => {
  const { run, asked } = rig();
  await run('Milosodi');
  assert.ok(asked.length <= 5, asked.join(', '));
  const before = asked.length;
  await run('Milosodi');
  assert.equal(asked.length - before, 1, 'the second time only the search as typed');
});

for (const [q, show, season, episode, name] of [
  ['Bleach season 2, episode 45', 'Bleach', 2, 45, 'DEFEND YOU'],
  ['Initial D season 3, episode 8', 'Initial D', 3, 8, 'Fateful Battle of FDs'],
  ['initial d s3e8', 'Initial D', 3, 8, 'Fateful Battle of FDs'],
  ['true detective 1x03', 'True Detective', 1, 3, 'The Locked Room'],
  ['one piece episode 1000', 'One Piece', 21, 1000, null],
  ['breakng bad s1e1', 'Breaking Bad', 1, 1, 'Pilot'],
]) {
  test(`"${q}" offers ${show} S${season} E${episode}`, async () => {
    const { run } = rig();
    const r = await run(q);
    assert.equal(r.episode?.show?.name, show);
    assert.equal(r.episode.season, season);
    assert.equal(r.episode.episode, episode);
    if (name) assert.equal(r.episode.name, name);
    assert.equal(r.top[0], show);
  });
}

test('a typo in an episode jump is corrected and keeps the episode', async () => {
  const { run } = rig();
  const r = await run('breakng bad s1e1');
  assert.equal(r.corrected.query, 'Breaking Bad s1e1');
});

test('an episode the show doesn\'t have says so', async () => {
  const { run } = rig();
  const r = await run('true detective s9e1');
  assert.equal(r.episode.show.name, 'True Detective');
  assert.deepEqual(r.episode.missing, { season: 9, episode: 1 });
});

test('the library and earlier searches are in the index', async () => {
  const { index } = rig({ rows: [], known: () => [{ type: 'tv', id: 42, title: 'Horimiya', year: 2021 }] });
  assert.equal(index.closest('horimya')[0]?.name, 'Horimiya');
  index.learn([{ id: 7, media_type: 'movie', title: 'Mickey 17', vote_count: 4000, popularity: 14 }]);
  assert.equal(index.closest('mikey17')[0]?.name, 'Mickey 17');
  assert.equal(index.closest('ホリミヤ').length, 0);
  index.learn([{ id: 8, media_type: 'tv', name: 'ワンピース', vote_count: 9 }]);
  assert.equal(index.size(), 2, 'names without Latin letters are not indexed');
});

test('a full-size index answers in milliseconds', () => {
  // 100k made-up titles, about the size the TMDB exports give
  const syllables = ['ka', 'ro', 'mi', 'ten', 'sha', 'lor', 'vel', 'qu', 'ist', 'an', 'dor', 'bel'];
  const rows = [];
  let n = 1;
  for (let i = 0; rows.length < 100000; i++) {
    const w = (k) => Array.from({ length: 2 + (k % 3) }, (_, j) => syllables[(k * 7 + j * 5 + i) % syllables.length]).join('');
    rows.push([i % 3 ? 'movie' : 'tv', n++, `${w(i)} ${w(i >> 3)}`, (i % 97) / 3, 2000 + (i % 25)]);
  }
  const index = createTitleIndex({ mode: 'local', rows });
  index.closest('warmup');
  const t0 = performance.now();
  for (const q of ['mikey17', 'abott elementary', 'the amitvy', 'breakingbbb', 'kamiten shalor']) index.closest(q);
  const each = (performance.now() - t0) / 5;
  assert.ok(each < 150, `${each.toFixed(1)} ms a search`);
});
