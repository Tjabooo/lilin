// ratings: "Episode ratings" on a show's page, one fold just above More details: seasons as rows, episodes as columns,
// each cell coloured by TMDB's score, or IMDb's where TMDB has too few votes (anime; src/episode-ratings.js,
// GET /api/tv/:id/ratings). A standout score can give
// something away, so it stays closed and nothing is fetched until someone opens it; like More details, people who
// open it on three shows get it open from then on (on this device), and closing one that opened by itself puts it
// back to closed. Cells mark the episodes you've watched and the ones on the server; pressing one shows that
// episode in the episode list. The colours: episode-ratings.css.
import { T, locale } from './i18n.js';

const OPEN_AFTER = 3;        // opens before it starts open by itself
const KEEP_MS = 60 * 60 * 1000;
const MIN_EPISODES = 3;      // fewer than this and a grid says nothing
const MAX_EPISODES = 2000;   // the server's cap (daily soaps): no fold at all past it

// Score steps, low to high: two arms (p = below, g = above) around a neutral middle, 7.5 to 7.9, where most good
// episodes on TMDB sit. Scores are TMDB's average rounded to one decimal, so the step matches the number shown.
export const STEPS = [['p3', -Infinity], ['p2', 6], ['p1', 7], ['n', 7.5], ['g1', 8], ['g2', 8.5], ['g3', 9]];
export function stepOf(rating) {
  if (rating == null || !Number.isFinite(rating)) return null;
  let step = STEPS[0][0];
  for (const [k, min] of STEPS) if (rating >= min) step = k;
  return step;
}
export const fmtScore = (r) => Number(r).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
// The key under the grid: each step's lowest score ("<6" for the first, "9+" for the last).
export const stepLabel = (i) => (i === 0 ? `<${fmtScore(STEPS[1][1]).replace(/[.,]0$/, '')}` : `${fmtScore(STEPS[i][1]).replace(/[.,]0$/, '')}${i === STEPS.length - 1 ? '+' : ''}`);
// A season's average over its rated episodes, or null when none has enough votes.
export function seasonAverage(episodes) {
  const rated = (episodes || []).filter((e) => e.rating != null);
  return rated.length ? Math.round(rated.reduce((a, e) => a + e.rating, 0) / rated.length * 10) / 10 : null;
}
// A score and where it's from: TMDB, or IMDb where TMDB had too few votes (src: 'imdb').
export const scoreLabel = (e) => (e.src === 'imdb' ? T('{0} on IMDb, {1} votes', fmtScore(e.rating), e.votes) : T('{0} on TMDB, {1} votes', fmtScore(e.rating), e.votes));
// The note under the grid: which sites the scores came from.
export function sourceNote(sources, minVotes) {
  const both = sources?.includes('imdb') && sources.includes('tmdb');
  return sources?.includes('imdb') && !both ? T('Scores from IMDb. Blank: fewer than {0} votes so far.', minVotes)
    : both ? T('Scores from TMDB and IMDb. Blank: fewer than {0} votes so far.', minVotes)
      : T('Scores from TMDB. Blank: fewer than {0} votes so far.', minVotes);
}
// What a cell says to screen readers and in its tooltip.
export function cellLabel(season, e, { seen = false, here = false } = {}) {
  const what = [T('Season {0}, episode {1}', season, e.n), e.name].filter(Boolean).join(': ');
  const score = e.rating != null ? scoreLabel(e)
    : e.upcoming ? T('Not out yet') : T('Too few votes yet');
  return [what, score, seen && T('Watched'), here && T('Plays instantly')].filter(Boolean).join(' · ');
}
// Whether a show gets the fold: enough episodes for a grid (the episode list's season list says how many).
export const worthAGrid = (seasons) => {
  const total = (seasons || []).filter((s) => s.number > 0).reduce((a, s) => a + (s.episodes || 0), 0);
  return total >= MIN_EPISODES && total <= MAX_EPISODES;
};

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// deps: h, cachedFor(url, ms), me() (for the open-by-itself count), searchOn() (TMDB is set up), seasons(id) (the
// show's TMDB seasons with episode counts, as the episode list has them).
export function createEpisodeRatings({ h, cachedFor, me, searchOn, seasons }) {
  const last = new Map();       // show id -> the last answer, so a redrawn page draws it at once
  const openNow = new Set();    // shows open on this visit, so redraws keep them open
  const closedNow = new Set();  // shows closed on this visit, so they don't spring open again
  const scrolled = new Map();   // show id -> how far the grid was scrolled sideways
  const worth = new Map();      // show id -> whether it gets the fold (from its season list)
  const opensKey = () => `lilin:ratings-opens:${me()?.id ?? ''}`;

  // After a press: the episode list switches season (hooks.open), then the episode's row is brought into view and
  // lit for a moment. A season TMDB hasn't answered for yet shows placeholders first, so wait for the row.
  function reveal(list, k) {
    if (!list) return;
    const find = () => list.querySelector(`li.ep[data-episode="${k}"]`);
    const go = (row) => {
      row.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'instant' : 'smooth' });
      row.classList.remove('er-flash');
      void row.offsetWidth; // restart the light when the same row is pressed twice
      row.classList.add('er-flash');
      setTimeout(() => row.classList.remove('er-flash'), 2200);
      row.querySelector('button.ep-art')?.focus({ preventScroll: true });
    };
    const now = find();
    if (now) { go(now); return; }
    const watch = new MutationObserver(() => { const row = find(); if (row) { watch.disconnect(); clearTimeout(timer); go(row); } });
    watch.observe(list, { childList: true, subtree: true });
    const timer = setTimeout(() => watch.disconnect(), 6000);
  }

  // Arrow keys move between cells (one Tab stop for the whole grid): left/right along a season, up/down to the
  // same episode of the next one, Home/End to a season's ends.
  function keys(e, rows) {
    const cell = e.target.closest?.('.er-cell');
    if (!cell) return;
    let r = Number(cell.dataset.row), c = Number(cell.dataset.col);
    const at = (rr, cc) => rows[rr]?.[Math.max(0, Math.min(cc, rows[rr].length - 1))];
    let to = null;
    if (e.key === 'ArrowRight') to = rows[r][c + 1];
    else if (e.key === 'ArrowLeft') to = rows[r][c - 1];
    else if (e.key === 'ArrowDown') to = at(++r, c);
    else if (e.key === 'ArrowUp') to = at(--r, c);
    else if (e.key === 'Home') to = rows[r][0];
    else if (e.key === 'End') to = rows[r][rows[r].length - 1];
    else return;
    e.preventDefault();
    if (!to) return;
    cell.tabIndex = -1;
    to.tabIndex = 0;
    to.focus();
  }

  function grid(id, data, hooks) {
    const here = hooks.here?.() || new Set();
    const numbered = data.seasons.every((s) => s.episodes[0]?.n === 1);
    const width = Math.max(...data.seasons.map((s) => s.episodes.length));
    const rows = [];
    let anySeen = false, anyHere = false;
    const lines = data.seasons.map((s, ri) => {
      const avg = seasonAverage(s.episodes);
      const cells = s.episodes.map((e, ci) => {
        const seen = Boolean(hooks.seen?.(s.number, e.n)), on = here.has(`${s.number}:${e.n}`);
        anySeen ||= seen; anyHere ||= on;
        const step = stepOf(e.rating);
        // spoilers: a later episode's name stays out of its cell when names are hidden (hooks.hidden); the colour stays
        const label = cellLabel(s.number, hooks.hidden?.(s.number, e.n) ? { ...e, name: null } : e, { seen, here: on });
        return h('button', {
          type: 'button', tabindex: '-1', 'data-row': ri, 'data-col': ci, 'data-step': step || null, title: label, 'aria-label': label,
          class: `er-cell${step ? '' : e.upcoming ? ' is-upcoming' : ' is-none'}${seen ? ' is-seen' : ''}${on ? ' is-here' : ''}`,
          onclick: () => reveal(hooks.open?.(s.number, e.n), e.n),
        }, e.rating != null ? fmtScore(e.rating) : '');
      });
      rows.push(cells);
      const range = !numbered && s.episodes.length ? T('Episodes {0}–{1}', s.episodes[0].n, s.episodes[s.episodes.length - 1].n) : null;
      return h('div', { class: 'er-row' },
        h('span', { class: 'er-label', title: [s.name, range, avg != null && T('Season average {0}', fmtScore(avg))].filter(Boolean).join(' · ') },
          h('strong', {}, T('S{0}', s.number)), avg != null && h('small', {}, fmtScore(avg))),
        cells);
    });
    if (rows[0]?.[0]) rows[0][0].tabIndex = 0;
    const head = numbered && h('div', { class: 'er-row er-head', 'aria-hidden': 'true' }, h('span', { class: 'er-label' }),
      Array.from({ length: width }, (_, i) => h('span', { class: 'er-num' }, String(i + 1))));
    const table = h('div', { class: 'er-table', role: 'group', 'aria-label': T('Episode ratings'), onkeydown: (e) => keys(e, rows) }, head, lines);
    const scroller = h('div', { class: 'er-scroll', onscroll: () => scrolled.set(id, scroller.scrollLeft) }, table);
    if (scrolled.get(id)) requestAnimationFrame(() => { scroller.scrollLeft = scrolled.get(id) || 0; });
    const key = h('div', { class: 'er-key' },
      h('ul', { class: 'er-scale', 'aria-label': T('Colour key') }, STEPS.map(([k], i) => h('li', {}, h('span', { class: 'er-swatch', 'data-step': k, 'aria-hidden': 'true' }), stepLabel(i)))),
      (anySeen || anyHere) && h('ul', { class: 'er-marks' },
        anySeen && h('li', {}, h('span', { class: 'er-sample is-seen', 'aria-hidden': 'true' }), T('Watched')),
        anyHere && h('li', {}, h('span', { class: 'er-sample is-here', 'aria-hidden': 'true' }), T('Plays instantly'))));
    return [scroller, key,
      h('p', { class: 'er-note' }, sourceNote(data.sources, data.minVotes),
        data.partial ? ` ${T('Some seasons are missing for now.')}` : '')];
  }

  function body(id, data, hooks) {
    if (!data?.seasons?.length) return [h('p', { class: 'muted' }, T('No episode ratings for this show yet.'))];
    if (!data.seasons.some((s) => s.episodes.some((e) => e.rating != null))) return [h('p', { class: 'muted' }, T('Too few people have rated this show’s episodes on TMDB or IMDb for a grid yet.'))];
    return grid(id, data, hooks);
  }

  // The fold for a show with a TMDB id. hooks: seen(season, episode) -> watched, here() -> Set of 'season:episode'
  // on the server, open(season, episode) -> the episode list section after it switched to that season,
  // hidden(season, episode) -> its name is a spoiler for now (spoilers.js).
  function section(id, hooks = {}) {
    if (id == null || !searchOn()) return null;
    const key = String(id);
    const auto = !closedNow.has(key) && Number(store.get(opensKey())) >= OPEN_AFTER;
    const inner = h('div', { class: 'er-body', 'aria-live': 'polite' });
    let byUser = false, filled = false, loading = false;
    const fold = h('details', { class: 'more-details ep-ratings' },
      h('summary', { onclick: () => { byUser = true; } },
        h('span', { class: 'md-summary-text' }, h('span', { class: 'md-summary-title' }, T('Episode ratings')),
          h('span', { class: 'md-summary-sub' }, T('Every episode’s score, season by season'))),
        h('span', { class: 'md-chev', 'aria-hidden': 'true' })),
      inner);
    const wrap = h('section', { class: 'page-section more-details-section ep-ratings-section' }, fold);
    const draw = (data) => { inner.replaceChildren(...body(key, data, hooks)); filled = true; };
    const fill = () => {
      if (last.has(key)) draw(last.get(key));
      else inner.replaceChildren(h('div', { class: 'md-loading', 'aria-hidden': 'true' }, h('div', { class: 'bar' }), h('div', { class: 'bar' }), h('div', { class: 'bar' })));
      loading = true;
      cachedFor(`/api/tv/${encodeURIComponent(key)}/ratings`, KEEP_MS).finally(() => { loading = false; }).then((d) => {
        last.set(key, d.ratings);
        if (fold.isConnected || !filled) draw(d.ratings);
      }).catch(() => { if (!filled) inner.replaceChildren(h('p', { class: 'muted' }, T('Couldn’t load the ratings. Try again in a moment.'))); });
    };
    fold.addEventListener('toggle', () => {
      if (fold.open) {
        openNow.add(key); closedNow.delete(key);
        if (byUser) store.set(opensKey(), String(Math.min(99, (Number(store.get(opensKey())) || 0) + 1)));
        if (!filled && !loading) fill();
      } else {
        openNow.delete(key); closedNow.add(key);
        if (byUser && auto) store.set(opensKey(), '0'); // it opened by itself and they closed it: back to closed
      }
      byUser = false;
    });
    if (openNow.has(key) || auto) { fold.open = true; fill(); }
    // Only shows with enough episodes for a grid (known from the season list the episode list already asked for).
    if (worth.has(key)) wrap.hidden = !worth.get(key);
    else {
      wrap.hidden = true;
      Promise.resolve(seasons?.(id)).then((list) => { worth.set(key, worthAGrid(list)); wrap.hidden = !worth.get(key); }, () => {});
    }
    return wrap;
  }

  // One episode's score as a small coloured pill for its row in the episode list (after the air date). The first
  // call for a show asks for its ratings once (the same cached answer the grid uses) and redraws the list when it
  // lands; until then, and for episodes with too few votes, nothing is shown.
  const asking = new Map(); // show id -> redraws waiting on the answer
  function score(id, season, k, redraw) {
    if (id == null || k == null || season == null || !searchOn()) return null;
    const key = String(id);
    if (!last.has(key)) {
      if (!asking.has(key)) {
        asking.set(key, new Set());
        cachedFor(`/api/tv/${encodeURIComponent(key)}/ratings`, KEEP_MS)
          .then((d) => { last.set(key, d.ratings); for (const fn of asking.get(key) || []) fn(); }, () => {})
          .finally(() => asking.delete(key));
      }
      if (redraw) asking.get(key)?.add(redraw);
      return null;
    }
    const e = last.get(key)?.seasons?.find((x) => x.number === season)?.episodes?.find((x) => x.n === k);
    if (e?.rating == null) return null;
    const label = scoreLabel(e);
    return h('span', { class: 'ep-score', 'data-step': stepOf(e.rating), title: label },
      h('span', { 'aria-hidden': 'true' }, `\u2605 ${fmtScore(e.rating)}`), h('span', { class: 'sr-only' }, label));
  }

  return { section, score };
}
