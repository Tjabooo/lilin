import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initActivity, playing, closingPlayer, record, stoppedPlaying, lostPlayers, report } from '../src/activity.js';
import { watchesFor } from '../src/pulse.js';

const reqFor = (email) => ({ headers: { 'cf-access-authenticated-user-email': email, 'user-agent': 'Macintosh Chrome/120' } });
const exitsOf = (email) => report({ user: email }).events.filter((e) => e.action === 'exit');

test('one leaving gets one exit line: a twin exit and a late lost-player end are dropped', () => {
  initActivity({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-exit-')) });
  const req = reqFor('twice@example.test');
  record(req, 'exit', 'Film (2026)', { meta: { loaded: false, waited: 39, why: 'loading' } });
  record(req, 'exit', 'Film (2026)', { meta: { loaded: false, waited: 0, why: 'loading' } });
  assert.equal(exitsOf('twice@example.test').length, 1);
  assert.equal(exitsOf('twice@example.test')[0].meta.waited, 39);

  // The exit lands, then a save still in flight puts the player back and its closing save marks it closed.
  const req2 = reqFor('race@example.test');
  playing(req2, { ref: 'm:r', title: 'Race (2026)', time: 2390, duration: 4900 });
  stoppedPlaying(req2, 'm:r');
  record(req2, 'exit', 'Race (2026)', { meta: { time: 2394, duration: 4900 } });
  playing(req2, { ref: 'm:r', title: 'Race (2026)', time: 2394, duration: 4900 });
  closingPlayer(req2, 'm:r', { time: 2394, duration: 4900 });
  lostPlayers(Date.now() + 61000);
  assert.equal(exitsOf('race@example.test').length, 1);
});

test('exits carry how a rough sitting went, from pulse', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE playback_health (sid TEXT PRIMARY KEY, seq INTEGER, user TEXT, user_id INTEGER, started INTEGER, updated INTEGER, title TEXT,
    title_key TEXT, device TEXT, browser TEXT, away INTEGER, source TEXT, height INTEGER, start_ms INTEGER, waited_ms INTEGER, stalls INTEGER,
    stall_ms INTEGER, longest_ms INTEGER, errors INTEGER, code INTEGER, fatal INTEGER, recovered INTEGER, played INTEGER, fit INTEGER, mbps REAL,
    room INTEGER, live INTEGER, done INTEGER)`);
  const now = Date.now();
  const put = db.prepare(`INSERT INTO playback_health VALUES (?, 1, ?, NULL, ?, ?, ?, NULL, 'computer', 'Chrome', 0, 'direct', NULL, ?, ?, ?, ?, 0, 0, 0, ?, 0, ?, 0, NULL, 0, 0, 0)`);
  put.run('aaaaaaaa', 'a@x', now - 600000, now, 'Laggy (2026)', 900, 0, 5, 40000, 0, 300);   // 5 stalls: rough
  put.run('bbbbbbbb', 'a@x', now - 600000, now, 'Smooth (2026)', 900, 0, 0, 0, 0, 300);     // fine
  put.run('cccccccc', 'b@x', now - 60000, now, 'Broken (2026)', null, 39000, 0, 0, 1, 0);    // error before it started
  put.run('dddddddd', 'a@x', now - 5 * 3600e3, now - 4 * 3600e3, 'Smooth (2026)', 900, 0, 9, 90000, 0, 300); // an older sitting
  const exits = [['a@x', 'Laggy (2026)'], ['a@x', 'Smooth (2026)'], ['b@x', 'Broken (2026)'], ['b@x', 'Laggy (2026)']]
    .map(([user, detail]) => ({ user, detail, action: 'exit', at: now, meta: { time: 300, duration: 6000 } }));
  const read = watchesFor(exits, { handle: db });
  const got = exits.map((e) => read.get(e)?.lag ?? null);
  assert.deepEqual(got[0], { kind: 'stalls', ms: 40000, n: 5, played: 300 });
  assert.equal(got[1], null);
  assert.equal(got[2].kind, 'failed');
  assert.equal(got[3], null, 'someone else’s sitting');

  initActivity({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-exit-')), watchesFor: (lines, opts) => watchesFor(lines, { ...opts, handle: db }) });
  record(reqFor('a@x'), 'exit', 'Laggy (2026)', { meta: { time: 300, duration: 6000 } });
  record(reqFor('a@x'), 'exit', 'Smooth (2026)', { meta: { time: 300, duration: 6000 } });
  const byTitle = Object.fromEntries(exitsOf('a@x').map((e) => [e.detail, e.lag]));
  assert.equal(byTitle['Laggy (2026)'].kind, 'stalls');
  assert.equal(byTitle['Smooth (2026)'], undefined);
  assert.equal(exitsOf('a@x').find((e) => e.detail === 'Smooth (2026)').watch.startMs, 900);
});
