import test from 'node:test';
import assert from 'node:assert/strict';
import { dropSubtitleCredits } from '../src/subtitles.js';

const cue = (n, at, text) => `${n}\n00:${at},000 --> 00:${at},900\n${text}`;
const srt = (...cues) => cues.join('\n\n') + '\n';

test('subtitle makers\' credits at the start and end are dropped', () => {
  const out = dropSubtitleCredits(srt(
    cue(1, '00:09', '<font color="#ec14bd">Credits & Thanks to USA for the cam sub</font>'),
    cue(2, '00:22', '<b>Fixed & Synced by bozxphd. Enjoy The Flick</b>.'),
    cue(3, '00:34', '<i>All aboard!</i>'),
    cue(4, '50:00', 'It was fixed by Monday, I swear.'),
    cue(5, '90:00', 'Goodbye.'),
    cue(6, '91:00', 'Subtitles by explosiveskull'),
  ));
  assert.doesNotMatch(out, /bozxphd|cam sub|explosiveskull/);
  assert.match(out, /All aboard!/);
  assert.match(out, /fixed by Monday/);
  assert.match(out, /Goodbye/);
});

test('subtitle site ads go wherever they are; dialogue and translator notes stay', () => {
  const out = dropSubtitleCredits(srt(
    cue(1, '05:00', 'Hello.'),
    cue(2, '40:00', 'Support us and become VIP member to remove all ads from OpenSubtitles.org'),
    cue(3, '41:00', 'It\'s been a pleasure being ripped off by you.'),
    cue(4, '01:00', 'Our goal is Budokan!{ http://en.wikipedia.org/wiki/Budokan }'),
    cue(5, '90:00', 'End.'),
  ));
  assert.doesNotMatch(out, /OpenSubtitles/);
  assert.match(out, /ripped off by you/);
  assert.match(out, /Budokan!/);
});

test('subtitles without credits come back unchanged', () => {
  const s = srt(cue(1, '00:10', 'Hi.'), cue(2, '00:20', 'Bye.'));
  assert.equal(dropSubtitleCredits(s), s);
});
