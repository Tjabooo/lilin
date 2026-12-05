// Finished downloads (server.js stopSeeding): what happens to a torrent once it's done, so it never seeds, and
// downloads that reach 100 % but never finish.

const SEEDING = /^(uploading|stalledUP|forcedUP|queuedUP|pausedUP|stoppedUP)$/;
const SUBTITLE_WAIT = 2 * 3600; // s after finishing: removed even if its subtitles never came

// 'remove' (from qBittorrent, files kept), 'pause' (stop seeding, keep it there for now) or null (leave it).
// where: { inLibrary: saved inside MEDIA_DIR, onScratch: still on the scratch drive (qBittorrent moves it off),
// claimed: in someone's library, waitingSubs: subtitles asked for with it aren't here yet, upgrading: an Upgrade
// quality still has old episodes to swap for its files }.
// (2026-11-23: the Rings of Power S02 upgrade was removed as soon as its subtitles came, with episode 6's old copy
// still waiting to be swapped; the upgrade took that for "removed by hand" and the old copy stayed for good.)
export function finishedAction(t, { inLibrary = false, onScratch = false, claimed = false, waitingSubs = false, upgrading = false, now = Date.now() } = {}) {
  if (!t || Number(t.progress) < 1 || !SEEDING.test(t.state || '')) return null;
  if (String(t.tags || '').split(',').some((tag) => tag.trim().toLowerCase() === 'seed')) return null;
  if (onScratch) return null;
  if (inLibrary && !claimed) return null; // not in anyone's library yet (claimCompletedTorrents does that first)
  const finishedFor = t.completion_on > 0 ? now / 1000 - t.completion_on : 0;
  if (inLibrary && !upgrading && (!waitingSubs || finishedFor > SUBTITLE_WAIT)) return 'remove';
  return /^(pausedUP|stoppedUP)$/.test(t.state) ? null : 'pause';
}

// A download with nothing left to download that still doesn't finish: qBittorrent shows 100 % and "stalled", the
// last piece never gets verified, so it's never moved off the scratch drive, never removed, and seeds what it has for
// good (2026-12-05: The Return of the King's 165 GB remux sat like that for eight days on the scratch drive and
// uploaded 1.3 TB). Checking its files lets qBittorrent verify that piece (or fetch it again) and finish.
const UNFINISHED = /^(downloading|stalledDL|forcedDL|queuedDL)$/;
export const STUCK_AFTER = 15 * 60_000;
export const RECHECK_AGAIN = 6 * 3600_000;
export class StuckAtEnd {
  constructor() { this.since = new Map(); this.checked = new Map(); }
  // The torrents to check now (each at most once in RECHECK_AGAIN), from the full torrent list.
  see(torrents, now = Date.now()) {
    const out = [], present = new Set();
    for (const t of torrents || []) {
      const hash = String(t.hash || '').toLowerCase();
      if (!hash) continue;
      present.add(hash);
      const stuck = UNFINISHED.test(t.state || '') && Number(t.progress) >= 1 && Number(t.amount_left) === 0 && Number(t.size) > 0;
      if (!stuck) { this.since.delete(hash); continue; }
      if (!this.since.has(hash)) this.since.set(hash, now);
      if (now - this.since.get(hash) < STUCK_AFTER) continue;
      if (now - (this.checked.get(hash) ?? -Infinity) < RECHECK_AGAIN) continue;
      this.checked.set(hash, now);
      this.since.delete(hash);
      out.push(t);
    }
    for (const map of [this.since, this.checked]) for (const hash of map.keys()) if (!present.has(hash)) map.delete(hash);
    return out;
  }
}
