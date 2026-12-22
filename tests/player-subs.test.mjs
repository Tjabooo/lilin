// Where subtitles go over the picture: player-subs.js, shared by the player and the one for saved videos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { placeSubs, cueAtTop } from '../public/player-subs.js';

const look = { size: 1, background: 'shadow', position: 'low' };
const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

test('sideways: the lines cover the picture, not the bars, and rise over the controls only while they show', () => {
  const box = rect(0, 0, 852, 393), at = { box, video: box, videoWidth: 1920, videoHeight: 800, look, floor: 300 };
  const quiet = placeSubs(at), shown = placeSubs({ ...at, limit: 300, ceiling: 60 });
  assert.equal(quiet.height, 355); assert.equal(quiet.top, 19); assert.equal(quiet.outside, false);
  assert.equal(quiet.lift, 0); assert.equal(quiet.drop, 0);
  assert.equal(Math.round(shown.lift), Math.round(19 + 355 * .95 - 300)); assert.ok(shown.drop > 0);
  assert.equal(placeSubs({ ...at, look: { ...look, size: 1.25 } }).fontSize, quiet.fontSize * 1.25);
  assert.ok(placeSubs({ ...at, look: { ...look, position: 'high' } }).raise > 50);
});

test('upright: they go in the empty space under the picture, where the height choice does nothing', () => {
  const box = rect(0, 47, 393, 771), p = placeSubs({ box, video: box, videoWidth: 1920, videoHeight: 1080, look: { ...look, position: 'high' }, floor: 700 });
  assert.equal(p.outside, true); assert.equal(p.raise, 0); assert.equal(p.width, 393);
});

test('only signs go to the top', () => { assert.equal(cueAtTop({ id: 'sign' }), true); assert.equal(cueAtTop({ id: '4', line: 0 }), false); });
