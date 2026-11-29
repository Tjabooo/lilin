// ratings: the folded Ratings grid on a show's page (public/episode-ratings.js). Every season's episodes with TMDB's
// vote average, read from the same season details the episode list uses (server.js cachedTmdb, 6 hours), so the
// grid adds no store of its own. GET /api/tv/:id/ratings answers it; the page asks only when someone opens the fold.
//
// An episode needs MIN_VOTES votes before its score counts: with one or two votes a 10 or a 3 says nothing (small
// shows often have none at all). Those, and episodes that haven't aired, come back with rating null.

export const MIN_VOTES = 5;
export const MAX_SEASONS = 60;      // a show with more seasons than this shows its first 60
export const MAX_EPISODES = 2000;   // and no more cells than this (daily soaps run into the thousands)
const PARALLEL = 4;                 // season requests at a time

const round1 = (x) => Math.round(x * 10) / 10;

// TMDB's show details → the seasons worth a row: numbered (no Specials) and with episodes.
export function ratedSeasons(details) {
  return (details?.seasons || [])
    .filter((s) => Number.isInteger(s.season_number) && s.season_number > 0 && (s.episode_count || 0) > 0)
    .sort((a, b) => a.season_number - b.season_number)
    .slice(0, MAX_SEASONS);
}

// One season's TMDB details → its row. today: 'YYYY-MM-DD' (episodes after it haven't aired).
export function seasonRow(number, name, d, today) {
  const episodes = (d?.episodes || [])
    .filter((e) => Number.isInteger(e.episode_number))
    .sort((a, b) => a.episode_number - b.episode_number)
    .map((e) => {
      const votes = Number(e.vote_count) || 0;
      const upcoming = !e.air_date || e.air_date > today;
      const avg = Number(e.vote_average);
      const rating = !upcoming && votes >= MIN_VOTES && avg > 0 ? round1(avg) : null;
      return { n: e.episode_number, name: e.name || null, rating, votes, airDate: e.air_date || null, ...(upcoming ? { upcoming: true } : {}) };
    });
  return { number, name: name || null, episodes };
}

// The grid for one show. deps: { show(id) -> TMDB /tv/{id}, season(id, n) -> TMDB /tv/{id}/season/{n}, today? }.
// A season that fails is left out and the answer says partial, so a retry later fills it in (nothing is stored here).
export async function episodeRatings(id, deps) {
  const details = await deps.show(id);
  const list = ratedSeasons(details);
  const today = deps.today || new Date().toISOString().slice(0, 10);
  // Stop adding seasons once the cell budget is spent (TMDB's episode counts say how many each has).
  const wanted = [];
  let cells = 0;
  for (const s of list) {
    if (cells && cells + s.episode_count > MAX_EPISODES) break;
    wanted.push(s);
    cells += s.episode_count;
  }
  const rows = new Array(wanted.length).fill(null);
  let next = 0, partial = false, failure = null;
  const worker = async () => {
    while (next < wanted.length) {
      const i = next++;
      const s = wanted[i];
      try { rows[i] = seasonRow(s.season_number, s.name, await deps.season(id, s.season_number), today); } catch (error) { partial = true; failure ||= error; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, wanted.length) }, worker));
  const seasons = rows.filter((r) => r && r.episodes.length);
  if (!seasons.length && failure) throw failure; // TMDB's own error (server.js words it)
  return { minVotes: MIN_VOTES, seasons, ...(partial || wanted.length < list.length ? { partial: true } : {}) };
}
