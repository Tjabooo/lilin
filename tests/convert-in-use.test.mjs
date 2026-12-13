import test from 'node:test';
import assert from 'node:assert/strict';
import { noteServed, originalInUse } from '../src/convert.js';

// wimbygrimby 12-13: an original read by a player is not deleted under it (Linux allows that, the next read fails).
test('an original served to a player counts as in use for a few minutes', () => {
  const file = '/media/Movies/Some Film 2024.mkv';
  assert.equal(originalInUse(file), false);
  noteServed(file);
  assert.equal(originalInUse(file), true);
  assert.equal(originalInUse(file, Date.now() + 6 * 60_000), false);
});
