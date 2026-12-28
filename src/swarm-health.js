// Is qBittorrent itself cut off right now? Asked before any download is judged dead or too slow (server.js
// slowSwarmRound). A download with no seeders and no data for a while is removed and looked for again, which is right
// when its swarm is dead and wrong when nothing at all can reach the internet: with the torrent tunnel down for half
// an hour (2026-11-15: 25 minutes), or qBittorrent stopped for that long and just started again, every download in
// progress looks exactly like a dead swarm, and each would be removed with the data it already has.
//
// So the waits only count time the session has been online: SwarmClock remembers since when, and starts over after
// every outage (and when Lilin starts, since it can't know how long qBittorrent has been up).
import fs from 'node:fs';

const STALE_MS = 5 * 60 * 1000; // the tunnel's watchdog writes its status every minute: older than this says nothing

// The torrent tunnel, from its watchdog's status file (tools/torrent-vpn, TORRENT_VPN_STATUS): 'up', 'down', or null
// when there's no such file, it can't be read or it's stale (then qBittorrent's own numbers decide).
export async function tunnelState(statusFile, now = Date.now()) {
  if (!statusFile) return null;
  try {
    const st = JSON.parse((await fs.promises.readFile(statusFile, 'utf8')).replace(/^﻿/, ''));
    const at = Date.parse(st.at) || 0;
    if (now - at > STALE_MS) return null;
    return st.tunnel === 'up' ? 'up' : 'down';
  } catch { return null; }
}

// info: /api/v2/transfer/info (null: it didn't answer). torrents: the downloads being looked at. tunnel: tunnelState().
// dhtSeen: DHT has had nodes before (so 0 nodes now means it lost them, not that DHT is switched off).
export function sessionOnline({ info, torrents = [], tunnel = null, dhtSeen = false } = {}) {
  if (tunnel === 'down') return false;
  if (!info) return false;
  if (info.connection_status === 'disconnected') return false;
  const connected = torrents.some((t) => t.dlspeed > 0 || t.num_seeds > 0 || t.num_leechs > 0);
  if (connected) return true; // someone is on the other end
  if (dhtSeen && !(info.dht_nodes > 0)) return false; // not one peer anywhere and the DHT is empty: cut off
  return true;
}

export class SwarmClock {
  constructor(now = Date.now()) { this.since = now; this.dhtSeen = false; }
  // One look at the session. Returns since when it has been online without a break (ms), or null while it's offline.
  see({ info, torrents, tunnel }, now = Date.now()) {
    if (info?.dht_nodes > 0) this.dhtSeen = true;
    if (!sessionOnline({ info, torrents, tunnel, dhtSeen: this.dhtSeen })) this.since = null;
    else this.since ??= now;
    return this.since;
  }
  // qBittorrent didn't answer at all.
  down() { this.since = null; }
}

// A download that may be dead: no seeder connected, nothing arriving, and (when it has some data) nobody it can reach
// holds the missing pieces. Returns { partial, since, idle }, or null when it's plainly alive.
//   since: when it was added or last received anything (ms). idle: how long it has had nothing since then, counting
//   only time the session has been online (onlineSince, from SwarmClock; null = offline now, so no time at all).
export function deadFor(t, { now = Date.now(), onlineSince = 0 } = {}) {
  if (!['metaDL', 'stalledDL'].includes(t.state) || t.dlspeed > 0 || t.num_seeds > 0) return null;
  const partial = t.progress > 0;
  if (partial && t.availability >= 1) return null; // the peers it has hold every piece between them: it can finish
  const since = Math.max(t.added_on || 0, t.last_activity || 0) * 1000;
  if (!since) return { partial, since, idle: 0 };
  const idle = onlineSince == null ? 0 : Math.max(0, now - Math.max(since, onlineSince));
  return { partial, since, idle };
}

// A download that has been tried for TRIED_S in all and never got a byte, with no seeder anywhere: "on its way" in name
// only, stopped or not (the episode order may have stopped it since). (2026-12-28: 11.22.63 E08's second try sat at 0 %
// for two hours, and pressing Play did nothing because the episode counted as coming.)
// A download that was held back from the start hasn't been tried (time_active), so it's left alone.
export const TRIED_S = 10 * 60;
export function neverCame(t) {
  return ['metaDL', 'forcedMetaDL', 'stalledDL', 'stoppedDL', 'pausedDL'].includes(t?.state) && !(t.progress > 0) && !(t.downloaded > 0)
    && !(t.dlspeed > 0) && !(t.num_seeds > 0) && !(t.num_complete > 0) && !(t.availability >= 1) && Number(t.time_active) >= TRIED_S;
}

// The torrent sites' seeder counts are often stale: 2026-12-10 The Twilight Zone (1959) singles were listed with 14-16
// seeders, yet every tracker reported none and the few peers each lacked the same 8 % (E22 crawled to 92 % and stayed).
// A minute after a pick starts, the trackers' own numbers decide: when every tracker that answers knows no seeder,
// no seeder is connected and the peers it has can't make a whole copy between them, the pick is dead now.
// trackers: /api/v2/torrents/trackers (DHT, PeX and LSD rows are skipped). onlineSince: as in deadFor.
export const QUICK_SETTLE_MS = 60e3; // DHT-only seeders need about this long to turn up
export const QUICK_WITHIN_MS = 30 * 60e3; // only fresh picks: an older download has its other checks
export function trackersSayDead(t, trackers = [], { now = Date.now(), onlineSince = 0 } = {}) {
  if (!t || !(Number(t.progress) < 1) || t.num_seeds > 0) return false;
  if (!['downloading', 'stalledDL', 'metaDL', 'forcedMetaDL', 'forcedDL'].includes(t.state)) return false;
  if (Number(t.availability) >= 1) return false;
  if (onlineSince == null) return false;
  const added = (Number(t.added_on) || 0) * 1000;
  if (!added || now - added > QUICK_WITHIN_MS || now - Math.max(added, onlineSince) < QUICK_SETTLE_MS) return false;
  const answered = trackers.filter((r) => !/^\*\*/.test(String(r.url)) && r.status === 2 && Number(r.num_seeds) >= 0);
  return answered.length > 0 && answered.every((r) => Number(r.num_seeds) === 0);
}
