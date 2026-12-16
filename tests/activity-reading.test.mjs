import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initActivity, seen, reading, stillReading, leftReader, putDownReaders, report } from '../src/activity.js';

const req = (email) => ({ headers: { 'cf-access-authenticated-user-email': email, 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/605.1' } });

// Activity's "Reading now": the comic or book someone has open, kept by the readers' saves and reading-time pings.
test('reading now: newest place per person, kept while they read, dropped after ten quiet minutes', (t) => {
  initActivity({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-activity-reading-')) });
  const ann = req('ann@example.test');
  seen(ann);
  reading(ann, { kind: 'comic', title: 'Solo Leveling', part: 'Chapter 12', page: 3, pages: 40 });
  const first = report().people.find((p) => p.user === 'ann@example.test').reading;
  assert.equal(first.kind, 'comic');
  assert.equal(first.page, 3);
  reading(ann, { kind: 'comic', title: 'Solo Leveling', part: 'Chapter 12', page: 9, pages: 40 });
  const later = report().people.find((p) => p.user === 'ann@example.test').reading;
  assert.equal(later.page, 9);
  assert.equal(later.since, first.since); // same series: the sitting keeps its start

  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 8 * 60000 });
  stillReading(ann, 'book'); // a book ping doesn't keep a comic open
  t.mock.timers.tick(3 * 60000);
  assert.equal(report().people.find((p) => p.user === 'ann@example.test').reading, undefined);

  reading(ann, { kind: 'book', title: 'Frankenstein', chapter: 3, chapters: 24, percent: 12.5 });
  t.mock.timers.tick(8 * 60000);
  stillReading(ann, 'book');
  t.mock.timers.tick(8 * 60000);
  assert.equal(report().people.find((p) => p.user === 'ann@example.test').reading?.title, 'Frankenstein');
});

// ebi 2026-12-15: the log says when someone stopped reading, stamped at their last page, with where and how long.
test('stopped reading: a quiet reader or a switch to another title logs readstop', (t) => {
  initActivity({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-activity-readstop-')) });
  const bo = req('bo@example.test');
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  reading(bo, { kind: 'comic', id: 7, title: 'Solo Leveling', part: 'Chapter 12', page: 3, pages: 40 });
  t.mock.timers.tick(5 * 60000);
  reading(bo, { kind: 'comic', id: 7, title: 'Solo Leveling', part: 'Chapter 13', page: 22, pages: 40 });
  const lastPage = Date.now();
  t.mock.timers.tick(60000);
  reading(bo, { kind: 'book', id: 3, title: 'Frankenstein', chapter: 3, chapters: 24, percent: 12.5 }); // switched
  let stops = report().events.filter((e) => e.action === 'readstop');
  assert.equal(stops.length, 1);
  assert.equal(stops[0].detail, 'Solo Leveling · Chapter 13');
  assert.equal(stops[0].at, lastPage);
  assert.deepEqual(stops[0].meta, { comic: 7, page: 22, pages: 40, from: 'Chapter 12', readMs: 5 * 60000 }); // the line knows where the sitting began

  t.mock.timers.tick(11 * 60000);
  putDownReaders();
  stops = report().events.filter((e) => e.action === 'readstop');
  assert.equal(stops.length, 2);
  assert.equal(stops[0].detail, 'Frankenstein');
  assert.equal(stops[0].meta.percent, 12.5);
  assert.equal(report().people.find((p) => p.user === 'bo@example.test')?.reading, undefined);
});

// ebi 2026-12-16: "if you click off then it should say stopped reading" — closing ends the sitting now,
// a hidden reader gets two minutes to come back.
test('stopped reading: closing the reader logs it at once, switching away after two minutes', (t) => {
  initActivity({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-activity-left-')) });
  const cy = req('cy@example.test');
  seen(cy);
  const stops = () => report().events.filter((e) => e.action === 'readstop');
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  reading(cy, { kind: 'comic', id: 7, title: 'Solo Leveling', part: 'Chapter 12', page: 3, pages: 40 });
  t.mock.timers.tick(60000);
  leftReader(cy, { kind: 'comic', id: 7, closed: true });
  assert.equal(stops().length, 1);
  assert.equal(report().people.find((p) => p.user === 'cy@example.test')?.reading, undefined);
  t.mock.timers.tick(500);
  reading(cy, { kind: 'comic', id: 7, title: 'Solo Leveling', part: 'Chapter 12', page: 4, pages: 40 }); // the save that left with the close
  assert.equal(report().people.find((p) => p.user === 'cy@example.test')?.reading, undefined);

  t.mock.timers.tick(60000);
  reading(cy, { kind: 'book', id: 3, title: 'Frankenstein', chapter: 3, chapters: 24 });
  leftReader(cy, { kind: 'book', id: 3 }); // app switched
  t.mock.timers.tick(300);
  reading(cy, { kind: 'book', id: 3, title: 'Frankenstein', chapter: 3, chapters: 24 }); // the save on hiding
  assert.ok(report().people.find((p) => p.user === 'cy@example.test').reading.away);
  t.mock.timers.tick(60000);
  leftReader(cy, { kind: 'book', id: 3, back: true }); // came back in time
  t.mock.timers.tick(2 * 60000);
  putDownReaders();
  assert.equal(stops().length, 1);
  leftReader(cy, { kind: 'book', id: 3 });
  t.mock.timers.tick(2 * 60000 + 1000);
  putDownReaders();
  assert.equal(stops().length, 2);
  assert.equal(stops()[0].detail, 'Frankenstein');
});
