// Many chapters in one file (2026-12-17): Planet eBook's 1984 kept all 26 contents entries in one 640 KB file, so the
// reader showed one 100 000-word "chapter". Such a file opens as pieces cut at its own contents (or its chapter
// headings); links still land; books someone already has a place in stay as they were; poor copies stay poor.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseEpub, splitEpub } from '../src/book-files.js';
import { book } from './book-epub.mjs';

const NAMES = ['anna', 'bert', 'clara', 'david', 'edith', 'frank', 'greta', 'hugo', 'ines', 'jonas', 'karin', 'lars', 'maja', 'nils', 'olga'];
let seed = 0;
const prose = (n) => Array.from({ length: n }, () => {
  seed++;
  return `<p>The harbour was quiet that morning and ${NAMES[seed % 15]} ${NAMES[(seed * 7) % 15]} walked along the stones while the boats lay still on the grey water and nobody said a word about it.</p>`;
}).join('');
// 30 chapters of ~1 650 words (50 paragraphs of 33 words) in one file, inside a wrapper <div>, two parts.
const oneFile = ({ ids = true, toc = true, title = 'The Quiet Harbour', per = 50 } = {}) => {
  let html = '<div class="book">';
  for (let i = 1; i <= 30; i++) {
    if (i === 1 || i === 16) html += `<h1${ids ? ` id="part${i === 1 ? 1 : 2}"` : ''}>Part ${i === 1 ? 'One' : 'Two'}</h1>`;
    html += `<h2${ids ? ` id="ch${i}"` : ''}>Chapter ${i}</h2>`;
    if (i === 2) html += '<p>See <a href="c0.xhtml#ch20">chapter twenty</a> and the note<a href="#n1"><sup>1</sup></a>.</p>';
    html += prose(per);
  }
  html += `<p id="n1">1. A note at the very end.</p></div>`;
  const entries = [];
  if (toc) for (let i = 1; i <= 30; i++) { if (i === 1) entries.push(['Part One', 'c0.xhtml#part1']); if (i === 16) entries.push(['Part Two', 'c0.xhtml#part2']); entries.push([`Chapter ${i}`, `c0.xhtml#ch${i}`]); }
  return book({ title, chapters: [html, '<p>The end.</p>'], toc: toc ? entries : [['Start', 'c0.xhtml']], files: [['style.css', 'p { margin: 0 }']] });
};

test('one file holding a whole book opens as its chapters, cut at its own contents', () => {
  const e = parseEpub(oneFile());
  const s = splitEpub(e);
  assert.equal(e.chapters.length, 2);
  assert.equal(s.chapters.length, 31, '30 chapters and the last file');
  assert.equal(s.chapters[0].path, 'c0.xhtml', 'the first piece keeps the file’s path');
  assert.equal(s.chapters[5].path, 'c0.xhtml~5');
  assert.equal(s.chapters[5].file, 'c0.xhtml');
  assert.equal(s.chapters[0].title, 'Chapter 1', 'the chapter’s name, not the part’s above it');
  assert.equal(s.chapters[15].title, 'Chapter 16');
  assert.equal(s.contents.find((t) => t.label === 'Part Two').chapter, 15);
  assert.equal(s.contents.find((t) => t.label === 'Chapter 20').chapter, 19);
  assert.equal(s.chapters.at(-1).path, 'c1.xhtml');
  // each piece: the file's head, the wrapper opened again (without its id), closed at the end
  const piece = s.zip.text('c0.xhtml~5');
  assert.match(piece, /^<html><body><div class="book"><h2 id="ch6">Chapter 6<\/h2>/);
  assert.match(piece, /<\/div><\/body><\/html>$/);
  assert.equal((piece.match(/<div\b/g) || []).length, (piece.match(/<\/div>/g) || []).length);
  assert.ok(!s.zip.text('c0.xhtml').includes('Chapter 2</h2>') || s.zip.text('c0.xhtml').indexOf('Chapter 2</h2>') < 0);
  // links: to another chapter of the file, and to a note at its end, go to the piece holding the spot
  const two = s.relink(s.zip.text('c0.xhtml~1'), 'c0.xhtml');
  assert.match(two, /href="c0\.xhtml~19#ch20"/);
  assert.match(two, /href="c0\.xhtml~29#n1"/);
  assert.equal(s.relink('<a href="c1.xhtml">x</a>', 'c0.xhtml'), '<a href="c1.xhtml">x</a>', 'other files: as they were');
});

test('no contents into the file: its chapter headings; short or ordinary files stay whole', () => {
  const s = splitEpub(parseEpub(oneFile({ ids: false, toc: false })));
  assert.equal(s.chapters.length, 31);
  assert.equal(s.chapters[2].title, 'Chapter 3');
  // a file under 40 000 words (a long chapter, not a book) is left alone
  const short = parseEpub(book({ chapters: [`<h2>Chapter 1</h2>${prose(300)}<h2>Chapter 2</h2>${prose(300)}<h2>Chapter 3</h2>${prose(300)}`] }));
  assert.equal(splitEpub(short), short);
  // a "II" or two in the text is no chapter list
  const stray = parseEpub(book({ chapters: [`${prose(700)}<p>II</p>${prose(700)}<p>Chapter 4</p>${prose(100)}`], toc: [['Start', 'c0.xhtml']] }));
  assert.equal(splitEpub(stray), stray);
});

test('the library: cut only when nobody has a place in the book; the copy check still sees the file as it came', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-books-split-'));
  const keep = { ...process.env };
  process.env.BOOKS_DIR = path.join(dir, 'Books');
  process.env.BOOKS_LOOKUP = 'off';
  process.env.BOOKS_WARM = 'off';
  try {
    fs.mkdirSync(path.join(dir, 'Books'), { recursive: true });
    const old = Date.now() / 1000 - 60;
    for (const n of ['read', 'new']) { const f = path.join(dir, 'Books', `${n}.epub`); fs.writeFileSync(f, oneFile({ title: `The ${n} harbour` })); fs.utimesSync(f, old, old); }
    const accounts = await import('../src/accounts.js');
    accounts.initAccounts({ dataDir: dir, adminEmails: ['owner@example.test'], mediaDir: null });
    const books = await import('../src/books.js');
    await books.scan();
    const owner = { id: accounts.accountFor('owner@example.test').id, email: 'owner@example.test', isOwner: true };
    const db = accounts.database();
    const id = (p) => db.prepare('SELECT id FROM books WHERE path = ?').get(p).id;
    // someone's place from before: the book keeps its two files, and their place its text
    db.prepare('INSERT INTO book_progress (user_id, book_id, chapter, pos, percent, done, at, furthest, char_at) VALUES (?, ?, 0, 0.5, 40, 0, ?, 0, 99999)').run(owner.id, id('read.epub'), Date.now());
    const read = await books.details(owner, id('read.epub'));
    assert.equal(read.chapters.length, 2);
    const fresh = await books.details(owner, id('new.epub'));
    assert.equal(fresh.chapters.length, 31);
    assert.equal(fresh.parts, 31);
    assert.equal(fresh.chapters[3].path, 'c0.xhtml~3');
    const c = await books.chapter(owner, id('new.epub'), 3);
    assert.equal(c.base, 'c0.xhtml', 'pictures and links resolve from the real file');
    assert.match(c.html, /Chapter 4/);
    assert.doesNotMatch(c.html, /Chapter 5<\/h2>/);
    // a place in the cut book is a piece's number, and stays in range
    assert.equal(books.progress(owner, id('new.epub'), { chapter: 20, pos: 0.1, percent: 66 }).ok, true);
    assert.equal(books.library(owner).books.find((b) => b.id === id('new.epub')).progress.chapter, 20);
    // decided once: a place now doesn't undo the cut
    assert.equal(db.prepare('SELECT split FROM books WHERE id = ?').get(id('new.epub')).split, 1);
    assert.equal(db.prepare('SELECT split FROM books WHERE id = ?').get(id('read.epub')).split, 0);
    // search finds text in its piece
    const hit = (await books.search(owner, id('new.epub'), 'chapter twenty')).results[0];
    assert.equal(hit.chapter, 1);
    // the copy check weighs the file as it came: one 75 000-word page with only a "Start" contents is still poor
    const meta = await books.fileMeta(oneFile({ ids: false, toc: false, per: 75 }));
    assert.match(meta.quality.problems.join(), /words on one page/);
    assert.match(meta.quality.problems.join(), /contents list has 1 entry/);
  } finally { process.env = keep; }
});
