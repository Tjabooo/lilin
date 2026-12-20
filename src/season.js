// Season and episode identity, shared by smart downloads (smart-download.js), manual torrent search
// and the Library: which show a release is, and which episodes of a season it covers.
import path from 'node:path';
import { showKey } from './shows.js';
import { episodesInSeason, fromAbsolute, parseAnimeName, resolve as resolveAnime } from './anime.js';
import { parseName } from './release-name.js';

// "South Park S18", "South Park season 18", "south.park.s18.complete" -> { title, year, season }
export function parseSeasonQuery(q) {
  const m = /^(.*?)[\s.]+(?:s(\d{1,2})|season[\s.]*(\d{1,2}))(?:[\s.]+(?:complete|full))?[\s.]*$/i.exec(String(q || '').trim());
  if (!m) return null;
  let title = m[1].replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
  let year = null;
  const y = /^(.*?)\s*\(?((?:19|20)\d{2})\)?$/.exec(title);
  if (y && y[1]) { title = y[1].trim(); year = Number(y[2]); }
  if (!title) return null;
  return { title, year, season: Number(m[2] || m[3]) };
}

// Episodes a release name covers: "S18E01" -> [1], "S18E01E02" / "S18E01-E03" -> [1, 2(, 3)].
// Anime names too ("Show - 05", "Show S2 - 03", "Show (01-12) [Batch]"). With an anime context
// (anime.js) every name is placed on TMDB's numbering: for Frieren (TMDB: one season of 38),
// "Sousou no Frieren S2 - 03" is season 1 episode 31.
export function episodesIn(name, season, ctx = null) {
  if (!Number.isInteger(season) || season < 0 || season > 99) return [];
  if (ctx) return episodesInSeason(name, season, ctx);
  const standard = standardEpisodes(name, season);
  return standard.length || EPISODE_MARK.test(name) ? standard : episodesInSeason(name, season, null);
}

// "S01E05", and the spelled-out "S01EP05" / "S01 Ep 05" / "S38 Episode 02" some uploaders use.
const EPISODE_MARK = /\bS\d{1,2}\s?(?:episode\s?|ep\.?\s?|e)\d/i;
function standardEpisodes(name, season) {
  const normalized = String(name).replace(/[._]+/g, ' ');
  const x = new RegExp(`\\b0?${season}x(\\d{1,3})(?!\\d)`, 'i').exec(normalized);
  if (x) return [Number(x[1])];
  const long = new RegExp(`\\bSeason\\s*0?${season}\\s+Episode\\s*(\\d{1,3})(?!\\d)`, 'i').exec(normalized);
  if (long) return [Number(long[1])];
  const m = new RegExp(`\\bS0?${season}\\s?(?:episode\\s?|ep\\.?\\s?|e)(\\d{1,3})(?![\\dp])`, 'i').exec(normalized);
  if (!m) return [];
  const episodes = [Number(m[1])];
  let tail = normalized.slice(m.index + m[0].length);
  for (;;) {
    const next = /^\s*(-\s*E?|E)\s*(\d{1,3})(?![\dp]|\s?bit)/i.exec(tail); // not "S01E09-10bit"
    if (!next) break;
    const ep = Number(next[2]), previous = episodes.at(-1);
    // " - 4 Days Out", " - 10 Things": a number in the episode's title after a spaced dash, not more episodes
    // (2026-12-20: Breaking Bad S02E09 "4 Days Out" was taken for episode 4 too, and switched on in a pack).
    const spaced = /\s-|-\s/.test(next[1]) || /^\s+-/.test(next[0]);
    if (spaced && !/E/i.test(next[1]) && (ep <= previous || /^\s+\p{L}/u.test(tail.slice(next[0].length)))) break;
    if (next[1].trim().startsWith('-') && ep > previous && ep - previous <= 100) {
      for (let n = previous + 1; n <= ep; n++) episodes.push(n);
    } else episodes.push(ep);
    tail = tail.slice(next[0].length);
  }
  return [...new Set(episodes)];
}

// Some shows have established release aliases (notably House / House M.D.).
// Never compare only the first word: House of the Dragon must not match House.
export function sameShow(a, b) {
  const normalize = (value) => {
    const key = showKey(value);
    return key === 'housemd' ? 'house' : key;
  };
  return Boolean(normalize(a)) && normalize(a) === normalize(b);
}

// Search variants are attempted only after the exact title/episode search fails.
export function episodeQueries(title, season, episode) {
  const s = String(season).padStart(2, '0');
  const e = String(episode).padStart(2, '0');
  const titles = [title];
  if (showKey(title) === 'house') titles.push('House MD');
  if (showKey(title) === 'housemd') titles.push('House');
  return [...new Set(titles.flatMap((name) => [
    `${name} S${s}E${e}`, `${name} ${season}x${e}`,
  ]))];
}

// A set of several seasons that includes `season`: "Friends (1994) Season 1-10 S01-S10 (1080p ...)", "Lost S01-S06",
// "The Wire Seasons 1 to 5". Returns { from, to } or null (single seasons, single episodes, other shows, ranges
// without numbers like "Complete Series").
export function seasonSet(name, title, season, parseName) {
  const n = String(name).replace(/[._]+/g, ' ');
  if (/\bS\d{1,2}\s?E\d{1,3}\b|\b\d{1,2}x\d{2,3}\b/i.test(n)) return null;
  // ("Show S2 - 05" is season 2 episode 5 in anime names: a second S, or two digits each without spaces, for a set.)
  const m = /\bS(\d{1,2})\s?-\s?S(\d{1,2})\b/i.exec(n) || /\bS(\d{2})-(\d{2})\b/i.exec(n)
    || /\bseasons?\s?(\d{1,2})\s?(?:-|to|–)\s?(?:season\s?)?(\d{1,2})\b/i.exec(n);
  if (!m) return null;
  const from = Number(m[1]), to = Number(m[2]);
  if (!(from >= 0 && to > from && to - from < 60) || season < from || season > to) return null;
  const head = n.slice(0, m.index).replace(/(?:\b(?:the )?(?:season|seasons|complete|series|collection)\b[\s-]*)+$/i, '').trim();
  const parsed = head && parseName ? parseName(head, { file: false }).title : head;
  return parsed && sameShow(parsed, title) ? { from, to } : null;
}

// ---- the files inside a season pack (server.js trimSeasonPack, reopenPack, first watches) ----
// A folder naming one season ("Season 2", "The.Wire.S02.1080p", "Series 3"), innermost first; null for none, or for a
// set of several ("S01-S04", "Seasons 1-4", "Season 1 and 2").
export function folderSeason(name) {
  const dirs = String(name).replace(/\\/g, '/').split('/').slice(0, -1).reverse();
  for (const dir of dirs) {
    const n = dir.replace(/[._]+/g, ' ');
    if (/\bS\d{1,2}\s?-\s?S?\d{1,2}\b|\bseasons?\s?\d{1,2}\s?(?:-|–|to|and|&|\+)\s?(?:season\s?)?\d{1,2}\b|\bS\d{1,2}\s?E\d/i.test(n)) continue;
    const m = /\b(?:season|series|saison|staffel|temporada)\s?(\d{1,2})\b|\bS(\d{1,2})\b/i.exec(n);
    if (m) return Number(m[1] || m[2]);
  }
  return null;
}

// Not an episode, whatever number its name has: extras and their folders ("NC/NCED/01 - Wind.mp4" in Naruto's batch
// is its first creditless ending, not episode 1), specials, OVAs and films kept apart in their own folder, and macOS
// "._" leftovers.
const EXTRA_FOLDER = /^(?:extras?|featurett?es?|bonus(?:es| features)?|special features|behind the scenes|deleted scenes|interviews?|trailers?|teasers?|samples?|scenes|shorts?|other|nc|nc ?(?:op|ed)s?|creditless|clean (?:openings?|endings?)|menus?|scans|ost|soundtracks?|cds?|movies?|films?)$/i;
const SPECIALS_FOLDER = /^(?:sps?|specials?|ovas?|oads?|onas?)$/i; // (season 0's own episodes)
// (A name with its own SxxEyy is an episode whatever else it says: "S03E07 - The Trailer".)
const EXTRA_FILE = /\b(?:nc ?(?:op|ed)\d*[a-z]?|creditless|clean (?:opening|ending)|trailer|teaser|featurette|making of|behind the scenes|deleted scenes?|gag reel|bloopers?)\b/i;
const isPackExtra = (parts, seasonNo) => {
  const base = parts.at(-1).replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[._]+/g, ' ');
  if (parts.at(-1).startsWith('._')) return true;
  if (EXTRA_FILE.test(base) && !/\bS\d{1,2}\s?E\d|\b\d{1,2}x\d{2,3}\b/i.test(base)) return true;
  return parts.slice(1, -1).map((dir) => dir.replace(/[._-]+/g, ' ').trim()).some((dir) => EXTRA_FOLDER.test(dir) || (seasonNo !== 0 && SPECIALS_FOLDER.test(dir)));
};

// Episodes of TMDB season `seasonNo` in one file of a pack already matched to the show by its name. `name` is the
// file's path inside the torrent. Anime files are read with the show's own numbering; a file the anime reader can't
// make sense of ("S01E05-Episode Title [CRC].mkv": no show name, only the pack's folder has it) falls back to its
// plain SxxEyy, so a good batch is never thrown away for its file naming. Other shows: a file without a season of
// its own ("Season 2/Show - 05.mkv") takes its folder's.
export function packFileEpisodes(name, seasonNo, ctx = null) {
  const parts = String(name).replace(/\\/g, '/').split('/');
  const base = parts.at(-1);
  if (isPackExtra(parts, seasonNo)) return [];
  if (ctx) {
    const eps = episodesIn(base, seasonNo, ctx);
    if (eps.length || parseAnimeName(base, { file: true })) return eps;
  }
  const parsed = parseName(base);
  const fileSeason = parsed.absolute ? null : parsed.season; // ("Show - 05" is season 1 only by default)
  if (fileSeason != null && fileSeason !== seasonNo) return [];
  const own = fileSeason != null || EPISODE_MARK.test(base) || /\b\d{1,2}x\d{2,3}\b|\bseason\s?\d/i.test(base.replace(/[._]+/g, ' '));
  const folder = own || ctx ? null : folderSeason(name);
  const eps = folder == null ? episodesIn(base, seasonNo) : folder === seasonNo ? episodesIn(base, 1) : []; // (no season: season 1's)
  if (eps.length || (folder != null && folder !== seasonNo) || fileSeason != null) return eps;
  // Numbered by position only: "01. Angel Beats! (2010) [BD 1080p][kuchikirukia].mkv" (2026-12-07: the whole 98-seeder
  // batch read as holding no episode 1, so a dead release took over). A pack's own file order, so its leading number.
  const lead = /^(\d{1,3})(?:\s*[.)\]_-]\s*|\s+)(?=\D)/.exec(base);
  return lead && Number(lead[1]) > 0 ? [Number(lead[1])] : [];
}

// Which files of a season pack to switch off. owned: episodes already here (or not wanted). only: the one episode
// someone is about to watch (everything else goes off). Returns { covered, skip, allOwned }: the episodes the pack
// brings, and the indexes of the files to switch off.
// A file that isn't an episode of this season (extras, creditless openings, other seasons, a spin-off or the films
// in a "Complete Collection") goes off too once the pack's episodes could be read, so a season Download brings that
// season and nothing else (2026-12-05: Attack on Titan's "S01-S04+OVA+Movies+Junior High" batch brought Junior High,
// four films and every creditless opening along with season 1; Fringe S01 brought its featurettes). When nothing in
// it can be read, it's left whole. keepOthers: leave such files as they are (a pack someone picked by hand).
export function packPlan(files, seasonNo, owned, { ctx = null, only = null, isVideo = () => true, keepOthers = false } = {}) {
  const covered = new Set(), skip = [], others = [];
  const wanted = only == null ? null : [].concat(only); // one episode, or a few chosen ones
  files.forEach((f, i) => {
    const index = f.index ?? i;
    const video = isVideo(f.name);
    const eps = video ? packFileEpisodes(f.name, seasonNo, ctx) : [];
    if (wanted) {
      if (eps.some((e) => wanted.includes(e))) eps.forEach((e) => covered.add(e));
      else if (f.priority !== 0) skip.push(index);
      return;
    }
    if (!video) return;
    if (!eps.length) {
      // (Anime: a file the show's numbering places in another season is that season's, so it always goes off.)
      if (ctx && resolveAnime(parseAnimeName(path.basename(String(f.name).replace(/\\/g, '/')), { file: true }), ctx)) skip.push(index);
      else if (f.priority !== 0) others.push(index);
      return;
    }
    if (eps.every((e) => owned.has(e))) skip.push(index);
    else eps.forEach((e) => covered.add(e));
  });
  if (wanted) return { covered, skip: covered.size ? skip : [], allOwned: false };
  // (Nothing new in it: nothing is switched off, the caller decides what happens to it.)
  return { covered, skip: !covered.size ? [] : keepOthers ? skip : [...skip, ...others], allOwned: !covered.size && skip.length > 0 };
}

// The `n` episodes after season/episode (a two-episode file: after episodeEnd), in TMDB's numbering, for Keep ahead:
// [{ season, episode }]. counts: TMDB's episode count per season (details.seasons). ctx: the show's anime context
// (anime.js), when there is one: it knows where TMDB numbers on across seasons (One Piece's season 22 starts at 1089)
// and turns a library episode that still carries an absolute number ("Black Clover - 176" before the context was
// built: season 1 episode 176) into TMDB's (S02E06). Without one, an episode past its season's end can't be placed:
// nothing rather than a wrong guess (S22E01 for One Piece's 1089).
export function episodesAfter({ season, episode, episodeEnd = null, n, counts = {}, ctx = null }) {
  const last = Math.max(episode, Number.isInteger(episodeEnd) ? episodeEnd : 0);
  const out = [];
  const t = ctx?.seasons?.find((x) => x.n === season);
  if (t) {
    const first = t.first || 1;
    // Inside TMDB's season, or past its end as an absolute number (season 1 holds absolute names): one count.
    const abs = last >= first && last < first + t.count ? t.start + last - first : season === 1 && first === 1 ? last : t.start + last - first;
    for (let k = 1; k <= n; k++) {
      const x = fromAbsolute(ctx, abs + k);
      if (!x) break;
      out.push(x);
    }
    return out;
  }
  const count = (x) => Number(counts[x]) || 0;
  if (!count(season) || last > count(season)) return out;
  let s = season, e = last;
  for (let k = 0; k < n; k++) {
    e++;
    if (e > count(s)) { s++; e = 1; if (!count(s)) break; }
    out.push({ season: s, episode: e });
  }
  return out;
}
