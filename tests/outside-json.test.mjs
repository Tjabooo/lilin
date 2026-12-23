import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_DEPTH, tooDeep, parseOutsideJson } from '../src/json-body.js';

const nested = (n) => '['.repeat(n) + ']'.repeat(n);

test('JSON from outside is refused before parsing when it is nested too deep', () => {
  assert.equal(tooDeep(nested(MAX_DEPTH)), false);
  assert.equal(tooDeep(nested(MAX_DEPTH + 1)), true);
  assert.equal(tooDeep('{"a":'.repeat(MAX_DEPTH + 1)), true, 'unfinished text counts too');
  assert.throws(() => parseOutsideJson('['.repeat(2000)), SyntaxError);
  assert.throws(() => parseOutsideJson('{"a":'.repeat(200) + 'x'), /nested too deep/);
});

test('ordinary bodies read exactly as JSON.parse does, brackets in text included', () => {
  for (const v of [{}, [], null, 7, 'text', { a: [{ b: { c: [1, 2, { d: 'é' }] } }] }, { note: '['.repeat(500) }, { note: `"\\${'{'.repeat(500)}\\"` }, { '[[[': '\\' }]) {
    assert.deepEqual(parseOutsideJson(JSON.stringify(v)), v);
  }
  for (const bad of ['', '{', '{"a":}', '"', '"\\', '[1,]']) assert.throws(() => parseOutsideJson(bad), SyntaxError);
  // Many shallow objects next to each other aren't deep.
  assert.equal(parseOutsideJson(JSON.stringify(Array.from({ length: 5000 }, () => ({ a: [] })))).length, 5000);
});
