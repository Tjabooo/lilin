#!/usr/bin/env node
// Maintenance mode: while Lilin is stopped on purpose, a tiny stand-in answers on Lilin's port so visitors see
// "Scheduled maintenance" (public/offline.html, with your note and when it's back) instead of a gateway error.
//
//   node maintenance.js on [--note TEXT] [--until 18:30|2h|45m|ISO]   stop Lilin, start the stand-in (systemd user service)
//   node maintenance.js owners [--note TEXT] [--until ...]             Lilin runs, but only owners get in (src/owners-only.js)
//   node maintenance.js off                                            end either mode: Lilin back on for everyone
//   node maintenance.js serve [--note TEXT] [--until ...]              run the stand-in in this terminal (any setup)
//   Extra options for on/owners/serve: --note-sv TEXT (the note in Swedish), --closed ("Closed for now" instead of
//   "Scheduled maintenance", for a long break with no date). owners --everyone: owners are shut out too (nobody gets in);
//   add --allow 1,2 to still let those account ids in (sign-in then works from the home network only). They use it
//   privately (src/private-mode.js); --delete-finished also deletes what they finish. `off` clears their watch log
//   from the private days, so nothing shows once Lilin opens again.
//
// The stand-in answers /api/health and every other /api/* with 503 {"status":"maintenance", ...}; offline.html
// reads that, and the apps' service worker shows its stored copy of the same page. No dependencies.
import './src/env.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { APP_DIR } from './src/env.js';
import { DATA_DIR } from './src/paths.js';
import { closedPage, visitorLang, CLOSED_STATUS, stalePagePoll } from './src/owners-only.js';
import { createClosedNotify } from './src/closed-notify.js';

const UNIT = 'lilin.service';
const STAND_IN = 'lilin-maintenance';
const OWNERS_ONLY = path.join(DATA_DIR, 'owners-only.json');
const PUBLIC = path.join(APP_DIR, 'public');
// Files the maintenance page itself needs. Everything else gets the page (or JSON under /api/).
const FILES = {
  '/offline.html': 'text/html; charset=utf-8',
  '/closed.html': 'text/html; charset=utf-8',
  '/fonts/bricolage-grotesque-latin.woff2': 'font/woff2',
  '/favicon.svg': 'image/svg+xml',
  '/icon-192.png': 'image/png',
  '/apple-touch-icon.png': 'image/png',
};

// "18:30" = the next 18:30, "2h"/"45m" = from now, anything else is handed to Date.
export function parseUntil(text, now = new Date()) {
  const s = String(text || '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{1,2})[:.](\d{2})$/);
  if (m) {
    const d = new Date(now);
    d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (d <= now) d.setDate(d.getDate() + 1);
    return d;
  }
  m = s.match(/^(\d+(?:\.\d+)?)\s*(m|min|h|hr|d)$/i);
  if (m) {
    const unit = { m: 60e3, min: 60e3, h: 3600e3, hr: 3600e3, d: 86400e3 }[m[2].toLowerCase()];
    return new Date(now.getTime() + Number(m[1]) * unit);
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new Error(`--until: can't read "${s}" (use 18:30, 2h, 45m or a date)`);
  return d;
}

export function parseArgs(argv) {
  const out = { command: argv[0] || 'help', note: '', noteSv: '', closed: false, everyone: false, allow: [], deleteFinished: false, until: null };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--note') out.note = argv[++i] ?? '';
    else if (a === '--note-sv') out.noteSv = argv[++i] ?? '';
    else if (a === '--closed') out.closed = true;
    else if (a === '--everyone') out.everyone = true;
    else if (a === '--delete-finished') out.deleteFinished = true;
    else if (a === '--allow') out.allow = String(argv[++i] ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
    else if (a === '--until') out.until = parseUntil(argv[++i]);
    else throw new Error(`Unknown option ${a}`);
  }
  return out;
}

// The stand-in server. Returns the http.Server (tests listen on port 0).
export function createServer({ note = '', noteSv = '', closed = false, until = null, since = new Date(), publicDir = PUBLIC, notify = null } = {}) {
  const signups = notify || createClosedNotify({
    file: path.join(DATA_DIR, 'closed-notify.json'),
    backupRoots: String(process.env.CLOSED_NOTIFY_BACKUPS || '').split(',').map((d) => d.trim()).filter(Boolean),
  });
  const body = JSON.stringify({ status: 'maintenance', kind: closed ? 'closed' : 'maintenance', note, note_sv: noteSv, until: until ? until.toISOString() : null, since: since.toISOString() });
  const retryAfter = () => String(until ? Math.max(30, Math.min(3600, Math.round((until - Date.now()) / 1000))) : 300);
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const head = { 'Cache-Control': 'no-store', 'Retry-After': retryAfter(), 'X-Lilin-Maintenance': '1' };
    if (url.pathname in FILES && url.pathname !== '/offline.html' && url.pathname !== '/closed.html') {
      fs.readFile(path.join(publicDir, url.pathname), (err, data) => {
        if (err) { res.writeHead(404, head); res.end(); return; }
        res.writeHead(200, { 'Content-Type': FILES[url.pathname], 'Cache-Control': 'no-cache' });
        res.end(req.method === 'HEAD' ? undefined : data);
      });
      return;
    }
    if (closed && url.pathname === '/api/closed/notify') { signups.handle(req, res); return; }
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/c/')) {
      res.writeHead(closed && stalePagePoll(url) ? CLOSED_STATUS : 503, { ...head, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    if (closed) {
      fs.readFile(path.join(publicDir, 'closed.html'), 'utf8', (err, data) => {
        res.writeHead(CLOSED_STATUS, { ...head, 'X-Lilin-Closed': '1', 'Content-Type': 'text/html; charset=utf-8' });
        const lang = visitorLang(req);
        res.end(req.method === 'HEAD' ? undefined : (err ? String((lang === 'sv' && noteSv) || note || '') : closedPage(data, { note, note_sv: noteSv }, lang)));
      });
      return;
    }
    fs.readFile(path.join(publicDir, 'offline.html'), (err, data) => {
      res.writeHead(503, { ...head, 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : (err ? 'Lilin is down for maintenance.' : data));
    });
  });
}

function serve({ note, noteSv, closed, until }) {
  const port = process.env.PORT?.trim() === '0' ? 0 : Number(process.env.PORT) || 8080;
  const host = process.env.HOST || '0.0.0.0';
  const server = createServer({ note, noteSv, closed, until });
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is taken: stop Lilin first.` : e.message);
    process.exit(1);
  });
  server.listen(port, host, () => {
    console.log(`Maintenance page on http://${host}:${server.address().port}${until ? ` (back around ${until.toLocaleString()})` : ''}`);
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
}

const run = (cmd, { quiet = false } = {}) => {
  const r = spawnSync(cmd[0], cmd.slice(1), { stdio: quiet ? 'ignore' : 'inherit' });
  return r.status === 0;
};
const userUnit = () => process.platform === 'linux' && run(['systemctl', '--user', 'cat', UNIT], { quiet: true });

function on({ note, noteSv, closed, until }) {
  const args = ['serve', ...(note ? ['--note', note] : []), ...(noteSv ? ['--note-sv', noteSv] : []), ...(closed ? ['--closed'] : []), ...(until ? ['--until', until.toISOString()] : [])];
  if (!userUnit()) {
    console.log('Lilin isn\'t a systemd user service here. Stop Lilin your usual way, then run:');
    console.log(`  node maintenance.js ${args.map((a) => JSON.stringify(a)).join(' ')}`);
    return 1;
  }
  run(['systemctl', '--user', 'reset-failed', `${STAND_IN}.service`], { quiet: true });
  if (!run(['systemctl', '--user', 'stop', UNIT])) return 1;
  const ok = run(['systemd-run', '--user', `--unit=${STAND_IN}`, `--working-directory=${APP_DIR}`, '--collect', '--quiet',
    process.execPath, path.join(APP_DIR, 'maintenance.js'), ...args]);
  if (!ok) { run(['systemctl', '--user', 'start', UNIT]); console.error('The maintenance page did not start: Lilin is back on.'); return 1; }
  console.log(`Lilin is stopped and the maintenance page is up. End it with: node maintenance.js off`);
  return 0;
}

// Owners only: the flag file is read by Lilin on every request, so a running Lilin switches without a restart.
function owners({ note, noteSv, closed, everyone, allow = [], deleteFinished = false, until }) {
  // Private mode keeps the day it began across later `owners` runs (a new note), so `off` clears all of it.
  let privateSince = null;
  try { const prev = JSON.parse(fs.readFileSync(OWNERS_ONLY, 'utf8')); if (prev?.allow?.length) privateSince = prev.privateSince || prev.since || null; } catch { /* first time */ }
  if (everyone && allow.length && !privateSince) privateSince = new Date().toISOString();
  fs.writeFileSync(OWNERS_ONLY, JSON.stringify({ kind: closed ? 'closed' : 'maintenance', ...(everyone ? { everyone: true } : {}), ...(everyone && allow.length ? { allow } : {}), ...(everyone && allow.length && deleteFinished ? { deleteFinished: true } : {}), ...(everyone && allow.length ? { privateSince } : {}), note, note_sv: noteSv, until: until ? until.toISOString() : null, since: new Date().toISOString() }, null, 2) + '\n');
  if (!userUnit()) { console.log('Owners-only is on. Start Lilin your usual way if it isn\'t running.'); return 0; }
  run(['systemctl', '--user', 'stop', `${STAND_IN}.service`], { quiet: true });
  if (!run(['systemctl', '--user', 'is-active', '--quiet', UNIT], { quiet: true }) && !run(['systemctl', '--user', 'start', UNIT])) return 1;
  console.log(everyone ? 'Lilin keeps running but nobody gets in, owners included. End it with: node maintenance.js off'
    : 'Lilin is on for its owners only; everyone else sees the maintenance page. End it with: node maintenance.js off');
  return 0;
}

// Private mode ended: the allowed accounts' watch log from those days goes (it would show on profiles and Friends).
export function forgetPrivateDays(state, dbFile = path.join(DATA_DIR, '.lilin.db')) {
  const ids = Array.isArray(state?.allow) ? state.allow.map(Number).filter(Number.isInteger) : [];
  const since = Date.parse(state?.privateSince || state?.since || '');
  if (!state?.everyone || !ids.length || !Number.isFinite(since) || !fs.existsSync(dbFile)) return 0;
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(dbFile);
  try {
    const r = db.prepare(`DELETE FROM watch_log WHERE user_id IN (${ids.map(() => '?').join(',')}) AND first_at >= ?`).run(...ids, since);
    return Number(r.changes) || 0;
  } finally { db.close(); }
}

function off() {
  const wasOwnersOnly = fs.existsSync(OWNERS_ONLY);
  if (wasOwnersOnly) {
    try {
      const n = forgetPrivateDays(JSON.parse(fs.readFileSync(OWNERS_ONLY, 'utf8')));
      if (n) console.log(`Cleared ${n} watch log row(s) from the private days.`);
    } catch (e) { console.error(`Couldn't clear the private days' watch log: ${e.message}`); }
  }
  fs.rmSync(OWNERS_ONLY, { force: true });
  if (!userUnit()) { console.log('Stop the maintenance page (Ctrl+C where it runs), then start Lilin your usual way.'); return 1; }
  run(['systemctl', '--user', 'stop', `${STAND_IN}.service`], { quiet: true });
  if (!run(['systemctl', '--user', 'is-active', '--quiet', UNIT], { quiet: true }) && !run(['systemctl', '--user', 'start', UNIT])) return 1;
  console.log(wasOwnersOnly ? 'Owners-only ended: Lilin is open to everyone again.' : 'Maintenance page stopped, Lilin started.');
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('maintenance.js')) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.command === 'serve') serve(opts);
    else if (opts.command === 'on') process.exitCode = on(opts);
    else if (opts.command === 'owners') process.exitCode = owners(opts);
    else if (opts.command === 'off') process.exitCode = off();
    else { console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 13).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); }
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}
