// ratings: the folded Ratings grid on a show's page (public/episode-ratings.js). Every season's episodes with TMDB's
// vote average, read from the same season details the episode list uses (server.js cachedTmdb, 6 hours), so the
// grid adds no store of its own. GET /api/tv/:id/ratings answers it; the page asks only when someone opens the fold.
//
// An episode needs MIN_VOTES votes before its score counts: with one or two votes a 10 or a 3 says nothing (small
// shows often have none at all). Those, and episodes that haven't aired, come back with rating null.
//
// imdb: TMDB's episode votes are thin for most anime and small shows (0-4 an episode), so where TMDB leaves episodes
// blank, IMDb's scores fill in (imdb-ratings.js). When TMDB leaves a quarter or more blank and IMDb rates more, IMDb
// leads (one scale across the grid) and TMDB fills its gaps; an episode scored from IMDb says so (src: 'imdb').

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

// IMDb's episodes lined up with TMDB's rows: Map 'season:n' -> { rating, votes }. imdb: imdb-ratings.js episodesOf().
// The two number episodes differently now and then (anime especially), so a season only lines up when IMDb's has
// exactly as many episodes, numbered 1 on. When every season does, each maps to its namesake; otherwise, when both
// count the same episodes in total, they're matched in order across seasons (IMDb splitting a long run differently);
// otherwise only the seasons that line up are used. Episodes go by their place in TMDB's season, not TMDB's number
// (some shows number on across seasons).
export function imdbMatch(seasons, imdb) {
  const out = new Map();
  if (!imdb?.rows?.length || !seasons?.length) return out;
  const rated = new Map(imdb.rows.map((r) => [`${r.s}:${r.e}`, r]));
  const clean = imdb.seasons.filter((x) => x.s > 0 && x.count > 0 && x.max === x.count);
  const own = new Map(clean.map((x) => [x.s, x]));
  const put = (row, i, s, e) => { const r = rated.get(`${s}:${e}`); if (r) out.set(`${row.number}:${row.episodes[i].n}`, r); };
  const same = seasons.filter((row) => own.get(row.number)?.count === row.episodes.length);
  const total = (list, f) => list.reduce((a, x) => a + f(x), 0);
  if (same.length < seasons.length && clean.length === imdb.seasons.filter((x) => x.s > 0).length
    && total(seasons, (r) => r.episodes.length) === total(clean, (x) => x.count)) {
    const order = clean.slice().sort((a, b) => a.s - b.s);
    let k = 0, e = 0;
    for (const row of seasons) {
      for (let i = 0; i < row.episodes.length; i++) {
        if (e >= order[k].count) { k++; e = 0; }
        put(row, i, order[k].s, ++e);
      }
    }
    return out;
  }
  for (const row of same) for (let i = 0; i < row.episodes.length; i++) put(row, i, row.number, i + 1);
  return out;
}

// Fills TMDB's blanks from IMDb (rows changed in place). Returns the sources that ended up in the grid.
export function mergeImdb(seasons, imdb) {
  const match = imdbMatch(seasons, imdb);
  if (!match.size) return ['tmdb'];
  const aired = seasons.flatMap((row) => row.episodes.filter((e) => !e.upcoming).map((e) => [row.number, e]));
  const byImdb = (row, e) => { const r = match.get(`${row}:${e.n}`); return r && r.votes >= MIN_VOTES ? r : null; };
  // IMDb leads only when TMDB leaves a quarter or more blank: a show TMDB rates well keeps TMDB's scores.
  const tmdbRated = aired.filter(([, e]) => e.rating != null).length;
  const imdbLeads = tmdbRated < aired.length * 0.75 && aired.filter(([row, e]) => byImdb(row, e)).length > tmdbRated;
  let used = false, tmdb = false;
  for (const [row, e] of aired) {
    const r = byImdb(row, e);
    if (r && (imdbLeads || e.rating == null)) { e.rating = round1(r.rating); e.votes = r.votes; e.src = 'imdb'; used = true; }
    if (e.rating != null && e.src !== 'imdb') tmdb = true;
  }
  return [tmdb && 'tmdb', used && 'imdb'].filter(Boolean);
}

// The grid for one show. deps: { show(id) -> TMDB /tv/{id}, season(id, n) -> TMDB /tv/{id}/season/{n}, today?,
// imdb?(id) -> the show's IMDb episodes (asked only when TMDB leaves an aired episode blank) }.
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
  let sources = ['tmdb'];
  if (deps.imdb && seasons.some((row) => row.episodes.some((e) => !e.upcoming && e.rating == null))) {
    try { sources = mergeImdb(seasons, await deps.imdb(id)); } catch { /* TMDB's scores alone */ }
  }
  return { minVotes: MIN_VOTES, seasons, sources, ...(partial || wanted.length < list.length ? { partial: true } : {}) };
}
