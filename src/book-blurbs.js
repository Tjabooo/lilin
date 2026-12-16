// Better book blurbs (ebi, 2026-12-16: "anywhere better and more consistent"). Open Library keeps one blurb per work,
// in whatever language and shape its editor wrote, and a file's own is whatever its edition put in. For English books
// this asks, in turn:
//   1. Standard Ebooks: its long description, written by its editors (public-domain classics only).
//   2. Wikipedia: the opening of the book's article; kept for old books (written before 1960), whose Apple Books
//      listings are mostly cheap reprints with filler blurbs.
//   3. Apple Books: the publisher's blurb (the iTunes Search API, no key; the same match as book-art.js).
//   4. Google Books: the publisher's blurb again, for books Apple lacks (needs GOOGLE_BOOKS_KEY; book-blurbs-google.js).
//   5. Wikipedia's for any other book.
// No answer = the blurb the book had (its file's, or Open Library's). Answers are kept in the database: a hit for
// 90 days, a miss for 30. One lookup at a time, a few seconds apart; Apple's refusal (403/429) pauses the queue.
// Goodreads closed its API in 2020; Hardcover (a Goodreads-like site with an API) needs a token, not set up yet.
import { database } from './accounts.js';
import { booksConfig } from './books-config.js';
import { parseStandardEbooksSearch } from './book-sources.js';
import { pickRecord, titleForms, normTitle, byWriter } from './book-art.js';
import { englishBlurb } from './book-catalogue.js';
import { fromGoogleBooks } from './book-blurbs-google.js';

const UA = 'Lilin (self-hosted media server; book blurbs)';
const APPLE = process.env.BOOK_ART_API || 'https://itunes.apple.com/search';
const WIKI = process.env.BOOK_BLURB_WIKI || 'https://en.wikipedia.org/w/api.php';
const GAP = 3200;
const HIT_DAYS = 90, MISS_DAYS = 30;
const CLASSIC_BEFORE = 1960; // 1984 (1949) has Polish bilingual editions and plot-summary reprints on Apple
const MAX = 2400;

const lastName = (a) => String(a || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s-]/g, ' ').trim().split(/\s+/).pop() || '';
const english = (lang) => !lang || /^(?:en|eng|any)(?:[-_][a-z]+)?$/i.test(String(lang));
const sameTitle = (theirs, titles) => { const want = new Set(titles.flatMap(titleForms)); return titleForms(theirs).some((f) => want.has(f)); };

// Paragraphs of plain text from a bit of HTML.
export function plainParas(html) {
  return String(html || '').replace(/<br\s*\/?>\s*<br\s*\/?>/gi, '\n\n').replace(/<\/(?:p|div|h\d|li)>/gi, '\n\n').replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;|&#34;/g, '"').replace(/&#39;|&apos;|&#x27;/g, '’')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n\n');
}
// Cut at a paragraph (or sentence) end near MAX.
function trim(text) {
  const s = String(text || '').trim();
  if (s.length <= MAX) return s;
  const cut = s.slice(0, MAX);
  const at = Math.max(cut.lastIndexOf('\n\n'), cut.lastIndexOf('. ') + 1);
  return (at > MAX / 2 ? cut.slice(0, at) : cut).trim();
}

// ---------- Standard Ebooks ----------
// The book page's "Description" section, without the donation box that sits in it.
export function seDescription(html) {
  const sec = (String(html || '').match(/<section[^>]*id="description"[^>]*>([\s\S]*?)<\/section>/) || [])[1];
  if (!sec) return '';
  const body = sec.replace(/<aside[\s\S]*?<\/aside>/g, '').replace(/<h2[\s\S]*?<\/h2>/g, '');
  return plainParas(body);
}
async function fromStandardEbooks(titles, author) {
  const base = booksConfig().urls?.standardebooks || 'https://standardebooks.org';
  const u = new URL(`${base}/ebooks`);
  u.searchParams.set('query', [titles[0], author].filter(Boolean).join(' ').slice(0, 200));
  const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) return null;
  const hit = parseStandardEbooksSearch(await r.text(), base)
    .find((b) => sameTitle(b.title, titles) && (!lastName(author) || b.authors.some((a) => byWriter(lastName(a), author))));
  if (!hit) return null;
  const p = await fetch(`${base}/ebooks/${hit.id}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!p.ok) return null;
  const text = seDescription(await p.text())
    .split('\n\n').filter((x) => !/^Presented here is\b|^This (?:edition|ebook) /i.test(x)).join('\n\n')
    .replace(/\s*Presented here is [^.]+\.\s*$/, '');
  return text.length > 80 ? text : null;
}

// ---------- Wikipedia ----------
const WORK = /\b(?:novel|novella|novelette|book|short stor(?:y|ies)|story collection|collection|memoir|autobiography|biography|play|poem|epic|treatise|essays?|non-fiction|nonfiction|self-help|manga|graphic novel|fable|satire)\b/i;
const NOT_WORK = /\b(?:film|television|tv series|series or program|album|soundtrack|song|video game|musical|opera|episode|character)\b/i;
// The page that is this book: a written work by this writer, under this title ("The Stranger (Camus novel)").
export function pickWikiPage(pages, titles, author) {
  for (const p of pages || []) {
    const desc = String(p.description || '');
    if (!WORK.test(desc) || NOT_WORK.test(desc)) continue;
    if (!sameTitle(String(p.title || '').replace(/\s*\([^)]*\)\s*$/, ''), titles)) continue;
    if (!byWriter(`${desc} ${String(p.extract || '').slice(0, 400)}`, author)) continue;
    return p;
  }
  return null;
}
// The article's opening without its foreign spellings and pronunciations: "(French: L'Étranger [letʁɑ̃ʒe], lit. …)".
export function wikiLead(extract) {
  return String(extract || '').split(/\n+/).map((p) => p
    .replace(/\s*\((?:[^()]|\([^()]*\))*?(?:\b[A-Z][a-z]+(?: [a-z]+)?: |\blit\.|\bromanized\b|\bIPA\b|\bpronounced\b)(?:[^()]|\([^()]*\))*\)/g, '')
    .replace(/\s{2,}/g, ' ').replace(/\s+([,.;])/g, '$1').trim()).filter((p) => p.length > 40).slice(0, 3).join('\n\n');
}
const yearOf = (desc) => Number(String(desc || '').match(/^(?:c\.\s*)?(\d{3,4})s?\b/)?.[1]) || null;
async function wikiSearch(query, limit) {
  const u = new URL(WIKI);
  u.search = new URLSearchParams({ action: 'query', format: 'json', generator: 'search', gsrsearch: query.slice(0, 200),
    gsrlimit: String(limit), prop: 'description|extracts', exintro: '1', explaintext: '1', exlimit: String(limit), redirects: '1' }).toString();
  const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Wikipedia ${r.status}`); // not "no article": asked again next time
  return Object.values((await r.json())?.query?.pages || {}).sort((a, b) => a.index - b.index);
}
async function fromWikipedia(titles, author) {
  // Title and writer first; then the title alone, since a rare spelling of the writer ("Fiódor Dostoievski") sends
  // the search to his biography instead of the book (the page still has to name him, in any spelling).
  let p = pickWikiPage(await wikiSearch([titles[0], author].filter(Boolean).join(' '), 5), titles, author);
  if (!p && author) p = pickWikiPage(await wikiSearch(titles[0], 10), titles, author);
  if (!p) return null;
  const text = wikiLead(p.extract);
  return text.length > 80 ? { text, year: yearOf(p.description) } : null;
}

// ---------- Apple Books ----------
// Filler written by cheap reprints, not a publisher: '"The Stranger" (French: …) is a novel by Albert Camus, published
// in 1942. It is a compelling and existential work…', "This edition includes…", "a timeless classic".
export function fillerBlurb(text, title) {
  const s = String(text || '').trim();
  if (s.length < 80) return true;
  const head = s.slice(0, 260).toLowerCase();
  const t = normTitle(title);
  if (/^["“]?[^.]{0,160}?["”]?\s*(?:\([^)]*\)\s*)?(?:by [^.]{2,60} )?is an? (?:[\w-]+ ){0,4}(?:novel|novella|book|work|story|tale|collection|play|poem)\b[^.]*\b(?:by|written|published)\b/.test(head) && (!t || head.includes(t.split(' ')[0]))) return true;
  return /\b(?:this (?:edition|ebook|version) (?:includes|contains|is)|timeless classic|a must[- ]read for|explores themes of|the (?:story|novel|book|narrative) follows|bilingual|parallel text|in (?:polish|spanish|french|german|italian) and (?:in )?english|readers will (?:be )?(?:captivated|enthralled))\b/i.test(s.slice(0, 700));
}
async function fromApple(titles, author) {
  for (const country of ['us', 'gb']) {
    const u = new URL(APPLE);
    u.search = new URLSearchParams({ term: [titles[0], author].filter(Boolean).join(' ').slice(0, 200), media: 'ebook', entity: 'ebook', limit: '15', country }).toString();
    const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    if (r.status === 403 || r.status === 429) { pausedUntil = Date.now() + 5 * 60000; throw new Error('busy'); }
    if (!r.ok) return null;
    // The first matching edition with a real blurb (a classic has a dozen reprints; the publisher's is among them).
    let left = (await r.json()).results || [];
    for (let i = 0; i < 6; i++) {
      const rec = pickRecord(left, titles, author);
      if (!rec) break;
      const text = plainParas(rec.description);
      if (!fillerBlurb(text, titles[0]) && englishBlurb(text)) return text; // the US store sells Portuguese 1984s too
      left = left.filter((x) => x !== rec);
    }
    await new Promise((ok) => setTimeout(ok, GAP));
  }
  return null;
}

// The whole lookup. → { text, source } or null. Exported for maintenance sweeps.
export async function lookupBlurb(title, author, alt = null) {
  const titles = [title, alt].filter((x, i, a) => x && a.indexOf(x) === i);
  const se = await fromStandardEbooks(titles, author).catch(() => null);
  if (se) return { text: trim(se), source: 'standardebooks' };
  const wiki = await fromWikipedia(titles, author);
  if (wiki?.year && wiki.year < CLASSIC_BEFORE) return { text: trim(wiki.text), source: 'wikipedia' };
  const apple = await fromApple(titles, author);
  if (apple) return { text: trim(apple), source: 'apple' };
  const google = await fromGoogleBooks(titles, author).catch(() => null);
  if (google) return { text: trim(google), source: 'google' };
  return wiki ? { text: trim(wiki.text), source: 'wikipedia' } : null;
}

let ready = false;
const db = () => {
  const d = database();
  if (!ready) { d.exec('CREATE TABLE IF NOT EXISTS book_blurb (key TEXT PRIMARY KEY, text TEXT, source TEXT, at INTEGER NOT NULL)'); ready = true; }
  return d;
};
const off = () => process.env.BOOK_BLURBS === 'off' || !booksConfig().lookup;
const keyOf = (title, author) => `${normTitle(title)}|${lastName(author)}`;
// A blurb, null for "none found", undefined for "not asked yet" (or asked too long ago).
function known(key) {
  const row = db().prepare('SELECT text, at FROM book_blurb WHERE key = ?').get(key);
  if (!row) return undefined;
  if (Date.now() - row.at > (row.text ? HIT_DAYS : MISS_DAYS) * 86400000) return undefined;
  return row.text || null;
}

const queue = new Map(); // key → { title, author, alt, pri, waiters[] }
let running = false, pausedUntil = 0, lastAt = 0;
function run() {
  if (running) return;
  running = true;
  (async () => {
    while (queue.size) {
      const wait = Math.max(GAP - (Date.now() - lastAt), pausedUntil - Date.now(), 0);
      if (wait) await new Promise((r) => setTimeout(r, wait));
      let best = null;
      for (const e of queue) if (!best || e[1].pri > best[1].pri) best = e;
      const [key, job] = best;
      let got;
      try { got = await lookupBlurb(job.title, job.author, job.alt); }
      catch { if (Date.now() < pausedUntil) { lastAt = Date.now(); continue; } got = undefined; } // refused: again after the pause
      lastAt = Date.now();
      queue.delete(key);
      if (got !== undefined) db().prepare('INSERT INTO book_blurb (key, text, source, at) VALUES (?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET text = excluded.text, source = excluded.source, at = excluded.at')
        .run(key, got?.text || null, got?.source || null, Date.now());
      for (const w of job.waiters) w(got?.text || null);
    }
  })().catch(() => {}).finally(() => { running = false; });
}
function enqueue(title, author, alt, pri, waiter = null) {
  const key = keyOf(title, author);
  const job = queue.get(key);
  if (job) { job.pri = Math.max(job.pri, pri); if (waiter) job.waiters.push(waiter); }
  else {
    if (queue.size >= 300 && pri === 0) return;
    queue.set(key, { title, author, alt, pri, waiters: waiter ? [waiter] : [] });
  }
  run();
}

// For lists (Discover's front page): the better blurb if it's known, else null now and a lookup queued for later.
export function betterBlurb(title, author, lang, alt = null) {
  if (!title || !english(lang) || off()) return null;
  const got = known(keyOf(title, author));
  if (got === undefined) enqueue(title, author, alt, 0);
  return got || null;
}
// For a book's page: waits for the answer, but no longer than `wait` ms (the lookup finishes for next time).
export function findBlurb(title, author, lang, { alt = null, wait = 9000 } = {}) {
  if (!title || !english(lang) || off()) return Promise.resolve(null);
  const got = known(keyOf(title, author));
  if (got !== undefined) return Promise.resolve(got);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), wait);
    enqueue(title, author, alt, 2, (x) => { clearTimeout(t); resolve(x); });
  });
}
