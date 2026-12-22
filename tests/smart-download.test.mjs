// The unified Download command: profiles, limits, films, season packs with owned episodes switched
// off, missing-only fallback and plain-language outcomes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickBest, languageFit } from '../src/recommend.js';
import { parseTpb } from '../src/torrents.js';
import { startSmartJob, smartJob } from '../src/smart-download.js';

import { parseName } from '../src/release-name.js';
const GB = 1024 ** 3;
let n = 0;
const results = (rows) => parseTpb(rows.map(([name, seeders, size = 2 * GB]) => ({
  info_hash: (++n).toString(16).padStart(40, '0'), name, seeders, leechers: 0, size, category: '207', status: 'member',
})), 'all');
const pick = (rows, want) => pickBest(results(rows), want, parseName).pick?.name ?? null;
const film = { type: 'movie', title: 'Dune', year: 2021 };
const wait = async (id) => {
  for (let i = 0; i < 400 && smartJob(id).state === 'running'; i++) await new Promise((r) => setTimeout(r, 5));
  return smartJob(id);
};
const aired = (count) => async () => ({ episodes: Array.from({ length: count }, (_, i) => ({ episode: i + 1, aired: true })) });
const owned = (list, queued = []) => { const s = new Set(list); s.queued = new Set(queued); return s; };

// ---------- ranking ----------
const dune = [
  ['Dune.2021.2160p.UHD.BluRay.REMUX.HDR.HEVC', 400, 70 * GB],
  ['Dune.2021.2160p.WEB-DL.HDR.x265', 300, 18 * GB],
  ['Dune.2021.1080p.BluRay.x264', 900, 9 * GB],
  ['Dune.2021.1080p.WEB.x265', 300, 1.9 * GB],
  ['Dune.2021.720p.WEB.x264', 1200, 1.2 * GB],
];
test('Balanced favours a sensible 1080p, Best the 4K encode (the remux only by hand), Save Space a compact copy', () => {
  assert.equal(pick(dune, { ...film, profile: 'balanced' }), 'Dune.2021.1080p.BluRay.x264');
  assert.equal(pick(dune, { ...film, profile: 'best' }), 'Dune.2021.2160p.WEB-DL.HDR.x265', 'Oliver 2026-12-15: no remux on its own');
  assert.equal(pick(dune, { ...film, profile: 'best', remuxOk: true }), 'Dune.2021.2160p.UHD.BluRay.REMUX.HDR.HEVC');
  assert.equal(pick(dune, { ...film, profile: 'save' }), 'Dune.2021.1080p.WEB.x265');
  assert.equal(pick(dune.slice(0, 3), { ...film, profile: 'save' }), 'Dune.2021.1080p.BluRay.x264', 'nothing compact: the smallest sensible one');
});

test('size limit and free space are hard limits with a plain reason', () => {
  assert.equal(pick(dune, { ...film, profile: 'best', maxBytes: 10 * GB }), 'Dune.2021.1080p.BluRay.x264');
  const tooBig = pickBest(results(dune.slice(0, 2)), { ...film, maxBytes: 8 * GB }, parseName);
  assert.equal(tooBig.pick, null); assert.match(tooBig.why, /larger than your 8 GB limit/);
  const full = pickBest(results(dune), { ...film, freeBytes: 0.5 * GB }, parseName);
  assert.equal(full.pick, null); assert.match(full.why, /Not enough free space/);
  assert.equal(pick(dune, { ...film, freeBytes: 2 * GB }), 'Dune.2021.1080p.WEB.x265', 'never a release that exceeds the space left');
});

test('dubbed-only releases in another language are passed over; a wanted language is preferred', () => {
  const rows = [['Dune.2021.1080p.FRENCH.BluRay.x264', 5000, 9 * GB], ['Dune.2021.1080p.BluRay.x264', 60, 9 * GB]];
  assert.equal(pick(rows, film), 'Dune.2021.1080p.BluRay.x264');
  assert.equal(pick(rows, { ...film, audioLang: 'fr' }), 'Dune.2021.1080p.FRENCH.BluRay.x264');
  assert.equal(pick(rows.slice(0, 1), film), 'Dune.2021.1080p.FRENCH.BluRay.x264', 'only a dub exists: better than nothing');
  assert.equal(languageFit('The.Good.German.2006.1080p.BluRay'), 1, 'a title word is not a language tag');
  assert.equal(languageFit('Dune.2021.MULTi.1080p', 'sv'), 1.5);
});

test('a season pack is judged per episode against the size limit and by its real disk use', () => {
  const show = { type: 'tv', title: 'Severance', season: 2, episodes: 10, missing: 10 };
  const rows = [['Severance.S02.2160p.WEB', 300, 80 * GB], ['Severance.S02.1080p.WEB', 200, 25 * GB]];
  // remuxOk (Upgrade quality, by hand): 4K episodes are fair game. By default a show stays 1080p (overShowCap).
  assert.equal(pick(rows, { ...show, profile: 'best', remuxOk: true }), 'Severance.S02.2160p.WEB');
  assert.equal(pick(rows, { ...show, profile: 'best' }), 'Severance.S02.1080p.WEB', 'a show stays 1080p unless the season is 4K');
  assert.equal(pick(rows, { ...show, profile: 'best', prefer: '2160p' }), 'Severance.S02.2160p.WEB', 'a 4K season keeps going in 4K');
  assert.equal(pick(rows, { ...show, profile: 'best', remuxOk: true, maxBytes: 4 * GB }), 'Severance.S02.1080p.WEB', '8 GB an episode is over a 4 GB limit');
  assert.equal(pick(rows, { ...show, profile: 'best', remuxOk: true, missing: 2, freeBytes: 20 * GB }), 'Severance.S02.2160p.WEB', 'owned episodes are switched off, so 2 of 10 count');
});

test('complete-series bundles and other seasons are never taken for a season pack', () => {
  const show = { type: 'tv', title: 'Severance', season: 2 };
  assert.equal(pick([['Severance.Complete.Series.S01-S02.1080p', 900], ['Severance.S01.1080p', 900]], show), null);
});

// ---------- films ----------
const filmDeps = (extra = {}) => ({
  parseName, searchTorrents: async () => ({ results: results(dune) }), addDownload: async () => ({ existing: false }), ...extra,
});
test('Download on a film you have, or one already downloading, queues nothing', async () => {
  for (const [have, outcome] of [['library', 'have'], ['server', 'have'], ['downloading', 'queued']]) {
    let searched = 0;
    const job = await wait(startSmartJob({ ...film, title: `Dune ${have}`, want: {} }, filmDeps({
      filmHave: async () => have, searchTorrents: async () => { searched++; return { results: [] }; },
    })));
    assert.equal(job.outcome, outcome); assert.equal(searched, 0);
  }
});

test('a film downloads the profile’s pick in one step and records what was chosen', async () => {
  const added = [];
  const job = await wait(startSmartJob({ ...film, want: { profile: 'balanced' } }, filmDeps({ addDownload: async (d) => { added.push(d); } })));
  assert.equal(job.outcome, 'started'); assert.equal(added.length, 1);
  assert.equal(added[0].name, 'Dune.2021.1080p.BluRay.x264'); assert.equal(added[0].mediaType, 'movie');
});

test('no suitable film release explains why and never substitutes another title', async () => {
  const added = [];
  const job = await wait(startSmartJob({ type: 'movie', title: 'Arrival', year: 2016, want: {} }, filmDeps({
    searchTorrents: async () => ({ results: results([['Arrival.Of.The.Dead.2016.1080p', 900], ['Arrivals.2016.1080p', 900]]) }),
    addDownload: async (d) => added.push(d),
  })));
  assert.equal(job.outcome, 'none'); assert.match(job.message, /No release clearly matches/); assert.equal(added.length, 0);
});

test('a release qBittorrent rejected is not picked again by the next Download', async () => {
  const tried = [], heat = results([['Heat.1995.1080p.BluRay', 900, 9 * GB], ['Heat.1995.1080p.WEB', 40, 6 * GB]]);
  const deps = filmDeps({
    searchTorrents: async () => ({ results: heat }),
    addDownload: async ({ name }) => { tried.push(name); if (name === 'Heat.1995.1080p.BluRay') throw Error('qBittorrent couldn’t use that link.'); },
  });
  const first = await wait(startSmartJob({ type: 'movie', title: 'Heat', year: 1995, want: {} }, deps));
  assert.equal(first.state, 'failed'); assert.match(first.message, /couldn’t use that link/);
  const second = await wait(startSmartJob({ type: 'movie', title: 'Heat', year: 1995, want: {} }, deps));
  assert.equal(second.outcome, 'started'); assert.deepEqual(tried, ['Heat.1995.1080p.BluRay', 'Heat.1995.1080p.WEB']);
});

test('a release that failed only because qBittorrent was down is picked again once it is back', async () => {
  // 2026-11-2x: "qBittorrent has temporarily blocked sign-ins" put each film's best release out of reach for six hours.
  const tried = [], ronin = results([['Ronin.1998.1080p.BluRay', 900, 9 * GB], ['Ronin.1998.1080p.WEB', 40, 6 * GB]]);
  let down = true;
  const deps = filmDeps({
    searchTorrents: async () => ({ results: ronin }),
    addDownload: async ({ name }) => {
      tried.push(name);
      if (down) throw Object.assign(Error('qBittorrent has temporarily blocked sign-ins after too many failed attempts.'), { status: 502 });
    },
  });
  const first = await wait(startSmartJob({ type: 'movie', title: 'Ronin', year: 1998, want: {} }, deps));
  assert.equal(first.state, 'failed');
  down = false;
  const second = await wait(startSmartJob({ type: 'movie', title: 'Ronin', year: 1998, want: {} }, deps));
  assert.equal(second.outcome, 'started'); assert.deepEqual(tried, ['Ronin.1998.1080p.BluRay', 'Ronin.1998.1080p.BluRay']);
});

test('search sites that never answer fail the command with a retryable message', async () => {
  const job = await wait(startSmartJob({ type: 'movie', title: 'Offline', year: 2000, want: {} }, filmDeps({
    sleep: async () => {}, searchTorrents: async () => { throw Error('ETIMEDOUT'); },
  })));
  assert.equal(job.state, 'failed'); assert.match(job.message, /aren’t answering/);
});

// ---------- seasons ----------
const pack = (name, size = 20 * GB) => results([[name, 300, size]]);
const seasonDeps = (extra = {}) => ({
  parseName, seasonEpisodes: aired(8), haveEpisodes: async () => owned([]),
  searchTorrents: async (q) => ({ results: /E\d/.test(q) ? [] : pack('Severance.S02.1080p.WEB') }),
  addDownload: async () => ({ existing: false }), ...extra,
});

test('nothing owned: one season pack, nothing else', async () => {
  const added = [];
  const job = await wait(startSmartJob({ type: 'tv', title: 'Severance', season: 2, want: {} }, seasonDeps({
    addDownload: async (d) => { added.push(d.name); return { existing: false }; },
  })));
  assert.deepEqual(added, ['Severance.S02.1080p.WEB']); assert.equal(job.outcome, 'started');
  assert.match(job.message, /8 episodes on the way/);
});

test('partly owned: the pack is added with owned episodes switched off, and gaps are filled one by one', async () => {
  const added = [], trims = [];
  const job = await wait(startSmartJob({ type: 'tv', title: 'Severance', season: 2, want: {} }, seasonDeps({
    haveEpisodes: async () => owned([1, 2, 3]),
    searchTorrents: async (q) => ({ results: q === 'Severance S02E08' ? results([['Severance.S02E08.1080p.WEB', 50, 2 * GB]])
      : /E\d/.test(q) ? [] : pack('Severance.S02.1080p.WEB') }),
    addDownload: async (d) => { added.push(d.name); return { existing: false }; },
    trimPack: async (link, season, have) => { trims.push([season, [...have].sort()]); return { covered: new Set([1, 2, 3, 4, 5, 6, 7]), skipped: 3 }; },
  })));
  assert.deepEqual(trims, [[2, [1, 2, 3]]]);
  assert.deepEqual(added, ['Severance.S02.1080p.WEB', 'Severance.S02E08.1080p.WEB'], 'E08 is not in the pack, so it comes on its own');
  assert.deepEqual(job.added[0].episodes, [4, 5, 6, 7]); assert.equal(job.added[0].skipped, 3);
  assert.equal(job.outcome, 'started'); assert.match(job.message, /5 episodes on the way/);
});

test('a pack with nothing new is removed again and the missing episodes come one by one', async () => {
  const removed = [], added = [];
  const job = await wait(startSmartJob({ type: 'tv', title: 'Severance', season: 2, want: {} }, seasonDeps({
    seasonEpisodes: aired(4), haveEpisodes: async () => owned([1]),
    searchTorrents: async (q) => {
      const ep = /S02E0(\d)/.exec(q)?.[1];
      return { results: ep ? results([[`Severance.S02E0${ep}.1080p.WEB`, 40, 2 * GB]]) : /E\d|x\d/.test(q) ? [] : pack('Severance.S02.1080p.WEB') };
    },
    addDownload: async (d) => { added.push(d.name); return { existing: false }; },
    trimPack: async () => ({ covered: new Set([1]), skipped: 0 }), removePack: async (link) => removed.push(link),
  })));
  assert.equal(removed.length, 1);
  assert.deepEqual(added.slice(1), ['Severance.S02E02.1080p.WEB', 'Severance.S02E03.1080p.WEB', 'Severance.S02E04.1080p.WEB']);
  assert.equal(job.outcome, 'started');
});

test('someone else’s existing pack is joined, never trimmed', async () => {
  let trimmed = 0;
  const job = await wait(startSmartJob({ type: 'tv', title: 'Severance', season: 2, want: {} }, seasonDeps({
    haveEpisodes: async () => owned([1]), addDownload: async () => ({ existing: true }), trimPack: async () => { trimmed++; return null; },
  })));
  assert.equal(trimmed, 0); assert.equal(job.outcome, 'started');
});

test('a complete or fully queued season says so and queues nothing', async () => {
  let searches = 0;
  const deps = (have) => seasonDeps({ seasonEpisodes: aired(3), haveEpisodes: async () => have, searchTorrents: async () => { searches++; return { results: [] }; } });
  assert.match((await wait(startSmartJob({ type: 'tv', title: 'Done Show', season: 1, want: {} }, deps(owned([1, 2, 3]))))).message, /ready to watch/);
  assert.match((await wait(startSmartJob({ type: 'tv', title: 'Busy Show', season: 1, want: {} }, deps(owned([1, 2, 3], [3]))))).message, /The rest are on their way/);
  assert.equal(searches, 0);
});

test('nothing found anywhere names the missing episodes', async () => {
  const job = await wait(startSmartJob({ type: 'tv', title: 'Lost Media', season: 1, want: {} }, seasonDeps({
    seasonEpisodes: aired(3), searchTorrents: async () => ({ results: [] }),
  })));
  assert.equal(job.outcome, 'none'); assert.match(job.message, /E01, E02, E03/);
  assert.deepEqual(job.unavailable.map((u) => u.episode), [1, 2, 3]);
});

test('Retry unavailable (chosen episodes) never downloads a whole pack and skips what arrived meanwhile', async () => {
  const queries = [];
  const job = await wait(startSmartJob({ type: 'tv', title: 'Severance', season: 2, episodes: [6, 7], want: {} }, seasonDeps({
    haveEpisodes: async () => owned([7]),
    searchTorrents: async (q) => { queries.push(q); return { results: results([[`${q.replace(/ /g, '.')}.1080p.WEB`, 40, 2 * GB]]) }; },
  })));
  // (A season pack may be looked up for the one episode left, as a stand-by: smart-download.js, oneEpisode.)
  assert.ok(queries.filter((q) => /E\d|\dx\d/.test(q)).every((q) => /E06|2x06/.test(q))); assert.equal(job.outcome, 'started');
  assert.deepEqual(job.added.map((a) => [a.episode, Boolean(a.pack)]), [[6, false]]);
});

// ---------- picture quality and Upgrade quality ----------
const house = [
  ['House.S03.1080p.BluRay.REMUX.AVC.DTS.5.1-NOGRP', 20, 174.8 * GB],
  ['House.S03.1080p.BluRay.x264-SHORTBREHD', 20, 77.4 * GB],
  ['House, M.D. Season 3 S03 (1080p Bluray x265 AAC 5.1 Joy)[UTR]', 213, 8.1 * GB],
];
const houseWant = { type: 'tv', title: 'House', season: 3, episodes: 24, missing: 24 };
test('Best Quality ranks by picture, not popularity: remux, then a solid BluRay, then a tiny popular encode', () => {
  assert.equal(pick(house, { ...houseWant, profile: 'best', remuxOk: true }), 'House.S03.1080p.BluRay.REMUX.AVC.DTS.5.1-NOGRP');
  assert.equal(pick(house.slice(1), { ...houseWant, profile: 'best' }), 'House.S03.1080p.BluRay.x264-SHORTBREHD');
});
test('Best Quality for shows (the default): a solid Blu-ray encode over a remux, never a starved web re-encode', () => {
  assert.equal(pick(house, { ...houseWant, profile: 'best' }), 'House.S03.1080p.BluRay.x264-SHORTBREHD', 'no 175 GB remux while a solid encode exists');
  // House S05E15 (2026-12-16): Balanced took RxB's 2.5 Mbit/s pack; BRAVERY's 9 seeders were under the 10-seeder floor.
  const s05 = [
    ['House.S05.1080p.BluRay.REMUX.AVC.DTS.5.1-NOGRP', 22, 184.2 * GB],
    ['House.S05.1080p.BluRay.x264-BRAVERY', 9, 84.4 * GB],
    ['House.S05.1080p.AMZN.WEBRip.AAC5.1.x265-RxB', 61, 20.2 * GB],
    ['House S05 WEBRip 1080p HEVC AAC ITA ENG SUB ITA ENG - Lullozzo', 24, 22.2 * GB],
  ];
  const s05Want = { type: 'tv', title: 'House', season: 5, episodes: 24, missing: 2, profile: 'best', runtime: 44 };
  assert.equal(pick(s05, s05Want), 'House.S05.1080p.BluRay.x264-BRAVERY', 'keep-ahead: nobody waits, so 9 seeders do');
  assert.equal(pick(s05, { ...s05Want, cold: true }), 'House.S05.1080p.AMZN.WEBRip.AAC5.1.x265-RxB', 'a first watch keeps the 10-seeder floor; the remux still steps aside');
  assert.equal(pick(s05, { ...s05Want, freeBytes: 300 * GB }), 'House.S05.1080p.AMZN.WEBRip.AAC5.1.x265-RxB', 'a nearly full drive: Balanced');
});

// Real search results, seeders and sizes (2026-11-08). Each of these went wrong, or nearly did.
const best = (title, season, episodes, rows, over = {}) => pick(rows,
  { type: 'tv', title, season, episodes, missing: episodes, profile: 'best', ...over });
test('Best Quality: a remux beats a popular small encode, even with fewer seeders', () => {
  assert.equal(best('House', 6, 22, [
    ['House.S06.1080p.BluRay.REMUX.VC-1.DTS-HD.MA.5.1-NOGRP', 29, 182 * GB],
    ['House.S06.1080p.AMZN.WEBRip.AAC5.1.x265-RxB', 54, 17.1 * GB],
    ['House, M.D. Season 6 S06 (1080p Bluray x265 AAC 5.1 Joy)[UTR]', 204, 7.7 * GB],
  ]), 'House.S06.1080p.BluRay.REMUX.VC-1.DTS-HD.MA.5.1-NOGRP');
});
test('Best Quality: a solid encode that plays directly beats a VC-1 remux; an H.264 remux beats it', () => {
  const s07 = [
    ['House.S07.1080p.BluRay.REMUX.VC-1.DTS-HD.MA.5.1-NOGRP', 23, 181.4 * GB],
    ['House.S07.1080p.BluRay.X264-MIXED', 13, 75.3 * GB],
    ['House.S07.1080p.AMZN.WEBRip.AAC5.1.x265-RxB', 55, 17.7 * GB],
  ];
  assert.equal(best('House', 7, 23, s07), 'House.S07.1080p.BluRay.X264-MIXED');
  assert.equal(best('House', 7, 23, [['House.S07.1080p.BluRay.REMUX.AVC.DTS.5.1-NOGRP', 23, 150 * GB], ...s07], { remuxOk: true }), 'House.S07.1080p.BluRay.REMUX.AVC.DTS.5.1-NOGRP');
  assert.equal(best('House', 7, 23, [['House.S07.1080p.BluRay.REMUX.AVC.DTS.5.1-NOGRP', 23, 150 * GB], ...s07]), 'House.S07.1080p.BluRay.X264-MIXED', 'by default a show takes the solid encode');
});
test('3D, AI upscales and disc images are never picked while a normal copy exists, in any profile', () => {
  const s03 = [
    ['Breaking Bad. S03. 2008  2160P.Ai Upscaled.BluRay.60FPS.H265.SDR.DTS5.1_Marjen', 95, 187.3 * GB],
    ['Breaking.Bad.S03.1080p.3D.FULL-SBS.HEVC.SBS-SUB.ENG-HUN.iFA-AI3D', 300, 102.4 * GB],
    ['Breaking.Bad.S03.COMPLETE.BLURAY.BDMV-GROUP', 300, 180 * GB],
    ['Breaking.Bad.S03.1080p.BluRay.X264-7SinS', 23, 42.6 * GB],
  ];
  for (const profile of ['best', 'balanced', 'save']) assert.equal(best('Breaking Bad', 3, 13, s03, { profile }), 'Breaking.Bad.S03.1080p.BluRay.X264-7SinS', profile);
  assert.equal(best('Breaking Bad', 3, 13, s03.slice(1, 2)), s03[1][0], 'nothing else exists: better than nothing');
});
test('Best Quality: seeders only settle near-ties, and a dead release still loses to a healthy one', () => {
  assert.equal(best('House', 6, 22, [['House.S06.1080p.BluRay.x264-A', 8, 70 * GB], ['House.S06.1080p.BluRay.x264-B', 400, 70 * GB]]), 'House.S06.1080p.BluRay.x264-B');
  assert.equal(best('House', 6, 22, [['House.S06.1080p.BluRay.REMUX.AVC-A', 3, 150 * GB], ['House.S06.1080p.BluRay.x264-B', 40, 70 * GB]]), 'House.S06.1080p.BluRay.x264-B');
});
test('Best Quality: a solid 720p beats a starved 1080p, but not a decent one, and says nothing about "nothing better"', () => {
  const bd720 = ['House.S06.720p.BluRay.x264-GRP', 30, 44 * GB];
  assert.equal(best('House', 6, 22, [bd720, ['House.S06.1080p.WEBRip.x265-Joy', 500, 6 * GB]]), bd720[0]);
  assert.equal(best('House', 6, 22, [bd720, ['House.S06.1080p.BluRay.x264-GRP', 30, 70 * GB]]), 'House.S06.1080p.BluRay.x264-GRP');
  const res = pickBest(results([bd720, ['House.S06.1080p.WEBRip.x265-Joy', 500, 6 * GB]]), { type: 'tv', title: 'House', season: 6, episodes: 22, missing: 22, profile: 'best' }, parseName);
  assert.equal(res.why, null);
});
test('Best Quality: "ENG" in a name earns nothing when English is wanted, but a dub still loses', () => {
  const rows = [['Breaking Bad S03 Complete 1080p ENG-ITA MultiSub x264 BluRay', 18, 34.5 * GB], ['Breaking Bad (2008) S03 (1080p x265 10bit BD DTS-HD MA 5.1) [Prof]', 150, 59.7 * GB]];
  assert.equal(best('Breaking Bad', 3, 13, rows, { audioLang: 'en' }), rows[1][0]);
  assert.equal(best('Breaking Bad', 3, 13, [['Breaking.Bad.S03.1080p.BluRay.x264.FRENCH-X', 200, 70 * GB], ['Breaking.Bad.S03.1080p.BluRay.x264-Y', 20, 60 * GB]], { audioLang: 'en' }), 'Breaking.Bad.S03.1080p.BluRay.x264-Y');
});
test('Best Quality searches for quality releases by name; a plain search can miss them', async () => {
  const added = [], asked = [];
  const quiet = ['House.S07.1080p.BluRay.REMUX.AVC.DTS.5.1-NOGRP', 20, 150 * GB];
  const popular = ['House.S07.1080p.AMZN.WEBRip.AAC5.1.x265-RxB', 55, 17.7 * GB];
  const deps = (over) => ({ parseName, magnetFor1337x: async () => null, sleep: async () => {}, freeBytes: async () => 900 * GB,
    addDownload: async (d) => { added.push(d.name); return { hash: 'abc' }; }, ...over,
    searchTorrents: async (q) => { asked.push(q); return { results: results(/REMUX/.test(q) ? [quiet, popular] : [popular]) }; } });
  await wait(startSmartJob({ type: 'tv', title: 'House', season: 7, want: { profile: 'best' } }, deps()));
  assert.equal(added[0], quiet[0]); assert.ok(asked.includes('House S07 REMUX') && asked.includes('House S07 BluRay'));
  asked.length = 0;
  await wait(startSmartJob({ type: 'tv', title: 'Severance', season: 2, want: { profile: 'balanced' } }, deps()));
  assert.ok(!asked.some((q) => /REMUX|BluRay/.test(q)), 'other profiles search as before');
  added.length = 0; asked.length = 0;
  const filmRemux = ['Dune.2021.1080p.BluRay.REMUX.AVC.DTS-HD.MA.5.1', 40, 30 * GB]; // enough seeders to play while downloading
  await wait(startSmartJob({ type: 'movie', title: 'Dune', year: 2021, want: { profile: 'best', remuxOk: true } }, { ...deps(), searchTorrents: async (q) => { asked.push(q);
    return { results: results(/REMUX/.test(q) ? [filmRemux] : [['Dune.2021.1080p.WEBRip.x265', 900, 2 * GB]]) }; } }));
  assert.equal(added[0], filmRemux[0], 'a film goes through every search too'); assert.ok(asked.includes('Dune 2021 REMUX'));
});
test('Hard limits still win over picture: the size limit and free space', () => {
  const rows = [['House.S06.1080p.BluRay.REMUX.AVC-A', 29, 182 * GB], ['House.S06.1080p.AMZN.WEBRip.x265-RxB', 54, 17.1 * GB]];
  assert.equal(best('House', 6, 22, rows, { maxBytes: 4 * GB }), rows[1][0]);
  assert.equal(best('House', 6, 22, rows, { freeBytes: 100 * GB }), rows[1][0]);
});

const upgradeDeps = (over = {}) => ({
  parseName, magnetFor1337x: async () => null, sleep: async () => {},
  searchTorrents: async () => ({ results: results(house) }),
  seasonEpisodes: aired(24), haveEpisodes: async () => owned(Array.from({ length: 24 }, (_, i) => i + 1)),
  addDownload: async () => ({ hash: 'abc' }), ...over,
});
const joyNow = { episodes: Array.from({ length: 24 }, (_, i) => i + 1), bytes: 24 * 0.4 * GB, names: ['House, M.D. Season 3 (1080p x265 Joy)'], quality: '1080p' };
test('Upgrade quality downloads a clearly better pack and hands the swap to the server', async () => {
  const added = [], swaps = [];
  const job = await wait(startSmartJob({ type: 'tv', title: 'House', season: 3, upgrade: joyNow, want: { profile: 'balanced' } }, upgradeDeps({
    addDownload: async (d) => { added.push(d); return { hash: 'abc' }; }, upgrading: (a, n) => swaps.push([a.hash, n]),
  })));
  assert.equal(job.outcome, 'started'); assert.equal(added[0].name, 'House.S03.1080p.BluRay.REMUX.AVC.DTS.5.1-NOGRP');
  assert.deepEqual(swaps, [['abc', 3]]); assert.match(job.message, /was 1080p · 0\.4 GB per episode/);
});
test('Upgrade quality says so when nothing is clearly better, and never re-downloads the same release', async () => {
  const added = [];
  const now = { ...joyNow, bytes: 24 * 3.2 * GB, names: ['House.S03.1080p.BluRay.x264-SHORTBREHD'] };
  const job = await wait(startSmartJob({ type: 'tv', title: 'House', season: 3, upgrade: now, want: {} }, upgradeDeps({
    searchTorrents: async () => ({ results: results(house.slice(1)) }), addDownload: async (d) => { added.push(d); return {}; },
  })));
  assert.equal(job.outcome, 'none'); assert.match(job.message, /Nothing clearly better/); assert.equal(added.length, 0);
});

// ---------- another source (SVT Play) ----------
const altFilm = { type: 'movie', title: 'Palmemördaren', year: 2020, want: {} };
const altDeps = (over = {}) => ({ parseName, searchTorrents: async () => ({ results: [] }), addDownload: async () => { throw new Error('no torrent wanted'); }, ...over });

test('a film no torrent can be found for comes from the other source', async () => {
  const asked = [];
  const job = await wait(startSmartJob({ ...altFilm, requester: 'alt-1' }, altDeps({
    alternative: async (r) => { asked.push(r); return { name: 'Palmemördaren (SVT Play)', quality: '1080p', source: 'svt', message: 'From SVT Play.' }; },
  })));
  assert.deepEqual(asked, [{ type: 'movie' }]);
  assert.equal(job.outcome, 'started');
  assert.equal(job.message, 'From SVT Play.');
  assert.equal(job.added[0].source, 'svt');
});

test('a film with a good torrent never asks the other source, unless told to prefer it', async () => {
  const found = results([['Dune.2021.1080p.WEB.x265', 300, 2 * GB]]);
  let asked = 0, adds = 0;
  const deps = { parseName, searchTorrents: async () => ({ results: found }), addDownload: async () => { adds++; return {}; },
    alternative: async () => { asked++; return { name: 'Dune (SVT Play)', source: 'svt', message: 'From SVT Play.' }; } };
  await wait(startSmartJob({ ...film, want: {}, requester: 'alt-2' }, deps));
  assert.deepEqual([asked, adds], [0, 1]);
  await wait(startSmartJob({ ...film, want: {}, requester: 'alt-3', preferAlternative: true }, deps));
  assert.deepEqual([asked, adds], [1, 1]);
});

test('the other source failing or having nothing is the same as no answer', async () => {
  for (const [i, alternative] of [async () => null, async () => { throw new Error('down'); }].entries()) {
    const job = await wait(startSmartJob({ ...altFilm, requester: `alt-4-${i}` }, altDeps({ alternative })));
    assert.equal(job.outcome, 'none');
  }
});

test('a season: the other source gets what torrents can’t find, and only that', async () => {
  const asked = [];
  const job = await wait(startSmartJob({ type: 'tv', title: 'GW:s mord', season: 1, want: {}, requester: 'alt-5' }, altDeps({
    seasonEpisodes: aired(3), haveEpisodes: async () => owned([2]),
    alternative: async (r) => { asked.push(r); return { name: 'GW:s mord (SVT Play)', source: 'svt', episodes: r.episodes, message: 'x' }; },
  })));
  assert.deepEqual(asked, [{ type: 'tv', season: 1, episodes: [1, 3] }]);
  assert.equal(job.outcome, 'started');
  assert.deepEqual(job.unavailable, []);
  assert.match(job.message, /2 episodes on the way/);
});

test('a Swedish season asks the other source first; torrents fill in what it lacks', async () => {
  const asked = [], searched = [];
  const job = await wait(startSmartJob({ type: 'tv', title: 'Hövdingen', season: 1, want: {}, requester: 'alt-6', preferAlternative: true }, altDeps({
    seasonEpisodes: aired(2), haveEpisodes: async () => owned([]),
    searchTorrents: async (q) => { searched.push(q); return { results: [] }; },
    alternative: async (r) => { asked.push(r); return { name: 'x', source: 'svt', episodes: [1], message: 'x' }; },
  })));
  assert.equal(asked.length, 1);
  assert.ok(searched.some((q) => /S01E02/.test(q)), 'episode 2 is still searched for');
  assert.ok(!searched.some((q) => /S01E01/.test(q)), 'episode 1 is on its way');
  assert.equal(job.outcome, 'partial');
});

// 2026-11-15: Best picked an 81.6 GB Hindi dual-audio WEB-DL on 10 seeders (six hours) over the
// 26 GB iTunes 4K stream on 3000. Above what 4K needs, more size buys little; a thin swarm counts.
test('Best Quality: no reward for a bloated web copy on a dead swarm', () => {
  const spidey = [
    ['Spider-Man- Brand New Day (2026) IMAX 2160p 4K HDR10+ DV WEB-DL Dual Audio [Hindi + English] ESub ~ RemuxDoc', 10, 81.6 * GB],
    ['Spider-Man.Brand.New.Day.2026.2160p.iT.WEB-DL.DV.HDR10+.DDP5.1.Atmos.H265.MP4-BTM', 2991, 26.3 * GB],
    ['Spider-Man.Brand.New.Day.2026.2160p.IMAX.BCORE.WEB-DL.HDR.MULTi.Atmos.H265-BTM', 519, 85.5 * GB],
    ['Spider-Man Brand New Day 2026 iT WEB-DL 2160p HDR10p DV HEVC DDPA 5.1 x265-E', 862, 15.3 * GB],
    ['Spider-Man.Brand.New.Day.2026.1080p.AMZN.WEB-DL.DDP5.1.H.264-KyoGo', 1952, 9 * GB],
    ['Spider-Man Brand New Day (2026) [1080p] [WEBRip] [5.1]', 7353, 2.7 * GB],
  ];
  const want = { type: 'movie', title: 'Spider-Man: Brand New Day', year: 2026, profile: 'best', audioLang: 'en' };
  assert.equal(pick(spidey, want), 'Spider-Man.Brand.New.Day.2026.2160p.iT.WEB-DL.DV.HDR10+.DDP5.1.Atmos.H265.MP4-BTM');
  // A big file on a healthy swarm isn't punished, and a lively 1080p doesn't beat a 4K stream.
  assert.equal(pick(spidey.filter((r, i) => i !== 1), want), 'Spider-Man.Brand.New.Day.2026.2160p.IMAX.BCORE.WEB-DL.HDR.MULTi.Atmos.H265-BTM');
});

test('a Best download found too slow is replaced once, never by itself', async () => {
  const { swarmNeed, slowFound } = await import('../src/smart-download.js');
  const added = [];
  const remux = ['Heat.1995.2160p.UHD.BluRay.REMUX.HDR.HEVC.DTS-HD.MA.5.1', 60, 60 * GB];
  const web = ['Heat.1995.2160p.WEB-DL.DDP5.1.HDR.H.265-GRP', 30, 20 * GB];
  const rows = results([remux, web]);
  const hashes = rows.map((r) => /btih:([a-z0-9]+)/i.exec(r.magnet)[1].toLowerCase());
  const deps = { parseName, magnetFor1337x: async () => null, sleep: async () => {}, freeBytes: async () => 900 * GB,
    addDownload: async (d) => { added.push(d.name); return { hash: 'x' }; }, searchTorrents: async () => ({ results: rows }) };
  await wait(startSmartJob({ type: 'movie', title: 'Heat', year: 1995, want: { profile: 'best', runtime: 170, remuxOk: true } }, deps));
  assert.equal(added[0], remux[0]);
  assert.ok(swarmNeed(hashes[0])?.need > 0, 'the Best pick is measured');
  const retry = slowFound(hashes[0]);
  assert.ok(retry);
  await wait(retry);
  assert.equal(added[1], web[0], 'the slow one is never picked again');
  assert.equal(swarmNeed(hashes[1]), null, 'the second try is kept, whatever its speed');
  assert.equal(slowFound(hashes[1]), null);
});

test('a dropped pick known only by its page link is not picked again on the retry', async () => {
  const { slowFound } = await import('../src/smart-download.js');
  const added = [];
  const hash = 'abcdef0123456789abcdef0123456789abcdef01';
  const rows = [
    { name: 'Skint.2022.S01.720p.WEB-DL.H264-GRP', seeders: 10, size: 4 * GB, ref: '/torrent/1/skint/', source: '1337x' },
    { name: 'Skint.2022.S01.1080p.WEB-DL.H264-OTHER', seeders: 3, size: 6 * GB, ref: '/torrent/2/skint/', source: '1337x' },
  ];
  const deps = { parseName, sleep: async () => {}, freeBytes: async () => 900 * GB,
    magnetFor1337x: async (ref) => `magnet:?xt=urn:btih:${ref.includes('/1/') ? hash : 'f'.repeat(40)}`,
    addDownload: async (d) => { added.push(d.name); return { hash: 'x' }; }, searchTorrents: async () => ({ results: rows }) };
  await wait(startSmartJob({ type: 'movie', title: 'Skint', year: 2022, want: { profile: 'best', runtime: 60 } }, deps));
  const first = added[0];
  const retry = slowFound(first === rows[0].name ? hash : 'f'.repeat(40));
  assert.ok(retry);
  await wait(retry);
  assert.notEqual(added[1], first, 'the dropped page-link pick is skipped');
});

test('a show sharing its English name with another (Ondskan = "Evil") is searched by its own name, never the other show', async () => {
  const added = [], queries = [];
  const evil = { type: 'tv', title: 'Evil', originalTitle: 'Ondskan', year: 2023, season: 1, want: {} };
  const other = ['Evil.S01.1080p.AMZN.WEB-DL', 'Evil.2019.S01.1080p.BluRay.x265', 'Evil S01 Pilot 1080p WEB'];
  const deps = (titleTwin, own = []) => seasonDeps({
    titleTwin, seasonEpisodes: aired(6),
    searchTorrents: async (q) => { queries.push(q); return { results: /E\d|x\d/.test(q) ? [] : results((/^Ondskan/.test(q) ? own : other).map((n) => [n, 300, 20 * GB])) }; },
    addDownload: async (d) => { added.push(d.name); return { existing: false }; },
  });
  let job = await wait(startSmartJob(evil, deps(async () => true, ['Ondskan.S01.1080p.WEB-DL.SWEDiSH'])));
  assert.deepEqual(added, ['Ondskan.S01.1080p.WEB-DL.SWEDiSH']); assert.equal(queries[0], 'Ondskan S01', 'its own name first');
  added.length = 0;
  job = await wait(startSmartJob(evil, deps(async () => true)));
  assert.deepEqual(added, [], 'the American Evil is never taken for it'); assert.notEqual(job.outcome, 'started');
  // No other show by that name ("Money Heist"): unchanged, the English name still counts.
  added.length = 0;
  job = await wait(startSmartJob(evil, deps(async () => false)));
  assert.equal(added.length, 1);
});

test('same-name remakes: The Twilight Zone (1959) never gets the 2019 or 1985 show', async () => {
  const added = [];
  const tz = { type: 'tv', title: 'The Twilight Zone', year: 1959, season: 1, want: {} };
  const deps = (names) => seasonDeps({
    titleTwin: async () => true, seasonEpisodes: aired(6),
    searchTorrents: async (q) => ({ results: /E\d|x\d/.test(q) ? [] : results(names.map((n) => [n, 300, 20 * GB])) }),
    addDownload: async (d) => { added.push(d.name); return { existing: false }; },
  });
  await wait(startSmartJob(tz, deps(['The Twilight Zone (2019) - Season 1 - Mp4 x264 AC3 1080p', 'The.Twilight.Zone.2019.S01.1080p.WEB.H264'])));
  assert.deepEqual(added, [], 'the 2019 show is never taken for it');
  await wait(startSmartJob(tz, deps(['The Twilight Zone 2019 S01 1080p', 'The Twilight Zone S01 1080p BluRay x265'])));
  assert.deepEqual(added, ['The Twilight Zone S01 1080p BluRay x265'], 'a release without a year still counts');
});

test('part of a pack: a whole season brings the episode they are up to and the next ones, the rest follows', async () => {
  const added = [], trims = [];
  const job = await wait(startSmartJob({ type: 'tv', title: 'Severance', season: 2, window: 4, want: {} }, seasonDeps({
    finishedEpisodes: async () => new Set([1, 2]),
    addDownload: async (d) => { added.push([d.name, d.bytes]); return { existing: false }; },
    searchTorrents: async (q) => ({ results: /E\d/.test(q) ? results([[`Severance.${q.split(' ')[1]}.2160p.WEB`, 80, 6 * GB]]) : pack('Severance.S02.1080p.WEB') }),
    trimPack: async (link, season, have) => { trims.push([...have].sort((a, b) => a - b)); return { covered: new Set([1, 2, 3, 4, 5, 6, 7, 8].filter((e) => !have.has(e))), skipped: have.size }; },
  })));
  assert.deepEqual(job.window, { from: 3, to: 6, of: 8 });
  assert.deepEqual(added, [['Severance.S02.1080p.WEB', 10 * GB]], 'reserve four of eight episodes in the 20 GB pack');
  assert.deepEqual(trims, [[1, 2, 7, 8]], 'everything outside episodes 3-6 switched off');
  assert.deepEqual(job.added[0].episodes, [3, 4, 5, 6]);
  assert.match(job.message, /the rest follow as you watch/);
});

test('part of a pack: a short season (no more than the window) comes whole, as before', async () => {
  const job = await wait(startSmartJob({ type: 'tv', title: 'Severance', season: 2, window: 8, want: {} }, seasonDeps()));
  assert.equal(job.window, undefined);
  assert.match(job.message, /8 episodes on the way$/);
});

test('a fast UHD viewer gets the 4K pack over popular HD singles, only for the next episodes', async () => {
  for (const episodes of [[5], [5, 6, 7]]) {
    const job = await wait(startSmartJob({ type: 'tv', title: 'Severance', season: 2, episodes, background: true,
      want: { profile: 'best', screen: 'uhd', prefer: '2160p', budget: 5000000 } }, seasonDeps({
      searchTorrents: async () => ({ results: results([['Severance.S02.2160p.WEB.x265', 45, 40 * GB],
        ...episodes.map((e) => [`Severance.S02E0${e}.1080p.WEB`, 300, 3 * GB])]) }),
      trimPack: async (link, n, skip) => ({ covered: new Set([1, 2, 3, 4, 5, 6, 7, 8].filter((e) => !skip.has(e))) }),
    })));
    assert.deepEqual(job.added.map((a) => [a.quality, a.episodes]), [['2160p', episodes]]);
  }
});

test('pressing Play on a sharp screen: a 4K or 1440p pack that can keep up beats a healthy 1080p single', async () => {
  const play = async (pack, want = {}) => {
    const cold = [];
    const job = await wait(startSmartJob({ type: 'tv', title: 'Severance', season: 2, episodes: [1], requester: 1,
      want: { profile: 'best', screen: 'uhd', hevc: true, budget: 30000000, ...want } }, seasonDeps({
      searchTorrents: async () => ({ results: results([pack, ['Severance.S02E01.1080p.BluRay.x264', 38, 2.7 * GB]]) }),
      coldStart: (c) => cold.push(c),
    })));
    return { quality: job.added[0].quality, spares: cold[0].alternatives.map((r) => r.quality) };
  };
  const uhd = ['Severance.S02.2160p.UHD.BluRay.x265', 69, 60 * GB];
  assert.deepEqual(await play(uhd), { quality: '2160p', spares: ['1080p'] }, 'the 1080p single stands by');
  assert.equal((await play(['Severance.S02.1440p.BluRay.x265', 69, 40 * GB])).quality, '1440p');
  assert.equal((await play(uhd, { screen: 'hd' })).quality, '1080p', 'a 1080p screen');
  assert.equal((await play(uhd, { budget: 1500000 })).quality, '1080p', 'a line too slow for it');
  assert.equal((await play(uhd, { quality: '1080p' })).quality, '1080p', '1080p asked for');
  assert.equal((await play(['Severance.S02.2160p.UHD.BluRay.x265', 12, 60 * GB])).quality, '1080p', 'a swarm too thin to play from');
});

test('pressing Play on any screen: popularity never hides a clearly better picture, and no pack never means a long wait', async () => {
  const play = async (rows, want = {}, extra = {}) => {
    const job = await wait(startSmartJob({ type: 'tv', title: 'Severance', season: 2, episodes: [1], requester: 1,
      want: { profile: 'best', screen: 'hd', hevc: true, budget: 30000000, ...want } }, seasonDeps({
      searchTorrents: async () => ({ results: results(rows) }), coldStart: () => {}, ...extra })));
    return job.added[0].name;
  };
  const thin = ['Severance.S02E01.1080p.BluRay.x264-THIN', 300, 1.8 * GB];
  const pack = (gb, seeders = 60, tag = '') => [`Severance.S02.${tag}1080p.BluRay.x264-PACK`, seeders, gb * 8 * GB];
  assert.match(await play([thin, pack(4.5)]), /PACK/, 'a 1080p screen gets the better pack too');
  assert.match(await play([thin, pack(2.2)]), /THIN/, 'about the same picture: the single stays');
  assert.match(await play([thin, pack(4.5, 11)]), /THIN/, 'a swarm too thin to play from');
  assert.match(await play([thin, pack(4.5, 60, 'FRENCH.')]), /THIN/, 'never a dub for a sharper picture');
  assert.match(await play([thin, ['Severance.S02E01.1080p.BluRay.x264-FULL', 45, 4.5 * GB]]), /FULL/, 'the same between singles');
  const t0 = Date.now();
  const slowPacks = async (q) => { if (!/E0?1|x01/i.test(q)) await new Promise((r) => setTimeout(r, 1500)); return { results: results([/E0?1|x01/i.test(q) ? thin : pack(4.5)]) }; };
  assert.match(await play([], {}, { searchTorrents: slowPacks, packWait: 50 }), /THIN/);
  assert.ok(Date.now() - t0 < 1000, 'a slow pack search is not waited out');
});

test('an extra UHD copy cannot fall back to HD or bypass disk, bitrate or connection limits', () => {
  const want = { type: 'tv', title: 'Severance', season: 2, episodes: 8, missing: 2, profile: 'best',
    screen: 'uhd', prefer: '2160p', quality: '2160p', extraUhd: true, budget: 5000000 };
  const rows = [['Severance.S02.2160p.WEB.x265', 40, 40 * GB], ['Severance.S02.1080p.WEB', 300, 24 * GB]];
  assert.equal(pick(rows, want), rows[0][0]);
  for (const overrides of [{ budget: 500000 }, { freeBytes: 1 }, { maxBytes: GB }, { screen: 'hd' }])
    assert.equal(pick(rows, { ...want, ...overrides }), null);
  for (const bad of [rows[1], ['Severance.S02.2160p.REMUX', 400, 40 * GB], ['Severance.S02.2160p.WEB', 200, 150 * GB],
    ['Severance.S02.2160p.WEB', 1, 40 * GB], ['Severance.S02.2160p.WEB', 20, 2 * GB]])
    assert.equal(pick([bad], want), null);
  assert.equal(pick(rows, { ...want, extraUhd: false, quality: null, budget: 1500000 }), rows[1][0]);
});
