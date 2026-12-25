import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkup, VERDICTS } from '../src/checkup.js';
import { checkLine } from '../public/checkup.js';

const words = { bytes: (n) => `${Math.round(n / 1e9)} GB`, clock: () => '07:00' };

test('what’s wrong comes first, and a check that hangs or fails counts as not answering', async () => {
  const r = await checkup({
    lilin: () => ({ writable: true, uptime: 5 }),
    drives: () => [{ label: 'Media', size: 1000e9, used: 950e9 }, { label: 'Clips', size: 100e9, used: 1e9 }],
    downloads: () => new Promise(() => {}),
    subtitles: () => null, // not set up here
    titles: () => { throw new Error('no'); },
  }, { limit: 30 });
  assert.deepEqual(r.rows.map((x) => [x.id, x.state]), [['downloads', 'bad'], ['titles', 'bad'], ['drives', 'look'], ['lilin', 'ok'], ['drives', 'ok']]);
  assert.deepEqual([r.bad, r.look], [2, 1]);
});

test('downloads: the VPN, no answer and a pause are told apart', () => {
  const v = (r) => VERDICTS.downloads(r).code;
  assert.equal(v({ tunnel: 'down', answers: false }), 'downloads-vpn');
  assert.equal(v({ answers: false }), 'downloads-off');
  assert.equal(v({ answers: true, connection: 'disconnected' }), 'downloads-cut');
  assert.equal(v({ answers: true, active: 0, pausedUntil: 5 }), 'downloads-paused');
  assert.equal(v({ answers: true, active: 2 }), 'downloads-running');
});

test('every answer has its own words', () => {
  const src = fs.readFileSync(new URL('../src/checkup.js', import.meta.url), 'utf8');
  const codes = [...src.matchAll(/'((?:lilin|drive|downloads|subs|titles|video|outside|machines)-[a-z]+)'/g)].map((m) => m[1]);
  assert.ok(codes.length > 20);
  for (const code of codes) assert.notEqual(checkLine({ code, name: 'Media', free: 1e9, n: 2, at: 1, lines: ['x'] }, words), 'Didn’t answer in time.', code);
});
