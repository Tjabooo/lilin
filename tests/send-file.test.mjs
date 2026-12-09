import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { sendFileBody, goneSignal } from '../src/send-file.js';

const tmpFile = (t, bytes) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-send-file-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'piece.ts');
  fs.writeFileSync(file, Buffer.alloc(bytes, 7));
  return file;
};
// What load.trackStream hands out, counted like its `open`.
const counter = () => {
  const c = { open: 0, started: 0, sent: 0 };
  c.track = () => { c.open++; c.started++; let closed = false; return { add: (n) => { c.sent += n; }, done: () => { if (!closed) { closed = true; c.open--; } } }; };
  return c;
};
const until = async (check, ms = 5000) => { const end = Date.now() + ms; while (!check()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };

test('a player that left while its piece was being made is never counted as watching', async (t) => {
  const file = tmpFile(t, 4096);
  const c = counter();
  let outcome = null;
  const server = http.createServer((req, res) => {
    // The piece takes a while (ffmpeg is making it); the player seeks away meanwhile.
    res.once('close', () => setImmediate(() => {
      res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': 4096 });
      try { outcome = sendFileBody(res, file, { track: c.track }); } catch (e) { outcome = e; }
    }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const socket = net.connect(server.address().port, '127.0.0.1');
  socket.write('GET /s00001.ts HTTP/1.1\r\nHost: x\r\n\r\n');
  await new Promise((r) => setTimeout(r, 50));
  socket.destroy();
  await until(() => outcome !== null);
  assert.equal(outcome, false, 'nothing is sent, and nothing throws');
  assert.equal(c.started, 0, 'no stream was counted');
  assert.equal(c.open, 0);
});

test('a response that closes between the check and the send still ends its count', (t) => {
  const file = tmpFile(t, 16);
  const c = counter();
  // Looks alive to the check, but can't be piped into (what a response closed at that very moment is).
  const res = { destroyed: false, writableEnded: false };
  assert.equal(sendFileBody(res, file, { track: c.track }), false);
  assert.equal(c.started, 1);
  assert.equal(c.open, 0, 'the count ended although piping threw');
});

test('a normal request gets the bytes of its range and the count ends with it', async (t) => {
  const file = tmpFile(t, 4096);
  const c = counter();
  const server = http.createServer((req, res) => {
    res.writeHead(206, { 'Content-Length': 100 });
    sendFileBody(res, file, { start: 1000, end: 1099, highWaterMark: 64, track: c.track });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const body = Buffer.from(await (await fetch(`http://127.0.0.1:${server.address().port}/`)).arrayBuffer());
  assert.equal(body.length, 100);
  assert.ok(body.every((b) => b === 7));
  await until(() => c.open === 0);
  assert.equal(c.started, 1);
  assert.equal(c.sent, 100);
});

test('a player that stops mid-way (a seek) ends the count too', async (t) => {
  const file = tmpFile(t, 64 * 1024 * 1024);
  const c = counter();
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Length': 64 * 1024 * 1024 });
    sendFileBody(res, file, { track: c.track });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const socket = net.connect(server.address().port, '127.0.0.1');
  socket.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n');
  await until(() => c.open === 1);
  socket.destroy();
  await until(() => c.open === 0);
  assert.equal(c.started, 1);
});

test('a request dropped before anyone listened still counts as gone; one dropped later aborts then', async (t) => {
  const signals = [];
  let second = null;
  const server = http.createServer((req, res) => {
    if (req.url === '/early') {
      // The lines before the wait (probing, qBittorrent) take a while; the player has left by then.
      res.once('close', () => setImmediate(() => signals.push(goneSignal(res).signal)));
    } else second = goneSignal(res).signal;
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const ask = (url) => { const s = net.connect(server.address().port, '127.0.0.1'); s.write(`GET ${url} HTTP/1.1\r\nHost: x\r\n\r\n`); return s; };
  const early = ask('/early');
  await new Promise((r) => setTimeout(r, 50));
  early.destroy();
  await until(() => signals.length === 1);
  assert.equal(signals[0].aborted, true, 'already gone: aborted at once, not never');
  const late = ask('/late');
  await until(() => second);
  assert.equal(second.aborted, false);
  late.destroy();
  await until(() => second.aborted);
});
