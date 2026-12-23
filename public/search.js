// Search: one box that finds titles, plus Go to (places.js) for screens and settings by name. Results open in a
// layer over the page (#search-layer): the page underneath stays as it was, and Escape or Cancel closes the layer.
// Filtering a page (Library, Activity, Machines, Game clips, Notes) is a small field on that page, not this box.
// People (findPeople: by name, opens their profile) and Live (findChannels: a channel by name or what's on now,
// tunes in) show as groups of their own when something matches.
// MAGIc search: when the box holds a description rather than a title ("teacher makes meth with his student"),
// a row offers to find it from that (/api/magic-search: Wikipedia's plot write-ups + TMDB, a few seconds). Only on a
// tap: Wikipedia's API asks to be used gently, and a half-typed description finds nothing anyway.
// Also in (elsewhere): books and comics have catalogues of their own, so their tabs search for them: one tap carries
// what's typed over there. Always near the top, or someone new thinks Lilin only has films.
// Lines (lines: quote-search.js): films and episodes on the server where what you typed is said. Above the titles
// when it reads like a quote (two words or more, no title on the server by that name), below them otherwise.
import { matchPlaces, defaultPlaces, placeLabel } from './places.js';
import { ROUTES } from './routes.js';

const RECENT_KEY = 'lilin:recent-search';
// Titles opened from the results (a poster, a Plays instantly row, a MAGIc hit): shown as posters when the box is empty.
const RECENT_TITLES_KEY = 'lilin:recent-search-titles';
const RECENT_SYNCED_KEY = 'lilin:recent-search-synced'; // this device's list has been moved to the server
const titleKey = (t) => `${t.type}:${t.id ?? String(t.title || '').toLowerCase()}`;

// Does this title have what was typed (n, already normalized) in it? norm drops the spaces ("spiderman" is Spider Man), so
// up to three letters must sit inside one word or start the title: "asa" isn't in "Reincarnated as a Slime".
export const titleHas = (title, n, norm) => norm(title).includes(n)
  && (n.length > 3 || norm(title).startsWith(n) || String(title).split(/[^\p{L}\p{M}\p{N}]+/u).some((w) => norm(w).includes(n)));

export function createSearch({ h, T, lang, api, input, layer, me, status, onLilin, openPlace, titleGrid, titleCard, carousel,
  skeletonGrid, emptyState, notice, footer, onChange, findPeople = null, findChannels = null, icon, openTitle, poster, lines = null,
  elsewhere = null, playEpisode = null, episodeHidden = () => ({}), veil = (el) => el, dateText = (iso) => iso }) {
  let ctrl = null, timer = 0, peopleCtrl = null, magicCtrl = null, magicTick = 0;
  let exactFor = ''; // "Search for “mikey17” instead": this query is searched as typed, not corrected
  let magic = null; // { q, slot }: the MAGIc row or its results, kept while the box says the same
  // Kept on the server per account (/api/me/recent-search), so every device shows the same ones; localStorage is
  // this device's copy, drawn at once and refreshed from the server each time the sheet opens.
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
  const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; } };
  const recentTitles = () => { try { return (JSON.parse(localStorage.getItem(RECENT_TITLES_KEY)) || []).filter((t) => t?.title); } catch { return []; } };
  let syncing = null;
  const keepServer = (r) => {
    if (!r || !Array.isArray(r.queries) || !Array.isArray(r.titles)) return;
    const before = localStorage.getItem(RECENT_KEY) + localStorage.getItem(RECENT_TITLES_KEY);
    store(RECENT_KEY, r.queries); store(RECENT_TITLES_KEY, r.titles);
    if (before !== localStorage.getItem(RECENT_KEY) + localStorage.getItem(RECENT_TITLES_KEY) && isOpen() && !input.value.trim()) render();
  };
  const send = (body) => api('/api/me/recent-search', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .then(keepServer, () => { /* offline or signed out: this device's copy still has it */ });
  function pull() {
    if (syncing) return;
    // The first time on this device: what it remembered before syncing goes up first (behind the server's own).
    const moved = localStorage.getItem(RECENT_SYNCED_KEY) === '1';
    const queries = recent(), titles = recentTitles();
    syncing = (!moved && (queries.length || titles.length)
      ? api('/api/me/recent-search', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queries, titles }) })
      : api('/api/me/recent-search'))
      .then((r) => { try { localStorage.setItem(RECENT_SYNCED_KEY, '1'); } catch { /* private mode */ } keepServer(r); }, () => {})
      .finally(() => { syncing = null; });
  }
  function remember(text = input.value) {
    const q = String(text || '').trim();
    if (q.length < 2) return;
    store(RECENT_KEY, [q, ...recent().filter((r) => r.toLowerCase() !== q.toLowerCase())].slice(0, 5));
    send({ query: q });
  }
  function rememberTitle(t) {
    if (!t?.title || !t.type) return;
    // Plain fields only (no "New episode" tag that goes stale), so a card drawn days later still opens the title.
    const keep = Object.fromEntries(Object.entries(t).filter(([k, v]) => k !== 'fresh' && k !== 'matched' && v != null && typeof v !== 'object' && typeof v !== 'function'
      || (k === 'genres' && Array.isArray(v))));
    const key = titleKey(keep);
    store(RECENT_TITLES_KEY, [keep, ...recentTitles().filter((r) => titleKey(r) !== key)].slice(0, 12));
    send({ title: keep });
  }
  function forget(text) {
    store(RECENT_KEY, recent().filter((r) => r !== text));
    send({ forget: text });
  }
  const isOpen = () => !layer.hidden;
  function open() {
    if (isOpen()) return;
    layer.hidden = false; input.setAttribute('aria-expanded', 'true');
    render(); onChange?.(true); pull();
  }
  function close() {
    clearTimeout(timer); ctrl?.abort(); peopleCtrl?.abort(); stopMagic(); magic = null; lines?.stop();
    if (!isOpen()) return;
    layer.hidden = true; layer.replaceChildren(); input.setAttribute('aria-expanded', 'false');
    onChange?.(false);
  }
  const go = (p) => { remember(); close(); openPlace(p); };

  const group = (title, ...kids) => h('section', { class: 'sr-group' }, h('h3', { class: 'sr-head' }, title), ...kids);
  // "Watching · You": where a place lives
  const where = (p) => { const r = ROUTES[p.route]; return r && r.tab !== p.route ? T(ROUTES[r.tab].label) : ''; };
  const placeRow = (p) => h('button', { type: 'button', class: 'sr-row', onclick: () => go(p) },
    h('span', { class: 'set-label' }, T(placeLabel(p))), h('span', { class: 'set-hint' }, where(p)));
  const chips = (list) => h('div', { class: 'sr-chips' }, list);

  function render() {
    if (!isOpen()) return;
    const q = input.value.trim();
    clearTimeout(timer);
    if (!q) {
      ctrl?.abort(); lines?.stop();
      const recents = recent(), opened = recentTitles();
      layer.replaceChildren(h('div', { class: 'sr-body' },
        !opened.length && !recents.length && h('p', { class: 'sr-hint muted' }, T('Find a film, a show, a book, a comic, a person or a setting.')),
        opened.length > 0 && carousel(T('Recently opened'), h('ul', { class: 'shelf-items', tabindex: '0', 'aria-label': T('Recently opened') }, opened.map(titleCard))),
        recents.length > 0 && group(T('Recent searches'), chips(recents.map((r, i) => h('span', { class: 'chip sr-recent' },
          h('button', { type: 'button', class: 'sr-recent-pick', onclick: () => {
            input.value = r; input.dispatchEvent(new Event('input')); input.focus();
          } }, r),
          h('button', { type: 'button', class: 'sr-recent-x', title: T('Remove'), 'aria-label': T('Remove “{0}” from recent searches', r), onclick: () => {
            forget(r); render();
            // keep focus in the sheet: the next × along, else the box
            const xs = layer.querySelectorAll('.sr-recent-x');
            (xs[Math.min(i, xs.length - 1)] || input).focus({ preventScroll: true });
          } }, icon('close')))))),
        group(T('Go to'), chips(defaultPlaces(me(), status()).map((p) => h('button', { type: 'button', class: 'chip', onclick: () => go(p) }, T(placeLabel(p))))))));
      return;
    }
    const places = matchPlaces(q, { me: me(), status: status(), T, lang });
    const owned = onLilin(q);
    const channels = findChannels?.(q) || [];
    const titles = h('div', { class: 'sr-titles' }, status().search ? skeletonGrid(6) : null);
    const also = q.length >= 2 ? elsewhere?.(q) || [] : [];
    const folks = h('div', { class: 'sr-people' });
    const said = h('div', { class: 'sr-lines' }), quoteFirst = q.split(' ').filter(Boolean).length >= 2 && !owned.length; // lines
    if (magic?.q !== q) { stopMagic(); magic = { q, slot: h('div', { class: 'sr-magic' }) }; if (describes(q)) offerMagic(q); }
    layer.replaceChildren(h('div', { class: 'sr-body' }, magic.slot,
      also.length > 0 && h('div', { class: 'sr-also', role: 'group', 'aria-label': T('Look for it in') }, h('span', { class: 'sr-also-label muted' }, T('Look for it in')), also),
      places.length > 0 && group(T('Go to'), h('div', { class: 'set-stack' }, places.map(placeRow))),
      owned.length > 0 && group(T('Plays instantly'), h('div', { class: 'set-stack' }, owned)),
      channels.length > 0 && group(T('Live'), h('div', { class: 'set-stack' }, channels.map((c) => h('button', { type: 'button', class: 'sr-row', onclick: () => { remember(); close(); c.tune(); } },
        h('span', { class: 'guide-number', 'aria-hidden': 'true' }, String(c.number)),
        h('span', { class: 'lrow-text' }, h('span', { class: 'set-label' }, c.name), c.now && h('span', { class: 'set-hint' }, T('Now: {0}', c.now))))))),
      folks,
      quoteFirst && said,
      titles,
      !quoteFirst && said,
      h('div', { class: 'sr-more' }, footer(q))));
    if (exactFor !== q) exactFor = '';
    timer = setTimeout(() => {
      if (status().search) findTitles(q, titles);
      if (findPeople && q.length >= 2) findSomeone(q, folks);
      if (lines && status().lines) lines.find(q, said); else lines?.stop();
    }, 250);
    if (!status().search && !places.length && !owned.length && !channels.length) titles.replaceChildren(emptyState(T('No matches for “{0}”', q), T('Check the spelling, or try the original title.')));
  }

  // People by name: a face and a name; tapping opens their profile over the results.
  async function findSomeone(q, slot) {
    peopleCtrl?.abort();
    peopleCtrl = new AbortController();
    try {
      const found = await findPeople(q, peopleCtrl.signal);
      slot.replaceChildren(...(found.length ? [group(T('People'), h('div', { class: 'set-stack' }, found.map((p) => h('button', { type: 'button', class: 'sr-row', onclick: (e) => { remember(); p.open(e.currentTarget); } },
        p.face, h('span', { class: 'lrow-text' }, h('span', { class: 'set-label' }, p.name), p.hint && h('span', { class: 'set-hint' }, p.hint))))))] : []));
    } catch { slot.replaceChildren(); }
  }

  async function findTitles(q, slot) {
    ctrl?.abort();
    ctrl = new AbortController();
    try {
      const exact = exactFor === q;
      const data = await api(`/api/search?q=${encodeURIComponent(q)}${exact ? '&exact=1' : ''}`, { signal: ctrl.signal });
      const svt = data.svt || [];
      const none = !data.results.length && !svt.length;
      // Nothing by that name: maybe it's a description after all (the offer stands in for "No matches").
      if (none && q.length >= 4 && magic?.q === q && !magic.slot.firstChild) offerMagic(q);
      slot.replaceChildren(...[
        data.corrected && correctedLine(data.corrected, q, slot),
        data.episode && episodeJump(data.episode),
        data.results.length > 0 && group(T('Films and shows'), titleGrid(data.results)),
        svt.length > 0 && carousel(T('Free on SVT Play'), h('ul', { class: 'shelf-items wide-cards', tabindex: '0', 'aria-label': T('Free on SVT Play') }, svt.map(titleCard))),
        // the closest titles show even next to the MAGIc offer: a typo is likelier than a description
        none && (data.suggestions?.length ? nothingFound(q, data.suggestions) : magic?.slot.firstChild ? h('p', { class: 'sr-none muted', role: 'status' }, T('No matches for “{0}”', q)) : nothingFound(q, [])),
      ].filter(Boolean));
    } catch (err) {
      if (err.name !== 'AbortError') slot.replaceChildren(notice(T('Search didn’t work'), err.message, () => findTitles(q, slot)));
    }
  }

  // A line with {0} in it, with an element where the {0} is ("Showing results for <b>Mickey 17</b>").
  const fill = (line, ...parts) => line.split(/(\{\d\})/).filter(Boolean).map((bit) => { const m = /^\{(\d)\}$/.exec(bit); return m ? parts[m[1]] : bit; });
  // Search the box for text, as if typed: the corrected name, a closest title.
  const searchFor = (text) => { input.value = text; input.dispatchEvent(new Event('input')); input.focus({ preventScroll: true }); };

  // The server searched for something else than what was typed (search-forgive.js): say so, like big search engines,
  // and offer the search as typed.
  function correctedLine(fix, q, slot) {
    return h('p', { class: 'sr-fix', role: 'status' },
      h('span', { class: 'sr-fix-text' }, ...fill(T('Showing results for {0}'),
        h('button', { type: 'button', class: 'sr-fix-to', onclick: () => searchFor(fix.query) }, fix.query))),
      h('button', { type: 'button', class: 'sr-fix-undo', onclick: () => { exactFor = q; findTitles(q, slot); } },
        T('Search for “{0}” instead', q)));
  }

  // Nothing at all: the closest titles Lilin knows, as chips that search for them.
  function nothingFound(q, close) {
    if (!close.length) return emptyState(T('No matches for “{0}”', q), T('Check the spelling, or try the original title.'));
    const box = emptyState(T('No matches for “{0}”', q), T('Maybe one of these?'));
    box.classList.add('sr-closest');
    box.append(h('div', { class: 'sr-chips' }, close.slice(0, 5).map((t) => h('button', { type: 'button', class: 'chip', onclick: () => searchFor(t.title) },
      t.title, t.year && h('span', { class: 'sr-closest-year' }, String(t.year))))));
    return box;
  }

  // "bleach season 2, episode 45": that episode, ready to play (the show's page from the rest of the row).
  // Its name and picture stay hidden when spoilers say so (an episode past where you are).
  function episodeJump(e) {
    const show = e.show;
    if (!e.season) {
      const line = e.missing?.episode == null ? T('{0} doesn’t have a season {1}', show.title, e.missing?.season)
        : e.missing?.season == null ? T('{0} doesn’t have an episode {1}', show.title, e.missing.episode)
          : T('{0} doesn’t have S{1} E{2}', show.title, e.missing.season, e.missing.episode);
      return h('p', { class: 'sr-fix', role: 'status' }, h('span', { class: 'sr-fix-text' }, line));
    }
    const hide = episodeHidden(show.id, e.season, e.episode) || null; // false, or { title }: the picture always goes
    const ep = T('S{0} E{1}', e.season, e.episode);
    const art = e.still || show.backdrop;
    const pic = art ? h('img', { class: 'sr-jump-art', src: art, alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { class: 'sr-jump-art' });
    const named = e.seasonName && !/^(season|säsong) \d+$/i.test(e.seasonName) ? `${e.seasonName} · ${T('E{0}', e.episode)}` : ep;
    const sub = [named, !hide?.title && e.name].filter(Boolean).join(' · ');
    const box = h('span', { class: 'sr-jump-pic' }, pic);
    if (hide && e.still) veil(box);
    const open = (ev) => { remember(); rememberTitle(show); openTitle(show, ev.currentTarget); };
    return h('div', { class: 'sr-jump' },
      h('button', { type: 'button', class: 'sr-jump-open', onclick: open },
        box,
        h('span', { class: 'lrow-text' },
          h('span', { class: 'set-label' }, show.title),
          h('span', { class: 'set-hint' }, sub))),
      e.upcoming || !playEpisode
        ? h('span', { class: 'sr-jump-when set-hint' }, e.upcoming ? T('Airs {0}', dateText(e.airDate)) : '')
        : h('button', { type: 'button', class: 'play-btn sr-jump-play', onclick: (ev) => { remember(); rememberTitle(show); playEpisode(show, e.season, e.episode, ev.currentTarget); } },
          icon('play'), T('Play {0}', ep)));
  }

  // ---- MAGIc search ----
  // Three words or more reads as a description; a title that long ("the lord of the rings") just gets the offer too.
  // An episode asked for ("bleach season 2, episode 45") is a title, not a description: the server offers that episode.
  const EPISODE_ASK = /\b(?:s\d{1,2}\s*e\d{1,4}|\d{1,2}x\d{1,4}|(?:season|säsong|episode|ep|avsnitt)\s*\d{1,4})\s*$/i;
  const describes = (q) => status().magic && q.split(' ').filter(Boolean).length >= 3 && !EPISODE_ASK.test(q);
  function stopMagic() { magicCtrl?.abort(); magicCtrl = null; clearInterval(magicTick); }
  function offerMagic(q) {
    if (!status().magic || !magic) return;
    magic.slot.replaceChildren(h('div', { class: 'set-stack' }, h('button', { type: 'button', class: 'sr-row magic-offer', onclick: () => runMagic(q) },
      h('span', { class: 'magic-mark', 'aria-hidden': 'true' }, icon('magic')),
      h('span', { class: 'lrow-text' }, h('span', { class: 'set-label' }, T('MAGIc search')),
        h('span', { class: 'set-hint' }, T('Find it from what you remember: plot, a scene, an actor')))),
      ));
  }
  async function runMagic(q) {
    stopMagic();
    const slot = magic.slot;
    const started = Date.now();
    const clock = h('span', { class: 'set-hint' }, T('Looking through plots…'));
    slot.replaceChildren(h('div', { class: 'set-stack' }, h('div', { class: 'sr-row magic-wait', role: 'status' },
      h('span', { class: 'magic-mark is-busy', 'aria-hidden': 'true' }, icon('magic')),
      h('span', { class: 'lrow-text' }, h('span', { class: 'set-label' }, T('MAGIc search')), clock))));
    const steps = [[0, T('Looking through plots…')], [4, T('Checking them against what you said…')], [12, T('Still looking: this one’s a puzzle…')]];
    magicTick = setInterval(() => { const s = (Date.now() - started) / 1000; clock.textContent = steps.filter(([at]) => s >= at).at(-1)[1]; }, 1000);
    magicCtrl = new AbortController();
    try {
      const data = await api(`/api/magic-search?q=${encodeURIComponent(q)}`, { signal: magicCtrl.signal });
      stopMagic();
      if (magic?.slot !== slot) return;
      const list = data.results || [];
      if (!list.length) {
        slot.replaceChildren(group(T('MAGIc search'), emptyState(T('Nothing came to mind'), T('Add a detail or two: roughly when it came out, a scene, someone in it.'))));
        return;
      }
      const kind = (t) => (t.type === 'tv' ? T('Series') : T('Film'));
      slot.replaceChildren(group(T('MAGIc search'), h('ul', { class: 'set-stack magic-list' }, list.map((t, i) => h('li', {},
        h('button', { type: 'button', class: `sr-row magic-hit${i === 0 && data.sure ? ' is-best' : ''}`, onclick: (e) => { remember(); rememberTitle(t); openTitle(t, e.currentTarget); } },
          h('span', { class: 'magic-poster' }, poster(t) || h('span', { class: 'poster-fallback' }, t.title)),
          h('span', { class: 'lrow-text' },
            h('span', { class: 'magic-name' }, h('span', { class: 'set-label' }, t.title), i === 0 && data.sure && h('span', { class: 'magic-best' }, T('Best match'))),
            h('span', { class: 'set-hint' }, [t.year, kind(t)].filter(Boolean).join(' · ')),
            t.matched?.length > 0 && h('span', { class: 'magic-why' }, T('Matches: {0}', t.matched.join(', '))))))))));
    } catch (err) {
      stopMagic();
      if (err.name === 'AbortError' || magic?.slot !== slot) return;
      slot.replaceChildren(notice(T('MAGIc search didn’t work'), err.message, () => runMagic(q)));
    }
  }

  // Keyboard: ↓ from the box into the results, ↑↓ between them, Escape back out.
  const items = () => [...layer.querySelectorAll('button, a[href]')].filter((el) => !el.disabled && el.offsetParent);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && isOpen()) { const first = items()[0]; if (first) { e.preventDefault(); first.focus(); } }
  });
  layer.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); input.focus(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const list = items(), i = list.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    (e.key === 'ArrowDown' ? list[i + 1] : list[i - 1] || input)?.focus();
  });
  // Opening a title from the results counts as a search worth remembering, and the title goes on the poster row.
  layer.addEventListener('click', (e) => {
    const card = e.target.closest?.('.title-card');
    if (!card) return;
    if (input.value.trim()) remember();
    rememberTitle(card._title);
  });

  return { open, close, isOpen, render, remember, rememberTitle };
}
