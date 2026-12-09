import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeSecrets, readableByOthers, SECRET_FILES } from '../src/paths.js';

// A data folder copied from a Windows drive (or unpacked from a backup) arrives with every file readable,
// and often "executable", by everyone: the signing key and the accounts database with it.
test('Lilin’s secret files end up readable by its own account only', { skip: process.platform === 'win32' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-secrets-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, mode) => { fs.writeFileSync(path.join(dir, name), 'x'); fs.chmodSync(path.join(dir, name), mode); };
  write('.lilin-secret', 0o755);
  write('.lilin.db', 0o644);
  write('.lilin.db-wal', 0o640);
  write('.lilin-oidc-key.pem', 0o600); // already closed
  write('.lilin-shows.json', 0o644);   // a cache, not a secret: left alone
  const mode = (name) => fs.statSync(path.join(dir, name)).mode & 0o777;

  assert.deepEqual(readableByOthers(SECRET_FILES.map((f) => path.join(dir, f))).map((f) => path.basename(f)).sort(), ['.lilin-secret', '.lilin.db', '.lilin.db-wal']);
  assert.deepEqual(closeSecrets(dir, 'win32'), [], 'Windows: the folder’s access list decides');
  assert.deepEqual(closeSecrets(dir).map((f) => path.basename(f)).sort(), ['.lilin-secret', '.lilin.db', '.lilin.db-wal']);
  for (const name of ['.lilin-secret', '.lilin.db', '.lilin.db-wal', '.lilin-oidc-key.pem']) assert.equal(mode(name), 0o600, name);
  assert.equal(mode('.lilin-shows.json'), 0o644);
  assert.deepEqual(closeSecrets(dir), [], 'nothing left to close the next time');
});
