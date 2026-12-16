import test from 'node:test';
import assert from 'node:assert/strict';
import { tidySigns } from '../src/subsigns.js';
import { srtToVtt, dropStereoTwins, bottomOnly } from '../src/subtitles.js';

const pad = (s) => String(s).padStart(2, '0');
const cue = (n, from, to, text) => `${n}\n00:00:${pad(from)},000 --> 00:00:${pad(to)},000\n${text}`;
const say = (t) => `<font face="Gandhi Sans" size="72"><b>${t}</b></font>`;
const sign = (t) => `<font face="PC Pencil" size="40" color="#777777">{=3}<b>${t}</b></font>`;
// Real episodes are mostly dialogue: enough of it that the dialogue font wins.
const talk = (n) => Array.from({ length: 6 }, (_, i) => cue(n + i, 40 + i, 41 + i, say(`A long enough line of dialogue number ${i}.`))).join('\n\n');
const bodies = (srt) => srt.trim().split('\n\n').map((b) => b.split('\n').slice(2).join('\n'));

test('signs shown together become one cue; letter-by-letter pieces and layer copies go', () => {
  const letters = [...'Iwantto'].map((c, i) => cue(10 + i, 12, 19, sign(c)));
  const srt = [
    cue(1, 10, 11, say('Hello.')), cue(2, 11, 12, say('Here.')), cue(3, 11, 12, say('Thanks.')),
    cue(4, 12, 19, sign('Club Sign-up Sheet')), cue(5, 12, 19, sign('Club Sign-up Sheet')),
    cue(6, 12, 19, sign('Hirasawa Yui')), ...letters, cue(30, 13, 15, say('Hirasawa Yui...')), talk(40),
  ].join('\n\n');
  const out = bodies(tidySigns(srt)).slice(0, 5);
  assert.deepEqual(out, [say('Hello.'), say('Here.'), say('Thanks.'), '{\\an8}Club Sign-up Sheet · Hirasawa Yui', say('Hirasawa Yui...')]);
  // A sign is served at the top (cue id "sign"); dialogue carries no position.
  assert.match(srtToVtt(tidySigns(srt)), /sign\n00:00:12\.000 --> 00:00:19\.000 line:0\nClub Sign-up Sheet · Hirasawa Yui/);
  assert.equal((srtToVtt(tidySigns(srt)).match(/line:/g) || []).length, 1);
});

test('a sign re-sent frame after frame becomes one cue', () => {
  const srt = [cue(1, 10, 11, say('Hi.')), cue(2, 10, 11, say('Yo.')),
    '3\n00:00:20,000 --> 00:00:20,040\n' + sign('Music Room'), '4\n00:00:20,040 --> 00:00:20,080\n' + sign('Music Room'),
    '5\n00:00:20,080 --> 00:00:22,000\n' + sign('Music Room'), talk(40)].join('\n\n');
  assert.match(tidySigns(srt), /00:00:20,000 --> 00:00:22,000\n\{\\an8\}Music Room\n/);
  assert.equal(tidySigns(srt).trim().split('\n\n').length, 9);
});

test('a blank line inside a cue stays with that cue', () => {
  const srt = [cue(1, 1, 2, say('A.')), cue(2, 1, 2, say('B.')), cue(3, 3, 4, sign('6 days until\n\nthe make-up exam')), talk(40)].join('\n\n');
  assert.equal(bodies(tidySigns(srt))[2], '{\\an8}6 days until the make-up exam');
});

test('subtitles without fonts, or with one font, are left alone', () => {
  const plain = [cue(1, 1, 2, 'Hello.'), cue(2, 1, 2, 'Hi.')].join('\n\n');
  assert.equal(tidySigns(plain), plain);
  const one = [cue(1, 1, 2, say('Hello.')), cue(2, 1, 2, say('Hi.'))].join('\n\n');
  assert.equal(tidySigns(one), one);
});

test('two cues with the same timing become one cue, first line on top', () => {
  const vtt = srtToVtt([cue(1, 1, 2, 'HOW DO YOU THINK'), cue(2, 1, 2, "THAT'S GONNA WORK?"), cue(3, 3, 4, 'I DON\'T KNOW.')].join('\n\n'));
  assert.match(vtt, /00:00:01\.000 --> 00:00:02\.000\nHOW DO YOU THINK\nTHAT'S GONNA WORK\?\n\n3\n/);
  assert.equal(vtt.split('-->').length - 1, 2);
});

test('3D subtitles (every cue twice, one per eye) show each line once', () => {
  const srt = [cue(1, 1, 2, '{\\pos(480,1060)}Peter.'), cue(2, 1, 2, '{\\pos(1440,1060)}Peter.'), cue(3, 3, 4, 'Peter.'), cue(4, 5, 6, 'A'), cue(5, 5, 6, 'B')].join('\n\n');
  const vtt = srtToVtt(dropStereoTwins(srt));
  assert.equal(vtt.split('-->').length - 1, 3);
  assert.match(vtt, /00:00:01\.000 --> 00:00:02\.000\nPeter\.\n\n/);
  assert.match(vtt, /00:00:05\.000 --> 00:00:06\.000\nA\nB/);
  const plain = [cue(1, 1, 2, 'Hello.'), cue(2, 3, 4, 'Hello.')].join('\n\n');
  assert.equal(dropStereoTwins(plain), plain);
});

test('karaoke song: drawings, drop caps and per-syllable copies become one line (Attack on Titan OP)', () => {
  const shape = 'm 60 0 b 45 21 21 45 0 60 b 22.5 76.5 43.5 97.5 60 120 b 81 105 103.5 82.5 120 60 b 106.5 39 84 16.5 60 0';
  const srt = [
    cue(1, 10, 15, sign('{\\an3}We are the hunters!')), cue(2, 10, 15, sign('{\\an7}W')), cue(3, 10, 15, sign(`{\\an7}${shape}`)),
    cue(4, 10, 15, sign('{\\an7}ir sind die Jäger!')), cue(5, 11, 15, sign('{\\an7}ir')), cue(6, 12, 13, sign('{\\an7}sind')),
    cue(7, 13, 15, sign('{\\an7}Jä')), talk(40),
  ].join('\n\n');
  const out = bodies(tidySigns(srt));
  assert.equal(out[0], '{\\an8}We are the hunters! · Wir sind die Jäger!');
  assert.ok(!out.some((b) => /m 60 0|^\{\\an8\}(ir|sind|Jä)$/.test(b)));
});

test('a drawing left as text is dropped even without fonts', () => {
  const srt = [cue(1, 1, 2, 'Hello.'), cue(2, 2, 3, 'm 0 0 l 100 0 100 100 0 100'), cue(3, 3, 4, 'Bye.')].join('\n\n');
  assert.deepEqual(bodies(tidySigns(srt)), ['Hello.', 'Bye.']);
});

test('a sign re-sent every frame does not outweigh the dialogue font', () => {
  const frames = Array.from({ length: 300 }, (_, i) => `${i + 1}\n00:00:01,${String(i).padStart(3, '0')} --> 00:00:01,${String(i + 1).padStart(3, '0')}\n${sign('A long animated title card on the screen')}`);
  const srt = [...frames, cue(400, 10, 11, say('Hello there.')), cue(401, 12, 13, say('See you tomorrow.')), talk(402)].join('\n\n');
  const out = tidySigns(srt);
  assert.doesNotMatch(out, /\{\\an8\}(?:Hello|See you)/);
  assert.match(out, /\{\\an8\}A long animated title card/);
});

test('long status-window signs do not outweigh the dialogue font (Cheat Skill)', () => {
  const window = (n, t) => cue(n, 20 + n, 21 + n, `<font face="Trebuchet MS" size="14" color="#94fbfb"><b>{\\an7}${t}</b></font>`);
  const srt = [
    cue(1, 1, 2, say('Here. Take hold of my shoulder.')), cue(2, 3, 4, say('Okay.')),
    ...Array.from({ length: 4 }, (_, i) => window(10 + i, `Skill [Appraisal ${i}] acquired. Title [Master of the Door] acquired. A door which suddenly appeared on the planet and connects to another world. Even the gods do not know why it appeared.`)),
  ].join('\n\n');
  const out = tidySigns(srt);
  assert.doesNotMatch(out, /\{\\an8\}(?:Here|Okay)/);
  assert.match(out, /\{\\an8\}Skill \[Appraisal 0\]/);
});

test('served subtitles carry no position: everything shows at the bottom', () => {
  const srt = [cue(1, 1, 2, '{\\an8}Hey, please stop it!'), cue(2, 3, 4, '{\\an7}{\\pos(10,20)}Math II'),
    cue(3, 5, 6, '<b>{\\an8}Fatso\\h\\h\\hUgly\n\\h\\h\\h</b>'), cue(4, 7, 8, '{\\an8}')].join('\n\n');
  assert.deepEqual(bodies(bottomOnly(srt)), ['Hey, please stop it!', 'Math II', '<b>Fatso Ugly</b>']);
  assert.doesNotMatch(srtToVtt(bottomOnly(srt)), /line:|\\an/);
});
