// What happens to a download once it's done (finished-downloads.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { finishedAction } from '../src/finished-downloads.js';

const NOW = Date.UTC(2026, 11, 5);
const done = (extra = {}) => ({ hash: 'a'.repeat(40), name: 'Show.S02.2160p', progress: 1, state: 'stalledUP', tags: 'lilin-u1', completion_on: NOW / 1000 - 600, ...extra });

test('a finished download in the library is removed once someone has it', () => {
  assert.equal(finishedAction(done(), { inLibrary: true, claimed: true, now: NOW }), 'remove');
  assert.equal(finishedAction(done(), { inLibrary: true, claimed: false, now: NOW }), null, 'not in a library yet');
  assert.equal(finishedAction(done(), { inLibrary: true, claimed: true, onScratch: true, now: NOW }), null, 'still being moved');
  assert.equal(finishedAction(done({ tags: 'lilin-u1, seed' }), { inLibrary: true, claimed: true, now: NOW }), null, 'tagged to seed');
  assert.equal(finishedAction(done({ state: 'stalledDL', progress: 0.99 }), { inLibrary: true, claimed: true, now: NOW }), null, 'not finished');
  assert.equal(finishedAction(done(), { inLibrary: false, claimed: true, now: NOW }), 'pause', 'outside the media folder: only stopped');
  assert.equal(finishedAction(done({ state: 'stoppedUP' }), { inLibrary: false, now: NOW }), null, 'already stopped');
});

test('subtitles asked for with it hold it back for up to two hours', () => {
  assert.equal(finishedAction(done(), { inLibrary: true, claimed: true, waitingSubs: true, now: NOW }), 'pause');
  assert.equal(finishedAction(done({ completion_on: NOW / 1000 - 3 * 3600 }), { inLibrary: true, claimed: true, waitingSubs: true, now: NOW }), 'remove');
});

test('an upgrade still swapping old episodes keeps its download until it is done', () => {
  // Rings of Power S02: removed while episode 6's old copy was still waiting, so it was never swapped.
  assert.equal(finishedAction(done(), { inLibrary: true, claimed: true, upgrading: true, now: NOW }), 'pause');
  assert.equal(finishedAction(done({ state: 'stoppedUP', completion_on: NOW / 1000 - 9 * 3600 }), { inLibrary: true, claimed: true, upgrading: true, now: NOW }), null);
  assert.equal(finishedAction(done({ state: 'stoppedUP' }), { inLibrary: true, claimed: true, upgrading: false, now: NOW }), 'remove', 'then it goes');
});
