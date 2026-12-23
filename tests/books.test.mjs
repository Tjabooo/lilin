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
import { safeName, seriesFromTitle } from '../src/books.js';
import { pickArt, normTitle, storeFor, titleForms, isbn10, isTieIn, originalIsbns, jpegSize, likeness } from '../src/book-art.js';
import { toCard, rankHits, pickCopy, coreTitle, workId, GENRES, fileIsBook, cleanBlurb } from '../src/book-catalogue.js';
import { bytes, hueOf, groupSeries, seriesKey } from '../public/books.js';
import { percentOf, resolveHref, cleanPrefs } from '../public/book-reader.js';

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
    <dc:title>Pride &amp; Prejudice</dc:title><dc:creator>Jane Austen</dc:creator><dc:description>&lt;p&gt;A novel.&lt;/p&gt;</dc:description><dc:language>en</dc:language><meta name="calibre:series" content="Bennet Family &amp; Co"/><meta name="calibre:series_index" content="2.0"/></metadata>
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
  assert.equal(e.series, 'Bennet Family & Co');
  assert.equal(e.seriesIndex, 2);
  assert.deepEqual(e.chapters.map((c) => [c.path, c.title]), [['OEBPS/Text/ch1.xhtml', 'Chapter 1'], ['OEBPS/Text/ch2.xhtml', 'Chapter 2']]);
  assert.deepEqual(e.contents, [{ label: 'Chapter 1', chapter: 0, frag: null, depth: 0, role: null }, { label: 'Chapter 2', chapter: 1, frag: 's2', depth: 0, role: null }]);
  assert.equal(e.bodyStart, null);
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
  assert.deepEqual(cleanPrefs({ size: 99, face: 'comic', theme: 'sepia', mode: 'flip', warm: 'on', rate: 9 }), { size: 30, face: 'serif', theme: 'sepia', mode: 'pages', lead: 'normal', margin: 'normal', justify: false, warm: 'on', rate: 1, voice: '', para: 'indent', turn: 'slide', foot: 'chapter', warmFrom: 20, warmPower: 0.5, dim: 0 });
  assert.deepEqual((({ theme, para, turn, warmFrom, warmPower, dim }) => ({ theme, para, turn, warmFrom, warmPower, dim }))(cleanPrefs({ theme: 'black', para: 'spaced', turn: 'fade', warmFrom: 18, warmPower: 3, dim: 0.33 })),
    { theme: 'black', para: 'spaced', turn: 'fade', warmFrom: 18, warmPower: 1, dim: 0.35 });
  assert.equal(cleanPrefs(null, { theme: 'light' }).theme, 'light');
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
    accounts.accountFor('owner@example.test'); // the owner gets the books dropped in the folder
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
    const user = { id: accounts.accountFor('owner@example.test').id, email: 'owner@example.test', isOwner: true };
    const lib = books.library(user);
    const pp = lib.books.find((b) => b.title === 'Pride & Prejudice');
    const emma = lib.books.find((b) => b.title === 'Emma');
    assert.deepEqual(emma.authors, ['Jane Austen']);
    assert.ok(lib.books.find((b) => b.title === 'Scanned' && b.format === 'pdf'));
    const d = await books.details(user, pp.id);
    assert.equal(d.chapters.length, 2);
    const c = await books.chapter(user, pp.id, 1);
    assert.match(c.html, /Mr\. Bennet/);
    // the last page by a jump never finishes a book; finished: true does, and Mark as not finished / Reset undo it
    books.progress(user, pp.id, { chapter: 1, pos: 1, percent: 100, offset: 999 });
    assert.equal(books.library(user).reading[0].id, pp.id, 'a jump to the end is not Finished');
    assert.equal((await books.details(user, pp.id)).progress.offset, 999);
    assert.equal(books.progress(user, pp.id, { chapter: 1, pos: 1, percent: 100, finished: true }).finished, 'Pride & Prejudice');
    assert.equal(books.library(user).reading.length, 0);
    books.unfinish(user, pp.id);
    assert.equal(books.library(user).reading[0].progress.percent, 100, 'not finished keeps the place');
    assert.equal(books.unfinish(user, pp.id, { reset: true }).progress.percent, 0);
    // bookmarks and search
    assert.equal(books.saveBookmark(user, pp.id, { chapter: 1, offset: 12, percent: 50, snippet: ' Mr.  Bennet ' }).bookmarks[0].snippet, 'Mr. Bennet');
    const found = await books.search(user, pp.id, 'mr. BENNET');
    assert.ok(found.results.length >= 1 && found.results[0].chapter === 1 && found.results[0].index === 0 && /Bennet/.test(found.results[0].match));
    books.progress(user, pp.id, { chapter: 1, pos: 0.5, percent: 75 });
    assert.equal(books.library(user).reading[0].id, pp.id);
    assert.equal(books.library({ id: user.id + 1 }).reading.length, 0, 'places are per person');
    assert.equal(books.library({ id: user.id + 1 }).books.length, 0, 'libraries are per person: folder books are the owner’s');
    // a move keeps the book (and the place); a delete forgets it
    fs.renameSync(path.join(dir, 'Books', 'Classics', 'pp.epub'), path.join(dir, 'Books', 'pp-moved.epub'));
    await books.scan();
    assert.equal(books.library(user).reading[0].id, pp.id);
    assert.throws(() => books.remove({ id: 5 }, emma.id), /isn’t in your library/);
    books.remove(user, emma.id);
    assert.ok(!fs.existsSync(path.join(dir, 'Books', 'Jane Austen - Emma.txt')));
    assert.equal(books.library(user).books.length, 2);
    // the same file again under another name (a source's own copy) stays out of the library
    fs.mkdirSync(path.join(dir, 'Books', 'Catalogue'));
    put('Catalogue/Pride and Prejudice.epub', EPUB());
    const again = await books.scan();
    assert.equal(again.duplicates, 1);
    assert.equal(books.library(user).books.length, 2);
    // someone else uploads the same file: one copy on disk, the book on their shelf too
    const ebi = { id: accounts.accountFor('ebi@example.test').id, email: 'ebi@example.test' };
    process.env.BOOKS_UPLOAD = 'everyone';
    const body = EPUB();
    const req = { headers: { 'content-length': String(body.length) }, async *[Symbol.asyncIterator]() { yield body; } };
    const up = await books.upload(req, ebi, 'my copy.epub');
    assert.equal(up.id, pp.id);
    assert.ok(!fs.existsSync(path.join(dir, 'Books', 'Uploads')) || !fs.readdirSync(path.join(dir, 'Books', 'Uploads')).length);
    assert.deepEqual(books.library(ebi).books.map((b) => b.id), [pp.id]);
    assert.equal(books.library(ebi).reading.length, 0, 'their own place, not the owner’s');
    // taking it out of one library keeps the file for the other
    assert.equal(books.remove(ebi, pp.id).kept, true);
    assert.equal(books.library(ebi).books.length, 0);
    assert.equal(books.library(user).books.length, 2);
    books.remove(user, pp.id);
    assert.ok(!fs.existsSync(path.join(dir, 'Books', 'pp-moved.epub')));
    // the bytes decide the format, not the name: a PDF called .epub still opens as a PDF
    put('Disguised.epub', '%PDF-1.4\n<< /Title (Disguised) >>');
    await books.scan();
    const disguised = books.library(user).books.find((b) => b.title === 'Disguised');
    assert.equal(disguised.format, 'pdf');
    assert.equal(disguised.broken, false);
    // the file vanishes (a dead disk): the card says so, its page still opens and it can be removed
    put('Gone.epub', EPUB());
    await books.scan();
    const goneId = books.library(user).books.find((b) => b.title === 'Pride & Prejudice').id;
    assert.equal(books.library(user).books.find((b) => b.id === goneId).missing, false);
    for (const f of ['Gone.epub', 'Catalogue/Pride and Prejudice.epub']) fs.rmSync(path.join(dir, 'Books', f), { force: true });
    assert.equal(books.library(user).books.find((b) => b.id === goneId).missing, true);
    const gd = await books.details(user, goneId);
    assert.equal(gd.missing, true);
    assert.equal(gd.canDelete, true);
    books.remove(user, goneId);
    assert.ok(!books.library(user).books.some((b) => b.id === goneId));
    // two people upload different files called the same: each keeps the name they gave it, no "(2)" in the title
    const send = (who, words) => { const b = Buffer.from(words); return books.upload({ headers: { 'content-length': String(b.length) }, async *[Symbol.asyncIterator]() { yield b; } }, who, 'my story.txt'); };
    assert.equal((await send(user, 'Once upon a time.\n\nThe end.')).title, 'my story');
    assert.equal((await send(ebi, 'Another tale entirely.\n\nThe end.')).title, 'my story');
  } finally { process.env = keep; }
});

test('EPUB 3 series: belongs-to-collection and its group-position', () => {
  const zip = makeZip([
    ['mimetype', 'application/epub+zip', false],
    ['META-INF/container.xml', '<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>', false],
    ['c.opf', `<package><metadata><dc:title>The Two Towers</dc:title><meta property="belongs-to-collection" id="c01">The Lord of the Rings</meta>
      <meta refines="#c01" property="collection-type">series</meta><meta refines="#c01" property="group-position">2</meta></metadata>
      <manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>`, false],
    ['a.xhtml', '<html><body><p>Hi</p></body></html>', false],
  ]);
  const e = parseEpub(zip);
  assert.equal(e.series, 'The Lord of the Rings');
  assert.equal(e.seriesIndex, 2);
});

test('series from a title, and the library folds a series into one card in reading order', () => {
  assert.deepEqual(seriesFromTitle('The Two Towers (The Lord of the Rings, #2)'), { series: 'The Lord of the Rings', pos: 2 });
  assert.deepEqual(seriesFromTitle('Dune [Dune Chronicles Book 1]'), { series: 'Dune Chronicles', pos: 1 });
  assert.equal(seriesFromTitle('Pride and Prejudice'), null);
  assert.equal(seriesFromTitle('Catch (22)'), null);
  assert.equal(seriesKey('The Lord of the Rings'), seriesKey('lord of the rings'));
  const g = groupSeries([
    { id: 3, title: 'The Return of the King', series: 'The Lord of the Rings', seriesPos: 3, authors: ['J.R.R. Tolkien'] },
    { id: 9, title: 'Emma', series: null, authors: ['Jane Austen'] },
    { id: 1, title: 'The Fellowship of the Ring', series: 'Lord of the Rings', seriesPos: 1, authors: ['J.R.R. Tolkien'] },
    { id: 2, title: 'The Two Towers', series: 'The Lord of the Rings', seriesPos: 2, authors: ['J. R. R. Tolkien'] },
    { id: 5, title: 'Lonely', series: 'Only One', seriesPos: 1, authors: [] },
  ]);
  assert.equal(g.size, 1, 'a series of one stays a book');
  const lotr = g.get('lord of the rings');
  assert.deepEqual(lotr.books.map((b) => b.id), [1, 2, 3]);
  assert.equal(lotr.name, 'The Lord of the Rings');
});

test('the catalogue: Open Library hits become cards; search puts the books people read first', () => {
  const c = toCard({ key: '/works/OL27513W', title: 'The Fellowship of the Ring', author_name: ['J.R.R. Tolkien'], cover_i: 14627060, ratings_average: 4.3493977,
    ratings_count: 415, readinglog_count: 2643, first_publish_year: 1954, series_name: ['The Lord of the Rings'], series_key: ['OL330052L'], series_position: ['1'] });
  assert.equal(c.id, 'OL27513W');
  assert.equal(c.cover_url, 'https://covers.openlibrary.org/b/id/14627060-L.jpg');
  assert.equal(c.rating, 4.3);
  assert.deepEqual([c.series, c.seriesKey, c.seriesPos], ['The Lord of the Rings', 'OL330052L', 1]);
  assert.equal(toCard({ key: '/works/OL27448W', title: 'The Lord of the Rings', series_name: ['The Lord of the Rings'], series_position: ['1-3'] }).seriesPos, null, 'a box set has no place');
  assert.equal(toCard({ key: '/books/OL1M', title: 'x' }), null);
  assert.equal(workId('/works/OL45804W'), 'OL45804W');
  const docs = [
    { key: '/works/OL1W', title: 'Dune: A Study Guide', readinglog_count: 3, cover_i: 1 },
    { key: '/works/OL2W', title: 'Dune', readinglog_count: 4699, ratings_count: 300, cover_i: 2 },
    { key: '/works/OL3W', title: 'Dune Messiah', readinglog_count: 951, cover_i: 3 },
    { key: '/works/OL4W', title: 'Something else', author_name: ['Dune Fan'], readinglog_count: 0 },
  ];
  assert.deepEqual(rankHits(docs, 'dune').map((d) => d.key), ['/works/OL2W', '/works/OL3W', '/works/OL1W', '/works/OL4W']);
  assert.ok(GENRES.length >= 10 && GENRES.every((g) => g.id && g.name));
});

test('a copy from the book source: same book and author, EPUB first, nothing when unsure', () => {
  const book = { title: 'The Fellowship of the Ring', authors: ['J.R.R. Tolkien'] };
  assert.equal(coreTitle('The Fellowship of the Ring: Being the First Part'), 'fellowship of the ring');
  const r = (id, title, authors, format) => ({ id, title, authors, format, download_url: `http://x/${id}` });
  assert.equal(pickCopy([
    r('a', 'The Fellowship of the Ring (Study Guide)', ['SparkNotes'], 'epub'),
    r('b', 'Fellowship of the Ring', ['J. R. R. Tolkien'], 'pdf'),
    r('c', 'The Fellowship of the Ring', ['Tolkien, J.R.R.'], 'epub'),
  ], book).id, 'c');
  assert.equal(pickCopy([r('d', 'The Two Towers', ['J.R.R. Tolkien'], 'epub')], book), null);
  assert.equal(pickCopy([{ ...r('e', 'The Fellowship of the Ring', [], 'epub'), download_url: null }], book), null, 'no file, no copy');
  assert.equal(pickCopy([r('f', 'The Fellowship of the Ring', [], 'epub')], book).id, 'f', 'no author listed: the title decides');
});

test('reading language: the edition in that language names the book, and either title finds a copy', () => {
  const c = toCard({ key: '/works/OL82563W', title: "Harry Potter and the Philosopher's Stone", author_name: ['J. K. Rowling'], cover_i: 10,
    editions: { docs: [{ title: 'Harry Potter och de vises sten', language: ['swe'], cover_i: 99 }] } });
  assert.equal(c.title, 'Harry Potter och de vises sten');
  assert.equal(c.workTitle, "Harry Potter and the Philosopher's Stone");
  assert.match(c.cover_url, /\/b\/id\/99-L\.jpg$/);
  const r = (id, title) => ({ id, title, authors: ['Rowling, J.K.'], format: 'epub', download_url: `http://x/${id}` });
  assert.equal(pickCopy([r('sv', 'Harry Potter och de vises sten')], c).id, 'sv');
  assert.equal(pickCopy([r('en', "Harry Potter and the Philosopher's Stone")], c).id, 'en');
  assert.equal(pickCopy([{ ...r('ru', 'Гарри Поттер и философский камень'), authors: ['Роулинг'] }], { title: 'Гарри Поттер и философский камень', authors: ['Дж. К. Роулинг'] }).id, 'ru', 'other scripts match too');
});

test('a copy by someone else with the same surname, or a spin-off, is not the book', () => {
  const book = { title: 'Frankenstein', authors: ['Mary Shelley'] };
  const r = (id, title, authors, format = 'epub') => ({ id, title, authors, format, download_url: `http://x/${id}` });
  assert.equal(pickCopy([r('remade', 'Frankenstein Remade', ['Marly Shelley'])], book), null, 'Marly is not Mary');
  assert.equal(pickCopy([r('koontz', 'Frankenstein: Lost Souls: A Novel', ['Frankenstein, Victor;Koontz, Dean Ray'])], book), null);
  assert.equal(pickCopy([r('percy', 'Frankenstein', ['Percy Bysshe Shelley'])], book), null);
  assert.equal(pickCopy([
    r('annot', 'Frankenstein: Annotated for Scientists, Engineers, and Creators of All Kinds', ['Mary Shelley & David H. Guston']),
    r('guide', 'FRANKENSTEIN by Mary Shelley Grammar & Style Teaching Unit', ['MARY SHELLEY'], 'pdf'),
    r('real', 'Frankenstein: or, The Modern Prometheus', ['Mrs. Shelley,(Author); Shelley, Mary Wollstonecraft(Author)']),
  ], book).id, 'real');
  assert.equal(pickCopy([r('mrs', 'Frankenstein', ['Mrs. Shelley'])], book).id, 'mrs', 'surname only still counts');
  assert.equal(pickCopy([r('long', 'Frankenstein or The Modern Prometheus', ['Shelley, M. W.'])], book).id, 'long');
});

test('a book about the book (others named before the writer) is not the book', () => {
  const book = { title: 'Nineteen Eighty-Four', authors: ['George Orwell'] };
  const r = (id, title, authors, format = 'epub') => ({ id, title, authors, format, download_url: `http://x/${id}` });
  const essays = r('essays', 'Nineteen eighty-four: Orwell and our future', ['Nussbaum, Martha Craven;Gleason, Abbott;Goldsmith, Jack;Orwell, George']);
  assert.equal(pickCopy([essays], book), null);
  assert.equal(pickCopy([essays, r('novel', 'Nineteen Eighty-Four', ['Orwell, George'])], book).id, 'novel');
  assert.equal(pickCopy([r('ed', 'Nineteen Eighty-Four', ['Smith, Jane;Orwell, George']), r('novel', 'Nineteen Eighty-Four', ['Orwell, George'], 'pdf')], book).id, 'novel', 'the writer first wins');
  assert.equal(pickCopy([r('with', 'Nineteen Eighty-Four', ['Orwell, George;Pimlott, Ben'])], book).id, 'with', 'an introducer after the writer is fine');
});

test('Project Gutenberg OPDS search results become book records (classics come from Gutenberg first)', async () => {
  const { parseGutenbergOpds } = await import('../src/book-sources.js');
  const xml = `<feed><entry><id>https://www.gutenberg.org/ebooks/search.opds/?sort_order=title</id><title>Sort Alphabetically</title></entry>
<entry><id>https://www.gutenberg.org/ebooks/84.opds</id><title>Frankenstein; or, The modern Prometheus</title><content type="text">Mary Wollstonecraft Shelley</content></entry>
<entry><id>https://www.gutenberg.org/ebooks/1342.opds</id><title>Pride &amp; Prejudice</title><content type="text">Austen, Jane</content></entry></feed>`;
  const got = parseGutenbergOpds(xml, 'https://pg.example');
  assert.equal(got.length, 2);
  assert.deepEqual([got[0].id, got[0].format, got[0].download_url], ['84', 'epub', 'https://pg.example/ebooks/84.epub3.images']);
  assert.equal(got[1].title, 'Pride & Prejudice');
  assert.deepEqual(got[1].authors, ['Jane Austen']);
});

test('Planet eBook: its one-page list becomes EPUB records, searched by every word of title or writer', async () => {
  const { parsePlanetEbookList, PlanetEbookProvider } = await import('../src/book-sources.js');
  const html = `<p class="pelistlinks"><a href="/1984/">1984</a><br /> by George Orwell</p><p class="pelistlinks"><a href="/a-christmas-carol/">Christmas Carol, A </a><br /> by Charles Dickens</p>
<p><a href="https://www.planetebook.com/crime-and-punishment/">Crime and Punishment</a><br /> by Fyodor Dostoevsky</p><a href="/about/">About</a>`;
  const list = parsePlanetEbookList(html);
  assert.deepEqual(list.map((b) => [b.slug, b.title, b.authors[0]]), [['1984', '1984', 'George Orwell'], ['a-christmas-carol', 'A Christmas Carol', 'Charles Dickens'], ['crime-and-punishment', 'Crime and Punishment', 'Fyodor Dostoevsky']]);
  const pe = new PlanetEbookProvider({ baseUrl: 'https://pe.example' });
  pe.list = { at: Date.now(), books: list };
  assert.deepEqual((await pe.search('orwell')).results.map((r) => [r.id, r.format, r.download_url]), [['1984', 'epub', 'https://pe.example/free-ebooks/1984.epub']]);
  assert.equal((await pe.search('Christmas Carol')).results[0].id, 'a-christmas-carol');
  assert.equal((await pe.search('Christmas Carol', { lang: 'sv' })).results.length, 0, 'English only');
  assert.equal((await pe.search('Carol Austen')).results.length, 0);
});

test('Standard Ebooks search results become EPUB records; books still under copyright (no file) are left out', async () => {
  const { parseStandardEbooksSearch } = await import('../src/book-sources.js');
  const html = `<ol><li typeof="schema:Book" about="/ebooks/george-orwell/nineteen-eighty-four" class="ribbon not-pd"><div class="placeholder-cover"></div><p><span property="schema:name">Nineteen Eighty-Four</span></p><p class="author"><span property="schema:name">George Orwell</span></p></li>
<li typeof="schema:Book" about="/ebooks/fyodor-dostoevsky/crime-and-punishment/constance-garnett"><img src="/images/covers/x/cover@2x.jpg" alt=""/><p><a><span property="schema:name">Crime and Punishment</span></a></p><p class="author"><a><span property="schema:name">Fyodor Dostoevsky</span></a></p><p class="author"><span property="schema:name">Constance Garnett</span></p></li></ol>`;
  const got = parseStandardEbooksSearch(html, 'https://se.example');
  assert.equal(got.length, 1);
  assert.equal(got[0].id, 'fyodor-dostoevsky/crime-and-punishment/constance-garnett');
  assert.equal(got[0].title, 'Crime and Punishment');
  assert.equal(got[0].authors[0], 'Fyodor Dostoevsky');
  assert.equal(got[0].download_url, 'https://se.example/ebooks/fyodor-dostoevsky/crime-and-punishment/constance-garnett/downloads/fyodor-dostoevsky_crime-and-punishment_constance-garnett.epub');
});

test('Global Grey: titles and writers read from its sitemap slugs, files at ebooks/<slug>.epub', async () => {
  const { parseGlobalGreySitemap, GlobalGreyProvider } = await import('../src/book-sources.js');
  const xml = `<urlset><url><loc>https://www.globalgreyebooks.com/online-ebooks/sun-tzu_art-of-war_complete-text.html</loc></url>
<url><loc>https://www.globalgreyebooks.com/online-ebooks/anna-kingsford_edward-maitland_virgin-of-the-world-of-hermes_complete-text.html</loc></url>
<url><loc>https://www.globalgreyebooks.com/art-of-war-ebook.html</loc></url></urlset>`;
  const list = parseGlobalGreySitemap(xml);
  assert.deepEqual(list.map((b) => [b.title, b.authors]), [['Art of War', ['Sun Tzu']], ['Virgin of the World of Hermes', ['Anna Kingsford', 'Edward Maitland']]]);
  const gg = new GlobalGreyProvider({ baseUrl: 'https://gg.example' });
  gg.list = { at: Date.now(), books: list };
  const r = (await gg.search('The Art of War Tzu')).results;
  assert.deepEqual([r.length, r[0].download_url], [1, 'https://gg.example/ebooks/sun-tzu_art-of-war.epub']);
});

test('covers from Apple Books: same title and author, never a summary, the big size', () => {
  const art = (n) => `https://is1-ssl.mzstatic.com/image/thumb/Publication${n}/x/cover.jpg/100x100bb.jpg`;
  const results = [
    { trackName: 'Study Guide to Franny and Zooey', artistName: 'Intelligent Education', artworkUrl100: art(1) },
    { trackName: 'Summary of Atomic Habits', artistName: 'James Clear & Someone', artworkUrl100: art(2) },
    { trackName: 'Franny and Zooey', artistName: 'Someone Else', artworkUrl100: art(3) },
    { trackName: 'Franny and Zooey', artistName: 'J. D. Salinger', artworkUrl100: art(4) },
  ];
  assert.equal(pickArt(results, 'Franny and Zooey', 'J. D. Salinger'), 'https://is1-ssl.mzstatic.com/image/thumb/Publication4/x/cover.jpg/600x900bb.jpg');
  assert.equal(pickArt(results, 'Atomic Habits', 'James Clear'), null);
  assert.equal(pickArt([{ trackName: 'X', artistName: 'Y', artworkUrl100: 'https://evil.example/a/100x100bb.jpg' }], 'X', 'Y'), null);
  assert.equal(normTitle('The Hobbit: or There and Back Again (Illustrated)'), 'hobbit');
  assert.equal(normTitle('Pride & Prejudice'), 'pride and prejudice');
  assert.equal(storeFor('swe'), 'se');
  assert.equal(storeFor('any'), 'us');
});

test('covers: titles written differently still match, other books in a series never do', () => {
  const r = (trackName, artistName = 'Stephen King') => ({ trackName, artistName, artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/P/x.jpg/100x100bb.jpg' });
  const big = 'https://is1-ssl.mzstatic.com/image/thumb/P/x.jpg/600x900bb.jpg';
  assert.equal(pickArt([r('The Dark Tower III: The Waste Lands')], 'The Waste Lands', 'Stephen King'), big);
  assert.equal(pickArt([r('The Dark Tower II: The Drawing of the Three')], 'The Waste Lands', 'Stephen King'), null);
  assert.equal(pickArt([r('The Dark Tower II')], 'The Dark Tower III', 'Stephen King'), null, 'a different number is a different book');
  assert.equal(pickArt([r("The Hitchhiker's Guide to the Galaxy", 'Douglas Adams')], "The Hitch Hiker's Guide to the Galaxy", 'Douglas Adams'), big);
  assert.equal(pickArt([r('Thirteen Reasons Why', 'Jay Asher')], 'Th1rteen r3asons why', 'Jay Asher'), big);
  assert.equal(pickArt([r('A Good Girl’s Guide to Murder', 'Holly Jackson')], "A Good Girl's Guide to Murder: Deluxe Edition", 'Holly Jackson'), big);
  assert.equal(pickArt([r('The Alchemist', 'Paulo Coelho')], ['Alchemik', 'The Alchemist'], 'Paulo Coelho'), big, 'the other name counts');
  assert.equal(pickArt([r('Harry Potter and the Chamber of Secrets', 'J.K. Rowling')], "Harry Potter and the Philosopher's Stone", 'J. K. Rowling'), null);
  assert.deepEqual(titleForms('The Dark Tower III: The Waste Lands'), ['darktoweriiithewastelands', 'darktoweriii', 'wastelands']);
});

test('covers: ISBN-13 to ISBN-10 for the ISBN cover fallback', () => {
  assert.equal(isbn10('9780375703768'), '0375703764');
  assert.equal(isbn10('978-0-306-40615-7'), '0306406152');
  assert.equal(isbn10('080442957X'), '080442957X');
  assert.equal(isbn10('9790000000001'), null);
});

test('covers: a film or series on the cover is noticed, praise and series names are not (Dune, Oliver 12-23)', () => {
  for (const s of ['DUNE: PART TWO NOW A MAJOR\n\nMOTION\n\nPICTURE', 'NOW AN APPLE ORIGINAL SERIES', 'A NETFLIX SERIES', 'Now a Lifetime Movie', 'NOW A MAJOR BBC SERIES', 'now streaming on Peacock', 'hulu', 'Movie Tie-In', 'Starring Kate Winslet'])
    assert.equal(isTieIn(s), true, s);
  for (const s of ['', null, 'DUNE FRANK HERBERT', 'BOOK ONE OF THE CUTLER SERIES', 'BY THE CREATOR OF HBO’S THE WIRE', 'The read of a lifetime', 'NOW A #1 NEW YORK TIMES BESTSELLER', 'A major new voice'])
    assert.equal(isTieIn(s), false, String(s));
  const r = (trackName, n) => ({ trackName, artistName: 'Frank Herbert', artworkUrl100: `https://is1-ssl.mzstatic.com/image/thumb/${n}/x.jpg/100x100bb.jpg` });
  assert.match(pickArt([r('Dune (Movie Tie-In)', 'film'), r('Dune', 'book')], 'Dune', 'Frank Herbert'), /\/book\//);
  assert.match(pickArt([r('Dune (Movie Tie-In)', 'film')], 'Dune', 'Frank Herbert'), /\/film\//, 'better than nothing (its cover is checked after)');
});

test('covers: the original is looked for among this book’s own paper editions, oldest first', () => {
  const e = (title, isbns, langs = ['eng'], format = 'Paperback') => ({ title, isbns, langs, format });
  const eds = [e('Dune', ['9780399128967']), e('Dune', ['0425038912'], []), e('Dune', ['8497596824'], []), e('Dune', ['2266320483'], ['fre']), e('Dune', ['1427201439'], ['eng'], 'Audio CD'),
    e('Dune Messiah', ['0441172695']), e('Dune (Movie Tie-In)', ['0593099322']), e('Dune', ['0399128964', 'junk'])];
  assert.deepEqual(originalIsbns(eds, ['Dune', null], 'eng'), ['0399128964', '0425038912']);
  assert.deepEqual(originalIsbns(eds, ['Dune'], 'fre'), ['2266320483']);
});

test('covers: a JPEG’s size, and how alike two covers are', () => {
  assert.deepEqual(jpegSize(Buffer.from('ffd8ffe000040000ffc0001108020300f00301', 'hex')), { w: 240, h: 515 });
  assert.equal(jpegSize(Buffer.from('GIF89a..........')), null);
  const a = Buffer.from([0, 50, 100, 200]), same = Buffer.from([10, 60, 105, 210]), other = Buffer.from([200, 100, 50, 0]);
  assert.ok(likeness(a, same) > 0.95 && likeness(a, other) < 0.1 && likeness(a, null) === 0);
});

test('book tags keep the English subjects (Rich Dad Poor Dad, ebi 12-15)', async () => {
  const { englishSubject } = await import('../src/book-catalogue.js');
  for (const s of ['Rich people', 'Personal Finance', 'Financial security', 'Cautionary tales and verse', 'North America', 'Riches', 'Trinidad and Tobago', 'Conduct of life', 'Self-help techniques', 'Plan B', 'Long Now Manual for Civilization', 'English fiction', 'Middle Earth (Imaginary place)', 'Science fiction'])
    assert.equal(englishSubject(s), true, s);
  for (const s of ['Finanzas personales', 'Inversiones', 'Ricos', 'Riqueza', 'Financiering', 'Huishoudingen', 'Hacienda privada', 'Investissements',
    'Finanças privadas', 'Comportement', 'Spanish language materials', 'Romans, nouvelles', 'Clases sociales',
    'Succe  s.', 'Psychologie applique e.', 'Ren ji guan xi', 'Cheng gong fa', 'Bf637.s8 c37 1998', '158/.1', 'Relations humaines', 'Succes', 'NOVELAS INGLESAS', 'Stein der Weisen', 'Magier'])
    assert.equal(englishSubject(s), false, s);
});

test('blurbs: a book source’s listing line is no blurb, "SUMMARY:" comes off', async () => {
  const { blurbOf } = await import('../src/books.js');
  assert.equal(blurbOf('Format: EPUB | Size: 2 MB | Language: English'), '');
  assert.equal(blurbOf('SUMMARY: The Bell Jar is Sylvia Plath’s only novel.'), 'The Bell Jar is Sylvia Plath’s only novel.');
  assert.equal(blurbOf('Format of the book: a diary.'), 'Format of the book: a diary.');
  assert.equal(blurbOf(null), '');
});

test('the downloaded file itself must be the book (its own title and authors)', () => {
  const book = { title: 'Nineteen Eighty-Four', authors: ['George Orwell'] };
  assert.equal(fileIsBook({ title: 'On "Nineteen Eighty-Four"', authors: ['Nussbaum, Martha C., Gleason, Abbott, Goldsmith, Jack'] }, book), false, 'the essays about it');
  assert.equal(fileIsBook({ title: 'Nineteen Eighty-Four', authors: ['George Orwell'] }, book), true);
  assert.equal(fileIsBook({ title: '1984 (Penguin)', authors: ['George Orwell'] }, book), true, 'another way of writing the title, the right writer');
  assert.equal(fileIsBook({ title: 'Nineteen Eighty-Four (SparkNotes Literature Guide)', authors: ['SparkNotes'] }, book), false);
  assert.equal(fileIsBook({ title: 'Nineteen Eighty-Four: Study Guide', authors: ['George Orwell'] }, book), false, 'a guide is never the book');
  assert.equal(fileIsBook({ title: 'Animal Farm', authors: ['George Orwell'] }, book), true, 'the right writer first: the listing already checked the title');
  assert.equal(fileIsBook({ title: 'Animal Farm', authors: [] }, book), false, 'no writer named: the title must be right');
  assert.equal(fileIsBook({ title: null, authors: [] }, book), true, 'nothing to go on');
  assert.equal(fileIsBook({ title: 'Frankenstein; or, The Modern Prometheus', authors: ['Mary Wollstonecraft Shelley'] }, { title: 'Frankenstein', authors: ['Mary Shelley'] }), true);
  assert.equal(fileIsBook({ title: 'Гарри Поттер и философский камень', authors: ['Роулинг Дж. К.'] }, { title: 'Гарри Поттер и философский камень', authors: ['J. K. Rowling'] }), true, 'names in another script');
});

test('blurbs: a French Open Library blurb is dropped when reading in English (The Stranger, ebi 12-16)', async () => {
  const { englishBlurb } = await import('../src/book-catalogue.js');
  const fr = "*L'Étranger* est le premier roman publié d’Albert Camus, paru en 1942. Il prend place dans la tétralogie que Camus nommera « cycle de l’absurde ».";
  assert.equal(englishBlurb(fr), '');
  const en = 'Winston Smith works at the Ministry of Truth in Oceania, rewriting history for Big Brother and the Party.';
  assert.equal(englishBlurb(en), en);
});

test('search: a translated classic matches on its English edition title (The Stranger, ebi 12-16)', () => {
  const docs = [
    { key: '/works/OL1W', title: 'The Stranger', author_name: ['Caroline B. Cooney'], readinglog_count: 46, ratings_count: 2, cover_i: 1 },
    { key: '/works/OL2W', title: 'The Stranger', author_name: ['Chris Van Allsburg'], readinglog_count: 38, ratings_count: 4, cover_i: 1 },
    { key: '/works/OL3W', title: 'L’étranger', author_name: ['Albert Camus'], readinglog_count: 3904, ratings_count: 163, cover_i: 1,
      editions: { docs: [{ title: 'The Stranger' }] } },
  ];
  assert.equal(rankHits(docs, 'the stranger')[0].key, '/works/OL3W');
});

test('copies: a reprint of a dead writer is a classic, every spelling of the writer counts (White Nights, ebi 12-16)', async () => {
  const { withWriter, rankCopies } = await import('../src/book-catalogue.js');
  const book = withWriter({ title: 'White Nights / Bobock', workTitle: 'White Nights', authors: ['Fiódor Dostoievski'], year: 2016 },
    { name: 'Fyodor Dostoyevsky', names: ['Fyodor Dostoyevsky', 'Fiódor Dostoievski', 'Fyodor Dostoevsky'], died: 1881 });
  assert.equal(book.year, 1881);
  assert.equal(book.authors[0], 'Fyodor Dostoyevsky');
  // The Penguin two-story edition is not Garnett's White Nights and Other Stories (ebi 12-16, book-pieces.test.mjs).
  const pg = [{ id: '36034', title: 'White Nights and Other Stories', authors: ['Dostoyevsky, Fyodor'], format: 'epub', download_url: 'x' },
    { id: 'lbc', title: 'White Nights', authors: ['Dostoyevsky, Fyodor'], format: 'epub', download_url: 'y' }];
  assert.equal(rankCopies(pg, book)[0]?.r.id, 'lbc');
  assert.ok(!rankCopies(pg, book).some((x) => x.r.id === '36034'));
});

test('English titles: translations Open Library tags English are caught', async () => {
  const { englishTitle } = await import('../src/book-catalogue.js');
  for (const t of ['Never Let Me Go', 'The Alchemist', 'Nineteen Eighty-Four', '1984', 'The Republic of Plato', 'Dune', 'Little Prince'])
    assert.equal(englishTitle(t), true, t);
  for (const t of ['Nunca me abandones', 'Alchemik', 'O Alquimista', 'El Principito / The Little Prince', 'Le petit prince', 'πολιτεία'])
    assert.equal(englishTitle(t), false, t);
});

test('cards: a reading list is no series, a lower-case edition takes the work capitals (ebi 12-16)', () => {
  const cp = toCard({ key: '/works/OL166894W', title: 'Crime and Punishment', series_name: ['Haycraft-Queen Cornerstones'], series_key: ['OL1L'] });
  assert.equal(cp.series, null, 'no place in it, no series');
  const hn = toCard({ key: '/works/OL19761410W', title: 'The Laws of Human Nature', editions: { docs: [{ title: 'The Laws of human nature' }] } });
  assert.equal(hn.title, 'The Laws of Human Nature');
  assert.equal(hn.workTitle, null);
  const other = toCard({ key: '/works/OL1W', title: 'O Alquimista', editions: { docs: [{ title: 'The Alchemist' }] } });
  assert.equal(other.title, 'The Alchemist', 'a different edition title still wins');
});

test('blurbs: Wikipedia quotes lose their Markdown and footnotes (Crime and Punishment, ebi 12-16)', () => {
  const raw = 'From [wikipedia](https://en.wikipedia.org/wiki/Crime_and_Punishment):\n\nCrime and Punishment (Russian: Преступлéние и наказáние, tr. Prestupleniye i nakazaniye; IPA: \\[prʲɪstʊˈplʲenʲə\\]) is a novel by [Fyodor Dostoyevsky](https://en.wikipedia.org/wiki/Dostoevsky). It was published in 1866.[1](https://en.wikipedia.org/wiki/x) It is his second novel.\\[2\\]';
  assert.equal(cleanBlurb(raw), 'Crime and Punishment is a novel by Fyodor Dostoyevsky. It was published in 1866. It is his second novel.');
});

test('blurbs: a library-catalogue summary loses its quotes, "--" and its repeat (The Laws of Human Nature, ebi 12-16)', () => {
  const raw = '"From the author of The 48 Laws of Power comes the definitive new book.  Robert Greene is a master guide for millions of readers, distilling ancient wisdom"--\n\n"Robert Greene is a master guide for millions of readers, distilling ancient wisdom"--';
  assert.equal(cleanBlurb(raw), 'From the author of The 48 Laws of Power comes the definitive new book.\n\nRobert Greene is a master guide for millions of readers, distilling ancient wisdom');
  assert.equal(cleanBlurb('One.\n\nTwo.'), 'One.\n\nTwo.');
});

test('book blurbs: Google Books pick skips other writers, editions and store shouting', async () => {
  const { pickGoogleBlurb, cleanGoogleBlurb } = await import('../src/book-blurbs-google.js');
  assert.equal(cleanGoogleBlurb('***COMING 9TH DECEMBER 2025 - THE WORKBOOK. PREORDER NOW*** THE PHENOMENAL INTERNATIONAL BESTSELLER: OVER 25 MILLION COPIES SOLD Transform your life with tiny changes.'),
    'Transform your life with tiny changes.');
  const blurb = 'People think that when you want to change your life, you need to think big. But world-renowned habits expert James Clear has discovered another way.';
  const items = [
    { volumeInfo: { title: 'Atomic Habits', authors: ['Study Guides Inc'], description: blurb, language: 'en' } },
    { volumeInfo: { title: 'Atomic Habits', subtitle: 'Workbook', authors: ['James Clear'], description: blurb, language: 'en' } },
    { volumeInfo: { title: 'Atomic Habits', authors: ['James Clear'], description: 'This second edition of Atomic Habits has a new translation and introduction by someone, with notes for every chapter of the book.', language: 'en' } },
    { volumeInfo: { title: 'Atomic Habits', authors: ['James Clear'], description: `<p>${blurb}</p>`, language: 'en' } },
  ];
  assert.equal(pickGoogleBlurb(items, ['Atomic Habits'], 'James Clear'), blurb);
  assert.equal(pickGoogleBlurb(items.slice(0, 3), ['Atomic Habits'], 'James Clear'), null);
});

test('book blurbs: Standard Ebooks description, Wikipedia page pick, reprint filler', async () => {
  const { seDescription, pickWikiPage, wikiLead, fillerBlurb } = await import('../src/book-blurbs.js');
  assert.equal(seDescription('<section id="description"><h2>Description</h2><aside class="donation"><p>Become a patron</p></aside><p>Raskolnikov plans a <i>murder</i>.</p><p>It was serialized in 1866.</p></section>'),
    'Raskolnikov plans a murder .\n\nIt was serialized in 1866.');
  const pages = [
    { title: 'The Stranger (2025 film)', description: '2025 film by François Ozon', extract: 'based on Albert Camus' },
    { title: 'Caligula (play)', description: '1944 play by Albert Camus', extract: '' },
    { title: 'The Stranger (Camus novel)', description: '1942 French novella by Albert Camus', extract: 'The Stranger is…' },
  ];
  assert.equal(pickWikiPage(pages, ['The Stranger'], 'Albert Camus')?.title, 'The Stranger (Camus novel)');
  assert.equal(pickWikiPage(pages, ['The Stranger'], 'Stephen King'), null);
  assert.equal(wikiLead("The Stranger (French: L'Étranger [letʁɑ̃ʒe], lit. 'The Foreigner'), also published as The Outsider, is a 1942 novella by Albert Camus."),
    'The Stranger, also published as The Outsider, is a 1942 novella by Albert Camus.');
  assert.equal(fillerBlurb('"The Stranger" (French: "L\'Étranger") is a novel by Albert Camus, published in 1942. It is a compelling and existential work that examines the absurdity of existence.', 'The Stranger'), true);
  assert.equal(fillerBlurb('What if you actually made progress in Polish by reading a masterpiece? This book is a bilingual edition: the complete novel in Polish and in English.', '1984'), true);
  assert.equal(fillerBlurb('The masterpiece of Nobel Prize winner Albert Camus now in a striking American English translation. The Stranger remains vital for its unsettling insights.', 'The Stranger'), false);
});

test('a title page repeated before every chapter is dropped; contents point at the chapter after it', () => {
  const T = '<html><head><title>HP 1 - The Stone</title></head><body><div><h1>HP 1 - The Stone</h1></div></body></html>';
  const files = [], items = [], refs = [], nav = [];
  for (let n = 1; n <= 3; n++) {
    files.push([`t${n}.xhtml`, T, false], [`c${n}.xhtml`, `<html><body><h2>CHAPTER ${n}</h2><p>Text ${n}.</p></body></html>`, false]);
    items.push(`<item id="t${n}" href="t${n}.xhtml" media-type="application/xhtml+xml"/><item id="c${n}" href="c${n}.xhtml" media-type="application/xhtml+xml"/>`);
    refs.push(`<itemref idref="t${n}"/><itemref idref="c${n}"/>`);
    nav.push(`<navPoint><navLabel><text>CHAPTER ${n}</text></navLabel><content src="t${n}.xhtml"/></navPoint>`);
  }
  // "PRINCIPLE 1" opening a section in every part is the book's own: it stays
  const p = '<html><head><title>How to Win</title></head><body><h2>PRINCIPLE 1</h2></body></html>';
  for (let n = 1; n <= 3; n++) { files.push([`p${n}.xhtml`, p, false]); items.push(`<item id="p${n}" href="p${n}.xhtml" media-type="application/xhtml+xml"/>`); refs.push(`<itemref idref="p${n}"/>`); }
  const zip = makeZip([
    ['mimetype', 'application/epub+zip', false],
    ['META-INF/container.xml', '<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>', false],
    ['c.opf', `<package><metadata><dc:title>Harry Potter and the Stone</dc:title></metadata><manifest>${items.join('')}<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="ncx">${refs.join('')}</spine></package>`, false],
    ['toc.ncx', `<ncx><navMap>${nav.join('')}</navMap></ncx>`, false],
    ...files,
  ]);
  const e = parseEpub(zip);
  assert.deepEqual(e.chapters.map((c) => c.path), ['c1.xhtml', 'c2.xhtml', 'c3.xhtml', 'p1.xhtml', 'p2.xhtml', 'p3.xhtml']);
  assert.deepEqual(e.contents.map((c) => [c.label, c.chapter]), [['CHAPTER 1', 0], ['CHAPTER 2', 1], ['CHAPTER 3', 2]]);
});

test('English edition titles give way to the work\'s own; a series searched by name comes in reading order', async () => {
  const { seriesInOrder } = await import('../src/book-catalogue.js');
  const c = toCard({ key: '/works/OL82563W', title: "Harry Potter and the Philosopher's Stone", author_name: ['J. K. Rowling'], cover_i: 10, series_name: ['Harry Potter'], series_position: ['1'],
    editions: { docs: [{ title: "Harry Potter and the Sorcerer's Stone", language: ['eng'], cover_i: 99 }] } });
  assert.equal(c.title, "Harry Potter and the Philosopher's Stone");
  const cf = toCard({ key: '/works/OL5735363W', title: 'Catching Fire', cover_i: 1, series_name: ['The Hunger Games'], series_position: ['2'], editions: { docs: [{ title: 'The Hunger Games', language: ['eng'] }] } });
  assert.equal(cf.title, 'Catching Fire');
  const card = (title, series, seriesPos) => ({ title, series, seriesPos });
  const hits = [card('Book 3', 'Harry Potter', 3), card('Poster book', null, null), card('Book 1', 'Harry Potter', 1), card('Box set', null, null), card('Book 2', 'Harry Potter', 2), card('Book 1 again', 'Harry Potter', 1)];
  assert.deepEqual(seriesInOrder(hits, 'harry potter').map((x) => x.title), ['Book 1', 'Book 2', 'Book 3', 'Poster book', 'Box set', 'Book 1 again']);
  assert.deepEqual(seriesInOrder(hits, 'philosopher').map((x) => x.title), hits.map((x) => x.title), 'not a series search');
});
