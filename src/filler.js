// Filler guide: which episodes of a long anime (Naruto, Bleach, One Piece, Black Clover…) are filler, mixed
// canon/filler or canon, from Anime Filler List (animefillerlist.com, the list the Plex and Emby requests point to).
//
// A show is matched by its names (TMDB's plus AniList's, from its anime context in anime.js) against the site's show
// index; the page found has to name the same show in its heading, so a wrong link in the index is never believed. Its
// episode table gives a kind per episode, counted from the very first one: the same absolute count anime.js lays
// TMDB's seasons on, so the guide lands on TMDB's season and episode numbers (One Piece's 21st season is 892-1088).
// Kept in CACHE_DIR/filler.json. Airing shows are read again every week, finished ones every two months; a show the
// site doesn't have is asked about again after a week. One page at a time, spaced, and only for anime someone has
// in their library or opens.
//
// Library shows carry it as fillerGuide: { filler: [[season, from, to]], mixed: [[season, from, to]], url }, so the
// episode lists (web and TV) tag episodes and Up next passes over filler for people with Skip filler on. Canon
// (manga or anime canon) and episodes the list doesn't have yet carry nothing and are never skipped.
// FILLER_GUIDE=off turns it off.
import fs from 'node:fs';
import path from 'node:path';
import { showKey } from './shows.js';

export const SITE = 'https://www.animefillerlist.com';
const DAY = 24 * 60 * 60 * 1000;
export const INDEX_TTL = 7 * DAY;
export const AIRING_TTL = 7 * DAY;
export const DONE_TTL = 60 * DAY;
export const MISS_TTL = 7 * DAY;
const RETRY_MS = 60 * 60 * 1000; // after the site didn't answer
const UA = 'Mozilla/5.0 (compatible; Lilin)';
// The site's row classes. Anime canon (anime-original but part of the story) counts as canon.
const KINDS = { manga_canon: 'canon', anime_canon: 'canon', 'mixed_canon/filler': 'mixed', filler: 'filler' };

let file = null;
let on = true;
let gapMs = 1500;
let fetcher = (...a) => fetch(...a);
let data = { index: null, shows: {} }; // index: { at, list }; shows: "tv:123" -> { at, slug, name, last, filler, mixed } | { at, miss }
const learning = new Map();
const failed = new Map(); // "tv:123" or "index" -> when the site last failed
const placed = new Map(); // "tv:123" -> { sig, guide } (the guide in TMDB's numbering)

export function initFiller({ cacheDir = null, enabled = true, fetch: f = null, gap = 1500 } = {}) {
  on = enabled;
  gapMs = gap;
  if (f) fetcher = f;
  file = cacheDir ? path.join(cacheDir, 'filler.json') : null;
  data = { index: null, shows: {} };
  learning.clear(); failed.clear(); placed.clear();
  try {
    const d = file ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    if (d && typeof d.shows === 'object') data = { index: d.index || null, shows: d.shows || {} };
  } catch { /* first start */ }
}
export const enabled = () => on;

let saveTimer = null;
function save() {
  if (!file || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    fs.promises.mkdir(path.dirname(file), { recursive: true })
      .then(() => fs.promises.writeFile(file, JSON.stringify(data))).catch(() => {});
  }, 500);
  saveTimer.unref?.();
}

// ---------- reading the site ----------
const unescape = (s) => String(s).replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&rsquo;|&#8217;/g, '’')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// The show index (/shows): [{ slug, name, alt, year }]. "A Certain Magical Index (Toaru Majutsu No Index)" has the
// Japanese name as alt; "Hunter x Hunter (2011)" a year.
export function parseIndex(html) {
  const out = [], seen = new Set();
  for (const m of String(html || '').matchAll(/<a href="\/shows\/([A-Za-z0-9%._~-]{1,120})"[^>]*>([^<]{1,200})<\/a>/g)) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    const full = unescape(m[2]).replace(/\s+/g, ' ').trim();
    const paren = /^(.+?)\s*\(([^()]+)\)$/.exec(full);
    const inner = paren?.[2].trim() || null;
    const year = inner && /^(19|20)\d\d$/.test(inner) ? Number(inner) : null;
    out.push({ slug: m[1], name: paren ? paren[1].trim() : full, alt: inner && !year ? inner : null, year });
  }
  return out;
}

// [3, 4, 5, 9] -> [[3, 5], [9, 9]]
export function spans(numbers) {
  const out = [];
  for (const n of [...new Set(numbers)].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else out.push([n, n]);
  }
  return out;
}

// A show's page: { heading, last, filler: [[from, to]], mixed: [[from, to]], canon } in the absolute count, or null.
// The episode table is read; the summary lines above it ("Filler Episodes: 26, 97, 101-106") only when it's missing.
export function parsePage(html) {
  const text = String(html || '');
  const heading = unescape(/<h1[^>]*>([^<]{1,200})<\/h1>/.exec(text)?.[1] || '').replace(/\s*Filler List\s*$/i, '').trim();
  const kinds = new Map();
  for (const m of text.matchAll(/<tr class="([a-z_/]+)\s+(?:odd|even)"[^>]*>\s*<td class="Number">\s*(\d{1,5})\s*<\/td>/g)) {
    const n = Number(m[2]);
    if (KINDS[m[1]] && n > 0 && !kinds.has(n)) kinds.set(n, KINDS[m[1]]);
  }
  if (!kinds.size) {
    for (const m of text.matchAll(/<div class="([a-z_/]+)"><span class="Label">[^<]*<\/span><span class="Episodes">([\s\S]*?)<\/span><\/div>/g)) {
      const kind = KINDS[m[1]];
      if (!kind) continue;
      for (const r of m[2].matchAll(/>\s*(\d{1,5})(?:\s*-\s*(\d{1,5}))?\s*</g)) {
        const a = Number(r[1]), b = Number(r[2] || r[1]);
        if (a > 0 && b >= a && b - a < 2000) for (let n = a; n <= b; n++) if (!kinds.has(n)) kinds.set(n, kind);
      }
    }
  }
  if (!kinds.size) return null;
  const of = (kind) => spans([...kinds].filter(([, k]) => k === kind).map(([n]) => n));
  return { heading, last: Math.max(...kinds.keys()), filler: of('filler'), mixed: of('mixed'),
    canon: [...kinds.values()].filter((k) => k === 'canon').length };
}

let queue = Promise.resolve();
// One request at a time, gapMs apart. null for a page that isn't there.
function get(url) {
  const run = queue.then(async () => {
    const r = await fetcher(url, { headers: { accept: 'text/html', 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Anime Filler List answered ${r.status}`);
    return r.text();
  });
  queue = run.catch(() => {}).then(() => new Promise((ok) => setTimeout(ok, gapMs)));
  return run;
}

async function indexList(now) {
  if (data.index && now - data.index.at < INDEX_TTL) return data.index.list;
  try {
    const list = parseIndex(await get(`${SITE}/shows`));
    if (list.length < 20) throw new Error('Anime Filler List sent an odd show list');
    data.index = { at: now, list };
    save();
    return list;
  } catch (err) {
    if (data.index) return data.index.list; // a week-old list is still good
    throw err;
  }
}

// ---------- matching ----------
const keysOf = (ctx) => new Set([...(ctx.keys || []), showKey(ctx.title || '')].filter(Boolean));
// Index entries that could be this show, best first (at most three are read). An entry with a year is only the
// show from that year; one that names this exact title or year comes first.
export function candidates(list, ctx) {
  const keys = keysOf(ctx), own = showKey(ctx.title || '');
  const scored = [];
  (list || []).forEach((e, i) => {
    if (e.year && ctx.year && Math.abs(e.year - ctx.year) > 1) return;
    const name = showKey(e.name), alt = e.alt ? showKey(e.alt) : '';
    let score = keys.has(name) ? 3 : alt && keys.has(alt) ? 2 : 0;
    if (!score) return;
    if (name === own) score += 1;
    if (e.year && e.year === ctx.year) score += 2;
    scored.push({ e, score, i });
  });
  return scored.sort((a, b) => b.score - a.score || a.i - b.i).slice(0, 3).map((x) => x.e);
}
// The page's heading names the entry it was linked from ("BLEACH Filler List" for BLEACH).
const samePage = (heading, e) => {
  const k = showKey(heading.replace(/\s*\([^()]*\)\s*$/, ''));
  return Boolean(k) && (k === showKey(e.name) || (e.alt && k === showKey(e.alt)));
};
// TMDB's episode count against the list's: a list far longer than the show is another show.
const total = (ctx) => (ctx.seasons || []).reduce((n, s) => n + (s.count || 0), 0);
const tooLong = (page, ctx) => total(ctx) > 0 && page.last > total(ctx) * 1.25 + 30;

const airing = (ctx) => Number(ctx.ttl) > 0 && Number(ctx.ttl) < 30 * DAY; // anime.js reads airing shows again sooner
const ttlOf = (entry, ctx) => (entry.miss ? MISS_TTL : airing(ctx) ? AIRING_TTL : DONE_TTL);
const keyOf = (ctx) => `tv:${ctx.id}`;
const stale = (ctx, now) => {
  const have = data.shows[keyOf(ctx)];
  return !have || now - have.at >= ttlOf(have, ctx);
};

// Reads the show's guide when it's missing or old. Resolves to the stored entry (or null when the site didn't
// answer and nothing is known); never throws.
export function learn(ctx, { now = Date.now() } = {}) {
  if (!on || !ctx || ctx.type !== 'tv' || !ctx.id) return Promise.resolve(null);
  const key = keyOf(ctx);
  const have = data.shows[key] || null;
  if (!stale(ctx, now)) return Promise.resolve(have);
  if (learning.has(key)) return learning.get(key);
  const recent = (k) => failed.has(k) && now - failed.get(k) < RETRY_MS;
  if (recent(key) || recent('index')) return Promise.resolve(have);
  const p = (async () => {
    let list;
    try { list = await indexList(now); } catch (err) { failed.set('index', now); throw err; }
    let entry = null;
    for (const e of candidates(list, ctx)) {
      const page = parsePage(await get(`${SITE}/shows/${e.slug}`));
      if (!page || !samePage(page.heading, e) || tooLong(page, ctx)) continue;
      entry = { at: now, slug: e.slug, name: page.heading, last: page.last, filler: page.filler, mixed: page.mixed };
      break;
    }
    data.shows[key] = entry || { at: now, miss: true };
    placed.delete(key);
    save();
    return data.shows[key];
  })().catch((err) => {
    failed.set(key, now);
    console.warn(`[filler] ${ctx.title}: ${err.message}`);
    return have;
  }).finally(() => learning.delete(key));
  learning.set(key, p);
  return p;
}

// ---------- TMDB's numbering ----------
// Absolute spans -> [[season, from, to]] on TMDB's seasons ({ n, start, count, first } from anime.js). Past the last
// season (episodes TMDB doesn't list yet) the last season counts on.
export function onSeasons(list, seasons) {
  const out = [];
  const ss = [...(seasons || [])].filter((s) => s.n > 0 && s.count > 0).sort((a, b) => a.start - b.start);
  for (const [a, b] of list || []) {
    if (!ss.length) { out.push([1, a, b]); continue; }
    ss.forEach((s, i) => {
      const lo = Math.max(a, s.start), hi = Math.min(b, i === ss.length - 1 ? Infinity : s.start + s.count - 1);
      const first = s.first || 1;
      if (lo <= hi) out.push([s.n, lo - s.start + first, hi - s.start + first]);
    });
  }
  return out;
}

// The guide in TMDB's numbering for an anime context, or null (none known yet, or the site doesn't have it).
export function guideOf(ctx) {
  if (!on || !ctx) return null;
  const key = keyOf(ctx), entry = data.shows[key];
  if (!entry || entry.miss || (!entry.filler?.length && !entry.mixed?.length)) return null;
  const sig = `${ctx.at}|${entry.at}`;
  const have = placed.get(key);
  if (have?.sig === sig) return have.guide;
  const guide = { filler: onSeasons(entry.filler, ctx.seasons), mixed: onSeasons(entry.mixed, ctx.seasons), url: `${SITE}/shows/${entry.slug}` };
  placed.set(key, { sig, guide });
  return guide;
}

// The library's shows (server.js libraryView): anime with a known guide get fillerGuide; a missing or old guide is
// read in the background, so a later library load has it. contextFor: anime.contextFor.
export function attach(showList, contextFor, { now = Date.now() } = {}) {
  if (!on) return;
  for (const sh of showList || []) {
    if (!sh?.anime || !sh.tmdbId) continue;
    const ctx = contextFor('tv', sh.tmdbId);
    if (!ctx) continue;
    const guide = guideOf(ctx);
    if (guide) sh.fillerGuide = guide;
    else delete sh.fillerGuide;
    if (stale(ctx, now)) learn(ctx, { now });
  }
}

// One show's guide, reading it first when needed (the title page of an anime that isn't in the library).
export async function guideFor(ctx) {
  if (!on || !ctx) return null;
  await learn(ctx);
  return guideOf(ctx);
}

export const use = (d) => { data = d; placed.clear(); }; // tests
