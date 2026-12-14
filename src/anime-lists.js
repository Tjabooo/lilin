// Anime lists: link a MyAnimeList or AniList account (or both) to a Lilin profile. The profile then shows an Anime
// section with what they're watching there, what they finished last and a few numbers, and a link in the header.
// If they like (Show my full list, off by default), the whole list is kept too and visitors can browse it by status.
//
// Nothing goes into Lilin's own diary (anime sites count seasons and episodes their own way: one entry per cour,
// absolute episode numbers), so a list mostly mirrors what the site says, read again every few hours. What does come
// over: the profile's Episodes number adds what the lists count beyond Lilin's own (importedEpisodes), favourites
// become thumbs up (likeFavorites), and their scores become stars on the titles Lilin has (applyScores; their own
// stars and thumbs here always win).
// Their manga list is read too: a Manga part in the same section, and manga-lists.js brings it into Comics (places,
// follows, thumbs) and the reading numbers. Both sites hand this out on purpose without a key:
//   - AniList: its public GraphQL API (the user's stats, favourites and their latest list entries).
//   - MyAnimeList: the JSON behind a public anime list page (myanimelist.net/animelist/USER/load.json; manga:
//     mangalist/USER/load.json). A private list answers 400, the same as a name that doesn't exist. Favourites aren't in it: they're read off the public
//     profile page (myanimelist.net/profile/USER), and a page that can't be read keeps the last ones.
// Favourites show first in the Anime section, and the profile editor can put the ones Lilin has into the four
// Lilin favourites.
import { database } from './accounts.js';
import { anilistQuery } from './anime.js';
import { keyOf } from './anime-map.js'; // the Lilin title of an entry, so its poster opens the title page here
import { validTitleKey } from './social.js'; // a favourite there is a thumbs up here (the ratings table)
import { takeMangaList, dropMangaList, comicIdsOf } from './manga-lists.js'; // their manga list into Comics
export { importedReading } from './manga-lists.js'; // profiles.js: the reading numbers their manga lists add

export const SERVICES = ['anilist', 'mal'];
export const NAMES = { anilist: 'AniList', mal: 'MyAnimeList' };
export const USERNAME = /^[A-Za-z0-9_-]{2,20}$/;
export const SYNC_EVERY = 6 * 3600 * 1000;
const SHOW = 12;                 // entries kept per shelf (watching, finished)
const FAVS = 25;                 // favourites kept (AniList allows 25 per page; MAL shows 10)
const MAL_PAGE = 300;            // what load.json sends per page
const MAL_PAGES = 15;            // 4,500 entries is plenty
const MAL_URL = process.env.MAL_URL || 'https://myanimelist.net';
const FULL_MAX = 5000;           // entries kept for Show my full list
export const STATUSES = ['watching', 'completed', 'paused', 'dropped', 'planning'];
// The parts of the Anime section someone can switch off (Edit profile → Anime lists); the same for every linked list.
export const PARTS = ['favorites', 'watching', 'finished', 'stats', 'manga'];

const made = new WeakSet(); // databases that have the table (tests open several)
const db = () => { const d = database(); if (!made.has(d)) { made.add(d); initAnimeLists(d); } return d; };
const fail = (status, message) => Object.assign(new Error(message), { status });

export function initAnimeLists(d = db()) {
  d.exec(`
    CREATE TABLE IF NOT EXISTS anime_links (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      service TEXT NOT NULL,
      username TEXT NOT NULL,
      linked_at INTEGER NOT NULL,
      synced_at INTEGER,
      error TEXT,
      data TEXT,
      PRIMARY KEY (user_id, service)
    );
  `);
  // show_full: they chose to show the whole list; full: that list (JSON), kept only while show_full is on
  const cols = new Set(d.prepare('PRAGMA table_info(anime_links)').all().map((c) => c.name));
  if (!cols.has('show_full')) d.exec('ALTER TABLE anime_links ADD COLUMN show_full INTEGER NOT NULL DEFAULT 0');
  if (!cols.has('full')) d.exec('ALTER TABLE anime_links ADD COLUMN full TEXT');
  if (!cols.has('manga_full')) d.exec('ALTER TABLE anime_links ADD COLUMN manga_full TEXT'); // the manga list, same rules as full
  // hidden: the PARTS they switched off (JSON array); no row = everything shows
  // anime_liked: titles a favourite gave a thumbs up once, so taking the thumb off on Lilin sticks
  d.exec('CREATE TABLE IF NOT EXISTS anime_liked (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, title_key TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, title_key))');
  d.exec(`CREATE TABLE IF NOT EXISTS anime_prefs (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, hidden TEXT NOT NULL DEFAULT '[]')`);
  // anime_wrote: the stars (and thumb) a list score put on a title, so a score that changes there moves them along
  // and their own stars or thumb here are never touched (like letterboxd_wrote)
  d.exec('CREATE TABLE IF NOT EXISTS anime_wrote (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, title_key TEXT NOT NULL, stars REAL, thumb INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, title_key))');
}

export function hiddenOf(userId) {
  const r = db().prepare('SELECT hidden FROM anime_prefs WHERE user_id = ?').get(userId);
  const list = r ? parse(r.hidden) : null;
  return Array.isArray(list) ? PARTS.filter((x) => list.includes(x)) : [];
}

// Which parts are switched off: hidden = a list of PARTS (anything else is ignored).
export function setHidden(userId, hidden) {
  const list = PARTS.filter((x) => (Array.isArray(hidden) ? hidden : []).includes(x));
  db().prepare('INSERT INTO anime_prefs (user_id, hidden) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET hidden = excluded.hidden').run(userId, JSON.stringify(list));
  return list;
}

export const cleanUsername = (raw) => {
  const u = String(raw ?? '').trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?(myanimelist\.net\/(profile|animelist)|anilist\.co\/user)\//i, '').replace(/[/?#].*$/, '');
  return USERNAME.test(u) ? u : null;
};
const urlOf = (service, username, type = 'anime') => (service === 'mal' ? `https://myanimelist.net/${type}list/${encodeURIComponent(username)}`
  : `https://anilist.co/user/${encodeURIComponent(username)}/${type === 'manga' ? 'mangalist' : ''}`);
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const text = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
// Only pictures from the sites' own CDNs go into an <img>.
const COVER = /^https:\/\/(cdn\.myanimelist\.net|s4\.anilist\.co|img\.anili\.st)\/[^\s"'<>]+$/;
const cover = (u) => (COVER.test(String(u || '')) ? String(u) : null);
const SITE = /^https:\/\/(myanimelist\.net|anilist\.co)\/[^\s"'<>]*$/;
const site = (u) => (SITE.test(String(u || '')) ? String(u) : null);
const num = (n) => (Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : 0);
const entry = (e) => ({ title: text(e.title), cover: cover(e.cover), url: site(e.url), progress: num(e.progress) || null, episodes: num(e.episodes) || null, score: num(e.score) || null });
// A full-list entry, short keys (a long list is thousands of these): title, cover, url, progress, episodes, score,
// status (STATUSES), updated (seconds).
const fullEntry = (e) => {
  const x = entry(e);
  if (!x.title || !STATUSES.includes(e.status)) return null;
  return { t: x.title, c: x.cover, u: x.url, p: x.progress, e: x.episodes, s: x.score, st: e.status, at: num(e.updated) || 0 };
};
// Every entry they've watched some of or scored, as [site url, episodes watched, score (0-10), updated (seconds),
// title] (planning ones left out): importedEpisodes() adds the episodes to the profile's Episodes number, applyScores()
// turns the scores into stars. Kept even when the full list isn't shown.
const seenOf = (list) => list.filter((e) => e && e.status !== 'planning' && (num(e.progress) || num(e.score)) && site(e.url))
  .map((e) => [site(e.url), num(e.progress), num(e.score), num(e.updated), num(e.score) ? text(e.title) : '']);
const capFull = (list) => list.filter(Boolean).sort((a, b) => b.at - a.at).slice(0, FULL_MAX);

// ---------- reading the sites ----------
const ANILIST_QUERY = `query($n:String){
  User(name:$n){ name siteUrl favourites{ anime(perPage:${FAVS}){ nodes{ id siteUrl episodes title{ userPreferred } coverImage{ large } } }
    manga(perPage:${FAVS}){ nodes{ siteUrl chapters title{ userPreferred } coverImage{ large } } } } statistics{ anime{ count episodesWatched minutesWatched meanScore statuses{ status count } } } }
  w: Page(perPage:${SHOW}){ mediaList(userName:$n, type:ANIME, status_in:[CURRENT,REPEATING], sort:UPDATED_TIME_DESC){ progress score(format:POINT_10_DECIMAL) media{ siteUrl episodes title{ userPreferred } coverImage{ large } } } }
  d: Page(perPage:${SHOW}){ mediaList(userName:$n, type:ANIME, status:COMPLETED, sort:[UPDATED_TIME_DESC]){ progress score(format:POINT_10_DECIMAL) media{ siteUrl episodes title{ userPreferred } coverImage{ large } } } }
}`;
// When each favourite was finished (else last changed) on their list: the date its thumb up here gets.
const ANILIST_FAV_DATES = `query($n:String,$ids:[Int]){ Page(perPage:${FAVS}){ mediaList(userName:$n, mediaId_in:$ids){ mediaId updatedAt completedAt{ year month day } } } }`;
const dayMs = (d) => (d?.year ? Date.UTC(d.year, (d.month || 1) - 1, d.day || 1, 20) : 0);
const ANILIST_FULL = `query($n:String){
  MediaListCollection(userName:$n, type:ANIME){ lists{ isCustomList entries{ status progress updatedAt score(format:POINT_10_DECIMAL) media{ siteUrl episodes title{ userPreferred } coverImage{ medium } } } } }
}`;
// Just what's needed to count watched episodes (seenOf), for people who don't show their full list.
const ANILIST_SEEN = `query($n:String){
  MediaListCollection(userName:$n, type:ANIME){ lists{ isCustomList entries{ status progress updatedAt score(format:POINT_10_DECIMAL) media{ siteUrl title{ userPreferred } } } } }
}`;
// The whole manga list, always (manga-lists.js needs every entry, with every name it goes by, to find it in Comics).
const ANILIST_MANGA = `query($n:String){
  MediaListCollection(userName:$n, type:MANGA){ lists{ isCustomList entries{ status progress updatedAt score(format:POINT_10_DECIMAL)
    media{ siteUrl chapters format countryOfOrigin synonyms title{ userPreferred english romaji } coverImage{ large } } } } }
}`;
// AniList: where a manga comes from and what it is (Comics sorts by manga, manhwa and manhua).
const anilistKind = (m) => (m?.format === 'NOVEL' ? 'novel' : m?.countryOfOrigin === 'KR' ? 'manhwa' : ['CN', 'TW'].includes(m?.countryOfOrigin) ? 'manhua' : 'manga');
const ANILIST_STATUS = { CURRENT: 'watching', REPEATING: 'watching', COMPLETED: 'completed', PAUSED: 'paused', DROPPED: 'dropped', PLANNING: 'planning' };

// full: also read the whole list (a second query), for Show my full list.
export async function readAnilist(username, { query = anilistQuery, full = false } = {}) {
  let data;
  try { data = await query(ANILIST_QUERY, { n: username }); } catch (e) {
    if (/not found|404/i.test(String(e.message))) throw fail(400, 'There’s no AniList user by that name.');
    throw fail(502, 'AniList didn’t answer. Try again in a bit.');
  }
  const user = data?.User;
  if (!user) throw fail(400, 'There’s no AniList user by that name, or their profile is private.');
  const st = user.statistics?.anime || {};
  const done = (st.statuses || []).find((s) => s.status === 'COMPLETED')?.count || 0;
  const mean = num(st.meanScore);
  const toEntry = (l) => entry({ title: l.media?.title?.userPreferred, cover: l.media?.coverImage?.large, url: l.media?.siteUrl, progress: l.progress, episodes: l.media?.episodes, score: l.score });
  let whole = null, seen = null;
  try {
    const all = await query(full ? ANILIST_FULL : ANILIST_SEEN, { n: username });
    // custom lists repeat entries that are also on a status list
    const entries = (all?.MediaListCollection?.lists || []).filter((l) => !l.isCustomList).flatMap((l) => l.entries || []);
    seen = all?.MediaListCollection ? seenOf(entries.map((l) => ({ url: l.media?.siteUrl, progress: l.progress, status: ANILIST_STATUS[l.status],
      score: l.score, updated: l.updatedAt, title: l.media?.title?.userPreferred }))) : null;
    if (full) {
      whole = capFull(entries.map((l) => fullEntry({ title: l.media?.title?.userPreferred, cover: l.media?.coverImage?.medium, url: l.media?.siteUrl, progress: l.progress,
        episodes: l.media?.episodes, score: l.score, status: ANILIST_STATUS[l.status], updated: l.updatedAt })));
    }
  } catch { if (full) throw fail(502, 'AniList didn’t send the full list. Try again in a bit.'); /* else: the last count stays */ }
  let manga = null;
  try {
    const got = await query(ANILIST_MANGA, { n: username });
    if (got?.MediaListCollection) {
      const entries = (got.MediaListCollection.lists || []).filter((l) => !l.isCustomList).flatMap((l) => l.entries || []);
      const favs = (user.favourites?.manga?.nodes || []).map((m) => entry({ title: m?.title?.userPreferred, cover: m?.coverImage?.large, url: m?.siteUrl, episodes: m?.chapters })).filter((e) => e.title);
      manga = mangaOf(entries.map((l) => ({ title: l.media?.title?.userPreferred, titles: [l.media?.title?.english, l.media?.title?.romaji, ...(l.media?.synonyms || [])],
        cover: l.media?.coverImage?.large, url: l.media?.siteUrl, progress: l.progress, chapters: l.media?.chapters, score: l.score,
        status: ANILIST_STATUS[l.status], updated: l.updatedAt, kind: anilistKind(l.media) })), favs, { full });
    }
  } catch { /* the manga list stays as it was */ }
  const favNodes = (user.favourites?.anime?.nodes || []).slice(0, FAVS);
  const favAt = new Map();
  if (favNodes.length) {
    try {
      const got = await query(ANILIST_FAV_DATES, { n: username, ids: favNodes.map((m) => m.id).filter(Boolean) });
      for (const l of got?.Page?.mediaList || []) favAt.set(l.mediaId, dayMs(l.completedAt) || num(l.updatedAt) * 1000);
    } catch { /* no dates: the thumbs get today's */ }
  }
  return {
    full: whole,
    seen,
    ...(manga || {}),
    username: text(user.name, 40) || username,
    stats: { completed: done, episodes: num(st.episodesWatched), days: Math.round(num(st.minutesWatched) / 144) / 10, mean: mean > 10 ? Math.round(mean) / 10 : mean },
    watching: (data.w?.mediaList || []).map(toEntry).filter((e) => e.title),
    finished: (data.d?.mediaList || []).map(toEntry).filter((e) => e.title),
    favorites: favNodes.map((m) => ({ ...entry({ title: m?.title?.userPreferred, cover: m?.coverImage?.large, url: m?.siteUrl, episodes: m?.episodes }), at: favAt.get(m?.id) || null }))
      .filter((e) => e.title),
  };
}

async function malPage(username, offset, kind = 'anime') {
  const r = await fetch(`${MAL_URL}/${kind}list/${encodeURIComponent(username)}/load.json?status=7&offset=${offset}`, {
    headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; Lilin)' },
    signal: AbortSignal.timeout(15000),
  });
  if (r.status === 400 || r.status === 404) throw fail(400, 'There’s no MyAnimeList user by that name, or their list is private.');
  if (!r.ok) throw fail(502, 'MyAnimeList didn’t answer. Try again in a bit.');
  const list = await r.json().catch(() => null);
  if (!Array.isArray(list)) throw fail(502, 'MyAnimeList sent something odd. Try again in a bit.');
  return list;
}

// The anime (or manga) favourites on a MAL profile page, in their order: [{ title, cover, url }].
const unescape = (s) => String(s).replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
export function malFavoritesOf(html, kind = 'anime') {
  const at = String(html || '').indexOf(`id="${kind}_favorites"`);
  if (at < 0) return [];
  const end = html.indexOf('</ul>', at);
  const out = [];
  for (const li of html.slice(at, end < 0 ? undefined : end).split('<li').slice(1)) {
    const url = new RegExp(`href="(https://myanimelist\\.net/${kind}/\\d+[^"]*)"`).exec(li)?.[1];
    const title = /title="([^"]*)"/.exec(li)?.[1];
    // the cover is lazy-loaded (data-src), a small crop: the full picture is the same path without /r/WxH
    const img = /data-src="([^"]+)"/.exec(li)?.[1] || null;
    if (url && title) out.push(entry({ title: unescape(title), url, cover: img && img.replace(/\/r\/\d+x\d+\//, '/').replace(/\?.*$/, '') }));
  }
  return out.filter((e) => e.title && e.url).slice(0, FAVS);
}
async function malProfile(username) {
  try {
    const r = await fetch(`${MAL_URL}/profile/${encodeURIComponent(username)}`, {
      headers: { accept: 'text/html', 'user-agent': 'Mozilla/5.0 (compatible; Lilin)' }, signal: AbortSignal.timeout(15000),
    });
    return r.ok ? await r.text() : null;
  } catch { return null; }
}

// MAL statuses: 1 watching (reading), 2 completed, 3 on hold, 4 dropped, 6 plan to watch (read).
const MAL_STATUS = { 1: 'watching', 2: 'completed', 3: 'paused', 4: 'dropped', 6: 'planning' };
const malUrl = (u) => (u ? `https://myanimelist.net${String(u).startsWith('/') ? '' : '/'}${u}` : null);
const malKind = (t) => { const k = String(t || '').toLowerCase(); return /manhwa/.test(k) ? 'manhwa' : /manhua/.test(k) ? 'manhua' : /novel/.test(k) ? 'novel' : 'manga'; };
async function malAll(username, page, kind) {
  const all = [];
  for (let i = 0; i < MAL_PAGES; i++) {
    const list = await page(username, i * MAL_PAGE, kind);
    all.push(...list);
    if (list.length < MAL_PAGE) break;
  }
  return all;
}
// mangaPage: the manga list's pages (tests hand in page alone: then no manga is read).
export async function readMal(username, { page = malPage, mangaPage = page === malPage ? malPage : null, profile = malProfile, full = false } = {}) {
  const all = await malAll(username, page, 'anime');
  // a private manga list (or none) just leaves the manga part as it was
  const mangaRows = mangaPage ? await malAll(username, mangaPage, 'manga').catch(() => null) : null;
  const html = await profile(username).catch(() => null);
  const newest = (a, b) => num(b.updated_at) - num(a.updated_at);
  const toEntry = (e) => entry({ title: e.anime_title, cover: e.anime_image_path, url: malUrl(e.anime_url),
    progress: e.num_watched_episodes, episodes: e.anime_num_episodes, score: e.score });
  const scored = all.filter((e) => num(e.score) && e.status !== 6);
  const episodes = all.reduce((n, e) => n + (e.status === 6 ? 0 : num(e.num_watched_episodes)), 0);
  return {
    full: full ? capFull(all.map((e) => fullEntry({ title: e.anime_title, cover: e.anime_image_path, url: toEntry(e).url, progress: e.num_watched_episodes,
      episodes: e.anime_num_episodes, score: e.score, status: e.is_rewatching ? 'watching' : MAL_STATUS[e.status], updated: e.updated_at }))) : null,
    seen: seenOf(all.map((e) => ({ url: toEntry(e).url, progress: e.num_watched_episodes, status: MAL_STATUS[e.status], score: e.score, updated: e.updated_at, title: e.anime_title }))),
    ...(mangaRows ? mangaOf(mangaRows.map((e) => ({ title: e.manga_title, titles: [e.manga_english, e.title_localized], cover: e.manga_image_path, url: malUrl(e.manga_url),
      progress: e.num_read_chapters, chapters: e.manga_num_chapters, score: e.score, status: e.is_rereading ? 'watching' : MAL_STATUS[e.status], updated: e.updated_at,
      kind: malKind(e.manga_media_type_string) })), html == null ? null : malFavoritesOf(html, 'manga'), { full }) : {}),
    username,
    stats: { completed: all.filter((e) => e.status === 2).length, episodes, days: null,
      mean: scored.length ? Math.round(scored.reduce((n, e) => n + num(e.score), 0) / scored.length * 10) / 10 : 0 },
    watching: all.filter((e) => e.status === 1 || e.is_rewatching).sort(newest).slice(0, SHOW).map(toEntry).filter((e) => e.title),
    finished: all.filter((e) => e.status === 2 && !e.is_rewatching).sort(newest).slice(0, SHOW).map(toEntry).filter((e) => e.title),
    // a favourite's date: when its list entry last changed (MAL has no finish date in a usable format)
    favorites: html == null ? null : malFavoritesOf(html).map((e) => {
      const at = num(all.find((x) => String(x.anime_id) === /\/anime\/(\d+)/.exec(e.url)?.[1])?.updated_at) * 1000;
      return { ...e, at: at || null };
    }),
  };
}

// ---------- manga ----------
// Both readers hand their manga list over as { title, titles (the other names it goes by), cover, url, progress
// (chapters read), chapters, score, status (STATUSES: watching = reading), updated (seconds), kind } and the favourites
// as entries (null: the page couldn't be read, the last ones stay). What comes back:
//   manga: what the profile shows (numbers, reading now, finished lately, favourites), kept in the link's data;
//   mangaFull: every entry, for Show my full list (only read when that's on);
//   mangaItems: every entry for manga-lists.js, which brings them into Comics (never kept here).
export function mangaOf(list, favorites, { full = false } = {}) {
  const items = (Array.isArray(list) ? list : []).filter((e) => e && text(e.title) && site(e.url) && STATUSES.includes(e.status));
  const newest = (a, b) => num(b.updated) - num(a.updated);
  const scored = items.filter((e) => num(e.score) && e.status !== 'planning');
  const show = (e) => entry({ title: e.title, cover: e.cover, url: e.url, progress: e.progress, episodes: e.chapters, score: e.score });
  const favs = Array.isArray(favorites) ? favorites.slice(0, FAVS) : null;
  const idOf = (u) => /\/(?:anime|manga)\/(\d+)/.exec(String(u || ''))?.[1] || u; // the same entry whatever its slug
  const liked = new Set((favs || []).map((f) => idOf(f.url)));
  return {
    manga: {
      stats: { count: items.length, completed: items.filter((e) => e.status === 'completed').length,
        chapters: items.reduce((n, e) => n + (e.status === 'planning' ? 0 : num(e.progress)), 0),
        mean: scored.length ? Math.round(scored.reduce((n, e) => n + num(e.score), 0) / scored.length * 10) / 10 : 0 },
      reading: items.filter((e) => e.status === 'watching').sort(newest).slice(0, SHOW).map(show),
      finished: items.filter((e) => e.status === 'completed').sort(newest).slice(0, SHOW).map(show),
      favorites: favs,
    },
    mangaFull: full ? capFull(items.map((e) => fullEntry({ ...e, episodes: e.chapters }))) : null,
    mangaItems: items.slice(0, FULL_MAX).map((e) => ({ url: site(e.url), title: text(e.title), kind: e.kind || 'manga',
      titles: [...new Set((e.titles || []).map((t) => text(t)).filter(Boolean))].slice(0, 8),
      progress: num(e.progress), score: num(e.score), status: e.status, updated: num(e.updated), fav: liked.has(idOf(site(e.url))) })),
  };
}

const READERS = { anilist: readAnilist, mal: readMal };

// ---------- links ----------
export function linksOf(userId) {
  return db().prepare('SELECT * FROM anime_links WHERE user_id = ? ORDER BY linked_at').all(userId).map((r) => ({
    service: r.service, username: r.username, url: urlOf(r.service, r.username), syncedAt: r.synced_at, error: r.error, showFull: Boolean(r.show_full),
    fullCount: r.show_full && r.full ? (parse(r.full) || []).length : 0,
    mangaFullCount: r.show_full && r.manga_full ? (parse(r.manga_full) || []).length : 0, ...(parse(r.data) || {}),
  }));
}

// The whole list (type 'anime' or 'manga'), when they chose to show it (null otherwise): { service, type, name,
// username, url, entries }.
export function fullListOf(userId, service, type = 'anime') {
  const r = db().prepare('SELECT username, show_full, full, manga_full FROM anime_links WHERE user_id = ? AND service = ?').get(userId, service);
  const raw = type === 'manga' ? r?.manga_full : r?.full;
  if (!r || !r.show_full || !raw) return null;
  const comics = type === 'manga' ? comicIdsOf(userId) : null; // a manga found in Comics opens there
  return { service, type, name: NAMES[service], username: r.username, url: urlOf(service, r.username, type),
    entries: (parse(raw) || []).map(comics ? (e) => (comics.get(e.u) ? { ...e, comic: comics.get(e.u) } : e) : withKey('u')) };
}

// Show my full list on or off. On reads the list now (so it's there right away); off forgets the copy.
export async function setShowFull(userId, service, on, { readers = READERS, now = Date.now() } = {}) {
  const r = db().prepare('SELECT 1 FROM anime_links WHERE user_id = ? AND service = ?').get(userId, service);
  if (!r) throw fail(404, `No ${NAMES[service] || 'anime'} account is linked.`);
  db().prepare('UPDATE anime_links SET show_full = ?, full = CASE WHEN ? THEN full ELSE NULL END, manga_full = CASE WHEN ? THEN manga_full ELSE NULL END WHERE user_id = ? AND service = ?')
    .run(on ? 1 : 0, on ? 1 : 0, on ? 1 : 0, userId, service);
  if (on) await sync(userId, service, { readers, now });
}

// key: the Lilin title ('tv:30981') of an entry whose anime-site page is at e[field], when the anime map knows it
// (looked up as the profile is sent, so a newer map counts without reading the lists again).
const withKey = (field) => (e) => { const key = keyOf(e[field]); return key ? { ...e, key } : e; };

// What a profile shows: every linked list that has been read at least once. self adds the ones still failing, and why.
// hidden: the parts they switched off. Visitors don't get those at all (stats comes as {}: the list was read, nothing
// to show); the owner gets everything, so the editor can still offer their favourites.
export function viewOf(userId, { self = false } = {}) {
  const hidden = hiddenOf(userId);
  const off = (part) => !self && hidden.includes(part);
  const comics = comicIdsOf(userId);
  return linksOf(userId).filter((l) => self || l.stats).map((l) => ({
    service: l.service, name: NAMES[l.service], username: l.username, url: l.url, hidden,
    stats: l.stats ? (off('stats') ? {} : l.stats) : null,
    favorites: off('favorites') ? [] : (l.favorites || []).map(withKey('url')),
    watching: off('watching') ? [] : (l.watching || []).map(withKey('url')),
    finished: off('finished') ? [] : (l.finished || []).map(withKey('url')),
    fullCount: l.fullCount,
    manga: mangaView(l, off, comics),
    ...(self ? { syncedAt: l.syncedAt, error: l.error, showFull: l.showFull } : {}),
  }));
}

// The Manga part of a linked list: the same parts as the anime (switched off the same way), and the manga list's
// page on the site. null when they have no manga there (or it was never read), or switched the whole Manga part off.
// comics: list entry → Comics series (manga-lists.js), so a poster opens the series here.
function mangaView(l, off, comics = new Map()) {
  const m = l.manga;
  if (!m?.stats?.count || off('manga')) return null;
  const withComic = (e) => (comics.get(e.url) ? { ...e, comic: comics.get(e.url) } : e);
  return { url: urlOf(l.service, l.username, 'manga'), stats: off('stats') ? {} : m.stats, favorites: off('favorites') ? [] : (m.favorites || []).map(withComic),
    reading: off('watching') ? [] : (m.reading || []).map(withComic), finished: off('finished') ? [] : (m.finished || []).map(withComic), fullCount: l.mangaFullCount };
}

// Links (or relinks under a new name) and reads the list right away; a name that doesn't work isn't kept.
export async function link(userId, service, username, { readers = READERS, now = Date.now() } = {}) {
  if (!SERVICES.includes(service)) throw fail(400, 'Pick AniList or MyAnimeList.');
  const u = cleanUsername(username);
  if (!u) throw fail(400, `That doesn’t look like a ${NAMES[service]} username.`);
  const got = await readers[service](u);
  db().prepare(`INSERT INTO anime_links (user_id, service, username, linked_at, synced_at, error, data) VALUES (?, ?, ?, ?, ?, NULL, ?)
    ON CONFLICT(user_id, service) DO UPDATE SET username = excluded.username, synced_at = excluded.synced_at, error = NULL, data = excluded.data`)
    .run(userId, service, got.username || u, now, now, JSON.stringify(dataOf(got)));
  brought(userId, service, got, now);
}

// What a read list brings over: favourites as thumbs up, scores as stars, the manga list into Comics.
function brought(userId, service, got, now) {
  likeFavorites(userId, got.favorites, { now });
  applyScores(userId, { now });
  if (Array.isArray(got.mangaItems)) takeMangaList(userId, service, got.mangaItems, { now });
}

// A favourite on MyAnimeList / AniList that Lilin has (anime-map.js) gets a thumbs up here, once per title: one
// they already rated on Lilin (a thumbs down too) is left alone, and so is one whose thumb they took off later.
// The thumb is dated when the entry was finished / last changed on their list (e.at), so Liked on the profile,
// newest first, doesn't put the whole batch on top; a thumb given earlier with today's date (no date known then) is
// moved back once a date turns up, while it's still the one we gave.
export function likeFavorites(userId, favorites, { now = Date.now() } = {}) {
  const d = db();
  const rated = d.prepare('SELECT value, updated_at FROM ratings WHERE user_id = ? AND title_key = ?');
  const done = d.prepare('SELECT at FROM anime_liked WHERE user_id = ? AND title_key = ?');
  const mark = d.prepare('INSERT OR IGNORE INTO anime_liked (user_id, title_key, at) VALUES (?, ?, ?)');
  const like = d.prepare('INSERT INTO ratings (user_id, title_key, value, title, updated_at) VALUES (?, ?, 1, ?, ?) ON CONFLICT(user_id, title_key) DO NOTHING');
  const redate = d.prepare('UPDATE ratings SET updated_at = ? WHERE user_id = ? AND title_key = ? AND value = 1');
  let n = 0;
  for (const e of Array.isArray(favorites) ? favorites : []) {
    const key = keyOf(e?.url);
    if (!key || !validTitleKey(key)) continue;
    const at = num(e.at) && e.at < now ? e.at : null;
    const r = rated.get(userId, key);
    const marked = done.get(userId, key);
    if (marked) {
      // ours, given without a date (within a minute of the mark) and never touched since
      if (at && r?.value === 1 && Math.abs(r.updated_at - marked.at) < 60000) redate.run(at, userId, key);
      continue;
    }
    mark.run(userId, key, now);
    if (r) continue;
    like.run(userId, key, text(e.title) || null, at || now);
    n++;
  }
  return n;
}

// Scores on their lists become Lilin stars (10 = 5 stars, half stars in between) on the titles Lilin has, and a
// thumb the way Letterboxd's stars do (5 stars a thumbs up, 2 or less a thumbs down). A show with several entries
// there (one per cour) gets their average. Stars or a thumb they put here themselves always win; what a score put
// here follows the score when it changes, and goes when the entry (or the whole list) does, unless they've changed it.
const thumbFor = (stars) => (stars >= 5 ? 1 : stars <= 2 ? -1 : 0); // reviews.js thumbFor
export function applyScores(userId, { now = Date.now() } = {}) {
  const d = db();
  const per = new Map(); // title key → { sum, n, at, title }
  for (const l of linksOf(userId)) {
    for (const [url, , score, updated, title] of Array.isArray(l.seen) ? l.seen : []) {
      const key = num(score) ? keyOf(url) : null;
      if (!key || !validTitleKey(key)) continue;
      const p = per.get(key) || { sum: 0, n: 0, at: 0, title: '' };
      p.sum += num(score); p.n++; p.at = Math.max(p.at, num(updated) * 1000); p.title ||= text(title);
      per.set(key, p);
    }
  }
  const wrote = new Map(d.prepare('SELECT * FROM anime_wrote WHERE user_id = ?').all(userId).map((w) => [w.title_key, w]));
  const reviewOf = d.prepare('SELECT stars, text FROM reviews WHERE user_id = ? AND title_key = ?');
  const ratingOf = d.prepare('SELECT value FROM ratings WHERE user_id = ? AND title_key = ?');
  d.exec('BEGIN');
  try {
    for (const [key, w] of wrote) {
      if (per.has(key)) continue;
      d.prepare("DELETE FROM reviews WHERE user_id = ? AND title_key = ? AND stars IS ? AND text = ''").run(userId, key, w.stars);
      if (w.thumb) d.prepare('DELETE FROM ratings WHERE user_id = ? AND title_key = ? AND value = ?').run(userId, key, w.thumb);
      d.prepare('DELETE FROM anime_wrote WHERE user_id = ? AND title_key = ?').run(userId, key);
    }
    for (const [key, p] of per) {
      const stars = Math.min(5, Math.max(0.5, Math.round(p.sum / p.n) / 2));
      const before = wrote.get(key);
      const at = p.at && p.at < now ? p.at : now;
      const review = reviewOf.get(userId, key);
      let wroteStars = before?.stars ?? null;
      if (!review || (before && review.text === '' && review.stars === before.stars)) {
        if (review?.stars !== stars) {
          d.prepare(`INSERT INTO reviews (user_id, title_key, stars, text, spoiler, title, created_at, updated_at, text_at) VALUES (?, ?, ?, '', 0, ?, ?, ?, NULL)
            ON CONFLICT(user_id, title_key) DO UPDATE SET stars = excluded.stars, updated_at = excluded.updated_at`).run(userId, key, stars, p.title || null, at, at);
        }
        wroteStars = stars;
      }
      const thumb = thumbFor(stars);
      const rating = ratingOf.get(userId, key);
      const ours = rating && before?.thumb && rating.value === before.thumb;
      let wroteThumb = before?.thumb ?? 0;
      if (thumb && (!rating || ours)) {
        d.prepare(`INSERT INTO ratings (user_id, title_key, value, title, updated_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(user_id, title_key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(userId, key, thumb, p.title || null, at);
        wroteThumb = thumb;
      } else if (!thumb && ours) {
        d.prepare('DELETE FROM ratings WHERE user_id = ? AND title_key = ?').run(userId, key);
        wroteThumb = 0;
      }
      d.prepare(`INSERT INTO anime_wrote (user_id, title_key, stars, thumb) VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id, title_key) DO UPDATE SET stars = excluded.stars, thumb = excluded.thumb`).run(userId, key, wroteStars, wroteThumb);
    }
    d.exec('COMMIT');
  } catch (e) { d.exec('ROLLBACK'); throw e; }
}

// What's kept of a read list. Favourites that couldn't be read this time (null) stay as they were, and so does the
// manga part when the manga list couldn't be read.
const dataOf = (got, old = null) => ({ stats: got.stats, watching: got.watching, finished: got.finished,
  favorites: Array.isArray(got.favorites) ? got.favorites : old?.favorites || [],
  seen: Array.isArray(got.seen) ? got.seen : old?.seen || null,
  manga: got.manga ? { ...got.manga, favorites: Array.isArray(got.manga.favorites) ? got.manga.favorites : old?.manga?.favorites || [] } : old?.manga || null });

// Episodes watched on their linked lists that Lilin's own count doesn't have yet, for the profile's Episodes number.
// lilinEpisodes: Map of title key → episodes watched here. A list entry Lilin knows (anime-map.js) counts only past
// what was watched here (they likely logged those too); entries of the same title add up (one per cour). With both
// sites linked, the higher count per title wins (most people keep the two in step), and the same for the titles Lilin
// doesn't know. A list read before this existed (no seen yet) adds its own episode total until the next read.
export function importedEpisodes(userId, lilinEpisodes = new Map()) {
  const keyed = new Map();
  let unknown = 0;
  for (const l of linksOf(userId)) {
    if (!Array.isArray(l.seen)) { unknown = Math.max(unknown, num(l.stats?.episodes)); continue; }
    const mine = new Map();
    let rest = 0;
    for (const [url, n] of l.seen) {
      const key = keyOf(url);
      if (key) mine.set(key, (mine.get(key) || 0) + num(n)); else rest += num(n);
    }
    for (const [k, n] of mine) keyed.set(k, Math.max(keyed.get(k) || 0, n));
    unknown = Math.max(unknown, rest);
  }
  let total = unknown;
  for (const [k, n] of keyed) total += Math.max(0, n - (lilinEpisodes.get(k) || 0));
  return total;
}

// Unlinking takes back the stars and thumbs the list's scores and manga put here (the ones nobody changed since).
export function unlink(userId, service) {
  db().prepare('DELETE FROM anime_links WHERE user_id = ? AND service = ?').run(userId, service);
  applyScores(userId);
  dropMangaList(userId, service);
}

export async function sync(userId, service, { readers = READERS, now = Date.now() } = {}) {
  const r = db().prepare('SELECT username, show_full, data FROM anime_links WHERE user_id = ? AND service = ?').get(userId, service);
  if (!r) throw fail(404, `No ${NAMES[service] || 'anime'} account is linked.`);
  try {
    const got = await readers[service](r.username, { full: Boolean(r.show_full) });
    db().prepare(`UPDATE anime_links SET synced_at = ?, error = NULL, data = ?, full = ?, manga_full = CASE WHEN ? THEN ? ELSE manga_full END
      WHERE user_id = ? AND service = ?`).run(now, JSON.stringify(dataOf(got, parse(r.data))), r.show_full && got.full ? JSON.stringify(got.full) : null,
      got.mangaFull || !r.show_full ? 1 : 0, r.show_full && got.mangaFull ? JSON.stringify(got.mangaFull) : null, userId, service);
    brought(userId, service, got, now);
  } catch (e) {
    // the last good copy stays on the profile; the error is for the owner's editor
    db().prepare('UPDATE anime_links SET synced_at = ?, error = ? WHERE user_id = ? AND service = ?').run(now, text(e.message || e), userId, service);
    throw e;
  }
}

// Every list not read for SYNC_EVERY, one at a time (AniList's own queue spaces its requests).
export async function syncRound({ readers = READERS, now = Date.now() } = {}) {
  for (const r of db().prepare('SELECT user_id, service, synced_at FROM anime_links').all()) {
    if (r.synced_at && now - r.synced_at < SYNC_EVERY) continue;
    try { await sync(r.user_id, r.service, { readers, now }); } catch { /* kept in the link's error; tried again next round */ }
  }
}
