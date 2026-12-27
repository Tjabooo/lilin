import test from 'node:test';
import assert from 'node:assert/strict';
import { streakOf, sensesFrom, translationsFrom, mentions, cleanMark, langCode } from '../src/reading.js';
import { nextWpm, minutesLeft, sentencesOf, looksLikeName, lang2, warmHour, WPM_DEFAULT, contrastOf, resolveHref } from '../public/book-reader.js';
import { panelsFromLum } from '../public/comic-reader.js';

test('streaks: days in a row up to today (or yesterday), and the longest run', () => {
  assert.deepEqual(streakOf(['2026-12-12', '2026-12-13', '2026-12-14'], '2026-12-14'), { streak: 3, best: 3 });
  assert.deepEqual(streakOf(['2026-12-12', '2026-12-13'], '2026-12-14'), { streak: 2, best: 2 }, 'today isn’t over yet');
  assert.deepEqual(streakOf(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-10'], '2026-12-14'), { streak: 0, best: 3 });
  assert.deepEqual(streakOf([], '2026-12-14'), { streak: 0, best: 0 });
});

test('Wiktionary: senses for the book’s language, the word a form comes from, Swedish translations', () => {
  const json = {
    en: [{ partOfSpeech: 'Verb', language: 'English', definitions: [{ definition: '<span class="form-of-definition">simple past of <a rel="mw:WikiLink" href="/wiki/whisper" title="whisper">whisper</a></span>' }] }],
    other: [{ partOfSpeech: 'Noun', language: 'Swedish', definitions: [{ definition: 'a <a href="/wiki/dog" title="dog">dog</a>' }, { definition: '' }] }],
  };
  const en = sensesFrom(json, 'en');
  assert.equal(en.lemma, 'whisper');
  assert.equal(en.senses[0].defs[0], 'simple past of whisper');
  const sv = sensesFrom(json, 'sv');
  assert.deepEqual(sv.senses, [{ pos: 'Noun', defs: ['a dog'] }]);
  assert.deepEqual(translationsFrom('* Swedish: {{t+|sv|viska}}, {{t|sv|viskning|c}} {{t+|de|flüstern}}', 'sv'), ['viska', 'viskning']);
  assert.equal(langCode('eng'), 'en');
  assert.equal(langCode('sv-SE'), 'sv');
});

test('Who’s this? never reads past the chapter you’re in', () => {
  const texts = ['Call me Ishmael. Some years ago.', 'Queequeg appeared. Ishmael stared at Queequeg.', 'Ahab! Queequeg again.'];
  const r = mentions(texts, 'Queequeg', 1);
  assert.equal(r.count, 2);
  assert.equal(r.first.chapter, 1);
  assert.equal(r.first.index, 0);
  assert.match(r.first.snippet, /Queequeg appeared/);
  assert.equal(mentions(texts, 'Ahab', 1).count, 0, 'chapter 2 is ahead: not searched');
  assert.equal(mentions(texts, 'Ishmaelx', 2).count, 0);
  assert.equal(mentions(['Ann met Anna.'], 'Ann', 0).count, 1, 'whole words only');
});

test('highlights: cleaned before they are stored', () => {
  assert.deepEqual(cleanMark({ chapter: 2, start: 10, end: 20, text: '  a   line ', color: 'purple', shared: 1 }),
    { chapter: 2, start: 10, end: 20, text: 'a line', note: '', color: 'yellow', shared: 1 });
  assert.throws(() => cleanMark({ chapter: 0, start: 5, end: 5, text: 'x' }));
  assert.throws(() => cleanMark({ chapter: 0, start: 0, end: 9000, text: 'x' }));
});

test('reading speed and minutes left', () => {
  assert.equal(nextWpm(0, 2000), WPM_DEFAULT, 'a skim is ignored');
  assert.equal(nextWpm(200, 300), 215);
  assert.equal(minutesLeft(2300, 0, 230), 10);
  assert.equal(minutesLeft(2300, 0.5, 230), 5);
  assert.equal(minutesLeft(100, 0.9, 230), 0);
  assert.ok(warmHour(new Date(2026, 0, 1, 22)));
  assert.ok(!warmHour(new Date(2026, 0, 1, 14)));
});

test('read aloud: sentences; names; language codes', () => {
  const s = sentencesOf('Hello there. How are you? Fine!', 'en');
  assert.equal(s.length, 3);
  assert.equal('Hello there. How are you? Fine!'.slice(...s[1]).trim(), 'How are you?');
  assert.ok(looksLikeName('Queequeg'));
  assert.ok(!looksLikeName('whale'));
  assert.ok(!looksLikeName('Two words'));
  assert.equal(lang2('swe'), 'sv');
});

test('panel by panel: gutters split a page into panels in reading order', () => {
  // 100 × 100, white gutters: two rows; the top row has two panels side by side.
  const w = 100, h = 100, lum = new Uint8Array(w * h).fill(255);
  const box = (x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) lum[y * w + x] = 40; };
  box(4, 4, 46, 46); box(54, 4, 96, 46); box(4, 54, 96, 96);
  const ltr = panelsFromLum(lum, w, h, 'ltr');
  assert.equal(ltr.length, 3);
  assert.ok(ltr[0].x < ltr[1].x, 'left first');
  const rtl = panelsFromLum(lum, w, h, 'rtl');
  assert.ok(rtl[0].x > rtl[1].x, 'right first for manga');
  assert.ok(rtl[2].y > 0.4, 'the bottom row last');
  // A page that's all art (no gutters at the edge): shown whole.
  assert.deepEqual(panelsFromLum(new Uint8Array(w * h).fill(120), w, h), []);
});

test('contrastOf: WCAG ratios for the text on the reader accent', () => {
  assert.equal(Math.round(contrastOf([255, 255, 255], [0, 0, 0]) * 10) / 10, 21);
  assert.equal(contrastOf([128, 128, 128], [128, 128, 128]), 1);
  // a light green accent: black reads on it, white doesn't (PHASE LOCK's dark papers)
  const green = [163, 230, 53];
  assert.ok(contrastOf(green, [20, 17, 20]) > 4.5 && contrastOf(green, [255, 255, 255]) < 2);
});

test('resolveHref: split chapters ("<path>~n") resolve like any other path', () => {
  assert.deepEqual(resolveHref('OEBPS/Text/ch02.xhtml~3', '../Images/a b.jpg'), { path: 'OEBPS/Images/a b.jpg', frag: null });
  assert.deepEqual(resolveHref('OEBPS/Text/ch02.xhtml~3', 'ch02.xhtml~4#x'), { path: 'OEBPS/Text/ch02.xhtml~4', frag: 'x' });
  assert.deepEqual(resolveHref('OEBPS/Text/ch02.xhtml~3', '#n1'), { path: 'OEBPS/Text/ch02.xhtml~3', frag: 'n1' });
  assert.deepEqual(resolveHref('Text/c~1.xhtml~2', 'c~1.xhtml#q'), { path: 'Text/c~1.xhtml', frag: 'q' });
});
