import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initActivity, record, report, byLilin, restoreSeen, setQuiet } from '../src/activity.js';

// Lilin's own lines (a list download it blocked) don't count as the person being there after a restart.
test('lines Lilin wrote by itself are not "last seen"', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-activity-seen-'));
  const user = 'uwu@example.test';
  const visit = { at: Date.now() - 9 * 86400000, user, device: 'Windows · Firefox', location: null, action: 'play', detail: 'K-ON!' };
  const legacy = { at: Date.now() - 3600000, user, device: 'Unknown device', location: null, action: 'blocked', detail: 'Some film (adult content)' };
  fs.writeFileSync(path.join(dir, '.lilin-activity.jsonl'), `${JSON.stringify(visit)}\n${JSON.stringify(legacy)}\n`);
  initActivity({ dataDir: dir });
  record({ headers: { 'user-agent': 'Lilin' } }, 'slow', 'Another film', { user });
  const logged = report({ user }).events.find((e) => e.action === 'slow');
  assert.equal(byLilin(logged), true, 'new lines by Lilin are marked');
  initActivity({ dataDir: dir }); // a restart reads the file again
  const person = report({}).people.find((p) => p.user === user);
  assert.equal(person.at, visit.at);
  assert.equal(person.device, 'Windows · Firefox');
});

// Browsing isn't logged, so a reload used to put people back to their last logged action.
test('a visit without a log line survives a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-activity-visit-'));
  const now = Date.now();
  const line = (user) => JSON.stringify({ at: now - 8 * 3600000, user, device: 'Windows · Chrome', location: null, action: 'play', detail: 'Dune' });
  fs.writeFileSync(path.join(dir, '.lilin-activity.jsonl'), `${['a@x.test', 'b@x.test', 'quiet@x.test'].map(line).join('\n')}\n`);
  initActivity({ dataDir: dir });
  setQuiet((user) => user === 'quiet@x.test');
  restoreSeen([{ user: 'a@x.test', at: now - 300000 }, { user: 'b@x.test', at: now - 9 * 3600000 }, { user: 'quiet@x.test', at: now }, { user: 'never-logged@x.test', at: now }]);
  setQuiet(null);
  const at = Object.fromEntries(report({}).people.map((p) => [p.user, p.at]));
  assert.equal(at['a@x.test'], now - 300000, 'moved forward to the visit');
  assert.equal(at['b@x.test'], now - 8 * 3600000, 'never moved back');
  assert.equal(at['quiet@x.test'], now - 8 * 3600000, 'private mode leaves no trace');
  assert.equal('never-logged@x.test' in at, false);
  assert.equal(report({}).people.find((p) => p.user === 'a@x.test').device, 'Windows · Chrome');
});
