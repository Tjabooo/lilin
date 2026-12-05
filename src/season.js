// Season and episode identity, shared by smart downloads (smart-download.js), manual torrent search
// and the Library: which show a release is, and which episodes of a season it covers.
import { showKey } from './shows.js';
import { episodesInSeason, fromAbsolute } from './anime.js';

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
  return standard.length || /\bS\d{1,2}\s?EP?\d/i.test(name) ? standard : episodesInSeason(name, season, null);
}

function standardEpisodes(name, season) {
  const normalized = String(name).replace(/[._]+/g, ' ');
  const x = new RegExp(`\\b0?${season}x(\\d{1,3})(?!\\d)`, 'i').exec(normalized);
  if (x) return [Number(x[1])];
  const long = new RegExp(`\\bSeason\\s*0?${season}\\s+Episode\\s*(\\d{1,3})(?!\\d)`, 'i').exec(normalized);
  if (long) return [Number(long[1])];
  const m = new RegExp(`\\bS0?${season}\\s?EP?(\\d{1,3})(?![\\dp])`, 'i').exec(normalized);
  if (!m) return [];
  const episodes = [Number(m[1])];
  let tail = normalized.slice(m.index + m[0].length);
  for (;;) {
    const next = /^\s*(-\s*E?|E)\s*(\d{1,3})(?![\dp]|\s?bit)/i.exec(tail); // not "S01E09-10bit"
    if (!next) break;
    const ep = Number(next[2]), previous = episodes.at(-1);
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
  if (/\bS\d{1,2}\s?EP?\d{1,3}\b|\b\d{1,2}x\d{2,3}\b/i.test(n)) return null;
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
