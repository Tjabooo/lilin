import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { database, initAccounts } from '../src/accounts.js';

test('a short competing write can finish without losing the next account write', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-db-lock-'));
  initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  const db = database();
  const file = path.join(dir, '.lilin.db');
  db.exec('CREATE TABLE lock_sample (id INTEGER PRIMARY KEY)');
  // The competing connection must release the lock on its own thread while SQLite waits.
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite');
    const other = new DatabaseSync(workerData);
    other.exec('BEGIN IMMEDIATE');
    parentPort.postMessage('locked');
    setTimeout(() => { other.exec('COMMIT'); other.close(); }, 25);
  `, { eval: true, workerData: file });
  t.after(async () => { await worker.terminate(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await once(worker, 'message');
  db.exec('INSERT INTO lock_sample VALUES (1)');
  assert.equal(db.prepare('SELECT count(*) AS n FROM lock_sample').get().n, 1);
  // A persistent lock must still fail within a short, configured bound.
  const other = new DatabaseSync(file);
  try {
    other.exec('BEGIN IMMEDIATE');
    const timeout = db.prepare('PRAGMA busy_timeout').get().timeout;
    assert.ok(timeout > 0 && timeout <= 250);
    assert.throws(() => db.exec('INSERT INTO lock_sample VALUES (2)'), /database is locked/);
  } finally { other.close(); }
  assert.equal(db.prepare('SELECT count(*) AS n FROM lock_sample').get().n, 1);
});
