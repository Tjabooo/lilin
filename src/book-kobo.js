// Books → a Kobo e-reader. Kobo opens a plain .epub with Adobe's old engine (odd margins, no reading stats, fonts and
// spacing often ignored) and a .kepub.epub with its own, the one its shop's books use (kobolabs/epub-spec, "Sideloading").
// Its own engine wants every sentence in a numbered <span class="koboSpan"> to keep your place, highlights and notes,
// and the text inside two <div>s for its page margins: that's all this adds. It stays a valid EPUB that every other
// reader opens. Kept in CACHE_DIR/book-kobo, made again when the book's file changes. Safe to delete.
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { joinPath, openZip } from './book-files.js';
import { zipWriter } from './manga-epub.js';

const deflate = promisify(zlib.deflateRaw);
const VERSION = 1; // up when the output changes: the kept copies are made again
const KEEP_MS = 14 * 24 * 3600 * 1000;
let dir = null;
export function initKobo(cacheDir) { dir = cacheDir ? path.join(cacheDir, 'book-kobo') : null; }

const TOKENS = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+/g;
const SENTENCES = /[\s\S]*?[.!?:…]["'”’»)\]]*\s+|[\s\S]+$/g;
const LEAVE = new Set(['script', 'style', 'svg', 'math', 'title', 'textarea', 'audio', 'video', 'object']); // (with or without a prefix)
const PARAGRAPH = /^(?:p|h[1-6]|ol|ul|dl|table|blockquote|div)$/;
const RESET = '<style type="text/css">div#book-columns, div#book-inner { margin: 0; padding: 0; border: 0; }</style>';

// One chapter with Kobo's spans. Anything that doesn't read back exactly is handed back untouched.
export function koboChapter(xhtml) {
  if (/koboSpan/.test(xhtml)) return xhtml;
  const open = /<body\b(?:"[^"]*"|'[^']*'|[^'">])*>/i.exec(xhtml), end = xhtml.search(/<\/body\s*>/i);
  if (!open || /\/>$/.test(open[0]) || end < open.index) return xhtml;
  const from = open.index + open[0].length, body = xhtml.slice(from, end);
  const tokens = body.match(TOKENS) || [];
  if (tokens.join('') !== body) return xhtml;
  let para = 0, seg = 0, left = null, depth = 0; // left: the element being left alone, and how deep in it
  const span = (inner) => `<span class="koboSpan" id="kobo.${Math.max(1, para)}.${++seg}">${inner}</span>`;
  let out = '';
  for (const t of tokens) {
    if (t[0] !== '<') {
      out += left || !t.trim() ? t : t.match(SENTENCES).map((s) => (s.trim() ? span(s) : s)).join('');
      continue;
    }
    const m = /^<(\/?)(?:[\w-]+:)?([a-z][\w-]*)/i.exec(t);
    if (!m) { if (!/^<[!?]/.test(t)) return xhtml; out += t; continue; } // a bare "<": not well formed
    const name = m[2].toLowerCase(), closing = Boolean(m[1]), alone = /\/>$/.test(t);
    if (left) {
      if (name === left && !alone) { depth += closing ? -1 : 1; if (!depth) left = null; }
      out += t; continue;
    }
    if (LEAVE.has(name) && !closing && !alone) { left = name; depth = 1; out += t; continue; }
    if (!closing && (PARAGRAPH.test(name) || name === 'img')) { para++; seg = 0; }
    out += name === 'img' && alone ? span(t) : t;
  }
  const head = xhtml.slice(0, open.index), styled = head.replace(/<\/head\s*>/i, (h) => `${RESET}${h}`);
  return `${styled}${open[0]}<div id="book-columns"><div id="book-inner">${out}</div></div>${xhtml.slice(end)}`;
}

const attrOf = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1] ?? null;
// The cover on the Kobo's shelf: older books name it only in EPUB 2's <meta name="cover">, newer ones only in EPUB 3's
// properties="cover-image". Kobo reads both ways, so the book gets both.
export function koboCover(opf) {
  const items = opf.match(/<(?:[\w-]+:)?item\b[^>]*>/gi) || [];
  const meta = (opf.match(/<(?:[\w-]+:)?meta\b[^>]*>/gi) || []).find((t) => attrOf(t, 'name') === 'cover');
  const marked = items.find((t) => /\bcover-image\b/.test(attrOf(t, 'properties') || ''));
  if (marked && !meta && attrOf(marked, 'id')) return opf.replace(/<\/((?:[\w-]+:)?)metadata\s*>/i, (end, ns) => `<${ns}meta name="cover" content="${attrOf(marked, 'id')}"/>${end}`);
  const named = !marked && meta && items.find((t) => attrOf(t, 'id') === attrOf(meta, 'content') && /^image\//i.test(attrOf(t, 'media-type') || ''));
  if (!named) return opf;
  const props = attrOf(named, 'properties');
  return opf.replace(named, () => (props == null ? named.replace(/\s*\/?>$/, ' properties="cover-image"/>') : named.replace(/(\sproperties\s*=\s*["'])/i, '$1cover-image ')));
}

// A book without a cover of its own (Lilin's from-PDF ones, some old ones) would be a blank tile on the Kobo: it gets the
// one Lilin shows, as the shelf picture and as its first page (a page of its own, as Kobo asks).
const COVER_PAGE = '<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Cover</title><style type="text/css">html, body { margin: 0; padding: 0; text-align: center; } img { max-width: 100%; height: 100%; }</style></head><body><img src="lilin-cover.jpg" alt=""/></body></html>';
export function addCover(opf) {
  if (/cover-image|name\s*=\s*["']cover["']/i.test(opf)) return null;
  const out = opf.replace(/<\/((?:[\w-]+:)?)metadata\s*>/i, (end, ns) => `<${ns}meta name="cover" content="lilin-cover"/>${end}`)
    .replace(/<((?:[\w-]+:)?)manifest\b[^>]*>/i, (tag, ns) => `${tag}<${ns}item id="lilin-cover" href="lilin-cover.jpg" media-type="image/jpeg" properties="cover-image"/><${ns}item id="lilin-cover-page" href="lilin-cover.xhtml" media-type="application/xhtml+xml"/>`)
    .replace(/<((?:[\w-]+:)?)spine\b[^>]*>/i, (tag, ns) => `${tag}<${ns}itemref idref="lilin-cover-page"/>`);
  return (out.match(/lilin-cover/g) || []).length === 6 ? out : null;
}

// The whole book: { buf, fixed }. fixed: a picture book with set pages (Kobo's name for those is .fxl.kepub.epub).
export async function koboEpub(buf, cover = null) {
  const zip = openZip(buf);
  const root = /<rootfile\b[^>]*>/i.exec(zip.text('META-INF/container.xml') || '')?.[0];
  const opfPath = root && attrOf(root, 'full-path');
  const opf = opfPath && zip.text(opfPath);
  if (!opf) throw new Error('no OPF');
  const fixed = /rendition:layout["'][^>]*>\s*pre-paginated/i.test(opf);
  const base = path.posix.dirname(opfPath) === '.' ? '' : path.posix.dirname(opfPath);
  const items = new Map((opf.match(/<(?:[\w-]+:)?item\b[^>]*>/gi) || []).map((t) => [attrOf(t, 'id'), t]));
  const chapters = new Set();
  for (const ref of opf.match(/<(?:[\w-]+:)?itemref\b[^>]*>/gi) || []) {
    const it = items.get(attrOf(ref, 'idref')), href = it && attrOf(it, 'href');
    if (href && /html/i.test(attrOf(it, 'media-type') || '')) chapters.add(joinPath(base, href));
  }
  const covered = cover && !fixed ? addCover(opf) : null;
  const parts = [];
  const out = zipWriter(async (b) => { parts.push(b); });
  await out.add('mimetype', 'application/epub+zip');
  for (const name of zip.names()) {
    if (name === 'mimetype') continue;
    let data = zip.read(name);
    if (!data) throw new Error(`can't read ${name}`);
    if (name === opfPath) data = Buffer.from(covered || koboCover(opf));
    // (UTF-16 chapters exist: only what reads as UTF-8 is touched)
    else if (!fixed && chapters.has(name) && !data.includes(0)) {
      const text = data.toString('utf8');
      if (!text.includes('\uFFFD')) data = Buffer.from(koboChapter(text));
      await new Promise((r) => setImmediate(r)); // someone may be watching a film from this same process
    }
    await out.add(name, data, /\.(?:jpe?g|png|gif|webp|mp3|mp4|m4a|woff2?)$/i.test(name) ? null : await deflate(data));
  }
  if (covered) {
    await out.add(joinPath(base, 'lilin-cover.jpg'), cover);
    await out.add(joinPath(base, 'lilin-cover.xhtml'), COVER_PAGE);
  }
  await out.finish();
  return { buf: Buffer.concat(parts), fixed };
}

// The kept Kobo copy of a library book: { file, ext }, or null when it can't be made (the original goes out then).
const making = new Map();
export function koboCopy(row, file, coverFile = null) {
  if (!dir) return Promise.resolve(null);
  const key = crypto.createHash('sha1').update(JSON.stringify([VERSION, row.path, row.mtime, row.size, row.has_cover])).digest('hex').slice(0, 16);
  const stem = path.join(dir, `${row.id}-${key}`);
  if (!making.has(stem)) making.set(stem, make(stem, file, coverFile).catch((e) => { console.log(`[books] no Kobo copy of ${row.path}: ${e.message}`); return null; }).finally(() => making.delete(stem)));
  return making.get(stem);
}
async function make(stem, file, coverFile) {
  for (const ext of ['.kepub.epub', '.fxl.kepub.epub']) {
    const kept = await fsp.stat(stem + ext).catch(() => null);
    if (kept?.size) return { file: stem + ext, ext };
  }
  const { buf, fixed } = await koboEpub(await fsp.readFile(file), coverFile && await fsp.readFile(coverFile).catch(() => null));
  const ext = fixed ? '.fxl.kepub.epub' : '.kepub.epub';
  await fsp.mkdir(dir, { recursive: true });
  for (const f of await fsp.readdir(dir)) {
    const st = await fsp.stat(path.join(dir, f)).catch(() => null);
    if (st && Date.now() - st.mtimeMs > KEEP_MS) await fsp.rm(path.join(dir, f), { force: true });
  }
  const tmp = `${stem}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, buf);
  await fsp.rename(tmp, stem + ext);
  return { file: stem + ext, ext };
}
