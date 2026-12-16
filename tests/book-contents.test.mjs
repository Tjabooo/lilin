import test from 'node:test';
import assert from 'node:assert/strict';
import { contentsKinds } from '../public/books.js';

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
