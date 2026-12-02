// Your taste (You → Your taste): genres you love or would rather skip, and up to 12 favourite films and shows.
// Optional, and it only steers Discover's For you row: favourites become seeds next to what you watched, loved
// genres add titles and push matches up, skipped genres drop out. Kept in your settings (settings.taste:
// { love: [genre id], nope: [genre id], titles: [{ type, id, title, poster, year }] }), so every device has it.
// A genre id is the chip's own (TMDB's film genre, or its TV one when there is no film genre); genreIds() adds
// the TV twin so shows match too.
import { T } from './i18n.js';

export const MAX_FAVES = 12;
export const EMPTY_TASTE = Object.freeze({ love: [], nope: [], titles: [] });
export const tasteOf = (me) => {
  const t = me?.settings?.taste;
  return { love: [...(t?.love || [])], nope: [...(t?.nope || [])], titles: [...(t?.titles || [])] };
};
export const hasTaste = (t) => Boolean(t && (t.love?.length || t.nope?.length || t.titles?.length));
export const chipId = (g) => g.movie || g.tv;
// The chip's ids as titles carry them: its film genre and its TV twin.
export const genreIds = (g) => [g.movie, g.tv].filter(Boolean);

// '' → love → nope → '' (one tap each).
export function genreState(taste, g) {
  const id = chipId(g);
  return taste.love.includes(id) ? 'love' : taste.nope.includes(id) ? 'nope' : '';
}
export function cycleGenre(taste, g) {
  const id = chipId(g), now = genreState(taste, g);
  const love = taste.love.filter((x) => x !== id), nope = taste.nope.filter((x) => x !== id);
  if (now === '') love.push(id);
  else if (now === 'love') nope.push(id);
  return { ...taste, love, nope };
}
export const isFave = (taste, t) => taste.titles.some((x) => x.type === t.type && x.id === t.id);
export function toggleFave(taste, t) {
  if (isFave(taste, t)) return { ...taste, titles: taste.titles.filter((x) => !(x.type === t.type && x.id === t.id)) };
  if (taste.titles.length >= MAX_FAVES) return taste;
  return { ...taste, titles: [...taste.titles, { type: t.type, id: t.id, title: t.title, poster: t.poster || null, year: t.year || null }] };
}

// How well Lilin knows you, 0-4, for the meter: favourites count most, then loved genres, skips a little.
export const LEVELS = ['Blank slate', 'A hint of you', 'Getting warmer', 'Dialled in', 'Connoisseur'];
export function tasteLevel(taste) {
  const score = taste.titles.length * 2 + taste.love.length * 1.5 + taste.nope.length * 0.5;
  return score <= 0 ? 0 : score < 5 ? 1 : score < 11 ? 2 : score < 18 ? 3 : 4;
}

// A day number, so the picks below change once a day and not on every redraw.
export const dayNumber = (date = new Date()) => Math.floor((date.getTime() - date.getTimezoneOffset() * 60000) / 86400000);
// `n` items from `list`, starting at a place that moves one step a day.
export function rotate(list, n, day = dayNumber()) {
  if (list.length <= n) return [...list];
  const start = ((day % list.length) + list.length) % list.length;
  return Array.from({ length: n }, (_, i) => list[(start + i) % list.length]);
}
// Favourites as For you seeds ({ type, id, title, fave: true }), a few a day.
export const tasteSeeds = (taste, n = 3, day) => rotate(taste.titles, n, day).map((x) => ({ type: x.type, id: x.id, title: x.title, fave: true }));

// The genre sets For you scores with, from the chips' ids: { love: Set, nope: Set }.
export function tasteSets(taste, genres) {
  const byId = new Map((genres || []).map((g) => [chipId(g), g]));
  const expand = (ids) => new Set(ids.flatMap((id) => (byId.has(id) ? genreIds(byId.get(id)) : [id])));
  return { love: expand(taste.love), nope: expand(taste.nope) };
}
// For you's order with your taste: anything in a skipped genre goes, favourites themselves go (you know them),
// each loved genre a title has counts like half a "because you watched".
export function rankWithTaste(hits, taste, sets) {
  const faves = new Set(taste.titles.map((x) => `${x.type}:${x.id}`));
  return hits
    .filter(({ t }) => !faves.has(`${t.type}:${t.id}`) && !(t.genres || []).some((g) => sets.nope.has(g)))
    .map((x) => ({ ...x, n: x.n + 0.5 * (x.t.genres || []).filter((g) => sets.love.has(g)).length }));
}

// Each chip's two colours, by its id (unknown ones get the theme's).
const LOOK = {
  28: ['#ff5a36', '#7a1405'], 12: ['#f2a33a', '#6b3b06'], 16: ['#ff7ac8', '#5b2fa8'], 35: ['#ffd23f', '#c2501b'],
  80: ['#8a96a8', '#1b2230'], 99: ['#7fb2a0', '#1f3e3a'], 18: ['#c98b6b', '#4a2030'], 10751: ['#8fd36b', '#2a6a7a'],
  14: ['#b48cff', '#2d1a66'], 36: ['#d6b47a', '#5a3a1a'], 27: ['#c4122f', '#1a0306'], 10402: ['#ff6ad5', '#3a1e7a'],
  9648: ['#6f8fa3', '#1d3243'], 10749: ['#ff8aa8', '#7a1d3e'], 878: ['#4de2ff', '#123a7a'], 53: ['#9aa66b', '#26300f'],
  10752: ['#a39272', '#2f2a1d'], 37: ['#e0a060', '#5a2a10'], 10762: ['#ffe066', '#ff7a3d'], 10764: ['#ff9f43', '#a3245e'],
  10759: ['#ff5a36', '#6b3b06'], 10765: ['#4de2ff', '#2d1a66'], 10768: ['#a39272', '#2f2a1d'],
};

// ui: { h, icon, toast, cachedApi, api, saveTaste(taste | null), getTaste() }
export function createTaste(ui) {
  const { h, icon } = ui;
  let saveTimer = null, pending = false;
  let taste = null;
  const save = () => {
    clearTimeout(saveTimer); pending = true;
    saveTimer = setTimeout(async () => { try { await ui.saveTaste(hasTaste(taste) ? taste : null); } finally { pending = false; } }, 500);
  };

  // The You row's quiet line.
  function summary() {
    const t = pending && taste ? taste : ui.getTaste();
    if (!hasTaste(t)) return T('Optional · tune For you');
    const parts = [];
    if (t.love.length) parts.push(t.love.length === 1 ? T('1 genre') : T('{0} genres', t.love.length));
    if (t.titles.length) parts.push(t.titles.length === 1 ? T('1 favourite') : T('{0} favourites', t.titles.length));
    if (!parts.length) parts.push(t.nope.length === 1 ? T('1 genre skipped') : T('{0} genres skipped', t.nope.length));
    return parts.join(' · ');
  }

  function page() {
    if (!pending || !taste) taste = ui.getTaste(); // a redraw mid-save keeps the picks not saved yet
    // ---- the meter: five bulbs that light up as you pick ----
    const bulbs = Array.from({ length: 4 }, () => h('i'));
    const word = h('b', { class: 'taste-level-word' });
    const meter = h('div', { class: 'taste-meter', role: 'status', 'aria-live': 'polite' },
      h('div', { class: 'taste-bulbs', 'aria-hidden': 'true' }, bulbs), word);
    const drawMeter = () => {
      const lv = tasteLevel(taste);
      bulbs.forEach((b, i) => b.classList.toggle('on', i < lv));
      if (word.textContent !== T(LEVELS[lv])) {
        word.textContent = T(LEVELS[lv]);
        word.classList.remove('bump'); void word.offsetWidth; word.classList.add('bump');
      }
      meter.dataset.level = lv;
      reset.hidden = !hasTaste(taste);
    };
    const reset = h('button', { type: 'button', class: 'taste-reset', hidden: true, onclick: () => {
      taste = { love: [], nope: [], titles: [] };
      save(); drawChips(); drawFaves(); drawWall(); drawMeter();
    } }, T('Start over'));
    const hero = h('section', { class: 'taste-panel taste-hero' },
      h('div', { class: 'taste-hero-text' },
        h('h3', {}, T('Teach For you what you like')),
        h('p', {}, T('Totally optional. Tap the genres you love and a few favourites, and Discover’s For you row leans that way. Nothing else changes.'))),
      meter, reset);

    // ---- genres: tap to love, again to skip, again to clear ----
    const chipBox = h('div', { class: 'taste-chips' }, h('p', { class: 'muted' }, T('Loading genres…')));
    let genres = [];
    const chipEls = new Map();
    function drawChips() {
      for (const [id, el] of chipEls) {
        const g = genres.find((x) => chipId(x) === id);
        const st = genreState(taste, g);
        el.dataset.state = st;
        el.setAttribute('aria-label', st === 'love' ? T('{0}: loved', g.name) : st === 'nope' ? T('{0}: skipped', g.name) : g.name);
        el.querySelector('.taste-chip-mark').replaceChildren(st === 'love' ? icon('heart') : st === 'nope' ? icon('close') : icon('plus'));
      }
    }
    ui.cachedApi('/api/discover/genres').then((d) => {
      genres = d.genres || [];
      chipEls.clear();
      chipBox.replaceChildren(...genres.map((g) => {
        const [a, b] = LOOK[chipId(g)] || LOOK[g.tv] || [];
        const el = h('button', { type: 'button', class: 'taste-chip', style: a ? `--ga:${a};--gb:${b}` : null, onclick: () => {
          taste = cycleGenre(taste, g);
          el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
          save(); drawChips(); drawMeter();
        } }, h('span', { class: 'taste-chip-name' }, g.name), h('span', { class: 'taste-chip-mark', 'aria-hidden': 'true' }));
        chipEls.set(chipId(g), el);
        return el;
      }));
      drawChips();
    }).catch(() => chipBox.replaceChildren(h('p', { class: 'muted' }, T('Couldn’t load genres. Try again in a moment.'))));

    // ---- favourites: the shelf of what you picked, then a poster wall and search to pick from ----
    const faveCount = h('span', { class: 'taste-count' });
    const faveShelf = h('ul', { class: 'taste-faves', 'aria-label': T('Your favourites') });
    function drawFaves() {
      faveCount.textContent = `${taste.titles.length}/${MAX_FAVES}`;
      faveShelf.replaceChildren(...(taste.titles.length ? taste.titles.map((t) => h('li', {},
        h('button', { type: 'button', class: 'taste-fave', 'aria-label': T('Remove {0}', t.title), onclick: () => pick(t) },
          t.poster ? h('img', { src: t.poster.replace('/w342/', '/w185/'), alt: '', loading: 'lazy' }) : h('span', { class: 'taste-fave-name' }, t.title),
          h('span', { class: 'taste-fave-x', 'aria-hidden': 'true' }, icon('close')))))
        : [h('li', { class: 'taste-faves-empty' }, T('Tap posters below to add favourites.'))]));
    }
    const wall = h('ul', { class: 'taste-wall' });
    let pool = [], shown = [], offset = 0, searching = null;
    const wallCards = new Map();
    function card(t) {
      const key = `${t.type}:${t.id}`;
      const el = h('button', { type: 'button', class: 'taste-poster', onclick: () => {
        const before = isFave(taste, t);
        if (!before && taste.titles.length >= MAX_FAVES) { ui.toast(T('That’s {0} already. Remove one to add another.', MAX_FAVES)); return; }
        pick(t);
        if (!before) { el.classList.remove('burst'); void el.offsetWidth; el.classList.add('burst'); }
      } },
      t.poster ? h('img', { src: t.poster, alt: '', loading: 'lazy' }) : h('span', { class: 'taste-fave-name' }, t.title),
      h('span', { class: 'taste-heart', 'aria-hidden': 'true' }, icon('heart')),
      h('span', { class: 'taste-poster-title' }, t.title));
      wallCards.set(key, { el, t });
      return h('li', {}, el);
    }
    function drawWall() {
      for (const { el, t } of wallCards.values()) {
        const on = isFave(taste, t);
        el.classList.toggle('on', on);
        el.setAttribute('aria-pressed', on ? 'true' : 'false');
        el.setAttribute('aria-label', on ? T('{0}: favourite', t.title) : t.title);
      }
    }
    function fillWall(list) {
      wallCards.clear();
      wall.replaceChildren(...(list.length ? list.map(card) : [h('li', { class: 'taste-faves-empty' }, T('Nothing found. Try another title.'))]));
      drawWall();
    }
    function pick(t) {
      taste = toggleFave(taste, t);
      save(); drawFaves(); drawWall(); drawMeter();
    }
    const shuffle = h('button', { type: 'button', class: 'taste-shuffle', onclick: () => {
      if (!pool.length) return;
      offset = (offset + 18) % pool.length;
      shown = rotate(pool, 18, offset); fillWall(shown);
    } }, icon('rewatch'), T('Show me others'));
    // Discover's rows (already cached) are the poster wall: films and shows people know.
    ui.cachedApi('/api/discover/home?type=all').then((d) => {
      const seen = new Set();
      for (const t of [...(d.featured || []), ...(d.rows || []).flatMap((r) => r.items || [])]) {
        const key = `${t.type}:${t.id}`;
        if (!['movie', 'tv'].includes(t.type) || !t.poster || seen.has(key)) continue;
        seen.add(key); pool.push(t);
      }
      // a shuffled order that holds for the day, so Show me others walks through everything
      const day = dayNumber();
      pool = pool.map((t, i) => ({ t, k: ((t.id * 2654435761) ^ (day * 40503) ^ i) >>> 0 })).sort((a, b) => a.k - b.k).map((x) => x.t);
      if (!searching) { shown = pool.slice(0, 18); fillWall(shown); }
    }).catch(() => { if (!searching) fillWall([]); });
    const search = h('input', { type: 'search', class: 'taste-search', placeholder: T('Find a film or show you love'), 'aria-label': T('Find a film or show you love'), enterkeyhint: 'search' });
    let searchTimer = null, searchCtl = null;
    search.addEventListener('input', () => {
      clearTimeout(searchTimer);
      const q = search.value.trim();
      if (!q) { searching = null; shuffle.hidden = false; fillWall(shown); return; }
      searchTimer = setTimeout(async () => {
        searchCtl?.abort(); searchCtl = new AbortController();
        searching = q; shuffle.hidden = true;
        try {
          const d = await ui.api(`/api/search?q=${encodeURIComponent(q)}`, { signal: searchCtl.signal });
          if (searching !== q) return;
          fillWall((d.results || []).filter((t) => ['movie', 'tv'].includes(t.type)).slice(0, 18));
        } catch (err) { if (err.name !== 'AbortError') fillWall([]); }
      }, 350);
    });

    drawFaves(); drawMeter();
    return [
      hero,
      h('section', { class: 'set-group taste-panel' },
        h('h3', { class: 'set-head' }, T('Genres')),
        h('p', { class: 'set-hint' }, T('Tap once to love, twice to skip, a third time to clear.')),
        chipBox),
      h('section', { class: 'set-group taste-panel' },
        h('h3', { class: 'set-head taste-faves-head' }, T('Favourites'), faveCount),
        faveShelf,
        h('div', { class: 'taste-find' }, search, shuffle),
        wall),
    ];
  }

  return { page, summary };
}
