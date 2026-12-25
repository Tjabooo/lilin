import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTvVersion } from '../src/tv-version.js';
import { gatewayAllows } from '../src/tv-gateway.js';

test('the TV app’s version changes with either of its files, and only then', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvversion-'));
  const write = (f, s, at) => { fs.writeFileSync(path.join(dir, f), s); fs.utimesSync(path.join(dir, f), at, at); };
  const version = createTvVersion({ dir, android: () => ({ versionCode: 12 }) });
  assert.deepEqual(version(), { app: null, android: 12 });
  write('host.js', 'a', 1000); write('lilin_tv.wasm', 'b', 1000);
  const one = version().app;
  assert.match(one, /^[a-f0-9]{16}$/);
  write('host.js', 'a', 2000); // the same content deployed again
  assert.equal(version().app, one);
  write('lilin_tv.wasm', 'c', 3000);
  const two = version().app;
  assert.notEqual(two, one);
  write('host.js', 'd', 4000);
  assert.notEqual(version().app, two);
  assert.equal(createTvVersion({ dir, android: () => null })().android, null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Update now counts for the version it was pressed for, and survives a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvversion-'));
  const file = path.join(dir, 'update.json');
  const write = (f, s, at) => { fs.writeFileSync(path.join(dir, f), s); fs.utimesSync(path.join(dir, f), at, at); };
  const version = createTvVersion({ dir, file });
  assert.equal(version.push(), false); // no TV app on the server
  write('host.js', 'a', 1000); write('lilin_tv.wasm', 'b', 1000);
  assert.equal(version().now, undefined);
  assert.equal(version.push(), true);
  assert.equal(version().now, true);
  assert.equal(createTvVersion({ dir, file })().now, true);
  write('lilin_tv.wasm', 'c', 2000); // a later version: TVs take it when nobody is using them, as usual
  assert.equal(version().now, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('every new version gets the next number, older ones keep theirs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvversion-'));
  const numbers = path.join(dir, 'numbers.json');
  const write = (s, at) => { for (const f of ['host.js', 'lilin_tv.wasm']) { fs.writeFileSync(path.join(dir, f), s); fs.utimesSync(path.join(dir, f), at, at); } };
  const version = createTvVersion({ dir, numbers });
  assert.equal(version().number, undefined); // no TV app on the server
  write('a', 1000);
  const one = version();
  assert.equal(one.number, 1);
  assert.equal(version().number, 1);
  write('b', 2000);
  assert.equal(version().number, 2);
  assert.equal(version.number(one.app), 1);
  assert.equal(version.number('unknown'), null);
  const again = createTvVersion({ dir, numbers }); // a restart
  assert.equal(again().number, 2);
  write('c', 3000);
  assert.equal(again().number, 3);
  assert.equal(version().number, 3); // the other process during a live update
  write('a', 4000); // an older version put back
  assert.equal(version().number, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a TV may ask for the version before anyone signed it in', () => {
  assert.ok(gatewayAllows('/api/tv/version'));
  assert.ok(!gatewayAllows('/api/tv/version/x'));
  assert.ok(!gatewayAllows('/api/tv/update')); // the button is only on the website
});
