// Ordinary age-based clean-up, separate from disk-pressure.js. A download goes once it's been on the server for
// over a month (CLEANUP_MIN_AGE_DAYS) and nobody has watched it in the last 30 days (CLEANUP_IDLE_DAYS).
// Shows count as one: an episode stays while anyone has watched any episode of that show in the window, so
// nobody loses the rest of a season they're in the middle of. With CLEANUP_UNOPENED_EPISODES=1 that only covers
// episodes someone has opened and the next few after each viewer's place (as many as keep-ahead fetches): the
// unopened ones further on, or behind everyone, go like any other download, and keep-ahead brings them back as
// people get there. Videos that were on the server before Lilin
// tracked downloads (source 'existing', copied in by hand) are never touched.
//
// "Watched" is the latest of: a saved position (progress.updated_at) and a day of watch time (watch_log.day),
// by anyone. The server runs this every hour (server.js cleanupLibrary) and deletes the files; from a shell:
//   node src/cleanup.js          lists what would go now, and why
//   node src/cleanup.js --run    takes them out of every library now; the running server deletes the files
//                                within ten minutes (it retries a file that's playing)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseName, folderShowTitle } from './release-name.js';
import { mediaFreeTarget, MIN_IDLE_DAYS } from './disk-space.js';
import { WATCHING_DAYS } from './keep-ahead.js';
import { showKey } from './shows.js';

const DAY = 86400000;
const days = (v, fallback) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : fallback; };
export const rules = () => ({
  minAgeDays: days(process.env.CLEANUP_MIN_AGE_DAYS, 30),
  idleDays: Math.max(mediaFreeTarget() ? MIN_IDLE_DAYS : 0, days(process.env.CLEANUP_IDLE_DAYS, 30)),
  // Episodes kept after each viewer's place; null = a watched show keeps everything.
  ahead: process.env.CLEANUP_UNOPENED_EPISODES === '1' ? Math.max(3, Math.min(5, Number(process.env.KEEP_AHEAD_EPISODES) || 0)) : null,
});

// A media key's group: 'show:<name>' for an episode (by the file's name, else its folders'), else the key itself.
export function groupOf(key) {
  const parts = String(key).split('/');
  const parsed = parseName(parts[parts.length - 1], { allowEmpty: true });
  if (parsed.season == null) return key;
  let title = parsed.title;
  for (let i = parts.length - 2; !title && i >= 0 && i >= parts.length - 4; i--) {
    const t = folderShowTitle(parseName(parts[i], { file: false }).title);
    if (t && !/^(season|series|s)\s*\d+$/i.test(t)) title = t;
  }
  const k = showKey(title);
  return k ? `show:${k}` : key;
}

// An episode's place in its show, for sorting; null when the name doesn't say.
function slotOf(key) {
  const p = parseName(String(key).split('/').pop(), { allowEmpty: true });
  return p.season == null || p.episode == null ? null : p.season * 10000 + p.episode;
}

// The episodes a show being watched holds on to: Map(show -> Set(slot)), the next `ahead` ones in the library after
// each viewer's latest episode. A show nobody has a known place in is left out (findStale then keeps all of it).
// places: [{ userId, key, at }], every episode someone really watched, on the disk or not.
export function upNext(videos, places, { now = Date.now(), ahead = 3, group = groupOf } = {}) {
  const latest = new Map();
  for (const p of places) {
    const slot = slotOf(p.key);
    if (slot == null || now - p.at > WATCHING_DAYS * DAY) continue;
    const show = group(p.key), viewers = latest.get(show) || latest.set(show, new Map()).get(show);
    if (!(viewers.get(p.userId)?.at >= p.at)) viewers.set(p.userId, { at: p.at, slot });
  }
  const slots = new Map();
  for (const v of videos) {
    const show = group(v.key), slot = latest.has(show) ? slotOf(v.key) : null;
    if (slot != null) (slots.get(show) || slots.set(show, new Set()).get(show)).add(slot);
  }
  const out = new Map();
  for (const [show, viewers] of latest) {
    const all = [...(slots.get(show) || [])].sort((a, b) => a - b), keep = new Set();
    for (const { slot } of viewers.values()) for (const s of all.filter((x) => x >= slot).slice(0, ahead + (all.includes(slot) ? 1 : 0))) keep.add(s);
    out.set(show, keep);
  }
  return out;
}

// videos: [{ key, addedAt, existing }]; watched: Map(key -> last watched ms), any key (deleted episodes count too).
// next: upNext's map, or null to keep the whole of a show someone watches.
// Returns the videos to delete, oldest first, each with when its group was last watched (0 = never).
export function findStale(videos, watched, { now = Date.now(), minAgeDays = 30, idleDays = 30, group = groupOf, next = null } = {}) {
  const groupMemo = new Map();
  const g = (key) => { if (!groupMemo.has(key)) groupMemo.set(key, group(key)); return groupMemo.get(key); };
  const lastByGroup = new Map();
  for (const [key, at] of watched) {
    const id = g(key);
    if (at > (lastByGroup.get(id) || 0)) lastByGroup.set(id, at);
  }
  const out = [];
  for (const v of videos) {
    if (v.existing || !(now - v.addedAt > minAgeDays * DAY)) continue;
    const last = Math.max(lastByGroup.get(g(v.key)) || 0, watched.get(v.key) || 0);
    const slot = next && !watched.has(v.key) && next.has(g(v.key)) ? slotOf(v.key) : null;
    const spare = slot != null && !next.get(g(v.key)).has(slot); // unopened, and nobody is about to get to it
    if (spare || now - last > idleDays * DAY) out.push({ key: v.key, addedAt: v.addedAt, lastWatched: last });
  }
  return out.sort((a, b) => a.addedAt - b.addedAt);
}

const memo = (fn) => { const m = new Map(); return (k) => { if (!m.has(k)) m.set(k, fn(k)); return m.get(k); }; };

// The rule run against Lilin's database (accounts.js). run: take the stale videos out of every library and
// mark them for deletion. Returns what it found.
export function sweep(accounts, { now = Date.now(), run = false } = {}) {
  const { videos, watched } = accounts.cleanupFacts();
  const { ahead, ...ages } = rules();
  const group = memo(groupOf);
  const next = ahead == null ? null : upNext(videos, accounts.episodePlaces(), { now, ahead, group });
  let stale = findStale(videos, watched, { now, ...ages, group, next });
  // With the reserve's floor (MIN_IDLE_DAYS), films can reach ordinary expiry and parking together.
  // Leave their places to movie-park, even if a film couldn't be identified yet.
  if (mediaFreeTarget() && Number(process.env.MOVIE_PARK_HOURS) > 0 && stale.length) {
    const places = accounts.database().prepare('SELECT 1 FROM progress WHERE ref = ? AND position >= 60 AND position < duration * 0.9 LIMIT 1');
    stale = stale.filter(v => groupOf(v.key) !== v.key || !places.get('m:' + v.key));
  }
  if (run) for (const v of stale) { accounts.removeAll(v.key); accounts.markDeleting(v.key); }
  return stale;
}

// ---------- command line ----------
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await import('./env.js'); // loads .env
  const { DATA_DIR } = await import('./paths.js');
  const accounts = await import('./accounts.js');
  accounts.initAccounts({ dataDir: DATA_DIR, adminEmails: [] });
  const run = process.argv.includes('--run');
  const stale = sweep(accounts, { run });
  const { minAgeDays, idleDays, ahead } = rules();
  const when = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : 'never');
  for (const v of stale) console.log(`${when(v.addedAt)}  watched ${when(v.lastWatched).padEnd(10)}  ${v.key}`);
  console.log(`${stale.length} video${stale.length === 1 ? '' : 's'} older than ${minAgeDays} days, unwatched for ${idleDays} days${ahead == null ? '' : ` (or unopened, past anyone's next ${ahead} episodes)`}`
    + (run ? ': taken out of every library; Lilin deletes the files within ten minutes.' : '. Add --run to delete them.'));
}
