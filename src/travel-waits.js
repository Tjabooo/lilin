// Download to phone, for something that isn't here yet (travel.js travel_wait): what its download is doing, in the few
// words the phone list needs. Pure, so tests/travel-waits.test.mjs can go through every case; server.js finds the
// downloads. A wait only looks failed when nothing has been fetching it for a while: a download that found nobody to
// get it from is removed and searched for again (server.js deadSwarm), and that gap isn't a failure.
export const QUIET_MS = 12 * 60_000;

const BROKEN = /^(missingFiles|error|unknown)$/;

// downloads: [{ progress 0-1, eta seconds, speed bytes/s, state }] that bring it. seenAt: when one was last around.
// { step: 'downloading', percent, eta, slow } | { step: 'finishing' } | { step: 'searching' } | { state: 'failed' }
export function waitProgress(downloads, { askedAt, seenAt = 0, startedAt = 0, now = Date.now() } = {}) {
  const good = (downloads || []).filter((d) => !BROKEN.test(d.state || ''));
  if (good.length) {
    const best = good.reduce((a, b) => (b.progress > a.progress ? b : a));
    if (best.progress >= 1) return { step: 'finishing' };
    const eta = best.speed > 0 && best.eta > 0 && best.eta < 8640000 ? Math.round(best.eta) : null;
    return { step: 'downloading', percent: Math.min(99, Math.floor(best.progress * 100)), eta, slow: !(best.speed > 0) };
  }
  return now - Math.max(askedAt || 0, seenAt, startedAt) < QUIET_MS ? { step: 'searching' } : { state: 'failed' };
}

// The Download request that would fetch it (again), or null when Lilin doesn't know which title it is.
export function waitFetch(row) {
  if (!(row.tmdb_id > 0)) return null;
  return row.season === -1 ? { type: 'movie', tmdbId: row.tmdb_id } : { type: 'tv', tmdbId: row.tmdb_id, season: row.season, episodes: [row.episode] };
}
