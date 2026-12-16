// Cards that name several works or a collection get the matching edition (ebi 12-16: every White Nights card got
// Garnett's White Nights and Other Stories, the Penguin "White Nights / Bobok" one too).
import test from 'node:test';
import assert from 'node:assert/strict';
import { titlePieces, piecesOf, textHolds, rankCopies } from '../src/book-catalogue.js';
import { checkMeta } from '../src/book-check.js';

const copy = (id, title, authors = ['Fyodor Dostoyevsky']) => ({ id, title, authors, format: 'epub', download_url: `x/${id}` });
const pool = [copy('wn', 'White Nights'), copy('coll', 'White Nights and Other Stories'), copy('both', 'White Nights / Bobok')];
const writer = ['Fyodor Dostoyevsky', 'Fiódor Dostoievski'];

test('pieces: slashes and semicolons split, a bare slash does not', () => {
  assert.deepEqual(titlePieces('White Nights / Bobock'), ['white nights', 'bobock']);
  assert.deepEqual(titlePieces('White nights ; A gentle creature ; The dream of a ridiculous man'), ['white nights', 'gentle creature', 'dream of a ridiculous man']);
  assert.deepEqual(titlePieces('Either/Or'), []);
  assert.deepEqual(piecesOf({ title: 'White Nights', pieces: ['white nights', 'bobock'] }), ['white nights', 'bobock']);
});

test('text holds a piece, one letter off for one-word titles', () => {
  assert.ok(textHolds('… and then BOBOK. I went out …', 'bobock'));
  assert.ok(!textHolds('white nights and nothing else', 'bobock'));
  assert.ok(textHolds('The White Nights, first night', 'white nights'));
});

test('a plain card never gets the "and Other Stories" collection; the collection card does', () => {
  const plain = rankCopies(pool, { title: 'White nights', authors: writer }).map((x) => x.r.id);
  assert.ok(!plain.includes('coll'));
  assert.equal(plain[0], 'wn');
  const coll = rankCopies(pool, { title: 'White nights and other stories.', authors: writer }).map((x) => x.r.id);
  assert.equal(coll[0], 'coll');
});

test('a two-work card prefers a copy naming both, and the file must hold both', async () => {
  const book = { title: 'White Nights', pieces: ['white nights', 'bobock'], authors: writer };
  const ranked = rankCopies(pool, book).map((x) => x.r.id);
  assert.equal(ranked[0], 'both');
  assert.ok(!ranked.includes('coll'));
  const long = (extra) => `White Nights. ${'It was a wonderful night, such a night as is only possible when we are young. '.repeat(400)} ${extra}`;
  const meta = (text) => ({ kind: 'epub', title: 'White Nights', authors: ['Fyodor Dostoyevsky'], isbns: [], text, parts: [text] });
  const without = await checkMeta(meta(long('The end.')), book, 'eng', { lookup: async () => [] });
  assert.equal(without.ok, false);
  assert.match(without.why, /bobock/);
  const withIt = await checkMeta(meta(long('BOBOK. From somebody’s diary.')), book, 'eng', { lookup: async () => [] });
  assert.equal(withIt.ok, true);
});
