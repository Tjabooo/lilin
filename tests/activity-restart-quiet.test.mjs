import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initActivity, record, report } from '../src/activity.js';

const req = { headers: { 'cf-access-authenticated-user-email': 'eve@example.test', 'user-agent': 'Mozilla/5.0 (Macintosh) Safari/605.1' } };

// The credits keep saving "finished": a restart in between must not log the same finish again.
test('a quiet line already in the log stays quiet after a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-activity-quiet-'));
  const line = { at: Date.now() - 60000, user: 'eve@example.test', action: 'finished', detail: 'Clayface (2026)', meta: { why: 'most' } };
  fs.writeFileSync(path.join(dir, '.lilin-activity.jsonl'), `${JSON.stringify(line)}\n`);
  initActivity({ dataDir: dir });
  record(req, 'finished', 'Clayface (2026)', { quietMs: 3 * 3600 * 1000, meta: { why: 'credits' } });
  record(req, 'finished', 'Other film', { quietMs: 3 * 3600 * 1000 });
  const finished = report({ user: 'eve@example.test' }).events.filter((e) => e.action === 'finished').map((e) => e.detail);
  assert.deepEqual(finished.sort(), ['Clayface (2026)', 'Other film']);
});
