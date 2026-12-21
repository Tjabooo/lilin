import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../scripts/audit-playback.mjs', import.meta.url));
const run = (dir, ...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, DATA_DIR: dir } });

test('playback report pairs milestones within records and never prints untrusted fields', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-summary-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, '.lilin.db');
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE playback_health (source,device,started,start_ms,waited_ms,stalls,stall_ms,fatal,startup,title);
    INSERT INTO playback_health VALUES
    ('partial','computer',1000,1700,1700,0,0,0,'{"open":0,"bytes":700,"probe":700,"lead":900,"fragment":1400}','private-fixture'),
    ('partial','computer',1100,NULL,9000,0,0,1,'{"open":500,"lead":6000}','private-fixture'),
    ('partial','iphone',1200,1100,1100,0,0,0,'{"open":100,"bytes":300,"probe":500,"lead":800}','private-fixture'),
    ('stream','android',1300,500,500,2,900,0,'{"stream":"copy"}','private-fixture'),
    ('stream','android',1400,600,600,0,0,0,'{"stream":"private-fixture"}','private-fixture'),
    ('stream','android',1450,700,700,0,0,0,'{','private-fixture'),
    ('private-fixture','private-fixture',1500,0,0,0,0,0,NULL,'private-fixture'),
    ('excluded','tv',2000,0,0,0,0,0,NULL,'private-fixture')`);
  db.close();
  const before = fs.readFileSync(file);
  const result = run(dir, '1970-01-01T00:00:01Z', '1970-01-01T00:00:02Z');
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /private-fixture/);
  const r = JSON.parse(result.stdout);
  assert.equal(r.sources.other.records, 1);
  assert.equal(r.sources.partial.waitedWithoutFrame, 1);
  assert.equal(r.sources.partial.fatal, 1);
  assert.deepEqual(r.sources.partial.starts, { n: 2, p50Ms: 1100, p95Ms: 1700 });
  assert.equal(r.devices.android.interrupted, 1);
  assert.equal(r.stream.copy.stalls, 2);
  assert.equal(r.stream.unknown.records, 2);
  assert.deepEqual(r.stages.bytes, { n: 2, p50Ms: 200, p95Ms: 700 });
  assert.deepEqual(r.stages.probe, { n: 2, p50Ms: 0, p95Ms: 200 });
  assert.deepEqual(r.stages.frame, { n: 1, p50Ms: 300, p95Ms: 300 });
  assert.ok(before.equals(fs.readFileSync(file)));
});

test('live streams are grouped by every type, and a switched sitting splits its stalls', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-types-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(path.join(dir, '.lilin.db'));
  db.exec(`CREATE TABLE playback_health (source,device,started,start_ms,waited_ms,stalls,stall_ms,fatal,startup);
    INSERT INTO playback_health VALUES
    ('stream','computer',1100,500,0,2,900,0,'{"stream":"1080"}'),
    ('stream','computer',1200,600,0,3,5000,0,'{"stream":"original","stalls":{"original":[2,4000],"720":[1,1000]}}'),
    ('direct','computer',1300,700,0,1,300,0,'{"stream":"hd"}'),
    ('direct','computer',1400,700,0,1,300,0,NULL),
    ('stream','computer',1500,800,0,4,800,0,NULL)`);
  db.close();
  const r = JSON.parse(run(dir, '1970-01-01T00:00:01Z', '1970-01-01T00:00:02Z').stdout).stream;
  const brief = Object.fromEntries(Object.entries(r).map(([key, g]) => [key, [g.records, g.interrupted, g.stalls, g.stallMs]]));
  assert.deepEqual(brief, { 1080: [1, 1, 2, 900], original: [1, 1, 2, 4000], 720: [0, 1, 1, 1000], hd: [1, 1, 1, 300], unknown: [1, 1, 4, 800] });
});

test('missing data and backwards dates fail without creating a database', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-empty-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(run(dir).status, 1);
  assert.match(run(dir, '2026-12-20', '2026-12-19').stderr, /increasing/);
  assert.deepEqual(fs.readdirSync(dir), []);
});
