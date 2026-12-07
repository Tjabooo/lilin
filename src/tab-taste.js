// Discover's Anime and Asian drama tabs, built from your own history: which tab a TMDB title belongs to, your For you
// seeds of that tab, and which of the tab's categories (Isekai, Sageuk, …) fit what you watch. Pure, for the tests;
// server.js fetches the TMDB details and keywords.

const DRAMA_LANGS = new Set(['ko', 'zh', 'cn', 'ja']);
const DRAMA_NOT = new Set([16, 99, 10762, 10763, 10764, 10767]); // Animation, Documentary, Kids, News, Reality, Talk

const genreIds = (d) => (Array.isArray(d?.genres) ? d.genres.map((g) => (g && typeof g === 'object' ? g.id : g)) : d?.genre_ids || []);

// 'anime', 'drama' or null for TMDB details (or a raw list item). Anime = animation from Japan, as anime.js has it;
// drama = Korean, Chinese or Japanese live action that isn't a documentary, kids, news, reality or talk show.
export function tabOf(d) {
  if (!d) return null;
  const genres = genreIds(d);
  if (genres.includes(16)) {
    const countries = [...(d.origin_country || []), ...(d.production_countries || []).map((c) => c?.iso_3166_1)];
    return d.original_language === 'ja' || countries.includes('JP') ? 'anime' : null;
  }
  return DRAMA_LANGS.has(d.original_language) && !genres.some((g) => DRAMA_NOT.has(g)) ? 'drama' : null;
}

// One tab's For you seeds: `seeds` (profiles.forYouSeeds, best first) whose `details[i]` belong to the tab, weights
// scaled so the best one left counts fully again.
export function tabSeeds(seeds, details, tab, limit = 6) {
  const kept = seeds.filter((_, i) => tabOf(details[i]) === tab).slice(0, limit);
  const top = kept[0]?.weight || 1;
  return kept.map((s) => ({ ...s, weight: Math.round((s.weight / top) * 100) / 100 }));
}

// A category's TMDB keyword and genre ids from its discover params ('207826|195668'). On Anime every title is
// animation, so the genre there says nothing.
export function categoryOf(key, title, params = {}, tab = 'anime') {
  const ids = (v) => String(v || '').split(/[|,]/).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0);
  return { key, title, keywords: ids(params.with_keywords), genres: tab === 'anime' ? [] : ids(params.with_genres) };
}

// The tab's categories ranked by your seeds: a category scores the weight of every seed that shares one of its
// keywords (or genres). seeds: [{ title, weight, keywords: [id], genres: [id] }]. Ties keep the tab's own order;
// `because` is the seed that counted most.
export function rankMoods(categories, seeds) {
  return categories.map((c, i) => {
    let score = 0, because = null, best = 0;
    for (const s of seeds) {
      const hit = c.keywords.some((k) => s.keywords?.includes(k)) || c.genres.some((g) => s.genres?.includes(g));
      if (!hit) continue;
      score += s.weight || 0;
      if ((s.weight || 0) > best) { best = s.weight; because = s.title; }
    }
    return { key: c.key, title: c.title, score: Math.round(score * 100) / 100, because, i };
  }).sort((a, b) => b.score - a.score || a.i - b.i).map(({ i, ...m }) => m);
}
