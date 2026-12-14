// Books: the Books tab. Your library (everything in the server's Books folder; a series folds into one card),
// Continue reading, Discover (Open Library's catalogue: trending, Top 10, genres, search, with real covers and
// ratings; the file comes from the server's book source) and the reader: one chapter at a time, scrolled,
// with contents, font size, serif or sans and dark, sepia or light paper. Everyone's place is saved on the server.
// Server side: src/books.js (/api/books/*), sources in src/book-sources.js. docs/books.md.
//
// app.js passes in its helpers; this file owns its own DOM and state. The book sheet and the reader are overlays
// (pushOverlay), so Back closes them like any other sheet.
import { T, locale } from './i18n.js';
import { createReader, localDay, duration, resolveHref } from './book-reader.js';

const SVG = {
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>',
  upload: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15.5V4M7 9l5-5 5 5M5 19.5h14"/></svg>',
  download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11.5M7 10.5l5 5 5-5M5 19.5h14"/></svg>',
  list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.5" cy="6.5" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="17.5" r="1" fill="currentColor"/></svg>',
  type: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 18.5 8 6l4.5 12.5M5.2 14h5.6M14.5 18.5l3-8 3 8M15.4 16h4.2"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  out: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  globe: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.1 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.1-3.6-8.5s1.2-6.2 3.6-8.5Z"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
};
const svg = (name, cls = 'bk-ico') => { const s = document.createElement('span'); s.className = cls; s.innerHTML = SVG[name]; return s; };

// ---------- pure helpers (tests/books.test.mjs) ----------

// The reader and its helpers live in book-reader.js (these stay importable from here for the tests).
export { cleanPrefs, percentOf, resolveHref, sanitizeChapter, FONT_MIN, FONT_MAX, THEMES, FACES } from './book-reader.js';

// "1.4 MB"
export function bytes(n) {
  if (!n) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}
// A colour for a book without a cover, the same every time for the same title.
export function hueOf(s) {
  let x = 0;
  for (const ch of String(s || '')) x = (x * 31 + ch.codePointAt(0)) >>> 0;
  return x % 360;
}

// Series: "The Lord of the Rings" and "Lord of the Rings" are one.
export const seriesKey = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/^(?:the|a|an)\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim();
// Books that share a series (two or more of them), each series in reading order: key → { key, name, books, authors }.
export function groupSeries(books) {
  const by = new Map();
  for (const b of books || []) {
    const k = b.series && seriesKey(b.series);
    if (!k) continue;
    if (!by.has(k)) by.set(k, { key: k, name: b.series, books: [], authors: [] });
    by.get(k).books.push(b);
  }
  for (const [k, g] of by) {
    if (g.books.length < 2) { by.delete(k); continue; }
    g.books.sort((a, b) => (a.seriesPos ?? 1e9) - (b.seriesPos ?? 1e9) || String(a.title).localeCompare(String(b.title)));
    g.authors = [...new Set(g.books.flatMap((b) => (b.authors || []).slice(0, 1)))].slice(0, 3);
  }
  return by;
}

const TAB_KEY = 'lilin:books:tab';
const LANG_KEY = 'lilin:books:lang';
// Reading languages for Discover (Open Library's codes, names in their own language). 'any' shows everything.
export const READ_LANGS = [['eng', 'English'], ['swe', 'Svenska'], ['spa', 'Español'], ['ger', 'Deutsch'], ['fre', 'Français'], ['ita', 'Italiano'],
  ['por', 'Português'], ['dut', 'Nederlands'], ['nor', 'Norsk'], ['dan', 'Dansk'], ['fin', 'Suomi'], ['pol', 'Polski'], ['rus', 'Русский'],
  ['ukr', 'Українська'], ['tur', 'Türkçe'], ['ara', 'العربية'], ['jpn', '日本語'], ['chi', '中文'], ['kor', '한국어']];
const SORT_KEY = 'lilin:books:sort';

export function createBooks({ h, api, jsonPost, toast, root, pushOverlay, closeTopOverlay, carousel = null }) {
  let active = false;
  let lib = null;            // /api/books/library
  let libErr = null;
  let loading = null;
  let loadedAt = 0;
  let tab = localStorage.getItem(TAB_KEY) === 'discover' ? 'discover' : 'library';
  let sort = ['recent', 'title', 'author'].includes(localStorage.getItem(SORT_KEY)) ? localStorage.getItem(SORT_KEY) : 'recent';
  let filter = '';
  let openSeriesKey = null;  // a series opened from the library grid
  const uploads = [];        // { name, pct, error } (files dropped on the tab)
  // Discover: Open Library's catalogue (src/book-catalogue.js). Nothing is searched until someone types.
  const cat = { home: null, err: null, busy: false, at: 0, since: 0 };
  let query = '', results = null, searching = false, searchErr = null, searchTimer = null, searchSince = 0;
  let list = null;           // a genre's See all: { genre, title, sort, items, page, more, busy, error }
  let listIO = null;
  let genresOpen = false;
  let readLang = (() => { const v = localStorage.getItem(LANG_KEY); return v === 'any' || READ_LANGS.some(([c]) => c === v) ? v : 'eng'; })();
  const lq = () => `lang=${readLang}`;
  let sheet = null;          // { el, kind: 'lib'|'disc', ... }
  let reader = null;

  const authorLine = (b) => (b.authors || []).join(', ');
  const fmtDate = (ms) => new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const stars = (b) => (b.rating ? `★ ${b.rating.toFixed(1)}` : null);
  const count = (n) => new Intl.NumberFormat(locale, { notation: n >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(n);
  const sourceLabel = (s) => T(s?.label || lib?.source?.label || 'the book source');

  // Long waits: a line that moves on as the seconds pass (and a clock after a while), so a slow source looks busy,
  // not broken. lines: [[from second, text], …]; since: when the wait began (redraws carry on where they were).
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  function patience(lines, since, cls = 'bk-patience') {
    const el = h('span', { class: cls, role: 'status', 'aria-live': 'polite' });
    const text = h('span', { class: 'bk-patience-text' });
    const clock = h('i', { class: 'bk-patience-clock' });
    el.append(text, clock);
    let seen = false, shown = null;
    const tick = () => {
      if (el.isConnected) seen = true;
      else if (seen || Date.now() - since > 600000) { clearInterval(timer); return; }
      const sec = Math.max(0, (Date.now() - since) / 1000);
      const line = cap((lines.filter(([at]) => sec >= at).at(-1) || lines[0])[1]);
      if (line !== shown) {
        shown = line;
        text.textContent = line;
        text.classList.remove('is-new'); void text.offsetWidth; text.classList.add('is-new');
      }
      const n = Math.floor(sec);
      clock.textContent = n >= 10 ? `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}` : '';
    };
    const timer = setInterval(tick, 1000);
    tick();
    return el;
  }
  const WAIT = {
    home: () => [[0, T('Finding what people read…')], [4, T('Counting who’s reading what this week…')], [10, T('Dusting off the classics…')],
      [18, T('Open Library is taking its time. Still loading…')], [35, T('Still here, still loading. Open Library is slow today.')]],
    search: () => [[0, T('Searching…')], [4, T('Flipping through the card catalogue…')], [10, T('Still searching. Open Library is a bit slow right now.')],
      [25, T('Taking longer than usual, but it’s still working.')]],
    copy: (label) => [[0, T('Looking in {0}…', label)], [5, T('Checking every shelf in {0}…', label)], [12, T('Comparing editions to find the right one…')],
      [22, T('{0} is slow right now, but it’s still looking.', label)], [40, T('Still going. Nothing’s wrong, big catalogues take a while.')],
      [65, T('Over a minute and counting. Hang in there.')], [90, T('This is taking unusually long. You can close this and try again later.')]],
    fetch: () => [[0, T('Getting the book…')], [4, T('Downloading the file…')], [12, T('Still downloading. Bigger books take longer.')],
      [25, T('Making sure it’s a real book and not a dud…')], [40, T('Putting it on your shelf…')], [70, T('The source is slow, but the download is still running.')]],
  };

  // A cover, or a made-up one (title and author on a coloured board) for books without.
  function cover(b, cls = 'bk-cover') {
    const box = h('span', { class: cls, style: `--bk-hue:${hueOf(b.title)}` },
      h('span', { class: 'bk-cover-fake', 'aria-hidden': 'true' }, h('b', {}, b.title), b.authors?.[0] ? h('i', {}, b.authors[0]) : null));
    if (b.cover) box.append(h('img', { src: b.cover, alt: '', loading: 'lazy', decoding: 'async', onload: (e) => e.target.parentNode?.classList.add('has-img'), onerror: (e) => e.target.remove() }));
    if (b.format && b.format !== 'epub') box.append(h('b', { class: 'bk-format' }, b.format.toUpperCase()));
    return box;
  }
  const bar = (pct) => h('span', { class: 'bk-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(pct)) }, h('i', { style: `width:${Math.max(2, Math.min(100, pct))}%` }));

  // ---------- loading ----------

  // The reading card: streak, this week, this year (reading.js on the server).
  let stats = null, statsAt = 0;
  function loadStats(force = false) {
    if (!force && stats && Date.now() - statsAt < 60000) return;
    statsAt = Date.now();
    api(`/api/reading/stats?today=${localDay()}`).then((x) => { stats = x; if (active && tab === 'library' && !openSeriesKey) render(); }).catch(() => {});
  }
  async function load(force = false) {
    if (loading) return loading;
    if (!force && lib && Date.now() - loadedAt < 30000) return null;
    loadStats(force);
    loading = (async () => {
      try { lib = await api('/api/books/library'); libErr = null; loadedAt = Date.now(); }
      catch (e) { libErr = e.message; }
      finally { loading = null; }
      if (active) render();
    })();
    return loading;
  }
  async function loadHome(force = false) {
    if (cat.busy || (!force && cat.home && Date.now() - cat.at < 30 * 60000)) return;
    cat.busy = true; cat.err = null; cat.since = Date.now();
    if (active) render();
    const want = readLang;
    try { const d = await api(`/api/books/catalogue?${lq()}`); if (want === readLang) { cat.home = d; cat.at = Date.now(); } }
    catch (e) { cat.err = e.message; }
    finally { cat.busy = false; if (active) render(); }
  }
  async function runSearch(q) {
    q = q.trim();
    if (q === query && (results || searching)) return;
    query = q; results = null; searchErr = null;
    if (!q) { searching = false; render(); return; }
    searching = true; searchSince = Date.now(); render();
    try { const r = await api(`/api/books/catalogue/search?q=${encodeURIComponent(q)}&${lq()}`); if (query === q) results = r; }
    catch (e) { if (query === q) searchErr = e.message; }
    finally { if (query === q) { searching = false; if (active) render(); } }
  }
  async function moreResults() {
    if (!results?.more || searching) return;
    const q = query, page = results.page + 1;
    searching = true; render();
    try {
      const r = await api(`/api/books/catalogue/search?q=${encodeURIComponent(q)}&page=${page}&${lq()}`);
      if (query === q) { const seen = new Set(results.items.map((c) => c.id)); results = { ...r, items: [...results.items, ...r.items.filter((c) => !seen.has(c.id))] }; }
    } catch (e) { toast(e.message); }
    finally { searching = false; if (active) render(); }
  }

  // ---------- dropped files ----------
  // (There's no upload button any more: books come from Discover or the server's Books folder. Dropping files on the
  // tab still adds them, for whoever may.)

  async function upload(files) {
    if (!lib?.canUpload) return;
    for (const f of files) {
      const u = { name: f.name, pct: 0, error: null };
      if (!/\.(epub|pdf|txt)$/i.test(f.name)) { toast(T('{0} isn’t an EPUB, PDF or TXT file.', f.name)); continue; }
      if (lib.maxBytes && f.size > lib.maxBytes) { toast(T('{0} is larger than this server allows.', f.name)); continue; }
      uploads.push(u);
      render();
      try {
        const book = await new Promise((resolve, reject) => {
          const x = new XMLHttpRequest();
          x.open('POST', `/api/books/upload?name=${encodeURIComponent(f.name)}`);
          x.setRequestHeader('Content-Type', 'application/octet-stream');
          x.upload.onprogress = (e) => { if (e.lengthComputable) { u.pct = Math.round((e.loaded / e.total) * 100); const el = root.querySelector(`[data-up="${uploads.indexOf(u)}"] i`); if (el) el.style.width = `${u.pct}%`; } };
          x.onload = () => {
            let d = {};
            try { d = JSON.parse(x.responseText || '{}'); } catch { /* not JSON */ }
            if (x.status >= 200 && x.status < 300) resolve(d.book); else reject(new Error(d.error || T('The server responded with {0}.', x.status)));
          };
          x.onerror = () => reject(new Error(T('No connection to Lilin. Check your Wi-Fi and try again.')));
          x.send(f);
        });
        uploads.splice(uploads.indexOf(u), 1);
        toast(T('Added {0} to the library', book?.title || f.name));
      } catch (e) {
        uploads.splice(uploads.indexOf(u), 1);
        toast(T('{0} didn’t upload: {1}', f.name, e.message));
      }
      await load(true);
    }
  }
  root.addEventListener('dragover', (e) => { if (active && lib?.canUpload && [...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); root.classList.add('bk-drop'); } });
  root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget)) root.classList.remove('bk-drop'); });
  root.addEventListener('drop', (e) => { root.classList.remove('bk-drop'); if (!active || !lib?.canUpload || !e.dataTransfer?.files?.length) return; e.preventDefault(); upload([...e.dataTransfer.files]); });

  // ---------- the tab ----------

  function setTab(id) {
    if (tab === id) return;
    tab = id;
    try { localStorage.setItem(TAB_KEY, id); } catch { /* private mode */ }
    if (id === 'discover') loadHome();
    render();
    window.scrollTo({ top: 0 });
  }
  function render() {
    // Typing in a search box survives the redraw.
    const ae = document.activeElement;
    const keep = ae && root.contains(ae) && ae.dataset?.keep ? { key: ae.dataset.keep, pos: ae.selectionStart } : null;
    const seg = h('div', { class: 'bk-seg', role: 'tablist', 'aria-label': T('Books') },
      ...[['library', T('Library')], ['discover', T('Discover')]].map(([id, label]) => h('button', { type: 'button', role: 'tab', class: 'bk-seg-btn', 'aria-selected': String(tab === id), onclick: () => setTab(id) }, label)));
    const head = h('div', { class: 'bk-head' }, h('div', { class: 'bk-head-row' }, h('h2', { class: 'bk-title' }, T('Books')), h('b', { class: 'bk-beta' }, T('Beta'))),
      h('p', { class: 'bk-beta-note' }, T('Books is in beta: some books may be missing, slow to arrive or look a bit off. Tell us in Bugs if something breaks.')), seg);
    root.replaceChildren(h('div', { class: 'bk' }, head, tab === 'library' ? libraryView() : discoverView()));
    if (keep) { const el = root.querySelector(`[data-keep="${keep.key}"]`); el?.focus(); try { el?.setSelectionRange(keep.pos, keep.pos); } catch { /* not a text box */ } }
  }

  // ---------- the library ----------

  // Books of one series (two or more) fold into one card; the rest stay as they are. Order: the list's own.
  function libraryItems(list) {
    const groups = groupSeries(list);
    return list.reduce((out, b) => {
      const g = b.series && groups.get(seriesKey(b.series));
      if (!g) out.push(b);
      else if (!out.includes(g)) out.push(g);
      return out;
    }, []);
  }
  function openSeriesView(key) {
    const y = window.scrollY;
    openSeriesKey = key;
    pushOverlay(() => { if (openSeriesKey === key) { openSeriesKey = null; render(); requestAnimationFrame(() => window.scrollTo({ top: y })); } });
    render();
    window.scrollTo({ top: 0 });
  }

  function bookCard(b, { badge = null } = {}) {
    return h('button', { type: 'button', class: 'bk-card', onclick: () => openBook(b) },
      h('span', { class: 'bk-card-art' }, cover(b), badge ? h('b', { class: 'bk-pos' }, badge) : null),
      b.progress && b.progress.percent >= 1 ? bar(b.progress.percent) : null,
      h('b', { class: 'bk-card-title' }, b.title),
      h('span', { class: 'bk-card-by' }, [stars(b), authorLine(b)].filter(Boolean).join(' · ') || ' '));
  }
  function seriesCard(g) {
    const read = g.books.filter((b) => b.progress?.done).length;
    const backs = g.books.slice(0, 3);
    return h('button', { type: 'button', class: 'bk-card bk-series-card', onclick: () => openSeriesView(g.key), 'aria-label': T('{0}, a series of {1} books', g.name, g.books.length) },
      h('span', { class: 'bk-stack', 'data-n': String(backs.length) }, ...backs.map((b) => cover(b)).reverse(),
        h('b', { class: 'bk-stack-n' }, T('{0} books', g.books.length))),
      read ? bar((read / g.books.length) * 100) : null,
      h('b', { class: 'bk-card-title' }, g.name),
      h('span', { class: 'bk-card-by' }, [read ? T('{0} of {1} read', read, g.books.length) : null, g.authors[0]].filter(Boolean).join(' · ') || ' '));
  }

  function seriesView(key) {
    const g = groupSeries(lib.books).get(key);
    if (!g) { openSeriesKey = null; return libraryView(); }
    const next = g.books.find((b) => b.progress && !b.progress.done && b.progress.percent >= 1) || g.books.find((b) => !b.progress?.done);
    const read = g.books.filter((b) => b.progress?.done).length;
    return [h('section', { class: 'bk-section' },
      h('div', { class: 'mg-list-head' },
        h('button', { type: 'button', class: 'back-link mg-back', onclick: () => closeTopOverlay() }, T('Library')),
        h('h2', { class: 'mg-list-title' }, g.name),
        h('p', { class: 'bk-note' }, [T('{0} books', g.books.length), g.authors.join(', '), read ? T('{0} of {1} read', read, g.books.length) : null].filter(Boolean).join(' · ')),
        next && next.format !== 'pdf' ? h('button', { type: 'button', class: 'chip primary', onclick: () => openReader(next) },
          next.progress?.percent >= 1 ? T('Continue {0}', next.title) : T('Start reading {0}', next.title)) : null),
      h('div', { class: 'bk-grid' }, g.books.map((b, i) => bookCard(b, { badge: b.seriesPos != null ? `#${b.seriesPos}` : `#${i + 1}` }))))];
  }

  function libraryView() {
    const kids = [];
    if (uploads.length) kids.push(h('ul', { class: 'bk-uploads' }, uploads.map((u, i) => h('li', { 'data-up': String(i) }, h('span', {}, T('Uploading {0}', u.name)), h('span', { class: 'bk-bar' }, h('i', { style: `width:${u.pct}%` }))))));
    if (!lib) {
      kids.push(libErr ? h('div', { class: 'bk-empty' }, h('p', {}, libErr), h('button', { type: 'button', class: 'chip', onclick: () => { libErr = null; render(); load(true); } }, T('Try again')))
        : h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }), T('Opening your library…')));
      return kids;
    }
    if (openSeriesKey) return [...kids, ...seriesView(openSeriesKey)];
    if (!lib.books.length) {
      kids.push(h('div', { class: 'bk-empty' },
        svg('list', 'bk-empty-ico'),
        h('h3', {}, T('No books yet')),
        h('p', {}, T('Find something in Discover, or drop EPUB, PDF or TXT files in the server’s Books folder.')),
        h('div', { class: 'bk-row' }, h('button', { type: 'button', class: 'chip primary', onclick: () => setTab('discover') }, T('Discover')))));
      return kids;
    }
    // What you're reading and your reading card side by side (stacked on a phone).
    const top = [];
    if (lib.reading.length && !filter) {
      top.push(h('section', { class: 'bk-section' },
        h('h3', { class: 'bk-h3' }, T('Continue reading')),
        h('div', { class: 'bk-cont' }, lib.reading.map((b) => h('button', { type: 'button', class: 'bk-cont-card', onclick: () => openReader(b) },
          cover(b, 'bk-cover bk-cover-sm'),
          h('span', { class: 'bk-cont-text' },
            h('b', { class: 'bk-card-title' }, b.title),
            h('span', { class: 'bk-card-by' }, authorLine(b)),
            h('span', { class: 'bk-cont-pct' }, bar(b.progress.percent), T('{0} %', Math.round(b.progress.percent)))))))));
    }
    if (!filter) { const rc = readingCard(); if (rc) top.push(rc); }
    if (top.length) kids.push(h('div', { class: 'bk-lib-top' }, top));
    const q = filter.trim().toLowerCase();
    let list = lib.books.filter((b) => !q || b.title.toLowerCase().includes(q) || authorLine(b).toLowerCase().includes(q) || (b.series || '').toLowerCase().includes(q));
    const titleOf = (x) => (x.books ? x.name : x.title);
    const authorOf = (x) => (x.books ? x.authors[0] : x.authors[0]) || '￿';
    let items = libraryItems(list);
    if (sort === 'title') items = [...items].sort((a, b) => titleOf(a).localeCompare(titleOf(b), locale));
    if (sort === 'author') items = [...items].sort((a, b) => authorOf(a).localeCompare(authorOf(b), locale) || titleOf(a).localeCompare(titleOf(b), locale));
    const input = h('input', { class: 'bk-filter', type: 'search', placeholder: T('Filter your books'), value: filter, 'aria-label': T('Filter your books'), 'data-keep': 'filter',
      oninput: (e) => { filter = e.target.value; render(); } });
    kids.push(h('section', { class: 'bk-section' },
      h('div', { class: 'bk-tools' },
        h('h3', { class: 'bk-h3' }, T('Library'), h('span', { class: 'bk-count' }, String(lib.books.length))),
        h('label', { class: 'bk-filter-wrap' }, svg('search'), input),
        h('select', { class: 'bk-sort', 'aria-label': T('Sort'), onchange: (e) => { sort = e.target.value; try { localStorage.setItem(SORT_KEY, sort); } catch {} render(); } },
          ...[['recent', T('Recently added')], ['title', T('Title')], ['author', T('Author')]].map(([v, l]) => h('option', { value: v, selected: sort === v }, l)))),
      items.length ? h('div', { class: 'bk-grid' }, items.map((x) => (x.books ? seriesCard(x) : bookCard(x))))
        : h('p', { class: 'bk-note' }, T('Nothing in your library matches “{0}”.', filter))));
    return kids;
  }

  // ---------- your reading: streak, the week, the year, highlights ----------

  const mins = (secs) => Math.round((secs || 0) / 60);
  function readingCard() {
    if (!stats) return null;
    const week = stats.week || [];
    const top = Math.max(600, ...week.map((x) => x.secs));
    const dayName = (dd) => new Date(`${dd}T12:00:00`).toLocaleDateString(locale, { weekday: 'narrow' });
    const streak = stats.streak;
    return h('section', { class: 'bk-section bk-you' },
      h('div', { class: 'bk-you-main' },
        h('div', { class: `bk-streak${streak ? ' on' : ''}` },
          h('b', {}, String(streak)),
          h('span', {}, streak === 1 ? T('day in a row') : T('days in a row'))),
        h('div', { class: 'bk-you-text' },
          h('b', {}, stats.today >= 60 ? T('{0} read today', duration(mins(stats.today))) : streak ? T('Read a little today to keep it going') : T('Start a reading streak today')),
          h('span', {}, [stats.books.length ? (stats.books.length === 1 ? T('1 book finished in {0}', stats.year) : T('{0} books finished in {1}', stats.books.length, stats.year)) : null,
            stats.secs >= 60 ? T('{0} this year', duration(mins(stats.secs))) : null].filter(Boolean).join(' · ') || T('Time spent reading shows up here.'))),
        h('ol', { class: 'bk-week', 'aria-label': T('This week') }, week.map((x) => h('li', { title: `${x.day}: ${duration(mins(x.secs))}` },
          h('i', { style: `height:${Math.max(x.secs ? 8 : 3, Math.round((x.secs / top) * 100))}%`, class: x.secs >= 60 ? 'on' : null }), h('span', {}, dayName(x.day)))))),
      h('div', { class: 'bk-row bk-you-btns' },
        h('button', { type: 'button', class: 'chip', onclick: () => openYear() }, T('Your year in reading')),
        h('button', { type: 'button', class: 'chip', onclick: () => openQuotes() }, T('Your highlights'))));
  }
  // The year in reading: time, books finished (with covers), comics, the longest streak and the biggest day.
  function openYear() {
    let y = stats;
    const s = openSheet(() => {
      if (!y) return [h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }))];
      const big = (n, label) => h('div', { class: 'bk-big' }, h('b', {}, n), h('span', {}, label));
      return [
        h('div', { class: 'bk-year-top' },
          h('button', { type: 'button', class: 'bk-sheet-close', 'aria-label': T('Close'), onclick: () => closeTopOverlay() }, svg('back')),
          h('p', { class: 'bk-kicker' }, T('Your year in reading')),
          h('h2', { class: 'bk-year-n' }, String(y.year)),
          h('div', { class: 'bk-bigs' },
            big(duration(mins(y.secs)), T('reading')),
            big(String(y.books.length), y.books.length === 1 ? T('book finished') : T('books finished')),
            big(String(y.chapters), y.chapters === 1 ? T('comic chapter') : T('comic chapters')),
            big(String(y.days), y.days === 1 ? T('day with reading') : T('days with reading')),
            big(String(y.best), T('longest streak (days)')))),
        h('div', { class: 'bk-pad' },
          y.topDay ? h('p', { class: 'bk-note' }, T('Your biggest day: {0}, {1}', new Date(`${y.topDay.day}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'long' }), duration(mins(y.topDay.secs)))) : null,
          y.books.length ? h('h3', { class: 'bk-s-label' }, T('Books you finished')) : null,
          y.books.length ? h('div', { class: 'bk-grid bk-year-books' }, y.books.map((b) => h('div', { class: 'bk-card' }, h('span', { class: 'bk-card-art' }, cover({ ...b, authors: [] })), h('b', { class: 'bk-card-title' }, b.title),
            h('span', { class: 'bk-card-by' }, fmtDate(b.at))))) : null,
          y.series.length ? h('h3', { class: 'bk-s-label' }, T('Comics you read most')) : null,
          y.series.length ? h('ol', { class: 'bk-year-series' }, y.series.map((x) => h('li', {}, h('img', { src: x.cover, alt: '', loading: 'lazy' }), h('b', {}, x.title), h('span', {}, x.chapters === 1 ? T('1 chapter') : T('{0} chapters', x.chapters))))) : null,
          !y.books.length && !y.series.length && y.secs < 60 ? h('p', { class: 'bk-note' }, T('Nothing yet this year. Open a book or a comic and it starts counting.')) : null),
      ];
    });
    api(`/api/reading/stats?today=${localDay()}`).then((x) => { y = x; stats = x; }).catch(() => {}).finally(() => s.render());
  }
  // Every highlight and note, newest first, grouped by book; a tap opens the book at it.
  function openQuotes() {
    let list = null, err = null;
    const s = openSheet(() => {
      const top = h('div', { class: 'bk-year-top bk-quotes-top' },
        h('button', { type: 'button', class: 'bk-sheet-close', 'aria-label': T('Close'), onclick: () => closeTopOverlay() }, svg('back')),
        h('p', { class: 'bk-kicker' }, T('Books')), h('h2', { class: 'bk-s-title' }, T('Your highlights')));
      if (err) return [top, h('p', { class: 'bk-note bk-pad' }, err)];
      if (!list) return [top, h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }))];
      if (!list.length) return [top, h('div', { class: 'bk-empty bk-pad' }, h('p', {}, T('No highlights yet.')), h('p', { class: 'bk-note' }, T('In a book, press and hold a word (or double-click it), then pick a colour.')))];
      const byBook = new Map();
      for (const q of list) { if (!byBook.has(q.itemId)) byBook.set(q.itemId, { title: q.title, cover: q.cover, items: [] }); byBook.get(q.itemId).items.push(q); }
      return [top, h('div', { class: 'bk-pad' }, [...byBook].map(([id, b]) => h('section', { class: 'bk-q-book' },
        h('div', { class: 'bk-q-book-head' }, cover({ id, title: b.title, cover: b.cover, authors: [] }, 'bk-cover bk-cover-sm'), h('b', {}, b.title), h('span', { class: 'bk-count' }, String(b.items.length))),
        h('ol', { class: 'bk-quotes' }, b.items.map((q) => h('li', {}, h('button', { type: 'button', class: `bk-q bk-q-${q.color}`, onclick: () => { closeTopOverlay(); openReader({ id, title: b.title, authors: [], format: 'epub' }, { chapter: q.chapter, mark: q.id }); } },
          h('q', {}, q.text.length > 400 ? `${q.text.slice(0, 400)}…` : q.text),
          q.note ? h('span', { class: 'bk-q-note' }, q.note) : null,
          h('span', { class: 'bk-q-where' }, [fmtDate(q.at), q.shared ? T('Friends can see the note') : null].filter(Boolean).join(' · ')))))))))];
    });
    api('/api/books/quotes').then((x) => { list = x.quotes; }).catch((e) => { err = e.message; }).finally(() => s.render());
  }

  // ---------- reading with friends, offline copies ----------

  const OFFLINE = 'lilin-reading-v1';
  const OFFLINE_KEY = 'lilin:offline:books';
  const savedOffline = () => { try { return JSON.parse(localStorage.getItem(OFFLINE_KEY)) || {}; } catch { return {}; } };
  const offlineBusy = new Map(); // book id → percent
  // Keeps the book (its chapters and pictures) on this device, so it opens without a connection (sw.js serves it).
  async function saveOffline(book, s) {
    if (!('caches' in window)) { toast(T('This browser can’t keep books offline.')); return; }
    offlineBusy.set(book.id, 0); s.render();
    try {
      const c = await caches.open(OFFLINE);
      const put = async (url) => { const r = await fetch(url, { credentials: 'same-origin' }); if (r.ok) await c.put(url, r.clone()); return r; };
      const info = await (await put(`/api/books/${book.id}`)).json();
      if (book.cover) await put(book.cover).catch(() => {});
      for (let i = 0; i < info.chapters.length; i++) {
        const r = await put(`/api/books/${book.id}/chapter/${i}`);
        const ch = await r.json();
        for (const m of String(ch.html || '').matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) {
          const r2 = resolveHref(ch.base, m[1]);
          if (r2) await put(`/api/books/${book.id}/res?p=${encodeURIComponent(r2.path)}`).catch(() => {});
        }
        offlineBusy.set(book.id, Math.round(((i + 1) / info.chapters.length) * 100));
        if (sheet === s) s.render();
      }
      const all = savedOffline();
      all[book.id] = { title: book.title, authors: book.authors || [], cover: book.cover || null, at: Date.now() };
      localStorage.setItem(OFFLINE_KEY, JSON.stringify(all));
      toast(T('{0} is on this device now: it opens without a connection.', book.title));
    } catch { toast(T('Couldn’t save it for offline. Try again with a better connection.')); }
    offlineBusy.delete(book.id);
    if (sheet === s) s.render();
  }
  async function dropOffline(book, s) {
    try {
      const c = await caches.open(OFFLINE);
      for (const req of await c.keys()) if (new RegExp(`/api/books/${book.id}(?:/|$|\\?)`).test(new URL(req.url).pathname)) await c.delete(req);
    } catch {}
    const all = savedOffline(); delete all[book.id]; localStorage.setItem(OFFLINE_KEY, JSON.stringify(all));
    if (sheet === s) s.render();
  }
  // Friends who have the book (their places) and Read with…: puts it on a friend's shelf and tells them.
  function readWith(book, s, st) {
    const pick = (person) => api(`/api/books/${book.id}/share`, jsonPost({ userId: person.id }))
      .then(() => { toast(T('{0} has it in their library now', person.name)); st.picking = false; st.people = st.people.map((x) => (x.id === person.id ? { ...x, reading: true } : x)); s.render(); })
      .catch((e) => toast(e.message));
    const readers = st.marks?.readers || [];
    return h('section', { class: 'bk-s-with bk-pad' },
      readers.length ? h('div', { class: 'bk-with-row' }, h('h3', { class: 'bk-s-label' }, T('Reading with you')),
        h('ul', { class: 'bk-with' }, readers.map((r) => h('li', {}, h('span', { class: 'bk-avatar' }, r.avatar ? h('img', { src: r.avatar, alt: '' }) : (r.name || '?')[0]),
          h('b', {}, r.name), h('span', {}, r.percent >= 99.5 ? T('finished') : T('{0} % in', Math.round(r.percent))))))) : null,
      st.people?.length ? h('button', { type: 'button', class: 'chip', 'aria-expanded': String(Boolean(st.picking)), onclick: () => { st.picking = !st.picking; s.render(); } }, T('Read with…')) : null,
      st.picking ? h('ul', { class: 'bk-with bk-with-pick' }, st.people.map((p) => h('li', {}, h('button', { type: 'button', disabled: p.reading, onclick: () => pick(p) },
        h('span', { class: 'bk-avatar' }, p.avatar ? h('img', { src: p.avatar, alt: '' }) : (p.name || '?')[0]), h('b', {}, p.name), h('span', {}, p.reading ? T('has it') : T('Send')))))) : null,
      st.picking ? h('p', { class: 'bk-note' }, T('It goes on their shelf. You’ll see each other’s place, and notes you share show up for them when they get there.')) : null);
  }

  // ---------- Discover ----------

  function discoverView() {
    const input = h('input', { class: 'bk-filter', type: 'search', enterkeyhint: 'search', name: 'q', value: query, autocomplete: 'off', 'data-keep': 'search',
      placeholder: T('Search books, authors, series'), 'aria-label': T('Search books') });
    input.addEventListener('input', () => {
      clearTimeout(searchTimer);
      const v = input.value.trim();
      if (!v) { runSearch(''); return; }
      if (v.length >= 2) searchTimer = setTimeout(() => runSearch(v), 600);
    });
    const form = h('form', { class: 'bk-disc-form', role: 'search', onsubmit: (e) => { e.preventDefault(); clearTimeout(searchTimer); input.blur(); runSearch(input.value); } },
      h('label', { class: 'bk-filter-wrap' }, svg('search'), input));
    // The reading language: Discover only shows books that exist in it, under their title in it.
    const langPick = h('label', { class: 'bk-lang', title: T('Reading language') }, svg('globe'),
      h('select', { 'aria-label': T('Reading language'), onchange: (e) => setReadLang(e.target.value) },
        h('option', { value: 'any', selected: readLang === 'any' }, T('Any language')),
        ...READ_LANGS.map(([c, name]) => h('option', { value: c, selected: readLang === c }, name))));
    const kids = [h('div', { class: 'bk-disc-bar' }, form, langPick)];
    if (query) kids.push(...searchBody());
    else if (list) kids.push(...listBody());
    else kids.push(...homeBody());
    return kids;
  }

  function setReadLang(v) {
    readLang = v;
    try { localStorage.setItem(LANG_KEY, v); } catch { /* private mode */ }
    cat.home = null; cat.err = null; cat.at = 0;
    if (list) { Object.assign(list, { items: [], page: 0, more: true, error: null, busy: false }); loadList(); }
    if (query) { const q = query; query = ''; runSearch(q); } else render();
    loadHome(true);
  }

  function poster(c) {
    return h('button', { type: 'button', class: 'mg-poster bk-poster', title: c.title, onclick: () => openWork(c) },
      cover(c),
      c.inLibrary ? h('b', { class: 'mg-badge' }, T('In library')) : null,
      h('span', { class: 'mg-poster-title' }, c.title),
      h('span', { class: 'mg-poster-sub' }, [stars(c), c.authors?.[0]].filter(Boolean).join(' · ') || ' '));
  }
  function railOf(title, ul, onAll = null) {
    const all = onAll ? h('button', { type: 'button', class: 'see-all', onclick: onAll }, T('See all')) : null;
    if (carousel) return carousel(title, ul, all);
    return h('section', { class: 'mg-row' }, h('h3', { class: 'mg-h3' }, title, all), ul);
  }
  const rail = (title, items, onAll = null) => railOf(title, h('ul', { class: 'shelf-items mg-rail', tabindex: '0', 'aria-label': title }, items.map((c) => h('li', {}, poster(c)))), onAll);

  function heroOf(items) {
    const track = h('div', { class: 'mg-hero-track' }, items.map((c, i) => h('article', { class: 'mg-hero-slide', 'aria-label': c.title },
      c.cover ? h('img', { class: 'mg-hero-bg', src: c.cover, alt: '', loading: i ? 'lazy' : 'eager', decoding: 'async' }) : null,
      h('div', { class: 'mg-hero-inner' },
        h('button', { type: 'button', class: 'mg-hero-cover', onclick: () => openWork(c), 'aria-label': c.title }, cover(c, 'bk-cover bk-cover-lg')),
        h('div', { class: 'mg-hero-text' },
          h('p', { class: 'mg-kicker' }, [`#${i + 1} · ${T('Trending this week')}`, stars(c)].filter(Boolean).join(' · ')),
          h('h3', { class: 'mg-hero-title' }, c.title),
          c.authors?.length ? h('p', { class: 'mg-hero-latest' }, authorLine(c), c.year ? h('span', {}, ` · ${c.year}`) : null) : null,
          c.description ? h('p', { class: 'mg-hero-desc' }, c.description) : null,
          h('div', { class: 'mg-actions' },
            h('button', { type: 'button', class: 'btn-primary', onclick: () => openWork(c) }, c.inLibrary ? T('Read') : T('View'))))))));
    const step = (d) => track.scrollBy({ left: d * track.clientWidth, behavior: 'smooth' });
    return h('section', { class: 'mg-hero bk-hero', 'aria-label': T('Trending this week') }, track,
      h('button', { type: 'button', class: 'mg-hero-nav prev', 'aria-label': T('Previous'), onclick: () => step(-1) }, svg('prev')),
      h('button', { type: 'button', class: 'mg-hero-nav next', 'aria-label': T('Next'), onclick: () => step(1) }, svg('next')));
  }
  function genreStrip(genres) {
    const shown = genresOpen ? genres : genres.slice(0, 10);
    return h('nav', { class: 'mg-genres-nav', 'aria-label': T('Genres') },
      shown.map((g) => h('button', { type: 'button', class: 'mg-gchip', onclick: () => openList({ genre: g.id, title: g.name }) }, T(g.name))),
      genres.length > 10 ? h('button', { type: 'button', class: 'mg-gchip more', 'aria-expanded': String(genresOpen), onclick: () => { genresOpen = !genresOpen; render(); } },
        genresOpen ? T('Fewer') : T('More genres')) : null);
  }

  // The front page: blocks side by side, each its own shape, not one row under the other. The week's cover books
  // with the all-time chart beside them; trending as a lead book and a grid with the genre menu beside it; a genre
  // shelf with its tabs down the side; and three short lists (series to start, quick reads, older books).
  function homeBody() {
    const d = cat.home;
    if (!d) {
      if (cat.err) return [h('div', { class: 'bk-empty' }, h('p', {}, cat.err), h('button', { type: 'button', class: 'chip', onclick: () => loadHome(true) }, T('Try again')))];
      if (!cat.busy) loadHome();
      return [h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }), patience(WAIT.home(), cat.since || Date.now())), h('div', { class: 'mg-skel-hero' })];
    }
    const out = [];
    if (d.hero.length || d.top.length) out.push(h('div', { class: 'bk-front' }, d.hero.length ? heroOf(d.hero) : null, d.top.length ? chartOf(d.top) : null));
    const shown = new Set(d.hero.map((c) => c.id));
    const trend = d.trending.filter((c) => !shown.has(c.id));
    if (trend.length >= 3) out.push(h('div', { class: 'bk-split' }, trendingOf(trend), genreMenu(d.genres)));
    else out.push(genreStrip(d.genres));
    if (d.rows.length) out.push(genreShelf(d.rows));
    const lists = quickLists(d);
    if (lists) out.push(lists);
    out.push(h('p', { class: 'bk-note bk-credit' }, T('Covers, ratings and charts from Open Library.')));
    return out;
  }

  const blockHead = (kicker, title, extra = null) => h('div', { class: 'bk-block-head' },
    h('div', {}, kicker ? h('p', { class: 'bk-kicker' }, kicker) : null, h('h3', { class: 'bk-block-title' }, title)), extra);
  const ratingLine = (c) => (c.rating ? [`★ ${c.rating.toFixed(1)}`, c.ratings >= 5 ? T('{0} ratings', count(c.ratings)) : null].filter(Boolean).join(' · ') : null);

  // Top 10 of all time as a ranked list beside the cover books (the first three with their covers).
  function chartOf(items) {
    return h('aside', { class: 'bk-chart', 'aria-label': T('Most read of all time') },
      blockHead(T('Top 10'), T('Most read of all time')),
      h('ol', { class: 'bk-chart-list' }, items.slice(0, 10).map((c, i) => h('li', {},
        h('button', { type: 'button', class: `bk-chart-row${i < 3 ? ' is-top' : ''}`, onclick: () => openWork(c) },
          h('b', { class: 'bk-rank' }, String(i + 1)),
          i < 3 ? cover(c, 'bk-cover bk-cover-xs') : null,
          h('span', { class: 'bk-chart-text' },
            h('span', { class: 'bk-chart-title' }, c.title),
            h('span', { class: 'bk-chart-by' }, [c.authors?.[0], i < 3 && c.readers ? T('{0} readers', count(c.readers)) : null].filter(Boolean).join(' · ') || ' ')),
          c.inLibrary ? h('span', { class: 'bk-have', title: T('In library'), 'aria-label': T('In library') }, svg('check')) : null)))));
  }

  // Trending: the best rated of the week as a big card (its blurb fills in when it comes), the rest as a grid.
  const blurbs = new Map();
  function trendingOf(items) {
    const rated = items.filter((c) => c.rating && c.ratings >= 10).sort((a, b) => b.rating - a.rating)[0];
    const lead = rated || items[0];
    const rest = items.filter((c) => c !== lead).slice(0, 8);
    const desc = h('p', { class: 'bk-lead-desc' }, blurbs.get(lead.id) || '');
    if (!blurbs.has(lead.id)) {
      blurbs.set(lead.id, '');
      api(`/api/books/catalogue/book?id=${encodeURIComponent(lead.id)}&${lq()}`).then((x) => {
        const t = String(x.book?.description || '').replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1').replace(/[*_]{1,2}([^*_\n]+)[*_]{1,2}/g, '$1').trim();
        blurbs.set(lead.id, t);
        document.querySelectorAll(`.bk-lead[data-id="${CSS.escape(lead.id)}"] .bk-lead-desc`).forEach((p) => { p.textContent = t; });
      }).catch(() => {});
    }
    const facts = [lead.year, lead.pages ? T('{0} pages', lead.pages) : null, lead.series].filter(Boolean);
    return h('section', { class: 'bk-trend', 'aria-label': T('Trending this week') },
      blockHead(T('This week'), T('Trending this week')),
      h('article', { class: 'bk-lead', 'data-id': lead.id, style: `--bk-hue:${hueOf(lead.title)}` },
        h('button', { type: 'button', class: 'bk-lead-art', onclick: () => openWork(lead), 'aria-label': lead.title }, cover(lead, 'bk-cover bk-cover-lg')),
        h('div', { class: 'bk-lead-body' },
          h('p', { class: 'bk-kicker' }, rated ? T('Best rated this week') : T('Most read this week')),
          h('h3', { class: 'bk-lead-title' }, lead.title),
          lead.authors?.length ? h('p', { class: 'bk-lead-by' }, authorLine(lead)) : null,
          ratingLine(lead) ? h('p', { class: 'bk-lead-rating' }, ratingLine(lead)) : null,
          desc,
          facts.length ? h('p', { class: 'bk-lead-facts' }, facts.map((x) => h('span', {}, String(x)))) : null,
          h('div', { class: 'bk-row' }, h('button', { type: 'button', class: 'btn-primary', onclick: () => openWork(lead) }, lead.inLibrary ? T('Read') : T('View'))))),
      h('div', { class: 'mg-grid bk-trend-grid' }, rest.map(poster)));
  }

  // Every genre, as a menu down the side (chips on a phone).
  function genreMenu(genres) {
    return h('aside', { class: 'bk-gmenu', 'aria-label': T('Genres') },
      blockHead(null, T('Genres')),
      h('ul', {}, genres.map((g) => h('li', {}, h('button', { type: 'button', class: 'bk-gmenu-item', onclick: () => openList({ genre: g.id, title: g.name }) },
        h('span', {}, T(g.name)), svg('next'))))));
  }

  // The front page's genres as one shelf with tabs down the side; a tab swaps the books in place.
  let shelfGenre = null;
  function genreShelf(rows) {
    const r = rows.find((x) => x.id === shelfGenre) || rows[0];
    const el = h('section', { class: 'bk-shelf', 'aria-label': T('Shelves by genre') },
      h('div', { class: 'bk-shelf-tabs', role: 'tablist', 'aria-label': T('Shelves by genre') },
        h('p', { class: 'bk-kicker' }, T('Shelves by genre')),
        rows.map((x) => h('button', {
          type: 'button', role: 'tab', class: 'bk-shelf-tab', 'aria-selected': String(x === r),
          onclick: () => { if (x === r) return; shelfGenre = x.id; el.replaceWith(genreShelf(rows)); },
        }, h('span', {}, T(x.title)), h('img', { src: x.items.find((c) => c.cover)?.cover || '', alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => e.target.remove() })))),
      h('div', { class: 'bk-shelf-body', role: 'tabpanel' },
        h('div', { class: 'bk-block-head' },
          h('h3', { class: 'bk-block-title' }, T('Most read in {0}', T(r.title).toLowerCase())),
          h('button', { type: 'button', class: 'see-all', onclick: () => openList({ genre: r.id, title: r.title }) }, T('See all'))),
        h('div', { class: 'mg-grid bk-shelf-grid' }, r.items.slice(0, 10).map(poster))));
    return el;
  }

  // Three short lists picked out of everything on the page.
  function quickLists(d) {
    const seen = new Set(), pool = [];
    for (const c of [...d.trending, ...d.top, ...d.rows.flatMap((r) => r.items)]) if (!seen.has(c.id)) { seen.add(c.id); pool.push(c); }
    const best = (a, b) => (b.rating || 0) - (a.rating || 0);
    const lists = [
      [T('Series to start'), T('Book one, more waiting'), pool.filter((c) => c.series && c.seriesPos === 1).sort(best), (c) => c.series],
      [T('Quick reads'), T('Under 250 pages'), pool.filter((c) => c.pages && c.pages < 250).sort(best), (c) => T('{0} pages', c.pages)],
      [T('Stood the test of time'), T('Written before 1960'), pool.filter((c) => c.year && c.year < 1960).sort(best), (c) => String(c.year)],
    ].filter(([, , items]) => items.length >= 3);
    if (!lists.length) return null;
    return h('div', { class: 'bk-lists' }, lists.map(([title, kicker, items, meta]) => h('section', { class: 'bk-list', 'aria-label': title },
      blockHead(kicker, title),
      h('ol', {}, items.slice(0, 5).map((c) => h('li', {}, h('button', { type: 'button', class: 'bk-list-row', onclick: () => openWork(c) },
        cover(c, 'bk-cover bk-cover-xs'),
        h('span', { class: 'bk-chart-text' },
          h('span', { class: 'bk-chart-title' }, c.title),
          h('span', { class: 'bk-chart-by' }, c.authors?.[0] || ' '),
          h('span', { class: 'bk-list-meta' }, [meta(c), c.rating ? `★ ${c.rating.toFixed(1)}` : null].filter(Boolean).join(' · '))))))))));
  }

  function searchBody() {
    if (searchErr) return [h('div', { class: 'bk-empty' }, h('p', {}, searchErr), h('button', { type: 'button', class: 'chip', onclick: () => { const q = query; query = ''; runSearch(q); } }, T('Try again')))];
    if (!results) return [h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }), patience(WAIT.search(), searchSince || Date.now()))];
    if (!results.items.length) return [h('div', { class: 'bk-empty' }, h('h3', {}, T('Nothing found')), h('p', {}, T('Nothing found for “{0}”.', query)))];
    return [h('section', { class: 'bk-section' },
      h('h3', { class: 'bk-h3' }, T('Results for “{0}”', query)),
      h('div', { class: 'mg-grid bk-disc-grid' }, results.items.map(poster)),
      results.more ? h('div', { class: 'bk-more' }, h('button', { type: 'button', class: 'chip', disabled: searching, onclick: moreResults }, searching ? T('Loading…') : T('Show more'))) : null)];
  }

  // A genre's See all: sorted by most popular, trending or top rated, more as you scroll.
  function openList(spec) {
    const y = window.scrollY;
    const L = { ...spec, sort: 'popular', items: [], page: 0, more: true, busy: false, error: null };
    list = L;
    pushOverlay(() => { if (list === L) { list = null; listIO?.disconnect(); render(); requestAnimationFrame(() => window.scrollTo({ top: y })); } });
    render();
    window.scrollTo({ top: 0 });
    loadList();
  }
  async function loadList() {
    const L = list;
    if (!L || L.busy || !L.more) return;
    L.busy = true; render();
    const page = L.page + 1, s = L.sort;
    try {
      const r = await api(`/api/books/catalogue/genre?id=${encodeURIComponent(L.genre)}&sort=${s}&page=${page}&${lq()}`);
      if (list !== L || L.sort !== s) return;
      const seen = new Set(L.items.map((c) => c.id));
      L.items.push(...r.items.filter((c) => !seen.has(c.id)));
      L.page = page; L.more = Boolean(r.more && r.items.length); L.error = null;
    } catch (e) { if (list === L) L.error = e.message; }
    finally { L.busy = false; if (list === L && active) render(); }
  }
  function listBody() {
    const L = list;
    listIO?.disconnect();
    const kids = [h('div', { class: 'mg-list-head' },
      h('button', { type: 'button', class: 'back-link mg-back', onclick: () => closeTopOverlay() }, T('Discover')),
      h('h2', { class: 'mg-list-title' }, T(L.title)),
      h('div', { class: 'mg-chips', role: 'group', 'aria-label': T('Sort') },
        [['popular', T('Most popular')], ['trending', T('Trending')], ['rated', T('Top rated')]].map(([v, label]) => h('button', {
          type: 'button', class: 'mg-chip small', 'aria-pressed': String(L.sort === v),
          onclick: () => { if (L.sort === v) return; Object.assign(L, { sort: v, items: [], page: 0, more: true, error: null, busy: false }); loadList(); },
        }, label))))];
    if (L.items.length) kids.push(h('div', { class: 'mg-grid bk-disc-grid' }, L.items.map(poster)));
    if (L.error) kids.push(h('div', { class: 'bk-empty' }, h('p', {}, L.error), h('button', { type: 'button', class: 'chip', onclick: () => { L.error = null; loadList(); } }, T('Try again'))));
    else if (L.busy) kids.push(h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }), T('Loading…')));
    else if (!L.items.length) kids.push(h('div', { class: 'bk-empty' }, h('p', {}, T('Nothing here yet.'))));
    else if (L.more) {
      const more = h('button', { type: 'button', class: 'chip mg-more', onclick: () => loadList() }, T('Show more'));
      listIO = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { listIO.disconnect(); loadList(); } }, { rootMargin: '600px 0px' });
      requestAnimationFrame(() => { if (more.isConnected) listIO.observe(more); });
      kids.push(h('div', { class: 'bk-more' }, more));
    }
    return kids;
  }

  // ---------- sheets ----------

  // Lilin's own yes/no box (the browser's confirm() shows the site's address and looks out of place).
  function askSure({ title, text = '', ok, danger = false }) {
    return new Promise((resolve) => {
      let done = false;
      const prev = document.activeElement;
      const finish = (v) => {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        wrap.classList.add('is-closing');
        setTimeout(() => wrap.remove(), 160);
        prev?.focus?.();
        resolve(v);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
        else if (e.key === 'Tab') { const b = [...wrap.querySelectorAll('button')]; const i = b.indexOf(document.activeElement); e.preventDefault(); b[(i + (e.shiftKey ? -1 : 1) + b.length) % b.length].focus(); }
      };
      const no = h('button', { type: 'button', class: 'chip', onclick: () => finish(false) }, T('Cancel'));
      const yes = h('button', { type: 'button', class: `chip primary${danger ? ' bk-ask-danger' : ''}`, onclick: () => finish(true) }, danger ? svg('trash') : null, ok);
      const wrap = h('div', { class: 'bk-ask-wrap', onclick: (e) => { if (e.target === wrap) finish(false); } },
        h('div', { class: 'bk-ask', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
          h('h3', { class: 'bk-ask-title' }, title),
          text ? h('p', { class: 'bk-ask-text' }, text) : null,
          h('div', { class: 'bk-ask-btns' }, no, yes)));
      document.body.append(wrap);
      document.addEventListener('keydown', onKey, true);
      requestAnimationFrame(() => (danger ? no : yes).focus());
    });
  }

  function openSheet(build) {
    closeSheetNow();
    const el = h('div', { class: 'bk-sheet', role: 'dialog', 'aria-modal': 'true' });
    const s = { el, render: null };
    sheet = s;
    document.body.append(el);
    document.documentElement.classList.add('bk-lock');
    pushOverlay(() => { if (sheet === s) closeSheetNow(); });
    s.render = () => { if (sheet === s) el.replaceChildren(h('div', { class: 'bk-sheet-inner' }, build(s))); };
    s.render();
    return s;
  }
  function closeSheetNow() {
    sheet?.el.remove();
    sheet = null;
    if (!reader) document.documentElement.classList.remove('bk-lock');
  }
  // Rating and series under the author.
  const metaLine = (b) => {
    const bits = [
      b.rating ? h('span', { class: 'bk-stars' }, stars(b), b.ratings ? h('i', {}, ` · ${T('{0} ratings', count(b.ratings))}`) : null) : null,
      b.series ? h('span', {}, b.seriesPos != null ? T('{0}, book {1}', b.series, b.seriesPos) : b.series) : null,
    ].filter(Boolean);
    return bits.length ? h('p', { class: 'bk-s-meta' }, bits) : null;
  };
  // What the copy is, before anyone downloads it: PDFs don't get the reader's text size or themes.
  const FORMAT_NOTES = { epub: ['EPUB', 'Opens in Lilin’s reader'], txt: ['TXT', 'Opens in Lilin’s reader'], pdf: ['PDF', 'Opens in the PDF viewer: no text size or themes'] };
  const formatLine = (format) => {
    const f = FORMAT_NOTES[String(format || '').toLowerCase()];
    return f ? h('p', { class: `bk-note bk-fmt-line${format === 'pdf' ? ' is-pdf' : ''}` }, h('span', { class: 'bk-fmt' }, f[0]), T(f[1])) : null;
  };
  const sheetTop = (b, kicker, actions, below = null) => h('div', { class: 'bk-s-top', style: `--bk-hue:${hueOf(b.title)}` },
    b.cover ? h('img', { class: 'bk-s-bg', src: b.cover, alt: '', decoding: 'async' }) : null,
    h('button', { type: 'button', class: 'bk-sheet-close', 'aria-label': T('Close'), onclick: () => closeTopOverlay() }, svg('back')),
    h('div', { class: 'bk-s-hero' },
      cover(b, 'bk-cover bk-cover-lg'),
      h('div', { class: 'bk-s-info' },
        kicker ? h('p', { class: 'bk-kicker' }, kicker) : null,
        h('h2', { class: 'bk-s-title' }, b.title),
        b.authors?.length ? h('p', { class: 'bk-s-by' }, authorLine(b)) : null,
        metaLine(b),
        actions,
        below)));
  // Blurbs from catalogues often carry Markdown: *italic*, **bold**, [links](…). Shown as text, never as HTML.
  const richText = (text) => String(text).replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1').split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|_[^_\n]+_)/)
    .map((part) => /^\*\*.+\*\*$/.test(part) ? h('strong', {}, part.slice(2, -2))
      : /^(\*|_).+(\*|_)$/.test(part) && part.length > 2 ? h('em', {}, part.slice(1, -1)) : part);
  // The blurb, cut at a few lines with a More only when there really is more (measured once it's on the page).
  const descBlock = (text, cls = '') => {
    if (!text) return null;
    const p = h('p', { class: 'bk-desc clamp' }, richText(text));
    const more = h('button', { type: 'button', class: 'bk-link bk-more', hidden: true, 'aria-expanded': 'false', onclick: () => {
      const open = p.classList.toggle('clamp') === false;
      p.classList.toggle('is-cut', !open);
      more.setAttribute('aria-expanded', String(open));
      more.firstChild.textContent = open ? T('Less') : T('More');
    } }, h('span', {}, T('More')), h('i', { 'aria-hidden': 'true' }));
    const check = () => {
      if (!p.isConnected) return;
      const cut = p.scrollHeight - p.clientHeight > 4;
      if (cut) { more.hidden = false; p.classList.add('is-cut'); } else p.classList.remove('clamp');
    };
    requestAnimationFrame(() => requestAnimationFrame(check));
    return h('div', { class: `bk-desc-wrap ${cls}`.trim() }, p, more);
  };

  // A book in the library: what it is, Read / Continue, its contents, download, delete.
  function openBook(b) {
    let d = null, err = null;
    const st = { marks: null, people: [], picking: false };
    const s = openSheet(() => {
      const book = d || b;
      const p = book.progress;
      const kicker = null;
      const read = book.broken ? h('p', { class: 'bk-note' }, T('Lilin couldn’t read this file. Download it to open it elsewhere.'))
        : h('button', { type: 'button', class: 'chip primary', onclick: () => openReader(book) }, book.format === 'pdf' ? T('Open') : p && p.percent >= 1 && !p.done ? T('Continue · {0} %', Math.round(p.percent)) : p?.done ? T('Read again') : T('Read'));
      const actions = h('div', { class: 'bk-row' }, read,
        h('a', { class: 'chip', href: `/api/books/${book.id}/file?download=1`, download: '' }, svg('download'), T('Download')),
        book.format !== 'pdf' && !book.broken ? (offlineBusy.has(book.id)
          ? h('span', { class: 'chip bk-busy' }, h('span', { class: 'bk-spin' }), T('Saving {0} %', offlineBusy.get(book.id)))
          : savedOffline()[book.id]
            ? h('button', { type: 'button', class: 'chip on', title: T('Remove the offline copy'), onclick: () => dropOffline(book, s) }, svg('check'), T('On this device'))
            : h('button', { type: 'button', class: 'chip', onclick: () => saveOffline(book, s) }, svg('download'), T('Keep offline'))) : null,
        d?.canDelete ? h('button', { type: 'button', class: 'chip bk-danger', onclick: () => del(book) }, svg('trash'), T('Remove')) : null);
      // Where you are, right under Continue (the header, not a line of its own further down).
      const where = p && p.percent >= 1 ? h('div', { class: 'bk-s-progress' }, bar(p.percent), p.done ? T('Finished') : T('{0} % read', Math.round(p.percent))) : null;
      const kids = [sheetTop(book, kicker, actions, where)];
      if (err) kids.push(h('p', { class: 'bk-note bk-pad' }, err));
      else if (!d) kids.push(h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' })));
      else {
        // About on the left (blurb + the file's facts), contents beside it on wide screens (under it on phones).
        const facts = [
          [T('Format'), book.format?.toUpperCase()],
          [book.format === 'pdf' ? T('Pages') : T('Chapters'), book.parts || null],
          [T('Size'), bytes(book.size)],
          [T('Added'), fmtDate(d.added)],
        ].filter(([, v]) => v);
        const about = h('section', { class: 'bk-s-about' },
          d.description ? h('h3', { class: 'bk-s-label' }, T('About this book')) : null,
          descBlock(d.description),
          h('dl', { class: 'bk-s-facts' }, facts.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, String(v))))));
        const here = p && !p.done && p.percent >= 1 ? p.chapter : null;
        const toc = d.contents.length ? h('section', { class: 'bk-s-contents' },
          h('h3', { class: 'bk-s-label' }, T('Contents'), h('span', { class: 'bk-count' }, String(d.contents.length))),
          h('ol', { class: 'bk-toc bk-s-toc' }, d.contents.map((c, i) => h('li', {}, h('button', {
            type: 'button', class: here === c.chapter ? 'is-here' : null, 'aria-current': here === c.chapter ? 'true' : null,
            onclick: () => openReader(d, { chapter: c.chapter, frag: c.frag }),
          }, h('span', { class: 'bk-toc-n' }, String(i + 1).padStart(2, '0')), h('span', { class: 'bk-toc-t' }, c.label),
            here === c.chapter ? h('span', { class: 'bk-toc-here' }, T('You’re here')) : null))))) : null;
        kids.push(readWith(book, s, st));
        kids.push(h('div', { class: `bk-s-body bk-pad${toc ? '' : ' is-single'}` }, about, toc));
      }
      return kids;
    });
    api(`/api/books/${b.id}`).then((x) => { d = x; }).catch((e) => { err = e.message; }).finally(() => s.render());
    if (b.format !== 'pdf') {
      api(`/api/books/${b.id}/marks`).then((x) => { st.marks = x; s.render(); }).catch(() => {});
      api(`/api/books/${b.id}/friends`).then((x) => { st.people = x.people; s.render(); }).catch(() => {});
    }
  }
  async function del(book) {
    // Your library only: the file stays on the server while anyone else has the book in theirs.
    if (!(await askSure({ title: T('Remove {0} from your library?', book.title), text: T('Your place in it goes too. Nobody else’s library changes.'), ok: T('Remove'), danger: true }))) return;
    try {
      await api(`/api/books/${book.id}/delete`, jsonPost({}));
      toast(T('Removed {0} from your library', book.title));
      closeTopOverlay();
      load(true);
    } catch (e) { toast(e.message); }
  }

  // A Discover book: blurb, rating, its series, and Read now / Add to library once the book source has a copy.
  function openWork(c) {
    let d = null, err = null, busy = false;
    let copy, copyErr = null, source = null; // copy: undefined while looking, null when there's none
    const lookSince = Date.now();
    let busySince = 0;
    const add = async (thenRead) => {
      busy = true; busySince = Date.now(); s.render();
      try {
        const r = await api('/api/books/catalogue/add', jsonPost({ id: c.id, lang: readLang }));
        c.inLibrary = r.book.id; if (d) d.inLibrary = r.book.id;
        toast(T('Added {0} to the library', r.book.title));
        load(true);
        if (cat.home) for (const x of [...cat.home.hero, ...cat.home.top, ...cat.home.trending, ...cat.home.rows.flatMap((row) => row.items)]) if (x.id === c.id) x.inLibrary = r.book.id;
        if (thenRead) { closeTopOverlay(); setTimeout(() => openReader(r.book), 50); return; }
      } catch (e) { toast(e.message); }
      busy = false; s.render();
    };
    const s = openSheet(() => {
      const book = d ? { ...c, ...d, cover: c.cover || d.cover } : c;
      const kicker = [book.year, book.pages ? T('{0} pages', book.pages) : null, book.readers ? T('{0} readers', count(book.readers)) : null].filter(Boolean).join(' · ');
      let actions;
      if (book.inLibrary) actions = h('div', { class: 'bk-row' }, h('button', { type: 'button', class: 'chip primary', onclick: () => { closeTopOverlay(); const own = lib?.books.find((b) => b.id === book.inLibrary); setTimeout(() => openReader(own || { id: book.inLibrary, title: book.title, authors: book.authors }), 50); } }, T('Read')), h('span', { class: 'bk-note' }, svg('check'), T('In your library')));
      else if (copy === undefined) actions = h('p', { class: 'bk-note bk-looking' }, h('span', { class: 'bk-spin bk-spin-sm' }), patience(WAIT.copy(sourceLabel(source)), lookSince));
      else if (copy && lib?.canUpload) actions = h('div', {},
        h('div', { class: 'bk-row' },
          h('button', { type: 'button', class: 'chip primary', disabled: busy, onclick: () => add(true) }, busy ? T('Getting the book…') : T('Read now')),
          h('button', { type: 'button', class: 'chip', disabled: busy, onclick: () => add(false) }, svg('plus'), T('Add to library'))),
        formatLine(copy.format));
      else if (copy) actions = h('div', {}, h('p', { class: 'bk-note' }, T('Ask an owner to add it to the library.')), formatLine(copy.format));
      else actions = h('p', { class: 'bk-note' }, copyErr || T('No copy of this book in {0} right now.', sourceLabel(source)));
      const kids = [sheetTop(book, kicker, actions)];
      if (busy) kids.push(h('p', { class: 'bk-note bk-pad bk-looking' }, h('span', { class: 'bk-spin bk-spin-sm' }), patience(WAIT.fetch(), busySince)));
      if (err) kids.push(h('p', { class: 'bk-note bk-pad' }, err));
      else if (!d) kids.push(h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' })));
      else {
        kids.push(descBlock(d.description));
        if (d.subjects?.length) kids.push(h('div', { class: 'bk-pad bk-tags' }, d.subjects.map((t) => h('span', { class: 'bk-tag' }, t))));
        const others = (d.seriesBooks || []).filter((x) => x.id !== c.id);
        if (others.length) {
          kids.push(h('section', { class: 'bk-pad bk-s-series' },
            h('h3', { class: 'bk-h3' }, T('More in {0}', d.series)),
            h('div', { class: 'bk-s-row' }, d.seriesBooks.map((x) => h('button', { type: 'button', class: `mg-poster bk-poster${x.id === c.id ? ' is-here' : ''}`, disabled: x.id === c.id, onclick: () => openWork(x) },
              h('span', { class: 'bk-card-art' }, cover(x), x.seriesPos != null ? h('b', { class: 'bk-pos' }, `#${x.seriesPos}`) : null),
              h('span', { class: 'mg-poster-title' }, x.title),
              h('span', { class: 'mg-poster-sub' }, [stars(x), x.year].filter(Boolean).join(' · ') || ' '))))));
        }
      }
      return kids;
    });
    api(`/api/books/catalogue/book?id=${encodeURIComponent(c.id)}&${lq()}`).then((x) => { d = x.book; if (d.inLibrary) c.inLibrary = d.inLibrary; }).catch((e) => { err = e.message; }).finally(() => s.render());
    if (!c.inLibrary) {
      api(`/api/books/catalogue/copy?id=${encodeURIComponent(c.id)}&${lq()}`).then((x) => { copy = x.copy; source = x.source; })
        .catch((e) => { copy = null; copyErr = e.message; }).finally(() => s.render());
    }
  }

  // ---------- the reader ----------

  function openReader(book, at = null) {
    // Not sure what the file is (a Discover card): ask first, PDFs need the PDF viewer.
    if (!book.format) { api(`/api/books/${book.id}`).then((b) => openReader({ ...book, ...b }, at)).catch((e) => toast(e.message)); return; }
    if (reader) reader.close();
    const el = h('div', { class: 'bk-reader', role: 'dialog', 'aria-modal': 'true', 'aria-label': book.title || T('Reader') });
    document.body.append(el);
    document.documentElement.classList.add('bk-lock');
    // r stays the same object if an EPUB guess turns out to be a PDF (the reader hands over to the PDF viewer).
    let inner = null;
    const r = { close: () => inner.close() };
    inner = book.format === 'pdf' ? pdfReader(el, book) : createReader(el, book, at, { h, api, jsonPost, toast, closeTopOverlay, onClose: () => closeReaderNow(el), onPdf: (info) => { inner = pdfReader(el, info); } });
    reader = r;
    pushOverlay(() => { if (reader === r) r.close(); });
  }
  function closeReaderNow(el) {
    el.remove(); reader = null;
    if (!sheet) document.documentElement.classList.remove('bk-lock');
    load(true);
  }

  // PDFs: the browser's own viewer (and a button to open it full size, which phones handle better).
  function pdfReader(el, book) {
    const url = `/api/books/${book.id}/file`;
    el.classList.add('bk-r-pdf');
    el.append(
      h('div', { class: 'bk-r-bar' },
        h('button', { type: 'button', class: 'bk-r-btn', 'aria-label': T('Close'), onclick: () => closeTopOverlay() }, svg('back')),
        h('div', { class: 'bk-r-title' }, h('b', {}, book.title), h('span', {}, authorLine(book))),
        h('a', { class: 'bk-r-btn', href: url, target: '_blank', rel: 'noopener', 'aria-label': T('Open in a new tab'), title: T('Open in a new tab') }, svg('out'))),
      h('iframe', { class: 'bk-r-frame', src: url, title: book.title }));
    api(`/api/books/${book.id}/progress`, jsonPost({ chapter: 0, pos: 0, percent: 0 })).catch(() => {});
    return { close: () => closeReaderNow(el) };
  }

  // Refreshed with a book open: open it again at the same spot.
  function reopen() {
    let o = null;
    try { o = JSON.parse(sessionStorage.getItem('lilin:books:open')); } catch {}
    if (o?.id && !reader) openReader({ id: o.id, title: '', authors: [] }, { chapter: o.chapter, pos: o.pos });
  }

  return {
    setActive(on) {
      active = on;
      if (!on) return;
      render();
      load();
      if (tab === 'discover') loadHome(); // the catalogue's front page; nothing is searched until someone types
      reopen();
    },
  };
}
