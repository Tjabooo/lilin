// Lilin understands your time (the sums are in public/time-plan.js, shared with the web app):
//   GET /api/me/fits       "Got 40 minutes?" on Discover: what fits in the time this person has, preferring what
//                          they're already in (the rest of a film or episode, next episodes), then My list, then
//                          For you picks, and what plays at once before what has to be fetched.
//   GET /api/me/time-left  a show's page: episodes left, how long they take, and when they'd finish at their pace.
// Everything is one person's own: their watch positions (progress), watch log, My list and For you seeds.
// TMDB gives the running times; what's needed of a title is kept small here for a day, so asking about sixty
// titles doesn't push everything else out of the server's shared TMDB cache.
import { database } from './accounts.js';
import * as plan from '../public/time-plan.js';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const IMG = 'https://image.tmdb.org/t/p/';
const FINISHED_SHARE = 0.9;   // public/app.js: watched this far = finished
const UP_NEXT_DAYS = 60;      // restore-continue.js: an older Up next isn't something you're "in" any more
const BEDTIME_DAYS = 30;
const PACE_DAYS = 21;

// Partway (the same rule as Continue watching: public/app.js partlyWatched, restore-continue.js).
export const partlyWatched = (p) => p.duration > 0 && (p.position >= 60 || p.position / p.duration > 0.01) && p.position / p.duration < FINISHED_SHARE;

// Whether a title belongs on a Discover tab (public/app.js fitsTab, tab-taste.js): Anime = animation made in
// Japanese, Asian drama = Korean, Chinese or Japanese live action.
const DRAMA_LANG = new Set(['ko', 'zh', 'cn', 'ja']), DRAMA_NOT = new Set([16, 99, 10762, 10763, 10764, 10767]);
export function onTab(info, tab) {
  const g = info.genres || [];
  if (tab === 'anime') return g.includes(16) && info.lang === 'ja';
  if (tab === 'drama') return DRAMA_LANG.has(info.lang) && !g.some((x) => DRAMA_NOT.has(x));
  return tab === 'movie' || tab === 'tv' ? info.type === tab : true;
}

// What a card and the sums need of TMDB's record of a film or show.
export function titleInfo(type, d, today) {
  if (!d?.id) return null;
  const date = (type === 'tv' ? d.first_air_date : d.release_date) || '';
  const base = {
    type, id: d.id, title: d.title || d.name || '', year: date ? Number(date.slice(0, 4)) : null,
    rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
    poster: d.poster_path ? `${IMG}w342${d.poster_path}` : null, backdrop: d.backdrop_path ? `${IMG}w780${d.backdrop_path}` : null,
    genres: (d.genres || []).map((g) => g.id), lang: d.original_language || null,
  };
  if (type === 'movie') return { ...base, runtime: Number(d.runtime) || null, out: d.status === 'Released' && Boolean(date) && date <= today };
  const last = d.last_episode_to_air, next = d.next_episode_to_air;
  return { ...base,
    runtime: Number(d.episode_run_time?.[0]) || Number(last?.runtime) || null,
    seasons: (d.seasons || []).filter((s) => s.season_number >= 1 && s.episode_count > 0).map((s) => ({ n: s.season_number, count: s.episode_count })).sort((a, b) => a.n - b.n),
    last: last && last.season_number >= 1 ? { season: last.season_number, episode: last.episode_number } : null,
    next: next && next.season_number >= 1 ? { season: next.season_number, episode: next.episode_number } : null };
}
export const seasonInfo = (d) => (d?.episodes || []).map((e) => ({ n: e.episode_number, name: e.name || null, runtime: Number(e.runtime) || null,
  air: e.air_date || null, still: e.still_path ? `${IMG}w300${e.still_path}` : null })).sort((a, b) => a.n - b.n);

// An episode that has come out: by its own air date, else by where TMDB says the show has got to.
const aired = (info, season, e, today) => (e.air ? e.air <= today
  : Boolean(info.last) && (season < info.last.season || (season === info.last.season && e.n <= info.last.episode)));

// deps: tmdb(endpoint) → TMDB's record, library() → Promise<[{ titleKey, season, episode }]> (what's on the server),
// watchlist(userId) → My list, seeds(userId) → For you's seeds, similar(type, id) → Promise<cards like it>,
// lastFinished(userId), finishedEpisodes(userId), hiddenOf(userId) (taken out of Continue watching), disliked(userId).
export function createTimePlan({ tmdb, library, watchlist, seeds, similar, lastFinished, finishedEpisodes, hiddenOf = () => ({}), disliked = () => new Set(),
  db = database, now = () => Date.now(), deadline = 6000 }) {
  const today = () => new Date(now()).toISOString().slice(0, 10);

  // ---- TMDB, kept small ----
  const kept = new Map(); // "movie:603" | "tv:1399" | "tv:1399/2" → { at, value: Promise }
  let running = 0;
  const waiting = [];
  async function limited(job) { // a handful of TMDB calls at a time
    if (running >= 8) await new Promise((go) => waiting.push(go));
    running++;
    try { return await job(); } finally { running--; waiting.shift()?.(); }
  }
  function keep(key, ttl, load) {
    const hit = kept.get(key);
    if (hit && now() - hit.at < ttl) return hit.value;
    const value = limited(load);
    kept.set(key, { at: now(), value });
    value.catch(() => { if (kept.get(key)?.value === value) kept.delete(key); });
    if (kept.size > 4000) kept.delete(kept.keys().next().value);
    return value;
  }
  const title = (type, id) => keep(`${type}:${id}`, type === 'tv' ? 6 * HOUR : DAY, async () => titleInfo(type, await tmdb(`/${type}/${id}`), today())).catch(() => null);
  const season = (id, n) => keep(`tv:${id}/${n}`, 6 * HOUR, async () => seasonInfo(await tmdb(`/tv/${id}/season/${n}`))).catch(() => []);

  let lib = { at: 0, keys: new Set(), titles: new Set() }; // what plays at once, looked at once a minute
  async function instantKeys() {
    if (now() - lib.at < 60_000) return lib.keys;
    try {
      const keys = new Set(), titles = new Set();
      for (const i of await library()) if (i.titleKey) { keys.add(i.season != null ? `${i.titleKey}:${i.season}:${i.episode}` : i.titleKey); titles.add(i.titleKey); }
      lib = { at: now(), keys, titles };
    } catch { /* the library is busy: go by the last look */ }
    return lib.keys;
  }

  // ---- this person's own watching ----
  // Videos they're partway through, with the title and episode the watch log knows them by; newest first, one per
  // film or episode (versions of one video share a position).
  function partials(userId) {
    const rows = db().prepare(`SELECT p.position, p.duration, p.updated_at AS at, w.title_key AS key, w.season, w.episode
      FROM progress p JOIN (SELECT ref, title_key, season, episode, MAX(last_at) FROM watch_log
        WHERE user_id = ? AND title_key IS NOT NULL GROUP BY ref) w ON w.ref = p.ref
      WHERE p.user_id = ? ORDER BY p.updated_at DESC LIMIT 300`).all(userId, userId);
    const seen = new Set();
    return rows.filter((r) => {
      const id = `${r.key}:${r.season}:${r.episode}`;
      if (!/^(movie|tv):\d+$/.test(String(r.key)) || !partlyWatched(r) || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }
  // Every title they've played: seconds watched and whether they finished it (a film, or any episode).
  function watchedTitles(userId) {
    return new Map(db().prepare(`SELECT title_key AS key, SUM(seconds) AS seconds, MAX(finished) AS finished FROM watch_log
      WHERE user_id = ? AND title_key IS NOT NULL GROUP BY title_key`).all(userId).map((r) => [r.key, r]));
  }
  function bedtimeOf(userId, tz) {
    const stamps = db().prepare('SELECT last_at FROM watch_log WHERE user_id = ? AND last_at >= ?').all(userId, now() - (BEDTIME_DAYS + 2) * DAY).map((r) => r.last_at);
    return plan.usualBedtime(stamps, { tz, now: now(), days: BEDTIME_DAYS });
  }

  // The episodes that have come out after `from` ({ season, episode }; inclusive: from that one on), in order, at most
  // `max`, reading at most `seasons` season lists. Null when `from` can't be placed in TMDB's numbering (nothing
  // rather than a wrong guess); rest: seasons past the ones read (showTimeLeft counts those by TMDB's totals).
  async function episodesFrom(info, from, { inclusive = false, max = Infinity, seasons = 2 } = {}) {
    const list = info.seasons.filter((s) => s.n >= from.season);
    if (!list.length || list[0].n !== from.season) return null;
    const day = today(), out = [];
    let read = 0;
    for (const s of list) {
      if (read >= seasons) return { episodes: out, rest: list.slice(list.indexOf(s)) };
      const eps = await season(info.id, s.n);
      read++;
      if (s.n === from.season) {
        // The episode itself has to be in the season (or the season simply hasn't got that far yet).
        if (!eps.length || (!eps.some((e) => e.n === from.episode) && from.episode > eps[eps.length - 1].n)) return null;
      }
      for (const e of eps) {
        if (s.n === from.season && (inclusive ? e.n < from.episode : e.n <= from.episode)) continue;
        if (!aired(info, s.n, e, day)) return { episodes: out, rest: [] };
        out.push({ season: s.n, ...e });
        if (out.length >= max) return { episodes: out, rest: [] };
      }
    }
    return { episodes: out, rest: [] };
  }

  // ---- "Got 40 minutes?" ----
  async function candidates(userId, tab) {
    const at = now();
    const instant = await instantKeys();
    const hidden = hiddenOf(userId) || {};
    const isHidden = (key, when) => (hidden[key] ?? -1) >= when;
    const fin = lastFinished(userId) || {};
    const watched = watchedTitles(userId);
    const list = (watchlist(userId) || []).filter((i) => i.saved || i.follow);
    const followed = new Set(list.filter((i) => i.type === 'tv').map((i) => `tv:${i.id}`));
    const found = [], used = new Set(), jobs = [];
    // No description: the title's page fetches its own, in the viewer's language.
    const card = (info) => ({ type: info.type, id: info.id, title: info.title, year: info.year, poster: info.poster, backdrop: info.backdrop, rating: info.rating });
    const add = (job) => jobs.push(job.then((c) => { if (c) found.push(c); }, () => {}));
    const idOf = (key) => Number(key.split(':')[1]);

    // The rest of something half-watched; else the episodes after the last one finished. Per show the newer of the
    // two counts (public/app.js nextUp), and a show left alone for two months is only "next" when it's followed.
    const partial = new Map();
    for (const p of partials(userId)) if (!partial.has(p.key)) partial.set(p.key, p);
    let finishes = 0, nexts = 0;
    const lastAt = (key) => Math.max(partial.get(key)?.at || 0, fin[key]?.at || 0);
    for (const key of [...new Set([...partial.keys(), ...Object.keys(fin)])].sort((a, b) => lastAt(b) - lastAt(a))) { // newest first
      const p = partial.get(key), f = key.startsWith('tv:') ? fin[key] : null;
      const type = key.startsWith('tv:') ? 'tv' : 'movie', id = idOf(key);
      const resume = p && (!f || p.at >= f.at || (p.season === f.season && (p.episode === f.episode || p.episode === f.episode + 1)));
      if (resume) {
        if (isHidden(key, p.at) || finishes >= 12) continue;
        finishes++; used.add(key);
        add(title(type, id).then((info) => info && onTab(info, tab) && {
          kind: 'finish', key, at: p.at, ...card(info), season: p.season ?? null, episode: p.episode ?? null,
          minutes: Math.max(1, Math.ceil((p.duration - p.position) / 60)), percent: Math.round((p.position / p.duration) * 100),
          instant: instant.has(type === 'tv' ? `${key}:${p.season}:${p.episode}` : key) }));
      } else if (f) {
        if (isHidden(key, f.at) || (at - f.at > UP_NEXT_DAYS * DAY && !followed.has(key)) || nexts >= 14) continue;
        nexts++; used.add(key);
        add(title('tv', id).then(async (info) => {
          if (!info || !onTab(info, tab)) return null;
          const eps = (await episodesFrom(info, f, { max: 6 }))?.episodes || [];
          if (!eps.length) return null; // all caught up
          const here = (e) => instant.has(`${key}:${e.season}:${e.n}`);
          const first = eps[0], run = [];
          // In a row, as long as they play the same way the first one does (at once, or not).
          for (const e of eps) { if (here(e) !== here(first) || !((e.runtime || info.runtime) > 0)) break; run.push(e.runtime || info.runtime); }
          return run.length ? { kind: 'next', key, at: f.at, ...card(info), season: first.season, episode: first.n, episodeName: first.name, still: first.still,
            runtimes: run, instant: here(first) } : null;
        }));
      }
    }
    // My list: films that are out and not seen yet, shows not started (their first episode).
    for (const i of list.slice(0, 30)) {
      const key = `${i.type}:${i.id}`;
      if (used.has(key) || (i.type !== 'movie' && i.type !== 'tv')) continue;
      used.add(key);
      if (watched.get(key)?.finished) continue;
      add(title(i.type, i.id).then((info) => {
        if (!info || !onTab(info, tab) || !(info.runtime > 0)) return null;
        if (i.type === 'movie') return info.out ? { kind: 'list', key, score: i.addedAt || 0, ...card(info), minutes: info.runtime, instant: instant.has(key) } : null;
        const first = info.seasons[0];
        return info.last && first ? { kind: 'list', key, score: i.addedAt || 0, ...card(info), season: first.n, episode: 1, runtimes: [info.runtime],
          instant: instant.has(`${key}:${first.n}:1`) } : null;
      }));
    }
    // For you: titles like what they watch most (profiles.js forYouSeeds), the surest first; nothing they've
    // already watched or turned down.
    add((async () => {
      const mine = (seeds(userId) || []).slice(0, 6);
      const lists = await Promise.all(mine.map((s) => similar(s.type, s.id).catch(() => [])));
      const no = disliked(userId);
      const tally = new Map();
      lists.forEach((items, k) => (items || []).forEach((t, i) => {
        const key = `${t.type}:${t.id}`;
        const seen = watched.get(key);
        if (used.has(key) || no.has(key) || seen?.finished || seen?.seconds >= 600 || mine.some((s) => s.type === t.type && s.id === t.id)) return;
        tally.set(key, (tally.get(key) || 0) + (mine[k].weight ?? 1) * (1 - 0.5 * (i / Math.max(items.length, 1))));
      }));
      const top = [...tally.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14);
      for (const [key, score] of top) {
        const type = key.startsWith('tv:') ? 'tv' : 'movie';
        add(title(type, idOf(key)).then((info) => {
          if (!info || !onTab(info, tab) || !(info.runtime > 0)) return null;
          if (type === 'movie') return info.out ? { kind: 'pick', key, score, ...card(info), minutes: info.runtime, instant: instant.has(key) } : null;
          const first = info.seasons[0];
          return info.last && first ? { kind: 'pick', key, score, ...card(info), season: first.n, episode: 1, runtimes: [info.runtime],
            instant: instant.has(`${key}:${first.n}:1`) } : null;
        }));
      }
      return null;
    })());
    // On the server: films and shows that play here at once, so a light account (or one whose own things are all long)
    // still gets something for 20 minutes. Last in line (rankFits), a different handful each day.
    add((async () => {
      await instantKeys();
      const no = disliked(userId);
      const day = Math.floor(at / DAY);
      const mix = (key) => { let x = day; for (const ch of key) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return x; };
      const pool = [...lib.titles].filter((key) => !used.has(key) && !no.has(key) && !isHidden(key, 0) && !watched.get(key)?.finished && !(watched.get(key)?.seconds >= 600))
        .sort((a, b) => mix(a) - mix(b));
      const films = pool.filter((k) => k.startsWith('movie:')).slice(0, 8), series = pool.filter((k) => k.startsWith('tv:')).slice(0, 16);
      for (const key of [...series, ...films]) {
        const type = key.startsWith('tv:') ? 'tv' : 'movie'; // not marked used: a pick of the same title wins in rankFits
        add(title(type, idOf(key)).then((info) => {
          if (!info || !onTab(info, tab) || !(info.runtime > 0)) return null;
          if (type === 'movie') return { kind: 'here', key, score: 0, ...card(info), minutes: info.runtime, instant: true };
          const first = info.seasons[0];
          // From the very start, and only when that episode is here.
          return first && instant.has(`${key}:${first.n}:1`) ? { kind: 'here', key, score: 0, ...card(info), season: first.n, episode: 1, runtimes: [info.runtime], instant: true } : null;
        }));
      }
      return null;
    })());
    // Never holds Discover up: what TMDB hasn't answered in time is ready the next time (it's kept).
    const settle = async () => { for (let n = -1; n !== jobs.length;) { n = jobs.length; await Promise.all(jobs); } };
    let timer;
    await Promise.race([settle(), new Promise((go) => { timer = setTimeout(go, deadline); timer.unref?.(); })]);
    clearTimeout(timer);
    return [...found];
  }

  // here: how many of what's on the server to add on top of the row's own limit (rankFits).
  // query: { min: '20' | '45' | '90' | '150' | 'bed' | 'auto', or, tz, type } → { budget, total, items }.
  // total: everything that could be offered whatever the length (0 = nothing to plan: the row stays away).
  async function fits(userId, { min, or, tz = 0, type = 'all', here = 0 } = {}) {
    const tab = ['all', 'movie', 'tv', 'anime', 'drama'].includes(type) ? type : 'all';
    const budget = plan.budgetFor({ asked: String(min ?? ''), or, bedtime: bedtimeOf(userId, tz), minute: plan.localMinute(now(), tz) });
    const all = await candidates(userId, tab);
    const items = plan.rankFits(all, { ...budget, here: Math.min(24, Math.max(0, Math.floor(Number(here)) || 0)) }).map((c) => ({
      kind: c.kind, type: c.type, id: c.id, title: c.title, year: c.year, poster: c.poster, backdrop: c.backdrop, rating: c.rating,
      season: c.season ?? null, episode: c.episode ?? null, episodes: c.episodes, episodeName: c.episodes > 1 ? null : c.episodeName || null,
      still: c.still || null, minutes: c.minutes, instant: Boolean(c.instant), percent: c.percent ?? null }));
    return { budget, total: new Set(all.map((c) => c.key)).size, items }; // a title offered two ways counts once
  }

  // ---- a show's page: time to finish ----
  // → { started: false } for a show they haven't begun, else { started, left, minutes, coming, days }:
  // left = episodes that are out and still ahead of them (null when their place can't be told), minutes = how long
  // those take (the half-watched one counts for what's left of it; null without running times), coming = episodes
  // TMDB has scheduled but not out yet, days = days from today until the last one at their pace (null: no pace).
  async function timeLeft(userId, id, { tz = 0 } = {}) {
    const key = `tv:${id}`;
    const f = (lastFinished(userId) || {})[key] || null;
    const p = partials(userId).find((x) => x.key === key && x.season >= 1) || null;
    if (!f && !p) return { started: false };
    const unknown = { started: true, left: null, minutes: null, coming: 0, days: null };
    const info = await title('tv', id);
    if (!info) return unknown;
    // From the episode after the last one finished; a first episode still half-watched counts from itself.
    const ahead = await episodesFrom(info, f || { season: p.season, episode: p.episode }, { inclusive: !f, seasons: 12 });
    if (!ahead) return unknown;
    const seen = new Set((finishedEpisodes(userId) || {})[key] || []); // ticked off by hand, or watched out of order
    const eps = ahead.episodes.filter((e) => !seen.has(`${e.season}:${e.n}`));
    let left = eps.length, minutes = 0, timed = true;
    for (const e of eps) {
      const r = e.runtime || info.runtime;
      if (!(r > 0)) { timed = false; break; }
      const part = p && p.season === e.season && p.episode === e.n ? Math.min(r, p.position / 60) : 0;
      minutes += r - part;
    }
    // Seasons past the ones read (a very long show): by TMDB's totals, as far as the show has aired.
    for (const s of ahead.rest) {
      if (!info.last || s.n > info.last.season) break;
      left += s.count;
      if (info.runtime > 0) minutes += s.count * info.runtime; else timed = false;
    }
    let coming = 0;
    if (info.next) {
      const total = info.seasons.find((s) => s.n === info.next.season)?.count || 0;
      const out = (await season(id, info.next.season)).filter((e) => aired(info, info.next.season, e, today())).length;
      coming = Math.max(1, total - out);
    }
    if (!left) return { started: true, left: 0, minutes: 0, coming, days: null };
    const stamps = db().prepare(`SELECT COALESCE(finished_at, last_at) AS at FROM watch_log WHERE user_id = ? AND title_key = ? AND finished = 1
      AND seconds > 0 AND episode IS NOT NULL AND COALESCE(finished_at, last_at) >= ?`).all(userId, key, now() - (PACE_DAYS + 2) * DAY).map((r) => r.at);
    const days = plan.finishInDays(left, plan.paceOf(stamps, { now: now(), tz, days: PACE_DAYS }));
    return { started: true, left, minutes: timed ? Math.max(1, Math.round(minutes)) : null, coming, days };
  }

  return { fits, timeLeft, candidates };
}

// ?tz= from the browser (getTimezoneOffset()); without one, the server's own clock.
export function tzOf(value, fallback = new Date().getTimezoneOffset()) {
  const n = Number(value);
  return value != null && value !== '' && Number.isInteger(n) && Math.abs(n) <= 14 * 60 ? n : fallback;
}
