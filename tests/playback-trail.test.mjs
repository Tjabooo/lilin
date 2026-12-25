// The trail: what the player writes down when a video freezes or stutters, and what the server makes of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTrail, TRAIL_MAX } from '../public/playback-trail.js';
import { cleanTrail, withServer, explain, othersAt, trailLines } from '../src/playback-trail.js';
import * as load from '../src/load.js';

function setup() {
  let now = 1_700_000_000_000;
  const q = { totalVideoFrames: 0, droppedVideoFrames: 0 };
  const video = { currentTime: 100, playbackRate: 1, paused: false, seeking: false, readyState: 2, networkState: 2,
    buffered: { length: 1, start: () => 0, end: () => 112.3 }, getVideoPlaybackQuality: () => ({ ...q }) };
  const page = { hidden: false };
  const trail = createTrail({ video, now: () => now, nav: { onLine: true, connection: { downlink: 9.5, rtt: 50 } }, hidden: () => page.hidden });
  const play = (seconds, { drop = 0, speed = 1 } = {}) => {
    for (let i = 0; i < seconds * 4; i++) { now += 250; video.currentTime += 0.25 * speed; q.totalVideoFrames += 6; q.droppedVideoFrames += 6 * drop; trail.look(); }
  };
  return { trail, video, page, play, wait: (ms) => { now += ms; }, now: () => now };
}

test('a freeze is written down with its time, length and what was ready', () => {
  const t = setup();
  t.trail.started(900); t.play(20); t.video.readyState = 2;
  t.trail.waiting(); t.wait(6700);
  assert.equal(t.trail.list().at(-1).open, 1, 'still frozen: in the list already');
  t.trail.endStall('playing');
  const e = t.trail.list().at(-1);
  assert.deepEqual([e.k, e.t, e.ms, e.by, e.pos, e.rs, e.dl], ['stall', 20000, 6700, 'playing', 120, 2, 9.5]);
  assert.equal(e.buf, 0);
});

test('choppy picture: dropped frames become one event, not after a jump and not on a hidden page', () => {
  const t = setup();
  t.trail.started(900); t.play(20);
  t.play(15, { drop: 0.5 }); t.play(10);
  const chops = t.trail.list().filter((e) => e.k === 'chop');
  assert.equal(chops.length, 1);
  assert.ok(chops[0].ms >= 10_000 && chops[0].drop / chops[0].total > 0.3);
  t.trail.seeked(); t.play(4, { drop: 1 }); t.play(10);
  t.page.hidden = true; t.play(20, { drop: 1 });
  assert.equal(t.trail.list().filter((e) => e.k === 'chop').length, 1);
});

test('a picture that runs slow without stopping is a crawl; smooth playback leaves nothing', () => {
  const t = setup();
  t.trail.started(900); t.play(300);
  assert.equal(t.trail.list().length, 1);
  t.play(12, { speed: 0.4 }); t.play(10);
  assert.equal(t.trail.list().at(-1).k, 'crawl');
});

test('a change of speed: how long the picture stood still, and no false "played slowly"', () => {
  const t = setup();
  let next = null;
  t.video.requestVideoFrameCallback = (fn) => { next = fn; };
  const frames = (...gaps) => { for (const ms of gaps) { t.wait(ms); const fn = next; next = null; fn?.(); } };
  const to = (rate) => { t.video.playbackRate = rate; t.trail.rated(); };
  t.trail.started(900); t.play(20);
  to(2); frames(280, ...Array(30).fill(40));
  const e = t.trail.list().at(-1);
  assert.deepEqual([e.k, e.ms, e.rate], ['speed', 280, 2]);
  assert.match(trailLines(cleanTrail([e]), { startedAt: 0 })[0], /stood still 280 ms as the speed went to 2×/);
  to(1); frames(...Array(40).fill(40));
  to(1.05); frames(500, 900);
  assert.equal(t.trail.list().filter((x) => x.k === 'speed').length, 1, 'a smooth change and a tiny one leave nothing');
  to(1); t.play(4); to(2); t.play(6, { speed: 2 });
  assert.equal(t.trail.list().filter((x) => x.k === 'crawl').length, 0);
});

test('a freeze after a long pause says so', () => {
  const t = setup();
  t.trail.started(900); t.play(10); t.video.paused = true; t.trail.paused(); t.wait(2 * 3600_000); t.video.paused = false; t.trail.played(); t.wait(2500);
  t.trail.waiting(); t.wait(3000); t.trail.endStall('switch');
  const e = t.trail.list().at(-1);
  assert.deepEqual([e.ap, e.since], [7200, 2.5]);
  assert.equal(explain(e).cause, 'after-pause');
});

test('the list stays short: the start and the latest', () => {
  const t = setup();
  t.trail.started(900);
  for (let i = 0; i < 100; i++) { t.trail.waiting(); t.wait(500); t.trail.endStall('playing'); }
  const list = t.trail.list();
  assert.equal(list.length, TRAIL_MAX); assert.equal(list[0].k, 'start'); assert.equal(list.at(-1).n, 100);
  t.trail.note('hls', { what: 'fragLoadError', code: 0 }, ['what', 'code']); t.trail.note('hls', { what: 'fragLoadError', code: 0 }, ['what', 'code']);
  assert.equal(t.trail.list().at(-1).x, 2);
});

test('cleanTrail: only what a trail can hold gets in', () => {
  const out = cleanTrail([{ n: 1, k: 'stall', t: 5, ms: 700, buf: 1.26, q: '1080', by: 'playing', url: 'https://x', note: 'hi' },
    { n: 2, k: 'hls', t: 6, what: 'https://evil/<b>', code: 404 }, { n: 3, k: 'nope', t: 1 }, { n: 'x', k: 'stall', t: 1 }, null, { n: 4, k: 'switch', t: 7, why: 'because', to: 'moon', ms: -5 }]);
  assert.deepEqual(out, [{ n: 1, k: 'stall', t: 5, ms: 700, buf: 1.3, q: '1080', by: 'playing' }, { n: 2, k: 'hls', t: 6, code: 404 }, { n: 4, k: 'switch', t: 7 }]);
  assert.deepEqual(cleanTrail('x'), []);
});

test('withServer: looked up once per moment and kept by later beacons', () => {
  const now = 10_000_000, startedAt = now - 60_000;
  const asked = [];
  const around = (from, to, account) => { asked.push([from, to, account]); return { disk: 99, io: 40, jobs: ['Conversion'] }; };
  const trail = [{ n: 1, k: 'stall', t: 50_000, ms: 4000 }, { n: 2, k: 'switch', t: 54_000 }];
  const first = withServer(trail, { startedAt, now, around, account: 'a@x', upMs: 3600_000 });
  assert.deepEqual(asked, [[startedAt + 50_000, startedAt + 54_000, 'a@x']]);
  assert.equal(first[1].srv, undefined);
  const later = withServer(trail, { old: first, startedAt, now: now + 3600_000, around: () => assert.fail('asked again') });
  assert.equal(later[0].srv.disk, 99);
  assert.equal(withServer([trail[0]], { startedAt, now, around: () => null, upMs: 20_000 })[0].srv.up, 10, 'a new version had just started');
});

test('explain: the likely side for each kind of trouble', () => {
  const side = (e, o) => { const x = explain(e, o); return `${x.side}:${x.cause}`; };
  const stall = { k: 'stall', t: 100_000, ms: 6700, buf: 0, rs: 2 };
  assert.equal(side({ ...stall, srv: { disk: 100, io: 45, jobs: ['Conversion'] } }), 'server:disk');
  assert.equal(side({ ...stall, srv: { behind: true } }), 'server:encoder');
  assert.equal(side({ ...stall, srv: { up: 5 } }), 'server:update');
  assert.equal(side({ ...stall, srv: { up: 45, disk: 3, sent: 1 } }), 'line:line', 'an update a while ago is not it');
  assert.equal(side({ ...stall, buf: 44, srv: { up: 5 } }), 'device:stuck-player');
  assert.equal(side({ ...stall, srv: { disk: 3, io: 0, cpu: 5, sent: 2.1 } }), 'line:line');
  assert.equal(side({ ...stall, srv: { disk: 3, io: 0, cpu: 5, sent: 2.1 } }, { others: 2 }), 'server:shared');
  assert.equal(side({ ...stall, buf: 25 }), 'device:stuck-player');
  assert.equal(side(stall, { trail: [{ k: 'net', t: 98_000, what: 'offline' }] }), 'line:offline');
  assert.equal(side({ k: 'chop', t: 1, drop: 60, total: 120, buf: 30 }), 'device:choppy');
  assert.equal(side(stall), 'unknown:unknown');
  assert.equal(explain({ k: 'switch', t: 1 }), null);
});

test('othersAt counts other people once, within a minute', () => {
  const rows = [{ user: 'a', at: 0, trail: [{ k: 'stall', t: 1000 }] }, { user: 'b', at: 0, trail: [{ k: 'stall', t: 30_000 }, { k: 'stall', t: 31_000 }] }, { user: 'c', at: 0, trail: [{ k: 'stall', t: 500_000 }] }];
  assert.equal(othersAt(1000, 'a', rows), 1);
  assert.match(trailLines([{ n: 1, k: 'stall', t: 0, ms: 3000, pos: 3600, buf: 0, rs: 2 }], { startedAt: 0 })[0], /@1:00:00 {2}FROZE 3 s.*\n.*unknown/s);
});

test('load.around: what the server did and sent this person in those seconds', () => {
  load._reset();
  const s = load.trackStream({ headers: {}, socket: { remoteAddress: '10.0.0.9' } }, { file: '/nope.mp4', size: 1, account: 'a@x' });
  s.add(5_000_000);
  load._tick();
  const now = Date.now();
  const got = load.around(now - 2000, now, 'a@x');
  assert.equal(typeof got.sent, 'number'); assert.equal(got.behind, false); assert.deepEqual(got.jobs, []);
  assert.equal(load.around(now - 3600_000, now - 3500_000), null);
  s.done(); load._reset();
});
