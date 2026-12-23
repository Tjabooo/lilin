// Read → the front page: what people actually read, by type and genre. Two charts feed it:
//   - Asura Scans' own API (api.asurascans.com, public, no sign-in): its popularity rank, rating, bookmarks and
//     genres. Asura is the big manhwa site, so it is the manhwa chart.
//   - AniList (the same spaced queue as the anime pages): trending, all-time popular and top rated, per country
//     (Japan = manga, Korea = manhwa, China/Taiwan = manhua), plus genres and tags (Isekai, Villainess, …).
// Neither is something to read from: a card carries a key ("asura:<slug>", "al:<id>") and opening it finds the
// series on Suwayomi's sources (open() below), remembered in manga_link so it's looked up once.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { database } from './accounts.js';
import { PICTURE_HEADERS, pipeFile } from './send-file.js';
import { anilistQuery } from './anime.js';
import { alTitle, niceTitle } from './comic-titles.js';
import { keeper } from './manga-keep.js';
import { sources, listing, refreshSeries, rememberKind, findOnAsura, titleKey, shrink, isFresh, imageType, remakeLater, cacheDirOf, readerBusy, workingCopy, imageGuard } from './manga.js';

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ROW_TTL = HOUR;
const ASURA_API = (process.env.MANGA_ASURA_API || 'https://api.asurascans.com/api').replace(/\/+$/, '');
const UA = 'Mozilla/5.0 (X11; Linux x86_64) Lilin';
const fail = (status, message) => Object.assign(new Error(message), { status });

export const KIND_COUNTRY = { Manga: 'JP', Manhwa: 'KR', Manhua: 'CN' };
const COUNTRY_KIND = { JP: 'Manga', KR: 'Manhwa', CN: 'Manhua', TW: 'Manhua' };

// One genre list for the whole page; each says how Asura and AniList call it. AniList tags need a 60 % rank so a
// series that only brushes the topic stays out.
export const GENRES = [
  { id: 'action', name: 'Action', asura: 'action', al: { genre: 'Action' } },
  { id: 'romance', name: 'Romance', asura: 'romance', al: { genre: 'Romance' } },
  { id: 'fantasy', name: 'Fantasy', asura: 'fantasy', al: { genre: 'Fantasy' } },
  { id: 'isekai', name: 'Isekai', asura: 'isekai', al: { tags: ['Isekai'] } },
  { id: 'regression', name: 'Regression', asura: 'regression', al: { tags: ['Time Manipulation', 'Time Loop'] } },
  { id: 'reincarnation', name: 'Reincarnation', asura: 'reincarnation', al: { tags: ['Reincarnation'] } },
  { id: 'murim', name: 'Murim & cultivation', asura: 'murim', al: { tags: ['Martial Arts', 'Wuxia', 'Cultivation'] } },
  { id: 'dungeons', name: 'Dungeons & hunters', asura: 'dungeons', al: { tags: ['Dungeon'] } },
  { id: 'system', name: 'Game & system', asura: 'system', al: { tags: ['Video Games'] } },
  { id: 'revenge', name: 'Revenge', asura: 'revenge', al: { tags: ['Revenge'] } },
  { id: 'villainess', name: 'Villainess', asura: null, al: { tags: ['Villainess'] } },
  { id: 'comedy', name: 'Comedy', asura: 'comedy', al: { genre: 'Comedy' } },
  { id: 'drama', name: 'Drama', asura: 'drama', al: { genre: 'Drama' } },
  { id: 'mystery', name: 'Mystery', asura: 'mystery', al: { genre: 'Mystery' } },
  { id: 'psychological', name: 'Psychological', asura: 'psychological', al: { genre: 'Psychological' } },
  { id: 'horror', name: 'Horror', asura: null, al: { genre: 'Horror' } },
  { id: 'supernatural', name: 'Supernatural', asura: 'supernatural', al: { genre: 'Supernatural' } },
  { id: 'scifi', name: 'Sci-fi', asura: 'sci-fi', al: { genre: 'Sci-Fi' } },
  { id: 'slice', name: 'Slice of life', asura: 'slice-of-life', al: { genre: 'Slice of Life' } },
  { id: 'school', name: 'School life', asura: 'school-life', al: { tags: ['School'] } },
  { id: 'sports', name: 'Sports', asura: null, al: { genre: 'Sports' } },
];
// Reading moods (ebi 12-15): rows by feeling instead of by genre. Not chips; only rows on the front pages.
// rank: AniList's tag rank a series needs (higher = the tag is what the story is about).
export const MOODS = [
  { id: 'comfy', name: 'Comfy reads', lede: 'Low stakes, warm tea, nothing bad happens', al: { tags: ['Iyashikei'] } },
  { id: 'pain', name: 'Heavy reads', lede: 'Dark, sad and worth it', al: { genre: 'Psychological', tags: ['Tragedy'], rank: 85 } },
  { id: 'vengeance', name: 'Revenge arc', lede: 'They wronged the wrong person', al: { tags: ['Revenge'], rank: 80 } },
  { id: 'survive', name: 'Survive this', lede: 'Death games and worse odds', al: { tags: ['Death Game', 'Survival'], rank: 70 } },
  { id: 'redo', name: 'Second chance', lede: 'Back in time, doing it right this time', al: { tags: ['Time Manipulation', 'Time Loop'] } },
];
const genreById = (id) => GENRES.find((g) => g.id === id) || MOODS.find((g) => g.id === id) || null;

// The page per type: the Top 10, then rows (row ids are self-describing, see parseRow), then the genre chips.
// '' = everything.
const PLAN = {
  '': {
    top: 'al:trending:any',
    // no Popular on Asura Scans here (ebi 12-15: the same manhwa as Trending); moods instead of plain genre rows,
    // the genres still have their blocks under Browse
    rows: ['al:trending:JP', 'al:trending:KR', 'al:trending:CN', 'al:sitting:any', 'al:popular:any:comfy', 'al:trending:any:vengeance',
      'al:popular:any:pain', 'al:trending:any:redo', 'al:popular:any', 'al:popular:any:survive', 'al:finished:any'],
    genres: ['isekai', 'romance', 'action', 'fantasy', 'regression', 'reincarnation', 'murim', 'dungeons', 'system', 'revenge', 'villainess',
      'comedy', 'drama', 'mystery', 'psychological', 'horror', 'supernatural', 'scifi', 'slice', 'school', 'sports'],
  },
  Manhwa: {
    top: 'asura:popular',
    rows: ['asura:popular', 'asura:rating', 'al:trending:KR', 'asura:genre:regression', 'asura:genre:murim', 'asura:genre:isekai',
      'al:trending:KR:romance', 'asura:genre:dungeons', 'asura:genre:revenge', 'al:trending:KR:villainess', 'al:sitting:KR', 'al:popular:KR:survive', 'al:popular:KR', 'al:finished:KR'],
    genres: ['regression', 'murim', 'isekai', 'romance', 'dungeons', 'system', 'revenge', 'reincarnation', 'villainess', 'action', 'fantasy',
      'comedy', 'drama', 'mystery', 'psychological', 'horror', 'school', 'supernatural', 'scifi', 'slice', 'sports'],
  },
  Manga: {
    top: 'al:trending:JP',
    rows: ['al:trending:JP', 'al:popular:JP', 'al:sitting:JP', 'al:rated:JP', 'al:popular:JP:comfy', 'al:trending:JP:isekai', 'al:trending:JP:romance',
      'al:popular:JP:pain', 'al:trending:JP:action', 'al:trending:JP:comedy', 'al:popular:JP:survive', 'al:trending:JP:horror', 'al:trending:JP:sports', 'al:finished:JP'],
    genres: ['action', 'romance', 'comedy', 'isekai', 'fantasy', 'horror', 'mystery', 'psychological', 'slice', 'sports', 'school', 'drama',
      'supernatural', 'scifi', 'reincarnation', 'villainess', 'system', 'revenge', 'dungeons', 'regression', 'murim'],
  },
  Manhua: {
    top: 'al:trending:CN',
    rows: ['al:trending:CN', 'al:popular:CN', 'al:trending:CN:murim', 'al:trending:CN:isekai', 'al:trending:CN:romance', 'al:trending:CN:fantasy',
      'al:trending:CN:action', 'al:rated:CN', 'al:trending:CN:redo', 'al:finished:CN'],
    genres: ['murim', 'romance', 'fantasy', 'isekai', 'reincarnation', 'action', 'comedy', 'drama', 'system', 'revenge', 'villainess',
      'mystery', 'supernatural', 'school', 'regression', 'dungeons', 'horror', 'slice', 'scifi', 'psychological', 'sports'],
  },
};
export const kinds = () => Object.keys(PLAN).filter(Boolean);
const planOf = (kind) => PLAN[kind] || PLAN[''];

// "al:trending:JP:isekai" → { src: 'al', sort: 'trending', country: 'JP', genre }; "asura:genre:murim"; null if not one.
const SORTS = ['trending', 'popular', 'rated', 'finished', 'sitting'];
export function parseRow(id) {
  const p = String(id || '').split(':');
  if (p[0] === 'asura') {
    if (p[1] === 'popular' || p[1] === 'rating') return p.length === 2 ? { src: 'asura', sort: p[1] } : null;
    if (p[1] === 'genre' && p.length === 3) { const g = genreById(p[2]); return g?.asura ? { src: 'asura', sort: 'popular', genre: g } : null; }
    return null;
  }
  if (p[0] === 'al' && SORTS.includes(p[1]) && (p[2] === 'any' || ['JP', 'KR', 'CN'].includes(p[2])) && p.length <= 4) {
    const genre = p[3] ? genreById(p[3]) : null;
    if (p[3] && !genre) return null;
    return { src: 'al', sort: p[1], country: p[2] === 'any' ? null : p[2], genre };
  }
  return null;
}
// What the row is called on the page.
export function rowTitle(r) {
  const kind = r.country ? COUNTRY_KIND[r.country] : null;
  if (r.src === 'asura') return r.genre ? r.genre.name : r.sort === 'rating' ? 'Top rated on Asura Scans' : 'Popular on Asura Scans';
  if (r.genre) return r.genre.name;
  if (r.sort === 'trending') return kind ? `Trending ${kind.toLowerCase()}` : 'Trending everywhere';
  if (r.sort === 'popular') return 'All-time favourites';
  if (r.sort === 'rated') return 'Top rated';
  if (r.sort === 'sitting') return 'Read it in one sitting';
  return 'Finished, read it in one go';
}
// The row that shows a genre for a type (a chip, or a row's See all).
export function genreRow(kind, gid, sort = 'popular') {
  const g = genreById(gid);
  if (!g) return null;
  const country = KIND_COUNTRY[kind] || 'any';
  if (kind === 'Manhwa' && g.asura && sort !== 'trending') return sort === 'rated' ? `al:rated:KR:${g.id}` : `asura:genre:${g.id}`;
  return `al:${sort === 'rated' ? 'rated' : sort === 'trending' ? 'trending' : 'popular'}:${country}:${g.id}`;
}

// ---------- Asura ----------

async function asuraGet(pathAndQuery) {
  let r;
  try { r = await fetch(`${ASURA_API}${pathAndQuery}`, { headers: { accept: 'application/json', 'user-agent': UA }, signal: AbortSignal.timeout(15000) }); }
  catch { throw fail(502, 'Asura Scans isn’t answering.'); }
  if (!r.ok) throw fail(r.status === 404 ? 404 : 502, `Asura Scans answered ${r.status}.`);
  return r.json();
}
const art = (url, wide = false) => (url ? `/api/manga/art?u=${encodeURIComponent(url)}${wide ? '&w=wide' : ''}` : null);
const clean = (html, n = 320) => {
  const t = String(html || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, '\'').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : t;
};
const asuraStatus = (s) => ({ ongoing: 'ongoing', completed: 'completed', hiatus: 'hiatus', dropped: 'cancelled', season_end: 'hiatus' })[String(s || '').toLowerCase()] || null;
export function asuraCard(x) {
  const kind = { manhwa: 'Manhwa', manhua: 'Manhua', manga: 'Manga' }[String(x.type || '').toLowerCase()] || 'Manhwa';
  const last = (x.latest_chapters || [])[0];
  return {
    key: `asura:${x.slug}`, title: niceTitle(x.title), kind, cover: art(x.cover), banner: art(x.banner, true),
    genres: (x.genres || []).map((g) => g.name).slice(0, 4), score: x.rating ? Math.round(x.rating * 10) / 10 : null,
    rank: x.popularity_rank || null, readers: x.bookmark_count || null, chapters: x.chapter_count || null, status: asuraStatus(x.status),
    latest: last ? { name: `Chapter ${last.number}`, date: Date.parse(last.published_at) || null } : null,
    desc: clean(x.description), src: 'Asura Scans', titles: [x.title, ...(x.alt_titles || []).filter((t) => /^[\x20-\x7e’‘–—]+$/.test(t)).slice(0, 4)],
  };
}
async function asuraRow(r, page = 1, per = 24) {
  const q = new URLSearchParams({ sort: r.sort, limit: String(per), offset: String((page - 1) * per) });
  if (r.genre) q.set('genres', r.genre.asura);
  const d = await asuraGet(`/series?${q}`);
  return { items: (d.data || []).map(asuraCard), more: Boolean(d.meta?.has_more) };
}

// ---------- AniList ----------

const AL_FIELDS = 'id title { english romaji } synonyms countryOfOrigin genres averageScore popularity status chapters startDate { year } coverImage { large color } bannerImage description(asHtml: false)';
const AL_SORT = { trending: '[TRENDING_DESC, POPULARITY_DESC]', popular: 'POPULARITY_DESC', rated: 'SCORE_DESC', finished: 'SCORE_DESC', sitting: 'POPULARITY_DESC' };
function alArgs(r) {
  const a = ['type: MANGA', 'format_in: [MANGA]', 'isAdult: false', `sort: ${AL_SORT[r.sort]}`];
  if (r.country) a.push(`countryOfOrigin: "${r.country}"`);
  if (r.sort === 'rated') a.push('popularity_greater: 8000');
  if (r.sort === 'finished') a.push('status: FINISHED', 'popularity_greater: 15000');
  // finished, short and loved: one evening's read (ebi 12-15)
  if (r.sort === 'sitting') a.push('status: FINISHED', 'chapters_lesser: 51', 'averageScore_greater: 79', 'popularity_greater: 3000');
  if (r.genre?.al.genre) a.push(`genre: ${JSON.stringify(r.genre.al.genre)}`);
  if (r.genre?.al.tags) a.push(`tag_in: ${JSON.stringify(r.genre.al.tags)}`, `minimumTagRank: ${r.genre.al.rank || 60}`);
  return a.join(', ');
}
const alStatus = (s) => ({ RELEASING: 'ongoing', FINISHED: 'completed', HIATUS: 'hiatus', CANCELLED: 'cancelled' })[s] || null;
const latin = (t) => t && /^[\x20-\x7e’‘–—×]+$/.test(t);
export function alCard(m) {
  const title = alTitle(m);
  const titles = [m.title?.english, m.title?.romaji, title, ...(m.synonyms || []).filter(latin).slice(0, 4)].filter((t, i, a) => t && a.indexOf(t) === i);
  return {
    key: `al:${m.id}`, title, kind: COUNTRY_KIND[m.countryOfOrigin] || 'Manga',
    cover: art(m.coverImage?.large), banner: art(m.bannerImage, true), color: m.coverImage?.color || null,
    genres: (m.genres || []).slice(0, 4), score: m.averageScore ? Math.round(m.averageScore) / 10 : null, readers: m.popularity || null,
    chapters: m.chapters || null, status: alStatus(m.status), year: m.startDate?.year || null, desc: clean(m.description), src: 'AniList', titles,
  };
}
// Several rows in one AniList request (aliases), so a whole page costs one call against its rate limit.
async function alRows(rows, page = 1, per = 24) {
  if (!rows.length) return [];
  const body = rows.map((r, i) => `r${i}: Page(page: ${page}, perPage: ${per}) { pageInfo { hasNextPage } media(${alArgs(r)}) { ${AL_FIELDS} } }`).join('\n');
  const d = await anilistQuery(`{ ${body} }`, {});
  return rows.map((_, i) => ({ items: (d[`r${i}`]?.media || []).map(alCard), more: Boolean(d[`r${i}`]?.pageInfo?.hasNextPage) }));
}

// ---------- the page ----------

const meta = new Map(); // key → { title, titles, kind, slug } for open(), from whatever row showed it
function remember(items) {
  for (const c of items) {
    meta.set(c.key, { title: c.title, titles: c.titles, kind: c.kind });
    if (meta.size > 5000) meta.delete(meta.keys().next().value);
  }
}
// Rows sent to the browser: without the lookup-only fields; with the Lilin series id once it's known.
const out = (c, links) => { const { titles, ...rest } = c; const id = links.get(c.key); return id ? { ...rest, id } : rest; };

const cache = new Map(); // `${kind}` | `row|${id}|${page}` → { at, data, pending }
// The front pages and their genre blocks outlive a restart (manga-keep.js).
const kept = keeper('manga-charts', cacheDirOf);
const lasting = (key) => /^page\|/.test(key) || /^row\|.*\|1$/.test(key);
let loaded = false;
function loadKept() {
  loaded = true;
  for (const [key, e] of kept.load() || []) {
    if (cache.has(key) || !e?.data) continue;
    cache.set(key, { at: e.at, data: e.data, pending: null });
    for (const l of e.data.items ? [e.data.items] : [e.data.hero, e.data.top, ...(e.data.rows || []).map((r) => r.items)]) remember(l || []);
  }
}
const keepCharts = () => kept.save(() => [...cache].filter(([key, e]) => e.data && lasting(key)).map(([key, e]) => [key, { at: e.at, data: e.data }]), 20000);
async function cached(key, ttl, load) {
  if (!loaded) loadKept();
  const hit = cache.get(key);
  const refresh = () => {
    const e = cache.get(key) || { at: 0, data: null, pending: null };
    e.pending = load().then((data) => { e.at = Date.now(); e.data = data; if (lasting(key)) keepCharts(); return data; }).finally(() => { e.pending = null; });
    cache.set(key, e);
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    return e.pending;
  };
  if (hit?.data && Date.now() - hit.at < ttl) return hit.data;
  if (hit?.data) { if (!hit.pending) refresh().catch(() => {}); return hit.data; }
  if (hit?.pending) return hit.pending;
  return refresh();
}

async function loadPage(kind) {
  const plan = planOf(kind);
  const ids = [...new Set([plan.top, ...plan.rows])];
  const parsed = ids.map((id) => ({ id, r: parseRow(id) })).filter((x) => x.r);
  const al = parsed.filter((x) => x.r.src === 'al');
  const asura = parsed.filter((x) => x.r.src === 'asura');
  const results = new Map();
  const [alOut] = await Promise.all([
    alRows(al.map((x) => x.r)).catch(() => null),
    ...asura.map(async (x) => { try { results.set(x.id, await asuraRow(x.r)); } catch { /* row left out */ } }),
  ]);
  if (alOut) al.forEach((x, i) => results.set(x.id, alOut[i]));
  if (!results.size) throw fail(502, 'Neither Asura Scans nor AniList is answering right now.');
  for (const v of results.values()) remember(v.items);
  // 24: the Comics grid shows whole rows down to the side column's bottom (public/manga.js fitRows)
  const top = (results.get(plan.top)?.items || []).slice(0, 24);
  // Rows overlap (a trending isekai is also trending): what an earlier row already led with moves to the back.
  const seen = new Set(top.map((c) => c.key));
  // a row of one or two covers looks broken (Second chance had one manhua): four or more, or the row stays out
  const rows = plan.rows.filter((id) => id !== plan.top && (results.get(id)?.items.length || 0) >= 4).map((id) => {
    const items = results.get(id).items;
    const fresh = items.filter((c) => !seen.has(c.key)), again = items.filter((c) => seen.has(c.key));
    for (const c of fresh.slice(0, 8)) seen.add(c.key);
    const pr = parseRow(id);
    return { id, title: rowTitle(pr), lede: pr.genre?.lede || null, items: [...fresh, ...again] };
  });
  const hero = top.filter((c) => c.banner).slice(0, 6);
  return { kind, hero: hero.length >= 3 ? hero : top.slice(0, 6), top, topId: plan.top, topTitle: rowTitle(parseRow(plan.top)), rows, genres: plan.genres.map(genreById).filter(Boolean).map((g) => ({ id: g.id, name: g.name })) };
}

// The front page for a type ('' = all). Asks Asura and AniList at most once an hour per type.
export { alRows, asuraRow }; // tests

// The six big genre blocks under Browse (public/manga.js osBrowse): the page's genres that don't already have a row.
export function bigGenres(d) {
  const rowNames = new Set(d.rows.map((r) => r.title));
  return d.genres.filter((g) => !rowNames.has(g.name)).slice(0, 6);
}
// Their top three are fetched as they scroll into view; one AniList call (aliases) up front has them ready by then,
// instead of six calls in the spaced queue while the boxes sit grey (ebi 12-14).
function warmGenres(kind, d) {
  const ids = bigGenres(d).map((g) => genreRow(kind, g.id, 'popular')).filter((id) => id && !cache.get(`row|${id}|1`));
  const al = ids.map((id) => ({ id, r: parseRow(id) })).filter((x) => x.r?.src === 'al');
  if (!al.length) return;
  const load = alRows(al.map((x) => x.r), 1, 30);
  al.forEach((x, i) => {
    const e = { at: 0, data: null, pending: null };
    e.pending = load.then((res) => { e.at = Date.now(); e.data = res[i]; remember(e.data.items); return e.data; })
      .catch((err) => { cache.delete(`row|${x.id}|1`); throw err; })
      .finally(() => { e.pending = null; });
    e.pending.catch(() => {});
    cache.set(`row|${x.id}|1`, e);
  });
}

export async function discover(kind = '') {
  const k = PLAN[kind] ? kind : '';
  const d = await cached(`page|${k}`, ROW_TTL, () => loadPage(k));
  const links = linkMap();
  warmLinks([...d.hero, ...d.top]);
  warmGenres(k, d);
  return {
    kind: k, genres: d.genres, topId: d.topId, topTitle: d.topTitle,
    hero: d.hero.map((c) => out(c, links)), top: d.top.map((c) => out(c, links)),
    rows: d.rows.map((r) => ({ id: r.id, title: r.title, lede: r.lede || null, items: r.items.map((c) => out(c, links)) })),
  };
}

// A whole row, a page at a time (See all, or a genre).
export async function row(id, page = 1) {
  const r = parseRow(id);
  if (!r) throw fail(400, 'No such list.');
  const p = Math.max(1, Math.min(40, Number(page) || 1));
  const d = await cached(`row|${id}|${p}`, ROW_TTL, async () => (r.src === 'asura' ? asuraRow(r, p, 30) : (await alRows([r], p, 30))[0]));
  remember(d.items);
  const links = linkMap();
  return { id, title: rowTitle(r), page: p, more: d.more, items: d.items.map((c) => out(c, links)) };
}

// ---------- from a chart to something to read ----------

let ready = false;
const db = () => {
  const d = database();
  if (!ready) { d.exec('CREATE TABLE IF NOT EXISTS manga_link (key TEXT PRIMARY KEY, manga_id INTEGER NOT NULL, at INTEGER NOT NULL)'); ready = true; }
  return d;
};
let links = null;
function linkMap() {
  if (!links) { links = new Map(); for (const r of db().prepare('SELECT key, manga_id FROM manga_link WHERE manga_id > 0').all()) links.set(r.key, r.manga_id); }
  return links;
}
function saveLink(key, id) {
  db().prepare('INSERT INTO manga_link (key, manga_id, at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET manga_id = excluded.manga_id, at = excluded.at').run(key, id, Date.now());
  if (id > 0) linkMap().set(key, id); else linkMap().delete(key);
}
const missedRecently = (key) => { const r = db().prepare('SELECT manga_id, at FROM manga_link WHERE key = ?').get(key); return r && r.manga_id === 0 && Date.now() - r.at < DAY; };

// Where to look first, per type: Asura and Flame carry the manhwa, Weeb Central and MangaFire nearly every
// licensed manga (MangaDex has the titles but often no chapters for those).
const ORDER = {
  Manhwa: ['asura scans', 'flame comics', 'weeb central', 'mangafire', 'mangadex'],
  Manga: ['weeb central', 'mangafire', 'mangadex'],
  Manhua: ['weeb central', 'mangafire', 'mangadex', 'asura scans'],
};
async function lookUp(key) {
  let m = meta.get(key);
  if (!m && key.startsWith('al:')) {
    const d = await anilistQuery(`query($id: Int) { Media(id: $id, type: MANGA) { ${AL_FIELDS} } }`, { id: Number(key.slice(3)) });
    if (d?.Media) { const c = alCard(d.Media); remember([c]); m = meta.get(key); }
  }
  if (!m && key.startsWith('asura:')) {
    const d = await asuraGet(`/series/${encodeURIComponent(key.slice(6))}`).catch(() => null);
    if (d?.series) { const c = asuraCard(d.series); remember([c]); m = meta.get(key); }
  }
  if (!m) throw fail(404, 'Couldn’t find that series any more.');
  return m;
}
async function findIt(key) {
  const m = await lookUp(key);
  const all = await sources();
  const order = ORDER[m.kind] || ORDER.Manga;
  const picked = order.map((n) => all.find((s) => s.name.toLowerCase() === n)).filter(Boolean);
  for (const s of all) if (!picked.includes(s)) picked.push(s);
  const keys = new Set(m.titles.map(titleKey).filter((k) => k.length >= 2));
  let fallback = null;
  const tryId = async (id) => {
    const chapters = await refreshSeries(id, { details: true, chapters: true }).catch(() => []);
    if (chapters.length) return true;
    fallback ??= id;
    return false;
  };
  // Asura's own series: its Suwayomi source by slug first (the same site).
  if (key.startsWith('asura:')) {
    const asura = all.find((s) => s.name.toLowerCase() === 'asura scans');
    const hit = asura && await findOnAsura(asura, { title: m.title, slug: key.slice(6) }).catch(() => null);
    if (hit && await tryId(hit.id)) return hit.id;
  }
  // One source at a time, best first, stopping at the first copy with chapters: a lookup is a search or two, not
  // a search on every source (those are rate-limited sites, and the same sites people are reading from).
  for (const s of picked) {
    for (const q of m.titles.slice(0, 2)) {
      const d = await Promise.race([
        listing(s.id, 'SEARCH', 1, q.slice(0, 80)).catch(() => null),
        new Promise((ok) => setTimeout(() => ok(null), 20000)),
      ]);
      const hit = d?.items?.find((x) => keys.has(titleKey(x.title)));
      if (hit) { if (await tryId(hit.id)) return hit.id; break; }
    }
  }
  return fallback;
}
const finding = new Map();
// The Lilin series for a chart card; 404 when no source has it (asked again after a day).
export async function open(key) {
  const k = String(key || '');
  if (!/^(?:al:\d{1,9}|asura:[a-z0-9-]{1,120})$/.test(k)) throw fail(400, 'Which series?');
  const known = linkMap().get(k);
  if (known) return { id: await workingCopy(known).catch(() => known) };
  if (missedRecently(k) && !finding.has(k)) throw fail(404, 'None of the sources has this one yet.');
  let job = finding.get(k);
  if (!job) {
    job = (async () => {
      const id = await findIt(k);
      saveLink(k, id || 0);
      if (id) rememberKind(id, meta.get(k)?.kind || '');
      return id;
    })().finally(() => finding.delete(k));
    finding.set(k, job);
  }
  const id = await job;
  if (!id) throw fail(404, 'None of the sources has this one yet.');
  return { id };
}

// The hero and the Top 10 are looked up in the background, one at a time and slowly, so the first taps open at
// once; never while someone is reading (the lookups use the same sources). Everything else is found on the tap.
const warmQueue = [];
let warming = false;
function warmLinks(cards) {
  for (const c of cards) if (!linkMap().has(c.key) && !warmQueue.includes(c.key) && !finding.has(c.key)) warmQueue.push(c.key);
  if (warmQueue.length > 60) warmQueue.length = 60;
  if (warming) return;
  warming = true;
  (async () => {
    while (warmQueue.length) {
      while (readerBusy()) await new Promise((ok) => setTimeout(ok, 30000));
      const k = warmQueue.shift();
      if (linkMap().has(k) || missedRecently(k)) continue;
      await open(k).catch(() => {});
      await new Promise((ok) => setTimeout(ok, 10000));
    }
  })().finally(() => { warming = false; });
}

// ---------- pictures from Asura's and AniList's CDNs, made small and kept a week ----------

const ART_HOSTS = new Set(['cdn.asurascans.com', 's4.anilist.co', 'img.anili.st']);
const artJobs = new Map();
async function artFile(url, wide, webp, remake = false) {
  const dir = path.join(cacheDirOf() || '/tmp', 'manga-art');
  const jpg = path.join(dir, `${crypto.createHash('sha1').update(`${url}|${wide === 1280 ? true : wide === 360 ? false : wide}`).digest('hex')}.jpg`); // (true/false: the names the first two sizes have always had)
  const file = webp ? jpg.replace(/jpg$/, 'webp') : jpg;
  if (isFresh(file, 7)) return { file };
  if (webp && !remake && isFresh(jpg, 7)) { remakeLater(() => artOnce(url, wide, true, true), jpg); return { file: jpg }; }
  let r;
  try { r = await fetch(url, { headers: { 'user-agent': UA, accept: 'image/avif,image/webp,image/*' }, signal: AbortSignal.timeout(20000) }); }
  catch { throw fail(502, 'Couldn’t load that image.'); }
  const type = r.headers.get('content-type') || '';
  if (!r.ok || !/^image\//.test(type)) throw fail(r.status === 404 ? 404 : 502, 'Couldn’t load that image.');
  const buf = Buffer.from(await r.arrayBuffer());
  const small = await shrink(buf, wide, { webp });
  if (!small) return { buf, type };
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(`${file}.tmp`, small); fs.renameSync(`${file}.tmp`, file); return { file }; }
  catch { return { buf: small, type: imageType(file) }; }
}
function artOnce(url, wide, webp, remake = false) {
  const k = `${url}|${wide}|${webp}|${remake}`;
  let job = artJobs.get(k);
  if (!job) { job = artFile(url, wide, webp, remake).finally(() => artJobs.delete(k)); artJobs.set(k, job); }
  return job;
}
export async function artImage(res, u, w, { webp = false } = {}) {
  let url;
  try { url = new URL(String(u || '')); } catch { throw fail(400, 'Which picture?'); }
  if (url.protocol !== 'https:' || !ART_HOSTS.has(url.hostname)) throw fail(400, 'Not a picture Lilin loads.');
  const wide = w === 'wide' ? 1280 : w === 'mid' ? 640 : 360; // mid: the blurred banner behind the cover on phones
  const got = await artOnce(url.href, wide, webp);
  const h = { 'Cache-Control': 'public, max-age=604800, immutable', ...PICTURE_HEADERS };
  if (got.file) {
    res.writeHead(200, { ...h, 'Content-Type': imageType(got.file), 'Content-Length': fs.statSync(got.file).size });
    return pipeFile(res, got.file);
  }
  res.writeHead(200, { ...h, ...imageGuard(got.type), 'Content-Type': got.type, 'Content-Length': got.buf.length });
  res.end(got.buf);
}
