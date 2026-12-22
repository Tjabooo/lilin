// Pulse: playback health, so the owners find out about a bad night before anyone complains (House → Pulse).
// The web player reports how each sitting went (public/pulse-beacon.js → POST /api/pulse/beacon); they are kept in
// table playback_health in .lilin.db for 30 days, one row per sitting (a later beacon of the same sitting replaces
// the earlier one). What counts as smooth, bumpy or rough is in pulse-rules.js; the nightly janitor reads the same
// table for its "Rough nights" (tools/janitor.mjs).
import path from 'node:path';
import { database } from './accounts.js';
import { cleanBeacon, deviceClass, browserName, summarise, sessionFromRow, RULES, DAY } from './pulse-rules.js';
import { readWatches } from './activity-sittings.js';
import { withServer } from './playback-trail.js';

const KEEP_MS = 30 * DAY;
const PRUNE_EVERY_MS = 3600 * 1000;
const PER_MINUTE = 40;        // beacons a person may send in a minute (pause, play, pause… is a handful)
const PER_BEACON = 8;         // sittings in one beacon
const PER_DAY = 500;          // new sittings a person can add in a day (nobody opens that many videos; a script could)
const db = () => database();

let resolveName = null;
let resolveAvatar = null;
let resolveId = null;
let serverAround = null;      // load.js around(): what the server was doing at a moment
let lastPrune = 0;
const recent = new Map();     // identity -> times of their last beacons
const STALL_HOLD_MS = 3 * 60 * 1000; // after a reported stall, background work stays held this long
let stalledAt = 0;            // when an open sitting last reported a new stall

export function initPulse({ nameForUser = null, avatarForUser = null, idForUser = null, around = null } = {}) {
  resolveName = nameForUser; resolveAvatar = avatarForUser; resolveId = idForUser; serverAround = around;
  lastPrune = 0; recent.clear();
  db().exec(`
    CREATE TABLE IF NOT EXISTS playback_health (
      sid TEXT PRIMARY KEY,
      seq INTEGER NOT NULL DEFAULT 0,
      user TEXT NOT NULL,
      user_id INTEGER,
      started INTEGER NOT NULL,
      updated INTEGER NOT NULL,
      title TEXT NOT NULL,
      title_key TEXT,
      device TEXT NOT NULL,
      browser TEXT,
      away INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL,
      height INTEGER,
      start_ms INTEGER,
      waited_ms INTEGER NOT NULL DEFAULT 0,
      stalls INTEGER NOT NULL DEFAULT 0,
      stall_ms INTEGER NOT NULL DEFAULT 0,
      longest_ms INTEGER NOT NULL DEFAULT 0,
      errors INTEGER NOT NULL DEFAULT 0,
      code INTEGER NOT NULL DEFAULT 0,
      fatal INTEGER NOT NULL DEFAULT 0,
      recovered INTEGER NOT NULL DEFAULT 0,
      played INTEGER NOT NULL DEFAULT 0,
      fit INTEGER NOT NULL DEFAULT 0,
      mbps REAL,
      room INTEGER NOT NULL DEFAULT 0,
      live INTEGER NOT NULL DEFAULT 0,
      done INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS playback_health_started ON playback_health(started);
  `);
  // startup: how the first frame came to be. served: the file that was sent. trail: every freeze and choppy stretch, with
  // what the server was doing then (playback-trail.js; tools/why-lag.mjs reads it).
  const columns = db().prepare('PRAGMA table_info(playback_health)').all().map((col) => col.name);
  for (const name of ['startup', 'served', 'trail']) if (!columns.includes(name)) db().exec(`ALTER TABLE playback_health ADD COLUMN ${name} TEXT`);
}

// The same identity Activity logs under (activity.js): the signed-in email, or the home network's shared account.
export const identityOf = (req) => String(req.headers['cf-access-authenticated-user-email'] || '').trim().toLowerCase() || 'Home network';

// Rows older than 30 days go, at most once an hour (called on insert, so a quiet server does no work).
export function prune(now = Date.now()) {
  if (now - lastPrune < PRUNE_EVERY_MS) return 0;
  lastPrune = now;
  return Number(db().prepare('DELETE FROM playback_health WHERE started < ?').run(now - KEEP_MS).changes);
}

// One beacon: { sessions: [record, …] }. Records that make no sense are dropped without a word (the player has
// nothing to do about it). titleOf({ kind, id, about }) names the video like Activity does; fileOf(kind, id) is the
// file it is, so a different file having been sent means a converted copy. → how many rows were written.
export async function accept(req, body, { userId = null, titleOf, fileOf = null, now = Date.now() } = {}) {
  const who = identityOf(req);
  const times = (recent.get(who) || []).filter((at) => now - at < 60000);
  if (times.length >= PER_MINUTE) return 0;
  if (recent.size > 500) recent.clear();
  recent.set(who, [...times, now]);
  const list = Array.isArray(body?.sessions) ? body.sessions.slice(0, PER_BEACON) : [];
  const ua = String(req.headers['user-agent'] || '');
  const away = req.headers['cf-ray'] || req.headers['cf-connecting-ip'] ? 1 : 0;
  const existing = db().prepare('SELECT user, seq, title, started, stalls, trail FROM playback_health WHERE sid = ?');
  let quota = PER_DAY - db().prepare('SELECT COUNT(*) AS n FROM playback_health WHERE started >= ? AND user = ?').get(now - DAY, who).n;
  const put = db().prepare(`INSERT INTO playback_health (sid, seq, user, user_id, started, updated, title, title_key, device, browser, away, source, height,
      start_ms, waited_ms, stalls, stall_ms, longest_ms, errors, code, fatal, recovered, played, fit, mbps, room, live, done, startup, served, trail)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(sid) DO UPDATE SET seq = excluded.seq, updated = excluded.updated, title_key = COALESCE(excluded.title_key, title_key), away = excluded.away,
      source = excluded.source, height = COALESCE(excluded.height, height), start_ms = excluded.start_ms, waited_ms = excluded.waited_ms, stalls = excluded.stalls,
      stall_ms = excluded.stall_ms, longest_ms = excluded.longest_ms, errors = excluded.errors, code = excluded.code, fatal = excluded.fatal,
      recovered = excluded.recovered, played = excluded.played, fit = excluded.fit, mbps = COALESCE(excluded.mbps, mbps), room = excluded.room, live = excluded.live,
      done = excluded.done, startup = COALESCE(excluded.startup, startup),
      served = COALESCE(excluded.served, served), trail = COALESCE(excluded.trail, trail)`);
  let written = 0;
  for (const raw of list) {
    const s = cleanBeacon(raw, now);
    if (!s) continue;
    const old = existing.get(s.sid);
    // Someone else's sitting, or a beacon that left before the one already saved (they can overtake each other).
    if (old && (old.user !== who || s.seq < old.seq)) continue;
    if (!old && quota-- <= 0) continue;
    let title = old?.title || null;
    if (!title) {
      try { title = await titleOf({ kind: s.kind, id: s.id, about: s.about }); } catch { title = null; }
      if (!title) continue;
    }
    let source = s.source;
    if (source === 'direct' && fileOf && s.served && s.id) {
      try { if (path.basename(await fileOf(s.kind, s.id)) !== s.served) source = 'copy'; } catch { /* the file has gone: leave it */ }
    }
    put.run(s.sid, s.seq, who, userId, old?.started ?? s.at, now, String(title).slice(0, 300), s.key, deviceClass(ua, s.touch), browserName(ua), away, source, s.height,
      s.startMs, s.waitedMs, s.stalls, s.stallMs, s.longestMs, s.errors, s.code, s.fatal ? 1 : 0, s.recovered, s.played, s.fit ? 1 : 0, s.mbps,
      s.room ? 1 : 0, s.live ? 1 : 0, s.done ? 1 : 0, s.startup ? JSON.stringify(s.startup) : null,
      s.served || null, trailOf(s, old, who, now));
    written++;
    if (!s.done && s.stalls > (old?.stalls ?? 0)) stalledAt = now;
  }
  if (written) prune(now);
  return written;
}

// The sitting's trail as it is kept: what the player saw, and what this server was doing at each of those moments.
function trailOf(s, old, who, now) {
  if (!s.trail.length) return null;
  let before = [];
  try { before = JSON.parse(old?.trail || '[]'); } catch { /* start over */ }
  return JSON.stringify(withServer(s.trail, { old: before, startedAt: old?.started ?? s.at, now, around: serverAround, upMs: process.uptime() * 1000, account: who }));
}

// Someone's video stalled in the last few minutes (the player reports right after a stall ends): background
// conversions and downloads wait (cold-start.js `behind`), so the disk and the line are theirs. 2026-12-16: tomaskatten's
// Evangelion stalled while Lilin remuxed nine Blu-ray episodes onto the drive he was playing from.
export const recentStall = (now = Date.now()) => now - stalledAt < STALL_HOLD_MS;

// A person's line speed lately (Mbps): the median of the speeds their last 5 measured sittings saw in 30 days, else
// null. server.js viewerOf uses it for a TV, which doesn't measure its own.
export function lastMbps(userId, now = Date.now(), handle = db()) {
  if (!userId) return null;
  try {
    const v = handle.prepare('SELECT mbps FROM playback_health WHERE user_id = ? AND mbps > 0 AND started >= ? ORDER BY started DESC LIMIT 5')
      .all(userId, now - 30 * 24 * 3600 * 1000).map((r) => r.mbps).sort((a, b) => a - b);
    return v.length ? v[Math.floor(v.length / 2)] : null;
  } catch { return null; }
}

// Every sitting since `since`, oldest first, as pulse-rules.js reads them.
export function sessionsSince(since, handle = db()) {
  return handle.prepare('SELECT * FROM playback_health WHERE started >= ? ORDER BY started').all(since).map(sessionFromRow);
}

// Activity (activity.js report): its play, exit and finished lines next to the sittings they belong to
// (activity-sittings.js): how long the picture took, how much was watched, whether it lagged, and which lines aren't an
// end at all. → Map(event → { drop } | { watch, lag, at, meta })
const LINE_LOOKBACK_MS = 12 * 3600 * 1000;
export function watchesFor(events, { stillOn, handle = db() } = {}) {
  if (!events.length) return new Map();
  const times = events.map((e) => e.at);
  const rows = handle.prepare('SELECT * FROM playback_health WHERE started >= ? AND started <= ? AND live = 0')
    .all(times.reduce((a, b) => Math.min(a, b)) - LINE_LOOKBACK_MS, times.reduce((a, b) => Math.max(a, b)) + 60000);
  return readWatches(events, rows.map(sessionFromRow), { stillOn });
}

// What the Pulse page draws. Names and pictures are looked up now (like Activity), so a renamed person reads right.
export function report(now = Date.now()) {
  const out = summarise(sessionsSince(now - 7 * DAY), now);
  const people = new Map();
  const person = (user) => {
    if (!people.has(user)) people.set(user, { name: resolveName?.(user) || String(user).split('@')[0], avatar: resolveAvatar?.(user) || null, uid: resolveId?.(user) ?? null });
    return people.get(user);
  };
  return {
    ...out,
    rules: RULES,
    // sid stays (the page keys its rows by it); the account id and bookkeeping columns don't travel
    sessions: out.sessions.slice(0, 3000).map(({ userId, updated, done, errors, longestMs, severity, served, trail, ...s }) => ({ ...s, rank: severity, ...person(s.user) })), // eslint-disable-line no-unused-vars
  };
}
