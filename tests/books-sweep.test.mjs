// Books server sweep (2026-12-17): the folder vanishing, orphan books, damaged EPUBs, page-name titles, languages,
// surname-first writers, leftovers, a book source that's down, Open Library's one-off 502s, and the waiting add.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { openZip, usableTitle } from '../src/book-files.js';
import { uninvert, titleCase } from '../src/book-catalogue.js';
import { PlanetEbookProvider } from '../src/book-sources.js';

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
const ENGLISH = 'It was the best of times and it was the worst of times, and he said that she had not been there with them. '.repeat(40);
const EPUB = (lang = 'inh', title = 'A Tale', text = ENGLISH) => makeZip([
  ['mimetype', 'application/epub+zip', false],
  ['META-INF/container.xml', '<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>', true],
  ['c.opf', `<package><metadata><dc:title>${title}</dc:title><dc:creator>Someone Writer</dc:creator><dc:language>${lang}</dc:language></metadata>
    <manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>`, true],
  ['a.xhtml', `<html><body><p>${text}</p></body></html>`, true],
]);

test('damaged EPUB parts are a missing or damaged part, never a crash', () => {
  const zip = openZip(makeZip([['100%.png', 'png', false], ['ok.txt', 'hello', true]]));
  assert.equal(zip.read('100%.png').toString(), 'png');
  assert.equal(zip.read('a%zz.png'), null, 'a stray % is a name, not an encoding');
  // deflate data that isn't
  const bad = makeZip([['x.xhtml', 'hello hello hello', true]]);
  const at = bad.indexOf(Buffer.from('x.xhtml')) + 7;
  bad.fill(0xff, at, at + 4);
  assert.throws(() => openZip(bad).read('x.xhtml'), (e) => e.status === 422);
  // a local header offset past the end of the file
  const cut = makeZip([['y.txt', 'yy', false]]);
  cut.writeUInt32LE(0x7fffffff, cut.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 42);
  assert.equal(openZip(cut).read('y.txt'), null);
});

test('a book without its own contents gets its headings; a store review is no blurb', async () => {
  const { parseEpub } = await import('../src/book-files.js');
  const { blurbOf } = await import('../src/books.js');
  const e = parseEpub(makeZip([
    ['mimetype', 'application/epub+zip', false],
    ['META-INF/container.xml', '<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>', true],
    ['c.opf', '<package><metadata><dc:title>T</dc:title></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>', true],
    ['a.xhtml', '<html><body><h1 id="c1">Chapter One</h1><h2>Part</h2><p>x</p><h1 id="c2">Chapter Two</h1><p>y</p></body></html>', true],
    ['b.xhtml', '<html><body><h1>Chapter Three</h1><p>z</p></body></html>', true],
  ]));
  assert.deepEqual(e.contents.map((c) => [c.label, c.chapter, c.frag]), [['Chapter One', 0, 'c1'], ['Chapter Two', 0, 'c2'], ['Chapter Three', 1, null]]);
  assert.equal(blurbOf('Amazon.com Review Every so often a book…'), '');
  assert.equal(blurbOf('From Publishers Weekly: Starred Review. A…'), '');
  assert.equal(blurbOf('A boy and his dragon.'), 'A boy and his dragon.');
});

test('page names are not titles; surname-first writers are turned around', async () => {
  for (const t of ['Contents', 'Table of Contents', 'Cover', 'Title Page', 'copyright']) assert.equal(usableTitle(t), false, t);
  for (const t of ['The Stranger', 'Contents of the Dead Man\'s Pocket', 'Covering Ground']) assert.equal(usableTitle(t), true, t);
  assert.equal(uninvert('Dahl, Roald.'), 'Roald Dahl');
  assert.equal(uninvert('McCarthy, Patrick'), 'Patrick McCarthy');
  assert.equal(uninvert('Tolkien, J. R. R.'), 'J. R. R. Tolkien');
  assert.equal(uninvert('King, Jr.'), 'King, Jr.');
  assert.equal(uninvert('Austen, Jane, 1775-1817'), 'Austen, Jane, 1775-1817');
  assert.equal(uninvert('Plato'), 'Plato');
  assert.equal(titleCase('One hundred years of solitude'), 'One Hundred Years of Solitude');
  assert.equal(titleCase('Harry Potter and the Chamber of Secrets'), 'Harry Potter and the Chamber of Secrets');
  assert.equal(titleCase('Cien años de soledad'), 'Cien años de soledad', 'not English');
  assert.equal(titleCase('It'), 'It');
  const { toCard } = await import('../src/book-catalogue.js');
  assert.equal(toCard({ key: '/works/OL1W', title: 'Ro\u0308da rummet' }).title, 'Röda rummet', 'decomposed accents composed');
  assert.equal(titleCase('rich dad poor dad'), 'Rich Dad Poor Dad');
  assert.equal(titleCase('iPhone for dummies'), 'iPhone for dummies');
});

test('a book source that is down is said at once, not after another timeout per search', async () => {
  const s = http.createServer((req, res) => { res.socket.destroy(); });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const src = new PlanetEbookProvider({ baseUrl: `http://127.0.0.1:${s.address().port}` });
  await assert.rejects(src.search('1984 Orwell'), (e) => e.status === 502);
  s.close();
  const t = Date.now();
  await assert.rejects(src.search('Animal Farm'), (e) => e.status === 502);
  assert.ok(Date.now() - t < 50, 'remembered as down');
});

test('the library: the folder gone keeps everything; orphans go to the owners; languages; leftovers; waiting adds', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-books-sweep-'));
  const keep = { ...process.env };
  process.env.BOOKS_DIR = path.join(dir, 'Books');
  process.env.BOOKS_LOOKUP = 'off';
  try {
    const accounts = await import('../src/accounts.js');
    accounts.initAccounts({ dataDir: dir, adminEmails: ['owner@example.test'], mediaDir: null });
    const books = await import('../src/books.js');
    fs.mkdirSync(path.join(dir, 'Books'), { recursive: true });
    const old = Date.now() / 1000 - 60;
    const put = (rel, buf) => { const f = path.join(dir, 'Books', rel); fs.writeFileSync(f, buf); fs.utimesSync(f, old, old); };
    put('tale.epub', EPUB('inh'));
    put('swedish.epub', EPUB('swe', 'En saga', 'Det var en gång en flicka som inte hade något hem och hon var så ensam att det inte går att säga. '.repeat(40)));
    put('norsk.epub', EPUB('nb', 'Et eventyr', 'Det var en gang en jente som ikke hadde noe hjem og hun var så alene at det ikke går an å si det. '.repeat(40)));
    // scanned before anyone has an account: nobody's shelf yet
    assert.equal((await books.scan()).books, 3);
    const owner = { id: accounts.accountFor('owner@example.test').id, email: 'owner@example.test', isOwner: true };
    assert.equal(books.library(owner).books.length, 0);
    await books.scan();
    const lib = books.library(owner).books;
    assert.equal(lib.length, 3, 'the next scan shelves them for the owner');
    const lang = async (title) => (await books.details(owner, lib.find((b) => b.title === title).id)).language;
    assert.equal(await lang('A Tale'), 'en', '"inh" on an English text');
    assert.equal(await lang('En saga'), 'sv', '"swe" shortened');
    assert.equal(await lang('Et eventyr'), 'nb', 'Norwegian stays Norwegian');
    assert.equal(books.bookLanguage('eng-GB'), 'en-gb');
    assert.equal(books.bookLanguage(''), null);
    assert.equal(books.bookLanguage('UND'), null, 'undetermined is no language');
    assert.equal(books.bookLanguage('und', () => ENGLISH), 'en');
    // a place, then the disk goes away: nothing is forgotten
    books.progress(owner, lib[0].id, { chapter: 0, pos: 0.5, percent: 50 });
    const moved = path.join(dir, 'Books-away');
    fs.renameSync(path.join(dir, 'Books'), moved);
    fs.mkdirSync(path.join(dir, 'Books'));
    const gone = await books.scan();
    assert.match(gone.error, /empty or missing/);
    assert.equal(books.library(owner).books.length, 3);
    assert.equal(books.library(owner).reading.length, 1);
    fs.rmSync(path.join(dir, 'Books'), { recursive: true });
    fs.renameSync(moved, path.join(dir, 'Books'));
    assert.equal((await books.scan()).error, null);
    assert.equal(books.library(owner).reading[0].progress.percent, 50);
    // half-written files from before a stop
    fs.mkdirSync(path.join(dir, 'Books', '.incoming'));
    const stale = path.join(dir, 'Books', '.incoming', 'a.part'), fresh = path.join(dir, 'Books', '.incoming', 'b.part');
    fs.writeFileSync(stale, 'x'); fs.writeFileSync(fresh, 'y');
    fs.utimesSync(stale, old - 86400, old - 86400);
    books.clearLeftovers(path.join(dir, 'Books'));
    assert.ok(!fs.existsSync(stale) && fs.existsSync(fresh));
    // the waiting add: a book already on the server comes back at once; nobody without upload rights gets one
    accounts.database().prepare("UPDATE books SET ol_id = 'OL1W' WHERE id = ?").run(lib[0].id);
    const ebi = { id: accounts.accountFor('ebi@example.test').id, email: 'ebi@example.test' };
    const r = await books.addFromCatalogueWaiting(ebi, 'OL1W', 'eng', 1000);
    assert.equal(r.book.id, lib[0].id);
    assert.equal(books.library(ebi).books.length, 1);
    await assert.rejects(books.addFromCatalogueWaiting({ id: ebi.id, restricted: true }, 'OL1W', 'eng', 1000), (e) => e.status === 403);
    // a book opened from Activity: the opening pages don't shelve it, reading on does (like room guests)
    const dave = { id: accounts.accountFor('dave@example.test').id, email: 'dave@example.test' };
    const other = lib[1].id;
    assert.equal(books.progress(dave, other, { chapter: 0, pos: 0.1, percent: 1 }).shelved, false);
    assert.equal(books.onShelf(dave, other), false);
    const first = books.progress(dave, other, { chapter: 0, pos: 0.4, percent: 3 });
    assert.equal(first.shelved, true);
    assert.equal(books.onShelf(dave, other), true);
    const again = books.progress(dave, other, { chapter: 0, pos: 0.5, percent: 4, base: first.at });
    assert.equal(again.shelved, false, 'only once');
    // a stale device: the laptop saved on, the phone still has the older place
    const phoneBase = first.at;
    const laptop = books.progress(dave, other, { chapter: 0, pos: 0.9, percent: 9, base: again.at });
    assert.equal(laptop.ok, true);
    assert.ok(laptop.at > phoneBase, 'at always moves on');
    const phone = books.progress(dave, other, { chapter: 0, pos: 0.45, percent: 3.5, base: phoneBase });
    assert.equal(phone.stale, true);
    assert.equal(phone.ok, false);
    assert.equal(phone.progress.percent, 9, 'answers with the stored place');
    assert.equal(phone.at, laptop.at);
    assert.equal(books.progress(dave, other, { chapter: 0, pos: 0.95, percent: 9.5, base: phone.at }).ok, true, 'saves again once caught up');
    assert.equal(books.progress(dave, other, { chapter: 0, pos: 0.2, percent: 2 }).ok, true, 'old clients send no base and always save');
    const late = books.progress(dave, other, { chapter: 0, pos: 1, percent: 100, finished: true, base: 1 });
    assert.equal(late.stale, true);
    assert.equal(late.finished, books.library(dave).books.find((b) => b.id === other).title, 'a Finished on a stale base still counts');
    assert.equal(late.progress.percent, 2, '…but the place stays');
  } finally { process.env = keep; }
});

test('Open Library: a one-off 502 is asked again, a refusal closes the gate, kept pages and Google Books stand in', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-books-ol-'));
  const keepEnv = { ...process.env };
  const accounts = await import('../src/accounts.js');
  accounts.initAccounts({ dataDir: dir, adminEmails: ['owner@example.test'], mediaDir: null });
  const cat = await import('../src/book-catalogue.js');
  let hits = 0, mode = 'flaky', active = 0, most = 0;
  const doc = (n) => ({ key: `/works/OL${n}W`, title: `Book ${n}`, author_name: ['Ann Writer'], cover_i: 5, first_publish_year: 2001 });
  const ol = http.createServer(async (req, res) => {
    hits++; active++; most = Math.max(most, active);
    await new Promise((r) => setTimeout(r, 30));
    active--;
    if (mode === 'flaky' && hits === 1) { res.writeHead(502); return res.end(); }
    if (mode === 'busy') { res.writeHead(429, { 'retry-after': '120' }); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ numFound: 1, docs: [doc(Number(new URL(req.url, 'http://x').searchParams.get('q').match(/\d+/)?.[0] || 1))] }));
  });
  await new Promise((r) => ol.listen(0, '127.0.0.1', r));
  const google = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (/\/volumes\/abc123XYZ/.test(req.url)) return res.end(JSON.stringify({ id: 'abc123XYZ', volumeInfo: { title: 'Fallback Book', authors: ['Writer, Some'], description: '<p>A <b>good</b> book.</p>', categories: ['Fiction / General', 'Fiction / Fantasy'], imageLinks: { thumbnail: 'http://books.google.test/c.jpg&edge=curl' } } }));
    res.end(JSON.stringify({ totalItems: 1, items: [{ id: 'abc123XYZ', volumeInfo: { title: 'Fallback Book', authors: ['Writer, Some'], publishedDate: '1999-02-01', imageLinks: { thumbnail: 'http://books.google.test/c.jpg' } } }] }));
  });
  await new Promise((r) => google.listen(0, '127.0.0.1', r));
  process.env.OPENLIBRARY_URL = `http://127.0.0.1:${ol.address().port}`;
  process.env.GOOGLE_BOOKS_API = `http://127.0.0.1:${google.address().port}/volumes`;
  process.env.GOOGLE_BOOKS_KEY = 'test';
  process.env.BOOKS_LOOKUP = 'off';
  try {
    cat.resetOpenLibraryGate();
    const first = await cat.search('book 1', 1, 'any');
    assert.equal(first.items[0].id, 'OL1W', 'a quick 502 is asked again once');
    assert.equal(hits, 2);
    // ten searches at once: never more than four at Open Library
    mode = 'ok';
    await Promise.all(Array.from({ length: 10 }, (_, i) => cat.search(`book ${i + 10}`, 1, 'any')));
    assert.ok(most <= 4, `at most 4 at a time (${most})`);
    // a 429 closes the gate: nothing more is sent, kept searches still answer, new ones go to Google Books
    mode = 'busy';
    cat.clearCache();
    const before = hits;
    const kept = await cat.search('book 1', 1, 'any');
    assert.equal(kept.items[0].id, 'OL1W', 'the kept copy, after the 429');
    assert.equal(cat.olStatus().down, true);
    const g = await cat.search('something new', 1, 'any');
    assert.equal(hits, before + 1, 'nothing more sent while the gate is closed');
    assert.equal(g.via, 'google');
    assert.equal(g.items[0].id, 'gb-abc123XYZ');
    assert.deepEqual(g.items[0].authors, ['Some Writer']);
    assert.equal(g.items[0].cover_url, 'https://books.google.test/c.jpg');
    const d = await cat.details('gb-abc123XYZ');
    assert.equal(d.description, 'A good book.');
    assert.deepEqual(d.subjects, ['Fiction', 'Fantasy']);
    assert.equal(await cat.writer('gb-abc123XYZ'), null);
    // a refused connection closes it too
    cat.resetOpenLibraryGate();
    const gone = http.createServer();
    await new Promise((r) => gone.listen(0, '127.0.0.1', r));
    process.env.OPENLIBRARY_URL = `http://127.0.0.1:${gone.address().port}`;
    await new Promise((r) => gone.close(r));
    await assert.rejects(cat.details('OL999W'), (e) => e.status === 503);
    assert.match(cat.olStatus().why, /ECONNREFUSED/);
  } finally {
    process.env = keepEnv;
    ol.close(); google.close();
    cat.resetOpenLibraryGate();
  }
});
