// The next saved episode, without the server (kept-next.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextKept, titleParts, episodeLines } from '../public/kept-next.js';
import { travelTitle } from '../public/travel.js';

const video = (title, more) => [title + (more?.quality || ''), { title, done: true, size: 1, ...more }];
const next = (list, key) => { const n = nextKept(list, key); return n && [n.key, n.sure]; };

test('titles as Download to phone writes them', () => {
  assert.deepEqual(titleParts(travelTitle({ title: 'The Bear', season: 2, episode: 10 })), { name: 'The Bear', season: 2, episode: 10, ep: 'S02 · E10' });
  assert.equal(titleParts('Superbad (2007)').season, undefined);
});
test('an episode as two lines, a film as one', () => {
  assert.deepEqual(episodeLines('The Queens Gambit S01 E04', 'Middle Game'), { show: 'The Queens Gambit', number: 'S01 E04', name: 'Middle Game' });
  assert.equal(episodeLines('Harry Potter S01 E03', 'Episode 3').name, '');
  assert.equal(episodeLines('Candy (2006)', ''), null);
});
test('the very next one, of the same show and size', () => {
  const list = [video('A S01 E01'), video('A S01 E10'), video('B S01 E02'), video('A S01 E02', { quality: 'small', size: 9 }), video('A S01 E02'), video('Film (2006)')];
  assert.deepEqual(next(list, 'A S01 E01'), ['A S01 E02', true]);
  assert.equal(next(list, 'Film (2006)'), null); assert.equal(next(list, 'gone'), null);
});
test('a gap or an unfinished save is never jumped over; a new season waits for a tap', () => {
  assert.equal(next([video('A S01 E01'), video('A S01 E03'), video('A S02 E01')], 'A S01 E01'), null);
  assert.equal(next([video('A S01 E01'), video('A S01 E02', { done: false })], 'A S01 E01'), null);
  assert.deepEqual(next([video('A S01 E08'), video('A S02 E01')], 'A S01 E08'), ['A S02 E01', false]);
  assert.equal(next([video('A S00 E01'), video('A S01 E01')], 'A S00 E01'), null);
});
