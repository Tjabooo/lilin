// Books: the Books tab. Your library (everything in the server's Books folder, plus uploads), Continue reading,
// Discover (the server's book source: Project Gutenberg by default) and the reader: one chapter at a time, scrolled,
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

const PREFS_KEY = 'lilin:books:prefs';
const TAB_KEY = 'lilin:books:tab';
const SORT_KEY = 'lilin:books:sort';
const loadPrefs = () => { try { return cleanPrefs(JSON.parse(localStorage.getItem(PREFS_KEY))); } catch { return cleanPrefs(null); } };
const savePrefs = (p) => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* private mode */ } };

export function createBooks({ h, api, jsonPost, toast, root, pushOverlay, closeTopOverlay }) {
  let active = false;
  let lib = null;            // /api/books/library
  let libErr = null;
  let loading = null;
  let loadedAt = 0;
  let tab = localStorage.getItem(TAB_KEY) === 'discover' ? 'discover' : 'library';
  let sort = ['recent', 'title', 'author'].includes(localStorage.getItem(SORT_KEY)) ? localStorage.getItem(SORT_KEY) : 'recent';
  let filter = '';
  const uploads = [];        // { name, pct, error }
  const disc = { q: '', results: null, next: null, busy: false, error: null, source: null, page: 1, more: false };
  let sheet = null;          // { el, kind: 'lib'|'disc', ... }
  let reader = null;
  let fileInput = null;

  const authorLine = (b) => (b.authors || []).join(', ');
  const fmtDate = (ms) => new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });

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
  async function search(q, page = 1) {
    disc.q = q; disc.busy = true; disc.error = null; disc.slow = false;
    if (page === 1) { disc.results = null; disc.next = null; }
    disc.more = page > 1;
    if (active) render();
    try {
      let d = await api(`/api/books/discover?q=${encodeURIComponent(q)}&page=${page}`);
      for (let tries = 0; d.pending && tries < 8 && disc.q === q; tries++) {
        disc.slow = true;
        if (active) render();
        await new Promise((r) => setTimeout(r, 3000));
        d = await api(`/api/books/discover?q=${encodeURIComponent(q)}&page=${page}`);
      }
      if (disc.q !== q) return;
      if (d.pending) throw new Error(T('{0} is taking too long. Try again in a bit.', d.source?.label || T('The book source')));
      disc.source = d.source;
      disc.results = page > 1 ? [...(disc.results || []), ...d.results] : d.results;
      disc.next = d.next; disc.page = page;
    } catch (e) { if (disc.q === q) disc.error = e.message; }
    finally { if (disc.q === q) { disc.busy = false; disc.more = false; disc.slow = false; if (active) render(); } }
  }

  // ---------- uploads ----------

  function pickFiles() {
    if (!fileInput) {
      fileInput = h('input', { type: 'file', accept: '.epub,.pdf,.txt,application/epub+zip,application/pdf,text/plain', multiple: true, hidden: true,
        onchange: () => { upload([...fileInput.files]); fileInput.value = ''; } });
      document.body.append(fileInput);
    }
    fileInput.click();
  }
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
  // Drop files anywhere on the Books tab (laptops).
  root.addEventListener('dragover', (e) => { if (active && lib?.canUpload && [...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); root.classList.add('bk-drop'); } });
  root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget)) root.classList.remove('bk-drop'); });
  root.addEventListener('drop', (e) => { root.classList.remove('bk-drop'); if (!active || !lib?.canUpload || !e.dataTransfer?.files?.length) return; e.preventDefault(); upload([...e.dataTransfer.files]); });

  // ---------- the tab ----------

  function render() {
    const seg = h('div', { class: 'bk-seg', role: 'tablist', 'aria-label': T('Books') },
      ...[['library', T('Library')], ['discover', T('Discover')]].map(([id, label]) => h('button', { type: 'button', role: 'tab', class: 'bk-seg-btn', 'aria-selected': String(tab === id),
        onclick: () => { if (tab === id) return; tab = id; try { localStorage.setItem(TAB_KEY, id); } catch {} if (id === 'discover' && !disc.results && !disc.busy) search(disc.q); render(); } }, label)));
    const head = h('div', { class: 'bk-head' },
      h('div', { class: 'bk-head-row' },
        h('h2', { class: 'bk-title' }, T('Books')),
        lib?.canUpload ? h('button', { type: 'button', class: 'chip bk-up-btn', onclick: pickFiles }, svg('upload'), T('Upload books')) : null),
      seg);
    root.replaceChildren(h('div', { class: 'bk' }, head, tab === 'library' ? libraryView() : discoverView()));
  }

  function libraryView() {
    const kids = [];
    if (uploads.length) kids.push(h('ul', { class: 'bk-uploads' }, uploads.map((u, i) => h('li', { 'data-up': String(i) }, h('span', {}, T('Uploading {0}', u.name)), h('span', { class: 'bk-bar' }, h('i', { style: `width:${u.pct}%` }))))));
    if (!lib) {
      kids.push(libErr ? h('div', { class: 'bk-empty' }, h('p', {}, libErr), h('button', { type: 'button', class: 'chip', onclick: () => { libErr = null; render(); load(true); } }, T('Try again')))
        : h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }), T('Opening your library…')));
      return kids;
    }
    if (!lib.books.length) {
      kids.push(h('div', { class: 'bk-empty' },
        svg('list', 'bk-empty-ico'),
        h('h3', {}, T('No books yet')),
        h('p', {}, lib.canUpload ? T('Upload an EPUB, PDF or TXT file, drop one in the server’s Books folder, or find a classic in Discover.') : T('Books show up here when someone adds them to the server’s Books folder. Discover has free classics.')),
        h('div', { class: 'bk-row' },
          lib.canUpload ? h('button', { type: 'button', class: 'chip primary', onclick: pickFiles }, svg('upload'), T('Upload a book')) : null,
          h('button', { type: 'button', class: 'chip', onclick: () => { tab = 'discover'; if (!disc.results && !disc.busy) search(''); render(); } }, T('Discover')))));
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
    let list = lib.books.filter((b) => !q || b.title.toLowerCase().includes(q) || authorLine(b).toLowerCase().includes(q));
    if (sort === 'title') list = [...list].sort((a, b) => a.title.localeCompare(b.title, locale));
    if (sort === 'author') list = [...list].sort((a, b) => (a.authors[0] || '￿').localeCompare(b.authors[0] || '￿', locale) || a.title.localeCompare(b.title, locale));
    const input = h('input', { class: 'bk-filter', type: 'search', placeholder: T('Filter your books'), value: filter, 'aria-label': T('Filter your books'),
      oninput: (e) => { filter = e.target.value; const pos = e.target.selectionStart; render(); const again = root.querySelector('.bk-filter'); again?.focus(); try { again?.setSelectionRange(pos, pos); } catch {} } });
    kids.push(h('section', { class: 'bk-section' },
      h('div', { class: 'bk-tools' },
        h('h3', { class: 'bk-h3' }, T('Library'), h('span', { class: 'bk-count' }, String(lib.books.length))),
        h('label', { class: 'bk-filter-wrap' }, svg('search'), input),
        h('select', { class: 'bk-sort', 'aria-label': T('Sort'), onchange: (e) => { sort = e.target.value; try { localStorage.setItem(SORT_KEY, sort); } catch {} render(); } },
          ...[['recent', T('Recently added')], ['title', T('Title')], ['author', T('Author')]].map(([v, l]) => h('option', { value: v, selected: sort === v }, l)))),
      list.length ? h('div', { class: 'bk-grid' }, list.map((b) => h('button', { type: 'button', class: 'bk-card', onclick: () => openBook(b) },
        cover(b),
        b.progress && b.progress.percent >= 1 ? bar(b.progress.percent) : null,
        h('b', { class: 'bk-card-title' }, b.title),
        h('span', { class: 'bk-card-by' }, authorLine(b) || ' '))))
        : h('p', { class: 'bk-note' }, T('Nothing in your library matches “{0}”.', filter))));
    return kids;
  }

  function discoverView() {
    const label = disc.source?.label || lib?.source?.label || '';
    const input = h('input', { class: 'bk-filter', type: 'search', enterkeyhint: 'search', name: 'q', value: disc.q, autocomplete: 'off', placeholder: label ? T('Search {0}', label) : T('Search'), 'aria-label': T('Search books') });
    const form = h('form', { class: 'bk-disc-form', role: 'search', onsubmit: (e) => { e.preventDefault(); input.blur(); search(input.value.trim()); } }, h('label', { class: 'bk-filter-wrap' }, svg('search'), input));
    const kids = [h('section', { class: 'bk-section' }, form,
      h('p', { class: 'bk-note' }, ['gutendex', 'openlibrary'].includes(disc.source?.name || lib?.source?.name) ? T('Free, public-domain books from {0}.', label) : T('Books from {0}.', label)))];
    if (disc.error && !disc.results) kids.push(h('div', { class: 'bk-empty' }, h('p', {}, disc.error), h('button', { type: 'button', class: 'chip', onclick: () => search(disc.q) }, T('Try again'))));
    else if (!disc.results) kids.push(h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }), disc.slow ? T('Still asking {0}. It can take a minute.', label || T('the book source'))
      : disc.q ? T('Searching {0}…', label || T('the book source')) : T('Asking {0} what people read…', label || T('the book source'))));
    else if (!disc.results.length) kids.push(h('p', { class: 'bk-note' }, T('Nothing found for “{0}”.', disc.q)));
    else {
      kids.push(h('h3', { class: 'bk-h3' }, disc.q ? T('Results for “{0}”', disc.q) : T('Popular')));
      kids.push(h('div', { class: 'bk-disc' }, disc.results.map((b) => h('button', { type: 'button', class: 'bk-disc-card', onclick: () => openFound(b) },
        cover(b),
        h('span', { class: 'bk-disc-text' },
          h('b', { class: 'bk-card-title' }, b.title),
          h('span', { class: 'bk-card-by' }, authorLine(b)),
          b.description ? h('span', { class: 'bk-disc-desc' }, b.description) : null,
          h('span', { class: 'bk-disc-tag' }, b.inLibrary ? [svg('check'), T('In your library')] : b.download_url ? (b.format || '').toUpperCase() : T('Details only')))))));
      if (disc.next) kids.push(h('div', { class: 'bk-more' }, h('button', { type: 'button', class: 'chip', disabled: disc.busy, onclick: () => search(disc.q, disc.page + 1) }, disc.more ? T('Loading…') : T('More'))));
    }
    return kids;
  }

  // ---------- sheets ----------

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
  const sheetTop = (b, kicker, actions) => h('div', { class: 'bk-s-top', style: `--bk-hue:${hueOf(b.title)}` },
    b.cover ? h('img', { class: 'bk-s-bg', src: b.cover, alt: '', decoding: 'async' }) : null,
    h('button', { type: 'button', class: 'bk-sheet-close', 'aria-label': T('Close'), onclick: () => closeTopOverlay() }, svg('back')),
    h('div', { class: 'bk-s-hero' },
      cover(b, 'bk-cover bk-cover-lg'),
      h('div', { class: 'bk-s-info' },
        kicker ? h('p', { class: 'bk-kicker' }, kicker) : null,
        h('h2', { class: 'bk-s-title' }, b.title),
        b.authors?.length ? h('p', { class: 'bk-s-by' }, authorLine(b)) : null,
        actions)));
  const descBlock = (text) => {
    if (!text) return null;
    const p = h('p', { class: 'bk-desc clamp' }, text);
    const more = h('button', { type: 'button', class: 'bk-link', onclick: () => { p.classList.toggle('clamp'); more.textContent = p.classList.contains('clamp') ? T('More') : T('Less'); } }, T('More'));
    return h('div', { class: 'bk-desc-wrap' }, p, text.length > 280 ? more : null);
  };

  // A book in the library: what it is, Read / Continue, its contents, download, delete.
  function openBook(b) {
    let d = null, err = null;
    const s = openSheet(() => {
      const book = d || b;
      const p = book.progress;
      const kicker = [book.format?.toUpperCase(), book.format === 'pdf' ? (book.parts ? T('{0} pages', book.parts) : null) : book.parts ? T('{0} chapters', book.parts) : null, bytes(book.size)].filter(Boolean).join(' · ');
      const read = book.broken ? h('p', { class: 'bk-note' }, T('Lilin couldn’t read this file. Download it to open it elsewhere.'))
        : h('button', { type: 'button', class: 'chip primary', onclick: () => openReader(book) }, book.format === 'pdf' ? T('Open') : p && p.percent >= 1 && !p.done ? T('Continue · {0} %', Math.round(p.percent)) : p?.done ? T('Read again') : T('Read'));
      const actions = h('div', { class: 'bk-row' }, read,
        h('a', { class: 'chip', href: `/api/books/${book.id}/file?download=1`, download: '' }, svg('download'), T('Download')),
        d?.canDelete ? h('button', { type: 'button', class: 'chip bk-danger', onclick: () => del(book) }, svg('trash'), T('Delete')) : null);
      const kids = [sheetTop(book, kicker, actions)];
      if (err) kids.push(h('p', { class: 'bk-note bk-pad' }, err));
      else if (!d) kids.push(h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' })));
      else {
        if (p && p.percent >= 1) kids.push(h('div', { class: 'bk-pad bk-s-progress' }, bar(p.percent), p.done ? T('Finished') : T('{0} % read', Math.round(p.percent))));
        kids.push(descBlock(d.description));
        if (d.contents.length) {
          kids.push(h('section', { class: 'bk-pad' }, h('h3', { class: 'bk-h3' }, T('Contents')),
            h('ol', { class: 'bk-toc' }, d.contents.map((c) => h('li', {}, h('button', { type: 'button', class: p && p.chapter === c.chapter ? 'is-here' : null, onclick: () => openReader(d, { chapter: c.chapter, frag: c.frag }) }, c.label))))));
        }
        kids.push(h('p', { class: 'bk-note bk-pad' }, T('Added on {0}', fmtDate(d.added))));
      }
      return kids;
    });
    api(`/api/books/${b.id}`).then((x) => { d = x; }).catch((e) => { err = e.message; }).finally(() => s.render());
  }
  async function del(book) {
    if (!confirm(T('Delete {0}? The file is removed from the server for everyone.', book.title))) return;
    try {
      await api(`/api/books/${book.id}/delete`, jsonPost({}));
      toast(T('Deleted {0} from the library', book.title));
      closeTopOverlay();
      load(true);
    } catch (e) { toast(e.message); }
  }

  // A Discover result: blurb, and Add to library / Read now when the source has a file.
  function openFound(b) {
    let d = null, err = null, busy = false;
    const add = async (thenRead) => {
      busy = true; s.render();
      try {
        const r = await api('/api/books/discover/add', jsonPost({ id: b.id }));
        b.inLibrary = r.book.id; if (d) d.inLibrary = r.book.id;
        toast(T('Added {0} to the library', r.book.title));
        load(true);
        if (thenRead) { closeTopOverlay(); setTimeout(() => openReader(r.book), 50); return; }
      } catch (e) { toast(e.message); }
      busy = false; s.render();
    };
    const s = openSheet(() => {
      const book = d || b;
      const kicker = [disc.source?.label, book.format?.toUpperCase()].filter(Boolean).join(' · ');
      let actions;
      if (book.inLibrary) actions = h('div', { class: 'bk-row' }, h('button', { type: 'button', class: 'chip primary', onclick: () => { closeTopOverlay(); setTimeout(() => openReader({ id: book.inLibrary, title: book.title, authors: book.authors, format: book.format }), 50); } }, T('Read')), h('span', { class: 'bk-note' }, svg('check'), T('In your library')));
      else if (book.download_url && lib?.canUpload) actions = h('div', { class: 'bk-row' },
        h('button', { type: 'button', class: 'chip primary', disabled: busy, onclick: () => add(true) }, busy ? T('Adding…') : T('Read now')),
        h('button', { type: 'button', class: 'chip', disabled: busy, onclick: () => add(false) }, svg('plus'), T('Add to library')));
      else if (book.download_url) actions = h('p', { class: 'bk-note' }, T('Ask an owner to add it to the library.'));
      else actions = d || err ? h('p', { class: 'bk-note' }, T('{0} has no free copy of this book to download.', disc.source?.label || T('The book source'))) : null;
      const kids = [sheetTop(book, kicker, actions)];
      if (!d && !err) kids.push(h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' })));
      if (err) kids.push(h('p', { class: 'bk-note bk-pad' }, err));
      kids.push(descBlock(book.description));
      return kids;
    });
    api(`/api/books/discover/book?id=${encodeURIComponent(b.id)}`).then((x) => { d = { ...x.book, cover: x.book.cover || b.cover }; }).catch((e) => { err = e.message; }).finally(() => s.render());
  }

  // ---------- the reader ----------

  function openReader(book, at = null) {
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
    if (o?.id && !reader) openReader({ id: o.id, title: '', authors: [], format: 'epub' }, { chapter: o.chapter, pos: o.pos });
  }

  return {
    setActive(on) {
      active = on;
      if (!on) return;
      render();
      load();
      if (tab === 'discover' && !disc.results && !disc.busy) search(disc.q);
      reopen();
    },
  };
}
