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

import { titleKey } from './imdb-ratings.js';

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
// The two number episodes differently now and then (anime especially), so nothing is matched on a guess:
//  1. A season whose IMDb namesake has exactly as many episodes, numbered 1 on, maps episode for episode.
//  2. When some season doesn't, but TMDB's episodes (all, or the aired ones) add up to IMDb's first seasons exactly,
//     they're matched in order across seasons (IMDb splitting a run differently, or already listing a coming season).
//  3. Otherwise seasons that don't line up go by title: an episode whose title appears once in each (IMDb's English
//     titles; many anime are listed under romaji ones, which match nothing) is an anchor, and episodes between two
//     anchors that agree (same IMDb season, same offset) are filled in, as are the ends when both count to them.
// Episodes go by their place in TMDB's season, not TMDB's number (some shows number on across seasons).
export function imdbMatch(seasons, imdb) {
  const out = new Map();
  if (!imdb?.rows?.length || !seasons?.length) return out;
  const rated = new Map(imdb.rows.map((r) => [`${r.s}:${r.e}`, r]));
  const numbered = imdb.seasons.filter((x) => x.s > 0 && x.count > 0).sort((a, b) => a.s - b.s);
  const clean = numbered.filter((x) => x.max === x.count);
  const own = new Map(clean.map((x) => [x.s, x]));
  const put = (row, i, s, e) => { const r = rated.get(`${s}:${e}`); if (r) out.set(`${row.number}:${row.episodes[i].n}`, r); };
  const same = seasons.filter((row) => own.get(row.number)?.count === row.episodes.length);
  if (same.length === seasons.length) {
    for (const row of same) for (let i = 0; i < row.episodes.length; i++) put(row, i, row.number, i + 1);
    return out;
  }
  // 2. In order across seasons: TMDB's count equals the sum of IMDb's first k seasons (all numbered 1 on).
  const all = seasons.flatMap((row) => row.episodes.map((e, i) => [row, i, e]));
  const prefix = [];
  for (let k = 0, sum = 0; k < numbered.length && numbered[k].max === numbered[k].count; k++) prefix.push(sum += numbered[k].count);
  for (const list of [all, all.filter(([, , e]) => !e.upcoming)]) {
    if (!list.length || !prefix.includes(list.length)) continue;
    let k = 0, e = 0;
    for (const [row, i] of list) {
      if (e >= numbered[k].count) { k++; e = 0; }
      put(row, i, numbered[k].s, ++e);
    }
    return out;
  }
  for (const row of same) for (let i = 0; i < row.episodes.length; i++) put(row, i, row.number, i + 1);
  // 3. By title, for the seasons left over.
  const count = (keys) => keys.reduce((m, k) => (k ? m.set(k, (m.get(k) || 0) + 1) : m), new Map());
  const imdbKeys = count(imdb.rows.map((r) => r.t));
  const tmdbKeys = count(all.map(([, , e]) => titleKey(e.name)));
  const byKey = new Map(imdb.rows.filter((r) => r.t && imdbKeys.get(r.t) === 1).map((r) => [r.t, r]));
  const size = new Map(numbered.map((x) => [x.s, x]));
  for (const row of seasons) {
    if (same.includes(row)) continue;
    const anchors = [];
    row.episodes.forEach((ep, i) => {
      const k = titleKey(ep.name);
      const r = k && tmdbKeys.get(k) === 1 && byKey.get(k);
      const prev = anchors.at(-1);
      // Out of order (IMDb's season before the last anchor's, or the same season going back): not trusted.
      if (r && (!prev || r.s > prev.s || (r.s === prev.s && r.e > prev.e))) anchors.push({ i, s: r.s, e: r.e });
    });
    if (!anchors.length) continue;
    for (const a of anchors) put(row, a.i, a.s, a.e);
    anchors.forEach((a, n) => {
      const b = anchors[n + 1];
      if (b && a.s === b.s && b.e - b.i === a.e - a.i) for (let i = a.i + 1; i < b.i; i++) put(row, i, a.s, a.e + i - a.i);
    });
    const first = anchors[0], last = anchors.at(-1);
    if (first.e - 1 === first.i) for (let i = 0; i < first.i; i++) put(row, i, first.s, i + 1);
    const sz = size.get(last.s);
    if (sz && sz.max === sz.count && sz.count - last.e === row.episodes.length - 1 - last.i) {
      for (let i = last.i + 1; i < row.episodes.length; i++) put(row, i, last.s, last.e + i - last.i);
    }
  }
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
