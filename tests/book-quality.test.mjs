// Copy quality (2026-12-17): a downloaded copy that is the right book but carelessly made (pictures missing, the whole
// book on one page, no contents, paragraphs cut at page ends, printed hyphens left in, lost characters) is only kept
// when nothing cleaner turns up, says so on its card, and isn't fetched and weighed again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { parseEpub } from '../src/book-files.js';
import { copyQuality, checkMeta } from '../src/book-check.js';
import { book, para, SENTENCE } from './book-epub.mjs';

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
  const files = {
    poor1: poorBook, clean1: cleanBook, poor2: poorBook, poor3: book({ chapters: [chapter('One', '<img src="a.jpg"/>'.repeat(5)), chapter('Two')] }),
    poor4: book({ chapters: [chapter('One', '<img src="a.jpg"/><img src="b.jpg"/><img src="c.jpg"/>'), chapter('Two'), chapter('Three')] }), half1: book({ chapters: [chapter('One')] }),
  };
  const lists = { 'The Quiet Harbour': ['poor1', 'clean1'], 'Grey Water': ['poor2', 'poor3'], 'Still Water': ['poor4', 'half1'] };
  const asked = [];
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const json = (d) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
    const vol = u.pathname.match(/^\/gb\/volumes\/(\w+)$/);
    if (vol) return json({ id: vol[1], volumeInfo: { title: { QUIETBOOK1: 'The Quiet Harbour', GREYWATER1: 'Grey Water', STILLWATER1: 'Still Water' }[vol[1]], authors: ['Ann Writer'], publishedDate: '2001' } });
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
    // a clean copy a third the length of a poor one seen before: one volume, or an excerpt; the poor whole book wins
    const whole = await books.addFromCatalogue(owner, 'gb-STILLWATER1', 'any');
    assert.match(whole.poorCopy, /pictures are missing/);
    assert.ok(said.some((l) => /half1 .* refused: only \d+ words where another copy has \d+/.test(l)));
    // remembered: poor1 is known as poor for this book (tried last), poor2 too, across restarts (book_rejects)
    const rejects = accounts.database().prepare('SELECT key, soft FROM book_rejects ORDER BY key').all();
    assert.ok(rejects.some((r) => r.key.startsWith('id:custom|poor1|gb-QUIETBOOK1|') && r.soft === 1));
    assert.ok(rejects.some((r) => r.key.startsWith('sha1:') && r.soft === 1));
    // …with its length: a later run that meets the short copy first still knows the book is longer
    const db = accounts.database();
    db.prepare("DELETE FROM books WHERE title = 'Still Water'").run();
    books.forgetCopies();
    lists['Still Water'] = ['half1'];
    said.length = 0;
    db.prepare("DELETE FROM book_rejects WHERE key LIKE 'id:custom|half1|%' OR why LIKE 'only %'").run();
    const again = await books.addFromCatalogue(owner, 'gb-STILLWATER1', 'any');
    assert.match(again.poorCopy, /^only \d+ words where another copy has \d+/);
  } finally {
    console.warn = warn;
    process.env = keep;
    srv.close();
  }
});
