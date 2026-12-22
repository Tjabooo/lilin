// Books → Discover: where books come from. The rest of Lilin only ever talks to an IBookSourceAdapter and only ever
// sees the standard book record below, so a source can be swapped (BOOK_PROVIDER) without touching anything else.
//
//   { id, title, authors[], description, cover_url, download_url, format }
//
// Built in, all legal and free:
//   GutendexProvider     Project Gutenberg's catalogue through Gutendex (https://gutendex.com): public-domain EPUB/TXT
//   OpenLibraryProvider  Open Library (https://openlibrary.org): metadata and covers for anything, and downloads only
//                        for public-domain scans the Internet Archive hands out to everyone (never lending copies)
//   CustomProvider       your own catalogue that answers in the standard record (docs/books.md has the contract)
//
// Every base URL comes from books-config.js (env), so a mirror or a self-hosted Gutendex works the same.
import { booksConfig } from './books-config.js';

const UA = 'Lilin (self-hosted media server; books)';
const FORMATS = ['epub', 'pdf', 'txt'];
const fail = (status, message) => Object.assign(new Error(message), { status });

// ---------- the standard record ----------

const httpUrl = (v, base = undefined) => {
  if (typeof v !== 'string' || !v.trim()) return null;
  try {
    const u = new URL(v.trim(), base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch { return null; }
};
// "application/epub+zip", "EPUB", ".epub" → "epub"; anything Lilin can't read → null.
export function formatOf(v) {
  const s = String(v ?? '').toLowerCase().trim().replace(/^\./, '');
  if (!s) return null;
  if (s === 'epub' || s.includes('epub')) return 'epub';
  if (s === 'pdf' || s.includes('pdf')) return 'pdf';
  if (s === 'txt' || s === 'text' || s.startsWith('text/plain')) return 'txt';
  return null;
}
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

// Anything a provider hands back, checked and trimmed into the standard record. null when there's no id or title.
export function toBookRecord(raw, base = undefined) {
  if (!raw || typeof raw !== 'object') return null;
  const id = raw.id == null ? '' : clean(raw.id, 200);
  const title = clean(raw.title, 500);
  if (!id || !title) return null;
  const authors = (Array.isArray(raw.authors) ? raw.authors : raw.authors ? [raw.authors] : [])
    .map((a) => clean(typeof a === 'object' && a ? a.name : a, 200)).filter(Boolean).slice(0, 12);
  const format = formatOf(raw.format);
  const download = httpUrl(raw.download_url, base);
  return {
    id,
    title,
    authors,
    description: String(raw.description ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 6000),
    cover_url: httpUrl(raw.cover_url, base),
    download_url: download && format ? download : null, // a file Lilin can't read isn't offered
    format: download && format ? format : null,
    // The edition's ISBNs when the source lists them (the LibGen wrapper does): Discover checks them against the book.
    ...isbnsOf(raw.isbns),
    ...(raw.series && typeof raw.series === 'string' ? { series: clean(raw.series, 200) } : {}),
  };
}
const isbnsOf = (list) => {
  const isbns = (Array.isArray(list) ? list : []).map((i) => String(i).replace(/[\s-]/g, '').toUpperCase()).filter((i) => /^(97[89]\d{10}|\d{9}[\dX])$/.test(i)).slice(0, 6);
  return isbns.length ? { isbns } : {};
};

// "Austen, Jane" → "Jane Austen" (Gutenberg lists authors surname first).
export const personName = (s) => {
  const m = String(s || '').match(/^([^,]+),\s*([^,]+)$/);
  return (m ? `${m[2]} ${m[1]}` : String(s || '')).trim();
};

// ---------- the interface ----------

/**
 * Every book source implements this. Results are always standard records (toBookRecord).
 * @typedef {{ id: string, title: string, authors: string[], description: string, cover_url: string|null,
 *             download_url: string|null, format: 'epub'|'pdf'|'txt'|null }} BookRecord
 * @typedef {{ results: BookRecord[], next: number|null }} BookPage
 * @typedef {{ book: BookRecord, format: string, filename: string, body: Buffer }} BookFile
 */
export class IBookSourceAdapter {
  /** @param {string} name short id ('gutendex') @param {string} label what people see ('Project Gutenberg') */
  constructor(name, label) {
    if (new.target === IBookSourceAdapter) throw new TypeError('IBookSourceAdapter is an interface: use a provider.');
    this.name = name;
    this.label = label;
  }
  /** Search, or with an empty query: what the source would put on its front page. @returns {Promise<BookPage>} */
  // eslint-disable-next-line no-unused-vars
  async search(query, { page = 1 } = {}) { throw fail(501, `${this.name}: search isn’t implemented.`); }
  /** One book, in full. @returns {Promise<BookRecord>} */
  // eslint-disable-next-line no-unused-vars
  async getBookDetails(id) { throw fail(501, `${this.name}: getBookDetails isn’t implemented.`); }
  /** The book's file, checked (format by its first bytes, size capped). @returns {Promise<BookFile>} */
  // eslint-disable-next-line no-unused-vars
  async downloadBook(id, { maxBytes } = {}) { throw fail(501, `${this.name}: downloadBook isn’t implemented.`); }
}
export const ADAPTER_METHODS = ['search', 'getBookDetails', 'downloadBook'];
export const isBookSource = (x) => Boolean(x) && ADAPTER_METHODS.every((m) => typeof x[m] === 'function');

// ---------- shared plumbing ----------

async function getJson(url, { headers = {}, timeout = 45000 } = {}) { // Gutendex can take half a minute
  let r;
  try { r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(timeout) }); }
  catch { throw fail(502, 'The book source isn’t answering. Try again in a bit.'); }
  if (r.status === 404) throw fail(404, 'The book source doesn’t have that book.');
  if (!r.ok) throw fail(502, `The book source answered ${r.status}.`);
  try { return await r.json(); } catch { throw fail(502, 'The book source sent something that isn’t a book list.'); }
}

// What a file is, from its first bytes: EPUB (a zip with the epub mimetype), PDF, plain text, or null.
export function sniffFormat(buf) {
  if (!buf || buf.length < 4) return null;
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return buf.subarray(0, 200).includes('application/epub+zip') ? 'epub' : 'zip';
  if (buf.subarray(0, 1024).includes('%PDF-')) return 'pdf';
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) return 'txt'; // UTF-16 text (Notepad's "Unicode")
  const head = buf.subarray(0, 8192);
  if (head.includes(0)) return null; // binary
  return 'txt';
}

// An EPUB zipped by hand doesn't start with its mimetype, so its first bytes only say "zip": the file list inside every
// EPUB has META-INF/container.xml. buf: the whole file.
export const isLooseEpub = (buf) => sniffFormat(buf) === 'zip' && buf.includes('META-INF/container.xml');

// Downloads a book's file with a size cap; the format comes from the bytes, not the URL.
const STALL_MS = 40000;
export async function fetchBookFile(book, { maxBytes = 100 * 1024 * 1024, headers = {} } = {}) {
  if (!book?.download_url) throw fail(404, 'That book has no file Lilin can download.');
  // A mirror that stops sending is given up on after STALL_MS without a byte (the next copy is tried), a slow one
  // that keeps sending gets up to 6 minutes. Before the first byte, the same 6 minutes: the LibGen wrapper fetches the
  // whole file first, trying up to three mirrors itself, so a slow mirror means a long silence here (12-17: Sapiens
  // arrived at the wrapper after 4 min 10 s, just after Lilin had given up on it at 4 minutes).
  const stop = new AbortController();
  let stall = setTimeout(() => stop.abort(), 360000);
  const total = setTimeout(() => stop.abort(), 360000);
  const chunks = [];
  try {
    let r;
    try { r = await fetch(book.download_url, { headers: { 'User-Agent': UA, ...headers }, redirect: 'follow', signal: stop.signal }); }
    catch { throw fail(502, 'The book’s file didn’t download. Try again in a bit.'); }
    if (!r.ok || !r.body) throw fail(502, `The book’s file didn’t download (${r.status}).`);
    if (Number(r.headers.get('content-length')) > maxBytes) throw fail(413, 'That book is larger than this server allows (BOOKS_MAX_MB).');
    let size = 0;
    try {
      for await (const c of r.body) {
        clearTimeout(stall);
        stall = setTimeout(() => stop.abort(), STALL_MS);
        size += c.length;
        if (size > maxBytes) throw fail(413, 'That book is larger than this server allows (BOOKS_MAX_MB).');
        chunks.push(c);
      }
    } catch (e) { if (e.status) throw e; throw fail(502, 'The book’s file stopped downloading. Try again in a bit.'); }
  } finally { clearTimeout(stall); clearTimeout(total); }
  const body = Buffer.concat(chunks);
  const format = isLooseEpub(body) ? 'epub' : sniffFormat(body);
  if (!FORMATS.includes(format)) throw fail(502, 'The book source sent a file that isn’t an EPUB, PDF or text.');
  const base = [book.authors[0], book.title].filter(Boolean).join(' - ');
  return { book, format, filename: `${base || 'Book'}.${format}`, body };
}

// ---------- Gutendex (Project Gutenberg) ----------

export class GutendexProvider extends IBookSourceAdapter {
  constructor({ baseUrl = 'https://gutendex.com', langs = ['en'] } = {}) {
    super('gutendex', 'Project Gutenberg');
    this.base = baseUrl;
    this.langs = langs;
  }
  // A Gutendex book → the standard record. Only books Gutenberg marks out of copyright get a file.
  static toRecord(b) {
    const f = b?.formats || {};
    const pick = (...types) => types.map((t) => Object.entries(f).find(([k, v]) => k.toLowerCase().startsWith(t) && typeof v === 'string' && !/\.zip$/i.test(v))).find(Boolean);
    const file = b?.copyright === true ? null : pick('application/epub+zip', 'text/plain; charset=utf-8', 'text/plain; charset=us-ascii', 'text/plain');
    const subjects = (b?.subjects || []).slice(0, 4).join(' · ');
    return toBookRecord({
      id: b?.id,
      title: b?.title,
      authors: (b?.authors || []).map((a) => personName(a?.name)),
      description: (b?.summaries || [])[0] || subjects,
      cover_url: f['image/jpeg'] || null,
      download_url: file?.[1] || null,
      format: file?.[0] || null,
    });
  }
  async search(query, { page = 1, lang = null } = {}) {
    const u = new URL(`${this.base}/books/`);
    const q = String(query || '').trim().slice(0, 200);
    if (q) u.searchParams.set('search', q); // no query: Gutendex lists by popularity
    const langs = lang && /^[a-z]{2}$/.test(lang) ? [lang] : this.langs;
    if (langs.length) u.searchParams.set('languages', langs.join(','));
    if (page > 1) u.searchParams.set('page', String(page));
    const d = await getJson(u.href, { timeout: 90000 });
    return { results: (d.results || []).map(GutendexProvider.toRecord).filter(Boolean), next: d.next ? page + 1 : null };
  }
  async getBookDetails(id) {
    if (!/^\d{1,9}$/.test(String(id))) throw fail(400, 'That isn’t a Project Gutenberg book.');
    const rec = GutendexProvider.toRecord(await getJson(`${this.base}/books/${id}/`, { timeout: 90000 }));
    if (!rec) throw fail(404, 'The book source doesn’t have that book.');
    return rec;
  }
  async downloadBook(id, { maxBytes } = {}) {
    return fetchBookFile(await this.getBookDetails(id), { maxBytes });
  }
}

// ---------- Project Gutenberg itself (classics) ----------
// gutenberg.org's own OPDS search answers in half a second (Gutendex can take a minute), and its EPUBs are clean,
// proofread texts. Discover asks it first for books old enough to be out of copyright, whatever BOOK_PROVIDER is,
// so Frankenstein comes from Gutenberg rather than as a stranger's OCR scan from the custom catalogue.
const xmlText = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
export function parseGutenbergOpds(xml, base = 'https://www.gutenberg.org') {
  const out = [];
  for (const [, e] of String(xml || '').matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const id = (e.match(/<id>[^<]*\/ebooks\/(\d{1,9})\.opds<\/id>/) || [])[1];
    if (!id) continue; // "Sort by…" and other navigation entries
    const title = xmlText((e.match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
    const by = xmlText((e.match(/<content[^>]*>([\s\S]*?)<\/content>/) || [])[1]);
    const rec = toBookRecord({ id, title, authors: by ? by.split(/;\s*/).map(personName) : [],
      cover_url: `${base}/cache/epub/${id}/pg${id}.cover.medium.jpg`, download_url: `${base}/ebooks/${id}.epub3.images`, format: 'epub' });
    if (rec) out.push(rec);
  }
  return out;
}
export class GutenbergProvider extends IBookSourceAdapter {
  constructor({ baseUrl = 'https://www.gutenberg.org' } = {}) {
    super('gutenberg', 'Project Gutenberg');
    this.base = baseUrl;
  }
  async search(query, { lang = null } = {}) {
    // NFC: Open Library's titles can come decomposed ("Ro\u0308da rummet"), which Gutenberg's search doesn't match.
    const q = String(query || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!q) return { results: [], next: null };
    const u = new URL(`${this.base}/ebooks/search.opds/`);
    u.searchParams.set('query', lang && /^[a-z]{2}$/.test(lang) ? `${q} l.${lang}` : q);
    let r;
    try { r = await fetch(u.href, { headers: { 'User-Agent': UA, Accept: 'application/atom+xml' }, signal: AbortSignal.timeout(15000) }); }
    catch { throw fail(502, 'Project Gutenberg isn’t answering. Try again in a bit.'); }
    if (!r.ok) throw fail(502, `Project Gutenberg answered ${r.status}.`);
    return { results: parseGutenbergOpds(await r.text(), this.base), next: null };
  }
  async getBookDetails(id) {
    if (!/^\d{1,9}$/.test(String(id))) throw fail(400, 'That isn’t a Project Gutenberg book.');
    return toBookRecord({ id: String(id), title: `Project Gutenberg #${id}`, download_url: `${this.base}/ebooks/${id}.epub3.images`, format: 'epub' });
  }
  async downloadBook(id, { maxBytes } = {}) {
    return fetchBookFile(await this.getBookDetails(id), { maxBytes });
  }
}

// ---------- Planet eBook (classics, typeset) ----------
// planetebook.com: ~80 classics (Austen, Dickens, Orwell, Dostoevsky…) as carefully typeset EPUBs with real chapter
// lists; ebi's pick (2026-12-16). Asked before Gutenberg for English. The whole list is one page: fetched once a day
// and searched here. The files carry a title but no writer; the listing's writer stands for it (books.js).
// "Christmas Carol, A" → "A Christmas Carol".
const unInvert = (t) => t.replace(/^(.+),\s*(A|An|The)$/i, '$2 $1');
export function parsePlanetEbookList(html) {
  const out = new Map();
  for (const [, slug, t, by] of String(html || '').matchAll(/href="(?:https?:\/\/www\.planetebook\.com)?\/([a-z0-9-]{1,120})\/">([^<]{1,300})<\/a>\s*<br\s*\/?>\s*by\s+([^<]{1,200})/g)) {
    if (out.has(slug)) continue;
    const title = unInvert(xmlText(t).replace(/\s+/g, ' ').trim());
    const authors = xmlText(by).split(/\s*(?:&|\band\b)\s*/).map((a) => a.trim()).filter(Boolean);
    if (title) out.set(slug, { slug, title, authors });
  }
  return [...out.values()];
}
export class PlanetEbookProvider extends IBookSourceAdapter {
  constructor({ baseUrl = 'https://www.planetebook.com' } = {}) {
    super('planetebook', 'Planet eBook');
    this.base = baseUrl;
    this.list = null; // { at, books }
  }
  catalogue() {
    if (this.list && Date.now() - this.list.at < 24 * 3600e3) return Promise.resolve(this.list.books);
    // Down: said at once for a few minutes, not after another 20 s wait for every search of every book looked up.
    if (this.down && Date.now() - this.down.at < 5 * 60e3) return this.list ? Promise.resolve(this.list.books) : Promise.reject(this.down.err);
    this.asking ||= (async () => {
      let r;
      try { r = await fetch(`${this.base}/ebooks/`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) }); }
      catch { throw fail(502, 'Planet eBook isn’t answering. Try again in a bit.'); }
      if (!r.ok) throw fail(502, `Planet eBook answered ${r.status}.`);
      const books = parsePlanetEbookList(await r.text());
      if (books.length) this.list = { at: Date.now(), books };
      this.down = null;
      return books;
    })().catch((err) => { this.down = { at: Date.now(), err }; if (this.list) return this.list.books; throw err; })
      .finally(() => { this.asking = null; });
    return this.asking;
  }
  record(b) {
    return toBookRecord({ id: b.slug, title: b.title, authors: b.authors, download_url: `${this.base}/free-ebooks/${b.slug}.epub`, format: 'epub' });
  }
  async search(query, { lang = null } = {}) {
    if (lang && lang !== 'en') return { results: [], next: null };
    return { results: listSearch(await this.catalogue(), query).map((b) => this.record(b)).filter(Boolean), next: null };
  }
  async getBookDetails(id) {
    if (!/^[a-z0-9-]{1,120}$/.test(String(id))) throw fail(400, 'That isn’t a Planet eBook book.');
    const b = (await this.catalogue().catch(() => [])).find((x) => x.slug === id) || { slug: String(id), title: `Planet eBook ${id}`, authors: [] };
    return this.record(b);
  }
  async downloadBook(id, { maxBytes } = {}) {
    return fetchBookFile(await this.getBookDetails(id), { maxBytes });
  }
}

// ---------- Standard Ebooks (classics, proofread and typeset) ----------
// standardebooks.org: public-domain books re-edited with real chapters, a proper cover and clean metadata; the best
// copy of an old English book there is (ebi, 2026-12-16). Searched through its own site search. A download first
// answers with a thank-you page that moves on to the file a moment later: that move is followed, like a browser does.
export function parseStandardEbooksSearch(html, base = 'https://standardebooks.org') {
  const out = [];
  const parts = String(html || '').split(/<li typeof="schema:Book"/).slice(1);
  for (const part of parts) {
    const about = (part.match(/^\s*about="(\/ebooks\/[a-z0-9-]+(?:\/[a-z0-9-]+){1,4})"/) || [])[1];
    if (!about) continue;
    const chunk = part.split('</li>')[0];
    // Still under copyright (1984 is "public domain in 19 years"): listed with a blank cover and no file.
    if (/^[^>]*class="[^"]*\bnot-pd\b/.test(part) || chunk.includes('placeholder-cover')) continue;
    const names = [...chunk.matchAll(/<span property="schema:name">([^<]{1,300})<\/span>/g)].map((m) => xmlText(m[1]));
    if (!names.length) continue;
    const slug = about.slice('/ebooks/'.length);
    const cover = (chunk.match(/<img src="(\/images\/covers\/[^"]+\.jpg)"/) || [])[1];
    const rec = toBookRecord({ id: slug, title: names[0], authors: names.slice(1),
      cover_url: cover ? `${base}${cover}` : null, download_url: `${base}${about}/downloads/${slug.replace(/\//g, '_')}.epub`, format: 'epub' });
    if (rec) out.push(rec);
  }
  return out;
}
export class StandardEbooksProvider extends IBookSourceAdapter {
  constructor({ baseUrl = 'https://standardebooks.org' } = {}) {
    super('standardebooks', 'Standard Ebooks');
    this.base = baseUrl;
  }
  async search(query, { lang = null } = {}) {
    if (lang && lang !== 'en') return { results: [], next: null };
    const q = String(query || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!q) return { results: [], next: null };
    const u = new URL(`${this.base}/ebooks`);
    u.searchParams.set('query', q);
    let r;
    try { r = await fetch(u.href, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) }); }
    catch { throw fail(502, 'Standard Ebooks isn’t answering. Try again in a bit.'); }
    if (!r.ok) throw fail(502, `Standard Ebooks answered ${r.status}.`);
    return { results: parseStandardEbooksSearch(await r.text(), this.base), next: null };
  }
  async getBookDetails(id) {
    if (!/^[a-z0-9-]+(?:\/[a-z0-9-]+){1,4}$/.test(String(id))) throw fail(400, 'That isn’t a Standard Ebooks book.');
    return toBookRecord({ id: String(id), title: `Standard Ebooks ${id}`, download_url: `${this.base}/ebooks/${id}/downloads/${String(id).replace(/\//g, '_')}.epub`, format: 'epub' });
  }
  async downloadBook(id, { maxBytes } = {}) {
    const rec = await this.getBookDetails(id);
    let r;
    try { r = await fetch(rec.download_url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) }); }
    catch { throw fail(502, 'Standard Ebooks isn’t answering. Try again in a bit.'); }
    if (!r.ok) throw fail(502, `Standard Ebooks answered ${r.status}.`);
    if (!/html/i.test(r.headers.get('content-type') || '')) return fetchBookFile(rec, { maxBytes });
    const next = ((await r.text()).match(/http-equiv="refresh"\s+content="\d+;\s*url=([^"]+download-token=[^"]+)"/) || [])[1];
    if (!next) throw fail(502, 'Standard Ebooks didn’t hand over the file.');
    return fetchBookFile({ ...rec, download_url: new URL(next.replace(/&amp;/g, '&'), rec.download_url).href }, { maxBytes });
  }
}

// ---------- Global Grey (classics, mostly philosophy, religion, history) ----------
// globalgreyebooks.com: ~600 hand-made EPUBs, strong on the older non-fiction (Meditations, The Art of War, Plato).
// No search of its own (it sends you to Google): its sitemap lists every book as
// online-ebooks/<writer>[_<writer>]_<title>_complete-text.html, and the file is ebooks/<writer>_<title>.epub. Titles
// and writers come from those slugs ("Art of War" / "Sun Tzu"); the file itself carries the real ones.
const slugWords = (s) => s.split('-').filter(Boolean).map((w) => (w.length > 2 || /^(of|in|on|to|at|by|an|a)$/.test(w) ? w : w.toUpperCase()))
  .map((w, i) => (i && /^(of|in|on|to|at|by|and|the|an|a|for|with|from)$/.test(w) ? w : w[0].toUpperCase() + w.slice(1))).join(' ');
export function parseGlobalGreySitemap(xml) {
  const out = new Map();
  for (const [, slug] of String(xml || '').matchAll(/<loc>[^<]*\/online-ebooks\/([a-z0-9_-]{1,200})_complete-text\.html<\/loc>/g)) {
    const bits = slug.split('_');
    if (bits.length < 2 || out.has(slug)) continue;
    out.set(slug, { slug, title: slugWords(bits[bits.length - 1]), authors: bits.slice(0, -1).map(slugWords) });
  }
  return [...out.values()];
}
const listFold = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Every word of the query in the title or writer (so "1984 Orwell" and "Crime and Punishment" both find theirs).
const listSearch = (books, query) => {
  const words = listFold(query).split(' ').filter((w) => (w.length > 1 || /\d/.test(w)) && !/^(the|an?)$/.test(w));
  if (!words.length) return [];
  return books.filter((b) => {
    const hay = ` ${listFold(`${b.title} ${b.authors.join(' ')}`)} `;
    return words.every((w) => hay.includes(` ${w} `));
  });
};
export class GlobalGreyProvider extends IBookSourceAdapter {
  constructor({ baseUrl = 'https://www.globalgreyebooks.com' } = {}) {
    super('globalgrey', 'Global Grey');
    this.base = baseUrl;
    this.list = null; // { at, books }
  }
  catalogue() {
    if (this.list && Date.now() - this.list.at < 24 * 3600e3) return Promise.resolve(this.list.books);
    // Down: said at once for a few minutes, not after another 20 s wait for every search of every book looked up.
    if (this.down && Date.now() - this.down.at < 5 * 60e3) return this.list ? Promise.resolve(this.list.books) : Promise.reject(this.down.err);
    this.asking ||= (async () => {
      let r;
      try { r = await fetch(`${this.base}/sitemap.xml`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) }); }
      catch { throw fail(502, 'Global Grey isn’t answering. Try again in a bit.'); }
      if (!r.ok) throw fail(502, `Global Grey answered ${r.status}.`);
      const books = parseGlobalGreySitemap(await r.text());
      if (books.length) this.list = { at: Date.now(), books };
      this.down = null;
      return books;
    })().catch((err) => { this.down = { at: Date.now(), err }; if (this.list) return this.list.books; throw err; })
      .finally(() => { this.asking = null; });
    return this.asking;
  }
  record(b) {
    return toBookRecord({ id: b.slug, title: b.title, authors: b.authors, download_url: `${this.base}/ebooks/${b.slug}.epub`, format: 'epub' });
  }
  async search(query, { lang = null } = {}) {
    if (lang && lang !== 'en') return { results: [], next: null };
    return { results: listSearch(await this.catalogue(), query).map((b) => this.record(b)).filter(Boolean), next: null };
  }
  async getBookDetails(id) {
    if (!/^[a-z0-9_-]{1,200}$/.test(String(id))) throw fail(400, 'That isn’t a Global Grey book.');
    const b = (await this.catalogue().catch(() => [])).find((x) => x.slug === id) || { slug: String(id), title: `Global Grey ${id}`, authors: [] };
    return this.record(b);
  }
  async downloadBook(id, { maxBytes } = {}) {
    return fetchBookFile(await this.getBookDetails(id), { maxBytes });
  }
}

// ---------- Open Library ----------

const OL_FIELDS = 'key,title,author_name,cover_i,first_sentence,ebook_access,ia,first_publish_year';
// Open Library's first sentences come from every edition, in any language: the first one in plain English letters.
export const plainSentence = (list) => (Array.isArray(list) ? list : list ? [list] : []).find((s) => typeof s === 'string' && /^[\x20-\x7e‘’“”—–…\s]+$/.test(s)) || '';
export class OpenLibraryProvider extends IBookSourceAdapter {
  constructor({ baseUrl = 'https://openlibrary.org', coversUrl = 'https://covers.openlibrary.org', archiveUrl = 'https://archive.org' } = {}) {
    super('openlibrary', 'Open Library');
    this.base = baseUrl;
    this.covers = coversUrl;
    this.archive = archiveUrl;
  }
  coverUrl(coverId, size = 'L') { return coverId ? `${this.covers}/b/id/${coverId}-${size}.jpg` : null; }
  // A search hit → the standard record. A public-domain scan gets a tentative PDF link; getBookDetails finds the
  // exact file (EPUB first) on a copy the Internet Archive gives to everyone.
  toRecord(d) {
    const ia = d?.ebook_access === 'public' && Array.isArray(d.ia) && d.ia.find((x) => /^[\w.-]{1,100}$/.test(x));
    return toBookRecord({
      id: String(d?.key || '').replace(/^\/works\//, ''),
      title: d?.title,
      authors: d?.author_name || [],
      description: plainSentence(d?.first_sentence),
      cover_url: this.coverUrl(d?.cover_i),
      download_url: ia ? `${this.archive}/download/${ia}/${ia}.pdf` : null,
      format: ia ? 'pdf' : null,
    });
  }
  async searchDocs(q, { page = 1, limit = 24 } = {}) {
    const u = new URL(`${this.base}/search.json`);
    u.searchParams.set('q', q);
    u.searchParams.set('fields', OL_FIELDS);
    u.searchParams.set('limit', String(limit));
    if (page > 1) u.searchParams.set('page', String(page));
    return getJson(u.href);
  }
  async search(query, { page = 1 } = {}) {
    const q = String(query || '').trim().slice(0, 200);
    // No query: the most-read books anyone may download.
    const d = await this.searchDocs(q || 'ebook_access:public', { page });
    const results = (d.docs || []).map((x) => this.toRecord(x)).filter(Boolean);
    return { results, next: (d.numFound || 0) > page * 24 ? page + 1 : null };
  }
  // A public scan's best file: EPUB, else a text PDF, on a copy that isn't lending-only (or encrypted).
  async freeFile(iaIds) {
    for (const ia of iaIds.slice(0, 6)) {
      if (!/^[\w.-]{1,100}$/.test(ia)) continue;
      const m = await getJson(`${this.archive}/metadata/${ia}`, { timeout: 20000 }).catch(() => null);
      if (!m || String(m.metadata?.['access-restricted-item']) === 'true') continue;
      const files = (m.files || []).filter((f) => !/_(?:lcp|encrypted)\./i.test(f.name || '') && !/encrypted/i.test(f.format || ''));
      const pick = files.find((f) => f.format === 'EPUB' || /\.epub$/i.test(f.name)) || files.find((f) => f.format === 'Text PDF' || /\.pdf$/i.test(f.name));
      if (pick) return { url: `${this.archive}/download/${encodeURIComponent(ia)}/${pick.name.split('/').map(encodeURIComponent).join('/')}`, format: formatOf(pick.name) };
    }
    return null;
  }
  async getBookDetails(id) {
    const key = String(id || '');
    if (!/^OL\d{1,12}W$/.test(key)) throw fail(400, 'That isn’t an Open Library book.');
    const [work, hit] = await Promise.all([
      getJson(`${this.base}/works/${key}.json`),
      this.searchDocs(`key:/works/${key}`, { limit: 1 }).then((d) => d.docs?.[0] || null).catch(() => null),
    ]);
    let authors = hit?.author_name || [];
    if (!authors.length && Array.isArray(work.authors)) {
      const keys = work.authors.map((a) => a?.author?.key).filter((k) => /^\/authors\/OL\d+A$/.test(k)).slice(0, 3);
      authors = (await Promise.all(keys.map((k) => getJson(`${this.base}${k}.json`).then((a) => a.name).catch(() => null)))).filter(Boolean);
    }
    const description = typeof work.description === 'string' ? work.description : work.description?.value || plainSentence(hit?.first_sentence);
    const file = hit?.ebook_access === 'public' && Array.isArray(hit.ia) ? await this.freeFile(hit.ia) : null;
    const rec = toBookRecord({
      id: key, title: work.title || hit?.title, authors,
      description: description.replace(/\(\[source\]\[\d+\]\)|\[\d+\]: \S+/g, '').trim(),
      cover_url: this.coverUrl((work.covers || []).find((c) => c > 0) || hit?.cover_i),
      download_url: file?.url || null, format: file?.format || null,
    });
    if (!rec) throw fail(404, 'The book source doesn’t have that book.');
    return rec;
  }
  async downloadBook(id, { maxBytes } = {}) {
    return fetchBookFile(await this.getBookDetails(id), { maxBytes });
  }
  // Not part of the interface: a cover and a blurb for a file in the library that came without them.
  async lookup(title, author = '') {
    const q = [`title:(${String(title).replace(/[():"]/g, ' ').trim()})`, author && `author:(${String(author).replace(/[():"]/g, ' ').trim()})`].filter(Boolean).join(' ');
    const d = await this.searchDocs(q, { limit: 1 });
    const hit = d.docs?.[0];
    if (!hit) return null;
    const id = String(hit.key || '').replace(/^\/works\//, '');
    const work = /^OL\d{1,12}W$/.test(id) ? await getJson(`${this.base}/works/${id}.json`, { timeout: 20000 }).catch(() => null) : null;
    const blurb = typeof work?.description === 'string' ? work.description : work?.description?.value || '';
    return { cover_url: this.coverUrl(hit.cover_i), description: blurb.replace(/\(\[source\]\[\d+\]\)|\[\d+\]: \S+/g, '').trim(), id };
  }
}

// ---------- your own catalogue ----------
// GET {base}/search?q=…&page=N    → [record…] or { results: [record…], next }
// GET {base}/books/{id}           → record
// GET record.download_url         → the file (relative URLs are taken from {base})
// CUSTOM_PROVIDER_API_KEY goes along as a Bearer token, but only to {base}'s own origin.
export class CustomProvider extends IBookSourceAdapter {
  constructor({ baseUrl, apiKey = null, label = 'the catalogue' } = {}) {
    super('custom', label);
    if (!baseUrl) throw new Error('CustomProvider needs CUSTOM_PROVIDER_BASE_URL.');
    this.base = baseUrl;
    this.key = apiKey;
  }
  auth(url) {
    if (!this.key) return {};
    try { return new URL(url).origin === new URL(this.base).origin ? { Authorization: `Bearer ${this.key}` } : {}; } catch { return {}; }
  }
  // lang: the reading language Discover asks for ('sv'), passed on as ?lang= for catalogues that understand it.
  async search(query, { page = 1, lang = null } = {}) {
    const u = new URL(`${this.base}/search`);
    u.searchParams.set('q', String(query || '').normalize('NFC').trim().slice(0, 200));
    if (page > 1) u.searchParams.set('page', String(page));
    if (lang && (lang === 'any' || /^[a-z]{2}$/.test(lang))) u.searchParams.set('lang', lang);
    const d = await getJson(u.href, { headers: this.auth(u.href), timeout: 150000 }); // scraping catalogues can be slow (the LibGen wrapper tries up to five mirrors)
    const list = Array.isArray(d) ? d : Array.isArray(d?.results) ? d.results : [];
    const next = Array.isArray(d) ? null : d?.next ? page + 1 : null;
    return { results: list.map((x) => toBookRecord(x, `${this.base}/`)).filter(Boolean), next };
  }
  async getBookDetails(id) {
    const url = `${this.base}/books/${encodeURIComponent(String(id))}`;
    const rec = toBookRecord(await getJson(url, { headers: this.auth(url) }), `${this.base}/`);
    if (!rec) throw fail(502, 'The book source sent a book without an id or title.');
    return rec;
  }
  async downloadBook(id, { maxBytes } = {}) {
    const book = await this.getBookDetails(id);
    return fetchBookFile(book, { maxBytes, headers: book.download_url ? this.auth(book.download_url) : {} });
  }
}

// ---------- picking one ----------

export function createBookSource(name, cfg = booksConfig()) {
  if (name === 'openlibrary') return new OpenLibraryProvider({ baseUrl: cfg.urls.openlibrary, coversUrl: cfg.urls.covers, archiveUrl: cfg.urls.archive });
  if (name === 'custom' && cfg.urls.custom) return new CustomProvider({ baseUrl: cfg.urls.custom, apiKey: cfg.customKey });
  return new GutendexProvider({ baseUrl: cfg.urls.gutendex, langs: cfg.langs });
}
// The source Discover uses (BOOK_PROVIDER), rebuilt when the settings change.
let active = null;
let activeKey = '';
export function activeSource(cfg = booksConfig()) {
  const key = JSON.stringify([cfg.provider, cfg.urls, cfg.customKey, cfg.langs]);
  if (!active || key !== activeKey) {
    const src = createBookSource(cfg.provider, cfg);
    if (!isBookSource(src)) throw new Error(`${cfg.provider} isn’t a book source.`);
    active = src; activeKey = key;
  }
  return active;
}
// Open Library for covers and blurbs of files that came without them, whatever Discover uses.
export const metadataSource = (cfg = booksConfig()) => new OpenLibraryProvider({ baseUrl: cfg.urls.openlibrary, coversUrl: cfg.urls.covers, archiveUrl: cfg.urls.archive });
// Project Gutenberg for out-of-copyright books, tried before BOOK_PROVIDER (BOOKS_CLASSICS=off skips it).
export const classicsSource = (cfg = booksConfig()) => (cfg.classics && cfg.urls.gutenberg ? new GutenbergProvider({ baseUrl: cfg.urls.gutenberg }) : null);
// The typeset English classics, best first: Standard Ebooks, Planet eBook, Global Grey; all before Gutenberg and
// BOOK_PROVIDER (BOOKS_CLASSICS=off skips them too). One instance each: the list ones keep the day's list.
const shelfSources = new Map();
export function typesetSources(cfg = booksConfig()) {
  if (!cfg.classics) return [];
  const make = { standardebooks: StandardEbooksProvider, planetebook: PlanetEbookProvider, globalgrey: GlobalGreyProvider };
  return Object.entries(make).filter(([k]) => cfg.urls[k]).map(([k, Cls]) => {
    const have = shelfSources.get(k);
    if (have && have.base === cfg.urls[k]) return have;
    const src = new Cls({ baseUrl: cfg.urls[k] });
    shelfSources.set(k, src);
    return src;
  });
}
export const planetSource = (cfg = booksConfig()) => typesetSources(cfg).find((x) => x.name === 'planetebook') || null;
