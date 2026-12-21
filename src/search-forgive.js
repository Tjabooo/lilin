// Forgiving title search: what /api/search does when TMDB's own search finds nothing, or nothing that fits.
// TMDB matches whole words, so "mikey17", "pinochio", "abott elementary", "onepiece" and "breakingbbb" found
// nothing (38 of 464 searches in 60 days). This tries what the person most likely meant, in this order:
//   1. Titles Lilin already knows (title-index.js: TMDB's popular titles, the library, earlier searches), by
//      spelling with the spaces ignored ("onepiece" = "One Piece", "mikey17" ≈ "Mickey 17"), as a start of a
//      title ("the amitvy" ≈ "The Amityville…"), and by sound ("pinochio" ≈ "Pinocchio").
//   2. Spelling rules for what isn't known yet: a stuck key ("breakingbbb"), a doubled ending ("horrorror"),
//      a stray last letter ("nightse"), words typed together ("onepiece"), British spelling ("colourful").
// A correction only counts when TMDB then finds a title that fits it; the page says what it searched for instead
// ("Showing results for Mickey 17 · Search for mikey17 instead"). Nothing at all: the closest titles it knows.
// Also here: "Bleach season 2, episode 45", "initial d s3e8", "true detective 1x03" (parseEpisodeQuery), and
// a query that arrived percent-encoded twice ("one%20piece", cleanQuery).
import fs from 'node:fs';

const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'to', 'in', 'on']);

// "Amélie & the Spider-Man" -> "amelie and the spider man" (words), key "ameliespiderman" (showKey's rules:
// no leading "the", nothing but letters and digits) so spacing and punctuation never decide a match.
export const plain = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ');
// The same search for TMDB: the same words in the same order ("one piece" ≠ "onepiece").
const same = (s) => wordsOf(s).join(' ');
export const wordsOf = (s) => plain(s).split(/[^a-z0-9]+/).filter(Boolean);
export function keyOf(s) {
  const t = plain(s).trim().replace(/,\s*the$/, '').replace(/^the\s+/, '');
  return t.replace(/[^a-z0-9]+/g, '');
}

// A query someone's client encoded twice arrives as "one%20piece": decode what is plainly percent-encoding.
export function cleanQuery(raw) {
  let q = String(raw || '');
  if (/%[0-9a-f]{2}/i.test(q)) {
    try { q = decodeURIComponent(q); } catch { /* "100%a…": not encoding after all */ }
  }
  return q.replace(/\s+/g, ' ').trim().slice(0, 100);
}

// ---- episode jumps ----
// "Bleach season 2, episode 45", "initial d s3e8", "true detective 1x03", "one piece episode 1000",
// "Breaking Bad säsong 2 avsnitt 3", "dark season 2". firm: the words say season AND episode (or SxE), so the title
// is what's before them; an episode alone ("Star Wars Episode 4") could be part of a title.
const SEP = String.raw`[\s,.:;·\-–—]*`;
const SEASON = String.raw`(?:season|säsong(?:en)?|sasong|series|sezon|staffel|saison|temporada)`;
const EPISODE = String.raw`(?:episodes?|eps?\.?|avsnitt|afsnit|folge|episodio|épisode|e|a)`;
const EP_FORMS = [
  [new RegExp(`^(.+?)${SEP}\\bs(\\d{1,2})${SEP}e(\\d{1,4})\\s*$`, 'i'), true],                               // s3e8, S03E08, s3 e8
  [new RegExp(`^(.+?)${SEP}\\bs(\\d{1,2})${SEP}(?:ep|episode|avsnitt)\\.?\\s*(\\d{1,4})\\s*$`, 'i'), true],    // s3 ep 8
  [new RegExp(`^(.+?)${SEP}\\b(\\d{1,2})x(\\d{1,4})\\s*$`, 'i'), true],                                       // 1x03
  [new RegExp(`^(.+?)${SEP}\\b${SEASON}\\s*(\\d{1,2})${SEP}\\b${EPISODE}\\s*(\\d{1,4})\\s*$`, 'i'), true],     // season 2, episode 45
];
const EP_ONLY = new RegExp(`^(.+?)${SEP}\\b(?:episodes?|ep\\.?|avsnitt|afsnit|folge)\\s*(\\d{1,4})\\s*$`, 'i');
const SEASON_ONLY = new RegExp(`^(.+?)${SEP}\\b(?:${SEASON}\\s*(\\d{1,2})|s(\\d{1,2}))\\s*$`, 'i');

export function parseEpisodeQuery(raw) {
  const q = String(raw || '').trim();
  const out = (title, season, episode, firm) => {
    const t = title.replace(/[\s,.:;·\-–—]+$/, '').trim();
    if (!t || !/[a-z0-9]/i.test(t)) return null;
    return { title: t, season, episode, firm };
  };
  for (const [re, firm] of EP_FORMS) {
    const m = re.exec(q);
    if (m) return out(m[1], Number(m[2]), Number(m[3]), firm);
  }
  let m = EP_ONLY.exec(q);
  if (m) return out(m[1], null, Number(m[2]), false);
  m = SEASON_ONLY.exec(q);
  if (m) return out(m[1], Number(m[2] || m[3]), null, false);
  return null;
}

// Where an asked-for episode is on TMDB: details = /tv/{id} (its seasons). { season, episode } as typed when that
// season exists, nth: its place in the season (some seasons number on from the last: One Piece's 21st starts at 892),
// overflow: the same number counted through the whole show ("season 2 episode 45" where season 2 has 21; "episode
// 1000" alone always counts that way). null when the show has no such season or episode.
export function resolveEpisode(asked, details) {
  const seasons = (details?.seasons || []).filter((s) => s.season_number > 0 && s.episode_count > 0)
    .sort((a, b) => a.season_number - b.season_number);
  if (!seasons.length || !asked) return null;
  const absolute = (n) => {
    let left = n;
    for (const s of seasons) {
      if (left <= s.episode_count) return { season: s.season_number, nth: left };
      left -= s.episode_count;
    }
    return null;
  };
  if (asked.season == null) return asked.episode > 0 ? absolute(asked.episode) : null;
  const season = seasons.find((s) => s.season_number === asked.season);
  if (!season) return null;
  if (asked.episode == null) return { season: asked.season, nth: 1 };
  if (!(asked.episode > 0)) return null;
  return { season: asked.season, episode: asked.episode, nth: asked.episode <= season.episode_count ? asked.episode : null,
    overflow: asked.episode > season.episode_count ? absolute(asked.episode) : null };
}

// ---- spelling ----
// Optimal string alignment distance (a swap of two letters is one edit), or max + 1 once it can't be max or less.
// prefix: the distance from a to the closest start of b ("amitvy" → "amityville": 1); prefixEnd is where it ends in b.
const ROWS = [new Uint16Array(96), new Uint16Array(96), new Uint16Array(96)];
let prefixEnd = 0;
export const prefixLength = () => prefixEnd; // where the last prefix distance() ended in b
export function distance(a, b, max, prefix = false) {
  const la = a.length;
  const lb = prefix ? Math.min(b.length, la + max) : b.length;
  if (!prefix && Math.abs(la - lb) > max) return max + 1;
  if (prefix && lb < la - max) return max + 1;
  if (la >= 95 || lb >= 95) return max + 1;
  let [p2, p1, cur] = ROWS;
  for (let j = 0; j <= lb; j++) p1[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let low = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cb = b.charCodeAt(j - 1);
      let v = p1[j - 1] + (ca === cb ? 0 : 1);
      if (p1[j] + 1 < v) v = p1[j] + 1;
      if (cur[j - 1] + 1 < v) v = cur[j - 1] + 1;
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb && p2[j - 2] + 1 < v) v = p2[j - 2] + 1;
      cur[j] = v;
      if (v < low) low = v;
    }
    if (low > max) return max + 1;
    const t = p2; p2 = p1; p1 = cur; cur = t;
  }
  if (!prefix) return p1[lb];
  let best = max + 1;
  prefixEnd = 0;
  for (let j = Math.max(0, la - max); j <= lb; j++) if (p1[j] <= max && p1[j] <= best) { best = p1[j]; prefixEnd = j; }
  return best;
}

// How many edits a key of this length may be off by: short keys must be (nearly) right.
export const allowed = (len) => (len < 4 ? 0 : len < 6 ? 1 : len < 13 ? 2 : 3);

// A rough sound-alike key: "mikey17" and "mickey17" → "mk17", "pinochio" and "pinocchio" → "pnk".
export function soundKey(key) {
  let s = String(key || '').replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/[cq]/g, 'k')
    .replace(/x/g, 'ks').replace(/z/g, 's').replace(/y/g, 'i').replace(/([^aeiou])h/g, '$1').replace(/(.)\1+/g, '$1');
  return s ? s[0] + s.slice(1).replace(/[aeiou]/g, '') : '';
}

// One bit per letter (digits share a few): a key can't be within n edits of a title missing more than n of its letters.
export function letterMask(key, upTo = key.length) {
  let m = 0;
  for (let i = 0; i < Math.min(upTo, key.length); i++) {
    const c = key.charCodeAt(i);
    m |= c >= 97 && c <= 122 ? 1 << (c - 97) : 1 << (26 + (c % 6));
  }
  return m >>> 0;
}
export function bitCount(n) {
  n -= (n >>> 1) & 0x55555555;
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

// ---- English words (src/english-words.txt) for splitting and trimming typed words ----
let dictionary = null;
export function englishWords() {
  if (!dictionary) {
    try { dictionary = new Set(fs.readFileSync(new URL('./english-words.txt', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean)); }
    catch { dictionary = new Set(); }
  }
  return dictionary;
}
const SHORT = new Set(['a', 'i', 'an', 'of', 'in', 'on', 'to', 'at', 'by', 'my', 'me', 'we', 'us', 'up', 'no', 'go', 'do', 'is', 'it', 'or', 'so', 'he']);
const isWord = (w, words) => (w.length > 1 || w === 'a' || w === 'i') && words.has(w);
// Glued words are split only into real words of three letters or more, or the short everyday ones ("my", "of").
const isPart = (w, words) => (w.length >= 3 ? words.has(w) : SHORT.has(w));

// "onepiece" → "one piece", "breakingbad" → "breaking bad": fewest words, each a real one of two letters or more.
export function splitGlued(token, words = englishWords()) {
  if (token.length < 6 || isWord(token, words) || /\d/.test(token)) return null;
  const best = new Array(token.length + 1).fill(null);
  best[0] = [];
  for (let i = 0; i < token.length; i++) {
    if (!best[i]) continue;
    for (let j = i + 1; j <= Math.min(token.length, i + 20); j++) {
      const w = token.slice(i, j);
      if (!isPart(w, words)) continue;
      const next = [...best[i], w];
      if (!best[j] || next.length < best[j].length) best[j] = next;
    }
  }
  const out = best[token.length];
  // "one piece", "game of thrones"; not "pin och i" (short scraps of words are a guess too far)
  if (!out || out.length < 2 || out.length > 3 || out.some((w) => w.length < 2) || token.length / out.length < 4) return null;
  return out.join(' ');
}

const BRITISH = [[/our(?=s?$|ful|ite|ites|ed|ing|able)/, 'or'], [/tre(?=s?$)/, 'ter'], [/^grey/, 'gray'], [/ogue$/, 'og'], [/yse$/, 'yze']];
const KEEP_OUR = new Set(['our', 'ours', 'four', 'your', 'yours', 'hour', 'hours', 'pour', 'tour', 'tours', 'sour', 'flour', 'detour', 'contour', 'dour', 'scour', 'devour', 'glamour']);

// Spelling-rule variants of a typed title, most likely first: { text, why }.
export function ruleVariants(text, words = englishWords()) {
  const tokens = wordsOf(text);
  if (!tokens.length) return [];
  const out = [];
  const add = (list, why) => {
    const t = list.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    if (t && same(t) !== same(text) && !out.some((o) => same(o.text) === same(t))) out.push({ text: t, why });
  };
  const each = (fix, why) => {
    let changed = false;
    const next = tokens.map((w) => { const f = fix(w); if (f && f !== w) { changed = true; return f; } return w; });
    if (changed) add(next, why);
  };
  const real = (w) => isWord(w, words) || /^\d+$/.test(w);
  // British spelling → TMDB's (American) titles: "colourful stage" → "colorful stage"
  each((w) => {
    if (real(w) && KEEP_OUR.has(w)) return null;
    for (const [re, to] of BRITISH) if (re.test(w)) return w.replace(re, to);
    return null;
  }, 'spelling');
  // a stuck key: "breakingbbb" → "breakingb", "sooo" → "so"
  each((w) => (/(.)\1\1/.test(w) ? w.replace(/(.)\1{2,}/g, '$1') : null), 'repeat');
  // a doubled ending: "horrorror" → "horror"
  each((w) => (real(w) ? null : w.replace(/([a-z]{2,4})\1$/, '$1')), 'repeat');
  // a stray last letter: "nightse" → "nights", "breakingg" → "breaking"
  each((w) => (!real(w) && w.length >= 4 && real(w.slice(0, -1)) ? w.slice(0, -1) : null), 'extra letter');
  // words typed together: "onepiece" → "one piece", "onepieceb" → "one piece"
  each((w) => splitGlued(w, words) || (!real(w) && w.length >= 7 && splitGlued(w.slice(0, -1), words)) || null, 'spaces');
  // letters and a number typed together: "mickey17" → "mickey 17"
  each((w) => (/^[a-z]{3,}\d+$|^\d+[a-z]{3,}$/.test(w) ? w.replace(/([a-z])(\d)|(\d)([a-z])/g, '$1$3 $2$4') : null), 'spaces');
  return out;
}

// ---- does a result fit what was typed? ----
const namesOf = (x) => [x.title, x.original_title, x.name, x.original_name].filter(Boolean);
// The typed words are all in its name (the last may be half typed: "hunger gam"), or it is that name exactly.
export function fits(text, item) {
  const typed = wordsOf(text);
  const key = keyOf(text);
  if (!typed.length) return false;
  const must = typed.filter((w) => !STOP.has(w));
  const need = must.length ? must : typed;
  for (const name of namesOf(item)) {
    if (key && keyOf(name) === key) return true;
    const have = wordsOf(name);
    if (need.every((w) => have.includes(w) || (w === typed.at(-1) && w.length >= 2 && have.some((h) => h.startsWith(w))))) return true;
  }
  return false;
}
// Results that answer the search: at least one of the first dozen fits it.
export const answers = (text, items) => (items || []).slice(0, 12).some((x) => fits(text, x));

// "The Amityville Horror" cut where a typed start of it ends ("theamityv…") → "The Amityville": the whole word.
export function namePrefix(name, keyLength) {
  const s = String(name || '');
  const lead = /^\s*the\s+/i.exec(s)?.[0].length || 0;
  let n = 0;
  for (let i = lead; i < s.length; i++) {
    n += keyOf(s[i] === '&' ? 'and' : s[i]).length;
    if (n >= keyLength) {
      let end = i + 1;
      while (end < s.length && /[\p{L}\p{N}'’]/u.test(s[end])) end++;
      return s.slice(0, end).replace(/[\s,.:;!?\-–—]+$/, '');
    }
  }
  return s;
}

// ---- the search ----
// search(text) → TMDB's items for that text, merged and ranked (server.js catalogueSearch), given to run(); fixSearch:
// the same for corrections (cached); scope: what else decides the answer (the viewer's language); index: title-index.js;
// showDetails(id), seasonDetails(id, n): TMDB's /tv/{id} and /tv/{id}/season/{n} (cached). Answers
// { items, corrected?, suggestions?, episode? }; items are TMDB's raw items, best first.
export function createForgivingSearch({ index = null, showDetails = null, seasonDetails = null, words = englishWords, log = () => {} } = {}) {
  const memo = new Map(); // what a query was corrected to lately: { at, text } (null: nothing better)

  async function correct(text, search, scope) {
    const key = `${scope}|${keyOf(text)}`;
    const hit = memo.get(key);
    if (hit && Date.now() - hit.at < 30 * 60000) {
      if (!hit.text) return null;
      const items = await search(hit.text);
      return answers(hit.text, items) ? { text: hit.text, items, why: hit.why } : null;
    }
    const tries = candidates(text).filter((c) => c.score == null || c.score <= SURE);
    let found = null;
    // Two at a time, at most four TMDB searches: the best guesses first.
    for (let i = 0; i < Math.min(tries.length, 4) && !found; i += 2) {
      const batch = tries.slice(i, i + 2);
      const got = await Promise.all(batch.map((c) => search(c.text).catch(() => [])));
      const k = batch.findIndex((c, n) => answers(c.text, got[n]));
      if (k >= 0) found = { text: batch[k].text, items: got[k], why: batch[k].why };
    }
    memo.set(key, { at: Date.now(), text: found?.text || null, why: found?.why });
    if (memo.size > 500) memo.delete(memo.keys().next().value);
    if (found) log(`"${text}" → "${found.text}" (${found.why})`);
    return found;
  }

  // How far off a known title may be to search it instead: two edits from a well-known one, one from a lesser one;
  // "milosodi" two edits from the start of an obscure "Filosofi Teras" is a guess, not a correction.
  const SURE = 1.6;
  // What to try instead of text, best first: known titles near it (also near each spelling-rule variant), then the
  // rule variants themselves.
  function candidates(text) {
    const rules = ruleVariants(text, words());
    const known = index ? index.closest(text, { limit: 3 }) : [];
    for (const r of rules) {
      for (const k of index ? index.closest(r.text, { limit: 2 }) : []) known.push({ ...k, score: k.score + 0.4, why: r.why });
    }
    known.sort((a, b) => a.score - b.score);
    const out = [];
    const add = (t, why, score) => { if (t && same(t) !== same(text) && !out.some((o) => same(o.text) === same(t))) out.push({ text: t, why, score }); };
    for (const k of known) add(k.text, k.why || 'spelling', k.score);
    for (const r of rules) add(r.text, r.why);
    return out;
  }

  // Titles whose name runs the typed letters together differently ("full metal" → "Fullmetal Alchemist"): TMDB's word
  // search can't see them, so they're added from what Lilin knows, by id.
  async function respaced(text, items, fetchItem) {
    if (!index || !fetchItem || keyOf(text).length < 6) return [];
    const have = new Set(items.map((x) => `${x.media_type}:${x.id}`));
    const spoken = (t) => wordsOf(t).join(' ').replace(/^the /, '');
    const typed = spoken(text);
    const key = keyOf(text);
    // the typed letters end where one of its words ends ("fullmetal|alchemist"; not "eternals" in "eternal|sunshine")
    const whole = (name) => keyOf(namePrefix(name, key.length)) === key;
    const picks = index.startsWith(key, { limit: 8 })
      .filter((e) => !have.has(`${e.type}:${e.id}`) && e.weight >= 8 && !spoken(e.name).startsWith(typed) && whole(e.name))
      .slice(0, 2);
    const got = await Promise.all(picks.map((e) => fetchItem(e.type, e.id).catch(() => null)));
    return got.filter(Boolean);
  }

  async function episodeFor(asked, items, text) {
    if (!asked || !showDetails) return null;
    const show = items.slice(0, 8).find((x) => x.media_type === 'tv' && fits(text, x))
      || (items[0]?.media_type === 'tv' ? items[0] : null);
    if (!show) return null;
    let details;
    try { details = await showDetails(show.id); } catch { return null; }
    const at = resolveEpisode(asked, details);
    const missing = { show, missing: { season: asked.season, episode: asked.episode } };
    if (!at) return missing;
    const episodesOf = async (n) => { try { return (await seasonDetails?.(show.id, n))?.episodes || null; } catch { return null; } };
    let season = at.season;
    let list = await episodesOf(season);
    let ep = list && at.episode != null ? list.find((e) => e.episode_number === at.episode) : null;
    if (!ep && list && at.nth) ep = list[at.nth - 1] || null;
    if (!ep && at.overflow) {
      season = at.overflow.season;
      list = await episodesOf(season);
      ep = list?.[at.overflow.nth - 1] || null;
      if (!ep && !list) return { ...missing, missing: null, ...fallback(details, season, at.overflow.nth) };
    }
    if (!ep && !list) return at.nth ? { show, ...fallback(details, season, at.episode ?? at.nth) } : missing;
    if (!ep) return missing;
    const s = details.seasons.find((x) => x.season_number === season);
    return { show, season, episode: ep.episode_number, name: ep.name || null, still: ep.still_path || null,
      airDate: ep.air_date || null, seasonName: s?.name || null, asked: { season: asked.season, episode: asked.episode } };
  }
  // TMDB's season list didn't answer: the number as asked.
  const fallback = (details, season, episode) => ({ season, episode, name: null, still: null, airDate: null,
    seasonName: details.seasons.find((x) => x.season_number === season)?.name || null });

  // q: what was typed (cleanQuery'd). exact: as typed, no corrections (the "Search for … instead" link).
  // fetchItem(type, id): one TMDB title as a search item (for respaced titles).
  async function run(q, { search, fixSearch = search, scope = '', exact = false, fetchItem = null, others = [] } = {}) {
    const asked = parseEpisodeQuery(q);
    const text = asked ? asked.title : q;
    let items = await search(text);
    // "Star Wars Episode 4": the whole thing may be the title; its own results come first.
    if (asked && !asked.firm) items = mergeById(await search(q).catch(() => []), items);
    const out = { items, text };
    const key = keyOf(text);
    const answered = answers(text, items) || others.some((o) => fits(text, o));
    if (!exact && key.length >= 4) {
      if (answered) {
        const extra = await respaced(text, items, fetchItem).catch(() => []);
        if (extra.length) out.items = [...items, ...extra];
      } else {
        const fixed = await correct(text, fixSearch, scope).catch(() => null);
        if (fixed) {
          out.items = mergeById(fixed.items, items);
          out.corrected = { query: asked ? q.replace(asked.title, fixed.text) : fixed.text, text: fixed.text, from: q, why: fixed.why };
        }
      }
    }
    if (index && !out.items.length && key.length >= 3) out.suggestions = index.closest(text, { limit: 6, loose: true }).map((e) => ({ title: e.name, type: e.type, id: e.id, year: e.year || null }));
    if (asked) out.episode = await episodeFor(asked, out.items, out.corrected?.text || text);
    if (index && !out.corrected && answered) index.learn(items.slice(0, 5));
    else if (index && out.corrected) index.learn(out.items.slice(0, 3));
    return out;
  }
  return { run, candidates };
}

function mergeById(first, second) {
  const seen = new Set();
  return [...(first || []), ...(second || [])].filter((x) => { const k = `${x.media_type}:${x.id}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
