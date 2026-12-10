// Discover → Anime, laid out after AniList's home: a handful of clear sections instead of 25 rows.
// Airing this week, Popular this season, All-time popular, a ranked Top rated list and Anime films; every
// category (Shōnen, Seinen, Isekai …) sits in one Genres block, and the two you watch most keep a row of their own.
import { T } from './i18n.js';
import { glyph, tabLook } from './vibes.js';

// The sections, in the order they show; titles in the app's words, not TMDB's list names.
export const ANIME_ROWS = [
  ['anime-airing', 'Airing this week'],
  ['anime-season', 'Popular this season'],
  ['anime-upcoming', 'Upcoming next season'],
  ['anime-popular-tv', 'All-time popular'],
  ['anime-top-tv', 'Top rated anime'],
  ['anime-popular-movie', 'Anime films'],
];
export const ANIME_TOP = 'anime-top-tv';
export const ANIME_UPCOMING = 'anime-upcoming';
const NOT_GENRES = new Set([...ANIME_ROWS.map(([k]) => k), 'anime-top-movie']);
const TOP_SHOWN = 10;

// Splits the server's anime rows (/api/discover/home?type=anime) into the page's parts. moods: the tab's categories
// ranked by what you watch (server.js tabMoods), may be missing. Pure, for the tests.
//   main: the fixed sections; genres: every category, the ones that fit you first ({ key, title, mine });
//   liked: up to two category rows of your own, for the page under Popular on Lilin.
export function animeSections(rows, moods = null) {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const main = ANIME_ROWS.filter(([k]) => byKey.get(k)?.items?.length).map(([k, title]) => ({ ...byKey.get(k), title: T(title) }));
  const score = new Map((moods || []).map((m) => [m.key, m.score || 0]));
  const cats = rows.filter((r) => /^anime-/.test(r.key) && !NOT_GENRES.has(r.key));
  const order = cats.map((r, i) => ({ r, i, s: score.get(r.key) || 0 }))
    .sort((a, b) => (b.s > 0) - (a.s > 0) || (b.s > 0 && a.s > 0 ? b.s - a.s : 0) || a.i - b.i);
  const genres = order.map(({ r, s }) => ({ key: r.key, title: r.title, mine: s > 0 }));
  const liked = order.filter((x) => x.s > 0 && x.r.items?.length >= 5).slice(0, 2).map((x) => x.r);
  return { main, genres, liked };
}

export function createAnimeHome(ui) {
  const { h } = ui;

  // Genres: every category as a compact chip (its glyph and colour from the Moods tiles); For you ones lead.
  function genreBlock(genres) {
    if (!genres.length) return null;
    const chips = genres.map((g) => {
      const look = tabLook(g.key);
      return h('li', {}, h('button', { type: 'button', class: `ani-genre${g.mine ? ' is-mine' : ''}`, style: `--v1:${look.colors[0]};--v2:${look.colors[1]}`,
        title: g.mine ? T('Fits what you watch') : null, onclick: () => ui.openList({ key: g.key, title: g.title }) },
      h('span', { class: 'ani-genre-dot', 'aria-hidden': 'true' }, glyph(look.glyph, 'ani-genre-glyph')), h('span', {}, g.title)));
    });
    return h('section', { class: 'shelf ani-genres-shelf', 'aria-label': T('Genres') },
      h('div', { class: 'shelf-head' }, h('h3', {}, T('Genres'))),
      h('ul', { class: 'ani-genres' }, chips));
  }

  // Top rated as a ranked list (AniList's Top 100): number, cover, title, genres, rating. Ten here, the rest on See all.
  function topList(r) {
    const items = r.items.slice(0, TOP_SHOWN).map((t, i) => {
      const button = h('button', { type: 'button', class: 'ani-rank-item', onclick: (e) => ui.open(t, e) },
        h('span', { class: 'ani-rank-no' }, `#${i + 1}`),
        t.poster ? h('img', { class: 'ani-rank-cover', src: t.poster, alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { class: 'ani-rank-cover' }),
        h('span', { class: 'ani-rank-main' },
          h('span', { class: 'ani-rank-name' }, t.title),
          h('span', { class: 'ani-rank-tags' }, ui.genreNames(t).map((g) => h('span', { class: 'ani-tag' }, g)))),
        h('span', { class: 'ani-rank-side' },
          t.rating ? h('span', { class: 'ani-rank-score', 'aria-label': T('Rated {0} out of 10', ui.fmtRating(t.rating)) }, `★ ${ui.fmtRating(t.rating)}`) : null,
          h('span', { class: 'ani-rank-year' }, [t.type === 'movie' ? T('Film') : T('Series'), t.year].filter(Boolean).join(' · '))));
      return h('li', {}, button);
    });
    return h('section', { class: 'shelf ani-top-shelf', 'aria-label': r.title },
      h('div', { class: 'shelf-head' }, h('h3', {}, r.title), h('div', { class: 'carousel-controls' }, ui.seeAll(r))),
      h('ol', { class: 'ani-rank' }, items));
  }

  return { genreBlock, topList };
}
