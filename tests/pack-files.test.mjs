// Which files of a season pack a season Download keeps (season.js packPlan / packFileEpisodes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { alignEntries } from '../src/anime.js';
import { showKey } from '../src/shows.js';
import { packPlan, packFileEpisodes, folderSeason, episodesIn } from '../src/season.js';
import { packTitle } from '../src/recommend.js';

function ctxOf({ id = 1, title, keys, seasons, entries = [], year = 2013 }) {
  let start = 1;
  const s = seasons.map((count, i) => { const out = { n: i + 1, count, start, first: 1, year: null }; start += count; return out; });
  const e = alignEntries(s, entries.map(([titles, episodes]) => ({ titles, keys: titles.map(showKey), episodes })));
  e.forEach((x, i) => { if (i > 0) x.keys = x.keys.filter((k) => !keys.map(showKey).includes(k)); });
  return { v: 3, type: 'tv', id, title, year, keys: keys.map(showKey), queryTitles: [keys[0]], seasons: s, entries: e };
}
const aot = ctxOf({ title: 'Attack on Titan', keys: ['Shingeki no Kyojin', 'Attack on Titan'], seasons: [25, 12, 22, 28],
  entries: [[['Shingeki no Kyojin'], 25], [['Shingeki no Kyojin Season 2'], 12], [['Shingeki no Kyojin Season 3'], 12],
    [['Shingeki no Kyojin Season 3 Part 2'], 10], [['Shingeki no Kyojin: The Final Season'], 16], [['Shingeki no Kyojin: The Final Season Part 2'], 12]] });
const pad = (n) => String(n).padStart(2, '0');
const video = (name) => /\.(mkv|mp4|avi)$/i.test(name) && !/\bsample\b/i.test(name);

// The file list of "[Anime Time] Attack On Titan (Complete Collection) (S01-S04+OVA+Movies+Junior High)" (geofront, 2026-12-05).
const ROOT = '[Anime Time] Attack On Titan (Complete Collection) (S01-S04+OVA+Movies+Junior High) [BD] [Dual Audio][1080p][HEVC 10bit x265][AAC][Eng Sub]';
const aotPack = [
  ...Array.from({ length: 25 }, (_, i) => `${ROOT}/Attack on Titan Season 1/[Anime Time] Attack on Titan - ${pad(i + 1)}.mkv`),
  ...Array.from({ length: 12 }, (_, i) => `${ROOT}/Attack on Titan Season 2/[Anime Time] Attack on Titan - ${pad(i + 26)}.mkv`),
  ...Array.from({ length: 12 }, (_, i) => `${ROOT}/Attack On Titan Junior High/[Anime Time] Attack on Titan Junior High - ${pad(i + 1)}.mkv`),
  ...Array.from({ length: 8 }, (_, i) => `${ROOT}/Attack On Titan OAD/[Anime Time] Attack on Titan OAD - ${pad(i + 1)}.mkv`),
  `${ROOT}/Attack On Titan Movies/[Anime Time] Attack on Titan Movie  01 - Guren no Yumiya.mkv`,
  `${ROOT}/Attack On Titan Movies/[Anime Time] Attack on Titan Movie  04 - Chronicle.mkv`,
  `${ROOT}/Attack on Titan Season 1/Extras/[Anime Time] Creditless Ending 1.mkv`,
  `${ROOT}/Attack on Titan Season 1/Extras/[Anime Time] Creditless Opening 2.mkv`,
  `${ROOT}/Attack On Titan Junior High/Extras/[Anime Time] Junior High - Creditless Opening.mkv`,
  `${ROOT}/Attack on Titan - FawFaw Subtitles.docx`,
].map((name, index) => ({ name, index, priority: 1 }));
const names = (list, plan) => plan.skip.map((i) => list[i].name.slice(ROOT.length + 1));

test('a season Download from a complete-collection batch keeps that season and nothing else', () => {
  const owned = new Set(Array.from({ length: 13 }, (_, i) => i + 13)); // a range: episodes 1-12 wanted
  const plan = packPlan(aotPack, 1, owned, { ctx: aot, isVideo: video });
  assert.deepEqual([...plan.covered].sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i + 1));
  const off = names(aotPack, plan);
  assert.ok(!off.some((n) => /Season 1\/\[Anime Time\] Attack on Titan - (0\d|1[0-2])\.mkv$/.test(n)), 'the wanted episodes stay on');
  for (const n of ['Attack on Titan Season 1/[Anime Time] Attack on Titan - 13.mkv', 'Attack on Titan Season 2/[Anime Time] Attack on Titan - 26.mkv',
    'Attack On Titan Junior High/[Anime Time] Attack on Titan Junior High - 01.mkv', 'Attack On Titan OAD/[Anime Time] Attack on Titan OAD - 01.mkv',
    'Attack On Titan Movies/[Anime Time] Attack on Titan Movie  04 - Chronicle.mkv', 'Attack on Titan Season 1/Extras/[Anime Time] Creditless Ending 1.mkv',
    'Attack On Titan Junior High/Extras/[Anime Time] Junior High - Creditless Opening.mkv']) assert.ok(off.includes(n), `${n} is switched off`);
  assert.ok(!off.some((n) => n.endsWith('.docx')), 'small non-video files are left alone');
  assert.equal(off.length, 13 + 12 + 12 + 8 + 2 + 3);
});

test('one episode to watch from the batch switches on that file only', () => {
  const plan = packPlan(aotPack, 1, new Set(), { ctx: aot, isVideo: video, only: 13 });
  assert.deepEqual([...plan.covered], [13]);
  assert.ok(aotPack[12].name.endsWith('Season 1/[Anime Time] Attack on Titan - 13.mkv'));
  assert.deepEqual(plan.skip, aotPack.map((f) => f.index).filter((i) => i !== 12));
});

test('a few chosen episodes from the batch switch on those files only (Keep ahead, a restored Continue watching)', () => {
  const plan = packPlan(aotPack, 1, new Set(), { ctx: aot, isVideo: video, only: [13, 14, 99] });
  assert.deepEqual([...plan.covered], [13, 14], 'an episode the batch lacks (99) is simply not covered');
  assert.deepEqual(plan.skip, aotPack.map((f) => f.index).filter((i) => i !== 12 && i !== 13));
  const none = packPlan(aotPack, 1, new Set(), { ctx: aot, isVideo: video, only: [98, 99] });
  assert.deepEqual([[...none.covered], none.skip], [[], []], 'none of them in it: nothing switched off, the caller removes it');
});

test('extras inside a season pack never pass for episodes', () => {
  const R = 'Fringe (2008) Season 1 S01 + Extras (1080p BluRay x265 HEVC 10bit AAC 5.1 Silence)';
  const files = [
    ...Array.from({ length: 20 }, (_, i) => `${R}/Fringe (2008) - S01E${pad(i + 1)} - Title (1080p BluRay x265 Silence).mkv`),
    `${R}/Featurettes/Deciphering the Scene/Ability.mkv`, `${R}/Featurettes/Fringe Pattern Analysis/Power Hungry.mkv`,
    `${R}/Featurettes/'Unusual Side Effects' Gag Reel.mkv`, `${R}/Featurettes/Deleted Scenes/Pilot.mkv`,
  ].map((name, index) => ({ name, index, priority: 1 }));
  const plan = packPlan(files, 1, new Set([1, 2]), { isVideo: video });
  assert.equal(plan.covered.size, 18);
  assert.deepEqual(plan.skip, [0, 1, 20, 21, 22, 23]);
  // A hand-picked pack keeps its extras; only the episodes already here go off.
  assert.deepEqual(packPlan(files, 1, new Set([1, 2]), { isVideo: video, keepOthers: true }).skip, [0, 1]);
  // Naruto's creditless endings are numbered like episodes.
  const N = '[Anime Time] Naruto Complete (001-220 + Movies) [BD] [Dual Audio][1080p][HEVC 10bit x265][AAC][Eng Sub]';
  assert.deepEqual(packFileEpisodes(`${N}/NC/NCED/01 - Wind.mkv`, 1), []);
  assert.deepEqual(packFileEpisodes(`${N}/[Anime Time] Naruto - 001.mkv`, 1), [1]);
  assert.deepEqual(packFileEpisodes('Fruits.Basket.2019.S01.1080p.BluRay-smol/Fruits.Basket.2019.S01.NCED01.Lucky.Ending.1080p.mkv', 1), []);
  assert.deepEqual(packFileEpisodes('Journey to the west 1986/season 1/._journey ep 2.mkv', 1), []);
  assert.deepEqual(packFileEpisodes('Show S03/Show.S03E07.The.Trailer.1080p.mkv', 3), [7], 'an episode named like an extra is still an episode');
  assert.deepEqual(packFileEpisodes('Show Complete/Specials/Show.S00E02.mkv', 1), []);
  assert.deepEqual(packFileEpisodes('Show Complete/Specials/Show.S00E02.mkv', 0), [2], 'season 0 is the specials');
});

test('a pack whose files carry no episode numbers is left whole', () => {
  const files = ['Hamtaro/Hamtaro.mkv', 'Hamtaro/Extras/Opening.mkv'].map((name, index) => ({ name, index, priority: 1 }));
  assert.deepEqual(packPlan(files, 1, new Set(), { isVideo: video }), { covered: new Set(), skip: [], allOwned: false });
});

test('a file without a season of its own takes its folder\'s; sets of seasons name none', () => {
  assert.equal(folderSeason('The.Wire.S02.1080p.BluRay.x265-RARBG/x.mkv'), 2);
  assert.equal(folderSeason('Show Complete/Season 3/x.mkv'), 3);
  assert.equal(folderSeason('Friends S01-S10/x.mkv'), null);
  assert.equal(folderSeason('Journey to the west 1986 season 1 and 2/x.mkv'), null);
  assert.deepEqual(packFileEpisodes('Show S01-S03/Season 2/Show - 05.mkv', 2), [5]);
  assert.deepEqual(packFileEpisodes('Show S01-S03/Season 2/Show - 05.mkv', 1), [], 'season 2\'s episode 5 is not season 1\'s');
  assert.deepEqual(packFileEpisodes('Show S01-S03/Season 2/Show.S02E05.mkv', 1), []);
  const files = ['Show S01-S03/Season 1/Show - 05.mkv', 'Show S01-S03/Season 2/Show - 05.mkv'].map((name, index) => ({ name, index, priority: 1 }));
  assert.deepEqual(packPlan(files, 1, new Set(), { isVideo: video, only: 5 }).skip, [1]);
});

test('spelled-out episode numbers are single episodes, not season packs', () => {
  assert.deepEqual(episodesIn('Man Vs Wild S01EP03 1080p DSCP WEB-DL Multi Audio AAC2.0 x264-TBMovies.mkv', 1), [3]);
  assert.deepEqual(episodesIn('The Simpsons S38 Episode 02 HDTV X 264 NO GROUP', 38), [2]);
  assert.deepEqual(episodesIn('Show S01 Ep 05 720p', 1), [5]);
  assert.equal(packTitle('The Simpsons S38 Episode 02 HDTV X 264 NO GROUP', 38), null);
  assert.equal(packTitle('Show Season 2 Episode 5 1080p', 2), null);
  assert.equal(packTitle('Man Vs Wild S01EP03 1080p', 1), null);
  assert.equal(packTitle('Man Vs Wild S01 1080p DSCP WEB-DL', 1)?.trim(), 'Man Vs Wild');
  assert.equal(packTitle('Show S01 Episodes 1-10 720p', 1)?.trim(), 'Show');
});

test('files numbered only by position read as that episode (Angel Beats kuchikirukia batch)', () => {
  const name = (n) => `Angel Beats! (2010) 1-13 + 2 OVA [BD 1080p Hi10P AAC dual-audio ][kuchikirukia]/${n}. Angel Beats! (2010) [BD 1080p Hi10P AAC dual-audio ][kuchikirukia].mkv`;
  assert.deepEqual(packFileEpisodes(name('01'), 1), [1]);
  assert.deepEqual(packFileEpisodes(name('13'), 1), [13]);
  const ctx = ctxOf({ title: 'Angel Beats!', keys: ['angelbeats'], seasons: [13], year: 2010 });
  assert.deepEqual(packFileEpisodes(name('01'), 1, ctx), [1]);
  assert.deepEqual(packFileEpisodes('Pack/99. Angel Beats! NCOP (for linked mkvs).mkv', 1), []);
  assert.deepEqual(packFileEpisodes('Pack/Angel Beats! OVA 1 (2010) [BD 1080p Hi10P AAC dual-audio ][kuchikirukia].mkv', 1), []);
  assert.deepEqual(packFileEpisodes('Pack/1080p.sample.mkv', 1), []);
});

test('a number in the episode title after a spaced dash is not another episode', () => {
  assert.deepEqual(episodesIn('Breaking Bad (2008) - S02E09 - 4 Days Out (1080p BluRay x265 Silence).mkv', 2), [9]);
  assert.deepEqual(episodesIn('Show - S02E05 - 10 Things I Hate.mkv', 2), [5]);
  assert.deepEqual(episodesIn('Show.S02E01-E03.1080p.mkv', 2), [1, 2, 3]);
  assert.deepEqual(episodesIn('Show S02E01-03 1080p', 2), [1, 2, 3]);
  assert.deepEqual(episodesIn('Show S02E01 - E02 1080p', 2), [1, 2]);
});
