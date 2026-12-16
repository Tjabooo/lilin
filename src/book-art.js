// Better book covers: the publisher's artwork from the Apple Books store (the free iTunes Search API, no key).
// Open Library's covers are often scans of whatever edition someone uploaded; Apple's are the real artwork.
// Looked up by title + author, one request every few seconds (Apple allows about 20 a minute), answers kept
// in the database: a hit for good, a miss for 30 days. Nothing here is needed: no hit = the old cover.
import { database } from './accounts.js';
import { booksConfig } from './books-config.js';
import { LANGS } from './book-catalogue.js';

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

// Every way a title can be written: whole, before and after a colon ("The Dark Tower III: The Waste Lands"),
// edition words off ("Deluxe Edition"), spaces out ("Hitch Hiker's" = "Hitchhiker's").
const ARTICLE = /^(the|a|an|den|det|en|ett|der|die|das|le|la|les|el|los|las)\s+/;
const EDITION = /\b(?:(?:deluxe|special|anniversary|illustrated|collector s|complete|complete authori[sz]ed|authori[sz]ed|unabridged|annotated|movie tie in|tie in)\s+)+(?:edition|collection|version)\b|\b(?:complete collection|box(?:ed)? set)\b/g;
export function titleForms(t) {
  const base = String(t || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s*[([][^()[\]]*[)\]]/g, ' ');
  const out = [];
  for (const part of [base, ...base.split(/\s[:–—-]\s|:|\s\/\s/)]) {
    const n = part.replace(/&/g, ' and ').replace(/[^a-z0-9åäöæøüß]+/g, ' ').replace(EDITION, ' ').trim().replace(ARTICLE, '').trim().replace(/\s+/g, '');
    if (n.length >= 3 && !out.includes(n)) out.push(n);
  }
  return out;
}
const NUMERALS = /\b(?:\d+|i{1,3}|iv|v|vi{1,3}|ix|x)\b/g;
const numeralsOf = (t) => (String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').match(NUMERALS) || []).join(' ');
function closeness(a, b) { // 1 - edit distance / longer length
  if (!a || !b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

// The best Apple Books match: the same title in any of its forms, the author's surname in the byline, not a summary
// or study guide of it. Failing that, a near-identical title ("Th1rteen R3asons Why", "F*ck") by the same author, never
// a different number in a series. titles: the book's title and any other name it goes by.
export function pickArt(results, titles, author) {
  const r = pickRecord(results, titles, author);
  return r ? String(r.artworkUrl100 || r.artworkUrl60).replace(/\/\d+x\d+(bb)?\.(jpg|png|webp)$/i, `/${SIZE}.jpg`) : null;
}
// Whether a byline names this writer, under any Latin spelling of a transliterated name: a file's "Fiódor Dostoievski"
// is Wikipedia's "Dostoevsky" and Apple's "Dostoyevsky". Spellings agree on the surname's consonants (dstvsk).
const skeleton = (w) => w[0] + w.slice(1).replace(/[aeiouyj]/g, '').replace(/(.)\1+/g, '$1');
export function byWriter(text, author) {
  const sur = lastName(author);
  if (!sur || sur.length < 2) return true;
  const by = String(text || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (by.includes(sur)) return true;
  if (sur.length < 5) return false;
  const want = skeleton(sur);
  return by.split(/[^a-z]+/).some((w) => w.length >= 4 && skeleton(w) === want);
}
// The matching Apple Books record itself (book-blurbs.js reads its description).
export function pickRecord(results, titles, author) {
  const names = (Array.isArray(titles) ? titles : [titles]).filter(Boolean);
  const wants = new Set(names.flatMap(titleForms));
  const sur = lastName(author);
  if (!wants.size) return null;
  const ok = (results || []).filter((r) => {
    if (!byWriter(r.artistName, author)) return false;
    if (/summary|study guide|sparknotes|cliffsnotes|workbook|analysis|coloring book|colouring book/i.test(`${r.trackName} ${r.artistName}`)) return false;
    return /^https:\/\/[a-z0-9-]+\.mzstatic\.com\//.test(String(r.artworkUrl100 || r.artworkUrl60 || ''));
  });
  const exact = ok.find((r) => titleForms(r.trackName).some((f) => wants.has(f)));
  if (exact) return exact;
  if (!sur || sur.length < 2) return null;
  for (const r of ok) {
    const theirs = titleForms(r.trackName)[0];
    if (names.some((n) => closeness(titleForms(n)[0], theirs) >= 0.86 && numeralsOf(n) === numeralsOf(r.trackName))) return r;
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
// Tries the book's own title, then its other name (alt), in the reading language's store; English books also in the
// UK store ("Philosopher's Stone" is "Sorcerer's Stone" in the US one). Each try waits its turn (GAP).
async function ask(title, author, lang, alt) {
  const store = storeFor(lang);
  const tries = [];
  for (const t of [title, alt].filter((x, i, a) => x && a.indexOf(x) === i)) for (const c of store === 'us' ? ['us', 'gb'] : [store]) tries.push([t, c]);
  for (const [i, [t, country]] of tries.entries()) {
    if (i) { await new Promise((r) => setTimeout(r, GAP)); lastAt = Date.now(); }
    const u = new URL(API);
    u.search = new URLSearchParams({ term: [t, author].filter(Boolean).join(' ').slice(0, 200), media: 'ebook', entity: 'ebook', limit: '15', country }).toString();
    const r = await fetch(u, { headers: { 'User-Agent': 'Lilin (self-hosted media server; book covers)' }, signal: AbortSignal.timeout(15000) });
    if (r.status === 403 || r.status === 429) { pausedUntil = Date.now() + 5 * 60000; throw new Error('busy'); }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const got = pickArt((await r.json()).results, [title, alt], author);
    if (got) return got;
  }
  return null;
}
// Not on Apple Books: the edition's ISBN from Open Library (in the reading language), then the publisher's cover for
// that ISBN from Amazon's image server (what calibre uses too; a missing one is a 1×1 GIF). BOOK_ART_ISBN=off skips it.
const AMAZON = process.env.BOOK_ART_ISBN_URL || 'https://images-na.ssl-images-amazon.com/images/P/{isbn}.01._SCLZZZZZZZ_.jpg';
const TWO_TO_THREE = Object.fromEntries(Object.entries(LANGS).map(([three, two]) => [two, three]));
const olLang = (lang) => { const l = String(lang || '').toLowerCase(); return LANGS[l] ? l : TWO_TO_THREE[l.slice(0, 2)] || 'eng'; };
export function isbn10(isbn) {
  const d = String(isbn || '').replace(/[^0-9X]/gi, '').toUpperCase();
  if (d.length === 10) return d;
  if (d.length !== 13 || !d.startsWith('978')) return null;
  const core = d.slice(3, 12);
  const sum = [...core].reduce((a, c, i) => a + Number(c) * (10 - i), 0);
  const check = (11 - (sum % 11)) % 11;
  return core + (check === 10 ? 'X' : String(check));
}
async function fromIsbn(titles, author, lang) {
  if (process.env.BOOK_ART_ISBN === 'off') return null;
  const base = booksConfig().urls?.openlibrary || 'https://openlibrary.org';
  const ua = { 'User-Agent': 'Lilin (self-hosted media server; book covers)' };
  const isbns = [];
  for (const t of titles) {
    const q = `title:"${String(t).replace(/"/g, ' ')}"${author ? ` author:"${String(author).replace(/"/g, ' ')}"` : ''} language:${olLang(lang)}`;
    const u = new URL('/search.json', base);
    u.search = new URLSearchParams({ q, fields: 'key,title,editions,editions.isbn,editions.language', limit: '3' }).toString();
    const r = await fetch(u, { headers: ua, signal: AbortSignal.timeout(30000) }).catch(() => null);
    if (!r?.ok) continue;
    const d = await r.json().catch(() => null);
    for (const doc of d?.docs || []) for (const ed of doc.editions?.docs || []) for (const i of ed.isbn || []) { const ten = isbn10(i); if (ten && !isbns.includes(ten)) isbns.push(ten); }
    if (isbns.length) break;
  }
  for (const isbn of isbns.slice(0, 4)) {
    const url = AMAZON.replace('{isbn}', isbn);
    const r = await fetch(url, { headers: ua, redirect: 'follow', signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (!r?.ok || !/^image\/jpe?g/.test(r.headers.get('content-type') || '')) continue;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 3000) return url;
  }
  return null;
}
// The whole lookup: Apple Books, then the ISBN cover. Exported for maintenance sweeps (they keep their own pace).
export async function lookupArt(title, author, lang, alt = null) {
  const apple = await ask(title, author, lang, alt);
  if (apple) return apple;
  return fromIsbn([title, alt].filter((x, i, a) => x && a.indexOf(x) === i), author, lang);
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
      try { url = await lookupArt(job.title, job.author, job.lang, job.alt); }
      catch { if (Date.now() < pausedUntil) continue; url = undefined; } // refused: try again after the pause; failed: next time
      queue.delete(key);
      if (url !== undefined) db().prepare('INSERT INTO book_art (key, url, at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET url = excluded.url, at = excluded.at').run(key, url, Date.now());
      for (const w of job.waiters) w(url || null);
    }
  })().catch(() => {}).finally(() => { running = false; });
}
function enqueue(title, author, lang, pri, waiter = null, alt = null) {
  const key = keyOf(title, author, lang);
  const job = queue.get(key);
  if (job) { job.pri = Math.max(job.pri, pri); if (waiter) job.waiters.push(waiter); }
  else {
    if (queue.size >= 400 && pri === 0) return; // a flood of cards: the rest get their turn on a later visit
    queue.set(key, { title, author, lang, alt, pri, waiters: waiter ? [waiter] : [] });
  }
  run();
}

// For lists (Discover): the better cover if it's known, else null now and a lookup queued for next time.
// home: a card on Discover's front page (looked up before genre and search cards).
export function betterCover(title, author, lang, { home = false, alt = null } = {}) {
  if (!title || off()) return null;
  const key = keyOf(title, author, lang);
  const got = known(key);
  if (got === undefined) enqueue(title, author, lang, home ? 1 : 0, null, alt);
  return got || null;
}
// For the library: waits for the answer (in turn with the rest).
export function findCover(title, author, lang) {
  if (!title || off()) return Promise.resolve(null);
  const got = known(keyOf(title, author, lang));
  if (got !== undefined) return Promise.resolve(got);
  return new Promise((resolve) => enqueue(title, author, lang, 2, resolve));
}
