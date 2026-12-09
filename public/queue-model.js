// Tonight's queue and Shuffle: the parts with no page in them, so the server (src/queue.js), the app (play-queue.js)
// and tests/queue.test.mjs all go by the same rules.
//
// The queue: one list per account, in play order, of films and episodes from any title ("Play next" puts one first,
// "Add to queue" last). An item is known by its key, so the same episode is never in it twice:
//   tv:1399:3:7     an episode of a TMDB show        movie:603     a TMDB film
//   m:<media key>   a library video Lilin couldn't match to TMDB (it only plays while that file is here)
// Shuffle: a random episode of a show, weighted toward ones you haven't watched lately and away from season finales
// and two-parters. Finishing a shuffled episode counts as watched but never moves the show's place back.

export const QUEUE_MAX = 50;

const fail = (status, message) => Object.assign(new Error(message), { status });
const text = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const whole = (v) => (v === null || v === undefined || v === '' ? null : Number.isSafeInteger(Number(v)) && Number(v) >= 0 ? Number(v) : NaN);
const TMDB_IMAGE = /^https:\/\/image\.tmdb\.org\/t\/p\/[a-z0-9]{2,10}\/[A-Za-z0-9_-]{1,64}\.(?:jpg|jpeg|png|webp)$/;
const art = (v) => (typeof v === 'string' && TMDB_IMAGE.test(v) ? v : null);

// The key of what's playing, from what the player reports about it ({ titleKey, season, episode }) and the file's
// media key. null: nothing a queue could hold (a clip, live TV).
export function playingKey(about, mediaKey = null) {
  const key = String(about?.titleKey || '');
  if (/^tv:\d+$/.test(key)) return about.season != null && about.episode != null ? `${key}:${Number(about.season)}:${Number(about.episode)}` : null;
  if (/^movie:\d+$/.test(key)) return key;
  return mediaKey ? `m:${mediaKey}` : null;
}

// One item as the server keeps it, or null when it names nothing playable. Only plain facts for drawing it are kept.
export function cleanQueueItem(x, now = Date.now()) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const title = text(x.title);
  if (!title) return null;
  const season = whole(x.season), episode = whole(x.episode), id = whole(x.id);
  const base = { title, addedAt: Number.isFinite(Number(x.addedAt)) && Number(x.addedAt) > 0 ? Math.min(now, Number(x.addedAt)) : now };
  const year = whole(x.year);
  if (year && year > 1800 && year < 3000) base.year = year;
  for (const k of ['poster', 'backdrop', 'still']) if (art(x[k])) base[k] = x[k];
  if (text(x.episodeName)) base.episodeName = text(x.episodeName);
  if (x.type === 'tv') {
    if (!id || !Number.isInteger(season) || !Number.isInteger(episode) || episode < 1) return null;
    return { key: `tv:${id}:${season}:${episode}`, type: 'tv', id, season, episode, ...base };
  }
  if (x.type === 'movie') {
    if (!id) return null;
    delete base.still; delete base.episodeName;
    return { key: `movie:${id}`, type: 'movie', id, ...base };
  }
  if (x.type === 'file') {
    const mediaKey = String(x.mediaKey ?? '');
    if (!mediaKey || mediaKey.length > 400 || /[\u0000-\u001f]/.test(mediaKey)) return null;
    const out = { key: `m:${mediaKey}`, type: 'file', mediaKey, ...base };
    if (Number.isInteger(season) && Number.isInteger(episode)) { out.season = season; out.episode = episode; }
    return out;
  }
  return null;
}

// The queue after one change. body.op:
//   add     { item }   last, unless it's already in (then nothing moves)
//   next    { item }   first; one that's already in moves there
//   remove  { key }    out (played: the same, for one that started playing or was finished)
//   order   { keys }   those keys first, in that order; anything not named keeps its order behind them
//   clear
// A full queue (QUEUE_MAX) takes nothing new. Throws { status, message } for a change that can't be made.
export function queueOp(items, body, now = Date.now()) {
  const list = (Array.isArray(items) ? items : []).filter((i) => i && typeof i.key === 'string');
  const op = String(body?.op || '');
  if (op === 'clear') return [];
  if (op === 'remove' || op === 'played') {
    const key = String(body.key ?? '');
    return list.filter((i) => i.key !== key);
  }
  if (op === 'order') {
    const keys = [...new Set((Array.isArray(body.keys) ? body.keys : []).map(String))];
    const byKey = new Map(list.map((i) => [i.key, i]));
    const first = keys.map((k) => byKey.get(k)).filter(Boolean);
    const named = new Set(first.map((i) => i.key));
    return [...first, ...list.filter((i) => !named.has(i.key))];
  }
  if (op === 'add' || op === 'next') {
    const item = cleanQueueItem(body.item, now);
    if (!item) throw fail(400, 'That can’t go in your queue.');
    const at = list.findIndex((i) => i.key === item.key);
    if (at >= 0 && op === 'add') return Array.isArray(items) && list.length === items.length ? items : list; // nothing changed: the same list
    if (at < 0 && list.length >= QUEUE_MAX) throw fail(409, 'Your queue is full. Play or remove something first.');
    if (at >= 0) return [list[at], ...list.filter((i) => i.key !== item.key)]; // moved up as it was (its added time too)
    return op === 'next' ? [item, ...list] : [...list, item];
  }
  throw fail(400, 'Unknown queue change.');
}

// ---------- the show's place ----------
// The last episode finished of a show ({ season, episode, at }) is where Continue watching and Play pick it up.
// Finishing `ep` normally moves it there, forwards or back (a rewatch). A shuffled episode, like one ticked off by
// hand, only ever moves it forward: the furthest one in order stays the show's place.
const before = (a, b) => a.season < b.season || (a.season === b.season && a.episode < b.episode);
export function placeAfter(cur, ep, { shuffled = false, at = Date.now() } = {}) {
  if (!ep || ep.season == null || ep.episode == null) return cur || null;
  if (cur && shuffled && before(ep, cur)) return cur;
  return { season: ep.season, episode: ep.episode, at };
}

// ---------- Shuffle ----------
// Does the order of this show's episodes matter little (a sitcom, a sketch show, a cartoon, a case-of-the-week
// procedural)? Those get a Shuffle button beside Play; every other show still has Shuffle in its ⋯ menu.
// From TMDB: genreIds (TV genres), showType ("Scripted", "Miniseries", "Talk Show" …), anime, episodes, seasons.
const G = { animation: 16, drama: 18, comedy: 35, crime: 80, documentary: 99, mystery: 9648, family: 10751, kids: 10762, news: 10763, reality: 10764, soap: 10766, talk: 10767 };
export function episodicShow({ genreIds = [], showType = null, anime = false, episodes = null, seasons = null } = {}) {
  const has = (g) => genreIds.includes(g);
  const type = String(showType || '').toLowerCase();
  if (type === 'miniseries' || type === 'documentary' || type === 'news' || type === 'reality') return false;
  if (has(G.soap) || has(G.documentary) || has(G.news) || has(G.reality)) return false;
  if (Number.isFinite(episodes) && episodes > 0 && episodes < 12) return false; // too short to need it
  if (anime) return false; // Japanese animation is nearly always one long story, comedy tag or not
  if (type === 'talk show' || has(G.talk)) return true;
  const perSeason = Number.isFinite(episodes) && Number.isFinite(seasons) && seasons > 0 ? episodes / seasons : null;
  const long = perSeason != null && perSeason >= 15; // network-length seasons: sitcoms and procedurals, not prestige serials
  if (has(G.kids)) return true;
  if (has(G.comedy)) return !has(G.drama) || long; // a comedy; a comedy-drama only when it runs sitcom-length seasons
  if (has(G.animation)) return has(G.family) && !has(G.drama); // cartoons (the comedies were caught above)
  if (has(G.crime) || has(G.mystery)) return long && Number.isFinite(episodes) && episodes >= 40; // case of the week
  return false;
}

// A small seeded random number generator (0 ≤ x < 1), so a shuffle can be replayed in tests.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// "…, Part 2", "… (1)", "… Pt. II": half of a two-parter, which shouldn't be watched alone.
export function twoParter(name) {
  const s = String(name || '');
  return /\b(?:part|pt\.?)\s*(?:\d{1,2}|[ivx]{1,4}|one|two|three)\b/i.test(s) || /\(\s*[1-4]\s*\)\s*$/.test(s) || /\b[1-4]\s*\/\s*[2-4]\s*$/.test(s);
}

const DAY = 24 * 3600 * 1000;
// How likely one episode is, next to the others (1 = an ordinary episode watched a few months ago).
//   ep: { season, episode, name?, episodeEnd? }
//   ctx: { last: { "3:7": ms last watched }, seen: Set|array of "3:7" finished at some time (date unknown),
//          lastOf: { [season]: its last episode number }, finalSeason, now }
export function shuffleWeight(ep, ctx = {}) {
  const tag = `${ep.season}:${ep.episode}`;
  const now = ctx.now ?? Date.now();
  const at = ctx.last?.[tag];
  const seen = ctx.seen instanceof Set ? ctx.seen.has(tag) : Array.isArray(ctx.seen) && ctx.seen.includes(tag);
  let w;
  if (Number.isFinite(at)) {
    const days = Math.max(0, (now - at) / DAY);
    w = days < 7 ? 0.05 : days < 30 ? 0.3 : days < 90 ? 0.7 : days < 365 ? 1 : 1.6;
  } else w = seen ? 1 : 2; // never watched: twice an ordinary one
  const last = ctx.lastOf?.[ep.season];
  if (last != null && (ep.episode === last || ep.episodeEnd === last)) w *= ep.season === ctx.finalSeason ? 0.1 : 0.25; // finales
  if (twoParter(ep.name) || (ep.episodeEnd != null && ep.episodeEnd > ep.episode)) w *= 0.2;
  return w;
}

// One episode of the pool by those weights, or null for an empty pool. skip: Set of "s:e" not to pick now (the one
// playing, the ones this shuffle already played); when that leaves nothing, the round starts over with all of them.
// rng: () => 0 ≤ x < 1.
export function pickShuffle(pool, ctx = {}, rng = Math.random) {
  const all = (pool || []).filter((e) => e && Number.isInteger(e.season) && Number.isInteger(e.episode));
  if (!all.length) return null;
  const skip = ctx.skip instanceof Set ? ctx.skip : new Set(ctx.skip || []);
  let list = all.filter((e) => !skip.has(`${e.season}:${e.episode}`));
  if (!list.length) list = all.length > 1 && ctx.playing ? all.filter((e) => `${e.season}:${e.episode}` !== ctx.playing) : all;
  const weights = list.map((e) => shuffleWeight(e, ctx));
  const total = weights.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
  let r = rng() * total;
  for (let i = 0; i < list.length; i++) { r -= weights[i]; if (r < 0) return list[i]; }
  return list[list.length - 1];
}

// The last episode number of each season in a pool ({ [season]: number }) and the last season, for the finale rule.
// seasons: TMDB's [{ number, first, episodes | total }] when known (a season you only have half of still has its
// real finale); else the highest episode of each season in the pool.
export function seasonEnds(pool, seasons = null) {
  const lastOf = {};
  for (const s of seasons || []) {
    const count = s.episodes ?? s.total;
    if (s.number > 0 && Number.isInteger(count) && count > 0) lastOf[s.number] = (s.first || 1) + count - 1;
  }
  const known = new Set(Object.keys(lastOf).map(Number));
  for (const e of pool || []) {
    const end = e.episodeEnd || e.episode;
    if (!known.has(e.season) && (lastOf[e.season] == null || end > lastOf[e.season])) lastOf[e.season] = end;
  }
  const numbers = Object.keys(lastOf).map(Number);
  return { lastOf, finalSeason: numbers.length ? Math.max(...numbers) : null };
}
