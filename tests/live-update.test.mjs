// Live updates (supervisor.js + src/lifecycle.js): a new worker takes over without a moment where requests
// fail, a stream that started on the old worker finishes there, background work never runs in both at once,
// and a broken update leaves the old worker running.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as lifecycle from '../src/lifecycle.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('timers: background work holds while paused, waits for resume, and is dropped on drain', async () => {
  lifecycle.reset();
  const target = { setTimeout, setInterval };
  const unpatch = lifecycle.patchTimers(target);
  let i1, i2;
  try {
    let bg = 0, req = 0, once = 0;
    i1 = target.setInterval(() => { bg++; }, 5);
    // A request: its own timers keep running while it is open.
    const res = Object.assign(new (await import('node:events')).EventEmitter(), { writableEnded: false, destroyed: false, getHeader: () => undefined });
    lifecycle.handler(() => { i2 = target.setInterval(() => { req++; }, 5); })({}, res);
    await sleep(40);
    assert.ok(bg > 0 && req > 0);
    lifecycle.pause();
    target.setTimeout(() => { once++; }, 5);
    let [b, r] = [bg, req];
    await sleep(40);
    assert.equal(bg, b, 'background interval holds still');
    assert.ok(req > r, 'an open request keeps its timers');
    assert.equal(once, 0, 'a one-shot timer waits');
    res.writableEnded = true;
    r = req;
    await sleep(30);
    assert.equal(req, r, 'a loop whose request has ended holds still too');
    lifecycle.resume();
    await sleep(30);
    assert.equal(once, 1, 'the waiting timer runs on resume');
    assert.ok(bg > b);
    lifecycle.pause();
    target.setTimeout(() => { once++; }, 5);
    await sleep(20);
    let exited = null;
    lifecycle.drain({ exit: (code) => { exited = code; }, log: {} });
    lifecycle.resume(); // ignored once draining
    await sleep(30);
    assert.equal(once, 1, 'dropped on drain');
    assert.equal(exited, 0, 'no connections: exits at once');
  } finally { clearInterval(i1); clearInterval(i2); unpatch(); lifecycle.reset(); }
});

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const get = (port, p, agent = false) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p, agent }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    res.on('error', reject);
  }).on('error', reject);
});
const pidOf = async (port) => JSON.parse((await get(port, '/pid')).body);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function supervise(t, env = {}) {
  const child = spawn(process.execPath, [path.join(ROOT, 'supervisor.js')], {
    env: { ...process.env, LILIN_ENV_FILE: path.join(os.tmpdir(), 'lilin-no-env'), LILIN_WORKER_SCRIPT: path.join(ROOT, 'tests/fixtures/handover-worker.mjs'), LILIN_SETTLE_SECONDS: '0.3', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  t.after(() => { child.kill('SIGTERM'); });
  return { child, log: () => out };
}

async function until(check, ms = 10_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    try { const v = await check(); if (v) return v; } catch { /* not yet */ }
    if (Date.now() > deadline) throw new Error('timed out');
    await sleep(50);
  }
}

test('supervisor: a live update hands over without failed requests or a cut stream', { timeout: 30_000, skip: process.platform === 'win32' && 'SIGUSR2 does not exist on Windows' }, async (t) => {
  const port = await freePort();
  const sup = supervise(t, { PORT: String(port) });
  const first = await until(() => pidOf(port));
  // A stream that started on the old worker, a live-update stream, and requests the whole time.
  const stream = get(port, '/stream');
  const events = new Promise((resolve) => http.get({ host: '127.0.0.1', port, path: '/events', agent: false }, (res) => {
    res.resume(); res.on('end', () => resolve('ended'));
  }));
  await sleep(200);
  let failures = 0, done = false, seen = new Set();
  const poll = (async () => { while (!done) { try { seen.add((await pidOf(port)).pid); } catch { failures++; } await sleep(10); } })();
  sup.child.kill('SIGUSR2');
  const second = await until(async () => { const p = await pidOf(port); return p.pid !== first.pid && p; });
  assert.equal(await events, 'ended', 'live-update stream is closed so the browser reconnects to the new worker');
  const s = await stream;
  assert.equal(s.body.length, 30_000, 'the stream from the old worker finished in full');
  assert.equal(Number(s.headers['x-pid']), first.pid);
  await until(() => !alive(first.pid), 5000);
  await sleep(200);
  done = true; await poll;
  assert.equal(failures, 0, `no failed requests during the handover\n${sup.log()}`);
  assert.ok(seen.has(second.pid));
  const after = await pidOf(port);
  assert.equal(after.pid, second.pid);
  assert.equal(after.draining, false);
});

test('supervisor: an update that fails to start leaves the old worker running', { timeout: 30_000, skip: process.platform === 'win32' && 'SIGUSR2 does not exist on Windows' }, async (t) => {
  const port = await freePort();
  const flag = path.join(os.tmpdir(), `lilin-handover-fail-${process.pid}-${port}`);
  t.after(() => fs.rmSync(flag, { force: true }));
  const sup = supervise(t, { PORT: String(port), HANDOVER_FAIL: flag });
  const first = await until(() => pidOf(port));
  fs.writeFileSync(flag, '1');
  const before = first.ticks;
  sup.child.kill('SIGUSR2');
  await until(() => /update failed/.test(sup.log()));
  const now = await pidOf(port);
  assert.equal(now.pid, first.pid);
  assert.equal(now.paused, false, 'background work resumed');
  await sleep(100);
  assert.ok((await pidOf(port)).ticks > before);
});
