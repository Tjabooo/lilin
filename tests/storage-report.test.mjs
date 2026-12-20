import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { storageReport, pressureReturns } from '../src/storage-report.js';
import * as disks from '../src/disk-forecast.js';
import * as accounts from '../src/accounts.js';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

test('reconciliation separates shared, manual, parked, saved, renamed and unclaimed media without writing', t => {
  const d = new DatabaseSync(':memory:');
  t.after(() => d.close());
  d.exec(`CREATE TABLE library(media_key,source);
    CREATE TABLE progress(ref,position,updated_at);
    CREATE TABLE watch_log(ref,last_at);
    CREATE TABLE parked_films(media_key);
    INSERT INTO library VALUES ('a/x','download'),('a/x','existing'),('b','added'),('c','download'),
      ('busy','download'),('safe','download'),('ready','download'),('own','existing');
    INSERT INTO progress VALUES ('m:a/x',42,1),('m:safe',1,1),('m:gone',9,1),('m:b',0,1);
    INSERT INTO parked_films VALUES ('b'),('gone');
    INSERT INTO watch_log VALUES ('m:busy',1000000000);
    PRAGMA query_only=ON;`);
  const result = storageReport(d, ['busy','safe','ready','own','other/x','own'].map(key => ({ key, size: 10 })), 1000000000);
  assert.deepEqual(result, { keys: 7, onDisk: 5, bytes: 60, protectedBytes: 50, unmatchedBytes: 10,
    savedKeys: 3, savedAbsent: 2, parkedKeys: 2, parkedAbsent: 2,
    absent: { keys: 3, holders: 4, manual: 1, download: 1, addedOnly: 1, saved: 1, parked: 1, sameStemElsewhere: 1 } });
});

test('one pressure refetch per removal across multiple claimants, within a week', () => {
  const r = pressureReturns();
  r.removed('a', 1);
  assert.equal(r.returned('b', 2), false);
  assert.equal(r.returned('a', 3), true);
  assert.equal(r.returned('a', 4), false);
  r.removed('a', 5);
  assert.equal(r.returned('a', 5 + 8 * 86400e3), false);
});

test('optional storage sampling is hourly and cannot break other drive readings', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-check-'));
  // Windows can't delete an open database file: close it first.
  t.after(() => { try { accounts.database().close(); } catch {} fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  const calls = [];
  disks.initDiskForecast({ sample: false, dirs: [{ label: 'Media', dir, onSample: async () => { calls.push(1); throw Error(); } },
    { label: 'Clips', dir, onSample: () => calls.push(2) }] });
  const now = Date.now();
  for (const ms of [0, 1000, 3600000]) await disks.sampleDisks(now + ms);
  assert.deepEqual(calls, [1, 2, 1, 2]);
});
