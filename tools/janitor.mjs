#!/usr/bin/env node
// Lilin's nightly janitor: Cloudflare Access seats, the quarantine folder, broken videos, the subtitle doctor and rough nights
// (what each part does: src/janitor.js). Run it from a nightly scheduled task, e.g. on Windows
// scripts/windows/install-janitor-task.ps1, or cron: `0 5 * * * cd /opt/lilin && node tools/janitor.mjs`.
//
//   node tools/janitor.mjs              do it, write the report, send the summary when something needs attention
//   node tools/janitor.mjs --dry-run    change nothing (no seats freed, nothing deleted, no state saved, nothing sent)
//   --only seats,quarantine,sweep,subdoctor,pulse    run only these parts
//   --sweep-max N                       check at most N videos this run (default JANITOR_SWEEP_MAX_FILES, 1500)
//   --no-notify                         don't send the summary
//
// Settings (.env, all optional): JANITOR_SEATS_MAX (45), JANITOR_SEAT_IDLE_DAYS (15), JANITOR_QUARANTINE_DIR,
// JANITOR_QUARANTINE_DAYS (14), JANITOR_SWEEP (on), JANITOR_SWEEP_DIRS (MEDIA_DIR), JANITOR_SWEEP_MAX_FILES (1500),
// JANITOR_SWEEP_MINUTES (15), JANITOR_STATE_DIR (CACHE_DIR/janitor), JANITOR_NOTIFY_CMD: a command that gets the
// summary on its standard input (e.g. a chat bot's "post -" command, `mail -s Lilin you@example.com`).
// Reports: <state dir>/reports/YYYY-MM-DD.txt, the last 30 kept.
import '../src/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { DATA_DIR, CACHE_DIR } from '../src/paths.js';
import * as janitor from '../src/janitor.js';
import { sessionFromRow } from '../src/pulse-rules.js';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const dryRun = flag('--dry-run');
const only = value('--only')?.split(',').map((s) => s.trim());
const wants = (part) => !only || only.includes(part);
const cfg = janitor.settings(process.env, { dataDir: DATA_DIR, cacheDir: CACHE_DIR });
const sweepMax = value('--sweep-max') != null ? Number(value('--sweep-max')) : cfg.sweepMaxFiles;

// The database, read-only (the server may be running).
function openDb() {
  const emitWarning = process.emitWarning;
  process.emitWarning = (w, ...rest) => (/SQLite/.test(String(w?.message || w)) ? undefined : emitWarning.call(process, w, ...rest));
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  process.emitWarning = emitWarning;
  return new DatabaseSync(path.join(DATA_DIR, '.lilin.db'), { readOnly: true });
}
// The identities with a Lilin account.
async function knownEmails() {
  const db = openDb();
  try { return db.prepare('SELECT email FROM users').all().map((r) => String(r.email).toLowerCase()); } finally { db.close(); }
}
// Pulse: the playback sessions the web player reported that were heard from since `since`, with each person's name.
function pulseSessions(since) {
  const db = openDb();
  try {
    return db.prepare('SELECT p.*, u.name AS person FROM playback_health p LEFT JOIN users u ON u.id = p.user_id WHERE p.updated >= ? ORDER BY p.started').all(since)
      .map((r) => ({ ...sessionFromRow(r), name: r.person || null }));
  } finally { db.close(); }
}

// One run at a time (a slow sweep must not overlap the next night's).
fs.mkdirSync(cfg.stateDir, { recursive: true });
const lockFile = path.join(cfg.stateDir, '.lock');
try {
  fs.writeFileSync(lockFile, String(process.pid), { flag: 'wx' });
} catch {
  const pid = Number(fs.readFileSync(lockFile, 'utf8'));
  let alive = false;
  try { process.kill(pid, 0); alive = true; } catch { /* stale */ }
  if (alive) { console.log(`janitor: already running (pid ${pid})`); process.exit(0); }
  fs.writeFileSync(lockFile, String(process.pid));
}
const unlock = () => { try { fs.rmSync(lockFile); } catch { /* gone */ } };

const stateFile = path.join(cfg.stateDir, 'state.json');
let state = {};
try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { /* first run */ }

const started = Date.now();
const parts = [];
const run = async (name, fn) => {
  if (!wants(name)) return;
  try { parts.push(await fn()); } catch (e) { parts.push({ lines: [], alerts: [`${name}: failed (${e.message})`] }); }
};
try {
  await run('seats', () => janitor.seats({ cfg, knownEmails, dryRun }));
  await run('quarantine', () => janitor.quarantine({ cfg, state, dryRun }));
  await run('subdoctor', () => janitor.subdoctor({ cfg, state, dryRun }));
  await run('pulse', () => janitor.pulse({ state, sessions: pulseSessions, dryRun }));
  await run('sweep', () => janitor.sweep({ cfg, state, dryRun, maxFiles: sweepMax }));
  if (!dryRun) {
    state.lastRun = started;
    fs.writeFileSync(`${stateFile}.tmp`, JSON.stringify(state));
    fs.renameSync(`${stateFile}.tmp`, stateFile);
  }
} finally {
  unlock();
}

const alerts = parts.flatMap((p) => p.alerts);
const stamp = new Date(started);
const day = `${stamp.getFullYear()}-${String(stamp.getMonth() + 1).padStart(2, '0')}-${String(stamp.getDate()).padStart(2, '0')}`;
const report = [
  `Lilin janitor ${stamp.toString().slice(0, 24)}${dryRun ? ' (dry run: nothing changed)' : ''}, ${Math.round((Date.now() - started) / 1000)} s`,
  '', ...parts.flatMap((p) => p.lines), '',
  alerts.length ? 'Needs a look / done tonight:' : 'Nothing to report.', ...alerts.map((a) => `- ${a}`),
].join('\n');
console.log(report);
if (!dryRun) {
  const dir = path.join(cfg.stateDir, 'reports');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${day}.txt`), `${report}\n`);
  for (const old of fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.txt$/.test(f)).sort().slice(0, -30)) fs.rmSync(path.join(dir, old), { force: true });
}

// The summary: only on nights when something happened or needs the owner.
if (alerts.length) {
  const summary = [`Lilin janitor, ${day}:`, ...alerts.map((a) => `- ${a}`)].join('\n').slice(0, 1900);
  if (dryRun || flag('--no-notify') || !cfg.notifyCmd) {
    console.log(`\n(summary not sent${cfg.notifyCmd ? '' : ': JANITOR_NOTIFY_CMD is not set'})`);
  } else {
    const code = await new Promise((resolve) => {
      // UTF-8 for Python-based senders, which otherwise read a Windows pipe in the ANSI code page
      const child = spawn(cfg.notifyCmd, { shell: true, stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
      child.on('error', () => resolve(-1));
      child.on('exit', resolve);
      child.stdin.end(summary);
    });
    console.log(code === 0 ? '\nsummary sent' : `\nsending the summary failed (exit ${code})`);
  }
}
