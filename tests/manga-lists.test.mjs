import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import * as reviews from '../src/reviews.js';
import * as profiles from '../src/profiles.js';
import * as friends from '../src/friends.js';
import * as lb from '../src/letterboxd.js';
import * as lists from '../src/lists.js';
import * as anime from '../src/anime-lists.js';
import * as mangaLists from '../src/manga-lists.js';
import * as manga from '../src/manga.js';

// One database for the file (manga.js makes its tables once per process); a new person per test.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-manga-lists-'));
accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
reviews.initReviews();
friends.initFriends();
profiles.initProfiles();
lb.initLetterboxd();
lists.initLists();
manga.readTotals(0); // Comics' tables
let people = 0;
function setup() {
  const n = ++people;
  return { ebi: accounts.updateMe(accounts.userFor({ headers: { 'cf-access-authenticated-user-email': `ebi${n}@example.test` } }), { name: `ebi${n}` }) };
}

const animeRow = (o) => ({ status: 2, score: 0, is_rewatching: 0, num_watched_episodes: 12, anime_num_episodes: 12, updated_at: 1, anime_title: 'X',
  anime_url: '/anime/1/X', anime_image_path: null, ...o });
const mangaRow = (o) => ({ status: 1, score: 0, is_rereading: 0, num_read_chapters: 10, manga_num_chapters: 100, updated_at: 100, manga_title: 'Kimetsu no Yaiba',
  manga_english: 'Demon Slayer', manga_url: '/manga/96792/Kimetsu_no_Yaiba', manga_image_path: 'https://cdn.myanimelist.net/images/manga/3/179023.jpg',
  manga_media_type_string: 'Manga', ...o });
const malWith = (animeRows, mangaRows, html = null) => ({ mal: (u, o = {}) => anime.readMal(u, { ...o, page: async () => animeRows, mangaPage: async () => mangaRows, profile: async () => html }) });

test('MyAnimeList manga: numbers, reading now, finished, favourites, and every entry with its other names', async () => {
  const html = '<ul id="manga_favorites"><li class="btn-fav" title="Berserk"><a href="https://myanimelist.net/manga/2/Berserk" class="link">'
    + '<img data-src="https://cdn.myanimelist.net/r/140x220/images/manga/1/157897.jpg?s=1"></a></li></ul>';
  const got = await anime.readMal('ebi', { page: async () => [], profile: async () => html, mangaPage: async () => [
    mangaRow({}),
    mangaRow({ status: 2, manga_title: 'Berserk', manga_english: 'Berserk', manga_url: '/manga/2/Berserk', num_read_chapters: 380, score: 10, updated_at: 50 }),
    mangaRow({ status: 6, manga_title: 'Plan', manga_url: '/manga/3/Plan', num_read_chapters: 0 }),
    mangaRow({ status: 2, manga_title: 'Some Novel', manga_url: '/manga/4/N', manga_media_type_string: 'Light Novel', score: 6 }),
  ] });
  assert.deepEqual(got.manga.stats, { count: 4, completed: 2, chapters: 400, mean: 8 });
  assert.deepEqual(got.manga.reading.map((e) => [e.title, e.progress, e.episodes]), [['Kimetsu no Yaiba', 10, 100]]);
  assert.deepEqual(got.manga.favorites.map((e) => e.url), ['https://myanimelist.net/manga/2/Berserk']);
  const berserk = got.mangaItems.find((e) => e.title === 'Berserk');
  assert.equal(berserk.fav, true);
  assert.equal(got.mangaItems.find((e) => e.title === 'Kimetsu no Yaiba').titles[0], 'Demon Slayer');
  assert.equal(got.mangaItems.find((e) => e.title === 'Some Novel').kind, 'novel');
  assert.equal(got.mangaFull, null, 'the full list only when it is shown');
});

test('AniList manga: read from the manga collection, manhwa by country', async () => {
  const query = async (q) => {
    if (q.includes('type:MANGA')) {
      return { MediaListCollection: { lists: [{ isCustomList: false, entries: [
        { status: 'CURRENT', progress: 120, score: 9, updatedAt: 5, media: { siteUrl: 'https://anilist.co/manga/105398', chapters: 200, countryOfOrigin: 'KR',
          synonyms: ['Na Honjaman Level Up'], title: { userPreferred: 'Na Honjaman Level Up', english: 'Solo Leveling', romaji: 'Na Honjaman Level Up' } } }] }] } };
    }
    if (q.includes('MediaListCollection')) return { MediaListCollection: { lists: [] } };
    return { User: { name: 'ebi', statistics: { anime: {} }, favourites: { manga: { nodes: [] } } } };
  };
  const got = await anime.readAnilist('ebi', { query });
  assert.equal(got.manga.stats.chapters, 120);
  assert.deepEqual(got.mangaItems[0].titles, ['Solo Leveling', 'Na Honjaman Level Up']);
  assert.equal(got.mangaItems[0].kind, 'manhwa');
});

test('the profile gets a Manga part and its full list; unlink forgets it', async () => {
  const { ebi } = setup();
  await anime.link(ebi.id, 'mal', 'ebi_chan', { readers: malWith([animeRow({})], [mangaRow({})]) });
  const v = anime.viewOf(ebi.id)[0];
  assert.equal(v.manga.reading[0].title, 'Kimetsu no Yaiba');
  assert.equal(v.manga.url, 'https://myanimelist.net/mangalist/ebi_chan');
  await anime.setShowFull(ebi.id, 'mal', true, { readers: malWith([animeRow({})], [mangaRow({})]) });
  assert.equal(anime.fullListOf(ebi.id, 'mal', 'manga').entries[0].t, 'Kimetsu no Yaiba');
  assert.equal(anime.viewOf(ebi.id)[0].manga.fullCount, 1);
  await anime.setShowFull(ebi.id, 'mal', false);
  assert.equal(anime.fullListOf(ebi.id, 'mal', 'manga'), null);
  anime.unlink(ebi.id, 'mal');
  assert.equal(accounts.database().prepare('SELECT COUNT(*) AS n FROM manga_list_import').get().n, 0);
});

test('anime scores become stars and thumbs on titles Lilin has; their own stay; unlink takes ours back', async () => {
  const map = await import('../src/anime-map.js');
  map.use(map.compact([{ mal_id: 19, themoviedb_id: { tv: 30981 } }, { mal_id: 20, themoviedb_id: { tv: 46260 } }, { mal_id: 21, themoviedb_id: { tv: 1 } }]));
  const { ebi } = setup();
  const d = accounts.database();
  d.prepare(`INSERT INTO reviews (user_id, title_key, stars, text, spoiler, title, created_at, updated_at) VALUES (?, 'tv:1', 1, '', 0, 'Mine', 1, 1)`).run(ebi.id);
  const rows = (s) => [animeRow({ anime_id: 19, anime_url: '/anime/19/Monster', anime_title: 'Monster', score: s, updated_at: 1700000000 }),
    animeRow({ anime_id: 20, anime_url: '/anime/20/Naruto', anime_title: 'Naruto', score: 3 }),
    animeRow({ anime_id: 21, anime_url: '/anime/21/Mine', anime_title: 'Mine', score: 10 })];
  await anime.link(ebi.id, 'mal', 'ebi_chan', { readers: malWith(rows(10), []) });
  const stars = (k) => d.prepare('SELECT stars FROM reviews WHERE user_id = ? AND title_key = ?').get(ebi.id, k)?.stars ?? null;
  const thumb = (k) => d.prepare('SELECT value FROM ratings WHERE user_id = ? AND title_key = ?').get(ebi.id, k)?.value ?? null;
  assert.equal(stars('tv:30981'), 5);
  assert.equal(thumb('tv:30981'), 1);
  assert.equal(stars('tv:46260'), 1.5);
  assert.equal(thumb('tv:46260'), -1);
  assert.equal(stars('tv:1'), 1, 'their own stars win');
  // the score changes there: ours follows (8 = 4 stars, no thumb)
  await anime.sync(ebi.id, 'mal', { readers: malWith(rows(8), []) });
  assert.equal(stars('tv:30981'), 4);
  assert.equal(thumb('tv:30981'), null);
  anime.unlink(ebi.id, 'mal');
  assert.equal(stars('tv:30981'), null);
  assert.equal(thumb('tv:46260'), null);
  assert.equal(stars('tv:1'), 1);
});

test('manga entries come into Comics: place, follow, thumbs; their own thumb wins; unchanged entries are left alone', async () => {
  const { ebi } = setup();
  const d = accounts.database();
  const items = [
    { url: 'https://myanimelist.net/manga/1/A', title: 'A', titles: [], kind: 'manga', progress: 3, score: 10, status: 'watching', updated: 100, fav: false },
    { url: 'https://myanimelist.net/manga/2/B', title: 'B', titles: [], kind: 'manga', progress: 2, score: 3, status: 'completed', updated: 90, fav: false },
    { url: 'https://myanimelist.net/manga/3/C', title: 'C', titles: [], kind: 'manga', progress: 0, score: 0, status: 'planning', updated: 80, fav: false },
    { url: 'https://myanimelist.net/manga/4/Gone', title: 'Gone', titles: [], kind: 'manhwa', progress: 7, score: 0, status: 'completed', updated: 70, fav: false },
  ];
  mangaLists.takeMangaList(ebi.id, 'mal', items, { run: false });
  d.prepare('INSERT INTO manga_rating (user_id, manga_id, value, title, at) VALUES (?, 12, 1, ?, 1)').run(ebi.id, 'B'); // their own
  const ids = { A: 11, B: 12 };
  const chapters = (id) => [1, 2, 3, 4].map((n) => ({ id: id * 100 + n, chapterNumber: n }));
  const finds = [];
  const followed = [];
  const run = () => mangaLists.bring(ebi.id, { pause: 0, find: async (e) => { finds.push(e.title); return ids[e.title] ? { id: ids[e.title], title: `${e.title} (Comics)` } : null; },
    chapters: async (id) => chapters(id), follow: async (u, id) => { followed.push(id); } });
  assert.equal(await run(), 2);
  assert.deepEqual(finds, ['A', 'B', 'Gone'], 'plan-to-read without a score is not looked up');
  assert.deepEqual(followed, [11], 'only what they are reading');
  const read = (id) => d.prepare('SELECT chapter_id FROM manga_read WHERE user_id = ? AND manga_id = ? AND done = 1 ORDER BY chapter_id').all(ebi.id, id).map((r) => r.chapter_id);
  assert.deepEqual(read(11), [1101, 1102, 1103]);
  assert.deepEqual(read(12), [1201, 1202]);
  const thumb = (id) => d.prepare('SELECT value, title FROM manga_rating WHERE user_id = ? AND manga_id = ?').get(ebi.id, id);
  assert.deepEqual({ ...thumb(11) }, { value: 1, title: 'A (Comics)' });
  assert.equal(thumb(12).value, 1, 'their own thumb up stays over a 3/10');
  // nothing changed: nothing looked at again
  finds.length = 0;
  assert.equal(await run(), 0);
  assert.deepEqual(finds, []);
  // the score drops there: our thumb goes; the entry leaves the list: nothing of ours stays
  mangaLists.takeMangaList(ebi.id, 'mal', [{ ...items[0], score: 7 }, items[1]], { run: false });
  await run();
  assert.equal(thumb(11), undefined);
  // reading numbers: Comics counts A (3) and B (2) here; Gone (manhwa, 7 chapters) only on the list
  const totals = anime.importedReading(ebi.id, manga.readTotals(ebi.id));
  assert.equal(totals.chapters, 5);
  mangaLists.takeMangaList(ebi.id, 'mal', [...items.slice(0, 2), items[3]], { run: false });
  const more = anime.importedReading(ebi.id, manga.readTotals(ebi.id));
  assert.equal(more.chapters, 12);
  assert.equal(more.manhwa, 1);
  assert.equal(profiles.stats(ebi.id).chapters, 12);
});
