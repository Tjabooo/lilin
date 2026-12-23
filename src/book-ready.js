// A book's chapters as the reader gets them (tidied, book-clean.js) and its word counts, kept in CACHE_DIR/book-ready:
// reading a whole book through for scanning mistakes and tidying it takes a second or two, and was done again after
// every restart and whenever a few other books had been opened since, while someone looked at a spinner.
// One gzipped file per book. It counts only for the same file, cut the same way, made by the same code (a hash of the
// files that do the tidying): anything else is made again. Safe to delete.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip);
let dir = null;
export function initReady(cacheDir) { dir = cacheDir ? path.join(cacheDir, 'book-ready') : null; }

const MADE_BY = ['book-clean.js', 'book-scan.js', 'book-files.js', 'book-titles.js', 'book-titles.txt', 'english-words.txt', 'english-pairs.gz', 'books.js', '../public/book-style.js'];
let code = null;
const codeKey = () => {
  if (code) return code;
  const h = crypto.createHash('sha1');
  for (const f of MADE_BY) { try { h.update(fs.readFileSync(new URL(f, import.meta.url))); } catch { h.update('-'); } }
  return (code = h.digest('hex').slice(0, 16));
};
const keyOf = (row, book) => JSON.stringify([codeKey(), row.path, row.mtime, row.size, row.source || '', Boolean(book.split), book.chapters.length]);
const fileOf = (id) => path.join(dir, `${id}.gz`);

// { html: [per chapter], words: [per chapter], entryWords: [per contents entry] } or null
export async function readReady(row, book) {
  if (!dir) return null;
  try {
    const d = JSON.parse(await gunzip(await fsp.readFile(fileOf(row.id))));
    return d.key === keyOf(row, book) && d.html.length === book.chapters.length ? d : null;
  } catch { return null; }
}
export async function writeReady(row, book, data) {
  if (!dir) return;
  const tmp = `${fileOf(row.id)}.${process.pid}.tmp`;
  try {
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(tmp, await gzip(JSON.stringify({ key: keyOf(row, book), ...data }), { level: 5 }));
    await fsp.rename(tmp, fileOf(row.id));
  } catch { fsp.rm(tmp, { force: true }).catch(() => {}); /* no room: it's made again next time */ }
}
export function forgetReady(id) { if (dir) fs.rm(fileOf(id), { force: true }, () => {}); }
