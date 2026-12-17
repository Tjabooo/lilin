// Runs Lilin so it can be updated live: `node supervisor.js` instead of `node server.js`.
//
// This process holds the port and runs the server itself in a worker process. An update (SIGUSR2, or
// `systemctl reload` with the unit from setup.js) starts a new worker on the updated code next to the running
// one. The old worker pauses its background work while the new one starts, then stops taking new connections
// and finishes what it is serving (a film keeps streaming until it ends) before it exits; see src/lifecycle.js.
// There is no moment without a server, so nobody gets an error page or a cut stream. If the new worker fails to
// start, the old one simply carries on.
//
// A worker that crashes is replaced (after a short wait if it keeps crashing). SIGTERM/SIGINT stop everything.
import { FROM_ENV_FILE } from './src/env.js';
import cluster from 'node:cluster';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = process.env.LILIN_WORKER_SCRIPT ? path.resolve(process.env.LILIN_WORKER_SCRIPT) : path.join(APP_DIR, 'server.js');
const READY_TIMEOUT_MS = Math.max(5, Number(process.env.LILIN_READY_TIMEOUT_SECONDS) || 180) * 1000;
const SETTLE_MS = Math.max(0, Number(process.env.LILIN_SETTLE_SECONDS ?? 5)) * 1000; // new worker must stay up this long
const UPDATE_SIGNAL = 'SIGUSR2';
// Settings that came from .env are dropped from this process once read, so every worker reads .env itself and a
// reload (systemctl --user reload lilin) picks up a changed .env. Real environment settings are kept.
for (const key of FROM_ENV_FILE) delete process.env[key];

const log = (msg) => console.log(`[supervisor] ${msg}`);
cluster.setupPrimary({ exec: SCRIPT });

let current = null;  // the worker taking new connections
let starting = null; // a new worker that isn't answering yet
let again = false;   // an update asked for while one was already starting
let stopping = false;
let crashes = [];

function fork(reason) {
  const worker = cluster.fork({ LILIN_SUPERVISED: '1' });
  log(`worker ${worker.process.pid} starting (${reason})`);
  return worker;
}

function listening(worker) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(new Error(`not answering after ${READY_TIMEOUT_MS / 1000} s`)), READY_TIMEOUT_MS);
    const onListen = (w) => { if (w === worker) done(null); };
    const onExit = (w, code, signal) => { if (w === worker) done(new Error(`exited during start-up (${signal || `code ${code}`})`)); };
    function done(err) {
      clearTimeout(timer);
      cluster.off('listening', onListen);
      cluster.off('exit', onExit);
      if (err) reject(err); else resolve();
    }
    cluster.on('listening', onListen);
    cluster.on('exit', onExit);
  });
}

const alive = (w) => w && !w.isDead();
const send = (w, lilin) => { try { if (alive(w)) w.send({ lilin }); } catch { /* gone */ } };

async function start() {
  current = fork('first start');
  try { await listening(current); log(`worker ${current.process.pid} answering`); }
  catch (e) { log(`first worker ${e.message}`); }
}

async function update() {
  if (stopping) return;
  if (starting) { again = true; log('update asked for while one is starting: another follows'); return; }
  const old = alive(current) ? current : null;
  send(old, 'pause');
  const next = starting = fork('update');
  try {
    await listening(next);
    if (SETTLE_MS) await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cluster.off('exit', onExit); resolve(); }, SETTLE_MS);
      const onExit = (w, code, signal) => { if (w === next) { clearTimeout(timer); cluster.off('exit', onExit); reject(new Error(`exited right after starting (${signal || `code ${code}`})`)); } };
      cluster.on('exit', onExit);
    });
    current = next;
    send(old, 'drain');
    log(`worker ${next.process.pid} took over${old ? `; ${old.process.pid} finishes what it is serving` : ''}`);
  } catch (e) {
    log(`update failed, worker ${next.process.pid} ${e.message}; ${old ? `${old.process.pid} carries on` : 'no worker running'}`);
    if (alive(next)) next.process.kill('SIGKILL');
    send(old, 'resume');
  } finally {
    starting = null;
  }
  if (again) { again = false; update(); }
}

cluster.on('exit', (worker, code, signal) => {
  if (stopping || worker === starting) return;
  if (worker !== current) { log(`worker ${worker.process.pid} done (${signal || `code ${code}`})`); return; }
  // The worker taking connections died: replace it, more slowly if it keeps happening.
  const now = Date.now();
  crashes = crashes.filter((t) => now - t < 60_000).concat(now);
  const wait = crashes.length > 3 ? 10_000 : 1000;
  log(`worker ${worker.process.pid} stopped (${signal || `code ${code}`}); a new one in ${wait / 1000} s`);
  current = null;
  setTimeout(async () => {
    if (stopping || current) return;
    current = fork('replacing a stopped worker');
    try { await listening(current); log(`worker ${current.process.pid} answering`); } catch (e) { log(`replacement ${e.message}`); }
  }, wait);
});

process.on(UPDATE_SIGNAL, () => { log('update requested'); update(); });
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, () => {
    stopping = true;
    log(`stopping (${sig})`);
    for (const w of Object.values(cluster.workers)) { try { w.process.kill('SIGTERM'); } catch { /* gone */ } }
    const quit = setTimeout(() => process.exit(0), 10_000);
    quit.unref();
    const check = setInterval(() => { if (!Object.keys(cluster.workers).length) process.exit(0); }, 200);
    check.unref();
  });
}

start();
