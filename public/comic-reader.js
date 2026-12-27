// Lilin's comic reader: a long strip for webtoons (manhwa, manhua) and one page at a time, right to left, for manga. Each can
// be switched per series. Used by the Comics tab (manga.js) and by kept-comic.html, the page that opens saved chapters
// when Lilin can't be reached: what changes here changes in both. A new import here also goes into COMIC_FILES in sw.js.
//
// The page passes in its helpers and `el`, the element the reader fills; `api` answers /api/manga/* (comics-offline.js
// wraps it, so a place or reading time that can't be sent waits on this device).
import { T } from './i18n.js';
import { scrollMode } from './motion.js';

export const SVG = {
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>',
  cog: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 5v14l11-7z" fill="currentColor" stroke="none"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" stroke="none"/></svg>',
};
const svg = (name, cls = 'mg-ico') => { const s = document.createElement('span'); s.className = cls; s.innerHTML = SVG[name]; return s; };
const DAY = 86400000;

// Print margins on a scanned book page. Left and right pages of a book have their gutter on opposite sides, so in
// the long strip the panels jump left and right from page to page (One Piece's black gutters vanish into the
// reader's black and the art looks shifted). Returns the share of the width that's plain margin on each side:
// columns where almost every pixel is the edge's own colour, near white or near black (a page number in the
// margin doesn't count as content). lum: grey values row by row, w × h. At most 12 % a side; under 1.5 % is 0.
export function pageMargins(lum, w, h) {
  const side = (x0, step) => {
    const bg = lum[Math.floor(h / 2) * w + x0];
    if (bg > 55 && bg < 200) return 0;
    let x = x0, n = 0;
    for (; n < w * 0.12; x += step, n++) {
      let off = 0;
      for (let y = 0; y < h; y++) if (Math.abs(lum[y * w + x] - bg) > 40) off++;
      // Any ink at all ends the margin: speech bubbles hang past the panel border into it, and only their outline and
      // a few letters reach that far (1 % of the rows), so a looser rule cut them off (ebi, Punpun 12-14).
      if (off > 0) break;
    }
    n = Math.max(0, n - 1); // one column of white kept, so an outline is never shaved
    return n / w < 0.015 ? 0 : n / w;
  };
  return { left: side(0, 1), right: side(w - 1, -1) };
}
// Crops a loaded strip page to its art (object-fit: cover in a box of the art's shape), so every page's frames fill
// the column the same way. Only book-shaped pages: webtoon slices are left exactly as they are.
function trimSides(img) {
  const W = img.naturalWidth, H = img.naturalHeight;
  if (!W || H < W * 1.2 || H > W * 1.9) return;
  try {
    const w = 120, h = Math.round((H / W) * w);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data, lum = new Uint8Array(w * h);
    for (let i = 0; i < lum.length; i++) lum[i] = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000;
    const { left, right } = pageMargins(lum, w, h);
    if (!left && !right) return;
    const keep = 1 - left - right;
    img.style.aspectRatio = `${(W * keep).toFixed(1)} / ${H}`;
    img.style.objectFit = 'cover';
    img.style.objectPosition = `${((left / (left + right)) * 100).toFixed(1)}% 50%`;
  } catch { /* can't read the picture: shown as it is */ }
}

// Panel by panel: a comic page's panels from its gutters. lum: grey values row by row, w × h. The gutter colour is
// whichever the page's edge mostly is (white or black); rows that are all gutter split the page into strips, then
// columns that are all gutter split each strip into panels. Returns [{ x, y, w, h }] as shares of the page, in
// reading order (right to left for manga); [] when there are no clear gutters (or far too many pieces).
export function panelsFromLum(lum, w, h, dir = 'ltr') {
  let light = 0, dark = 0, n = 0;
  const edge = (v) => { n++; if (v > 205) light++; else if (v < 45) dark++; };
  for (let x = 0; x < w; x++) { edge(lum[x]); edge(lum[(h - 1) * w + x]); }
  for (let y = 0; y < h; y++) { edge(lum[y * w]); edge(lum[y * w + w - 1]); }
  if (Math.max(light, dark) < n * 0.5) return [];
  const white = light >= dark;
  const isBg = (v) => (white ? v > 205 : v < 45);
  const rowBg = (y, x0, x1) => { let off = 0; const lim = (x1 - x0) * 0.015; for (let x = x0; x < x1; x++) if (!isBg(lum[y * w + x]) && ++off > lim) return false; return true; };
  const colBg = (x, y0, y1) => { let off = 0; const lim = (y1 - y0) * 0.015; for (let y = y0; y < y1; y++) if (!isBg(lum[y * w + x]) && ++off > lim) return false; return true; };
  const spans = (len, gutter, minGap, minSize) => {
    const out = [];
    let start = -1, gap = 0;
    for (let i = 0; i < len; i++) {
      if (gutter(i)) { gap++; if (start >= 0 && gap >= minGap) { out.push([start, i - gap + 1]); start = -1; } }
      else { if (start < 0) start = i; gap = 0; }
    }
    if (start >= 0) out.push([start, len - gap]);
    return out.filter(([a, b]) => b - a >= minSize);
  };
  const rows = spans(h, (y) => rowBg(y, 0, w), Math.max(2, Math.round(h * 0.006)), h * 0.05);
  const out = [];
  for (const [y0, y1] of rows) {
    let cols = spans(w, (x) => colBg(x, y0, y1), Math.max(2, Math.round(w * 0.008)), w * 0.08);
    if (!cols.length) cols = [[0, w]];
    if (dir === 'rtl') cols.reverse();
    for (const [x0, x1] of cols) out.push({ x: x0 / w, y: y0 / h, w: (x1 - x0) / w, h: (y1 - y0) / h });
  }
  if (out.length > 16) return [];
  const pad = 0.012;
  return out.map((p) => { const x = Math.max(0, p.x - pad), y = Math.max(0, p.y - pad); return { x, y, w: Math.min(1 - x, p.w + 2 * pad), h: Math.min(1 - y, p.h + 2 * pad) }; });
}
function panelsOf(img, dir) {
  const W = img.naturalWidth, H = img.naturalHeight;
  if (!W || !H) return [];
  const w = 240, h = Math.round((H / W) * w);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data, lum = new Uint8Array(w * h);
  for (let i = 0; i < lum.length; i++) lum[i] = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000;
  return panelsFromLum(lum, w, h, dir);
}

// "Chapter 104 - The Return" → "Chapter 104" for the small chapter pills (the full name stays in title=).
export const shortName = (name) => {
  const short = String(name || '').replace(/\s*[-–:|]\s+.*$/, '').trim() || String(name || '');
  const n = /^Chapter (\d[\d.]*)$/.exec(short); // the sources write in English; the reader's language says "Kapitel 12"
  return n ? T('Chapter {0}', n[1]) : short;
};

// "Ch. 33 - Letter 33" and "Vol.2 Ch.13 - Ch. 13" say the number twice: "Ch. 33", "Vol.2 Ch.13". Real titles stay
// ("Ch. 12 - The Festival"). "Cn." is a typo some uploads have.
export const chapterLabel = (name) => {
  const m = String(name || '').match(/^((?:vol(?:ume)?\.?\s*[\d.]+,?\s+)?(?:ch(?:apter)?\.?|episode|ep\.?)\s*([\d.]+))\s*[-–:|]\s*(?:letter|chapter|c[hn]\.?|episode|ep\.?|part)?\s*#?([\d.]+)\s*$/i);
  return m && Number(m[2]) === Number(m[3]) ? m[1] : String(name || '');
};

// Reading style, one setting for everything (on the Read tab and in the reader's cog): 'pages' flips through a
// chapter like a book, 'strip' scrolls it as one long strip, 'auto' does what each type is made for (manga flips,
// manhwa and manhua scroll). Flipping goes right to left for manga and left to right otherwise; that direction can
// be changed per series. The strip's width is one setting too.
// v2: Scroll became everyone's style on 12-13 (choices saved before then are dropped; new ones stick).
const STYLE_KEY = 'lilin:manga:style2';
const WIDTH_KEY = 'lilin:manga:width';
const DIR_KEY = (id) => `lilin:manga:dir:${id}`;
const AUTO_KEY = 'lilin:manga:autoscroll'; // the strip's auto-scroll speed (0-4)
const SPREAD_KEY = 'lilin:manga:spread';   // 'off': never two pages side by side
const PANEL_KEY = 'lilin:manga:panels';    // 'on': flip panel by panel
const TIP_KEY = (mode) => `lilin:manga:tip:${mode}`; // told once how that way of reading works
export const STYLES = ['strip', 'pages', 'auto']; // Scroll first: it's the default
export const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
// Scroll unless someone picked otherwise (Oliver, 12-13: scrolling is how most people read, manga included).
export const readingStyle = () => (STYLES.includes(store.get(STYLE_KEY)) ? store.get(STYLE_KEY) : 'strip');
export const setReadingStyle = (v) => store.set(STYLE_KEY, v);
// Manhwa and manhua always scroll (Oliver, 12-14): their pages are long slices of one strip, many screens tall and
// all different heights, so flipping them never works. The style setting only decides how manga reads.
export const isWebtoon = (kind) => kind === 'Manhwa' || kind === 'Manhua';
export function defaultView(kind, style = 'auto') {
  const mode = isWebtoon(kind) ? 'strip' : style === 'auto' ? (kind === 'Manga' ? 'pages' : 'strip') : style;
  return { mode, dir: kind === 'Manga' ? 'rtl' : 'ltr', width: 'fit' };
}
// Series whose pages turned out to be strip slices while flipping (the type label was wrong or missing): they scroll
// from then on, for this visit.
const stripShaped = new Set();
function viewFor(series) {
  const v = defaultView(series.kind, readingStyle());
  if (stripShaped.has(String(series.id))) v.mode = 'strip';
  const dir = store.get(DIR_KEY(series.id)), width = store.get(WIDTH_KEY);
  if (dir === 'rtl' || dir === 'ltr') v.dir = dir;
  if (['fit', 'narrow', 'full'].includes(width)) v.width = width;
  return v;
}
export const STYLE_LABELS = () => ({ auto: T('Automatic'), pages: T('Flip pages'), strip: T('Scroll') });
// What the picked style does, under the buttons (it was a tooltip, which a phone never shows).
export const STYLE_HINTS = () => ({ auto: T('Manga flips like a book; manhwa and manhua scroll.'), pages: T('Manga, one page at a time. Manhwa and manhua always scroll.'), strip: T('Pages follow each other down the screen.') });

export function createReader({ h, api, jsonPost, toast, closeTopOverlay, el, series: hint, newcomer = false, onClose, onOpen = () => {}, onStyle = () => {} }) {
  let ch = null;            // /api/manga/chapter/:id (the chapter on screen)
  let view = null;
  let at = 0;               // current page
  let saved = { page: -1, pos: 0, at: 0 };
  let pin = null;           // { page, pos } to hold the strip at while the pages above it load in
  let quiet = false;        // landed on the last page by flipping back: not saved until a page is turned
  let saveTimer = null, saving = null;
  let observers = [];
  let bars = true;
  let lastY = 0;
  let token = 0;
  let menu = false;
  let segs = [];            // the strip: one { c, el, imgs } per chapter, the next one added as you near the end
  let shown = [0];          // pages: the page(s) on screen (two side by side on a wide screen)
  let panels = null, pi = 0, wantLastPanel = false; // panel by panel: the panels of the page and the one shown
  const dims = new Map();   // page → { w, h } once loaded (wide pages stand alone in a spread)
  let zoom = { s: 1, x: 0, y: 0 };
  let recapEl = null;

  const bar = h('div', { class: 'mg-r-bar' });
  const body = h('div', { class: 'mg-r-body' });
  const foot = h('div', { class: 'mg-r-foot' });
  el.append(body, bar, foot);

  const keys = (e) => {
    const k = e.key;
    if (k === 'Escape' && menu) { e.preventDefault(); e.stopPropagation(); menu = false; drawBar(); bar.querySelector('.mg-r-btn[aria-expanded]')?.focus(); return; } // the settings first, the reader next
    if (!ch || e.target.closest?.('input, select, textarea')) return;
    if (k === ' ' && el.contains(e.target) && e.target.matches('button:focus-visible')) return; // tabbed to a button: Space presses it
    if (view.mode === 'pages') {
      const fwd = view.dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight', bwd = view.dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
      if (k === fwd || k === ' ' || k === 'PageDown') { e.preventDefault(); e.stopPropagation(); turn(1); }
      else if (k === bwd || k === 'PageUp') { e.preventDefault(); e.stopPropagation(); turn(-1); }
    } else if (['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', ' '].includes(k) && !e.altKey && !e.ctrlKey && !e.metaKey) {
      // The strip scrolls from the keyboard straight away: focus stays on whatever opened the reader, so the browser's
      // own Space/PageDown never reached it until the strip was clicked. → and ← go a screen on and back, as they do
      // in the pages view (they used to jump a whole chapter; the next one loads below by itself).
      e.preventDefault(); e.stopPropagation();
      pin = null; touched();
      const page = body.clientHeight * 0.85, step = body.clientHeight * 0.15;
      const dy = { ' ': e.shiftKey ? -page : page, PageDown: page, PageUp: -page, ArrowRight: page, ArrowLeft: -page, ArrowDown: step, ArrowUp: -step }[k];
      body.scrollBy({ top: dy, behavior: e.repeat ? 'auto' : scrollMode() });
    }
  };
  document.addEventListener('keydown', keys, true);

  // Scrolling down asks for this every few pixels: the bar (a picker with every chapter in it) is only redrawn to close its menu.
  function setBars(on) { if (on !== bars) { if (on) dropTip(); bars = on; el.classList.toggle('bars-hidden', !on); } if (!on && menu) { menu = false; drawBar(); } }

  // The first comics on a new account: how to go on, and how to get the menu back once it slides away. Also when
  // someone flips the wrong way on the very first page, where nothing would happen. Goes with its ×, when they bring
  // the menu back or after reading on a little.
  let tip = null; // { el, mode, turns, top }
  function showTip(always = false) {
    const mode = view.mode;
    if (tip?.mode === mode) return;
    tip?.el.remove(); tip = null;
    if (!always && (!newcomer || store.get(TIP_KEY(mode)))) return;
    const mouse = matchMedia('(hover: hover) and (pointer: fine)').matches, rtl = view.dir === 'rtl';
    const go = mode === 'strip' ? (ch.next ? T('Scroll down to read, on into the next chapter.') : T('Scroll down to read.'))
      : rtl ? (mouse ? T('This one reads right to left: click the left side or press ← for the next page.') : T('This one reads right to left: tap the left side for the next page.'))
        : (mouse ? T('Click the right side or press → for the next page.') : T('Tap the right side for the next page.'));
    const menu = mode === 'strip' ? (mouse ? T('Click the page for the menu.') : T('Tap the page for the menu.')) : (mouse ? T('Click the middle for the menu.') : T('Tap the middle for the menu.'));
    const box = h('div', { class: 'mg-tip', role: 'status' }, h('p', {}, go, ' ', menu),
      h('button', { type: 'button', class: 'mg-r-btn', 'aria-label': T('Dismiss'), onclick: () => dropTip() }, '×'));
    tip = { el: box, mode, turns: 0, top: body.scrollTop };
    el.append(box);
  }
  function dropTip() { if (!tip) return; store.set(TIP_KEY(tip.mode), '1'); tip.el.remove(); tip = null; }

  // Time spent reading (the streak card and the year in comics on the Comics tab): counted while someone's turning or scrolling.
  let lastActive = Date.now(), activeSecs = 0;
  const touched = () => { lastActive = Date.now(); };
  const tick = setInterval(() => {
    if (document.visibilityState === 'visible' && (Date.now() - lastActive < 120000 || auto.on)) activeSecs += 5;
    if (activeSecs >= 60) flushTime();
  }, 5000);
  function flushTime(leaving = false) {
    if (!activeSecs) return;
    const secs = activeSecs; activeSecs = 0;
    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    api('/api/reading/time', { ...jsonPost({ kind: 'comic', id: ch?.series?.id ?? hint?.id ?? null, secs, day }), keepalive: leaving }).catch(() => {});
  }

  // The next chapter's answer, asked for while this one still has a few pages left: on a slow source the list of
  // pages alone takes seconds, and that used to start only at the end of the chapter.
  const early = new Map();
  let askedFor = null;
  const fetchChapter = (id) => { const p = early.get(id); early.delete(id); return p || api(`/api/manga/chapter/${id}`); };
  function comeUp() {
    const id = ch?.next?.id;
    if (!id || askedFor === id || at < Math.min(ch.pages.length - 4, ch.pages.length * 0.6) || segs.at(-1)?.c.chapter.id === id) return;
    const p = api(`/api/manga/chapter/${id}`);
    p.catch(() => { if (early.get(id) === p) early.delete(id); }); // asked again when it's really needed
    askedFor = id; early.clear(); early.set(id, p);
  }
  async function go(id, { fromEnd = false } = {}) {
    flush();
    quiet = false;
    stopAuto();
    hideRecap();
    const mine = ++token;
    ch = null; at = 0; segs = []; panels = null; pi = 0; dims.clear(); resetZoom();
    for (const o of observers) o.disconnect();
    observers = [];
    body.replaceChildren(h('div', { class: 'mg-r-wait' }, h('span', { class: 'mg-spin' }), T('Loading the chapter…')));
    drawBar(); drawFoot();
    let c;
    // A chapter nobody has opened yet is fetched from its source first, which can take ten seconds.
    const slow = setTimeout(() => { if (mine === token) body.querySelector('.mg-r-wait')?.append(h('small', {}, T('A chapter takes a little longer the first time it’s opened.'))); }, 4000);
    try { c = await fetchChapter(id); clearTimeout(slow); }
    catch (e) {
      clearTimeout(slow);
      if (mine !== token) return;
      body.replaceChildren(h('div', { class: 'mg-r-wait' }, h('p', {}, e.message), h('button', { type: 'button', class: 'chip', onclick: () => go(id) }, T('Try again'))));
      bar.querySelector('.mg-r-ch')?.replaceChildren(); // not "Loading…" over an error
      return;
    }
    if (mine !== token) return;
    ch = c;
    view = viewFor({ ...c.series, kind: c.series.kind || hint?.kind });
    // Back where you were: an unfinished chapter, or a finished one you were partway through again (ebi 12-17: that
    // opened at the top). Finished at its last page: from the start, for a re-read.
    const back = Boolean(c.read) && (!c.read.done || c.read.page < c.pages.length - 1);
    saved = { page: c.read?.page ?? -1, pos: c.read?.pos || 0, at: 0 };
    at = back ? Math.min(c.read.page, c.pages.length - 1) : 0;
    // Flipped back past the first page of the next chapter: this one's last page, like turning back a page in a book.
    // Nothing is saved until a page is turned, so landing there never marks a chapter you haven't read as read.
    const end = fromEnd && view.mode === 'pages';
    if (end) { at = c.pages.length - 1; quiet = true; wantLastPanel = true; }
    // Two pages side by side: the saved page is the last one that was on screen. Start from its spread (1-2, 3-4, …
    // after the cover), so pages keep their partners instead of every spread after it shifting by one.
    if ((back || end) && view.mode === 'pages' && twoUp() && !panelMode() && at >= 2 && at % 2 === 0) at -= 1;
    pin = back && !end && (at > 0 || c.read.pos > 0) ? { page: at, pos: c.read.pos || 0 } : null;
    onOpen(c.chapter.id, { id: c.series.id, title: c.series.title, kind: c.series.kind || hint?.kind });
    el.setAttribute('aria-label', `${c.series.title} · ${chapterLabel(c.chapter.name)}`);
    draw();
    setBars(true);
    loadPicker(c);
    sayStandIn(c);
    // Back after a few days: the last pages you read, so the story comes back.
    if (back && !end && at > 0 && c.read.at && Date.now() - c.read.at > 3 * DAY) showRecap(c);
  }

  function draw() {
    for (const o of observers) o.disconnect();
    observers = [];
    el.dataset.mode = view.mode;
    el.dataset.width = view.width;
    if (view.mode !== 'strip') { pin = null; stopAuto(); }
    if (view.mode === 'pages') drawPages(); else drawStrip();
    drawBar(); drawFoot();
    showTip();
  }

  // ---------- the strip: every page under the next, the next chapter joined on as you near the end ----------
  // Pictures come in reading order: the page on screen alone first, then a few at a time, nearest first (below before
  // above). All ten in range used to start together and share the line, so the page being looked at came in last.
  const wanted = new Set(), coming = new Set();
  let aloneTimer = null, alone = false;
  function loadImg(img) {
    if (img.src || !img.dataset.src) return;
    wanted.add(img);
    pump();
  }
  function pump() {
    if (!wanted.size || !ch) return;
    const s = segs.findIndex((x) => x.c === ch), now = pin ? pin.page : at;
    const start = []; let n = 0;
    segs.forEach((x, i) => { start[i] = n; n += x.imgs.length; });
    const far = (img) => { const i = segs.findIndex((x) => String(x.c.chapter.id) === img.dataset.ch); const d = (start[i] ?? 0) + Number(img.dataset.i) - (start[s] ?? 0) - now; return d >= 0 ? d : 0.5 - d; };
    while (wanted.size) {
      let img = null, best = Infinity;
      for (const x of wanted) { const f = x.isConnected ? far(x) : Infinity; if (f < best) { best = f; img = x; } }
      if (!img) { wanted.clear(); return; }
      for (const x of coming) if (!x.isConnected || !x.getAttribute('src')) coming.delete(x); // gone from the strip
      if (coming.size >= (alone ? 1 : best === 0 ? 5 : 3)) return; // the page on screen doesn't wait for pages scrolled past
      wanted.delete(img);
      fetchImg(img, best === 0);
    }
  }
  function fetchImg(img, first) {
    coming.add(img);
    // A picture that hangs (no picture and no error: a connection that died on the way) gives its place to the next after
    // a while and keeps trying on its own; without this three of them stopped every page after them.
    const done = () => { clearTimeout(limit); if (!coming.delete(img)) return; alone = false; pump(); };
    const limit = setTimeout(done, 12000);
    img.addEventListener('load', () => { img.style.height = img.style.minHeight = img.style.aspectRatio = ''; if (img.dataset.trim) trimSides(img); img.classList.add('loaded'); done(); }, { once: true });
    img.addEventListener('error', () => { img.classList.add('broken'); done(); }, { once: true });
    if (first) img.fetchPriority = 'high';
    img.src = img.dataset.src;
    img.classList.remove('slept');
  }
  // A page that didn't come: asked for again twice by itself, then its spot says so and a tap asks again (the strip).
  function failed(img) {
    let tries = 0;
    const says = h('span', { class: 'mg-r-gone' }); // beside the picture, so the browser's own broken-picture mark can go
    img.addEventListener('load', () => { img.classList.remove('broken'); says.remove(); tries = 0; });
    img.addEventListener('error', () => {
      if (!img.isConnected || !img.getAttribute('src')) return;
      img.classList.add('broken');
      says.textContent = view?.mode === 'strip' ? T('{0} didn’t load. Tap to try again.', img.alt) : T('{0} didn’t load.', img.alt);
      img.after(says);
      if (++tries <= 2) setTimeout(() => again(img), 2500 * tries);
    });
  }
  function again(img) { if (img.isConnected && img.classList.contains('broken')) img.src = img.getAttribute('src'); }
  let ahead = null, where = null, ends = null, nearEnd = null;
  function segment(c) {
    const trim = c.series.kind === 'Manga';
    const imgs = c.pages.map((src, i) => h('img', { class: 'mg-r-img', 'data-src': src, 'data-i': String(i), 'data-ch': String(c.chapter.id), 'data-trim': trim ? '1' : null, alt: T('Page {0}', i + 1), decoding: 'async',
      style: c.sizes?.[i] ? `aspect-ratio:${c.sizes[i][0]} / ${c.sizes[i][1]};min-height:0` : null }));
    const end = c.next
      ? h('div', { class: 'mg-r-join', 'data-ch': String(c.chapter.id) }, h('span', {}, T('End of {0}', chapterLabel(c.chapter.name))), h('b', {}, T('Next: {0}', chapterLabel(c.next.name))), h('small', { class: 'mg-r-join-note' }))
      : endCard(c);
    end.dataset.ch = String(c.chapter.id);
    const segEl = h('div', { class: 'mg-seg', 'data-ch': String(c.chapter.id) }, imgs, end);
    const s = { c, el: segEl, imgs, end, joining: false, tries: 0, retry: 0 };
    // A join that didn't come (the source was slow or said no): the card says so and a tap tries again, or opens the
    // next chapter on its own once it has failed twice.
    if (c.next) end.addEventListener('click', () => { if (segs.at(-1) !== s || s.joining) return; if (s.tries >= 2) go(c.next.id); else join(s); });
    for (const img of imgs) { failed(img); ahead.observe(img); where.observe(img); }
    ends.observe(end);
    nearEnd.observe(end);
    return s;
  }
  const segOf = (id) => segs.find((s) => String(s.c.chapter.id) === String(id));
  function drawStrip() {
    const strip = h('div', { class: 'mg-strip' });
    body.replaceChildren(strip);
    body.scrollTop = 0;
    ahead = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { loadImg(e.target); ahead.unobserve(e.target); } }, { root: body, rootMargin: '150% 0px 300% 0px' });
    where = new IntersectionObserver((es) => {
      for (const e of es) {
        if (!e.isIntersecting) continue;
        const s = segOf(e.target.dataset.ch);
        if (s && s.c !== ch) switchTo(s);
        at = Number(e.target.dataset.i); drawFoot(); queueSave(); pump(); comeUp();
      }
    }, { root: body, rootMargin: '-45% 0px -45% 0px' });
    ends = new IntersectionObserver((es) => {
      for (const e of es) if (e.isIntersecting && ch && String(ch.chapter.id) === e.target.dataset.ch) { at = ch.pages.length - 1; drawFoot(); queueSave(true); }
    }, { root: body, threshold: 0.4 });
    // Near the end of the last chapter in the strip: the next one is fetched and joined on below.
    nearEnd = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) join(segOf(e.target.dataset.ch)); }, { root: body, rootMargin: '0px 0px 250% 0px' });
    observers.push(ahead, where, ends, nearEnd);
    const first = segment(ch);
    segs = [first];
    strip.append(first.el);
    wanted.clear(); coming.clear();
    alone = true;
    clearTimeout(aloneTimer);
    aloneTimer = setTimeout(() => { alone = false; pump(); }, 6000); // stuck (the server has the next ones on their way by itself)
    loadImg(first.imgs[pin ? pin.page : 0]);
    if (pin) {
      const imgs = first.imgs;
      for (let i = Math.max(0, pin.page - 1); i <= Math.min(imgs.length - 1, pin.page + 2); i++) loadImg(imgs[i]);
      // Back to the same spot on the page (strip pages can be many screens tall), held there while pages
      // above it load in and change their height, until the reader scrolls by hand.
      const hold = () => { if (pin && imgs[pin.page]) body.scrollTop = Math.max(0, posTop(imgs[pin.page], pin.pos)); };
      requestAnimationFrame(hold);
      imgs.forEach((img) => img.addEventListener('load', () => requestAnimationFrame(hold), { once: true }));
    }
  }
  // The series' own source is down and the server found this chapter on another one: said once per sitting.
  let toldStandIn = false;
  function sayStandIn(c) {
    if (!c.standIn || toldStandIn) return;
    toldStandIn = true;
    toast(T('{0} isn’t working right now, so this chapter comes from {1}.', c.series.source, c.standIn));
  }
  async function join(s) {
    if (!s || s.joining || !s.c.next || segs.at(-1) !== s || view.mode !== 'strip' || !s.el.isConnected) return;
    s.joining = true;
    clearTimeout(s.retry);
    const note = s.end.querySelector('.mg-r-join-note');
    const say = (text, failed) => { if (note) note.textContent = text; s.end.classList.toggle('failed', Boolean(failed)); };
    const mine = token;
    let c;
    // Slow sources take a while to hand over a chapter's pages: say so instead of a strip that just stops.
    const slow = setTimeout(() => say(T('Loading {0}…', chapterLabel(s.c.next.name))), 1200);
    try { c = await fetchChapter(s.c.next.id); }
    catch {
      clearTimeout(slow);
      s.joining = false;
      s.tries++;
      if (mine !== token) return;
      say(s.tries >= 2 ? T('Couldn’t load it. Tap to open {0}.', chapterLabel(s.c.next.name)) : T('Couldn’t load it. Tap to try again.'), true);
      // The card stays on screen, so the observer won't ask again by itself: try once more after a pause.
      if (s.tries < 4) s.retry = setTimeout(() => join(s), 2500 * s.tries);
      return;
    }
    clearTimeout(slow);
    if (mine !== token || view.mode !== 'strip') { s.joining = false; return; }
    say('');
    sayStandIn(c);
    const n = segment(c);
    segs.push(n);
    body.querySelector('.mg-strip')?.append(n.el);
    // Long sittings: the pictures of chapters far above are let go, but their room on the strip stays, so nothing
    // under the reader moves. (Taking those chapters out and scrolling back by their height threw Safari forward a
    // chapter at a time: mid-swipe it can drop that correction, and each jump joined on the next chapter.)
    const here = segs.findIndex((x) => x.c === ch);
    segs.forEach((old, i) => { if (i < segs.length - 4 && i < here) sleep(old); });
  }
  function sleep(s) {
    for (const img of s.imgs) {
      if (!img.getAttribute('src')) continue; // never loaded: still waiting for its turn
      img.style.height = `${img.getBoundingClientRect().height}px`;
      img.classList.add('slept');
      img.removeAttribute('src');
      ahead.observe(img); // scrolled back up to: loaded again
    }
  }
  // Scrolled from one chapter into another: the one left behind is saved (read, if it was left at its end), the new
  // one becomes the chapter on screen (title, picker, place).
  function switchTo(s) {
    const forward = segs.indexOf(s) > segs.findIndex((x) => x.c === ch);
    if (forward && ch) { at = ch.pages.length - 1; pin = null; flush(); }
    else flush();
    ch = s.c;
    saved = { page: ch.read?.page ?? -1, pos: ch.read?.pos || 0, at: 0 };
    at = 0;
    onOpen(ch.chapter.id, { id: ch.series.id, title: ch.series.title, kind: ch.series.kind || hint?.kind });
    el.setAttribute('aria-label', `${ch.series.title} · ${chapterLabel(ch.chapter.name)}`);
    drawBar(); drawFoot();
  }
  // Where on the strip a spot sits: pos 0 = the page's top at the top of the screen.
  const posTop = (img, pos) => img.offsetTop + pos * img.offsetHeight - 8;
  // The page at the top of the screen and how far down it is (in the chapter on screen).
  function stripSpot() {
    const y = body.scrollTop + 8;
    const imgs = segOf(ch.chapter.id)?.imgs || [];
    for (const img of imgs) {
      if (img.offsetTop + img.offsetHeight > y) {
        const pos = img.offsetHeight ? Math.max(0, Math.min(1, (y - img.offsetTop) / img.offsetHeight)) : 0;
        return { page: Number(img.dataset.i), pos: Math.round(pos * 1000) / 1000 };
      }
    }
    return { page: ch.pages.length - 1, pos: 0 };
  }
  const unpin = () => { pin = null; };
  for (const ev of ['wheel', 'touchstart', 'pointerdown', 'keydown']) body.addEventListener(ev, unpin, { passive: true });
  el.addEventListener('keydown', unpin, true);

  // ---------- auto-scroll (the strip) ----------
  const SPEEDS = [30, 55, 90, 140, 210]; // px a second
  const auto = { on: false, raf: 0, last: 0, speed: Math.max(0, Math.min(SPEEDS.length - 1, Number(store.get(AUTO_KEY) ?? 1) || 0)) };
  function startAuto() {
    if (view.mode !== 'strip') return;
    auto.on = true; auto.last = 0;
    setBars(false);
    const step = (t) => {
      if (!auto.on) return;
      if (auto.last) {
        const before = body.scrollTop;
        body.scrollTop += (SPEEDS[auto.speed] * (t - auto.last)) / 1000;
        if (body.scrollTop === before && body.scrollTop > 0 && !segs.at(-1)?.c.next) { stopAuto(); return; }
      }
      auto.last = t;
      auto.raf = requestAnimationFrame(step);
    };
    auto.raf = requestAnimationFrame(step);
    drawFoot();
  }
  function stopAuto() { if (!auto.on) return; auto.on = false; cancelAnimationFrame(auto.raf); drawFoot(); }
  // A touch or the wheel takes over from auto-scroll.
  for (const ev of ['pointerdown', 'wheel']) body.addEventListener(ev, () => { if (auto.on) { stopAuto(); setBars(true); } }, { passive: true });

  // ---------- pages: one (or two side by side) at a time ----------
  const twoUp = () => view.mode === 'pages' && store.get(SPREAD_KEY) !== 'off' && body.clientWidth >= 900 && body.clientWidth > body.clientHeight * 1.1;
  const panelMode = () => view.mode === 'pages' && store.get(PANEL_KEY) === 'on';
  const isWide = (i) => { const d = dims.get(i); return Boolean(d && d.w > d.h * 1.05); };
  // The pages to show from page i: two when the screen is wide and neither page is a spread on its own (the cover
  // always stands alone).
  function pagesFrom(i) {
    if (!twoUp() || panelMode() || i === 0 || i >= ch.pages.length - 1 || isWide(i) || isWide(i + 1)) return [i];
    return [i, i + 1];
  }
  function drawPages() {
    const stage = h('div', { class: 'mg-pages' });
    body.replaceChildren(stage);
    showPage(stage);
    gestures(stage);
  }
  function showPage(stage = body.querySelector('.mg-pages')) {
    if (!stage) return;
    resetZoom();
    hideRecap();
    if (at >= ch.pages.length) { stage.classList.remove('tall'); stage.replaceChildren(endCard(ch)); drawFoot(); queueSave(true); return; }
    shown = pagesFrom(at);
    const imgs = shown.map((i) => {
      const img = h('img', { class: 'mg-r-page', fetchpriority: 'high', src: ch.pages[i], alt: T('Page {0}', i + 1), decoding: 'async', draggable: 'false' });
      failed(img);
      return img;
    });
    const holder = h('div', { class: `mg-pg${shown.length > 1 ? ' two' : ''}${view.dir === 'rtl' ? ' rtl' : ''}` }, imgs);
    // Webtoon pages are long slices: fitted to the screen they'd be unreadable, so a tall page fills the width and
    // scrolls down before the next flip.
    const first = imgs[0];
    const loaded = () => {
      dims.set(shown[0], { w: first.naturalWidth, h: first.naturalHeight });
      // A page over 2.5 times as tall as it's wide is a webtoon slice, not a book page: scroll instead, same place.
      if (first.naturalHeight > first.naturalWidth * 2.5 && view.mode === 'pages') {
        stripShaped.add(String(ch.series.id));
        pin = { page: shown[0], pos: 0 }; view = { ...view, mode: 'strip' }; draw(); return;
      }
      stage.classList.toggle('tall', shown.length === 1 && first.naturalHeight > first.naturalWidth * 1.9);
      if (panelMode() && !stage.classList.contains('tall')) findPanels(first, shown[0]);
    };
    if (first.complete && first.naturalWidth) loaded(); else first.addEventListener('load', loaded, { once: true });
    // The second page turned out to be a spread of its own: it gets its own turn.
    if (imgs[1]) imgs[1].addEventListener('load', () => { dims.set(shown[1], { w: imgs[1].naturalWidth, h: imgs[1].naturalHeight }); if (isWide(shown[1]) && shown.length > 1) showPage(); }, { once: true });
    stage.classList.remove('tall');
    stage.scrollTop = 0;
    panels = null;
    stage.replaceChildren(holder);
    const last = shown.at(-1);
    // The next four once this one is in (or stuck): started together they shared the line and the page on screen came last.
    let began = false;
    const next = () => {
      if (began || !stage.contains(holder)) return;
      began = true;
      for (let i = last + 1; i <= last + 4 && i < ch.pages.length; i++) {
        const pre = new Image(); pre.decoding = 'async'; pre.src = ch.pages[i];
        const k = i;
        pre.onload = () => dims.set(k, { w: pre.naturalWidth, h: pre.naturalHeight });
      }
    };
    Promise.all(imgs.map((x) => (x.complete ? null : new Promise((ok) => { x.addEventListener('load', ok, { once: true }); x.addEventListener('error', ok, { once: true }); })))).then(next);
    setTimeout(next, 4000);
    drawFoot(); queueSave(last === ch.pages.length - 1); comeUp();
  }
  function turn(d) {
    if (!ch) return;
    touched();
    quiet = false;
    if (zoom.s > 1.01) { resetZoom(); return; }
    // Panel by panel: the next panel first, then the next page.
    if (panelMode() && panels && panels.length > 1 && at < ch.pages.length) {
      const n = pi + d;
      if (n >= 0 && n < panels.length) { pi = n; showPanel(); return; }
    }
    let n;
    if (d > 0) n = at + shown.length;
    else if (at - 1 <= 0 || !twoUp() || panelMode()) n = at - 1;
    else n = !isWide(at - 1) && !isWide(at - 2) && at - 2 >= 1 ? at - 2 : at - 1;
    if (n < 0) { if (ch.prev) go(ch.prev.id, { fromEnd: true }); else showTip(true); return; }
    if (n > ch.pages.length) { if (ch.next) go(ch.next.id); return; }
    at = n;
    wantLastPanel = d < 0;
    if (tip && d > 0 && ++tip.turns >= 3) dropTip();
    if (bars) setBars(false); // flipping: the page gets the whole screen (tap the middle for the bars)
    showPage();
  }

  // Panel by panel: the page's panels found from its gutters (rows, then columns in each row, in reading order);
  // each tap zooms to the next. A page without clear gutters is shown whole.
  function findPanels(img, page) {
    let list = [];
    try { list = panelsOf(img, view.dir); } catch { list = []; }
    if (at !== page || !img.isConnected) return;
    panels = list.length > 1 ? list : null;
    pi = wantLastPanel && panels ? panels.length - 1 : 0;
    wantLastPanel = false;
    showPanel();
  }
  function showPanel() {
    const img = body.querySelector('.mg-pg img');
    const stage = body.querySelector('.mg-pages');
    if (!img || !stage) return;
    if (!panels) { img.style.transform = ''; drawFoot(); return; }
    const p = panels[pi];
    const sw = stage.clientWidth, sh = stage.clientHeight;
    img.style.transform = '';
    const r = img.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    const ix = r.left - sr.left, iy = r.top - sr.top;
    const pw = p.w * r.width, ph = p.h * r.height;
    const s = Math.max(1, Math.min(4, (sw * 0.96) / pw, (sh * 0.94) / ph));
    const cx = ix + (p.x + p.w / 2) * r.width, cy = iy + (p.y + p.h / 2) * r.height;
    const tx = sw / 2 - ix - s * (cx - ix), ty = sh / 2 - iy - s * (cy - iy);
    img.style.transformOrigin = '0 0';
    img.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    drawFoot();
  }

  // Pinch and double-tap zoom on a page (one finger moves it around while zoomed; a double tap goes back).
  function applyZoom(animate = false) {
    const holder = body.querySelector('.mg-pg');
    if (!holder) return;
    holder.style.transition = animate ? 'transform .22s ease-out' : 'none';
    holder.style.transformOrigin = '0 0';
    holder.style.transform = zoom.s > 1.001 ? `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})` : '';
    el.classList.toggle('is-zoomed', zoom.s > 1.001);
  }
  function resetZoom() { zoom = { s: 1, x: 0, y: 0 }; applyZoom(true); }
  function clampZoom(stage) {
    const w = stage.clientWidth, hh = stage.clientHeight;
    zoom.x = Math.min(0, Math.max(w - w * zoom.s, zoom.x));
    zoom.y = Math.min(0, Math.max(hh - hh * zoom.s, zoom.y));
  }
  function gestures(stage) {
    const pts = new Map();
    let pinch = null, pan = null, swipe = null, lastTap = 0, tapTimer = null;
    const local = (e) => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    stage.addEventListener('pointerdown', (e) => {
      touched();
      pts.set(e.pointerId, local(e));
      if (pts.size === 2 && !stage.classList.contains('tall') && !panels) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, s: zoom.s, x: zoom.x, y: zoom.y };
        swipe = null; pan = null;
      } else if (pts.size === 1) {
        const p = local(e);
        swipe = { x: p.x, y: p.y, t: Date.now(), cx: e.clientX, cy: e.clientY };
        pan = zoom.s > 1.001 ? { x: p.x, y: p.y, zx: zoom.x, zy: zoom.y } : null;
      }
    });
    stage.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, local(e));
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y), m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const s = Math.max(1, Math.min(5, pinch.s * (d / Math.max(1, pinch.d))));
        const qx = (pinch.m.x - pinch.x) / pinch.s, qy = (pinch.m.y - pinch.y) / pinch.s;
        zoom = { s, x: m.x - qx * s, y: m.y - qy * s };
        clampZoom(stage); applyZoom();
      } else if (pan) {
        const p = local(e);
        zoom.x = pan.zx + (p.x - pan.x); zoom.y = pan.zy + (p.y - pan.y);
        clampZoom(stage); applyZoom();
      }
    });
    const up = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pinch) { if (pts.size < 2) { pinch = null; if (zoom.s < 1.05) resetZoom(); } swipe = null; return; }
      const s = swipe; swipe = null;
      if (!s || e.type === 'pointercancel') return;
      if (e.target.closest('button, a')) return;
      const dx = e.clientX - s.cx, dy = e.clientY - s.cy, quick = Date.now() - s.t < 600;
      if (pan && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) { pan = null; return; }
      pan = null;
      if (zoom.s <= 1.001 && !stage.classList.contains('tall') && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) && quick) { turn((dx < 0) === (view.dir === 'ltr') ? 1 : -1); return; }
      if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
      const third = stage.clientWidth / 3, x = s.x;
      const now = Date.now();
      // A double tap anywhere: zoom in there, or back out.
      if (now - lastTap < 300) {
        clearTimeout(tapTimer); lastTap = 0;
        if (stage.classList.contains('tall') || panels) return;
        if (zoom.s > 1.001) resetZoom();
        else { zoom = { s: 2.5, x: -1.5 * s.x, y: -1.5 * s.y }; clampZoom(stage); applyZoom(true); }
        return;
      }
      lastTap = now;
      if (zoom.s > 1.001) return; // zoomed: one finger only moves the page
      if (x > third && x < third * 2) { tapTimer = setTimeout(() => setBars(!bars), 260); return; }
      const right = x >= third * 2;
      turn(right === (view.dir === 'ltr') ? 1 : -1);
    };
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
  }

  // ---------- where you left off ----------
  function showRecap(c) {
    const from = Math.max(0, at - 4);
    if (from >= at) return;
    const pics = [];
    for (let i = from; i < at; i++) pics.push(h('button', { type: 'button', class: 'mg-recap-pg', 'aria-label': T('Page {0}', i + 1), onclick: () => { hideRecap(); jumpTo(i); } }, h('img', { src: c.pages[i], alt: '', loading: 'lazy', decoding: 'async' })));
    const days = Math.round((Date.now() - c.read.at) / DAY);
    recapEl = h('div', { class: 'mg-recap', role: 'note' },
      h('p', { class: 'mg-kicker' }, T('Where you left off, {0} days ago', days)),
      h('div', { class: 'mg-recap-row' }, pics),
      h('button', { type: 'button', class: 'chip', onclick: () => hideRecap() }, T('Carry on')));
    el.append(recapEl);
    setTimeout(() => { const once = () => { hideRecap(); body.removeEventListener('scroll', once); }; body.addEventListener('scroll', once, { passive: true }); }, 1500);
  }
  function hideRecap() { if (recapEl) { recapEl.remove(); recapEl = null; } }
  function jumpTo(i) {
    if (!ch) return;
    if (view.mode === 'pages') { at = i; showPage(); return; }
    const img = segOf(ch.chapter.id)?.imgs[i];
    if (img) { loadImg(img); pin = null; body.scrollTop = posTop(img, 0); }
  }

  function endCard(c = ch) {
    return h('div', { class: 'mg-r-end' },
      h('p', { class: 'mg-kicker' }, T('End of {0}', chapterLabel(c.chapter.name))),
      c.next ? h('button', { type: 'button', class: 'btn-primary stroke-icon mg-big', onclick: () => go(c.next.id) }, T('Next: {0}', chapterLabel(c.next.name)), svg('next'))
        // (missing, skipTo, last: a saved chapter read without a connection, comics-offline.js)
        : h('p', { class: 'mg-r-caught' }, c.missing ? T('{0} isn’t saved on this device.', chapterLabel(c.missing.name)) : c.last ? T('That’s the last chapter saved here.') : T('No newer chapters yet.')),
      c.skipTo ? h('button', { type: 'button', class: 'chip', onclick: () => go(c.skipTo.id) }, T('Next one saved: {0}', chapterLabel(c.skipTo.name))) : null,
      h('button', { type: 'button', class: 'chip', onclick: () => closeTopOverlay() }, T('Back to {0}', c.series.title)));
  }

  function drawBar() {
    const title = ch ? ch.series.title : hint?.title || '';
    const pick = ch && h('select', { class: 'mg-r-pick', 'aria-label': T('Chapter') },
      picker?.series.id === ch.series.id
        ? picker.chapters.map((c) => h('option', { value: String(c.id), selected: c.id === ch.chapter.id }, chapterLabel(c.name)))
        : h('option', { value: String(ch.chapter.id) }, chapterLabel(ch.chapter.name)));
    pick?.addEventListener('change', () => { if (Number(pick.value) !== ch.chapter.id) go(Number(pick.value)); });
    // Redrawn after every pick: someone going through it with Tab keeps their place.
    const had = bar.contains(document.activeElement) && document.activeElement.matches(':focus-visible') ? [...bar.querySelectorAll('.mg-r-btn, .mg-opt')].indexOf(document.activeElement) : -1;
    bar.replaceChildren(
      h('button', { type: 'button', class: 'mg-r-btn', 'aria-label': T('Close'), onclick: () => closeTopOverlay() }, svg('back')),
      h('div', { class: 'mg-r-title' }, h('span', { class: 'mg-r-series' }, title), pick || h('span', { class: 'mg-r-ch' }, T('Loading…'))),
      ch && h('button', { type: 'button', class: 'mg-r-btn', 'aria-label': T('Reading settings'), 'aria-expanded': String(menu), onclick: () => { menu = !menu; drawBar(); } }, svg('cog')),
      menu && ch ? settingsMenu() : null);
    if (had >= 0) bar.querySelectorAll('.mg-r-btn, .mg-opt')[had]?.focus();
  }
  // Every chapter for the picker in the top bar, loaded once per series while the first chapter shows.
  let picker = null;
  function loadPicker(c) {
    if (picker?.series.id === c.series.id) return;
    api(`/api/manga/series/${c.series.id}`).then((p) => { picker = p; if (ch?.series.id === c.series.id) drawBar(); }).catch(() => {});
  }

  function settingsMenu() {
    const opt = (label, on, fn) => h('button', { type: 'button', class: 'mg-opt', 'aria-pressed': String(on), onclick: fn }, label);
    const kind = ch.series.kind || hint?.kind;
    const style = readingStyle();
    // Reading style: for every series (the same setting as on the Read tab). The place in the chapter stays.
    const setStyle = (v) => { setReadingStyle(v); onStyle(); view = viewFor({ ...ch.series, kind }); draw(); };
    const setDir = (d) => { store.set(DIR_KEY(ch.series.id), d); view = { ...view, dir: d }; draw(); };
    // Width in the strip changes in place: no redraw (that jumped back to page 1, ebi 12-14), the page you're on stays
    // at the same spot while the pages around it resize.
    const setWidth = (w) => {
      store.set(WIDTH_KEY, w); view = { ...view, width: w };
      if (view.mode !== 'strip') { draw(); return; }
      const top = body.scrollTop + 8;
      const cur = segs.flatMap((s) => s.imgs).find((i) => i.offsetTop + i.offsetHeight > top);
      const pos = cur ? Math.max(0, (top - cur.offsetTop) / (cur.offsetHeight || 1)) : 0;
      el.dataset.width = w;
      if (cur) body.scrollTop = Math.max(0, posTop(cur, pos));
      lastY = body.scrollTop; // that jump isn't the reader scrolling: the bars (and this menu) stay
      drawBar();
    };
    // On a phone Fit already fills the screen, so Full would do nothing: it isn't offered there.
    const phone = matchMedia('(max-width: 820px)').matches;
    const width = phone && view.width === 'full' ? 'fit' : view.width;
    const setPref = (k, v) => { store.set(k, v); draw(); };
    const labels = STYLE_LABELS();
    const pages = view.mode === 'pages';
    return h('div', { class: 'mg-r-menu', role: 'group', 'aria-label': T('Reading settings') },
      // Manhwa and manhua (and strip-shaped series) always scroll, so they get no style picker at all (Oliver, 12-14).
      ...(isWebtoon(kind) || stripShaped.has(String(ch.series.id)) ? [] : [
        h('p', { class: 'mg-kicker' }, T('Reading style')),
        h('div', { class: 'mg-opts' }, STYLES.map((v) => opt(labels[v], style === v, () => setStyle(v)))),
        h('p', { class: 'mg-r-hint' }, STYLE_HINTS()[style])]),
      pages ? h('p', { class: 'mg-kicker' }, T('Direction')) : h('p', { class: 'mg-kicker' }, T('Width')),
      pages
        ? h('div', { class: 'mg-opts' }, opt(T('Right to left'), view.dir === 'rtl', () => setDir('rtl')), opt(T('Left to right'), view.dir === 'ltr', () => setDir('ltr')))
        : h('div', { class: 'mg-opts' }, opt(T('Fit'), width === 'fit', () => setWidth('fit')), opt(T('Narrow'), width === 'narrow', () => setWidth('narrow')), phone ? null : opt(T('Full'), width === 'full', () => setWidth('full'))),
      pages ? h('p', { class: 'mg-kicker' }, T('Panel by panel')) : h('p', { class: 'mg-kicker' }, T('Auto-scroll speed')),
      pages
        ? h('div', { class: 'mg-opts' }, opt(T('Off'), !panelMode(), () => setPref(PANEL_KEY, 'off')), opt(T('On'), panelMode(), () => setPref(PANEL_KEY, 'on')))
        : h('div', { class: 'mg-opts' }, [T('Slow'), T('Easy'), T('Medium'), T('Fast'), T('Faster')].map((l, i) => opt(l, auto.speed === i, () => { auto.speed = i; store.set(AUTO_KEY, String(i)); drawBar(); }))),
      pages && panelMode() ? h('p', { class: 'mg-r-hint' }, T('Each tap zooms to the next panel. Pages without clear gutters show whole.')) : null,
      pages && !phone ? h('p', { class: 'mg-kicker' }, T('Two pages side by side')) : null, // never fits a phone, so it isn't offered there
      pages && !phone ? h('div', { class: 'mg-opts' }, opt(T('On wide screens'), store.get(SPREAD_KEY) !== 'off', () => setPref(SPREAD_KEY, 'on')), opt(T('Never'), store.get(SPREAD_KEY) === 'off', () => setPref(SPREAD_KEY, 'off'))) : null);
  }

  function drawFoot() {
    if (!ch) { foot.replaceChildren(); return; }
    const n = ch.pages.length;
    const last = view.mode === 'pages' ? shown.at(-1) ?? at : at;
    const here = Math.min(last + 1, n);
    const rtl = view.mode === 'pages' && view.dir === 'rtl';
    const prev = h('button', { type: 'button', class: 'mg-r-btn', disabled: !ch.prev, 'aria-label': ch.prev ? T('Previous: {0}', ch.prev.name) : T('Previous'), onclick: () => ch.prev && go(ch.prev.id) }, svg(rtl ? 'next' : 'prev'));
    const next = h('button', { type: 'button', class: 'mg-r-btn', disabled: !ch.next, 'aria-label': ch.next ? T('Next: {0}', chapterLabel(ch.next.name)) : T('Next'), onclick: () => ch.next && go(ch.next.id) }, svg(rtl ? 'prev' : 'next'));
    const track = h('span', { class: `mg-r-track${rtl ? ' rtl' : ''}` }, h('i', { style: `width:${Math.round((here / n) * 100)}%` }));
    const label = view.mode === 'pages' && shown.length > 1 && at < n ? T('{0}–{1} / {2}', shown[0] + 1, here, n)
      : panels && view.mode === 'pages' ? `${T('{0} / {1}', here, n)} · ${T('panel {0} of {1}', pi + 1, panels.length)}` : T('{0} / {1}', here, n);
    const autoBtn = view.mode === 'strip' ? h('button', { type: 'button', class: `mg-r-btn mg-auto${auto.on ? ' on' : ''}`, 'aria-label': auto.on ? T('Stop auto-scroll') : T('Auto-scroll'), title: auto.on ? T('Stop auto-scroll') : T('Auto-scroll'),
      onclick: () => (auto.on ? stopAuto() : startAuto()) }, svg(auto.on ? 'pause' : 'play')) : null;
    foot.replaceChildren(rtl ? next : prev, h('span', { class: 'mg-r-pos' }, h('span', {}, label), track), autoBtn, rtl ? prev : next);
  }

  // Saved a moment after the page changes, at once when the chapter ends, and on the way out.
  function queueSave(now = false) {
    touched();
    clearTimeout(saveTimer);
    if (now) flush(); else saveTimer = setTimeout(flush, 1500);
  }
  // In the strip, the place is the page at the top of the screen and how far down it (so a long manhwa page
  // comes back to the same panel); flipping pages, it's the page. keepalive lets the last save finish when the
  // tab is closed or refreshed.
  function flush(leaving = false) {
    clearTimeout(saveTimer);
    if (!ch || pin || quiet) return null; // still settling on the saved spot (or flipped back onto it): nothing moved yet
    const ending = at >= ch.pages.length - 1;
    const spot = view.mode === 'strip' && !ending ? stripSpot() : { page: Math.min(view.mode === 'pages' ? (shown.at(-1) ?? at) : at, ch.pages.length - 1), pos: 0 };
    if (spot.page === saved.page && Math.abs(spot.pos - saved.pos) < 0.02) return saving;
    saved = { ...spot, at: Date.now() };
    ch.read = { ...(ch.read || {}), page: spot.page, pos: spot.pos, done: spot.page >= ch.pages.length - 1, at: Date.now() };
    saving = api('/api/manga/progress', { ...jsonPost({ chapterId: ch.chapter.id, page: spot.page, pages: ch.pages.length, pos: spot.pos }), keepalive: leaving })
      .catch(() => { saved.page = -1; });
    return saving;
  }
  // Activity: closing ends the sitting at once ("stopped reading"); a hidden reader is "away" until it shows again.
  const left = (how) => api('/api/reading/left', { ...jsonPost({ kind: 'comic', id: ch?.series?.id ?? hint?.id ?? null, ...how }), keepalive: true }).catch(() => {});
  const leave = () => { if (document.visibilityState === 'hidden') { flush(true); flushTime(true); left({}); } else left({ back: true }); };
  const gone = () => { flush(true); flushTime(true); left({ closed: true }); };
  document.addEventListener('visibilitychange', leave);
  window.addEventListener('pagehide', gone);

  // Bars hide while reading down the strip and come back when scrolling up or tapping.
  body.addEventListener('scroll', () => {
    if (view?.mode !== 'strip') return;
    const y = body.scrollTop;
    if (pin) { lastY = y; return; } // still settling on the saved place while pages load: not the reader scrolling, the bars stay
    if (Math.abs(y - lastY) > 24) { if (y > lastY && y > 80) setBars(false); else if (y < lastY && !auto.on) setBars(true); lastY = y; }
    if (tip && y > tip.top + body.clientHeight * 2) dropTip();
    touched();
    if (!pin && ch) queueSave();
  }, { passive: true });
  body.addEventListener('click', (e) => { if (e.target.matches?.('.mg-r-img.broken')) { again(e.target); return; } if (view?.mode === 'strip' && !e.target.closest('button, a, select')) setBars(!bars); });

  return {
    go,
    close() {
      token++; // a chapter still loading must not land: it would be remembered as open and come back on the next visit
      pin = null;
      stopAuto();
      const p = flush();
      flushTime(true);
      left({ closed: true });
      clearInterval(tick);
      const last = ch && saved.page >= 0 ? { series: { ...hint, ...ch.series, cover: `/api/manga/cover/${ch.series.id}` }, chapter: { id: ch.chapter.id, name: ch.chapter.name },
        page: saved.page, pages: ch.pages.length, done: saved.page >= ch.pages.length - 1, next: ch.next } : null;
      document.removeEventListener('keydown', keys, true); document.removeEventListener('visibilitychange', leave); window.removeEventListener('pagehide', gone); for (const o of observers) o.disconnect(); onClose(p, last);
    },
  };
}
