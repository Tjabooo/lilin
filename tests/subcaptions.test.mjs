import test from 'node:test';
import assert from 'node:assert/strict';
import { unrollCaptions, unshout, isRollUp, parseCues, allCaps, fillForeignParts } from '../src/subcaptions.js';

const stamp = (t) => {
  const ms = Math.round(t * 1000);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `00:${p(Math.floor(ms / 60000))}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
const srt = (cues) => cues.map(([a, b, lines], i) => `${i + 1}\n${stamp(a)} --> ${stamp(b)}\n${lines.join('\n')}`).join('\n\n') + '\n';

// A roll-up caption track: each cue keeps the last two lines and adds one.
const said = Array.from({ length: 30 }, (_, i) => (i % 5 === 0 ? `>> Mom: LINE NUMBER ${i} IS HERE` : `AND THEN LINE ${i} CARRIES ON`));
const rolled = srt(said.map((_, i) => [i * 1.5, i * 1.5 + 1.5, said.slice(Math.max(0, i - 2), i + 1)]));

test('roll-up captions: every line shown once, two to a cue, in order, without overlaps', () => {
  assert.ok(isRollUp(parseCues(rolled)));
  const out = parseCues(unrollCaptions(rolled));
  const lines = out.flatMap((c) => c.lines.map((l) => l.replace(/^- /, '')));
  assert.deepEqual(lines, said.map((l) => l.replace(/^>> /, '')));
  assert.ok(out.every((c) => c.lines.length <= 2 && c.end > c.start));
  for (let i = 1; i < out.length; i++) assert.ok(out[i].start >= out[i - 1].end, `cue ${i} overlaps`);
});

test('a second speaker in one cue gets dialogue dashes', () => {
  const out = parseCues(unrollCaptions(rolled));
  const two = out.find((c) => c.lines[1]?.includes('Mom:'));
  assert.ok(two.lines.every((l) => l.startsWith('- ')));
});

test('ordinary subtitles are left exactly as they are', () => {
  const normal = srt(Array.from({ length: 40 }, (_, i) => [i * 3, i * 3 + 2, [`Normal line ${i}.`, `Second half ${i}.`]]));
  assert.equal(unrollCaptions(normal), normal);
  assert.equal(unshout(normal).text, normal);
  // One repeated line now and then (a sign, an echo) isn't roll-up.
  const echo = srt(Array.from({ length: 40 }, (_, i) => [i * 3, i * 3 + 2, i % 10 ? [`Line ${i}.`, `More ${i}.`] : [`More ${i - 1}.`, `Again ${i}.`]]));
  assert.equal(unrollCaptions(echo), echo);
});

test('ALL CAPS captions are lowered, speaker labels kept as names', () => {
  const shout = srt(Array.from({ length: 40 }, (_, i) => [i * 3, i * 3 + 2, [`>> GUMBALL: I THINK THIS IS LINE ${i}.`, '[ UPBEAT MUSIC PLAYS ]']]));
  assert.ok(allCaps(shout));
  const { text, names } = unshout(shout);
  assert.deepEqual(names, ['Gumball']);
  assert.match(text, />> Gumball: I think this is line 0\./);
  assert.match(text, /\[ upbeat music plays \]/);
});

test('forced lines fill the gaps the full subtitles leave (foreign speech), and nothing else', () => {
  const main = srt([[1, 3, ['Hello there.']], [10, 11, ['NURIA, IN SPANISH:']], [20, 22, ['Back in English.']], [30, 32, ['[IN SPANISH]']]]);
  const forced = srt([[1.2, 2.8, ['A sign that the main track already covers']], [11, 13, ['Family!']], [13, 15, ['Come on, let\'s eat!']], [31, 33, ['Morning, my love.']]]);
  const out = parseCues(fillForeignParts(main, forced)).map((c) => c.lines.join(' '));
  assert.deepEqual(out, ['Hello there.', 'Family!', 'Come on, let\'s eat!', 'Back in English.', 'Morning, my love.']);
  // Already covered: unchanged.
  assert.equal(fillForeignParts(main, srt([[1.5, 2.5, ['Hi.']]])), main);
});
