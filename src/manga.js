import { guarded, failureLog } from './provider-health.js';
import { PICTURE_HEADERS, pipeFile } from './send-file.js';
// Read: manga, manhwa and manhua (the Read tab, public/manga.js). Lilin draws everything and keeps who read what;
// Suwayomi-Server (https://github.com/Suwayomi/Suwayomi-Server, the Mihon/Tachiyomi extensions as a server) does
// the fetching: sources, series, chapters, page images and downloads. MANGA_URL points at it (docs/manga.md).
//
// Each person's place (page per chapter, finished chapters) and Follow list live in Lilin's database, so everyone
// has their own. Suwayomi's library is only "series someone follows": it checks those for new chapters on its own
// timer and downloads them, and Lilin asks it to download a few chapters ahead of where followers are, so a
// followed series reads from disk (and survives the source taking it down). Everything else reads live.
//
// Off: no MANGA_URL, or MANGA=off. MANGA_EMAILS limits it to some people.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { database, userById, restrictedIds, isRestricted, privateTitleActivityIds } from './accounts.js';
import { friendIds } from './friends.js';
import { anilistQuery } from './anime.js';
import { niceTitle } from './comic-titles.js';
import { sameWriter, sameTitle, bareTitle, twinOf, rankCopies, newerIn, mergeBorrowed } from './manga-standin.js';
import { initPages, lightPage } from './manga-pages.js';
import { keeper } from './manga-keep.js';
import { cleanBlurb, goodBlurb, mangaUpdatesBlurb, mangaDex, kitsuBlurb } from './manga-blurb.js';

const MIN = 60000;
const DAY_MS = 86400000;
const HOUR = 60 * MIN;
const HOME_WAIT_MS = 4000;       // longest the Comics front page waits on any one source
const LIST_TTL = 20 * MIN;       // a source's Latest/Popular page
const SEARCH_TTL = 10 * MIN;
const DETAILS_TTL = 12 * HOUR;   // a series' description, genres, status
const CHAPTERS_TTL = 30 * MIN;   // its chapter list (Suwayomi's own updater also refreshes followed ones)
const PAGES_TTL = 6 * HOUR;
const WARM_AT_ONCE = 3;          // series fetched in the background at the same time (chapters, or the type)

export const baseUrl = () => String(process.env.MANGA_URL || '').trim().replace(/\/+$/, '');
export const enabled = () => Boolean(baseUrl()) && !/^(off|0|false|no)$/i.test(String(process.env.MANGA || '').trim());
const emails = () => String(process.env.MANGA_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
// May this person read? Everyone signed in, unless MANGA_EMAILS names who.
export const allowed = (user) => Boolean(user?.id) && (!emails().length || Boolean(user.email && emails().includes(String(user.email).toLowerCase())));
// Chapters downloaded ahead of each follower's place.
const ahead = () => Math.max(0, Math.min(20, Number(process.env.MANGA_AHEAD ?? 3) || 0));
const langs = () => String(process.env.MANGA_LANGS || 'en').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const sourceOrder = () => String(process.env.MANGA_SOURCES || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

const fail = (status, message) => Object.assign(new Error(message), { status });

// ---------- pure helpers (tests/manga.test.mjs) ----------

// "Asura Scans (EN)" → "Asura Scans"
export const sourceName = (displayName) => String(displayName || '').replace(/\s*\((?:[A-Z]{2,3}(?:-[A-Z]{2})?|ALL)\)\s*$/i, '').trim();

// Manhwa (Korean, read top to bottom), Manhua (Chinese) or Manga (Japanese, right to left), from the genres the
// source gives; sources that only carry webtoons count as manhwa. null when there's no telling.
export function kindOf(genres, source = '') {
  const g = (genres || []).map((x) => String(x).toLowerCase());
  const has = (...words) => g.some((x) => words.some((w) => x === w || x.includes(w)));
  if (has('manhwa', 'webtoon', 'korean')) return 'Manhwa';
  if (has('manhua', 'chinese')) return 'Manhua';
  if (has('manga', 'japanese')) return 'Manga';
  if (/asura|flame|reaper|vortex|webtoon/i.test(source)) return 'Manhwa';
  return null;
}

// "Solo Leveling: Ragnarok!" → "sololevelingragnarok": the same series from two sources counts once.
export const titleKey = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/^\s*(?:the|an?)\s+/, '').replace(/[^a-z0-9]+/g, '');

// Looser, for "is this the same series on another source": sources spell titles slightly differently ("Flower of
// Allure" / "Flowers of Allure", "The Boxer" / "Boxer"), so small words go and plurals count as singular.
const SMALL = new Set(['the', 'a', 'an', 'of', 'and', 'to', 'in', 'on', 'at', 'for', 'with']);
export function matchKey(t) {
  const words = String(t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ'’]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  const key = words.filter((w) => !SMALL.has(w)).map((w) => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w)).join('');
  return key || titleKey(t);
}

// A source's chapter list (in source order) as readers want it: each chapter once, and no strays.
// - The same number twice (an official and a fan translation, two scanlation groups): one copy, from the group that
//   carries most of the series, so the reading doesn't hop between translations. Chapters in `keep` (someone has
//   read them) always stay, so nobody's place disappears.
// - Strays: a couple of numbers miles past the rest (MangaFire's "Flower of Allure" runs 0-56, then "Ch. 435" and
//   "Ch. 475", two-page junk uploads) would show as the newest chapter and as "next" after the real last one.
export function cleanChapters(list, keep = new Set()) {
  const num = (c) => (Number.isFinite(c.chapterNumber) && c.chapterNumber >= 0 ? c.chapterNumber : null);
  // Series numbered per volume ("Vol.1 Ch.1-10, Vol.2 Ch.1-10"): the volume is part of the number, or volume 2
  // would vanish as "the same chapters again". Counted within one group so two groups' copies don't look like it.
  const restarts = restartsPerVolume(list);
  // Per number, one copy per volume it appears under; a copy without a volume ("Ch. 1") counts as the first volume
  // that has that number, so another group's "Vol.1 Ch.1" and "Ch.1" are still one chapter.
  const volsOf = new Map();
  if (restarts) for (const c of list) { const v = volOf(c.name); if (num(c) != null && v != null) volsOf.set(num(c), Math.min(volsOf.get(num(c)) ?? Infinity, v)); }
  const key = (c) => (num(c) == null ? null : restarts ? `${volOf(c.name) ?? volsOf.get(num(c)) ?? ''}|${num(c)}` : num(c));
  const nums = [...new Set(list.map(num).filter((n) => n != null))].sort((a, b) => a - b);
  let cut = Infinity;
  for (let i = 5; i < nums.length && !restarts; i++) {
    const tail = nums.length - i;
    if (nums[i] - nums[i - 1] > Math.max(30, nums[i - 1]) && tail <= Math.max(2, Math.floor(i / 10))) { cut = nums[i]; break; }
  }
  const groups = new Map();
  for (const c of list) if (num(c) != null) groups.set(c.scanlator || '', (groups.get(c.scanlator || '') || 0) + 1);
  const size = (c) => groups.get(c.scanlator || '') || 0;
  const better = (a, b) => (keep.has(a.id) !== keep.has(b.id) ? keep.has(a.id)
    : Boolean(a.isDownloaded) !== Boolean(b.isDownloaded) ? Boolean(a.isDownloaded)
      : size(a) !== size(b) ? size(a) > size(b)
        : a.sourceOrder > b.sourceOrder);
  const pick = new Map();
  for (const c of list) {
    const k = key(c);
    if (k == null) continue;
    const had = pick.get(k);
    if (!had || better(c, had)) pick.set(k, c);
  }
  const out = list.filter((c) => {
    const n = num(c);
    if (n == null || keep.has(c.id)) return true;
    return n < cut && pick.get(key(c)) === c;
  });
  // Sources sometimes list chapters out of order ("5-10, then 1-4", "7.1 before 7"): numbered chapters go in number
  // order; unnumbered ones (Oneshot, Extra) keep their place in the list. Numbering that restarts per volume keeps
  // the source's order (the numbers alone can't say where volume 2 goes).
  if (restarts) return out;
  const at = [], numbered = [];
  out.forEach((c, i) => { if (num(c) != null) { at.push(i); numbered.push(c); } });
  const sorted = numbered.slice().sort((a, b) => num(a) - num(b) || a.sourceOrder - b.sourceOrder);
  at.forEach((i, j) => { out[i] = sorted[j]; });
  return out;
}

// A source's tags as genres: no types, languages, content ratings or formats ("Japanese", "Content rating: Suggestive",
// "Long Strip", "Full Color"), one spelling each ("Boy's Love" = "Boys Love", "Sci-fi" = "Sci-Fi"), each once.
const NOT_GENRES = /^(?:manhwa|manhua|manga|webtoons?|web ?comic|long strip|full colou?r|official colou?red|fan colou?red|user created|other|oel|adaptation|content rating\b.*|japanese|korean|chinese\b.*|english|tagalog|portuguese\b.*|french|indonesian|spanish\b.*|russian|thai|vietnamese|german|italian)$/i;
const SAME_GENRE = { "boy's love": 'Boys Love', "girl's love": 'Girls Love', 'sci-fi': 'Sci-Fi', 'scifi': 'Sci-Fi', 'demon': 'Demons', 'gender bender': 'Genderswap', 'shounen ai': 'Boys Love', 'shoujo ai': 'Girls Love', 'yaoi': 'Boys Love', 'yuri': 'Girls Love' };
export function niceGenres(list) {
  const out = [], seen = new Set();
  for (const raw of list || []) {
    const g0 = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!g0 || g0.length > 32 || NOT_GENRES.test(g0)) continue;
    const g = SAME_GENRE[g0.toLowerCase()] || g0;
    const k = g.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (seen.has(k)) continue;
    seen.add(k); out.push(g);
  }
  return out;
}

// "Vol.2 Ch.1", "Volume 2 Chapter 1", "S2 Ch. 1", "Season 2 Episode 1" → 2.
export const volOf = (name) => {
  const m = String(name || '').match(/\b(?:vol(?:ume)?\.?|season|s(?=\d))\s*(\d+(?:\.\d+)?)/i);
  return m ? Number(m[1]) : null;
};
// One group's chapters use the same numbers again under another volume or season, three times or more.
export function restartsPerVolume(list) {
  const seen = new Map(); // group|number → volumes
  let repeats = 0;
  for (const c of list) {
    if (!(c.chapterNumber >= 0)) continue;
    const v = volOf(c.name);
    if (v == null) continue;
    const k = `${c.scanlator || ''}|${c.chapterNumber}`;
    const vols = seen.get(k) || new Set();
    if (vols.size && !vols.has(v)) repeats++;
    vols.add(v); seen.set(k, vols);
    if (repeats >= 3) return true;
  }
  return false;
}

// Several sources' lists as one: first of each, then second of each, … The same series (by id or by title) once,
// from the source listed first.
export function roundRobin(lists, cap = Infinity) {
  const out = [], seen = new Set();
  for (let i = 0; out.length < cap && lists.some((l) => i < l.length); i++) {
    for (const l of lists) {
      const x = l[i];
      if (!x) continue;
      const key = x.title ? matchKey(x.title) : null;
      if (seen.has(x.id) || (key && seen.has(key))) continue;
      seen.add(x.id); if (key) seen.add(key);
      out.push(x);
      if (out.length >= cap) break;
    }
  }
  return out;
}

// Where someone carries on in a series. chapters: in reading order [{ id, order }]; reads: { [chapterId]: { page,
// pages, done, at } }. Half-read latest chapter → that one at its page; finished → the next one; nothing → null.
export function resumeOf(chapters, reads) {
  let last = null;
  for (const c of chapters) { const r = reads[c.id]; if (r && (!last || r.at > last.r.at)) last = { c, r }; }
  if (!last) return null;
  if (!last.r.done) return { chapterId: last.c.id, page: last.r.page, fresh: false };
  const i = chapters.findIndex((c) => c.id === last.c.id);
  const next = chapters[i + 1];
  return next ? { chapterId: next.id, page: 0, fresh: true } : null;
}

// Chapters after the furthest one someone finished (what a Follow badge counts).
export function unreadAfter(chapters, reads) {
  let furthest = -1;
  chapters.forEach((c, i) => { if (reads[c.id]?.done) furthest = i; });
  return furthest < 0 ? 0 : chapters.length - 1 - furthest;
}

// ---------- Suwayomi ----------

function headers(extra = {}) {
  const h = { ...extra };
  const user = process.env.MANGA_USER, pass = process.env.MANGA_PASSWORD;
  if (user && pass) h.Authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
  return h;
}

// source: the comic source a request goes to, when it's known: its repeated errors are counted instead of logged each
// time (MangaFire has been broken upstream since 2026-12-17 and filled the log with the same stack trace).
// Sources that are down right now (source id → until when): chapters go straight to another copy meanwhile, and are
// tried at the source again after that. One missing chapter (404) says nothing about the rest of the source.
const downUntil = new Map();
const isDown = (sourceId) => (downUntil.get(String(sourceId)) || 0) > Date.now();
function noteDown(sourceId, e) {
  const wait = { incompatible: 30 * MIN, blocked: 10 * MIN, limited: 5 * MIN, slow: 5 * MIN }[e?.providerReason];
  if (sourceId && wait) downUntil.set(String(sourceId), Date.now() + wait);
}
const sourceLog = failureLog({ log: (line) => console.warn(`[manga] ${line}`) });
async function gql(query, variables = {}, { timeout = 25000, source = null } = {}) {
  let r;
  try {
    r = await fetch(`${baseUrl()}/api/graphql`, {
      method: 'POST', headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(timeout),
    });
  } catch (e) {
    if (e.name === 'TimeoutError') throw Object.assign(fail(502, 'The manga source took too long to answer.'), { providerReason: 'slow' });
    throw Object.assign(fail(502, 'The manga server isn’t answering.'), { serverDown: true });
  }
  const body = await r.json().catch(() => ({}));
  // A series or chapter that isn't there (removed, an old link): Suwayomi answers with a "non-null field returned
  // null" error instead of null. Handed back as null, so the caller says "isn't here any more" (404), not that the
  // source couldn't be reached.
  const gone = (e) => /non.?null type/i.test(e?.message || '') && /returned a null value/i.test(e?.message || '') && e.path?.length === 1;
  if (r.ok && body.errors?.length && body.errors.every(gone)) return Object.fromEntries(body.errors.map((e) => [e.path[0], null]));
  if (!r.ok || body.errors?.length) {
    const msg = String(body.errors?.[0]?.message || `HTTP ${r.status}`);
    // Without a known source it's still counted: a dead source's stack trace came back for every series opened.
    sourceLog.failed(source || 'series', msg);
    const issue = fail(502, /cloudflare|403|captcha/i.test(msg) ? 'The source is blocking requests right now. Try another source.' : 'The manga source couldn’t be reached.');
    if (/java\/util\/Object|NoSuchMethod|NoClassDefFound/i.test(msg)) issue.providerReason = 'incompatible';
    else if (/429/.test(msg)) issue.providerReason = 'limited';
    else if (/403|captcha|cloudflare/i.test(msg)) issue.providerReason = 'blocked';
    else if (/404/.test(msg)) issue.providerReason = 'missing';
    throw issue;
  }
  if (source) sourceLog.worked(source);
  return body.data;
}

const CARD = 'id title url thumbnailUrl genre status inLibrary sourceId latestUploadedChapter { id name chapterNumber uploadDate }';
const CHAPTER = 'id name chapterNumber uploadDate scanlator sourceOrder isDownloaded pageCount mangaId';

// ---------- caches ----------

const lists = new Map();    // `${source}|${type}|${page}|${query}` → { at, data, pending }
const failedLists = new Map(); // cold failures have no stale page to carry the retry deadline
const recent = new Map();   // mangaId → { at, chapters: [3 newest] }
const pagesOf = new Map();  // chapterId → { at, urls }
const counts = new Map();   // mangaId → { at, n, top }: chapters after cleanChapters (how many, furthest number)
const chapterInfo = new Map(); // chapterId → { mangaId, name, number, order, title }
let sourcesCache = null;

export async function sources() {
  if (sourcesCache && Date.now() - sourcesCache.at < 10 * MIN) return sourcesCache.list;
  const d = await gql('{ sources { nodes { id displayName lang supportsLatest } } }');
  const order = sourceOrder();
  const rank = (s) => { const i = order.indexOf(s.name.toLowerCase()); return i < 0 ? order.length : i; };
  let list = d.sources.nodes.filter((s) => s.id !== '0' && langs().includes(String(s.lang).toLowerCase()))
    .map((s) => ({ id: s.id, name: sourceName(s.displayName), latest: s.supportsLatest !== false }));
  if (order.length) list = list.filter((s) => rank(s) < order.length);
  list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  sourcesCache = { at: Date.now(), list };
  return list;
}
const sourceById = async (id) => (await sources()).find((s) => s.id === String(id)) || null;

function card(m, source) {
  const name = source?.name || '';
  return {
    id: m.id, title: niceTitle(m.title), source: name, sourceId: String(m.sourceId || source?.id || ''),
    kind: kindFor(m, name), status: m.status && m.status !== 'UNKNOWN' ? m.status.toLowerCase() : null,
    cover: `/api/manga/cover/${m.id}`,
    recent: recent.get(m.id)?.chapters || (m.latestUploadedChapter ? [chapterOut(m.latestUploadedChapter)] : []),
  };
}
const chapterOut = (c) => ({ id: c.id, name: c.name, number: c.chapterNumber >= 0 ? c.chapterNumber : null, date: Number(c.uploadDate) || null });

// The front page's lists (and the chapters on their cards) outlive a restart: see manga-keep.js.
const kept = keeper('manga-lists', () => coverDir && path.dirname(coverDir));
const frontPage = ([key, e]) => e.data && /^[^|]*\|(?:LATEST|POPULAR)\|1\|$/.test(key);
const keepLists = () => kept.save(() => {
  const front = [...lists].filter(frontPage).map(([key, e]) => [key, { at: e.at, data: e.data }]);
  const ids = new Set(front.flatMap(([, e]) => e.data.items.map((m) => m.id)));
  return { lists: front, recent: [...recent].filter(([id]) => ids.has(id)), pages: [...pagesOf].slice(-200) };
}, 20000);
function loadKept() {
  const d = kept.load();
  for (const [key, e] of d?.lists || []) if (!lists.has(key) && e?.data?.items) { lists.set(key, e); nameSources(key.split('|')[0], e.data.items); }
  for (const [id, r] of d?.recent || []) if (!recent.has(id)) recent.set(id, r);
  for (const [id, p] of d?.pages || []) if (!pagesOf.has(id) && p?.urls?.length) pagesOf.set(id, p);
}
// A page of a source's Latest, Popular or search results. Old answers are served while a fresh one loads.
export async function listing(sourceId, type, page = 1, query = '') {
  const key = `${sourceId}|${type}|${page}|${query}`;
  const hit = lists.get(key);
  const ttl = type === 'SEARCH' ? SEARCH_TTL : LIST_TTL;
  const source = sourcesCache?.list.find(s => String(s.id) === String(sourceId))?.name || String(sourceId);
  const label = source.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'unknown';
  const load = () => guarded('comic-' + label, async () => {
    const d = await gql(`mutation($s: LongString!, $t: FetchSourceMangaType!, $p: Int!, $q: String) {
      fetchSourceManga(input: { source: $s, type: $t, page: $p, query: $q }) { hasNextPage mangas { ${CARD} } } }`,
    { s: String(sourceId), t: type, p: page, q: query || null }, { source: label }).catch((e) => { noteDown(sourceId, e); throw e; });
    downUntil.delete(String(sourceId));
    const data = { items: d.fetchSourceManga.mangas, hasNext: d.fetchSourceManga.hasNextPage };
    lists.set(key, { at: Date.now(), data });
    nameSources(sourceId, data.items);
    if (type !== 'SEARCH' && page === 1) keepLists();
    if (lists.size > 400) lists.delete(lists.keys().next().value);
    return data;
  });
  if (hit?.data && Date.now() - hit.at < ttl) return hit.data;
  if (hit?.data) {
    // Serve the last good page during an outage without retrying on every tab refresh.
    if (!hit.pending && !(hit.retryAt > Date.now())) {
      hit.pending = load().catch(() => { hit.retryAt = Date.now() + MIN; }).finally(() => { hit.pending = null; });
    }
    return hit.data;
  }
  if (hit?.pending) return hit.pending;
  const failure = failedLists.get(key);
  if (failure?.retryAt > Date.now()) throw fail(failure.status, failure.message);
  failedLists.delete(key);
  const entry = { at: 0, data: null, pending: load() };
  lists.set(key, entry);
  try { return await entry.pending; } catch (e) {
    if (lists.get(key) === entry) {
      lists.delete(key);
      // Repeated visits during an outage share the same brief backoff as stale refreshes.
      // A broken source must never push a working source's cached pages out of the list.
      failedLists.set(key, { retryAt: Date.now() + MIN, status: e.status || 502, message: e.message });
      if (failedLists.size > 400) failedLists.delete(failedLists.keys().next().value);
    }
    throw e;
  } finally { entry.pending = null; }
}

// Manga, manhwa or manhua per series. Sources' lists rarely say (only Asura-like webtoon sites are obvious), but a
// series' full details carry it ("Japanese", "Manhua", "Manhwa"), so each series is looked up once in the background
// and its type kept in the database: '' = looked, no telling.
let kinds = null;
const kindMap = () => {
  if (!kinds) { kinds = new Map(); for (const r of db().prepare('SELECT manga_id, kind FROM manga_kind').all()) kinds.set(r.manga_id, r.kind); }
  return kinds;
};
export function rememberKind(id, kind) {
  if (kindMap().get(id) === (kind || '')) return;
  kinds.set(id, kind || '');
  db().prepare('INSERT INTO manga_kind (manga_id, kind, at) VALUES (?, ?, ?) ON CONFLICT (manga_id) DO UPDATE SET kind = excluded.kind, at = excluded.at').run(id, kind || '', Date.now());
}
function kindFor(m, source) {
  const k = kindOf(m.genre, source);
  if (k) { if (kindMap().get(m.id) !== k) rememberKind(m.id, k); return k; }
  return kindMap().get(m.id) || null;
}
const kindKnown = (id) => kindMap().has(id);

// The cards on screen, fetched a few at a time in the background: Latest updates' newest chapters (the sources'
// lists only say which series updated) and every card's type.
// A source answers its own way: Weeb Central lets one request through every two seconds, and a series takes two or
// three. Three of these at once, for every card on the Comics page, had whatever someone tapped wait behind them for
// 7 to 15 s (its own answer takes 1-2 s; measured 2026-12-28). So: one at a time per source, and none while someone is
// opening a series or chapter, or while the chapters they'll likely open next are being looked up.
const warmQueue = new Map(); // id → wants chapters
const warmingOn = new Map(); // series being fetched → its source
const seriesSource = new Map(); // series → its source, as the lists named it
function nameSources(source, items) {
  for (const m of items) { seriesSource.delete(m.id); seriesSource.set(m.id, String(source)); }
  while (seriesSource.size > 5000) seriesSource.delete(seriesSource.keys().next().value);
}
const READER_FIRST = 20000;  // ms after someone opened a series or chapter
let warming = 0, warmTimer = null;
function warmLater(ms) {
  if (warmTimer) return;
  warmTimer = setTimeout(() => { warmTimer = null; warm([]); }, ms);
  warmTimer.unref?.();
}
// The next series whose source has nothing else of these going, or null.
export function nextWarm(queue, busySources, sourceOf) {
  for (const id of queue) if (!busySources.has(sourceOf(id))) return id;
  return null;
}
function warm(ids, { chapters = true } = {}) {
  for (const id of ids) {
    const r = recent.get(id);
    const wantChapters = chapters && !(r && Date.now() - r.at < CHAPTERS_TTL);
    if (!wantChapters && kindKnown(id)) continue;
    if (warmQueue.size >= 600 && !warmQueue.has(id)) break;
    warmQueue.set(id, Boolean(warmQueue.get(id)) || wantChapters);
  }
  while (warming < WARM_AT_ONCE && warmQueue.size) {
    const wait = opening || soonBusy ? 1000 : readAt + READER_FIRST - Date.now();
    if (wait > 0) { warmLater(Math.max(500, wait)); return; }
    const source = (x) => seriesSource.get(x) || '';
    const id = nextWarm(warmQueue.keys(), new Set(warmingOn.values()), source);
    if (id == null) return; // the one under way looks again when it's done
    const wantChapters = warmQueue.get(id);
    warmQueue.delete(id);
    const details = !kindKnown(id);
    if (!details && !wantChapters) continue;
    warming++;
    warmingOn.set(id, source(id));
    refreshSeries(id, { details, chapters: wantChapters })
      .catch(() => {
        if (wantChapters) recent.set(id, { at: Date.now(), chapters: recent.get(id)?.chapters || [] });
        if (details) rememberKind(id, ''); // a source that won't answer: don't ask again on every visit
      })
      .finally(() => { warming--; warmingOn.delete(id); warm([]); });
  }
}

// Fetches a series from its source (details and/or chapters), notes its type and its newest chapters.
export async function refreshSeries(id, { details = true, chapters = true } = {}) {
  const d = await gql(`mutation($id: Int!, $m: Boolean!, $c: Boolean!) {
    fetchMangaAndChapters(input: { id: $id, fetchManga: $m, fetchChapters: $c }) { manga { id genre source { displayName } } chapters { ${CHAPTER} } } }`,
  { id, m: details, c: chapters }, { timeout: 40000 });
  const m = d.fetchMangaAndChapters.manga;
  if (details && m) rememberKind(id, kindOf(m.genre, sourceName(m.source?.displayName)));
  const list = cleanChapters((d.fetchMangaAndChapters.chapters || []).slice().sort((a, b) => a.sourceOrder - b.sourceOrder), readIds(id));
  if (chapters) { counts.set(id, { at: Date.now(), ...reach(list) }); if (counts.size > 3000) counts.delete(counts.keys().next().value); }
  if (chapters) recent.set(id, { at: Date.now(), chapters: list.slice(-3).reverse().map(chapterOut) });
  if (recent.size > 3000) recent.delete(recent.keys().next().value);
  return list;
}

// ---------- the database: follows and reading places ----------

let ready = false;
const db = () => {
  const d = database();
  if (!ready) {
    d.exec(`
      CREATE TABLE IF NOT EXISTS manga_follow (user_id INTEGER NOT NULL, manga_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, manga_id));
      CREATE TABLE IF NOT EXISTS manga_read (user_id INTEGER NOT NULL, manga_id INTEGER NOT NULL, chapter_id INTEGER NOT NULL,
        page INTEGER NOT NULL DEFAULT 0, pages INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL,
        PRIMARY KEY (user_id, chapter_id));
      CREATE INDEX IF NOT EXISTS manga_read_recent ON manga_read (user_id, at);
      CREATE TABLE IF NOT EXISTS manga_kind (manga_id INTEGER PRIMARY KEY, kind TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS manga_rating (user_id INTEGER NOT NULL, manga_id INTEGER NOT NULL, value INTEGER NOT NULL CHECK (value IN (-1, 1)),
        title TEXT, at INTEGER NOT NULL, PRIMARY KEY (user_id, manga_id));
      CREATE INDEX IF NOT EXISTS manga_rating_series ON manga_rating (manga_id);
      CREATE TABLE IF NOT EXISTS manga_facts (manga_id INTEGER PRIMARY KEY, year INTEGER, score REAL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS manga_page_size (chapter_id INTEGER PRIMARY KEY, sizes TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS manga_shelf_hide (user_id INTEGER NOT NULL, manga_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, manga_id));
      CREATE TABLE IF NOT EXISTS manga_borrowed (id INTEGER PRIMARY KEY, manga_id INTEGER NOT NULL, number REAL NOT NULL, name TEXT NOT NULL, date INTEGER,
        copy_id INTEGER NOT NULL, chapter_id INTEGER NOT NULL, source TEXT NOT NULL, native_id INTEGER, at INTEGER NOT NULL, UNIQUE (manga_id, number));`);
    // Misses are looked up again once per start (matching gets better: other names since 12-14).
    // blurb: the series' description from AniList, MangaUpdates or MangaDex (ebi 12-16); every row looks again once.
    if (!d.prepare('PRAGMA table_info(manga_facts)').all().some((c) => c.name === 'blurb')) {
      d.exec('ALTER TABLE manga_facts ADD COLUMN blurb TEXT; ALTER TABLE manga_facts ADD COLUMN blurb_src TEXT; UPDATE manga_facts SET at = 0');
    }
    d.exec('DELETE FROM manga_facts WHERE year IS NULL AND score IS NULL AND blurb IS NULL');
    // pos: how far down the page someone was (0-1), for long strip pages that are screens tall.
    if (!d.prepare('PRAGMA table_info(manga_read)').all().some((c) => c.name === 'pos')) d.exec('ALTER TABLE manga_read ADD COLUMN pos REAL NOT NULL DEFAULT 0');
    ready = true;
  }
  return d;
};
function readsOf(userId, mangaId) {
  const out = {};
  for (const r of db().prepare('SELECT chapter_id, page, pages, done, pos, at FROM manga_read WHERE user_id = ? AND manga_id = ?').all(userId, mangaId)) {
    out[r.chapter_id] = { page: r.page, pages: r.pages, done: Boolean(r.done), pos: r.pos || 0, at: r.at };
  }
  return out;
}
const follows = (userId, mangaId) => Boolean(db().prepare('SELECT 1 FROM manga_follow WHERE user_id = ? AND manga_id = ?').get(userId, mangaId));
const followers = (mangaId) => db().prepare('SELECT user_id FROM manga_follow WHERE manga_id = ?').all(mangaId).map((r) => r.user_id);

// How far a copy goes: its number of chapters and the furthest chapter number (a site that splits chapters into
// parts has more entries without going further).
function reach(list) {
  const top = Math.max(-1, ...list.map((c) => (Number.isFinite(c.chapterNumber) ? c.chapterNumber : -1)));
  return { n: list.length, top: top >= 0 ? top : list.length };
}

// Every chapter anyone here has opened in a series: cleanChapters never hides those.
function readIds(mangaId) {
  try { return new Set(db().prepare('SELECT DISTINCT chapter_id FROM manga_read WHERE manga_id = ?').all(mangaId).map((r) => r.chapter_id)); }
  catch { return new Set(); }
}
async function nativeNodes(mangaId) {
  const d = await gql(`query($id: Int!) { chapters(condition: { mangaId: $id }, orderBy: SOURCE_ORDER, orderByType: ASC) { nodes { ${CHAPTER} } } }`, { id: mangaId });
  return d.chapters.nodes;
}
// The source's own list, and the same with the chapters borrowed from another copy (below) after it.
const nativeChapters = async (mangaId) => cleanChapters(await nativeNodes(mangaId), readIds(mangaId));
const chaptersOf = async (mangaId) => withBorrowed(mangaId, await nativeChapters(mangaId));

// ---------- new chapters while a series' source is down ----------
// A source that's down lists nothing new, so chapters past its last one come from the best working copy (ebi 12-22).
// They get ids of their own (Suwayomi's are far below BORROWED) and belong to the series people follow, so places,
// alerts and saved chapters work as usual. When the source lists the chapter itself, reading moves over to that one
// (native_id) and the old id keeps leading there.
const BORROWED = 800_000_000;
function borrowedRow(id) {
  if (!(id > BORROWED)) return null;
  return db().prepare('SELECT * FROM manga_borrowed WHERE id = ?').get(id) || null;
}
const settledId = (id) => borrowedRow(id)?.native_id || id;
function withBorrowed(mangaId, list) {
  if (!list.length) return list;
  try {
    const rows = db().prepare('SELECT * FROM manga_borrowed WHERE manga_id = ? AND native_id IS NULL ORDER BY number').all(mangaId);
    if (!rows.length) return list;
    const { chapters, settled } = mergeBorrowed(list, rows);
    for (const { row, native } of settled) {
      // Someone may have both (read the borrowed one, marked the real one): finished in either is finished.
      db().prepare(`UPDATE manga_read SET done = 1 WHERE chapter_id = ? AND user_id IN (SELECT user_id FROM manga_read WHERE chapter_id = ? AND done = 1)`).run(native, row.id);
      db().prepare('UPDATE OR IGNORE manga_read SET chapter_id = ? WHERE chapter_id = ?').run(native, row.id);
      db().prepare('DELETE FROM manga_read WHERE chapter_id = ?').run(row.id);
      db().prepare('UPDATE manga_borrowed SET native_id = ? WHERE id = ?').run(native, row.id);
    }
    return chapters;
  } catch { return list; }
}
const borrowAt = new Map(); // mangaId → when the other copies were last asked
const borrowJobs = new Map();
function borrow(mangaId) {
  if (Date.now() - (borrowAt.get(mangaId) || 0) < CHAPTERS_TTL) return borrowJobs.get(mangaId) || null;
  borrowAt.set(mangaId, Date.now());
  if (borrowAt.size > 1000) borrowAt.delete(borrowAt.keys().next().value);
  const job = findNewer(mangaId).catch((e) => console.warn(`[manga] new chapters from another copy: ${e.message}`)).finally(() => borrowJobs.delete(mangaId));
  borrowJobs.set(mangaId, job);
  return job;
}
async function findNewer(mangaId) {
  const m = await seriesRow(mangaId);
  const own = cleanChapters(await nativeNodes(mangaId));
  const found = new Map();
  for (const copy of (await standInsFor(m)).slice(0, 3)) {
    if (isDown(copy.sourceId)) continue;
    try { await refreshSeries(copy.id, { details: false }); } catch (e) { noteDown(copy.sourceId, e); }
    const status = (await seriesRow(copy.id)).status;
    for (const c of newerIn(own, cleanChapters(await nativeNodes(copy.id)), { ended: m.status === 'COMPLETED' && status !== 'ONGOING' })) {
      if (!found.has(c.chapterNumber)) found.set(c.chapterNumber, { c, copy });
    }
  }
  for (const [number, { c, copy }] of found) {
    const had = db().prepare('SELECT id, chapter_id FROM manga_borrowed WHERE manga_id = ? AND number = ?').get(mangaId, number);
    if (had && had.chapter_id !== c.id) pagesOf.delete(had.id);
    db().prepare(`INSERT INTO manga_borrowed (id, manga_id, number, name, date, copy_id, chapter_id, source, at)
      VALUES ((SELECT MAX(COALESCE(MAX(id), 0), ?) + 1 FROM manga_borrowed), ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (manga_id, number) DO UPDATE SET name = excluded.name, date = excluded.date, copy_id = excluded.copy_id, chapter_id = excluded.chapter_id, source = excluded.source`)
      .run(BORROWED, mangaId, number, c.name, Number(c.uploadDate) || null, copy.id, c.id, copy.source, Date.now());
  }
}
// Followed series, before the alerts look for new chapters. A list not fetched for a day although the series is still
// running: the source is asked once, which is how one that's down gets noticed when nobody has Comics open.
async function borrowFollowed(ids) {
  for (const id of ids) {
    try {
      const m = await seriesRow(id);
      const stale = Date.now() / 1000 - Number(m.chaptersLastFetchedAt || 0) > DAY_MS / 1000;
      if (!isDown(m.sourceId) && stale && m.status !== 'COMPLETED' && Date.now() - (askedAt.get(id) || 0) > DAY_MS) {
        askedAt.set(id, Date.now());
        await refreshSeries(id, { details: false }).catch((e) => noteDown(m.sourceId, e));
      }
      if (isDown(m.sourceId)) await borrow(id);
    } catch { /* the next round */ }
  }
}
const askedAt = new Map();
// A chapter by id with its series, borrowed ones included.
async function chapterRow(id) {
  const b = borrowedRow(id);
  if (b) return { id, name: b.name, chapterNumber: b.number, mangaId: b.manga_id, manga: await seriesRow(b.manga_id), borrowed: b };
  return (await gql(`query($id: Int!) { chapter(id: $id) { ${CHAPTER} manga { id title genre sourceId source { displayName } } } }`, { id })).chapter;
}
async function seriesRow(id) {
  const d = await gql(`query($id: Int!) { manga(id: $id) { id title description genre status author artist realUrl initialized
    lastFetchedAt chaptersLastFetchedAt inLibrary sourceId source { id displayName } } }`, { id });
  if (!d.manga) throw fail(404, 'That series isn’t here any more.');
  return d.manga;
}

// Downloads the next few chapters after someone's place, for a series they follow.
async function downloadAhead(mangaId, userId, chapters = null) {
  const n = ahead();
  if (!n || !follows(userId, mangaId)) return;
  chapters ||= await chaptersOf(mangaId);
  const reads = readsOf(userId, mangaId);
  const at = resumeOf(chapters, reads);
  const from = at ? Math.max(0, chapters.findIndex((c) => c.id === at.chapterId)) : 0;
  const ids = chapters.slice(from, from + n + 1).filter((c) => !c.isDownloaded && c.id < BORROWED).map((c) => c.id);
  if (ids.length) await gql('mutation($ids: [Int!]!) { enqueueChapterDownloads(input: { ids: $ids }) { clientMutationId } }', { ids });
}

// Suwayomi's library = what anyone follows (it checks those for new chapters and downloads them).
async function syncLibrary(mangaId) {
  const want = followers(mangaId).length > 0;
  await gql('mutation($id: Int!, $on: Boolean!) { updateManga(input: { id: $id, patch: { inLibrary: $on } }) { manga { id } } }', { id: mangaId, on: want });
}

// Cards for series by id (Continue reading, Following), straight from Suwayomi's database: no source requests.
// Just the names of these series (history-cleanup.js): one small query, no chapters. Map id → title.
export async function titlesOf(ids) {
  if (!ids.length || !enabled()) return new Map();
  const d = await gql('query($ids: [Int!]) { mangas(filter: { id: { in: $ids } }) { nodes { id title } } }', { ids });
  return new Map(d.mangas.nodes.map((m) => [m.id, m.title]));
}
async function cardsFor(ids) {
  if (!ids.length) return new Map();
  const d = await gql(`query($ids: [Int!]) { mangas(filter: { id: { in: $ids } }) { nodes { ${CARD} chapters { nodes { id sourceOrder name chapterNumber scanlator isDownloaded uploadDate } } } } }`, { ids });
  const srcs = await sources().catch(() => []);
  const out = new Map();
  for (const m of d.mangas.nodes) {
    const src = srcs.find((s) => s.id === String(m.sourceId));
    const c = card(m, src);
    c.chapters = cleanChapters(m.chapters.nodes.slice().sort((a, b) => a.sourceOrder - b.sourceOrder), readIds(m.id));
    const native = c.chapters;
    c.chapters = withBorrowed(m.id, native);
    if (c.chapters.length > native.length) c.recent = c.chapters.slice(-3).reverse().map(chapterOut);
    out.set(m.id, c);
  }
  return out;
}

// ---------- what the routes call ----------

// The Read tab: Latest updates and Popular from every source mixed into one list each (the same series once), each
// card with its type (the tab filters by manga / manhwa / manhua), and the person's shelf. `down`: sources that
// didn't answer.
export async function home(user, sourceId = null) {
  const all = await sources();
  if (!all.length) return { sources: [], latest: [], popular: [], down: [], shelf: await shelf(user), empty: true };
  const picked = sourceId ? all.filter((s) => s.id === String(sourceId)) : all;
  // One slow source mustn't hold the page (Oliver 12-20: Weeb Central's Popular took 18 s after a restart and Comics
  // sat on its skeleton). A list that misses the deadline is left out of this answer and keeps loading into the cache;
  // `slow` tells the page to ask again shortly, when it's there.
  const slow = new Set();
  const inTime = (s, p) => {
    let timer;
    const late = new Promise((ok) => { timer = setTimeout(() => { slow.add(s.name); ok({ items: [] }); }, HOME_WAIT_MS); });
    return Promise.race([p, late]).finally(() => clearTimeout(timer));
  };
  const results = await Promise.all(picked.map(async (s) => {
    const [latest, popular] = await Promise.all([
      s.latest ? inTime(s, listing(s.id, 'LATEST').catch((e) => ({ items: [], error: e.message }))) : { items: [] },
      inTime(s, listing(s.id, 'POPULAR').catch((e) => ({ items: [], error: e.message }))),
    ]);
    return { s, latest: latest.items.map((m) => card(m, s)), popular: popular.items.map((m) => card(m, s)), down: Boolean(latest.error && popular.error) };
  }));
  const gone = dislikedIds(user.id); // thumbs down: off their front page
  const latest = roundRobin(results.map((r) => r.latest.filter((m) => !gone.has(m.id))), 72);
  const popular = roundRobin(results.map((r) => r.popular.filter((m) => !gone.has(m.id))), 100);
  warm(latest.map((m) => m.id));
  warm(popular.map((m) => m.id), { chapters: false });
  return { sources: all, latest, popular, down: results.filter((r) => r.down).map((r) => r.s.name), slow: [...slow], shelf: await shelf(user) };
}

// Continue reading + Following, for the top of the Read tab.
async function shelf(user) {
  const recentRows = db().prepare(`SELECT manga_id, MAX(at) AS at FROM manga_read WHERE user_id = ? GROUP BY manga_id ORDER BY at DESC LIMIT 24`).all(user.id);
  const followRows = db().prepare('SELECT manga_id, at FROM manga_follow WHERE user_id = ? ORDER BY at DESC').all(user.id);
  const popRows = popularRows(user);
  const ids = [...new Set([...recentRows.map((r) => r.manga_id), ...followRows.map((r) => r.manga_id), ...popRows.map((r) => r.id)])];
  // The comics server not answering: the page says so instead of showing an empty Continue reading.
  let unreachable = false;
  const cards = await cardsFor(ids).catch(() => { unreachable = recentRows.length + followRows.length > 0; return new Map(); });
  const reading = [], following = [];
  const hidden = new Map(db().prepare('SELECT manga_id, at FROM manga_shelf_hide WHERE user_id = ?').all(user.id).map((r) => [r.manga_id, r.at]));
  for (const r of recentRows) {
    if (hidden.get(r.manga_id) >= r.at) continue; // removed from Continue reading (reading it again brings it back)
    const c = cards.get(r.manga_id);
    if (!c) continue;
    const reads = readsOf(user.id, r.manga_id);
    const at = resumeOf(c.chapters, reads);
    if (!at) continue; // read to the end: off the Continue row
    const ch = c.chapters.find((x) => x.id === at.chapterId);
    const r0 = reads[at.chapterId];
    reading.push({ ...slim(c), resume: { chapterId: at.chapterId, name: ch?.name || '', page: at.page, pages: r0?.pages || 0, fresh: at.fresh } });
  }
  for (const f of followRows) {
    const c = cards.get(f.manga_id);
    if (!c) continue;
    following.push({ ...slim(c), unread: unreadAfter(c.chapters, readsOf(user.id, f.manga_id)), total: c.chapters.length, rhythm: rhythmOf(c.chapters) });
  }
  following.sort((a, b) => (b.recent[0]?.date || 0) - (a.recent[0]?.date || 0));
  // Popular on Lilin: names are the other people behind each series (who liked it first, then who read it).
  const unnamed = privateTitleActivityIds(user.id, friendIds(user.id)); // You → Privacy → Activity on title pages
  const nameOf = (id) => (id === user.id || unnamed.has(id) ? null : userById(id)?.name);
  const popular = popRows.map((r) => {
    const c = cards.get(r.id);
    const others = [...new Set([...r.likedBy, ...r.readBy])].filter((id) => nameOf(id));
    return { ...(c ? slim(c) : { id: r.id, title: r.title, cover: `/api/manga/cover/${r.id}`, kind: kindMap().get(r.id) || null, recent: [] }),
      likes: r.likes, readers: r.readBy.length, likedBy: r.likedBy.map(nameOf).filter(Boolean), people: others.map(nameOf).filter(Boolean),
      // faces under the cover, as on the films and shows shelf (ebi 12-14)
      faces: others.slice(0, 3).map((id) => ({ id, name: nameOf(id), avatar: userById(id)?.avatar || null })).filter((p) => p.name),
      youLiked: r.likedBy.includes(user.id) };
  }).filter((m) => m.title);
  openSoon(reading.slice(0, 4).map((m) => m.resume.chapterId));
  return { reading: reading.slice(0, 16), following, popular, unreachable };
}
const slim = ({ chapters, ...c }) => c;

// Which weekday a series usually comes out (the Comics "Your week" calendar, ebi 12-15): from the upload dates of
// its newest chapters. Weekly only: at least 4 release days in the last 10 weeks, about a week apart, most of them on
// the same weekday. Sources that stamp every chapter with the day they were fetched give no rhythm (too few days).
// → { day: 0-6 (Sunday = 0, server time), sure: share of releases on it, last: ms } or null.
export function rhythmOf(chapters, now = Date.now()) {
  const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
  const days = new Map();
  for (const c of chapters || []) {
    const ms = Number(c.uploadDate) || 0;
    if (ms > now - 70 * DAY_MS && ms <= now + DAY_MS) days.set(dayKey(ms), Math.max(days.get(dayKey(ms)) || 0, ms));
  }
  const when = [...days.values()].sort((a, b) => a - b).slice(-8);
  if (when.length < 4) return null;
  const gaps = when.slice(1).map((t, i) => (t - when[i]) / DAY_MS).sort((a, b) => a - b);
  const mid = gaps[Math.floor(gaps.length / 2)];
  if (mid < 5 || mid > 9) return null;
  const count = [0, 0, 0, 0, 0, 0, 0];
  when.forEach((t) => { count[new Date(t).getDay()]++; });
  const day = count.indexOf(Math.max(...count));
  const sure = count[day] / when.length;
  if (sure < 0.6) return null;
  // gone quiet for a month: not weekly any more
  if (now - when[when.length - 1] > 30 * DAY_MS) return null;
  return { day, sure: Math.round(sure * 100) / 100, last: when[when.length - 1] };
}

export async function browse(sourceId, type, page) {
  const s = await sourceById(sourceId);
  if (!s) throw fail(404, 'No such source.');
  const t = type === 'latest' && s.latest ? 'LATEST' : 'POPULAR';
  const d = await listing(s.id, t, Math.max(1, Math.min(200, Number(page) || 1)));
  const items = d.items.map((m) => card(m, s));
  warm(items.map((m) => m.id), { chapters: t === 'LATEST' });
  return { source: s, type: t.toLowerCase(), items, hasNext: d.hasNext };
}

// Every source at once; each answers on its own (a slow or blocked one doesn't hold up the rest). One list, the
// same series once (matchKey: "Flower of Allure" on one site is "Flowers of Allure" on another); when two sources
// have it, the card is the copy with the most chapters, the others ride along as `alts` for the series sheet.
// Closest titles first. Types fill in on a second look a few seconds later.
// Does a title answer the search? (ebi 12-17: "zzqxv nothing here" brought 29 loose matches.) Each word that means
// something in the query has to be in the title, allowing a typo (one letter off, two for long words, swapped
// letters count as one), the last word may be half typed ("solo lev"), and initials count ("jjk" = Jujutsu Kaisen).
// One word in four may be missing (long searches with a word the title doesn't have). Queries with no Latin letters
// or digits (Korean, Japanese) can't be judged here: everything the sources found stays.
const QUIET = new Set(['the', 'a', 'an', 'of', 'and', 'or', 'to', 'in', 'on', 'at', 'for', 'with', 'by', 'is', 'no', 'wo', 'ni', 'ga', 'wa', 'de', 'ka', 'x', 's']);
const wordsOf = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
function typoDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
export const relevant = (query, titles) => relevance(query, titles) > 0;
// How well a title answers the search, 0 (not at all) to 1 (the same words): exact words count fully, half-typed and
// one-letter-off ones a little less, and a title with many words besides the query's a little less again.
export function relevance(query, titles) {
  const q = wordsOf(query);
  const meaningful = q.filter((w) => !QUIET.has(w));
  if (!/[a-z0-9]/.test(q.join('')) || !meaningful.length) return 0.5;
  const qKey = matchKey(query);
  let best = 0;
  for (const title of titles) {
    const tw = wordsOf(title);
    if (!tw.length) continue;
    const tKey = matchKey(title);
    if (qKey.length >= 4 && tKey === qKey) return 1;
    let score = 0;
    if (qKey.length >= 4 && tKey.includes(qKey)) score = 0.9;
    if (meaningful.length === 1 && /^[a-z]{2,6}$/.test(meaningful[0]) && tw.filter((w) => !QUIET.has(w)).map((w) => w[0]).join('') === meaningful[0]) score = Math.max(score, 0.8);
    const last = q.at(-1);
    let got = 0, hits = 0;
    for (const w of meaningful) {
      const lim = w.length >= 8 ? 2 : 1;
      const v = Math.max(0, ...tw.map((t) => (t === w ? 1
        : (w === last && w.length >= 2 && t.startsWith(w)) || (w.length >= 4 && t.startsWith(w)) ? 0.85
          : w.length >= 4 && typoDistance(w, t, lim) <= lim ? 0.8 : 0)));
      if (v) hits++;
      got += v;
    }
    if (hits >= Math.ceil(meaningful.length * 0.75)) {
      const extra = Math.max(0, tw.filter((t) => !QUIET.has(t)).length - meaningful.length);
      score = Math.max(score, (got / meaningful.length) * (1 - Math.min(0.3, extra * 0.04)));
    }
    best = Math.max(best, score);
  }
  return best;
}

export async function search(q, sourceId = null) {
  const query = String(q || '').trim().slice(0, 120);
  if (!query) return { query, items: [], down: [] };
  const all = await sources();
  const picked = sourceId ? all.filter((s) => s.id === String(sourceId)) : all;
  const results = await Promise.all(picked.map(async (s) => {
    try {
      const d = await Promise.race([listing(s.id, 'SEARCH', 1, query), new Promise((_, no) => setTimeout(() => no(fail(504, 'Too slow to answer.')), 15000))]);
      return { s, items: d.items.slice(0, 30).map((m) => card(m, s)) };
    } catch { return { s, items: [], down: true }; }
  }));
  const lists = results.map((r) => r.items);
  const groups = new Map();
  for (const m of lists.flat()) {
    const k = matchKey(m.title);
    if (!groups.has(k)) groups.set(k, []);
    if (!groups.get(k).some((x) => x.id === m.id)) groups.get(k).push(m);
  }
  const winners = new Set();
  const known = knownIds();
  const want = matchKey(query);
  const rank = (m) => { const k = matchKey(m.title); return k === want ? 0 : k.startsWith(want) ? 1 : k.includes(want) ? 2 : 3; };
  // Chapter lists are only fetched for the closest few titles that are on several sources (each is a request to a
  // rate-limited site); the rest go by what's known, else the source order.
  const shared = [...groups.values()].filter((g) => g.length > 1).sort((a, b) => rank(a[0]) - rank(b[0]));
  const look = new Set(shared.slice(0, 3));
  for (const g of groups.values()) if (g.length < 2) winners.add(g[0].id);
  await Promise.all(shared.map(async (g) => {
    const best = await bestCopy(g, known, look.has(g));
    winners.add(best.id);
    best.alts = g.filter((m) => m !== best).map((m) => ({ id: m.id, title: m.title, source: m.source, chapters: m.reach?.n ?? null }));
  }));
  const mixed = roundRobin(lists.map((l) => l.filter((m) => winners.has(m.id))), 120);
  // Weak matches go (a source's search matches any word, or a single letter); a series whose other names (in the
  // source's description) answer the search stays, so the original or English title still finds it.
  const titled = (m) => [m.title, ...(m.alts || []).map((a) => a.title)];
  const score = new Map(mixed.map((m) => [m.id, relevance(query, titled(m))]));
  const doubt = mixed.filter((m) => !score.get(m.id));
  if (doubt.length) {
    // found under another name: it answers the search, but its own title ranks it after the ones called that
    const names = await otherNames(doubt.map((m) => m.id)).catch(() => new Map());
    for (const m of doubt) score.set(m.id, relevance(query, names.get(m.id) || []) * 0.9);
  }
  const keep = mixed.filter((m) => score.get(m.id) > 0);
  const loose = mixed.filter((m) => !score.get(m.id)).slice(0, 30);
  const items = keep.map((m, i) => ({ m, i, r: rank(m), s: score.get(m.id) })).sort((a, b) => a.r - b.r || b.s - a.s || a.i - b.i).map((x) => x.m);
  warm(items.map((m) => m.id), { chapters: false });
  return { query, items, loose, down: results.filter((r) => r.down).map((r) => r.s.name) };
}

// The other names a source lists for some series (from descriptions Suwayomi already has; nothing is fetched).
async function otherNames(ids) {
  if (!ids.length) return new Map();
  const d = await gql('query($ids: [Int!]) { mangas(filter: { id: { in: $ids } }) { nodes { id description } } }', { ids });
  return new Map(d.mangas.nodes.map((m) => [m.id, altTitles(m.description)]));
}

// Which of a few copies of one series to show: the one that goes furthest (a site that only carries the first
// handful loses to the one that has it all). Copies within a few chapters of the furthest, with at least half as
// many chapters as the biggest, count as level; of those a copy someone here already reads or follows wins, else
// the source order (MANGA_SOURCES, best first). Chapter lists not seen in the last half hour are fetched, 5 s at most (the fetch carries on for next time).
async function bestCopy(group, known, fetch = true) {
  await Promise.all(group.map(async (m) => { m.reach = await chapterCount(m.id, fetch); m.chapters = m.reach?.n ?? null; }));
  const top = (m) => m.reach?.top ?? -1;
  const most = Math.max(...group.map(top));
  if (most < 0) return group.find((m) => known.has(m.id)) || group[0];
  const many = Math.max(...group.map((m) => m.reach?.n ?? 0));
  // Level: reaches about as far AND carries the run (MangaDex often has only the newest official chapter).
  const level = group.filter((m) => top(m) >= most - Math.max(3, most * 0.05) && (m.reach?.n ?? 0) >= many * 0.5);
  return level.find((m) => known.has(m.id)) || level[0];
}
async function chapterCount(id, fetch = true) {
  const hit = counts.get(id);
  if (hit && (!fetch || Date.now() - hit.at < CHAPTERS_TTL)) return hit;
  if (!fetch) return null;
  try {
    const list = await Promise.race([refreshSeries(id, { details: false, chapters: true }), new Promise((ok) => setTimeout(() => ok(null), 5000))]);
    if (list) return counts.get(id) || reach(list);
  } catch { /* the source didn't answer */ }
  return hit || null;
}

// The same series on the other sources Lilin has already seen it on (search, charts): for "Also on" in the sheet.
// Straight from Suwayomi's database, no source requests; chapter counts from what's stored.
async function otherCopies(m) {
  const word = bareTitle(m).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Za-z0-9]+/)
    .filter((w) => w.length >= 3 && !SMALL.has(w.toLowerCase())).sort((a, b) => b.length - a.length)[0]?.replace(/([^sS])[sS]$/, '$1'); // "Flowers" finds "Flower" too
  if (!word) return [];
  const srcs = await sources().catch(() => []);
  const d = await gql(`query($w: String!) { mangas(filter: { title: { includesInsensitive: $w } }, first: 200) { nodes { id title author artist sourceId
    chaptersLastFetchedAt chapters { nodes { id chapterNumber scanlator sourceOrder isDownloaded } } } } }`, { w: word });
  return d.mangas.nodes
    // Same name, different writer: a different series.
    .filter((x) => x.id !== m.id && sameTitle(x, m) && sameWriter(x, m) !== false && srcs.some((s) => s.id === String(x.sourceId)))
    .map((x) => {
      const n = counts.get(x.id)?.n ?? (Number(x.chaptersLastFetchedAt) || x.chapters.nodes.length ? cleanChapters(x.chapters.nodes, readIds(x.id)).length : null);
      return { id: x.id, title: x.title, source: srcs.find((s) => s.id === String(x.sourceId)).name, sourceId: String(x.sourceId), chapters: n };
    })
    .sort((a, b) => (b.chapters ?? -1) - (a.chapters ?? -1));
}

// Copies of a series on the sources that work, best first, for when its own source fails: every other source is
// searched once (remembered for six hours), and only a copy by the same writer counts.
const standIns = new Map(); // mangaId → { at, list }
const standInJobs = new Map();
const inTime = (p, ms) => Promise.race([p, new Promise((_, no) => { setTimeout(() => no(fail(504, 'Too slow to answer.')), ms).unref?.(); })]);
async function standInsFor(m) {
  const hit = standIns.get(m.id);
  if (hit && Date.now() - hit.at < (hit.list.length ? 6 * HOUR : 10 * MIN)) return hit.list;
  if (!standInJobs.has(m.id)) standInJobs.set(m.id, findStandIns(m).finally(() => standInJobs.delete(m.id)));
  return standInJobs.get(m.id);
}
async function findStandIns(m) {
  const srcs = (await sources()).filter((s) => s.id !== String(m.sourceId) && !isDown(s.id));
  // A copy Lilin already knows that has nearly all of it will do: no searches, and the chapter opens sooner.
  const own = (await nativeChapters(m.id)).length;
  let list = await checkedCopies(m, srcs);
  if (!list.length || list[0].n < own * 0.8) {
    const hits = await Promise.all(srcs.map((s) => inTime(listing(s.id, 'SEARCH', 1, bareTitle(m).slice(0, 80)), 12000).catch(() => null)));
    list = await checkedCopies(m, srcs, hits.flatMap((d, i) => (d?.items || []).slice(0, 3).map((x) => ({ id: x.id, source: srcs[i].name, sourceId: srcs[i].id }))));
  }
  standIns.set(m.id, { at: Date.now(), list });
  if (standIns.size > 500) standIns.delete(standIns.keys().next().value);
  return list;
}
// `hits`: a source's closest search results. One under another name counts when either copy lists the other's name
// among its own ("Magi: The Labyrinth of Magic" is just "Magi" elsewhere); a guess from half a title never does
// ("Tokyo Ghoul" and "Tokyo Ghoul:re" have the same writer).
async function checkedCopies(m, srcs, hits = []) {
  const named = (await otherCopies(m)).filter((c) => srcs.some((s) => s.id === c.sourceId)).slice(0, 6);
  const others = hits.filter((c) => c.id !== m.id && !named.some((x) => x.id === c.id));
  const key = matchKey(bareTitle(m));
  const mine = new Set(others.length ? ((await otherNames([m.id]).catch(() => new Map())).get(m.id) || []).map(matchKey).filter((k) => k.length > 1) : []);
  const checked = await Promise.all([...named, ...others].map(async (c) => {
    try {
      let row = await seriesRow(c.id);
      if (!row.initialized) { await refreshSeries(c.id, { details: true, chapters: false }); row = await seriesRow(c.id); }
      if (sameWriter(row, m) !== true) return null;
      if (!named.includes(c) && !mine.has(matchKey(bareTitle(row, m))) && !altTitles(row.description).some((t) => matchKey(t) === key)) return null;
      let list = await nativeChapters(c.id);
      if (!list.length) list = await refreshSeries(c.id, { details: false });
      return list.length ? { id: c.id, source: c.source, sourceId: c.sourceId, n: list.length, order: srcs.findIndex((s) => s.id === c.sourceId) } : null;
    } catch { return null; }
  }));
  return rankCopies(checked.filter(Boolean));
}
// A chart card that leads to a copy whose source is down: the best working copy instead, unless someone here reads
// or follows that one (their place is on it, and its chapters get a stand-in anyway). Nothing is saved.
export async function workingCopy(id) {
  if (![...downUntil.keys()].some(isDown)) return id;
  if (db().prepare('SELECT 1 FROM manga_read WHERE manga_id = ? UNION SELECT 1 FROM manga_follow WHERE manga_id = ?').get(id, id)) return id;
  const m = await seriesRow(id);
  if (!isDown(m.sourceId)) return id;
  const [best] = await inTime(standInsFor(m), 15000);
  return best && best.n >= (await nativeChapters(id)).length * 0.5 ? best.id : id;
}

// The same chapter from the best copy that really hands it over (its first picture loads too), or null.
async function standInFor(chapterId) {
  const d = await gql('query($id: Int!) { chapter(id: $id) { id name chapterNumber manga { id title author artist sourceId } } }', { id: chapterId });
  const c = d?.chapter;
  if (!c?.manga || !(c.chapterNumber >= 0)) return null;
  const own = await nativeChapters(c.manga.id);
  for (const copy of (await standInsFor(c.manga)).slice(0, 4)) {
    if (isDown(copy.sourceId)) continue;
    try {
      const find = (list) => twinOf(c, list, restartsPerVolume(own) || restartsPerVolume(list));
      const twin = find(await nativeChapters(copy.id)) || find(await refreshSeries(copy.id, { details: false }));
      if (!twin) continue;
      const urls = await sourcePages(twin.id);
      const first = await imageResponse(urls[0], 20000);
      await first.body.cancel().catch(() => {});
      return { id: twin.id, source: copy.source, urls };
    } catch (e) { noteDown(copy.sourceId, e); }
  }
  return null;
}

function knownIds() {
  const ids = new Set();
  try {
    for (const r of db().prepare('SELECT DISTINCT manga_id FROM manga_read UNION SELECT manga_id FROM manga_follow').all()) ids.add(r.manga_id);
    for (const r of db().prepare('SELECT manga_id FROM manga_link WHERE manga_id > 0').all()) ids.add(r.manga_id);
  } catch { /* no chart links yet */ }
  return ids;
}

// The year, a score and the description for the series page, from AniList (most sources don't give the first two,
// and their descriptions differ from source to source), kept in manga_facts. A chart card's own AniList entry when it
// was opened from one, else a title search that has to match exactly. No AniList description: MangaUpdates, then
// MangaDex (obscure manhua), same names, same exact match.
const factsJobs = new Map();
export async function anilistFacts(m, { others = true } = {}) {
  const FIELDS = 'title { english romaji } synonyms startDate { year } averageScore popularity description(asHtml: false)';
  let link = null;
  try { link = db().prepare("SELECT key FROM manga_link WHERE manga_id = ? AND key LIKE 'al:%'").get(m.id); } catch { /* no chart links yet */ }
  let hit = null;
  let names = [];
  let want = new Set();
  if (link) hit = (await anilistQuery(`query($id: Int) { Media(id: $id, type: MANGA) { ${FIELDS} } }`, { id: Number(link.key.slice(3)) }))?.Media;
  else {
    // The source's title first, then the other names the description lists (MangaDex: "Nanhao And Shangfeng" is
    // "Nan Hao Shang Feng" on AniList, ebi 12-14). Only names in Latin letters; at most three searches.
    names = [...new Set([m.title, ...altTitles(m.description)].map((t) => String(t).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim())
      .filter((t) => factKey(t).length >= 3))].slice(0, 3);
    want = new Set(names.map(factKey));
    for (const q of names) {
      const d = await anilistQuery(`query($q: String) { Page(perPage: 8) { media(search: $q, type: MANGA) { ${FIELDS} } } }`, { q: q.slice(0, 100) });
      // Short titles match more than one ("orange"): the best known of them.
      hit = (d?.Page?.media || []).filter((x) => [x.title?.english, x.title?.romaji, ...(x.synonyms || [])].some((t) => t && want.has(factKey(t))))
        .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0];
      if (hit) break;
    }
  }
  // Found on AniList by id: its own names are the ones to look for elsewhere.
  if (hit && !names.length) {
    names = [...new Set([hit.title?.english, hit.title?.romaji, ...(hit.synonyms || [])].filter((t) => t && factKey(t).length >= 3 && /^[\x20-\x7e’‘–—×]+$/.test(t)))].slice(0, 3);
    want = new Set(names.map(factKey));
  }
  let blurb = goodBlurb(cleanBlurb(hit?.description));
  let blurbSrc = blurb ? 'AniList' : null;
  if ((!hit || !blurb) && others && names.length) {
    // MangaDex knows the most names for obscure series: a miss on AniList searches again by those.
    const md = await mangaDex(names, factKey, want).catch(() => null);
    const more = (md?.titles || []).filter((t) => !want.has(factKey(t)) && factKey(t).length >= 3);
    if (md) for (const t of md.titles) want.add(factKey(t));
    if (!hit && more.length) {
      const again = await anilistFacts({ id: m.id, title: more[0], description: `Alternative titles:\n${more.slice(1, 3).map((t) => `- ${t}`).join('\n')}` }, { others: false }).catch(() => null);
      if (again?.year || again?.score || again?.blurb) return { ...again, blurb: again.blurb || null, blurbSrc: again.blurb ? 'AniList' : null, ...(again.blurb ? {} : await fallback()) };
    }
    return { year: hit?.startDate?.year || null, score: hit?.averageScore ? hit.averageScore / 10 : null, blurb, blurbSrc, ...(blurb ? {} : await fallback()) };
    async function fallback() {
      const mu = await mangaUpdatesBlurb([...names, ...more].slice(0, 4), factKey, want).catch(() => null);
      if (mu) return { blurb: mu, blurbSrc: 'MangaUpdates' };
      if (md?.blurb) return { blurb: md.blurb, blurbSrc: 'MangaDex' };
      const kitsu = await kitsuBlurb([...names, ...more].slice(0, 4), factKey, want).catch(() => null);
      return kitsu ? { blurb: kitsu, blurbSrc: 'Kitsu' } : {};
    }
  }
  return { year: hit?.startDate?.year || null, score: hit?.averageScore ? hit.averageScore / 10 : null, blurb, blurbSrc };
}
// "Alternative titles:" and the list under it (MangaDex descriptions), markdown or plain.
export function altTitles(desc) {
  const m = String(desc || '').match(/(?:alternative|alternate|associated|other|alt)[ \t]+(?:titles?|names?)(?:\(s\))?[ \t]*:?[ \t*_]*\n((?:[ \t]*[-*•].*(?:\n|$))+)/i);
  return m ? m[1].split('\n').map((l) => l.replace(/^[ \t]*[-*•][ \t]*/, '').replace(/\*\*|__/g, '').trim()).filter(Boolean) : [];
}
// titleKey, with "and"/"&" left out: "Nan Hao & Shang Feng" and "Nan Hao and Shang Feng" are one title.
const factKey = (t) => titleKey(String(t || '').replace(/\s*(?:&|\band\b)\s*/gi, ' '));
async function seriesFacts(m) {
  let row = null;
  try { row = db().prepare('SELECT year, score, blurb, blurb_src AS blurbSrc, at FROM manga_facts WHERE manga_id = ?').get(m.id); } catch { /* not there yet */ }
  const fresh = row && Date.now() - row.at < (row.year || row.score || row.blurb ? 90 : 7) * DAY_MS;
  if (!fresh && !factsJobs.has(m.id)) {
    factsJobs.set(m.id, anilistFacts(m).then((f) => {
      db().prepare('INSERT OR REPLACE INTO manga_facts (manga_id, year, score, blurb, blurb_src, at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(m.id, f.year, f.score, f.blurb || null, f.blurbSrc || null, Date.now());
      return f;
    }).catch(() => null).finally(() => factsJobs.delete(m.id)));
  }
  // The first open waits a moment for the answer; a slow AniList doesn't hold the page up.
  const got = fresh ? row : await Promise.race([factsJobs.get(m.id), new Promise((ok) => setTimeout(() => ok(null), 3500))]);
  const f = got || row;
  // Still looking (AniList's queue, then MangaUpdates/MangaDex): the page asks again shortly for the description.
  const pending = !got && factsJobs.has(m.id);
  return { year: f?.year || null, score: f?.score || null, blurb: f?.blurb || null, blurbSrc: f?.blurbSrc || null, pending };
}

// A series page: details, every chapter (newest first for the list), the person's place and Follow.
export async function series(user, id) {
  readAt = Date.now();
  let refresh = null;
  let m = await seriesRow(id);
  const now = Date.now() / 1000;
  const detailsStale = !m.initialized || now - Number(m.lastFetchedAt || 0) > DETAILS_TTL / 1000;
  const chaptersStale = now - Number(m.chaptersLastFetchedAt || 0) > CHAPTERS_TTL / 1000;
  let chapters = await chaptersOf(id);
  if (!m.initialized || !chapters.length) {
    chapters = await refreshSeries(id, { details: true, chapters: true });
    m = await seriesRow(id);
  } else if (detailsStale || chaptersStale) {
    refresh = () => refreshSeries(id, { details: detailsStale, chapters: true }).catch((e) => { noteDown(m.sourceId, e); if (isDown(m.sourceId)) borrow(id); });
  }
  // The source is down: new chapters come from another copy. A short wait; `checking` has the page ask again.
  if (isDown(m.sourceId)) {
    const job = borrow(id);
    if (job) { await Promise.race([job, new Promise((ok) => setTimeout(ok, 2500))]); chapters = await chaptersOf(id); }
  }
  const reads = readsOf(user.id, id);
  const perVolume = restartsPerVolume(chapters);
  const src = m.source ? sourceName(m.source.displayName) : '';
  const resume = resumeOf(chapters, reads);
  // The chapter behind the Read button first, then what may be new in the series: the other way round its page list
  // came after two or three slower requests to the same source.
  const next = openNext(resume?.chapterId || chapters[0]?.id);
  if (refresh) Promise.race([next, new Promise((ok) => setTimeout(ok, 5000).unref?.())]).then(refresh);
  counts.set(id, { at: Date.now(), ...reach(chapters) });
  const [alts, facts] = await Promise.all([otherCopies(m).catch(() => []), seriesFacts(m).catch(() => ({}))]);
  return {
    series: {
      id: m.id, title: m.title, cover: `/api/manga/cover/${m.id}`, description: m.description || '',
      genres: niceGenres(m.genre),
      kind: kindOf(m.genre, src), status: m.status && m.status !== 'UNKNOWN' ? m.status.toLowerCase() : null,
      author: m.author || null, artist: m.artist && m.artist !== m.author ? m.artist : null, source: src, url: m.realUrl || null,
      year: facts.year || null, score: facts.score || null,
      // The same kind of description whatever the source (description stays the source's own, for its rating/year)
      blurb: facts.blurb || null, blurbSrc: facts.blurbSrc || null, factsPending: Boolean(facts.pending),
    },
    // numbering that starts again each volume: each chapter says its volume, so the tiles read "2·1", not "1" twice
    chapters: chapters.map((c) => ({ ...chapterOut(c), ...(perVolume ? { vol: volOf(c.name) } : {}), scanlator: c.scanlator || null, downloaded: c.isDownloaded, read: reads[c.id] || null })).reverse(),
    following: follows(user.id, id),
    followers: followers(id).length,
    resume: resume && { ...resume, name: chapters.find((c) => c.id === resume.chapterId)?.name || '' },
    first: chapters[0] ? { chapterId: chapters[0].id, name: chapters[0].name } : null,
    alts,
    checking: borrowJobs.has(id),
  };
}

// A chapter to read: its page images (through Lilin), the chapters either side and where the person was.
// Someone opened a chapter or a series in the last two minutes: background lookups wait (src/manga-discover.js).
let readAt = 0;
export const readerBusy = () => Date.now() - readAt < 2 * MIN;
let opening = 0; // chapters being opened right now: nothing in the background starts meanwhile
export async function chapter(user, id) {
  opening++;
  try { return await openChapter(user, id); } finally { opening--; }
}
async function openChapter(user, id) {
  readAt = Date.now();
  id = settledId(id);
  const c = await chapterRow(id);
  if (!c) throw fail(404, 'That chapter isn’t here any more.');
  const [urls, list] = await Promise.all([pageUrls(id), chaptersOf(c.mangaId)]);
  const from = pagesOf.get(id)?.from || null;
  const i = list.findIndex((x) => x.id === id);
  const side = (x) => (x ? { id: x.id, name: x.name } : null);
  const src = sourceName(c.manga.source?.displayName);
  chapterInfo.set(id, { mangaId: c.mangaId, name: c.name, title: c.manga.title });
  if (chapterInfo.size > 2000) chapterInfo.delete(chapterInfo.keys().next().value);
  downloadAhead(c.mangaId, user.id, list).catch(() => {});
  const read = readsOf(user.id, c.mangaId)[id] || null;
  const start = read && (!read.done || read.page < urls.length - 1) ? Math.min(read.page, urls.length - 1) : 0;
  getReady(from?.id || id, start);
  return {
    chapter: { id, name: c.name, number: c.chapterNumber >= 0 ? c.chapterNumber : null, index: i + 1, of: list.length },
    series: { id: c.mangaId, title: c.manga.title, kind: kindOf(c.manga.genre, src), source: src },
    // From another copy: that copy's own page addresses, so a browser never mixes two copies' pages in its cache.
    pages: urls.map((_, n) => `/api/manga/page/${from?.id || id}/${n}`),
    sizes: sizesOf(from?.id || id), // [width, height] per page, for the pages someone has opened before
    standIn: from && (!c.borrowed || isDown(c.manga.sourceId)) ? from.source : null,
    prev: side(list[i - 1]), next: side(list[i + 1]),
    read,
  };
}

// The page lists of chapters someone is about to open (the top of Continue reading, a series' Read button), fetched
// ahead: a source can take seconds to hand one over, and that was the whole wait after a tap. One at a time.
const soon = new Set();
let soonBusy = false;
const wantsLookup = (id) => Boolean(id) && !(Date.now() - pagesOf.get(id)?.at < PAGES_TTL) && !(Date.now() - soonTried.get(id) < HOUR);
function noteTried(id) {
  soonTried.set(id, Date.now());
  if (soonTried.size > 1000) soonTried.delete(soonTried.keys().next().value);
}
function openSoon(ids) {
  if ([...downUntil.keys()].some(isDown)) return; // a source is out: finding stand-ins is for chapters really opened
  for (const id of ids) if (wantsLookup(id)) soon.add(id);
  if (soonBusy || !soon.size) return;
  soonBusy = true;
  (async () => {
    for (const id of soon) {
      soon.delete(id);
      while (opening) await new Promise((ok) => setTimeout(ok, 150)); // someone is opening a chapter: theirs goes first
      if (!wantsLookup(id)) continue;
      noteTried(id);
      await pageUrls(id).catch(() => {});
    }
  })().finally(() => { soonBusy = false; });
}
// The chapter behind an open series' Read button: at once, not after the ones above.
async function openNext(id) {
  if ([...downUntil.keys()].some(isDown) || !wantsLookup(id)) return;
  noteTried(id);
  await pageUrls(id).catch(() => {});
}
const soonTried = new Map(); // chapter → when (a source that says no isn't asked again on every visit)
const pageLoads = new Map();
async function pageUrls(chapterId) {
  const hit = pagesOf.get(chapterId);
  if (hit && Date.now() - hit.at < PAGES_TTL) return hit.urls;
  if (!pageLoads.has(chapterId)) {
    const pending = loadPageUrls(chapterId).finally(() => pageLoads.delete(chapterId));
    pageLoads.set(chapterId, pending);
  }
  return pageLoads.get(chapterId);
}
async function sourcePages(chapterId) {
  const d = await gql('mutation($id: Int!) { fetchChapterPages(input: { chapterId: $id }) { pages } }', { id: chapterId }, { timeout: 45000 });
  const urls = d.fetchChapterPages?.pages || [];
  if (!urls.length) throw fail(502, 'The source didn’t give any pages for this chapter.');
  return urls;
}
// The chapter's own source, else the same chapter from another copy (`from`: that copy's chapter id and source). The
// chapter keeps its own id either way, so places, history and saved chapters don't notice.
async function loadPageUrls(chapterId) {
  const keep = (urls, from = null) => {
    pagesOf.set(chapterId, { at: Date.now(), urls, from });
    keepLists();
    if (pagesOf.size > 500) pagesOf.delete(pagesOf.keys().next().value);
    return urls;
  };
  const other = async () => {
    const s = await standInFor(chapterId).catch(() => null);
    if (s) pagesOf.set(s.id, { at: Date.now(), urls: s.urls, from: null });
    return s && keep(s.urls, { id: s.id, source: s.source });
  };
  const b = borrowedRow(chapterId);
  if (b) {
    if (b.native_id) return keep(await pageUrls(b.native_id), pagesOf.get(b.native_id)?.from);
    const urls = await pageUrls(b.chapter_id);
    return keep(urls, pagesOf.get(b.chapter_id)?.from || { id: b.chapter_id, source: b.source });
  }
  const whose = async () => (await gql('query($id: Int!) { chapter(id: $id) { isDownloaded mangaId manga { sourceId } } }', { id: chapterId }).catch(() => null))?.chapter;
  const nowhere = () => fail(502, 'This source isn’t working right now, and none of the others has this chapter.');
  let tried = false;
  if ([...downUntil.keys()].some(isDown)) {
    const c = await whose();
    if (c && !c.isDownloaded && isDown(c.manga?.sourceId)) {
      tried = true;
      const urls = await other();
      if (urls) return urls;
    }
  }
  try { return keep(await sourcePages(chapterId)); }
  catch (e) {
    if (e.serverDown) throw e;
    if (tried) throw nowhere();
    if (e.providerReason) noteDown((await whose())?.manga?.sourceId, e);
    const urls = await other();
    if (urls) return urls;
    throw e.providerReason === 'incompatible' ? nowhere() : e;
  }
}

// Page images and covers, passed through from Suwayomi (which caches them, or reads them from its downloads).
async function imageResponse(path, timeout = 60000) {
  let r;
  try { r = await fetch(`${baseUrl()}${path}`, { headers: headers(), signal: AbortSignal.timeout(timeout) }); }
  catch { throw fail(502, 'The manga server isn’t answering.'); }
  const type = r.headers.get('content-type') || 'image/jpeg';
  if (!r.ok || !r.body || !/^image\//i.test(type)) {
    await r.body?.cancel().catch(() => {});
    throw fail(r.status === 404 || r.status === 410 ? 404 : 502, 'Couldn’t load that image.');
  }
  return r;
}
// A drawing (SVG) from a source can carry scripts: harmless in the app's <img>, but opened on its own address it would run
// as a page of Lilin's. This lets it draw and nothing else.
const IMAGE_ONLY = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'; sandbox";
export const imageGuard = (type) => (/^image\/(?:jpeg|png|webp|gif|avif)\b/i.test(type || '') ? {} : { 'Content-Security-Policy': IMAGE_ONLY });
function pipeImage(res, r, cache) {
  if (res.destroyed) return r.body.cancel().catch(() => {});
  const h = { 'Content-Type': r.headers.get('content-type') || 'image/jpeg', 'Cache-Control': cache, ...PICTURE_HEADERS };
  const len = r.headers.get('content-length');
  if (len) h['Content-Length'] = len;
  res.writeHead(200, { ...h, ...imageGuard(h['Content-Type']) });
  const stream = Readable.fromWeb(r.body);
  res.once('close', () => stream.destroy());
  stream.on('error', () => res.destroy()).pipe(res);
}

// A source can replace its page paths before their six-hour cache expires. Refresh a
// stale list once, before sending headers. Concurrent readers reuse the replacement.
async function chapterImage(chapterId, n, timeout) {
  if (!Number.isSafeInteger(n) || n < 0) throw fail(404, 'No such page.');
  const cached = pagesOf.get(chapterId)?.urls;
  const urls = await pageUrls(chapterId);
  if (n < urls.length) {
    try { return await imageResponse(urls[n], timeout); }
    catch (e) { if (e.status !== 404 || urls !== cached) throw e; }
  } else if (urls !== cached) throw fail(404, 'No such page.');
  if (pagesOf.get(chapterId)?.urls === urls) pagesOf.delete(chapterId);
  const fresh = await pageUrls(chapterId);
  if (n >= fresh.length) throw fail(404, 'No such page.');
  return imageResponse(fresh[n], timeout);
}
export async function page(res, chapterId, n, { webp = false } = {}) {
  const cache = 'private, max-age=2592000, immutable';
  if (!webp || !Number.isSafeInteger(n) || n < 0) return pipeImage(res, await chapterImage(chapterId, n), cache);
  const got = await lightPage(chapterId, n, () => chapterImage(chapterId, n), (size) => rememberSize(chapterId, n, size));
  if (res.destroyed) return null;
  const h = { 'Content-Type': got.type, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' };
  if (!got.file) { res.writeHead(200, { ...h, 'Content-Length': got.buf.length }); return res.end(got.buf); }
  const buf = await fs.promises.readFile(got.file);
  res.writeHead(200, { ...h, 'Content-Length': buf.length });
  return res.end(buf);
}
// The pages a reader sees first are fetched (and made lighter) as the chapter opens, before the browser asks for them.
function getReady(chapterId, start) {
  for (const n of [start, start + 1, start + 2]) {
    if (n < (pagesOf.get(chapterId)?.urls.length || 0)) lightPage(chapterId, n, () => chapterImage(chapterId, n), (size) => rememberSize(chapterId, n, size)).catch(() => {});
  }
}
// Each page's width and height, noted as it passes: the reader keeps the right room for pages still on their way, so
// coming back to a chapter doesn't push the page around as the ones above it land.
const pageSizes = new Map(), sizeSaves = new Map();
function sizesOf(chapterId) {
  let s = pageSizes.get(chapterId);
  if (!s) {
    try { s = JSON.parse(db().prepare('SELECT sizes FROM manga_page_size WHERE chapter_id = ?').get(chapterId)?.sizes || '[]'); } catch { s = []; }
    pageSizes.set(chapterId, s);
    if (pageSizes.size > 500) pageSizes.delete(pageSizes.keys().next().value);
  }
  return s;
}
function rememberSize(chapterId, n, size) {
  const s = sizesOf(chapterId);
  if (n > 5000 || (s[n]?.[0] === size[0] && s[n]?.[1] === size[1])) return;
  s[n] = size;
  if (sizeSaves.has(chapterId)) return;
  sizeSaves.set(chapterId, setTimeout(() => {
    sizeSaves.delete(chapterId);
    try { db().prepare('INSERT INTO manga_page_size (chapter_id, sizes) VALUES (?, ?) ON CONFLICT (chapter_id) DO UPDATE SET sizes = excluded.sizes').run(chapterId, JSON.stringify(s)); } catch { /* next time */ }
  }, 2000).unref());
}

// For the EPUB download (manga-epub.js): a run of chapters of one series, oldest first, and their page images.
export async function chapterRun(fromId, toId) {
  readAt = Date.now();
  fromId = settledId(fromId); toId = settledId(toId);
  const c0 = await chapterRow(fromId);
  if (!c0) throw fail(404, 'That chapter isn’t here any more.');
  const m = await seriesRow(c0.mangaId);
  const list = await chaptersOf(m.id);
  let i = list.findIndex((c) => c.id === fromId), j = list.findIndex((c) => c.id === toId);
  if (i < 0) throw fail(404, 'That chapter isn’t here any more.');
  if (j < 0) j = i;
  if (j < i) [i, j] = [j, i];
  const src = sourceName(m.source?.displayName);
  return {
    series: { id: m.id, title: m.title, author: m.author || m.artist || '', kind: kindFor(m, src), source: src },
    chapters: list.slice(i, j + 1).map((c) => ({ id: c.id, name: c.name })),
  };
}
export const pageCount = async (chapterId) => (await pageUrls(chapterId)).length;
export async function pageBytes(chapterId, n) {
  readAt = Date.now();
  const r = await chapterImage(chapterId, n, 90000);
  return Buffer.from(await r.arrayBuffer());
}

// Covers: sources hand out anything up to multi-megabyte PNGs, and the Read tab shows dozens at once, so each is
// shrunk once to a 360 px wide JPEG and kept in CACHE_DIR/manga-covers for a week.
let coverDir = null;
const COVER_DAYS = 7;
const coverJobs = new Map();
export const cacheDirOf = () => coverDir && path.dirname(coverDir);
export function initManga({ cacheDir } = {}) { if (cacheDir) { coverDir = path.join(cacheDir, 'manga-covers'); loadKept(); } initPages(cacheDir); }
// { webp }: as WebP: at least as close to the original as the JPEG, and lighter.
export function shrink(buf, width = 360, { webp = false } = {}) {
  return new Promise((resolve) => {
    const ff = spawn(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-vf', `scale='min(${width},iw)':-2:flags=lanczos`,
      ...(webp ? ['-c:v', 'libwebp', '-quality', '88', '-compression_level', '4', '-f', 'webp'] : ['-q:v', '4', '-f', 'mjpeg']), 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const out = [];
    const timer = setTimeout(() => ff.kill('SIGKILL'), 15000);
    ff.stdout.on('data', (d) => out.push(d));
    ff.on('error', () => { clearTimeout(timer); resolve(null); });
    ff.on('close', (code) => { clearTimeout(timer); const b = Buffer.concat(out); resolve(code === 0 && b.length ? b : null); });
    ff.stdin.on('error', () => {});
    ff.stdin.end(buf);
  });
}
// The small copy of a picture: the WebP for a browser that shows it, made in the background while the JPEG that's
// already here answers (nobody waits for a conversion of something they could see before).
export const isFresh = (file, days = COVER_DAYS) => { try { return Date.now() - fs.statSync(file).mtimeMs < days * DAY_MS; } catch { return false; } };
export const imageType = (file) => (file.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
let remaking = Promise.resolve(); const remakes = new Set();
export function remakeLater(work, key) { // one at a time
  if (remakes.has(key)) return;
  remakes.add(key);
  remaking = remaking.then(work).catch(() => {}).finally(() => remakes.delete(key));
}
async function coverFile(mangaId, webp, remake = false) {
  const jpg = path.join(coverDir, `${mangaId}.jpg`), file = webp ? path.join(coverDir, `${mangaId}.webp`) : jpg;
  if (isFresh(file)) return { file };
  if (webp && !remake && isFresh(jpg)) { remakeLater(() => coverOnce(mangaId, true, true), jpg); return { file: jpg }; }
  let r;
  try { r = await fetch(`${baseUrl()}/api/v1/manga/${mangaId}/thumbnail`, { headers: headers(), signal: AbortSignal.timeout(30000) }); }
  catch { throw fail(502, 'The manga server isn’t answering.'); }
  const type = r.headers.get('content-type') || '';
  if (!r.ok || !/^image\//.test(type)) throw fail(r.status === 404 ? 404 : 502, 'Couldn’t load that image.');
  const buf = Buffer.from(await r.arrayBuffer());
  const small = await shrink(buf, 360, { webp });
  if (!small) return { buf, type }; // no ffmpeg, or a format it can't read: the original
  try { fs.mkdirSync(coverDir, { recursive: true }); fs.writeFileSync(`${file}.tmp`, small); fs.renameSync(`${file}.tmp`, file); return { file }; }
  catch { return { buf: small, type: imageType(file) }; }
}
function coverOnce(mangaId, webp, remake = false) {
  const key = `${mangaId}|${webp}|${remake}`;
  let job = coverJobs.get(key);
  if (!job) { job = coverFile(mangaId, webp, remake).finally(() => coverJobs.delete(key)); coverJobs.set(key, job); }
  return job;
}
export async function cover(res, mangaId, { webp = false } = {}) {
  if (!coverDir) return pipeImage(res, await imageResponse(`/api/v1/manga/${mangaId}/thumbnail`), 'private, max-age=86400');
  const got = await coverOnce(mangaId, webp);
  const h = { 'Cache-Control': 'private, max-age=86400', ...PICTURE_HEADERS };
  if (got.file) {
    const size = fs.statSync(got.file).size;
    res.writeHead(200, { ...h, 'Content-Type': imageType(got.file), 'Content-Length': size });
    return pipeFile(res, got.file);
  }
  res.writeHead(200, { ...h, ...imageGuard(got.type), 'Content-Type': got.type, 'Content-Length': got.buf.length });
  res.end(got.buf);
}

// The reader's place: the page someone is on in a chapter (done at the last page). Returns what to log, if anything.
// readAt: read without a connection and sent afterwards (public/comics-offline.js): when it was read. A place saved since
// then, on another device, stays (a chapter finished meanwhile still counts), and nobody is "reading now".
export async function progress(user, { chapterId, page: at, pages, pos, at: readAt = null }) {
  const asked = Number(chapterId);
  if (!Number.isInteger(asked) || asked <= 0) throw fail(400, 'Which chapter?');
  const id = settledId(asked);
  let info = chapterInfo.get(id);
  if (!info) {
    const c = await chapterRow(id);
    if (!c) throw fail(404, 'That chapter isn’t here any more.');
    info = { mangaId: c.mangaId, name: c.name, title: c.manga.title };
    chapterInfo.set(id, info);
  }
  const total = Math.max(0, Math.min(5000, Number(pages) || 0));
  const p = Math.max(0, Math.min(total ? total - 1 : 5000, Number(at) || 0));
  const done = total > 0 && p >= total - 1;
  const within = Math.max(0, Math.min(1, Number(pos) || 0));
  const now = Date.now(), when = Number(readAt) > 0 ? Math.min(now, Math.max(now - 90 * DAY_MS, Math.round(Number(readAt)))) : now;
  const before = db().prepare('SELECT done, at FROM manga_read WHERE user_id = ? AND chapter_id = ?').get(user.id, id);
  if (before && before.at > when) {
    if (done && !before.done) db().prepare('UPDATE manga_read SET done = 1 WHERE user_id = ? AND chapter_id = ?').run(user.id, id);
    return { ok: true, done, mangaId: info.mangaId, stale: true, log: null, now: null };
  }
  // Activity gets one line per sitting with a series (the first save after 6 quiet hours), not one per chapter. Any
  // chapter counts, even one opened before (ebi 2026-12-15: picking Punpun back up on a chapter she'd opened logged nothing).
  const sitting = !db().prepare('SELECT 1 FROM manga_read WHERE user_id = ? AND manga_id = ? AND at > ?').get(user.id, info.mangaId, Date.now() - 6 * HOUR);
  db().prepare(`INSERT INTO manga_read (user_id, manga_id, chapter_id, page, pages, done, pos, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id, chapter_id) DO UPDATE SET page = excluded.page, pages = excluded.pages, done = MAX(done, excluded.done), pos = excluded.pos, at = excluded.at`)
    .run(user.id, info.mangaId, id, p, total, done ? 1 : 0, within, when);
  if (done && !before?.done) downloadAhead(info.mangaId, user.id).catch(() => {});
  return { ok: true, done, mangaId: info.mangaId, log: sitting ? `${info.title} · ${info.name}` : null, now: now - when > 5 * MIN ? null : { title: info.title, part: info.name, page: p + 1, pages: total || null } };
}

// Marks chapters read or unread by hand (a series read elsewhere, "everything up to here").
export async function mark(user, { mangaId, chapterIds, done }) {
  const m = Number(mangaId);
  const ids = (Array.isArray(chapterIds) ? chapterIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 5000).map(settledId);
  if (!Number.isInteger(m) || !ids.length) throw fail(400, 'Which chapters?');
  const known = new Set((await chaptersOf(m)).map((c) => c.id));
  const now = Date.now();
  const put = db().prepare(`INSERT INTO manga_read (user_id, manga_id, chapter_id, page, pages, done, at) VALUES (?, ?, ?, 0, 0, 1, ?)
    ON CONFLICT (user_id, chapter_id) DO UPDATE SET done = 1`);
  const del = db().prepare('DELETE FROM manga_read WHERE user_id = ? AND chapter_id = ?');
  // Marked by hand: stamped a little in the past, so the newest chapter marked is the place (and real reading wins).
  ids.forEach((id, k) => { if (!known.has(id)) return; if (done) put.run(user.id, m, id, now - (ids.length - k)); else del.run(user.id, id); });
  return { ok: true };
}

export async function follow(user, { mangaId, on }) {
  const id = Number(mangaId);
  if (!Number.isInteger(id) || id <= 0) throw fail(400, 'Which series?');
  if (on) db().prepare('INSERT OR IGNORE INTO manga_follow (user_id, manga_id, at) VALUES (?, ?, ?)').run(user.id, id, Date.now());
  else db().prepare('DELETE FROM manga_follow WHERE user_id = ? AND manga_id = ?').run(user.id, id);
  await syncLibrary(id);
  if (on) downloadAhead(id, user.id).catch(() => {});
  return { following: Boolean(on), followers: followers(id).length };
}

// Remove from Continue reading (Oliver 12-16): off the row on every device; history, place and stats stay. Reading
// any chapter of it later is newer than the hide, so it comes back by itself. on: false puts it back (Undo).
export function hideFromShelf(user, { mangaId, on = true }) {
  const id = Number(mangaId);
  if (!Number.isInteger(id) || id <= 0) throw fail(400, 'Which series?');
  if (on) db().prepare(`INSERT INTO manga_shelf_hide (user_id, manga_id, at) VALUES (?, ?, ?)
    ON CONFLICT(user_id, manga_id) DO UPDATE SET at = excluded.at`).run(user.id, id, Date.now());
  else db().prepare('DELETE FROM manga_shelf_hide WHERE user_id = ? AND manga_id = ?').run(user.id, id);
  return { ok: true, hidden: Boolean(on) };
}

// ---------- thumbs up/down ----------
// The same thumbs as films and shows (public/social.js rateRow, key "manga:<id>"), in their own table so the TMDB side
// (Popular, profile Liked, Live TV picks) never sees a series id. Thumbs down stay private and keep the series off
// that person's Comics front page; other people only ever see who liked it.
export const MANGA_KEY = /^manga:(\d{1,9})$/;
const mangaIdOf = (key) => { const m = MANGA_KEY.exec(String(key || '')); if (!m) throw fail(400, 'Which series?'); return Number(m[1]); };
export function rate(userId, key, value, title = '') {
  const id = mangaIdOf(key);
  value = Number(value);
  if (![1, -1, 0].includes(value)) throw fail(400, 'Rate with thumbs up or down.');
  if (!value) { db().prepare('DELETE FROM manga_rating WHERE user_id = ? AND manga_id = ?').run(userId, id); return; }
  const name = String(title ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) || null;
  db().prepare(`INSERT INTO manga_rating (user_id, manga_id, value, title, at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, manga_id) DO UPDATE SET value = excluded.value, title = COALESCE(excluded.title, title), at = excluded.at`)
    .run(userId, id, value, name, Date.now());
}
// Who else reads a series (the Comics series sheet): each person's latest chapter, most recent first. Restricted
// people neither show up nor see anyone (friends: Restrict), as with likes.
export function readersOf(userId, mangaId, nameOf, avatarOf = () => null, sight = {}) {
  if (sight.blind) return [];
  return db().prepare('SELECT user_id, chapter_id, done, MAX(at) AS at FROM manga_read WHERE manga_id = ? AND user_id != ? GROUP BY user_id ORDER BY at DESC LIMIT 24')
    .all(mangaId, userId)
    .filter((r) => !sight.hide?.has(r.user_id))
    .map((r) => ({ id: r.user_id, name: nameOf(r.user_id), avatar: avatarOf(r.user_id), chapterId: r.chapter_id, done: Boolean(r.done), at: r.at }))
    .filter((r) => r.name)
    .slice(0, 12);
}
// Same shape as social.ratingFor: { key, mine, likedBy (names), people ({ id, name, avatar }), likes }.
export function ratingFor(userId, key, nameOf, avatarOf = () => null, sight = {}) {
  const id = mangaIdOf(key);
  const rows = db().prepare('SELECT user_id, value FROM manga_rating WHERE manga_id = ? ORDER BY at DESC').all(id);
  const mine = rows.find((r) => r.user_id === userId)?.value || 0;
  const others = sight.blind ? [] : rows.filter((r) => r.value === 1 && r.user_id !== userId && !sight.hide?.has(r.user_id));
  const likedBy = others.map((r) => nameOf(r.user_id));
  const people = others.slice(0, 40).map((r, i) => ({ id: r.user_id, name: likedBy[i], avatar: avatarOf(r.user_id) }));
  return { key: `manga:${id}`, mine, likedBy, people, likes: rows.filter((r) => r.value === 1).length };
}
// Series one person liked, newest first: the Comics half of their profile's Liked section.
export function likedSeries(userId, limit = 24) {
  const kinds = kindMap();
  return db().prepare('SELECT manga_id, title FROM manga_rating WHERE user_id = ? AND value = 1 ORDER BY at DESC LIMIT ?').all(userId, limit)
    .map((r) => ({ id: r.manga_id, title: r.title || '', cover: `/api/manga/cover/${r.manga_id}`, kind: kinds.get(r.manga_id) || null }));
}
// Popular on Lilin (the Comics front page), the same idea as the films and shows shelf (social.popular): series
// people liked or read lately. A like counts most (everyone's likes share LIKE_BUDGET votes, so one busy person can't
// fill the row), each reader (a chapter finished in the last 60 days) counts too, and chapters read add a little. At
// most SOLO_PER_PERSON series only one person backs make it in per person. The viewer's thumbs down stay off, and
// restricted people neither count nor see anyone (friends: Restrict).
const LIKE_BUDGET = 5, SOLO_PER_PERSON = 6, POPULAR_DAYS = 60;
export function popularRows(user, now = Date.now()) {
  if (isRestricted(user)) return [];
  const hide = restrictedIds();
  const gone = dislikedIds(user.id);
  const since = now - POPULAR_DAYS * DAY_MS;
  const t = new Map();
  const get = (id) => t.get(id) || t.set(id, { id, title: '', at: 0, likes: 0, dislikes: 0, likeVotes: 0, chapters: 0, likedBy: [], readBy: [] }).get(id);
  const ratings = db().prepare('SELECT manga_id, user_id, value, title, at FROM manga_rating WHERE at >= ? ORDER BY at DESC').all(since).filter((r) => !hide.has(r.user_id));
  const likesBy = new Map();
  for (const r of ratings) if (r.value === 1) likesBy.set(r.user_id, (likesBy.get(r.user_id) || 0) + 1);
  for (const r of ratings) {
    const o = get(r.manga_id);
    if (r.title && !o.title) o.title = r.title;
    o.at = Math.max(o.at, r.at);
    if (r.value === 1) { o.likes++; o.likedBy.push(r.user_id); o.likeVotes += Math.min(1, LIKE_BUDGET / likesBy.get(r.user_id)); } else o.dislikes++;
  }
  for (const r of db().prepare('SELECT manga_id, user_id, COUNT(*) AS n, MAX(at) AS at FROM manga_read WHERE done = 1 AND at >= ? GROUP BY manga_id, user_id').all(since)) {
    if (hide.has(r.user_id)) continue;
    const o = get(r.manga_id);
    o.readBy.push(r.user_id); o.chapters += r.n; o.at = Math.max(o.at, r.at);
  }
  const solo = new Map();
  return [...t.values()]
    .filter((o) => !gone.has(o.id))
    .map((o) => ({ ...o, score: o.likeVotes * 3 - o.dislikes * 2 + o.readBy.length * 2 + Math.min(o.chapters, 30) * 0.1 }))
    .filter((o) => o.score > 0 && (o.likes > 0 || o.readBy.length > 0))
    .sort((a, b) => b.score - a.score || b.at - a.at)
    .filter((o) => {
      const backers = new Set([...o.likedBy, ...o.readBy]);
      if (backers.size !== 1) return true;
      const [who] = backers;
      solo.set(who, (solo.get(who) || 0) + 1);
      return solo.get(who) <= SOLO_PER_PERSON;
    })
    // room for 24 per type: the page filters this by the Manga/Manhwa/Manhua tab (ebi 12-15)
    .slice(0, 72);
}
const dislikedIds = (userId) => new Set(db().prepare('SELECT manga_id FROM manga_rating WHERE user_id = ? AND value = -1').all(userId).map((r) => r.manga_id));

// ---------- reading.js: the year in comics, new-chapter alerts ----------

// Chapters this person finished between two times, and the series they read most.
export async function chaptersRead(user, from, to) {
  const rows = db().prepare('SELECT manga_id, COUNT(*) AS n FROM manga_read WHERE user_id = ? AND done = 1 AND at >= ? AND at < ? GROUP BY manga_id ORDER BY n DESC').all(user.id, from, to);
  const n = rows.reduce((a, r) => a + r.n, 0);
  const top = rows.slice(0, 5);
  const cards = await cardsFor(top.map((r) => r.manga_id)).catch(() => new Map());
  return { n, series: top.map((r) => ({ id: r.manga_id, title: cards.get(r.manga_id)?.title || '', cover: `/api/manga/cover/${r.manga_id}`, chapters: r.n })).filter((x) => x.title) };
}
// Profile numbers (profiles.js): chapters finished in all, and how many manga, manhwa and manhua they've read from
// (a series counts once at least one chapter is finished; series whose type isn't known yet count in none).
export function readTotals(userId) {
  const out = { chapters: 0, manga: 0, manhwa: 0, manhua: 0 };
  for (const r of db().prepare('SELECT manga_id, COUNT(*) AS n FROM manga_read WHERE user_id = ? AND done = 1 GROUP BY manga_id').all(userId)) {
    out.chapters += r.n;
    const k = String(kindMap().get(r.manga_id) || '').toLowerCase();
    if (k in out && k !== 'chapters') out[k]++;
  }
  return out;
}
// Every followed series with its chapters in reading order (from Suwayomi's database: no source requests), and who
// follows each.
export async function followedSeries() {
  const ids = db().prepare('SELECT DISTINCT manga_id FROM manga_follow').all().map((r) => r.manga_id);
  await borrowFollowed(ids);
  const cards = await cardsFor(ids);
  return [...cards.values()].map((c) => ({ id: c.id, title: c.title, chapters: c.chapters, followers: followers(c.id) }));
}

export function summary() {
  return { enabled: enabled(), url: Boolean(baseUrl()), cached: { lists: lists.size, series: recent.size, chapters: pagesOf.size } };
}

// ---------- importing from Asura Scans ----------
// The Read tab's "Import from Asura" bookmark runs on asurascans.com (where the person is signed in), reads their
// bookmarks (/api/me/bookmarks: series, last chapter read, status) and reading history (/api/me/read-chapters, or
// read_chapters_local when signed out: series slug → last chapter number, or every chapter number read) and hands
// it to Lilin, which asks before importing. Here each series is found on the Asura source in Suwayomi, its chapters
// up to the last one read are marked read (Continue reading then picks up after it), and bookmarks are followed.

// "damn-reincarnation-c3ec229b" and "/series/damn-reincarnation" → "damn-reincarnation"
export const slugBase = (s) => String(s || '').toLowerCase().replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop().replace(/-[0-9a-f]{6,10}$/, '');
const slugTitle = (slug) => slugBase(slug).replace(/-/g, ' ').trim();

// The handed-over data as a list of series: { slug, title, last, read (exact chapter numbers or null), partial,
// bookmarked, follow, at }. Bookmarks first (they have titles), then history-only series.
export function importEntries(data) {
  const out = new Map();
  const num = (x) => { const n = parseFloat(String(x)); return Number.isFinite(n) && n >= 0 ? n : null; };
  const unfinished = new Set((Array.isArray(data?.unfinished) ? data.unfinished : []).map(slugBase));
  for (const b of Array.isArray(data?.bookmarks) ? data.bookmarks.slice(0, 3000) : []) {
    const key = slugBase(b?.slug || '');
    if (!key && !b?.title) continue;
    const at = Date.parse(b.at || '') || null;
    out.set(key || titleKey(b.title), { slug: key, title: String(b.title || slugTitle(key)).slice(0, 200), last: num(b.last), read: null,
      partial: unfinished.has(key), bookmarked: true, follow: !/drop|complet/i.test(String(b.status || '')), at });
  }
  const read = data?.read && typeof data.read === 'object' ? Object.entries(data.read).slice(0, 5000) : [];
  for (const [slug, v] of read) {
    const key = slugBase(slug);
    if (!key) continue;
    const list = Array.isArray(v) ? v.map(num).filter((n) => n != null).slice(0, 5000) : null;
    const last = list ? (list.length ? Math.max(...list) : null) : num(v);
    if (last == null) continue;
    const e = out.get(key) || { slug: key, title: slugTitle(key), last: null, read: null, partial: unfinished.has(key), bookmarked: false, follow: false, at: null };
    e.last = Math.max(e.last ?? -1, last);
    if (list) e.read = list;
    out.set(key, e);
  }
  return [...out.values()];
}

// Which of a series' chapters count as read: the exact ones when known, otherwise everything up to the last one
// (the last one itself not, when Asura says it was left half-read). Returns { done: [ids], place: id | null }.
export function readChapters(chapters, entry) {
  if (entry.last == null) return { done: [], place: null };
  const exact = entry.read ? new Set(entry.read.map(Number)) : null;
  const done = [];
  let place = null;
  for (const c of chapters) {
    const n = c.chapterNumber;
    if (!(n >= 0)) continue;
    if (exact ? exact.has(n) : n < entry.last || (n === entry.last && !entry.partial)) done.push(c.id);
    else if (n === entry.last && entry.partial) place = c.id;
  }
  return { done, place };
}

const importJobs = new Map(); // user id → { state, total, done, matched, missing, startedAt }
export const importStatus = (user) => importJobs.get(user.id) || null;

export function startImport(user, body) {
  const running = importJobs.get(user.id);
  if (running?.state === 'running') throw fail(409, 'An import is already running.');
  const entries = importEntries(body?.data);
  if (!entries.length) throw fail(400, 'There was nothing to import: no bookmarks and no reading history.');
  const job = { state: 'running', total: entries.length, done: 0, matched: [], missing: [], followed: 0, startedAt: Date.now() };
  importJobs.set(user.id, job);
  runImport(user, entries, job, { follow: body?.follow !== false })
    .catch((e) => { job.state = 'failed'; job.error = e.message; })
    .finally(() => { if (job.state === 'running') job.state = 'done'; job.finishedAt = Date.now(); });
  return job;
}

export async function findOnAsura(asura, entry) {
  const tries = [entry.title, slugTitle(entry.slug)].filter((t, i, a) => t && a.indexOf(t) === i);
  for (const q of tries) {
    const d = await listing(asura.id, 'SEARCH', 1, q.slice(0, 80)).catch(() => null);
    const items = d?.items || [];
    const hit = (entry.slug && items.find((m) => slugBase(m.url) === entry.slug))
      || items.find((m) => titleKey(m.title) === titleKey(entry.title))
      || items.find((m) => titleKey(m.title) === titleKey(slugTitle(entry.slug)));
    if (hit) return hit;
  }
  return null;
}

async function runImport(user, entries, job, { follow }) {
  const asura = (await sources()).find((s) => /asura/i.test(s.name))
    || (await gql('{ sources { nodes { id displayName } } }')).sources.nodes.map((s) => ({ id: s.id, name: sourceName(s.displayName) })).find((s) => /asura/i.test(s.name));
  if (!asura) throw fail(400, 'The Asura Scans source isn’t installed on this server.');
  const now = Date.now();
  // The order Asura gave (most recent first, as far as it says) becomes the order on Continue reading.
  entries.forEach((e, i) => { e.stamp = e.at || now - (i + 1) * 60000; });
  const put = db().prepare(`INSERT INTO manga_read (user_id, manga_id, chapter_id, page, pages, done, at) VALUES (?, ?, ?, 0, 0, ?, ?)
    ON CONFLICT (user_id, chapter_id) DO UPDATE SET done = MAX(done, excluded.done)`);
  let next = 0;
  const worker = async () => {
    while (next < entries.length) {
      const e = entries[next++];
      try {
        const m = await findOnAsura(asura, e);
        if (!m) { job.missing.push(e.title); continue; }
        let chapters = await chaptersOf(m.id);
        if (!chapters.length) chapters = await refreshSeries(m.id, { details: true, chapters: true });
        const { done, place } = readChapters(chapters, e);
        // Already further along in Lilin: that place stays (only Follow comes over).
        const reads = readsOf(user.id, m.id);
        const lilinAt = Math.max(-1, ...chapters.map((c, i) => (reads[c.id] ? i : -1)));
        const asuraAt = Math.max(-1, ...chapters.map((c, i) => (done.includes(c.id) || c.id === place ? i : -1)));
        if (lilinAt >= asuraAt) { done.length = 0; }
        else done.forEach((id, k) => put.run(user.id, m.id, id, 1, e.stamp - (done.length - k)));
        if (place && done.length) put.run(user.id, m.id, place, 0, e.stamp);
        if (follow && e.bookmarked && e.follow) {
          db().prepare('INSERT OR IGNORE INTO manga_follow (user_id, manga_id, at) VALUES (?, ?, ?)').run(user.id, m.id, e.stamp);
          await syncLibrary(m.id).catch(() => {});
          job.followed++;
        }
        job.matched.push({ id: m.id, title: m.title, read: done.length });
      } catch { job.missing.push(e.title); }
      finally { job.done++; }
    }
  };
  await Promise.all([worker(), worker()]);
}
