import test from 'node:test';
import assert from 'node:assert/strict';
import { contentsKinds } from '../public/books.js';
import { chapterPositions, firstSection, lastSection } from '../public/book-contents.js';

const kinds = (labels, title) => contentsKinds(labels, title).map((r) => `${r.kind}${r.n ?? ''}:${r.title}`);

test('a book listing only its parts gets them as numbered rows, praise and back matter stay quiet', () => {
  assert.deepEqual(kinds(['Acclaim', 'Contents', 'Copyright', 'part 1', 'part 2', 'part 3', 'epilogue', 'About the Author']),
    ['extra:Acclaim', 'extra:Contents', 'extra:Copyright', 'ch1:Part 1', 'ch2:Part 2', 'ch3:Part 3', 'named:Epilogue', 'extra:About the Author']);
});

test('parts with chapters under them are dividers; bare numbers read "Chapter N"', () => {
  assert.deepEqual(kinds(['Cover', 'Part I: “The Birthday”', '1', '2', 'Part II', '3', 'Epilogue', 'The Hunger Games Teaser']),
    ['extra:Cover', 'part:Part I: “The Birthday”', 'ch1:Chapter 1', 'ch2:Chapter 2', 'part:Part II', 'ch3:Chapter 3', 'named:Epilogue', 'extra:The Hunger Games Teaser']);
});

test('the book\'s own numbers win; unnumbered entries between them are section headings', () => {
  assert.deepEqual(kinds(['About the Book', 'Introduction: My Story', 'The Fundamentals', '1: Atomic Habits', '2: Identity',
    'The 1st Law: Make It Obvious', '3: The Man', 'Conclusion: Results', 'Little Lessons', 'Notes']),
  ['extra:About the Book', 'named:Introduction: My Story', 'part:The Fundamentals', 'ch1:Atomic Habits', 'ch2:Identity',
    'part:The 1st Law: Make It Obvious', 'ch3:The Man', 'named:Conclusion: Results', 'named:Little Lessons', 'extra:Notes']);
});

test('roman chapter numbers, restarting per volume, and the book title as an entry', () => {
  assert.deepEqual(kinds(['Frankenstein;', 'VOLUME I', 'TRANSLATOR’S INTRODUCTION', 'CHAPTER I: HOME', 'CHAPTER II: VIENNA', 'VOLUME II', 'CHAPTER I: PARTY', 'CHAPTER IV'], 'Frankenstein; or, the Modern Prometheus'),
    ['title:Frankenstein;', 'part:VOLUME I', 'named:TRANSLATOR’S INTRODUCTION', 'ch1:HOME', 'ch2:VIENNA', 'part:VOLUME II', 'ch1:PARTY', 'ch4:Chapter 4']);
});

test('plain titled chapters are counted', () => {
  assert.deepEqual(kinds(['Prologue', 'The Long Night', 'Chapter 2: Morning', 'Dawn']),
    ['named:Prologue', 'ch1:The Long Night', 'ch2:Morning', 'ch3:Dawn']);
});

test('"1 Title" numbers count when they follow on, an address does not', () => {
  assert.deepEqual(kinds(['Preface', 'Part One - Handling People', '1 "Honey"', '2 The Big Secret', 'Part Two - Liked', '1 Do This', '2 Smile', 'Part 5 - Letters', '22 EAST 40th STREET', 'Part VI: Home', '1 Love']),
    ['named:Preface', 'part:Part One - Handling People', 'ch1:"Honey"', 'ch2:The Big Secret', 'part:Part Two - Liked', 'ch1:Do This', 'ch2:Smile', 'named:Part 5 - Letters', 'named:22 EAST 40th STREET', 'part:Part VI: Home', 'ch1:Love']);
});

test('bare Roman numerals under parts (The Stranger, ebi 12-16)', () => {
  assert.deepEqual(kinds(['The Stranger', 'Part One', 'I', 'II', 'III', 'Part Two', 'I', 'II', 'About the Author'], 'The Stranger'),
    ['title:The Stranger', 'part:Part One', 'ch1:Chapter 1', 'ch2:Chapter 2', 'ch3:Chapter 3', 'part:Part Two', 'ch1:Chapter 1', 'ch2:Chapter 2', 'extra:About the Author']);
  assert.deepEqual(kinds(['Lil', 'Civil', 'Mix'], ''), ['ch1:Lil', 'ch2:Civil', 'ch3:Mix'], 'words made of Roman letters stay titles');
});

test('a title page split in two is left out, even when the library only has the short title', () => {
  assert.deepEqual(kinds(['Frankenstein; or, The modern Prometheus', 'Frankenstein;', 'or, the Modern Prometheus', 'CONTENTS', 'Letter 1', 'Chapter 1', 'Chapter 2', 'Chapter 3'], 'Frankenstein'),
    ['title:Frankenstein; or, The modern Prometheus', 'title:Frankenstein;', 'title:or, the Modern Prometheus', 'extra:CONTENTS', 'named:Letter 1', 'ch1:Chapter 1', 'ch2:Chapter 2', 'ch3:Chapter 3']);
});

// The book's own structure (depth, role, words, where each entry points), as the server sends it.
const e = (label, chapter, words, more = {}) => ({ label, chapter, words, frag: null, depth: 0, ...more });
const kindsOf = (entries, title, opts) => contentsKinds(entries, title, opts).map((r) => `${r.kind}${r.n ?? ''}:${r.title}`);

test('tiny entries before the story are front matter, whatever they are called', () => {
  assert.deepEqual(kindsOf([e('Frankenstein;', 1, 1, { frag: 'a' }), e('or, the Modern Prometheus', 1, 9, { frag: 'b' }), e('To Mrs. Saville', 2, 12),
    e('Letter 1', 3, 1209), e('Chapter 1', 4, 1787), e('Chapter 2', 5, 2217), e('The End', 6, 2)], 'Frankenstein'),
  ['title:Frankenstein;', 'title:or, the Modern Prometheus', 'extra:To Mrs. Saville', 'ch1:Letter 1', 'ch2:Chapter 1', 'ch3:Chapter 2', 'extra:The End']);
});

test('nesting: chapters in their own files under a heading make it a part; sections inside a chapter fold in', () => {
  assert.deepEqual(kindsOf([
    e('The Cognitive Revolution', 6, 35), e('An Animal of No Significance', 7, 5381, { depth: 1 }), e('The Tree of Knowledge', 8, 6825, { depth: 1 }),
    e('Money', 9, 900), e('Coins', 9, 2000, { depth: 1, frag: 'c' }), e('Credit', 9, 3000, { depth: 1, frag: 'd' }),
  ]), ['part:The Cognitive Revolution', 'ch1:An Animal of No Significance', 'ch2:The Tree of Knowledge', 'ch3:Money', 'sub:Coins', 'sub:Credit']);
});

test('the same spot twice shows once; a story named like the book stays a story', () => {
  assert.deepEqual(kindsOf([e('FRANNY AND ZOOEY', 0, 23), e('FRANNY', 1, 10749), e('Franny', 1, 10749), e('ZOOEY', 2, 41629)], 'Franny and Zooey'),
    ['title:FRANNY AND ZOOEY', 'ch1:FRANNY', 'dup:Franny', 'ch2:ZOOEY']);
});

test('a heading split over several entries joins back into one', () => {
  assert.deepEqual(kindsOf([e('PART ONE', 1, 3), e('“IF YOU WANT TO GATHER', 2, 5, { depth: 1 }), e('HONEY, DON’T KICK OVER THE', 3, 6, { depth: 1 }),
    e('BEEHIVE”', 4, 4831, { depth: 1 }), e('THE BIG SECRET', 5, 3000, { depth: 1 })]),
  ['part:PART ONE', 'ch1:“IF YOU WANT TO GATHER HONEY, DON’T KICK OVER THE BEEHIVE”', 'sub:HONEY, DON’T KICK OVER THE', 'sub:BEEHIVE”', 'ch2:THE BIG SECRET']);
});

test('the book’s own markup wins over labels, and its start-of-text mark when most words follow it', () => {
  assert.deepEqual(kindsOf([e('Map of Westeros', 0, 400), e('Ned', 1, 5000), e('Glossary', 2, 900, { role: 'back' })], '', { bodyStart: 1 }),
    ['extra:Map of Westeros', 'ch1:Ned', 'extra:Glossary']);
  assert.deepEqual(kindsOf([e('Map of Westeros', 0, 400), e('Ned', 1, 5000)], '', { bodyStart: 1 }).length, 2);
});

test('without word counts, stories named after parts of the title stay (Franny and Zooey, ebi 12-16)', () => {
  assert.deepEqual(kinds(['FRANNY AND ZOOEY', 'FRANNY', 'ZOOEY'], 'Franny and Zooey'), ['title:FRANNY AND ZOOEY', 'ch1:FRANNY', 'ch2:ZOOEY']);
});

test('reader and Activity count 20 chapters in a 30-section edition of The Bell Jar', () => {
  const contents = [e('Foreword', 4, 2818), ...Array.from({ length: 20 }, (_, i) => e(String(i + 1), i + 6, 3000))];
  const { total, bySection } = chapterPositions({ title: 'The Bell Jar', contents, chapters: Array(30) });
  assert.equal(total, 20);
  assert.deepEqual(bySection, [...Array(6).fill(null), ...Array.from({ length: 20 }, (_, i) => i + 1), ...Array(4).fill(null)]);
});

test('chapter positions handle continuations, repeated numbering and ambiguous anchors', () => {
  const contents = [
    e('Part One · I', 0, 900), e('II', 2, 900, { frag: 'ii' }), e('III', 2, 900, { frag: 'iii' }),
    e('Part Two · I', 3, 900), e('II', 4, 900), e('Notes', 5, 400),
  ];
  assert.deepEqual(chapterPositions({ contents, chapters: Array(7) }),
    { total: 5, bySection: [1, 1, null, 4, 5, null, null] });
});

test('"Law 1: …" rows use the law\'s number; publication info is back matter', () => {
  const laws = contentsKinds(['Preface', 'Law 1: Never Outshine the Master', 'Law 2: Never Put Too Much Trust in Friends', 'Law 3: Conceal Your Intentions', 'Index']);
  assert.deepEqual(laws.slice(1, 4).map((k) => [k.kind, k.n, k.title]), [['ch', 1, 'Never Outshine the Master'], ['ch', 2, 'Never Put Too Much Trust in Friends'], ['ch', 3, 'Conceal Your Intentions']]);
  const catcher = contentsKinds(['Chapter 1', 'Chapter 2', 'Chapter 3', 'Publication Info', 'Version Info']);
  assert.deepEqual(catcher.slice(3).map((k) => k.kind), ['extra', 'extra']);
});

test('chapters numbered in words ("CHAPTER SEVENTEEN") get their numbers', () => {
  const k = contentsKinds(['INTRODUCTION', 'CHAPTER ONE', 'CHAPTER TWO', 'CHAPTER THREE: The Third', 'CHAPTER SEVENTEEN', 'Chapter Twenty-One']);
  assert.deepEqual(k.map((x) => [x.kind, x.n, x.title]), [['named', null, 'INTRODUCTION'], ['ch', 1, 'Chapter 1'], ['ch', 2, 'Chapter 2'], ['ch', 3, 'The Third'], ['ch', 17, 'Chapter 17'], ['ch', 21, 'Chapter 21']]);
});

test('a bare "Chapter 2" holding one named section takes its name', () => {
  const k = contentsKinds([
    { label: 'Chapter 1', depth: 0, chapter: 1, words: 8000 },
    { label: 'Chapter 2', depth: 0, chapter: 2, words: 1 }, { label: 'Richard Tozier Takes a Powder', depth: 1, chapter: 2, frag: 'a', words: 4700 },
    { label: 'Chapter 3', depth: 0, chapter: 3, words: 1 }, { label: 'Ben Hanscom Takes a Drink', depth: 1, chapter: 3, frag: 'b', words: 5200 },
  ]);
  assert.deepEqual(k.filter((x) => x.kind === 'ch').map((x) => [x.n, x.title]), [[1, 'Chapter 1'], [2, 'Richard Tozier Takes a Powder'], [3, 'Ben Hanscom Takes a Drink']]);
});

test('the book ends before Project Gutenberg\'s licence', () => {
  const label = 'THE FULL PROJECT GUTENBERG™ LICENSE';
  const book = (words, chapter, label2 = label) => ({ chapters: words.map((w) => ({ words: w })), contents: [{ label: 'Letter 1', chapter: 0 }, { label: label2, chapter }] });
  assert.equal(lastSection(book([1200, 4000, 2950], 2)), 1);
  assert.equal(lastSection(book([1200, 4000, 2950, 1, 1], 2)), 1); // the Iliad: empty "back" pages after it
  assert.equal(lastSection(book([1200, 4000, 9100], 2)), 2); // the last chapter runs into the licence: it's the book
  assert.equal(lastSection(book([1200, 4000, null], 2)), 2); // not counted: nothing is assumed
  assert.equal(lastSection(book([2950], 0)), 0);
  assert.equal(lastSection(book([1200, 4000, 2950], 2, 'The Project Gutenberg eBook of Frankenstein')), 2);
  assert.equal(lastSection({ chapters: [{}, {}] }), 1);
});

test('a new book opens where it begins, past the front matter', () => {
  const chapters = (...words) => words.map((w) => ({ words: w }));
  const entry = (label, chapter, words, frag = null) => ({ label, chapter, words, frag });
  // cover, title page, contents, then the first letter
  assert.deepEqual(firstSection({ title: 'Frankenstein', chapters: chapters(1, 20, 200, 1200, 1300),
    contents: [entry('Cover', 0, 1), entry('Contents', 2, 200), entry('Letter 1', 3, 1200), entry('Letter 2', 4, 1300)] }), { chapter: 3, frag: null });
  // a foreword is part of the book
  assert.equal(firstSection({ title: 'X', chapters: chapters(1, 900, 4000, 4000),
    contents: [entry('Title Page', 0, 1), entry('Foreword', 1, 900), entry('Chapter 1', 2, 4000), entry('Chapter 2', 3, 4000)] }).chapter, 1);
  // the title page and chapter 1 in one file: the exact spot in it
  assert.deepEqual(firstSection({ title: 'X', chapters: chapters(1, 4000, 4000),
    contents: [entry('Copyright', 1, 100), entry('Chapter 1', 1, 3900, 'c1'), entry('Chapter 2', 2, 4000)] }), { chapter: 1, frag: 'c1' });
  // no contents, or a long piece before the first entry: the very start
  assert.deepEqual(firstSection({ title: 'X', chapters: chapters(4000, 4000), contents: [] }), { chapter: 0, frag: null });
  assert.equal(firstSection({ title: 'X', chapters: chapters(9000, 4000, 4000), contents: [entry('Chapter 2', 1, 4000), entry('Chapter 3', 2, 4000)] }).chapter, 0);
});
