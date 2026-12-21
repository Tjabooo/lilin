// The titles Lilin knows by name, for forgiving search (search-forgive.js): "mikey17" is near "Mickey 17" only if
// something says Mickey 17 exists. Four sources, each with a weight (how well known: TMDB's popularity, or votes/50):
//   - TMDB's daily title exports (every film and series with its original title and popularity; the better-known
//     ~100k kept), fetched weekly in the background: https://developer.themoviedb.org/docs/daily-id-exports
//   - TMDB's well-known lists in English (top rated, popular, trending, anime, Korean drama): the English names
//     the exports lack ("One Piece", not ワンピース), also weekly.
//   - what's in the library (shows.js), a little lifted.
//   - what earlier searches found (anyone's), so the next typo of it is caught.
// Kept in .lilin-title-index.json (exports + lists) and .lilin-search-learned.json (earlier searches).
// SEARCH_INDEX=local: no downloads (library and earlier searches only); off: no forgiving search at all.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { keyOf, allowed, distance, prefixLength, soundKey, letterMask, bitCount, namePrefix } from './search-forgive.js';

const DAY = 24 * 3600 * 1000;
const WEEK = 7 * DAY;
const LEARNED_MAX = 5000;
const EXPORT_BASE = 'https://files.tmdb.org/p/exports';
// Exports: films at TMDB popularity 1.2 and up (~70k), series at 4 and up (~35k): the rest is too obscure to be
// what someone meant by a typo, and the index stays small (a few MB).
const EXPORT_FLOOR = { movie: 1.2, tv: 4 };
const LISTS = [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].flatMap((page) => [
    ['/movie/top_rated', { page }], ['/tv/top_rated', { page }],
    ['/discover/tv', { page, with_genres: 16, with_original_language: 'ja', sort_by: 'vote_count.desc' }],
  ]),
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].flatMap((page) => [
    ['/movie/popular', { page }], ['/tv/popular', { page }],
    ['/discover/movie', { page, sort_by: 'vote_count.desc' }], ['/discover/tv', { page, sort_by: 'vote_count.desc' }],
    ['/discover/tv', { page, with_original_language: 'ko', sort_by: 'vote_count.desc' }],
  ]),
  ...[1, 2, 3, 4, 5].flatMap((page) => [
    ['/trending/all/week', { page }],
    ['/discover/movie', { page, with_genres: 16, with_original_language: 'ja', sort_by: 'vote_count.desc' }],
  ]),
];

const typeOf = (x) => x.media_type || (x.first_air_date !== undefined || x.name !== undefined ? 'tv' : 'movie');
const yearOf = (x) => Number(String(x.release_date || x.first_air_date || '').slice(0, 4)) || 0;
export const weightOf = (x) => Math.max(Number(x.popularity) || 0, (Number(x.vote_count) || 0) / 50);
// A name worth indexing: mostly Latin letters or digits ("ホリミヤ" gives no key to type).
const latin = (name) => keyOf(name).length >= 2 && !/[^\p{Script=Latin}\p{N}\p{P}\p{Z}\p{S}\p{M}]/u.test(String(name));

// Rows [type, id, name, weight, year] → columns, with letter masks and keys sorted for prefix lookups.
export function buildStore(rows) {
  const n = rows.length;
  const s = { n, keys: new Array(n), names: new Array(n), ids: new Int32Array(n), tv: new Uint8Array(n), weights: new Float32Array(n),
    years: new Uint16Array(n), masks: new Uint32Array(n), heads: new Uint32Array(n), order: null };
  for (let i = 0; i < n; i++) {
    const [type, id, name, weight, year] = rows[i];
    const k = keyOf(name);
    s.keys[i] = k; s.names[i] = name; s.ids[i] = id; s.tv[i] = type === 'tv' ? 1 : 0; s.weights[i] = weight || 0; s.years[i] = year || 0;
    s.masks[i] = letterMask(k); s.heads[i] = letterMask(k, 14);
  }
  s.order = Int32Array.from({ length: n }, (_, i) => i).sort((a, b) => (s.keys[a] < s.keys[b] ? -1 : s.keys[a] > s.keys[b] ? 1 : 0));
  return s;
}
const EMPTY = buildStore([]);

// rows: [type, id, name, weight, year] to start from (tests); dataDir: where the index files are kept.
export function createTitleIndex({ dataDir = null, tmdb = null, mode = 'on', known = () => [], exportBase = EXPORT_BASE, log = () => {}, rows = null } = {}) {
  const file = dataDir && path.join(dataDir, '.lilin-title-index.json');
  const learnedFile = dataDir && path.join(dataDir, '.lilin-search-learned.json');
  let saved = { listsAt: 0, exportAt: 0, lists: [], exports: [] };
  let big = EMPTY; // exports + lists
  let small = EMPTY; // library + earlier searches
  let smallAt = 0, smallDirty = true;
  let learned = new Map(); // "type:id" -> { type, id, names, weight, year, at }
  let saveTimer = null, refreshing = null, timer = null;

  function load() {
    try { saved = { ...saved, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* first run */ }
    try { for (const e of JSON.parse(fs.readFileSync(learnedFile, 'utf8'))) learned.set(`${e.type}:${e.id}`, e); } catch { /* first run */ }
    big = buildStore([...(saved.lists || []), ...(saved.exports || [])].filter((r) => latin(r[2])));
  }
  if (file) load();
  if (rows) big = buildStore(rows);

  function smallStore() {
    if (smallDirty || Date.now() - smallAt > 10 * 60000) {
      const rows = [];
      for (const e of learned.values()) for (const name of e.names) rows.push([e.type, e.id, name, e.weight, e.year]);
      let lib = [];
      try { lib = known() || []; } catch { /* the library isn't read yet */ }
      for (const t of lib) if (t?.id && t.title && latin(t.title)) rows.push([t.type, Number(t.id), t.title, (Number(t.weight) || 0) + 30, Number(t.year) || 0]);
      small = buildStore(rows);
      smallAt = Date.now(); smallDirty = false;
    }
    return small;
  }

  // Known titles near text, best first: { name, text (what to search: the name, or its start for a typed start),
  // type, id, year, weight, score, d }. loose: one more edit allowed (the empty page's "closest titles").
  function closest(text, { limit = 5, loose = false } = {}) {
    const q = keyOf(text);
    if (q.length < 3) return [];
    const max = allowed(q.length) + (loose ? 1 : 0);
    const qMask = letterMask(q);
    const qSound = soundKey(q);
    const found = new Map();
    for (const s of [big, smallStore()]) {
      for (let i = 0; i < s.n; i++) {
        const k = s.keys[i];
        const diff = k.length - q.length;
        let d = max + 1, pre = false, end = 0;
        if (diff >= -max && diff <= max && bitCount(qMask & ~s.masks[i]) <= max) d = distance(q, k, max);
        // A typed start of a longer title ("amitvy" → "amityville horror"): five letters or more. Also when the whole
        // name is near ("breakingb" is 2 from "breaking bad" but the start of it exactly).
        if (d > 0 && q.length >= 5 && diff > 0 && bitCount(qMask & ~(q.length + max <= 14 ? s.heads[i] : s.masks[i])) <= max) {
          const dp = distance(q, k, Math.min(max, d - 1), true);
          if (dp + 0.6 < d) { d = dp; pre = true; end = prefixLength(); }
        }
        // Sounds the same ("pinochio" / "pinocchio") with one edit more than spelling allows.
        let sounds = false;
        if (d > max && qSound.length >= 3 && Math.abs(diff) <= max + 2 && k.charCodeAt(0) === q.charCodeAt(0) && bitCount(qMask & ~s.masks[i]) <= max + 1) {
          if (soundKey(k) === qSound) { d = distance(q, k, max + 2); sounds = d <= max + 2; }
        }
        if (d > max && !sounds) continue;
        const weight = s.weights[i];
        const score = d + (pre ? 0.6 : 0) + (sounds ? 0.3 : 0) - 0.45 * Math.log10(1 + weight);
        const type = s.tv[i] ? 'tv' : 'movie';
        const id = `${type}:${s.ids[i]}`;
        const name = s.names[i];
        const was = found.get(id);
        if (was && was.score <= score) continue;
        const searchText = (pre && end < k.length - 2 ? namePrefix(name, end) : name).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})!?.]+$/gu, '');
        found.set(id, { name, text: searchText, type, id: s.ids[i], year: s.years[i] || null, weight, score, d, pre });
      }
    }
    // One per search text: "Pinocchio" (2022) and "Pinocchio" (1940) are one search.
    const out = [];
    for (const e of [...found.values()].sort((a, b) => a.score - b.score)) {
      if (out.some((o) => keyOf(o.text) === keyOf(e.text))) continue;
      out.push(e);
      if (out.length >= limit) break;
    }
    return out;
  }

  // Known titles whose key starts with key, best known first.
  function startsWith(key, { limit = 5 } = {}) {
    if (!key) return [];
    const out = [];
    const take = (s, i) => out.push({ name: s.names[i], type: s.tv[i] ? 'tv' : 'movie', id: s.ids[i], year: s.years[i] || null, weight: s.weights[i] });
    let lo = 0, hi = big.n;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (big.keys[big.order[mid]] < key) lo = mid + 1; else hi = mid; }
    for (let j = lo; j < big.n && j < lo + 400 && big.keys[big.order[j]].startsWith(key); j++) take(big, big.order[j]);
    const s = smallStore();
    for (let i = 0; i < s.n; i++) if (s.keys[i].startsWith(key)) take(s, i);
    const seen = new Set();
    return out.sort((a, b) => b.weight - a.weight).filter((e) => { const k = `${e.type}:${e.id}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, limit);
  }

  // Titles a search found (TMDB items): kept, so the next typo of them is caught.
  function learn(items) {
    let changed = false;
    for (const x of items || []) {
      const type = typeOf(x);
      if (!['movie', 'tv'].includes(type) || !x.id || x.adult) continue;
      const names = [...new Set([x.title, x.name, x.original_title, x.original_name].filter((n) => n && latin(n)))];
      if (!names.length || weightOf(x) < 0.5) continue;
      const k = `${type}:${x.id}`;
      const was = learned.get(k);
      learned.delete(k);
      learned.set(k, { type, id: Number(x.id), names, weight: Math.round(weightOf(x) * 10) / 10, year: yearOf(x), at: Date.now() });
      changed ||= !was || was.names.join() !== names.join();
    }
    while (learned.size > LEARNED_MAX) learned.delete(learned.keys().next().value);
    if (changed) smallDirty = true;
    if (learnedFile) {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => fs.promises.writeFile(learnedFile, JSON.stringify([...learned.values()])).catch(() => {}), 30000);
      saveTimer.unref?.();
    }
  }

  // ---- the weekly refresh ----
  async function fetchLists() {
    const rows = new Map();
    for (const [endpoint, params] of LISTS) {
      let data;
      try { data = await tmdb(endpoint, Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]))); } catch { continue; }
      for (const x of data?.results || []) {
        const type = endpoint.includes('/tv') ? 'tv' : endpoint.includes('/movie') ? 'movie' : typeOf(x);
        if (!['movie', 'tv'].includes(type) || !x.id) continue;
        for (const name of new Set([x.title || x.name, x.original_title || x.original_name])) {
          if (name && latin(name)) rows.set(`${type}:${x.id}:${name}`, [type, x.id, name, Math.round(weightOf(x) * 10) / 10, yearOf(x)]);
        }
      }
      await new Promise((r) => setTimeout(r, 250)); // gently: a background job
    }
    return [...rows.values()];
  }
  async function fetchExport(kind, type) {
    for (const back of [1, 2, 3]) {
      const d = new Date(Date.now() - back * DAY);
      const stamp = `${String(d.getUTCMonth() + 1).padStart(2, '0')}_${String(d.getUTCDate()).padStart(2, '0')}_${d.getUTCFullYear()}`;
      let res;
      try { res = await fetch(`${exportBase}/${kind}_ids_${stamp}.json.gz`, { signal: AbortSignal.timeout(120000) }); } catch { continue; }
      if (!res.ok || !res.body) continue;
      const rows = [];
      const lines = readline.createInterface({ input: Readable.fromWeb(res.body).pipe(zlib.createGunzip()), crlfDelay: Infinity });
      const floor = EXPORT_FLOOR[type];
      for await (const line of lines) {
        const pop = /"popularity":([\d.]+)/.exec(line);
        if (!pop || Number(pop[1]) < floor) continue;
        let x;
        try { x = JSON.parse(line); } catch { continue; }
        const name = x.original_title || x.original_name;
        if (x.adult || x.video || !name || !latin(name)) continue;
        rows.push([type, x.id, name, Math.round(x.popularity * 10) / 10, 0]);
      }
      return rows;
    }
    throw new Error(`no ${kind} export`);
  }
  async function refresh({ force = false } = {}) {
    if (refreshing || mode !== 'on') return refreshing;
    refreshing = (async () => {
      try {
        let changed = false;
        if (tmdb && (force || Date.now() - (saved.listsAt || 0) > WEEK)) {
          const lists = await fetchLists();
          if (lists.length) { saved.lists = lists; saved.listsAt = Date.now(); changed = true; }
        }
        if (force || Date.now() - (saved.exportAt || 0) > WEEK) {
          try {
            const exports = [...await fetchExport('movie', 'movie'), ...await fetchExport('tv_series', 'tv')];
            if (exports.length > 1000) { saved.exports = exports; saved.exportAt = Date.now(); changed = true; }
          } catch (err) { log(`TMDB's title export didn't download: ${err.message}`); saved.exportAt = Date.now() - WEEK + DAY; changed = true; }
        }
        if (changed) {
          big = buildStore([...(saved.lists || []), ...(saved.exports || [])]);
          if (file) await fs.promises.writeFile(file, JSON.stringify(saved));
          log(`search index: ${big.n} titles`);
        }
      } catch (err) { log(`search index refresh failed: ${err.message}`); } finally { refreshing = null; }
    })();
    return refreshing;
  }
  // First look a few minutes after start (not while the server warms up), then twice a day.
  function start({ delay = 3 * 60000 } = {}) {
    if (mode !== 'on' || timer) return;
    timer = setTimeout(function tick() { refresh(); timer = setTimeout(tick, DAY / 2); timer.unref?.(); }, delay);
    timer.unref?.();
  }
  const stop = () => { clearTimeout(timer); timer = null; };

  return { closest, startsWith, learn, refresh, start, stop, size: () => big.n + smallStore().n, rebuildLibrary: () => { smallDirty = true; } };
}
