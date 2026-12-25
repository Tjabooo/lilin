// Discover's "For you" and "Because you watched …" rows for the TV apps. The website works them out in the browser
// (public/app.js forYouGroups, forYouItems, becauseRows) from a page of recommendations per title; a 2020 TV
// shouldn't fetch and rank six of those, so it asks here and gets the rows ready to draw.
// Same rules as there: the titles you've watched most lately are the seeds, each title is scored by the seeds that
// recommend it (higher up their list counts more), your taste (You → Your taste) pushes matches up and drops genres
// you skip, and nothing you already have or watch is suggested.
// deps: seeds(userId, type), similar(type, id) → { title, similar }, genres(), popular(genre, type) → [title].
import { tasteOf, hasTaste, tasteSeeds, tasteSets, rankWithTaste, rotate, chipId } from '../public/taste.js';

export const FOR_YOU_MAX = 20;
const FOR_YOU_MIN = 4;     // fewer than this is no row
const BECAUSE_MIN = 5;
const BECAUSE_ROWS = 2;
const ANIMATION = 16;
const onTab = (t, tab) => tab === 'all' || (tab === 'anime' ? t.lang === 'ja' && (t.genres || []).includes(ANIMATION) : t.type === tab);
const keyOf = (t) => `${t.type}:${t.id}`;

// groups: [{ seed: { title, genre?, fave? }, weight, items: [title] }], best seed first → { forYou, because: [{ title, items }] }.
export function rankForYou(groups, mine = null) {
  const tally = new Map();
  for (const { items, weight = 1 } of groups) {
    items.forEach((t, i) => {
      const hit = tally.get(keyOf(t)) || { t, n: 0 };
      hit.n += weight * (1 - 0.5 * (i / Math.max(items.length, 1)));
      tally.set(keyOf(t), hit);
    });
  }
  const hits = mine ? rankWithTaste([...tally.values()], mine.taste, mine.sets) : [...tally.values()];
  let forYou = hits.sort((a, b) => b.n - a.n || (b.t.rating || 0) - (a.t.rating || 0)).map((x) => x.t).slice(0, FOR_YOU_MAX);
  if (forYou.length < FOR_YOU_MIN) forYou = [];
  const seen = new Set(forYou.map(keyOf));
  const because = [];
  for (const g of groups) {
    if (because.length >= BECAUSE_ROWS) break;
    if (g.seed.genre || g.seed.fave) continue; // only what you really watched
    const items = g.items.filter((t) => !seen.has(keyOf(t)));
    if (items.length < BECAUSE_MIN) continue;
    items.forEach((t) => seen.add(keyOf(t)));
    because.push({ title: g.seed.title, items });
  }
  return { forYou, because };
}

export function createTvForYou({ seeds, similar, genres, popular }) {
  // type: 'all' | 'movie' | 'tv' | 'anime' (the Discover tab). owned: Set of "movie:1" / "tv:2" this person has.
  return async function forYou(user, { type = 'all', owned = new Set() } = {}) {
    const taste = tasteOf(user);
    const mine = hasTaste(taste) ? { taste, all: await genres().catch(() => []) } : null;
    if (mine) mine.sets = tasteSets(taste, mine.all);
    const watched = await seeds(user.id, type);
    const known = new Set(watched.map(keyOf));
    const from = [...watched, ...(type === 'anime' ? [] : tasteSeeds(taste)).filter((x) => !known.has(keyOf(x))).map((x) => ({ ...x, weight: 0.6 }))];
    const loved = mine ? rotate(mine.all.filter((g) => taste.love.includes(chipId(g))), 2) : [];
    const [pages, pools] = await Promise.all([
      Promise.all(from.map((x) => similar(x.type, x.id).catch(() => null))),
      Promise.all(loved.map((g) => popular(g, type).catch(() => []))),
    ]);
    const own = new Set(from.map(keyOf)); // what you watch already isn't a suggestion
    const keep = (list) => (list || []).filter((t) => t && !owned.has(keyOf(t)) && !own.has(keyOf(t)) && onTab(t, type));
    return rankForYou([
      ...from.map((seed, i) => ({ seed: { ...seed, title: pages[i]?.title || seed.title }, weight: seed.weight ?? 1, items: keep(pages[i]?.similar) })),
      ...loved.map((g, i) => ({ seed: { title: g.name, genre: true }, weight: 0.3, items: keep(pools[i]) })),
    ], mine);
  };
}
