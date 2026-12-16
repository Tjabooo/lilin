// Oliver 2026-12-16: "TV subs" (on-screen text) and the dialogue stacked at the bottom were hard to read. Signs go to
// the top and dialogue stays at the bottom, every time (never one then the other), on every client.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tidySigns } from '../src/subsigns.js';
import { markCapsSigns, parseCues } from '../src/subcaptions.js';
import { bottomOnly, srtToVtt } from '../src/subtitles.js';

const t = (s) => { const ms = Math.round(s * 1000); const p = (n, w = 2) => String(n).padStart(w, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
const srt = (cues) => cues.map(([a, b, text], i) => `${i + 1}\n${t(a)} --> ${t(b)}\n${text}`).join('\n\n') + '\n';
const serve = (text) => srtToVtt(bottomOnly(text));
const signsIn = (vtt) => vtt.split('\n\n').filter((b) => b.startsWith('sign\n')).map((b) => b.split('\n').slice(2).join(' '));

test('fansub signs go to the top, dialogue (even dialogue the file put at the top) stays at the bottom', () => {
  const say = (x) => `<font face="Gandhi Sans">${x}</font>`;
  const sign = (x) => `{\\an7}{\\pos(10,20)}<font face="Kristen ITC">${x}</font>`;
  const cues = [[1, 3, say('Hello.')], [2, 6, sign('NERV Headquarters')], [3, 5, `{\\an8}${say('Up here, Shinji.')}`]];
  for (let i = 0; i < 20; i++) cues.push([10 + i * 3, 12 + i * 3, say(`Line ${i} of dialogue.`)]);
  const vtt = serve(tidySigns(srt(cues), { mark: true }));
  assert.deepEqual(signsIn(vtt), ['NERV Headquarters']);
  assert.match(vtt, /\n3\n00:00:03\.000 --> 00:00:05\.000\n[^\n]*Up here, Shinji\./, 'dialogue {\\an8} from the file is not a sign');
  assert.equal((vtt.match(/line:0/g) || []).length, 1);
  assert.match(bottomOnly(tidySigns(srt(cues), { mark: true })), /\{\\an8\}NERV Headquarters/, 'TVs and casting get the sign at the top too');
});

test('ALL CAPS on-screen text over dialogue in a file without fonts is a sign, every time it appears', () => {
  const cues = [];
  for (let i = 0; i < 24; i++) cues.push([i * 4, i * 4 + 3, `This is line ${i} of the dialogue.`]);
  cues.push([0.5, 2.5, 'NERV HEADQUARTERS'], [40.5, 42.5, 'TOKYO-3'], [200, 203, 'NEXT EPISODE']);
  cues.push([8.5, 9.5, 'SHINJI!'], [12.5, 13.5, 'MISATO:'], [16.5, 17.5, '[EXPLOSION]']);
  const marked = markCapsSigns(srt(cues.sort((a, b) => a[0] - b[0])));
  const vtt = serve(marked);
  assert.deepEqual(signsIn(vtt).sort(), ['NERV HEADQUARTERS', 'NEXT EPISODE', 'TOKYO-3'], 'also NEXT EPISODE, shown alone: always the top');
  assert.equal(parseCues(marked).length, cues.length);
});

test('a file in capitals throughout, or with one stray caps line, keeps everything at the bottom', () => {
  const caps = []; for (let i = 0; i < 24; i++) caps.push([i * 4, i * 4 + 3, `THIS IS LINE ${i}`]);
  caps.push([0.5, 2, 'NERV HEADQUARTERS']);
  assert.deepEqual(signsIn(serve(markCapsSigns(srt(caps)))), []);
  const once = []; for (let i = 0; i < 24; i++) once.push([i * 4, i * 4 + 3, `This is line ${i}.`]);
  once.push([0.5, 2, 'NERV HEADQUARTERS']);
  assert.deepEqual(signsIn(serve(markCapsSigns(srt(once)))), [], 'one overlap is not enough to call the shape a sign');
});
