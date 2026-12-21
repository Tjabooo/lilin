// Resume starts a couple of seconds before the saved second (more after a long break), so the line someone was in the
// middle of isn't cut off. Both resume paths use it: library files and videos still downloading (Play now).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { resumePoint, RESUME_BACK_S, RESUME_BACK_LONG_S, LONG_BREAK_MS } from '../public/resume-point.js';

test('resume lands a little before the saved second', () => {
  const now = 10 * LONG_BREAK_MS;
  assert.equal(resumePoint({ time: 600, at: now - 60_000 }, now), 600 - RESUME_BACK_S);
  assert.equal(resumePoint({ time: 600, at: now - LONG_BREAK_MS }, now), 600 - RESUME_BACK_LONG_S, 'after a long break');
  assert.equal(resumePoint({ time: 600 }, now), 600 - RESUME_BACK_S, 'a local save without a time');
  assert.equal(resumePoint({ time: 600, at: now + 5000 }, now), 600 - RESUME_BACK_S, 'a clock ahead is no long break');
  assert.equal(resumePoint({ time: 1 }, now), 0);
  assert.equal(resumePoint(null, now), 0);
  assert.equal(resumePoint({ time: 'x' }, now), 0);
});

test('the player resumes through resumePoint on both paths', async () => {
  const source = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(source, /saved\.time < video\.duration - 90\)\) resumeAt\(session, resumePoint\(saved\)\)/);
  assert.match(source, /Math\.min\(resumePoint\(saved\), reach\)/);
});
