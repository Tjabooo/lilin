// What an average reader runs into in the Books tab (ebi 12-22): searches typed like people type, files as they come.
import test from 'node:test';
import assert from 'node:assert/strict';
import { askable, lettersApart, rankHits, respell, thinResults, writtenBy } from '../src/book-catalogue.js';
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
