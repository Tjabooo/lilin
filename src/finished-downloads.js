// Finished downloads (server.js stopSeeding): what happens to a torrent once it's done, so it never seeds.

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
