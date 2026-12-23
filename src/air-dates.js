// Air dates TMDB has a day or two late. Streaming services move an episode (a holiday week, a finale), TMDB keeps the
// old date, and Lilin would call an episode that is already out "Airs tomorrow" and refuse to play it (Nocturne S01E10,
// 2026-12-23). When TMDB dates an episode within the next few days, TVmaze (free, no key) is asked too, and an earlier
// date there wins. Never a later one, never more than MAX_SHIFT days, and only when the episode before it has about the
// same date on both sites, so a show the two number differently is left alone.
const DAY = 86400_000;
const MAX_SHIFT = 3;
const SAME_NUMBERING = 2; // days the episode before may differ (late evening in one country is the next day in another)
const KEEP = 6 * 3600_000;
const KEEP_FAILED = 15 * 60_000;
const isIso = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
const days = (a, b) => (Date.parse(a) - Date.parse(b)) / DAY;

// The date for one TMDB episode; before = TMDB's episodes ahead of it in the season, dates = Map "season:episode" -> date.
export function earlierDate(ep, before, dates) {
  const other = dates.get(`${ep.season_number}:${ep.episode_number}`);
  if (!isIso(ep.air_date) || !isIso(other)) return ep.air_date;
  const shift = days(ep.air_date, other);
  if (!(shift > 0 && shift <= MAX_SHIFT)) return ep.air_date;
  const last = before.filter((e) => e.season_number === ep.season_number && e.episode_number < ep.episode_number && isIso(e.air_date)
    && dates.has(`${e.season_number}:${e.episode_number}`)).sort((a, b) => b.episode_number - a.episode_number)[0];
  if (last && Math.abs(days(last.air_date, dates.get(`${last.season_number}:${last.episode_number}`))) > SAME_NUMBERING) return ep.air_date;
  return other;
}

// externalIds(id) -> TMDB's /tv/{id}/external_ids
export function createAirDates({ externalIds, fetch: get = fetch, now = Date.now, wait = 3000, base = 'https://api.tvmaze.com' }) {
  const cache = new Map(); // TMDB show id -> { at, ok, promise }
  async function ask(url) {
    const r = await get(url, { headers: { accept: 'application/json', 'User-Agent': 'Lilin (self-hosted media server; air dates)' }, signal: AbortSignal.timeout(8000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`TVmaze responded with ${r.status}`);
    return r.json();
  }
  async function load(id) {
    const ids = await externalIds(id);
    const query = ids?.imdb_id ? `imdb=${encodeURIComponent(ids.imdb_id)}` : ids?.tvdb_id ? `thetvdb=${encodeURIComponent(ids.tvdb_id)}` : null;
    const show = query && await ask(`${base}/lookup/shows?${query}`);
    const list = show?.id ? await ask(`${base}/shows/${show.id}/episodes`) : null;
    return new Map((Array.isArray(list) ? list : []).filter((e) => e.number != null && isIso(e.airdate)).map((e) => [`${e.season}:${e.number}`, e.airdate]));
  }
  function datesOf(id) {
    const hit = cache.get(id);
    if (hit && now() - hit.at < (hit.ok ? KEEP : KEEP_FAILED)) return hit.promise;
    const entry = { at: now(), ok: true };
    entry.promise = load(id).catch(() => { entry.ok = false; return new Map(); });
    cache.set(id, entry);
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    return entry.promise;
  }
  // A page never waits long for the second opinion: without one in time, TMDB's date stands.
  function soonEnough(promise) {
    let timer;
    return Promise.race([promise, new Promise((done) => { timer = setTimeout(() => done(new Map()), wait); })]).finally(() => clearTimeout(timer));
  }
  // endpoint + TMDB's answer -> the same answer with moved episodes on their real date. Show details and seasons only.
  return async function fix(endpoint, body) {
    const m = /^\/tv\/(\d+)(?:\/season\/\d+)?$/.exec(endpoint);
    if (!m || !body) return body;
    const today = new Date(now()).toISOString().slice(0, 10);
    const near = (e) => isIso(e?.air_date) && e.season_number >= 1 && e.air_date > today && days(e.air_date, today) <= MAX_SHIFT;
    const next = body.next_episode_to_air;
    if (!near(next) && !(Array.isArray(body.episodes) && body.episodes.some(near))) return body;
    const dates = await soonEnough(datesOf(m[1]));
    if (!dates.size) return body;
    const out = { ...body };
    if (near(next)) out.next_episode_to_air = { ...next, air_date: earlierDate(next, [body.last_episode_to_air].filter(Boolean), dates) };
    if (Array.isArray(body.episodes)) out.episodes = body.episodes.map((e) => (near(e) ? { ...e, air_date: earlierDate(e, body.episodes, dates) } : e));
    return out;
  };
}
