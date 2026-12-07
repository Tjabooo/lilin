// Customize home: how a saved layout arranges Discover's blocks (public/home-layout.js) and what the account keeps
// (src/accounts.js cleanHome).
import test from 'node:test';
import assert from 'node:assert/strict';
import { arrange, layoutOf } from '../public/home-layout.js';
import { cleanHome } from '../src/accounts.js';

const ids = ['continue', 'my-list', 'for-you', 'because', 'moods', 'trending-all', 'popular-lilin'];

test('arrange: nothing saved = Lilin order', () => {
  assert.deepEqual(arrange(ids, null), ids);
});

test('arrange: hidden blocks go, moved ones take their old places in your order', () => {
  assert.deepEqual(arrange(ids, { hidden: ['moods'] }), ids.filter((x) => x !== 'moods'));
  assert.deepEqual(arrange(ids, { order: ['for-you', 'continue'] }), ['for-you', 'my-list', 'continue', 'because', 'moods', 'trending-all', 'popular-lilin']);
  // a full saved order wins; a block Lilin added later keeps its own place
  const saved = ['popular-lilin', 'continue', 'my-list', 'for-you', 'because', 'moods'];
  assert.deepEqual(arrange(ids, { order: saved }), ['popular-lilin', 'continue', 'my-list', 'for-you', 'because', 'trending-all', 'moods']);
  // ids that aren't on this tab are ignored
  assert.deepEqual(arrange(ids, { order: ['gone', 'moods', 'continue'], hidden: ['gone'] }), ['moods', 'my-list', 'for-you', 'because', 'continue', 'trending-all', 'popular-lilin']);
});

test('layoutOf: null when back to default, else what changed', () => {
  assert.equal(layoutOf(ids, ids, []), null);
  assert.deepEqual(layoutOf(ids, ids, ['moods']), { order: [], hidden: ['moods'] });
  const moved = ['my-list', 'continue', ...ids.slice(2)];
  assert.deepEqual(layoutOf(ids, moved, []), { order: moved, hidden: [] });
});

test('cleanHome keeps known tabs and tidy ids only', () => {
  assert.equal(cleanHome(null), null);
  assert.equal(cleanHome({ all: { order: [], hidden: [] } }), null);
  assert.deepEqual(cleanHome({ all: { hidden: ['moods', 'moods', 'Bad Id!', 7] }, anime: { order: ['anime-isekai'] }, nope: { hidden: ['x'] } }),
    { all: { order: [], hidden: ['moods', '7'] }, anime: { order: ['anime-isekai'], hidden: [] } });
});
