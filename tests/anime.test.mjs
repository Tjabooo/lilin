// Anime support: fansub names, AniList seasons placed on TMDB's, Nyaa results, batches in smart
// downloads and library numbering. Names below are real Nyaa release names (November 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseAnimeName, alignEntries, resolve, episodesInSeason, seasonPacks, packQueries, episodeQueriesAnime, isAnimeDetails,
  initAnime, placeFile, contextForTitle } from '../src/anime.js';
import { parseName } from '../src/release-name.js';
import { episodesIn } from '../src/season.js';
import { parseNyaa } from '../src/torrents.js';
import { showKey } from '../src/shows.js';
import { startSmartJob, smartJob } from '../src/smart-download.js';
import { isDualAudio } from '../src/recommend.js';
import { versionInfo } from '../src/versions.js';

// A context as anime.buildContext makes it, without the network.
// continuous: TMDB numbers on across seasons (One Piece); years: when each season began.
function ctxOf({ id = 1, title, keys, seasons, entries = [], continuous = false, year = 2020, years = [] }) {
  let start = 1;
  const s = seasons.map((count, i) => { const out = { n: i + 1, count, start, first: continuous ? start : 1, year: years[i] ?? null }; start += count; return out; });
  const e = alignEntries(s, entries.map(([titles, episodes]) => ({ titles, keys: titles.map(showKey), episodes })));
  e.forEach((x, i) => { if (i > 0) x.keys = x.keys.filter((k) => !keys.map(showKey).includes(k)); });
  return { v: 3, type: 'tv', id, title, year, keys: keys.map(showKey), queryTitles: [keys[0]], seasons: s, entries: e };
}
const frieren = ctxOf({ title: 'Frieren: Beyond Journey\'s End', keys: ['Sousou no Frieren', 'Frieren: Beyond Journey\'s End'],
  seasons: [38], entries: [[['Sousou no Frieren'], 28], [['Sousou no Frieren 2nd Season'], 10]] });
const clover = ctxOf({ title: 'Black Clover', keys: ['Black Clover'], seasons: [170, 26], entries: [[['Black Clover'], 170], [['Black Clover 2nd Season'], null]] });
const jjk = ctxOf({ title: 'JUJUTSU KAISEN', keys: ['Jujutsu Kaisen'], seasons: [59],
  entries: [[['Jujutsu Kaisen'], 24], [['Jujutsu Kaisen 2nd Season'], 23], [['Jujutsu Kaisen: Shimetsu Kaiyuu - Zenpen'], 12]] });
const slayer = ctxOf({ title: 'Demon Slayer: Kimetsu no Yaiba', keys: ['Kimetsu no Yaiba', 'Demon Slayer: Kimetsu no Yaiba'], seasons: [26, 7, 11, 11, 8],
  entries: [[['Kimetsu no Yaiba'], 26], [['Kimetsu no Yaiba: Yuukaku-hen'], 11], [['Kimetsu no Yaiba: Katanakaji no Sato-hen'], 11], [['Kimetsu no Yaiba: Hashira Geiko-hen'], 8]] });
const onePiece = ctxOf({ title: 'One Piece', keys: ['One Piece'], seasons: [61, 16, 14, 39], entries: [[['One Piece'], null]] });
const place = (name, ctx) => resolve(parseAnimeName(name, { file: true }), ctx)?.map((x) => `S${x.season}E${x.episode}`).join(',') ?? null;

test('fansub names: groups, absolute numbers, season markers, batches and ranges', () => {
  const p = (n) => { const x = parseAnimeName(n); return x && [x.title, x.seasons?.join('+') ?? null, x.episodes ? (x.episodes.length > 2 ? `${x.episodes[0]}..${x.episodes.at(-1)}` : x.episodes.join(',')) : null]; };
  assert.deepEqual(p('[SubsPlease] Black Clover - 176 (1080p) [DC022518].mkv'), ['Black Clover', null, '176']);
  assert.deepEqual(p('[SubsPlease] Sousou no Frieren S2 - 03 (1080p) [7556A22B].mkv'), ['Sousou no Frieren', '2', '3']);
  assert.deepEqual(p('[Erai-raws] Black Clover 2nd Season - 06 [1080p CR WEB-DL AVC AAC][MultiSub][D4FA28BC]'), ['Black Clover', '2', '6']);
  assert.deepEqual(p('[SubsPlease] Black Clover (01-170) (1080p) [Batch]'), ['Black Clover', null, '1..170']);
  assert.deepEqual(p('[Erai-raws] Black Clover (TV) - 001 ~ 170 [1080p][BATCH][Multiple Subtitle] [ENG]'), ['Black Clover', null, '1..170']);
  assert.deepEqual(p('[HorribleSubs] Black Clover 01 - 60 [720p] [Batch]'), ['Black Clover', null, '1..60']);
  assert.deepEqual(p('[Judas] Jujutsu Kaisen (Season 2) [1080p][HEVC x265 10bit][Dual-Audio][Multi-Subs] (Batch)'), ['Jujutsu Kaisen', '2', null]);
  assert.deepEqual(p('[Judas] Black Clover (Seasons 1-4 + Extras) [BD 1080p][HEVC x265 10bit] (Batch)'), ['Black Clover', '1+2+3+4', null]);
  assert.deepEqual(p('[Trix] Kimetsu no Yaiba S01-05 [Dual Audio] (BD 1080p AV1) - Demon Slayer VOSTFR (Batch)'), ['Kimetsu no Yaiba', '1+2+3+4+5', null]);
  assert.deepEqual(p('[Anime Time] One Piece (0001-1071+Movies+Specials) [BD+CR] [Dual Audio] [Batch]'), ['One Piece', null, '1..1071']);
  assert.deepEqual(p('[ToonsHub] One Piece EP1158 1080p CR WEB-DL DUAL AAC2.0 H.264 (Dual-Audio, Multi-Subs)'), ['One Piece', null, '1158']);
  assert.deepEqual(p('SPY.x.FAMILY.S02.1080p.BluRay.Dual-Audio.Opus.5.1.x265-YURASUKA (SPYxFAMILY 2nd Season)'), ['SPY x FAMILY', '2', null]);
  assert.deepEqual(p('[ASW] 86 - Eighty Six - 05 [1080p HEVC]'), ['86 - Eighty Six', null, '5']);
  assert.deepEqual(p('Mob Psycho 100 III - 05 (1080p)'), ['Mob Psycho 100 III', null, '5']);
  assert.equal(parseAnimeName('[SubsPlease] Frieren - 05.5 (1080p) [ABCDEF12].mkv').special, true, 'recaps are not episodes');
  assert.equal(parseAnimeName('[Erai-raws] Mugyutto! Black Clover - 01 ~ 08 [1080p][BATCH]').title, 'Mugyutto! Black Clover');
  assert.equal(parseAnimeName('Dune.2021.1080p.BluRay.x264'), null, 'films stay films');
});

test('parseName: anime episodes without SxxEyy, group tags never part of a title', () => {
  assert.deepEqual(parseName('[SubsPlease] Black Clover - 176 (1080p) [DC022518].mkv'), { title: 'Black Clover', year: null, season: 1, episode: 176, absolute: true, anime: true });
  assert.deepEqual(parseName('[SubsPlease] Sousou no Frieren S2 - 03 (1080p) [7556A22B].mkv'), { title: 'Sousou no Frieren', year: null, season: 2, episode: 3, absolute: false, anime: true });
  assert.equal(parseName('[Judas] Black Clover - S02E06 [1080p][HEVC x265 10bit].mkv').title, 'Black Clover');
  assert.equal(parseName('[SubsPlease] Kimetsu no Yaiba Movie 1 - Mugenjou-hen - Akaza Sairai (1080p) [E0B0972D].mkv').season, null);
  assert.equal(parseName('Rocky - 4 (1986).mkv').season, null, 'a lone low number is no episode');
  assert.deepEqual(parseName('Severance.S02E03.1080p.mkv'), { title: 'Severance', year: null, season: 2, episode: 3 });
  assert.deepEqual(parseName('JAG S01E01-E02 A New Life.mp4'), { title: 'JAG', year: null, season: 1, episode: 1, episodeEnd: 2 });
  assert.equal(parseName('The.Office.US.S04E05E06.1080p.BluRay.x265-RARBG.mp4').episodeEnd, 6);
  assert.equal(parseName('Show.S01E09-10bit.x265.mkv').episodeEnd, undefined, '10bit is no episode');
  assert.deepEqual(episodesIn('Show.S01E09-10bit.x265.mkv', 1), [9]);
});

test('file names: numbers straight after the title, "S01EP01", a season number in the title', () => {
  const ep = (n) => { const x = parseName(n); return x.season == null ? x.title : `${x.title} S${x.season}E${x.episode}`; };
  assert.equal(ep('[Seisenshi]_Katekyou_Hitman_REBORN!_004_-_[DVD][A3C6ACCD].mp4'), 'Katekyou Hitman REBORN! S1E4');
  assert.equal(ep('[Seisenshi]_Katekyou_Hitman_REBORN!_104_-_[DVD][F3C6ACCD].mp4'), 'Katekyou Hitman REBORN! S1E104');
  assert.equal(ep('[EG]Eureka_Seven_01_BD.mp4'), 'Eureka Seven S1E1');
  assert.equal(ep('[EG]Mobile_Suit_Gundam_SEED_05_BD[HEVC_DualAudio_AI-Upscale].mp4'), 'Mobile Suit Gundam SEED S1E5');
  assert.equal(ep('[Paradise] Hamtaro 11.mp4'), 'Hamtaro S1E11');
  assert.equal(ep('[Group] Detective Conan Movie 25.mkv'), 'Detective Conan Movie 25', 'a film’s number');
  assert.equal(ep('[Group] Mob Psycho 100 [BD].mkv'), 'Mob Psycho 100 [BD]', 'a title ending in a number');
  assert.equal(ep('[Group] Patlabor 2 [BD].mkv').startsWith('Patlabor 2'), true);
  assert.equal(ep('Hamtaro 11.mp4'), 'Hamtaro 11', 'without a group tag');
  assert.equal(ep('Man Vs Wild S01EP03 1080p DSCP WEB-DL Multi Audio AAC2.0 x264-TBMovies.mkv'), 'Man Vs Wild S1E3');
  assert.deepEqual(episodesIn('Man Vs Wild S01EP03 1080p DSCP WEB-DL.mkv', 1), [3]);
  assert.equal(ep('Show.S01.Ep.05.1080p.WEB-DL.mkv'), 'Show S1E5');
  assert.equal(ep('Survivor S38 Episode 02 720p HDTV.mkv'), 'Survivor S38E2');
  assert.deepEqual(parseName('Survivor S38 Episode 02 720p HDTV.mkv'), { title: 'Survivor', year: null, season: 38, episode: 2 });
  assert.equal(ep('Show S02 Extras 1080p.mkv').startsWith('Show S02 Extras'), true);
  assert.equal(ep('[Erai-raws] Cyberpunk - Edgerunners 2 - 03 [1080p NF WEB-DL HEVC EAC3][MultiSub][EC20E7CA].mkv'), 'Cyberpunk - Edgerunners 2 S1E3');
  assert.equal(ep('[Erai-raws] Cyberpunk - Edgerunners 2 - 10 [1080p NF WEB-DL HEVC EAC3][MultiSub][3A5ED45D].mkv'), 'Cyberpunk - Edgerunners 2 S1E10');
  assert.deepEqual(parseAnimeName('[HorribleSubs] Black Clover 01 - 60 [720p] [Batch]').episodes.length, 60, 'padded alike: still a range');
  assert.equal(ep('[CBM]_Chainsaw_Man_-_Extra_11_-_Clean_Ending_10_[H.265_10bit]_[32F14089].mp4').startsWith('Chainsaw Man - Extra 11'), true, 'an extra, no episode');
  assert.equal(ep('[Anime Time] Attack on Titan OAD - 03.mp4'), 'Attack on Titan S0E3', 'OADs are specials, not episode 3');
  assert.equal(ep('[Group] Kaguya-sama wa Kokurasetai OVA - 01 [1080p].mkv'), 'Kaguya-sama wa Kokurasetai S0E1');
});

test('AniList seasons are placed on TMDB’s count, skipping TMDB seasons AniList doesn’t have', () => {
  assert.deepEqual(frieren.entries.map((e) => e.from), [1, 29]);
  assert.deepEqual(clover.entries.map((e) => e.from), [1, 171]);
  assert.deepEqual(jjk.entries.map((e) => e.from), [1, 25, 48]);
  // TMDB: 26, Mugen Train arc (7), 11, 11, 8. AniList skips the Mugen Train TV arc.
  assert.deepEqual(slayer.entries.map((e) => e.from), [1, 34, 45, 56]);
  assert.deepEqual(onePiece.entries.map((e) => e.from), [1]);
});

test('an AniList season an episode or two longer than TMDB’s: the next one starts TMDB’s next season', () => {
  // AniList K-ON! 13 (the 13th is a TMDB special), K-ON!! 26; TMDB 12 + 24.
  const kon = ctxOf({ title: 'K-ON!', keys: ['K-ON!'], seasons: [12, 24], entries: [[['K-ON!'], 13], [['K-ON!!', 'K-ON! Season 2'], 26]] });
  assert.deepEqual(kon.entries.map((e) => e.from), [1, 13]);
  assert.equal(place('[MTBB] K-ON! - 12 (BD 1080p) [E90CD79B].mkv', kon), 'S1E12');
  assert.equal(place('[MTBB] K-ON! - 13 (BD 1080p) [0F0757EA].mkv', kon), null, 'TMDB’s special, not K-ON!! episode 1');
  assert.equal(place('[MTBB] K-ON! S01E13 (BD 1080p) [0F0757EA].mkv', kon), null);
  assert.equal(place('[X] K-ON! Season 2 - 01 [1080p].mkv', kon), 'S2E1');
  assert.equal(place('K-ON.S02E01.1080p.BluRay.mkv', kon), 'S2E1');
  assert.equal(place('[Tsundere] K-On!! - 01 [BDRip h264 1920x1080 10bit FLAC][A46ED207].mkv', kon), 'S2E1', 'K-ON!!, not K-ON!');
  assert.equal(place('[Tsundere] K-On! - 03 [BDRip h264 1920x1080 10bit FLAC][A46ED207].mkv', kon), 'S1E3');
  // Kimi ni Todoke: TMDB 25 + 12 + 5, AniList 25 + 13 + 5. Fate/stay night UBW: TMDB 12 + 13, AniList 13 + 13.
  assert.deepEqual(alignEntries([{ n: 1, count: 25, start: 1 }, { n: 2, count: 12, start: 26 }, { n: 3, count: 5, start: 38 }],
    [{ episodes: 25 }, { episodes: 13 }, { episodes: 5 }]).map((e) => e.from), [1, 26, 38]);
  assert.deepEqual(alignEntries([{ n: 1, count: 12, start: 1 }, { n: 2, count: 13, start: 13 }], [{ episodes: 13 }, { episodes: 13 }]).map((e) => e.from), [1, 13]);
  const tmdb = (...counts) => { let start = 1; return counts.map((count, i) => { const out = { n: i + 1, count, start }; start += count; return out; }); };
  const froms = (seasons, ...eps) => alignEntries(seasons, eps.map((episodes) => ({ episodes }))).map((e) => e.from);
  // Pokémon: Advanced Generation 192 on AniList, TMDB's seasons 6-9 hold 191; Diamond & Pearl starts season 10.
  assert.deepEqual(froms(tmdb(82, 36, 41, 52, 65, 40, 52, 53, 46, 52, 52, 53, 34), 276, 192, 191), [1, 277, 468]);
  // Mushoku Tensei: TMDB 23, 24, 14; AniList 11 + 12, 13 + 12, 14. Season III starts TMDB's season 3.
  assert.deepEqual(froms(tmdb(23, 24, 14), 11, 12, 13, 12, 14), [1, 12, 24, 37, 48]);
  // The first AniList season starts the show even when it's longer than TMDB's first (Bakemonogatari 15, TMDB 12).
  assert.equal(froms(tmdb(12, 11, 23), 15, 11)[0], 1);
  // TMDB counts a recap AniList doesn't: 25 + 12, AniList 24 + 12.
  assert.deepEqual(alignEntries([{ n: 1, count: 25, start: 1 }, { n: 2, count: 12, start: 26 }], [{ episodes: 24 }, { episodes: 12 }]).map((e) => e.from), [1, 26]);
});

test('every naming convention lands on TMDB’s season and episode', () => {
  assert.equal(place('[SubsPlease] Sousou no Frieren S2 - 03 (1080p) [7556A22B].mkv', frieren), 'S1E31');
  assert.equal(place('[Erai-raws] Sousou no Frieren 2nd Season - 10 [1080p][5A357DEE].mkv', frieren), 'S1E38');
  assert.equal(place('[SubsPlease] Sousou no Frieren - 05 (1080p) [ABCDEF12].mkv', frieren), 'S1E5');
  assert.equal(place('Frieren - Beyond Journey\'s End - 07 [1080p].mkv', frieren), 'S1E7');
  assert.equal(place('[SubsPlease] Black Clover - 176 (1080p) [DC022518].mkv', clover), 'S2E6');
  assert.equal(place('[Erai-raws] Black Clover 2nd Season - 06 [1080p][D4FA28BC].mkv', clover), 'S2E6');
  assert.equal(place('[Judas] Black Clover - S02E06 [1080p].mkv', clover), 'S2E6');
  assert.equal(place('[SubsPlease] Black Clover - 012 (1080p) [ABCDEF12].mkv', clover), 'S1E12');
  assert.equal(place('[ToonsHub] Jujutsu Kaisen S03E10 1080p NF WEB-DL AAC2.0 H.264 (Multi-Subs).mkv', jjk), 'S1E57');
  assert.equal(place('[SubsPlease] Jujutsu Kaisen - 56 (1080p) [0F106B43].mkv', jjk), 'S1E56');
  assert.equal(place('[X] Kimetsu no Yaiba - Yuukaku-hen - 05 [1080p].mkv', slayer), 'S3E5');
  assert.equal(place('[Judas] Kimetsu no Yaiba - S05E02 [1080p].mkv', slayer), 'S5E2');
  assert.equal(place('[SubsPlease] One Piece - 1179 (1080p) [A02F35FE].mkv', onePiece), null, 'beyond TMDB’s known episodes by far');
  assert.equal(place('[SubsPlease] One Piece - 80 (1080p) [A02F35FE].mkv', onePiece), 'S3E3');
  assert.equal(place('[Erai-raws] Mugyutto! Black Clover - 03 [1080p].mkv', clover), null, 'another show');
  assert.equal(place('05.mkv', frieren), 'S1E5', 'a bare number in the show’s folder');
  assert.deepEqual(episodesIn('[SubsPlease] Black Clover - 176 (1080p) [DC022518].mkv', 2, clover), [6]);
  assert.deepEqual(episodesIn('[SubsPlease] Black Clover - 176 (1080p) [DC022518].mkv', 1, clover), []);
  assert.deepEqual(episodesInSeason('[Judas] Jujutsu Kaisen (Season 2) [1080p] (Batch)', 1, jjk), Array.from({ length: 23 }, (_, i) => 25 + i));
});

test('S00 is TMDB’s specials: never placed on the regular episodes', () => {
  const kon = ctxOf({ title: 'K-ON!', keys: ['K-ON!'], seasons: [12, 24], entries: [[['K-ON!'], 12], [['K-ON!!'], 24]] });
  assert.equal(place('[MTBB] K-ON! - S00E19 (OVA) (BD 1080p) [78AA63C8].mkv', kon), 'S0E19');
  assert.equal(place('Ace of Diamond S00E01 OVA 1 Face.mp4', kon), null, 'another show');
  assert.equal(place('[Judas] Black Clover - S00E02 [1080p].mkv', clover), 'S0E2');
  assert.deepEqual(episodesIn('[Judas] Black Clover - S00E02 [1080p].mkv', 0, clover), [2]);
  assert.deepEqual(episodesIn('[Judas] Black Clover - S00E02 [1080p].mkv', 1, clover), []);
  assert.equal(parseName('[sam] Kuroshitsuji - OVA (S00E02) [BD 1080p FLAC] [442919EC].mkv').title, 'Kuroshitsuji');
  assert.equal(parseName('Ace of Diamond S00E01 OVA 1 Face.mp4').title, 'Ace of Diamond');
});

test('the show’s name and a season number ("Edgerunners 2 - 03") is that TMDB season', () => {
  // TMDB: season 2 is "Cyberpunk: Edgerunners 2" (also among the show's names); AniList's chain stops at season 1.
  const edge = ctxOf({ title: 'Cyberpunk: Edgerunners', keys: ['Cyberpunk: Edgerunners', 'Cyberpunk: Edgerunners 2'], seasons: [10, 10],
    entries: [[['Cyberpunk: Edgerunners'], 10]] });
  assert.equal(place('[Erai-raws] Cyberpunk - Edgerunners 2 - 03 [1080p NF WEB-DL HEVC EAC3][MultiSub][EC20E7CA].mkv', edge), 'S2E3');
  assert.equal(place('[Erai-raws] Cyberpunk - Edgerunners 2 - 10 [1080p][3A5ED45D].mkv', edge), 'S2E10');
  assert.equal(place('[Erai-raws] Cyberpunk - Edgerunners - 03 [1080p][EC20E7CA].mkv', edge), 'S1E3');
  assert.equal(place('[Erai-raws] Cyberpunk - Edgerunners 3 - 03 [1080p][EC20E7CA].mkv', edge), null, 'no season 3 on TMDB');
  assert.deepEqual(episodesIn('[Erai-raws] Cyberpunk - Edgerunners 2 - 01 ~ 10 [1080p][Batch]', 2, edge), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  // An AniList season of that name keeps counting within itself.
  const sao = ctxOf({ title: 'Sword Art Online', keys: ['Sword Art Online'], seasons: [25, 24], entries: [[['Sword Art Online'], 25], [['Sword Art Online 2'], 24]] });
  assert.equal(place('[X] Sword Art Online 2 - 05 [1080p].mkv', sao), 'S2E5');
});

test('a season named in a release is the AniList season called that, even when seasons come in parts', () => {
  // TMDB: one season of 85. AniList: 25, 13 + 12 (season 2 in two parts), 16, 19.
  const rezero = ctxOf({ title: 'Re:ZERO -Starting Life in Another World-', keys: ['Re:ZERO -Starting Life in Another World-', 'Re:Zero kara Hajimeru Isekai Seikatsu'],
    seasons: [85], entries: [[['Re:Zero kara Hajimeru Isekai Seikatsu'], 25], [['Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season'], 13],
      [['Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season Part 2'], 12], [['Re:Zero kara Hajimeru Isekai Seikatsu 3rd Season'], 16],
      [['Re:Zero kara Hajimeru Isekai Seikatsu 4th Season'], 19]] });
  assert.equal(place('ReZERO.-Starting.Life.in.Another.World-.S04E17.Good.Loser.1080p.CR.WEB-DL.DUAL.DDP2.0.H.264.MSubs-ToonsHub.mkv', rezero), 'S1E83');
  assert.equal(place('[ToonsHub] Re:Zero kara Hajimeru Isekai Seikatsu S02E14 1080p.mkv', rezero), 'S1E39');
  assert.equal(place('[ToonsHub] Re:Zero kara Hajimeru Isekai Seikatsu S03E01 1080p.mkv', rezero), 'S1E51');
  assert.equal(place('[ToonsHub] Re:Zero kara Hajimeru Isekai Seikatsu S01E25 1080p.mkv', rezero), 'S1E25');
  assert.deepEqual(episodesInSeason('[Judas] Re:Zero kara Hajimeru Isekai Seikatsu (Season 2) [1080p] (Batch)', 1, rezero), Array.from({ length: 25 }, (_, i) => 26 + i));
  assert.equal(place('[Erai-raws] Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season Part 2 - 01 [1080p].mkv', rezero), 'S1E39', 'part 2 counts within itself');
  // TMDB has the season: "Season 3 Part 2 - 01" is its 13th episode; numbering that carries on stays as it is.
  const aot = ctxOf({ title: 'Attack on Titan', keys: ['Attack on Titan', 'Shingeki no Kyojin'], seasons: [25, 12, 22, 28],
    entries: [[['Shingeki no Kyojin'], 25], [['Shingeki no Kyojin Season 2'], 12], [['Shingeki no Kyojin Season 3'], 12],
      [['Shingeki no Kyojin Season 3 Part 2'], 10], [['Shingeki no Kyojin: The Final Season'], 16], [['Shingeki no Kyojin: The Final Season Part 2'], 12]] });
  assert.equal(place('[Erai-raws] Shingeki no Kyojin Season 3 Part 2 - 01 [1080p].mkv', aot), 'S3E13');
  assert.equal(place('[Erai-raws] Shingeki no Kyojin Season 3 Part 2 - 13 [1080p].mkv', aot), 'S3E13');
  assert.equal(place('[Erai-raws] Shingeki no Kyojin Season 3 - 05 [1080p].mkv', aot), 'S3E5');
  assert.equal(place('[Erai-raws] Shingeki no Kyojin - The Final Season Part 2 - 12 [1080p].mkv', aot), 'S4E28');
  // Without such names, the n-th AniList season (Frieren "S2").
  assert.equal(place('[SubsPlease] Sousou no Frieren S2 - 03 (1080p) [7556A22B].mkv', frieren), 'S1E31');
});

test('without a context: what the name says, season 1 when it names none', () => {
  assert.deepEqual(episodesIn('[SubsPlease] Dandadan - 05 (1080p) [ABCDEF12].mkv', 1), [5]);
  assert.deepEqual(episodesIn('[SubsPlease] Dandadan S2 - 05 (1080p) [ABCDEF12].mkv', 2), [5]);
  assert.deepEqual(episodesIn('Severance.S02E03.1080p.mkv', 2), [3]);
});

test('batches per TMDB season: coverage, size per episode, untrustworthy multi-season sets left out', () => {
  const r = (name, size = 100) => ({ name, seeders: 50, size, quality: '1080p' });
  const packs = seasonPacks([
    r('[SubsPlease] Black Clover (01-170) (1080p) [Batch]'),
    r('[Judas] Black Clover (Seasons 1-4 + Extras) [BD 1080p] (Batch)'),     // BD seasons ≠ TMDB’s
    r('[HorribleSubs] Black Clover 01 - 60 [720p] [Batch]'),
    r('[Erai-raws] Mugyutto! Black Clover - 01 ~ 08 [1080p][BATCH]'),
    r('[SubsPlease] Black Clover - 176 (1080p) [DC022518].mkv'),
  ], clover, 1);
  assert.deepEqual(packs.map((p) => [p.name.slice(0, 26), p.covers, p.packEpisodes]), [
    ['[SubsPlease] Black Clover ', 170, 170], ['[HorribleSubs] Black Clove', 60, 60]]);
  const s2 = seasonPacks([r('[SubsPlease] Sousou no Frieren S2 (01-10) (1080p) [Batch]'), r('[SubsPlease] Sousou no Frieren (01-28) (1080p) [Batch]')], frieren, 1);
  assert.deepEqual(s2.map((p) => p.coveredEpisodes.at(-1)), [38, 28]);
  assert.deepEqual(seasonPacks([r('[Trix] Kimetsu no Yaiba S01-05 [Dual Audio] (BD 1080p AV1) (Batch)')], slayer, 5)[0].covers, 8);
  // "Season 1" of Frieren is the Japanese season 1 (28), not all of TMDB's season 1 (38).
  assert.equal(seasonPacks([r('[Judas] Sousou no Frieren (Season 01) [BD 1080p][HEVC x265 10bit] (Batch)')], frieren, 1)[0].covers, 28);
});

test('search queries use the romanised name, absolute and per-season numbers', () => {
  assert.deepEqual(packQueries(frieren, 1).slice(0, 2), ['Sousou no Frieren batch', 'Sousou no Frieren']);
  const q = episodeQueriesAnime(frieren, 1, 31);
  assert.ok(q.includes('Sousou no Frieren 31') && q.includes('Sousou no Frieren 03') && q.includes('Sousou no Frieren S2 03'), q.join(' | '));
});

test('TMDB details: Japanese animation counts as anime, other animation doesn’t', () => {
  assert.equal(isAnimeDetails({ genres: [{ id: 16 }], original_language: 'ja', origin_country: ['JP'] }), true);
  assert.equal(isAnimeDetails({ genres: [{ id: 16 }], original_language: 'en', origin_country: ['US'] }), false);
  assert.equal(isAnimeDetails({ genres: [{ id: 18 }], original_language: 'ja' }), false);
});

test('Nyaa search page: seeders, size, trusted and remakes', () => {
  const row = (cls, id, name, size, s, l) => `<tr class="${cls}"><td><a href="/?c=1_2" title="Anime - English-translated"></a></td>
    <td colspan="2"><a href="/view/${id}" title="${name}">${name}</a></td>
    <td class="text-center"><a href="/download/${id}.torrent"></a><a href="magnet:?xt=urn:btih:${String(id).padStart(40, 'a')}&amp;dn=x&amp;tr=http%3A%2F%2Fnyaa.tracker.wf%3A7777%2Fannounce"></a></td>
    <td class="text-center">${size}</td><td class="text-center" data-timestamp="1794063708">2026-11-07 15:01</td>
    <td class="text-center">${s}</td><td class="text-center">${l}</td><td class="text-center">999</td></tr>`;
  const html = `<table class="torrent-list"><tbody>${row('success', 1, '[SubsPlease] Black Clover (01-170) (1080p) [Batch]', '233.2 GiB', 412, 30)}${row('danger', 2, 'Black Clover - 01 &amp; more', '1.4 GiB', 3, 1)}</tbody></table>`;
  const [a, b] = parseNyaa(html);
  assert.equal(a.name, '[SubsPlease] Black Clover (01-170) (1080p) [Batch]');
  assert.equal(a.seeders, 412); assert.equal(a.leechers, 30); assert.equal(a.trusted, true); assert.equal(a.quality, '1080p');
  assert.equal(Math.round(a.size / 1024 ** 3), 233);
  assert.match(a.magnet, /^magnet:\?xt=urn:btih:a+1&dn=x&tr=/);
  assert.equal(b.name, 'Black Clover - 01 & more'); assert.equal(b.remake, true); assert.equal(b.trusted, false);
});

// ---------- the Download command ----------
const GB = 1024 ** 3;
const wait = async (id) => {
  for (let i = 0; i < 400 && smartJob(id).state === 'running'; i++) await new Promise((r) => setTimeout(r, 5));
  return smartJob(id);
};
let hashN = 0;
const nyaa = (name, seeders, size) => ({ source: 'nyaa', name, seeders, size, quality: /1080p/.test(name) ? '1080p' : /720p/.test(name) ? '720p' : null,
  tags: [], cam: false, magnet: `magnet:?xt=urn:btih:${(++hashN).toString(16).padStart(40, '0')}` });
function deps(catalogue, extra = {}) {
  const added = [], queries = [];
  return {
    added, queries,
    deps: {
      parseName,
      searchTorrents: async (q) => { queries.push(q); return { results: catalogue.filter((r) => q.toLowerCase().split(' ').filter((w) => w !== 'batch').every((w) => r.name.toLowerCase().includes(w))) }; },
      addDownload: async ({ name }) => { added.push(name); return { hash: String(added.length), existing: false }; },
      seasonEpisodes: async () => ({ title: extra.title, episodes: Array.from({ length: extra.aired }, (_, i) => ({ episode: (extra.first || 1) + i, aired: true })) }),
      haveEpisodes: async () => Object.assign(new Set(extra.have || []), { queued: new Set() }),
      ...extra.deps,
    },
  };
}

test('Black Clover season 1: one 170-episode batch instead of 170 torrents', async () => {
  const cat = [
    nyaa('[SubsPlease] Black Clover (01-170) (1080p) [Batch]', 412, 233 * GB),
    nyaa('[Erai-raws] Black Clover (TV) - 001 ~ 170 [720p][BATCH][Multiple Subtitle]', 90, 120 * GB),
    nyaa('[Judas] Black Clover (Seasons 1-4 + Extras) [BD 1080p][HEVC x265 10bit] (Batch)', 1207, 58 * GB),
    nyaa('[SubsPlease] Black Clover - 176 (1080p) [DC022518].mkv', 2784, 1.4 * GB),
  ];
  const { deps: d, added } = deps(cat, { title: 'Black Clover', aired: 170 });
  const job = await wait(startSmartJob({ type: 'tv', title: 'Black Clover', season: 1, anime: clover, want: { profile: 'balanced' }, requester: 'bc1' }, d));
  assert.deepEqual(added, ['[SubsPlease] Black Clover (01-170) (1080p) [Batch]']);
  assert.equal(job.outcome, 'started');
  assert.equal(job.added[0].episodes.length, 170);
});

test('Frieren (TMDB: one season of 38): the season 1 batch, then the season 2 batch', async () => {
  const cat = [
    nyaa('[SubsPlease] Sousou no Frieren (01-28) (1080p) [Batch]', 800, 40 * GB),
    nyaa('[SubsPlease] Sousou no Frieren S2 (01-10) (1080p) [Batch]', 300, 14 * GB),
    nyaa('[SubsPlease] Sousou no Frieren S2 - 03 (1080p) [7556A22B].mkv', 900, 1.4 * GB),
  ];
  const { deps: d, added } = deps(cat, { title: 'Frieren: Beyond Journey\'s End', aired: 38 });
  const job = await wait(startSmartJob({ type: 'tv', title: 'Frieren: Beyond Journey\'s End', season: 1, anime: frieren, want: { profile: 'balanced' }, requester: 'fr1' }, d));
  assert.deepEqual(added, ['[SubsPlease] Sousou no Frieren (01-28) (1080p) [Batch]', '[SubsPlease] Sousou no Frieren S2 (01-10) (1080p) [Batch]']);
  assert.equal(job.outcome, 'started');
});

test('single anime episodes are found by absolute or per-season number, never a batch or another show', async () => {
  const cat = [
    nyaa('[SubsPlease] Black Clover - 176 (1080p) [DC022518].mkv', 2784, 1.4 * GB),
    nyaa('[Erai-raws] Black Clover 2nd Season - 05 [1080p CR WEB-DL AVC AAC][MultiSub][C8D18DEA]', 400, 1.3 * GB),
    nyaa('[Erai-raws] Mugyutto! Black Clover - 06 [1080p]', 900, 0.2 * GB),
  ];
  const { deps: d, added } = deps(cat, { title: 'Black Clover', aired: 6, have: [1, 2, 3, 4] });
  const job = await wait(startSmartJob({ type: 'tv', title: 'Black Clover', season: 2, anime: clover, want: { profile: 'balanced' }, requester: 'bc2' }, d));
  assert.deepEqual(added, ['[Erai-raws] Black Clover 2nd Season - 05 [1080p CR WEB-DL AVC AAC][MultiSub][C8D18DEA]', '[SubsPlease] Black Clover - 176 (1080p) [DC022518].mkv']);
  assert.equal(job.outcome, 'started');
});

// One Piece as TMDB really has it: 23 seasons numbered on from one to the next (season 21 = 892-1088),
// and a live-action series of the same name from 2023.
const OP_SEASONS = [61, 16, 14, 39, 13, 52, 33, 35, 73, 45, 26, 14, 101, 58, 62, 50, 56, 55, 74, 14, 197, 67, 25];
const onePieceReal = ctxOf({ title: 'One Piece', keys: ['One Piece'], seasons: OP_SEASONS, entries: [[['One Piece'], null]], continuous: true,
  year: 1999, years: [1999, 2001, 2001, 2001, 2002, 2002, 2003, 2004, 2004, 2006, 2007, 2007, 2008, 2009, 2010, 2011, 2013, 2014, 2016, 2016, 2019, 2023, 2025] });

test('One Piece: TMDB’s continuous numbering, absolute fansub numbers and season-style names agree', () => {
  assert.equal(place('[SubsPlease] One Piece - 1085 (1080p) [A02F35FE].mkv', onePieceReal), 'S21E1085');
  assert.equal(place('[SubsPlease] One Piece - 892 (1080p) [A02F35FE].mkv', onePieceReal), 'S21E892');
  assert.equal(place('[SubsPlease] One Piece - 61 (1080p) [A02F35FE].mkv', onePieceReal), 'S1E61');
  assert.equal(place('[SubsPlease] One Piece - 62 (1080p) [A02F35FE].mkv', onePieceReal), 'S2E62');
  assert.equal(place('One.Piece.S21E1085.1080p.WEB.x264.mkv', onePieceReal), 'S21E1085', 'TMDB’s own number');
  assert.equal(place('One.Piece.S21E05.1080p.WEB.x264.mkv', onePieceReal), 'S21E896', 'counted within the season');
  assert.deepEqual(episodesInSeason('[Erai-raws] One Piece - 1001 ~ 1010 [1080p][Multiple Subtitle]', 21, onePieceReal, { file: false }),
    [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010]);
  assert.ok(episodeQueriesAnime(onePieceReal, 21, 1085).includes('One Piece 1085'));
});

test('a year that is neither the show’s nor the season’s is another show (One Piece live action)', () => {
  assert.equal(place('One Piece (2023) Season 1 S01 (1080p NF WEB-DL x265 HEVC 10bit EAC3 Atmos 5.1 Garshasp) [QxR]', onePieceReal), null);
  assert.equal(place('[Judas] One Piece (1999) - 1085 [1080p].mkv', onePieceReal), 'S21E1085');
  assert.equal(place('[ASW] One Piece (2023) - 1085 [1080p].mkv', onePieceReal), null, 'season 21 began in 2019');
  assert.equal(place('[ASW] One Piece (2023) - 1090 [1080p].mkv', onePieceReal), 'S22E1090', 'season 22 began in 2023');
});

test('undated seasons take their year from the dated seasons around them', () => {
  // As TMDB really lists One Piece: most seasons have no date of their own.
  const undated = ctxOf({ title: 'One Piece', keys: ['One Piece'], continuous: true, seasons: [61, 16, 14, 39], year: 1999,
    years: [1999, null, null, 2016], entries: [[['One Piece'], null]] });
  assert.equal(place('[ASW] One Piece (2001) - 62 [1080p].mkv', undated), 'S2E62', 'between 1999 and 2016');
  assert.equal(place('[ASW] One Piece (2023) - 62 [1080p].mkv', undated), null, 'long after the next dated season');
  assert.equal(place('One Piece (2023) Season 1 S01 (1080p NF WEB-DL x265 HEVC 10bit EAC3 Atmos 5.1 Garshasp) [QxR]', undated), null, 'the live-action series');
});

test('One Piece season 1: the anime’s batch, never the live-action season', async () => {
  const cat = [
    nyaa('One Piece (2023) Season 1 S01 (1080p NF WEB-DL x265 HEVC 10bit EAC3 Atmos 5.1 Garshasp) [QxR]', 900, 12 * GB),
    nyaa('[Erai-raws] One Piece - 001 ~ 061 [1080p][BATCH][Multiple Subtitle]', 40, 30 * GB),
  ];
  const { deps: d, added } = deps(cat, { title: 'One Piece', aired: 61 });
  const job = await wait(startSmartJob({ type: 'tv', title: 'One Piece', season: 1, anime: onePieceReal, want: { profile: 'balanced' }, requester: 'op1' }, d));
  assert.deepEqual(added, ['[Erai-raws] One Piece - 001 ~ 061 [1080p][BATCH][Multiple Subtitle]']);
  assert.equal(job.added[0].episodes.length, 61);
});

test('an episode range (Black Clover 150-170) takes the batch with everything else switched off', async () => {
  const cat = [
    nyaa('[SubsPlease] Black Clover (01-170) (1080p) [Batch]', 412, 233 * GB),
    ...Array.from({ length: 21 }, (_, i) => nyaa(`[SubsPlease] Black Clover - ${150 + i} (1080p) [AB${i}].mkv`, 50, 1.4 * GB)),
  ];
  const trims = [];
  const { deps: d, added } = deps(cat, { title: 'Black Clover', aired: 170, have: [152],
    deps: { trimPack: async (link, season, owned) => { trims.push(owned); return null; } } });
  const range = Array.from({ length: 21 }, (_, i) => 150 + i);
  const job = await wait(startSmartJob({ type: 'tv', title: 'Black Clover', season: 1, episodes: range, range: true, anime: clover, want: { profile: 'balanced' }, requester: 'bcr' }, d));
  assert.deepEqual(added, ['[SubsPlease] Black Clover (01-170) (1080p) [Batch]']);
  assert.equal(trims[0].has(1) && trims[0].has(149) && trims[0].has(152), true, 'outside the range and owned: switched off');
  assert.equal(trims[0].has(150), false);
  assert.deepEqual(job.added[0].episodes, range.filter((e) => e !== 152));
  assert.equal(job.outcome, 'started');
});

test('retrying unavailable episodes (no range) still goes episode by episode', async () => {
  const cat = [
    nyaa('[SubsPlease] Black Clover (01-170) (1080p) [Batch]', 412, 233 * GB),
    ...[10, 11, 12].map((e) => nyaa(`[SubsPlease] Black Clover - ${e} (1080p) [CD${e}].mkv`, 50, 1.4 * GB)),
  ];
  const { deps: d, added } = deps(cat, { title: 'Black Clover', aired: 170 });
  await wait(startSmartJob({ type: 'tv', title: 'Black Clover', season: 1, episodes: [10, 11, 12], anime: clover, want: { profile: 'balanced' }, requester: 'bcu' }, d));
  assert.equal(added.length, 3);
  assert.ok(added.every((n) => !/Batch/.test(n)));
});

test('One Piece season 21 (episodes 892-1088 on TMDB): a 892-1088 batch covers it', async () => {
  const cat = [nyaa('[Erai-raws] One Piece - 892 ~ 1088 [1080p][BATCH][Multiple Subtitle]', 120, 200 * GB)];
  const { deps: d, added } = deps(cat, { title: 'One Piece', aired: 197, first: 892 });
  const job = await wait(startSmartJob({ type: 'tv', title: 'One Piece', season: 21, anime: onePieceReal, want: { profile: 'balanced' }, requester: 'op21' }, d));
  assert.deepEqual(added, ['[Erai-raws] One Piece - 892 ~ 1088 [1080p][BATCH][Multiple Subtitle]']);
  assert.equal(job.added[0].episodes.length, 197);
  assert.equal(job.added[0].episodes[0], 892);
});

test('more episodes of a batch on the server: same batch, skipped episodes back on, a rival not added', async () => {
  const here = nyaa('[Erai-raws] Black Clover (TV) - 001 ~ 170 [1080p][BATCH]', 107, 233 * GB);
  const rival = nyaa('[SubsPlease] Black Clover (01-170) (1080p) [Batch]', 412, 231 * GB);
  const reopened = [];
  const { deps: d, added } = deps([rival, here], { title: 'Black Clover', aired: 170, have: Array.from({ length: 101 }, (_, i) => 70 + i),
    deps: {
      addDownload: async ({ name }) => { added.push(name); return { existing: name === here.name }; },
      torrentsHere: async () => new Set([/btih:(\w+)/.exec(here.magnet)[1]]),
      trimPack: async () => { throw new Error('a pack on the server is never trimmed'); },
      removePack: async () => { throw new Error('a pack on the server is never removed'); },
      reopenPack: async (link, season, owned) => { reopened.push(owned); return { covered: new Set(Array.from({ length: 69 }, (_, i) => i + 1)), skipped: 0, reopened: 69 }; },
    } });
  const job = await wait(startSmartJob({ type: 'tv', title: 'Black Clover', season: 1, anime: clover, want: { profile: 'balanced' }, requester: 'bcm' }, d));
  assert.deepEqual(added, [here.name]);
  assert.equal(reopened[0].has(70), true, 'what you have stays as it is');
  assert.equal(reopened[0].has(1), false);
  assert.equal(job.added[0].episodes.length, 69);
  assert.equal(job.outcome, 'started');
});

test('a batch on the server with nothing new is left alone, and Best Quality still looks further', async () => {
  const here = nyaa('[Erai-raws] Black Clover (TV) - 001 ~ 170 [1080p][BATCH]', 107, 233 * GB);
  const rival = nyaa('[Judas] Black Clover (01-170) (1080p) [BluRay] [Batch]', 412, 300 * GB);
  const hash = /btih:(\w+)/.exec(here.magnet)[1];
  let removed = 0;
  const empty = deps([here], { title: 'Black Clover', aired: 170, have: [],
    deps: { addDownload: async () => ({ existing: true }), torrentsHere: async () => new Set([hash]), reopenPack: async () => ({ covered: new Set(), skipped: 0 }), removePack: async () => { removed++; } } });
  await wait(startSmartJob({ type: 'tv', title: 'Black Clover', season: 1, anime: clover, want: { profile: 'balanced' }, requester: 'bcn' }, empty.deps));
  assert.equal(removed, 0);
  const best = deps([rival, here], { title: 'Black Clover', aired: 170, have: [], deps: { torrentsHere: async () => new Set([hash]), trimPack: async () => null } });
  await wait(startSmartJob({ type: 'tv', title: 'Black Clover', season: 1, anime: clover, want: { profile: 'best' }, requester: 'bco' }, best.deps));
  assert.equal(best.added.includes(rival.name), true);
});

test('isDualAudio: every spelling on the sites, not "Dual" in a title or a dub in another language', () => {
  for (const name of [
    '[Judas] Sousou no Frieren (Season 02) [1080p][HEVC x265 10bit][Dual-Audio]',
    '[EMBER] Frieren (2023) (Season 1) [BDRip] [1080p Dual Audio HEVC 10 bits DDP]',
    'Black.Clover.S01.1080p.BluRay.Dual-Audio.Opus.2.0.AV1-Pi13',
    'Black Clover S02E04 Day of Atonement 1080p CR WEB-DL DUAL AAC2.0 H.264-VARYG',
    'Some.Show.S01.1080p.DualAudio.x265',
    'D:\\media\\[DB] Some Show [Dual Audio 10bit 1080p]\\Episode 01.mkv',
    '[Judas] Show [Dual-Audio][Subs: German, French]',
  ]) assert.equal(isDualAudio(name), true, name);
  for (const name of [
    '[SubsPlease] Black Clover (01-170) (1080p) [Batch]',
    '[Group] Dual Parallel Trouble Adventure - 01 (1080p)',
    'Your Name 2016 1080p Dual Audio Hindi English',
    'Show S01 1080p German Dual Audio',
    '',
  ]) assert.equal(isDualAudio(name), false, name);
});

test('Dubbed: searches ask for dual audio and only a dual-audio batch is added', async () => {
  const cat = [
    nyaa('[SubsPlease] Black Clover (01-170) (1080p) [Batch]', 412, 233 * GB),
    nyaa('Black.Clover.S01.1080p.BluRay.Dual-Audio.Opus.2.0.AV1-Pi13', 40, 90 * GB),
    nyaa('[Group] Black Clover (01-170) (1080p) [Dual Audio Hindi] [Batch]', 900, 90 * GB),
  ];
  const { deps: d, added } = deps(cat, { title: 'Black Clover', aired: 170 });
  const queries = [];
  const plain = d.searchTorrents;
  d.searchTorrents = (q, t) => { queries.push(q); return plain(q, t); };
  const job = await wait(startSmartJob({ type: 'tv', title: 'Black Clover', season: 1, anime: clover, dub: true, want: { profile: 'balanced' }, requester: 'dub1' }, d));
  assert.deepEqual(added, ['Black.Clover.S01.1080p.BluRay.Dual-Audio.Opus.2.0.AV1-Pi13']);
  assert.equal(job.outcome, 'started');
  assert.ok(queries.length && queries.every((q) => /\bdual$/.test(q)), queries.join(' | '));
});

test('Dubbed: no dual-audio release means nothing is added and it says so, never a subtitled copy', async () => {
  const cat = [nyaa('[SubsPlease] Black Clover (01-170) (1080p) [Batch]', 412, 233 * GB), nyaa('[SubsPlease] Black Clover - 176 (1080p) [DC022518].mkv', 2784, 1.4 * GB)];
  const { deps: d, added } = deps(cat, { title: 'Black Clover', aired: 2 });
  const job = await wait(startSmartJob({ type: 'tv', title: 'Black Clover', season: 1, anime: clover, dub: true, want: { profile: 'balanced' }, requester: 'dub2' }, d));
  assert.deepEqual(added, []);
  assert.equal(job.outcome, 'none');
  assert.match(job.message, /dual-audio/);
});

test('Dubbed and subtitled requests of one season are separate jobs', async () => {
  const { deps: d } = deps([], { title: 'Black Clover', aired: 1 });
  const spec = { type: 'tv', title: 'Black Clover', season: 1, anime: clover, want: {}, requester: 'dub3' };
  const a = startSmartJob(spec, d), b = startSmartJob({ ...spec, dub: true }, d);
  assert.notEqual(a, b);
  await wait(a); await wait(b);
});

test('versions: a dual-audio copy is its own version beside a subtitled one in the same quality', () => {
  const sub = versionInfo({ file: '[SubsPlease] Frieren - 01 (1080p WEB).mkv', full: 'D:\\media\\[SubsPlease] Frieren\\[SubsPlease] Frieren - 01 (1080p WEB).mkv' });
  const dub = versionInfo({ file: 'Frieren - 01 (1080p WEB).mkv', full: 'D:\\media\\[Judas] Frieren [Dual-Audio]\\Frieren - 01 (1080p WEB).mkv' });
  assert.notEqual(sub.versionSignature, dub.versionSignature);
  assert.equal(dub.versionDubbed, true);
  assert.equal(sub.versionDubbed, undefined);
  assert.match(dub.versionLabel, /Dual audio/);
});

// NANA, 2026-11-12: EMBER's batch names its files "S01E01-Episode Title [CRC].mkv" (no show name, dash
// straight after the number). Nothing in it was readable, so the batch was deleted 3 s after it was added
// and the season fell back to 31 thin single-episode torrents with 16 episodes missing.
const nana = ctxOf({ title: 'NANA', keys: ['NANA'], seasons: [47], entries: [[['NANA'], 47]], year: 2006 });
test('EMBER file names (S01E05-Episode Title) are read as episodes', () => {
  assert.equal(place('S01E01-Prologue Nana and NANA [D6BE2D15].mkv', nana), 'S1E1');
  assert.equal(place('S01E04-Nana\'s Love, NANA\'s Dream [9D2A59D8].mkv', nana), 'S1E4');
  assert.deepEqual(episodesIn('S01E47-Title [ABCDEF12].mkv', 1, nana), [47]);
  assert.deepEqual(parseAnimeName('[SubsPlease] Show S01E13-E25 (1080p) [Batch]').episodes.length, 13, 'ranges still ranges');
});

test('a batch whose files can\'t be read is kept whole, never deleted', async () => {
  const cat = [nyaa('[EMBER] Nana (2006) (Season 1) [BDRip] [1080p Dual Audio HEVC 10 bits] (Batch)', 188, 28.8 * GB)];
  let removed = 0;
  const { deps: d, added } = deps(cat, { title: 'NANA', aired: 47, have: [],
    deps: { trimPack: async () => ({ covered: new Set(), skipped: 0, allOwned: false }), removePack: async () => { removed++; } } });
  const job = await wait(startSmartJob({ type: 'tv', title: 'NANA', season: 1, anime: nana, want: { profile: 'balanced' }, requester: 'nana' }, d));
  assert.equal(removed, 0);
  assert.equal(added.length, 1);
  assert.equal(job.added[0].episodes.length, 47);
  assert.equal(job.outcome, 'started');
});

// Steel Ball Run (TMDB JoJo S06) is two AniList entries ("1st STAGE" 1 ep + "2nd & 3rd STAGE"), but fansubs number it
// as one run ("Steel Ball Run - 07") and AniList's "(TV)" name hides "JoJos Bizarre Adventure S06E07" (2026-11-20).
test('anime: split AniList seasons named as one (JoJo Steel Ball Run, Stone Ocean Part 2)', () => {
  const jojo = ctxOf({ title: 'JoJo\'s Bizarre Adventure', keys: ['JoJo no Kimyou na Bouken (TV)', 'JoJo\'s Bizarre Adventure', 'JoJo no Kimyou na Bouken: Steel Ball Run'],
    seasons: [26, 48, 39, 39, 38, 12], entries: [[['JoJo no Kimyou na Bouken (TV)'], 26], [['JoJo no Kimyou na Bouken: Stardust Crusaders'], 24],
      [['JoJo no Kimyou na Bouken: Stardust Crusaders - Egypt-hen'], 24], [['JoJo no Kimyou na Bouken: Diamond wa Kudakenai'], 39],
      [['JoJo no Kimyou na Bouken: Ougon no Kaze'], 39], [['JoJo no Kimyou na Bouken: Stone Ocean'], 12], [['JoJo no Kimyou na Bouken: Stone Ocean Part 2'], 26],
      [['JoJo no Kimyou na Bouken: Steel Ball Run - 1st STAGE'], 1], [['JoJo no Kimyou na Bouken: Steel Ball Run - 2nd & 3rd STAGE'], null]] });
  assert.deepEqual(episodesInSeason('[Erai-raws] JoJo no Kimyou na Bouken: Steel Ball Run - 07 [1080p NF WEB-DL AVC AAC][MultiSub][6803E7AC]', 6, jojo, { file: false }), [7]);
  assert.deepEqual(episodesInSeason('[ToonsHub] JoJos Bizarre Adventure S06E07 1080p NF WEB-DL DUAL AAC2.0 H.264 (JoJo no Kimyou na Bouken: Steel Ball Run, Dual-Audio, Multi-Subs)', 6, jojo, { file: false }), [7]);
  assert.deepEqual(episodesInSeason('[Erai-raws] JoJo no Kimyou na Bouken: Stone Ocean - 13 [1080p]', 5, jojo, { file: false }), [13]);
  assert.deepEqual(episodesInSeason('[Erai-raws] JoJo no Kimyou na Bouken: Ougon no Kaze - 05 [1080p]', 4, jojo, { file: false }), [5]);
  const qs = episodeQueriesAnime(jojo, 6, 7).slice(0, 5);
  assert.ok(qs.includes('JoJo no Kimyou na Bouken: Steel Ball Run 07'), qs.join(' | '));
  assert.ok(qs.includes('JoJo\'s Bizarre Adventure S06E07'), qs.join(' | '));
});

// Attack on Titan: TMDB's season 4 has 28 episodes (The Final Chapters are specials there).
const aot = ctxOf({ title: 'Attack on Titan', keys: ['Shingeki no Kyojin', 'Attack on Titan'], seasons: [25, 12, 22, 28],
  entries: [[['Shingeki no Kyojin'], 25], [['Shingeki no Kyojin Season 2'], 12], [['Shingeki no Kyojin Season 3'], 12],
    [['Shingeki no Kyojin Season 3 Part 2'], 10], [['Shingeki no Kyojin: The Final Season'], 16], [['Shingeki no Kyojin: The Final Season Part 2'], 12]] });
test('anime: past the end of a named season stays in it; worded brackets name the part', () => {
  assert.equal(place('[Baws] Attack on Titan - S04E30 v3 - The Final Chapters (Part 2) (WEB 1080p HEVC EAC3 AAC) [766C95C2].mp4', aot), 'S4E30',
    'not absolute 30 (S02E05): season 2 played the series finale');
  assert.equal(place('[Anime Time] Attack on Titan - 26.mp4', aot), 'S2E1');
  assert.equal(place('[AnimeRG] Shingeki no Kyojin (The Final Season) - 15 [1080p 10bit Dual Audio] (Attack on Titan - 74).mkv', aot), 'S4E15');
  assert.equal(place('[SubsPlease] Shingeki no Kyojin (The Final Season) - 76 (1080p) [4A116C1E].mkv', aot), 'S4E17', 'absolute within the part');
});

test('library files: shows that share a name are told apart by year and episode count; cached contexts re-placed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-anime-'));
  const hxh = (id, year, counts) => ({ ...ctxOf({ id, title: 'Hunter x Hunter', keys: ['Hunter x Hunter', 'HxH'], seasons: counts, year, years: counts.map((_, i) => year + i),
    entries: [[['Hunter x Hunter'], counts.reduce((a, b) => a + b, 0)]] }), v: 4 });
  const kenshin = (id, year, counts) => ({ ...ctxOf({ id, title: 'Rurouni Kenshin', keys: ['Rurouni Kenshin'], seasons: counts, year, years: counts.map((_, i) => year + i),
    entries: [[['Rurouni Kenshin'], counts[0]]] }), v: 4 });
  const kon = { ...ctxOf({ id: 42253, title: 'K-ON!', keys: ['K-ON!'], seasons: [12, 24], entries: [[['K-ON!'], 13], [['K-ON!!'], 26]] }), v: 4 };
  kon.entries[1].from = 14; // as an older Lilin placed it
  const saved = { 'tv:45952': hxh(45952, 1999, [62]), 'tv:46298': hxh(46298, 2011, [62, 74, 12]),
    'tv:28136': kenshin(28136, 1996, [27, 35, 32]), 'tv:210879': kenshin(210879, 2023, [47]), 'tv:42253': kon };
  try {
    fs.writeFileSync(path.join(dir, '.lilin-anime.json'), JSON.stringify(saved));
    initAnime({ dataDir: dir });
    assert.equal(contextForTitle('K-ON!').entries[1].from, 13);
    const at = (title, year, name, opts) => { const x = placeFile({ title, year }, name, opts); return x && `${x.title} ${x.year} S${x.season}E${x.episode}`; };
    const erai = ['[Erai-raws] Hunter X Hunter - 01 ~ 148 [1080p][Multiple Subtitle]', 'TV'];
    assert.equal(at('Hunter X Hunter', null, '[Erai-raws] Hunter X Hunter - 005 [1080p][Multiple Subtitle].mkv', { folders: erai, prefer: 45952 }), 'Hunter x Hunter 2011 S1E5');
    assert.equal(at('Hunter X Hunter', null, '[Erai-raws] Hunter X Hunter - 063 [1080p][Multiple Subtitle].mkv', { folders: erai, prefer: 45952 }), 'Hunter x Hunter 2011 S2E1');
    assert.equal(at('Hunter X Hunter', null, '[X] Hunter X Hunter - 005 [1080p].mkv', { folders: ['Hunter X Hunter', 'TV'], prefer: 45952 }), 'Hunter x Hunter 1999 S1E5', 'the name’s own show');
    assert.equal(at('Hunter X Hunter', 2011, '[X] Hunter X Hunter - 005 [1080p].mkv'), 'Hunter x Hunter 2011 S1E5');
    // The year from the folder ("Rurouni Kenshin (2023) S01/S01E01-Kenshin - Himura Battosai.mp4") picks the remake.
    assert.equal(at('Rurouni Kenshin', 2023, 'S01E01-Kenshin - Himura Battosai [8F39209C].mp4', { prefer: 28136 }), 'Rurouni Kenshin 2023 S1E1');
    assert.equal(at('Rurouni Kenshin', 1996, 'S01E01-Kenshin - Himura Battosai [8F39209C].mp4'), 'Rurouni Kenshin 1996 S1E1');
    assert.equal(at('Rurouni Kenshin', 2010, 'S01E01-Kenshin.mp4'), null, 'neither show’s year');
  } finally {
    initAnime({});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
