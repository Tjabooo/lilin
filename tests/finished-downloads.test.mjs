// What happens to a download once it's done (finished-downloads.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { finishedAction, StuckAtEnd, STUCK_AFTER, RECHECK_AGAIN, priorityGap, LostPriorities } from '../src/finished-downloads.js';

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

test('a download stuck at 100 % without finishing is checked once, after a while', () => {
  // The Return of the King's remux: one piece "downloading" forever, nothing left, stalledDL for eight days.
  const stuck = { hash: 'B'.repeat(40), name: 'The.Lord.of.the.Rings.The.Return.Of.The.King.2003.EXTENDED.2160p', state: 'stalledDL', progress: 1, amount_left: 0, size: 164955086800 };
  const watch = new StuckAtEnd();
  assert.deepEqual(watch.see([stuck], NOW), []);
  assert.deepEqual(watch.see([stuck], NOW + STUCK_AFTER - 1), []);
  assert.deepEqual(watch.see([stuck], NOW + STUCK_AFTER).map((t) => t.name), [stuck.name]);
  assert.deepEqual(watch.see([stuck], NOW + 2 * STUCK_AFTER), [], 'once');
  assert.deepEqual(watch.see([stuck], NOW + STUCK_AFTER + RECHECK_AGAIN - 1), [], 'not again for hours');
  assert.equal(watch.see([stuck], NOW + STUCK_AFTER + RECHECK_AGAIN).length, 1, 'still stuck much later: checked again');
});

test('downloads that are still going, waiting or done are never checked', () => {
  const watch = new StuckAtEnd();
  const list = [
    { hash: '1', state: 'downloading', progress: 0.98, amount_left: 4e6, size: 1e9 },
    { hash: '2', state: 'stalledUP', progress: 1, amount_left: 0, size: 1e9 },
    { hash: '3', state: 'stoppedDL', progress: 1, amount_left: 0, size: 1e9 },
    { hash: '4', state: 'metaDL', progress: 0, amount_left: 0, size: 0 },
    { hash: '5', state: 'checkingDL', progress: 1, amount_left: 0, size: 1e9 },
  ];
  for (const at of [NOW, NOW + STUCK_AFTER, NOW + 10 * STUCK_AFTER]) assert.deepEqual(watch.see(list, at), []);
  // One that moves on in between starts its wait again.
  const t = { hash: '6', state: 'stalledDL', progress: 1, amount_left: 0, size: 1e9 };
  watch.see([t], NOW);
  watch.see([{ ...t, state: 'uploading' }], NOW + 1000);
  assert.deepEqual(watch.see([t], NOW + STUCK_AFTER), []);
});

test('episodes switched on that qBittorrent dropped are set again (Hunter x Hunter, 2026-12-11)', () => {
  const GB = 1e9;
  const files = [
    { index: 0, priority: 7, progress: 1, size: 1.8 * GB },
    { index: 1, priority: 1, progress: 1, size: 1.6 * GB },
    { index: 2, priority: 1, progress: 0.002, size: 1.7 * GB },
    { index: 3, priority: 1, progress: 0, size: 2 * GB },
    { index: 4, priority: 0, progress: 0, size: 2 * GB },
  ];
  const t = done({ size: 3.4 * GB, total_size: 9.1 * GB });
  assert.deepEqual(priorityGap(t, files), [{ id: 2, priority: 1 }, { id: 3, priority: 1 }]);
  assert.deepEqual(priorityGap({ ...t, size: 7.1 * GB }, files), [], 'qBittorrent wants them: nothing to do');
  const lost = new LostPriorities();
  const first = lost.see(t, files);
  assert.equal(first.gap.length, 2, 'held back already');
  assert.deepEqual(first.fix, [], 'first sighting: maybe still taking the switch-on in');
  assert.equal(lost.see(t, files).fix.length, 2, 'second in a row: set again');
  assert.deepEqual(lost.see(t, files).fix, [], 'counts from zero after a fix');
  lost.see({ ...t, size: 7.1 * GB }, files);
  assert.deepEqual(lost.see(t, files).fix, [], 'a good round in between resets it');
});
