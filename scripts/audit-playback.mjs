// Read-only Pulse summary. Optional ISO timestamps bound the start of each sitting, [from, to).
// Omit both for the last seven days. Only known categories and aggregate numbers leave this script.
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { DATA_DIR } from '../src/paths.js';
import { DAY, DEVICES, RULES, SOURCES, STREAM_TYPES } from '../src/pulse-rules.js';

function timings(ms) {
  ms.sort((a, b) => a - b);
  const rank = q => ms[Math.ceil(q * ms.length) - 1] ?? null;
  return { n: ms.length, p50Ms: rank(0.5), p95Ms: rank(0.95) };
}

function add(groups, key, r, records = 1) {
  const g = groups[key] ??= { records: 0, starts: [], waitedWithoutFrame: 0, interrupted: 0, stalls: 0, stallMs: 0, fatal: 0 };
  g.records += records;
  if (Number.isFinite(r.start_ms)) g.starts.push(r.start_ms);
  else if (r.waited_ms >= RULES.leftEarlyMs) g.waitedWithoutFrame++;
  if (r.stalls > 0) g.interrupted++;
  g.stalls += Number(r.stalls) || 0;
  g.stallMs += Number(r.stall_ms) || 0;
  if (r.fatal) g.fatal++;
}

// A sitting on a live stream counts under the type its first frame came from ("original": it began on the file and
// was switched), its stalls under the type that was playing when they happened. "unknown": the player didn't say
// (pages from before 2026-12-20 sent no type; until 2026-12-21 the 1080/720/480 streams and switches weren't named).
function addStream(groups, observations, r) {
  const type = STREAM_TYPES.includes(observations?.stream) ? observations.stream : null;
  if (r.source !== 'stream' && !type) return;
  const split = STREAM_TYPES.filter(key => type && Array.isArray(observations.stalls?.[key])).map(key => [key, observations.stalls[key]]);
  add(groups, type || 'unknown', split.length ? { ...r, stalls: 0, stall_ms: 0 } : r);
  for (const [key, [stalls, stallMs]] of split) {
    if (key !== type) add(groups, key, {}, 0);
    groups[key].interrupted++;
    groups[key].stalls += Number(stalls) || 0;
    groups[key].stallMs += Number(stallMs) || 0;
  }
}

function report(db, from, to) {
  const sources = {}, devices = {}, stream = {};
  const steps = ['open', 'bytes', 'probe', 'lead', 'fragment', 'frame'];
  const stages = Object.fromEntries(steps.map(key => [key, []]));
  const rows = db.prepare(`SELECT source, device, start_ms, waited_ms, stalls, stall_ms, fatal, startup
    FROM playback_health WHERE started >= ? AND started < ?`);
  for (const r of rows.iterate(from, to)) {
    add(sources, SOURCES.includes(r.source) ? r.source : 'other', r);
    add(devices, DEVICES.includes(r.device) ? r.device : 'other', r);
    let observations;
    try { observations = JSON.parse(r.startup); } catch { /* incomplete data still counts in the totals */ }
    addStream(stream, observations, r);
    if (r.source !== 'partial' || !observations) continue;
    // Pair within a sitting. Missing means unobserved (e.g. native HLS), never a zero-duration stage.
    let previous = 0;
    for (const key of steps) {
      const current = key === 'frame' ? r.start_ms : observations[key];
      if (Number.isFinite(previous) && previous >= 0 && Number.isFinite(current) && current >= previous) stages[key].push(current - previous);
      previous = current;
    }
  }
  for (const groups of [sources, devices, stream]) {
    for (const group of Object.values(groups)) group.starts = timings(group.starts);
  }
  for (const key of steps) stages[key] = timings(stages[key]);
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), sources, devices, stream, stages };
}

const [start, end, extra] = process.argv.slice(2);
const to = end === undefined ? Date.now() : Date.parse(end);
const from = start === undefined ? to - 7 * DAY : Date.parse(start);
if (!(from < to) || extra !== undefined) {
  console.error('Use node scripts/audit-playback.mjs [from [to]] with increasing ISO timestamps.');
  process.exitCode = 1;
} else {
  try {
    const db = new DatabaseSync(path.join(DATA_DIR, '.lilin.db'), { readOnly: true });
    try { console.log(JSON.stringify(report(db, from, to))); }
    finally { db.close(); }
  } catch {
    console.error('Playback summary unavailable. Check the data directory and Pulse schema.');
    process.exitCode = 1;
  }
}
