// MyDramaList: reading a public drama list (mydramalist.com/dramalist/USER) for the Dramas section of a profile, and
// matching its titles to TMDB so their posters open the title page here. anime-lists.js does the linking, keeping and
// syncing; this file only knows the site.
//
// MyDramaList has no open API (its official one needs an approved key), so the list is read off the page everyone can
// see. A list comes in one of two looks, the owner's choice:
//   - legacy: one table per status (Watching, Completed, ...), the whole list in a single page. No covers, no dates.
//   - modern: one table with a Status column, 100 rows a page. More pages come from a POST to the same address with
//     a JSON body (what the site's own infinite scroll sends); it can add the Last Updated and Finished Date columns,
//     and every row has a cover.
// A private list shows no rows at all, same as an empty one.
import { database } from './accounts.js';

export const MDL_URL = process.env.MDL_URL || 'https://mydramalist.com';
const UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
const PAGE = 100;                // rows the modern list sends per page
const PAGES = 30;                // 3,000 entries is plenty
const fail = (status, message) => Object.assign(new Error(message), { status });

// ---------- the site ----------
async function getPage(username, { post = null } = {}) {
  let r;
  try {
    r = await fetch(`${MDL_URL}/dramalist/${encodeURIComponent(username)}`, post
      ? { method: 'POST', headers: { 'user-agent': UA, accept: 'text/html', 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest' }, body: JSON.stringify(post), signal: AbortSignal.timeout(20000) }
      : { headers: { 'user-agent': UA, accept: 'text/html' }, signal: AbortSignal.timeout(20000) });
  } catch { throw fail(502, 'MyDramaList didn’t answer. Try again in a bit.'); }
  if (r.status === 404) throw fail(400, 'There’s no MyDramaList user by that name.');
  if (!r.ok) throw fail(502, 'MyDramaList didn’t answer. Try again in a bit.');
  return r.text();
}

// One page of a modern list, newest change first, with the two date columns switched on.
const modernBody = (page) => ({
  page, sort_by: 'updated', sort_order: 'desc',
  settings: { show_last_updated: true, show_date_finished: true },
  layout: { layout: 'table', style: 'modern' },
  filters: { search: '', list: '0', country: '', type: '', category: '' },
});

const unescape = (s) => String(s ?? '').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/&ndash;/g, '–').replace(/&mdash;/g, '—').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
const clean = (s) => unescape(String(s ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const int = (s) => { const n = parseInt(String(s ?? '').replace(/[^\d]/g, ''), 10); return Number.isFinite(n) ? n : 0; };
const STATUS = { watching: 'watching', 'currently watching': 'watching', completed: 'completed', 'on hold': 'paused', dropped: 'dropped', 'plan to watch': 'planning' };
const statusOf = (label) => STATUS[clean(label).toLowerCase().replace(/[-_]/g, ' ')] || null; // Undecided / Not Interested: left out
// '24-09-2026' (the list's default date format) → ms; anything else → 0
const dateOf = (s) => {
  const m = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(clean(s));
  return m ? Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), 12) : 0;
};
const cell = (row, cls) => new RegExp(`<t[dh][^>]*class="${cls}[^"]*"[^>]*>([\\s\\S]*?)</t[dh]>`).exec(row)?.[1];

// One <tr id="ml…"> of either look: { id, title, url, cover, country, year, type, score, progress, episodes, status?, updated, finished }.
function rowOf(row) {
  const a = /<a [^>]*title="([^"]*)"[^>]*data-info="title:(\d+)"[^>]*href="(\/[^"]+)"/.exec(row) || /<a [^>]*data-info="title:(\d+)"[^>]*href="(\/[^"]+)"[^>]*>/.exec(row);
  if (!a) return null;
  const [title, id, href] = a.length === 4 ? [unescape(a[1]), a[2], a[3]] : [clean(/<span>([\s\S]*?)<\/span>/.exec(row)?.[1]), a[1], a[2]];
  const cover = /<img [^>]*src="(https:\/\/i\.mydramalist\.com\/[A-Za-z0-9_]+t\.jpg)"/.exec(row)?.[1] || null;
  const pick = (modern, legacy) => cell(row, modern) ?? cell(row, legacy);
  return {
    id: Number(id), title, url: `https://mydramalist.com${href.replace(/[?#].*$/, '')}`, cover,
    country: clean(pick('msv2-i-country', 'mdl-style-col-country')), year: int(pick('msv2-i-year', 'mdl-style-col-year')) || null,
    type: clean(pick('msv2-i-type', 'mdl-style-col-type')),
    score: Number(/<span class="score">([\d.]+)<\/span>/.exec(row)?.[1]) || 0,
    progress: int(/episode-seen">(\d+)</.exec(row)?.[1]),
    episodes: int(/(?:episode-total|num-total)">(\d+)</.exec(row)?.[1]),
    status: cell(row, 'msv2-i-status') != null ? statusOf(cell(row, 'msv2-i-status')) : undefined,
    updated: dateOf(cell(row, 'msv2-i-updated')), finished: dateOf(cell(row, 'msv2-i-finished')),
  };
}
const rowsIn = (html) => (String(html).match(/<tr id="ml\d+"[\s\S]*?<\/tr>/g) || []).map(rowOf).filter(Boolean);

export const isModern = (html) => /class="msv2-table/.test(String(html));

// Legacy: a table per status, each under its <h3 class="mdl-style-list-label">. Days come from each table's footer.
export function parseLegacy(html) {
  const out = [];
  let days = 0;
  for (const part of String(html).split(/<div class="mdl-style-list mdl-style-list-\d+/).slice(1)) {
    const status = statusOf(/<h3 class="mdl-style-list-label">([\s\S]*?)<\/h3>/.exec(part)?.[1]);
    days += Number(/mdl-style-days">[\s\S]*?class="cnt">([\d.]+)</.exec(part)?.[1]) || 0;
    if (!status) continue;
    for (const r of rowsIn(part)) out.push({ ...r, status });
  }
  return { rows: out, days: Math.round(days * 10) / 10 };
}

// Modern: one page's rows (each says its own status).
export const parseModern = (html) => rowsIn(html).filter((r) => r.status);

// Every row of their list, either look: { rows, days (legacy only, else null), modern }.
export async function readRows(username, { get = getPage } = {}) {
  const first = await get(username);
  if (!/<title>[^<]*Drama ?List/i.test(first) && !/dramalist_json|mdl-style-list/.test(first)) throw fail(400, 'There’s no MyDramaList user by that name.');
  if (!isModern(first)) {
    const { rows, days } = parseLegacy(first);
    return { rows, days: days || null, modern: false };
  }
  // the GET page is sorted by title and has no dates: read it again through the POST, newest change first
  const rows = [];
  const seen = new Set();
  for (let p = 1; p <= PAGES; p++) {
    const got = rowsIn(await get(username, { post: modernBody(p) }));
    const fresh = got.filter((r) => !seen.has(r.id));
    for (const r of fresh) { seen.add(r.id); if (r.status) rows.push(r); }
    if (got.length < PAGE || !fresh.length) break;
  }
  return { rows, days: null, modern: true };
}

// ---------- TMDB matching ----------
// mdl_titles: an MDL title id → the Lilin title ('tv:12345') and its TMDB poster path, or key NULL when nothing
// matched (tried again after RETRY).
const RETRY = 30 * 86400_000;
const made = new WeakSet();
const db = () => { const d = database(); if (!made.has(d)) { made.add(d); initMdl(d); } return d; };
export function initMdl(d = db()) {
  d.exec('CREATE TABLE IF NOT EXISTS mdl_titles (mdl_id INTEGER PRIMARY KEY, title_key TEXT, poster TEXT, checked_at INTEGER NOT NULL)');
}

let tmdbFn = null; // set by the server (init): (endpoint, params) → TMDB's JSON
export function init({ tmdb } = {}) { tmdbFn = tmdb || null; }

const COUNTRY = { 'South Korea': 'KR', China: 'CN', Japan: 'JP', Taiwan: 'TW', Thailand: 'TH', 'Hong Kong': 'HK', Philippines: 'PH', Singapore: 'SG', Malaysia: 'MY', Indonesia: 'ID', Vietnam: 'VN' };
const LANGS = { KR: ['ko'], CN: ['zh', 'cn'], TW: ['zh', 'cn'], HK: ['cn', 'zh'], JP: ['ja'], TH: ['th'], PH: ['tl', 'fil'], SG: ['zh', 'en', 'ms'], MY: ['ms', 'zh'], ID: ['id'], VN: ['vi'] };
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
const idOf = (url) => Number(/mydramalist\.com\/(\d+)-/.exec(String(url || ''))?.[1]) || null;

// The TMDB title of one MDL row, or null. Same country (or its language) is required; then an exact name, then the
// closest year.
export async function matchRow(r, tmdb = tmdbFn) {
  if (!tmdb || !r?.title) return null;
  const movie = /movie/i.test(r.type);
  const cc = COUNTRY[r.country] || null;
  const fits = (x) => (cc ? (x.origin_country || []).includes(cc) || (LANGS[cc] || []).includes(x.original_language) : true);
  const yearOf = (x) => Number(String(x.first_air_date || x.release_date || '').slice(0, 4)) || null;
  const search = async (withYear) => {
    const params = { query: r.title, include_adult: 'false' };
    if (withYear && r.year) params[movie ? 'year' : 'first_air_date_year'] = String(r.year);
    try { return (await tmdb(movie ? '/search/movie' : '/search/tv', params))?.results || []; } catch { return []; }
  };
  const pick = (list, strictYear) => {
    const ok = list.filter(fits).filter((x) => !r.year || !yearOf(x) || Math.abs(yearOf(x) - r.year) <= (strictYear ? 0 : 1));
    if (!ok.length) return null;
    const exact = ok.filter((x) => norm(x.name || x.title) === norm(r.title) || norm(x.original_name || x.original_title) === norm(r.title));
    return (exact.length ? exact : ok).sort((a, b) => Math.abs((yearOf(a) || 0) - (r.year || 0)) - Math.abs((yearOf(b) || 0) - (r.year || 0)) || (b.vote_count || 0) - (a.vote_count || 0))[0];
  };
  const hit = pick(await search(true), true) || pick(await search(false), false);
  return hit ? { key: `${movie ? 'movie' : 'tv'}:${hit.id}`, poster: hit.poster_path || null } : null;
}

// Matches up to `budget` of these rows that haven't been tried (or failed more than RETRY ago), a few at a time.
export async function matchRows(rows, { budget = 40, tmdb = tmdbFn, now = Date.now() } = {}) {
  if (!tmdb) return 0;
  const d = db();
  const known = d.prepare('SELECT title_key, checked_at FROM mdl_titles WHERE mdl_id = ?');
  const put = d.prepare('INSERT INTO mdl_titles (mdl_id, title_key, poster, checked_at) VALUES (?, ?, ?, ?) ON CONFLICT(mdl_id) DO UPDATE SET title_key = excluded.title_key, poster = excluded.poster, checked_at = excluded.checked_at');
  const todo = [];
  const queued = new Set();
  for (const r of rows) {
    const id = r?.id || idOf(r?.url);
    if (!id || queued.has(id)) continue;
    const k = known.get(id);
    if (k && (k.title_key || now - k.checked_at < RETRY)) continue;
    queued.add(id);
    todo.push({ ...r, id });
    if (todo.length >= budget) break;
  }
  for (let i = 0; i < todo.length; i += 4) {
    await Promise.all(todo.slice(i, i + 4).map(async (r) => {
      const m = await matchRow(r, tmdb);
      put.run(r.id, m?.key || null, m?.poster || null, now);
    }));
  }
  return todo.length;
}

// What a matched MDL page is here: { key, poster } (poster TMDB's path, '/abc.jpg'), or null.
const lookups = new WeakMap();
export function lookup(url) {
  const id = idOf(url);
  if (!id) return null;
  const d = db();
  if (!lookups.has(d)) lookups.set(d, d.prepare('SELECT title_key, poster FROM mdl_titles WHERE mdl_id = ?'));
  const r = lookups.get(d).get(id);
  return r?.title_key ? { key: r.title_key, poster: /^\/[A-Za-z0-9_-]+\.(jpg|png)$/.test(r.poster || '') ? r.poster : null } : null;
}
