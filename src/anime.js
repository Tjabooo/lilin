// Anime: fansub release names, absolute episode numbers and seasons that don't line up with TMDB's.
//
// Anime releases rarely look like "Show.S01E05". They look like "[SubsPlease] Sousou no Frieren S2 - 03
// (1080p) [7556A22B].mkv", "[SubsPlease] Black Clover - 176 (1080p)" (counted from the very first
// episode), "[Erai-raws] Black Clover 2nd Season - 06" or batches such as "[SubsPlease] Black Clover
// (01-170) (1080p) [Batch]" and "[Judas] Jujutsu Kaisen (Season 2) [1080p] (Batch)". Their titles are
// usually the romanised Japanese name ("Sousou no Frieren") rather than TMDB's ("Frieren: Beyond
// Journey's End"), and TMDB often lumps several Japanese seasons into one (Frieren's 28 + 10 episodes
// are TMDB's season 1, episodes 1-38).
//
// So for an anime title Lilin builds a context (TMDB + AniList): every known name, TMDB's seasons as
// ranges of one absolute episode count, and AniList's seasons ("entries", following its sequel chain)
// placed on that same count by their episode numbers. Any release name then resolves to TMDB's season
// and episode numbers, whichever convention it uses. Contexts are cached in .lilin-anime.json.
import fs from 'node:fs';
import path from 'node:path';
import { showKey } from './shows.js';

const ANILIST = process.env.ANILIST_URL || 'https://graphql.anilist.co';
const VERSION = 4; // 4: branching sequel chains (Black Butler), arc names kept out of the show's own
const DAY = 24 * 60 * 60 * 1000;
const LATIN = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u;

// ---------- release names ----------
const RANGE = /^(\d{1,4})\s?[-~～]\s?(\d{1,4})\b/;
const pad = (n) => String(n).padStart(2, '0');
const span = (a, b) => (b > a && b - a <= 2000 ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : null);
// "1+2+3", "1-4", "01-05", "S1+S2+S3+SP" -> [1, 2, 3(, 4, 5)]
function seasonList(text) {
  const nums = [];
  const parts = String(text).split(/\s?[+&,]\s?/);
  for (const p of parts) {
    const r = /^(?:S|Seasons?\s?)?(\d{1,2})\s?[-~]\s?(?:S|Season\s?)?(\d{1,2})$/i.exec(p.trim());
    if (r) { (span(Number(r[1]), Number(r[2])) || [Number(r[1])]).forEach((n) => nums.push(n)); continue; }
    const one = /^(?:S|Seasons?\s?)?(\d{1,2})$/i.exec(p.trim());
    if (one) nums.push(Number(one[1]));
  }
  return [...new Set(nums)];
}

// What an anime-style release name says. null when it doesn't look like one (no group tag, no
// " - 05" episode, no batch range, no season marker). Fields:
// { group, title, alt, seasons: [n] | null, episodes: [n] | null, batch, special, movie, year }
// episodes count within `seasons[0]` when a season is named, else from the first episode overall
// (or within the named entry, see resolve()).
export function parseAnimeName(raw, { file = false } = {}) {
  let name = String(raw || '').trim();
  if (file) name = name.replace(/\.(mkv|mp4|m4v|avi|mov|webm|ts|wmv)$/i, '');
  name = name.replace(/_/g, ' ');
  // A prime after an episode number marks another cut of it, not part of the number: Evangelion's Director's Cuts
  // "[Sephirotic] Evangelion - 21' [MULTI]..." read as no episode at all (2026-12-16).
  name = name.replace(/(\d)['’′](?=\s|[[(\]]|$)/g, '$1');
  // Only with a leading zero or an E/EP prefix: a film can be called "2012" or "300".
  const bare = /^(?:(?:E|EP|Episode\s?)(\d{1,4})|(0\d{1,3}))(?:v\d)?$/i.exec(name);
  if (file && bare) { // "05.mkv" in the show's folder
    return { group: null, title: '', alt: null, seasons: null, episodes: [Number(bare[1] || bare[2])], batch: false, special: false, movie: false, year: null };
  }
  const group = /^\s*[[【]([^\]】]{1,40})[\]】]\s*/.exec(name);
  if (group) name = name.slice(group[0].length);
  // Bracketed parts: ranges, seasons, years, "Batch", quality tags. Taken out of the title.
  const brackets = [];
  name = name.replace(/\s*[[(（【]([^\])）】]*)[\])）】]/g, (m, inner) => { brackets.push(inner.trim()); return ' '; });
  if (!/\s/.test(name.trim())) name = name.replace(/\./g, ' '); // Scene style: dots for spaces
  let alt = null;
  const bar = name.indexOf(' | ');
  if (bar >= 0) { alt = name.slice(bar + 3).trim() || null; name = name.slice(0, bar); }
  let core = ` ${name.replace(/\s+/g, ' ').trim()} `;

  let seasons = null, episodes = null, special = false, cut = core.length;
  const at = (re) => { const m = re.exec(core); return m && m.index < cut ? m : null; };
  let m;
  // S01E05, S01E13-E25, and a file's "S01E05-Episode Title" (EMBER) with the dash straight after
  if ((m = at(/\s(?:-\s)?S(\d{1,2})\s?(?:E|EP\s?|Episode\s?)(\d{1,4})(?:\s?-\s?E?(\d{1,4})(?=\s))?(?:v\d)?(?=\s|-)/i))) {
    seasons = [Number(m[1])];
    episodes = (m[3] && span(Number(m[2]), Number(m[3]))) || [Number(m[2])];
    cut = m.index;
  }
  // Season markers: "S2", "S01-05", "S1+S2+S3", "Season 3", "Seasons 1-4", "2nd Season"
  if (!seasons && (m = at(/\s(?:-\s)?((?:S|Seasons?\s?)\d{1,2}(?:\s?[+&]\s?(?:S|Season\s?)?\d{1,2}|[-~](?:S|Season\s?)?\d{1,2}|\s[-~]\sS\d{1,2})*)(?:\s?v\d)?(?=\s)/i))) {
    seasons = seasonList(m[1]);
    cut = m.index;
  }
  if (!seasons && (m = at(/\s(\d{1,2})(?:st|nd|rd|th)\sSeason(?=\s)/i))) { seasons = [Number(m[1])]; cut = m.index; }
  // "Season 3 Part 2 - 01": the season's second part, its episodes counted within that part (resolve()).
  let part = null;
  if (seasons?.length === 1 && !episodes
    && (m = /^\s(?:-\s)?(?:(?:S|Seasons?\s?)\d{1,2}|\d{1,2}(?:st|nd|rd|th)\sSeason)\s(?:-\s)?(?:Part|Cour)\s?(\d)(?=\s)/i.exec(core.slice(cut)))) part = Number(m[1]);
  if (!episodes) {
    // After a season marker ("S2 - 05"), else anywhere: the earliest one ends the title.
    const base = seasons ? cut : 0;
    const hay = core.slice(base);
    // " - 001 ~ 170", " 01 - 60". Not "Cyberpunk - Edgerunners 2 - 03" (episode 3 of "Edgerunners 2"): a range pads both
    // ends alike, and a file's range doesn't start at a lone 2-9 ("Edgerunners 2 - 10").
    const ranges = /\s(?:-\s)?(\d{1,4})\s?[-~～]\s?(\d{1,4})(?=\s)/g;
    let r;
    while ((r = ranges.exec(hay)) && ((/^0/.test(r[2]) && !/^0/.test(r[1])) || (file && /^[2-9]$/.test(r[1])))) ranges.lastIndex = r.index + 1;
    const ep = /\s-\s(?:#|EP?\s?)?(\d{1,4})(\.\d)?(?:v\d)?(?:\sEND)?(?=\s)/i.exec(hay) // " - 05", " - 05v2"
      || /\s(?:EP|Episode)\s?(\d{1,4})(\.\d)?(?:v\d)?(?=\s)/i.exec(hay);           // " EP1158"
    const range = r && span(Number(r[1]), Number(r[2]));
    if (range && (!ep || r.index <= ep.index)) {
      episodes = range;
      if (!seasons) cut = base + r.index;
    } else if (ep) {
      if (ep[2]) special = true; // "05.5": a recap between episodes
      else episodes = [Number(ep[1])];
      if (!seasons) cut = base + ep.index;
    }
  }
  // A grouped file with the number straight after the title, no dash: "[Seisenshi]_Katekyou_Hitman_REBORN!_004_-_[DVD]",
  // "[EG]Eureka_Seven_01_BD". Two or three digits (a film can be "Patlabor 2"), never a film's or a part's number; past
  // 99 only zero-padded or with a checksum (a title can end in "100": "Mob Psycho 100 [BD]").
  if (file && group && !episodes && !seasons && !special
    && (m = /\s(\d{2,3})(?:v\d)?(?:\s(?:BD|DVD|TV|END|-))*\s$/i.exec(core))
    && (m[1].length === 2 || m[1].startsWith('0') || /\[[0-9A-F]{8}\]/i.test(raw))
    && !/\b(?:movie|film|gekijouban|part|vol|no|chapter|stage|season|cour)\.?$/i.test(core.slice(0, m.index).trim())
    && !/\b(?:extras?|nc(?:op|ed)|clean|opening|ending|menu|pv|cm|trailer|preview|bonus)\b/i.test(core)) { // not "Extra 11 - Clean Ending 10"
    episodes = [Number(m[1])];
    cut = m.index;
  }
  // Brackets: "(01-170)", "(0001-1071+Movies)", "(Season 2)", "(Seasons 1-4 + Extras)", "(2017-2021)"
  let year = null;
  for (const b of brackets) {
    const y = /^((?:19|20)\d{2})(?:\s?-\s?(?:19|20)\d{2})?$/.exec(b);
    if (y) { year ??= Number(y[1]); continue; }
    const r = RANGE.exec(b);
    if (r && !episodes) { episodes = span(Number(r[1]), Number(r[2])); continue; }
    const s = /^(?:Seasons?\s?\d{1,2}|S\d{1,2})(?:\s?[-+&~,]\s?(?:S|Season\s?)?\d{1,2})*/i.exec(b);
    if (s && !seasons) seasons = seasonList(s[0]);
  }
  let title = core.slice(0, cut).replace(/\s+/g, ' ').trim();
  for (let prev = null; prev !== title;) {
    prev = title;
    title = title.replace(/[\s\-–:]+$/, '').replace(/\s(?:TV|BD|Batch|Complete|Full Series|The Complete Series)$/i, '').trim();
  }
  const movie = /\b(?:movie|gekijouban|the movie)\b/i.test(title) && !episodes;
  const batch = /\bbatch\b|\bcomplete\b|full series/i.test(raw) || Boolean(episodes && episodes.length > 1) || Boolean(seasons && !episodes);
  // Only a name that really looks like an anime release counts.
  const crc = /\[[0-9A-F]{8}\]/i.test(raw);
  if (!seasons && !episodes && !special && !(group && (batch || crc || movie))) return null;
  if (!title && !episodes && !seasons) return null;
  // Worded brackets ("(The Final Season)") may name the season the release belongs to (whichPart).
  const subs = brackets.filter((b) => /^\p{L}[\p{L}\s'’:!.,&-]*$/u.test(b) && /\s/.test(b));
  return { group: group ? group[1].trim() : null, title, alt, subs, seasons, part, episodes, batch, special, movie, year };
}

// ---------- contexts ----------
let cacheFile = null;
let contexts = {};                 // "tv:123" -> context
let byKey = new Map();             // title key -> contexts (the shows' own names first)
const building = new Map();

export function initAnime({ dataDir } = {}) {
  cacheFile = dataDir ? path.join(dataDir, '.lilin-anime.json') : null;
  try { contexts = cacheFile ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {}; } catch { contexts = {}; }
  for (const [k, c] of Object.entries(contexts)) if (c?.v !== VERSION) delete contexts[k];
  // Placed afresh from what's cached (no requests), so a better alignment counts for contexts built before it.
  for (const c of Object.values(contexts)) if (c.type === 'tv' && c.seasons && c.entries) alignEntries(c.seasons, c.entries);
  reindex();
}
let saveTimer = null;
function save() {
  if (!cacheFile || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    fs.promises.writeFile(cacheFile, JSON.stringify(contexts)).catch(() => {});
  }, 500);
}
function reindex() {
  byKey = new Map();
  const put = (k, c) => { const list = byKey.get(k) || []; if (!list.includes(c)) list.push(c); byKey.set(k, list); };
  const tv = Object.values(contexts).filter((c) => c.type === 'tv');
  for (const c of tv) c.keys.forEach((k) => put(k, c));
  for (const c of tv) c.entries.forEach((e) => e.keys.forEach((k) => put(k, c)));
}

// TMDB details of an anime: animation from Japan (or Japanese-language animation).
export function isAnimeDetails(d) {
  if (!d) return false;
  const genres = Array.isArray(d.genres) ? d.genres.map((g) => g?.id) : d.genre_ids || [];
  if (!genres.includes(16)) return false;
  const countries = [...(d.origin_country || []), ...(d.production_countries || []).map((c) => c?.iso_3166_1)];
  return d.original_language === 'ja' || countries.includes('JP');
}

export const contextFor = (type, id) => contexts[`${type}:${id}`] || null;
// The anime context a show name belongs to (library files, torrents), from the cache only.
// Several shows can go by one name (Hunter x Hunter 1999 and 2011, Rurouni Kenshin 1996 and 2023): with a year, the
// one closest to it (none when it's neither's), else the first.
export function contextForTitle(title, year = null) {
  return contextsForTitle(title, year)[0] || null;
}
function contextsForTitle(title, year = null) {
  const key = showKey(title);
  if (!key) return [];
  // "Cyberpunk - Edgerunners 2": the show's season 2 (resolve() checks that TMDB has it).
  const base = /^(.*\S)\s+\d{1,2}$/.exec(String(title))?.[1];
  const list = byKey.get(key) || (base && byKey.get(showKey(base))) || [];
  if (!year) return list;
  const gap = (c) => Math.min(...[c.year, ...c.seasons.map((x) => x.year)].filter(Boolean).map((y) => Math.abs(y - year)), Infinity);
  return list.filter((c) => !c.year || Math.abs(c.year - year) <= 1 || c.seasons.some((x) => yearFitsSeason(c, x.n, year)))
    .sort((a, b) => gap(a) - gap(b));
}

// "SPY×FAMILY" and "SPY x FAMILY" are the same name.
const keysOf = (titles) => [...new Set(titles.filter((t) => t && LATIN.test(t))
  .flatMap((t) => [showKey(t), showKey(t.replace(/\s*×\s*/g, ' x '))]).filter((k) => k.length >= 3))];

// AniList allows about 30 requests a minute: one at a time, spaced, waiting out a 429 once.
let anilistQueue = Promise.resolve();
const GAP_MS = 2100;
function anilist(query, variables) {
  const run = anilistQueue.then(async () => {
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(ANILIST, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(10000),
      });
      if (r.status === 429 && attempt === 0) {
        const wait = Math.min(65, Number(r.headers.get('retry-after')) || 30);
        await new Promise((ok) => setTimeout(ok, wait * 1000));
        continue;
      }
      if (!r.ok) throw new Error(`AniList answered ${r.status}`);
      const data = await r.json();
      if (data.errors?.length && !data.data) throw new Error(data.errors[0].message || 'AniList error');
      return data.data;
    }
  });
  anilistQueue = run.catch(() => {}).then(() => new Promise((ok) => setTimeout(ok, GAP_MS)));
  return run;
}
export { anilist as anilistQuery }; // anime-lists.js: linked AniList accounts share the same spaced queue
const FIELDS = 'id format episodes status startDate{year} title{romaji english} synonyms';
const SEARCH = `query($s:String,$f:[MediaFormat]){Page(perPage:10){media(search:$s,type:ANIME,format_in:$f,sort:SEARCH_MATCH){${FIELDS}}}}`;
// Two sequel levels per request: half the requests for long chains.
const SEQUELS = `query($id:Int){Media(id:$id){relations{edges{relationType node{${FIELDS} type relations{edges{relationType node{${FIELDS} type}}}}}}}}`;
const TV_FORMATS = ['TV', 'TV_SHORT', 'ONA'];
const titlesOf = (m) => [m.title?.romaji, m.title?.english, ...(m.synonyms || [])].filter(Boolean);

// AniList's first season of the show (title + start year), then its sequels in order. Films and
// specials are passed through but not counted; unreleased seasons are left out.
async function anilistChain(names, year, keys, type) {
  const formats = type === 'movie' ? ['MOVIE'] : TV_FORMATS;
  let first = null;
  for (const s of names.slice(0, 3)) {
    const list = (await anilist(SEARCH, { s, f: formats }))?.Page?.media || [];
    const named = list.filter((m) => keysOf(titlesOf(m)).some((k) => keys.includes(k)));
    const near = (m) => !year || !m.startDate?.year || Math.abs(m.startDate.year - year) <= 1;
    first = named.find(near) || (list[0] && near(list[0]) && list[0].startDate?.year === year ? list[0] : null);
    if (first) break;
  }
  if (!first || type === 'movie') return first ? [first] : [];
  // Sequels can branch: Kuroshitsuji's sequels are both Kuroshitsuji II (2010, a dead end) and Book of Circus (2014,
  // which leads on to Public School and Emerald Witch). Every sequel found waits in `pending` and the earliest is
  // taken next, so a dead end doesn't end the chain. Films and OVAs are walked through but not counted.
  const chain = [first];
  const seen = new Set([first.id]);
  const pending = [];
  const yearOf = (m) => m.startDate?.year || 9999;
  const queue = (edges) => {
    for (const e of edges || []) {
      if (e.relationType !== 'SEQUEL' || e.node?.type !== 'ANIME' || seen.has(e.node.id)) continue;
      seen.add(e.node.id);
      pending.push(e.node);
    }
    pending.sort((a, b) => yearOf(a) - yearOf(b));
  };
  queue((await anilist(SEQUELS, { id: first.id }))?.Media?.relations?.edges);
  for (let requests = 1; pending.length && requests < 12;) {
    const m = pending.shift();
    if (TV_FORMATS.includes(m.format) && !['NOT_YET_RELEASED', 'CANCELLED'].includes(m.status)) chain.push(m);
    // A sequel from the two-level query already knows its own sequels; one found a level deeper needs asking.
    if (m.relations) queue(m.relations.edges);
    else { requests++; queue((await anilist(SEQUELS, { id: m.id }))?.Media?.relations?.edges); }
  }
  return chain.map(({ relations, ...m }) => m).sort((a, b) => (a === first ? -1 : b === first ? 1 : yearOf(a) - yearOf(b)));
}

// TMDB's seasons as ranges of one absolute count: [{ n, count, start, first, year }] (specials left
// out). first: TMDB's number for the season's first episode, 1 unless TMDB counts on across seasons
// (One Piece: season 21 is episodes 892-1088); year: when the season began.
function tmdbSeasons(d) {
  let start = 1;
  return (d.seasons || []).filter((s) => s.season_number > 0 && s.episode_count > 0)
    .sort((a, b) => a.season_number - b.season_number)
    .map((s) => {
      const out = { n: s.season_number, count: s.episode_count, start, first: 1, year: Number(String(s.air_date || '').slice(0, 4)) || null };
      start += s.episode_count;
      return out;
    });
}
// Could a release dated `year` be this season? TMDB leaves many seasons undated (most of One Piece's):
// those can only fall between the dated seasons around them.
function yearFitsSeason(ctx, n, year) {
  const i = ctx.seasons.findIndex((s) => s.n === n);
  if (i < 0) return false;
  if (ctx.seasons[i].year) return Math.abs(ctx.seasons[i].year - year) <= 1;
  const earlier = ctx.seasons.slice(0, i).findLast((s) => s.year)?.year ?? ctx.year;
  const later = ctx.seasons.slice(i + 1).find((s) => s.year)?.year ?? Infinity;
  return year >= earlier - 1 && year <= later + 1;
}
// TMDB's episode number <-> the absolute count, within season s.
const tmdbEpisode = (s, abs) => abs - s.start + (s.first || 1);
const absoluteOf = (s, episode) => s.start + episode - (s.first || 1);

// Places AniList's seasons on TMDB's absolute count. A season that fits in what's left of a TMDB
// season goes there; one that spans several whole TMDB seasons (One Piece) starts at the first; a
// TMDB season no AniList season fits (Demon Slayer's Mugen Train arc) is skipped.
const slack = (count) => Math.max(1, Math.round(count / 12));
export function alignEntries(seasons, entries) {
  let i = 0, used = 0;
  const total = seasons.reduce((n, s) => n + s.count, 0);
  entries.forEach((e, n) => {
    for (;;) {
      if (i >= seasons.length) { e.from = total + 1; break; }
      const left = seasons[i].count - used;
      if (e.episodes == null) { e.from = seasons[i].start + used; i = seasons.length; break; }
      if (e.episodes <= left) {
        e.from = seasons[i].start + used;
        used += e.episodes;
        if (used >= seasons[i].count) { i++; used = 0; }
        break;
      }
      if (used === 0) {
        // A season an episode or two longer than TMDB's is still that one: TMDB keeps the extra among its specials
        // (K-ON!: AniList 13, TMDB 12 + the 13th in season 0), and the next season starts TMDB's next.
        if (e.episodes - left <= slack(left)) { e.from = seasons[i].start; i++; break; }
        let sum = 0, k = i;
        while (k < seasons.length && sum < e.episodes) sum += seasons[k++].count;
        // Whole TMDB seasons, give or take the episode or two TMDB keeps among its specials (Pokémon Advanced
        // Generation: 192, TMDB's seasons 6-9: 191).
        const whole = sum - seasons[k - 1].count;
        if (k - 1 > i && sum !== e.episodes && e.episodes - whole <= slack(seasons[k - 1].count)) { e.from = seasons[i].start; i = k - 1; used = 0; break; }
        // The first season starts the show: TMDB's first season is never one the chain doesn't have (Bakemonogatari).
        if (sum === e.episodes || k === seasons.length || n === 0) {
          e.from = seasons[i].start; i = k; used = 0;
          if (sum > e.episodes) { i = k - 1; used = seasons[i].count - (sum - e.episodes); }
          break;
        }
        i++; // a TMDB season this chain doesn't have
        continue;
      }
      // An episode or two of TMDB's season left over (a recap AniList doesn't count): the next season starts TMDB's next.
      if (left <= slack(seasons[i].count)) { i++; used = 0; continue; }
      e.from = seasons[i].start + used; // out of step: carry on counting
      let rest = e.episodes - left;
      const over = seasons[i].count;
      i++; used = 0;
      while (i < seasons.length && rest >= seasons[i].count) { rest -= seasons[i].count; i++; }
      // An episode or two past TMDB's season end are its specials, not the next season's start (Mushoku Tensei II:
      // 13 + 12 on AniList, 24 on TMDB; season III started an episode late).
      used = rest <= slack(over) ? 0 : rest;
      break;
    }
  });
  return entries;
}

// Does TMDB number on across seasons? Its last season's first episode tells (one request). Sets each
// season's `first` to its absolute start when it does.
async function numberOnAcross(id, tmdb, seasons) {
  const last = seasons.at(-1);
  if (!last || last.start <= 1) return;
  try {
    const sd = await tmdb(`/tv/${id}/season/${last.n}`);
    const firstNo = Math.min(...(sd.episodes || []).map((e) => e.episode_number).filter((x) => Number.isInteger(x) && x > 0));
    if (firstNo === last.start) seasons.forEach((x) => { x.first = x.start; });
  } catch { /* optional: numbered per season */ }
}
// Where each season's numbering starts (One Piece's season 21 is episode 892 on), from TMDB alone: the show
// page's season list can't wait behind AniList's spaced queue. A built context answers when there is one.
export async function seasonStarts(id, tmdb, details) {
  const have = contexts[`tv:${id}`];
  if (have && Date.now() - have.at < have.ttl) return have.seasons;
  const seasons = tmdbSeasons(details);
  await numberOnAcross(id, tmdb, seasons);
  return seasons;
}
// The context of a TMDB title, built once and cached. tmdb: the server's TMDB client. Never throws:
// without AniList it still knows TMDB's names and seasons.
export async function buildContext(type, id, tmdb, { details = null } = {}) {
  const ck = `${type}:${id}`;
  const have = contexts[ck];
  if (have && Date.now() - have.at < have.ttl) return have;
  if (building.has(ck)) return building.get(ck);
  const p = (async () => {
    const d = details?.seasons || type === 'movie' ? details : null;
    const full = d || await tmdb(`/${type}/${id}`);
    let alts = [], romaji = [];
    try {
      const raw = await tmdb(`/${type}/${id}/alternative_titles`);
      const list = raw.results || raw.titles || []; // shows: results, films: titles
      alts = list.map((x) => x.title).filter(Boolean);
      // Romanised Japanese: what fansub releases (and AniList) call it.
      romaji = list.filter((x) => x.title && LATIN.test(x.title) && (/roma/i.test(x.type || '') || x.iso_3166_1 === 'JP')).map((x) => x.title);
    } catch { /* optional */ }
    const name = type === 'tv' ? full.name : full.title;
    const original = type === 'tv' ? full.original_name : full.original_title;
    const date = type === 'tv' ? full.first_air_date : full.release_date;
    const year = date ? Number(date.slice(0, 4)) : null;
    const baseTitles = [name, original, ...alts].filter((t) => t && LATIN.test(t));
    let chain = [], anilistOk = true;
    // One romanised name, then TMDB's own: a long show's alternative titles can be all romaji of a later season
    // (Bleach: three spellings of "Sennen Kessen-hen", 2022), and with only those tried the 2004 show was never found.
    const tries = [...new Map([romaji[0], name, original, ...romaji.slice(1)].filter((t) => t && LATIN.test(t)).map((t) => [showKey(t), t])).values()];
    try { chain = await anilistChain(tries, year, keysOf(baseTitles), type); }
    catch { anilistOk = false; }
    const seasons = type === 'tv' ? tmdbSeasons(full) : [];
    await numberOnAcross(id, tmdb, seasons);
    const firstTitles = chain[0] ? titlesOf(chain[0]) : [];
    let keys = keysOf([...baseTitles, ...firstTitles]);
    const entries = type === 'tv' ? alignEntries(seasons, chain.map((m) => ({
      id: m.id, titles: titlesOf(m).filter((t) => LATIN.test(t)), keys: keysOf(titlesOf(m)), episodes: m.status === 'RELEASING' ? null : m.episodes ?? null,
    }))) : [];
    // A later season's own name ("Kimetsu no Yaiba: Hashira Geiko-hen") is that season's, even when
    // TMDB lists it among the show's names; names shared with the first season are the show's.
    const first = new Set(keysOf(firstTitles));
    entries.forEach((e, i) => { if (i > 0) e.keys = e.keys.filter((k) => !first.has(k) && !keysOf([name]).includes(k)); });
    const later = new Set(entries.slice(1).flatMap((e) => e.keys));
    // An arc's name among TMDB's alternative titles ("Kuroshitsuji: Midori no Majo-hen", "Black Butler: Emerald Witch
    // Arc") isn't the show's own name, even when AniList's chain doesn't reach that arc: as the show's name its
    // episode 1 would be the show's very first episode. Unknown, it matches nothing instead.
    const ownKeys = keysOf([name, original, ...firstTitles]);
    const arcName = (t) => /(?:-hen\b|\barc\b|\bbook of\b|\bseason\b|\bpart\b|\bstage\b)/i.test(t);
    const arcKeys = new Set(keysOf(baseTitles.filter((t) => arcName(t) && keysOf([t]).every((k) => !ownKeys.includes(k)))));
    keys = keys.filter((k) => !later.has(k) && !arcKeys.has(k));
    // Query names: the romanised name first (what anime releases use), then TMDB's.
    const queryTitles = [...new Map((chain[0] ? [chain[0].title?.romaji, chain[0].title?.english, name] : [romaji[0], name, original])
      .filter((t) => t && LATIN.test(t)).map((t) => [showKey(t), t])).values()].slice(0, 3);
    const airing = full.status === 'Returning Series' || full.in_production || chain.some((m) => m.status === 'RELEASING');
    const ctx = {
      v: VERSION, type, id, at: Date.now(), ttl: !anilistOk ? DAY / 4 : airing ? 2 * DAY : 30 * DAY,
      title: name, year, keys, queryTitles, seasons, entries,
    };
    contexts[ck] = ctx;
    reindex();
    save();
    return ctx;
  })().finally(() => building.delete(ck));
  building.set(ck, p);
  return p;
}

// ---------- resolving names to TMDB numbering ----------
// Which part of the show a release title names: { entry } (an AniList season after the first), {}
// (the show itself), or null (another show). A missing title (file "05.mkv" in the show's folder)
// counts as the show.
function whichPart(parsed, ctx) {
  const keys = [parsed.title, parsed.alt].filter((t) => t != null).flatMap((t) => [showKey(t), showKey(t.replace(/\s*×\s*/g, ' x '))]);
  if (!keys.length || !keys[0]) return {};
  const groups = entryGroups(ctx);
  // "Cyberpunk - Edgerunners 2 - 03": the show's own name and a season TMDB has, unless AniList names that season
  // on its own (then its entry counts). TMDB lists "Cyberpunk: Edgerunners 2" among the show's names too.
  const numbered = /^(.*\S)\s+(\d{1,2})$/.exec(parsed.title || '');
  if (numbered && Number(numbered[2]) >= 2 && seasonRange(ctx, Number(numbered[2])) && ctx.keys.includes(showKey(numbered[1]))
    && !groups.some((g) => g.key === keys[0]) && !ctx.entries.some((e, i) => i > 0 && e.keys.includes(keys[0]))) {
    return { season: Number(numbered[2]), title: numbered[1] };
  }
  // "K-On!! - 01" is K-ON!!, not K-ON!: names that differ only in punctuation share a key, so an exact later season's
  // name (not the show's own) goes first.
  const exact = (t) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const name = exact(parsed.title);
  if (name && ctx.keys.includes(keys[0]) && exact(ctx.title) !== name && !(ctx.entries[0]?.titles || []).some((t) => exact(t) === name)) {
    const entry = ctx.entries.findIndex((e, i) => i > 0 && e.from && (e.titles || []).some((t) => exact(t) === name));
    if (entry > 0) return { entry };
  }
  // "Shingeki no Kyojin (The Final Season) - 15": a worded bracket names AniList's season, counted within it.
  for (const sub of parsed.subs || []) {
    const k = showKey(`${parsed.title} ${sub}`);
    const group = groups.find((g) => g.key === k);
    if (group) return { entry: group.from, group };
    const entry = ctx.entries.findIndex((e, i) => i > 0 && e.keys.includes(k));
    if (entry > 0) return { entry };
  }
  for (const k of keys) {
    if (!k) continue;
    const group = groups.find((g) => g.key === k);
    if (group) return { entry: group.from, group };
    if (ctx.keys.includes(k)) return {};
    const entry = ctx.entries.findIndex((e, i) => i > 0 && e.keys.includes(k));
    if (entry > 0) return { entry };
  }
  return null;
}

// AniList seasons that fansubs name and count as one: Steel Ball Run's "1st STAGE" + "2nd & 3rd STAGE" are
// "JoJo no Kimyou na Bouken: Steel Ball Run - 07", Stone Ocean Part 2 is "Stone Ocean - 13". A group is a run of
// entries (after the first) whose first titles start with the same words, longer than any of the show's own names.
const commonTitle = (a, b) => {
  const wa = a.split(/\s+/), wb = b.split(/\s+/);
  let n = 0;
  while (n < wa.length && n < wb.length && wa[n] === wb[n]) n++;
  return wa.slice(0, n).join(' ').replace(/[\s:\-–—&,]+$/, '');
};
export function entryGroups(ctx) {
  const own = [...(ctx.entries[0]?.keys || []), showKey(ctx.title || '')].filter(Boolean);
  const out = [];
  for (let i = 1; i < ctx.entries.length - 1; i++) {
    const a = ctx.entries[i].titles?.[0], b = ctx.entries[i + 1].titles?.[0];
    if (!a || !b || !ctx.entries[i].from) continue;
    const title = commonTitle(a, b), key = showKey(title);
    if (!key || own.some((k) => k.startsWith(key))) continue;
    const last = out.at(-1);
    if (last && last.key === key && last.to === i) last.to = i + 1;
    else out.push({ title, key, from: i, to: i + 1 });
  }
  return out;
}

// Absolute episode -> { season, episode } on TMDB. Past the last known episode: the last season.
export function fromAbsolute(ctx, abs) {
  if (!Number.isInteger(abs) || abs < 1) return null;
  const s = ctx.seasons.find((x) => abs >= x.start && abs < x.start + x.count) || null;
  if (s) return { season: s.n, episode: tmdbEpisode(s, abs) };
  const last = ctx.seasons.at(-1);
  if (last && abs >= last.start + last.count && abs < last.start + last.count + 60) return { season: last.n, episode: tmdbEpisode(last, abs) };
  if (!ctx.seasons.length) return { season: 1, episode: abs };
  return null;
}
const seasonRange = (ctx, n) => ctx.seasons.find((s) => s.n === n) || null;

// TMDB's season/episode -> the AniList season it belongs to and its episode number there ({ anilistId, episode }),
// for services numbered per AniList/MyAnimeList season (aniskip.js). null when the count doesn't place it.
export function entryEpisode(ctx, season, episode) {
  const s = ctx && season > 0 ? seasonRange(ctx, season) : null;
  if (!s || !Number.isInteger(episode) || episode < 1) return null;
  const abs = absoluteOf(s, episode);
  const entry = [...ctx.entries].filter((e) => e.from && e.from <= abs).sort((a, b) => b.from - a.from)[0];
  if (!entry || (entry.episodes != null && abs >= entry.from + entry.episodes)) return null;
  return { anilistId: entry.id, episode: abs - entry.from + 1 };
}

// An AniList id's MyAnimeList id (AniSkip is keyed by those), or null.
export async function malIdOf(anilistId) {
  const data = await anilist('query($id:Int){Media(id:$id){idMal}}', { id: anilistId });
  return data?.Media?.idMal ?? null;
}
// The AniList seasons named as TMDB-style season n, in order: "Re:Zero ... 2nd Season" and "... 2nd Season Part 2", "Shingeki
// no Kyojin Season 3" and "Season 3 Part 2". Season 1: the first, then its own parts ("SPY×FAMILY Part 2").
function seasonEntries(ctx, n) {
  if (n === 1) {
    return ctx.entries.filter((x, i) => x.from && (i === 0 || (x.titles || []).some((t) => /\bPart\s?\d\b/i.test(t))
      && !(x.titles || []).some((t) => /\bSeason\b|\d(?:st|nd|rd|th)\s+Season/i.test(t))));
  }
  const said = new RegExp(`\\b(?:${n}(?:st|nd|rd|th)\\s+Season|Season\\s+${n})\\b`, 'i');
  return ctx.entries.filter((x, i) => i > 0 && x.from && (x.titles || []).some((title) => said.test(title)));
}
// Part k of season n ("Season 3 Part 2"): the season's entry that says "Part k", else its k-th.
function seasonPart(ctx, n, k) {
  const list = seasonEntries(ctx, n);
  return list.find((x) => (x.titles || []).some((t) => new RegExp(`\\bPart\\s?${k}\\b`, 'i').test(t))) || (k > 1 ? list[k - 1] : null) || null;
}
// A season the release names (its own counting): TMDB's season n when TMDB has it, else the AniList season
// named as season n, else the n-th AniList season (Frieren "S2" = TMDB season 1 from episode 29).
// A whole-season batch ("Season 1") holds the Japanese season: when TMDB's season n starts with an
// AniList season that's shorter (Frieren: 28 of TMDB's 38), that many.
function namedSeason(ctx, n, { whole = false } = {}) {
  const t = seasonRange(ctx, n);
  const own = whole && t && ctx.entries.find((e) => e.from === t.start && e.episodes > 0);
  if (t) return { start: t.start, count: own ? Math.min(t.count, own.episodes) : t.count };
  // Seasons split in parts aren't one entry each: Re:Zero's "2nd Season" and "2nd Season Part 2" are both season 2, so
  // "S04E17" is "4th Season" episode 17 (TMDB: one season of 85), not the 4th entry ("3rd Season").
  const named = n > 1 ? seasonEntries(ctx, n) : [];
  if (named.length) return { start: named[0].from, count: named.reduce((a, x) => a + (x.episodes ?? 999), 0) };
  const e = ctx.entries[n - 1];
  if (e && e.from) return { start: e.from, count: e.episodes ?? 999 };
  return null;
}

// Every TMDB { season, episode } a release name covers, or null when it's another show or can't be
// placed. parsed: parseAnimeName() result. Without a context: the season named (or 1), as written.
export function resolve(parsed, ctx) {
  if (!parsed || parsed.special || parsed.movie) return null;
  if (!ctx) {
    if (!parsed.episodes) return null;
    const season = parsed.seasons?.length === 1 ? parsed.seasons[0] : parsed.seasons ? null : 1;
    return season == null ? null : parsed.episodes.map((episode) => ({ season, episode }));
  }
  const part = whichPart(parsed, ctx);
  if (!part) return null;
  if (part.season && !parsed.seasons) return resolve({ ...parsed, title: part.title, seasons: [part.season] }, ctx);
  const out = [];
  const add = (abs) => { const x = fromAbsolute(ctx, abs); if (x) out.push(x); };
  // Episode x of the AniList season starting at `from`, when TMDB doesn't count it in that season (K-ON!'s 13th is
  // among TMDB's specials, so its place on the count is K-ON!!'s first): not placed at all.
  const extra = (from, x) => {
    const i = ctx.entries.findIndex((e) => e.from === from);
    const e = ctx.entries[i], next = ctx.entries[i + 1];
    return Boolean(e?.episodes && next?.from && x <= e.episodes && from + x - 1 >= next.from);
  };
  if (parsed.episodes) {
    if (parsed.seasons?.length === 1) {
      const n = parsed.seasons[0];
      const t = seasonRange(ctx, n);
      const named = n === 0 ? null : namedSeason(ctx, n);
      for (const e of parsed.episodes) {
        const first = t?.first || 1;
        // S00: TMDB's specials, numbered as TMDB numbers them ("K-ON! - S00E19 (OVA)"). Never on the absolute
        // count: Ace of Diamond's "S00E01 OVA 1" played as S01E01.
        if (n === 0) out.push({ season: 0, episode: e });
        else if (parsed.part > 1 && seasonPart(ctx, n, parsed.part) && e <= (seasonPart(ctx, n, parsed.part).episodes ?? Infinity)) {
          add(seasonPart(ctx, n, parsed.part).from + e - 1);
        }
        else if (t && e >= first && e < first + t.count) out.push({ season: n, episode: e }); // TMDB's own number
        // Counted within the season, also past TMDB's end of it: AoT "S04E29" (The Final Chapters, specials
        // on TMDB) stays season 4 instead of absolute episode 29 (S02E04).
        else if (t && extra(t.start, e)) continue;
        else if (t && (e <= t.count || e < t.start)) add(t.start + e - 1);
        else if (!t && named && e <= named.count) add(named.start + e - 1);
        else add(e); // numbered from the first episode after all
      }
    } else if (parsed.seasons) return null;
    else if (part.group) {
      // Counted within the group, unless past its end and already absolute ("(The Final Season) - 76").
      const from = ctx.entries[part.group.from].from;
      const total = ctx.entries.slice(part.group.from, part.group.to + 1).reduce((a, e) => a + (e.episodes ?? Infinity), 0);
      parsed.episodes.forEach((x) => add(x > total && x >= from ? x : from + x - 1));
    }
    else if (part.entry) {
      const e = ctx.entries[part.entry];
      for (const x of parsed.episodes) if (!extra(e.from, x)) add(x <= (e.episodes ?? Infinity) ? e.from + x - 1 : x);
    } else parsed.episodes.forEach((x) => { if (!extra(1, x)) add(x); });
  } else if (parsed.seasons) {
    for (const n of parsed.seasons) {
      const named = namedSeason(ctx, n, { whole: true });
      if (!named) continue;
      const count = Math.min(named.count, ctx.seasons.reduce((a, s) => a + s.count, 0) - named.start + 1);
      for (let i = 0; i < count; i++) add(named.start + i);
    }
  } else if (part.entry && !part.group) {
    const e = ctx.entries[part.entry];
    const next = ctx.entries[part.entry + 1]?.from;
    const count = e.episodes ?? (next ? next - e.from : 0);
    for (let i = 0; i < count; i++) add(e.from + i);
  } else if (parsed.batch && ctx.seasons.length === 1) {
    for (let i = 0; i < ctx.seasons[0].count; i++) add(1 + i);
  }
  if (!out.length) return null;
  // A year in the name must be the show's or the season's: "One Piece (2023) Season 1" is the
  // live-action series, not the 1999 anime.
  if (parsed.year && ctx.year) {
    if (Math.abs(ctx.year - parsed.year) > 1 && !out.some((x) => yearFitsSeason(ctx, x.season, parsed.year))) return null;
  }
  return out;
}

// Episodes of TMDB season `season` a name covers (season.js episodesIn for anime).
export function episodesInSeason(name, season, ctx, { file = true } = {}) {
  const parsed = parseAnimeName(name, { file });
  const list = resolve(parsed, ctx) || [];
  return [...new Set(list.filter((x) => x.season === season).map((x) => x.episode))].sort((a, b) => a - b);
}

// A library file's TMDB season and episode, when its name is anime style and its show is known.
// parsed: release-name.js parseName() of the file, its title and year maybe from its folder ("Rurouni Kenshin (2023) S01/
// S01E01-Kenshin.mp4"). folders: the names of the folders it's in, nearest first. prefer: the TMDB id the show's name
// alone finds, for a name several anime go by.
export function placeFile(parsed, name, { folders = [], prefer = null } = {}) {
  let list = contextsForTitle(parsed.title, parsed.year);
  if (list.length > 1) {
    // The highest episode the file or its folder counts to: "[Erai-raws] Hunter X Hunter - 01 ~ 148/... - 005" is the 2011
    // series (148 episodes), not 1999's (62).
    const key = showKey(parsed.title);
    const counts = [parseAnimeName(name, { file: true }), ...folders.map((f) => parseAnimeName(f))]
      .filter((x) => x?.episodes && (!x.title || showKey(x.title) === key)).flatMap((x) => x.episodes);
    const top = Math.max(0, ...counts);
    const room = list.filter((c) => c.seasons.reduce((a, x) => a + x.count, 0) >= top);
    if (room.length) list = room;
    if (prefer && !parsed.year) list = [...list.filter((c) => c.id === prefer), ...list.filter((c) => c.id !== prefer)];
  }
  const ctx = list[0];
  if (!ctx) return null;
  const placed = resolve(parseAnimeName(name, { file: true }), ctx);
  if (!placed?.length) return null;
  return { title: ctx.title, year: ctx.year, season: placed[0].season, episode: placed[0].episode };
}

// ---------- searching ----------
// Search queries for a TMDB season (packs) or one episode of it.
export function packQueries(ctx, season) {
  const range = seasonRange(ctx, season);
  const own = range ? ctx.entries.filter((e, i) => i > 0 && e.from >= range.start && e.from < range.start + range.count) : [];
  const titles = [...ctx.queryTitles, ...own.flatMap((e) => e.titles.slice(0, 1))];
  const qs = [];
  const groups = entryGroups(ctx).filter((g) => own.some((e) => ctx.entries.indexOf(e) >= g.from && ctx.entries.indexOf(e) <= g.to));
  for (const t of [...titles, ...groups.map((g) => g.title)]) qs.push(`${t} batch`, t);
  if (range) qs.push(`${ctx.queryTitles[0] || ctx.title} S${pad(season)}`);
  if (range && ctx.title) qs.push(`${ctx.title} S${pad(season)}`);
  return [...new Set(qs)];
}
export function episodeQueriesAnime(ctx, season, episode) {
  const range = seasonRange(ctx, season);
  const abs = range ? absoluteOf(range, episode) : episode;
  const idx = ctx.entries.reduce((best, e, i) => (e.from && e.from <= abs ? i : best), -1);
  const entry = idx >= 0 ? ctx.entries[idx] : null;
  const rel = entry ? abs - entry.from + 1 : episode;
  const main = ctx.queryTitles[0] || ctx.title;
  const qs = [`${main} ${pad(abs)}`];
  const group = idx > 0 && entryGroups(ctx).find((g) => idx >= g.from && idx <= g.to);
  if (group) qs.push(`${group.title} ${pad(abs - ctx.entries[group.from].from + 1)}`);
  // TMDB's own numbering, under TMDB's name ("(TV)" in AniList's names hides releases like "JoJos Bizarre Adventure S06E07").
  if (range && idx > 0) qs.push(`${ctx.title} S${pad(season)}E${pad(episode)}`);
  if (rel !== abs) qs.push(`${main} ${pad(rel)}`);
  if (idx > 0) { qs.push(`${main} S${idx + 1} ${pad(rel)}`); if (entry.titles[0]) qs.push(`${entry.titles[0]} ${pad(rel)}`); }
  for (const t of ctx.queryTitles.slice(1)) qs.push(`${t} ${pad(abs)}`);
  qs.push(`${main} S${pad(season)}E${pad(episode)}`);
  return [...new Set(qs)];
}

// Releases that are packs for TMDB season `season`: each one gets `covers` (episodes of the season
// it has), `packEpisodes` (all episodes it has, for size per episode) and `extra` (episodes outside
// the season). Sets of several seasons only when their numbering can be trusted to be TMDB's.
export function seasonPacks(results, ctx, season, aired = null) {
  const range = seasonRange(ctx, season);
  const out = [];
  for (const r of results) {
    const parsed = parseAnimeName(r.name);
    if (!parsed || (!parsed.batch && !(parsed.episodes?.length > 1))) continue;
    if (parsed.seasons?.length > 1 && Math.max(...parsed.seasons) > ctx.seasons.length) continue;
    if (!parsed.episodes && !parsed.seasons && ctx.seasons.length !== 1 && !whichPart(parsed, ctx)?.entry) continue;
    const list = resolve(parsed, ctx);
    if (!list) continue;
    const mine = list.filter((x) => x.season === season && (!aired || aired.includes(x.episode)));
    if (!mine.length) continue;
    out.push({ ...r, covers: mine.length, packEpisodes: list.length, extra: list.length - mine.length, coveredEpisodes: mine.map((x) => x.episode) });
  }
  void range;
  return out;
}

// Release groups whose anime encodes are reliably watchable, a small nudge in ranking.
export const GOOD_GROUPS = new Set(['subsplease', 'erai-raws', 'judas', 'ember', 'asw', 'toonshub', 'varyg', 'kametsu',
  'sokudo', 'yurasuka', 'anime time', 'dkb', 'tenrai-sensei', 'crucible', 'mtbb', 'beatrice-raws', 'vodes']);
export const animeGroup = (name) => (/^\s*\[([^\]]{1,40})\]/.exec(String(name || ''))?.[1] || '').trim().toLowerCase();
