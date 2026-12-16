import test from 'node:test';
import assert from 'node:assert/strict';
import { fillFromFull, parseCues } from '../src/subcaptions.js';

const t = (s) => { const ms = Math.round(s * 1000); const p = (n, w = 2) => String(n).padStart(w, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
const srt = (cues) => cues.map(([a, b, text], i) => `${i + 1}\n${t(a)} --> ${t(b)}\n${text}`).join('\n\n') + '\n';
const lines = [
  'At 12:30 p.m. today, a special state of emergency has been declared',
  'for the Toukai region and the surrounding mid-Kanto area.',
  'All residents, proceed to your designated evacuation shelter immediately.',
  'I repeat, at 12:30 p.m. today,',
  'Why did I have to lose track of him now?',
  'The Angel is approaching the city center.',
  'Our weapons have no effect on the target.',
  'Shinji, get in the robot.',
  'Tune in next time for lots more fan service!',
];
// The complete subtitle runs 0.17 s early, like Evangelion E01's Netflix upload against the release's own track.
const full = srt(lines.map((text, i) => [100 + i * 60, 103 + i * 60, text]));
const at = (i) => [100.17 + i * 60, 103.17 + i * 60, lines[i]];

test('a growing own track is filled where the download has not arrived yet (Evangelion E01)', () => {
  const own = srt([at(0), at(1), at(2), at(3), at(8)]); // the start and the last piece, nothing in between
  const out = parseCues(fillFromFull(own, full));
  assert.equal(out.length, lines.length);
  const filled = out.find((c) => c.lines.join(' ').includes('Shinji'));
  assert.ok(Math.abs(filled.start - (100.17 + 7 * 60)) < 0.01, 'moved onto the own track timing');
  assert.deepEqual(out.map((c) => c.start), [...out.map((c) => c.start)].sort((a, b) => a - b));
});

test('lines the own track already has are not doubled', () => {
  const own = srt(lines.map((_, i) => at(i)));
  assert.equal(fillFromFull(own, full), own);
});

test('another translation or cut that does not line up adds nothing', () => {
  const own = srt([[100, 103, 'Emergency declared at half past twelve'], [160, 163, 'Everyone go to the shelters now'], [220, 223, 'Again, at half past twelve']]);
  assert.equal(fillFromFull(own, full), own);
});

test('fewer than three matching lines adds nothing yet', () => {
  const own = srt([at(0), at(1)]);
  assert.equal(fillFromFull(own, full), own);
});
