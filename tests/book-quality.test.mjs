// Copy quality (2026-12-17): a downloaded copy that is the right book but carelessly made (pictures missing, the whole
// book on one page, no contents, paragraphs cut at page ends, printed hyphens left in, lost characters) is only kept
// when nothing cleaner turns up, says so on its card, and isn't fetched and weighed again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { parseEpub } from '../src/book-files.js';
import { copyQuality, checkMeta } from '../src/book-check.js';

function makeZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content);
    const deflate = name !== 'mimetype';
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

// A book: chapters = [{ html, id? }], toc = [[label, href]] (an NCX), extra files.
const SENTENCE = 'The harbour was quiet that morning and the boats lay still on the grey water while she walked along the stones. ';
// Every chapter its own words (the same text twice is another problem: repeatedShare).
const NAMES = ['anna', 'bert', 'clara', 'david', 'edith', 'frank', 'greta', 'hugo', 'ines', 'jonas', 'karin', 'lars', 'maja', 'nils', 'olga', 'per', 'rut', 'sven', 'tove', 'ulf', 'vera', 'wilma', 'yngve', 'zelda', 'axel', 'birgit', 'carl', 'dora', 'erik', 'fanny'];
let seed = 0;
const para = (n = 3) => { seed++; return `<p>${Array.from({ length: n }, (_, i) => `${SENTENCE.trim().replace('she', NAMES[(seed + i) % 30] + ' ' + NAMES[(seed * 7 + i) % 30])} `).join('').trim()}</p>`; };
export function book({ title = 'The Quiet Harbour', chapters, toc = null, files = [] }) {
  const items = chapters.map((c, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('');
  const refs = chapters.map((c, i) => `<itemref idref="c${i}"/>`).join('');
  const nav = toc ?? chapters.map((c, i) => [`Chapter ${i + 1}`, `c${i}.xhtml`]);
  const ncx = `<ncx><navMap>${nav.map(([l, h], i) => `<navPoint id="n${i}"><navLabel><text>${l}</text></navLabel><content src="${h}"/></navPoint>`).join('')}</navMap></ncx>`;
  return makeZip([
    ['mimetype', 'application/epub+zip'],
    ['META-INF/container.xml', '<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>'],
    ['c.opf', `<package><metadata><dc:title>${title}</dc:title><dc:creator>Ann Writer</dc:creator><dc:language>en</dc:language></metadata>
      <manifest>${items}<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="ncx">${refs}</spine></package>`],
    ['toc.ncx', ncx],
    ...chapters.map((c, i) => [`c${i}.xhtml`, `<html><body>${c}</body></html>`]),
    ...files,
  ]);
}
const quality = (buf) => copyQuality(parseEpub(buf)).problems;
// ~2 000 words a chapter (100 paragraphs of 3 sentences ≈ 21 words each… 63 words a paragraph, 32 paragraphs)
const chapter = (h, extra = '') => `<h1>${h}</h1>${Array.from({ length: 32 }, () => para()).join('')}${extra}`;

test('a clean book has no problems; a poem’s short lowercase lines are no cut paragraphs', () => {
  assert.deepEqual(quality(book({ chapters: Array.from({ length: 20 }, (_, i) => chapter(`Chapter ${i + 1}`)) })), []);
  const poem = Array.from({ length: 300 }, (_, i) => `<p>and the sea ${i} kept turning</p>`).join('');
  assert.deepEqual(quality(book({ chapters: [poem, poem] })), []);
});

test('pictures missing, cut paragraphs, printed hyphens and lost characters are problems', () => {
  const pics = Array.from({ length: 10 }, (_, i) => `<img src="images/p${i}.jpg"/>`).join('');
  const one = quality(book({ chapters: [chapter('One', pics), chapter('Two')], files: [['images/p0.jpg', 'x']] }));
  assert.match(one.join(), /9 of its 10 pictures are missing/);
  // a paragraph cut at the bottom of every printed page: no full stop, the next one carries on in lower case
  const cut = `<p>${SENTENCE.repeat(4)}and then the boats</p><p>began to move again. ${SENTENCE}</p>`;
  assert.match(quality(book({ chapters: [chapter('One', cut.repeat(5)), chapter('Two', cut.repeat(5))] })).join(), /break off mid-sentence/);
  const hy = '<p>She climbed the three- story house and the muddle- headed men below kept on calling her name for an hour.</p>';
  assert.match(quality(book({ chapters: [chapter('One', hy.repeat(10)), chapter('Two')] })).join(), /line-end hyphens/);
  assert.deepEqual(quality(book({ chapters: [chapter('One', '<p>Both nineteenth- and twentieth-century boats.</p>'.repeat(30)), chapter('Two')] })), [], 'a suspended hyphen is no break');
  assert.match(quality(book({ chapters: [chapter('One', '<p>It cost �100, she said.</p>'.repeat(6) + '<p>He put ?120 down.</p>'.repeat(5)), chapter('Two')] })).join(), /11 characters lost/);
});

test('the whole book on one page or without contents is a problem, and the headings standing in do not hide it', () => {
  const long = Array.from({ length: 30 }, (_, i) => `<h2 id="ch${i}">Chapter ${i + 1}</h2>${Array.from({ length: 35 }, () => para()).join('')}`).join('');
  // one file, a one-entry list: the headings stand in for the reader's Contents, but the copy is still poor
  const lone = book({ chapters: [long], toc: [['Start', 'c0.xhtml']] });
  assert.ok(parseEpub(lone).contents.length >= 30, 'the reader gets the headings');
  const p = quality(lone);
  assert.match(p.join(), /\d\dk words on one page/);
  assert.match(p.join(), /contents list has 1 entry/);
  // the same one file with its own contents pointing into it (Gutenberg's, Planet eBook's): cut there to read, fine
  const anchored = book({ chapters: [long], toc: Array.from({ length: 30 }, (_, i) => [`Chapter ${i + 1}`, `c0.xhtml#ch${i}`]) });
  assert.deepEqual(quality(anchored), []);
});

test('checkMeta: the right book in poor shape is a soft refusal that names its problems', async () => {
  const buf = book({ chapters: [chapter('One', '<img src="gone1.jpg"/><img src="gone2.jpg"/><img src="gone3.jpg"/>'), chapter('Two')] });
  const e = parseEpub(buf);
  const meta = { title: e.title, authors: e.authors, isbns: [], images: 0, text: 'x', quality: copyQuality(e) };
  const v = await checkMeta(meta, { id: 'OL1W', title: 'The Quiet Harbour', authors: ['Ann Writer'] }, 'any');
  assert.equal(v.ok, false);
  assert.equal(v.soft, true);
  assert.equal(v.poor, true);
  assert.match(v.why, /^a poor copy: 3 of its 3 pictures are missing/);
});

test('adding a book: a poor copy loses to a clean one, is remembered, and is kept only as a last resort', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-books-quality-'));
  const keep = { ...process.env };
  const poorBook = book({ chapters: [chapter('One', '<img src="a.jpg"/><img src="b.jpg"/><img src="c.jpg"/>'), chapter('Two')] });
  const cleanBook = book({ chapters: [chapter('One'), chapter('Two'), chapter('Three')] });
  const files = { poor1: poorBook, clean1: cleanBook, poor2: poorBook, poor3: book({ chapters: [chapter('One', '<img src="a.jpg"/>'.repeat(5)), chapter('Two')] }) };
  const lists = { 'The Quiet Harbour': ['poor1', 'clean1'], 'Grey Water': ['poor2', 'poor3'] };
  const asked = [];
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const json = (d) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
    const vol = u.pathname.match(/^\/gb\/volumes\/(\w+)$/);
    if (vol) return json({ id: vol[1], volumeInfo: { title: vol[1] === 'QUIETBOOK1' ? 'The Quiet Harbour' : 'Grey Water', authors: ['Ann Writer'], publishedDate: '2001' } });
    const rec = (id, title) => ({ id, title, authors: ['Ann Writer'], format: 'epub', download_url: `http://127.0.0.1:${srv.address().port}/p/file/${id}` });
    if (u.pathname === '/p/search') {
      const t = Object.keys(lists).find((k) => (u.searchParams.get('q') || '').startsWith(k));
      return json({ results: t ? lists[t].map((id) => rec(id, t)) : [] });
    }
    const one = u.pathname.match(/^\/p\/books\/(\w+)$/);
    if (one) return json(rec(one[1], Object.keys(lists).find((k) => lists[k].includes(one[1]))));
    const f = u.pathname.match(/^\/p\/file\/(\w+)$/);
    if (f && files[f[1]]) { asked.push(f[1]); res.writeHead(200, { 'Content-Type': 'application/epub+zip' }); return res.end(files[f[1]]); }
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  Object.assign(process.env, {
    BOOKS_DIR: path.join(dir, 'Books'), BOOKS_LOOKUP: 'off', BOOK_ART: 'off', BOOKS_WARM: 'off', BOOKS_CLASSICS: 'off',
    BOOK_PROVIDER: 'custom', CUSTOM_PROVIDER_BASE_URL: `${base}/p`, GOOGLE_BOOKS_API: `${base}/gb/volumes`, GOOGLE_BOOKS_KEY: 'test',
    OPENLIBRARY_URL: `${base}/ol`,
  });
  const warn = console.warn;
  const said = [];
  console.warn = (...a) => said.push(a.join(' '));
  try {
    fs.mkdirSync(path.join(dir, 'Books'), { recursive: true });
    const accounts = await import('../src/accounts.js');
    accounts.initAccounts({ dataDir: dir, adminEmails: ['owner@example.test'], mediaDir: null });
    const books = await import('../src/books.js');
    const owner = { id: accounts.accountFor('owner@example.test').id, email: 'owner@example.test', isOwner: true };
    // a clean copy among the candidates: that one, whichever comes first
    const got = await books.addFromCatalogue(owner, 'gb-QUIETBOOK1', 'any');
    const row = accounts.database().prepare('SELECT source_id, quality FROM books WHERE id = ?').get(got.id);
    assert.equal(row.source_id, 'clean1');
    assert.equal(row.quality, null);
    assert.equal(got.poorCopy, null);
    // only poor copies: the one with the fewest problems, said so on the card and in the log, downloaded once
    asked.length = 0;
    const last = await books.addFromCatalogue(owner, 'gb-GREYWATER1', 'any');
    assert.match(last.poorCopy, /^a poor copy: \d of its \d pictures are missing/);
    assert.ok(said.some((l) => /kept .* as a last resort/.test(l)));
    assert.deepEqual(asked.sort(), ['poor2', 'poor3'], 'the kept copy is not fetched twice');
    // remembered: poor1 is known as poor for this book (tried last), poor2 too, across restarts (book_rejects)
    const rejects = accounts.database().prepare('SELECT key, soft FROM book_rejects ORDER BY key').all();
    assert.ok(rejects.some((r) => r.key.startsWith('id:custom|poor1|gb-QUIETBOOK1|') && r.soft === 1));
    assert.ok(rejects.some((r) => r.key.startsWith('sha1:') && r.soft === 1));
  } finally {
    console.warn = warn;
    process.env = keep;
    srv.close();
  }
});
