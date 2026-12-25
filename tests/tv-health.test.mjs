// The TV apps' playback reports (tv/rust/src/health.rs) for House → Pulse: only when the owner turns them on, and the
// same record the website's player sends.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cleanBeacon, problemsOf } from '../src/pulse-rules.js';
import { gatewayAllows } from '../src/tv-gateway.js';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const rs = read('tv/rust/src/health.rs');

test('nothing is sent unless the server asks for it, and it is off by default', () => {
  for (const fn of ['pub fn log(', 'pub fn send(']) {
    const body = rs.slice(rs.indexOf(fn), rs.indexOf('post_quiet', rs.indexOf(fn)));
    assert.match(body, /!cx\.state\.tv_reports/, fn);
  }
  const lib = read('tv/rust/src/lib.rs'), pace = lib.slice(lib.indexOf('impl Pace {'), lib.indexOf('post_quiet', lib.indexOf('impl Pace {')));
  assert.match(pace, /!cx\.state\.tv_reports/, 'how the menus move');
  assert.match(read('src/server.js'), /const TV_REPORTS = \/\^\(on\|1\|true\|yes\)\$\/i\.test/);
  assert.match(read('src/server.js'), /tvReports: TV_REPORTS,/);
  assert.match(read('.env.example'), /^TV_REPORTS=off$/m);
  assert.ok(gatewayAllows('/api/pulse/beacon'));
  assert.ok(!gatewayAllows('/api/pulse'), 'reading Pulse stays on the website');
});

test('a TV\u2019s record is one Pulse understands', () => {
  // As the app sent it from an Android TV emulator (a stream cut off for 20 s).
  const r = cleanBeacon({ sid: 'tv0019b43a1c2d000f4240', seq: 2, age: 95000.4, kind: 'lib', id: 'U2hvdy5ta3Y',
    about: { title: 'True Detective', season: 1, episode: 1, titleKey: 'tv:46648' }, src: 'direct', waited: 0, start: 2140,
    stalls: 1, stallMs: 20400.7, longest: 20400.7, errors: 1, code: 2, fatal: false, recovered: 1, played: 71, done: false });
  assert.ok(r);
  assert.deepEqual([r.startMs, r.stalls, r.stallMs, r.recovered, r.key, r.source], [2140, 1, 20401, 1, 'tv:46648', 'direct']);
  assert.ok(problemsOf(r).length > 0);
  // The keys health.rs writes are the ones cleanBeacon reads.
  for (const k of ['sid', 'seq', 'age', 'kind', 'id', 'about', 'src', 'waited', 'stalls', 'stallMs', 'longest', 'errors', 'code', 'fatal', 'recovered', 'played', 'done', 'start']) {
    assert.ok(rs.includes(`"${k}"`), k);
  }
});
