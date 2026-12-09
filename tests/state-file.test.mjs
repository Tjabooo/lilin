import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeStateFile } from '../src/state-file.js';

test('a state file is replaced in one step and keeps its permissions', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-state-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, '.lilin-invites.json');
  writeStateFile(file, '{"a":1}');
  assert.equal(fs.readFileSync(file, 'utf8'), '{"a":1}');
  writeStateFile(file, '{"a":2}');
  assert.equal(fs.readFileSync(file, 'utf8'), '{"a":2}');
  assert.deepEqual(fs.readdirSync(dir), ['.lilin-invites.json'], 'no temp file left');
  if (process.platform === 'win32') return; // no POSIX permissions or unprivileged symlinks there
  // A private file (.env) stays private.
  fs.chmodSync(file, 0o600);
  writeStateFile(file, 'SECRET=1');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  // A link is followed: the real file gets the new contents and the link stays a link.
  const real = path.join(dir, 'real.env'), link = path.join(dir, '.env');
  fs.writeFileSync(real, 'A=1');
  fs.symlinkSync(real, link);
  writeStateFile(link, 'A=2');
  assert.equal(fs.readFileSync(real, 'utf8'), 'A=2');
  assert.ok(fs.lstatSync(link).isSymbolicLink());
});

test('when the file cannot be renamed over, it is written in place', (t) => {
  if (process.platform === 'win32') return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-state-'));
  t.after(() => { fs.chmodSync(dir, 0o700); fs.rmSync(dir, { recursive: true, force: true }); });
  const file = path.join(dir, '.lilin-shares.json');
  fs.writeFileSync(file, 'old');
  if (process.getuid?.() === 0) return; // root ignores folder permissions
  fs.chmodSync(dir, 0o500); // no new files in the folder: the temp file can't be made
  writeStateFile(file, 'new');
  assert.equal(fs.readFileSync(file, 'utf8'), 'new');
});
