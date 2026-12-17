// Is the downloaded file the book? (src/book-check.js) Cases from real copies Discover met (ebi, 2026-12-16).
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkMeta, checkPdf, textLanguage, wordCount, otherTitle } from '../src/book-check.js';
import { rankCopies, isbnVerdicts } from '../src/book-catalogue.js';
import { isbnsIn } from '../src/book-files.js';

const orwell = { id: 'OL1168083W', title: 'Nineteen Eighty-Four', workTitle: '1984', authors: ['George Orwell'], pages: 314 };
const english = (n) => Array.from({ length: n }, (_, i) => (i % 10 ? 'the man was in the room and he had' : 'it')).join(' ');
const works = (map) => async (isbns) => isbns.flatMap((i) => map[i] || []);

test('ISBNs: real ones only, however they are written', () => {
  assert.deepEqual(isbnsIn(['URN:ISBN:978-0-14-118776-1', 'urn:uuid:00198400-1949-2013-0000-000019840000', '014118776x', '9780141187762']), ['9780141187761', '014118776X']);
});

test('the essays about 1984 are refused twice over: their own names and their ISBN', async () => {
  const lookup = works({ 9781400826643: [{ id: 'OL19276404W', title: 'On nineteen eighty-four', authors: ['Abbott Gleason', 'Jack L. Goldsmith', 'Martha Nussbaum'] }] });
  const v = await checkMeta({ title: 'On "Nineteen Eighty-Four"', authors: ['Nussbaum, Martha C., Gleason, Abbott, Goldsmith, Jack'], isbns: ['9781400826643'], text: english(12000) }, orwell, 'eng', { lookup });
  assert.equal(v.ok, false);
  assert.match(v.why, /ISBN is "On nineteen eighty-four"/);
});

test('the Penguin 1984: its ISBN is the book even where the title is written "1984"', async () => {
  const lookup = works({ 9780141187761: [{ id: 'OL1168083W', title: '1984', authors: ['George Orwell'] }] });
  const v = await checkMeta({ title: '1984 (Penguin)', authors: [], isbns: ['9780141187761'], text: english(12000) }, orwell, 'eng', { lookup });
  assert.deepEqual(v, { ok: true, why: 'ISBN matches' });
});

test('the right name on a study guide\'s ISBN is refused; a box set holding the book is not', async () => {
  const guide = works({ 9781411469501: [{ id: 'OL1W', title: '1984 (SparkNotes Literature Guide)', authors: ['SparkNotes'] }] });
  assert.equal((await checkMeta({ title: 'Nineteen Eighty-Four', authors: ['George Orwell'], isbns: ['9781411469501'], text: english(12000) }, orwell, 'eng', { lookup: guide })).ok, false);
  const box = works({ 9780451524935: [{ id: 'OL2W', title: 'Animal Farm and 1984', authors: ['George Orwell'] }] });
  assert.equal((await checkMeta({ title: 'Nineteen Eighty-Four', authors: ['George Orwell'], isbns: ['9780451524935'], text: english(12000) }, orwell, 'eng', { lookup: box })).ok, true);
});

test('a sample is too short for the book; picture books are left alone', async () => {
  const none = works({});
  const sample = await checkMeta({ title: 'Nineteen Eighty-Four', authors: ['George Orwell'], text: english(600) }, orwell, 'eng', { lookup: none });
  assert.equal(sample.ok, false);
  assert.match(sample.why, /words for a 314-page book/);
  const comic = await checkMeta({ title: 'Nineteen Eighty-Four', authors: ['George Orwell'], images: 200, text: english(600) }, orwell, 'eng', { lookup: none });
  assert.equal(comic.ok, true);
});

test('a copy in another language is refused (Sapiens came back Portuguese, labelled English)', async () => {
  const pt = Array.from({ length: 800 }, () => 'de que não uma para os com por mais como').join(' ');
  assert.equal(textLanguage(pt).lang, 'por');
  const v = await checkMeta({ title: 'Sapiens - História Breve da Humanidade', authors: ['Yuval Noah Harari'], text: pt }, { id: 'OL17075811W', title: 'Sapiens', authors: ['Yuval Noah Harari'], pages: 40 }, 'eng', { lookup: works({}) });
  assert.equal(v.ok, false);
  assert.match(v.why, /another language \(por\)/);
  assert.equal((await checkMeta({ title: 'Sapiens', authors: ['Yuval Noah Harari'], text: pt }, { id: 'x', title: 'Sapiens', authors: ['Yuval Noah Harari'] }, 'any', { lookup: works({}) })).ok, true, 'any language: fine');
});

test('PDFs: the first pages must name the book and writer; guides, scans and samples are out', async () => {
  const stranger = { id: 'OL1230613W', title: 'The Stranger', authors: ['Albert Camus'], pages: 143 };
  const head = 'Albert Camus THE STRANGER THE Stranger By ALBERT CAMUS Translated from the French by Stuart Gilbert VINTAGE BOOKS';
  assert.equal((await checkPdf({ pages: 77, read: 77, title: '', author: '', head, text: head + english(4000) }, stranger)).ok, true);
  const guide = await checkPdf({ pages: 60, read: 60, title: '', author: '', head: 'SparkNotes The Stranger Albert Camus Study Guide', text: english(4000) }, stranger);
  assert.match(guide.why, /guide or summary/);
  const scan = await checkPdf({ pages: 140, read: 140, title: 'The Stranger', author: 'Albert Camus', head: '', text: '' }, stranger);
  assert.deepEqual([scan.ok, scan.soft], [false, true]);
  const other = await checkPdf({ pages: 200, read: 200, title: '', author: '', head: 'The Plague Albert Camus', text: english(8000) }, stranger);
  assert.match(other.why, /don't name the book/);
  const short = await checkPdf({ pages: 12, read: 12, title: '', author: '', head, text: english(300) }, stranger);
  assert.match(short.why, /a sample/);
});

test('listing ISBNs: the book\'s own outranks name guesses (Wells as "Reginald Bliss"), another book\'s is out', async () => {
  const wells = { id: 'OL52266W', title: 'The Invisible Man', authors: ['H. G. Wells'] };
  const r = (id, title, authors, format, isbns, extra = {}) => ({ id, title, authors, format, isbns, download_url: `http://x/${id}`, ...extra });
  const list = [
    r('kids', 'The Invisible Man', ['H.G. Wells'], 'pdf', [], { series: 'Saddleback Illustrated Classics' }),
    r('penguin', 'The Invisible Man', ['Bliss, Reginald(Author); Herbert George Wells'], 'epub', ['9780141973814']),
    r('wrongisbn', 'The Invisible Man', ['H. G. Wells'], 'epub', ['9781562549107']),
  ];
  const lookup = works({ 9780141973814: [{ id: 'OL52266W', title: 'The Invisible Man', authors: ['H. G. Wells'] }], 9781562549107: [{ id: 'OL9W', title: 'Invisible Man', authors: ['Ralph Ellison'] }] });
  const says = await isbnVerdicts(list, wells, { lookup });
  assert.deepEqual([...says.entries()].sort(), [['penguin', 'same'], ['wrongisbn', 'other']]);
  assert.deepEqual(rankCopies(list, wells, says).map((x) => x.r.id), ['penguin', 'kids']);
  assert.ok(rankCopies(list, wells, says)[1].k >= 10000, 'an illustrated-classics adaptation only as a last resort');
});

test('EPUB beats PDF even with an edition note in the title; bundles come last', () => {
  const book = { title: 'The Stranger', authors: ['Albert Camus'] };
  const r = (id, title, format) => ({ id, title, authors: ['Albert Camus'], format, download_url: `http://x/${id}` });
  assert.deepEqual(rankCopies([r('pdf', 'The Stranger', 'pdf'), r('epub', 'The Stranger Vintage International (1989)', 'epub'), r('box', 'The Stranger and The Plague', 'epub')], book).map((x) => x.r.id), ['epub', 'pdf', 'box']);
  assert.equal(wordCount('It was a bright cold day in April'), 8);
});

test('the same book twice in one file is a last resort ("El Principito / The Little Prince" was the English twice)', async () => {
  const { repeatedShare } = await import('../src/book-check.js');
  const ch = (n) => `Chapter ${n} ` + Array.from({ length: 120 }, (_, i) => 'abcdefghijklmnopqrstuvwxyz'[(n * 7 + i * 3) % 26] + 'abcdefghijklmnopqrstuvwxyz'[(n * 11 + i) % 26] + 'lo').join(' ') + ' ' + english(80);
  const once = [1, 2, 3, 4].map(ch);
  assert.equal(repeatedShare(once), 0);
  assert.ok(repeatedShare([...once, ...once]) > 0.45);
  const v = await checkMeta({ title: 'The Little Prince', authors: ['Antoine de Saint-Exupéry'], parts: [...once, ...once], text: [...once, ...once].join(' ') },
    { id: 'OL10263W', title: 'The Little Prince', authors: ['Antoine de Saint-Exupéry'] }, 'eng', { lookup: works({}) });
  assert.deepEqual([v.ok, v.soft], [false, true]);
});

test('a bilingual edition is a last resort; English all through is fine', async () => {
  const { languageParts } = await import('../src/book-check.js');
  const es = Array.from({ length: 400 }, () => 'el la de que y en los se del las').join(' ');
  const en = english(400);
  const book = { id: 'x', title: 'The Little Prince', authors: ['Antoine de Saint-Exupéry'] };
  assert.ok(languageParts(en + ' ' + en).every((p) => p.lang === 'eng'));
  const half = await checkMeta({ title: 'The Little Prince', authors: ['Antoine de Saint-Exupéry'], text: `${es} ${es} ${en} ${en}` }, book, 'eng', { lookup: works({}) });
  assert.deepEqual([half.ok, half.soft], [false, true]);
  assert.match(half.why, /bilingual/);
});

test('a subtitle naming the book again is a book around it ("Dune: Tales of Dune")', () => {
  const book = { title: 'Dune', authors: ['Frank Herbert'] };
  const r = (id, title, format = 'epub') => ({ id, title, authors: ['Frank Herbert'], format, download_url: `http://x/${id}` });
  assert.deepEqual(rankCopies([r('tales', 'Dune: Tales of Dune Expanded Edition'), r('novel', 'Dune', 'pdf')], book).map((x) => x.r.id), ['novel', 'tales']);
  const hp = { title: "Harry Potter and the Philosopher's Stone", authors: ['J. K. Rowling'] };
  assert.equal(rankCopies([{ ...r('hp', "Harry Potter and the Philosopher's Stone: Harry Potter, Book 1"), authors: ['J.K. Rowling'] }], hp)[0].k < 10, true, 'a series note is fine');
});

test('a thesaurus edition with the right ISBN is only a last resort', async () => {
  const book = { id: 'OL51831W', title: 'The Republic', authors: ['Plato'] };
  const meta = { title: "The Republic (Webster's Korean Thesaurus Edition)", authors: ['ICON Reference', 'Plato'], isbns: ['9780497259262'] };
  const r = await checkMeta(meta, book, 'eng', { lookup: async () => [{ id: 'OL51831W', title: 'The Republic', authors: ['Plato'] }] });
  assert.equal(r.ok, false);
  assert.equal(r.soft, true);
});

test('a copy that calls itself by another edition\'s title is that edition', () => {
  const us = 'Harry Potter and the Sorcerer\'s Stone. Chapter one. ' + 'He looked at the Sorcerer\'s Stone again. '.repeat(4);
  assert.equal(otherTitle(us, 'Harry Potter and the Philosopher\'s Stone'), 'harry potter and the sorcerer s stone');
  assert.equal(otherTitle(`${us} the Philosopher's Stone`, 'Harry Potter and the Philosopher\'s Stone'), null);
  // other books of the series named in an "Also by" list are not this one's other title
  assert.equal(otherTitle('Also by: Harry Potter and the Chamber of Secrets. '.repeat(3), 'Harry Potter and the Goblet of Fire'), null);
  assert.equal(otherTitle('anything', 'Short Title'), null);
  // no title page at all: the story still calls it the Sorcerer's Stone
  const story = 'Harry looked at Ron. '.repeat(20) + 'They had to stop Snape from getting the Sorcerer’s Stone. '.repeat(3);
  assert.equal(otherTitle(story, 'Harry Potter and the Philosopher\'s Stone'), 'harry potter and the sorcerer s stone');
  assert.equal(otherTitle('She was such a wallflower, he said. '.repeat(2) + 'the wallflower stood. '.repeat(4), 'The Perks of Being a Wallflower'), null);
});
