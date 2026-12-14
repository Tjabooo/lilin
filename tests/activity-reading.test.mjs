import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initActivity, seen, reading, stillReading, report } from '../src/activity.js';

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
