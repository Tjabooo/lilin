// Disk forecast: "Full in about 23 days at this week's rate", next to the Media drive in House and on Storage.
// Nothing kept the drives' free space over time before (house.js reads it when asked; load.js watches how busy the
// drives are, not how full), so once an hour the used and total bytes of each folder's drive go into table
// disk_usage in .lilin.db (90 days kept). The forecast is a straight line through the last week's readings.
import fs from 'node:fs';
import { database } from './accounts.js';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const KEEP_MS = 90 * DAY;
const FRESH_MS = 50 * 60 * 1000;    // a restart within the hour doesn't add a second reading
export const WINDOW_MS = 7 * DAY;   // "this week's rate"
export const MIN_SPAN_MS = DAY;     // less history than a day says nothing about a rate
const MIN_SAMPLES = 6;
const STEADY_DAYS = 730;            // full in more than two years = not filling up
const db = () => database();

// samples: [{ at, used, size }] (bytes). →
//   { state: 'learning' }                                  not enough readings yet
//   { state: 'steady', perDay, spanDays }                  shrinking, level, or years away
//   { state: 'filling', days, perDay, spanDays }           days until full at the rate of the readings
// The rate is the least-squares slope through the last 7 days of readings: one big delete or one big download
// doesn't swing it the way "first reading to last" would. spanDays says how much history it rests on.
export function forecast(samples, now = Date.now(), currentSize = null) {
  const list = (samples || []).filter((s) => s && s.at > now - WINDOW_MS && s.at <= now && Number.isFinite(s.used) && s.size > 0).sort((a, b) => a.at - b.at);
  // Labels follow folders across drive changes. Only fit the latest uninterrupted capacity,
  // even when a folder moves back to a drive it used earlier. Keep the historical rows.
  const size = currentSize ?? list.at(-1)?.size;
  const boundary = list.findLastIndex((s) => s.size !== size);
  if (boundary >= 0) list.splice(0, boundary + 1);
  if (list.length < MIN_SAMPLES || list.at(-1).at - list[0].at < MIN_SPAN_MS) return { state: 'learning' };
  const n = list.length;
  const t0 = list[0].at;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const s of list) {
    const x = (s.at - t0) / DAY;
    sx += x; sy += s.used; sxx += x * x; sxy += x * s.used;
  }
  const spread = n * sxx - sx * sx;
  const perDay = spread > 0 ? (n * sxy - sx * sy) / spread : 0; // bytes a day
  const last = list.at(-1);
  const free = Math.max(0, last.size - last.used);
  const spanDays = Math.round(((last.at - t0) / DAY) * 10) / 10;
  if (!(perDay > 0) || free / perDay > STEADY_DAYS) return { state: 'steady', perDay: Math.round(perDay), spanDays };
  return { state: 'filling', days: Math.round((free / perDay) * 10) / 10, perDay: Math.round(perDay), spanDays };
}

// ---------- the hourly readings ----------
let dirs = [];     // [{ label, dir }]: the same folders House shows (Media, Clips)
let timer = null;

export function initDiskForecast({ dirs: list = [], sample = true } = {}) {
  dirs = list.filter((d) => d?.label && d?.dir);
  db().exec(`
    CREATE TABLE IF NOT EXISTS disk_usage (
      label TEXT NOT NULL,
      at INTEGER NOT NULL,
      used INTEGER NOT NULL,
      size INTEGER NOT NULL,
      PRIMARY KEY (label, at)
    );
  `);
  clearInterval(timer);
  timer = null;
  if (!sample || !dirs.length) return;
  // a moment after start-up, then every hour; short-lived servers (tests) never get that far
  setTimeout(() => sampleDisks().catch(() => {}), 15000).unref();
  timer = setInterval(() => sampleDisks().catch(() => {}), HOUR);
  timer.unref();
}

async function usage(dir) {
  try {
    const s = await fs.promises.statfs(dir);
    const size = s.blocks * s.bsize;
    return size > 0 ? { size, used: size - s.bavail * s.bsize } : null;
  } catch { return null; }
}

export function record(label, { at, used, size }) {
  db().prepare('INSERT OR REPLACE INTO disk_usage (label, at, used, size) VALUES (?, ?, ?, ?)').run(String(label), Math.round(at), Math.round(used), Math.round(size));
}

export async function sampleDisks(now = Date.now()) {
  for (const { label, dir, onSample } of dirs) {
    const last = db().prepare('SELECT MAX(at) AS at FROM disk_usage WHERE label = ?').get(label)?.at || 0;
    if (now - last < FRESH_MS) continue;
    const u = await usage(dir);
    if (!u) continue;
    record(label, { at: now, ...u });
    try { await onSample?.(dir); } catch { /* optional diagnostics must not stop later readings */ }
  }
  db().prepare('DELETE FROM disk_usage WHERE at < ?').run(now - KEEP_MS);
}

export function forecastFor(label, now = Date.now(), currentSize = null) {
  if (!db()) return { state: 'learning' };
  return forecast(db().prepare('SELECT at, used, size FROM disk_usage WHERE label = ? AND at > ? ORDER BY at').all(String(label), now - WINDOW_MS), now, currentSize);
}

// House's drives ([{ label, size, used, … }]) with a forecast on each one that has readings.
export function withForecasts(disks, now = Date.now()) {
  return (disks || []).map((d) => (d?.label && dirs.some((x) => x.label === d.label) ? { ...d, forecast: forecastFor(d.label, now, d.size) } : d));
}

// The first folder's drive (Media) as it is now, for the Storage page. null without a media folder.
export async function mainDisk(now = Date.now()) {
  const d = dirs[0];
  if (!d) return null;
  const u = await usage(d.dir);
  return u ? { label: d.label, ...u, forecast: forecastFor(d.label, now, u.size) } : null;
}
