// Books: the Books tab's library, reader data and Discover (public/books.js draws it; docs/books.md explains it).
//
// The library is a watched folder (BOOKS_DIR, ./Books by default): every EPUB, PDF and TXT file in it, at any depth,
// is a book. It's scanned at start, whenever the folder changes (fs.watch) and every 15 minutes; a file's title,
// authors, blurb, chapters and cover are read from the file itself, and Open Library fills in a cover and a blurb
// for files without (BOOKS_LOOKUP). People add books by dropping files in the folder, by uploading them from the
// page (they land in BOOKS_DIR/Uploads) or from Discover, which asks the active book source (book-sources.js, an
// IBookSourceAdapter picked by BOOK_PROVIDER) and saves the file in BOOKS_DIR/<source name>.
//
// Everyone's place in every book (chapter, how far down it, percent) lives in Lilin's database, per person.
//
// Libraries are per person: book_shelf says whose library a book is in. A file is stored once however many people
// add it (Discover, an upload of the same bytes); each of them gets it on their own shelf. Removing a book takes it
// off your shelf; the file goes when nobody has it any more. Files dropped straight into the folder (no one added
// them) go on the owners' shelves.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { database, listUsers } from './accounts.js';
import { booksConfig } from './books-config.js';
import { activeSource, classicsSource, isLooseEpub, metadataSource, sniffFormat, typesetSources } from './book-sources.js';
import * as catalogue from './book-catalogue.js';
import { checkMeta, checkPdf, copyQuality, epubParts, epubText, textLanguage, wordCount } from './book-check.js';
import { betterCover, findCover } from './book-art.js';
import { betterBlurb, findBlurb } from './book-blurbs.js';
import { PICTURE_HEADERS } from './send-file.js';
import { readsInTime } from './book-preflight.js';
import { parseEpub, splitEpub, contentsWords, parseText, parsePdf, chapterHtml, chapterStyles, inlineClassStyles, textChapterHtml, imageSize, joinPath, nameFromFile, usableTitle } from './book-files.js';
import { chapterPositions } from '../public/book-contents.js';
import { foldText, searchTexts } from '../public/book-text.js';
import { cleanChapter, isTypeset } from './book-clean.js';
import { scanRepairOf } from './book-scan.js';
import { forgetReady, initReady, readReady, writeReady } from './book-ready.js';
import { shrink } from './manga.js';
import { markDone, unmarkDone } from './reading.js';

const MIN = 60000;
const HOUR = 60 * MIN;
const EXTS = new Set(['.epub', '.pdf', '.txt']);
const fail = (status, message) => Object.assign(new Error(message), { status });

export const enabled = () => booksConfig().enabled;
// May this person use the Books tab? Everyone signed in, unless BOOKS_EMAILS names who.
export const allowed = (user) => {
  const { emails } = booksConfig();
  return Boolean(user?.id) && (!emails.length || Boolean(user.email && emails.includes(String(user.email).toLowerCase())));
};
export const canUpload = (user) => {
  const { upload } = booksConfig();
  return upload !== 'off' && Boolean(user?.id) && !user.restricted && (upload === 'everyone' || Boolean(user.isOwner));
};
// May this person take the book out of their library? Anyone who has it there.
const canDelete = (user, row) => Boolean(user?.id) && shelfIds(user).has(row.id);

// A blurb worth showing: not a book source's listing line ("Format: EPUB | Size: 2 MB | Language: English"),
// without a leading "SUMMARY:" some files carry.
export const blurbOf = (s) => {
  const t = String(s || '').trim().replace(/^summary\s*:\s*/i, '');
  if (/^format\s*:\s*\w+\s*\|/i.test(t)) return '';
  // A store's review pasted in for a blurb ("Amazon.com Review", "From Publishers Weekly", "Starred Review"): what a
  // critic thought, not what the book is about (library sweep 12-17).
  if (/^(?:<[^>]+>\s*)*(?:from\s+)?(?:amazon\.com\s+review|amazon\s+review|publishers\s+weekly|kirkus(?:\s+reviews?)?|library\s+journal|school\s+library\s+journal|booklist|starred\s+review|editorial\s+reviews?)\b/i.test(t)) return '';
  return t;
};

// ---------- database ----------

let ready = false;
const db = () => {
  const d = database();
  if (!ready) {
    d.exec(`
      CREATE TABLE IF NOT EXISTS books (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL UNIQUE, size INTEGER NOT NULL,
        mtime INTEGER NOT NULL, format TEXT NOT NULL, title TEXT NOT NULL, authors TEXT NOT NULL DEFAULT '[]',
        description TEXT NOT NULL DEFAULT '', language TEXT, parts INTEGER NOT NULL DEFAULT 0,
        has_cover INTEGER NOT NULL DEFAULT 0, cover_url TEXT, looked INTEGER NOT NULL DEFAULT 0,
        source TEXT, source_id TEXT, added_by INTEGER, added_at INTEGER NOT NULL, broken INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS books_source ON books (source, source_id);
      CREATE TABLE IF NOT EXISTS book_progress (user_id INTEGER NOT NULL, book_id INTEGER NOT NULL, chapter INTEGER NOT NULL DEFAULT 0,
        pos REAL NOT NULL DEFAULT 0, percent REAL NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL,
        PRIMARY KEY (user_id, book_id));
      CREATE INDEX IF NOT EXISTS book_progress_recent ON book_progress (user_id, at);`);
    // Added later: the Open Library work it is, its rating, and the series it belongs to (meta_at: looked up when).
    const have = new Set(d.prepare('PRAGMA table_info(books)').all().map((c) => c.name));
    for (const [col, type] of [['ol_id', 'TEXT'], ['rating', 'REAL'], ['rating_count', 'INTEGER'], ['series', 'TEXT'], ['series_pos', 'REAL'], ['meta_at', 'INTEGER'], ['quality', 'TEXT'], ['split', 'INTEGER']]) {
      if (!have.has(col)) d.exec(`ALTER TABLE books ADD COLUMN ${col} ${type}`);
    }
    // 2026-12-14: covers come from Apple Books first now (book-art.js): make every library cover again, once.
    if (!have.has('art_v')) d.exec('ALTER TABLE books ADD COLUMN art_v INTEGER NOT NULL DEFAULT 1; UPDATE books SET has_cover = 0, looked = 0');
    // 2026-12-15: books fetched from Discover kept their Open Library scan over Apple's artwork; make those again, once.
    if (d.prepare('SELECT 1 FROM books WHERE art_v < 2 LIMIT 1').get()) d.exec('UPDATE books SET has_cover = 0 WHERE source IS NOT NULL AND art_v < 2; UPDATE books SET art_v = 2');
    d.exec('CREATE INDEX IF NOT EXISTS books_ol ON books (ol_id)');
    // The furthest chapter someone has opened (friends' shared notes show up to there: reading.js).
    if (!d.prepare('PRAGMA table_info(book_progress)').all().some((c) => c.name === 'furthest')) {
      d.exec('ALTER TABLE book_progress ADD COLUMN furthest INTEGER NOT NULL DEFAULT 0; UPDATE book_progress SET furthest = chapter');
    }
    // The exact spot (2026-12-16): a character offset into the chapter's text, so a place survives other screen sizes,
    // fonts and devices (pos, 0-1 down the chapter, stays for older readers and the percent).
    if (!d.prepare('PRAGMA table_info(book_progress)').all().some((c) => c.name === 'char_at')) d.exec('ALTER TABLE book_progress ADD COLUMN char_at INTEGER');
    // Copies refused (2026-12-17), so the same file isn't fetched and weighed again: "sha1:<file>|<work>|<lang>" and
    // "id:<source>|<id>|<work>|<lang>" → why, and whether only as poor (soft: kept as a last resort) or for good.
    // (words: how long that copy was, when it was the book: a later copy far shorter is one volume or an excerpt)
    d.exec(`CREATE TABLE IF NOT EXISTS book_rejects (key TEXT PRIMARY KEY, why TEXT NOT NULL, soft INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, words INTEGER)`);
    if (!d.prepare('PRAGMA table_info(book_rejects)').all().some((c) => c.name === 'words')) d.exec('ALTER TABLE book_rejects ADD COLUMN words INTEGER');
    d.exec(`CREATE TABLE IF NOT EXISTS book_bookmarks (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, book_id INTEGER NOT NULL,
        chapter INTEGER NOT NULL, char_at INTEGER NOT NULL DEFAULT 0, percent REAL NOT NULL DEFAULT 0, snippet TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS book_bookmarks_user ON book_bookmarks (user_id, book_id);`);
    // Whose library each book is in. New on 2026-12-14: before that everyone saw every book, so the first start
    // shelves each book for whoever added it and whoever has read some of it.
    const fresh = !d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'book_shelf'").get();
    d.exec(`CREATE TABLE IF NOT EXISTS book_shelf (user_id INTEGER NOT NULL, book_id INTEGER NOT NULL, added_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, book_id));
      CREATE INDEX IF NOT EXISTS book_shelf_book ON book_shelf (book_id);`);
    if (fresh) {
      d.exec(`INSERT OR IGNORE INTO book_shelf (user_id, book_id, added_at) SELECT added_by, id, added_at FROM books WHERE added_by IS NOT NULL;
        INSERT OR IGNORE INTO book_shelf (user_id, book_id, added_at) SELECT user_id, book_id, at FROM book_progress WHERE book_id IN (SELECT id FROM books);`);
      const loose = d.prepare('SELECT id, added_at FROM books WHERE added_by IS NULL').all();
      for (const o of loose.length ? ownerIds() : []) for (const b of loose) d.prepare('INSERT OR IGNORE INTO book_shelf (user_id, book_id, added_at) VALUES (?, ?, ?)').run(o, b.id, b.added_at);
    }
    ready = true;
  }
  return d;
};
const rowById = (id) => db().prepare('SELECT * FROM books WHERE id = ?').get(id);
// Activity lines keep a book's title: its id by that title (the newest copy when there are several), for the link.
export function findByTitle(title) {
  const t = String(title || '').trim().slice(0, 300);
  if (!t) return { id: null };
  const row = db().prepare('SELECT id FROM books WHERE title = ? COLLATE NOCASE AND broken = 0 ORDER BY id DESC LIMIT 1').get(t);
  return { id: row?.id ?? null };
}
const shelve = (userId, bookId) => { if (userId && bookId) db().prepare('INSERT OR IGNORE INTO book_shelf (user_id, book_id, added_at) VALUES (?, ?, ?)').run(userId, bookId, Date.now()); };
const ownerIds = () => { try { return listUsers().filter((u) => u.isOwner).map((u) => u.id); } catch { return []; } };
// The books in this person's library (their shelf).
const SHELF_SQL = 'SELECT * FROM books WHERE id IN (SELECT book_id FROM book_shelf WHERE user_id = ?)';
const shelfIds = (user) => new Set(user?.id ? db().prepare('SELECT book_id FROM book_shelf WHERE user_id = ?').all(user.id).map((r) => r.book_id) : []);
const authorsOf = (row) => { try { return JSON.parse(row.authors); } catch { return []; } };

// ---------- the watched folder ----------

let coverDir = null;
let artDir = null;
let watcher = null;
let scanTimer = null;
let scanning = null;
let rescan = false;
let lastScan = { at: 0, books: 0, added: 0, removed: 0, error: null };
const tmpDir = () => path.join(booksConfig().dir, '.incoming');
const abs = (rel) => path.join(booksConfig().dir, rel);

export function initBooks({ cacheDir } = {}) {
  if (cacheDir) { coverDir = path.join(cacheDir, 'book-covers'); artDir = path.join(cacheDir, 'book-art'); }
  initReady(cacheDir);
  if (!enabled()) return;
  db(); // the tables, now: not in the middle of someone's first read (or an owner's View as)
  const { dir } = booksConfig();
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { lastScan.error = e.message; return; }
  clearLeftovers(dir);
  scanSoon(1000);
  try {
    watcher = fs.watch(dir, { recursive: true }, (event, name) => {
      if (name && String(name).split(path.sep).some((part) => part.startsWith('.'))) return; // .incoming, hidden files
      scanSoon(4000);
    });
    watcher.on('error', () => { watcher = null; });
  } catch { watcher = null; /* no recursive watch here: the 15-minute scan still finds everything */ }
  setInterval(() => scanSoon(0), 15 * MIN).unref();
  // Discover's front page, ready before the first visitor (BOOKS_WARM=off: not for a test server, which would ask
  // Open Library for a front page's worth of books and writers every time it starts)
  if (process.env.BOOKS_WARM !== 'off') setTimeout(() => catalogue.warm(), 20000).unref();
  setTimeout(() => queueMeta(), 30000).unref();
  setTimeout(() => warmReading(), 45000).unref();
}
// Half-written files from a stop mid-upload, mid-download or mid-conversion (.incoming/*.part, .converting/*.epub)
// are never picked up again: cleared at start. Only old ones, as a worker on the previous code may still be busy
// with its own during a live update.
export function clearLeftovers(dir = booksConfig().dir, olderThan = 6 * HOUR) {
  for (const sub of ['.incoming', '.converting']) {
    let names = [];
    try { names = fs.readdirSync(path.join(dir, sub)); } catch { continue; }
    for (const n of names) {
      const f = path.join(dir, sub, n);
      try { const st = fs.statSync(f); if (st.isFile() && Date.now() - st.mtimeMs > olderThan) fs.rmSync(f, { force: true }); } catch { /* gone already */ }
    }
  }
}
function scanSoon(ms) {
  clearTimeout(scanTimer);
  scanTimer = setTimeout(() => { scan().catch((e) => { lastScan.error = e.message; }); }, ms);
  scanTimer.unref?.();
}

async function walk(dir, rel = '', out = [], depth = 0) {
  if (depth > 8 || out.length > 20000) return out;
  let list;
  try { list = await fsp.readdir(path.join(dir, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    if (e.name.startsWith('.')) continue;
    const r = rel ? path.join(rel, e.name) : e.name;
    if (e.isDirectory()) await walk(dir, r, out, depth + 1);
    else if (e.isFile() && EXTS.has(path.extname(e.name).toLowerCase())) out.push(r);
  }
  return out;
}

// Finds new, changed, moved and removed files. A file that's still being copied in (changed in the last few
// seconds) waits for the next scan. Returns { books, added, removed }.
export function scan() {
  if (scanning) { rescan = true; return scanning; }
  scanning = (async () => {
    const { dir } = booksConfig();
    const files = await walk(dir);
    const rows = new Map(db().prepare('SELECT id, path, size, mtime, title, format FROM books').all().map((r) => [r.path, r]));
    // Not one file where the library has books: the folder is gone or empty (a disk that didn't mount, a share that
    // dropped). Forgetting them all would wipe everyone's places and shelves; wait for the folder to come back.
    if (!files.length && rows.size) {
      lastScan = { ...lastScan, at: Date.now(), error: `The Books folder (${dir}) is empty or missing; the library is kept until it's back.` };
      return lastScan;
    }
    const fresh = [];
    let busy = false;
    for (const rel of files) {
      let st;
      try { st = await fsp.stat(abs(rel)); } catch { continue; }
      if (Date.now() - st.mtimeMs < 5000) { busy = true; rows.delete(rel); continue; }
      const row = rows.get(rel);
      rows.delete(rel);
      if (row && row.size === st.size && row.mtime === Math.round(st.mtimeMs)) continue;
      fresh.push({ rel, st, row });
    }
    // What's left in `rows` is gone from disk; one that reappears elsewhere with the same size is a move (keeps
    // its id, so nobody's place is lost).
    const gone = [...rows.values()];
    let added = 0, dupes = 0;
    for (const f of fresh) {
      const moved = !f.row && gone.find((g) => g.size === f.st.size && g.format === formatFromExt(f.rel));
      if (moved) {
        gone.splice(gone.indexOf(moved), 1);
        db().prepare('UPDATE books SET path = ?, mtime = ? WHERE id = ?').run(f.rel, Math.round(f.st.mtimeMs), moved.id);
        continue;
      }
      // The same file again under another name (a source that also drops its own copy in the folder, a second
      // upload): one book, not two. The extra file stays on disk, out of the library.
      if (!f.row && await sameFile(f.rel, f.st.size)) { dupes++; continue; }
      await addFile(f.rel, {}, f.st).catch(() => {});
      if (!f.row) added++;
    }
    for (const g of gone) forget(g.id);
    // Books on nobody's shelf go to the owners: files found before the first owner signed in (a new server scans its
    // folder before anyone has an account), or ones whose last reader's remove couldn't delete the file.
    const orphans = db().prepare('SELECT id, added_at FROM books WHERE id NOT IN (SELECT book_id FROM book_shelf)').all();
    for (const o of orphans.length ? ownerIds() : []) for (const b of orphans) db().prepare('INSERT OR IGNORE INTO book_shelf (user_id, book_id, added_at) VALUES (?, ?, ?)').run(o, b.id, b.added_at);
    const books = db().prepare('SELECT COUNT(*) AS n FROM books').get().n;
    lastScan = { at: Date.now(), books, added, removed: gone.length, duplicates: dupes, error: null };
    queueCovers();
    queueConvert();
    if (busy) scanSoon(8000);
    return lastScan;
  })().finally(() => { scanning = null; if (rescan) { rescan = false; scanSoon(1000); } });
  return scanning;
}
// The first and last 200 KB of a PDF, where its title and page count are.
const pdfEnds = (buf) => Buffer.concat([buf.subarray(0, 200000), buf.subarray(Math.max(0, buf.length - 200000))]);
const formatFromExt = (rel) => path.extname(rel).slice(1).toLowerCase();

const fileHash = async (rel) => crypto.createHash('sha1').update(await fsp.readFile(abs(rel))).digest('hex');
// The library book whose file has exactly these bytes (same size first, so most files are never read twice).
async function sameFile(rel, size, buf = null) {
  const peers = db().prepare('SELECT * FROM books WHERE size = ? AND path <> ?').all(size, rel);
  if (!peers.length) return null;
  let mine;
  try { mine = buf ? crypto.createHash('sha1').update(buf).digest('hex') : await fileHash(rel); } catch { return null; }
  for (const p of peers) {
    try { if (await fileHash(p.path) === mine) return p; } catch { /* gone */ }
  }
  return null;
}

function forget(id) {
  db().prepare('DELETE FROM books WHERE id = ?').run(id);
  db().prepare('DELETE FROM book_progress WHERE book_id = ?').run(id);
  db().prepare('DELETE FROM book_shelf WHERE book_id = ?').run(id);
  parsed.delete(id);
  forgetReady(id);
  if (coverDir) fs.rm(path.join(coverDir, `${id}.jpg`), { force: true }, () => {});
}

// Reads a file's metadata and puts it in the library (or refreshes it). extra: what Discover or an upload knows.
export async function addFile(rel, extra = {}, st = null) {
  const file = abs(rel);
  st = st || await fsp.stat(file);
  // The bytes decide, not the name: a PDF saved as .epub (or .txt) must still open in the PDF viewer.
  let format = formatFromExt(rel);
  try {
    const fd = await fsp.open(file, 'r');
    try {
      const head = Buffer.alloc(Math.min(st.size, 8192));
      await fd.read(head, 0, head.length, 0);
      const real = sniffFormat(head);
      if (real === 'epub' || real === 'pdf') format = real;
    } finally { await fd.close(); }
  } catch { /* unreadable: the parse below marks it broken */ }
  let meta = { title: null, authors: [], description: '', language: null, parts: 0, series: null, seriesIndex: null };
  let broken = 0;
  try {
    if (format === 'epub') {
      const e = parseEpub(await fsp.readFile(file));
      meta = { title: e.title, authors: e.authors, description: e.description, language: bookLanguage(e.language, () => epubText(e)), parts: e.chapters.length, series: e.series, seriesIndex: e.seriesIndex };
    } else if (format === 'txt') {
      const t = parseText(await fsp.readFile(file));
      meta = { title: t.title, authors: t.authors, description: '', language: null, parts: t.chapters.length };
    } else {
      const fd = await fsp.open(file, 'r');
      try {
        const head = Buffer.alloc(Math.min(st.size, 200000));
        await fd.read(head, 0, head.length, 0);
        const tailLen = Math.min(st.size, 200000);
        const tail = Buffer.alloc(tailLen);
        await fd.read(tail, 0, tailLen, Math.max(0, st.size - tailLen));
        const p = parsePdf(Buffer.concat([head, tail]));
        meta = { title: p.title, authors: p.authors, description: '', language: null, parts: p.pages || 0 };
      } finally { await fd.close(); }
    }
  } catch { broken = 1; }
  const fromName = nameFromFile(extra.name || rel); // the name it was uploaded with, not "my story (2)"
  const title = String((usableTitle(extra.title) && extra.title) || (usableTitle(meta.title) && meta.title) || fromName.title).slice(0, 500);
  const authors = (extra.authors?.length ? extra.authors : meta.authors.length ? meta.authors : fromName.author ? [fromName.author] : []).slice(0, 8);
  const description = String(blurbOf(extra.description) || blurbOf(meta.description) || '').slice(0, 6000);
  // The series: what the file says, else "(The Lord of the Rings, #1)" in its title, else what Discover knew.
  const named = seriesFromTitle(meta.title || fromName.title);
  const series = meta.series || named?.series || extra.series || null;
  const seriesPos = meta.series ? meta.seriesIndex : named ? named.pos : extra.series_pos ?? null;
  const old = db().prepare('SELECT id FROM books WHERE path = ?').get(rel);
  db().prepare(`INSERT INTO books (path, size, mtime, format, title, authors, description, language, parts, cover_url, source, source_id, added_by, added_at, broken, series, series_pos, ol_id, rating, rating_count, has_cover, looked)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)
    ON CONFLICT (path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, format = excluded.format, title = excluded.title,
      authors = excluded.authors, description = CASE WHEN excluded.description <> '' THEN excluded.description ELSE books.description END,
      language = excluded.language, parts = excluded.parts, broken = excluded.broken, has_cover = 0,
      cover_url = COALESCE(excluded.cover_url, books.cover_url), source = COALESCE(excluded.source, books.source),
      source_id = COALESCE(excluded.source_id, books.source_id), series = COALESCE(excluded.series, books.series),
      series_pos = CASE WHEN excluded.series IS NOT NULL THEN excluded.series_pos ELSE books.series_pos END,
      ol_id = COALESCE(excluded.ol_id, books.ol_id), rating = COALESCE(excluded.rating, books.rating), rating_count = COALESCE(excluded.rating_count, books.rating_count)`)
    .run(rel, st.size, Math.round(st.mtimeMs), format, title, JSON.stringify(authors), description, meta.language, meta.parts,
      extra.cover_url || null, extra.source || null, extra.source_id || null, extra.added_by || null, Date.now(), broken,
      series, series ? seriesPos : null, extra.ol_id || null, extra.rating ?? null, extra.rating_count ?? null);
  const row = db().prepare('SELECT * FROM books WHERE path = ?').get(rel);
  if (old) parsed.delete(old.id);
  if (extra.added_by) shelve(extra.added_by, row.id);
  else if (!old) for (const o of ownerIds()) shelve(o, row.id); // dropped in the folder by hand: the owners' book
  queueCovers();
  queueMeta();
  if (row.format === 'pdf' && !row.broken) queueConvert();
  if (extra.added_by && row.format === 'epub' && !row.broken) warmBook(row.id); // someone is about to open it
  return row;
}

// The language a book is in, as the reader's lang attribute wants it ("en", "sv-SE"): the file's own word for it with
// a three-letter code shortened ("eng" → "en"), unless its text plainly reads as another language. Files from book
// sources say odd things (a Philosopher's Stone that called itself "inh", Ingush): read aloud then found no voice.
// text: a function giving the book's text, asked only when needed.
export function bookLanguage(declared, text = null) {
  let code = String(declared || '').trim().toLowerCase().replace(/_/g, '-');
  // (not a language: "und" undetermined, "mul" several, "zxx" no text, "mis" uncoded; Catching Fire came as "UND")
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/.test(code) || /^(?:und|mul|zxx|mis)(?:-|$)/.test(code)) code = '';
  const [first, ...rest] = code.split('-');
  if (first.length === 3 && catalogue.LANGS[first]) code = [catalogue.LANGS[first], ...rest].join('-');
  const primary = code.split('-')[0];
  let t = null;
  try { t = typeof text === 'function' ? textLanguage(text()) : null; } catch { t = null; }
  const seen = t && t.share > 0.1 && t.share > 2 * t.runnerUp ? catalogue.LANGS[t.lang] : null;
  // The text only knows a handful of languages by their small words: a Norwegian or Danish book (which reads a lot
  // like Swedish) keeps what it says it is; a missing, odd or plainly wrong one gives way to what the text reads as.
  if (seen && seen !== primary && !(OTHER_LANGS.has(primary))) return seen;
  return code || null;
}
const OTHER_LANGS = new Set([...Object.values(catalogue.LANGS), 'nb', 'nn', 'is', 'fo'].filter((l) => !['en', 'sv', 'de', 'fr', 'es', 'it', 'pt', 'nl'].includes(l)));

// ---------- PDF → EPUB ----------
// PDFs read badly on a phone (fixed pages, no font size, no place kept), so with BOOKS_PDF_PYTHON set every text PDF
// in the library is turned into an EPUB by tools/pdf2epub.py, one at a time. The book keeps its id (shelves, cover,
// Discover's link stay put); the PDF moves to BOOKS_DIR/.pdf-originals. Scans (no text layer) stay PDFs.
const CONVERTER = fileURLToPath(new URL('../tools/pdf2epub.py', import.meta.url));
const triedPdfs = new Map(); // path → size it failed at, so a broken PDF isn't retried on every scan
let converting = null;
export function queueConvert() {
  if (converting || !booksConfig().pdfPython) return;
  converting = (async () => {
    for (;;) {
      const row = db().prepare("SELECT * FROM books WHERE format = 'pdf' AND broken = 0 ORDER BY id").all()
        .find((r) => triedPdfs.get(r.path) !== r.size);
      if (!row) break;
      triedPdfs.set(row.path, row.size);
      await convertPdf(row).catch((e) => { lastConvert = { at: Date.now(), path: row.path, error: e.message }; });
    }
  })().finally(() => { converting = null; });
}
let lastConvert = null;
async function convertPdf(row) {
  const { dir, pdfPython } = booksConfig();
  const work = path.join(dir, '.converting');
  await fsp.mkdir(work, { recursive: true });
  const tmp = path.join(work, `${row.id}.epub`);
  const authors = authorsOf(row);
  const args = ['-I', CONVERTER, abs(row.path), tmp, '--title', row.title, ...(authors.length ? ['--author', authors.join(', ')] : []), '--lang', row.language || 'en'];
  const result = await new Promise((resolve) => {
    execFile(pdfPython, args, { timeout: 10 * MIN, maxBuffer: 1 << 20 }, (err, stdout, stderr) => resolve({ code: err ? (err.code ?? 1) : 0, out: String(stderr || stdout || err?.message || '').trim() }));
  });
  if (result.code !== 0) {
    await fsp.rm(tmp, { force: true });
    throw new Error(result.out.split('\n').pop() || `pdf2epub exited ${result.code}`);
  }
  if (!(await readsInTime('epub', await fsp.readFile(tmp)))) { await fsp.rm(tmp, { force: true }); throw new Error('the converted book takes too long to read'); }
  // Swap the files and the row in one go, never in the middle of a scan (which would see a new EPUB and a lost PDF).
  while (scanning) await scanning.catch(() => {});
  const cur = db().prepare('SELECT * FROM books WHERE id = ?').get(row.id);
  if (!cur || cur.path !== row.path || cur.format !== 'pdf') { await fsp.rm(tmp, { force: true }); return; }
  const folder = path.dirname(row.path) === '.' ? '' : path.dirname(row.path);
  const stem = path.basename(row.path).replace(/\.pdf$/i, '');
  let rel = null;
  for (let i = 1; !rel && i < 1000; i++) {
    const candidate = path.join(folder, i === 1 ? `${stem}.epub` : `${stem} (${i}).epub`);
    if (!fs.existsSync(abs(candidate))) rel = candidate;
  }
  if (!rel) throw new Error('No free file name for the EPUB.');
  const keep = path.join(dir, '.pdf-originals', row.path);
  fs.mkdirSync(path.dirname(keep), { recursive: true });
  fs.renameSync(tmp, abs(rel));
  fs.renameSync(abs(row.path), keep);
  const st = fs.statSync(abs(rel));
  db().prepare("UPDATE books SET path = ?, format = 'epub', size = ?, mtime = ? WHERE id = ?").run(rel, st.size, Math.round(st.mtimeMs), row.id);
  triedPdfs.delete(row.path);
  await addFile(rel, { title: row.title, authors, description: row.description }, st);
  lastConvert = { at: Date.now(), path: rel, error: null };
}

// "The Two Towers (The Lord of the Rings, #2)", "Dune (Dune Chronicles Book 1)" → { series, pos }; null otherwise.
export function seriesFromTitle(title) {
  const m = String(title || '').match(/[([]\s*([^()[\]]{2,80}?)\s*(?:,|:)?\s*(?:#|book|vol\.?|volume|no\.?|part)\s*(\d{1,3}(?:\.\d)?)\s*[)\]]\s*$/i);
  if (!m) return null;
  const series = m[1].trim();
  return series ? { series, pos: Number(m[2]) } : null;
}

// ---------- Open Library: rating and series for every book (once each) ----------
// meta_at: 0/null not looked up yet. A book Discover added already knows its work (ol_id).
let metaBusy = false;
export function queueMeta() {
  if (metaBusy || !booksConfig().lookup) return;
  metaBusy = true;
  (async () => {
    for (;;) {
      const row = db().prepare('SELECT * FROM books WHERE meta_at IS NULL OR meta_at = 0 ORDER BY added_at DESC LIMIT 1').get();
      if (!row) break;
      let hit = null;
      try {
        if (row.ol_id) { const d = await catalogue.details(row.ol_id); hit = d; }
        else {
          const named = seriesFromTitle(row.title);
          const clean = named ? row.title.replace(/\s*[([][^()[\]]*[)\]]\s*$/, '') : row.title;
          hit = await catalogue.lookup(clean, authorsOf(row)[0] || '');
        }
      } catch (e) {
        // Open Library down: try again later, not "looked up, nothing found" for good.
        if (e?.status === 503 || e?.status === 502) { setTimeout(() => queueMeta(), 15 * MIN).unref?.(); break; }
        hit = null;
      }
      const now = Date.now();
      if (hit) {
        db().prepare(`UPDATE books SET ol_id = ?, rating = ?, rating_count = ?, meta_at = ?,
            series = COALESCE(series, ?), series_pos = CASE WHEN series IS NULL THEN ? ELSE series_pos END WHERE id = ?`)
          .run(hit.id, hit.rating, hit.ratings || 0, now, hit.series || null, hit.series ? hit.seriesPos : null, row.id);
        // No cover found earlier, but Open Library has one: try again.
        if (row.has_cover < 0 && hit.cover_url) db().prepare('UPDATE books SET cover_url = ?, has_cover = 0 WHERE id = ?').run(hit.cover_url, row.id);
      } else db().prepare('UPDATE books SET meta_at = ? WHERE id = ?').run(now, row.id);
      await new Promise((r) => setTimeout(r, 1200)); // gently: about one a second
    }
  })().catch(() => {}).finally(() => { metaBusy = false; queueCovers(); });
}

// ---------- covers ----------
// Apple Books' publisher artwork (book-art.js), else Discover's cover for books fetched from a source, else the EPUB's own, else the source's cover, else Open Library (once per book). Shrunk to 360 px JPEGs in
// CACHE_DIR/book-covers. has_cover: 0 not tried yet, 1 there, -1 none to be found.
let coverBusy = false;
function queueCovers() {
  if (coverBusy || !coverDir) return;
  coverBusy = true;
  (async () => {
    for (;;) {
      const row = db().prepare('SELECT * FROM books WHERE has_cover = 0 ORDER BY added_at DESC LIMIT 1').get();
      if (!row) break;
      let got = null;
      try { got = await makeCover(row); } catch { got = null; }
      db().prepare('UPDATE books SET has_cover = ? WHERE id = ?').run(got ? Date.now() % 1e9 || 1 : -1, row.id);
    }
  })().finally(() => { coverBusy = false; });
}
async function fetchImage(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Lilin (self-hosted media server; books)' }, signal: AbortSignal.timeout(25000) });
    if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length > 200 && buf.length < 15 * 1024 * 1024 ? buf : null;
  } catch { return null; }
}
async function makeCover(row) {
  let img = null;
  // The publisher's artwork from Apple Books first (book-art.js): sharper than scans, and the real cover.
  const better = await findCover(row.title, authorsOf(row)[0] || '', row.language).catch(() => null);
  if (better) img = await fetchImage(better);
  // Fetched from Discover: the cover people picked it by, not whatever the file's edition has inside.
  // (Only when Apple has none: Open Library's "cover" is often a library scan, stickers and all; ebi 2026-12-15.)
  if (!img && row.source && row.cover_url) img = await fetchImage(row.cover_url);
  if (!img && row.format === 'epub' && !row.broken) {
    try { const e = await epubOf(row); if (e.cover) img = e.zip.read(e.cover); } catch { /* no cover inside */ }
  }
  if (!img && row.cover_url) img = await fetchImage(row.cover_url);
  const cfg = booksConfig();
  if (!img && cfg.lookup && !row.looked && !catalogue.olStatus().down) { // Open Library down: asked another time
    db().prepare('UPDATE books SET looked = 1 WHERE id = ?').run(row.id);
    const hit = await metadataSource(cfg).lookup(row.title, authorsOf(row)[0] || '').catch(() => null);
    if (hit) {
      if (hit.description && !row.description) db().prepare('UPDATE books SET description = ? WHERE id = ?').run(hit.description.slice(0, 6000), row.id);
      if (hit.cover_url) {
        db().prepare('UPDATE books SET cover_url = ? WHERE id = ?').run(hit.cover_url, row.id);
        img = await fetchImage(hit.cover_url);
      }
    }
    await new Promise((r) => setTimeout(r, 1200)); // gently: Open Library asks for no more than about one a second
  }
  if (!img) return false;
  const small = (await shrink(img)) || null;
  if (!small) return false;
  fs.mkdirSync(coverDir, { recursive: true });
  fs.writeFileSync(path.join(coverDir, `${row.id}.tmp`), small);
  fs.renameSync(path.join(coverDir, `${row.id}.tmp`), path.join(coverDir, `${row.id}.jpg`));
  return true;
}
export function cover(res, id) {
  const file = coverDir && path.join(coverDir, `${id}.jpg`);
  let size;
  try { size = fs.statSync(file).size; } catch { throw fail(404, 'No cover.'); }
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': size, 'Cache-Control': 'private, max-age=604800, immutable', 'X-Content-Type-Options': 'nosniff' });
  send(fs.createReadStream(file), res);
}

// ---------- reading ----------

// The last few books opened, parsed (an EPUB's zip stays in memory while someone reads it).
const parsed = new Map();
const opening = new Map(); // book id + mtime → the parse under way (the reader asks for the book and its chapter at once)
function load(row) {
  const hit = parsed.get(row.id);
  if (hit && hit.mtime === row.mtime) { parsed.delete(row.id); parsed.set(row.id, hit); return Promise.resolve(hit.book); }
  const key = `${row.id}:${row.mtime}`;
  if (!opening.has(key)) opening.set(key, openBook(row).finally(() => opening.delete(key)));
  return opening.get(key);
}
async function openBook(row) {
  const buf = await fsp.readFile(abs(row.path)).catch(() => { throw fail(404, 'That book’s file isn’t in the Books folder any more.'); });
  let book = row.format === 'epub' ? parseEpub(buf) : row.format === 'txt' ? parseText(buf) : null;
  if (!book) throw fail(400, 'PDFs open in the PDF viewer.');
  if (row.format === 'epub' && splitWanted(row)) book = splitEpub(book);
  if (row.parts !== book.chapters.length) { db().prepare('UPDATE books SET parts = ? WHERE id = ?').run(book.chapters.length, row.id); row.parts = book.chapters.length; }
  if (row.format === 'epub') book.ready = await readReady(row, book);
  if (book.ready) book.entryWords = book.ready.entryWords;
  parsed.set(row.id, { mtime: row.mtime, book });
  while (parsed.size > 4) parsed.delete(parsed.keys().next().value);
  return book;
}
const epubOf = (row) => load(row);
// Every chapter tidied and counted, once per file (book-ready.js keeps it): a chapter at a time, so the rest of Lilin
// carries on in between. null when a part of the file can't be read.
function makeReady(row, book) {
  book.making ||= (async () => {
    try {
      const html = [], words = [];
      for (let i = 0; i < book.chapters.length; i++) {
        html.push(tidyChapter(row, book, i));
        words.push((plain(html[i]).match(/\S+/g) || []).length);
        await new Promise((ok) => setImmediate(ok));
      }
      book.entryWords ||= contentsWords(book.zip, book.chapters, book.contents);
      book.ready = { html, words, entryWords: book.entryWords };
      writeReady(row, book, book.ready);
      return book.ready;
    } catch { return null; }
  })();
  return book.making;
}
// Ahead of anyone asking: a book just added, and after a restart the ones people are in the middle of.
let warming = Promise.resolve();
function warmBook(id) {
  warming = warming.then(async () => {
    const row = rowById(id), had = parsed.has(id);
    if (!row || row.broken || row.format !== 'epub') return;
    const book = await load(row);
    if (!book.ready) await makeReady(row, book);
    if (!had) parsed.delete(id); // (the few kept open are for people reading)
  }).catch(() => {});
}
function warmReading() {
  for (const r of db().prepare('SELECT book_id AS id FROM book_progress WHERE done = 0 AND at > ? GROUP BY book_id ORDER BY MAX(at) DESC LIMIT 30').all(Date.now() - 30 * 24 * HOUR)) warmBook(r.id);
}
// Many chapters in one file open as pieces (book-files.js splitEpub). Decided once per book, the first time it opens,
// and only when nobody has a place, bookmark or highlight in it yet: those count chapters of the file as it came, and
// would land on other text. (A change to how books are cut must keep the old cut for books already cut: places.)
function splitWanted(row) {
  if (row.split != null) return row.split === 1;
  const used = db().prepare('SELECT 1 FROM book_progress WHERE book_id = ? UNION ALL SELECT 1 FROM book_bookmarks WHERE book_id = ? LIMIT 1').get(row.id, row.id)
    || (() => { try { return db().prepare("SELECT 1 FROM read_marks WHERE kind = 'book' AND item_id = ? LIMIT 1").get(row.id); } catch { return null; } })();
  const split = used ? 0 : 1;
  db().prepare('UPDATE books SET split = ? WHERE id = ? AND split IS NULL').run(split, row.id);
  row.split = split;
  return split === 1;
}
function contentsOf(book, words = []) {
  if (book.zip) {
    book.entryWords ||= contentsWords(book.zip, book.chapters, book.contents);
    return book.contents.map((c, i) => ({ ...c, words: book.entryWords[i] ?? null }));
  }
  return book.chapters.map((c, i) => ({ label: c.title, chapter: i, frag: null,
    words: words[i] ?? (String(c.text || '').match(/\S+/g) || []).length })).filter((c) => c.label);
}

// The activity report can include books that are no longer open. Keep their small chapter maps
// without keeping the EPUB files in memory, and share the first load between concurrent reports.
const activityOutlines = new Map();
function activityOutline(id) {
  const row = rowById(id);
  if (!row || row.broken || row.format === 'pdf') return null;
  const key = JSON.stringify([row.path, row.mtime, row.title]);
  const cached = activityOutlines.get(id);
  if (cached?.key === key) {
    activityOutlines.delete(id);
    activityOutlines.set(id, cached);
    return cached.outline;
  }
  const outline = load(row).then((book) => chapterPositions({ ...book, title: row.title, contents: contentsOf(book) }))
    .catch(() => {
      if (activityOutlines.get(id)?.outline === outline) activityOutlines.delete(id);
      return null;
    });
  activityOutlines.set(id, { key, outline });
  if (activityOutlines.size > 64) activityOutlines.delete(activityOutlines.keys().next().value);
  return outline;
}

// Activity logs store one-based spine indexes. Convert at read time so earlier sittings use
// the same chapter numbers as new ones, while book progress still resumes at the exact saved spot.
export async function activityChapters({ events, people }) {
  const targets = [
    ...events.filter((e) => e.action === 'readstop' && e.meta?.book != null && e.meta.chapter != null)
      .map((e) => ({ entry: e, field: 'meta', id: e.meta.book })),
    ...people.filter((p) => p.reading?.kind === 'book' && p.reading.id != null && p.reading.chapter != null)
      .map((p) => ({ entry: p, field: 'reading', id: p.reading.id })),
  ];
  const ids = [...new Set(targets.map(({ id }) => id))];
  const outlines = new Map();
  // Bound simultaneous file reads when opening a report with a long reading history.
  for (let i = 0; i < ids.length; i += 4) {
    const pairs = await Promise.all(ids.slice(i, i + 4).map(async (id) => [id, await activityOutline(id)]));
    for (const pair of pairs) outlines.set(...pair);
  }
  for (const { entry, field, id } of targets) {
    const raw = entry[field];
    const outline = outlines.get(id);
    const numbers = outline && outline.bySection.length === raw.chapters ? outline.bySection : [];
    const chapter = numbers[raw.chapter - 1] ?? null;
    const from = numbers[raw.fromChapter - 1] ?? null;
    entry[field] = { ...raw, chapter, chapters: chapter != null ? outline.total : null,
      fromChapter: from !== chapter ? from : null };
  }
}

function mustGet(id) {
  const row = rowById(id);
  if (!row) throw fail(404, 'That book isn’t in the library any more.');
  return row;
}
const coverUrl = (row) => (row.has_cover > 0 ? `/api/books/cover/${row.id}?v=${row.has_cover}` : null);
const progressOf = (userId, bookId) => db().prepare('SELECT chapter, pos, char_at AS offset, percent, done, at, furthest FROM book_progress WHERE user_id = ? AND book_id = ?').get(userId, bookId) || null;
const card = (row, user, prog = undefined) => ({
  id: row.id, title: row.title, authors: authorsOf(row), format: row.format, cover: coverUrl(row), size: row.size, added: row.added_at,
  parts: row.parts, broken: Boolean(row.broken), missing: !fs.existsSync(abs(row.path)), source: row.source || null, poorCopy: row.quality || null,
  rating: row.rating || null, ratings: row.rating_count || 0, series: row.series || null, seriesPos: row.series_pos ?? null, olId: row.ol_id || null,
  progress: prog === undefined ? progressOf(user.id, row.id) : prog,
});

export function library(user) {
  const rows = db().prepare(`${SHELF_SQL} ORDER BY added_at DESC, id DESC`).all(user.id);
  const prog = new Map(db().prepare('SELECT book_id, chapter, pos, percent, done, at FROM book_progress WHERE user_id = ?').all(user.id).map((p) => [p.book_id, p]));
  const books = rows.map((r) => card(r, user, prog.get(r.id) || null));
  const reading = books.filter((b) => b.progress && !b.progress.done && b.format !== 'pdf').sort((a, b) => b.progress.at - a.progress.at).slice(0, 12);
  const src = activeSource();
  return { books, reading, canUpload: canUpload(user), maxBytes: booksConfig().maxBytes, source: { name: src.name, label: src.label }, scan: { at: lastScan.at, error: lastScan.error ? 'The Books folder couldn’t be read.' : null } };
}

const langChecked = new Set(); // book ids whose language details() has looked at since the start
const blurbAsked = new Map(); // book id → when a page last waited for its blurb in vain (not again for a while)
// reading: the reader asks, which shows no blurb and waits for none.
export async function details(user, id, { reading = false } = {}) {
  const row = mustGet(id);
  // The same blurb everywhere when one is found (book-blurbs.js: Standard Ebooks, Wikipedia, Apple Books), else the file's own.
  // At most a few seconds: the reader asks for this too, and it doesn't wait on a blurb (the lookup carries on for next time).
  const wait = reading || Date.now() - (blurbAsked.get(id) || 0) < 10 * MIN ? 0 : 3000;
  const asked = Date.now();
  const blurb = findBlurb(row.title, authorsOf(row)[0] || '', row.language || 'en', { wait }).catch(() => null)
    .then((b) => { if (wait && !b && Date.now() - asked >= wait - 50) blurbAsked.set(id, Date.now()); return b; });
  const out = { ...card(row, user), description: row.description, language: row.language, canDelete: canDelete(user, row), chapters: [], contents: [] };
  // The file is gone (a dead disk, deleted by hand): the page still opens, so it can be removed from the library.
  const told = async () => { out.description = (await blurb) || out.description; return out; };
  if (row.format === 'pdf' || row.broken || out.missing) return told();
  const book = await load(row);
  // Words per chapter (the same plain text Who's this? reads, cached): the Contents list shows minutes from them.
  const words = row.format === 'epub' ? (book.ready || await makeReady(row, book))?.words || []
    : await textsOf(row.id, Infinity).then((t) => t.map((x) => (x.match(/\S+/g) || []).length)).catch(() => []);
  out.chapters = book.chapters.map((c, i) => ({ title: c.title || null, size: c.size || 0, path: c.path || `#${i}`, words: words[i] ?? null }));
  out.contents = contentsOf(book, words);
  if (row.format === 'epub') out.bodyStart = book.bodyStart ?? null;
  out.parts = book.chapters.length; // (load() keeps the row's count in step: a cut book has more)
  // Books added before languages were checked ("inh", "eng"): put right once, when someone opens them.
  if (row.format === 'epub' && !langChecked.has(row.id)) {
    langChecked.add(row.id);
    const lang = bookLanguage(row.language, () => epubText(book));
    if (lang !== row.language) { db().prepare('UPDATE books SET language = ? WHERE id = ?').run(lang, row.id); out.language = lang; }
  }
  return told();
}

export async function chapter(user, id, n) {
  const row = mustGet(id);
  const book = await load(row);
  if (!Number.isInteger(n) || n < 0 || n >= book.chapters.length) throw fail(404, 'That book has no such chapter.');
  const c = book.chapters[n];
  if (row.format === 'txt') return { n, total: book.chapters.length, title: c.title, base: '', html: textChapterHtml(c.text) };
  const html = tidyChapter(row, book, n);
  return { n, total: book.chapters.length, title: c.title, base: c.file || c.path, html };
}
// A chapter as the reader gets it: the book's classes as safe inline styles (lists, centred lines, small caps) and its
// messy markup tidied (book-clean.js: fake indents, "--", empty paragraphs as breaks, plain-text chapter numbers).
// Done once per chapter and kept (the last few hundred chapters), keyed on the file's mtime.
const tidied = new Map();
function tidyChapter(row, book, n) {
  if (book.ready) return book.ready.html[n];
  const key = `${row.id}:${row.mtime}:${book.split ? 's' : ''}${n}`;
  const hit = tidied.get(key);
  if (hit != null) { tidied.delete(key); tidied.set(key, hit); return hit; }
  const c = book.chapters[n];
  const xhtml = book.zip.text(c.path) || '';
  book.styleCache = book.styleCache || new Map();
  const label = (book.contents || []).find((t) => t.chapter === n)?.label || c.title || '';
  // The whole book is read once for scanning mistakes: only then is it clear what is one and what is the author's own word.
  if (book.scan === undefined) { try { book.scan = isTypeset(xhtml, row.source) ? null : scanRepairOf([...new Set(book.chapters.map((x) => x.path))].map((x) => book.zip.text(x))); } catch { book.scan = null; } }
  let html = cleanChapter(inlineClassStyles(chapterHtml(xhtml), chapterStyles(book.zip, c.file || c.path, xhtml, book.styleCache)), { label, source: row.source, scan: book.scan });
  if (book.relink) html = book.relink(html, c.file || c.path); // links into a cut file: to the piece holding the spot
  html = pictureSizes(book, html, c.file || c.path);
  tidied.set(key, html);
  while (tidied.size > 400) tidied.delete(tidied.keys().next().value);
  return html;
}

// Each picture's own size goes with it (data-wh), so the page keeps its room until it's in and the text stays put.
function pictureSizes(book, html, file) {
  const sizes = (book.sizes ||= new Map());
  return html.replace(/<img\b[^>]*?\bsrc\s*=\s*(["'])(.*?)\1/gi, (tag, q, src) => {
    const p = joinPath(path.posix.dirname(file), src.replace(/&amp;/g, '&'));
    if (!p) return tag;
    if (!sizes.has(p)) { let s = null; try { s = imageSize(book.zip.read(p)); } catch { /* damaged */ } sizes.set(p, s); }
    const s = sizes.get(p);
    return s ? `${tag} data-wh="${s.w}x${s.h}"` : tag;
  });
}

// Pictures inside an EPUB (chapter images), by their path in the book.
const IMAGE_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml' };
export async function resource(res, id, p) {
  const row = mustGet(id);
  if (row.format !== 'epub') throw fail(404, 'Not found.');
  const clean = joinPath('', p);
  const type = clean && IMAGE_TYPES[path.extname(clean).slice(1).toLowerCase()];
  if (!type) throw fail(404, 'Not found.');
  const book = await load(row);
  const buf = book.zip.read(clean);
  if (!buf) throw fail(404, 'Not found.');
  // An SVG opened on its own runs as a page of this site: never with scripts.
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=86400', ...PICTURE_HEADERS });
  res.end(buf);
}

// The file itself: PDFs open in the browser's viewer (with ranges, so big ones start fast), the rest download.
const FILE_TYPES = { epub: 'application/epub+zip', pdf: 'application/pdf', txt: 'text/plain; charset=utf-8' };
export function file(req, res, id, { download = false } = {}) {
  const row = mustGet(id);
  const f = abs(row.path);
  let size;
  try { size = fs.statSync(f).size; } catch { throw fail(404, 'That book’s file isn’t in the Books folder any more.'); }
  const name = path.basename(row.path);
  const inline = row.format === 'pdf' && !download;
  const h = {
    'Content-Type': FILE_TYPES[row.format] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
  };
  const m = String(req.headers.range || '').match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
    if (start > end || start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...h, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    return send(fs.createReadStream(f, { start, end }), res);
  }
  res.writeHead(200, { ...h, 'Content-Length': size });
  if (req.method === 'HEAD') return res.end();
  send(fs.createReadStream(f), res);
}
// A file streamed out: one that vanishes or can't be read halfway (a remove, a re-download, a disk error) ends this
// answer, never the server (an unhandled stream error would take the whole process down).
function send(stream, res) {
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

// Someone's place: chapter, how far down it (0-1) and the whole book's percent. Returns what to log, if anything.
// offset: characters into the chapter's text (the exact spot). A book is only Finished when the reader says so
// (finished: true: paged through to the end, or the Finished button), never from a percent: a jump to the last page
// (contents, read aloud, a misclick) used to finish books by accident (ebi 2026-12-16).
//
// base (optional): the place's `at` as this device last loaded or saved it. A save on an older base than the stored
// place (a phone left open on chapter 3 while the laptop read on to chapter 9) is refused: { ok: false, stale: true,
// progress } with the place as stored, and nothing moves (a Finished still counts). Old clients send no base and
// always save. Every answer carries `at`, the base for the next save.
// Reading a book that isn't in your library (opened from Activity, a friend's shelf, a link) puts it there once you
// read past the opening (another chapter, or 2 % in), the way room guests get the film: shelved: true.
export function progress(user, id, { chapter: ch, pos, percent, offset, finished: said, base }) {
  const row = mustGet(id);
  const c = Math.max(0, Math.min(Math.max(0, (row.parts || 1) - 1), Math.floor(Number(ch) || 0)));
  const p = Math.max(0, Math.min(1, Number(pos) || 0));
  const pct = Math.max(0, Math.min(100, Number(percent) || 0));
  const off = Number.isInteger(offset) && offset >= 0 && offset < 1e8 ? offset : null;
  const done = said === true ? 1 : 0;
  const before = progressOf(user.id, row.id);
  const b = Number(base);
  if (before && base != null && base !== '' && Number.isFinite(b) && before.at > b) {
    const finished = Boolean(done) && !before.done;
    if (finished) {
      db().prepare('UPDATE book_progress SET done = 1 WHERE user_id = ? AND book_id = ?').run(user.id, row.id);
      markDone(user, 'book', row.id, row.title);
    }
    const now = progressOf(user.id, row.id);
    return { ok: false, stale: true, id: row.id, done: Boolean(now.done), at: now.at, progress: now, log: null, finished: finished ? row.title : null, now: null };
  }
  const at = Math.max(Date.now(), (before?.at || 0) + 1);
  db().prepare(`INSERT INTO book_progress (user_id, book_id, chapter, pos, percent, done, at, furthest, char_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id, book_id) DO UPDATE SET chapter = excluded.chapter, pos = excluded.pos, percent = excluded.percent,
      done = MAX(done, excluded.done), at = excluded.at, furthest = MAX(furthest, excluded.furthest), char_at = excluded.char_at`).run(user.id, row.id, c, p, pct, done, at, c, off);
  // Activity: one line per sitting (the first save after 6 quiet hours), and one when the book is finished.
  const sitting = !before || Date.now() - before.at > 6 * HOUR;
  const finished = Boolean(done) && !before?.done;
  if (finished) markDone(user, 'book', row.id, row.title);
  const shelved = (c > 0 || pct >= 2) && !onShelf(user, row.id);
  if (shelved) shelve(user.id, row.id);
  return { ok: true, id: row.id, done: Boolean(done) || Boolean(before?.done), at, shelved, log: sitting ? row.title : null, finished: finished ? row.title : null,
    now: { title: row.title, chapter: c + 1, chapters: row.parts || 1, percent: pct } };
}

// Mark as not finished (the place stays) or Reset progress (back to the start): either way the book leaves the
// year's finished books.
export function unfinish(user, id, { reset = false } = {}) {
  const row = mustGet(id);
  if (reset) db().prepare('UPDATE book_progress SET chapter = 0, pos = 0, char_at = NULL, percent = 0, done = 0, furthest = 0, at = ? WHERE user_id = ? AND book_id = ?').run(Date.now(), user.id, row.id);
  else db().prepare('UPDATE book_progress SET done = 0, at = ? WHERE user_id = ? AND book_id = ?').run(Date.now(), user.id, row.id);
  unmarkDone(user, 'book', row.id);
  return { ok: true, progress: progressOf(user.id, row.id) };
}

// Bookmarks: a spot (chapter + character offset) with a few words from it.
const bookmarkOut = (r) => ({ id: r.id, chapter: r.chapter, offset: r.char_at, percent: r.percent, snippet: r.snippet, at: r.at });
export const bookmarks = (user, id) => db().prepare('SELECT * FROM book_bookmarks WHERE user_id = ? AND book_id = ? ORDER BY chapter, char_at').all(user.id, mustGet(id).id).map(bookmarkOut);
export function saveBookmark(user, id, body) {
  const row = mustGet(id);
  if (body?.op === 'delete') {
    db().prepare('DELETE FROM book_bookmarks WHERE id = ? AND user_id = ? AND book_id = ?').run(Math.floor(Number(body.id)) || 0, user.id, row.id);
    return { ok: true, bookmarks: bookmarks(user, row.id) };
  }
  const chapter = Math.floor(Number(body?.chapter));
  const off = Math.floor(Number(body?.offset));
  if (!Number.isInteger(chapter) || chapter < 0 || chapter >= Math.max(1, row.parts || 1) || !Number.isInteger(off) || off < 0) throw fail(400, 'Where?');
  if (db().prepare('SELECT COUNT(*) AS n FROM book_bookmarks WHERE user_id = ? AND book_id = ?').get(user.id, row.id).n >= 500) throw fail(409, 'That’s a lot of bookmarks. Remove some first.');
  const pct = Math.max(0, Math.min(100, Number(body?.percent) || 0));
  db().prepare('INSERT INTO book_bookmarks (user_id, book_id, chapter, char_at, percent, snippet, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(user.id, row.id, chapter, off, pct, String(body?.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 160), Date.now());
  return { ok: true, bookmarks: bookmarks(user, row.id) };
}

// Search in a book: every match (up to 200) with the words around it. index = which match in its chapter, so the
// reader finds the same one in the text it draws. Quotes, dashes and spaces match their plain versions.
export { foldText } from '../public/book-text.js';
export async function search(user, id, q) {
  const row = mustGet(id);
  if (foldText(String(q || '').trim()).length < 2) return searchTexts([], q);
  return searchTexts(await textsOf(row.id, Infinity), q);
}

// ---------- reading together (reading.js) ----------

// Everyone else with this book on their shelf and a place in it (reading.js keeps the friends among them).
export function readersOf(user, id) {
  return db().prepare(`SELECT p.user_id AS userId, p.chapter, p.percent, p.at FROM book_progress p
    JOIN book_shelf s ON s.user_id = p.user_id AND s.book_id = p.book_id JOIN users u ON u.id = p.user_id WHERE p.book_id = ? AND p.user_id != ?
    AND COALESCE(json_extract(u.settings, '$.shareTitleActivity'), 1) != 0`).all(id, user.id);
}
// The furthest chapter this person has opened.
export const furthestOf = (user, id) => progressOf(user.id, id)?.furthest ?? 0;
// A book's title and cover for lists (highlights, the year in books); null when it's gone.
export function titleOf(id) {
  const row = rowById(id);
  return row ? { title: row.title, cover: coverUrl(row), authors: authorsOf(row) } : null;
}
// The Finished bookshelf on a profile: the latest books they finished, newest first. Books no longer on Lilin have
// nothing to open, so they're left out.
export const PROFILE_FINISHED = 15;
export function finishedBy(userId, limit = PROFILE_FINISHED) {
  let rows = [];
  try {
    rows = db().prepare(`SELECT b.*, d.at AS done_at FROM read_done d JOIN books b ON b.id = CAST(d.item_id AS INTEGER)
      WHERE d.user_id = ? AND d.kind = 'book' ORDER BY d.at DESC, b.id DESC LIMIT ?`).all(userId, limit);
  } catch { return []; } // nobody has read here yet: no table
  return rows.map((r) => ({ id: r.id, title: r.title, author: authorsOf(r)[0] || null, series: r.series || null, cover: coverUrl(r), parts: r.parts || 0, at: r.done_at }));
}
// Is this book on this person's shelf?
export const onShelf = (user, id) => shelfIds(user).has(Number(id));
// Puts a book on someone else's shelf (Read with…). Returns the book's title.
export function shareTo(user, id, otherId) {
  const row = mustGet(id);
  if (!shelfIds(user).has(row.id)) throw fail(403, 'That book isn’t in your library.');
  const had = db().prepare('SELECT 1 FROM book_shelf WHERE user_id = ? AND book_id = ?').get(otherId, row.id);
  shelve(otherId, row.id);
  return { title: row.title, had: Boolean(had) };
}
// The plain text of chapters 0..upto (Who's this?): tags out, entities in, the same words the reader shows.
const plain = (html) => String(html || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|h\d|li|blockquote|tr)>/gi, '\n')
  .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, '\'')
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
const textCache = new Map(); // book id → { mtime, texts }
export async function textsOf(id, upto) {
  const row = mustGet(id);
  if (row.format === 'pdf') throw fail(400, 'PDFs open in the PDF viewer.');
  const hit = textCache.get(row.id);
  if (hit && hit.mtime === row.mtime) return hit.texts.slice(0, upto + 1);
  const book = await load(row);
  const texts = book.chapters.map((c, i) => (row.format === 'txt' ? String(c.text || '') : plain(tidyChapter(row, book, i))));
  textCache.set(row.id, { mtime: row.mtime, texts });
  while (textCache.size > 6) textCache.delete(textCache.keys().next().value);
  return texts.slice(0, upto + 1);
}

// Takes the book out of this person's library; the file is deleted once no one else has it in theirs.
export function remove(user, id) {
  const row = mustGet(id);
  if (!canDelete(user, row)) throw fail(403, 'That book isn’t in your library.');
  db().prepare('DELETE FROM book_shelf WHERE user_id = ? AND book_id = ?').run(user.id, row.id);
  db().prepare('DELETE FROM book_progress WHERE user_id = ? AND book_id = ?').run(user.id, row.id);
  const kept = db().prepare('SELECT COUNT(*) AS n FROM book_shelf WHERE book_id = ?').get(row.id).n;
  if (kept) return { ok: true, title: row.title, kept: true };
  try { fs.unlinkSync(abs(row.path)); } catch (e) { if (e.code !== 'ENOENT') throw fail(500, 'Couldn’t delete that file.'); }
  // A PDF turned EPUB left its PDF in .pdf-originals (same folder and name): it goes with the book.
  if (row.format === 'epub') fs.rm(path.join(booksConfig().dir, '.pdf-originals', row.path.replace(/\.epub$/i, '.pdf')), { force: true }, () => {});
  forget(row.id);
  return { ok: true, title: row.title };
}

// ---------- adding books ----------

// "Pride & Prejudice: A Novel?.epub" → "Pride & Prejudice - A Novel.epub": safe on every disk, never a path.
export function safeName(name, format) {
  const base = String(name || '').normalize('NFC').replace(/\.(epub|pdf|txt)$/i, '')
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' - ').replace(/(\s*-\s*){2,}/g, ' - ').replace(/\s+/g, ' ')
    .replace(/^[\s.-]+|[\s.-]+$/g, '').slice(0, 150) || 'Book';
  return `${base}.${format}`;
}
async function freeName(folder, name) {
  await fsp.mkdir(abs(folder), { recursive: true });
  const ext = path.extname(name), stem = name.slice(0, -ext.length);
  for (let i = 1; i < 1000; i++) {
    const candidate = path.join(folder, i === 1 ? name : `${stem} (${i})${ext}`);
    try { await fsp.access(abs(candidate)); } catch { return candidate; }
  }
  throw fail(409, 'There are too many files with that name already.');
}

// A file that would hold the server up for minutes (book-preflight.js) is refused before it's in the library.
async function mustReadInTime(format, buf) {
  if (!(await readsInTime(format, format === 'pdf' ? pdfEnds(buf) : buf))) throw fail(422, format === 'epub' ? 'That file isn’t a readable EPUB.' : 'That file isn’t an EPUB, PDF or text file.');
}

// An upload from the page: the raw file in the request body, its name in ?name=. Streamed to disk (never all in
// memory), checked by its first bytes, then moved into BOOKS_DIR/Uploads.
export async function upload(req, user, name) {
  if (!canUpload(user)) throw fail(403, 'Uploading books is turned off for you on this server.');
  const { maxBytes } = booksConfig();
  if (Number(req.headers['content-length']) > maxBytes) throw fail(413, 'That file is larger than this server allows (BOOKS_MAX_MB).');
  const ext = path.extname(String(name || '')).toLowerCase();
  if (!EXTS.has(ext)) throw fail(415, 'Books can be EPUB, PDF or TXT files.');
  await fsp.mkdir(tmpDir(), { recursive: true });
  const tmp = path.join(tmpDir(), `${crypto.randomBytes(8).toString('hex')}.part`);
  const out = fs.createWriteStream(tmp);
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxBytes) throw fail(413, 'That file is larger than this server allows (BOOKS_MAX_MB).');
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
    }
    await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())));
    if (!size) throw fail(400, 'That file is empty.');
    const head = Buffer.alloc(Math.min(size, 8192));
    const fd = await fsp.open(tmp, 'r');
    try { await fd.read(head, 0, head.length, 0); } finally { await fd.close(); }
    let format = sniffFormat(head);
    if (format === 'zip' && ext === '.epub' && isLooseEpub(await fsp.readFile(tmp))) format = 'epub';
    if (format !== ext.slice(1)) throw fail(415, (format === 'epub' || format === 'pdf') ? `That file is really a ${format.toUpperCase()}: rename it and try again.` : 'That file isn’t an EPUB, PDF or text file.');
    // A file someone already has in their library: the same book on this person's shelf, not a second copy.
    const twin = await sameFile(path.relative(booksConfig().dir, tmp), size);
    if (twin) {
      fs.rm(tmp, { force: true }, () => {});
      shelve(user.id, twin.id);
      return card(twin, user);
    }
    await mustReadInTime(format, await fsp.readFile(tmp));
    const called = safeName(path.basename(String(name)), format);
    const rel = await freeName('Uploads', called);
    await fsp.rename(tmp, abs(rel));
    const row = await addFile(rel, { added_by: user.id, name: called });
    return card(row, user, null);
  } catch (e) {
    out.destroy();
    fs.rm(tmp, { force: true }, () => {});
    throw e;
  }
}

// ---------- Discover ----------

const DISCOVER_WAIT_MS = 25000;
const found = new Map(); // `${source}|${q}|${page}` → { at, data } (Gutendex is slow, people page back and forth)
const artOk = new Set(); // cover URLs Discover handed out: the only ones /api/books/art fetches
const artUrl = (u) => {
  if (!u) return null;
  artOk.add(u);
  if (artOk.size > 6000) artOk.delete(artOk.values().next().value);
  return `/api/books/art?u=${encodeURIComponent(u)}`;
};
function libraryIds(source, user) {
  const mine = shelfIds(user);
  return new Map(db().prepare('SELECT source_id, id FROM books WHERE source = ?').all(source).filter((r) => mine.has(r.id)).map((r) => [r.source_id, r.id]));
}
const withLibrary = (src, list, user) => {
  const have = libraryIds(src.name, user);
  return list.map((b) => ({ ...b, cover: artUrl(b.cover_url), inLibrary: have.get(b.id) || null }));
};

export async function discover(q, page = 1, user = null) {
  const src = activeSource();
  const query = String(q || '').trim().slice(0, 200);
  const pg = Math.max(1, Math.min(50, Number(page) || 1));
  const key = `${src.name}|${query.toLowerCase()}|${pg}`;
  const hit = found.get(key);
  const ttl = query ? HOUR : 6 * HOUR;
  let data;
  if (hit && Date.now() - hit.at < ttl) data = hit.data;
  else {
    let pending = hit?.pending;
    if (!pending) {
      pending = src.search(query, { page: pg }).then(
        (d) => { found.set(key, { at: Date.now(), data: d }); return d; },
        (e) => { if (hit?.data) found.set(key, { at: hit.at, data: hit.data }); else found.delete(key); throw e; });
      pending.catch(() => {});
      found.set(key, { at: hit?.at || 0, data: hit?.data, pending });
      while (found.size > 300) found.delete(found.keys().next().value);
    }
    // Gutendex can take over a minute: past 25 s the page gets "still looking" and asks again; the search carries on.
    const slow = new Promise((r) => { const t = setTimeout(() => r(null), DISCOVER_WAIT_MS); t.unref?.(); });
    data = await Promise.race([pending, slow]);
    if (!data && hit?.data) data = hit.data;
    if (!data) return { source: { name: src.name, label: src.label }, query, page: pg, next: null, results: [], pending: true };
  }
  return { source: { name: src.name, label: src.label }, query, page: pg, next: data.next, results: withLibrary(src, data.results, user) };
}

export async function discoverDetails(id, user = null) {
  const src = activeSource();
  const book = await src.getBookDetails(String(id || '').slice(0, 200));
  return { source: { name: src.name, label: src.label }, book: withLibrary(src, [book], user)[0] };
}

// Discover → Add to library: the source's file, saved in BOOKS_DIR/<source name>.
const adding = new Map();
export function addFromSource(user, id) {
  if (!canUpload(user)) throw fail(403, 'Adding books is turned off for you on this server.');
  const sid = String(id || '').slice(0, 200);
  if (!sid) throw fail(400, 'Which book?');
  return addFromSourceRaw(user, sid).then((row) => { shelve(user.id, row.id); return card(row, user); });
}
// The source's file for its own id, saved in BOOKS_DIR/<source name> (once, however many ask at the same time).
// extra: what's already known about the book (Discover's catalogue), over what the source says.
// verify: checks the downloaded file first (book-check.js), refusing it with a 422 wrong_copy (soft: the right book in
// poor shape, the error carries the download for a last resort); scope: "<work>|<lang>" the refusal is remembered for
// (book_rejects: another book for this work isn't another book for every work); got: an earlier download to use.
function addFromSourceRaw(user, sid, extra = {}, src = activeSource(), { verify = null, scope = '', got: had = null } = {}) {
  const have = db().prepare('SELECT * FROM books WHERE source = ? AND source_id = ?').get(src.name, sid);
  if (have) return Promise.resolve(have);
  const key = `${src.name}|${sid}`;
  if (!adding.has(key)) {
    adding.set(key, (async () => {
      const got = had || await src.downloadBook(sid, { maxBytes: booksConfig().maxBytes });
      if (verify) {
        const sum = crypto.createHash('sha1').update(got.body).digest('hex');
        // The same file refused before (another source's id for it, another mirror): the same answer, unweighed.
        const known = rejected(`sha1:${sum}|${scope}`);
        let verdict = known && !known.soft ? { ok: false, why: `${known.why} (the same file as before)` } : null;
        if (!verdict && !(await readsInTime(got.format, got.format === 'pdf' ? pdfEnds(got.body) : got.body))) verdict = { ok: false, why: 'it takes too long to read' };
        if (!verdict) { const meta = await fileMeta(got.body); verdict = meta ? await verify(meta) : { ok: true }; }
        if (!verdict.ok) {
          for (const k of [`sha1:${sum}|${scope}`, `id:${src.name}|${sid}|${scope}`]) reject(k, verdict);
          throw Object.assign(fail(422, 'That copy is another book.'), {
            code: 'wrong_copy', why: verdict.why, soft: Boolean(verdict.soft), problems: verdict.problems?.length || (verdict.soft ? 1 : 0),
            poor: Boolean(verdict.poor), got: verdict.soft ? got : null,
          });
        }
      }
      else await mustReadInTime(got.format, got.body);
      // Already in the library under another name (the source saved its own copy in the folder): use that one.
      const twin = await sameFile('', got.body.length, got.body);
      if (twin) {
        db().prepare('UPDATE books SET source = ?, source_id = ? WHERE id = ?').run(src.name, sid, twin.id);
        const fill = Object.fromEntries(['title', 'description', 'cover_url', 'ol_id', 'rating', 'rating_count', 'series', 'series_pos']
          .filter((k) => extra[k] != null && extra[k] !== '').map((k) => [k, extra[k]]));
        if (extra.authors?.length) fill.authors = JSON.stringify(extra.authors);
        for (const [k, v] of Object.entries(fill)) db().prepare(`UPDATE books SET ${k} = ? WHERE id = ?`).run(v, twin.id);
        if (fill.cover_url) { db().prepare('UPDATE books SET has_cover = 0 WHERE id = ?').run(twin.id); queueCovers(); }
        shelve(user.id, twin.id);
        return rowById(twin.id);
      }
      // The folder: "the catalogue" → "Catalogue"
      const folder = safeName(src.label.replace(/^the\s+/i, '').replace(/^./, (ch) => ch.toUpperCase()), 'x').replace(/\.x$/, '');
      const name = extra.title ? safeName([extra.authors?.[0], extra.title].filter(Boolean).join(' - '), got.format) : safeName(got.filename, got.format);
      const rel = await freeName(folder, name);
      const tmp = path.join(tmpDir(), `${crypto.randomBytes(8).toString('hex')}.part`);
      await fsp.mkdir(tmpDir(), { recursive: true });
      await fsp.writeFile(tmp, got.body);
      await fsp.rename(tmp, abs(rel));
      return addFile(rel, { title: got.book.title, authors: got.book.authors, description: got.book.description, cover_url: got.book.cover_url,
        ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v != null && v !== '')), source: src.name, source_id: sid, added_by: user.id });
    })().finally(() => adding.delete(key)));
  }
  return adding.get(key);
}

// How many words a downloaded file holds (fileMeta): an EPUB's (copyQuality reads it all), a PDF's from its pages.
function metaWords(meta) {
  if (meta?.kind === 'epub') return meta.quality?.words || wordCount(meta.text || '');
  const p = meta?.peek;
  if (!p?.text) return 0;
  const words = wordCount(p.text);
  return p.read && p.pages > p.read ? Math.round((words / p.read) * p.pages) : words;
}
// What a downloaded file says it is, for book-check.js: an EPUB's title, authors, ISBNs and text, or a PDF's first
// pages and text (tools/pdf-peek.py, with the PDF converter's Python). null when it can't tell.
const PEEK = fileURLToPath(new URL('../tools/pdf-peek.py', import.meta.url));
export async function fileMeta(buf) {
  try {
    const kind = isLooseEpub(buf) ? 'epub' : sniffFormat(buf.subarray(0, 8192));
    if (kind === 'epub') {
      const e = parseEpub(buf);
      const parts = epubParts(e);
      return { kind, title: e.title, authors: e.authors, isbns: e.isbns, images: e.images, parts, text: parts.join(' '), quality: copyQuality(e) };
    }
    const py = booksConfig().pdfPython;
    if (kind === 'pdf' && py) {
      await fsp.mkdir(tmpDir(), { recursive: true });
      const tmp = path.join(tmpDir(), `${crypto.randomBytes(8).toString('hex')}.peek.pdf`);
      await fsp.writeFile(tmp, buf);
      try {
        const out = await new Promise((resolve, reject) => execFile(py, ['-I', PEEK, tmp], { timeout: 2 * MIN, maxBuffer: 16 << 20 }, (err, stdout) => (err ? reject(err) : resolve(stdout))));
        return { kind, peek: JSON.parse(out) };
      } finally { await fsp.rm(tmp, { force: true }); }
    }
  } catch { /* unreadable: the import marks it broken */ }
  return null;
}

// Discover's covers, fetched here (the page only talks to Lilin) and shrunk once into CACHE_DIR/book-art.
export async function art(res, u) {
  const name = crypto.createHash('sha1').update(String(u)).digest('hex');
  const f = artDir && path.join(artDir, `${name}.jpg`);
  let buf = null;
  // Already shrunk (only covers Discover handed out ever are): served after a restart too, when the page still holds
  // cards from before it and the list of handed-out covers starts empty.
  try { buf = f && fs.readFileSync(f); } catch { /* not yet */ }
  if (!buf && !artOk.has(u)) throw fail(404, 'Not found.');
  if (!buf) {
    const img = await fetchImage(u);
    if (!img) throw fail(404, 'No cover.');
    buf = (await shrink(img)) || null;
    if (!buf) throw fail(404, 'No cover.');
    if (f) { try { fs.mkdirSync(artDir, { recursive: true }); fs.writeFileSync(f, buf); } catch { /* serve it anyway */ } }
  }
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=604800', 'X-Content-Type-Options': 'nosniff' });
  res.end(buf);
}

// ---------- Discover: the catalogue (book-catalogue.js) ----------
// Open Library's books with their real covers (through /api/books/art), each marked when it's in the library.
// Marked for this person: in *their* library (someone else having it doesn't count).
function inLibraryByWork(user) {
  const mine = shelfIds(user);
  return new Map(db().prepare("SELECT ol_id, id FROM books WHERE ol_id IS NOT NULL AND ol_id <> ''").all().filter((r) => mine.has(r.id)).map((r) => [r.ol_id, r.id]));
}
// The cover: Apple Books' publisher artwork once it's been looked up (book-art.js), Open Library's until then.
const shown = (have, lang, home = false) => (c) => ({ ...c, cover: artUrl(betterCover(c.title, c.authors?.[0], lang, { home, alt: c.workTitle }) || c.cover_url), inLibrary: have.get(c.id) || c.also?.map((id) => have.get(id)).find(Boolean) || null });
const showAll = (list, user, lang, home = false) => { const f = shown(inLibraryByWork(user), lang, home); return list.map(f); };

// lang: the reading language picked in Discover (book-catalogue.js LANGS, or 'any'; English when unknown).
export async function catalogueHome(lang, user = null) {
  const d = await catalogue.namedHome(await catalogue.home(catalogue.cleanLang(lang)));
  const src = activeSource();
  const hero = d.hero.map((c) => ({ ...c, description: betterBlurb(c.title, c.authors?.[0], d.lang, c.workTitle) || c.description }));
  return { source: { name: src.name, label: src.label }, genres: d.genres, lang: d.lang, hero: showAll(hero, user, d.lang, true), top: showAll(d.top, user, d.lang, true), trending: showAll(d.trending, user, d.lang, true),
    rows: d.rows.map((r) => ({ ...r, items: showAll(r.items, user, d.lang, true) })) };
}
export async function catalogueGenre(id, sort, page, lang, user = null) {
  const d = await catalogue.named(await catalogue.genre(String(id || ''), String(sort || 'popular'), page, catalogue.cleanLang(lang)));
  return { ...d, items: showAll(d.items, user, catalogue.cleanLang(lang)) };
}
// opts: exact (as typed, no correction), rules (other spellings for a search that finds nothing)
export async function catalogueSearch(q, page, lang, user = null, opts = {}) {
  const d = await catalogue.named(await catalogue.searchForgiving(q, page, catalogue.cleanLang(lang), opts));
  return { ...d, items: showAll(d.items, user, catalogue.cleanLang(lang)) };
}
export async function catalogueBook(id, lang, user = null) {
  const d = await catalogue.named(await catalogue.details(String(id || ''), catalogue.cleanLang(lang)));
  const have = inLibraryByWork(user);
  const l = catalogue.cleanLang(lang);
  const better = await findBlurb(d.title, d.authors?.[0], l, { alt: d.workTitle }).catch(() => null);
  return { book: { ...shown(have, l)(d), ...(better ? { description: better } : {}), seriesBooks: d.seriesBooks.map(shown(have, l)) } };
}

// Is there a copy of this catalogue book at the book source? Searches the source for its title and author and
// picks the best match (book-catalogue.js pickCopy). Remembered for an hour, found or not.
const copies = new Map(); // work id → { at, copy, pending }
export const forgetCopies = () => copies.clear(); // (tests: a source's list changed)
// Copies set aside (source|id → until when): a file that turned out to be another book for as long as Lilin runs, one
// that wouldn't download (a source down for a while, a mirror's 500) for half an hour, so a passing outage doesn't
// cost that copy for good.
const setAside = new Map();
// Refusals remembered across restarts (book_rejects): for good when the file is another book, as poor (soft) when it
// is the book in poor shape, so it's tried last next time.
const rejected = (key) => db().prepare('SELECT why, soft FROM book_rejects WHERE key = ?').get(String(key).slice(0, 500)) || null;
function reject(key, verdict) {
  db().prepare(`INSERT INTO book_rejects (key, why, soft, at, words) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET why = excluded.why, soft = MIN(soft, excluded.soft), at = excluded.at, words = excluded.words`)
    .run(String(key).slice(0, 500), String(verdict.why || '').slice(0, 300), verdict.soft ? 1 : 0, Date.now(), verdict.poor && verdict.words ? verdict.words : null);
}
const wrongCopies = {
  has: (k) => { const until = setAside.get(k); if (until && until < Date.now()) setAside.delete(k); return Boolean(until && until >= Date.now()); },
  add: (k, ms = Infinity) => { setAside.set(k, Math.max(setAside.get(k) || 0, Date.now() + ms)); while (setAside.size > 2000) setAside.delete(setAside.keys().next().value); },
};
export async function findCopy(id, lang) {
  const src = activeSource();
  const wid = String(id || '');
  const l = catalogue.cleanLang(lang);
  const two = l === 'any' ? 'any' : catalogue.LANGS[l] || null; // what the book source is asked for: 'sv', or 'any'
  if (!/^OL\d{1,12}W$/.test(wid) && !catalogue.isGoogleId(wid)) throw fail(400, 'That isn’t a book from Discover.');
  const own = { name: src.name, label: src.label };
  const shelf = typesetSources();
  // Set aside for now, or refused for good for this book (book_rejects); known: refused as poor, tried last.
  const refused = (name, cid) => wrongCopies.has(`${name}|${cid}`) || rejected(`id:${name}|${cid}|${wid}|${l}`)?.soft === 0;
  const poor = (name, cid) => rejected(`id:${name}|${cid}|${wid}|${l}`)?.soft === 1;
  const label = (c) => (c?.source === 'gutenberg' ? { name: 'gutenberg', label: 'Project Gutenberg' }
    : shelf.filter((x) => x.name === c?.source).map((x) => ({ name: x.name, label: x.label }))[0] || own);
  const hit = copies.get(`${src.name}|${wid}|${l}`);
  if (hit?.pending) return hit.pending;
  if (hit && Date.now() - hit.at < (hit.copy ? HOUR : 20 * MIN)) return { source: label(hit.copy), copy: hit.copy };
  const pending = (async () => {
    const book = catalogue.withWriter(await catalogue.details(wid, l), await catalogue.writer(wid).catch(() => null));
    let copy = null;
    // Out of copyright (before 1930, or no year known: Open Library has none for The Invisible Man): Project
    // Gutenberg's proofread EPUB, when it has the book itself (same title and writer; it only holds old books).
    // English classics typeset by hand (Standard Ebooks, Planet eBook, Global Grey; ebi's picks): their EPUB first,
    // whatever the year (Planet eBook has 1984). The list sources are searched locally, so the writer alone is asked
    // too ("Orwell" finds "1984" for "Nineteen Eighty-Four"); rankCopies still has to call it the same book.
    if (two === 'en' || two === 'any') {
      const surname = (book.authors[0] || '').trim().split(/\s+/).pop() || '';
      const titles = [...new Set([book.workTitle, book.title].filter(Boolean).map((t) => catalogue.coreTitle(t)))];
      for (const ts of shelf) {
        if (copy) break;
        const local = typeof ts.catalogue === 'function';
        const queries = local ? [...titles, surname] : [...titles.map((t) => `${t} ${surname}`.trim()), ...titles];
        const pool = new Map();
        for (const q of [...new Set(queries.filter(Boolean))]) {
          let down = false;
          const r = await ts.search(q).catch(() => { down = true; return null; });
          if (down) break; // not answering: its other searches would only wait out the same timeout
          for (const x of r?.results || []) if (x?.id && !pool.has(x.id)) pool.set(x.id, x);
          if (!local && pool.size && catalogue.rankCopies([...pool.values()], book)[0]?.k < 10) break;
        }
        const best = catalogue.rankCopies([...pool.values()].filter((x) => !refused(ts.name, x.id)), book)[0];
        if (best && best.k < 1000) copy = { id: best.r.id, format: best.r.format, source: ts.name, title: best.r.title, authors: best.r.authors, about: ts.label };
      }
    }
    const pg = !copy && (!book.year || book.year < 1930) && src.name !== 'gutendex' ? classicsSource() : null;
    if (pg) {
      const pool = new Map();
      const surname = (book.authors[0] || '').trim().split(/\s+/).pop() || '';
      // Then the title alone: the writer's spelling here may not be Gutenberg's ("Dostoievski", "Dostoyevsky").
      // As written: Gutenberg's search wants the accents ("roda rummet" finds nothing, "Röda rummet" finds Strindberg).
      const titles = [...new Set([book.workTitle, book.title].filter(Boolean).map((t) => String(t).split(/[:([\]]|\s[-–—]\s/)[0].replace(/[.,;]+$/, '').trim()).filter(Boolean))];
      for (const q of [...new Set([...titles.map((t) => `${t} ${surname}`.trim()), ...titles])]) {
        const r = await pg.search(q, { lang: two === 'any' ? null : two }).catch(() => null);
        for (const x of r?.results || []) if (x?.id && !pool.has(x.id)) pool.set(x.id, x);
      }
      const best = catalogue.rankCopies([...pool.values()].filter((x) => !refused(pg.name, x.id)), book)[0];
      if (best && best.k < 1000) copy = { id: best.r.id, format: best.r.format, source: pg.name, about: 'Project Gutenberg' };
    }
    if (copy) { /* found above */ } else if (src.name === 'openlibrary') {
      const rec = await src.getBookDetails(wid).catch(() => null);
      if (rec?.download_url) copy = { id: wid, format: rec.format };
    } else {
      const author = (book.authors[0] || '').trim();
      const surname = author.split(/\s+/).pop() || '';
      // The title in the reading language first ("Harry Potter och de vises sten"), then the original one. Every
      // search's hits are pooled: stop at a clean EPUB of the book itself, else take the best of them all.
      const tries = [...new Set([`${book.title} ${surname}`.trim(), `${book.title} ${author}`.trim(), book.title,
        book.workTitle && `${book.workTitle} ${surname}`.trim(), book.workTitle && `${book.workTitle} ${author}`.trim()].filter(Boolean))];
      const pool = new Map();
      let answered = 0, lastErr = null;
      for (const q of tries) {
        const r = await src.search(q, { page: 1, lang: two }).catch((e) => { lastErr = e; return null; });
        if (r) answered++;
        for (const x of r?.results || []) if (x?.id && !pool.has(x.id)) pool.set(x.id, x);
        if (catalogue.rankCopies([...pool.values()], book)[0]?.k < 10) break;
      }
      // The source didn't answer at all: say so, and don't remember "no copy" for a book it may well have.
      if (!answered && !copy) {
        console.warn(`[books] ${src.name} didn't answer for "${book.title}": ${lastErr?.message || 'no reason given'}`);
        throw fail(503, 'The book source isn’t answering. Try again in a bit.');
      }
      const usable = [...pool.values()].filter((x) => !refused(src.name, x.id));
      const ranked = catalogue.rankCopies(usable, book, await catalogue.isbnVerdicts(usable, book).catch(() => null))
        .map((x, i) => ({ ...x, i, poor: poor(src.name, x.r.id) })).sort((a, b) => a.poor - b.poor || a.i - b.i);
      const pick = ranked[0]?.r;
      // The runners-up: tried in turn when a download turns out to be another book (fileIsBook).
      if (pick) copy = { id: pick.id, format: pick.format, title: pick.title, about: String(pick.description || '').slice(0, 200), alts: ranked.slice(1, 5).map(({ r, k }) => ({ id: r.id, format: r.format, title: r.title, k })) };
    }
    copies.set(`${src.name}|${wid}|${l}`, { at: Date.now(), copy });
    while (copies.size > 500) copies.delete(copies.keys().next().value);
    return { source: label(copy), copy };
  })();
  copies.set(`${src.name}|${wid}|${l}`, { ...hit, pending });
  try { return await pending; } catch (e) { copies.delete(`${src.name}|${wid}|${l}`); throw e; }
}

// Discover → Read now / Add to library for a catalogue book: the source's copy, saved with the catalogue's title,
// authors, blurb, cover, rating and series.
const ADD_BUDGET = 15 * MIN;
// kept: the best poor copy (right book, poor shape) an earlier source turned up, for when nothing better does.
export async function addFromCatalogue(user, id, lang, tries = 0, deadline = 0, kept = null) {
  if (!canUpload(user)) throw fail(403, 'Adding books is turned off for you on this server.');
  const wid = String(id || '');
  // Already on the server (someone else's library, or yours): the same file, now on your shelf too.
  // Not a file that won't open, and not another language's copy (someone's English Harry Potter isn't the Swedish one
  // asked for); a copy whose language isn't known counts.
  const want = catalogue.LANGS[catalogue.cleanLang(lang)] || null;
  const have = db().prepare('SELECT * FROM books WHERE ol_id = ? AND broken = 0 ORDER BY id DESC').all(wid)
    .find((r) => !want || catalogue.cleanLang(lang) === 'any' || !r.language || String(r.language).toLowerCase().split('-')[0] === want);
  if (have) { shelve(user.id, have.id); return card(have, user); }
  const { copy } = await findCopy(wid, lang);
  if (!copy) throw fail(404, 'No copy of this book was found.');
  // The writer's English name on the shelf too ("Fyodor Dostoyevsky", not the edition's "Fiódor Dostoievski").
  const book = await catalogue.named(await catalogue.details(wid, catalogue.cleanLang(lang)), 8000);
  const from = copy.source === 'gutenberg' ? classicsSource() : typesetSources().find((x) => x.name === copy.source) || activeSource();
  const extra = {
    title: book.title, authors: book.authors, description: book.description, cover_url: book.cover_url,
    ol_id: book.id, rating: book.rating, rating_count: book.ratings, series: book.series, series_pos: book.seriesPos,
  };
  // The file itself must be this book (book-check.js: its title, authors, ISBN, length, language), else the next-best
  // copy, then give up.
  // Checked against every spelling of the writer (catalogue.writer: "Фёдор Достоевский", "Fyodor Dostoyevsky"…).
  const sure = catalogue.withWriter(book, await catalogue.writer(wid).catch(() => null));
  // Planet eBook's files name the book but not the writer: its listing's writer stands in.
  const vouched = (meta) => (copy.source === 'planetebook' && !(meta.authors || []).length ? { ...meta, authors: copy.authors || [] } : meta);
  const scope = `${wid}|${catalogue.cleanLang(lang)}`; // what a refusal is remembered for (book_rejects)
  const check = (meta) => (meta.kind === 'pdf' ? checkPdf(meta.peek, sure, catalogue.cleanLang(lang)) : checkMeta(vouched(meta), sure, catalogue.cleanLang(lang)));
  // A copy far shorter than one already seen to be this book (a poor copy kept in mind): one volume of two, or an
  // excerpt (a Norwegian Wood PDF that was Kodansha's volume 2, 61 000 words, after two 120 000-word copies). Worse
  // than the poor ones: kept only after them.
  let longest = Math.max(kept?.longest || 0, db().prepare("SELECT MAX(words) AS n FROM book_rejects WHERE soft = 1 AND key LIKE '%|' || ?").get(scope)?.n || 0);
  const verify = async (meta) => {
    const v = await check(meta);
    const words = metaWords(meta);
    if ((v.ok || v.poor) && words && longest && words < longest * 0.7) {
      return { ok: false, soft: true, problems: [...(v.problems || []), 'short', 'short', 'short'], why: `only ${words} words where another copy has ${longest} (one volume of several, or an excerpt?)` };
    }
    if (v.poor && words) { longest = Math.max(longest, words); return { ...v, words }; }
    return v;
  };
  let row = null, fallback = kept, lastError = null;
  // Copies tried one after another until one is the book, but not for ever: a run of slow mirrors (6 minutes each at
  // worst) stops after ADD_BUDGET, with what failed last.
  const until = (deadline ||= Date.now() + ADD_BUDGET);
  for (const c of [copy, ...(copy.alts || [])]) {
    if (Date.now() > until && (lastError || fallback)) { lastError ||= fail(504, 'Getting this book is taking too long right now. Try again later.'); break; }
    try { row = await addFromSourceRaw(user, c.id, extra, from, { verify, scope }); break; } catch (e) {
      // A copy that won't download (a mirror's 500, a timeout): the next one, not a failed add.
      if (e.code !== 'wrong_copy') { lastError = e; console.warn(`[books] ${from.name} ${c.id} for "${book.title}" didn't download: ${e.message}`); continue; }
      console.warn(`[books] ${from.name} ${c.id} for "${book.title}" refused: ${e.why}`);
      // The right book in poor shape (scanned pages, pictures missing, paragraphs cut at page ends): kept in mind for
      // when nothing better turns up, the one with the fewest problems.
      if (e.soft) { if (!fallback || e.problems < fallback.problems) fallback = { c, from, got: e.got, why: e.why, problems: e.problems }; continue; }
      wrongCopies.add(`${from.name}|${c.id}`);
    }
  }
  // A classics copy (Standard Ebooks, Planet eBook, Global Grey, Gutenberg) that wouldn't download or wasn't the book:
  // set aside, and the next source asked, down to BOOK_PROVIDER.
  // A poor one too, while there's time: the next source may have it clean.
  if (!row && copy.source && tries < 5 && !(fallback && Date.now() > until)) {
    if (!wrongCopies.has(`${from.name}|${copy.id}`)) wrongCopies.add(`${from.name}|${copy.id}`, 30 * MIN); // didn't download: for now
    for (const k of [...copies.keys()]) if (k.includes(`|${wid}|`)) copies.delete(k);
    if (Date.now() > until && !fallback) throw lastError || fail(504, 'Getting this book is taking too long right now. Try again later.');
    if (fallback) fallback.longest = longest;
    return addFromCatalogue(user, id, lang, tries + 1, until, fallback);
  }
  // Nothing better: the poor copy after all, and the card and the log say so.
  if (!row && fallback) {
    console.warn(`[books] kept ${fallback.from.name} ${fallback.c.id} for "${book.title}" as a last resort: ${fallback.why}`);
    row = await addFromSourceRaw(user, fallback.c.id, extra, fallback.from, { got: fallback.got });
    db().prepare('UPDATE books SET quality = ? WHERE id = ?').run(String(fallback.why).slice(0, 300), row.id);
  }
  if (!row && lastError) throw lastError;
  if (!row) {
    for (const k of [...copies.keys()]) if (k.includes(`|${wid}|`)) copies.delete(k);
    throw fail(404, 'No good copy of this book was found.');
  }
  if (!row.ol_id) db().prepare('UPDATE books SET ol_id = ?, rating = ?, rating_count = ?, meta_at = ? WHERE id = ?').run(book.id, book.rating, book.ratings, Date.now(), row.id);
  shelve(user.id, row.id);
  return card(rowById(row.id), user);
}

// Read now / Add to library through Cloudflare: a proxy gives up on an answer after 100 s (a 524 the page can only
// show as an error), and finding, downloading and checking a copy can take minutes (the LibGen wrapper's mirrors).
// With `wait` the request answers within that many seconds, { pending: true } (202) while the add carries on, and the
// page asks again: the same add is joined, never started twice, and its result (or error) is handed over once.
const addJobs = new Map(); // `${user}|${work}|${lang}` → { promise, done, book, error, at }
export async function addFromCatalogueWaiting(user, id, lang, waitMs = Infinity) {
  if (!canUpload(user)) throw fail(403, 'Adding books is turned off for you on this server.');
  const key = `${user.id}|${String(id || '')}|${catalogue.cleanLang(lang)}`;
  for (const [k, j] of addJobs) if (j.done && Date.now() - j.at > 30 * MIN) addJobs.delete(k);
  let job = addJobs.get(key);
  if (!job) {
    job = { done: false, at: Date.now() };
    job.promise = addFromCatalogue(user, id, lang).then((book) => { job.book = book; }, (error) => { job.error = error; })
      .finally(() => { job.done = true; job.at = Date.now(); });
    addJobs.set(key, job);
  }
  if (!job.done && waitMs > 0) {
    let timer;
    await Promise.race([job.promise, new Promise((r) => { timer = setTimeout(r, Math.min(waitMs, 2 ** 31 - 1)); })]);
    clearTimeout(timer);
  }
  if (!job.done) return { pending: true };
  addJobs.delete(key);
  if (job.error) throw job.error;
  return { book: job.book };
}
// Is there a copy? The same, for the book sheet's first look (the wrapper's search can take minutes too).
export async function findCopyWaiting(id, lang, waitMs = Infinity) {
  const look = findCopy(id, lang);
  if (!(waitMs < Infinity)) return look;
  let timer;
  const late = new Promise((r) => { timer = setTimeout(() => r({ pending: true }), waitMs); });
  look.catch(() => {}); // asked again later: that ask gets the error
  try { return await Promise.race([look, late]); } finally { clearTimeout(timer); }
}

export function summary() {
  const { dir, provider } = booksConfig();
  return { dir, provider, ...lastScan, watching: Boolean(watcher), pdfToEpub: Boolean(booksConfig().pdfPython), lastConvert };
}
