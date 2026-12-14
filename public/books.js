// Books: the Books tab. Your library (everything in the server's Books folder; a series folds into one card),
// Continue reading, Discover (Open Library's catalogue: trending, Top 10, genres, search, with real covers and
// ratings; the file comes from the server's book source) and the reader: one chapter at a time, scrolled,
// with contents, font size, serif or sans and dark, sepia or light paper. Everyone's place is saved on the server.
// Server side: src/books.js (/api/books/*), sources in src/book-sources.js. docs/books.md.
//
// app.js passes in its helpers; this file owns its own DOM and state. The book sheet and the reader are overlays
// (pushOverlay), so Back closes them like any other sheet.
import { T, locale } from './i18n.js';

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

export const FONT_MIN = 14, FONT_MAX = 30;
export const THEMES = ['dark', 'sepia', 'light'];
export const FACES = ['serif', 'sans'];
export function cleanPrefs(p) {
  const o = p && typeof p === 'object' ? p : {};
  return {
    size: Math.max(FONT_MIN, Math.min(FONT_MAX, Math.round(Number(o.size) || 19))),
    face: FACES.includes(o.face) ? o.face : 'serif',
    theme: THEMES.includes(o.theme) ? o.theme : 'dark',
  };
}
// How far through the whole book: chapters before this one by their size, plus how far down this one is.
export function percentOf(sizes, chapter, pos) {
  const total = sizes.reduce((a, b) => a + (b || 1), 0);
  if (!total) return 0;
  const before = sizes.slice(0, chapter).reduce((a, b) => a + (b || 1), 0);
  const pct = ((before + (sizes[chapter] || 1) * Math.max(0, Math.min(1, pos))) / total) * 100;
  return Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10;
}
// A link inside a chapter → a path in the book ("Text/ch02.xhtml") and its #fragment; null for other sites.
export function resolveHref(base, href) {
  const raw = String(href || '').trim();
  if (!raw || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) return null;
  try {
    const u = new URL(raw, `http://book.invalid/${String(base || '').split('/').map(encodeURIComponent).join('/')}`);
    if (u.host !== 'book.invalid') return null;
    return { path: decodeURIComponent(u.pathname.slice(1)), frag: u.hash ? decodeURIComponent(u.hash.slice(1)) : null };
  } catch { return null; }
}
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

// Chapter HTML → nodes that are safe in the page: only plain book markup survives (no scripts, styles, classes,
// forms or event handlers), ids are prefixed so they can't clash with Lilin's, pictures come from the book's API.
const KEEP = new Set(['p', 'div', 'span', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'em', 'i', 'strong', 'b', 'u', 's', 'sub', 'sup', 'small', 'big',
  'blockquote', 'q', 'cite', 'pre', 'code', 'tt', 'kbd', 'samp', 'var', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'a', 'img', 'figure', 'figcaption',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'col', 'colgroup', 'section', 'article', 'aside', 'header', 'footer', 'abbr',
  'ruby', 'rt', 'rp', 'mark', 'del', 'ins', 'time', 'address', 'center', 'font']);
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'option', 'link', 'meta', 'base',
  'audio', 'video', 'source', 'track', 'canvas', 'template', 'noscript', 'title', 'head', 'frame', 'frameset', 'applet', 'dialog', 'portal']);
const RENAME = { center: 'div', font: 'span', section: 'div', article: 'div', aside: 'div', header: 'div', footer: 'div', big: 'span', tt: 'code' };
export function sanitizeChapter(doc, html, { base = '', resUrl = (p) => p } = {}) {
  const src = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
  const out = doc.createDocumentFragment();
  const copy = (node, into) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === 3) { into.append(doc.createTextNode(n.nodeValue)); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.localName.toLowerCase().replace(/^.*:/, '');
      if (DROP.has(tag)) continue;
      // An SVG wrapper around one picture (how many EPUBs draw their cover) becomes that picture.
      if (tag === 'svg') {
        const im = n.querySelector('image');
        const href = im && (im.getAttribute('href') || im.getAttribute('xlink:href') || im.getAttributeNS('http://www.w3.org/1999/xlink', 'href'));
        const r = href && resolveHref(base, href);
        if (r) into.append(Object.assign(doc.createElement('img'), { src: resUrl(r.path), alt: '' }));
        continue;
      }
      if (!KEEP.has(tag)) { copy(n, into); continue; } // unknown wrapper: keep what's inside
      const el = doc.createElement(tag === 'a' && !n.getAttribute('href') ? 'span' : RENAME[tag] || tag); // an anchor that's only a target
      const id = n.getAttribute('id');
      if (id) el.id = `bk-${id}`;
      for (const a of ['title', 'lang', 'dir', 'colspan', 'rowspan', 'alt', 'datetime']) { const v = n.getAttribute(a); if (v != null && v.length < 500) el.setAttribute(a, v); }
      if (tag === 'img') {
        const r = resolveHref(base, n.getAttribute('src'));
        if (!r) continue;
        el.src = resUrl(r.path);
        el.loading = 'lazy';
        el.decoding = 'async';
        if (!el.hasAttribute('alt')) el.alt = '';
      }
      if (el.localName === 'a') {
        const href = n.getAttribute('href') || '';
        if (/^https?:\/\//i.test(href)) { el.href = href; el.target = '_blank'; el.rel = 'noopener noreferrer'; }
        else if (href) el.dataset.href = href;
      }
      into.append(el);
      copy(n, el);
    }
  };
  copy(src.body, out);
  return out;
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

const PREFS_KEY = 'lilin:books:prefs';
const TAB_KEY = 'lilin:books:tab';
const LANG_KEY = 'lilin:books:lang';
// Reading languages for Discover (Open Library's codes, names in their own language). 'any' shows everything.
export const READ_LANGS = [['eng', 'English'], ['swe', 'Svenska'], ['spa', 'Español'], ['ger', 'Deutsch'], ['fre', 'Français'], ['ita', 'Italiano'],
  ['por', 'Português'], ['dut', 'Nederlands'], ['nor', 'Norsk'], ['dan', 'Dansk'], ['fin', 'Suomi'], ['pol', 'Polski'], ['rus', 'Русский'],
  ['ukr', 'Українська'], ['tur', 'Türkçe'], ['ara', 'العربية'], ['jpn', '日本語'], ['chi', '中文'], ['kor', '한국어']];
const SORT_KEY = 'lilin:books:sort';
const loadPrefs = () => { try { return cleanPrefs(JSON.parse(localStorage.getItem(PREFS_KEY))); } catch { return cleanPrefs(null); } };
const savePrefs = (p) => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* private mode */ } };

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

  async function load(force = false) {
    if (loading) return loading;
    if (!force && lib && Date.now() - loadedAt < 30000) return null;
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
    const head = h('div', { class: 'bk-head' }, h('div', { class: 'bk-head-row' }, h('h2', { class: 'bk-title' }, T('Books'))), seg);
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
    if (lib.reading.length && !filter) {
      kids.push(h('section', { class: 'bk-section' },
        h('h3', { class: 'bk-h3' }, T('Continue reading')),
        h('div', { class: 'bk-cont' }, lib.reading.map((b) => h('button', { type: 'button', class: 'bk-cont-card', onclick: () => openReader(b) },
          cover(b, 'bk-cover bk-cover-sm'),
          h('span', { class: 'bk-cont-text' },
            h('b', { class: 'bk-card-title' }, b.title),
            h('span', { class: 'bk-card-by' }, authorLine(b)),
            h('span', { class: 'bk-cont-pct' }, bar(b.progress.percent), T('{0} %', Math.round(b.progress.percent)))))))));
    }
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

  function homeBody() {
    const d = cat.home;
    if (!d) {
      if (cat.err) return [h('div', { class: 'bk-empty' }, h('p', {}, cat.err), h('button', { type: 'button', class: 'chip', onclick: () => loadHome(true) }, T('Try again')))];
      if (!cat.busy) loadHome();
      return [h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }), patience(WAIT.home(), cat.since || Date.now())), h('div', { class: 'mg-skel-hero' })];
    }
    const out = [];
    if (d.hero.length) out.push(heroOf(d.hero));
    out.push(genreStrip(d.genres));
    if (d.top.length) {
      const ul = h('ul', { class: 'shelf-items mg-rail mg-top', tabindex: '0', 'aria-label': T('Top 10') },
        d.top.map((c, i) => h('li', {}, h('span', { class: 'mg-rank-big', 'aria-hidden': 'true' }, String(i + 1)), poster(c))));
      out.push(railOf(`${T('Top 10')} · ${T('Most read of all time')}`, ul));
    }
    if (d.trending.length) out.push(rail(T('Trending this week'), d.trending));
    for (const r of d.rows) out.push(rail(T(r.title), r.items, () => openList({ genre: r.id, title: r.title })));
    out.push(h('p', { class: 'bk-note bk-credit' }, T('Covers, ratings and charts from Open Library.')));
    return out;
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
    const s = openSheet(() => {
      const book = d || b;
      const p = book.progress;
      const kicker = null;
      const read = book.broken ? h('p', { class: 'bk-note' }, T('Lilin couldn’t read this file. Download it to open it elsewhere.'))
        : h('button', { type: 'button', class: 'chip primary', onclick: () => openReader(book) }, book.format === 'pdf' ? T('Open') : p && p.percent >= 1 && !p.done ? T('Continue · {0} %', Math.round(p.percent)) : p?.done ? T('Read again') : T('Read'));
      const actions = h('div', { class: 'bk-row' }, read,
        h('a', { class: 'chip', href: `/api/books/${book.id}/file?download=1`, download: '' }, svg('download'), T('Download')),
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
        kids.push(h('div', { class: `bk-s-body bk-pad${toc ? '' : ' is-single'}` }, about, toc));
      }
      return kids;
    });
    api(`/api/books/${b.id}`).then((x) => { d = x; }).catch((e) => { err = e.message; }).finally(() => s.render());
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
    const r = book.format === 'pdf' ? pdfReader(el, book) : createReader(el, book, at);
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

  function createReader(el, book, at) {
    let prefs = loadPrefs();
    let d = null;              // /api/books/:id (chapters, contents, progress)
    let n = 0;                 // the chapter on screen
    let ch = null;             // its /chapter answer
    let panel = null;          // 'toc' | 'type' | null
    let saveTimer = null, lastSaved = '', closed = false, pending = null, lastY = 0, pin = null;
    const body = h('div', { class: 'bk-r-body', tabindex: '-1' });
    const page = h('article', { class: 'bk-page' });
    const foot = h('div', { class: 'bk-r-foot' });
    const pctBar = h('i');
    const titleEl = h('div', { class: 'bk-r-title' }, h('b', {}, book.title || ''), h('span', {}, ''));
    const barEl = h('div', { class: 'bk-r-bar' },
      h('button', { type: 'button', class: 'bk-r-btn', 'aria-label': T('Close'), onclick: () => closeTopOverlay() }, svg('back')),
      titleEl,
      h('button', { type: 'button', class: 'bk-r-btn', 'aria-label': T('Contents'), title: T('Contents'), onclick: () => togglePanel('toc') }, svg('list')),
      h('button', { type: 'button', class: 'bk-r-btn', 'aria-label': T('Text and theme'), title: T('Text and theme'), onclick: () => togglePanel('type') }, svg('type')));
    const panelEl = h('div', { class: 'bk-r-panel', hidden: true });
    body.append(page, foot);
    el.append(barEl, body, panelEl, h('div', { class: 'bk-r-pct' }, pctBar));
    const apply = () => {
      el.dataset.theme = prefs.theme;
      el.dataset.face = prefs.face;
      el.style.setProperty('--bk-size', `${prefs.size}px`);
    };
    apply();

    const sizes = () => (d?.chapters || []).map((c) => c.size || 1);
    const posNow = () => { const max = body.scrollHeight - body.clientHeight; return max > 0 ? Math.max(0, Math.min(1, body.scrollTop / max)) : 1; };
    const pctNow = () => percentOf(sizes(), n, posNow());
    function save(now = false) {
      if (!d || !ch) return;
      clearTimeout(saveTimer);
      const go = () => {
        const pos = Math.round(posNow() * 1000) / 1000;
        const key = `${n}:${pos}`;
        if (key === lastSaved) return;
        lastSaved = key;
        try { sessionStorage.setItem('lilin:books:open', JSON.stringify({ id: book.id, chapter: n, pos })); } catch {}
        api(`/api/books/${book.id}/progress`, { ...jsonPost({ chapter: n, pos, percent: pctNow() }), keepalive: true }).catch(() => {});
      };
      if (now) go(); else saveTimer = setTimeout(go, 1500);
    }
    const onScroll = () => {
      const y = body.scrollTop;
      if (y > lastY + 12 && y > 120 && !panel) el.classList.add('bars-hidden');
      else if (y < lastY - 12 || y < 60) el.classList.remove('bars-hidden');
      lastY = y;
      pctBar.style.width = `${pctNow()}%`;
      pin = null; // someone scrolled: stop holding the saved place while pictures load
      save();
    };
    body.addEventListener('scroll', onScroll, { passive: true });
    const leave = () => { if (document.visibilityState === 'hidden') save(true); };
    document.addEventListener('visibilitychange', leave);
    window.addEventListener('pagehide', leave);
    const keys = (e) => {
      if (e.target.closest?.('input, select, textarea')) return;
      if (e.key === 'ArrowRight' && n < (d?.chapters.length || 0) - 1) { e.preventDefault(); go(n + 1); }
      else if (e.key === 'ArrowLeft' && n > 0) { e.preventDefault(); go(n - 1); }
    };
    document.addEventListener('keydown', keys, true);

    // Links in the book: other chapters (and spots in them), footnotes in this one; other sites in a new tab.
    page.addEventListener('click', (e) => {
      const a = e.target.closest('a[data-href]');
      if (!a) return;
      e.preventDefault();
      const r = resolveHref(ch?.base || '', a.dataset.href);
      if (!r || !d) return;
      const i = d.chapters.findIndex((c) => c.path === r.path);
      if (i < 0 || i === n) { if (r.frag) jump(r.frag); return; }
      go(i, { frag: r.frag });
    });
    function jump(frag) {
      const t = page.querySelector(`#${CSS.escape(`bk-${frag}`)}`);
      if (t) body.scrollTop = t.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - 70;
    }

    function togglePanel(which) {
      panel = panel === which ? null : which;
      renderPanel();
    }
    function renderPanel() {
      panelEl.hidden = !panel;
      el.classList.toggle('panel-open', Boolean(panel));
      if (!panel) { panelEl.replaceChildren(); return; }
      if (panel === 'toc') {
        const items = d?.contents?.length ? d.contents : (d?.chapters || []).map((c, i) => ({ label: c.title || T('Part {0}', i + 1), chapter: i, frag: null }));
        panelEl.replaceChildren(h('div', { class: 'bk-r-panel-head' }, h('b', {}, T('Contents')), h('button', { type: 'button', class: 'bk-link', onclick: () => togglePanel(null) }, T('Done'))),
          h('ol', { class: 'bk-toc' }, items.map((c) => h('li', {}, h('button', { type: 'button', class: c.chapter === n ? 'is-here' : null, onclick: () => { panel = null; renderPanel(); go(c.chapter, { frag: c.frag }); } }, c.label)))));
        panelEl.querySelector('.is-here')?.scrollIntoView({ block: 'center' });
        return;
      }
      const set = (patch) => {
        const keep = posNow();
        prefs = cleanPrefs({ ...prefs, ...patch }); savePrefs(prefs); apply(); renderPanel();
        requestAnimationFrame(() => { body.scrollTop = keep * (body.scrollHeight - body.clientHeight); });
      };
      panelEl.replaceChildren(
        h('div', { class: 'bk-r-panel-head' }, h('b', {}, T('Text and theme')), h('button', { type: 'button', class: 'bk-link', onclick: () => togglePanel(null) }, T('Done'))),
        h('div', { class: 'bk-r-set' }, h('span', {}, T('Size')),
          h('div', { class: 'bk-stepper' },
            h('button', { type: 'button', 'aria-label': T('Smaller text'), disabled: prefs.size <= FONT_MIN, onclick: () => set({ size: prefs.size - 1 }) }, h('span', { class: 'bk-a-sm' }, 'A')),
            h('output', {}, String(prefs.size)),
            h('button', { type: 'button', 'aria-label': T('Larger text'), disabled: prefs.size >= FONT_MAX, onclick: () => set({ size: prefs.size + 1 }) }, h('span', { class: 'bk-a-lg' }, 'A')))),
        h('div', { class: 'bk-r-set' }, h('span', {}, T('Font')),
          h('div', { class: 'bk-pick' }, [['serif', T('Serif')], ['sans', T('Sans-serif')]].map(([v, l]) => h('button', { type: 'button', class: `bk-face-${v}`, 'aria-pressed': String(prefs.face === v), onclick: () => set({ face: v }) }, l)))),
        h('div', { class: 'bk-r-set' }, h('span', {}, T('Theme')),
          h('div', { class: 'bk-pick' }, [['dark', T('Dark')], ['sepia', T('Sepia')], ['light', T('White')]].map(([v, l]) => h('button', { type: 'button', class: `bk-swatch bk-swatch-${v}`, 'aria-pressed': String(prefs.theme === v), onclick: () => set({ theme: v }) }, l)))));
    }

    async function go(i, { pos = 0, frag = null } = {}) {
      if (!d) return;
      if (ch) save(true);
      n = Math.max(0, Math.min(d.chapters.length - 1, i));
      const want = n;
      page.replaceChildren(h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' })));
      foot.replaceChildren();
      let c;
      try { c = await (pending = api(`/api/books/${book.id}/chapter/${n}`)); }
      catch (e) { if (want === n && !closed) page.replaceChildren(h('div', { class: 'bk-empty' }, h('p', {}, e.message), h('button', { type: 'button', class: 'chip', onclick: () => go(want, { pos, frag }) }, T('Try again')))); return; }
      if (want !== n || closed) return;
      ch = c;
      lastSaved = '';
      const resUrl = (p) => `/api/books/${book.id}/res?p=${encodeURIComponent(p)}`;
      page.replaceChildren(sanitizeChapter(document, c.html, { base: c.base, resUrl }));
      if (!page.textContent.trim() && !page.querySelector('img')) page.append(h('p', { class: 'bk-note' }, T('This part of the book is empty.')));
      const label = c.title || d.chapters[n]?.title || (d.contents || []).filter((t) => t.chapter <= n).at(-1)?.label || T('Part {0} of {1}', n + 1, d.chapters.length);
      titleEl.lastChild.textContent = label;
      foot.replaceChildren(
        n > 0 ? h('button', { type: 'button', class: 'chip', onclick: () => go(n - 1, { pos: 1 }) }, svg('prev'), T('Previous')) : h('span'),
        h('span', { class: 'bk-r-where' }, T('{0} of {1}', n + 1, d.chapters.length)),
        n < d.chapters.length - 1 ? h('button', { type: 'button', class: 'chip primary', onclick: () => go(n + 1) }, T('Next chapter'), svg('next')) : h('button', { type: 'button', class: 'chip', onclick: () => { save(true); closeTopOverlay(); } }, svg('check'), T('Finished')));
      el.classList.remove('bars-hidden');
      // The saved place, held while pictures above it load and push the text down (until someone scrolls).
      const place = () => { if (frag) jump(frag); else body.scrollTop = pos * (body.scrollHeight - body.clientHeight); lastY = body.scrollTop; pctBar.style.width = `${pctNow()}%`; };
      body.scrollTop = 0;
      requestAnimationFrame(() => { place(); const mine = {}; pin = mine; for (const img of page.querySelectorAll('img')) img.addEventListener('load', () => { if (pin === mine) place(); }, { once: true }); });
      if (pos >= 0.999 && n === d.chapters.length - 1) save(true);
      else save();
    }

    (async () => {
      try { d = await api(`/api/books/${book.id}`); }
      catch (e) { page.replaceChildren(h('div', { class: 'bk-empty' }, h('p', {}, e.message))); return; }
      if (closed) return;
      // Whoever opened this guessed wrong and it's a PDF: hand over to the PDF viewer, never "couldn't read".
      if (d.format === 'pdf') {
        document.removeEventListener('keydown', keys, true);
        document.removeEventListener('visibilitychange', leave);
        window.removeEventListener('pagehide', leave);
        el.className = 'bk-reader';
        el.replaceChildren();
        pdfReader(el, d);
        return;
      }
      titleEl.firstChild.textContent = d.title;
      if (!d.chapters.length) { page.replaceChildren(h('div', { class: 'bk-empty' }, h('p', {}, T('Lilin couldn’t read this file. Download it to open it elsewhere.')))); return; }
      const p = d.progress;
      if (at) go(at.chapter ?? 0, { frag: at.frag || null, pos: at.pos || 0 });
      else if (p && !p.done) go(p.chapter, { pos: p.pos });
      else go(0);
    })();

    return {
      close() {
        closed = true;
        save(true);
        clearTimeout(saveTimer);
        document.removeEventListener('keydown', keys, true);
        document.removeEventListener('visibilitychange', leave);
        window.removeEventListener('pagehide', leave);
        try { sessionStorage.removeItem('lilin:books:open'); } catch {}
        closeReaderNow(el);
      },
    };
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
