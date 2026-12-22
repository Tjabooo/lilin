// Play now on a copy that hardly downloads while another copy of the same film or episode is already here: the player
// can carry on in that one. Only the same cut will do, so the spot means the same: same title, and lengths within
// SAME_CUT_S (2026-12-22 Deadpool 2: 17 GB at 0.2 MB/s, watched while a 3.9 GB copy of the same cut arrived in 3 minutes).
export const SAME_CUT_S = 2;
const LOOK_AGAIN_MS = 30_000;
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');

// a, b: what a file's name says ({ title, year, season, episode, episodeEnd }).
export function sameVideo(a, b) {
  if (!a?.title || !b?.title || plain(a.title) !== plain(b.title)) return false;
  if ((a.season ?? null) !== (b.season ?? null) || (a.episode ?? null) !== (b.episode ?? null) || (a.episodeEnd ?? null) !== (b.episodeEnd ?? null)) return false;
  return a.season != null || !a.year || !b.year || Number(a.year) === Number(b.year);
}

// deps: { items(user) -> [{ id, full }] in their library, infoOf(file), probe(file) -> seconds }.
export function createTwinFinder({ items, infoOf, probe }) {
  const seen = new Map(); // `${user}|${part}` -> { id, at }
  return async function twinOf(user, entry, status, now = Date.now()) {
    if (status.done || status.keepsUp !== false || !(status.duration > 0)) return null;
    const key = `${user.id}|${entry.id}`, known = seen.get(key);
    if (known?.id || (known && now - known.at < LOOK_AGAIN_MS)) return known.id;
    let id = null;
    const want = infoOf(entry.file);
    for (const item of await items(user)) {
      if (item.full === entry.file || item.full === entry.finalFile || !sameVideo(want, infoOf(item.full))) continue;
      const seconds = await probe(item.full).catch(() => null);
      if (seconds > 0 && Math.abs(seconds - status.duration) <= SAME_CUT_S) { id = item.id; break; }
    }
    if (seen.size > 500) seen.clear();
    seen.set(key, { id, at: now });
    return id;
  };
}
