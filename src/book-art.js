// Better book covers: the publisher's artwork from the Apple Books store (the free iTunes Search API, no key).
// Open Library's covers are often scans of whatever edition someone uploaded; Apple's are the real artwork.
// Looked up by title + author, one request every few seconds (Apple allows about 20 a minute), answers kept
// in the database: a hit for good, a miss for 30 days. Nothing here is needed: no hit = the old cover.
import { database } from './accounts.js';
import { booksConfig } from './books-config.js';

const API = process.env.BOOK_ART_API || 'https://itunes.apple.com/search';
const GAP = 3200;             // ms between lookups
const MISS_DAYS = 30;
const SIZE = '600x900bb';     // a bounding box: keeps the cover's shape

// Reading language (Open Library's three letters, or two) → the Apple Books store that sells it.
const STORES = { en: 'us', eng: 'us', sv: 'se', swe: 'se', de: 'de', ger: 'de', fr: 'fr', fre: 'fr', es: 'es', spa: 'es', it: 'it', ita: 'it',
  nl: 'nl', dut: 'nl', da: 'dk', dan: 'dk', no: 'no', nor: 'no', nb: 'no', fi: 'fi', fin: 'fi', pt: 'br', por: 'br', ja: 'jp', jpn: 'jp', pl: 'pl', pol: 'pl' };
export const storeFor = (lang) => STORES[String(lang || '').toLowerCase().slice(0, 3)] || STORES[String(lang || '').toLowerCase().slice(0, 2)] || 'us';

// "The Hobbit: or There and Back Again (Illustrated)" → "hobbit"
export function normTitle(t) {
  return String(t || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/\s*[([][^()[\]]*[)\]]/g, ' ').split(/\s[:–—-]\s|:|\s\/\s/)[0]
    .replace(/&/g, ' and ').replace(/[^a-z0-9åäöæøüß]+/g, ' ').trim().replace(/^(the|a|an|den|det|en|ett|der|die|das|le|la|les|el|los|las)\s+/, '').trim();
}
const lastName = (a) => String(a || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s-]/g, ' ').trim().split(/\s+/).pop() || '';

// The best Apple Books match: same title (subtitles and "(Illustrated)" aside), the author's surname in the byline,
// not a summary or study guide of it.
export function pickArt(results, title, author) {
  const want = normTitle(title);
  const sur = lastName(author);
  if (!want) return null;
  for (const r of results || []) {
    if (normTitle(r.trackName) !== want) continue;
    const by = String(r.artistName || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
    if (sur && sur.length > 1 && !by.includes(sur)) continue;
    if (/summary|study guide|sparknotes|cliffsnotes|workbook|analysis/i.test(`${r.trackName} ${r.artistName}`)) continue;
    const art = String(r.artworkUrl100 || r.artworkUrl60 || '');
    if (!/^https:\/\/[a-z0-9-]+\.mzstatic\.com\//.test(art)) continue;
    return art.replace(/\/\d+x\d+(bb)?\.(jpg|png|webp)$/i, `/${SIZE}.jpg`);
  }
  return null;
}

let ready = false;
const db = () => {
  const d = database();
  if (!ready) {
    d.exec('CREATE TABLE IF NOT EXISTS book_art (key TEXT PRIMARY KEY, url TEXT, at INTEGER NOT NULL)');
    ready = true;
  }
  return d;
};
const off = () => process.env.BOOK_ART === 'off' || !booksConfig().lookup;
export const keyOf = (title, author, lang) => `${storeFor(lang)}|${normTitle(title)}|${lastName(author)}`;

// What's known already: a URL, null for "Apple has none", undefined for "not asked yet".
function known(key) {
  const row = db().prepare('SELECT url, at FROM book_art WHERE key = ?').get(key);
  if (!row) return undefined;
  if (!row.url && Date.now() - row.at > MISS_DAYS * 86400000) return undefined;
  return row.url || null;
}

// One lookup at a time, GAP apart; a refusal from Apple (403/429) pauses the queue for a few minutes.
// Turns: library covers someone waits for (2), then Discover's home screen (1), then everything else (0); oldest first within each.
const queue = new Map(); // key → { title, author, lang, pri, waiters[] }
const next = () => { let best = null; for (const e of queue) if (!best || e[1].pri > best[1].pri) best = e; return best; };
let running = false, pausedUntil = 0, lastAt = 0;
async function ask(title, author, lang) {
  const u = new URL(API);
  u.search = new URLSearchParams({ term: [title, author].filter(Boolean).join(' ').slice(0, 200), media: 'ebook', entity: 'ebook', limit: '10', country: storeFor(lang) }).toString();
  const r = await fetch(u, { headers: { 'User-Agent': 'Lilin (self-hosted media server; book covers)' }, signal: AbortSignal.timeout(15000) });
  if (r.status === 403 || r.status === 429) { pausedUntil = Date.now() + 5 * 60000; throw new Error('busy'); }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = await r.json();
  return pickArt(d.results, title, author);
}
function run() {
  if (running) return;
  running = true;
  (async () => {
    while (queue.size) {
      const wait = Math.max(GAP - (Date.now() - lastAt), pausedUntil - Date.now(), 0);
      if (wait) await new Promise((r) => setTimeout(r, wait));
      const [key, job] = next();
      lastAt = Date.now();
      let url;
      try { url = await ask(job.title, job.author, job.lang); }
      catch { if (Date.now() < pausedUntil) continue; url = undefined; } // refused: try again after the pause; failed: next time
      queue.delete(key);
      if (url !== undefined) db().prepare('INSERT INTO book_art (key, url, at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET url = excluded.url, at = excluded.at').run(key, url, Date.now());
      for (const w of job.waiters) w(url || null);
    }
  })().catch(() => {}).finally(() => { running = false; });
}
function enqueue(title, author, lang, pri, waiter = null) {
  const key = keyOf(title, author, lang);
  const job = queue.get(key);
  if (job) { job.pri = Math.max(job.pri, pri); if (waiter) job.waiters.push(waiter); }
  else {
    if (queue.size >= 400 && pri === 0) return; // a flood of cards: the rest get their turn on a later visit
    queue.set(key, { title, author, lang, pri, waiters: waiter ? [waiter] : [] });
  }
  run();
}

// For lists (Discover): the better cover if it's known, else null now and a lookup queued for next time.
// home: a card on Discover's front page (looked up before genre and search cards).
export function betterCover(title, author, lang, { home = false } = {}) {
  if (!title || off()) return null;
  const key = keyOf(title, author, lang);
  const got = known(key);
  if (got === undefined) enqueue(title, author, lang, home ? 1 : 0);
  return got || null;
}
// For the library: waits for the answer (in turn with the rest).
export function findCover(title, author, lang) {
  if (!title || off()) return Promise.resolve(null);
  const got = known(keyOf(title, author, lang));
  if (got !== undefined) return Promise.resolve(got);
  return new Promise((resolve) => enqueue(title, author, lang, 2, resolve));
}
