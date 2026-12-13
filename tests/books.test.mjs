import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { booksConfig, baseUrl } from '../src/books-config.js';
import {
  IBookSourceAdapter, GutendexProvider, OpenLibraryProvider, CustomProvider, createBookSource, isBookSource,
  toBookRecord, formatOf, personName, sniffFormat,
} from '../src/book-sources.js';
import { openZip, parseEpub, chapterHtml, parseText, textChapterHtml, pdfString, parsePdf, nameFromFile, joinPath, usableTitle } from '../src/book-files.js';
import { safeName } from '../src/books.js';
import { percentOf, resolveHref, cleanPrefs, bytes, hueOf } from '../public/books.js';

// A zip with stored and deflated entries (enough to stand in for an EPUB).
function makeZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, content, deflate] of files) {
    const data = Buffer.from(content);
    const body = deflate ? zlib.deflateRawSync(data) : data;
    const n = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(deflate ? 8 : 0, 8);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(deflate ? 8 : 0, 10);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, body); centrals.push(ch, n);
    offset += 30 + n.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const EPUB = () => makeZip([
  ['mimetype', 'application/epub+zip', false],
  ['META-INF/container.xml', '<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>', true],
  ['OEBPS/content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Pride &amp; Prejudice</dc:title><dc:creator>Jane Austen</dc:creator><dc:description>&lt;p&gt;A novel.&lt;/p&gt;</dc:description><dc:language>en</dc:language></metadata>
    <manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
      <item id="c1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="Text/ch2.xhtml" media-type="application/xhtml+xml"/>
      <item id="cov" href="Images/cover.jpg" media-type="image/jpeg" properties="cover-image"/></manifest>
    <spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`, true],
  ['OEBPS/nav.xhtml', '<html><body><nav epub:type="toc"><ol><li><a href="Text/ch1.xhtml">Chapter 1</a></li><li><a href="Text/ch2.xhtml#s2">Chapter 2</a></li></ol></nav></body></html>', true],
  ['OEBPS/Text/ch1.xhtml', '<html><head><style>p{}</style></head><body><h1>Chapter 1</h1><p onclick="x()">It is a truth <a href="ch2.xhtml#s2">universally</a> acknowledged.</p><script>alert(1)</script><img src="../Images/cover.jpg"/></body></html>', true],
  ['OEBPS/Text/ch2.xhtml', '<html><body><h1 id="s2">Chapter 2</h1><p>Mr. Bennet was among the earliest.</p></body></html>', true],
  ['OEBPS/Images/cover.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), false],
]);

test('the standard record: checked, trimmed, files only in formats Lilin reads', () => {
  const r = toBookRecord({ id: 12, title: '  Emma ', authors: ['Jane Austen', { name: 'Ed' }, ''], description: 'x', cover_url: 'javascript:alert(1)', download_url: 'https://e.test/a.epub', format: 'application/epub+zip' });
  assert.deepEqual(r, { id: '12', title: 'Emma', authors: ['Jane Austen', 'Ed'], description: 'x', cover_url: null, download_url: 'https://e.test/a.epub', format: 'epub' });
  assert.equal(toBookRecord({ id: 1, title: 'X', download_url: 'https://e.test/a.mobi', format: 'mobi' }).download_url, null);
  assert.equal(toBookRecord({ id: '', title: 'X' }), null);
  assert.equal(toBookRecord({ id: 'a', title: 'X', download_url: 'files/a.pdf', format: 'pdf' }, 'https://my.test/api/').download_url, 'https://my.test/api/files/a.pdf');
  assert.equal(formatOf('text/plain; charset=utf-8'), 'txt');
  assert.equal(formatOf('.PDF'), 'pdf');
  assert.equal(personName('Austen, Jane'), 'Jane Austen');
  assert.equal(personName('Homer'), 'Homer');
});

test('sources implement the interface; the interface itself can’t be made', () => {
  assert.throws(() => new IBookSourceAdapter('x', 'X'), TypeError);
  for (const s of [new GutendexProvider(), new OpenLibraryProvider(), new CustomProvider({ baseUrl: 'https://my.test' })]) {
    assert.ok(s instanceof IBookSourceAdapter);
    assert.ok(isBookSource(s), s.name);
  }
  assert.ok(!isBookSource({ search() {} }));
});

test('Gutendex books map to the standard record; books still in copyright get no file', () => {
  const g = {
    id: 1342, title: 'Pride and Prejudice', authors: [{ name: 'Austen, Jane' }], summaries: ['A novel of manners.'], copyright: false,
    formats: { 'text/html': 'https://www.gutenberg.org/ebooks/1342.html.images', 'application/epub+zip': 'https://www.gutenberg.org/ebooks/1342.epub3.images',
      'image/jpeg': 'https://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg', 'text/plain; charset=utf-8': 'https://www.gutenberg.org/ebooks/1342.txt.utf-8' },
  };
  assert.deepEqual(GutendexProvider.toRecord(g), {
    id: '1342', title: 'Pride and Prejudice', authors: ['Jane Austen'], description: 'A novel of manners.',
    cover_url: 'https://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg', download_url: 'https://www.gutenberg.org/ebooks/1342.epub3.images', format: 'epub',
  });
  const txtOnly = { ...g, formats: { 'text/plain; charset=us-ascii': 'https://x.test/1.txt', 'application/octet-stream': 'https://x.test/1.zip' } };
  assert.equal(GutendexProvider.toRecord(txtOnly).format, 'txt');
  assert.equal(GutendexProvider.toRecord({ ...g, copyright: true }).download_url, null);
});

test('Open Library hits: covers from the covers server, a file only for public scans', () => {
  const ol = new OpenLibraryProvider({ baseUrl: 'https://ol.test', coversUrl: 'https://covers.test', archiveUrl: 'https://ia.test' });
  const pub = ol.toRecord({ key: '/works/OL1W', title: 'Alice', author_name: ['Lewis Carroll'], cover_i: 7, ebook_access: 'public', ia: ['alice00'], first_sentence: ['Alice was beginning'] });
  assert.equal(pub.id, 'OL1W');
  assert.equal(pub.cover_url, 'https://covers.test/b/id/7-L.jpg');
  assert.equal(pub.download_url, 'https://ia.test/download/alice00/alice00.pdf');
  const lent = ol.toRecord({ key: '/works/OL2W', title: 'New', ebook_access: 'borrowable', ia: ['new00'] });
  assert.equal(lent.download_url, null);
});

test('settings: providers, base URLs from the environment, a custom one only with an address', () => {
  const keep = { ...process.env };
  try {
    for (const k of ['BOOK_PROVIDER', 'CUSTOM_PROVIDER_BASE_URL', 'CUSTOM_BOOK_PROVIDER_URL', 'GUTENDEX_URL', 'BOOKS', 'BOOKS_UPLOAD']) delete process.env[k];
    let c = booksConfig();
    assert.equal(c.provider, 'gutendex');
    assert.equal(c.urls.gutendex, 'https://gutendex.com');
    assert.equal(c.enabled, true);
    process.env.BOOK_PROVIDER = 'custom';
    assert.equal(booksConfig().provider, 'gutendex', 'custom without an address falls back');
    process.env.CUSTOM_BOOK_PROVIDER_URL = 'https://books.example.test/api/';
    c = booksConfig();
    assert.equal(c.provider, 'custom');
    assert.equal(c.urls.custom, 'https://books.example.test/api');
    assert.ok(createBookSource(c.provider, c) instanceof CustomProvider);
    process.env.GUTENDEX_URL = 'http://127.0.0.1:8000/';
    assert.equal(booksConfig().urls.gutendex, 'http://127.0.0.1:8000');
    process.env.BOOKS = 'off'; process.env.BOOKS_UPLOAD = 'owners';
    assert.equal(booksConfig().enabled, false);
    assert.equal(booksConfig().upload, 'owners');
    assert.equal(baseUrl('file:///etc'), null);
  } finally { process.env = keep; }
});

test('a custom catalogue: search, details, download; the key goes only to its own address', async () => {
  const seen = [];
  const other = http.createServer((req, res) => { seen.push(['other', req.headers.authorization || null]); res.end('Plain text book.\n\nSecond paragraph.'); });
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  const otherUrl = `http://127.0.0.1:${other.address().port}`;
  const srv = http.createServer((req, res) => {
    seen.push([req.url, req.headers.authorization || null]);
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/search')) return res.end(JSON.stringify({ results: [{ id: 'a1', title: 'Mine', authors: ['Me'], description: '', cover_url: '/c/a1.jpg', download_url: '/f/a1.epub', format: 'epub' }], next: null }));
    if (req.url === '/books/a1') return res.end(JSON.stringify({ id: 'a1', title: 'Mine', authors: ['Me'], description: 'd', cover_url: null, download_url: `${otherUrl}/a1.txt`, format: 'txt' }));
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const p = new CustomProvider({ baseUrl: base, apiKey: 'sekrit' });
    const s = await p.search('mine');
    assert.equal(s.results[0].cover_url, `${base}/c/a1.jpg`);
    assert.equal(s.results[0].download_url, `${base}/f/a1.epub`);
    const f = await p.downloadBook('a1');
    assert.equal(f.format, 'txt');
    assert.equal(f.filename, 'Me - Mine.txt');
    assert.deepEqual(seen.find((x) => x[0] === '/books/a1'), ['/books/a1', 'Bearer sekrit']);
    assert.deepEqual(seen.find((x) => x[0] === 'other'), ['other', null], 'no key to another site');
    await assert.rejects(p.downloadBook('nope'), /doesn’t have that book/);
  } finally { srv.close(); other.close(); }
});

test('file types come from the bytes', () => {
  assert.equal(sniffFormat(EPUB()), 'epub');
  assert.equal(sniffFormat(Buffer.from('%PDF-1.7\n...')), 'pdf');
  assert.equal(sniffFormat(Buffer.from('Once upon a time')), 'txt');
  assert.equal(sniffFormat(Buffer.from([0, 1, 2, 3, 4])), null);
  assert.equal(sniffFormat(makeZip([['a.txt', 'x', false]])), 'zip');
});

test('EPUB: metadata, chapters in order, contents, cover; chapters lose scripts and handlers', () => {
  const e = parseEpub(EPUB());
  assert.equal(e.title, 'Pride & Prejudice');
  assert.deepEqual(e.authors, ['Jane Austen']);
  assert.equal(e.description, 'A novel.');
  assert.equal(e.cover, 'OEBPS/Images/cover.jpg');
  assert.deepEqual(e.chapters.map((c) => [c.path, c.title]), [['OEBPS/Text/ch1.xhtml', 'Chapter 1'], ['OEBPS/Text/ch2.xhtml', 'Chapter 2']]);
  assert.deepEqual(e.contents, [{ label: 'Chapter 1', chapter: 0, frag: null }, { label: 'Chapter 2', chapter: 1, frag: 's2' }]);
  const html = chapterHtml(e.zip.text('OEBPS/Text/ch1.xhtml'));
  assert.ok(!/script|onclick|<style/i.test(html), html);
  assert.match(html, /<h1>Chapter 1<\/h1>/);
  assert.equal(chapterHtml('<body><h2><a id="c2"/>II.<br/>Tears</h2><img src="a.jpg"/></body>'), '<h2><a id="c2"></a>II.<br/>Tears</h2><img src="a.jpg"/>', 'XHTML self-closed anchors are closed');
  assert.equal(openZip(EPUB()).read('OEBPS/Images/cover.jpg')[1], 0xd8);
  assert.throws(() => parseEpub(Buffer.from('not a zip at all, sorry')), /readable EPUB/);
  assert.equal(joinPath('OEBPS/Text', '../Images/a.jpg'), 'OEBPS/Images/a.jpg');
  assert.equal(joinPath('', '../../etc/passwd'), null);
});

test('plain text: Gutenberg header read, licence cut, chapters found, contents lists folded in', () => {
  const body = ['The Project Gutenberg eBook of Tiny', '', 'Title: Tiny Tales', '', 'Author: A. Writer', '',
    '*** START OF THE PROJECT GUTENBERG EBOOK TINY ***', '', 'Contents', '', 'CHAPTER I.', 'CHAPTER II.', '', '',
    'CHAPTER I.', '', 'It was a dark', 'and stormy night. '.repeat(40), '', '',
    'CHAPTER II.', '', 'The end came <soon>. '.repeat(40), '', '*** END OF THE PROJECT GUTENBERG EBOOK TINY ***', 'Licence text'].join('\n');
  const t = parseText(Buffer.from(body));
  assert.equal(t.title, 'Tiny Tales');
  assert.deepEqual(t.authors, ['A. Writer']);
  assert.equal(t.chapters.length, 2);
  assert.equal(t.chapters[1].title, 'CHAPTER II');
  assert.ok(!t.chapters.at(-1).text.includes('Licence'));
  const html = textChapterHtml(t.chapters[1].text);
  assert.match(html, /^<h2>CHAPTER II\.<\/h2>/);
  assert.match(html, /&lt;soon&gt;/);
  const flat = parseText(Buffer.from('word '.repeat(30000)));
  assert.equal(flat.chapters.length, 1);
});

test('PDF: title and author from the Info dictionary, in both string forms', () => {
  assert.equal(pdfString('(Hello \\(World\\))'), 'Hello (World)');
  assert.equal(pdfString('<FEFF0048006900>'), 'Hi');
  const p = parsePdf(Buffer.from('%PDF-1.4\n1 0 obj << /Type /Pages /Count 12 >> endobj\n9 0 obj << /Title (A Study in Scarlet) /Author <FEFF0041002E0043002E0044> >> endobj'));
  assert.deepEqual(p, { title: 'A Study in Scarlet', authors: ['A.C.D'], pages: 12 });
});

test('names: from the file when the file says nothing, and safe to write', () => {
  assert.deepEqual(nameFromFile('Books/Jane Austen - Emma (1815).epub'), { title: 'Emma', author: 'Jane Austen' });
  assert.deepEqual(nameFromFile('the_odyssey.pdf'), { title: 'the odyssey', author: null });
  assert.ok(!usableTitle('Microsoft Word - draft.docx'));
  assert.ok(usableTitle('Emma'));
  assert.equal(safeName('../../etc/Pride: A Novel?', 'epub'), 'etc - Pride - A Novel.epub');
  assert.equal(safeName('', 'pdf'), 'Book.pdf');
  assert.ok(!safeName('a/b\\c', 'txt').includes('/'));
});

test('the reader: percent through the book, links inside it, settings', () => {
  assert.equal(percentOf([100, 100], 0, 0), 0);
  assert.equal(percentOf([100, 100], 1, 0.5), 75);
  assert.equal(percentOf([100, 300], 1, 1), 100);
  assert.deepEqual(resolveHref('OEBPS/Text/ch1.xhtml', 'ch2.xhtml#s2'), { path: 'OEBPS/Text/ch2.xhtml', frag: 's2' });
  assert.deepEqual(resolveHref('OEBPS/Text/ch1.xhtml', '../Images/a%20b.jpg'), { path: 'OEBPS/Images/a b.jpg', frag: null });
  assert.equal(resolveHref('a.xhtml', 'https://example.test/'), null);
  assert.equal(resolveHref('a.xhtml', 'javascript:alert(1)'), null);
  assert.deepEqual(cleanPrefs({ size: 99, face: 'comic', theme: 'sepia' }), { size: 30, face: 'serif', theme: 'sepia' });
  assert.equal(bytes(1536), '1.5 KB');
  assert.equal(hueOf('Emma'), hueOf('Emma'));
});

test('the library: scans the watched folder, reads chapters, saves each person’s place', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-books-'));
  const keep = { ...process.env };
  process.env.BOOKS_DIR = path.join(dir, 'Books');
  process.env.BOOKS_LOOKUP = 'off';
  try {
    const accounts = await import('../src/accounts.js');
    accounts.initAccounts({ dataDir: dir, adminEmails: ['owner@example.test'], mediaDir: null });
    const books = await import('../src/books.js');
    fs.mkdirSync(path.join(dir, 'Books', 'Classics'), { recursive: true });
    const old = Date.now() / 1000 - 60;
    const put = (rel, buf) => { const f = path.join(dir, 'Books', rel); fs.writeFileSync(f, buf); fs.utimesSync(f, old, old); };
    put('Classics/pp.epub', EPUB());
    put('Jane Austen - Emma.txt', 'CHAPTER I\n\n' + 'Emma Woodhouse. '.repeat(100) + '\n\nCHAPTER II\n\n' + 'Mr. Knightley. '.repeat(100));
    put('scan.pdf', '%PDF-1.4\n<< /Title (Scanned) >>');
    put('.hidden.epub', EPUB());
    const r = await books.scan();
    assert.equal(r.books, 3);
    const user = { id: 1, email: 'owner@example.test', isOwner: true };
    const lib = books.library(user);
    const pp = lib.books.find((b) => b.title === 'Pride & Prejudice');
    const emma = lib.books.find((b) => b.title === 'Emma');
    assert.deepEqual(emma.authors, ['Jane Austen']);
    assert.ok(lib.books.find((b) => b.title === 'Scanned' && b.format === 'pdf'));
    const d = await books.details(user, pp.id);
    assert.equal(d.chapters.length, 2);
    const c = await books.chapter(user, pp.id, 1);
    assert.match(c.html, /Mr\. Bennet/);
    books.progress(user, pp.id, { chapter: 1, pos: 0.5, percent: 75 });
    assert.equal(books.library(user).reading[0].id, pp.id);
    assert.equal(books.library({ id: 2 }).reading.length, 0, 'places are per person');
    // a move keeps the book (and the place); a delete forgets it
    fs.renameSync(path.join(dir, 'Books', 'Classics', 'pp.epub'), path.join(dir, 'Books', 'pp-moved.epub'));
    await books.scan();
    assert.equal(books.library(user).reading[0].id, pp.id);
    assert.throws(() => books.remove({ id: 5 }, emma.id), /Only an owner/);
    books.remove(user, emma.id);
    assert.ok(!fs.existsSync(path.join(dir, 'Books', 'Jane Austen - Emma.txt')));
    assert.equal(books.library(user).books.length, 2);
  } finally { process.env = keep; }
});
