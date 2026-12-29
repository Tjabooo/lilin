// One Download command for films, seasons and single episodes. The person chooses what; this
// chooses how, in a background job the title sheet polls for its state:
//
// Film: already in your library, on the server or downloading? Then nothing new is queued. Else the
// best release (recommend.js) under your profile, size limit and free space, from a title + year
// search (then the original title). No suitable release: a plain reason, never a lesser substitute.
//
// Season: the aired episodes (TMDB) minus what's already here (library, server or queued). Several
// missing: a season pack of exactly that season, added with the episodes you already have switched
// off once its file list arrives, so nothing downloads twice. Episodes the pack turns out not to
// contain, or every missing episode when there's no suitable pack, are found one by one. Episodes
// that can't be found are reported; "Retry unavailable" runs the same command for just those.
//
// Recovery is bounded: a failed search is retried once, a release qBittorrent rejected is not
// picked again for six hours, and an episode never falls back to another show or another season.
//
// Anime (spec.anime: an anime.js context): Nyaa batches like "(01-170)" or "(Season 2) (Batch)" count
// as season packs, several when TMDB lumps seasons together (Frieren's season 1 = two batches), and
// names are matched by every known title and placed on TMDB's numbering ("Black Clover - 176" is
// TMDB's season 2 episode 6). Packs' other seasons are switched off like owned episodes.
//
// Dubbed (spec.dub, anime only): every search asks for dual audio and only dual-audio releases come back
// from it, so packs and single episodes alike are the dub or nothing, never a subtitled substitute.
//
// Another source (deps.alternative: SVT Play, see server.js) takes over where no torrent can: it's asked
// first when spec.preferAlternative says the title is likely to be there, else after the search came up empty.
import crypto from 'node:crypto';
import { showKey } from './shows.js';
import { sameShow, episodesIn, episodeQueries, seasonSet } from './season.js';
import { pickBest, swarmOf, pickEpisode, choose, preferUhdAhead, fitsUhdAhead, fitsSharpWatch, fitsWatch, fidelity, languageFit, dropSuperseded, foreignSubs, pictureScore, diskSize, perItemSize, sourceOf, isDualAudio, bitrateOf, swarmSpeed, packTitle, PLAY_MARGIN, MIN_SEEDERS } from './recommend.js';
import { seasonPacks, packQueries, episodeQueriesAnime } from './anime.js';
import { withoutPaths } from './plain-error.js';

const jobs = new Map();          // id -> job
const JOB_TTL = 60 * 60 * 1000;
const MAX_EPISODES = 40;         // without TMDB, episodes are probed until two in a row aren't found
const PACK_FROM = 3;             // fewer missing episodes than this: fetch them one by one
const REJECTED_TTL = 6 * 60 * 60 * 1000;
const rejected = new Map();      // magnet / ref -> when qBittorrent refused it
const pad = (n) => String(n).padStart(2, '0');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const episodeList = (eps) => eps.map((e) => `E${pad(e)}`).join(', ');

export function smartJob(id, { userId, owner = false } = {}) {
  const j = jobs.get(id);
  if (!j) return null;
  if (userId != null && !owner && j.requester !== userId) return null;
  const { requester, target, ...view } = j;
  return view;
}

// spec: { type: 'movie' | 'tv', title, year?, originalTitle?, season?, episodes? (only these), range? (episodes is a
//   chosen range: batches may serve it), anime? (context), upgrade? ({ episodes, bytes, names, quality }: the season
//   as it is now; only a clearly better season pack is downloaded, and deps.upgrading() swaps the old files later),
//   want: { profile, prefer, quality, maxBytes, audioLang }, subs?, requester?, dub? (dual-audio releases only) }
// deps: { parseName, searchTorrents, magnetFor1337x, addDownload, wantSubtitles?, log?, sleep?,
//   filmHave?(), freeBytes?(type), seasonEpisodes?(title, year, season), haveEpisodes?(key, season, ctx),
//   trimPack?(link, season, owned, ctx), removePack?(link), inOrder?(added, season) (episodes in order),
//   upgrading?(added, season) (replace the old episodes as the new ones finish) }
export function startSmartJob(spec, deps) {
  for (const [id, j] of jobs) if (j.state !== 'running' && Date.now() - j.started > JOB_TTL) jobs.delete(id);
  const key = showKey(spec.title);
  const only = Array.isArray(spec.episodes) && spec.episodes.length ? [...new Set(spec.episodes)].sort((a, b) => a - b) : null;
  const target = (spec.type === 'tv' ? `tv:${key === 'housemd' ? 'house' : key}:${spec.season}:${only?.join(',') || 'all'}` : `movie:${key}:${spec.year || ''}`)
    + (spec.want?.extraUhd ? ':4k' : '') + (spec.upgrade || spec.lift ? ':upgrade' : '') + (spec.dub ? ':dub' : '');
  const running = [...jobs.values()].find((j) => j.state === 'running' && j.requester === (spec.requester ?? null) && j.target === target);
  if (running) return running.id; // pressing Download twice never queues anything twice
  const job = {
    id: crypto.randomBytes(6).toString('hex'), type: spec.type, title: spec.title, season: spec.season ?? null,
    requester: spec.requester ?? null, target, started: Date.now(), state: 'running', step: 'Finding a download…',
    outcome: null, message: null, total: null, have: [], queued: [], added: [], unavailable: [], upcoming: 0, error: null,
    ...(spec.dub ? { dub: true } : {}), ...(spec.story ? { story: spec.story } : {}), // story: download-story.js, the same one through every retry
  };
  jobs.set(job.id, job);
  if (spec.type === 'tv' && spec.originalTitle) Object.defineProperty(job, 'originalTitle', { value: spec.originalTitle, writable: true });
  // Remakes under the same name too (The Twilight Zone 1959, 1985, 2002 and 2019: 2026-12-10 a 1959 season got
  // the 2019 show's first episode and season and a 1985 pack): a release naming another year is someone else's.
  if (spec.type === 'tv' && deps.titleTwin && !deps.isTwin) deps = twinGuarded(deps, spec);
  if (spec.dub) deps = dubbedOnly(deps);
  (spec.type === 'tv' ? (spec.upgrade ? runUpgrade : runSeason)(job, { ...spec, only }, deps) : runFilm(job, spec, deps)).catch((e) => {
    job.state = 'failed';
    job.error = e.status === 503 ? 'Lilin can’t get new titles right now.' : withoutPaths(e.message || String(e));
    job.message = job.error;
    job.step = null;
    deps.log?.(`[smart] ${spec.title}${spec.season != null ? ` S${pad(spec.season)}` : ''}: ${e.message || e}`);
  }).finally(() => {
    for (const fn of doneListeners) { try { fn(smartJob(job.id), spec); } catch (e) { deps.log?.(`[smart] ${spec.title}: ${e.message || e}`); } }
  });
  return job.id;
}
// Told about every job once it has ended (waits.js: what a Download found, a dead pick's retry that found nothing).
const doneListeners = new Set();
export function onJobDone(fn) { doneListeners.add(fn); return () => doneListeners.delete(fn); }

// "dual" finds every spelling on the torrent sites ("Dual-Audio", "Dual Audio", "DUAL"); "DualAudio" as a
// search word finds next to nothing. The names are then checked, because sites match loosely.
function dubbedOnly(deps) {
  return { ...deps, undubbed: deps, searchTorrents: async (query, type, opts) => {
    const found = await deps.searchTorrents(`${query} dual`, type, opts);
    return { ...found, results: (found.results || []).filter((r) => isDualAudio(r.name)) };
  } };
}

// A show whose English name another show also has ("Evil": Swedish Ondskan 2023 and the American Evil 2019): its
// releases go by its own name ("Ondskan S01E01"), and a release under the English name counts only with the right
// year in it. Same-name remakes (The Twilight Zone): a release with another show's year in its name never counts. Nothing else under that name can be told apart (2026-11-21: Ondskan got the American Evil's episodes).
// deps.titleTwin(): another TMDB show carries the English name (asked once, on the first search).
function twinGuarded(deps, spec) {
  let twin = null;
  const isTwin = () => (twin ||= Promise.resolve().then(() => deps.titleTwin()).then(Boolean, () => false));
  return { ...deps, isTwin, searchTorrents: async (query, type, opts) => {
    const found = await deps.searchTorrents(query, type, opts);
    if (!await isTwin()) return found;
    return { ...found, results: (found.results || []).filter((r) => twinFits(r.name, spec, deps.parseName)) };
  } };
}
export function twinFits(name, { title, originalTitle, year }, parseName) {
  // The name before the season or episode ("Evil.2019.S01.1080p" -> "Evil 2019"): packs keep "S01" in the parsed title.
  const head = String(name).replace(/[._]+/g, ' ').split(/\b(?:S\d{1,2}|season\s?\d{1,2}|\d{1,2}x\d{2,3})\b/i)[0].trim();
  const p = parseName(head || name, { file: false });
  const near = Boolean(p.year && year && Math.abs(p.year - year) <= 1);
  if (p.year && year && !near) return false;
  // A show with its own name: under the shared English name only with its year. Same-name remakes have nothing
  // else to tell them apart by, so a release without a year counts.
  if (originalTitle && sameShow(p.title, title) && !sameShow(p.title, originalTitle)) return near;
  return true;
}
// Every name the show's releases go by, the likeliest first: its own name before the English one when the English
// one is shared (job.twin), and House's aliases.
const ALIASES = { house: ['House MD'], housemd: ['House'] };
function showNames(job) {
  const names = job.twin ? [job.originalTitle, job.title] : [job.title, job.originalTitle];
  return [...new Set(names.filter(Boolean).flatMap((t) => [t, ...(ALIASES[showKey(t)] || [])]))];
}
const ofShow = (name, job) => showNames(job).some((t) => sameShow(name, t));

const hashOf = (r) => /btih:([a-z0-9]+)/i.exec(r.magnet || '')?.[1]?.toLowerCase() || null;
// A pack whose file list arrived but no file in it could be read (no episode numbers Lilin knows):
// its name already matched the season, so it's kept whole instead of being thrown away.
const unreadable = (trim) => Boolean(trim?.covered && !trim.covered.size && !trim.allOwned);
const usable = (r) => !isFake(r) && !isSlow(r) && !fakeUploaders.has(uploaderOf(r)) && (!rejected.has(r.magnet || r.ref) || Date.now() - rejected.get(r.magnet || r.ref) > REJECTED_TTL);

// ---- fake releases (fake-release.js) ----
// A torrent found to hold a program instead of a video is never picked again (by info hash, or by
// its 1337x page when the search result had no magnet). Fakes copy real release names, so a name
// alone never counts. origins: which job added each torrent, so a removed fake can be replaced.
const fakes = new Set();
const origins = new Map();       // info hash -> { spec, deps, ref, at }
// Fakes come from throwaway uploader accounts: once one of their uploads held a program, the rest of that account's
// uploads on that site are skipped too, before anything is downloaded. Shared names ("Anonymous") never count.
const fakeUploaders = new Set();  // "site:uploader"
const GENERIC_UPLOADER = /^(anonymous|unknown|n\/?a|-|)$/i;
export const uploaderOf = (r) => (r?.uploader && !GENERIC_UPLOADER.test(String(r.uploader).trim()) ? `${r.source || ''}:${String(r.uploader).trim().toLowerCase()}` : null);
const ORIGIN_TTL = 24 * 60 * 60 * 1000;
const hashOfLink = (link) => /btih:([a-z0-9]+)/i.exec(String(link || ''))?.[1]?.toLowerCase() || null;
function isFake(r) {
  const hash = hashOf(r);
  return Boolean((hash && fakes.has(hash)) || (r.ref && fakes.has(`ref:${r.ref}`)));
}
// Uploads that turned out to be a different film with the same name (same-name-film.js): a real
// upload, so only skipped for the film it was mistaken for. "hash" or "ref:..." -> Set of TMDB film ids.
const wrongFilms = new Map();
function wrongFilmMark(key, filmId) {
  if (!key || !filmId) return;
  if (!wrongFilms.has(key)) wrongFilms.set(key, new Set());
  wrongFilms.get(key).add(Number(filmId));
}
export function isWrongFilm(r, filmId) {
  if (!filmId) return false;
  const hash = hashOf(r) || r.hash;
  return Boolean((hash && wrongFilms.get(String(hash).toLowerCase())?.has(Number(filmId)))
    || (r.ref && wrongFilms.get(`ref:${r.ref}`)?.has(Number(filmId))));
}
// Remembered fakes from earlier runs (server.js keeps them in a file).
export function loadFakes(list) {
  for (const f of list || []) {
    if (f.notFilm) { wrongFilmMark(f.hash && String(f.hash).toLowerCase(), f.notFilm); if (f.ref) wrongFilmMark(`ref:${f.ref}`, f.notFilm); continue; }
    if (f.hash) fakes.add(String(f.hash).toLowerCase()); if (f.ref) fakes.add(`ref:${f.ref}`);
    if (f.uploader) fakeUploaders.add(f.uploader);
  }
}
// The server removed this torrent as a fake: block it, and run the job that added it again. The new
// job sees every other episode already on its way, so it looks for just what the fake was meant to be.
// Returns { ref, retried } (ref: to remember with the hash), or null when Lilin's search didn't add it.
// notFilm: the TMDB id of the film it was taken for, when it's really another film of the same name
// (blocked for that film only).
// retry false: something else already took its place (a spare, cold-start.js), so nothing runs again.
export function fakeFound(hash, { notFilm = null, retry = true, ref = null, uploader = null } = {}) {
  hash = String(hash || '').toLowerCase();
  const origin = origins.get(hash);
  origins.delete(hash);
  ref ||= origin?.ref || null;
  uploader ||= origin?.uploader || null;
  if (notFilm) { wrongFilmMark(hash, notFilm); if (ref) wrongFilmMark(`ref:${ref}`, notFilm); } else {
    fakes.add(hash);
    if (ref) fakes.add(`ref:${ref}`);
    if (uploader) fakeUploaders.add(uploader);
  }
  if (!retry || !origin || Date.now() - origin.at > ORIGIN_TTL) return origin || ref || uploader ? { ref, uploader: notFilm ? null : uploader, retried: null } : null;
  const { only, ...spec } = origin.spec;
  return { ref, uploader: notFilm ? null : uploader, retried: startSmartJob(spec, origin.deps) };
}

// A first-time watch switched to a spare release (cold-start.js): the new download takes over the old one's place,
// so a fake or slow verdict on it later runs the same Download again, and the job shows the release it now uses.
// slow: the old one couldn't deliver (no file list, or far too slow): the next Download skips it for a day too.
export function raceSwapped(oldHash, newHash, { name, link = null, ref = null, uploader = null, slow: wasSlow = false } = {}) {
  oldHash = String(oldHash || '').toLowerCase();
  newHash = String(newHash || '').toLowerCase();
  if (wasSlow) slow.set(oldHash, Date.now());
  const origin = origins.get(oldHash);
  origins.delete(oldHash);
  if (origin) {
    origins.set(newHash, { ...origin, ref: ref || null, uploader, at: Date.now(), need: null });
    if (origin.spec.subs?.length && link) origin.deps.wantSubtitles?.(link, origin.spec.subs, name);
  }
  for (const j of jobs.values()) for (const a of j.added) if (a.hash === oldHash) Object.assign(a, { hash: newHash, name });
  return Boolean(origin);
}

// ---- slow swarms (server.js measures them) ----
// Best Quality has to play while it downloads (recommend.js, streamable). The seeder count is only a
// guess at a swarm's speed, so the server measures each Best download's first minutes; one that can't
// keep up with its own picture is removed and its Download runs again without it, once per Download.
const slow = new Map();          // info hash -> when it was found too slow
const SLOW_TTL = 24 * 60 * 60 * 1000;
function isSlow(r) {
  // A search result with only a page link (1337x) has no hash yet: it's skipped by that link instead.
  const at = slow.get(hashOf(r)) || (r.ref ? slow.get(`ref:${r.ref}`) : null);
  return Boolean(at && Date.now() - at < SLOW_TTL);
}
// The speed (bytes/s) this download needs to play while it downloads, null when it isn't measured
// (not a Best pick, an upgrade, or already the second try).
const needOf = (r, want, kind) => (want.profile === 'best' && want.stream !== false ? bitrateOf(r, want, kind) * PLAY_MARGIN || null : null);
export function swarmNeed(hash) {
  const o = origins.get(String(hash || '').toLowerCase());
  return o?.need && !o.spec.retry && Date.now() - o.at < ORIGIN_TTL ? { need: o.need, guess: o.guess, seeders: o.seeders, title: o.spec.title } : null;
}
// A download Lilin picked that the server may give up on as dead (no seeders, no data for a while), so its Download
// can run again with another release. null when there's no Download to rerun (added by hand, before a restart, or
// already the second try).
export function deadCandidate(hash) {
  const o = origins.get(String(hash || '').toLowerCase());
  return o && !o.spec.retry && Date.now() - o.at < ORIGIN_TTL ? { title: o.spec.title } : null;
}
// A dead download someone pressed Play past (server.js stuckEpisodes): not picked again for a day. Nothing runs again.
export function passOver(hash) {
  hash = String(hash || '').toLowerCase();
  slow.set(hash, Date.now());
  const ref = origins.get(hash)?.ref;
  if (ref) slow.set(`ref:${ref}`, Date.now());
}
// The server removed this download as too slow: never pick it again for a day, and run its Download
// again (marked as the retry, so a second slow pick stays). Returns the new job's id, or null.
export function slowFound(hash) {
  hash = String(hash || '').toLowerCase();
  slow.set(hash, Date.now());
  for (const [h, at] of slow) if (Date.now() - at > SLOW_TTL) slow.delete(h);
  const origin = origins.get(hash);
  origins.delete(hash);
  if (origin?.ref) slow.set(`ref:${origin.ref}`, Date.now());
  if (!origin || origin.spec.retry) return null;
  const { only, ...spec } = origin.spec;
  return startSmartJob({ ...spec, retry: true }, origin.deps);
}

// Search sites sort by popularity and cut the list short, so a quiet remux may never show up in a plain
// search. Best Quality also asks for the good stuff by name (under the main title, to keep it quick).
const QUALITY_WORDS = ['2160p', '1080p', 'BluRay', 'REMUX'];
const seasonQueries = (titles, season, profile) => [
  ...titles.flatMap((t) => [`${t} S${pad(season)}`, `${t} Season ${season}`]),
  ...(profile === 'best' ? QUALITY_WORDS.map((w) => `${titles[0]} S${pad(season)} ${w}`) : []),
];

// A search that throws is retried once after a short pause; a 503 (not configured) is final.
// opts: { good, wait, hurry? } for a quick search (torrents.js): good(result) says a result settles it; until one turns up
// the slower sites get up to `wait` ms (or until the hurry promise settles). Each Download has SEARCH_PATIENCE of such
// waiting in all (patience(job)).
async function search(query, type, deps, opts) {
  try { return (await deps.searchTorrents(query, type, opts)).results || []; } catch (e) {
    if (e.status === 503) throw e;
    await (deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms))))(1500);
    return (await deps.searchTorrents(query, type, opts)).results || [];
  }
}
// The pick, with its seeders checked when they haven't been: a 1337x row gives its hash only on its own page, and its count
// can be years old (2026-12-22 Deadpool 2: 95 listed, 6 in truth). Far fewer than listed: the other unchecked rows aren't
// believed either (they stay in, under the seeder floor), and the choice is made again.
// choose() -> { pick }; pool: the rows it chooses from; deps.confirmSeeders(row) -> the live count, null when there's no telling.
const LIVE_TRIES = 3;
export async function chooseLive(choose, pool, deps) {
  let best = choose();
  const unchecked = (r) => !r.live && !r.magnet && Boolean(r.ref);
  for (let i = 0; i < LIVE_TRIES && deps.confirmSeeders && best.pick && unchecked(best.pick); i++) {
    const { ref, name, seeders } = best.pick;
    const n = await Promise.resolve(deps.confirmSeeders(best.pick)).catch(() => null);
    if (n == null) break;
    for (const r of pool) if (r.ref === ref) Object.assign(r, { listed: seeders, seeders: n, live: true });
    if (n < seeders / 2) {
      deps.log?.(`[smart] ${name}: listed with ${seeders} seeders, ${n} in truth`);
      for (const r of pool) if (unchecked(r) && r.seeders >= MIN_SEEDERS) Object.assign(r, { listed: r.seeders, seeders: MIN_SEEDERS - 1 });
    }
    best = choose();
  }
  return best;
}
const SEARCH_PATIENCE = 20_000;
const GOOD_SEEDERS = 20;        // a matching release this lively settles a quick search
const patience = (job, good) => ({ good, wait: Math.max(0, job.started + SEARCH_PATIENCE - Date.now()) });
// Someone is about to watch what this Download brings (not a background job, not an upgrade, not nobody's).
const watchingNow = (spec, deps) => spec.requester != null && !spec.background && !spec.upgrade && Boolean(deps.coldStart);

async function add(r, mediaType, spec, deps, need = null, bytes = r.size) {
  const link = r.magnet || await deps.magnetFor1337x(r.ref);
  if (!link) throw new Error('No download link was available.');
  try {
    const result = await deps.addDownload({ link, name: r.name, mediaType, bytes });
    const hash = hashOfLink(link);
    if (hash && !result?.existing) {
      origins.set(hash, { spec, deps: deps.undubbed || deps, ref: r.magnet ? null : r.ref || null, at: Date.now(),
        need, guess: swarmSpeed(r.seeders), seeders: r.seeders, uploader: uploaderOf(r) });
      for (const [h, o] of origins) if (Date.now() - o.at > ORIGIN_TTL) origins.delete(h);
    }
    if (spec.subs?.length) deps.wantSubtitles?.(link, spec.subs, r.name);
    return { link, hash, ...(result || {}) };
  } catch (e) {
    // Only the release's own fault counts: qBittorrent being down or refusing sign-ins (5xx) says nothing about it,
    // and the best release would otherwise be passed over for six hours once it's back.
    if (!(e.status >= 500)) rejected.set(r.magnet || r.ref, Date.now());
    throw e;
  }
}

// The releases that would have been picked next (best first), for a first-time watch's spares (cold-start.js).
const RESERVES = 6; // releases kept ready for when the first two are as slow as the pick (cold-start.js)
function nextPicks(pool, pick, choosePick, n = 2, more = 0) {
  const out = [];
  const same = (a, b) => a === b || a.name === b.name || (hashOf(a) && hashOf(a) === hashOf(b));
  let left = dropSuperseded(pool).filter((r) => !same(r, pick)); // never a broken original as the spare for its own REPACK
  for (let i = 0; i < n && left.length; i++) {
    const next = choosePick(left).pick;
    if (!next) break;
    out.push(next);
    left = left.filter((r) => !same(r, next));
  }
  // A 4K (or 1440p) pick keeps one 1080p-or-lighter spare: the copy that can play now if the sharp one can't keep up
  // (cold-start.js tries it first then, and the 4K follows in the background).
  const sharp = (r) => ['2160p', '1440p'].includes(r?.quality);
  if (sharp(pick) && !out.some((r) => !sharp(r))) {
    const light = choosePick(left.filter((r) => r.quality && !sharp(r))).pick;
    if (light) { if (out.length >= n) out.pop(); out.push(light); }
  }
  if (!more) return out;
  // The ones after those, for a race where none of the first can deliver (cold-start.js reserves).
  const rest = nextPicks(pool.filter((r) => !out.some((o) => same(o, r))), pick, choosePick, more, 0);
  return [...out, ...rest];
}
// Someone is about to watch what was just added (not a background job, not someone else's download): watch-ready
// from the start, with spares in case the pick can't deliver. True when it's being looked after that way.
// Spares keep the seeder floor (recommend.js MIN_SEEDERS) whenever the pick meets it: a spare takes over without a
// second look when the pick can't deliver (2026-12-07: Angel Beats' 98-seeder batch was replaced by a 0-seeder one).
function coldStart(added, pick, alternatives, spec, deps, where) {
  if (!watchingNow(spec, deps) || added.existing || !added.hash) return false;
  const floor = (pick.seeders || 0) >= MIN_SEEDERS ? (list) => (list || []).filter((r) => (r.seeders || 0) >= MIN_SEEDERS) : (list) => list || [];
  alternatives = floor(alternatives);
  if (where?.more) { const more = where.more; where = { ...where, more: async () => floor(await more()) }; }
  try { deps.coldStart({ hash: added.hash, name: pick.name, alternatives, ...where }); return true; } catch (e) { deps.log?.(`[smart] ${spec.title}: ${e.message}`); return false; }
}

// Why a Download found nothing, when waiting for it would help (waits.js, "Get it when it's out"): job.verdict =
//   { reason: 'no-seeders' }  copies of it are out there, but every one is a dead swarm (or died on Lilin within the day)
//   { reason: 'not-found' }   no copy of it has turned up at all (an episode that aired an hour ago, a film nobody uploaded)
//   { reason: 'not-out', date } it hasn't come out yet (TMDB's air date, YYYY-MM-DD, or null)
// No verdict: something else stood in the way (a size limit, free space, an exact quality), which waiting won't fix.
export const NOBODY_SHARING = 'It’s out, but nobody’s sharing it right now.';
// The releases a verdict goes by: fakes left out, the ones that died on Lilin today (slow) counted as dead.
const asKnown = (list) => list.filter((r) => !isFake(r)).map((r) => (isSlow(r) ? { ...r, seeders: 0 } : r));
const verdictOf = ({ found, alive }) => (!found ? 'not-found' : !alive ? 'no-seeders' : null);

const done = (job, outcome, message) => {
  job.state = 'done'; job.outcome = outcome; job.step = null;
  // "Nothing matched" means no dub here; a size limit or a season that hasn't aired keeps its own reason.
  job.message = job.dub && outcome === 'none' && /clearly matches|Couldn’t find/.test(message)
    ? 'No dubbed (dual-audio) release of this was found, so nothing was added.' : message;
};

// spec.anime may still be on its way (AniList is slow): a promise, waited for here, never fatal.
async function animeOf(job, spec) {
  if (!spec.anime?.then) return spec.anime || null;
  job.step = 'Looking up the anime…';
  spec.anime = await spec.anime.catch(() => null);
  job.step = 'Finding the best copy…';
  return spec.anime;
}

// True when the other source took the whole request. Never fatal: torrents are still there.
async function tryAlternative(job, deps, request) {
  if (!deps.alternative) return null;
  job.step = 'Checking SVT Play…';
  try { return await deps.alternative(request); } catch (e) {
    deps.log?.(`[smart] ${job.title}: the other source failed: ${e.message || e}`);
    return null;
  } finally { job.step = 'Finding the best copy…'; }
}

async function runFilm(job, spec, deps) {
  await animeOf(job, spec);
  // lift: the film is here below the best picture its screen shows (the player's "Get a sharper copy"): the best
  // release that beats it follows as another version (versions.js), in the background. spec.lift = the quality here.
  const lift = spec.lift || null;
  const have = await deps.filmHave?.();
  if (lift && have === 'downloading') return done(job, 'queued', 'A copy of this film is already on its way.');
  if (spec.forServer && (have === 'library' || have === 'server')) return done(job, 'have', 'Already on the server.');
  if (spec.forServer && have === 'downloading') return done(job, 'queued', 'Already downloading on the server.');
  if (lift) { /* it's here on purpose */ } else if (have === 'library') return done(job, 'have', 'Already in your library.');
  if (have === 'server') return done(job, 'have', 'It was already on the server, so it’s in your library now.');
  if (have === 'downloading') return done(job, 'queued', 'Already on its way.');
  const fromAlternative = (alt) => {
    job.added.push({ name: alt.name, quality: alt.quality || null, size: null, source: alt.source });
    done(job, 'started', alt.message);
  };
  if (spec.preferAlternative && !lift) {
    const alt = await tryAlternative(job, deps, { type: 'movie' });
    if (alt) return fromAlternative(alt);
  }
  const freeBytes = await deps.freeBytes?.('movie');
  // Someone is waiting to watch: the best copy for their screen and line whose swarm can feed it while it plays
  // (recommend.js, want.cold); a better one only follows when it couldn't have started in time (BETTER_FOLLOWS).
  const cold = !lift && watchingNow(spec, deps);
  const want = { ...spec.want, type: 'movie', title: spec.title, year: spec.year, freeBytes, anime: Boolean(spec.anime), aliases: spec.anime?.keys || [], cold,
    ...(lift ? { profile: 'best', stream: false } : {}) };
  const names = [spec.title, spec.originalTitle, ...(spec.anime?.queryTitles || [])].filter(Boolean);
  const queries = [...new Set([...names.map((t) => [t, spec.year].filter(Boolean).join(' ')), spec.title, ...(spec.anime?.queryTitles || []),
    ...(want.profile === 'best' ? QUALITY_WORDS.map((w) => [spec.title, spec.year, w].filter(Boolean).join(' ')) : [])])];
  const keys = new Set([showKey(spec.title), ...want.aliases]);
  const good = (r) => !r.cam && r.seeders >= GOOD_SEEDERS && usable(r) && ((p) => p.season == null && keys.has(showKey(p.title))
    && (!spec.year || !p.year || Math.abs(p.year - spec.year) <= 1))(deps.parseName(r.name, { file: false }));
  // Lifting a thin copy for a 1080p screen (want.screen 'hd'): a bigger 1080p, nothing it couldn't show.
  const fine = (r) => usable(r) && !isWrongFilm(r, spec.tmdbId)
    && !(lift && want.screen === 'hd' && (RES_RANK[r.quality] ?? 2) > RES_RANK['1080p']);
  let results = [], best = { pick: null, why: null }, failures = 0;
  const run = (query) => search(query, 'movie', deps, patience(job, good)).catch((e) => { if (e.status === 503) throw e; failures++; return null; });
  if (want.profile === 'best') {
    // Best Quality: every search before choosing, side by side.
    for (const found of await Promise.all(queries.map(run))) if (found) results.push(...found);
    best = pickBest(results.filter(fine), want, deps.parseName);
  } else {
    for (const query of queries) {
      const found = await run(query);
      if (!found) continue;
      results = [...results, ...found];
      best = pickBest(results.filter(fine), want, deps.parseName);
      if (best.pick) break;
    }
  }
  if (best.pick) best = await chooseLive(() => pickBest(results.filter(fine), want, deps.parseName), results, deps);
  // Sharper = a higher resolution, or for a thin copy (spec.liftBytes, server.js thinFilm) the same one at twice the size.
  const sharper = (p) => (RES_RANK[p.quality] ?? -1) > (RES_RANK[lift] ?? 2)
    || (spec.liftBytes > 0 && (RES_RANK[p.quality] ?? -1) === (RES_RANK[lift] ?? 2) && (p.size || 0) >= 2 * spec.liftBytes);
  if (lift && best.pick && !sharper(best.pick)) best = { pick: null, why: `There’s no sharper copy than ${lift} around yet.` };
  if (lift && !best.pick) return done(job, 'none', best.why || 'There’s no sharper copy around yet.');
  if (!best.pick) {
    const alt = spec.preferAlternative ? null : await tryAlternative(job, deps, { type: 'movie' });
    if (alt) return fromAlternative(alt);
    if (failures === queries.length) throw new Error('The torrent sites aren’t answering. Try again shortly.');
    const verdict = verdictOf(swarmOf(asKnown(results.filter((r) => !isWrongFilm(r, spec.tmdbId))), want, deps.parseName));
    if (verdict) {
      job.verdict = { reason: verdict };
      if (verdict === 'no-seeders') return done(job, 'none', NOBODY_SHARING);
    }
    return done(job, 'none', best.why || 'Couldn’t find a good copy of this yet.');
  }
  job.step = 'Starting download…';
  const added = await add(best.pick, 'movie', spec, deps, needOf(best.pick, want, 'movie'));
  job.added.push({ name: best.pick.name, quality: best.pick.quality, size: best.pick.size || null, seeders: best.pick.seeders, hash: added.hash || null });
  if (lift) return done(job, 'started', best.pick.quality === lift ? `A sharper ${lift} copy is on its way. It plays from next time.`
    : `The ${best.pick.quality === '2160p' ? '4K' : best.pick.quality} version is on its way. If you’re watching, playback moves to it once it’s ready.`);
  const pool = results.filter(fine);
  const better = cold ? betterCopy(pool, best.pick, { ...want, freeBytes: Number.isFinite(freeBytes) ? freeBytes - (best.pick.size || 0) : freeBytes }, deps) : null;
  if (better) deps.log?.(`[smart] ${spec.title}: ${best.pick.name} to watch now; ${better.name} follows once it plays`);
  coldStart(added, best.pick, deps.coldStart ? nextPicks(pool, best.pick, (list) => pickBest(list, want, deps.parseName), 2, RESERVES) : [], spec, deps,
    { kind: 'movie', ...(better ? { better } : {}) });
  done(job, 'started', 'On its way. It’ll be ready to watch soon.');
}

// Best Quality's own pick when a first-time watch couldn't start on it (its swarm too thin to feed it while it plays):
// downloaded in the background as another version once the person is watching (cold-start.js followUp), when its
// picture is clearly better. Same screen, line and no-remux rules as the first pick (recommend.js choose).
const BETTER_FOLLOWS = 0.75;     // picture score (recommend.js) it has to be ahead by
const RES_RANK = { '2160p': 4, '1440p': 3, '1080p': 2, '720p': 1, SD: 0 };
// want.screen 'hd' (a 1080p screen, server.js downloadWant): nothing sharper than 1080p follows, it couldn't show it.
function betterCopy(pool, pick, want, deps) {
  const full = pickBest(pool, { ...want, cold: false, stream: false }, deps.parseName).pick;
  if (!full || full === pick || full.name === pick.name) return null;
  if (want.screen === 'hd' && (RES_RANK[full.quality] ?? 2) > RES_RANK['1080p']) return null;
  if ((RES_RANK[full.quality] ?? -1) > (RES_RANK[pick.quality] ?? 2)) return full;
  // A browser without HEVC would only get an H.264 copy made of a same-resolution HEVC: nothing gained.
  if (want.hevc === false && /\b(x265|hevc|h[ .]?265|av1)\b/i.test(full.name)) return null;
  if (want.profile !== 'best') return null;
  return pictureScore(full, want, 'movie') - pictureScore(pick, want, 'movie') >= BETTER_FOLLOWS ? full : null;
}

async function runSeason(job, spec, deps) {
  job.twin = Boolean(await deps.isTwin?.());
  await animeOf(job, spec);
  const { season } = spec;
  let { only } = spec;
  const plan = deps.seasonEpisodes ? await deps.seasonEpisodes(spec.title, spec.year, season) : null;
  if (plan?.title) job.title = plan.title;
  let aired = null;
  if (Array.isArray(plan?.episodes)) {
    aired = [...new Set(plan.episodes.filter((e) => e.aired && Number.isInteger(e.episode) && e.episode > 0).map((e) => e.episode))].sort((a, b) => a - b);
    job.upcoming = plan.episodes.length - aired.length;
    if (!aired.length && job.upcoming) job.verdict = { reason: 'not-out', date: firstAirDate(plan.episodes) };
    if (!aired.length) return done(job, 'none', job.upcoming ? 'None of this season’s episodes have aired yet.' : 'TMDB lists no episodes for this season.');
  }
  // Part of a pack (spec.window, SEASON_WINDOW_EPISODES): a whole season asked for brings the episode they're up to
  // and the next few, not all of it; Keep ahead fetches the rest as they watch (from the same pack, switched back on).
  // 2026-12-09..17: 950 of 1,114 downloaded episodes were never opened by anyone, nearly all from whole packs.
  if (!only && spec.window > 0 && aired?.length > spec.window) {
    const seen = (await Promise.resolve(deps.finishedEpisodes?.(season)).catch(() => null)) || new Set();
    const from = Math.max(0, aired.findIndex((e) => !seen.has(e)));
    only = aired.slice(from, from + spec.window);
    job.window = { from: only[0], to: only[only.length - 1], of: aired.length };
  }
  const wanted = only ? only.filter((e) => !aired || aired.includes(e)) : aired;
  // Chosen episodes the season doesn't have at all (not merely unaired): said out loud, never passed off as "ready".
  // (2026-12-08: "Naruto Shippuden S03 E4,5,6" and "Hunter x Hunter S02 E54,55,56" were asked for in the background;
  // TMDB numbers those seasons 54-71 and 63-136, so both jobs ended "ready to watch" without a word or a download.)
  if (only && Array.isArray(plan?.episodes)) {
    const listed = plan.episodes.map((e) => e.episode).filter((e) => Number.isInteger(e) && e > 0);
    const unknown = only.filter((e) => !listed.includes(e));
    if (unknown.length && listed.length) {
      deps.log?.(`[smart] ${job.title} S${pad(season)}: no ${episodeList(unknown)} in this season (TMDB numbers it ${Math.min(...listed)}-${Math.max(...listed)})`);
      if (unknown.length === only.length) return done(job, 'none', 'This season has no episodes with those numbers.');
    }
    // Chosen episodes that haven't aired yet (the next one of a weekly show): said so, with the day it airs. (Until
    // 2026-12-21 they fell out of the wanted list and the job said "This episode is ready to watch".)
    // Background work (Keep ahead at the end of what's out) keeps its quiet "have": nothing is missing yet there.
    const notYet = only.filter((e) => !aired?.includes(e) && listed.includes(e));
    if (!spec.background && aired && notYet.length && notYet.length === only.filter((e) => listed.includes(e)).length) {
      job.verdict = { reason: 'not-out', date: firstAirDate(plan.episodes.filter((e) => notYet.includes(e.episode))) };
      return done(job, 'none', notYet.length === 1 ? `Episode ${notYet[0]} hasn’t aired yet.` : 'These episodes haven’t aired yet.');
    }
  }
  job.total = aired ? aired.length : null;
  job.step = 'Checking which episodes you have…';
  const ctx = spec.anime || null;
  const have = (await deps.haveEpisodes?.(showKey(job.title), season, ctx)) || new Set();
  const queued = have.queued || new Set();
  job.have = (wanted || [...have]).filter((e) => have.has(e) && !queued.has(e));
  job.queued = (wanted || [...queued]).filter((e) => queued.has(e));
  const missing = wanted ? wanted.filter((e) => !have.has(e)) : null;
  if (missing && !missing.length) {
    return done(job, job.queued.length ? 'queued' : 'have', job.queued.length ? 'The rest are on their way.'
      : only && only.length > 1 ? 'These episodes are ready to watch.' : only ? 'This episode is ready to watch.' : 'This season is ready to watch.');
  }
  // A chosen range (episodes 150-200 of a long anime season): a batch still serves it, with the
  // episodes outside the range switched off like ones you already have.
  const outside = only && aired ? aired.filter((e) => !only.includes(e)) : [];
  // A window (part of a pack) is a range too: the season pack serves it with everything else switched off, so Keep ahead
  // later switches the next files of the same pack on. (Searched episode by episode instead, Breaking Bad S02 came as
  // four 6 GB 2160p single episodes on 2026-12-20, where the season's 1080p pack was right there.)
  const ranged = Boolean((spec.range || job.window) && only && missing && missing.length >= PACK_FROM && aired);
  const inRange = (e) => !only || only.includes(e);
  let freeBytes = await deps.freeBytes?.('tv');
  const want = { ...spec.want, title: job.title, titles: showNames(job), season, anime: Boolean(ctx) };
  const covered = new Set();
  let packWhy = null;
  // A batch already on the server beats a fresh one for the rest of a season: one release throughout,
  // no second copy. Best Quality still goes for the best out there.
  const hereHashes = want.profile === 'best' ? new Set() : await Promise.resolve(deps.torrentsHere?.()).catch(() => null) || new Set();
  const onServer = (list) => list.filter((r) => hereHashes.has(hashOf(r)));
  const fromAlternative = (alt) => {
    alt.episodes.forEach((e) => covered.add(e));
    job.added.push({ pack: true, name: alt.name, quality: alt.quality || null, episodes: [...alt.episodes].sort((a, b) => a - b), skipped: 0, size: null, source: alt.source });
  };
  if (spec.preferAlternative) {
    const alt = await tryAlternative(job, deps, { type: 'tv', season, episodes: missing });
    if (alt) {
      fromAlternative(alt);
      // Everything's on its way, or (no TMDB list to compare with) this is all that's known.
      if (!missing || missing.every((e) => covered.has(e))) { if (!missing) job.total = job.have.length + job.queued.length + covered.size; return finish(job, deps, null); }
    }
  }

  // ---- anime: batches, as many as it takes to cover the season ----
  if (ctx && (ranged || (!only && (!missing || missing.length >= PACK_FROM)))) {
    job.step = 'Looking for a batch…';
    let results = [];
    for (const query of packQueries(ctx, season).slice(0, 5)) {
      try { results = [...results, ...await search(query, 'all', deps)]; } catch (e) { if (e.status === 503) throw e; }
    }
    for (let round = 0; round < 3; round++) {
      const left = (missing || aired || []).filter((e) => !covered.has(e));
      if (round > 0 && left.length < PACK_FROM) break; // (no TMDB list: one batch is all there is to go on)
      const packs = seasonPacks(results.filter(usable).filter((r) => !r.cam && r.seeders >= 2), ctx, season, left.length ? left : null);
      if (!packs.length) { if (!round) packWhy = 'No batch of this season clearly matches.'; break; }
      const most = Math.max(...packs.map((p) => p.covers));
      if (round > 0 && most < PACK_FROM) break;
      const pool = packs.filter((p) => p.covers >= most * 0.9);
      const tidy = pool.filter((p) => p.extra <= p.covers); // this season's worth, not the whole series
      const packWant = { ...want, type: 'tv', episodes: aired?.length || 0, missing: left.length, freeBytes };
      const hereFirst = onServer(tidy.length ? tidy : pool);
      const reused = hereFirst.length ? choose(hereFirst, packWant, 'pack') : null;
      const best = reused?.pick ? reused : choose(tidy.length ? tidy : pool, packWant, 'pack');
      if (!best.pick) { if (!round) packWhy = best.why; break; }
      job.step = 'Starting download…';
      try {
        const added = await add(best.pick, 'tv', spec, deps, needOf(best.pick, packWant, 'pack'), diskSize(best.pick, packWant));
        deps.inOrder?.(added, season);
        const owned = new Set([...have, ...covered, ...outside]);
        const trim = added.existing ? await deps.reopenPack?.(added.link, season, owned, ctx) : await deps.trimPack?.(added.link, season, owned, ctx);
        if (unreadable(trim)) deps.log?.(`[smart] ${job.title} S${pad(season)}: no episode numbers readable in ${best.pick.name}, kept whole`);
        const packEps = (trim?.covered && !unreadable(trim) ? [...trim.covered] : best.pick.coveredEpisodes).filter((e) => !owned.has(e) && inRange(e));
        if (trim?.covered && !packEps.length) {
          if (added.existing) { results = results.filter((r) => r !== best.pick && r.name !== best.pick.name); continue; } // someone else's: never removed
          await deps.removePack?.(added.link);
          break;
        }
        packEps.forEach((e) => covered.add(e));
        job.added.push({ pack: true, name: best.pick.name, quality: best.pick.quality, episodes: packEps.sort((a, b) => a - b),
          skipped: trim?.skipped || 0, size: best.pick.size || null });
        if (Number.isFinite(freeBytes) && best.pick.size) freeBytes -= best.pick.size / best.pick.packEpisodes * packEps.length;
        results = results.filter((r) => r !== best.pick && r.name !== best.pick.name);
      } catch (e) {
        if (e.status === 503) throw e;
        packWhy = e.message || String(e);
        break;
      }
    }
    if (!missing && covered.size) return finish(job, deps, packWhy);
  }

  // ---- a season pack, with what's already here switched off ----
  if (!ctx && (ranged || (!only && (!missing || missing.length >= PACK_FROM || missing.length === aired.length)))) {
    job.step = 'Looking for a season pack…';
    const titles = showNames(job);
    let results = [], best = { pick: null, why: null };
    for (const query of seasonQueries(titles, season, want.profile)) {
      try { results = [...results, ...await search(query, 'tv', deps)]; } catch (e) { if (e.status === 503) throw e; continue; }
      best = pickBest(results.filter(usable), { ...want, type: 'tv', episodes: aired?.length || 0, missing: missing?.length || 0, freeBytes }, deps.parseName);
      if (best.pick && want.profile !== 'best') break; // Best Quality: every name before choosing
    }
    if (best.pick) best = await chooseLive(() => pickBest(results.filter(usable), { ...want, type: 'tv', episodes: aired?.length || 0, missing: missing?.length || 0, freeBytes }, deps.parseName), results, deps);
    const hereFirst = onServer(results.filter(usable)).filter((r) => deps.parseName(r.name, { file: false }).episode == null);
    if (hereFirst.length) {
      const reused = pickBest(hereFirst, { ...want, type: 'tv', episodes: aired?.length || 0, missing: missing?.length || 0, freeBytes }, deps.parseName);
      if (reused.pick) best = reused;
    }
    packWhy = best.why;
    if (best.pick) {
      job.step = 'Starting download…';
      try {
        const packWant = { ...want, type: 'tv', episodes: aired?.length || 0, missing: missing?.length || 0 };
        const added = await add(best.pick, 'tv', spec, deps, needOf(best.pick, packWant, 'pack'), diskSize(best.pick, packWant));
        deps.inOrder?.(added, season);
        // The pack's file list: which episodes it really has. Unknown (no metadata yet) counts as all.
        const owned = new Set([...have, ...outside]);
        const trim = added.existing ? await deps.reopenPack?.(added.link, season, owned, null) : await deps.trimPack?.(added.link, season, owned);
        if (unreadable(trim)) deps.log?.(`[smart] ${job.title} S${pad(season)}: no episode numbers readable in ${best.pick.name}, kept whole`);
        const packEps = trim?.covered && !unreadable(trim) ? [...trim.covered].filter((e) => !owned.has(e) && inRange(e)) : (missing || []);
        if (trim?.covered && !unreadable(trim) && !packEps.length) {
          if (!added.existing) await deps.removePack?.(added.link); // nothing new in it: not worth keeping
          packWhy = 'The season pack had no episodes you’re missing.';
        } else {
          packEps.forEach((e) => covered.add(e));
          job.added.push({ pack: true, name: best.pick.name, quality: best.pick.quality, episodes: packEps.sort((a, b) => a - b),
            skipped: trim?.skipped || 0, size: best.pick.size || null });
          if (Number.isFinite(freeBytes) && best.pick.size) freeBytes -= best.pick.size * (aired?.length && missing ? missing.length / aired.length : 1);
        }
      } catch (e) {
        if (e.status === 503) throw e;
        packWhy = e.message || String(e);
      }
    }
    // Without a TMDB episode list, a pack is all there is to go on.
    if (!missing && covered.size) return finish(job, deps, packWhy);
  }

  // ---- one episode: someone wants to watch it, from its own release or a pack ----
  if (missing?.length === 1 && !covered.has(missing[0])) {
    await oneEpisode(job, spec, deps, { season, ep: missing[0], aired, want: { ...want, freeBytes }, ctx, covered });
  } else {
    // ---- episode by episode: what's still missing ----
    const list = missing || Array.from({ length: MAX_EPISODES }, (_, i) => i + 1);
    // A few chosen episodes (the next ones of a show: Keep ahead, Continue watching brought back): like one episode,
    // each without a lively release of its own comes from a lively pack, with only the chosen ones switched on.
    // (2026-12-08: the 100 restored Continue watching rows asked for three episodes each. Old shows and anime got dead
    // single releases, foreign-language ones or nothing, with 200-seeder packs right there: Dexter S02, Monster, K-ON!.)
    const chosen = Boolean(only && missing && aired);
    const packWant = { ...want, freeBytes, type: 'tv', season, episodes: aired?.length || 0, missing: list.length };
    let packs = null; // looked up once, for the first episode that needs it
    const viaPack = [];
    const single = async (ep, found, why = null) => {
      if (!found.pick) { job.unavailable.push({ episode: ep, reason: why || found.why, ...(why ? {} : verdictField(found)) }); return; }
      try {
        const added = await add(found.pick, 'tv', spec, deps, needOf(found.pick, want, 'episode'));
        deps.inOrder?.(added, season);
        const eps = episodesIn(found.pick.name, season, ctx);
        eps.forEach((e) => covered.add(e));
        job.added.push({ episode: ep, episodes: eps, name: found.pick.name, quality: found.pick.quality, seeders: found.pick.seeders, size: found.pick.size || null, hash: added.hash || null });
        if (Number.isFinite(freeBytes) && found.pick.size) freeBytes -= found.pick.size;
      } catch (e) {
        if (e.status === 503) throw e;
        job.unavailable.push({ episode: ep, reason: e.message || String(e) });
      }
    };
    let missesInARow = 0;
    for (const ep of list) {
      if (covered.has(ep)) continue;
      if (!missing && have.has(ep)) continue;
      job.step = `Looking for episode ${ep}${job.total ? ` of ${job.total}` : ''}…`;
      const found = await findEpisode(job, season, ep, { ...want, freeBytes }, deps, ctx);
      if (chosen && !singleEnough(found.pick, want)) {
        packs ??= findPack(job, season, list.filter((e) => !covered.has(e)), packWant, deps, ctx)
          .catch((e) => { if (e.status === 503) throw e; return { pick: null, rest: [] }; });
        const pack = (await packs).pick;
        // (An anime batch says which of the episodes it holds; a season pack's file list does, once it's added.)
        if (pack && (!pack.coveredEpisodes || pack.coveredEpisodes.includes(ep)) && preferPack(found.pick, pack, packWant)) { viaPack.push({ ep, found }); continue; }
      }
      if (!found.pick) {
        job.unavailable.push({ episode: ep, reason: found.why, ...verdictField(found) });
        if (!missing && ++missesInARow >= 2) { job.unavailable.splice(-2); break; } // two misses in a row: past the last episode
        continue;
      }
      missesInARow = 0;
      await single(ep, found);
    }
    if (viaPack.length) {
      await episodesFromPack(job, spec, deps, { season, pack: (await packs).pick, list: viaPack, aired, packWant, ctx, covered, single });
      job.added.sort((a, b) => (a.episode ?? a.episodes?.[0] ?? 0) - (b.episode ?? b.episodes?.[0] ?? 0));
      job.unavailable.sort((a, b) => a.episode - b.episode);
    }
  }
  // Nothing from the torrent sites: what they couldn't find may still be on SVT Play.
  if (!spec.preferAlternative && !ctx && deps.alternative && (job.unavailable.length || (!missing && !covered.size))) {
    const alt = await tryAlternative(job, deps, { type: 'tv', season, episodes: missing ? job.unavailable.map((u) => u.episode) : null });
    if (alt) {
      fromAlternative(alt);
      job.unavailable = job.unavailable.filter((u) => !covered.has(u.episode));
    }
  }
  if (!missing) job.total = job.have.length + job.queued.length + covered.size;
  finish(job, deps, packWhy);
}

// Upgrade quality: the season is here but looks poor. Only a season pack that is clearly better
// (pictureScore, recommend.js) than what's here is downloaded, by Best Quality rules, with nothing
// switched off; the old episodes stay playable until each new one has finished (deps.upgrading).
const UPGRADE_MARGIN = 0.75;
const sameRelease = (a, b) => a.toLowerCase().replace(/[^a-z0-9]+/g, '') === b.toLowerCase().replace(/[^a-z0-9]+/g, '');
const perEpisodeText = (bytes) => `${Math.round(bytes / 1024 ** 3 * 10) / 10} GB per episode`;
const describe = (quality, name, bytes) => [quality === '2160p' ? '4K' : quality, { remux: 'Remux', bluray: 'BluRay', web: 'WEB-DL', webrip: 'WEBRip', tv: 'TV capture', dvd: 'DVD', upscale: 'upscale' }[sourceOf(name)], bytes && perEpisodeText(bytes)].filter(Boolean).join(' · ');

async function runUpgrade(job, spec, deps) {
  job.twin = Boolean(await deps.isTwin?.());
  const { season } = spec;
  const now = spec.upgrade;
  const plan = deps.seasonEpisodes ? await deps.seasonEpisodes(spec.title, spec.year, season) : null;
  if (plan?.title) job.title = plan.title;
  const aired = Array.isArray(plan?.episodes) ? plan.episodes.filter((e) => e.aired).map((e) => e.episode) : null;
  job.total = aired?.length || now.episodes.length;
  job.step = 'Checking which episodes you have…';
  const have = (await deps.haveEpisodes?.(showKey(job.title), season, null)) || new Set();
  if (have.queued?.size) return done(job, 'queued', 'Some episodes of this season are still downloading. Upgrade once they’ve finished.');
  const count = aired?.length || now.episodes.length;
  const current = { name: now.names[0] || '', size: now.bytes / now.episodes.length * count, quality: now.quality || null };
  // stream false: nobody watches an upgrade while it downloads, so the picture alone decides.
  // remuxOk: Upgrade quality is asked for by hand, so the remux and a 4K season are fair game (recommend.js overShowCap).
  const want = { ...spec.want, profile: 'best', stream: false, remuxOk: true, quality: spec.want?.quality || null, title: job.title, titles: showNames(job), season, type: 'tv', episodes: count, missing: count };
  const bar = pictureScore(current, want, 'pack') + UPGRADE_MARGIN;
  const nowText = describe(now.quality, current.name, now.bytes / now.episodes.length);
  job.step = 'Looking for a better season pack…';
  const freeBytes = await deps.freeBytes?.('tv');
  const titles = showNames(job);
  let results = [];
  for (const query of seasonQueries(titles, season, 'best')) {
    try { results = [...results, ...await search(query, 'tv', deps)]; } catch (e) { if (e.status === 503) throw e; }
  }
  const better = results.filter((r) => usable(r) && !now.names.some((n) => sameRelease(n, r.name))
    && (!r.size || pictureScore(r, want, 'pack') >= bar)); // size unknown: can't tell, so not an upgrade
  const best = pickBest(better.filter((r) => r.size), { ...want, freeBytes }, deps.parseName);
  if (!best.pick) {
    const why = best.why && !/clearly matches/.test(best.why) ? ` ${best.why}` : '';
    return done(job, 'none', `Nothing clearly better is out there right now. Yours: ${nowText}.${why}`);
  }
  job.step = 'Starting download…';
  const added = await add(best.pick, 'tv', spec, deps);
  deps.inOrder?.(added, season);
  const trim = added.existing ? null : await deps.trimPack?.(added.link, season, new Set());
  const eps = trim?.covered ? [...trim.covered].sort((a, b) => a - b) : now.episodes;
  deps.upgrading?.(added, season);
  const per = perItemSize(best.pick, want, 'pack');
  job.added.push({ pack: true, upgrade: true, name: best.pick.name, quality: best.pick.quality, episodes: eps, size: best.pick.size || null });
  done(job, 'started', `Upgrading to ${describe(best.pick.quality, best.pick.name, per)} (was ${nowText}). Each episode is swapped for the new one as it finishes; watch progress carries over.`);
  deps.log?.(`[upgrade] ${job.title} S${pad(season)}: ${current.name} -> ${best.pick.name}`);
}

function finish(job, deps, packWhy) {
  const n = new Set(job.added.flatMap((a) => a.episodes || [a.episode])).size;
  const gone = job.unavailable.map((u) => u.episode);
  // A shared reason worth repeating (size limit, free space, quality), not just "nothing found".
  const reasons = [...new Set(job.unavailable.map((u) => u.reason).filter((r) => r && r !== NOTHING && r !== DEAD_EPISODE))];
  const reason = reasons.length === 1 ? ` ${reasons[0]}` : '';
  // Nothing at all came, and only because nobody shares it or it hasn't turned up: something to wait for (waits.js).
  const verdicts = job.unavailable.map((u) => u.verdict);
  if (!n && gone.length && verdicts.every(Boolean)) {
    const dead = verdicts.includes('no-seeders');
    job.verdict = { reason: dead ? 'no-seeders' : 'not-found' };
    done(job, 'none', dead ? (gone.length === 1 ? `Episode ${gone[0]} is out, but nobody’s sharing it right now.` : `${episodeList(gone)} are out, but nobody’s sharing them right now.`)
      : (gone.length === 1 ? `Couldn’t find a good copy of episode ${gone[0]}.` : `Couldn’t find good copies of ${episodeList(gone)}.`) + reason);
  } else if (!n && gone.length) {
    done(job, 'none', (gone.length === 1 ? `Couldn’t find a good copy of episode ${gone[0]}.` : `Couldn’t find good copies of ${episodeList(gone)}.`) + reason);
  } else if (!n) {
    done(job, 'none', packWhy || 'Couldn’t find a good copy of this season yet.');
  } else {
    done(job, gone.length ? 'partial' : 'started', [`${plural(n, 'episode')} on the way`, gone.length && `${gone.length} not found yet (${episodeList(gone)})`,
      job.window && 'the rest follow as you watch'].filter(Boolean).join(' · '));
  }
  deps.log?.(`[smart] ${job.title} S${pad(job.season)}: ${job.message}`);
}

const NOTHING = 'Nothing found.';
const DEAD_EPISODE = 'Nobody’s sharing it right now.';
const firstAirDate = (episodes) => (episodes || []).map((e) => e.airDate).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''))).sort()[0] || null;
// One episode: the exact SxxExx search, then other numbering styles and known title aliases, in the
// TV category and then everywhere. Only releases of this show, season and episode count.
// hurry: a promise; once it's settled, the searches stop waiting for slow sites (torrents.js, settleQuickly).
async function findEpisode(job, season, episode, want, deps, ctx = null, hurry = null) {
  // Anime: the title check is the context's (any known name), and numbering is placed on TMDB's.
  const ofEpisode = (r) => (ctx
    ? ((eps) => eps.includes(episode) && eps.length <= 3)(episodesIn(r.name, season, ctx)) // not a whole batch
    : ofShow(deps.parseName(r.name).title, job) && episodesIn(r.name, season).includes(episode));
  const fits1 = (r) => usable(r) && ofEpisode(r);
  const good = (r) => !r.cam && r.seeders >= GOOD_SEEDERS && fits1(r);
  let fits = [], error = null, hurried = false;
  const known = []; // every release of this episode seen, the ones that died here today too (the verdict)
  Promise.resolve(hurry).then(() => { hurried = Boolean(hurry); }, () => { hurried = true; });
  const queries = ctx ? episodeQueriesAnime(ctx, season, episode).slice(0, 5)
    : [...new Set(showNames(job).flatMap((t) => episodeQueries(t, season, episode)))];
  for (const [i, query] of queries.entries()) {
    // A lively pack is already there: other spellings of the episode's number won't find anything livelier.
    if (hurried && i > 0) break;
    for (const type of ctx ? ['all'] : ['tv', 'all']) {
      try {
        const found = await search(query, type, deps, { ...patience(job, good), sharp: hopedFor(want, good, 'episode'), ...(hurry ? { hurry } : {}) });
        fits = found.filter(fits1);
        known.push(...found.filter((r) => !r.cam && ofEpisode(r)));
      } catch (e) { if (e.status === 503) throw e; error = e; continue; }
      if (fits.length) break;
    }
    if (fits.length) break;
  }
  const best = await chooseLive(() => pickEpisode(fits, { ...want, episode }), fits, deps);
  // Out there but dead (every copy without a seeder), or not there at all: worth waiting for. Not when a site failed.
  const seen = asKnown(known);
  const verdict = best.pick || (error && !seen.length) ? null : !seen.length ? 'not-found' : seen.every((r) => !(r.seeders > 0)) ? 'no-seeders' : null;
  const why = best.pick ? null : verdict === 'no-seeders' ? DEAD_EPISODE : fits.length ? best.why : error ? 'The torrent sites didn’t answer.' : NOTHING;
  return { pick: best.pick, fits, why, verdict };
}

// ---- one episode to watch now ----
// Old and long-running shows mostly exist as season packs (or sets of every season), and a single-episode release next
// to a lively pack is often a dead swarm. So the packs are searched alongside the episode, and when there's no lively
// single release (or a pack's swarm is far bigger) the pack is downloaded with only that episode switched on, played
// like any other first-time watch; once it plays well, the episodes after it in the pack follow (cold-start.js, server.js).
// Anime: the batches. (2026-11-17: Friends S5E8 had no single release at all next to a 370-seeder season pack;
// Jujutsu Kaisen E8's single had 10 seeders and played with four stalls next to a 360-seeder batch.)
const SINGLE_HEALTHY = 25;       // seeders: a single-episode release this lively is used as is
const PACK_LEAD = 4;             // ...else a pack with this many times its seeders (and at least SINGLE_HEALTHY) goes first
// A single this thin is usually nobody at all: any pack over the seeder floor goes first. (2026-12-28: 11.22.63 E08 went
// through three singles listed with 1-4 seeders, all dead, next to a season pack with 11.)
const SINGLE_FAINT = 5;
// A single subtitled only in another language ("VOSTFR") loses to any pack with a working swarm.
// A 480p (or DVD) single loses to a lively 720p+ pack too (Evangelion E02, 2026-12-16: a 480p single next to a Blu-ray set).
const HD_NAME = /\b(2160p|4k|uhd|1440p|1080p|720p)\b/i;
const SD_NAME = /\b(480p|576p|360p|dvdrip|xvid)\b/i;
export const sdSingle = (r) => Boolean(r) && SD_NAME.test(String(r.name || '').replace(/[._]+/g, ' ')) && !HD_NAME.test(String(r.name || '').replace(/[._]+/g, ' '));
const hdPack = (r) => Boolean(r) && HD_NAME.test(String(r.name || '').replace(/[._]+/g, ' '));
export const packFirst = (one, pack, lang = '') => Boolean(pack) && (!one || (foreignSubs(one.name, lang) && pack.seeders >= MIN_SEEDERS)
  || (sdSingle(one) && hdPack(pack) && pack.seeders >= MIN_SEEDERS)
  || (one.seeders < SINGLE_FAINT && pack.seeders >= MIN_SEEDERS)
  || (one.seeders < SINGLE_HEALTHY && pack.seeders >= Math.max(SINGLE_HEALTHY, one.seeders * PACK_LEAD)));

// A healthy HD single shouldn't hide a healthy 4K season pack from a viewer whose screen shows more than 1080p: not for
// the next episodes (preferUhdAhead), and not for the one they just pressed Play on (sharpWatch, 1440p packs too), as
// long as the pack's swarm can feed it while it plays. (2026-12-22, a 2880x1800 laptop: Game of Thrones S01E01 came as a
// 6 Mbit/s 1080p single with 38 seeders, and E02-04 a minute later from the season's 27 Mbit/s 4K pack with 69.)
// Anime keeps its own order: its 4K is mostly upscales.
const sharpWatch = (want) => Boolean(want.cold) && want.screen === 'uhd' && want.profile === 'best' && !want.anime
  && (!want.quality || ['all', '1440p', '2160p'].includes(want.quality));
const isSharp = (r) => ['1440p', '2160p'].includes(r?.quality);
// The same on any screen (Oliver 2026-12-22: Best Quality has to hold for the first episode too): when someone presses
// Play, a healthy single is compared with the season packs, and a pack with a better picture and at least THICKER times
// the bitrate (HEVC counted 1.5x) goes first if its swarm can feed it. Being popular isn't enough to skip that.
const THICKER = 1.5;
const comparing = (want) => Boolean(want.cold) && want.profile === 'best' && !want.anime;
const clearlyBetter = (pack, one, want) => {
  if (!comparing(want) || !one || !fitsWatch(pack, want, 'pack')) return false;
  if (languageFit(pack.name, want.audioLang || 'en') < Math.min(1, languageFit(one.name, want.audioLang || 'en'))) return false;
  const a = fidelity(pack, want, 'pack'), b = fidelity(one, want, 'episode');
  return a != null && b != null && a - b >= Math.log2(THICKER) && pictureScore(pack, want, 'pack') > pictureScore(one, want, 'episode');
};
// The picture a quick search holds out for a little longer (torrents.js, sharp): 4K or 1440p on a screen that shows it,
// else a full-bitrate copy. null: not a first watch on Best, the first lively answers will do.
const SOLID_PICTURE = 1.7; // pictureScore: an untouched web download, or a Blu-ray encode with bits to spare
const hopedFor = (want, good, kind) => (!comparing(want) ? null
  : (r) => good(r) && (sharpWatch(want) ? isSharp(r) && fitsSharpWatch(r, want, kind) : pictureScore(r, want, kind) >= SOLID_PICTURE));
// How long the packs get, from the start of the search, when a healthy single is there already (a new weekly episode has
// no pack at all). Slower than that, the pack is only its spare. A little more than torrents.js QUICK_SHARP_MS.
const PACK_WAIT_MS = 5500;
const singleEnough = (one, want) => one && one.seeders >= SINGLE_HEALTHY && !foreignSubs(one.name, want.audioLang)
  && !sdSingle(one) && (comparing(want) ? want.screen === 'uhd' && isSharp(one) : !preferUhdAhead(want) || one.quality === '2160p');
const preferPack = (one, pack, want) => {
  if (sharpWatch(want) && one && !isSharp(one) && fitsSharpWatch(pack, want, 'pack')) return true;
  if (clearlyBetter(pack, one, want)) return true;
  if (preferUhdAhead(want) && one && pack && one.quality !== pack.quality) {
    if (fitsUhdAhead(pack, want, 'pack')) return true;
    if (fitsUhdAhead(one, want, 'episode')) return false;
  }
  return packFirst(one, pack, want.audioLang);
};

async function oneEpisode(job, spec, deps, { season, ep, aired, want, ctx, covered }) {
  job.step = `Looking for episode ${ep}…`;
  const cold = watchingNow(spec, deps);
  want = { ...want, cold };
  const packWant = { ...want, type: 'tv', season, episodes: aired?.length || 0, missing: 1 };
  // A lively pack found: the episode's own search stops waiting for slow sites (it would have to beat the pack).
  let hurry = null;
  const searchedAt = Date.now();
  const hurried = new Promise((resolve) => { hurry = resolve; });
  const packs = findPack(job, season, ep, packWant, deps, ctx).then((p) => { if (p.pick?.seeders >= SINGLE_HEALTHY) hurry(); return p; });
  packs.catch(() => {}); // (waited for below, or only as a spare)
  const found = await findEpisode(job, season, ep, want, deps, ctx, hurried);
  hurry();
  const noPack = { pick: null, rest: [] };
  const packsIn = packs.catch((e) => { if (e.status === 503) throw e; return noPack; });
  let timer = null;
  const healthy = found.pick?.seeders >= SINGLE_HEALTHY && !foreignSubs(found.pick.name, want.audioLang) && !sdSingle(found.pick);
  const pack = singleEnough(found.pick, want) ? null : !(comparing(want) && healthy) ? await packsIn
    : await Promise.race([packsIn, new Promise((r) => { timer = setTimeout(r, Math.max(0, searchedAt + (deps.packWait ?? PACK_WAIT_MS) - Date.now()), noPack); })]).finally(() => clearTimeout(timer));
  const asSpare = (r) => ({ ...r, pack: true });
  if (pack && preferPack(found.pick, pack.pick, packWant)) {
    try {
      const added = await add(pack.pick, 'tv', spec, deps, needOf(pack.pick, packWant, 'pack'), diskSize(pack.pick, packWant));
      deps.inOrder?.(added, season);
      const others = new Set((aired || []).filter((e) => e !== ep));
      job.added.push({ episode: ep, episodes: [ep], pack: true, name: pack.pick.name, quality: pack.pick.quality, seeders: pack.pick.seeders,
        size: pack.pick.size || null, hash: added.hash || null });
      covered.add(ep);
      deps.log?.(`[smart] ${job.title} S${pad(season)}E${pad(ep)}: from the pack ${pack.pick.name} (${pack.pick.seeders} seeders${found.pick ? `; the episode alone: ${found.pick.seeders}` : ', no release of the episode alone'})`);
      if (added.existing) { await deps.reopenPack?.(added.link, season, others, ctx); return; } // someone else's: this episode switched on
      const spares = [...(found.pick ? [found.pick] : []), ...pack.rest.map(asSpare)].slice(0, 2);
      // Watched now: only its file is switched on once the file list is there (cold-start.js). Otherwise the same here.
      if (!coldStart(added, pack.pick, spares, spec, deps, { kind: 'episode', season, episode: ep, pack: true })) {
        const trim = await deps.trimPack?.(added.link, season, others, ctx, { only: ep });
        // Its file list has no such episode: nothing was switched off, so it's removed instead of downloading whole,
        // and the episode's own release (if any) is used after all.
        if (trim?.covered && !trim.covered.has(ep)) {
          await deps.removePack?.(added.link);
          job.added.pop(); covered.delete(ep);
          throw new Error('The pack didn’t have this episode.');
        }
      }
      return;
    } catch (e) {
      if (e.status === 503) throw e;
      if (!found.pick) { job.unavailable.push({ episode: ep, reason: found.verdict === 'no-seeders' ? found.why : e.message || String(e), ...verdictField(found) }); return; }
    }
  }
  if (!found.pick) { job.unavailable.push({ episode: ep, reason: found.why, ...verdictField(found) }); return; }
  try {
    const added = await add(found.pick, 'tv', spec, deps, needOf(found.pick, want, 'episode'));
    deps.inOrder?.(added, season);
    const eps = episodesIn(found.pick.name, season, ctx);
    eps.forEach((e) => covered.add(e));
    job.added.push({ episode: ep, episodes: eps, name: found.pick.name, quality: found.pick.quality, seeders: found.pick.seeders, size: found.pick.size || null, hash: added.hash || null });
    // The pack (that episode only) stands by in case the episode's own swarm can't deliver; when the single release
    // looked lively, the pack search goes on without holding up the Download.
    coldStart(added, found.pick, deps.coldStart ? nextPicks(found.fits, found.pick, (l) => pickEpisode(l, { ...want, episode: ep }), 2, RESERVES) : [], spec, deps,
      { kind: 'episode', season, episode: ep, more: async () => { const p = await packs; return p.pick ? [asSpare(p.pick)] : []; } });
  } catch (e) {
    if (e.status === 503) throw e;
    job.unavailable.push({ episode: ep, reason: e.message || String(e) });
  }
}

// Chosen episodes (list: [{ ep, found }], found = findEpisode's answer for it) from one pack, with only them switched
// on. An episode the pack turns out not to hold (its file list says so), or every one when the pack can't be added,
// goes back to its own release (single(ep, found, why)), however thin.
async function episodesFromPack(job, spec, deps, { season, pack, list, aired, packWant, ctx, covered, single }) {
  const eps = list.map((x) => x.ep);
  let held = [], why = null;
  try {
    const added = await add(pack, 'tv', spec, deps, needOf(pack, packWant, 'pack'), diskSize(pack, { ...packWant, missing: eps.length }));
    deps.inOrder?.(added, season);
    const others = new Set(aired.filter((e) => !eps.includes(e)));
    // Someone else's download of the same pack: these episodes are switched on in it, nothing off.
    const trim = added.existing ? await deps.reopenPack?.(added.link, season, others, ctx) : await deps.trimPack?.(added.link, season, others, ctx, { only: eps });
    held = trim?.covered ? eps.filter((e) => trim.covered.has(e)) : eps; // no file list yet: the name is all there is to go on
    if (!held.length) {
      why = 'The pack didn’t have this episode.';
      if (!added.existing) await deps.removePack?.(added.link); // never left to download whole
    } else {
      held.forEach((e) => covered.add(e));
      job.added.push({ pack: true, name: pack.name, quality: pack.quality, episodes: held, seeders: pack.seeders, size: pack.size || null, hash: added.hash || null });
      const alone = list.filter((x) => x.found.pick).map((x) => `E${pad(x.ep)}: ${x.found.pick.seeders}`).join(', ');
      deps.log?.(`[smart] ${job.title} S${pad(season)} ${episodeList(held)}: from the pack ${pack.name} (${pack.seeders} seeders${alone ? `; alone, ${alone}` : ', no releases of the episodes alone'})`);
    }
  } catch (e) {
    if (e.status === 503) throw e;
    why = e.message || String(e);
  }
  for (const { ep, found } of list) if (!held.includes(ep)) await single(ep, found, why);
}

// The packs holding episode `ep` of this season (or, given a list, as many of those episodes as any pack does):
// { pick, rest } (rest: the next one or two, for spares). Season packs first; without one, sets of several seasons
// that include it ("S01-S10"), sized per episode across all of them.
async function findPack(job, season, ep, want, deps, ctx) {
  const eps = [].concat(ep);
  if (ctx) {
    const good = (r) => !r.cam && r.seeders >= GOOD_SEEDERS && usable(r) && seasonPacks([r], ctx, season, eps).length > 0;
    const lists = await Promise.all(packQueries(ctx, season).slice(0, 3).map((q) => search(q, 'all', deps, patience(job, good))
      .catch((e) => { if (e.status === 503) throw e; return []; })));
    const all = seasonPacks(unique(lists.flat()).filter(usable).filter((r) => !r.cam && r.seeders >= 2), ctx, season, eps);
    const most = Math.max(0, ...all.map((p) => p.covers));
    const packs = all.filter((p) => p.covers === most);
    return withRest(packs, (l) => choose(l, want, 'pack'));
  }
  const titles = showNames(job);
  const setOf = (name) => titles.map((t) => seasonSet(name, t, season, deps.parseName)).find(Boolean) || null;
  const isPack = (r) => ((t) => t != null && ofShow(deps.parseName(t, { file: false }).title, job))(packTitle(r.name, season));
  const good = (r) => !r.cam && r.seeders >= GOOD_SEEDERS && usable(r) && (isPack(r) || Boolean(setOf(r.name)));
  const run = (q) => search(q, 'tv', deps, { ...patience(job, good), sharp: hopedFor(want, good, 'pack') }).catch((e) => { if (e.status === 503) throw e; return []; });
  const results = unique((await Promise.all(seasonQueries(titles, season, 'balanced').slice(0, 2).map(run))).flat()).filter(usable);
  const season1 = withRest(results, (l) => pickBest(l, want, deps.parseName));
  if (season1.pick) return season1;
  // Every season in one: per episode, its size over (seasons × this season's episodes).
  const sets = (list) => list.map((r) => ({ r, set: setOf(r.name) })).filter((x) => x.set)
    .map(({ r, set }) => ({ ...r, packEpisodes: (set.to - set.from + 1) * Math.max(1, want.episodes || 20), set: true }));
  let found = sets(results);
  if (!found.length) found = sets(unique(await run(`${titles[0]} complete`)).filter(usable));
  return withRest(found.filter((r) => !r.cam && r.seeders >= 2), (l) => choose(l, want, 'pack'));
}
const verdictField = (found) => (found?.verdict ? { verdict: found.verdict } : {});
const unique = (list) => { const seen = new Set(); return list.filter((r) => { const k = r.magnet || r.ref || r.name; return !seen.has(k) && seen.add(k); }); };
function withRest(pool, choosePick) {
  const pick = choosePick(pool).pick;
  return { pick: pick || null, rest: pick ? nextPicks(pool, pick, choosePick, 1) : [] };
}
