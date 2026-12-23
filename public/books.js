// Books: the Books tab. Your library (everything in the server's Books folder; a series folds into one card),
// Continue reading, Discover (Open Library's catalogue: trending, Top 10, genres, search, with real covers and
// ratings; the file comes from the server's book source) and the reader: one chapter at a time, scrolled,
// with contents, font size, serif or sans and dark, sepia or light paper. Everyone's place is saved on the server.
// Server side: src/books.js (/api/books/*), sources in src/book-sources.js. docs/books.md.
//
// app.js passes in its helpers; this file owns its own DOM and state. The book sheet and the reader are overlays
// (pushOverlay), so Back closes them like any other sheet.
import { T, locale } from './i18n.js';
import { contentsItems, contentsKinds, firstSection } from './book-contents.js';
export { contentsKinds } from './book-contents.js';
import { localDay, openingAt, readingAgain } from './reading-time.js';
import { readingCard as card, yearTop, biggestDay } from './reading-card.js';
import { viewingAs } from './view-as.js';
import { isAway, offline } from './books-offline.js';

const SVG = {
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>',
  upload: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15.5V4M7 9l5-5 5 5M5 19.5h14"/></svg>',
  download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11.5M7 10.5l5 5 5-5M5 19.5h14"/></svg>',
  book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.6v.1"/></svg>',
  undo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4.5 9.5 9 5"/><path d="M4.5 9.5H14a5.5 5.5 0 0 1 0 11h-3"/></svg>',
  restart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9"/><path d="M4.5 4.5V9H9"/></svg>',
  md: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M6.5 15V9l2.5 3 2.5-3v6M15.5 9v6M13.5 13l2 2 2-2"/></svg>',
  list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.5" cy="6.5" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="17.5" r="1" fill="currentColor"/></svg>',
  type: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 18.5 8 6l4.5 12.5M5.2 14h5.6M14.5 18.5l3-8 3 8M15.4 16h4.2"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  out: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  globe: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.1 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.1-3.6-8.5s1.2-6.2 3.6-8.5Z"/></svg>',
  device: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="3" width="11" height="18" rx="2"/><path d="M12 7.5v6M9.5 11.2l2.5 2.5 2.5-2.5M10.5 17.8h3"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
};
const svg = (name, cls = 'bk-ico') => { const s = document.createElement('span'); s.className = cls; s.innerHTML = SVG[name]; return s; };

// ---------- pure helpers (tests/books.test.mjs) ----------

// The reader (book-reader.js, as big as this file) loads on its own: quietly while the Books tab shows, else with the
// first book opened.
let createReader = null;
const loadReader = async () => (createReader ||= (await import('./book-reader.js')).createReader);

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

// "les miserables bronte" finds "Les Misérables" and "Brontë": every word, in any order, accents and quotes aside.
const searchable = (s) => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').replace(/['\u2018\u2019\u02bc]/g, '').toLowerCase();
export function matchesFilter(book, filter) {
  const words = searchable(filter).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const hay = searchable([book.title, ...(book.authors || []), book.series].filter(Boolean).join(' ')).replace(/[^\p{L}\p{N}]+/gu, ' ');
  return words.every((w) => hay.includes(w));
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

export function createBooks({ h, emptyPage, api, jsonPost, toast, root, pushOverlay, closeTopOverlay, openProfile = null, me = () => null, searchEverything = null }) {
  let active = false;
  let lib = null;            // /api/books/library
  let libErr = null;
  let loading = null;
  let loadedAt = 0;
  let tab = localStorage.getItem(TAB_KEY) === 'discover' ? 'discover' : 'library';
  let sort = ['recent', 'title', 'author'].includes(localStorage.getItem(SORT_KEY)) ? localStorage.getItem(SORT_KEY) : 'recent';
  let filter = '';
  let openSeriesKey = null;  // a series opened from the library grid
  let shelfPick = 'all';     // the library's shelf: all | reading | unread | done
  const CONT_MAX = 6;         // Continue reading shows this many until Show all
  let contAll = false;
  const uploads = [];        // { name, pct, error } (files dropped on the tab)
  const getting = new Map(); // books on their way in from Discover: catalogue id → { title, since, read }
  // Discover: Open Library's catalogue (src/book-catalogue.js). Nothing is searched until someone types.
  const cat = { home: null, err: null, busy: false, at: 0, since: 0 };
  let query = '', results = null, searching = false, searchErr = null, searchTimer = null, searchSince = 0;
  let topSearch = null;      // searched from the app's own box: { back: the tab to return to when that's emptied }
  let typed = '';            // the search box as typed (query is what was last searched for): a redraw keeps every letter
  let searchNo = 0;          // counts searches: an answer to an older one (another word, another language) is dropped
  let list = null;           // a genre's See all: { genre, title, sort, items, page, more, busy, error }
  let listIO = null;
  let genresOpen = false;
  let readLang = (() => { const v = localStorage.getItem(LANG_KEY); return v === 'any' || READ_LANGS.some(([c]) => c === v) ? v : 'eng'; })();
  const lq = () => `lang=${readLang}`;
  let sheet = null;          // { el, kind: 'lib'|'disc', ... }
  let reader = null;

  const authorLine = (b) => (b.authors || []).join(', ');
  // View as (an owner seeing someone's Books, read-only): the server refuses the text, files and changes, so the
  // buttons for them stay away instead of opening an error or a raw 403 download.
  const readOnly = () => Boolean(viewingAs());
  const fmtDate = (ms) => new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const stars = (b) => (b.rating ? `★ ${b.rating.toFixed(1)}` : null);
  const count = (n) => new Intl.NumberFormat(locale, { notation: n >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(n);
  // Closes the top screen, then goes on: Back is asynchronous, and a screen opened before it has happened is the one it closes.
  function closeThen(fn) {
    let ran = false;
    const go = () => { if (ran) return; ran = true; window.removeEventListener('popstate', on); fn(); };
    const on = () => setTimeout(go, 0);
    window.addEventListener('popstate', on);
    setTimeout(go, 700); // nothing was open after all
    closeTopOverlay();
  }
  // Asks again while the server says { pending }, and through a short gap in the connection (a phone that locked while
  // the book was on its way, Lilin updating): the server carries on with the same job meanwhile.
  async function askOn(ask, alive) {
    for (let gaps = 0; ;) {
      try {
        const r = await ask();
        if (!r?.pending || !alive()) return r;
        gaps = 0;
      } catch (e) {
        // (a 502 with Lilin's own words is an answer: the download failed. One without is the way to Lilin being down.)
        const cut = e?.offline || (isAway(e) && e.message === T('The server responded with {0}.', e.status));
        if (!cut || ++gaps > 4 || !alive()) throw e;
        await new Promise((ok) => setTimeout(ok, 1500 * gaps));
      }
    }
  }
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
    if (b.cover) box.append(h('img', { src: b.cover, alt: '', loading: 'lazy', decoding: 'async', onload: (e) => {
      // The cover keeps its own shape (ebi 12-15: wide covers lost their titles to a 2:3 crop); odd scans stay near a book's.
      const im = e.target, box = im.parentNode;
      if (!box) return;
      box.classList.add('has-img');
      if (im.naturalWidth && im.naturalHeight) box.style.setProperty('--bk-ar', String(Math.min(.85, Math.max(.5, im.naturalWidth / im.naturalHeight))));
    }, onerror: (e) => e.target.remove() }));
    if (b.format && b.format !== 'epub') box.append(h('b', { class: 'bk-format' }, b.format.toUpperCase()));
    return box;
  }
  const bar = (pct) => h('span', { class: 'bk-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(pct)) }, h('i', { style: `width:${Math.max(2, Math.min(100, pct))}%` }));

  // ---------- loading ----------

  // The reading card: streak, this week, this year (reading.js on the server).
  let stats = null, statsAt = 0;
  function loadStats(force = false) {
    if (!force && stats && Date.now() - statsAt < 60000) return null;
    statsAt = Date.now();
    return api(`/api/reading/stats?kind=book&today=${localDay()}`).then((x) => { const same = JSON.stringify(x) === JSON.stringify(stats); stats = x; if (!same) drawStats(); }).catch(() => {});
  }
  // Only the reading card changes with it: the covers under it stay as they are.
  function drawStats() {
    if (!active) { undrawn = true; return; }
    if (tab !== 'library' || openSeriesKey) return;
    const top = root.querySelector('.bk-lib-top'), was = top?.querySelector(':scope > .rc'), now = filter ? null : readingCard();
    if (!top || !now) render(); else if (was) was.replaceWith(now); else top.append(now);
  }
  let loadAgain = false;
  async function load(force = false) {
    // (asked for after a change while an older answer is still on its way: once more when that one is in)
    if (loading) { if (force) loadAgain = true; return loading; }
    if (!force && lib && Date.now() - loadedAt < 30000) return null;
    const card = loadStats(force), first = !lib; // the first time the shelf waits a moment for the card above it, or it jumps down when that comes
    loading = (async () => {
      const plain = (x) => JSON.stringify({ ...x, scan: null }), was = !force && lib && !libErr ? plain(lib) : null;
      try { lib = await api('/api/books/library'); libErr = null; loadedAt = Date.now(); if (was && !loadAgain && was === plain(lib)) return; }
      catch (e) {
        libErr = e.message;
        // No connection and nothing loaded yet: the books saved on this device, which open as usual (sw.js).
        const here = e.offline && !lib ? shelf.list().filter((b) => b.done) : [];
        if (here.length) lib = { books: here.map((b) => ({ id: b.id, title: b.title, authors: b.authors || [], cover: b.cover, format: 'epub', progress: null })), reading: [], canUpload: false, saved: true };
      }
      finally { if (first && card && lib && !lib.saved) await Promise.race([card, new Promise((ok) => setTimeout(ok, 1500))]); loading = null; }
      if (loadAgain) { loadAgain = false; await load(true); return; }
      draw();
    })();
    return loading;
  }
  async function loadHome(force = false) {
    if (cat.busy || (!force && cat.home && Date.now() - cat.at < 30 * 60000)) return;
    cat.busy = true; cat.err = null; cat.since = Date.now();
    if (active) render();
    const want = readLang;
    try { const d = await api(`/api/books/catalogue?${lq()}`); if (want === readLang) { cat.home = d; cat.at = Date.now(); } }
    catch (e) { if (want === readLang) cat.err = e.message; }
    finally { cat.busy = false; draw(); }
  }
  // exact: as typed, no correction ("Search for “…” instead").
  async function runSearch(q, exact = false) {
    q = q.trim();
    if (!exact && q === query && (results || searching)) return;
    const mine = ++searchNo;
    query = q; results = null; searchErr = null;
    if (!q) { searching = false; render(); return; }
    searching = true; searchSince = Date.now(); render();
    try { const r = await api(`/api/books/catalogue/search?q=${encodeURIComponent(q)}&${lq()}${exact ? '&exact=1' : ''}`); if (mine === searchNo) results = r; }
    catch (e) { if (mine === searchNo) searchErr = e.message; }
    finally { if (mine === searchNo) { searching = false; draw(); } }
  }
  async function moreResults() {
    if (!results?.more || searching) return;
    const q = query, page = results.page + 1, mine = searchNo;
    searching = true; render();
    try {
      // a corrected search ("white nightse" → "white nights") goes on with what it searched for
      const r = await api(`/api/books/catalogue/search?q=${encodeURIComponent(results.corrected?.query || q)}&page=${page}&${lq()}`);
      if (mine === searchNo) { const seen = new Set(results.items.map((c) => c.id)); results = { ...r, corrected: results.corrected, items: [...results.items, ...r.items.filter((c) => !seen.has(c.id))] }; }
    } catch (e) { if (mine === searchNo) toast(e.message); }
    finally { if (mine === searchNo) { searching = false; draw(); } }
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
  // Anywhere on the page, not just over the books: a file let go below a short library opened in the browser instead,
  // and Lilin was gone.
  const takes = (e) => active && !reader && !sheet && lib?.canUpload && !readOnly() && [...(e.dataTransfer?.types || [])].includes('Files');
  document.addEventListener('dragover', (e) => { if (takes(e)) { e.preventDefault(); root.classList.add('bk-drop'); } });
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) root.classList.remove('bk-drop'); });
  document.addEventListener('drop', (e) => { root.classList.remove('bk-drop'); if (!takes(e) || !e.dataTransfer.files?.length) return; e.preventDefault(); upload([...e.dataTransfer.files]); });

  // ---------- the tab ----------

  function setTab(id) {
    if (tab === id) return;
    tab = id;
    if (topSearch) topSearch.back = id;
    try { localStorage.setItem(TAB_KEY, id); } catch { /* private mode */ }
    if (id === 'discover') loadHome();
    render();
    window.scrollTo({ top: 0 });
  }
  let undrawn = true; // something changed while another tab was showing
  const draw = () => { if (active) render(); else undrawn = true; };
  function render() {
    undrawn = false;
    // Typing in a search box survives the redraw.
    const ae = document.activeElement;
    const keep = ae && root.contains(ae) && ae.dataset?.keep ? { key: ae.dataset.keep, pos: ae.selectionStart } : null;
    // Library | Discover: the site's own switch (ebi 12-15: it should look like the rest of Lilin).
    const seg = h('div', { class: 'segmented bk-tabs', role: 'group', 'aria-label': T('Books') },
      ...[['library', T('Library')], ['discover', T('Discover')]].map(([id, label]) => h('button', { type: 'button', 'aria-pressed': String(tab === id), onclick: () => setTab(id) }, label)));
    // No big "Books" title (ebi 12-15: not needed, the tab already says it).
    const head = h('div', { class: 'bk-head' }, seg);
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
    pushOverlay(() => { if (openSeriesKey === key) { openSeriesKey = null; render(); if (tab === 'library') requestAnimationFrame(() => window.scrollTo({ top: y })); } });
    render();
    window.scrollTo({ top: 0 });
  }

  // Library tiles: the same covers and captions as Discover, plus your reading progress.
  const placeLine = (b) => (b.progress?.done ? T('Finished') : b.progress?.percent >= 1 ? T('{0} % read', Math.round(b.progress.percent)) : undefined);
  function bookCard(b, { badge = null } = {}) {
    const t = tile(b, {
      onClick: () => { if (Date.now() - (t.heldAt || 0) < 700) return; openBook(b); },
      meta: placeLine(b),
      metaCls: placeLine(b) ? 'is-place' : '', // your place shows everywhere; the rating hides in a phone's library grid
      badge: badge ? h('b', { class: 'bk-pos' }, badge) : null,
      progress: b.progress && b.progress.percent >= 1 && !b.progress.done ? bar(b.progress.percent) : null,
      saved: shelf.isSaved(b.id),
    });
    // Right-click, or press and hold on a phone: the book's menu (Read, not finished, reset, download, remove).
    t.setAttribute('aria-haspopup', 'menu');
    let hold = null, held = false;
    t.addEventListener('contextmenu', (e) => { e.preventDefault(); clearTimeout(hold); if (e.pointerType !== 'mouse') t.heldAt = Date.now(); held = true; bookMenu(b); }); // (Android sends this for a long press too)
    t.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      const x = e.clientX, y = e.clientY;
      clearTimeout(hold); held = false;
      hold = setTimeout(() => { held = true; t.heldAt = Date.now(); navigator.vibrate?.(10); bookMenu(b); }, 550);
      const stop = (ev) => { if (ev.type !== 'pointermove' || Math.hypot(ev.clientX - x, ev.clientY - y) > 10) { clearTimeout(hold); t.removeEventListener('pointermove', stop); if (held) t.heldAt = Date.now(); } }; // letting go isn't a tap, however long it was held
      t.addEventListener('pointermove', stop);
      t.addEventListener('pointerup', stop, { once: true });
      t.addEventListener('pointercancel', stop, { once: true });
    });
    return t;
  }
  // A library book's menu: the same things its page offers, without opening it.
  // It's a screen of its own for Back, like the book's page: Back closes the menu, not the tab under it.
  let menuOpen = false;
  function bookMenu(b) {
    if (menuOpen) return;
    menuOpen = true;
    const p = b.progress;
    const prev = document.activeElement;
    const shut = () => { menuOpen = false; document.removeEventListener('keydown', onKey, true); wrap.classList.add('is-closing'); setTimeout(() => wrap.remove(), 160); prev?.focus?.({ preventScroll: true }); };
    const close = () => closeTopOverlay();
    const act = (fn) => () => closeThen(fn);
    const ro = readOnly();
    const items = ro ? [[svg('info'), T('About this book'), act(() => openBook(b))]] : [
      b.format !== 'pdf' && !b.broken && !gone(b) ? [svg('book'), p && p.percent >= 1 && (!p.done || readingAgain(p)) ? T('Continue · {0} %', Math.round(p.percent)) : p?.done ? T('Read again') : T('Read'), act(() => openReader(b))] : null,
      [svg('info'), T('About this book'), act(() => openBook(b))],
      p?.done ? [svg('undo'), T('Mark as not finished'), act(() => unfinish(b, false))] : null,
      p && (p.percent > 0 || p.done) ? [svg('restart'), T('Reset progress'), act(() => unfinish(b, true))] : null,
      ro || !(canKeep(b) || shelf.entry(b.id)) ? null : shelf.isSaved(b.id) ? [svg('device'), T('Remove from this device'), act(() => unkeep(b))]
        : shelf.job(b.id) ? [svg('device'), T('Stop saving'), act(() => shelf.stop(b.id))] : [svg('device'), T('Keep offline'), act(() => keepBook(b))],
      b.missing ? null : [svg('download'), T('Download'), act(() => { const a = h('a', { href: `/api/books/${b.id}/file?download=1`, download: '' }); document.body.append(a); a.click(); a.remove(); })],
      [svg('trash'), T('Remove from your library'), act(() => del(b)), 'is-danger'],
    ].filter(Boolean);
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      const list = [...wrap.querySelectorAll('button')];
      const i = list.indexOf(document.activeElement);
      if (['ArrowDown', 'ArrowUp', 'Tab'].includes(e.key)) { e.preventDefault(); list[(i + ((e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) ? -1 : 1) + list.length) % list.length].focus(); }
    };
    const wrap = h('div', { class: 'bk-ask-wrap', onclick: (e) => { if (e.target === wrap) close(); } },
      h('div', { class: 'bk-ask bk-menu', role: 'menu', 'aria-label': b.title },
        h('div', { class: 'bk-ask-item' }, cover(b, 'bk-cover bk-cover-sm bk-ask-cover'), h('div', { class: 'bk-ask-item-txt' }, h('b', {}, b.title), b.authors?.[0] ? h('span', {}, b.authors[0]) : null)),
        h('div', { class: 'bk-menu-list' }, items.map(([ico, label, run, cls]) => h('button', { type: 'button', role: 'menuitem', class: cls || null, onclick: run }, ico, label)))));
    document.body.append(wrap);
    pushOverlay(shut);
    document.addEventListener('keydown', onKey, true);
    requestAnimationFrame(() => wrap.querySelector('button')?.focus());
  }
  // Mark as not finished (the place stays) / Reset progress (back to the start, asked first). Returns the new progress.
  async function unfinish(book, reset) {
    if (reset && !(await askSure({ title: T('Reset your progress?'), item: { lead: cover(book, 'bk-cover bk-cover-sm bk-ask-cover'), name: book.title, sub: book.authors?.[0] || '' },
      text: T('You start again from the beginning, and it leaves this year’s finished books. Highlights and bookmarks stay.'), ok: T('Reset') }))) return undefined;
    try {
      const r = await api(`/api/books/${book.id}/unfinish`, jsonPost({ reset }));
      toast(reset ? T('Progress reset: {0}', book.title) : T('{0} isn’t marked finished any more', book.title));
      book.progress = r.progress;
      const inLib = lib?.books.find((x) => x.id === book.id);
      if (inLib) inLib.progress = r.progress;
      load(true); loadStats(true);
      return r.progress;
    } catch (e) { toast(e.message); return undefined; }
  }
  function seriesCard(g) {
    const read = g.books.filter((b) => b.progress?.done).length;
    return collection({
      title: g.name, items: g.books, mark: String(g.books.length), onClick: () => openSeriesView(g.key),
      caption: [T('{0} books', g.books.length), read ? T('{0} of {1} read', read, g.books.length) : g.authors[0]].filter(Boolean).join(' · '),
    });
  }

  function seriesView(key) {
    const g = groupSeries(lib.books).get(key);
    if (!g) { openSeriesKey = null; closeTopOverlay(); return libraryView(); }
    const next = g.books.find((b) => b.progress && !b.progress.done && b.progress.percent >= 1) || g.books.find((b) => !b.progress?.done);
    const read = g.books.filter((b) => b.progress?.done).length;
    return [h('section', { class: 'bk-section' },
      h('div', { class: 'mg-list-head' },
        h('button', { type: 'button', class: 'back-link mg-back', onclick: () => closeTopOverlay() }, T('Library')),
        h('h2', { class: 'mg-list-title' }, g.name),
        h('p', { class: 'bk-note' }, [T('{0} books', g.books.length), g.authors.join(', '), read ? T('{0} of {1} read', read, g.books.length) : null].filter(Boolean).join(' · ')),
        next && next.format !== 'pdf' ? h('button', { type: 'button', class: 'chip primary', onclick: () => openReader(next) },
          next.progress?.percent >= 1 ? T('Continue {0}', next.title) : T('Start reading {0}', next.title)) : null),
      h('div', { class: 'bk-tiles' }, g.books.map((b, i) => bookCard(b, { badge: b.seriesPos != null ? `#${b.seriesPos}` : `#${i + 1}` }))))];
  }

  function libraryView() {
    const kids = [];
    if (uploads.length) kids.push(h('ul', { class: 'bk-uploads' }, uploads.map((u, i) => h('li', { 'data-up': String(i) }, h('span', {}, T('Uploading {0}', u.name)), h('span', { class: 'bk-bar' }, h('i', { style: `width:${u.pct}%` }))))));
    if (getting.size) kids.push(h('ul', { class: 'bk-uploads bk-getting' }, [...getting.values()].map((g) => h('li', {}, h('span', {}, g.title),
      h('span', { class: 'bk-note bk-looking' }, h('span', { class: 'bk-spin bk-spin-sm' }), patience(WAIT.fetch(), g.since))))));
    if (!lib) {
      kids.push(libErr ? h('div', { class: 'bk-empty' }, h('h3', {}, T('Couldn’t load your books')), h('p', {}, libErr), h('button', { type: 'button', class: 'chip', onclick: () => { libErr = null; render(); load(true); } }, T('Try again')))
        : h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }), T('Opening your library…')));
      return kids;
    }
    if (openSeriesKey) return [...kids, ...seriesView(openSeriesKey)];
    if (!lib.books.length) {
      if (getting.size) return kids; // the first one is on its way: its row says so
      // Dropping a file on the page needs a computer; the server's folder is the owner's business (docs/books.md).
      const drop = lib.canUpload && matchMedia('(hover: hover) and (pointer: fine)').matches;
      kids.push(emptyPage({ icon: 'book', title: T('No books yet'),
        text: [T('The books you add live here, and each one opens where you stopped reading.'), drop ? T('You can also drop an EPUB, PDF or TXT file on this page.') : ''].filter(Boolean).join(' '),
        label: T('Find a book'), run: () => setTab('discover') }));
      return kids;
    }
    if (lib.saved) kids.push(h('p', { class: 'bk-note bk-away', role: 'status' }, svg('device'), T('No connection. These books are saved on this device and open as usual.')));
    // What you're reading and your reading card side by side (stacked on a phone).
    const top = [];
    // One or two books: bigger cards that fill the space beside the reading card (ebi 12-15: a half-empty row looked off).
    // More than CONT_MAX: the first ones and a Show all.
    if (lib.reading.length && !filter) {
      const n = lib.reading.length;
      const shown = contAll ? lib.reading : lib.reading.slice(0, CONT_MAX);
      top.push(h('section', { class: 'bk-section' },
        h('h3', { class: 'bk-h3' }, T('Continue reading')),
        h('div', { class: `bk-cont${n <= 2 ? ` few n${n}` : ''}` }, shown.map((b) => h('button', { type: 'button', class: 'bk-cont-card', onclick: () => openReader(b),
          style: n <= 2 ? `--bk-hue:${hueOf(b.title)}${b.cover ? `;--bk-cont-bg:url(${JSON.stringify(b.cover)})` : ''}` : null },
          cover(b, 'bk-cover bk-cover-sm'),
          h('span', { class: 'bk-cont-text' },
            h('b', { class: 'bk-card-title' }, b.title),
            h('span', { class: 'bk-card-by' }, authorLine(b)),
            h('span', { class: 'bk-cont-pct' }, bar(b.progress.percent),
              h('span', { class: 'bk-cont-number' }, T('{0} %', Math.round(b.progress.percent)))),
            n <= 2 ? h('span', { class: 'chip primary bk-cont-go', 'aria-hidden': 'true' }, T('Continue')) : null)))),
        n > CONT_MAX ? h('div', { class: 'bk-more-row bk-cont-more' }, h('button', {
          type: 'button', class: 'chip', 'aria-expanded': String(contAll), onclick: () => { contAll = !contAll; render(); },
        }, contAll ? T('Show less') : T('Show all ({0})', n))) : null));
    }
    if (!filter) { const rc = readingCard(); if (rc) top.push(rc); }
    if (top.length) kids.push(h('div', { class: 'bk-lib-top' }, top));
    let list = lib.books.filter((b) => matchesFilter(b, filter));
    // Shelves: reading, not started, finished (only the ones with books on them, and only when there's a choice).
    const stateOf = (b) => (b.progress?.done ? 'done' : b.progress?.percent >= 1 ? 'reading' : 'unread');
    const counts = { all: list.length, reading: 0, unread: 0, done: 0, here: 0 };
    for (const b of list) { counts[stateOf(b)]++; if (shelf.isSaved(b.id)) counts.here++; }
    const pick = shelfPick !== 'all' && counts[shelfPick] ? shelfPick : 'all';
    const shelfKinds = [['all', T('All')], ['reading', T('Reading')], ['unread', T('Not started')], ['done', T('Finished')], ['here', T('On this device')]].filter(([k]) => k === 'all' || counts[k]);
    const shelves = shelfKinds.length > 2 ? h('div', { class: 'bk-shelves', role: 'group', 'aria-label': T('Shelves') }, shelfKinds.map(([k, label]) => h('button', {
      type: 'button', class: 'bk-gchip', 'aria-pressed': String(pick === k), onclick: () => { shelfPick = k; render(); },
    }, label, h('span', { class: 'bk-count' }, String(counts[k]))))) : null;
    if (pick !== 'all') list = list.filter((b) => (pick === 'here' ? shelf.isSaved(b.id) : stateOf(b) === pick));
    const titleOf = (x) => (x.books ? x.name : x.title);
    const authorOf = (x) => x.authors?.[0] || '￿';
    let items = libraryItems(list);
    if (sort === 'title') items = [...items].sort((a, b) => titleOf(a).localeCompare(titleOf(b), locale));
    if (sort === 'author') items = [...items].sort((a, b) => authorOf(a).localeCompare(authorOf(b), locale) || titleOf(a).localeCompare(titleOf(b), locale));
    const input = h('input', { class: 'bk-filter', type: 'search', placeholder: T('Filter your books'), value: filter, 'aria-label': T('Filter your books'), 'data-keep': 'filter',
      oninput: (e) => {
        // Filtering hides Continue reading and the reading card above the box: keep the box where it was on screen
        // (it jumped up out of view on phones, under the keyboard's typing).
        const y0 = e.target.getBoundingClientRect().top;
        filter = e.target.value; render();
        const dy = (root.querySelector('[data-keep="filter"]')?.getBoundingClientRect().top ?? y0) - y0;
        if (Math.abs(dy) > 1) window.scrollBy(0, dy);
      } });
    kids.push(h('section', { class: 'bk-section bk-lib' },
      h('div', { class: 'bk-tools' },
        h('h3', { class: 'bk-h3' }, T('Library'), h('span', { class: 'bk-count' }, String(lib.books.length))),
        h('label', { class: 'bk-filter-wrap' }, svg('search'), input),
        h('select', { class: 'bk-sort', 'aria-label': T('Sort'), onchange: (e) => { sort = e.target.value; try { localStorage.setItem(SORT_KEY, sort); } catch {} render(); } },
          ...[['recent', T('Recently added')], ['title', T('Title')], ['author', T('Author')]].map(([v, l]) => h('option', { value: v, selected: sort === v }, l)))),
      shelves,
      items.length ? h('div', { class: 'bk-tiles' }, items.map((x) => (x.books ? seriesCard(x) : bookCard(x))))
        : h('p', { class: 'bk-note' }, T('Nothing in your library matches “{0}”.', filter))));
    return kids;
  }

  // ---------- your reading: streak, the week, the year, highlights ----------

  // Book time only: comics have their own card on the Comics tab.
  function readingCard() {
    if (!stats) return null;
    return card(h, stats, {
      sub: [stats.books.length ? (stats.books.length === 1 ? T('1 book finished in {0}', stats.year) : T('{0} books finished in {1}', stats.books.length, stats.year)) : null],
      buttons: [
        h('button', { type: 'button', class: 'chip', onclick: () => openYear() }, T('Your year in reading')),
        h('button', { type: 'button', class: 'chip', onclick: () => openQuotes() }, T('Your highlights'))],
    });
  }
  // The year in reading: time, books finished (with covers), the longest streak and the biggest day.
  function openYear() {
    let y = stats;
    const s = openSheet(() => {
      if (!y) return [h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }))];
      return [
        yearTop(h, y, {
          kicker: T('Your year in reading'),
          close: h('button', { type: 'button', class: 'bk-sheet-close', 'aria-label': T('Close'), onclick: () => closeTopOverlay() }, svg('back')),
          bigs: [[String(y.books.length), y.books.length === 1 ? T('book finished') : T('books finished')]],
        }),
        h('div', { class: 'bk-pad' },
          biggestDay(h, y),
          y.books.length ? h('h3', { class: 'bk-s-label' }, T('Books you finished')) : null,
          y.books.length ? h('div', { class: 'bk-grid bk-year-books' }, y.books.map((b) => h('div', { class: 'bk-card' }, h('span', { class: 'bk-card-art' }, cover({ ...b, authors: [] })), h('b', { class: 'bk-card-title' }, b.title),
            h('span', { class: 'bk-card-by' }, fmtDate(b.at))))) : null,
          !y.books.length && y.secs < 60 ? h('p', { class: 'bk-note' }, T('Nothing yet this year. Open a book and it starts counting.')) : null),
      ];
    });
    api(`/api/reading/stats?kind=book&today=${localDay()}`).then((x) => { y = x; stats = x; }).catch(() => {}).finally(() => s.render());
  }
  // Every highlight and note, newest first, grouped by book; a tap opens the book at it. Filter by book and colour;
  // export what's shown as Markdown, or as a file Anki imports (one card per highlight: the words, then book + note).
  function openQuotes() {
    let list = null, err = null;
    const f = { book: 'all', color: 'all' };
    const COLORS = ['yellow', 'green', 'blue', 'pink'];
    const COLOR_NAMES = { yellow: T('Yellow'), green: T('Green'), blue: T('Blue'), pink: T('Pink') };
    const shown = () => (list || []).filter((q) => (f.book === 'all' || String(q.itemId) === f.book) && (f.color === 'all' || q.color === f.color));
    const save = (name, text, type) => {
      const url = URL.createObjectURL(new Blob([text], { type }));
      const a = h('a', { href: url, download: name });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    };
    const groups = (items) => { const m = new Map(); for (const q of items) { if (!m.has(q.itemId)) m.set(q.itemId, { title: q.title, cover: q.cover, items: [] }); m.get(q.itemId).items.push(q); } return m; };
    const exportMd = () => {
      const out = [`# ${T('Your highlights')}`, ''];
      for (const [, b] of groups(shown())) {
        out.push(`## ${b.title}`, '');
        for (const q of b.items.slice().sort((x, y) => x.chapter - y.chapter || x.start - y.start)) {
          out.push(...q.text.split(/\n+/).map((l) => `> ${l}`));
          if (q.note) out.push('', `${T('Note')}: ${q.note}`);
          out.push('', `<sub>${COLOR_NAMES[q.color] || q.color} · ${fmtDate(q.at)}</sub>`, '');
        }
      }
      save(`lilin-highlights-${localDay()}.md`, out.join('\n'), 'text/markdown');
    };
    const exportAnki = () => {
      const cell = (t) => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\t\r]+/g, ' ').replace(/\n/g, '<br>');
      const rows = shown().map((q) => [cell(q.text), cell(`${q.title}${q.note ? `\n\n${q.note}` : ''}`), `lilin ${String(q.title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '')}`].join('\t'));
      save(`lilin-highlights-anki-${localDay()}.txt`, ['#separator:tab', '#html:true', '#tags column:3', ...rows].join('\n'), 'text/plain');
    };
    const s = openSheet(() => {
      const top = h('div', { class: 'bk-year-top bk-quotes-top' },
        h('button', { type: 'button', class: 'bk-sheet-close', 'aria-label': T('Close'), onclick: () => closeTopOverlay() }, svg('back')),
        h('p', { class: 'bk-kicker' }, T('Books')), h('h2', { class: 'bk-s-title' }, T('Your highlights')));
      if (err) return [top, h('p', { class: 'bk-note bk-pad' }, err)];
      if (!list) return [top, h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }))];
      if (!list.length) return [top, h('div', { class: 'bk-empty bk-pad' }, h('p', {}, T('No highlights yet.')), h('p', { class: 'bk-note' }, T('In a book, press and hold a word (or double-click it), then pick a colour.')))];
      const all = groups(list);
      const bookSel = h('select', { class: 'bk-q-sel', 'aria-label': T('Book') }, h('option', { value: 'all' }, T('All books')),
        [...all].map(([id, b]) => h('option', { value: String(id), selected: f.book === String(id) }, `${b.title} (${b.items.length})`)));
      bookSel.addEventListener('change', () => { f.book = bookSel.value; s.render(); });
      const colorChip = (c) => h('button', { type: 'button', class: `bk-q-dot${c === 'all' ? ' is-all' : ` bk-q-${c}`}`, 'aria-pressed': String(f.color === c), 'aria-label': c === 'all' ? T('All colours') : COLOR_NAMES[c], title: c === 'all' ? T('All colours') : COLOR_NAMES[c], onclick: () => { f.color = c; s.render(); } }, c === 'all' ? T('All') : null);
      const items = shown();
      const tools = h('div', { class: 'bk-q-tools' }, bookSel,
        h('div', { class: 'bk-q-dots', role: 'group', 'aria-label': T('Colour') }, ['all', ...COLORS].map(colorChip)),
        h('div', { class: 'bk-q-exports' },
          h('button', { type: 'button', class: 'chip', disabled: !items.length, onclick: exportMd }, svg('md'), T('Markdown')),
          h('button', { type: 'button', class: 'chip', disabled: !items.length, title: T('A file Anki imports: File › Import'), onclick: exportAnki }, svg('download'), T('Anki deck'))));
      if (!items.length) return [top, h('div', { class: 'bk-pad' }, tools, h('p', { class: 'bk-note' }, T('No highlights in that colour here.')))];
      return [top, h('div', { class: 'bk-pad' }, tools, [...groups(items)].map(([id, b]) => h('section', { class: 'bk-q-book' },
        h('div', { class: 'bk-q-book-head' }, cover({ id, title: b.title, cover: b.cover, authors: [] }, 'bk-cover bk-cover-sm'), h('b', {}, b.title), h('span', { class: 'bk-count' }, String(b.items.length))),
        h('ol', { class: 'bk-quotes' }, b.items.map((q) => h('li', {}, h('button', { type: 'button', class: `bk-q bk-q-${q.color}`, onclick: () => closeThen(() => openReader({ id, title: b.title, authors: [], format: 'epub' }, { chapter: q.chapter, mark: q.id })) },
          h('q', {}, q.text.length > 400 ? `${q.text.slice(0, 400)}…` : q.text),
          q.note ? h('span', { class: 'bk-q-note' }, q.note) : null,
          h('span', { class: 'bk-q-where' }, [fmtDate(q.at), q.shared ? T('Friends can see the note') : null].filter(Boolean).join(' · ')))))))))];
    });
    api('/api/books/quotes').then((x) => { list = x.quotes; }).catch((e) => { err = e.message; }).finally(() => s.render());
  }

  // ---------- reading with friends, offline copies ----------

  // Saved on this device (books-offline.js): opens in the same reader without a connection, pictures and all.
  const shelf = offline();
  const canKeep = (b) => shelf.supported() && b.format !== 'pdf' && !b.broken && !b.missing;
  // Safari (not the Home Screen app) wipes a site's saved data after seven days without a visit.
  const safariTab = () => (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
    && !(navigator.standalone || matchMedia('(display-mode: standalone)').matches);
  async function keepBook(book) {
    if (!shelf.supported()) { toast(T('This browser can’t keep books offline.')); return; }
    const r = await shelf.save(book);
    if (r.ok) toast(safariTab() ? T('{0} is saved. Safari clears it after a week without a visit: add Lilin to your Home Screen to keep it.', book.title)
      : T('{0} is on this device now: it opens without a connection.', book.title));
    else if (r.full) toast(T('There’s no room on this device for the book.'));
    else if (!r.stopped) toast(T('Saving {0} stopped. What’s here is kept, tap to go on.', book.title));
  }
  async function unkeep(book) {
    await shelf.drop(book.id);
    toast(T('{0} isn’t saved on this device any more', book.title));
  }
  // The Keep offline button: the same chip as in Comics, a line along its edge while it saves (tap to stop).
  function keepButton(book) {
    const job = shelf.job(book.id), e = shelf.entry(book.id);
    if (job) {
      const pct = Math.min(100, Math.round((job.have / Math.max(1, job.of)) * 100));
      return h('button', { type: 'button', class: `chip mg-offline mg-busy bk-keep${job.stop ? ' is-stopping' : ''}`, 'data-keep-book': String(book.id), style: `--mg-save: ${pct}%`, title: T('Stop saving'),
        'aria-label': `${T('Saving {0} %', pct)}. ${job.stop ? T('Stopping') : T('Stop saving')}`, onclick: () => shelf.stop(book.id) },
      h('i', { class: 'mg-save-fill', 'aria-hidden': 'true' }), h('i', { class: 'mg-save-spin stop', 'aria-hidden': 'true' }),
      h('span', { class: 'mg-save-sync', 'aria-hidden': 'true' }, h('i', { class: 'l' }), h('i', { class: 'w' })),
      h('span', { class: 'mg-save-words' }, h('span', { class: 'mg-save-label' }, job.stop ? T('Stopping') : T('Saving')), h('span', { class: 'mg-save-count' }, `${pct} %`)));
    }
    if (shelf.isSaved(book.id)) return h('button', { type: 'button', class: 'chip on', 'data-keep-book': String(book.id), title: T('Remove the offline copy'), onclick: () => unkeep(book) }, svg('check'), T('On this device'));
    return h('button', { type: 'button', class: 'chip', 'data-keep-book': String(book.id), onclick: () => keepBook(book) }, svg('device'), e ? T('Go on saving') : T('Keep offline'));
  }
  // A running save moves the button along in place: a redrawn one would start its light over each time.
  shelf.onChange((id) => {
    const job = shelf.job(id), btn = document.querySelector(`.bk-sheet [data-keep-book="${id}"]`);
    if (btn && job && btn.classList.contains('mg-busy')) {
      const pct = Math.min(100, Math.round((job.have / Math.max(1, job.of)) * 100));
      btn.style.setProperty('--mg-save', `${pct}%`);
      btn.classList.toggle('is-stopping', job.stop);
      btn.querySelector('.mg-save-label').textContent = job.stop ? T('Stopping') : T('Saving');
      btn.querySelector('.mg-save-count').textContent = `${pct} %`;
    } else if (btn) btn.replaceWith(keepButton(sheet?.bookId === id && sheet.book ? sheet.book() : { id, title: shelf.entry(id)?.title || '' }));
    if (!job && tab === 'library' && !reader) draw(); // the mark on its cover
  });
  // What was read without a connection goes to Lilin once there is one: on opening, on coming back, when the line returns.
  const sendWaiting = () => {
    if (readOnly() || navigator.onLine === false || document.hidden || me() == null) return;
    shelf.sync(api, { open: reader?.bookId ?? null, me: me() }).then((n) => { if (n && active && !reader) load(true); });
  };
  window.addEventListener('online', sendWaiting);
  // The connection is back: a tab that says it's offline, or couldn't load, looks again by itself.
  window.addEventListener('online', () => {
    if (!active) return;
    if (lib?.saved || libErr) { libErr = null; load(true); }
    if (tab === 'discover' && cat.err) loadHome(true);
    if (query && searchErr) { const q = query; query = ''; runSearch(q); }
  });
  document.addEventListener('visibilitychange', sendWaiting);
  // Saves cut off when Lilin was closed go on by themselves the next time Books is open.
  let resumed = false;
  function resumeSaves() {
    if (resumed || readOnly() || navigator.onLine === false) return;
    resumed = true;
    for (const b of shelf.list()) if (!b.done) shelf.save(b);
  }
  // Friends who have the book (their places) and Read with…: puts it on a friend's shelf and tells them.
  function readWith(book, s, st) {
    const pick = (person) => api(`/api/books/${book.id}/share`, jsonPost({ userId: person.id }))
      .then(() => { toast(T('{0} has it in their library now', person.name)); st.picking = false; st.people = st.people.map((x) => (x.id === person.id ? { ...x, reading: true } : x)); s.render(); })
      .catch((e) => toast(e.message));
    const readers = st.marks?.readers || [];
    if (!readers.length && !st.picking) return null; // (Read with… itself sits in the header's buttons)
    return h('section', { class: 'bk-s-with bk-pad' },
      readers.length ? h('div', { class: 'bk-with-row' }, h('h3', { class: 'bk-s-label' }, T('Reading with you')),
        h('ul', { class: 'bk-with' }, readers.map((r) => h('li', {}, h('span', { class: 'bk-avatar' }, r.avatar ? h('img', { src: r.avatar, alt: '' }) : (r.name || '?')[0]),
          h('b', {}, r.id && openProfile ? h('button', { type: 'button', class: 'person-link', title: T('Open {0}’s profile', r.name), onclick: (e) => openProfile(r, e.currentTarget) }, r.name) : r.name), h('span', {}, r.percent >= 99.5 ? T('finished') : T('{0} % in', Math.round(r.percent))))))) : null,
      st.picking ? h('ul', { class: 'bk-with bk-with-pick' }, st.people.map((p) => h('li', {}, h('button', { type: 'button', disabled: p.reading, onclick: () => pick(p) },
        h('span', { class: 'bk-avatar' }, p.avatar ? h('img', { src: p.avatar, alt: '' }) : (p.name || '?')[0]), h('b', {}, p.name), h('span', {}, p.reading ? T('has it') : T('Send')))))) : null,
      st.picking ? h('p', { class: 'bk-note' }, T('It goes on their shelf. You’ll see each other’s place, and notes you share show up for them when they get there.')) : null);
  }

  // ---------- Discover ----------

  function discoverView() {
    const input = h('input', { class: 'bk-filter', type: 'search', enterkeyhint: 'search', name: 'q', value: typed, autocomplete: 'off', 'data-keep': 'search',
      // phones: the long hint was cut off mid-word beside the language picker (ebi 12-16), so the short one there
      placeholder: matchMedia('(max-width: 599px)').matches ? T('Search books') : T('Search books, authors, series'), 'aria-label': T('Search books') });
    input.addEventListener('input', () => {
      clearTimeout(searchTimer);
      typed = input.value;
      const v = typed.trim();
      if (!v) { runSearch(''); return; }
      if (v.length >= 2) searchTimer = setTimeout(() => runSearch(v), 600);
    });
    const form = h('form', { class: 'bk-disc-form', role: 'search', onsubmit: (e) => { e.preventDefault(); clearTimeout(searchTimer); typed = input.value; input.blur(); runSearch(typed); } },
      h('label', { class: 'bk-filter-wrap' }, svg('search'), input));
    // The reading language: Discover only shows books that exist in it, under their title in it.
    const langPick = h('label', { class: 'bk-lang', title: T('Reading language') }, svg('globe'),
      h('select', { 'aria-label': T('Reading language'), onchange: (e) => setReadLang(e.target.value) },
        h('option', { value: 'any', selected: readLang === 'any' }, T('Any language')),
        ...READ_LANGS.map(([c, name]) => h('option', { value: c, selected: readLang === c }, name))));
    // Searched from the box at the top of the app: one box is enough, and the way on to films and shows sits here.
    const all = topSearch && query && searchEverything && h('button', { type: 'button', class: 'chip bk-search-all', onclick: () => searchEverything(query) }, T('Search all of Lilin'));
    const kids = [h('div', { class: 'bk-disc-bar' }, all || form, langPick)];
    if (query) kids.push(...searchBody());
    else if (list) kids.push(...listBody());
    else kids.push(...homeBody());
    return kids;
  }

  function setReadLang(v) {
    readLang = v;
    try { localStorage.setItem(LANG_KEY, v); } catch { /* private mode */ }
    cat.home = null; cat.err = null; cat.at = 0;
    if (list?.fixed) closeTopOverlay();
    else if (list) { Object.assign(list, { items: [], page: 0, more: true, error: null, busy: false }); loadList(); }
    if (query) { const q = query; query = ''; runSearch(q); } else render();
    loadHome(true);
  }

  // ---------- the Discover front page (ebi 12-15: oku.club's calm Explore page, in the house frame) ----------
  // Framed tiles in sliding shelves, a pick of the week next to the all-time chart, collections as fanned covers
  // and every genre as chips. Everything comes from the one /api/books/catalogue answer.

  // A book tile: the cover, title and author, with optional library badges and reading progress.
  function tile(c, { onClick = () => openWork(c), meta, metaCls = '', badge = null, progress = null, here = false, saved = false } = {}) {
    const line = meta === undefined ? [stars(c), c.year].filter(Boolean).join(' · ') : meta;
    return h('button', { type: 'button', class: `bk-tile${here ? ' is-here' : ''}`, title: c.title, onclick: onClick, 'aria-current': here ? 'true' : null },
      h('span', { class: 'bk-tile-stage' }, cover(c, 'bk-cover bk-tile-cover'), badge,
        c.inLibrary && !progress ? h('span', { class: 'bk-have', title: T('In library'), 'aria-label': T('In library') }, svg('check')) : null,
        saved ? h('span', { class: 'bk-saved', title: T('On this device'), role: 'img', 'aria-label': T('On this device') }, svg('device')) : null),
      progress,
      h('span', { class: 'bk-tile-text' },
        h('b', { class: 'bk-tile-title' }, c.title),
        h('span', { class: 'bk-tile-by' }, c.authors?.[0] ? T('by {0}', c.authors[0]) : ' '),
        line ? h('span', { class: `bk-tile-meta${metaCls ? ` ${metaCls}` : ''}` }, line) : null));
  }

  // A shelf that slides sideways: heading on the left, arrows on the right (they grey out at either end).
  function shelfOf(kicker, title, kids, { cls = '', all = null } = {}) {
    const track = h('ul', { class: `bk-track ${cls}`.trim(), tabindex: '0', 'aria-label': title }, kids.map((x) => h('li', {}, x)));
    // A page at a time: as many whole tiles as fit.
    const step = (d) => {
      const li = track.firstElementChild;
      const cs = getComputedStyle(track);
      const gap = parseFloat(cs.columnGap) || 0;
      const per = (li?.getBoundingClientRect().width || 200) + gap;
      const room = track.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) + gap;
      track.scrollBy({ left: d * Math.max(1, Math.floor(room / per + 0.01)) * per, behavior: 'smooth' });
    };
    const prev = h('button', { type: 'button', class: 'bk-arrow', 'aria-label': T('Previous in {0}', title), onclick: () => step(-1) }, svg('prev'));
    const next = h('button', { type: 'button', class: 'bk-arrow', 'aria-label': T('Next in {0}', title), onclick: () => step(1) }, svg('next'));
    const sync = () => {
      if (!track.isConnected) return;
      prev.disabled = track.scrollLeft < 4;
      next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
    };
    track.addEventListener('scroll', sync, { passive: true });
    requestAnimationFrame(sync);
    if (typeof ResizeObserver === 'function') new ResizeObserver(sync).observe(track);
    return h('section', { class: 'bk-shelf2', 'aria-label': title },
      blockHead(kicker, title, h('div', { class: 'bk-arrows' }, all, prev, next)), track);
  }

  // A collection: its name over three covers fanned out of the card's bottom edge, a numbered mark on the edge
  // and what it is under the card.
  function collection({ title, caption, items, onClick, n = 1, mark = String(n).padStart(2, '0'), used = null }) {
    // Covers first, and ones no earlier card fanned out (Fantasy and Science fiction both led with the same books).
    const fresh = (c) => !used?.has(c.cover || c.id);
    const picks = [...items.filter((c) => c.cover && fresh(c)), ...items.filter((c) => c.cover && !fresh(c)), ...items.filter((c) => !c.cover)].slice(0, 3);
    for (const c of picks) used?.add(c.cover || c.id);
    return h('button', { type: 'button', class: 'bk-coll', onclick: onClick, 'aria-label': `${title}, ${caption}` },
      h('span', { class: 'bk-coll-box' },
        h('span', { class: 'bk-coll-title' }, title),
        h('span', { class: 'bk-coll-fan', 'data-n': String(picks.length) }, picks.map((c) => cover(c, 'bk-cover bk-coll-cover')))),
      h('span', { class: 'bk-coll-mark', 'aria-hidden': 'true' }, mark),
      h('span', { class: 'bk-coll-cap' }, caption));
  }

  function homeBody() {
    const d = cat.home;
    if (!d) {
      if (cat.err) return [h('div', { class: 'bk-empty' }, h('h3', {}, T('Couldn’t load Discover')), h('p', {}, cat.err), h('button', { type: 'button', class: 'chip', onclick: () => loadHome(true) }, T('Try again')))];
      if (!cat.busy) loadHome();
      return [h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }), patience(WAIT.home(), cat.since || Date.now())), h('div', { class: 'bk-skel' }, Array.from({ length: 6 }, () => h('i')))];
    }
    const out = [];
    // This week: the cover books first, then the rest of the week's chart, each book once.
    const seen = new Set();
    const week = [...d.hero, ...d.trending].filter((c) => !seen.has(c.id) && seen.add(c.id));
    if (week.length) out.push(shelfOf(T('This week'), T('Most read this week'), week.slice(0, 20).map((c) => tile(c))));
    // The pick of the week beside the all-time chart.
    const lead = pickOf(week);
    if (lead || d.top.length) out.push(h('div', { class: 'bk-duo' }, lead ? leadOf(lead, week) : null, d.top.length ? chartOf(d.top) : null));
    // Collections: the genre shelves and a few lists picked out of the page.
    const colls = [
      ...d.rows.filter((r) => r.items.length >= 3).map((r) => ({ title: T(r.title), caption: T('Genre · most read'), items: r.items, onClick: () => openList({ genre: r.id, title: r.title }) })),
      ...quickLists(d).map(([title, caption, items]) => ({ title, caption, items, onClick: () => openList({ title, items, note: caption }) })),
    ];
    const usedCovers = new Set();
    if (colls.length) out.push(shelfOf(T('Collections'), T('Shelves to browse'), colls.map((x, i) => collection({ ...x, n: i + 1, used: usedCovers })), { cls: 'bk-track-coll' }));
    if (d.genres.length) out.push(genreCloud(d.genres));
    out.push(h('p', { class: 'bk-note bk-credit' }, T('Covers, ratings and charts from Open Library.')));
    return out;
  }

  const blockHead = (kicker, title, extra = null) => h('div', { class: 'bk-block-head' },
    h('div', {}, kicker ? h('p', { class: 'bk-kicker' }, kicker) : null, h('h3', { class: 'bk-block-title' }, title)), extra);
  const ratingLine = (c) => (c.rating ? [`★ ${c.rating.toFixed(1)}`, c.ratings >= 5 ? T('{0} ratings', count(c.ratings)) : null].filter(Boolean).join(' · ') : null);

  // Top 10 of all time as a ranked list (the first three with their covers).
  function chartOf(items) {
    return h('aside', { class: 'bk-chart', 'aria-label': T('Most read of all time') },
      blockHead(T('Top 10'), T('Most read of all time')),
      h('ol', { class: 'bk-chart-list' }, items.slice(0, 10).map((c, i) => h('li', {},
        h('button', { type: 'button', class: `bk-chart-row${i < 3 ? ' is-top' : ''}`, onclick: () => openWork(c) },
          h('b', { class: 'bk-rank' }, String(i + 1).padStart(2, '0')),
          cover(c, 'bk-cover bk-cover-xs'),
          h('span', { class: 'bk-chart-text' },
            h('span', { class: 'bk-chart-title' }, c.title),
            h('span', { class: 'bk-chart-by' }, [c.authors?.[0], c.readers ? T('{0} readers', count(c.readers)) : null].filter(Boolean).join(' · ') || ' ')),
          c.inLibrary ? h('span', { class: 'bk-have', title: T('In library'), 'aria-label': T('In library') }, svg('check')) : null)))));
  }

  // The pick of the week: the best rated of the week's books (with enough ratings to mean something).
  const pickOf = (items) => items.filter((c) => c.rating && c.ratings >= 10).sort((a, b) => b.rating - a.rating)[0] || items[0] || null;
  const blurbs = new Map();
  function leadOf(lead, week = []) {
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
    const more = week.filter((c) => c.id !== lead.id).sort((a, b) => (b.rating || 0) - (a.rating || 0)).slice(0, 4);
    return h('article', { class: 'bk-lead', 'data-id': lead.id, style: `--bk-hue:${hueOf(lead.title)}` },
      blockHead(T('Pick of the week'), T('Best rated this week')),
      h('div', { class: 'bk-lead-main' },
        h('button', { type: 'button', class: 'bk-lead-art', onclick: () => openWork(lead), 'aria-label': lead.title }, cover(lead, 'bk-cover bk-cover-lg')),
        h('div', { class: 'bk-lead-body' },
          h('h3', { class: 'bk-lead-title' }, lead.title),
          lead.authors?.length ? h('p', { class: 'bk-lead-by' }, T('by {0}', authorLine(lead))) : null,
          ratingLine(lead) ? h('p', { class: 'bk-lead-rating' }, ratingLine(lead)) : null,
          desc,
          facts.length ? h('p', { class: 'bk-lead-facts' }, facts.map((x) => h('span', {}, String(x)))) : null,
          h('div', { class: 'bk-row' }, h('button', { type: 'button', class: 'btn-primary', onclick: () => openWork(lead) }, lead.inLibrary ? T('Read') : T('View'))))),
      // the next best rated of the week along the bottom, so the card has no empty floor beside the taller chart
      more.length ? h('div', { class: 'bk-lead-more' },
        h('p', { class: 'bk-kicker' }, T('Also rated well this week')),
        h('div', { class: 'bk-lead-more-row' }, more.map((c) => h('button', { type: 'button', class: 'bk-lead-mini', onclick: () => openWork(c) },
          cover(c, 'bk-cover bk-cover-xs'),
          h('span', { class: 'bk-chart-text' },
            h('span', { class: 'bk-chart-title' }, c.title),
            h('span', { class: 'bk-chart-by' }, ratingLine(c) ? `★ ${c.rating.toFixed(1)}` + (c.authors?.[0] ? ` · ${c.authors[0]}` : '') : (c.authors?.[0] || ' '))))))) : null);
  }

  // Every genre as chips, the first ten until More.
  function genreCloud(genres) {
    const shown = genresOpen ? genres : genres.slice(0, 14);
    return h('section', { class: 'bk-genres', 'aria-label': T('Genres') },
      blockHead(T('Browse'), T('Every genre')),
      h('div', { class: 'bk-genre-cloud' },
        shown.map((g) => h('button', { type: 'button', class: 'bk-gchip', onclick: () => openList({ genre: g.id, title: g.name }) }, T(g.name))),
        genres.length > 14 ? h('button', { type: 'button', class: 'bk-gchip more', 'aria-expanded': String(genresOpen), onclick: () => { genresOpen = !genresOpen; render(); } },
          genresOpen ? T('Fewer') : T('More genres')) : null));
  }

  // Lists picked out of everything on the page: [title, caption, items].
  function quickLists(d) {
    const seen = new Set(), pool = [];
    for (const c of [...d.hero, ...d.trending, ...d.top, ...d.rows.flatMap((r) => r.items)]) if (!seen.has(c.id)) { seen.add(c.id); pool.push(c); }
    const best = (a, b) => (b.rating || 0) - (a.rating || 0);
    return [
      [T('Series to start'), T('Book one, more waiting'), pool.filter((c) => c.series && c.seriesPos === 1).sort(best)],
      [T('Quick reads'), T('Under 250 pages'), pool.filter((c) => c.pages && c.pages < 250).sort(best)],
      [T('Stood the test of time'), T('Written before 1960'), pool.filter((c) => c.year && c.year < 1960).sort(best)],
      [T('Loved by readers'), T('Rated 4 or more'), pool.filter((c) => c.rating >= 4 && c.ratings >= 25).sort(best)],
    ].filter(([, , items]) => items.length >= 3);
  }

  function searchBody() {
    if (searchErr) return [h('div', { class: 'bk-empty' }, h('h3', {}, T('Search didn’t work')), h('p', {}, searchErr), h('button', { type: 'button', class: 'chip', onclick: () => { const q = query; query = ''; runSearch(q); } }, T('Try again')))];
    if (!results) return [h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }), patience(WAIT.search(), searchSince || Date.now()))];
    if (!results.items.length) return [h('div', { class: 'bk-empty' }, h('h3', {}, T('Nothing found')), h('p', {}, T('Nothing found for “{0}”.', query), ' ', T('Check the spelling, or try the author’s name.')),
      // "Brott och straff" while reading in English: it's there, in the other languages.
      readLang === 'any' ? null : h('button', { type: 'button', class: 'chip', onclick: () => setReadLang('any') }, T('Search in all languages')))];
    return [h('section', { class: 'bk-section' },
      h('h3', { class: 'bk-h3' }, results.corrected ? T('Showing results for “{0}”', results.corrected.query) : T('Results for “{0}”', query)),
      results.corrected ? h('button', { type: 'button', class: 'bk-link bk-instead', onclick: () => runSearch(query, true) }, T('Search for “{0}” instead', query)) : null,
      h('div', { class: 'bk-tiles' }, results.items.map((c) => tile(c))),
      results.more ? h('div', { class: 'bk-more-row' }, h('button', { type: 'button', class: 'chip', disabled: searching, onclick: moreResults }, searching ? T('Loading…') : T('Show more'))) : null)];
  }

  // A genre's See all: sorted by most popular, trending or top rated, more as you scroll.
  function openList(spec) {
    const y = window.scrollY;
    // A list picked out of the front page (spec.items) is shown as it is: no paging, no sort.
    const L = spec.items ? { ...spec, fixed: true, sort: null, items: [...spec.items], page: 1, more: false, busy: false, error: null }
      : { ...spec, sort: 'popular', items: [], page: 0, more: true, busy: false, error: null };
    list = L;
    pushOverlay(() => { if (list === L) { list = null; listIO?.disconnect(); render(); if (tab === 'discover') requestAnimationFrame(() => window.scrollTo({ top: y })); } });
    render();
    window.scrollTo({ top: 0 });
    loadList();
  }
  async function loadList() {
    const L = list;
    if (!L || L.fixed || L.busy || !L.more) return;
    L.busy = true; render();
    const page = L.page + 1, s = L.sort;
    try {
      const r = await api(`/api/books/catalogue/genre?id=${encodeURIComponent(L.genre)}&sort=${s}&page=${page}&${lq()}`);
      if (list !== L || L.sort !== s) return;
      const seen = new Set(L.items.map((c) => c.id));
      L.items.push(...r.items.filter((c) => !seen.has(c.id)));
      L.page = page; L.more = Boolean(r.more && r.items.length); L.error = null;
    } catch (e) { if (list === L) L.error = e.message; }
    finally { L.busy = false; if (list === L) draw(); }
  }
  function listBody() {
    const L = list;
    listIO?.disconnect();
    const kids = [h('div', { class: 'mg-list-head' },
      h('button', { type: 'button', class: 'back-link mg-back', onclick: () => closeTopOverlay() }, T('Discover')),
      h('h2', { class: 'mg-list-title' }, T(L.title)),
      L.note ? h('p', { class: 'bk-note' }, L.note) : null,
      L.fixed ? null : h('div', { class: 'mg-chips', role: 'group', 'aria-label': T('Sort') },
        [['popular', T('Most popular')], ['trending', T('Trending')], ['rated', T('Top rated')]].map(([v, label]) => h('button', {
          type: 'button', class: 'mg-chip small', 'aria-pressed': String(L.sort === v),
          onclick: () => { if (L.sort === v) return; Object.assign(L, { sort: v, items: [], page: 0, more: true, error: null, busy: false }); loadList(); },
        }, label))))];
    if (L.items.length) kids.push(h('div', { class: 'bk-tiles' }, L.items.map((c) => tile(c))));
    if (L.error) kids.push(h('div', { class: 'bk-empty' }, h('p', {}, L.error), h('button', { type: 'button', class: 'chip', onclick: () => { L.error = null; loadList(); } }, T('Try again'))));
    else if (L.busy) kids.push(h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }), T('Loading…')));
    else if (!L.items.length) kids.push(h('div', { class: 'bk-empty' }, h('p', {}, T('Nothing here yet.'))));
    else if (L.more) {
      const more = h('button', { type: 'button', class: 'chip mg-more', onclick: () => loadList() }, T('Show more'));
      listIO = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { listIO.disconnect(); loadList(); } }, { rootMargin: '600px 0px' });
      requestAnimationFrame(() => { if (more.isConnected) listIO.observe(more); });
      kids.push(h('div', { class: 'bk-more-row' }, more));
    }
    return kids;
  }

  // ---------- sheets ----------

  // Lilin's own yes/no box (the browser's confirm() shows the site's address and looks out of place).
  // `item` (optional): the thing it's about, shown as a small card (a cover, its name, a line under it).
  function askSure({ title, text = '', ok, danger = false, item = null }) {
    return new Promise((resolve) => {
      let done = false, answer = false;
      const prev = document.activeElement;
      // Back answers no and closes only this box (it used to close the page under it and leave the question up).
      const shut = () => {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        wrap.classList.add('is-closing');
        setTimeout(() => wrap.remove(), 160);
        prev?.focus?.({ preventScroll: true });
        resolve(answer);
      };
      const finish = (v) => { if (done) return; answer = v; closeTopOverlay(); setTimeout(shut, 700); };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
        else if (e.key === 'Tab') { const b = [...wrap.querySelectorAll('button')]; const i = b.indexOf(document.activeElement); e.preventDefault(); b[(i + (e.shiftKey ? -1 : 1) + b.length) % b.length].focus(); }
      };
      const no = h('button', { type: 'button', class: 'chip', onclick: () => finish(false) }, T('Cancel'));
      const yes = h('button', { type: 'button', class: `chip${danger ? ' bk-ask-danger' : ' primary'}`, onclick: () => finish(true) }, danger ? svg('trash') : null, ok);
      const wrap = h('div', { class: 'bk-ask-wrap', onclick: (e) => { if (e.target === wrap) finish(false); } },
        h('div', { class: `bk-ask${danger ? ' is-danger' : ''}`, role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
          h('h3', { class: 'bk-ask-title' }, title),
          item ? h('div', { class: 'bk-ask-item' }, item.lead || null,
            h('div', { class: 'bk-ask-item-txt' }, h('b', {}, item.name), item.sub ? h('span', {}, item.sub) : null)) : null,
          text ? h('p', { class: 'bk-ask-text' }, text) : null,
          h('div', { class: 'bk-ask-btns' }, no, yes)));
      document.body.append(wrap);
      pushOverlay(shut);
      document.addEventListener('keydown', onKey, true);
      requestAnimationFrame(() => (danger ? no : yes).focus());
    });
  }

  function openSheet(build) {
    closeSheetNow();
    const el = h('div', { class: 'bk-sheet', role: 'dialog', 'aria-modal': 'true' });
    // On big screens the sheet is a pop-out panel: a click on the dimmed page around it closes it, like a film's page.
    el.addEventListener('click', (e) => { if (e.target === el) closeTopOverlay(); });
    const s = { el, render: null };
    sheet = s;
    document.body.append(el);
    document.documentElement.classList.add('bk-lock');
    pushOverlay(() => { if (sheet === s) closeSheetNow(); });
    // One panel for the sheet's life: redraws (details, marks, readers arriving) swap what's inside it, so the pop-in
    // doesn't replay three times while it loads.
    const inner = h('div', { class: 'bk-sheet-inner' });
    el.append(inner);
    s.render = () => { if (sheet === s) inner.replaceChildren(...h('div', {}, build(s)).childNodes); };
    s.render();
    return s;
  }
  function closeSheetNow() {
    sheet?.el.remove();
    sheet = null;
    if (!reader) document.documentElement.classList.remove('bk-lock');
  }
  // Under the author, like a comic's sheet: ★ score, then year, length and readers.
  const metaLine = (b) => {
    const bits = [
      b.rating ? h('span', { class: 'bk-stars', title: b.ratings ? T('{0} ratings', count(b.ratings)) : null }, h('b', { 'aria-hidden': 'true' }, '★'), ` ${b.rating.toFixed(1)}`) : null,
      b.year ? h('span', {}, String(b.year)) : null,
      b.pages ? h('span', {}, T('{0} pages', b.pages)) : null,
      b.chapterLine || b.chapterCount ? h('span', {}, b.chapterLine || T('{0} chapters', b.chapterCount)) : null,
      b.readMins ? h('span', {}, b.readMins < 60 ? T('{0} min', b.readMins) : T('about {0} h', Math.round(b.readMins / 60))) : null,
      b.readers ? h('span', { class: 'bk-s-readers' }, T('{0} readers', count(b.readers))) : null,
    ].filter(Boolean);
    return bits.length ? h('p', { class: 'bk-s-meta' }, bits) : null;
  };
  // Over the title: the series it belongs to.
  const seriesKicker = (b) => b.series ? (b.seriesPos != null ? T('{0}, book {1}', b.series, b.seriesPos) : b.series) : null;
  // What the copy is, before anyone downloads it: PDFs don't get the reader's text size or themes.
  const FORMAT_NOTES = { epub: ['EPUB', 'Opens in Lilin’s reader'], txt: ['TXT', 'Opens in Lilin’s reader'], pdf: ['PDF', 'Opens in the PDF viewer: no text size or themes'] };
  const formatLine = (format) => {
    const f = FORMAT_NOTES[String(format || '').toLowerCase()];
    return f ? h('p', { class: `bk-note bk-fmt-line${format === 'pdf' ? ' is-pdf' : ''}` }, h('span', { class: 'bk-fmt' }, f[0]), T(f[1])) : null;
  };
  // The header's picture: the cover shrunk to a few dozen pixels (blurred while small) and stretched back up, which
  // reads as a soft blur without a CSS blur filter repainting a screen-wide image on every frame of the pop-in.
  const softCache = new Map();
  function softBackdrop(src) {
    const el = h('div', { class: 'bk-s-bg', 'aria-hidden': 'true' });
    const show = (url) => { el.style.backgroundImage = `url("${url}")`; el.classList.add('is-in'); el.classList.toggle('is-raw', url === src); };
    const hit = softCache.get(src);
    if (typeof hit === 'string') { show(hit); el.classList.add('no-fade'); return el; }
    const load = hit || (() => {
      const p = new Promise((resolve) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => {
          try {
            const c = document.createElement('canvas');
            c.width = 36; c.height = 54;
            const x = c.getContext('2d');
            x.filter = 'blur(1.5px)';
            x.drawImage(img, -3, -3, 42, 60);
            const url = c.toDataURL('image/jpeg', .85);
            softCache.set(src, url); resolve(url);
          } catch { softCache.set(src, src); resolve(src); } // another site's cover (no canvas access): CSS blur instead
        };
        img.onerror = () => { softCache.delete(src); resolve(null); };
        img.src = src;
      });
      softCache.set(src, p);
      return p;
    })();
    load.then((url) => { if (url) show(url); });
    return el;
  }
  // The book's colour, picked from its cover the way a comic's sheet is (one strong hue, lifted to read on the dark).
  const tintCache = new Map();
  function coverTint(src) {
    if (!src) return Promise.resolve(null);
    if (!tintCache.has(src)) tintCache.set(src, new Promise((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        try {
          const N = 24, c = document.createElement('canvas');
          c.width = c.height = N;
          const g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(img, 0, 0, N, N);
          const px = g.getImageData(0, 0, N, N).data;
          const bins = Array.from({ length: 18 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
          let total = 0;
          for (let i = 0; i < px.length; i += 4) {
            const r = px[i] / 255, gg = px[i + 1] / 255, bb = px[i + 2] / 255;
            const max = Math.max(r, gg, bb), min = Math.min(r, gg, bb), l = (max + min) / 2, d = max - min;
            if (d < 0.08 || l < 0.1 || l > 0.94) continue;
            const sat = d / (1 - Math.abs(2 * l - 1));
            let hue = max === r ? ((gg - bb) / d) % 6 : max === gg ? (bb - r) / d + 2 : (r - gg) / d + 4;
            hue = (hue * 60 + 360) % 360;
            const w = sat * sat * (1 - Math.abs(l - 0.5));
            const bin = bins[Math.floor(hue / 20) % 18];
            bin.w += w; bin.r += px[i] * w; bin.g += px[i + 1] * w; bin.b += px[i + 2] * w;
            total += w;
          }
          const best = bins.reduce((a, b) => (b.w > a.w ? b : a));
          resolve(total / (N * N) > 0.045 && best.w > 0 ? liftTint([best.r / best.w, best.g / best.w, best.b / best.w]) : null);
        } catch { resolve(null); } // another site's cover (no canvas access): the site's colour
      };
      img.onerror = () => resolve(null);
      img.src = src;
    }));
    return tintCache.get(src);
  }
  // Same hue, saturation 45-85 %, lightness 64 %: bright enough on the dark sheet, never neon.
  function liftTint([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let hue = d === 0 ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    hue = (hue * 60 + 360) % 360;
    const l0 = (max + min) / 2;
    const sat = Math.min(0.85, Math.max(0.45, d === 0 ? 0 : d / (1 - Math.abs(2 * l0 - 1))));
    const l = 0.64, c = (1 - Math.abs(2 * l - 1)) * sat, x = c * (1 - Math.abs(((hue / 60) % 2) - 1)), m = l - c / 2;
    const [a, bb, cc] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
    return [a, bb, cc].map((v) => Math.round((v + m) * 255));
  }
  function tintSheet(s, src) {
    if (!s || s.tintFor === src) return;
    s.tintFor = src;
    coverTint(src).then((tint) => {
      if (sheet !== s || s.tintFor !== src) return;
      s.el.classList.toggle('bk-tinted', Boolean(tint));
      if (tint) s.el.style.setProperty('--bk-tint', tint.join(' '));
      else s.el.style.removeProperty('--bk-tint');
    });
  }
  // A book's pop-out as two panes: the header and blurb on the left, Contents (or genres and facts) on the right. On big
  // screens the card never grows past the window and each pane scrolls on its own; on phones they simply stack.
  const panes = (main, side) => [
    h('div', { class: 'bk-s-main' }, main),
    side ? h('div', { class: 'bk-s-side bk-pad' }, side) : null,
    side ? h('button', { type: 'button', class: 'bk-sheet-close bk-card-close', 'aria-label': T('Close'), onclick: () => closeTopOverlay() }, svg('x', 'bk-ico bk-ico-x')) : null,
  ];
  // The header, laid out like a comic's sheet: cover on the left; kicker, title, author and the ★ line beside it; the
  // buttons under them (beside the cover on wide screens, full width under both on phones).
  const sheetTop = (b, kicker, actions, below = null) => {
    tintSheet(sheet, b.cover);
    sheet?.el.classList.add('is-book'); // the book's own pop-out card on big screens (books.css)
    return h('div', { class: 'bk-s-top', style: `--bk-hue:${hueOf(b.title)}` },
      b.cover ? softBackdrop(b.cover) : null,
      h('button', { type: 'button', class: 'bk-sheet-close', 'aria-label': T('Close'), onclick: () => closeTopOverlay() }, svg('back'), svg('x', 'bk-ico bk-ico-x')),
      h('div', { class: 'bk-s-hero' },
        cover(b, 'bk-cover bk-cover-lg'),
        h('div', { class: 'bk-s-info' },
          kicker ? h('p', { class: 'bk-kicker' }, kicker) : null,
          h('h2', { class: 'bk-s-title' }, b.title),
          b.authors?.length ? h('p', { class: 'bk-s-by' }, authorLine(b)) : null,
          metaLine(b)),
        actions || below ? h('div', { class: 'bk-s-do' }, actions, below) : null));
  };
  // Genres as pills under the header, over the blurb (the comic sheet's order). Catalogue subjects are a pile (ebi
  // 12-15: "PSYCHOLOGY / Social Psychology" next to "psychology"): short ones, each once whatever its case, eight at most.
  const genrePills = (subjects, cls = 'bk-pad bk-tags') => {
    const tags = [];
    for (const t of subjects || []) {
      const v = String(t).trim();
      if (!v || v.length > 28 || /[/:;(]|--/.test(v) || tags.some((x) => x.toLowerCase() === v.toLowerCase())) continue;
      tags.push(v === v.toUpperCase() ? v.charAt(0) + v.slice(1).toLowerCase() : v);
      if (tags.length >= 8) break;
    }
    return tags.length ? h('ul', { class: cls }, tags.map((t) => h('li', { class: 'bk-tag' }, t))) : null;
  };
  // A Discover book's side column: its genres, then a few quiet facts (how long it is to read, the score, how many
  // read it). The blurb gets the wide column beside it.
  const workAside = (b, d) => {
    const pages = Number(b.pages) || 0;
    const hours = pages ? pages * 1.25 / 60 : 0; // ~300 words a page at ~240 a minute
    const facts = [
      b.year ? [T('Published'), String(b.year)] : null,
      pages ? [T('Length'), T('{0} pages', pages)] : null,
      pages ? [T('Reading time'), hours < 1 ? T('under an hour') : T('about {0} h', Math.round(hours))] : null,
      b.rating ? [T('Rating'), `★ ${b.rating.toFixed(1)}`] : !pages && b.readers ? [T('Readers'), count(b.readers)] : null,
    ].filter(Boolean);
    const genres = genrePills(d.subjects, 'bk-tags bk-s-genres');
    if (!genres && !facts.length) return null;
    return h('aside', { class: 'bk-s-aside' },
      genres ? h('h3', { class: 'bk-s-label' }, T('Genres')) : null, genres,
      facts.length ? h('dl', { class: 'bk-s-side-facts' }, facts.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))) : null);
  };
  // Blurbs from catalogues often carry Markdown: *italic*, **bold**, [links](…). Shown as text, never as HTML.
  const richText = (text) => String(text).replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1').split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|_[^_\n]+_)/)
    .map((part) => /^\*\*.+\*\*$/.test(part) ? h('strong', {}, part.slice(2, -2))
      : /^(\*|_).+(\*|_)$/.test(part) && part.length > 2 ? h('em', {}, part.slice(1, -1)) : part);
  // The blurb, cut at a few lines with a More only when there really is more (measured once it's on the page).
  const descBlock = (text, cls = '') => {
    // Some files start their blurb with a label ("SUMMARY: The Bell Jar is…"): the heading above already says it.
    text = String(text || '').replace(/^\s*(?:summary|description|synopsis|about the book|book description)\s*[:–—-]\s*/i, '');
    if (!text) return null;
    // Real paragraphs (a blank line between them in the text, else each line), spaced like a book page rather than
    // the empty line pre-line left between them.
    const lines = String(text).replace(/\r/g, '').trim();
    const paras = (/\n\s*\n/.test(lines) ? lines.split(/\n\s*\n+/) : lines.split(/\n+/)).map((t) => t.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
    const p = h('div', { class: 'bk-desc clamp' }, paras.map((t) => h('p', {}, richText(t))));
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

  // The book sheet's Contents, laid out like a show's episode list: big numbers, chapters you've read dimmed with a
  // tick, the one you're in lit in your colour with Continue, minutes per chapter from its words. Front and back
  // matter (cover, copyright, acknowledgements…) sits small and unnumbered; "Part One" lines become dividers.
  // How many numbered chapters the Contents list shows (the header line and the facts say the same number).
  const chapterCountOf = (d) => contentsKinds(contentsItems(d), d.title, { bodyStart: d.bodyStart ?? null }).filter((k) => k.kind === 'ch').length || null;
  // "20 chapters + Foreword": the numbered chapters and the other rows the Contents list shows (the reader's list too).
  const chapterSummary = (d) => {
    const kinds = contentsKinds(contentsItems(d), d.title, { bodyStart: d.bodyStart ?? null }).filter((k) => !['title', 'dup', 'sub', 'part'].includes(k.kind));
    const chs = kinds.filter((k) => k.kind === 'ch').length;
    const other = kinds.filter((k) => k.kind !== 'ch');
    if (!chs) return null;
    const base = chs === 1 ? T('1 chapter') : T('{0} chapters', chs);
    if (!other.length) return base;
    return other.length === 1 ? T('{0} + {1}', base, other[0].title) : T('{0} + {1} more', base, other.length);
  };
  function contentsList(d, p) {
    const items = contentsItems(d);
    const reading = p && p.percent >= 1 && !p.done ? p.chapter : null;
    const kinds = contentsKinds(items, d.title, { bodyStart: d.bodyStart ?? null });
    const hidden = (i) => ['title', 'dup', 'sub'].includes(kinds[i].kind); // title pages, repeats, sections in a chapter
    // The entry you're in: the last shown one that starts at or before your chapter.
    let hereIdx = -1;
    if (reading != null) items.forEach((c, i) => { if (c.chapter <= reading && !hidden(i)) hereIdx = i; });
    // Minutes: the chapters from this entry up to the next entry that starts in a later chapter (sub-sections of one
    // file share it, so only the first of them gets a time).
    const words = (d.chapters || []).map((c) => c.words || 0);
    const perEntry = items.some((c) => Number.isFinite(c.words));
    const mins = items.map((c, i) => {
      if (perEntry) { // the server measured each entry: its own words plus the sections folded into it
        let w = c.words || 0;
        for (let k = i + 1; k < items.length && kinds[k].kind === 'sub'; k++) w += items[k].words || 0;
        return w ? Math.max(1, Math.round(w / 240)) : 0;
      }
      if (items[i - 1]?.chapter === c.chapter && !items[i - 1].split) return 0;
      const next = items.slice(i + 1).find((x) => x.chapter > c.chapter)?.chapter ?? words.length;
      let w = 0;
      for (let k = c.chapter; k < next; k++) w += words[k] || 0;
      return w ? Math.max(1, Math.round(w / 240)) : 0;
    });
    const rows = items.map((c, i) => {
      const { kind, n, title } = kinds[i];
      const isHere = i === hereIdx;
      const isRead = p?.done || (reading != null && (c.chapter < reading || (c.chapter === reading && i < hereIdx)));
      const meta = [
        isHere ? h('span', { class: 'bk-ch-cont' }, T('Continue here')) : isRead ? h('span', { class: 'bk-ch-read' }, svg('check'), T('Read')) : null,
        mins[i] && kind !== 'extra' ? h('span', {}, T('{0} min', mins[i])) : null,
      ].filter(Boolean);
      const go = () => (isHere ? openReader(d) : openReader(d, { chapter: c.chapter, frag: c.frag })); // "Continue here": your place, not the chapter's start
      if (hidden(i)) return null;
      if (kind === 'part') return h('li', { class: 'bk-ch-part' }, h('button', { type: 'button', onclick: go }, title));
      return h('li', {}, h('button', {
        type: 'button', class: `bk-ch is-${kind}${isHere ? ' is-here' : ''}${isRead ? ' is-read' : ''}`, 'aria-current': isHere ? 'true' : null, onclick: go,
      },
      h('span', { class: 'bk-ch-n', 'aria-hidden': 'true' }, n != null ? String(n).padStart(2, '0') : ''),
      h('span', { class: 'bk-ch-body' }, h('span', { class: 'bk-ch-t' }, title), meta.length ? h('span', { class: 'bk-ch-meta' }, meta) : null)));
    });
    // Where you are, at a glance: one cell per numbered chapter (only when there are few enough to read as cells).
    const nums = items.map((c, i) => ({ c, i })).filter(({ i }) => kinds[i].kind === 'ch');
    const started = nums.some(({ c, i }) => i === hereIdx || p?.done || (reading != null && c.chapter < reading));
    const cells = started && nums.length >= 3 && nums.length <= 40 ? h('ol', { class: 'bk-cells', 'aria-hidden': 'true' }, nums.map(({ c, i }) =>
      h('li', { class: i === hereIdx ? 'n' : (p.done || (reading != null && (c.chapter < reading || (c.chapter === reading && i < hereIdx)))) ? 'w' : null }))) : null;
    if (!rows.some(Boolean)) return null; // only a "Start" or a title page: no contents worth showing
    const list = h('ol', { class: 'bk-toc bk-s-toc bk-chs' }, rows.filter(Boolean));
    // Wide screens scroll the list inside its column: open it at the chapter you're in.
    if (hereIdx > 2) requestAnimationFrame(() => {
      const el = list.querySelector('.is-here');
      // the list scrolls on its own, or (in the big-screen card) the whole Contents pane does
      const box = [list, list.closest('.bk-s-side')].find((x) => x && x.scrollHeight > x.clientHeight + 4);
      if (el && box) box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 56;
    });
    const readN = nums.filter(({ c, i }) => p?.done || (reading != null && (c.chapter < reading || (c.chapter === reading && i < hereIdx)))).length;
    return h('section', { class: 'bk-s-contents' },
      h('h3', { class: 'bk-s-label' }, T('Contents'), h('span', { class: 'bk-count' }, String(nums.length || items.length)),
        p && p.percent >= 1 && nums.length ? h('span', { class: 'bk-s-label-r' }, p.done ? T('All read') : T('{0} of {1} read', readN, nums.length)) : null),
      cells, list);
  }

  // A book in the library: what it is, Read / Continue, its contents, download, delete.
  function openBook(b) {
    let d = null, err = null;
    const st = { marks: null, people: [], picking: false };
    const undo = async (reset) => { const p = await unfinish(d || b, reset); if (p !== undefined) { b.progress = p; if (d) d.progress = p; s.render(); } };
    const s = openSheet(() => {
      const book = d || b;
      const p = book.progress;
      const kicker = seriesKicker(book);
      const read = gone(book) ? h('p', { class: 'bk-note' }, T('This book’s file isn’t on the server any more. Remove it from your library, or find it again in Discover.'))
        : book.broken ? h('p', { class: 'bk-note' }, T('Lilin couldn’t read this file. Download it to open it elsewhere.'))
        : h('button', { type: 'button', class: 'chip primary', onclick: () => openReader(book) }, book.format === 'pdf' ? T('Open') : p && p.percent >= 1 && (!p.done || readingAgain(p)) ? T('Continue · {0} %', Math.round(p.percent)) : p?.done ? T('Read again') : T('Read'));
      const ro = readOnly();
      const actions = ro ? h('div', { class: 'bk-row' }, read) : gone(book) ? h('div', { class: 'bk-row' }, read,
        h('button', { type: 'button', class: 'chip primary', onclick: () => del(book) }, svg('trash'), T('Remove from your library'))) : h('div', { class: 'bk-row' }, read,
        h('a', { class: 'chip', href: `/api/books/${book.id}/file?download=1`, download: '' }, svg('download'), T('Download')),
        canKeep(book) || shelf.entry(book.id) ? keepButton(book) : null,
        st.people?.length ? h('button', { type: 'button', class: `chip${st.picking ? ' on' : ''}`, 'aria-expanded': String(Boolean(st.picking)), onclick: () => { st.picking = !st.picking; s.render(); } }, T('Read with…')) : null,
        // Undo a Finished (a jump to the last page used to mark books read) or start over.
        p?.done ? h('button', { type: 'button', class: 'chip', onclick: () => undo(false) }, svg('undo'), T('Mark as not finished')) : null,
        p && (p.percent > 0 || p.done) ? h('button', { type: 'button', class: 'chip', onclick: () => undo(true) }, svg('restart'), T('Reset progress')) : null,
        // Remove: a quiet icon at the end of the row, not a button as loud as Read
        d?.canDelete ? h('button', { type: 'button', class: 'chip bk-icon-chip bk-remove', title: T('Remove'), 'aria-label': T('Remove'), onclick: () => del(book) }, svg('trash')) : null);
      // Where you are, right under Continue (the header, not a line of its own further down).
      const where = p && p.percent >= 1 ? h('div', { class: 'bk-s-progress' }, bar(p.percent), p.done ? T('Finished') : T('{0} % read', Math.round(p.percent))) : null;
      // Only a weak copy could be found (the server's poorCopy: pictures missing, cut paragraphs…): said once, quietly,
      // here on its page, never as a badge on the cover.
      const rough = book.poorCopy ? h('p', { class: 'bk-note bk-poor' }, T('This copy has some rough edges (missing pictures or odd line breaks).')) : null;
      // The header line: ★, then how many chapters and about how long it takes (from the words in the file).
      const words = (d?.chapters || []).reduce((t, c) => t + (c.words || 0), 0);
      const chapterCount = d && book.format !== 'pdf' ? chapterCountOf(d) : null;
      const kids = [sheetTop({ ...book, chapterCount, chapterLine: d && book.format !== 'pdf' ? chapterSummary(d) : null, readMins: words ? Math.round(words / 240) : null }, kicker, actions, where || rough ? [where, rough].filter(Boolean) : null)];
      if (err) kids.push(h('p', { class: 'bk-note bk-pad' }, err));
      else if (!d) kids.push(h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' })));
      else {
        // About on the left (blurb + the file's facts), contents beside it on wide screens (under it on phones).
        const facts = [
          [T('Format'), book.format?.toUpperCase()],
          [book.format === 'pdf' ? T('Pages') : T('Chapters'), (book.format !== 'pdf' && chapterSummary(d)) || book.parts || null],
          [T('Size'), bytes(book.size)],
          [T('Added'), fmtDate(d.added)],
        ].filter(([, v]) => v);
        const about = h('section', { class: 'bk-s-about' },
          d.description ? h('h3', { class: 'bk-s-label' }, T('About this book')) : null,
          descBlock(d.description),
          h('dl', { class: 'bk-s-facts' }, facts.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, String(v))))));
        const toc = d.contents.length ? contentsList(d, p) : null;
        kids.push(readWith(book, s, st));
        kids.push(h('div', { class: 'bk-s-body bk-pad is-single' }, about));
        return panes(kids, toc);
      }
      return panes(kids);
    });
    s.bookId = b.id;
    s.book = () => d || b;
    // Back from reading: your new place on the button, the line under it and the contents.
    s.refresh = () => api(`/api/books/${b.id}`).then((x) => { d = x; b.progress = x.progress; err = null; s.render(); }).catch(() => {});
    api(`/api/books/${b.id}`).then((x) => { d = x; if (!readOnly()) { shelf.follow(x); fetchAhead(x); } }).catch((e) => { err = e.message; }).finally(() => s.render());
    if (b.format !== 'pdf') {
      api(`/api/books/${b.id}/marks`).then((x) => { st.marks = x; if (x.readers?.length) s.render(); }).catch(() => {}); // (drawn again only for what it shows: friends reading it)
      api(`/api/books/${b.id}/friends`).then((x) => { st.people = x.people; if (x.people?.length) s.render(); }).catch(() => {});
    }
  }
  async function del(book) {
    // Your library only: the file stays on the server while anyone else has the book in theirs.
    if (!(await askSure({ title: T('Remove from your library?'), item: { lead: cover(book, 'bk-cover bk-cover-sm bk-ask-cover'), name: book.title, sub: book.authors?.[0] || '' }, text: T('Your place in it goes too.'), ok: T('Remove'), danger: true }))) return;
    try {
      await api(`/api/books/${book.id}/delete`, jsonPost({}));
      if (shelf.entry(book.id)) shelf.drop(book.id);
      shelf.forgetPlace(book.id);
      forgetHave(book.id);
      toast(T('Removed {0} from your library', book.title));
      // From the book's page: back to where it was opened. From a cover's menu there's no page to close (closing the
      // top screen then left an open series or list behind).
      if (sheet?.bookId === book.id) closeTopOverlay();
      load(true);
    } catch (e) { toast(e.message); }
  }

  // A Discover book: blurb, rating, its series, and Read now / Add to library once the book source has a copy.
  function openWork(c) {
    let d = null, err = null;
    let copy, copyErr = null, source = null; // copy: undefined while looking, null when there's none
    let lookSince = Date.now();
    // Long waits are asked in rounds (a big book from a slow mirror takes minutes; behind Cloudflare one request may
    // not last 100 s): the server answers {pending} after `wait` seconds and the next ask joins the same job. Closing
    // the sheet stops the look for a copy, but a book being fetched carries on: the library shows it on its way, and
    // a toast says when it's in (or why not).
    const alive = () => sheet === s;
    const add = async (read) => {
      if (getting.has(c.id)) return;
      getting.set(c.id, { title: c.title, since: Date.now(), read });
      s.render();
      const open = () => (sheet?.workId === c.id ? sheet : null); // this book's page, this one or opened again since
      try {
        const r = await askOn(() => api('/api/books/catalogue/add', jsonPost({ id: c.id, lang: readLang, wait: 60 })), () => true);
        getting.delete(c.id);
        c.inLibrary = r.book.id;
        markHave(c.id, r.book.id);
        load(true);
        toast(T('Added {0} to the library', r.book.title));
        open()?.arrived(r.book.id);
        if (read && open()) closeThen(() => openReader(r.book));
      } catch (e) {
        getting.delete(c.id);
        toast(open() ? e.message : T('{0} didn’t arrive: {1}', c.title, e.message));
        open()?.render();
        if (active && tab === 'library') render();
      }
    };
    const s = openSheet(() => {
      const book = d ? { ...c, ...d, cover: c.cover || d.cover } : c;
      const kicker = seriesKicker(book);
      const coming = getting.get(c.id);
      let actions;
      if (book.inLibrary) actions = h('div', { class: 'bk-row' }, h('button', { type: 'button', class: 'chip primary', onclick: () => closeThen(() => openReader(lib?.books.find((b) => b.id === book.inLibrary) || { id: book.inLibrary, title: book.title, authors: book.authors })) }, T('Read')), h('span', { class: 'bk-note' }, svg('check'), T('In your library')));
      else if (copy === undefined) actions = h('p', { class: 'bk-note bk-looking' }, h('span', { class: 'bk-spin bk-spin-sm' }), patience(WAIT.copy(sourceLabel(source)), lookSince));
      else if (copy && lib?.canUpload !== false) actions = h('div', {},
        h('div', { class: 'bk-row' },
          h('button', { type: 'button', class: 'chip primary', disabled: Boolean(coming), onclick: () => add(true) }, coming?.read ? T('Getting the book…') : T('Read now')),
          h('button', { type: 'button', class: 'chip', disabled: Boolean(coming), onclick: () => add(false) }, coming && !coming.read ? null : svg('plus'), coming && !coming.read ? T('Getting the book…') : T('Add to library'))),
        formatLine(copy.format));
      else if (copy) actions = h('div', {}, h('p', { class: 'bk-note' }, T('Ask an owner to add it to the library.')), formatLine(copy.format));
      // a failed lookup (the source or the connection) can be asked again; "no copy" is an answer
      else actions = h('div', {}, h('p', { class: 'bk-note' }, copyErr || T('No copy of this book in {0} right now.', sourceLabel(source))),
        copyErr ? h('div', { class: 'bk-row' }, h('button', { type: 'button', class: 'chip', onclick: () => { copy = undefined; copyErr = null; lookSince = Date.now(); s.render(); lookCopy(); } }, T('Try again'))) : null);
      const kids = [sheetTop(book, kicker, actions)];
      let aside = null;
      if (coming) kids.push(h('p', { class: 'bk-note bk-pad bk-looking' }, h('span', { class: 'bk-spin bk-spin-sm' }), patience(WAIT.fetch(), coming.since)));
      if (err) kids.push(h('p', { class: 'bk-note bk-pad' }, err));
      else if (!d) kids.push(h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' })));
      else {
        const about = h('section', { class: 'bk-s-about' }, d.description ? h('h3', { class: 'bk-s-label' }, T('About this book')) : null, descBlock(d.description));
        aside = workAside(book, d);
        kids.push(h('div', { class: 'bk-s-body bk-pad is-single' }, about));
        const others = (d.seriesBooks || []).filter((x) => x.id !== c.id);
        if (others.length) {
          kids.push(h('section', { class: 'bk-pad bk-s-series' },
            h('h3', { class: 'bk-h3' }, T('More in {0}', d.series)),
            h('div', { class: 'bk-s-row' }, d.seriesBooks.map((x) => tile(x, {
              here: x.id === c.id, onClick: x.id === c.id ? () => {} : () => openWork(x),
              badge: x.seriesPos != null ? h('b', { class: 'bk-pos' }, `#${x.seriesPos}`) : null,
            })))));
        }
      }
      return panes(kids, aside);
    });
    s.workId = c.id;
    s.arrived = (id) => { c.inLibrary = id; if (d) d.inLibrary = id; s.render(); };
    const lookCopy = async () => {
      try {
        let x;
        x = await askOn(() => api(`/api/books/catalogue/copy?id=${encodeURIComponent(c.id)}&${lq()}&wait=60`), alive);
        if (!alive()) return;
        copy = x.copy; source = x.source;
      } catch (e) { if (!alive()) return; copy = null; copyErr = e.message; }
      s.render();
    };
    // The server has the last word on "in your library": a card from before you removed the book still says it is.
    api(`/api/books/catalogue/book?id=${encodeURIComponent(c.id)}&${lq()}`).then((x) => {
      d = x.book;
      if (d.inLibrary) c.inLibrary = d.inLibrary;
      else if (c.inLibrary) { c.inLibrary = null; if (copy === undefined) lookCopy(); }
    }).catch((e) => { err = e.message; }).finally(() => s.render());
    if (!c.inLibrary) lookCopy();
  }
  // A removed book's Discover cards stop saying "In library" (the home rows and search results are kept between visits).
  const discCards = () => [results?.items, list?.items, ...(cat.home ? [cat.home.hero, cat.home.top, cat.home.trending, ...(cat.home.rows || []).map((row) => row.items)] : [])];
  function forgetHave(id) {
    for (const xs of discCards()) for (const x of xs || []) if (x && x.inLibrary === id) x.inLibrary = null;
  }
  // An added book's cards everywhere in Discover (the same book is a separate card in search, a list and the front page).
  function markHave(workId, id) {
    for (const xs of discCards()) for (const x of xs || []) if (x && x.id === workId) x.inLibrary = id;
  }

  // ---------- the reader ----------

  // The server lost the file and there's no copy saved on this device: nothing to open.
  // Nobody who has read a bit of any book here needs telling how pages turn.
  const newReader = () => Boolean(lib && !lib.saved) && !lib.books.some((b) => b.progress?.done || b.progress?.percent >= 5);
  const gone = (b) => Boolean(b?.missing) && !shelf.isSaved(b.id);
  // The chapter Read opens, fetched while the book's page is open (one book's, the last one looked at).
  let aheadOf = null; // { id, chapter, answer }
  function fetchAhead(book) {
    if (book.format === 'pdf' || !book.chapters?.length) return;
    const chapter = openingAt(book) ?? firstSection(book).chapter, mine = { id: book.id, chapter, answer: api(`/api/books/${book.id}/chapter/${chapter}`) };
    aheadOf = mine;
    mine.answer.catch(() => { if (aheadOf === mine) aheadOf = null; });
  }
  function openReader(book, at = null) {
    if (gone(book)) { openBook(book); return; }
    if (readOnly()) { toast(T('Books don’t open while you’re viewing as someone else.')); return; }
    // Not sure what the file is (a Discover card): ask first, PDFs need the PDF viewer.
    if (!book.format) { api(`/api/books/${book.id}`).then((b) => openReader({ ...book, ...b }, at)).catch((e) => toast(e.message)); return; }
    if (reader) reader.close();
    const el = h('div', { class: 'bk-reader', role: 'dialog', 'aria-modal': 'true', 'aria-label': book.title || T('Reader') });
    document.body.append(el);
    document.documentElement.classList.add('bk-lock');
    // r stays the same object if an EPUB guess turns out to be a PDF (the reader hands over to the PDF viewer).
    let inner = null;
    const r = { bookId: book.id, close: () => (inner ? inner.close() : closeReaderNow(el)) };
    const open = () => createReader(el, book, at, { newcomer: newReader(), h, api, jsonPost, toast, closeTopOverlay, pushOverlay, ahead: (i) => (aheadOf?.id === book.id && aheadOf.chapter === i ? aheadOf.answer : null), onClose: (sent) => closeReaderNow(el, sent), onPdf: (info) => { inner = pdfReader(el, info); } });
    if (book.format === 'pdf') inner = pdfReader(el, book);
    else if (createReader) inner = open();
    else {
      loadReader().then(() => { if (reader === r) inner = open(); })
        .catch(() => { if (reader === r) { toast(T('No connection to Lilin. Check your Wi-Fi and try again.')); closeTopOverlay(); } });
    }
    reader = r;
    pushOverlay(() => { if (reader === r) r.close(); });
  }
  // sent: the last save of your place. The library and the book's page ask for theirs once it's in (at most 2.5 s), or
  // they'd show the place from before it.
  function closeReaderNow(el, sent = null) {
    const id = reader?.bookId;
    el.remove(); reader = null;
    if (!sheet) document.documentElement.classList.remove('bk-lock');
    Promise.race([sent, new Promise((ok) => setTimeout(ok, sent ? 2500 : 0))]).catch(() => {}).then(() => {
      if (id && !readOnly()) shelf.freshen(id, api);
      if (sheet && sheet.bookId === id && !reader) sheet.refresh?.();
      load(true);
    });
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
    if (o?.id && !reader) openReader({ id: o.id, title: '', authors: [] }, { chapter: o.chapter, pos: o.pos, offset: o.offset, reopened: true });
  }

  // You → Offline downloads: the books saved on this device, beside the videos.
  function savedList() {
    const list = shelf.list();
    if (!list.length) return null;
    const mb = (n) => `${n >= 1e7 ? Math.round(n / 1e6) : Math.max(0.1, Math.round(n / 1e5) / 10).toLocaleString(locale)} MB`;
    return h('section', { class: 'travel-saved bk-saved-list' }, h('h3', {}, T('Books')), h('ul', { class: 'rows travel-list' }, list.map((b) => h('li', { class: 'row travel-row' },
      h('div', { class: 'row-text' }, h('div', { class: 'row-title' }, b.title || ''), h('div', { class: 'row-meta' },
        h('span', {}, [(b.authors || [])[0], b.done ? (b.bytes ? mb(b.bytes) : null) : T('Not all of it is here yet')].filter(Boolean).join(' · ')))),
      h('div', { class: 'row-actions' },
        b.done ? h('a', { class: 'chip travel-get', href: `/kept-book.html#${b.id}` }, svg('book'), T('Read')) : h('button', { type: 'button', class: 'chip travel-get', onclick: () => keepBook(b) }, T('Go on saving')),
        h('button', { type: 'button', class: 'cast-btn del-btn', title: T('Remove from this device'), 'aria-label': T('Remove {0}', b.title), onclick: () => unkeep(b) }, svg('trash')))))));
  }
  const savedCount = () => shelf.list().filter((b) => b.done).length;

  return {
    savedList, savedCount, onSaved: (fn) => shelf.onChange(fn),
    // Activity's book links: the book sheet for a library id (anyone's copy), over whatever page is showing.
    async openBookById(id) { openBook(await api(`/api/books/${Number(id)}`)); },
    // The app's search box while this tab shows: the catalogue, whichever half was open. '' goes back to that half.
    search(q) {
      q = String(q || '').trim();
      if (!q) {
        if (!topSearch) return;
        const { back } = topSearch;
        topSearch = null; typed = ''; tab = back;
        runSearch('');
        return;
      }
      if (q.length < 2) return;
      topSearch ||= { back: tab };
      typed = q;
      if (tab !== 'discover') { tab = 'discover'; loadHome(); if (q === query) render(); }
      runSearch(q);
    },
    setActive(on) {
      active = on;
      if (!on) return;
      if (undrawn || !root.querySelector('.bk')) render(); // (as it was when you left it: nothing to draw again)
      load();
      sendWaiting();
      resumeSaves();
      setTimeout(() => { if (active) loadReader().catch(() => {}); }, 1500); // once the tab itself is in
      if (tab === 'discover') loadHome(); // the catalogue's front page; nothing is searched until someone types
      reopen();
    },
  };
}
