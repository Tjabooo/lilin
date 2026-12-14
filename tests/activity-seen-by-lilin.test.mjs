import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initActivity, record, report, byLilin } from '../src/activity.js';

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
