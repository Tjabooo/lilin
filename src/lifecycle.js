// Live updates without a restart. Under supervisor.js the server runs in a worker process; an update starts a
// new worker next to the old one and the old one steps back without ending anything people are doing:
//
//   pause   the new worker is starting: this one keeps answering every request, but its background work
//           (timers started outside a request: download rounds, scans, clean-ups, state saves) holds still,
//           so the two never run the same job at once. A one-shot timer that comes due waits for resume.
//   resume  the new worker failed to start: background work carries on as before (waiting timers run now).
//   drain   the new worker is answering: this one takes no new connections, ends its live-update streams
//           (browsers reconnect to the new worker by themselves), answers what still comes in on connections
//           it already has with "Connection: close", and exits once its last connection is gone (a film being
//           streamed ends; an idle keep-alive connection is closed by the proxy or times out), or after
//           LILIN_DRAIN_MAX_MINUTES (default 180), when players pick the stream up again from the new worker.
//
// Timers are told apart by where they were made: inside a request (the request's response is remembered) or
// not. A one-shot timer from a request always runs (a delayed save of what someone just did); a repeating one
// from a request holds still too once its response has ended (a loop a request started). Without the
// supervisor nothing here changes how the server runs.
import fs from 'node:fs';
import cluster from 'node:cluster';
import net from 'node:net';
import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks';

export const supervised = cluster.isWorker && process.env.LILIN_SUPERVISED === '1';
export const DRAIN_MAX_MS = Math.max(1, Number(process.env.LILIN_DRAIN_MAX_MINUTES) || 180) * 60_000;
const IDLE_SWEEP_MS = 1000;

const requestScope = new AsyncLocalStorage();
let paused = false;
let draining = false;
let waiting = []; // one-shot timers that came due while paused
const drainHooks = [];
const responses = new Set();
const sockets = new Set();
let server = null;

// A live-update stream (Server-Sent Events). Headers given straight to writeHead() don't show in getHeader(),
// so the header block already sent is checked too.
const eventStream = (res) => /^text\/event-stream/i.test(String(res.getHeader?.('content-type') || ''))
  || /\r\ncontent-type:\s*text\/event-stream/i.test(String(res._header || ''));

export const isPaused = () => paused;
export const isDraining = () => draining;

// A response still being written (a stream) counts as busy; one that has ended or was dropped does not.
const ended = (res) => !res || res.writableEnded || res.destroyed;
const held = (owner, repeating) => paused && (owner === undefined || (repeating && ended(owner)));

export function patchTimers(target = globalThis) {
  const { setTimeout: realTimeout, setInterval: realInterval } = target;
  target.setTimeout = function setTimeout(fn, ms, ...args) {
    if (typeof fn !== 'function') return realTimeout(fn, ms, ...args);
    const owner = requestScope.getStore();
    return realTimeout(function lilinTimeout(...a) {
      if (!held(owner, false)) return fn.apply(this, a);
      if (!draining) waiting.push(AsyncResource.bind(() => fn.apply(this, a)));
    }, ms, ...args);
  };
  target.setInterval = function setInterval(fn, ms, ...args) {
    if (typeof fn !== 'function') return realInterval(fn, ms, ...args);
    const owner = requestScope.getStore();
    return realInterval(function lilinInterval(...a) {
      if (!held(owner, true)) return fn.apply(this, a);
    }, ms, ...args);
  };
  return () => { target.setTimeout = realTimeout; target.setInterval = realInterval; };
}

// Wraps the HTTP request handler: marks what the request starts as the request's own, and keeps track of open
// responses (live-update streams end on drain).
export function handler(fn) {
  return (req, res) => {
    responses.add(res);
    res.once('close', () => responses.delete(res));
    if (draining) res.shouldKeepAlive = false; // a request on a connection opened before the drain: last one
    return requestScope.run(res, () => fn(req, res));
  };
}

// Code to run when this worker steps back (stop live-stream encoders, background engines), `afterMs` into the
// drain so requests already waiting on it can finish first. Runs once.
export function onDrain(fn, { afterMs = 0 } = {}) { drainHooks.push({ fn, afterMs }); }

export function pause() { paused = true; }

export function resume() {
  if (draining) return;
  paused = false;
  const due = waiting;
  waiting = [];
  for (const run of due) setImmediate(run);
}

// Child processes of this worker in its own process group (ffmpeg for subtitles, previews, live streams). They'd
// outlive a stepped-back worker and keep reading the drive for nobody: 12-15 an orphaned subtitle extract read an
// 88 GB remux for 10 min after its worker had gone. Conversions run detached in their own group and are adopted
// by the new worker, so they're left alone.
export function ownChildren(pid = process.pid, procDir = '/proc') {
  if (process.platform !== 'linux') return [];
  let pgid = null;
  const stat = (n) => {
    try { return fs.readFileSync(`${procDir}/${n}/stat`, 'utf8').replace(/^.*\) /s, '').split(' '); } catch { return null; }
  };
  pgid = stat(pid)?.[2];
  if (!pgid) return [];
  let names = [];
  try { names = fs.readdirSync(procDir).filter((n) => /^\d+$/.test(n)); } catch { return []; }
  return names.map(Number).filter((n) => { const f = stat(n); return f && Number(f[1]) === pid && f[2] === pgid; });
}
function killChildren() { for (const c of ownChildren()) { try { process.kill(c); } catch { /* gone */ } } }

export function drain({ exit = (code) => process.exit(code), log = console } = {}) {
  if (draining) return;
  const leave = exit;
  exit = (code) => { if (supervised) killChildren(); return leave(code); };
  draining = true;
  paused = true;
  waiting = [];
  log.log?.('[lifecycle] stepping back for a new worker');
  // Stop taking connections, but not http.Server#close(): it also cuts idle keep-alive connections, and a proxy
  // (Cloudflare Tunnel) that sends a request on one just as it closes shows a 502. Each connection ends after
  // its next response instead ("Connection: close"), or when it times out idle (KEEP_ALIVE_SECONDS).
  if (server?.listening) net.Server.prototype.close.call(server);
  for (const res of responses) if (eventStream(res)) res.end();
  for (const { fn, afterMs } of drainHooks.splice(0)) {
    const run = () => { try { fn(); } catch (e) { log.warn?.(`[lifecycle] ${e.message}`); } };
    if (afterMs > 0) timerApi.realTimeout(run, afterMs).unref?.(); else run();
  }
  const started = Date.now();
  const sweep = () => {
    if (sockets.size === 0) { log.log?.('[lifecycle] last connection closed, exiting'); return exit(0); }
    if (Date.now() - started >= DRAIN_MAX_MS) {
      log.log?.(`[lifecycle] ${sockets.size} connection(s) still open after ${Math.round(DRAIN_MAX_MS / 60000)} min, exiting`);
      for (const s of sockets) s.destroy();
      return exit(0);
    }
    const t = timerApi.realTimeout(sweep, IDLE_SWEEP_MS);
    t.unref?.();
  };
  sweep();
}

// The real setTimeout, for the drain sweep itself (it must run while everything else holds still).
const timerApi = { realTimeout: globalThis.setTimeout };

// The HTTP server: connections are counted so a draining worker knows when it's done.
export function attach(httpServer) {
  server = httpServer;
  httpServer.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
}

export function status() {
  return { supervised, paused, draining, responses: responses.size, connections: sockets.size, waiting: waiting.length };
}

// For tests: back to a clean state.
export function reset() {
  paused = false; draining = false; waiting = []; drainHooks.length = 0; responses.clear(); sockets.clear(); server = null;
}

if (supervised) {
  patchTimers();
  process.on('message', (msg) => {
    if (msg?.lilin === 'pause') pause();
    else if (msg?.lilin === 'resume') resume();
    else if (msg?.lilin === 'drain') drain();
  });
}
