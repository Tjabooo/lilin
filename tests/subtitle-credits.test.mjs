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

// Lines that only look like a credit ("corrected by now", "a big rip-off by the way") were dropped from real
// episodes when they fell in the first minutes.
test('dialogue with "… by now" or "rip-off by the way" near the start stays', () => {
  const out = dropSubtitleCredits(srt(
    cue(1, '00:40', 'I know, but they said it would be corrected by now.'),
    cue(2, '01:10', 'a big rip-off by the way because Psalm 79 has been on there'),
    cue(3, '01:30', 'It was fixed by my brother.'),
    cue(4, '02:00', 'Synced and corrected by honeybunny'),
    cue(5, '02:10', 'Ripped by Someone'),
    cue(6, '90:00', 'End.'),
  ));
  assert.match(out, /corrected by now/);
  assert.match(out, /rip-off by the way/);
  assert.match(out, /fixed by my brother/);
  assert.doesNotMatch(out, /honeybunny|Ripped by/);
});

// Streaming services sign every language's file: the Swedish "Undertexter: …" showed over the end of each
// episode while the English "Subtitle translation by: …" was already dropped.
test('translator credits in Swedish and other languages are dropped at the ends, not mid-film', () => {
  const out = dropSubtitleCredits(srt(
    cue(1, '00:05', 'Hej.'),
    cue(2, '30:00', 'Översättning: det ordet betyder något annat.'),
    cue(3, '55:00', 'Hej då.'),
    cue(4, '56:00', 'Undertexter: Louise Bengtsson'),
    cue(5, '56:05', '‎Översättning: Lisa Olsson'),
    cue(6, '56:10', 'Tekst: Arnfinn Vassbø'),
    cue(7, '56:15', 'Untertitel von: Danjela Brückner'),
    cue(8, '56:20', 'Sous-titres : Elsa Deland'),
    cue(9, '56:25', 'Best watched using Open Subtitles MKV Player'),
    cue(10, '56:30', 'Closed Captioning by SETTE inc.'),
  ));
  assert.match(out, /Hej\./);
  assert.match(out, /det ordet betyder/);
  assert.match(out, /Hej då/);
  assert.doesNotMatch(out, /Bengtsson|Olsson|Vassbø|Brückner|Deland|MKV Player|SETTE/);
});
