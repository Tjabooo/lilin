// Books: reading the files themselves, with nothing but Node. EPUB is a zip of XHTML chapters plus an OPF file that
// lists them (metadata, reading order, table of contents, cover); PDF only gets its title and author read (the
// browser shows it); plain text (Project Gutenberg's .txt) is cut into chapters at its "CHAPTER …" lines.
import zlib from 'node:zlib';
import path from 'node:path';
import { parseDecls, safeStyle } from '../public/book-style.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const MAX_ENTRY = 40 * 1024 * 1024; // one file inside an EPUB, unpacked (a zip bomb stops here)

// ---------- zip ----------

export function openZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw fail(422, 'That file isn’t a readable EPUB.');
  let count = buf.readUInt16LE(eocd + 10);
  let cdOff = buf.readUInt32LE(eocd + 16);
  if ((cdOff === 0xffffffff || count === 0xffff) && eocd >= 20 && buf.readUInt32LE(eocd - 20) === 0x07064b50) { // zip64
    const z = Number(buf.readBigUInt64LE(eocd - 12));
    if (buf.readUInt32LE(z) === 0x06064b50) { count = Number(buf.readBigUInt64LE(z + 32)); cdOff = Number(buf.readBigUInt64LE(z + 48)); }
  }
  const entries = new Map();
  let p = cdOff;
  for (let i = 0; i < count && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    let comp = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    let local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    // zip64 sizes and offset live in the extra field, in this order, only for the ones that overflowed
    let x = p + 46 + nameLen;
    const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = buf.readUInt16LE(x), len = buf.readUInt16LE(x + 2);
      if (id === 0x0001) {
        let q = x + 4;
        if (size === 0xffffffff) { size = Number(buf.readBigUInt64LE(q)); q += 8; }
        if (comp === 0xffffffff) { comp = Number(buf.readBigUInt64LE(q)); q += 8; }
        if (local === 0xffffffff) { local = Number(buf.readBigUInt64LE(q)); }
      }
      x += 4 + len;
    }
    if (!name.endsWith('/')) entries.set(name, { method, comp, size, local });
    p = xEnd + commentLen;
  }
  // A name with a stray "%" ("100%.png") isn't URL-encoded: decoding it would throw.
  const find = (name) => entries.get(name) || entries.get(decodeURIComponentSafe(name)) || [...entries].find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1] || null;
  const read = (name) => {
    const e = find(name);
    if (!e) return null;
    if (e.size > MAX_ENTRY) throw fail(413, 'A part of that EPUB is too large to open.');
    const lo = e.local;
    // A damaged file (cut short, a wrong offset) is a part that can't be read, not a crash.
    if (!(lo >= 0 && lo + 30 <= buf.length) || buf.readUInt32LE(lo) !== 0x04034b50) return null;
    const start = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28);
    const raw = buf.subarray(start, start + e.comp);
    if (e.method === 0) return raw;
    if (e.method === 8) {
      try { return zlib.inflateRawSync(raw, { maxOutputLength: MAX_ENTRY }); } catch (err) {
        if (err?.code === 'ERR_BUFFER_TOO_LARGE') throw fail(413, 'A part of that EPUB is too large to open.');
        throw fail(422, 'A part of that EPUB is damaged.');
      }
    }
    return null;
  };
  return { names: () => [...entries.keys()], has: (n) => Boolean(find(n)), size: (n) => find(n)?.size ?? 0, read, text: (n) => { const b = read(n); return b ? b.toString('utf8') : null; } };
}

// ---------- small XML helpers (OPF, NCX and nav files are simple and regular) ----------

export function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (all, e) => {
    const k = e.toLowerCase();
    if (k[0] === '#') { const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); try { return String.fromCodePoint(n); } catch { return ''; } }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[k];
  });
}
const attr = (tag, name) => {
  const m = String(tag).match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return m ? decodeEntities(m[1] ?? m[2]) : null;
};
const stripTags = (s) => decodeEntities(String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<[^>]+>/g, '')).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
// Text of every <dc:NAME> (any namespace prefix).
const dcAll = (xml, name) => [...String(xml).matchAll(new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'gi'))].map((m) => { const t = stripTags(m[1]); return /<\/?[a-z]/i.test(t) ? stripTags(t) : t; }).filter(Boolean);
// (a description is often HTML written as escaped text: &lt;p&gt;…, so it's stripped twice)
// "OEBPS/Text/../Images/a.jpg" → "OEBPS/Images/a.jpg"; null when it climbs out of the book.
export function joinPath(dir, href) {
  const clean = decodeURIComponentSafe(String(href || '').split('#')[0]);
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean)) return null;
  const joined = path.posix.normalize(path.posix.join(dir || '', clean));
  return joined.startsWith('../') || joined === '..' ? null : joined.replace(/^\.\//, '').replace(/^\//, '');
}
function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch { return s; } }

// ---------- EPUB ----------

// The whole book's outline: metadata, chapters in reading order (spine), table of contents and the cover's path.
// ISBNs among a book's identifiers ("urn:isbn:978-0-14-118776-1", "9780141187761"): real ones only (checksum).
export function isbnsIn(list) {
  const out = new Set();
  for (const raw of list || []) {
    for (const m of String(raw).replace(/[\s-]/g, '').matchAll(/(?<!\d)(97[89]\d{10}|\d{9}[\dX])(?![\dX])/gi)) {
      const d = m[1].toUpperCase();
      const ok = d.length === 13
        ? [...d].reduce((t, c, i) => t + Number(c) * (i % 2 ? 3 : 1), 0) % 10 === 0
        : [...d].reduce((t, c, i) => t + (c === 'X' ? 10 : Number(c)) * (10 - i), 0) % 11 === 0;
      if (ok) out.add(d);
    }
  }
  return [...out].slice(0, 6);
}
// A contents label without a converter's leftovers: its page rule pasted in front ("@page { margin-bottom: 5pt; } The
// priest…") and characters lost in a bad encoding ("\uFFFD\uFFFD"); '' when nothing readable is left.
export const cleanLabel = (label) => String(label || '').replace(/@[\w-]+\s*\{[^{}]*\}/g, ' ').replace(/\uFFFD+/g, '').replace(/\s+/g, ' ').trim();
export function parseEpub(buf) {
  const zip = openZip(buf);
  const container = zip.text('META-INF/container.xml');
  const rootTag = container && container.match(/<rootfile\b[^>]*>/i)?.[0];
  const opfPath = (rootTag && attr(rootTag, 'full-path')) || zip.names().find((n) => n.toLowerCase().endsWith('.opf'));
  const opf = opfPath && zip.text(opfPath);
  if (!opf) throw fail(422, 'That file isn’t a readable EPUB.');
  const opfDir = path.posix.dirname(opfPath) === '.' ? '' : path.posix.dirname(opfPath);

  const manifest = new Map();
  for (const m of opf.matchAll(/<(?:[\w-]+:)?item\b[^>]*>/gi)) {
    const id = attr(m[0], 'id'), href = attr(m[0], 'href');
    if (!id || !href) continue;
    manifest.set(id, { id, path: joinPath(opfDir, href), type: (attr(m[0], 'media-type') || '').toLowerCase(), props: (attr(m[0], 'properties') || '').toLowerCase() });
  }
  const spineTag = opf.match(/<(?:[\w-]+:)?spine\b[^>]*>/i)?.[0] || '';
  const listed = [...opf.matchAll(/<(?:[\w-]+:)?itemref\b[^>]*>/gi)]
    .map((m) => manifest.get(attr(m[0], 'idref')))
    .filter((it) => it?.path && /x?html|xml/.test(it.type) && zip.has(it.path));
  // The book's title repeated all through it (a converter that put the title page before every chapter: "HP 1 - Harry
  // Potter…" alone on a page, then the chapter): a page whose only text is the book's title (or its own <title>), no
  // picture, three times or more. The copies go (all of them: the first is no title page either, it sits before
  // chapter one), and a contents entry that pointed at one points at the file after it. (Repeated pages that say
  // something else stay: "PRINCIPLE 1" opens a section in every part of How to Win Friends.)
  const squash = (x) => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const bookTitle = squash(stripTags(opf.match(/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i)?.[1]));
  const shortText = (it) => {
    if (zip.size(it.path) > 4000) return null;
    const x = zip.text(it.path) || '';
    const body = x.replace(/^[\s\S]*?<body\b[^>]*>|<\/body>[\s\S]*$/gi, '');
    if (/<(?:img|image|svg)\b/i.test(body)) return null;
    const t = squash(stripTags(body));
    return t && (t === bookTitle || t === squash(stripTags(x.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]))) ? t : null;
  };
  const texts = listed.map(shortText);
  const seen = new Map();
  for (const t of texts) if (t) seen.set(t, (seen.get(t) || 0) + 1);
  const movedTo = new Map(); // path of a dropped copy → the next file kept
  const spine = listed.filter((it, i) => {
    const t = texts[i];
    if (!t || seen.get(t) < 3) return true;
    const next = listed.slice(i + 1).find((x, k) => !(texts[i + 1 + k] === t));
    if (next) movedTo.set(it.path, next.path);
    return !next;
  });

  // The table of contents: EPUB 3's nav document, else EPUB 2's NCX. Each entry keeps how deep it sits (a chapter
  // under "Part One" is 1), so the Contents list can read parts and sub-sections from the book's own nesting.
  const toc = [];
  const roleAt = new Map(); // "path#frag" → what the book's landmarks / guide call that spot ("titlepage", "bodymatter"…)
  const nav = [...manifest.values()].find((it) => it.props.split(/\s+/).includes('nav'));
  const navXml = nav?.path && zip.text(nav.path);
  if (navXml) {
    const block = navXml.match(/<nav\b[^>]*epub:type\s*=\s*["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i)?.[1] || navXml.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/i)?.[1] || '';
    const dir = path.posix.dirname(nav.path) === '.' ? '' : path.posix.dirname(nav.path);
    let depth = 0;
    for (const t of block.matchAll(/<ol\b[^>]*>|<\/ol>|<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      if (/^<ol/i.test(t[0])) { depth++; continue; }
      if (/^<\/ol/i.test(t[0])) { depth = Math.max(0, depth - 1); continue; }
      const href = attr(t[0], 'href');
      const label = cleanLabel(stripTags(t[2]));
      if (href && label) toc.push({ label, path: joinPath(dir, href), frag: href.includes('#') ? href.split('#')[1] : null, depth: Math.max(0, depth - 1) });
    }
    const marks = navXml.match(/<nav\b[^>]*epub:type\s*=\s*["'][^"']*\blandmarks\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i)?.[1] || '';
    for (const a of marks.matchAll(/<a\b[^>]*>/gi)) {
      const href = attr(a[0], 'href'), type = attr(a[0], 'epub:type');
      if (href && type) roleAt.set(joinPath(dir, href) + (href.includes('#') ? `#${href.split('#')[1]}` : ''), type.toLowerCase());
    }
  }
  if (!toc.length) {
    const ncx = manifest.get(attr(spineTag, 'toc')) || [...manifest.values()].find((it) => it.type === 'application/x-dtbncx+xml');
    const ncxXml = ncx?.path && zip.text(ncx.path);
    if (ncxXml) {
      const dir = path.posix.dirname(ncx.path) === '.' ? '' : path.posix.dirname(ncx.path);
      let depth = 0;
      for (const t of ncxXml.matchAll(/<navPoint\b[^>]*>|<\/navPoint>|<navLabel>\s*<text>([\s\S]*?)<\/text>\s*<\/navLabel>\s*<content\b([^>]*)\/?>/gi)) {
        if (/^<navPoint/i.test(t[0])) { depth++; continue; }
        if (/^<\/navPoint/i.test(t[0])) { depth = Math.max(0, depth - 1); continue; }
        const href = attr(t[2], 'src');
        const label = cleanLabel(stripTags(t[1]));
        if (href && label) toc.push({ label, path: joinPath(dir, href), frag: href.includes('#') ? href.split('#')[1] : null, depth: Math.max(0, depth - 1) });
      }
    }
  }
  // EPUB 2's <guide>: the same landmarks under older names ("text" is where the book proper starts).
  for (const r of opf.matchAll(/<(?:[\w-]+:)?reference\b[^>]*>/gi)) {
    const href = attr(r[0], 'href'), type = attr(r[0], 'type');
    if (href && type && !roleAt.has(joinPath(opfDir, href.split('#')[0]) + (href.includes('#') ? `#${href.split('#')[1]}` : ''))) {
      roleAt.set(joinPath(opfDir, href.split('#')[0]) + (href.includes('#') ? `#${href.split('#')[1]}` : ''), type.toLowerCase() === 'text' ? 'bodymatter' : type.toLowerCase());
    }
  }
  for (const t of toc) if (movedTo.has(t.path)) { t.path = movedTo.get(t.path); t.frag = null; }
  const indexOf = new Map(spine.map((it, i) => [it.path, i]));
  const minDepth = toc.length ? Math.min(...toc.map((t) => t.depth)) : 0;
  const contents = toc.map((t) => ({
    label: t.label.slice(0, 200), chapter: indexOf.get(t.path), frag: t.frag, depth: Math.min(6, t.depth - minDepth),
    role: entryRole(zip, t.path, t.frag, roleAt.get(t.frag ? `${t.path}#${t.frag}` : t.path) || roleAt.get(t.path)),
  })).filter((t) => t.chapter != null).slice(0, 2000);
  const ownContents = contents.length; // before headings stand in (book-check.js copyQuality: a copy's own structure)
  // A book whose own list has one entry or none (a converter's lone "Start", a missing nav): its headings stand in,
  // the biggest level the book uses, one entry each (a heading without an id only as its file's first).
  if (contents.length <= 1) {
    const found = [];
    spine.forEach((it, i) => {
      const x = zip.text(it.path) || '';
      for (const h of x.matchAll(/<h([1-3])\b([^>]*)>([\s\S]*?)<\/h\1>/gi)) {
        const label = stripTags(h[3]).replace(/\s+/g, ' ').trim();
        if (label && label.length <= 120) found.push({ level: Number(h[1]), label, chapter: i, frag: attr(h[0], 'id') || null });
      }
    });
    const top = Math.min(...found.map((f) => f.level));
    const seen = new Set();
    const list = found.filter((f) => f.level === top).filter((f) => {
      if (!f.frag && seen.has(f.chapter)) return false;
      seen.add(f.chapter);
      return true;
    }).slice(0, 2000);
    if (list.length >= 2) {
      contents.length = 0;
      for (const f of list) contents.push({ label: f.label.slice(0, 200), chapter: f.chapter, frag: f.frag, depth: 0, role: entryRole(zip, spine[f.chapter].path, f.frag, null) });
    }
  }
  // Where the book proper starts, when it says so (a "bodymatter" landmark / guide "text").
  let bodyStart = null;
  for (const [k, type] of roleAt) if (/\bbodymatter\b/.test(type)) { const i = indexOf.get(k.split('#')[0]); if (i != null) { bodyStart = i; break; } }
  const chapters = spine.map((it, i) => ({ path: it.path, title: contents.find((t) => t.chapter === i)?.label || null, size: zip.size(it.path) }));

  // The cover: EPUB 3 marks it, EPUB 2 points at it from a <meta name="cover">, some only name it "cover".
  const images = [...manifest.values()].filter((it) => it.type.startsWith('image/') && it.path && zip.has(it.path));
  const coverMeta = opf.match(/<meta\b[^>]*name\s*=\s*["']cover["'][^>]*>/i)?.[0];
  const cover = images.find((it) => it.props.split(/\s+/).includes('cover-image'))
    || (coverMeta && manifest.get(attr(coverMeta, 'content')))
    || images.find((it) => /cover/i.test(it.id) || /cover/i.test(it.path)) || null;

  // The series it belongs to: calibre's <meta name="calibre:series">, or EPUB 3's belongs-to-collection.
  const metaNamed = (n) => opf.match(new RegExp(`<meta\\b[^>]*name\\s*=\\s*["']${n}["'][^>]*>`, 'i'))?.[0];
  let series = metaNamed('calibre:series') ? attr(metaNamed('calibre:series'), 'content') : null;
  let seriesIndex = metaNamed('calibre:series_index') ? Number(attr(metaNamed('calibre:series_index'), 'content')) : null;
  if (!series) {
    const coll = opf.match(/<meta\b([^>]*)property\s*=\s*["']belongs-to-collection["']([^>]*)>([\s\S]*?)<\/meta>/i);
    if (coll) {
      series = stripTags(coll[3]);
      const id = attr(` ${coll[1]} ${coll[2]}`, 'id');
      const pos = id && opf.match(new RegExp(`<meta\\b[^>]*refines\\s*=\\s*["']#${id.replace(/[^\w-]/g, '')}["'][^>]*property\\s*=\\s*["']group-position["'][^>]*>([^<]*)<`, 'i'));
      seriesIndex = pos ? Number(pos[1]) : null;
    }
  }

  return {
    title: dcAll(opf, 'title')[0] || null,
    series: series ? series.trim().slice(0, 200) || null : null,
    seriesIndex: Number.isFinite(seriesIndex) && seriesIndex > 0 ? seriesIndex : null,
    authors: dcAll(opf, 'creator').slice(0, 8),
    description: dcAll(opf, 'description')[0] || '',
    language: dcAll(opf, 'language')[0] || null,
    isbns: isbnsIn([...dcAll(opf, 'identifier'), ...dcAll(opf, 'source')]),
    images: images.length,
    cover: cover?.path && zip.has(cover.path) ? cover.path : null,
    chapters,
    contents,
    ownContents,
    bodyStart,
    zip,
  };
}

// What an entry of the contents points at, from the book's own markup: the landmark / guide type for that spot, else
// the epub:type on the element it links to or the section around it, else on the file's first section or body.
// Reduced to one word the Contents list understands: title, front, back, part, named, chapter (or null: no idea).
const ROLE_ORDER = [
  ['title', /\b(?:titlepage|title-page|halftitlepage|halftitle|fulltitle|cover)\b/],
  ['front', /\b(?:copyright-page|copyright|dedication|epigraph|toc|imprint|imprimatur|colophon|acknowledgments|acknowledgements|other-credits|contributors|loi|lot|seriespage|errata|landmarks|page-list|notice)\b/],
  ['back', /\b(?:endnotes|rearnotes|footnotes|notes|bibliography|index|glossary|backmatter)\b/],
  ['named', /\b(?:prologue|epilogue|preface|foreword|introduction|conclusion|afterword|appendix|preamble)\b/],
  ['part', /\b(?:part|volume|division)\b/],
  ['chapter', /\b(?:chapter|bodymatter)\b/],
  ['front', /\bfrontmatter\b/],
];
const NOTE_TYPES = /\b(?:footnotes?|endnotes?|rearnotes?|notes?|noteref|pagebreak|annotation|sidebar|pullquote)\b/i;
const roleOf = (types) => { for (const [role, re] of ROLE_ORDER) if (re.test(types)) return role; return null; };
function entryRole(zip, file, frag, landmark) {
  const fromMark = landmark && roleOf(landmark);
  if (fromMark && fromMark !== 'chapter') return fromMark;
  const xhtml = zip.text(file) || '';
  const types = (tag) => String((tag && attr(tag, 'epub:type')) || '').toLowerCase();
  let found = '';
  if (frag) {
    const safe = frag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const at = xhtml.search(new RegExp(`<[a-z][^>]*\\bid\\s*=\\s*["']${safe}["']`, 'i'));
    if (at >= 0) {
      found = types(xhtml.slice(at).match(/^<[^>]+>/)?.[0]);
      if (!found) { // the heading inside a <section epub:type="chapter">: the last section opened before it
        const opens = [...xhtml.slice(0, at).matchAll(/<(?:section|article|div)\b[^>]*epub:type\s*=\s*["']([^"']+)["'][^>]*>/gi)].filter((m) => !NOTE_TYPES.test(m[1]));
        found = (opens.at(-1)?.[1] || '').toLowerCase();
      }
    }
  }
  if (!found) {
    const body = xhtml.match(/<body\b[^>]*>/i)?.[0];
    // (skipping note blocks: a chapter can carry its footnotes in a <div epub:type="footnotes"> at the very top)
    const first = [...xhtml.matchAll(/<(?:section|article|div)\b[^>]*epub:type\s*=\s*["']([^"']+)["'][^>]*>/gi)].find((m) => !NOTE_TYPES.test(m[1]))?.[0];
    found = `${types(first)} ${types(body)}`.trim();
  }
  return roleOf(found) || fromMark || null;
}

// Words in each contents entry: from where it points to where the next one (in reading order) starts. Entries that
// share a file are measured up to each other's anchors, so a title page split in two reads as two tiny entries.
export function contentsWords(zip, chapters, contents) {
  const htmlOf = new Map();
  const html = (i) => { if (!htmlOf.has(i)) htmlOf.set(i, (zip.text(chapters[i]?.path) || '').replace(/^[\s\S]*?<body\b[^>]*>/i, '')); return htmlOf.get(i); };
  const offset = (c) => {
    if (!c.frag) return 0;
    const safe = c.frag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return Math.max(0, html(c.chapter).search(new RegExp(`<[a-z][^>]*\\bid\\s*=\\s*["']${safe}["']`, 'i')));
  };
  const count = (s) => (stripTags(s).match(/[\p{L}\p{N}]+/gu) || []).length;
  const starts = contents.map((c, i) => ({ i, ch: c.chapter, off: offset(c) })).sort((a, b) => a.ch - b.ch || a.off - b.off);
  const words = new Array(contents.length).fill(0);
  starts.forEach((s, k) => {
    const next = starts.slice(k + 1).find((x) => x.ch > s.ch || x.off > s.off);
    const endCh = next ? next.ch : chapters.length - 1;
    let w = 0;
    for (let ch = s.ch; ch <= endCh && ch < chapters.length; ch++) {
      const h = html(ch);
      const from = ch === s.ch ? s.off : 0;
      const to = next && ch === next.ch ? next.off : h.length;
      if (to > from) w += count(h.slice(from, to));
    }
    words[s.i] = w;
  });
  // entries that point at the very same spot: the first one carries the words
  return words;
}

// One chapter's body, made safe to hand to the page: no scripts, styles, frames, forms or event handlers. The web
// app builds its own DOM from it with an allowlist on top (public/books.js); this is the first line.
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
export function chapterHtml(xhtml) {
  let body = String(xhtml || '').match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? String(xhtml || '');
  body = body
    // XHTML's <a id="x"/> read as HTML would open a link that swallows the rest of the paragraph: close it.
    .replace(/<([a-zA-Z][\w:-]*)(\s[^<>]*?)?\s*\/>/g, (all, tag, attrs = '') => (VOID.has(tag.toLowerCase()) ? all : `<${tag}${attrs}></${tag}>`))
    .replace(/<(script|style|iframe|object|embed|form|template|noscript|svg:script)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(script|style|iframe|object|embed|link|meta|base|form|input|button)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src|xlink:href)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1=$2#$2');
  return body.trim();
}

// ---------- plain text ----------

// Bytes → text: UTF-8 unless that leaves replacement characters all over, then Windows-1252 (old Gutenberg files,
// Notepad's: Latin-1 with curly quotes and dashes in it). A UTF-16 file says so in its first two bytes.
export function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  const utf = buf.toString('utf8').replace(/^﻿/, '');
  const bad = (utf.match(/�/g) || []).length;
  return bad > 3 && bad > utf.length / 2000 ? new TextDecoder('windows-1252').decode(buf) : utf;
}
const HEADING = /^[ \t]*((?:chapter|book|part|volume|letter|act|canto|stave|section)[ \t]+(?:[0-9]+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|the\s+\w+|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last)\b[^\n]{0,90})$/gim;
// "Kapitel 3", "KAPITEL TVÅ", "Del II", "Första kapitlet"
const HEADING_SV = /^[ \t]*((?:kapitel|del|bok)[ \t]+(?:[0-9]+|[ivxlcdm]+|ett|två|tre|fyra|fem|sex|sju|åtta|nio|tio|elva|tolv)(?![\p{L}\p{N}])[^\n]{0,90}|(?:första|andra|tredje|fjärde|femte|sjätte|sjunde|åttonde|nionde|tionde|elfte|tolfte|sista)[ \t]+kapitlet[^\n]{0,90})$/gimu;
const isHeading = (line) => new RegExp(HEADING.source, 'im').test(line) || new RegExp(HEADING_SV.source, 'imu').test(line);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// A .txt book: its Gutenberg header read for title and author, the licence boilerplate cut off, chapters found.
export function parseText(buf) {
  let text = decodeText(buf).replace(/\r\n?/g, '\n');
  const head = text.slice(0, 6000);
  const title = head.match(/^Title:[ \t]*(.+)$/m)?.[1]?.trim() || null;
  const author = head.match(/^Author:[ \t]*(.+)$/m)?.[1]?.trim() || null;
  const start = text.match(/^\*{3}\s*START OF (?:THE|THIS) PROJECT GUTENBERG E[- ]?BOOK[^\n]*\*{3}[^\n]*$/im);
  if (start) text = text.slice(start.index + start[0].length);
  const end = text.match(/^\*{3}\s*END OF (?:THE|THIS) PROJECT GUTENBERG E[- ]?BOOK/im);
  if (end) text = text.slice(0, end.index);
  text = text.trim();

  // Cut at heading lines that stand alone (a blank line before them); then fold tiny pieces (a contents list of
  // "CHAPTER I." lines) into the next one.
  const cuts = [0];
  for (const m of [...text.matchAll(HEADING), ...text.matchAll(HEADING_SV)].sort((a, b) => a.index - b.index)) {
    if (m.index > 0 && /\n[ \t]*\n[ \t]*$/.test(text.slice(Math.max(0, m.index - 8), m.index)) && m.index > cuts.at(-1)) cuts.push(m.index);
  }
  let parts = cuts.map((c, i) => text.slice(c, cuts[i + 1] ?? text.length)).filter((s) => s.trim());
  const folded = [];
  for (const p of parts) {
    if (folded.length && folded.at(-1).length < 600) folded[folded.length - 1] += p;
    else folded.push(p);
  }
  parts = folded;
  if (parts.length < 2) { // no headings: pieces of about 40 000 characters, cut at paragraphs
    parts = [];
    let rest = text;
    while (rest.length > 50000) {
      const at = rest.indexOf('\n\n', 40000);
      if (at < 0) break;
      parts.push(rest.slice(0, at)); rest = rest.slice(at);
    }
    parts.push(rest);
  }
  const chapters = parts.map((p, i) => {
    const firstLine = p.trim().split('\n')[0].trim();
    const heading = isHeading(firstLine) ? firstLine.replace(/[\s.:\])]+$/, '') : null; // "Chapter I.]" (end of a picture caption) → "Chapter I"
    return { title: heading, size: p.length, text: p, n: i };
  });
  return { title, authors: author ? author.split(/\s+and\s+|;\s*/).map((s) => s.trim()).filter(Boolean) : [], chapters };
}

// A text chapter as HTML: the heading as <h2>, paragraphs (blank-line separated) as <p>, hard wraps joined.
export function textChapterHtml(raw) {
  const paras = String(raw || '').trim().split(/\n[ \t]*\n+/);
  return paras.map((p, i) => {
    const lines = p.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return '';
    if (i === 0 && lines.length <= 3 && isHeading(lines[0])) return `<h2>${lines.map(esc).join('<br>')}</h2>`;
    // Verse and letters keep their lines (short lines throughout); prose is re-flowed.
    const verse = lines.length > 1 && lines.every((l) => l.length < 50);
    return `<p>${verse ? lines.map(esc).join('<br>') : esc(lines.join(' '))}</p>`;
  }).join('\n');
}

// ---------- PDF ----------

// "(Pride and Prejudice)" or "<FEFF0050…>" → text.
export function pdfString(raw) {
  if (!raw) return null;
  let bytes;
  if (raw[0] === '<') {
    const hex = raw.slice(1, -1).replace(/\s+/g, '');
    bytes = Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex');
  } else {
    const s = raw.slice(1, -1).replace(/\\(\d{1,3}|.)/gs, (all, e) => {
      if (/^\d/.test(e)) return String.fromCharCode(parseInt(e, 8) & 255);
      return { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '\n': '' }[e] ?? e;
    });
    bytes = Buffer.from(s, 'latin1');
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) { // UTF-16BE
    const le = Buffer.alloc(bytes.length - 2);
    for (let i = 2; i + 1 < bytes.length; i += 2) { le[i - 2] = bytes[i + 1]; le[i - 1] = bytes[i]; }
    return le.toString('utf16le').replace(/\u0000/g, '').trim() || null;
  }
  return bytes.toString('latin1').replace(/\u0000/g, '').trim() || null;
}
// Title, author and roughly the page count from a PDF's uncompressed Info dictionary (when it has one).
export function parsePdf(buf) {
  const look = buf.length > 400000 ? Buffer.concat([buf.subarray(0, 200000), buf.subarray(buf.length - 200000)]).toString('latin1') : buf.toString('latin1');
  const field = (name) => {
    const m = look.match(new RegExp(`/${name}\\s*(\\((?:\\\\.|[^\\\\)])*\\)|<[0-9A-Fa-f\\s]*>)`));
    return m ? pdfString(m[1]) : null;
  };
  const counts = [...look.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)/g)].map((m) => Number(m[1]));
  return { title: field('Title'), authors: field('Author') ? [field('Author')] : [], pages: counts.length ? Math.max(...counts) : null };
}

// ---------- names ----------

// "Jane Austen - Pride and Prejudice (1813).epub" → { title: 'Pride and Prejudice', author: 'Jane Austen' }.
export function nameFromFile(file) {
  const base = path.basename(String(file || '')).replace(/\.(epub|pdf|txt)$/i, '').replace(/[_]+/g, ' ').replace(/\s*\((?:19|20|1[5-8])\d{2}\)\s*$/, '').trim();
  const m = base.match(/^(.{2,80}?)\s+-\s+(.{2,})$/);
  return m ? { title: m[2].trim(), author: m[1].trim() } : { title: base || 'Untitled', author: null };
}
// A metadata title that's only a file name or junk ("Microsoft Word - draft.doc", "untitled") isn't a title.
export const usableTitle = (t) => Boolean(t && t.trim().length > 1 && !/^(untitled|unknown|microsoft word|document\d*|\d+)\b|\.(docx?|pdf|indd|tex)$/i.test(t.trim())
  // a page's name, not the book's: a PDF whose Info title is "Contents" (The Stranger's), "Cover", "Title Page"
  && !/^(?:(?:table of )?contents|cover(?: page)?|title(?: page)?|copyright(?: page)?|front ?matter|e-?book|book)$/i.test(t.trim()));

// ---------- a book's own styling ----------

// A stylesheet → { class name → [[order, prop, value]…] } for its simple class rules (".x", "p.x", "span.x"), and
// map.rules for the ones that depend on what an element sits in (".poem p", "blockquote cite", "i > i"): the last part,
// the parts around it, the declarations. Pseudo-classes, ids, attributes and siblings are skipped. order keeps the
// sheet's cascade. A rule without any class in it ("h2", "header", "b") says how the book sets that element
// everywhere: only for a few small elements and only alignment, slant, weight and capitals (headings, paragraphs,
// lists and links have the reader's own look), and before every class rule.
const PLAIN_TAGS = new Set(['header', 'footer', 'cite', 'address', 'b', 'strong', 'i', 'em', 'small', 'figcaption', 'caption', 'dt']);
const PLAIN_PROPS = /^(?:text-align|font-style|font-weight|font-variant(?:-caps)?|text-transform)$/i;
const HEAD_PROPS = /^(?:text-align|font-style|font-variant(?:-caps)?|text-transform)$/i;
export function cssClassMap(css, map = new Map()) {
  let order = map.order || 0;
  map.rules ||= [];
  const text = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/@(?:namespace|import|charset)\b[^;{}]*;/gi, '')
    .replace(/@(?:media|supports)[^{]*\{([\s\S]*?\})\s*\}/g, '$1');
  for (const m of text.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    const decls = parseDecls(m[2]);
    if (!decls.length) continue;
    for (const sel of m[1].split(',')) {
      const k = /^\s*[a-z0-9]*\.([\w-]+)\s*$/i.exec(sel)?.[1];
      if (k) {
        if (!map.has(k)) map.set(k, []);
        for (const [p, v] of decls) map.get(k).push([order++, p, v]);
        continue;
      }
      const one = sel.trim();
      if (!one || /[:[\]#+~*()"'\\]/.test(one)) continue;
      const parts = one.replace(/\s*>\s*/g, ' >').split(/\s+/).map((x) => {
        const [tag, ...classes] = x.replace(/^>/, '').split('.');
        return { child: x[0] === '>', tag: tag.toLowerCase(), classes };
      });
      if (parts.length > 5 || parts.some((x) => !/^[a-z0-9]*$/.test(x.tag) || (!x.tag && !x.classes.length) || x.classes.some((c) => !/^[\w-]+$/.test(c)))) continue;
      const last = parts.at(-1), classed = parts.some((x) => x.classes.length);
      if (/^(?:html|body|a|img|image|svg|table|tr|hr)$/.test(last.tag) || (!classed && !PLAIN_TAGS.has(last.tag))) continue;
      const only = !classed ? PLAIN_PROPS : /^h[1-6]$/.test(last.tag) ? HEAD_PROPS : null;
      const list = decls.filter(([p]) => !only || only.test(p.trim())).map(([p, v]) => [classed ? order++ : (order++) - 1e9, p, v]);
      if (list.length) map.rules.push({ last, around: parts.slice(0, -1), list });
    }
  }
  map.order = order;
  return map;
}
// Does an element (tag, its classes) fit a rule, given the elements around it (outermost first)?
const fitsPart = (part, tag, classes) => (!part.tag || part.tag === tag) && part.classes.every((c) => classes.includes(c));
function fitsAround(rule, stack) {
  let i = stack.length - 1, child = rule.last.child;
  for (let k = rule.around.length - 1; k >= 0; k--) {
    const part = rule.around[k];
    if (child) { if (i < 0 || !fitsPart(part, stack[i].tag, stack[i].classes)) return false; }
    else { while (i >= 0 && !fitsPart(part, stack[i].tag, stack[i].classes)) i--; if (i < 0) return false; }
    i--;
    child = part.child;
  }
  return true;
}

// The class map for one chapter: its linked stylesheets and <style> blocks. zip: the book's; cache: Map per book.
export function chapterStyles(zip, chapterPath, xhtml, cache = new Map()) {
  const head = String(xhtml || '').match(/<head\b[\s\S]*?<\/head>/i)?.[0] || '';
  const dir = path.posix.dirname(chapterPath) === '.' ? '' : path.posix.dirname(chapterPath);
  const sheets = [...head.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0])
    .filter((t) => /rel\s*=\s*["'][^"']*stylesheet/i.test(t))
    .map((t) => /href\s*=\s*["']([^"']+)["']/i.exec(t)?.[1]).filter(Boolean).map((href) => joinPath(dir, href)).filter(Boolean);
  const inline = [...head.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');
  const key = `${sheets.join('|')}#${inline.length}`;
  if (cache.has(key)) return cache.get(key);
  const map = new Map();
  for (const s of sheets) cssClassMap(zip.has(s) ? zip.text(s) : '', map);
  if (inline) cssClassMap(inline, map);
  cache.set(key, map);
  while (cache.size > 20) cache.delete(cache.keys().next().value);
  return map;
}

// Chapter body HTML: every class="…" (and style="…") becomes a safe inline style from the book's stylesheet
// (public/book-style.js decides what's safe), so lists, centred lines and small caps look as the book meant.
// The old align="center" / align="right" of a paragraph, heading or box counts too, before the stylesheet.
export function inlineClassStyles(html, classes) {
  const rules = classes?.rules || [];
  const stack = []; // the open elements around the current one, for rules like ".poem p"
  return String(html || '').replace(/<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)(\s[^<>]*?)?(\/?)>/g, (all, end, name, attrs = '', close) => {
    if (!name) return all;
    const tag = name.toLowerCase();
    if (end) { const at = stack.findLastIndex((x) => x.tag === tag); if (at >= 0) stack.length = at; return all; }
    const cls = /\sclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const own = String(cls?.[1] ?? cls?.[2] ?? '').split(/\s+/).filter(Boolean);
    const sty = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const align = /^(?:p|div|h[1-6])$/.test(tag) && /\salign\s*=\s*["']?(center|right)\b/i.exec(attrs)?.[1].toLowerCase();
    const decls = [];
    for (const r of rules) if (fitsPart(r.last, tag, own) && fitsAround(r, stack)) decls.push(...r.list);
    if (!close && !VOID.has(tag)) stack.push({ tag, classes: own });
    if (!cls && !sty && !align && !decls.length) return all;
    for (const c of own) for (const d of classes?.get(c) || []) decls.push(d);
    decls.sort((a, b) => a[0] - b[0]);
    const list = decls.map(([, p, v]) => [p, v]).concat(parseDecls(sty?.[1] ?? sty?.[2] ?? ''));
    if (align) list.unshift(['text-align', align]);
    const style = safeStyle(list);
    const rest = attrs.replace(/\s(class|style)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
    return `<${name}${rest}${style ? ` style="${style.replace(/"/g, "'")}"` : ''}${close}>`;
  });
}


// ---------- one file, many chapters ----------

// A book that keeps many chapters in one file (Planet eBook's 1984: all 26 contents entries in one 640 KB file;
// Gutenberg's Röda rummet: 76 in one) opens as that many pieces: cut where its own contents points, else at its
// chapter headings ("Chapter 3", "III", "Part Two"), so the reader gets real chapters, chapter numbers and sane pages.
// A piece keeps the file's <head> (its styles), closes what was still open at the cut and opens it again in the next
// (without ids). Pieces under MIN_PIECE words join the next one ("Part One" right before "Chapter 1"). Piece 0 keeps
// the file's own path; the others are "<path>~<n>", and links into a split file (or within it) are pointed at the piece
// holding their target (relink), so the reader finds every spot by path as before.
// Only for files of SPLIT_WORDS words or more (a whole book or a part of one, not a long chapter); the checks (book-check.js) always weigh the file as it came.
export const SPLIT_WORDS = 40000; // (a 34 000-word chapter of It is long, but one chapter: left alone)
const MIN_PIECE = 600;
const CONTAINERS = new Set(['body', 'div', 'section', 'article', 'main', 'aside', 'header', 'footer', 'nav', 'blockquote', 'figure']);
const NUMBER_WORDS = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|ett|två|tre|fyra|fem|sex|sju|åtta|nio|tio';
const NUM = `(?:\\d{1,3}|[ivxlc]{1,7}|(?:${NUMBER_WORDS})(?:[\\s-](?:${NUMBER_WORDS}))?)`;
// "Chapter 3", "Part Two: The Return", "Kapitel 4." (a name after it allowed); "3", "III.", "Twelve" alone; in a heading
// also "1. Stockholm i fågelperspektiv", "IV: The Storm".
const CHAPTER_WORD = new RegExp(`^(?:chapter|part|book|kapitel|kapitlet|del|bok|chapitre|capítulo|capitolo|hoofdstuk)\\s+${NUM}\\b\\.?(?:\\s*[:.–—-]?\\s*\\S.{0,80})?$`, 'iu');
const BARE_NUMBER = new RegExp(`^${NUM}\\.?$`, 'iu');
const NUMBERED_NAME = new RegExp(`^${NUM}\\s*[.:–—-]\\s+\\S.{0,80}$`, 'iu');
const chapterHead = (label, heading) => CHAPTER_WORD.test(label) || BARE_NUMBER.test(label) || (heading && NUMBERED_NAME.test(label));
const wordsIn = (html) => (String(html).replace(/<[^>]+>/g, ' ').match(/[\p{L}\p{N}]+/gu) || []).length;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function splitEpub(e, { minWords = SPLIT_WORDS } = {}) {
  if (!e?.zip || !e.chapters?.length) return e;
  const own = (e.ownContents ?? e.contents.length) > 1;
  const pieces = []; // { path, file, title, xhtml?, start }
  const mapped = new Map(); // file index → [{ piece, from }] (body offsets where each piece starts)
  for (const [i, c] of e.chapters.entries()) {
    const xhtml = e.zip.text(c.path) || '';
    const open = xhtml.match(/<body\b[^>]*>/i);
    const close = xhtml.search(/<\/body>/i);
    const keep = () => { mapped.set(i, [{ piece: pieces.length, from: 0 }]); pieces.push({ ...c, file: c.path }); };
    if (!open || close < 0) { keep(); continue; }
    const b0 = open.index + open[0].length;
    const body = xhtml.slice(b0, close);
    if (wordsIn(body) < minWords) { keep(); continue; }
    // Where to cut: the book's own contents entries into this file, else its chapter headings.
    let cuts = [];
    if (own) {
      for (const t of e.contents) {
        if (t.chapter !== i || !t.frag) continue;
        const at = body.search(new RegExp(`<[a-z][^>]*\\bid\\s*=\\s*["']${escapeRe(t.frag)}["']`, 'i'));
        if (at > 0) cuts.push({ at, label: t.label });
      }
    }
    if (cuts.length < 2) {
      cuts = [];
      for (const m of body.matchAll(/<(h[1-4]|p|div)\b[^>]*>([\s\S]{0,400}?)<\/\1>/gi)) {
        const label = decodeEntities(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
        if (label && label.length <= 90 && m.index > 0 && chapterHead(label, /^h/i.test(m[1]))) cuts.push({ at: m.index, label });
      }
      if (cuts.length < 3) cuts = []; // a stray "II" in the text is no chapter list
      cuts.heads = true;
    }
    // Inline spots (an <a id> inside a paragraph) cut before their paragraph: the tags open at each cut.
    cuts.sort((a, b) => a.at - b.at);
    const tags = [...body.matchAll(/<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)\b[^>]*?(\/?)>/g)];
    const stack = [];
    let k = 0;
    const at = [];
    for (const cut of cuts) {
      while (k < tags.length && tags[k].index < cut.at) {
        const [all, end, name, self] = tags[k];
        k++;
        if (all.startsWith('<!--') || self || VOID.has(String(name).toLowerCase())) continue;
        const n = name.toLowerCase();
        if (end) { const j = stack.map((s) => s.name).lastIndexOf(n); if (j >= 0) stack.length = j; } else stack.push({ name: n, tag: all, at: tags[k - 1].index });
      }
      const inner = stack.findIndex((s) => !CONTAINERS.has(s.name));
      const where = inner >= 0 ? stack[inner].at : cut.at;
      const opened = (inner >= 0 ? stack.slice(0, inner) : stack).map((s) => ({ ...s }));
      if (where > 0 && (!at.length || where > at.at(-1).at)) at.push({ at: where, label: cut.label, opened });
    }
    // Bits too short to be a chapter join the next one (the last one joins the one before).
    let list = [{ at: 0, label: c.title, opened: [] }, ...at];
    const sizeOf = (j) => wordsIn(body.slice(list[j].at, list[j + 1]?.at ?? body.length));
    for (let j = 0; j < list.length;) {
      if (list.length > 1 && sizeOf(j) < MIN_PIECE) {
        if (j < list.length - 1) { list[j + 1] = { ...list[j + 1], at: list[j].at, opened: list[j].opened, label: list[j + 1].label }; list.splice(j, 1); }
        else { list.splice(j, 1); }
        continue;
      }
      j++;
    }
    if (list.length < (cuts.heads ? 3 : 2)) { keep(); continue; }
    const head = xhtml.slice(0, b0);
    const ids = new RegExp('\\sid\\s*=\\s*("[^"]*"|\'[^\']*\')', 'gi');
    const parts = [];
    list.forEach((p, j) => {
      const to = list[j + 1]?.at ?? body.length;
      const closing = (list[j + 1]?.opened || []).slice().reverse().map((s) => `</${s.name}>`).join('');
      const reopen = p.opened.map((s) => s.tag.replace(ids, '')).join('');
      parts.push({ piece: pieces.length, from: p.at });
      pieces.push({
        path: j ? `${c.path}~${j}` : c.path, file: c.path, title: j ? p.label || null : c.title || p.label || null,
        xhtml: `${head}${reopen}${body.slice(p.at, to)}${closing}</body></html>`,
      });
    });
    mapped.set(i, parts);
  }
  if (pieces.length === e.chapters.length) return e;
  // Which piece holds a spot: (file index, id) → piece index.
  const offsets = new Map(); // file index → body text, for finding ids
  const bodyOf = (i) => {
    if (!offsets.has(i)) { const x = e.zip.text(e.chapters[i].path) || ''; offsets.set(i, x.slice((x.match(/<body\b[^>]*>/i)?.index ?? 0) + (x.match(/<body\b[^>]*>/i)?.[0].length ?? 0))); }
    return offsets.get(i);
  };
  const pieceAt = (i, frag) => {
    const list = mapped.get(i);
    if (!list || list.length === 1 || !frag) return list?.[0].piece ?? null;
    const where = bodyOf(i).search(new RegExp(`<[a-z][^>]*\\bid\\s*=\\s*["']${escapeRe(frag)}["']`, 'i'));
    if (where < 0) return list[0].piece;
    return list.filter((p) => p.from <= where).at(-1)?.piece ?? list[0].piece;
  };
  const fileIndex = new Map(e.chapters.map((c, i) => [c.path, i]));
  const contents = e.contents.map((t) => ({ ...t, chapter: pieceAt(t.chapter, t.frag) }));
  // A piece's name: its chapter's, not the part's it opens with ("Chapter 1", not "Part One" above it).
  const nameOf = (j) => {
    const all = contents.filter((t) => t.chapter === j);
    const named = all.filter((t) => !/^\s*\d+\s*$/.test(t.label)); // (Litteraturbanken lists its page numbers too)
    // the last of the deepest: earlier ones were too short to stand alone
    return (named.length ? named : all).reduce((a, t) => (!a || t.depth >= a.depth ? t : a), null)?.label;
  };
  const chapters = pieces.map((p, j) => ({ path: p.path, file: p.file, title: (p.xhtml ? nameOf(j) : contents.find((t) => t.chapter === j)?.label) || p.title || null, size: p.xhtml ? p.xhtml.length : p.size }));
  const virtual = new Map(pieces.filter((p) => p.xhtml).map((p) => [p.path, p.xhtml]));
  const zip = { ...e.zip, has: (n) => virtual.has(n) || e.zip.has(n), size: (n) => (virtual.has(n) ? virtual.get(n).length : e.zip.size(n)), text: (n) => (virtual.has(n) ? virtual.get(n) : e.zip.text(n)) };
  // Links: "chapter.xhtml#spot" (or "#spot" inside the file) → the piece holding the spot, relative to the piece's file.
  const relink = (html, from) => String(html).replace(/(\shref\s*=\s*)(["'])([^"']*)\2/gi, (all, pre, q, href) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return all;
    const [p, frag] = href.split('#');
    const target = p ? joinPath(path.posix.dirname(from) === '.' ? '' : path.posix.dirname(from), p) : from;
    const i = fileIndex.get(target);
    if (i == null || !frag || (mapped.get(i)?.length ?? 1) < 2) return all;
    const j = pieceAt(i, decodeURIComponentSafe(frag));
    const to = pieces[j]?.path;
    if (!to || (to === target && p)) return all;
    const dir = path.posix.dirname(from) === '.' ? '' : path.posix.dirname(from);
    return `${pre}${q}${path.posix.relative(dir || '.', to)}#${frag}${q}`;
  });
  return { ...e, chapters, contents, bodyStart: e.bodyStart == null ? null : pieceAt(e.bodyStart, null), zip, relink, split: true, files: e.chapters };
}

// A picture's own size in pixels from its first bytes (PNG, GIF, JPEG, WebP), as a browser would show it; null when it
// can't be told.
export function imageSize(b) {
  if (!b || b.length < 30) return null;
  const ok = (w, h) => (w > 0 && h > 0 ? { w, h } : null);
  if (b.readUInt32BE(0) === 0x89504e47) return ok(b.readUInt32BE(16), b.readUInt32BE(20));
  if (b.toString('latin1', 0, 3) === 'GIF') return ok(b.readUInt16LE(6), b.readUInt16LE(8));
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const kind = b.toString('latin1', 12, 16);
    if (kind === 'VP8X') return ok(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3));
    if (kind === 'VP8 ') return ok(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
    if (kind === 'VP8L') { const v = b.readUInt32LE(21); return ok((v & 0x3fff) + 1, ((v >>> 14) & 0x3fff) + 1); }
    return null;
  }
  if (b.readUInt16BE(0) !== 0xffd8) return null;
  let turned = false;
  for (let p = 2; p + 9 < b.length;) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { const h = b.readUInt16BE(p + 5), w = b.readUInt16BE(p + 7); return turned ? ok(h, w) : ok(w, h); }
    const len = b.readUInt16BE(p + 2);
    // a photo stored on its side (Exif orientation 5-8) shows turned
    if (m === 0xe1 && b.toString('latin1', p + 4, p + 8) === 'Exif') {
      try {
        const t = p + 10, le = b.toString('latin1', t, t + 2) === 'II', u16 = (o) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o)), u32 = (o) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
        const ifd = t + u32(t + 4);
        for (let i = 0; i < u16(ifd); i++) if (u16(ifd + 2 + i * 12) === 0x0112) turned = u16(ifd + 10 + i * 12) >= 5;
      } catch { /* not a readable tag */ }
    }
    p += 2 + len;
  }
  return null;
}
