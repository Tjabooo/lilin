// What an average reader runs into in the Books tab (ebi 12-22): searches typed like people type, files as they come.
import test from 'node:test';
import assert from 'node:assert/strict';
import { askable, englishTitle, fitOf, lettersApart, mergeSame, rankHits, respell, thinResults, toCard, writtenBy } from '../src/book-catalogue.js';
import { knownBook, meant, plainly, seriesPlace, spelledOut, wordsOf } from '../src/book-titles.js';
import { decodeText, parseText, textChapterHtml } from '../src/book-files.js';
import { isLooseEpub, sniffFormat } from '../src/book-sources.js';
import { matchesFilter } from '../public/books.js';
import { readingAgain } from '../public/book-reader.js';

const hit = (key, title, author, n, more = {}) => ({ key: `/works/${key}`, title, author_name: [author], readinglog_count: n, cover_i: 1, ...more });

test('a search of only small words asks nothing, commands and lone brackets are left out', () => {
  assert.equal(askable('the'), '');
  assert.equal(askable('of the '), '');
  assert.equal(askable('?'), '');
  assert.equal(askable('(dune'), 'dune');
  assert.equal(askable('dune OR'), 'dune or');
  assert.equal(askable('It'), 'It');
  assert.equal(askable('Dune (Dune Chronicles, #1)'), 'Dune Dune Chronicles, #1');
  assert.equal(askable('ナルト'), 'ナルト');
});

test('a writer’s name finds their books before books about them, however it’s spelled', () => {
  const docs = [hit('OL1W', 'J.K. Rowling', 'Marc Shapiro', 40), ...[1, 2, 3].map((i) => hit(`OL1${i}W`, `Harry Potter ${i}`, 'J. K. Rowling', 9000 - i))];
  assert.equal(rankHits(docs, 'jk rowling')[0].key, '/works/OL11W');
  assert.equal(rankHits(docs, 'j.k. rowling').at(-1).key, '/works/OL1W');
  assert.ok(writtenBy({ author_name: ['Фёдор Достоевский'], author_alternative_name: ['Fyodor Dostoevsky'] }, 'dostoevsky'));
  assert.ok(!writtenBy({ author_name: ['Mary Kingsley'] }, 'king'), 'whole words only');
  // one book named like its search still comes first when it isn't a writer's name
  assert.equal(rankHits([hit('OL5W', 'Dune Messiah', 'Frank Herbert', 900), hit('OL6W', 'Dune', 'Frank Herbert', 800)], 'dune')[0].key, '/works/OL6W');
});

test('a misspelt name is put right, real words and short ones stay', () => {
  const words = new Set(['frankenstein', 'prejudice', 'holmes', 'karenina']);
  assert.equal(respell('frankenstien', words), 'frankenstein');
  assert.equal(respell('Pride and Predjudice', words), 'pride and prejudice');
  assert.equal(respell('anna karenia', words), 'anna karenina');
  assert.equal(respell('sherlock homes', words), null, 'homes is a word');
  assert.equal(respell('frankenstein', words), null);
  assert.equal(lettersApart('stien', 'stein'), 1, 'two letters swapped');
  assert.ok(lettersApart('abcdef', 'uvwxyz') > 2);
  assert.ok(thinResults([{ readers: 3 }]) && thinResults([]) && !thinResults([{ readers: 4000 }]));
});

test('the library filter: words in any order, across title, writer and series, accents aside', () => {
  const b = { title: 'Les Misérables', authors: ['Victor Hugo'], series: null };
  for (const q of ['', 'miserables', 'hugo mis', 'LES']) assert.ok(matchesFilter(b, q), q);
  assert.ok(!matchesFilter(b, 'hugo dune'));
  assert.ok(matchesFilter({ title: 'Harry Potter and the Philosopher’s Stone', authors: ['J. K. Rowling'] }, 'philosophers rowling'));
  assert.ok(matchesFilter({ title: 'Ender\'s Game', authors: [] }, 'ender’s'));
});

test('a finished book read again opens where that is; just finished, it opens at the start', () => {
  assert.ok(readingAgain({ done: 1, percent: 19 }));
  assert.ok(!readingAgain({ done: 1, percent: 100 }));
  assert.ok(!readingAgain({ done: 1, percent: 0 }));
  assert.ok(!readingAgain({ done: 0, percent: 19 }));
  assert.ok(!readingAgain(null));
});

test('text files: Notepad’s curly quotes, UTF-16 and Swedish chapters', () => {
  assert.equal(decodeText(Buffer.from([...Buffer.from('caf'), 0xe9, 0x20, 0x93, 0x61, 0x94, 0x20, 0xe5, 0xe4, 0xf6])), 'café “a” åäö');
  const wide = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Chapter 1\n\nHej å', 'utf16le')]);
  assert.equal(sniffFormat(wide), 'txt');
  assert.equal(decodeText(wide), 'Chapter 1\n\nHej å');
  const body = 'Det var en afton i början av maj. '.repeat(40);
  const t = parseText(Buffer.from(`Röda rummet\n\n${body}\n\nKapitel 1\n\n${body}\n\nKAPITEL TVÅ\n\n${body}\n\nTredje kapitlet\n\n${body}`));
  assert.deepEqual(t.chapters.map((c) => c.title), [null, 'Kapitel 1', 'KAPITEL TVÅ', 'Tredje kapitlet']);
  assert.match(textChapterHtml(t.chapters[1].text), /^<h2>Kapitel 1<\/h2>/);
});

test('an EPUB zipped by hand (mimetype not first) is still an EPUB', () => {
  const zip = (...names) => Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.alloc(26), ...names.map((n) => Buffer.from(n))]);
  assert.ok(isLooseEpub(zip('OEBPS/1.xhtml', 'META-INF/container.xml')));
  assert.ok(!isLooseEpub(zip('word/document.xml')));
});

test('what a misspelt search means, also when the slip is a real word', () => {
  const same = (q, want) => assert.equal(meant(q)?.toLowerCase().replace(/[^a-z0-9 ]/g, ''), want, q);
  same('sherlock homes', 'sherlock holmes');
  same('war and piece', 'war and peace');
  same('jane air', 'jane eyre');
  same('the great gatsbee', 'the great gatsby');
  same('steven king', 'stephen king');
  same('steven king it', 'stephen king it');
  same('to kill a mocking bird', 'to kill a mockingbird');
  same('where the crowdads sing', 'where the crawdads sing');
  same('lotr', 'the lord of the rings');
  same('fitfy shades of grey', 'fifty shades of grey');
  same('hp goblet of fire', 'harry potter and the goblet of fire');
  same('sherlock hol', 'sherlock holmes');
  same('harry potter book 3', 'harry potter and the prisoner of azkaban');
  // known as they are, or somebody else altogether
  for (const q of ['pride and prejudice', 'stephen king', 'frank herbert dune', 'hp lovecraft', 'H. P. Lovecraft', 'karin boye', 'jan guillou', 'vilhelm moberg', 'bread baking', 'history of sweden', '']) assert.equal(meant(q), null, q);
});

test('initials, numbers and the words around a title', () => {
  assert.deepEqual(wordsOf('J. K. Rowling'), wordsOf('jk rowling'));
  assert.deepEqual(wordsOf('The 5 a.m. Club'), wordsOf('the 5 am club'));
  assert.deepEqual(wordsOf('Slaughterhouse Five'), wordsOf('slaughterhouse 5'));
  assert.equal(plainly('harry potter pdf'), 'harry potter');
  assert.equal(plainly('books by stephen king'), 'stephen king');
  assert.equal(plainly('the hobbit'), null);
  assert.deepEqual(seriesPlace('Dune: Part Two'), { base: 'dune', n: 2, said: true });
  assert.equal(seriesPlace('1984'), null);
  assert.equal(spelledOut('acotar 2'), 'a court of thorns and roses 2');
  assert.equal(askable('978-0-7475-3269-9'), '9780747532699');
  assert.ok(knownBook('dune'));
});

test('junk stays below the book meant', () => {
  const first = (docs, q) => rankHits(docs, q)[0].key;
  // a writer called Alchemist isn't who "the alchemist" means
  const alch = [1, 2, 3].map((i) => hit(`OL2${i}W`, `Cocktails ${i}`, 'The Alchemist', 10));
  assert.equal(first([...alch, hit('OL20W', 'The Alchemist', 'Paulo Coelho', 10676)], 'the alchemist'), '/works/OL20W');
  // a study guide, however many read it; a famous book that lacks a word typed
  assert.equal(first([hit('OL31W', 'Study Guide: Macbeth', 'SuperSummary', 1641), hit('OL30W', 'Macbeth', 'William Shakespeare', 900)], 'macbeth'), '/works/OL30W');
  assert.equal(first([hit('OL41W', 'The 48 Laws of Power', 'Robert Greene', 54298), hit('OL40W', 'Master of the Game', 'Sidney Sheldon', 357)], 'master of the game'), '/works/OL40W');
  // the same book listed twice is one, the best-read; another writer's of that name stays
  const merged = mergeSame([hit('OL51W', 'The Great Gatsby', 'F. Scott Fitzgerald', 1), hit('OL50W', 'The Great Gatsby', 'F. Scott Fitzgerald', 3642), hit('OL52W', 'Great Gatsby', 'Katz', 30)]);
  assert.deepEqual(merged.map((d) => d.key), ['/works/OL50W', '/works/OL52W']);
  assert.deepEqual(merged[0].also, ['OL51W']);
  // one writer's two books, one with an edition under the other's name (a mistake in the catalogue)
  const ed = (d, title) => ({ ...d, editions: { docs: [{ title, language: ['eng'] }] } });
  const collins = [ed(hit('OL61W', 'The Moonstone', 'Wilkie Collins', 900), 'The Woman in White'), hit('OL60W', 'The Woman in White', 'Wilkie Collins', 468)];
  assert.equal(mergeSame(collins).length, 2);
  assert.equal(mergeSame([...collins].reverse()).length, 2);
  assert.equal(fitOf([hit('OL1W', 'Sherlock Holmes', 'Doyle', 1088), hit('OL2W', 'Sherlock Homes', 'Merrill', 13)], 'sherlock homes'), 13);
});

test('an English shelf shows English titles', () => {
  const card = (title, edition, key = 'OL9W') => toCard({ key: `/works/${key}`, title, editions: { docs: [{ title: edition, language: ['eng'] }] } }).title;
  assert.equal(card('The Martian', 'Marsjanin'), 'The Martian');
  assert.equal(card('ノルウェイの森 (Noruwei no Mori)', 'Norwegian Wood'), 'Norwegian Wood');
  assert.equal(card('Don\'t Let the Pigeon Drive the Bus!', 'No dejes que la paloma conduzca el autobus'), 'Don\'t Let the Pigeon Drive the Bus!');
  assert.equal(card('Le Comte de Monte-Cristo', '基度山伯爵', 'OL36287W'), 'The Count of Monte Cristo');
  assert.equal(toCard({ key: '/works/OL36287W', title: 'Le Comte de Monte-Cristo', editions: { docs: [{ title: 'Greven av Monte Cristo', language: ['swe'] }] } }).title, 'Greven av Monte Cristo', 'reading in Swedish');
  assert.ok(!englishTitle('Die Verwandlung') && englishTitle('Die Trying'));
});
