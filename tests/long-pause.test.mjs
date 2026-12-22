import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const source = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const between = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

function player({ prepare = async () => ({ url: '/new' }) } = {}) {
  let now = 1_000_000;
  const listeners = {}, timers = new Map(), loads = [], stepDowns = [], reconnects = [];
  let nextTimer = 1;
  const video = { currentTime: 1044, readyState: 2, paused: false, seeking: false, ended: false,
    addEventListener: (name, fn) => { (listeners[name] ||= []).push(fn); } };
  const context = vm.createContext({ video, party: null, console: { info() {} }, playbackPulse: { note() {} }, castingNow: () => false,
    current: { kind: 'lib', id: 'x', loadedAt: 1, quality: '1080', abort: new AbortController() },
    Date: { now: () => now }, preparePlayerSource: prepare, saveProgress() {},
    startReconnect: (s) => { reconnects.push(s); return true; }, stepDownAfterStalls: (s) => stepDowns.push(s),
    loadPlayerMedia: (f, opts) => loads.push({ f, opts }),
    setTimeout: (fn, ms) => { timers.set(nextTimer, { fn, at: now + ms }); return nextTimer++; }, clearTimeout: (id) => timers.delete(id) });
  vm.runInContext(between('const STALL_STEP_N = 4;', 'const castingNow ='), context);
  const fire = (name) => { for (const fn of listeners[name] || []) fn(); };
  const pass = async (ms) => {
    now += ms;
    for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn(); }
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  const pauseFor = async (ms) => { video.paused = true; fire('pause'); await pass(ms); video.paused = false; fire('play'); };
  return { context, video, fire, pass, pauseFor, loads, stepDowns, reconnects };
}

test('a freeze after a long pause gets a fresh connection at the same second and quality', async () => {
  const p = player();
  await p.pauseFor(2 * 3600_000);
  await p.pass(2500); p.fire('waiting'); await p.pass(2600);
  assert.equal(p.loads.length, 1);
  assert.equal(p.loads[0].opts.startAt, 1044);
  assert.equal(p.loads[0].opts.prepared.url, '/new');
  assert.equal(p.loads[0].f.quality, '1080');
  assert.equal(p.loads[0].f.stepping, undefined, 'the new session may still step down later');
  await p.pass(6000);
  assert.equal(p.stepDowns.length, 0);
});

test('a freeze without a long pause still steps down', async () => {
  const p = player();
  await p.pauseFor(5000);
  p.fire('waiting'); await p.pass(6100);
  assert.equal(p.loads.length, 0);
  assert.equal(p.stepDowns.length, 1);
});

test('a freeze well after the long pause is the line, not the pause', async () => {
  const p = player();
  await p.pauseFor(3600_000);
  await p.pass(60_000); p.fire('waiting'); await p.pass(6100);
  assert.equal(p.loads.length, 0);
  assert.equal(p.stepDowns.length, 1);
});

test('a picture that gets going by itself is left alone', async () => {
  const p = player();
  await p.pauseFor(3600_000);
  p.fire('waiting'); await p.pass(1000); p.video.readyState = 4; p.fire('playing'); await p.pass(9000);
  assert.equal(p.loads.length + p.stepDowns.length + p.reconnects.length, 0);
});

test('no way through: the normal reconnect takes over', async () => {
  const p = player({ prepare: async () => { throw new Error('offline'); } });
  await p.pauseFor(3600_000);
  p.fire('waiting'); await p.pass(2600);
  assert.equal(p.loads.length, 0);
  assert.equal(p.reconnects.length, 1);
});
