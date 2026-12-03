import test from 'node:test';
import assert from 'node:assert/strict';
import { isFragment } from '../src/subtitles.js';

const srt = (starts) => starts.map((s, i) => {
  const t = (x) => `${String(Math.floor(x / 3600)).padStart(2, '0')}:${String(Math.floor(x / 60) % 60).padStart(2, '0')}:${String(x % 60).padStart(2, '0')},000`;
  return `${i + 1}\n${t(s)} --> ${t(s + 2)}\nLine ${i + 1}\n`;
}).join('\n');

test('a few lines over a minute is a fragment', () => {
  assert.equal(isFragment(srt([556, 566, 570, 575, 578, 582, 584, 587])), true);
});
test('a full episode is not', () => {
  assert.equal(isFragment(srt(Array.from({ length: 300 }, (_, i) => 60 + i * 4))), false);
});
test('a short but spread-out file (a forced or sparse track) is not', () => {
  assert.equal(isFragment(srt(Array.from({ length: 20 }, (_, i) => 30 + i * 60))), false);
});
