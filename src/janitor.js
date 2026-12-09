// Nightly janitor (tools/janitor.mjs runs it, usually from a scheduled task): the routine housekeeping an owner
// would otherwise do by hand. Each part returns { lines, alerts }: lines go in the night's report, alerts are the
// things worth telling the owner about (the summary is only sent when there is at least one).
//
//   seats       Cloudflare Access seats (cf-seats.js): when more than JANITOR_SEATS_MAX are taken, frees the seats
//               of addresses without a Lilin account and of people who haven't signed in for JANITOR_SEAT_IDLE_DAYS.
//   quarantine  JANITOR_QUARANTINE_DIR, where files set aside by hand wait before they're deleted: reports what's
//               there and deletes a dated folder ("...-20261205") holding a MANIFEST.tsv once both are older than
//               JANITOR_QUARANTINE_DAYS. Anything without a manifest or a date is only reported, never deleted.
//   sweep       finds broken videos in the library: a header of zeros, or zeros at many points through the file
//               (what a download that skipped pieces leaves behind). Report only: nothing in the library is moved.
//               Incremental: a file is read again only when its size or time changed; a few reads per file.
//   subdoctor   the subtitle doctor runs inside the server every 30 minutes (subdoctor.js); this only says so when
//               it has stopped finishing rounds, and how its numbers moved since the last night.
//   pulse       rough nights (pulse-rules.js): how playback went since the last run, from what the web player
//               reported. Says who had a rough session and the three worst, so nobody has to complain first.
import fs from 'node:fs';
import path from 'node:path';
import { accessUsers, isSeated, seatsToFree, unseatUsers, seatsConfigured } from './cf-seats.js';
import { roughNights } from './pulse-rules.js';

const DAY = 86400000;
const gb = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(0, Math.round(bytes / 1e6))} MB`);
const days = (ms) => Math.floor(ms / DAY);
const list = (items, max = 12) => (items.length > max ? [...items.slice(0, max), `…and ${items.length - max} more`] : items);
const num = (v, fallback) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : fallback);

// Settings from .env (or the real environment), with defaults.
export function settings(env = process.env, { dataDir, cacheDir } = {}) {
  const split = (v) => String(v || '').split(/[;,]/).map((s) => s.trim()).filter(Boolean);
  return {
    dataDir,
    stateDir: env.JANITOR_STATE_DIR || path.join(cacheDir || dataDir || '.', 'janitor'),
    seatsMax: num(env.JANITOR_SEATS_MAX, 45),
    seatIdleDays: num(env.JANITOR_SEAT_IDLE_DAYS, 15),
    admins: split(env.ADMIN_EMAILS).map((e) => e.toLowerCase()),
    quarantineDir: env.JANITOR_QUARANTINE_DIR || '',
    quarantineDays: num(env.JANITOR_QUARANTINE_DAYS, 14),
    sweep: env.JANITOR_SWEEP !== 'off',
    sweepDirs: split(env.JANITOR_SWEEP_DIRS || env.MEDIA_DIR),
    sweepMaxFiles: num(env.JANITOR_SWEEP_MAX_FILES, 1500),
    sweepMinutes: num(env.JANITOR_SWEEP_MINUTES, 15),
    subdoctor: Boolean(env.MEDIA_DIR && env.OPENSUBTITLES_API_KEY),
    notifyCmd: env.JANITOR_NOTIFY_CMD || '',
  };
}

// ---------- Cloudflare Access seats ----------
// knownEmails(): the identities that have a Lilin account (lower case).
export async function seats({ cfg, knownEmails, dryRun = false, now = Date.now(), api = { accessUsers, unseatUsers } }) {
  const out = { lines: [], alerts: [] };
  if (!seatsConfigured()) return out;
  let users;
  try { users = await api.accessUsers(); } catch (e) {
    out.alerts.push(`Cloudflare seats: couldn't read the Access users (${e.message})`);
    return out;
  }
  const seated = users.filter(isSeated).length;
  out.lines.push(`Cloudflare seats: ${seated} taken of ${users.length} Access users (frees above ${cfg.seatsMax})`);
  if (seated <= cfg.seatsMax) return out;
  try {
    fs.mkdirSync(cfg.stateDir, { recursive: true });
    fs.writeFileSync(path.join(cfg.stateDir, `cf-access-users-${new Date(now).toISOString().slice(0, 10)}.json`), JSON.stringify(users, null, 1));
  } catch { /* the backup is a courtesy */ }
  const known = new Set([...(await knownEmails())].map((e) => String(e).toLowerCase()));
  const pick = seatsToFree(users, { known, keep: cfg.admins, idleDays: cfg.seatIdleDays, now });
  const label = (p) => `${p.email} (${p.reason === 'idle' ? `last sign-in ${Math.floor(p.days)} d ago` : 'no Lilin account'})`;
  if (!pick.length) {
    out.alerts.push(`Cloudflare seats: ${seated} taken, but nobody is idle ${cfg.seatIdleDays}+ days or without an account. New people may be blocked soon.`);
    return out;
  }
  if (dryRun) {
    out.lines.push(`would free ${pick.length}:`, ...list(pick.map(label), 60).map((l) => `  ${l}`));
    return out;
  }
  try {
    const freed = await api.unseatUsers(pick.map((p) => p.user));
    const idle = pick.filter((p) => p.reason === 'idle').length;
    out.alerts.push(`Cloudflare seats: ${seated} were taken, freed ${freed} (${idle} idle ${cfg.seatIdleDays}+ days, ${pick.length - idle} without a Lilin account) → ${seated - freed}`);
    out.lines.push(...pick.map((p) => `  freed ${label(p)}`));
  } catch (e) {
    out.alerts.push(`Cloudflare seats: ${seated} taken, freeing ${pick.length} failed (${e.message})`);
  }
  return out;
}

// ---------- quarantine folder ----------
function treeStats(p) {
  const st = fs.lstatSync(p);
  if (!st.isDirectory()) return { bytes: st.size, files: 1, newest: st.mtimeMs };
  let bytes = 0, files = 0, newest = 0;
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    try {
      const s = treeStats(path.join(p, e.name));
      bytes += s.bytes; files += s.files; newest = Math.max(newest, s.newest);
    } catch { /* gone or unreadable: not counted */ }
  }
  return { bytes, files, newest };
}
// "broken-downloads-20261205" / "x-2026-12-05" → that day (local time), else null.
export function folderDate(name) {
  const m = String(name).match(/(?:^|[^\d])(\d{4})-?(\d{2})-?(\d{2})$/);
  if (!m) return null;
  const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  return Number.isFinite(t) && new Date(t).getDate() === Number(m[3]) ? t : null;
}

// state.quarantine: { name: last time it was in the summary } so the same leftover is mentioned once a week.
export function quarantine({ cfg, state, dryRun = false, now = Date.now() }) {
  const out = { lines: [], alerts: [] };
  const dir = cfg.quarantineDir;
  if (!dir) return out;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) {
    if (e.code !== 'ENOENT') out.lines.push(`Quarantine ${dir}: can't read it (${e.code || e.message})`);
    return out;
  }
  const limit = cfg.quarantineDays * DAY;
  const seen = state.quarantine || {};
  const nextSeen = {};
  const stale = [];
  let total = 0, deleted = 0;
  const rows = [];
  for (const e of entries) {
    const full = path.join(dir, e.name);
    let s;
    try { s = treeStats(full); } catch { continue; }
    total += s.bytes;
    const dated = e.isDirectory() ? folderDate(e.name) : null;
    let manifest = null;
    if (e.isDirectory()) try { manifest = fs.statSync(path.join(full, 'MANIFEST.tsv')); } catch { /* none */ }
    const age = now - (dated ?? s.newest);
    const deletable = Boolean(dated && manifest && now - dated >= limit && now - manifest.mtimeMs >= limit);
    rows.push(`  ${e.name}${e.isDirectory() ? '\\' : ''}  ${gb(s.bytes)}, ${s.files} file${s.files === 1 ? '' : 's'}, ${days(age)} d${manifest ? ', manifest' : ''}`);
    if (deletable) {
      if (dryRun) { rows.push(`    would delete (dated ${days(now - dated)} d ago, with a manifest)`); continue; }
      try {
        fs.rmSync(full, { recursive: true, force: true });
        out.alerts.push(`Quarantine: deleted ${e.name} (${gb(s.bytes)}, ${s.files} files, set aside ${days(now - dated)} days ago)`);
        total -= s.bytes;
        deleted++;
      } catch (err) {
        out.alerts.push(`Quarantine: couldn't delete ${e.name} (${err.code || err.message})`);
      }
      continue;
    }
    if (age >= limit) {
      // old and not deletable: someone has to decide; mention it again a week later
      nextSeen[e.name] = seen[e.name] && now - seen[e.name] < 7 * DAY ? seen[e.name] : now;
      if (nextSeen[e.name] === now) stale.push(`${e.name} (${gb(s.bytes)}, ${days(age)} d${manifest ? '' : ', no manifest'}${e.isDirectory() && !dated ? ', no date in the name' : ''})`);
    }
  }
  if (!dryRun) state.quarantine = nextSeen;
  const left = entries.length - deleted;
  out.lines.unshift(`Quarantine ${dir}: ${gb(total)} in ${left} item${left === 1 ? '' : 's'}`, ...rows);
  if (stale.length) out.alerts.push(`Quarantine: older than ${cfg.quarantineDays} days, left alone (delete by hand, or give the folder a date + MANIFEST.tsv): ${list(stale, 8).join('; ')}`);
  return out;
}

// ---------- broken videos ----------
const VIDEO = /\.(mkv|mp4|m4v|avi|mov|webm|ts|wmv)$/i;
const SKIP_FILE = /\.lilin-tmp\.|\.!qb$|\.part$/i;
const SKIP_DIR = /^(\.|\$RECYCLE\.BIN$|System Volume Information$)/i;
const BLOCK = 65536;
const SAMPLES = 16;
const SAMPLE_MIN_SIZE = 20 * 1024 * 1024;
export const ZERO_SAMPLES_BROKEN = 3; // of 16 evenly spread 64 KB reads: a real video never has whole blocks of zeros
const SETTLE = 30 * 60000;            // written to in the last 30 min: may still be downloading or converting
const ZERO = Buffer.alloc(BLOCK);
const allZero = (buf, n) => n > 0 && buf.subarray(0, n).equals(ZERO.subarray(0, n));

// What's wrong with one video: null (fine), or { why: 'zero-header' | 'zeros', zeros, samples }.
export async function inspectVideo(file, size) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.alloc(BLOCK);
    const { bytesRead } = await fh.read(buf, 0, BLOCK, 0);
    if (allZero(buf, bytesRead)) return { why: 'zero-header' };
    if (size < SAMPLE_MIN_SIZE) return null;
    let zeros = 0;
    for (let i = 1; i <= SAMPLES; i++) {
      const { bytesRead: n } = await fh.read(buf, 0, BLOCK, Math.floor((size * i) / (SAMPLES + 2)));
      if (allZero(buf, n)) zeros++;
    }
    return zeros >= ZERO_SAMPLES_BROKEN ? { why: 'zeros', zeros, samples: SAMPLES } : null;
  } finally {
    await fh.close();
  }
}

async function walk(root, found) {
  let dir;
  try { dir = await fs.promises.opendir(root); } catch { return; }
  for await (const e of dir) {
    const full = path.join(root, e.name);
    if (e.isDirectory()) { if (!SKIP_DIR.test(e.name)) await walk(full, found); }
    else if (e.isFile() && VIDEO.test(e.name) && !SKIP_FILE.test(e.name)) found.push(full);
  }
}

// state.sweep: { file: { sig: "size:mtime", bad: null | {...} } }
export async function sweep({ cfg, state, dryRun = false, now = Date.now(), maxFiles = cfg.sweepMaxFiles, inspect = inspectVideo }) {
  const out = { lines: [], alerts: [] };
  if (!cfg.sweep || !cfg.sweepDirs.length) return out;
  const known = state.sweep || {};
  const next = {};
  const files = [];
  for (const root of cfg.sweepDirs) await walk(root, files);
  const due = [];
  for (const file of files) {
    let st;
    try { st = fs.statSync(file); } catch { continue; }
    const sig = `${st.size}:${Math.round(st.mtimeMs)}`;
    if (known[file]?.sig === sig) { next[file] = known[file]; continue; }
    if (now - st.mtimeMs < SETTLE) continue;
    due.push({ file, sig, size: st.size, mtime: st.mtimeMs });
  }
  due.sort((a, b) => b.mtime - a.mtime); // newest first: that's where fresh damage turns up
  const deadline = Date.now() + cfg.sweepMinutes * 60000;
  const fresh = [];
  let checked = 0, failed = 0;
  for (const d of due) {
    if (checked >= maxFiles || Date.now() > deadline) break;
    let bad;
    try { bad = await inspect(d.file, d.size); } catch { failed++; continue; } // in use or gone: next night
    checked++;
    next[d.file] = { sig: d.sig, bad: bad || null };
    if (bad && !known[d.file]?.bad) fresh.push({ file: d.file, size: d.size, bad });
  }
  const broken = Object.entries(next).filter(([, v]) => v.bad);
  const waiting = due.length - checked - failed;
  out.lines.push(`Broken videos: ${files.length} videos, checked ${checked} new or changed${waiting > 0 ? `, ${waiting} left for the next nights` : ''}${failed ? `, ${failed} unreadable right now` : ''}; ${broken.length} broken in total`);
  const describe = (f, bad, size) => `${f} (${gb(size)}, ${bad.why === 'zero-header' ? 'starts with zeros' : `${bad.zeros}/${bad.samples} samples are zeros`})`;
  for (const [f, v] of broken) out.lines.push(`  ${describe(f, v.bad, Number(v.sig.split(':')[0]))}`);
  if (fresh.length) {
    out.alerts.push(`Broken videos: ${fresh.length} new (report only, nothing moved):\n${list(fresh.map((x) => `• ${describe(x.file, x.bad, x.size)}`)).join('\n')}`);
  }
  if (!dryRun) state.sweep = next;
  return out;
}

// ---------- subtitle doctor ----------
export function subdoctor({ cfg, state, dryRun = false, now = Date.now() }) {
  const out = { lines: [], alerts: [] };
  if (!cfg.subdoctor || !cfg.dataDir) return out;
  const file = path.join(cfg.dataDir, '.lilin-subdoctor.json');
  let st, data;
  try { st = fs.statSync(file); data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
    out.alerts.push('Subtitle doctor: no state file yet (it runs inside the server, 5 minutes after start). Is Lilin running?');
    return out;
  }
  const counts = {};
  for (const v of Object.values(data)) counts[v.status] = (counts[v.status] || 0) + 1;
  const prev = state.subdoctor?.counts || {};
  const delta = (k) => { const d = (counts[k] || 0) - (prev[k] || 0); return state.subdoctor && d ? ` (${d > 0 ? '+' : ''}${d})` : ''; };
  const hours = (now - st.mtimeMs) / 3600000;
  out.lines.push(`Subtitle doctor: last round ${hours.toFixed(1)} h ago; ${Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b)).map((k) => `${counts[k]} ${k}${delta(k)}`).join(', ')}`);
  if (hours > 3) out.alerts.push(`Subtitle doctor: no round finished for ${Math.floor(hours)} h (it should run every 30 minutes). Is Lilin running?`);
  if (!dryRun) state.subdoctor = { counts, at: now };
  return out;
}

// ---------- rough nights (Pulse) ----------
// sessions(since): the sittings the web player reported that were heard from since then (tools/janitor.mjs reads
// table playback_health). The window runs from the last night's run: a day when there wasn't one, three at most.
export function pulse({ state, sessions, dryRun = false, now = Date.now() }) {
  const out = { lines: [], alerts: [] };
  const since = Math.max(state.pulse?.at || now - DAY, now - 3 * DAY);
  let list;
  try { list = sessions(since); } catch { return out; } // no table yet: the server hasn't run with Pulse
  if (!Array.isArray(list)) return out;
  const r = roughNights(list, { since, now });
  out.lines.push(r.line);
  if (r.alert) out.alerts.push(r.alert);
  if (!dryRun) state.pulse = { at: now, sessions: r.sessions, rough: r.rough };
  return out;
}
