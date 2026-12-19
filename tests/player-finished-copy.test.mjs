import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// A Play now video whose download finished and moved to the library opens the library copy (pulse 12-13: an iPhone
// reloaded mid-film and got "That download no longer exists").
const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const src = app.match(/function finishedCopyOf\(f\) \{[\s\S]*?\n\}\n/)[0];
const make = (state) => new Function('state', `${src}; return finishedCopyOf;`)(state);

test('openPlayer swaps a finished Play now video for its library copy (not in rooms)', () => {
  assert.match(app, /const finished = opts\.watchRoom \? null : finishedCopyOf\(f\);\n\s*if \(finished\) f = libraryFile\(finished\);/);
});

test('finishedCopyOf finds the library file or version by media key', () => {
  const film = { id: 'a', mediaKey: 'k1' };
  const v2 = { id: 'c', mediaKey: 'k3' };
  const find = make({ libraryItems: [film, { id: 'b', mediaKey: 'k2', converting: true }, { id: 'd', mediaKey: 'k4', versions: [{ id: 'e', mediaKey: 'k4' }, v2] }] });
  assert.equal(find({ kind: 'part', mediaKey: 'k1' }), film);
  assert.equal(find({ kind: 'part', mediaKey: 'k3' }), v2);
  assert.equal(find({ kind: 'part', mediaKey: 'k2' }), null);   // still being converted
  assert.equal(find({ kind: 'part', mediaKey: 'nope' }), null);
  assert.equal(find({ kind: 'part' }), null);
  assert.equal(find({ kind: 'lib', mediaKey: 'k1' }), null);
});
