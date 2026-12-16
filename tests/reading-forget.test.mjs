import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import { logTime, forgetTime } from '../src/reading.js';

// Clean up history takes a removed book's time off the reading cards and week graph (ebi 2026-12-16).
test('forgetting a book: its logged time comes off exactly, older days are shared out by sittings', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-read-forget-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  const db = accounts.database();
  const user = { id: 7 };
  const secsOn = (day) => db.prepare("SELECT secs FROM read_log WHERE user_id = 7 AND day = ? AND kind = 'book'").get(day)?.secs ?? 0;
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: process.env.TZ || 'Europe/Stockholm' });
  // today: logged per book (new readers send the id)
  logTime(user, { kind: 'book', id: 11, secs: 600, day: today });
  logTime(user, { kind: 'book', id: 22, secs: 300, day: today });
  // older days: only the day total, from before books were logged one by one
  db.prepare("INSERT INTO read_log (user_id, day, kind, secs) VALUES (7, '2026-12-10', 'book', 1200), (7, '2026-12-11', 'book', 900), (7, '2026-12-12', 'book', 500)").run();
  const at = (day, h = 12) => Date.parse(`${day}T${String(h).padStart(2, '0')}:00:00+01:00`);
  const touches = [
    { at: at('2026-12-10'), id: 11, ms: 0 }, // only book 11 that day: all of it
    { at: at('2026-12-11', 10), id: 11, ms: 20 * 60000 }, { at: at('2026-12-11', 20), id: 22, ms: 10 * 60000 }, // 2 : 1
    { at: at('2026-12-12'), id: 22, ms: 0 }, // not this book
  ];
  const taken = forgetTime(7, 'book', 11, touches);
  assert.equal(secsOn(today), 300, 'today: exactly its own 10 minutes');
  assert.equal(secsOn('2026-12-10'), 0, 'its own day is gone');
  assert.equal(secsOn('2026-12-11'), 300, 'a shared day keeps the other book’s third');
  assert.equal(secsOn('2026-12-12'), 500, 'other books’ days stay');
  assert.equal(taken, 600 + 1200 + 600);
  // removing it again (read again since) doesn't take the old estimate twice
  logTime(user, { kind: 'book', id: 11, secs: 120, day: today });
  forgetTime(7, 'book', 11, touches);
  assert.equal(secsOn(today), 300);
  assert.equal(secsOn('2026-12-11'), 300);
});
