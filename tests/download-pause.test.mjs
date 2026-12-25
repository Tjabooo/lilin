import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDownloadPause, pauseUntil } from '../src/download-pause.js';

test('until the morning is the next 7 o’clock', () => {
  const at = (h, m = 0) => new Date(2026, 11, 25, h, m).getTime();
  assert.equal(pauseUntil('morning', at(3)), at(7));
  assert.equal(pauseUntil('morning', at(7)), new Date(2026, 11, 26, 7).getTime());
  assert.equal(pauseUntil('morning', at(22)), new Date(2026, 11, 26, 7).getTime());
  assert.equal(pauseUntil('1h', 0), 3600_000);
  assert.equal(pauseUntil('forever', 0), null);
});

test('a pause remembers what to start again, across a restart', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dlpause-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'pause.json');
  let now = 1000;
  const a = createDownloadPause({ file, now: () => now });
  assert.equal(a.active(), false);
  a.hold('x'); // nothing is paused: nothing to remember
  assert.deepEqual(a.end(), []);
  a.begin('1h');
  a.hold(['AA', 'bb', 'cc', 'dd']);
  a.forget('bb');  // someone paused it themselves
  a.allow('CC');   // an owner started it anyway
  const b = createDownloadPause({ file, now: () => now });
  assert.equal(b.active(), true);
  assert.equal(b.allowed('cc'), true);
  assert.equal(b.over(), false);
  b.begin('3h'); // longer: the list stays
  now += 3 * 3600_000;
  assert.equal(b.over(), true);
  assert.deepEqual(b.end().sort(), ['aa', 'dd']);
  assert.equal(b.active(), false);
  assert.equal(createDownloadPause({ file, now: () => now }).active(), false);
});
