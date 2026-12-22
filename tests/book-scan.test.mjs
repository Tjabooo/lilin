import test from 'node:test';
import assert from 'node:assert/strict';
import { scanRepair, scanRepairOf } from '../src/book-scan.js';
import { cleanChapter } from '../src/book-clean.js';

const clean = 'The man walked down the street and looked at the house. It was a fine morning in the spring of the year, and nobody was about.';
// four mistakes that can be nothing else: this is a scan
const SCAN = ['It was offcially announced that the coffn was in my offce.', 'He was wasjust going to say so.', 'Several of thebody were gone.', 'She had a magnificent crazv idea.', clean];
const scan = (extra) => scanRepair([[...SCAN, extra].join('\n')]);
const fix = (t) => scan(t).fix(t);

test('a scan is known by its sure mistakes, a clean book is left as it is', () => {
  assert.equal(scan('').scanned, true);
  const good = scanRepair([clean.repeat(20)]);
  assert.equal(good.scanned, false);
  assert.equal(good.fix('It went on in some. private place.'), 'It went on in some private place.');
  for (const t of [clean, 'He stood at the comer of the room.', 'In spite. however, of this']) assert.equal(good.fix(t), t);
});

test('letters that look alike, lost letters and lost spaces', () => {
  assert.equal(fix('My offce was affrmative and we had some diffculty in it.'), 'My office was affirmative and we had some difficulty in it.');
  assert.equal(fix('I have actuallv given it to him several vears ago.'), 'I have actually given it to him several years ago.');
  assert.equal(fix('the nonnal way of things'), 'the normal way of things');
  assert.equal(fix('The birds ofprey came, and theroom was dark.'), 'The birds of prey came, and the room was dark.');
  assert.equal(fix('and lnfluence people'), 'and Influence people');
  assert.equal(fix('lf you want to know what vou want to say'), 'If you want to know what you want to say');
  assert.equal(fix('to share e verything with him'), 'to share everything with him');
});

test('real words only where the common one fits on both sides', () => {
  assert.equal(fix('He stood at the comer of the street.'), 'He stood at the corner of the street.');
  assert.equal(fix('Their net worth, a tier of seats, let him die in peace.'), 'Their net worth, a tier of seats, let him die in peace.');
  assert.equal(fix('He licked his lips with his arid tongue.'), 'He licked his lips with his arid tongue.');
});

test('a comma or a speck read as a full stop; the word I', () => {
  assert.equal(fix('In spite. however, of this he went.'), 'In spite, however, of this he went.');
  assert.equal(fix('In the. morning he went.'), 'In the morning he went.');
  assert.equal(fix('When ! get a raise I will buy it, and 1 know that.'), 'When I get a raise I will buy it, and I know that.');
  assert.equal(fix('We found that 4 were red and 1 was white.'), 'We found that 4 were red and 1 was white.');
  // text all in small letters means its full stops
  assert.equal(fix('you know him. he was here.'), 'you know him. he was here.');
  assert.equal(fix('About ten per cent. of the men came at 5 p. m. that day.'), 'About ten per cent. of the men came at 5 p. m. that day.');
});

test('dialect, invented words, names and foreign words stay', () => {
  for (const t of ['He was walkin’ and talkin down the street with hisself.', 'the godspoke men and their windowlights', 'Herman and Justin went to Toby.', 'a fait accompli, and a coupla dogs', 'He gave it to nother man, belike.', 'x-ray, o’clock, www.example.com'])
    assert.equal(fix(t), t);
  const own = 'The hobbit ate. '.repeat(3) + 'A thinge is a thinge, and another thinge is a thinge, and that thinge too.';
  assert.equal(fix(own), own);
});

test('a proofread edition is never treated as a scan', () => {
  assert.equal(scanRepair(['The Project Gutenberg eBook of Ulysses', ...SCAN]).scanned, false);
});

test('book files: read as a whole, only English ones, and cleanChapter uses it', () => {
  const body = [...SCAN, ...Array(100).fill(clean)].map((p) => `<p>${p}</p>`).join('');
  const s = scanRepairOf([`<html><body>${body}</body></html>`]);
  assert.equal(s.scanned, true);
  assert.equal(scanRepairOf([`<body>${'<p>Det var en gång en man som gick längs gatan och tittade på huset.</p>'.repeat(300)}</body>`]), null);
  const out = cleanChapter(`<p>${clean}</p><p>${clean}</p><p>In the. morning he came to my <i>offce</i>, T<b>he</b> coffn.</p>`, { scan: s });
  assert.match(out, /In the morning he came to my <i>office<\/i>, T<b>he<\/b> coffin\./);
  assert.match(cleanChapter(`<p>${clean}</p><p>${clean}</p><p>He came to my offce.</p>`), /offce/);
});
