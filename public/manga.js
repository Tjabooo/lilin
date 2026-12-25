// Read: manga, manhwa and manhua. The Read tab (Latest updates and Popular from every source mixed, filtered by type;
// your Continue reading and Following shelves; search), a series sheet (details, Follow, every chapter) and the reader: a long strip for
// webtoons (manhwa, manhua) and one page at a time, right to left, for manga. Each can be switched per series.
// Server side: src/manga.js (/api/manga/*), with Suwayomi doing the fetching. docs/manga.md.
//
// app.js passes in its helpers; this file owns its own DOM and state. The series sheet and the reader are overlays
// (pushOverlay), so Back closes them like any other sheet.
import { T, locale } from './i18n.js';
import { scrollMode } from './motion.js';
import { localDay, duration } from './reading-time.js';
import { yearTop, biggestDay } from './reading-card.js';
import { plainDesc, descMeta, scoreText } from './comic-text.js';

// "★ 8.2" on every card, or nothing (missing, zero or off-scale scores).
const star = (x) => (scoreText(x) ? `★ ${scoreText(x)}` : null);

const SVG = {
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>',
  book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13"/></svg>',
  bookmark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.9 5.8A9.6 9.6 0 0 1 12 5.5C18 5.5 21.5 12 21.5 12a17 17 0 0 1-2.6 3.4M6.4 6.9C3.9 8.6 2.5 12 2.5 12S6 18.5 12 18.5c1.8 0 3.4-.6 4.7-1.4M9.9 9.9a3 3 0 0 0 4.2 4.2M3.5 3.5l17 17"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor" stroke="none"/></svg>',
  disk: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14"/></svg>',
  cog: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>',
  ereader: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="2.5" width="14" height="19" rx="2"/><path d="M12 7v7M9 11l3 3 3-3M9.5 18h5"/></svg>',
  sort: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16M3.5 16.5 7 20l3.5-3.5M17 20V4M13.5 7.5 17 4l3.5 3.5"/></svg>',
  out: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 5v14l11-7z" fill="currentColor" stroke="none"/></svg>',
  dots: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.6" fill="currentColor" stroke="none"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" stroke="none"/></svg>',
  grid: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M10 4h4M6.5 7l.9 12.1a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4L17.5 7M10 11v6M14 11v6"/></svg>',
  list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 6.5h11.5M8.5 12h11.5M8.5 17.5h11.5"/><circle cx="4.75" cy="6.5" r="1"/><circle cx="4.75" cy="12" r="1"/><circle cx="4.75" cy="17.5" r="1"/></svg>',
};
const svg = (name, cls = 'mg-ico') => { const s = document.createElement('span'); s.className = cls; s.innerHTML = SVG[name]; return s; };

const statusLabel = (s) => ({
  ongoing: T('Ongoing'), completed: T('Complete'), publishing_finished: T('Complete'), hiatus: T('On hiatus'), cancelled: T('Cancelled'), licensed: T('Licensed'),
})[s] || null;
const DAY = 86400000;
export const KINDS = ['Manga', 'Manhwa', 'Manhua'];
function roundRobin(lists) {
  const out = [], seen = new Set();
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) { const x = l[i]; if (x && !seen.has(x.id) && !seen.has(titleKey(x.title))) { seen.add(x.id); seen.add(titleKey(x.title)); out.push(x); } }
  return out;
}
const titleKey = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/^\s*(?:the|an?)\s+/, '').replace(/[^a-z0-9]+/g, '');

// "3 h ago"; dates further back than a month as a date.
export function when(ms, now = Date.now()) {
  if (!ms) return '';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 90) return T('just now');
  if (s < 5400) return T('{0} min ago', Math.round(s / 60));
  if (s < 129600) return T('{0} h ago', Math.round(s / 3600));
  if (s < 30 * 86400) return T('{0} days ago', Math.round(s / 86400));
  return new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: new Date(ms).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' });
}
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
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
// Scroll unless someone picked otherwise (Oliver, 12-13: scrolling is how most people read, manga included).
export const readingStyle = () => (STYLES.includes(store.get(STYLE_KEY)) ? store.get(STYLE_KEY) : 'strip');
const setReadingStyle = (v) => store.set(STYLE_KEY, v);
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
const STYLE_LABELS = () => ({ auto: T('Automatic'), pages: T('Flip pages'), strip: T('Scroll') });
// What the picked style does, under the buttons (it was a tooltip, which a phone never shows).
const STYLE_HINTS = () => ({ auto: T('Manga flips like a book; manhwa and manhua scroll.'), pages: T('Manga, one page at a time. Manhwa and manhua always scroll.'), strip: T('Pages follow each other down the screen.') });

// Import from Asura Scans: a bookmark ("Send to Lilin") that runs on asurascans.com, where the person is signed in.
// It reads their bookmarks and reading history from Asura's own API (with Asura's sign-in, which never leaves that
// page) and opens Lilin at #mangaimport=<json>; Lilin asks before importing anything (src/manga.js does the rest).
export function asuraScript(origin) {
  return `(async()=>{const L=${JSON.stringify(origin)},A='https://api.asurascans.com';`
    + `if(!/asura/.test(location.hostname)){alert('Open asurascans.com (signed in), then click Send to Lilin again.');return}`
    + `const w=window.open('about:blank','_blank');const t=localStorage.getItem('access_token');const H=t?{Authorization:'Bearer '+t}:{};`
    + `const bm=[];let rc={},un=[],out401=false;`
    + `try{if(t){for(let o=0;o<5000;){const r=await fetch(A+'/api/me/bookmarks?limit=50&offset='+o,{headers:H});if(r.status===401){out401=true;break}if(!r.ok)break;`
    + `const j=await r.json(),d=j.data||[];bm.push(...d);o+=d.length;if(!d.length||(j.meta&&j.meta.total!=null?bm.length>=j.meta.total:d.length<50))break}`
    + `const r=await fetch(A+'/api/me/read-chapters',{headers:H});if(r.ok){const j=await r.json();rc=j.data||{};un=j.unfinished||[]}}}catch(e){}`
    + `try{const l=JSON.parse(localStorage.getItem('read_chapters_local')||'{}');for(const k in l)if(!(k in rc))rc[k]=l[k]}catch(e){}`
    + `if(out401&&!Object.keys(rc).length){if(w)w.close();alert('Asura has signed you out in the background. Reload this page, then click Send to Lilin again.');return}`
    + `const s=b=>b.series||b;const out={v:1,from:'asura',bookmarks:bm.map(b=>({title:s(b).title,slug:s(b).slug,last:b.last_read_chapter,status:b.status,at:b.last_read_at||b.updated_at||b.created_at||null})),read:rc,unfinished:un};`
    + `const u=L+'/#mangaimport='+encodeURIComponent(JSON.stringify(out));if(w)w.location.href=u;else location.href=u})()`;
}

export function offlineSaveError(error, data, saved, count = 0) {
  if (error?.name === 'QuotaExceededError') return T('This device is out of room for Lilin. Saved {0}.', saved);
  if ([404, 410, 502, 504].includes(error?.status) && data.series.source) {
    return data.alts?.length
      ? T('Lilin couldn’t load this chapter from {0}. Try another copy under Sources.', data.series.source)
      : T('Lilin couldn’t load this chapter from {0}. Try again later.', data.series.source);
  }
  // What did get saved is said too: "Couldn't save this chapter" sounded like none of them had.
  if (count) return T('Stopped early: saved {0}. Press Offline again to carry on.', saved);
  return T('Couldn’t save this chapter for offline reading. Try again later.');
}

export function createManga({ h, emptyPage, notice, api, jsonPost, toast, actionToast = null, root, pushOverlay, closeTopOverlay, carousel = null, rateRow = null, people = null, headerSearch = false, searchEverything = null, safariLink = () => null }) {
  let active = false;
  // The front page is only rebuilt when something on it changed (ebi 12-15: tabs were slow; it rebuilt ~4,000 elements
  // on every visit and every 8 s while chapters filled in). Data that lands while the tab is hidden marks it stale.
  let stale = true, drawnAt = 0;
  let data = null;          // /api/manga/home
  let loadedAt = 0;
  let loading = null, again = false;
  let error = null;
  // The type filter: '' (all), 'Manga', 'Manhwa' or 'Manhua'. Everything is filtered here; the server mixes the sources.
  let kind = KINDS.includes(localStorage.getItem('lilin:manga:kind')) ? localStorage.getItem('lilin:manga:kind') : '';
  let fills = 0;            // follow-up loads while the server works out types and chapters
  let query = '';
  let results = null;       // /api/manga/search
  const shelfOpen = new Set(); // shelves showing everything (Show all)
  const disc = new Map();       // type ('' = all) → { data, at, error, pending }: /api/manga/discover
  let discGone = false;         // a server from before the front page (until it restarts): the old page
  const TREND_MAX = 24;          // Trending this week on the front page (see osTrending)
  let list = null;              // See all, or a genre: { title, id | genre | latest, sort, items, page, more, busy, error }
  let listIO = null;
  let prefsOpen = false;
  let searching = false;
  let latestPage = 1;
  let moreLatest = [];
  let moreBusy = false;
  let sheet = null;         // the open series sheet: { id, el, data, render }
  // Import from Asura: Lilin opened by the Send to Lilin bookmark (#mangaimport=…). The address becomes #read at once
  // (app.js reads it after this), so the Read tab opens and the data doesn't stay in the history.
  let pendingImport = null;
  if (location.hash.startsWith('#mangaimport=')) {
    const raw = location.hash.slice('#mangaimport='.length);
    try { pendingImport = JSON.parse(decodeURIComponent(raw)); } catch { try { pendingImport = JSON.parse(raw); } catch { /* not ours */ } }
    history.replaceState(history.state, '', `${location.pathname}${location.search}#read`);
  } else if (!location.hash || location.hash === '#') {
    // Refreshed with a chapter open: start on the Read tab so the reader comes back (see reopen).
    try { if (sessionStorage.getItem('lilin:manga:open')) history.replaceState(history.state, '', `${location.pathname}${location.search}#read`); } catch {}
  }
  let reader = null;        // the open reader

  // The first time the page draws, the covers on screen go first; the rest of the page's (thirty and more, a megabyte or
  // two) start once those are in. Together they'd share the line and everything came in at once, late.
  let staged = true;
  const art = (src) => (staged ? { 'data-src': src } : { src });
  function firstCovers() {
    const all = [...root.querySelectorAll('img[data-src]')];
    if (!all.length) return;
    const more = Boolean(disc.get(kind)?.pending); // the page itself is still coming: its covers take their turn when it draws
    staged = more;
    const show = (img) => { if (img.dataset.src) { img.src = img.dataset.src; delete img.dataset.src; } };
    let timer = null;
    const rest = () => { clearTimeout(timer); all.forEach((img) => { if (img.isConnected) show(img); }); };
    if (!('IntersectionObserver' in window)) { rest(); return; }
    timer = setTimeout(rest, more ? 6000 : 3000);
    const io = new IntersectionObserver((es) => {
      io.disconnect();
      const near = es.filter((e) => e.isIntersecting).map((e) => e.target);
      Promise.all(near.map((img) => new Promise((ok) => { img.addEventListener('load', ok, { once: true }); img.addEventListener('error', ok, { once: true }); show(img); }))).then(() => { if (!more) rest(); });
    });
    all.forEach((img) => io.observe(img));
  }
  const cover = (m, cls = 'mg-cover', now = false) => h('span', { class: cls },
    m.title ? h('span', { class: 'mg-cover-empty', 'aria-hidden': 'true' }, m.title) : null,
    m.cover ? h('img', { ...(now ? { src: m.cover } : art(m.cover)), alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => { e.target.remove(); } }) : null,
    m.kind && h('b', { class: `mg-kind mg-kind-${m.kind.toLowerCase()}` }, m.kind));

  // ---------- the Read tab ----------
  // A server from before the type filter (until it restarts) still sends Popular per source: mixed here instead.
  const mixed = (d) => (d.popular?.[0]?.items ? { ...d, popular: roundRobin(d.popular.map((p) => p.items)), down: d.popular.filter((p) => p.error).map((p) => p.source) } : d);
  const ofKind = (items) => (kind ? items.filter((m) => m.kind === kind) : items);
  const unsure = (items) => items.filter((m) => !m.kind).length;

  // The comics streak (streakLine): streak, this week, this year (comic time only; books have their own on the Books tab).
  let stats = null, statsAt = 0;
  function loadStats(force = false) {
    if (!force && stats && Date.now() - statsAt < 60000) return;
    statsAt = Date.now();
    api(`/api/reading/stats?kind=comic&today=${localDay()}`).then((x) => { if (same(stats, x)) return; stats = x; if (active && !query && !covered()) render(); else stale = true; }).catch(() => {});
  }
  // The year in comics: time, chapters, the series read most, the longest streak and the biggest day.
  let yearEl = null;
  function openComicsYear() {
    if (yearEl) return;
    let y = stats;
    const el = h('div', { class: 'bk-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': T('Your year in comics') });
    yearEl = el;
    el.addEventListener('click', (e) => { if (e.target === el) closeTopOverlay(); }); // big screens: a pop-out, the dimmed page around closes it
    document.body.append(el);
    document.documentElement.classList.add('mg-lock');
    pushOverlay(() => { el.remove(); if (yearEl === el) yearEl = null; if (!sheet && !reader && !imp) document.documentElement.classList.remove('mg-lock'); });
    const draw = () => {
      if (yearEl !== el) return;
      if (!y) { el.replaceChildren(h('div', { class: 'bk-sheet-inner' }, h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' })))); return; }
      el.replaceChildren(h('div', { class: 'bk-sheet-inner' },
        yearTop(h, y, {
          kicker: T('Your year in comics'),
          close: h('button', { type: 'button', class: 'bk-sheet-close', 'aria-label': T('Close'), onclick: () => closeTopOverlay() }, svg('back')),
          bigs: [[String(y.chapters), y.chapters === 1 ? T('comic chapter') : T('comic chapters')]],
        }),
        h('div', { class: 'bk-pad' },
          biggestDay(h, y),
          y.series.length ? h('h3', { class: 'bk-s-label' }, T('Comics you read most')) : null,
          y.series.length ? h('ol', { class: 'bk-year-series' }, y.series.map((x) => h('li', {}, h('img', { src: x.cover, alt: '', loading: 'lazy' }), h('b', {}, x.title), h('span', {}, x.chapters === 1 ? T('1 chapter') : T('{0} chapters', x.chapters))))) : null,
          !y.series.length && y.secs < 60 ? h('p', { class: 'bk-note' }, T('Nothing yet this year. Open a comic and it starts counting.')) : null)));
    };
    draw();
    api(`/api/reading/stats?kind=comic&today=${localDay()}`).then((x) => { y = x; stats = x; }).catch(() => {}).finally(draw);
  }

  // Same answer as last time: nothing to redraw (JSON of a few dozen KB compares in about a millisecond).
  let homeRaw = null, quiet = 0;
  function same(a, b) { try { return a != null && JSON.stringify(a) === JSON.stringify(b); } catch { return false; } }
  // Under an open series or chapter nobody sees the front page: news for it waits until they're back (uncovered()).
  const covered = () => Boolean(sheet || reader);
  function uncovered() { if (stale && active && !query && !covered()) requestAnimationFrame(() => { if (stale && active && !query && !covered()) render(); }); }
  async function load(force = false) {
    loadStats(force);
    // A forced load while one is on its way (the shelf changed meanwhile): run once more after it.
    if (loading) { if (force) again = true; return loading; }
    if (!force && data && Date.now() - loadedAt < 120000) return null;
    if (!force) { fills = 0; quiet = 0; }
    let changed = true;
    loading = (async () => {
      try {
        loadDiscover();
        const raw = await api('/api/manga/home');
        changed = !same(homeRaw, raw) || Boolean(error) || latestPage !== 1 || moreLatest.length > 0;
        if (changed) { homeRaw = raw; data = mixed(raw); }
        error = null; loadedAt = Date.now(); latestPage = 1; moreLatest = [];
      } catch (e) { changed = error !== e.message; error = e.message; }
      finally { loading = null; }
      if (again) { again = false; return load(true); }
      quiet = changed ? 0 : quiet + 1;
      if (changed) { if (active && !query && !covered()) render(); else stale = true; }
      // Chapters and types fill in on the server over the first minute or so: look again a few times meanwhile.
      const pending = data && (data.latest.some((m) => m.recent.length < 2) || unsure(data.latest) + unsure(data.popular) > 0);
      // A source that missed the server's deadline (data.slow) is still loading there: ask again soon for its rows.
      const late = Boolean(data?.slow?.length);
      if (active && (pending || late) && fills < 12 && (quiet < 3 || late)) { fills++; setTimeout(() => { if (active && !query && !reader) load(true); }, late ? 2000 : 8000); }
    })();
    return loading;
  }

  function setKind(k) {
    kind = k;
    if (k) localStorage.setItem('lilin:manga:kind', k); else localStorage.removeItem('lilin:manga:kind');
    // A genre follows the type; any other list belongs to the page it came from.
    if (list?.genre) { Object.assign(list, { items: [], page: 0, more: true, error: null }); loadList(); }
    else if (list) closeTopOverlay();
    loadDiscover(k);
    render();
  }

  // The front page for a type: Asura's and AniList's charts, a genre list, rows. Kept 10 minutes in the tab.
  function loadDiscover(k = kind, force = false) {
    if (discGone) return null;
    const e = disc.get(k) || { data: null, at: 0, error: null, pending: null };
    if (e.pending) return e.pending;
    if (!force && e.data && Date.now() - e.at < 600000) return null;
    disc.set(k, e);
    e.pending = api(`/api/manga/discover?kind=${encodeURIComponent(k)}`)
      .then((d) => { e.changed = !same(e.data, d) || Boolean(e.error); if (e.changed) e.data = d; e.at = Date.now(); e.error = null; })
      .catch((err) => { if (err.status === 404 || /^not found\.?$/i.test(err.message)) discGone = true; e.changed = e.error !== err.message; e.error = err.message; })
      .finally(() => { e.pending = null; if (!e.changed) return; if (active && !query && !list && kind === k && !covered()) render(); else stale = true; });
    return e.pending;
  }

  function render() {
    if (!root) return;
    if (!active) { stale = true; return; } // drawn when the tab shows again
    stale = false; drawnAt = Date.now();
    railSeen?.disconnect(); // the old rows go; the new ones sign up as they're made
    const kids = [head()];
    if (query) kids.push(searchBody());
    else if (list) kids.push(...listBody());
    else if (error && !data) kids.push(notice(T('Couldn’t load Comics'), error, () => { error = null; render(); load(true); }));
    else if (!data) kids.push(skeleton());
    else if (!data.sources.length) kids.push(h('div', { class: 'mg-empty' }, h('h3', {}, T('No sources yet')), h('p', {}, people?.me?.()?.isOwner ? T('The server owner adds manga sources in Suwayomi (see docs/manga.md).') : T('Comics aren’t set up on this Lilin yet. The owner can turn them on.'))));
    else kids.push(...homeBody());
    root.replaceChildren(h('div', { class: 'mg' }, kids));
    if (staged) firstCovers();
  }

  // Someone who hasn't read or followed a comic here yet (unknown while the shelf is loading or can't be read: no).
  const shelfSize = () => (data?.shelf && !data.shelf.unreachable ? (data.shelf.reading?.length || 0) + (data.shelf.following?.length || 0) : null);

  function head() {
    const input = h('input', {
      type: 'search', class: 'mg-search-input', placeholder: T('Search manga, manhwa, manhua'), value: query, enterkeyhint: 'search', autocomplete: 'off',
      'aria-label': T('Search manga, manhwa, manhua'),
    });
    let timer = null;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const v = input.value.trim();
      if (!v) { query = ''; results = null; render(); root.querySelector('.mg-search-input')?.focus(); return; }
      timer = setTimeout(() => runSearch(v), 550);
    });
    const form = h('form', { class: 'mg-search', role: 'search', onsubmit: (e) => { e.preventDefault(); clearTimeout(timer); if (input.value.trim()) runSearch(input.value.trim()); input.blur(); } },
      svg('search'), input);
    // All · Manga · Manhwa · Manhua: the site's own switch, styled per experience like the rest of Lilin (ebi 12-15)
    const chips = h('div', { class: 'segmented mg-types', role: 'group', 'aria-label': T('Type') },
      ['', ...KINDS].map((k) => h('button', {
        type: 'button', class: 'mg-type', 'aria-pressed': String(kind === k),
        onclick: () => { if (kind !== k) setKind(k); },
      }, k ? h('i', { class: `mg-type-dot mg-type-${k.toLowerCase()}`, 'aria-hidden': 'true' }) : null, k || T('All'))));
    const cog = h('button', {
      type: 'button', class: 'icon-btn mg-cog', 'aria-label': T('Reading settings'), 'aria-expanded': String(prefsOpen),
      onclick: () => { prefsOpen = !prefsOpen; render(); },
    }, svg('cog'));
    // headerSearch: the box at the top of the app searches comics while this tab shows, so the page has no box of its own (ebi 12-14)
    const kids = [h('div', { class: 'mg-head-row' }, h('h2', { class: 'view-heading mg-title' }, T('Comics')), headerSearch ? null : form, cog), chips];
    if (prefsOpen) {
      const style = readingStyle(), labels = STYLE_LABELS();
      kids.push(h('div', { class: 'mg-prefs' },
        h('div', { class: 'mg-style', role: 'group', 'aria-label': T('Reading style') },
          h('span', { class: 'mg-style-label' }, T('Reading style')),
          STYLES.map((v) => h('button', {
            type: 'button', class: 'mg-chip small', 'aria-pressed': String(style === v),
            onclick: () => { setReadingStyle(v); render(); },
          }, labels[v])),
          h('p', { class: 'mg-style-hint' }, STYLE_HINTS()[style])),
        h('button', { type: 'button', class: 'mg-chip small', onclick: () => openImport() }, T('Import from Asura'))));
    }
    return h('header', { class: 'mg-head' }, kids);
  }

  async function runSearch(q, again = 0) {
    if (!again && q === query && (results || searching)) return;
    if (!again) { query = q; results = null; searching = true; render(); }
    const input = root.querySelector('.mg-search-input');
    if (input && document.activeElement !== input) { input.focus(); input.setSelectionRange(q.length, q.length); }
    try {
      const r = await api(`/api/manga/search?q=${encodeURIComponent(q)}`);
      if (query === q) results = r.results ? { query: r.query, items: roundRobin(r.results.map((g) => g.items)), down: r.results.filter((g) => g.error).map((g) => g.source) } : r;
    } catch (e) { if (query === q && !again) results = { query: q, items: [], down: [], error: e.message }; }
    finally { if (query === q) searching = false; }
    // Types of series nobody has opened yet are worked out on the server just after: look again for them.
    if (query === q && results?.items && unsure(results.items) && again < 3) setTimeout(() => { if (query === q && active) runSearch(q, again + 1); }, 5000);
    if (query === q && active) { const focused = document.activeElement?.classList.contains('mg-search-input'); render(); if (focused) { const i = root.querySelector('.mg-search-input'); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length); } }
  }

  function searchBody() {
    const inner = searchResults();
    if (!headerSearch) return inner;
    return h('div', { class: 'mg-found' },
      h('div', { class: 'mg-qbar' },
        h('p', { class: 'mg-q' }, T('Comics matching “{0}”', query)),
        searchEverything ? h('button', { type: 'button', class: 'mg-chip small', onclick: () => searchEverything(query) }, T('Search all of Lilin')) : null),
      inner);
  }

  function searchResults() {
    if (searching && !results) return h('div', { class: 'mg-searching' }, h('span', { class: 'mg-spin' }), T('Looking through every source…'));
    if (results?.error) return notice(T('Couldn’t load this'), results.error, () => { results = null; runSearch(query); });
    const all = results?.items || [];
    const items = ofKind(all);
    const down = results?.down?.length ? h('p', { class: 'mg-note' }, T('Not answering right now: {0}', results.down.join(', '))) : null;
    // No results (weak matches are dropped on the server): a hint, and the loose matches one tap away in case the
    // series goes by a name the check can't see (ebi 12-17).
    const loose = results?.loose || [];
    if (!all.length && results?.showLoose && loose.length) {
      return h('section', { class: 'mg-results' },
        h('h3', { class: 'mg-h3' }, T('Loose matches'), h('span', { class: 'mg-count' }, String(loose.length))),
        h('p', { class: 'mg-note' }, T('None of these is called “{0}”, but the sources matched them.', query)),
        h('div', { class: 'mg-grid' }, loose.map((m) => posterCard(m, null, resultSub(m)))));
    }
    if (!all.length) return h('div', { class: 'mg-empty mg-noresults', role: 'status' }, h('h3', {}, T('No results')),
      h('p', {}, T('Nothing on any source is called “{0}”.', query)),
      h('p', { class: 'mg-hint' }, T('Check the spelling, or try the English or the original title.')),
      loose.length ? h('button', { type: 'button', class: 'chip', onclick: () => { results.showLoose = true; render(); } }, loose.length === 1 ? T('Show 1 loose match') : T('Show {0} loose matches', loose.length)) : null,
      down);
    if (!items.length) return h('div', { class: 'mg-empty' }, h('h3', {}, T('Nothing found')), h('p', {}, T('No {0} called “{1}”.', kind, query)), h('button', { type: 'button', class: 'chip', onclick: () => setKind('') }, T('Show all types')));
    return h('section', { class: 'mg-results' },
      h('h3', { class: 'mg-h3' }, T('Results'), h('span', { class: 'mg-count' }, String(items.length))),
      down,
      h('div', { class: 'mg-grid' }, items.map((m) => posterCard(m, null, resultSub(m)))));
  }

  function skeleton() {
    return h('div', { class: 'mg-skel' }, h('div', { class: 'mg-skel-hero' }), h('div', { class: 'mg-skel-grid' }, Array.from({ length: 8 }, () => h('div', { class: 'mg-skel-card' }))));
  }

  // ---------- the front page ----------

  // Your shelves as the current type tab sees them: on Manhwa, only manhwa in Continue reading, Following and the rest
  // (ebi 12-15: Following showed manga on the Manhwa tab). data.shelf itself stays whole.
  const shelfView = () => {
    const s = data.shelf || { reading: [], following: [] };
    return kind ? { ...s, reading: ofKind(s.reading || []), following: ofKind(s.following || []) } : s;
  };
  // The comics server isn't answering: Continue reading and Following can't be drawn, and an empty page would look
  // like the places were lost. Say so, with a way to look again.
  function shelfDown() {
    return h('div', { class: 'mg-empty mg-shelf-down', role: 'status' },
      h('p', {}, T('The comics server isn’t answering, so Continue reading and Following can’t show right now. Your places are safe.')),
      h('button', { type: 'button', class: 'chip', onclick: () => { loadedAt = 0; load(true); } }, T('Try again')));
  }
  function homeBody() {
    if (discGone) return oldHomeBody();
    const e = disc.get(kind);
    const dd = e?.data;
    const shelf = shelfView();
    if (dd) return osHome(dd, shelf);
    // The front page is still on its way (or failed): your shelves and the new chapters meanwhile.
    const out = [];
    if (!e?.error) out.push(h('div', { class: 'mg-skel-hero' }));
    if (shelf.reading.length) out.push(shelfGrid('reading', T('Continue reading'), shelf.reading, (m) => continueCard(m)));
    else if (shelf.unreachable) out.push(shelfDown());
    const sl = streakLine(); if (sl) out.push(sl);
    if (shelf.following.length) out.push(rail(T('Following'), shelf.following.map((m) => posterCard(m, m.unread ? T('{0} new', m.unread) : null))));
    const pop = popularOf(shelf);
    if (pop.length) out.push(rail(T('Popular on Lilin'), pop.map((m) => posterCard(m, m.youLiked ? '♥' : null))));
    if (e?.error) out.push(h('p', { class: 'mg-note' }, e.error));
    else out.push(skeleton());
    const l = latestRail(); if (l) out.push(l);
    return out;
  }

  // ---------- the front page (laid out like a comics magazine: cover story, latest, trending, rows, an index) ----------

  // The little vertical stamp before each heading, as on a Japanese magazine's contents page.
  const stamp = (txt) => h('span', { class: 'os-stamp', lang: 'ja', 'aria-hidden': 'true' }, txt);
  function osHead(st, title, { lede = null, actions = [], id = null } = {}) {
    return h('div', { class: 'os-sec-head' },
      h('div', { class: 'os-sec-text' },
        h('div', { class: 'os-stamped' }, stamp(st), h('h2', { class: 'os-h2', id }, title)),
        lede ? h('p', { class: 'os-lede' }, lede) : null),
      actions.length ? h('div', { class: 'os-sec-actions' }, actions) : null);
  }
  const seeAll = (label, onclick) => h('button', { type: 'button', class: 'os-see-all', onclick }, label || T('See all'), svg('next'));
  const badge = (k) => (k ? h('b', { class: `os-badge os-badge-${k.toLowerCase()}` }, k) : null);
  const osCover = (m, cls = '') => h('span', { class: `os-cover ${cls}`.trim() },
    h('span', { class: 'os-cover-empty', 'aria-hidden': 'true' }, m.title),
    m.cover ? h('img', { ...art(m.cover), alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => { e.target.remove(); } }) : null);
  const ago = (ms) => { const m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 1 ? T('just now') : m < 60 ? T('{0} min ago', m) : T('{0} h ago', Math.round(m / 60)); };
  const chNo = (c) => (c.number != null ? `${T('Ch')} ${c.number}` : shortName(c.name));
  const shortWhen = (ms) => {
    if (!ms) return '';
    const m = Math.round((Date.now() - ms) / 60000);
    if (m < 60) return `${Math.max(1, m)}m`;
    if (m < 1440) return `${Math.round(m / 60)}h`;
    if (m < 7 * 1440) return `${Math.round(m / 1440)}d`;
    return new Date(ms).toLocaleDateString(locale, { month: 'short', day: 'numeric', ...(Date.now() - ms > 300 * DAY ? { year: 'numeric' } : {}) });
  };
  const onPhone = () => Boolean(window.matchMedia?.('(max-width: 699px)').matches);
  const STATUS = () => ({ ongoing: T('Ongoing'), completed: T('Finished'), hiatus: T('On hiatus'), cancelled: T('Cancelled') });
  // Everything the page knows about, for the format fans and the finished list.
  function pool(dd) {
    const seen = new Set(), out = [];
    const add = (m) => { const k = titleKey(m.title); if (m.cover && k && !seen.has(k)) { seen.add(k); out.push(m); } };
    [dd.hero, dd.top, ...dd.rows.map((r) => r.items)].forEach((l) => (l || []).forEach(add));
    for (const e of disc.values()) if (e.data) [e.data.top, ...e.data.rows.map((r) => r.items)].forEach((l) => (l || []).forEach(add));
    (data?.latest || []).forEach(add);
    return out;
  }

  // The cover story leaves the top 10 to Trending this week right under it (ebi 12-14: Doom Breaker was the cover
  // and #2 a screen later): banners from the other rows first, the chart's own when there aren't enough.
  // On All the six take turns by type (ebi 12-14: every slide was manhwa because the Asura rows come first).
  function coverStories(dd, topKeys) {
    const seen = new Set(), found = [];
    for (const r of dd.rows) for (const m of r.items) {
      const k = titleKey(m.title);
      if (m.banner && k && !topKeys.has(k) && !seen.has(k)) { seen.add(k); found.push(m); }
    }
    const mix = (list) => {
      if (kind) return list;
      const by = new Map();
      for (const m of list) { const t = m.kind || '?'; if (!by.has(t)) by.set(t, []); by.get(t).push(m); }
      return roundRobin(['Manga', 'Manhwa', 'Manhua', '?'].map((t) => by.get(t) || []));
    };
    const out = mix(found).slice(0, 6);
    return out.length >= 3 ? out : mix(dd.hero || []);
  }
  function osHome(dd, shelf) {
    const out = [];
    // Safety net for a type tab: a series that's known to be another type (Asura carries the odd manhua) stays off.
    if (kind) {
      const fit = (items) => (items || []).filter((m) => !m.kind || m.kind === kind);
      dd = { ...dd, hero: fit(dd.hero), top: fit(dd.top), rows: dd.rows.map((r) => ({ ...r, items: fit(r.items) })), orig: dd.orig || dd }; // topUp fills the original
    }
    const topKeys = new Set(dd.top.slice(0, TREND_MAX).map((m) => titleKey(m.title)));
    const hero = coverStories(dd, topKeys);
    if (hero?.length) out.push(osHero(hero), osDateline(hero[osHeroAt % hero.length] || hero[0]));
    // Order (ebi 12-15): yours first (Continue, the slim streak line, Following and its week), then what people on
    // Lilin read, then the charts every manga site has, then the moods and the rest.
    if (shelf.reading.length) {
      const r = osRail(shelf.reading.map((m) => continueCard(m)), T('Continue reading'));
      out.push(h('section', { class: 'os-sec' }, osHead('続き', T('Continue reading'), { lede: T('Right where you left off'), actions: [r.arrows] }), r.ul));
    } else if (shelf.unreachable) out.push(shelfDown());
    const streak = streakLine();
    if (streak) out.push(streak);
    if (shelf.following.length) {
      const r = osRail(shelf.following.map((m) => osPoster(m, {
        corner: m.unread ? T('{0} new', m.unread) : null, hot: Boolean(m.unread),
        sub: !m.unread && m.rhythm ? h('span', { class: 'os-mine' }, usually(m.rhythm.day)) : m.recent?.[0] ? chNo(m.recent[0]) : null,
      })), T('Following'));
      out.push(h('section', { class: 'os-sec' }, osHead('愛読', T('Following'), { lede: T('New chapters download by themselves'), actions: [r.arrows] }), r.ul));
      const wk = yourWeek(shelf.following);
      if (wk) out.push(wk);
    }
    const pop = popularOnLilin(shelf);
    if (pop) out.push(pop);
    out.push(h('div', { class: 'os-split' }, osTrending(dd) || h('div'), h('aside', { class: 'os-side' }, osLatest(shelf), osFinished(dd))));
    // (the ranked Top 10 row is gone: the same ten now lead the page as Trending this week)
    // A row that also has this week's top 10 (Overgeared from AniList and again from Asura) shows them last.
    const later = (r) => ({ ...r, items: [...r.items.filter((m) => !topKeys.has(titleKey(m.title))), ...r.items.filter((m) => topKeys.has(titleKey(m.title)))] });
    // Trending manga, manhwa and manhua: one row with a switch instead of three sections (ebi 12-14)
    const byType = dd.rows.filter((r) => TYPE_ROW[r.id]);
    // Phones get the five mood rows as one row with a switch (ebi 12-17: the page was too long on a phone)
    const moods = onPhone() ? dd.rows.filter((r) => MOOD_STAMP[r.id.split(':')[3]]) : [];
    dd.rows.forEach((r) => {
      if (byType.length > 1 && TYPE_ROW[r.id]) { if (r === byType[0]) out.push(osTypeRow(byType.map(later))); return; }
      if (moods.length > 1 && moods.includes(r)) { if (r === moods[0]) out.push(osMoodRow(moods.map(later))); return; }
      out.push(osRow(later(r)));
    });
    out.push(osBrowse(dd), osCard(shelf));
    return out;
  }

  // The reading streak as one slim line instead of the big Books-style card (ebi 12-15: "less imposing"). Nothing
  // at all until there's reading to show; the whole line opens Your year in comics.
  function streakLine() {
    if (!stats || (!stats.streak && (stats.secs || 0) < 60)) return null;
    const week = stats.week || [];
    const top = Math.max(600, ...week.map((x) => x.secs));
    const mins = (secs) => Math.round((secs || 0) / 60);
    const bits = [
      stats.today >= 60 ? T('{0} today', duration(mins(stats.today))) : stats.streak ? T('Read a little today to keep it') : null,
      stats.chapters ? (stats.chapters === 1 ? T('1 chapter in {0}', stats.year) : T('{0} chapters in {1}', stats.chapters, stats.year)) : null,
    ].filter(Boolean);
    return h('button', { type: 'button', class: `os-streak${stats.streak ? ' on' : ''}`, onclick: () => openComicsYear(), 'aria-label': T('Your year in comics') },
      h('b', { class: 'os-streak-n' }, stats.streak ? (stats.streak === 1 ? T('1 day in a row') : T('{0} days in a row', stats.streak)) : T('No streak right now')),
      bits.map((x) => h('span', { class: 'os-streak-bit' }, x)),
      h('span', { class: 'os-streak-week', 'aria-hidden': 'true' }, week.map((x) => h('i', { class: x.secs >= 60 ? 'on' : null, style: `height:${Math.max(x.secs ? 25 : 12, Math.round((x.secs / top) * 100))}%` }))),
      h('span', { class: 'os-streak-go' }, h('span', { class: 'os-streak-go-text' }, T('Your year')), svg('next')));
  }

  // Release days (ebi 12-15): the server guesses a followed series' weekday from its last chapters (src/manga.js
  // rhythmOf). "Usually out Thursdays" under its cover, and Your week: this week Monday to Sunday with each series on
  // its day, lit once this week's chapter is out.
  const weekdayName = (d, style = 'long') => new Date(2026, 11, 13 + d).toLocaleDateString(locale, { weekday: style });
  const usually = (d) => T('Usually out {0}s', weekdayName(d));
  function yourWeek(following) {
    const due = following.filter((m) => m.rhythm);
    if (!due.length) return null;
    const now = new Date();
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
    const days = Array.from({ length: 7 }, (_, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i));
    const todayAt = (now.getDay() + 6) % 7;
    const cells = days.map((d, i) => {
      const here = due.filter((m) => m.rhythm.day === d.getDay());
      const state = (m) => ((m.recent?.[0]?.date || 0) >= monday.getTime() ? 'out' : i < todayAt ? 'late' : 'due');
      const shown = here.slice(0, 3), more = here.length - shown.length;
      return h('li', { class: `os-wk-day${i === todayAt ? ' today' : ''}${i < todayAt ? ' past' : ''}` },
        h('span', { class: 'os-wk-head' }, h('b', {}, weekdayName(d.getDay(), 'short')), h('small', {}, String(d.getDate()))),
        h('span', { class: 'os-wk-list' }, shown.map((m) => {
          const st = state(m);
          const tip = `${m.title}: ${st === 'out' ? T('out this week') : st === 'late' ? T('not out yet') : T('expected')}`;
          return h('button', { type: 'button', class: `os-wk-item ${st}`, title: tip, 'aria-label': tip, onclick: () => openSeries(m) }, osCover(m), h('span', { class: 'os-wk-name' }, m.title));
        }), more > 0 ? h('small', { class: 'os-wk-more' }, `+${more}`) : null));
    });
    return h('section', { class: 'os-sec os-week' },
      osHead('今週', T('Your week'), { lede: T('When the series you follow usually come out. Lit = out this week') }),
      h('ol', { class: 'os-wk', 'aria-label': T('Your week') }, cells));
  }

  // The cover story: one big slide at a time, a dock of thumbnails in the corner, turning by itself.
  // Kept across redraws (the page redraws while chapters fill in): a slide stays its full 8 s whatever happens.
  const HERO_MS = 8000;
  // A banner much narrower than the slide is blown-up pixels (Centuria, ebi 12-15): that slide falls back to the
  // blurred cover with the sharp cover on top, as slides without a banner do.
  function lowRes(e) {
    const img = e.target, slide = img.closest('.os-slide');
    const box = slide?.getBoundingClientRect().width || 0;
    if (!slide || !box || img.naturalWidth >= box * 0.75) return;
    const cover = slide.querySelector('.os-slide-cover');
    slide.classList.remove('has-banner');
    img.onload = null;
    img.classList.add('blur');
    if (cover?.src) img.src = cover.src;
  }
  let osHeroAt = 0, osHeroPaused = false, osHeroTimer = null, osHeroDue = 0;
  function osHero(items) {
    items = items.slice(0, 6);
    if (osHeroAt >= items.length) osHeroAt = 0;
    // The sharp cover is always there: wide screens hide it when a banner fills the slide, phones always show it
    // (a banner blown up to a phone-shaped box is just blurry pixels; ebi 12-14).
    // Only the slide on show asks for its pictures at once; the hidden ones when the page has settled (or on their turn).
    // On a phone the banner is a dark blur behind the cover: a small copy of it looks the same.
    const late = [];
    const pic = (i, src, props) => {
      const img = h('img', { alt: '', decoding: 'async', ...(i === osHeroAt ? { src, fetchpriority: 'high' } : {}), ...props });
      if (i !== osHeroAt) (late[i] ||= []).push(() => { img.src = src; });
      return img;
    };
    const fetchSlide = (i) => { const l = late[i]; late[i] = null; l?.forEach((f) => f()); };
    const wideArt = (src) => (onPhone() && src.startsWith('/api/manga/art') ? src.replace('&w=wide', '&w=mid') : src);
    const slides = items.map((m, i) => h('article', { class: `os-slide${m.banner ? ' has-banner' : ''}`, 'aria-hidden': String(i !== osHeroAt), 'aria-label': m.title },
      h('span', { class: 'os-slide-art' },
        m.banner ? pic(i, wideArt(m.banner), { class: 'os-slide-bg', onload: lowRes }) : pic(i, m.cover, { class: 'os-slide-bg blur' }),
        pic(i, m.cover, { class: 'os-slide-cover' })),
      h('div', { class: 'os-slide-body' },
        h('div', { class: 'os-slide-head' },
          h('p', { class: 'os-slide-meta' }, badge(m.kind),
            [STATUS()[m.status], m.chapters ? T('{0} chapters', m.chapters) : null, star(m.score)].filter(Boolean).map((x) => h('span', {}, x))),
          h('h2', { class: 'os-slide-title' }, m.title)),
        m.desc ? h('p', { class: 'os-slide-desc' }, plainDesc(m.desc)) : (m.genres?.length ? h('p', { class: 'os-slide-desc' }, m.genres.map((g) => T(g)).join(' · ')) : null),
        h('div', { class: 'os-slide-actions' },
          h('button', { type: 'button', class: 'os-btn os-btn-accent', tabindex: i === osHeroAt ? null : '-1', onclick: () => openSeries(m, { read: true }) },
            svg('play'), h('span', {}, T('Start reading')), shelfMark(m.id) ? null : h('span', { class: 'os-btn-hint' }, T('Chapter 1'))),
          h('button', { type: 'button', class: 'os-btn', tabindex: i === osHeroAt ? null : '-1', onclick: () => openSeries(m) }, T('Details'), svg('next'))))));
    const thumbs = items.map((m, i) => h('button', {
      type: 'button', class: 'os-thumb', 'aria-label': m.title, 'aria-current': String(i === osHeroAt), onclick: () => go(i),
    }, h('img', { src: m.cover, alt: '', loading: 'lazy', decoding: 'async' }), h('i', { class: 'os-thumb-bar' }, h('i', { class: 'os-thumb-fill' }))));
    const no = h('b', {}, String(osHeroAt + 1));
    const pause = h('button', { type: 'button', class: 'os-dock-btn', 'aria-label': T('Pause'), onclick: () => { osHeroPaused = !osHeroPaused; sync(true); } });
    const root = h('section', { class: 'os-hero', 'aria-roledescription': 'carousel', 'aria-label': T('Cover story') },
      h('div', { class: 'os-slides' }, slides),
      h('div', { class: 'os-dock' },
        h('div', { class: 'os-thumbs' }, thumbs),
        pause,
        h('button', { type: 'button', class: 'os-dock-btn', 'aria-label': T('Previous'), onclick: () => go(osHeroAt - 1) }, svg('prev')),
        h('span', { class: 'os-dock-no' }, no, h('span', {}, ` / ${items.length}`)),
        h('button', { type: 'button', class: 'os-dock-btn', 'aria-label': T('Next'), onclick: () => go(osHeroAt + 1) }, svg('next'))));
    setTimeout(() => { if (root.isConnected) items.forEach((_, i) => fetchSlide(i)); }, 5000);
    function sync(restart = false) {
      fetchSlide(osHeroAt);
      slides.forEach((s, i) => { s.setAttribute('aria-hidden', String(i !== osHeroAt)); s.querySelectorAll('button').forEach((b) => { if (i === osHeroAt) b.removeAttribute('tabindex'); else b.tabIndex = -1; }); });
      thumbs.forEach((t, i) => t.setAttribute('aria-current', String(i === osHeroAt)));
      no.textContent = String(osHeroAt + 1);
      pause.replaceChildren(svg(osHeroPaused ? 'play' : 'pause'));
      pause.setAttribute('aria-label', osHeroPaused ? T('Play') : T('Pause'));
      root.classList.toggle('paused', osHeroPaused);
      const line = root.parentNode?.querySelector('.os-cover-line b + span');
      if (line) line.textContent = items[osHeroAt].title;
      // The bar under the current thumbnail runs for as long as the slide stays.
      const now = Date.now();
      if (restart || osHeroDue < now) osHeroDue = now + HERO_MS;
      const left = osHeroDue - now;
      // Restart the bar: all off, one layout, then the current one on (a layout per thumbnail took ~0.5 s on a phone).
      // Only a bar that already ran needs the layout in between; on a fresh page that was a whole extra layout.
      const bars = thumbs.map((t) => t.querySelector('.os-thumb-fill'));
      const again = bars[osHeroAt].style.animation && bars[osHeroAt].style.animation !== 'none';
      bars.forEach((f) => { f.style.animation = 'none'; });
      if (again) void root.offsetWidth;
      bars[osHeroAt].style.animation = `os-bar ${HERO_MS}ms linear -${HERO_MS - left}ms forwards`;
      clearTimeout(osHeroTimer);
      if (!osHeroPaused) osHeroTimer = setTimeout(() => { if (!root.isConnected) return; if (active && !document.hidden) go(osHeroAt + 1); else sync(true); }, left);
    }
    function go(i) { osHeroAt = (i + items.length) % items.length; sync(true); }
    // Swipe on a phone.
    let x0 = null;
    root.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    root.addEventListener('touchend', (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 50) go(osHeroAt + (dx < 0 ? 1 : -1)); });
    root.addEventListener('mouseenter', () => { clearTimeout(osHeroTimer); root.classList.add('held'); });
    root.addEventListener('mouseleave', () => { root.classList.remove('held'); sync(true); });
    requestAnimationFrame(sync);
    return root;
  }

  function osDateline(m) {
    const now = new Date();
    const date = now.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    const n = data.sources.length;
    return h('div', { class: 'os-dateline-top' },
      h('p', { class: 'os-cover-line' },
        h('span', {}, h('b', {}, T('Cover story')), h('span', {}, m.title)),
        h('span', {}, date)),
      h('p', { class: 'os-facts' },
        [n === 1 ? T('1 source') : T('{0} sources', n), T('Manga, manhwa and manhua'), T('Charts from Asura Scans and AniList'),
          data.shelf?.following?.length ? T('{0} following', data.shelf.following.length) : null].filter(Boolean).map((x) => h('span', {}, x)),
        h('button', { type: 'button', class: 'os-link', onclick: () => { prefsOpen = true; render(); window.scrollTo({ top: 0, behavior: scrollMode() }); } }, T('Reading settings'))));
  }

  // Trending this week up top (ebi 12-14: that's what people come here to read): #1 as the big card, the rest of
  // the top 10 in the grid under it. Latest updates moved into the side list (osLatest).
  function osTrending(dd) {
    const items = dd.top.slice(0, TREND_MAX);
    if (!items.length) return null;
    const base = dd.orig || dd;
    if (items.length < TREND_MAX && dd.topId && !base.topFill) topUp(base);
    const today = new Date().toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' });
    return h('section', { class: 'os-latest', 'aria-labelledby': 'os-trend-title' },
      osHead('話題', T('Trending this week'), { id: 'os-trend-title', lede: ROW_LEDE(dd.topId), actions: [seeAll(null, () => openList({ id: dd.topId, title: T(dd.topTitle) }))] }),
      h('div', { class: 'os-dateline' },
        h('b', {}, today),
        h('span', { class: 'os-live' }, T('This week')),
        h('span', { class: 'os-scope' }, kind || T('Every type'))),
      // on a phone: #1 as the big card, the rest as one sideways row instead of five rows of two (ebi 12-17)
      onPhone() ? [h('ul', { class: 'os-grid', 'aria-label': T('Trending this week') }, osTopLead(items[0])),
        osRail(items.slice(1).map((m, i) => osPoster(m, { corner: `#${i + 2}`, hot: i < 2, sub: mineLine(m) })), T('Trending this week')).ul] :
      fitRows(h('ul', { class: 'os-grid', 'aria-label': T('Trending this week') }, items.map((m, i) => (i === 0
        ? osTopLead(m)
        : h('li', { class: 'os-card' }, osPoster(m, { corner: `#${i + 1}`, hot: i < 3, sub: mineLine(m) })))))));
  }
  // Enough to fill the grid down to the bottom of the side column (ebi 12-15). Older servers send ten: the
  // rest comes from the row's first page.
  async function topUp(dd) {
    dd.topFill = true;
    try {
      const r = await api(`/api/manga/row?id=${encodeURIComponent(dd.topId)}&page=1`);
      const seen = new Set(dd.top.map((c) => c.key));
      const add = (r.items || []).filter((c) => c.key && !seen.has(c.key));
      if (!add.length) return;
      dd.top = [...dd.top, ...add].slice(0, TREND_MAX);
      if (active && !query && !list) render(); else stale = true;
    } catch { /* ten it is */ }
  }
  // The column count follows the window, so a fixed ten left a lone card on its own row (ebi 12-15). Show only
  // whole rows (#1 takes two cells), as many as reach the bottom of Latest updates + Finished series beside it,
  // so neither column leaves a hole. Phones keep their own cap in CSS.
  let fitGrid = null;
  const fitRO = typeof ResizeObserver === 'function' ? new ResizeObserver(() => fitNow()) : null;
  function fitNow() {
    const ul = fitGrid;
    if (!ul?.isConnected) return;
    const cols = getComputedStyle(ul).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
    const lis = [...ul.children];
    const apply = (rows) => lis.forEach((li, i) => { li.hidden = cols > 2 && i >= rows * cols - 1; });
    const maxRows = Math.floor((lis.length + 1) / cols);
    if (cols <= 2 || maxRows < 1) return apply(Infinity);
    const side = ul.closest('.os-split')?.querySelector('.os-side');
    const beside = side && side.getBoundingClientRect().left >= ul.getBoundingClientRect().right - 1;
    const want = beside ? side.getBoundingClientRect().bottom : 0;
    let rows = Math.min(2, maxRows);
    apply(rows);
    let prev = ul.getBoundingClientRect().bottom, bottom = prev;
    while (rows < maxRows && bottom < want) {
      apply(++rows);
      prev = bottom; bottom = ul.getBoundingClientRect().bottom;
    }
    // stop at whichever row count lands closer to the side column's bottom
    if (rows > 2 && bottom - want > want - prev) apply(--rows);
  }
  function fitRows(ul) {
    if (fitRO) fitRO.disconnect();
    fitGrid = ul;
    if (fitRO) {
      fitRO.observe(ul);
      // the side column is built after the grid: watch it once it's in the page
      requestAnimationFrame(() => { const side = ul.closest('.os-split')?.querySelector('.os-side'); if (side) fitRO.observe(side); });
    } else requestAnimationFrame(fitNow);
    return ul;
  }
  function osTopLead(m) {
    const foot = [mineLine(m), m.chapters ? T('{0} chapters', m.chapters) : null].filter(Boolean);
    return h('li', { class: 'os-lead' },
      h('button', { type: 'button', class: 'os-lead-art', 'aria-label': m.title, onclick: () => openSeries(m) }, osCover(m), h('span', { class: 'os-corner tl' }, badge(m.kind))),
      h('div', { class: 'os-lead-body' },
        // short: the heading above already says Trending this week, the badge on the cover the type
        h('p', { class: 'os-kicker' }, h('b', {}, '#1'), star(m.score) ? ` · ${star(m.score)}` : ''),
        h('h3', { class: 'os-lead-title' }, h('button', { type: 'button', onclick: () => openSeries(m) }, m.title)),
        h('p', { class: 'os-lead-facts' }, [STATUS()[m.status], ...(m.genres || []).slice(0, 2).map((g) => T(g))]
          .filter(Boolean).map((x) => h('span', {}, x))),
        m.desc ? h('p', { class: 'os-lead-blurb' }, plainDesc(m.desc)) : null,
        foot.length ? h('p', { class: 'os-lead-foot' }, foot.map((x) => h('span', {}, x))) : null));
  }

  // Latest updates, in the side list: cover, title, newest chapter, when. Everything | Following as before.
  let osScope = 'all';
  function osLatest(shelf) {
    const following = new Set(shelf.following.map((m) => m.id));
    let items = ofKind([...data.latest, ...moreLatest]);
    if (osScope === 'following') items = items.filter((m) => following.has(m.id));
    // newest chapter first: the sources' own order put 1d above 7m (ebi 12-15); undated ones last, in source order
    items = items.map((m, i) => ({ m, i, t: m.recent?.[0]?.date || 0 })).sort((a, b) => b.t - a.t || a.i - b.i).map((x) => x.m).slice(0, 8);
    const scope = h('span', { class: 'os-switch', role: 'group', 'aria-label': T('Latest updates') },
      [['all', T('Everything')], ['following', T('Following')]].map(([v, label]) => h('button', {
        type: 'button', class: 'os-switch-tab', 'aria-pressed': String(osScope === v), onclick: (e) => { if (osScope === v) return; osScope = v; swapSection(e.currentTarget, () => osLatest(shelf)); },
      }, label)));
    const body = items.length
      ? h('ol', { class: 'os-trend', 'aria-label': T('Latest updates') }, items.map((m) => {
        const c = m.recent?.[0];
        // cover and title open the series, the chapter opens the reader at it (ebi 12-14)
        return h('li', {}, h('div', { class: 'os-trend-row os-news-row' },
          h('button', { type: 'button', class: 'os-news-art', 'aria-label': m.title, onclick: () => openSeries(m) }, osCover(m, 'os-news-thumb')),
          h('span', { class: 'os-news-text' },
            h('button', { type: 'button', class: 'os-trend-title', onclick: () => openSeries(m) }, m.title),
            c ? h('button', { type: 'button', class: 'os-news-ch', title: c.name, onclick: () => openReader(c.id, { id: m.id, title: m.title, kind: m.kind }) }, chNo(c), svg('next'))
              : h('span', { class: 'os-news-ch os-news-wait' }, T('Checking chapters…'))),
          h('span', { class: 'os-move' }, fresh(c) ? h('i', { class: 'os-dot', 'aria-label': T('New') }) : null, c?.date ? shortWhen(c.date) : '')));
      }))
      : h('p', { class: 'os-none' }, osScope === 'following' ? (following.size ? T('Nothing new from the series you follow right now.') : T('You don’t follow any series yet. Open one and press Follow, and its new chapters show up here.')) : loading ? T('Loading…') : T('Nothing new right now.'));
    return h('section', { class: 'os-side-block' },
      osHead('新着', T('Latest updates'), { lede: T('Newest first · checked {0}', ago(loadedAt || Date.now())), actions: [seeAll(null, () => openList({ latest: true, title: T('Latest updates') }))] }),
      h('div', { class: 'os-dateline os-side-dateline' }, scope),
      data.down?.length ? h('p', { class: 'mg-note' }, T('Not answering right now: {0}', data.down.join(', '))) : null,
      body);
  }
  const fresh = (c) => c?.date && Date.now() - c.date < DAY;
  function osFinished(dd) {
    const short = new Set(dd.rows.filter((r) => r.id.startsWith('al:sitting:')).flatMap((r) => r.items.map((m) => titleKey(m.title))));
    const items = pool(dd).filter((m) => m.status === 'completed' && (!kind || m.kind === kind) && !short.has(titleKey(m.title))).slice(0, 6);
    if (!items.length) return null;
    return h('section', { class: 'os-side-block' },
      osHead('完結', T('Finished series'), { lede: T('Start to finish, nothing to wait for') }),
      h('ul', { class: 'os-texture' }, items.map((m) => h('li', {},
        h('button', { type: 'button', class: 'os-texture-row', onclick: () => openSeries(m) },
          h('img', { class: 'os-texture-bg', src: m.banner || m.cover, alt: '', loading: 'lazy', decoding: 'async' }),
          osCover(m, 'os-texture-thumb'),
          h('span', { class: 'os-texture-text' },
            h('span', { class: 'os-texture-title' }, m.title),
            h('span', { class: 'os-texture-meta' }, typeTag(m.kind),
              [m.chapters ? T('{0} chapters', m.chapters) : null, star(m.score)].filter(Boolean).map((x) => h('span', {}, x)))))))));
  }

  // Every new rail's arrows in one frame: all measured first, then all set (measure, set, measure, set made the
  // browser lay the whole page out once per rail).
  let railQueue = null, railSeen = null;
  function railCheck(measure, apply) {
    if (railQueue) { railQueue.push([measure, apply]); return; }
    railQueue = [[measure, apply]];
    requestAnimationFrame(() => { const q = railQueue; railQueue = null; q.map(([m, a]) => [m(), a]).forEach(([v, a]) => a(v)); });
  }
  // A sideways row with its own arrows (a mouse wheel can't scroll sideways).
  // Returns the row and its arrows (they sit in the section's heading).
  // A switch inside one section (Trending's types, the moods, Everything | Following) redraws just that section. A whole
  // render() rebuilt every row above it too, whose off-screen sizes are only estimates (content-visibility), so the
  // page jumped on every pick (ebi 12-20).
  function swapSection(from, build) {
    const old = from.closest('section');
    if (!old?.isConnected) { render(); return; }
    const next = build();
    const hadFocus = old.contains(document.activeElement);
    old.replaceWith(next);
    if (hadFocus) next.querySelector('.os-switch-tab[aria-pressed="true"]')?.focus({ preventScroll: true });
  }
  function osRail(cards, label) {
    const ul = h('ul', { class: 'os-rail', tabindex: '0', 'aria-label': label }, cards.map((c) => h('li', {}, c)));
    const prev = h('button', { type: 'button', class: 'os-arrow', 'aria-label': T('Previous'), disabled: true, onclick: () => ul.scrollBy({ left: -ul.clientWidth * 0.9, behavior: scrollMode() }) }, svg('prev'));
    const next = h('button', { type: 'button', class: 'os-arrow', 'aria-label': T('Next'), onclick: () => ul.scrollBy({ left: ul.clientWidth * 0.9, behavior: scrollMode() }) }, svg('next'));
    // soft edges like the films and shows rows: a side with more to scroll fades out instead of cutting a cover in half
    const measure = () => [ul.scrollLeft < 4, ul.scrollLeft + ul.clientWidth >= ul.scrollWidth - 4];
    const apply = ([atStart, atEnd]) => {
      prev.disabled = atStart; next.disabled = atEnd;
      ul.classList.toggle('fade-start', !atStart); ul.classList.toggle('fade-end', !atEnd);
    };
    ul.addEventListener('scroll', () => apply(measure()), { passive: true });
    if (!('IntersectionObserver' in window)) railCheck(measure, apply); // else the observer below measures it as it shows
    // Off-screen sections skip layout (content-visibility in manga.css), so a rail measured there reads as
    // "all fits": measure it again when it comes into view.
    ul.lilinCheck = [measure, apply];
    railSeen ||= 'IntersectionObserver' in window
      ? new IntersectionObserver((es) => { const q = es.filter((e) => e.isIntersecting && e.target.lilinCheck).map((e) => e.target.lilinCheck); q.map(([m, a]) => [m(), a]).forEach(([v, a]) => a(v)); }) // all read, then all set
      : null;
    railSeen?.observe(ul);
    return { ul, arrows: h('span', { class: 'os-arrows' }, prev, next) };
  }
  // Popular on Lilin: series people liked or read lately (manga.js popularRows), as on the films and shows pages.
  // Under each cover, who's behind it: faces on the cover's edge and one sentence (see why() below).
  // On a type tab only that type (ebi 12-15: Manhua showed manga too); the server sends enough for 24 of each.
  const popularOf = (shelf) => ofKind(shelf.popular || []).slice(0, 24);
  function popularOnLilin(shelf) {
    const list = popularOf(shelf);
    if (!list.length) return null;
    // Who's behind each card (ebi 12-17): covers stay clean (faces hanging off the cover "looks really ugly on phone");
    // under the title up to three faces, then two short lines: who in bold (pink when they liked it) over what they did,
    // "ebi + 2 / liked it", "Leon / is reading", "You / liked it". Just you: your own face.
    const and = (names, rest) => (rest > 0 ? T('{0} + {1}', names[0], rest) : names.length > 1 ? T('{0} & {1}', names[0], names[1]) : names[0]);
    const say = (m) => {
      const liked = m.likedBy || [], readers = (m.people || []).filter((n) => !liked.includes(n));
      if (liked.length) {
        const who = m.youLiked ? [T('You'), ...liked] : liked;
        return { who: and(who, who.length > 2 ? who.length - 1 : 0), what: T('liked it'), heart: true };
      }
      if (readers.length) return { who: and(readers, readers.length > 2 ? readers.length - 1 : 0), what: readers.length > 1 ? T('are reading') : T('is reading') };
      return m.youLiked ? { who: T('You'), what: T('liked it'), heart: true } : { who: T('You'), what: T('are reading'), me: true };
    };
    const crowd = (m) => {
      if (!people) return null;
      const shown = (m.faces || []).slice(0, 3);
      const me = people.me?.();
      if (!shown.length && me) shown.push(me); // only you: your own face
      if (!shown.length) return null;
      return h('span', { class: 'pop-crowd', 'aria-hidden': 'true' }, shown.map((p, i) => h('span', { class: 'pop-face', style: `z-index:${4 - i}` }, people.face(p, { size: 24 }))));
    };
    const why = (m) => {
      const s = say(m);
      const liked = m.likedBy || [], readers = (m.people || []).filter((n) => !liked.includes(n));
      const all = [liked.length ? `${T('Liked by')} ${liked.join(', ')}` : null, readers.length ? `${T('Reading')}: ${readers.join(', ')}` : null].filter(Boolean).join(' · ');
      return h('span', { class: `pop-who${s.heart ? ' liked' : ''}`, title: all || null }, crowd(m),
        h('span', { class: 'pop-says' }, h('b', {}, s.who), h('span', {}, s.what)));
    };
    const r = osRail(list.map((m) => osPoster(m, { plain: true, sub: why(m) })), T('Popular on Lilin'));
    r.ul.classList.add('os-pop');
    return h('section', { class: 'os-sec' }, osHead('好評', T('Popular on Lilin'), { lede: T('What people here like and read'), actions: [r.arrows] }), r.ul);
  }
  // The type used to sit on every cover as a black MANHWA tag (ebi 12-15: nine in a row said nothing). Now it's a
  // coloured dot and the word in the grey line under the title, on All only (a type tab is all one type).
  const typeTag = (k) => (k && !kind ? h('span', { class: `os-type os-type-${k.toLowerCase()}` }, T(k)) : null);
  function osPoster(m, { corner = null, hot = false, sub = null, plain = false, art = null } = {}) {
    const mark = shelfMark(m.id);
    // The genre goes last and only shows when all of it fits on the line (.os-facts-line), never as a lone "…".
    const line = [star(m.score), m.genres?.[0] ? T(m.genres[0]) : null].filter(Boolean);
    return h('button', { type: 'button', class: 'os-poster', title: m.title, onclick: () => openSeries(m) },
      h('span', { class: 'os-art' }, osCover(m),
        !plain && (corner || mark || m.chapters) ? h('span', { class: `os-corner br${hot ? ' hot' : ''}${corner ? ' rank' : ''}` }, h('b', { class: 'os-badge plain' }, corner || mark || `${T('Ch')} ${m.chapters}`)) : null, art),
      h('span', { class: 'os-title' }, m.title),
      h('span', { class: `os-sub${!sub && line.length ? ' os-facts-line' : ''}` }, sub || (line.length || typeTag(m.kind) ? [typeTag(m.kind), ...line.map((x) => h('span', {}, x))] : m.source || '')));
  }
  const MOOD_STAMP = { comfy: '癒し', pain: '悲劇', vengeance: '復讐', survive: '生存', redo: '再起' };
  const ROW_STAMP = (id) => (MOOD_STAMP[id.split(':')[3]] || (/sitting/.test(id) ? '一気' : null) || (/rat/.test(id) ? '評価' : /trending/.test(id) ? '注目' : /finished/.test(id) ? '完結' : /genre|:[a-z]+$/.test(id) && !/:(JP|KR|CN|any)$/.test(id) ? '特集' : '人気'));
  const ROW_LEDE = (id) => (id.startsWith('al:sitting:') ? T('Finished, under 50 chapters, and loved') : id.startsWith('asura:') ? T('From Asura Scans') : id.startsWith('al:') ? T('From AniList readers') : null);
  function osRow(r, st = null, ranked = false) {
    const title = T(r.title);
    const cards = r.items.map((m, i) => (ranked
      ? h('span', { class: 'os-ranked' }, h('b', { class: 'os-rank-big', 'aria-hidden': 'true' }, String(i + 1)), osPoster(m, { sub: mineLine(m) }))
      : osPoster(m, { sub: mineLine(m) })));
    const row = osRail(cards, title);
    return h('section', { class: 'os-sec' },
      osHead(st || ROW_STAMP(r.id), ranked ? `${T('Top 10')} · ${title}` : title, { lede: r.lede ? T(r.lede) : ROW_LEDE(r.id), actions: [row.arrows, seeAll(null, () => openList({ id: r.id, title }))] }),
      row.ul);
  }

  const TYPE_ROW = { 'al:trending:JP': 'Manga', 'al:trending:KR': 'Manhwa', 'al:trending:CN': 'Manhua' };
  let osTypeAt = 'al:trending:KR';
  function osTypeRow(rows) {
    const at = rows.find((r) => r.id === osTypeAt) || rows[0];
    const title = T(at.title);
    const row = osRail(at.items.map((m) => osPoster(m, { sub: mineLine(m) })), title);
    const sw = h('span', { class: 'os-switch os-type-switch', role: 'group', 'aria-label': T('Trending') }, rows.map((r) => h('button', {
      type: 'button', class: 'os-switch-tab', 'aria-pressed': String(r === at), onclick: (e) => { if (r === at) return; osTypeAt = r.id; swapSection(e.currentTarget, () => osTypeRow(rows)); },
    }, T(TYPE_ROW[r.id]))));
    return h('section', { class: 'os-sec os-sec-types' },
      osHead(ROW_STAMP(at.id), T('Trending'), { lede: ROW_LEDE(at.id), actions: [row.arrows, seeAll(null, () => openList({ id: at.id, title }))] }),
      sw, row.ul);
  }

  // Browse by type and genre: a fan of covers per type, a few big genres with their top three, then the index.
  // The mood rows as one, phones only: the picked mood's lede and covers, the others a tap away.
  let osMoodAt = null;
  function osMoodRow(rows) {
    const at = rows.find((r) => r.id === osMoodAt) || rows[0];
    const title = T(at.title);
    const row = osRail(at.items.map((m) => osPoster(m, { sub: mineLine(m) })), title);
    const sw = h('span', { class: 'os-switch os-mood-switch', role: 'group', 'aria-label': T('Moods') }, rows.map((r) => h('button', {
      type: 'button', class: 'os-switch-tab', 'aria-pressed': String(r === at), onclick: (e) => { if (r === at) return; osMoodAt = r.id; swapSection(e.currentTarget, () => osMoodRow(rows)); },
    }, T(r.title))));
    // the page redraws on a pick: keep the picked mood in view in its row
    requestAnimationFrame(() => {
      const b = sw.querySelector('[aria-pressed="true"]');
      if (b && sw.scrollWidth > sw.clientWidth) sw.scrollLeft = b.offsetLeft - sw.offsetLeft - (sw.clientWidth - b.offsetWidth) / 2;
    });
    return h('section', { class: 'os-sec os-sec-moods' },
      osHead(MOOD_STAMP[at.id.split(':')[3]] || '気分', T('Moods'), { lede: at.lede ? T(at.lede) : ROW_LEDE(at.id), actions: [row.arrows, seeAll(null, () => openList({ id: at.id, title }))] }),
      sw, row.ul);
  }

  const FORMAT = () => [
    { k: 'Manga', word: 'マンガ', lede: T('Comics from Japan') },
    { k: 'Manhwa', word: '만화', lede: T('Comics and webtoons from Korea') },
    { k: 'Manhua', word: '漫画', lede: T('Comics from China') },
    { k: '', word: 'Comics · 漫画', name: T('Everything'), lede: T('All three, mixed') },
  ];
  const genreArt = new Map(); // `${kind}|${genre}` → items | 'busy' | 'error'
  // Each big genre block's three covers skip what the blocks above it already show (Solo Leveling tops Fantasy,
  // Dungeons and System alike). null while its list is loading.
  let bigOrder = [];
  function genrePicks(key) {
    const used = new Set();
    for (const k of bigOrder) {
      const v = genreArt.get(k);
      const picks = Array.isArray(v) ? v.filter((m) => !used.has(titleKey(m.title))).slice(0, 3) : [];
      if (k === key) return Array.isArray(v) ? (picks.length ? picks : v.slice(0, 3)) : null;
      picks.forEach((m) => used.add(titleKey(m.title)));
    }
    const v = genreArt.get(key);
    return Array.isArray(v) ? v.slice(0, 3) : null;
  }
  function osBrowse(dd) {
    const all = pool(dd);
    const formats = h('div', { class: 'os-formats' }, FORMAT().map((f) => {
      const covers = (f.k ? all.filter((m) => m.kind === f.k) : all).slice(0, 3);
      return h('button', { type: 'button', class: 'os-format', 'aria-pressed': String(kind === f.k), onclick: () => { if (kind !== f.k) setKind(f.k); window.scrollTo({ top: 0, behavior: scrollMode() }); } },
        h('span', { class: 'os-format-mark', lang: f.k === 'Manhwa' ? 'ko' : f.k === 'Manhua' ? 'zh' : 'ja', 'aria-hidden': 'true' }, f.word),
        h('span', { class: 'os-fan', 'aria-hidden': 'true' }, covers.map((m) => osCover(m))),
        h('span', { class: 'os-format-foot' },
          h('span', {}, h('b', {}, f.name || f.k), h('small', {}, f.lede)),
          kind === f.k ? h('span', { class: 'os-format-on' }, T('Showing')) : svg('next')));
    }));
    // the big blocks skip genres that already have a row higher up (Romance, Action… twice, ebi 12-14);
    // src/manga-discover.js bigGenres() picks the same six and loads them ahead
    const rowNames = new Set(dd.rows.map((r) => r.title));
    const bigs = dd.genres.filter((g) => !rowNames.has(g.name)).slice(0, 6);
    bigOrder = bigs.map((g) => `${kind}|${g.id}`);
    const big = bigs.map((g) => osGenre(g));
    const index = h('ol', { class: 'os-index' }, dd.genres.map((g) => h('li', {},
      h('button', { type: 'button', class: 'os-index-row', onclick: () => openList({ genre: g.id, title: T(g.name) }) },
        h('span', {}, T(g.name)), h('i', { 'aria-hidden': 'true' }), svg('next')))));
    return h('section', { class: 'os-sec os-browse' },
      osHead('探索', T('Browse by type and genre')),
      h('h3', { class: 'os-part' }, T('Types')), formats,
      dd.genres.length ? [h('h3', { class: 'os-part' }, T('Genres'), kind ? h('small', {}, kind) : null), h('div', { class: 'os-genres' }, big),
        h('h3', { class: 'os-part' }, T('Contents'), h('span', { lang: 'ja', class: 'os-part-ja' }, '目次')), index] : null);
  }
  function osGenre(g) {
    const key = `${kind}|${g.id}`, k = kind;
    const art = h('span', { class: 'os-genre-art' });
    const fill = () => {
      const v = genrePicks(key);
      const items = v || [];
      if (v && !items.length) { art.replaceChildren(); return; } // nothing came back: the name and See all are enough
      art.replaceChildren(...(items.length ? items : [null, null, null]).map((m) => (m
        ? h('button', { type: 'button', class: 'os-genre-pick', title: m.title, onclick: (e) => { e.stopPropagation(); openSeries(m); } }, osCover(m), h('span', { class: 'os-sub' }, m.title))
        : h('span', { class: 'os-genre-pick' }, h('span', { class: 'os-cover skel' })))));
    };
    fill();
    const block = h('article', { class: 'os-genre', 'data-genre': key },
      h('button', { type: 'button', class: 'os-genre-text', onclick: () => openList({ genre: g.id, title: T(g.name) }) },
        h('b', {}, T(g.name)), h('small', {}, k ? T('Most read {0}', k.toLowerCase()) : T('Most read right now')), h('span', { class: 'os-see-all' }, T('See all'), svg('next'))),
      art);
    block.genreFill = fill;
    // Its top three load as it comes near (the server has them ready: bigGenres()). The page redraws while
    // chapters fill in, so the answer goes to whichever block for this genre is on screen by then, not the one that
    // asked (ebi 12-14: they sat as grey boxes for good).
    if (!genreArt.has(key)) {
      const io = new IntersectionObserver((es) => {
        if (!es.some((x) => x.isIntersecting) || genreArt.has(key)) return;
        io.disconnect();
        genreArt.set(key, 'busy');
        const refill = () => document.querySelectorAll('.os-genre').forEach((el) => el.genreFill?.()); // later blocks' picks depend on this one
        api(`/api/manga/row?genre=${encodeURIComponent(g.id)}&kind=${encodeURIComponent(k)}&sort=popular&page=1`)
          .then((r) => { genreArt.set(key, r.items || []); refill(); },
            () => { genreArt.set(key, []); refill(); setTimeout(() => { if (genreArt.get(key)?.length === 0) genreArt.delete(key); }, 60000); });
      }, { rootMargin: '900px 0px' });
      requestAnimationFrame(() => { if (block.isConnected) io.observe(block); });
    }
    return block;
  }

  // Your reader's card: what you're reading, where you are, what's new, on a little index card.
  function osCard(shelf) {
    const unread = new Map(shelf.following.map((m) => [m.id, m.unread || 0]));
    const rows = shelf.reading.slice(0, 4);
    return h('section', { class: 'os-join' },
      h('div', { class: 'os-rcard', 'aria-hidden': rows.length ? null : 'true' },
        h('div', { class: 'os-rcard-head' },
          h('div', {}, h('b', { class: 'os-rcard-name' }, T('Lilin reader’s card')), h('small', {}, T('Kept on your profile, on every device'))),
          h('span', { class: 'os-seal', lang: 'ja' }, '読')),
        h('div', { class: 'os-rcard-cols' }, h('span', {}, T('Series')), h('span', {}, T('Last read')), h('span', {}, T('New'))),
        (rows.length ? rows : [null, null, null]).map((m, i) => h('button', {
          type: 'button', class: 'os-rcard-row', disabled: !m, onclick: m ? () => openReader(m.resume.chapterId, { id: m.id, title: m.title, kind: m.kind }) : null,
        }, h('span', {}, m ? m.title : i === 0 ? T('Your first series goes here') : ''), h('span', {}, m ? shortName(m.resume.name) : ''), h('span', {}, m && unread.get(m.id) ? String(unread.get(m.id)) : '')))),
      h('div', { class: 'os-join-body' },
        h('h2', { class: 'os-join-title' }, rows.length ? T('Your card, filled in') : T('Make this card yours')),
        h('p', {}, T('Everything you read here is kept on your Lilin profile: your place in each chapter, on every device. Follow a series and its new chapters download ahead, ready when you are.')),
        h('div', { class: 'os-slide-actions' },
          // Nothing read yet: the step for everyone first, the import (only for people coming from Asura) after it.
          rows.length ? null : h('button', { type: 'button', class: 'os-btn os-btn-accent', onclick: () => window.scrollTo({ top: 0, behavior: scrollMode() }) }, T('Find something to read')),
          h('button', { type: 'button', class: `os-btn${rows.length ? ' os-btn-accent' : ''}`, onclick: () => openImport() }, T('Import from Asura')),
          h('button', { type: 'button', class: 'os-link', onclick: () => { prefsOpen = true; render(); window.scrollTo({ top: 0, behavior: scrollMode() }); } }, T('Reading settings')))));
  }

  // A sideways row with arrows (app.js's carousel; a plain scrolling row without it).
  function railOf(title, ul, onAll = null) {
    const all = onAll ? h('button', { type: 'button', class: 'see-all', onclick: onAll }, T('See all')) : null;
    if (carousel) return carousel(title, ul, all);
    return h('section', { class: 'mg-row' }, h('h3', { class: 'mg-h3' }, title, all), ul);
  }
  const rail = (title, cards, onAll = null) => railOf(title, h('ul', { class: 'shelf-items mg-rail', tabindex: '0', 'aria-label': title }, cards.map((c) => h('li', {}, c))), onAll);

  // New chapters from the sources (what used to be Latest updates), newest first.
  function latestRail() {
    const items = ofKind(data.latest || []).slice(0, 24);
    if (!items.length) return null;
    const fresh = (c) => c?.date && Date.now() - c.date < DAY;
    return rail(T('New chapters'), items.map((m) => h('button', { type: 'button', class: 'mg-poster', title: m.title, onclick: () => openSeries(m) },
      cover(m),
      fresh(m.recent[0]) ? h('b', { class: 'mg-badge' }, T('New')) : null,
      h('span', { class: 'mg-poster-title' }, m.title),
      h('span', { class: 'mg-poster-sub' }, m.recent[0] ? [shortName(m.recent[0].name), when(m.recent[0].date)].filter(Boolean).join(' · ') : m.source))),
    () => openList({ latest: true, title: T('New chapters') }));
  }

  // What's on your shelf, for the badge on a chart card.
  // Where you are with a chart card (ebi 12-14): "Reading · Ch 40" / "Following · 3 new", matched by id or title.
  function mineLine(m) {
    const sh = data?.shelf;
    if (!sh) return null;
    const k = titleKey(m.title);
    const same = (x) => (m.id && x.id === m.id) || (k && titleKey(x.title) === k);
    const r = sh.reading.find(same), f = sh.following.find(same);
    if (!r && !f) return null;
    const bits = r ? [T('Reading'), r.resume?.name ? shortName(r.resume.name) : null] : [T('Following'), f.unread ? T('{0} new', f.unread) : null];
    return h('span', { class: 'os-mine' }, bits.filter(Boolean).join(' · '));
  }
  function shelfMark(id) {
    if (!id || !data?.shelf) return null;
    if (data.shelf.reading.some((m) => m.id === id)) return T('Reading');
    if (data.shelf.following.some((m) => m.id === id)) return T('Following');
    return null;
  }
  const score = (c) => star(c.score);
  function chartCard(c) {
    const mark = shelfMark(c.id);
    const sub = [score(c), c.genres?.[0] ? T(c.genres[0]) : null].filter(Boolean).join(' · ');
    return h('button', { type: 'button', class: 'mg-poster', title: c.title, onclick: () => openSeries(c) },
      cover(c),
      mark ? h('b', { class: 'mg-badge' }, mark) : null,
      h('span', { class: 'mg-poster-title' }, c.title),
      h('span', { class: 'mg-poster-sub' }, sub || c.src || ''));
  }

  // ---------- See all / a genre ----------

  function openList(spec) {
    const y = window.scrollY;
    const L = { ...spec, sort: spec.sort || 'popular', items: [], page: 0, more: !spec.latest, busy: false, error: null };
    list = L;
    pushOverlay(() => { if (list === L) { list = null; listIO?.disconnect(); render(); requestAnimationFrame(() => window.scrollTo({ top: y })); } });
    render();
    window.scrollTo({ top: 0 });
    if (!L.latest) loadList();
  }
  async function loadList() {
    const L = list;
    if (!L || L.busy || !L.more || L.latest) return;
    L.busy = true;
    render();
    const page = L.page + 1;
    const q = L.genre ? `genre=${encodeURIComponent(L.genre)}&kind=${encodeURIComponent(kind)}&sort=${L.sort}` : `id=${encodeURIComponent(L.id)}`;
    const sort = L.sort, k = kind;
    try {
      const r = await api(`/api/manga/row?${q}&page=${page}`);
      if (list !== L || L.sort !== sort || (L.genre && kind !== k)) return;
      const seen = new Set(L.items.map((c) => c.key));
      L.items.push(...r.items.filter((c) => !seen.has(c.key)));
      L.page = page;
      L.more = Boolean(r.more && r.items.length);
      L.error = null;
    } catch (e) { if (list === L) L.error = e.message; }
    finally { L.busy = false; if (list === L && active && !query) render(); }
  }
  function listBody() {
    const L = list;
    listIO?.disconnect();
    const head = h('div', { class: 'mg-list-head' },
      h('button', { type: 'button', class: 'back-link mg-back', onclick: () => closeTopOverlay() }, T('Comics')),
      h('h2', { class: 'mg-list-title' }, L.genre && kind ? `${L.title} · ${kind}` : L.title),
      L.genre ? h('div', { class: 'mg-chips', role: 'group', 'aria-label': T('Sort') },
        [['popular', T('Most popular')], ['trending', T('Trending')], ['rated', T('Top rated')]].map(([v, label]) => h('button', {
          type: 'button', class: 'mg-chip small', 'aria-pressed': String(L.sort === v),
          onclick: () => { if (L.sort === v) return; Object.assign(L, { sort: v, items: [], page: 0, more: true, error: null, busy: false }); loadList(); },
        }, label))) : null);
    if (L.latest) {
      const latest = ofKind([...data.latest, ...moreLatest]);
      return [head, h('div', { class: 'mg-up-grid' }, latest.map((m) => updateCard(m))),
        h('button', { type: 'button', class: 'chip mg-more', disabled: moreBusy, onclick: loadMoreLatest }, moreBusy ? T('Loading…') : T('Show more'))];
    }
    const kids = [head];
    if (L.items.length) kids.push(h('div', { class: 'mg-grid' }, L.items.map((c) => chartCard(c))));
    if (L.error && !L.items.length) kids.push(notice(T('Couldn’t load this'), L.error, () => { L.error = null; loadList(); }));
    else if (L.error) kids.push(h('div', { class: 'mg-empty' }, h('p', {}, L.error), h('button', { type: 'button', class: 'chip', onclick: () => { L.error = null; loadList(); } }, T('Try again'))));
    else if (L.busy) kids.push(h('div', { class: 'mg-searching' }, h('span', { class: 'mg-spin' }), T('Loading…')));
    else if (!L.items.length) kids.push(L.genre && kind
      ? emptyPage({ icon: 'book', title: T('No {0} here', kind), text: T('Nothing in {0} right now. The other types may have some.', L.title), label: T('Show all types'), run: () => setKind('') })
      : emptyPage({ icon: 'book', title: T('Nothing in this list right now'), text: T('It fills up again by itself. Meanwhile there’s plenty on the front page.'), label: T('Back to Comics'), run: () => closeTopOverlay() }));
    else if (L.more) {
      const more = h('button', { type: 'button', class: 'chip mg-more', onclick: () => loadList() }, T('Show more'));
      listIO = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { listIO.disconnect(); loadList(); } }, { rootMargin: '600px 0px' });
      requestAnimationFrame(() => { if (more.isConnected) listIO.observe(more); });
      kids.push(more);
    }
    return kids;
  }

  // The page as it was before the charts (a server that hasn't restarted onto them yet).
  function oldHomeBody() {
    const out = [];
    const shelf = shelfView();
    const featured = ofKind(data.popular).slice(0, 6);
    if (featured.length) out.push(hero(featured));
    if (shelf.reading.length) out.push(shelfGrid('reading', T('Continue reading'), shelf.reading, (m) => continueCard(m)));
    if (shelf.following.length) {
      out.push(shelfGrid('following', T('Following'), shelf.following, (m) => posterCard(m, m.unread ? T('{0} new', m.unread) : null)));
    }
    const everything = [...data.latest, ...moreLatest];
    const latest = ofKind(everything);
    const sorting = kind ? unsure(everything) : 0;
    out.push(h('div', { class: 'mg-main' },
      h('section', { class: 'mg-latest' },
        h('h3', { class: 'mg-h3' }, T('Latest updates')),
        data.down?.length ? h('p', { class: 'mg-note' }, T('Not answering right now: {0}', data.down.join(', '))) : null,
        sorting ? h('p', { class: 'mg-note' }, T('Still working out the type of {0} series…', sorting)) : null,
        latest.length ? h('div', { class: 'mg-up-grid' }, latest.map((m) => updateCard(m))) : (loading ? skeleton() : h('p', { class: 'mg-note' }, T('Nothing new right now.'))),
        everything.length ? h('button', { type: 'button', class: 'chip mg-more', disabled: moreBusy, onclick: loadMoreLatest }, moreBusy ? T('Loading…') : T('Show more')) : null),
      popularPanel()));
    return out;
  }

  async function loadMoreLatest() {
    if (moreBusy) return;
    moreBusy = true; render();
    const next = latestPage + 1;
    const ids = data.sources.filter((s) => s.latest).map((s) => s.id);
    const pages = await Promise.all(ids.map((id) => api(`/api/manga/browse?source=${encodeURIComponent(id)}&type=latest&page=${next}`).catch(() => null)));
    const lists = pages.filter(Boolean).map((p) => p.items);
    const merged = [];
    for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (l[i]) merged.push(l[i]);
    const seen = new Set([...data.latest, ...moreLatest].flatMap((m) => [m.id, titleKey(m.title)]));
    const fresh = merged.filter((m) => !seen.has(m.id) && !seen.has(titleKey(m.title)) && seen.add(m.id) && seen.add(titleKey(m.title)));
    moreLatest.push(...fresh);
    if (kind && fresh.length && !ofKind(fresh).length) toast(T('No more {0} on that page. Try Show more again.', kind));
    latestPage = next; moreBusy = false;
    if (!merged.length) toast(T('That’s everything for now.'));
    render();
  }

  function hero(items) {
    const track = h('div', { class: 'mg-hero-track' }, items.map((m, i) => h('article', { class: 'mg-hero-slide', 'aria-label': m.title },
      h('img', { class: 'mg-hero-bg', src: m.cover, alt: '', loading: i ? 'lazy' : 'eager', decoding: 'async' }),
      h('div', { class: 'mg-hero-inner' },
        h('button', { type: 'button', class: 'mg-hero-cover', onclick: () => openSeries(m), 'aria-label': m.title }, cover(m, 'mg-cover mg-cover-lg')),
        h('div', { class: 'mg-hero-text' },
          h('p', { class: 'mg-kicker' }, [T('Popular'), m.kind, statusLabel(m.status), m.source].filter(Boolean).join(' · ')),
          h('h3', { class: 'mg-hero-title' }, m.title),
          m.recent[0] ? h('p', { class: 'mg-hero-latest' }, T('Latest: {0}', shortName(m.recent[0].name)), m.recent[0].date ? h('span', {}, ` · ${when(m.recent[0].date)}`) : null) : null,
          h('div', { class: 'mg-actions' },
            h('button', { type: 'button', class: 'btn-primary stroke-icon', onclick: () => openSeries(m) }, svg('book'), T('Read')))))))) ;
    const step = (d) => track.scrollBy({ left: d * track.clientWidth, behavior: scrollMode() });
    return h('section', { class: 'mg-hero', 'aria-label': T('Popular') }, track,
      h('button', { type: 'button', class: 'mg-hero-nav prev', 'aria-label': T('Previous'), onclick: () => step(-1) }, svg('prev')),
      h('button', { type: 'button', class: 'mg-hero-nav next', 'aria-label': T('Next'), onclick: () => step(1) }, svg('next')));
  }

  function updateCard(m) {
    const fresh = (c) => c.date && Date.now() - c.date < DAY;
    return h('article', { class: 'mg-up' },
      h('button', { type: 'button', class: 'mg-up-cover', onclick: () => openSeries(m), 'aria-label': m.title }, cover(m)),
      h('div', { class: 'mg-up-body' },
        h('button', { type: 'button', class: 'mg-up-title', onclick: () => openSeries(m) }, m.title),
        h('span', { class: 'mg-src' }, m.source),
        m.recent.length ? h('ul', { class: 'mg-up-ch' }, m.recent.slice(0, 3).map((c) => h('li', {},
          h('button', { type: 'button', class: 'mg-pill', title: c.name, onclick: () => openReader(c.id, { id: m.id, title: m.title, kind: m.kind }) }, shortName(c.name)),
          fresh(c) ? h('b', { class: 'mg-new' }, T('New')) : null,
          h('time', {}, when(c.date)))))
          : h('p', { class: 'mg-up-wait' }, T('Checking chapters…'))));
  }

  // Your shelves are poster grids (a sideways row can't be scrolled with a mouse wheel): two rows' worth, the rest
  // behind Show all.
  function shelfGrid(key, title, items, card) {
    const CAP = 12;
    const grid = h('div', { class: 'mg-grid mg-shelf-grid' });
    const more = h('button', { type: 'button', class: 'chip mg-more' });
    const draw = () => {
      const all = shelfOpen.has(key);
      grid.replaceChildren(...(all ? items : items.slice(0, CAP)).map(card));
      more.textContent = all ? T('Show less') : T('Show all {0}', items.length);
      more.hidden = items.length <= CAP;
    };
    more.onclick = () => { shelfOpen.has(key) ? shelfOpen.delete(key) : shelfOpen.add(key); draw(); };
    draw();
    return h('section', { class: 'mg-row' },
      h('h3', { class: 'mg-h3' }, title, h('span', { class: 'mg-count' }, String(items.length))), grid, more);
  }

  function posterCard(m, badge = null, sub = null) {
    return h('button', { type: 'button', class: 'mg-poster', onclick: () => openSeries(m) },
      cover(m),
      badge ? h('b', { class: 'mg-badge' }, badge) : null,
      h('span', { class: 'mg-poster-title' }, m.title),
      h('span', { class: 'mg-poster-sub' }, sub || (m.recent?.[0] ? shortName(m.recent[0].name) : m.source)));
  }
  // A search result: where it's from and how much of it there is ("MangaFire · 70 chapters · +1 source").
  const resultSub = (m) => [
    m.source,
    m.chapters != null ? T('{0} chapters', m.chapters) : m.recent?.[0] ? shortName(m.recent[0].name) : null,
    m.alts?.length ? (m.alts.length === 1 ? T('+1 source') : T('+{0} sources', m.alts.length)) : null,
  ].filter(Boolean).join(' · ');

  // The series just read, first on Continue reading at the place it was left (finished: the next chapter).
  function placeOnShelf({ series, chapter, page, pages, done, next }) {
    const shelf = data?.shelf;
    if (!shelf?.reading || !series?.id) return;
    const had = shelf.reading.find((m) => m.id === series.id) || shelf.following?.find((m) => m.id === series.id);
    if (!had && !series.cover) return; // not on the shelf yet: the reload brings it with its cover
    if (done && !next) { shelf.reading = shelf.reading.filter((m) => m.id !== series.id); return; }
    const resume = done ? { chapterId: next.id, name: next.name, page: 0, pages: 0, fresh: true } : { chapterId: chapter.id, name: chapter.name, page, pages, fresh: false };
    const card = { ...(had || { id: series.id, title: series.title, kind: series.kind, cover: series.cover, recent: [] }), resume };
    shelf.reading = [card, ...shelf.reading.filter((m) => m.id !== series.id)];
  }

  function continueCard(m) {
    const r = m.resume;
    const pct = r.fresh ? 0 : r.pages ? Math.round(((r.page + 1) / r.pages) * 100) : 0;
    // Keep the menu trigger beside the reading button so the buttons don't nest.
    return h('div', { class: 'mg-cont-wrap', 'data-mg-series': m.id },
      h('button', { type: 'button', class: 'mg-poster mg-cont', title: r.name, onclick: () => openReader(r.chapterId, { id: m.id, title: m.title, kind: m.kind }) },
      cover(m),
      // The name opens the series page instead of reading (like Continue watching); the rest of the card still resumes.
      h('span', { class: 'mg-poster-title mg-cont-title', title: T('Details'), onclick: (e) => { e.stopPropagation(); openSeries(m); } }, m.title),
      saveStatus(m.id),
      h('span', { class: 'mg-cont-meta' },
        h('span', { class: 'mg-poster-sub' }, r.fresh ? T('Up next: {0}', shortName(r.name)) : shortName(r.name)),
        !r.fresh && r.pages ? h('span', { class: 'mg-cont-page' }, `${r.page + 1}/${r.pages}`) : null),
      h('span', { class: 'mg-bar' }, h('i', { style: `width:${pct}%` }))),
      h('button', { type: 'button', class: 'hit44 continue-hit mg-cont-hit', title: T('More'), 'aria-label': T('{0}: more', m.title), 'aria-haspopup': 'menu', onclick: (e) => contMenu(e.currentTarget, m) },
        h('span', { class: 'continue-more mg-cont-more', 'aria-hidden': 'true' }, svg('dots'))));
  }

  // The ⋯ menu on a Continue reading card, anchored under the button. Closes on a pick, outside tap, Esc or scroll.
  let contMenuEl = null;
  function closeContMenu() {
    if (!contMenuEl) return;
    const { el, off } = contMenuEl; contMenuEl = null;
    off(); el.remove();
  }
  const menuItem = (ic, text, fn, sub = null) => h('button', { type: 'button', role: 'menuitem', class: 'mg-cm-item', onclick: () => { closeContMenu(); fn(); } },
    svg(ic), sub ? h('span', { class: 'mg-cm-two' }, h('span', {}, text), h('small', {}, sub)) : h('span', {}, text));
  function contMenu(btn, m) {
    const job = saving.get(m.id);
    const download = job
      ? menuItem('stop', T('Stop saving'), () => stopSave(m.id, job), saveCount(job))
      : menuItem('disk', T('Download for offline reading'), () => cardOffline(btn, m));
    popMenu(btn, m.title, [
      h('div', { class: 'mg-cm-head' }, h('b', {}, m.title), h('small', {}, shortName(m.resume.name))),
      menuItem('info', T('Details'), () => openSeries(m)),
      ...('caches' in window ? [download] : []),
      menuItem('eyeOff', T('Remove from Continue reading'), () => hideFromShelf(m))], 'mg-cm-card');
  }
  async function cardOffline(btn, m) {
    const loading = popMenu(btn, m.title, [h('p', { class: 'mg-cm-note', role: 'status' }, T('Loading…'))], 'mg-cm-card');
    try {
      const d = await api(`/api/manga/series/${m.id}`);
      if (!loading?.isConnected) return; // dismissed, or a different menu is open
      closeContMenu();
      if (btn.isConnected) offlineMenu(btn, d);
    } catch (e) {
      if (loading?.isConnected) { closeContMenu(); toast(e.message); }
    }
  }
  // A small menu anchored to a button (a second tap on the same button closes it). Also the Offline picker.
  function popMenu(btn, label, kids, cls = '') {
    const wasMine = contMenuEl?.btn === btn;
    closeContMenu();
    if (wasMine) return null;
    const el = h('div', { class: `mg-cm ${cls}`.trim(), role: 'menu', 'aria-label': label }, ...kids);
    document.body.append(el);
    const r = btn.getBoundingClientRect(), w = el.offsetWidth, hh = el.offsetHeight;
    const left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8));
    const top = r.bottom + 6 + hh > innerHeight - 8 ? Math.max(8, r.top - 6 - hh) : r.bottom + 6;
    el.style.left = `${Math.round(left)}px`; el.style.top = `${Math.round(top)}px`;
    const outside = (e) => { if (!el.contains(e.target) && e.target !== btn && !btn.contains(e.target)) closeContMenu(); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeContMenu(); btn.focus(); } };
    const away = (e) => { if (e.target !== el) closeContMenu(); };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key, true);
    addEventListener('scroll', away, { capture: true, passive: true }); addEventListener('resize', away);
    contMenuEl = { el, btn, off: () => {
      document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key, true);
      removeEventListener('scroll', away, { capture: true }); removeEventListener('resize', away);
    } };
    el.querySelector('button')?.focus({ preventScroll: true });
    return el;
  }

  // Off Continue reading on every device (Oliver 12-16). History, place and stats stay; reading it again brings it
  // back. Undo puts it back straight away.
  function hideFromShelf(m) {
    const shelf = data?.shelf;
    if (!shelf?.reading) return;
    const at = shelf.reading.findIndex((x) => x.id === m.id);
    if (at < 0) return;
    const [card] = shelf.reading.splice(at, 1);
    if (active && !query) render(); else stale = true;
    const send = (on) => api('/api/manga/shelf-hide', jsonPost({ mangaId: m.id, on }));
    const putBack = () => {
      if (!shelf.reading.some((x) => x.id === card.id)) shelf.reading.splice(Math.min(at, shelf.reading.length), 0, card);
      if (active && !query) render(); else stale = true;
    };
    const undo = () => { putBack(); send(false).catch(() => toast(T('Couldn’t save that. Try again.'))); };
    send(true).then(() => {
      const msg = T('Removed {0} from Continue reading.', m.title);
      if (actionToast) actionToast(msg, T('Undo'), undo); else toast(msg);
    }, () => { putBack(); toast(T('Couldn’t save that. Try again.')); });
  }

  function popularPanel() {
    const items = ofKind(data.popular).slice(0, 10);
    if (!items.length) return null;
    return h('aside', { class: 'mg-pop' },
      h('h3', { class: 'mg-h3' }, kind ? T('Popular {0}', kind) : T('Popular')),
      h('ol', { class: 'mg-rank' }, items.map((m, i) => h('li', {},
        h('button', { type: 'button', class: 'mg-rank-row', onclick: () => openSeries(m) },
          h('b', { class: 'mg-rank-n' }, String(i + 1)),
          cover(m, 'mg-cover mg-cover-sm'),
          h('span', { class: 'mg-rank-text' }, h('span', { class: 'mg-rank-title' }, m.title),
            h('span', { class: 'mg-poster-sub' }, [kind ? null : m.kind, statusLabel(m.status), m.source].filter(Boolean).join(' · '))))))));
  }

  // ---------- import from Asura Scans ----------
  // One sheet, four steps: how (the bookmark), confirm (data handed over), running (polled), done.
  let imp = null;
  function openImport() {
    if (imp) return;
    const el = h('div', { class: 'mg-sheet mg-import', role: 'dialog', 'aria-modal': 'true', 'aria-label': T('Import from Asura Scans') });
    const me = { el, follow: true, job: null, timer: null };
    imp = me;
    document.body.append(el);
    document.documentElement.classList.add('mg-lock');
    pushOverlay(() => {
      clearTimeout(me.timer); el.remove();
      if (imp === me) imp = null;
      if (!sheet && !reader) document.documentElement.classList.remove('mg-lock');
      loadedAt = 0; if (active && !query) load(true);
    });
    drawImport();
    api('/api/manga/import').then((r) => { if (imp === me && r.job?.state === 'running') { me.job = r.job; drawImport(); poll(); } }).catch(() => {});
  }
  function poll() {
    const me = imp;
    if (!me) return;
    clearTimeout(me.timer);
    me.timer = setTimeout(async () => {
      try { const r = await api('/api/manga/import'); if (imp !== me) return; me.job = r.job; drawImport(); if (r.job?.state === 'running') poll(); }
      catch { if (imp === me) poll(); }
    }, 1500);
  }
  async function startImport() {
    const me = imp;
    try {
      me.job = await api('/api/manga/import', jsonPost({ data: pendingImport, follow: me.follow }));
      pendingImport = null;
      drawImport(); poll();
    } catch (e) { toast(e.message); }
  }
  function drawImport() {
    const me = imp;
    if (!me) return;
    const close = h('button', { type: 'button', class: 'mg-sheet-close', 'aria-label': T('Close'), onclick: () => closeTopOverlay() }, svg('back'));
    const kids = [h('h2', { class: 'mg-s-title' }, T('Import from Asura Scans'))];
    const job = me.job;
    if (job) {
      const pct = job.total ? Math.round((job.done / job.total) * 100) : 0;
      if (job.state === 'running') {
        kids.push(h('p', { class: 'mg-imp-text' }, T('Finding your series on Asura and marking what you’ve read: {0} of {1}…', job.done, job.total)),
          h('span', { class: 'mg-bar mg-imp-bar' }, h('i', { style: `width:${pct}%` })),
          h('p', { class: 'mg-note' }, T('You can close this; it carries on on the server.')));
      } else {
        kids.push(h('p', { class: 'mg-imp-text' }, job.state === 'failed' ? job.error || T('The import stopped.')
          : T('Done: {0} series are in Lilin with your place, {1} of them followed.', job.matched.length, job.followed)));
        if (job.missing.length) kids.push(h('p', { class: 'mg-note' }, T('Not found on Asura in Lilin: {0}', job.missing.slice(0, 40).join(', ') + (job.missing.length > 40 ? '…' : ''))));
        kids.push(h('div', { class: 'mg-actions' }, h('button', { type: 'button', class: 'btn-primary', onclick: () => closeTopOverlay() }, T('Done'))));
      }
    } else if (pendingImport) {
      const bm = Array.isArray(pendingImport.bookmarks) ? pendingImport.bookmarks.length : 0;
      const hist = pendingImport.read && typeof pendingImport.read === 'object' ? Object.keys(pendingImport.read).length : 0;
      const follow = h('input', { type: 'checkbox', checked: me.follow, onchange: (e) => { me.follow = e.target.checked; } });
      kids.push(
        h('p', { class: 'mg-imp-text' }, T('From Asura: {0} bookmarks and {1} series in your reading history.', bm, hist)),
        h('p', { class: 'mg-note' }, T('Lilin finds each one, marks the chapters you’ve read and puts you where you left off. Your own place in Lilin is kept where it’s further.')),
        bm ? h('label', { class: 'mg-imp-check' }, follow, T('Follow my bookmarks (new chapters download by themselves)')) : null,
        h('div', { class: 'mg-actions' },
          h('button', { type: 'button', class: 'btn-primary', disabled: !bm && !hist, onclick: startImport }, T('Import')),
          h('button', { type: 'button', class: 'chip', onclick: () => { pendingImport = null; closeTopOverlay(); } }, T('Cancel'))));
    } else {
      const script = asuraScript(location.origin);
      const mark = h('a', { class: 'btn-primary mg-bookmarklet', href: `javascript:${encodeURIComponent(script)}`, onclick: (e) => { e.preventDefault(); toast(T('Drag it to your bookmarks bar, then click it on asurascans.com.')); } }, svg('book'), T('Send to Lilin'));
      const code = h('pre', { class: 'mg-code' }, script);
      kids.push(
        h('p', { class: 'mg-imp-text' }, T('Bring over everything you read on Asura Scans: your bookmarks and where you are in each series.')),
        matchMedia('(hover: none)').matches ? h('p', { class: 'mg-imp-text' }, h('b', {}, T('Do this part on a computer.')), ' ', T('Your comics then show up here too.')) : null,
        h('ol', { class: 'mg-steps' },
          h('li', {}, T('Drag this button to your browser’s bookmarks bar:'), h('div', {}, mark)),
          h('li', {}, T('Open asurascans.com, signed in, and click Send to Lilin in your bookmarks.')),
          h('li', {}, T('Lilin opens with your list; check it and press Import.'))),
        h('details', { class: 'mg-alt' },
          h('summary', {}, T('No bookmarks bar? Use the console instead')),
          h('p', { class: 'mg-note' }, T('On asurascans.com, press F12, open Console, paste this and press Enter:')),
          code,
          h('button', { type: 'button', class: 'chip mg-small', onclick: () => navigator.clipboard?.writeText(script).then(() => toast(T('Copied'))).catch(() => toast(T('Couldn’t copy; select the text instead.'))) }, T('Copy'))),
        h('p', { class: 'mg-note' }, T('Your Asura sign-in stays on Asura’s page: only the list of series and chapters comes to Lilin.')));
    }
    me.el.replaceChildren(h('div', { class: 'mg-sheet-inner mg-imp-inner' }, close, kids));
  }

  // ---------- the series sheet ----------
  // Keyboards start inside the page that just opened, and go back to the card it came from when it closes. The page
  // itself takes the focus, so redrawing what's in it never loses the place.
  function takeFocus(el) {
    const from = document.activeElement;
    el.focus({ preventScroll: true });
    return () => { if (from?.isConnected && (document.activeElement === document.body || !document.activeElement?.isConnected)) from.focus({ preventScroll: true }); };
  }
  function openSeries(m, { read = false } = {}) {
    if (sheet) closeSheetNow();
    const el = h('div', { class: 'mg-sheet', tabindex: '-1', role: 'dialog', 'aria-modal': 'true', 'aria-label': m.title || T('Series') });
    const s = { id: m.id, el, data: null, error: null, sortNew: true, filter: '', showAll: false, ask: null, busy: false, hint: m, read };
    sheet = s;
    document.body.append(el);
    s.refocus = takeFocus(el);
    document.documentElement.classList.add('mg-lock');
    pushOverlay(() => { if (sheet === s) closeSheetNow(); });
    s.render = () => renderSheet(s);
    s.render();
    loadSheet(s);
  }
  function closeSheetNow() {
    const refocus = sheet?.refocus;
    sheet?.io?.disconnect(); sheet?.el.remove();
    sheet = null;
    refocus?.();
    if (!reader) document.documentElement.classList.remove('mg-lock');
    uncovered();
  }
  async function loadSheet(s) {
    if (!s.id && s.hint?.key) {
      // A card from the charts: which source has it is looked up on the server (once; remembered after that).
      try { s.id = (await api(`/api/manga/open?key=${encodeURIComponent(s.hint.key)}`)).id; s.hint.id = s.id; }
      catch (e) { s.error = e.message; if (sheet === s) s.render(); return; }
    }
    try { s.data = await api(`/api/manga/series/${s.id}`); s.error = null; }
    catch (e) { s.error = e.message; }
    if (sheet === s) s.render();
    // The description/score/year lookup was still running (first open of a series): ask once more for them, so the
    // source's own text (often with link lists under it) doesn't stay up (ebi 12-16).
    if (s.data?.series?.factsPending && !s.factsRetry) {
      s.factsRetry = true;
      setTimeout(async () => {
        if (sheet !== s) return;
        try {
          const again = await api(`/api/manga/series/${s.id}`);
          if (sheet !== s || !s.data) return;
          const { blurb, blurbSrc, score, year } = again.series;
          if (blurb || score || year) { Object.assign(s.data.series, { blurb, blurbSrc, score, year }); s.render(); }
        } catch { /* the source's text stays */ }
      }, 5000);
    }
    if (s.data?.checking) checkNewer(s);
    // Start reading (the front page's hero): straight into the chapter, with the sheet under it for Back.
    const start = s.read && s.data && (s.data.resume || s.data.first);
    if (sheet === s && start?.chapterId) { s.read = false; openReader(start.chapterId, s.data.series); }
  }

  // Its source is down and new chapters are being looked up on another one: they come in when found.
  function checkNewer(s, tries = 4) {
    const id = s.id;
    setTimeout(async () => {
      if (sheet !== s || s.id !== id || !s.data) return;
      const again = await api(`/api/manga/series/${id}`).catch(() => null);
      if (!again || sheet !== s || s.id !== id || !s.data) return;
      if (again.chapters.length > s.data.chapters.length) { s.data = again; s.render(); }
      else if (again.checking && tries > 1) checkNewer(s, tries - 1);
    }, 5000);
  }

  // A chart card keeps the name it was tapped under: the source often has the same series under another title
  // (Asura's "Childhood Friend of the Zenith" is AniList's "Shadow of the Supreme"), which looked like the wrong manga.
  function chartName(s, d) {
    const t = s.hint?.key && s.hint.title;
    if (!t || !d?.series?.title) return '';
    const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, '');
    return norm(t) === norm(d.series.title) ? '' : t;
  }
  function renderSheet(s) {
    const d = s.data;
    // A chart card keeps its own face (cover, blurb, tags) once the source's copy loads: only the reading parts
    // are added, nothing swaps under the reader's eyes.
    const chart = s.hint?.key ? s.hint : null;
    const m = chart && d ? { ...d.series, cover: chart.cover || d.series.cover, kind: chart.kind || d.series.kind, status: chart.status || d.series.status } : d?.series || s.hint;
    const meta = d ? descMeta(d.series.description) : null;
    // Every series gets the same ★ score and year under its name: the chart card's own score (what was tapped),
    // else the source's, else AniList's; the year from the source, the chart card or AniList.
    const num = scoreText;
    const score = num(chart?.score) ? { value: num(chart.score) } : num(meta?.score) ? { value: num(meta.score), votes: meta.votes } : num(d?.series.score) ? { value: num(d.series.score) } : null;
    const year = meta?.year || chart?.year || d?.series.year || null;
    const close = h('button', { type: 'button', class: 'mg-sheet-close', 'aria-label': T('Close'), onclick: () => closeTopOverlay() }, svg('back'));
    const top = h('div', { class: 'mg-s-top' },
      m.cover ? h('img', { class: 'mg-s-bg', src: m.cover, alt: '', decoding: 'async', onerror: (e) => { e.target.remove(); } }) : null,
      close,
      h('div', { class: 'mg-s-hero' },
        cover(m, 'mg-cover mg-cover-lg', true),
        h('div', { class: 'mg-s-info' },
          h('p', { class: 'mg-kicker' }, [m.kind, statusLabel(m.status), m.source].filter(Boolean).join(' · ')),
          titleEl(s, chartName(s, d) || m.title),
          chartName(s, d) ? h('p', { class: 'mg-s-aka' }, T('Called {0} on {1}', d.series.title, d.series.source)) : null,
          d && (d.series.author || d.series.artist) ? h('p', { class: 'mg-s-by' }, samePeople([d.series.author, d.series.artist].filter(Boolean).map(personName)).join(' · ')) : null,
          // Loading: hold the writer and ★ lines' places so the title doesn't jump when they arrive (ebi 12-17 recording).
          !d && !s.error ? h('p', { class: 'mg-s-by mg-skel-line', 'aria-hidden': 'true' }, '\u00a0') : null,
          !d && !s.error && !(score || year) ? h('p', { class: 'mg-s-meta mg-skel-line short', 'aria-hidden': 'true' }, '\u00a0') : null,
          score || year ? h('p', { class: 'mg-s-meta' },
            score ? h('span', { class: 'mg-s-score', title: score.votes ? T('{0} from {1} ratings', score.value, score.votes) : null }, '★ ', score.value) : null,
            year ? h('span', {}, year) : null) : null),
        d ? h('div', { class: 'mg-s-do' }, actions(s), readersRow(s)) : s.error ? null : h('div', { class: 'mg-s-do' }, actionsWaiting())));
    coverTint(s, m.cover);
    const kids = [top];
    const alts = d?.alts?.length ? d.alts : null;
    if (alts) kids.push(h('div', { class: `mg-alts${s.altsOpen ? ' open' : ''}` },
      h('span', { class: 'mg-alts-label' }, T('Sources')),
      h('button', { type: 'button', class: 'mg-chip small', 'aria-pressed': 'true', title: T('Reading from {0}', d.series.source) }, [d.series.source, T('{0} chapters', d.chapters.length)].join(' · ')),
      h('button', { type: 'button', class: 'mg-link mg-alts-more', 'aria-expanded': String(Boolean(s.altsOpen)), onclick: () => { s.altsOpen = !s.altsOpen; s.render(); } },
        s.altsOpen ? T('Hide') : alts.length === 1 ? T('1 other copy') : T('{0} other copies', alts.length)),
      alts.map((a) => h('button', {
        type: 'button', class: 'mg-chip small',
        title: a.chapters != null ? T('{0} on {1}, {2} chapters', a.title, a.source, a.chapters) : T('{0} on {1}', a.title, a.source),
        onclick: () => switchCopy(s, a),
      }, a.chapters != null ? [a.source, T('{0} chapters', a.chapters)].join(' · ') : a.source))));
    if (s.error && !d) kids.push(notice(T('Couldn’t load this'), s.error, () => { s.error = null; s.render(); loadSheet(s); }));
    const searching = !d && !s.error && h('div', { class: 'mg-searching' }, h('span', { class: 'mg-spin' }), s.id ? T('Loading the series…') : T('Finding the chapters…'));
    // One description for every series: AniList's (else MangaUpdates', else MangaDex's) once the series loads; the
    // chart card's or the source's own only when none of them has one (ebi 12-16).
    const descText = (d?.series.blurb && plainDesc(d.series.blurb)) || (chart?.desc ? plainDesc(chart.desc) : d ? meta.text : '');
    const tags = chart?.desc ? (chart.genres || []).map((g) => T(g)) : d ? d.series.genres.slice(0, 12).map((g) => T(g)) : [];
    // No English description anywhere (AniList, MangaUpdates, MangaDex, Kitsu, the source): the source's own text with
    // its language named; nothing at all: a line saying so, so the page doesn't look broken (ebi 12-17).
    const foreign = !descText && d && meta.foreign ? meta : null;
    if (d || chart?.desc) {
      if (tags.length) kids.push(h('ul', { class: 'mg-genres' }, tags.map((g) => h('li', {}, g))));
      if (!descText && !foreign && d) kids.push(h('p', { class: 'mg-desc-none' }, d.series.factsPending ? T('Looking for a description…') : T('No description yet')));
      if (descText || foreign) {
        const desc = descText || foreign.foreign;
        const lang = foreign ? h('p', { class: 'mg-desc-lang' }, foreign.lang && foreign.lang !== 'other' ? T('Description in {0}', langName(foreign.lang)) : T('Description in another language')) : null;
        const p = h('p', { class: 'mg-desc clamp' }, desc);
        const more = h('button', { type: 'button', class: 'mg-link', onclick: () => { p.classList.toggle('clamp'); more.textContent = p.classList.contains('clamp') ? T('More') : T('Less'); } }, T('More'));
        // More whenever the text is longer than the clamp shows: measured once it's on screen (a short text on
        // many lines was clamped with no way to open it, ebi 12-14), with the length as the guess before that.
        const cut = (v) => { more.hidden = !v; p.classList.toggle('cut', v); };
        cut(desc.length > 240 || desc.split('\n').length > 3);
        requestAnimationFrame(() => { if (p.isConnected && p.classList.contains('clamp')) cut(p.scrollHeight > p.clientHeight + 2); });
        kids.push(h('div', { class: 'mg-desc-wrap' }, lang, p, more));
      }
    }
    // The spinner sits where the chapters will appear, so loading adds below instead of shifting the page.
    if (d) kids.push(chapterList(s));
    else if (searching) kids.push(searching);
    // Phones: once Continue scrolls out of sight, a copy waits at the bottom of the screen (thumb reach).
    const dockBtn = d && readButton(s, { dock: true });
    if (dockBtn) kids.push(h('div', { class: 'mg-dock' }, dockBtn));
    s.el.replaceChildren(h('div', { class: 'mg-sheet-inner' }, kids));
    s.io?.disconnect();
    const main = dockBtn && s.el.querySelector('.mg-s-do .btn-primary');
    if (main && 'IntersectionObserver' in window) {
      s.io = new IntersectionObserver(([e]) => s.el.classList.toggle('mg-docked', !e.isIntersecting && e.boundingClientRect.top < 0), { root: s.el });
      s.io.observe(main);
    } else s.el.classList.remove('mg-docked');
  }

  const langName = (code) => ({
    ko: T('Korean'), ja: T('Japanese'), zh: T('Chinese'), ru: T('Russian'), th: T('Thai'), ar: T('Arabic'), es: T('Spanish'), pt: T('Portuguese'),
    fr: T('French'), id: T('Indonesian'), de: T('German'), vi: T('Vietnamese'), pl: T('Polish'), tr: T('Turkish'),
  })[code] || code;

  // The series name: long ones (over 60 letters) a size smaller, very long ones (over 90) cut at four lines until tapped.
  function titleEl(s, title) {
    const t = String(title || '');
    const long = t.length > 60, cut = t.length > 90 && !s.titleOpen;
    return h('h2', {
      class: `mg-s-title${long ? ' long' : ''}${cut ? ' clamped' : ''}`, title: cut ? t : null,
      onclick: t.length > 90 ? () => { s.titleOpen = !s.titleOpen; s.render(); } : null,
    }, t);
  }

  // "Ichigo Takano" and "Takano Ichigo" are the same person (author and artist written two ways): shown once.
  const samePeople = (names) => {
    const seen = new Set();
    return names.filter((n) => { const k = n.toLowerCase().split(/\s+/).sort().join(' '); return !seen.has(k) && seen.add(k); });
  };
  // Sources write Japanese/Korean names surname first in capitals ("ASANO Inio"): shown the usual way, "Inio Asano".
  function personName(n) {
    const w = String(n).trim().split(/\s+/);
    if (w.length < 2 || !/^\p{Lu}[\p{Lu}'-]+$/u.test(w[0]) || w.slice(1).every((x) => x === x.toUpperCase())) return String(n).trim();
    return [...w.slice(1), w[0][0] + w[0].slice(1).toLowerCase()].join(' ');
  }

  // The page takes its colour from the cover: the strongest hue on it (lightened so it reads on the dark page), or
  // black and white when the cover has none (Goodnight Punpun). Continue stays Lilin red either way.
  function coverTint(s, src) {
    if (!src || s.tintFor === src) return;
    s.tintFor = src;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (s.tintFor !== src) return;
      let tint = null;
      try {
        const N = 24, c = document.createElement('canvas');
        c.width = c.height = N;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, N, N);
        const px = g.getImageData(0, 0, N, N).data;
        const bins = Array.from({ length: 18 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
        let total = 0;
        for (let i = 0; i < px.length; i += 4) {
          const [r, gg, b] = [px[i] / 255, px[i + 1] / 255, px[i + 2] / 255];
          const max = Math.max(r, gg, b), min = Math.min(r, gg, b), l = (max + min) / 2, d = max - min;
          if (d < 0.08 || l < 0.1 || l > 0.94) continue;
          const sat = d / (1 - Math.abs(2 * l - 1));
          let hue = max === r ? ((gg - b) / d) % 6 : max === gg ? (b - r) / d + 2 : (r - gg) / d + 4;
          hue = (hue * 60 + 360) % 360;
          const w = sat * sat * (1 - Math.abs(l - 0.5));
          const bin = bins[Math.floor(hue / 20) % 18];
          bin.w += w; bin.r += px[i] * w; bin.g += px[i + 1] * w; bin.b += px[i + 2] * w;
          total += w;
        }
        const best = bins.reduce((a, b) => (b.w > a.w ? b : a));
        if (total / (N * N) > 0.045 && best.w > 0) tint = lift([best.r / best.w, best.g / best.w, best.b / best.w]);
      } catch { /* a cover from elsewhere without CORS: no tint */ }
      s.el.classList.toggle('mg-tinted', Boolean(tint));
      s.el.classList.toggle('mg-mono', !tint);
      if (tint) s.el.style.setProperty('--mg-tint', tint.join(' '));
      else s.el.style.removeProperty('--mg-tint');
    };
    img.src = src;
  }
  // Same hue, saturation 45-85 %, lightness 64 %: bright enough on the dark sheet, never neon.
  function lift([r, g, b]) {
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

  // Who else on Lilin reads or liked this: one line each, everyone once, the face and name open their profile. A pink
  // heart after the name = they liked it; then where they are, or "liked it" (ebi 12-17: likers had their own "Liked by"
  // line above, so a reader who liked it showed twice). Three show; "Show all" opens the rest (ebi 12-16).
  const READERS_SHOWN = 3;
  const heart = () => { const i = h('i', { class: 'mg-liked', role: 'img', 'aria-label': T('Liked it'), title: T('Liked it') }); i.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-8-4.9-8-10.6A4.4 4.4 0 0 1 12 7.4a4.4 4.4 0 0 1 8 2.5c0 5.7-8 10.6-8 10.6z"/></svg>'; return i; };
  function readersRow(s) {
    const d = s.data;
    const likers = s.likers || [];
    const likes = (r) => likers.some((p) => (p.id && p.id === r.id) || p.name === r.name);
    const list = [...(d.readers || []), ...likers.filter((p) => !(d.readers || []).some((r) => (p.id && p.id === r.id) || p.name === r.name)).map((p) => ({ ...p, likedOnly: true }))];
    if (!list.length) return null;
    const where = (r) => { const c = d.chapters.find((x) => x.id === r.chapterId); return c ? shortName(c.name) : null; };
    const all = Boolean(s.readersOpen) || list.length <= READERS_SHOWN + 1;
    const shown = all ? list : list.slice(0, READERS_SHOWN);
    const person = (r) => ({ id: r.id, name: r.name, avatar: r.avatar });
    return h('div', { class: 'mg-readers' },
      h('ul', { class: 'mg-readers-list' }, shown.map((r) => h('li', {},
        people ? people.faceButton(person(r), { size: 28 }) : null,
        h('b', {}, people ? people.nameButton(person(r)) : r.name),
        likes(r) ? heart() : null,
        h('span', {}, r.likedOnly ? T('liked it') : [where(r) && (r.done ? T('read {0}', where(r)) : T('on {0}', where(r))), shortWhen(r.at)].filter(Boolean).join(' · '))))),
      list.length > shown.length || s.readersOpen && list.length > READERS_SHOWN + 1
        ? h('button', { type: 'button', class: 'mg-readers-more', 'aria-expanded': String(Boolean(s.readersOpen)),
          onclick: () => { s.readersOpen = !s.readersOpen; s.render(); } }, s.readersOpen ? T('Show less') : T('Show all {0}', list.length))
        : null);
  }

  // A strip with one tick per chapter, oldest to newest: what you've read, what's on this device, where you are and
  // where everyone else is. Drag along it to find a chapter; let go to jump the list there.
  function chapterStrip(s) {
    const d = s.data;
    const list = d.chapters.slice().reverse();
    const n = list.length;
    if (n < 4) return null;
    const kept = new Set(Object.keys(keptComics()).map(Number));
    // Runs of chapters in the same state become one smooth piece of the bar (147 thin ticks read as a barcode);
    // short series get notches between chapters instead.
    const runs = (stateOf, cls) => {
      const out = [];
      for (let i = 0; i < n;) {
        const st = stateOf(list[i]);
        let j = i + 1;
        while (j < n && stateOf(list[j]) === st) j++;
        if (st) out.push(h('i', { class: `${cls} ${st}`, style: `left:${(i / n) * 100}%;width:${((j - i) / n) * 100}%` }));
        i = j;
      }
      return out;
    };
    const ticks = [
      ...runs((c) => (c.read?.done ? 'done' : c.read ? 'part' : ''), 'mg-st-run'),
      ...runs((c) => (kept.has(c.id) ? 'kept' : ''), 'mg-st-kept'),
    ];
    const at = (id) => { const i = list.findIndex((c) => c.id === id); return i < 0 ? null : ((i + 0.5) / n) * 100; };
    const marks = [];
    for (const r of (d.readers || []).slice().reverse()) {
      const x = at(r.chapterId);
      // The face opens their profile; pressing it doesn't start a drag along the strip.
      if (x != null) marks.push(h('span', { class: 'mg-st-who', style: `left:${x}%`, title: r.name, onpointerdown: (e) => { if (e.target.closest('.face-btn')) e.stopPropagation(); } },
        people ? people.faceButton({ id: r.id, name: r.name, avatar: r.avatar }, { size: 18 }) : r.name[0]));
    }
    const me = d.resume && at(d.resume.chapterId);
    if (me != null) marks.push(h('span', { class: 'mg-st-me', style: `left:${me}%`, title: T('You') }));
    const tip = h('span', { class: 'mg-st-tip', hidden: true });
    const bar = h('div', { class: `mg-st-bar${n <= 60 ? ' notched' : ''}`, style: `--n:${n}` }, ticks);
    const pick = (e) => {
      const r = bar.getBoundingClientRect();
      const i = Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * n)));
      tip.hidden = false;
      tip.textContent = shortName(list[i].name);
      tip.style.left = `${Math.min(88, Math.max(12, ((i + 0.5) / n) * 100))}%`;
      return list[i];
    };
    let dragging = false;
    const el = h('div', {
      class: 'mg-chstrip', role: 'slider', tabindex: '0', 'aria-label': T('Jump to a chapter'),
      'aria-valuemin': '1', 'aria-valuemax': String(n), 'aria-valuenow': String(Math.max(1, list.findIndex((c) => c.id === d.resume?.chapterId) + 1)),
      onpointerdown: (e) => { dragging = true; el.setPointerCapture?.(e.pointerId); pick(e); },
      onpointermove: (e) => { if (dragging) pick(e); },
      onpointerup: (e) => { if (!dragging) return; dragging = false; tip.hidden = true; jumpTo(s, pick(e).id); tip.hidden = true; },
      onpointercancel: () => { dragging = false; tip.hidden = true; },
    }, marks, bar, tip);
    return el;
  }
  function jumpTo(s, id) {
    s.filter = ''; s.showAll = true; s.render();
    const row = s.el.querySelector(`[data-ch="${id}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    row.classList.add('mg-flash');
    setTimeout(() => row.classList.remove('mg-flash'), 1600);
  }

  // Thumbs up/down and who liked it, as on a film or show (social.js). Made once per series: the sheet re-renders
  // often (offline saving, Follow) and the same row moves along instead of asking the server again.
  function thumbs(s) {
    if (!rateRow) return null;
    const id = s.data.series.id;
    // Likers join the readers list below (ebi 12-17: "Liked by perry" and then "perry read Ch 143.5" said perry twice).
    const onPaint = (r) => {
      const likers = r.people || (r.likedBy || []).map((name) => ({ name }));
      const sig = likers.map((p) => p.name).join('\n');
      if (s.likersSig === sig) return;
      s.likers = likers; s.likersSig = sig;
      if (sheet === s && s.data) s.render();
    };
    if (s.rate?.id !== id) s.rate = { id, el: rateRow(`manga:${id}`, s.data.series.title, { onPaint }) };
    return s.rate.el;
  }

  // The same series from another source, in the same sheet (Back still closes it).
  function switchCopy(s, a) {
    const was = s.data?.series;
    s.id = a.id; s.data = null; s.error = null; s.filter = ''; s.showAll = false; s.ask = null;
    s.hint = { id: a.id, title: a.title, source: a.source, cover: `/api/manga/cover/${a.id}`, kind: was?.kind || null };
    s.render();
    s.el.scrollTo?.({ top: 0 });
    loadSheet(s);
  }

  const startOf = (d) => d.resume || (d.first && { chapterId: d.first.chapterId, name: d.first.name, page: 0, fresh: true });
  function readButton(s, { dock = false } = {}) {
    const d = s.data;
    const start = startOf(d);
    if (!start) return null;
    const r = dock && d.resume && !d.resume.fresh ? d.chapters.find((c) => c.id === d.resume.chapterId)?.read : null;
    const at = r && r.pages > 1 && r.page > 0 ? r : null;
    return h('button', { type: 'button', class: 'btn-primary stroke-icon', onclick: () => openReader(start.chapterId, d.series) }, svg('book'),
      d.resume ? (d.resume.fresh ? T('Read {0}', shortName(d.resume.name)) : T('Continue {0}', shortName(d.resume.name))) : T('Start reading'),
      at ? h('span', { class: 'mg-dock-page' }, T('page {0} of {1}', at.page + 1, at.pages)) : null,
      at ? h('i', { class: 'mg-dock-fill', style: `width:${Math.round(((at.page + 1) / at.pages) * 100)}%` }) : null);
  }

  // The buttons' place while the series loads (same size, greyed out), so the page doesn't jump when they arrive.
  function actionsWaiting() {
    return h('div', { class: 'mg-actions mg-s-actions mg-waiting', 'aria-hidden': 'true' },
      h('button', { type: 'button', class: 'btn-primary stroke-icon', disabled: true, tabindex: '-1' }, svg('book'), T('Start reading')),
      h('div', { class: 'mg-s-sub' }, h('span', { class: 'mg-link mg-newest' }, '\u00a0')),
      h('div', { class: 'mg-s-row' },
        h('button', { type: 'button', class: 'chip mg-follow', disabled: true, tabindex: '-1' }, svg('bookmark'), T('Follow')),
        h('button', { type: 'button', class: 'chip', disabled: true, tabindex: '-1' }, svg('disk'), T('Offline'))));
  }
  // Counts real chapters, not list entries: side stories, notices and split parts (152.1, 152.2 …) fold into
  // their whole chapter, so "188 of 191" matches the chapter numbers. A chapter counts as read when its whole
  // entry is done, or (split-only chapters) when every part is.
  function chapterCount(chapters) {
    const groups = new Map();
    for (const c of chapters) {
      const key = Number.isFinite(c.number) && c.number >= 0 ? Math.floor(c.number) : `id${c.id}`;
      const g = groups.get(key) || { whole: null, parts: [] };
      if (typeof key === 'number' && c.number === key) g.whole = c; else g.parts.push(c);
      groups.set(key, g);
    }
    let done = 0;
    for (const g of groups.values()) if (g.whole ? g.whole.read?.done : g.parts.every((c) => c.read?.done)) done++;
    return { done, total: groups.size };
  }
  function actions(s) {
    const d = s.data;
    const start = startOf(d);
    const newest = d.chapters[0];
    const readBtn = readButton(s);
    const { done, total } = chapterCount(d.chapters);
    const progress = done > 0 && total > 1 && h('div', { class: 'mg-prog', title: T('{0} of {1} read', done, total) },
      h('span', { class: 'mg-prog-bar' }, h('i', { style: `width:${Math.max(2, Math.round(done / total * 100))}%` })),
      h('span', { class: 'mg-prog-text' }, T('{0} of {1} read', done, total)));
    const follow = h('button', {
      type: 'button', class: 'chip mg-follow', 'aria-label': d.following ? T('Following') : T('Follow'), 'aria-pressed': String(d.following), disabled: s.busy,
      title: T('New chapters download to the server by themselves'),
      onclick: async () => {
        s.busy = true; s.render();
        try {
          const r = await api('/api/manga/follow', jsonPost({ mangaId: d.series.id, on: !d.following }));
          d.following = r.following; d.followers = r.followers;
          toast(r.following ? T('Following {0}. You’ll find it and its new chapters in Comics.', d.series.title) : T('Stopped following {0}.', d.series.title));
          data && (loadedAt = 0);
        } catch (e) { toast(e.message); }
        s.busy = false; if (sheet === s) s.render();
      },
    }, svg('bookmark'), h('span', { class: 'mg-follow-label' }, d.following ? T('Following') : T('Follow')));
    const latestBtn = newest && (!start || newest.id !== start.chapterId) && h('button', { type: 'button', class: 'mg-link mg-newest', onclick: () => openReader(newest.id, d.series) }, T('Newest: {0}', shortName(newest.name)), ' →');
    const link = d.series.url && h('a', { class: 'icon-btn', href: d.series.url, target: '_blank', rel: 'noopener noreferrer', title: T('Open on {0}', d.series.source), 'aria-label': T('Open on {0}', d.series.source) }, svg('out'));
    return h('div', { class: 'mg-actions mg-s-actions' },
      readBtn,
      progress || latestBtn ? h('div', { class: 'mg-s-sub' }, progress, latestBtn) : null,
      h('div', { class: 'mg-s-row' }, thumbs(s), follow, 'caches' in window ? offlineButton(d) : null, link));
  }

  // Offline: chapters from your place on (pages and all) kept on this device; sw.js answers from them when there's
  // no connection, and the offline page lists them by series. The Offline chip opens a picker: how many, roughly how
  // big, how much room the phone has, and remove read/all. There's no Lilin-side cap: the browser's own storage
  // quota is the limit (most of the free space on Chrome/Android and Safari 17+, 10 GB on Firefox).
  const OFFLINE = 'lilin-reading-v1', OFF_KEY = 'lilin:offline:comics';
  const CH_BYTES = 9e6; // a chapter measured 6-13 MB through Lilin (12-16, 14 series, manga and manhwa alike)
  const chN = (n) => (n === 1 ? T('1 chapter') : T('{0} chapters', n));
  function keptComics() { try { return JSON.parse(localStorage.getItem(OFF_KEY)) || {}; } catch { return {}; } }
  const keptOf = (seriesId) => Object.entries(keptComics()).filter(([, x]) => x.seriesId === seriesId);
  // What a chapter probably weighs: the average of what this device already saved, else the measured one.
  function chapterBytes() {
    const sized = Object.values(keptComics()).filter((x) => x.bytes > 0);
    return sized.length >= 3 ? sized.reduce((a, x) => a + x.bytes, 0) / sized.length : CH_BYTES;
  }
  function size(bytes) {
    const gb = bytes / 1e9;
    if (gb >= 1) return `${gb.toLocaleString(locale, { maximumFractionDigits: gb < 10 ? 1 : 0 })} GB`;
    return `${Math.max(1, Math.round(bytes / 1e6)).toLocaleString(locale)} MB`;
  }
  // Safari (not the Home Screen app) wipes a site's saved data after seven days without a visit.
  const safariTab = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    ? !(navigator.standalone || matchMedia('(display-mode: standalone)').matches) : false;
  // Chapters from your place on (oldest first) that aren't on this device yet.
  function unsaved(d) {
    const list = d.chapters.slice().reverse();
    const from = d.resume?.chapterId ?? d.first?.chapterId;
    const at = Math.max(0, list.findIndex((c) => c.id === from));
    const kept = keptComics();
    return list.slice(at).filter((c) => !kept[c.id]);
  }

  // The card and series page share one save, even if the sheet closes or switches source.
  const saving = new Map();
  const saveCount = (job) => `${Math.min(job.done + 1, job.of)}/${job.of}`;
  // How far the whole job is, 0–100, counted in pages so it keeps moving inside a long chapter.
  const savePart = (job) => Math.min(100, ((job.done + job.part) / job.of) * 100);
  const saveWord = (job) => (job.stop ? T('Stopping') : T('Saving'));
  function saveStatus(id) {
    const job = saving.get(id);
    return h('span', { class: 'mg-save-status', role: 'status' },
      ...(job ? [h('i', { class: 'mg-save-spin', 'aria-hidden': 'true' }), h('span', { class: 'mg-save-text' }, `${saveWord(job)} ${saveCount(job)}`)] : []));
  }
  // Moves a running save along in place: a redrawn button would start its spinner and fill over each time.
  function moveSave(id) {
    const job = saving.get(id);
    if (!job) return;
    const btn = sheet?.data?.series.id === id ? sheet.el.querySelector('.mg-offline.mg-busy') : null;
    if (btn) {
      btn.style.setProperty('--mg-save', `${savePart(job)}%`);
      btn.classList.toggle('is-stopping', job.stop);
      btn.setAttribute('aria-label', saveAria(job));
      btn.querySelector('.mg-save-label').textContent = saveWord(job);
      btn.querySelector('.mg-save-count').textContent = saveCount(job);
    }
    for (const text of root.querySelectorAll(`[data-mg-series="${id}"] .mg-save-text`)) {
      const now = `${saveWord(job)} ${saveCount(job)}`;
      if (text.textContent !== now) text.textContent = now; // a live region: only speak when it changed
    }
  }
  const saveAria = (job) => `${T('Saving {0} of {1}', Math.min(job.done + 1, job.of), job.of)}. ${job.stop ? T('Stopping') : T('Stop saving')}`;
  const stopSave = (id, job) => { job.stop = true; moveSave(id); };
  function offlineButton(d) {
    const job = saving.get(d.series.id);
    if (job) return h('button', {
      type: 'button', class: `chip mg-offline mg-busy${job.stop ? ' is-stopping' : ''}`, title: T('Stop saving'),
      'aria-label': saveAria(job), style: `--mg-save: ${savePart(job)}%`,
      onclick: () => stopSave(d.series.id, job),
    }, h('i', { class: 'mg-save-fill', 'aria-hidden': 'true' }),
    h('i', { class: 'mg-save-spin stop', 'aria-hidden': 'true' }),
    h('span', { class: 'mg-save-sync', 'aria-hidden': 'true' }, ...['l', 'w'].map((c) => h('i', { class: c }))), // PHASE LOCK draws this one (phase.css)
    h('span', { class: 'mg-save-words' }, h('span', { class: 'mg-save-label' }, saveWord(job)),
      h('span', { class: `mg-save-count${job.of >= 100 ? ' long' : ''}` }, saveCount(job))));
    const kept = keptOf(d.series.id).length;
    return h('button', { type: 'button', class: `chip mg-offline${kept ? ' on' : ''}`, title: T('Keep chapters on this device'), 'aria-haspopup': 'menu', onclick: (e) => offlineMenu(e.currentTarget, d) },
      svg(kept ? 'check' : 'disk'), kept ? T('{0} saved', kept) : T('Offline'));
  }
  function refreshOffline(id) {
    if (sheet?.data?.series.id === id) {
      if (saving.has(id)) {
        if (sheet.el.querySelector('.mg-offline.mg-busy')) moveSave(id);
        else sheet.el.querySelector('.mg-offline')?.replaceWith(offlineButton(sheet.data));
      }
      else sheet.render(); // update saved marks on the chapter list and progress bar too
    }
    for (const card of root.querySelectorAll(`[data-mg-series="${id}"]`)) {
      if (saving.has(id) && card.querySelector('.mg-save-text')) moveSave(id);
      else card.querySelector('.mg-save-status')?.replaceWith(saveStatus(id));
      if (contMenuEl?.el.classList.contains('mg-cm-card') && card.contains(contMenuEl.btn)) {
        const count = contMenuEl.el.querySelector('.mg-cm-two small');
        if (count && saving.has(id)) count.textContent = saveCount(saving.get(id));
        else closeContMenu();
      }
    }
  }
  function offlineMenu(btn, d) {
    const mine = keptOf(d.series.id);
    const bytes = mine.reduce((a, [, x]) => a + (x.bytes || 0), 0);
    const readIds = mine.filter(([id]) => d.chapters.find((c) => c.id === Number(id))?.read?.done).map(([id]) => id);
    const left = unsaved(d);
    const per = chapterBytes();
    const counts = [5, 10, 25].filter((n) => n < left.length);
    if (left.length && left.length <= 400) counts.push(left.length);
    else if (left.length > 400) counts.push(100);
    const pickLabel = (n) => (n === left.length && n > 1 ? T('All {0} left', n) : n === 1 ? T('The next chapter') : T('Next {0} chapters', n));
    const room = h('span', {}, '\u00a0'); // filled in below; holds its line so the menu doesn't grow under the finger
    const foot = h('div', { class: 'mg-cm-foot' }, room);
    const el = popMenu(btn, T('Keep on this device'), [
      h('div', { class: 'mg-cm-head' }, h('b', {}, T('Keep on this device')),
        h('small', {}, mine.length ? `${T('{0} saved', mine.length)}${bytes ? ` · ${size(bytes)}` : ''}` : T('Read without a connection, from your place on'))),
      ...(counts.length
        ? counts.map((n) => menuItem('disk', pickLabel(n), () => keepOffline(d, n), `~${size(n * per)}`))
        : [h('p', { class: 'mg-cm-note' }, T('Everything from your place on is saved.'))]),
      mine.length ? h('hr', { class: 'mg-cm-sep' }) : null,
      readIds.length ? menuItem('check', T('Remove read chapters'), () => dropOffline(d, readIds), String(readIds.length)) : null,
      mine.length ? menuItem('trash', T('Remove all from this device'), () => dropOffline(d)) : null,
      foot,
    ].filter(Boolean), 'mg-cm-off');
    if (!el) return;
    // How much room there is: the browser's quota for Lilin minus what it already uses.
    const est = navigator.storage?.estimate?.();
    if (!est) room.remove();
    else est.then(({ usage = 0, quota = 0 }) => {
      if (quota) room.textContent = T('Lilin uses {0} here · {1} free', size(usage), size(Math.max(0, quota - usage)));
      else room.remove();
    }).catch(() => room.remove());
    if (safariTab()) foot.append(h('span', { class: 'mg-cm-warn' }, T('Safari clears these after 7 days away. Add Lilin to your Home Screen to keep them.')));
  }

  async function keepOffline(d, n) {
    const id = d.series.id;
    const pick = unsaved(d).slice(0, n);
    if (!pick.length) return;
    try {
      const { usage = 0, quota = 0 } = (await navigator.storage?.estimate?.()) || {};
      if (quota && quota - usage < pick.length * chapterBytes() * 1.1) {
        toast(T('Not enough room on this device. Remove some saved chapters or pick fewer.'));
        return;
      }
    } catch {}
    // Ask the browser to keep them when the phone runs low on space (Chrome grants this to installed apps).
    navigator.storage?.persist?.().catch(() => {});
    // The worker that hands saved chapters out without a connection: on a first visit it may not be there yet.
    navigator.serviceWorker?.register('/sw.js', { scope: '/' }).catch(() => {});
    if (saving.has(id)) return;
    const job = { done: 0, part: 0, of: pick.length, stop: false }; // part: how much of the current chapter is in
    saving.set(id, job);
    refreshOffline(id);
    let saved = 0;
    try {
      const c = await caches.open(OFFLINE);
      // One picture of hundreds failing (a blip on the line, a busy source) ended the whole save: each gets two more goes.
      const put = async (url, tries = 2) => {
        try {
          const r = await fetch(url, { credentials: 'same-origin', ...(url.includes('/page/') ? { headers: { accept: 'image/webp,image/*,*/*' } } : {}) }); // the light pages, as the reader gets them
          if (!r.ok) throw Object.assign(new Error(r.statusText), { status: r.status });
          await c.put(url, r.clone());
          return r;
        } catch (e) {
          if (!tries || job.stop || e?.name === 'QuotaExceededError' || (e.status && e.status < 500)) throw e;
          await new Promise((ok) => setTimeout(ok, tries > 1 ? 1000 : 3000));
          return put(url, tries - 1);
        }
      };
      await put(`/api/manga/cover/${d.series.id}`).catch(() => {});
      for (const chap of pick) {
        if (job.stop) break;
        let bytes = 0;
        try {
          const j = await (await put(`/api/manga/chapter/${chap.id}`)).json();
          for (let i = 0; i < j.pages.length; i += 4) {
            const got = await Promise.all(j.pages.slice(i, i + 4).map(async (u) => {
              const r = await put(u);
              job.part += 1 / j.pages.length;
              moveSave(id);
              return Number(r.headers.get('content-length')) || (await r.blob()).size;
            }));
            bytes += got.reduce((a, b) => a + b, 0);
          }
          const all = keptComics();
          all[chap.id] = { series: d.series.title, seriesId: d.series.id, kind: d.series.kind || null, name: chap.name, num: chap.number ?? null,
            pages: j.pages.length, bytes, cover: `/api/manga/cover/${d.series.id}`, at: Date.now() };
          localStorage.setItem(OFF_KEY, JSON.stringify(all));
        } catch (e) {
          await uncache([String(chap.id)]); // no half chapters left behind
          throw e;
        }
        saved++;
        job.done++;
        job.part = 0;
        if (job.done < job.of) refreshOffline(id);
      }
      toast(saved < pick.length
        ? T('Stopped: {0} of {1} on this device.', chN(saved), d.series.title)
        : T('{0} of {1} on this device now.', chN(saved), d.series.title));
    } catch (e) {
      toast(offlineSaveError(e, d, chN(saved), saved));
    } finally {
      saving.delete(id);
      refreshOffline(id);
    }
  }
  async function uncache(ids) {
    try {
      const c = await caches.open(OFFLINE);
      // A chapter that came from another copy has that copy's page addresses: the saved chapter lists them.
      const pages = new Set();
      for (const id of ids) for (const u of (await c.match(`/api/manga/chapter/${id}`).then((r) => r?.json()).catch(() => null))?.pages || []) pages.add(u);
      for (const req of await c.keys()) {
        const p = new URL(req.url).pathname;
        if (pages.has(p) || ids.some((id) => p === `/api/manga/chapter/${id}` || p.startsWith(`/api/manga/page/${id}/`))) await c.delete(req);
      }
    } catch {}
  }
  async function dropOffline(d, only = null) {
    const mine = keptOf(d.series.id).map(([id]) => id);
    const ids = only || mine;
    await uncache(ids);
    if (ids.length === mine.length) caches.open(OFFLINE).then((c) => c.delete(`/api/manga/cover/${d.series.id}`)).catch(() => {});
    const all = keptComics();
    for (const id of ids) delete all[id];
    localStorage.setItem(OFF_KEY, JSON.stringify(all));
    toast(T('Removed {0} from this device.', chN(ids.length)));
    refreshOffline(d.series.id);
  }

  function chapterList(s) {
    const d = s.data;
    const q = s.filter.trim().toLowerCase();
    let list = s.sortNew ? d.chapters : d.chapters.slice().reverse();
    if (q) list = list.filter((c) => c.name.toLowerCase().includes(q) || (c.number != null && String(c.number) === q));
    const LIMIT = 120;
    s.usualGroup = usualGroup(d.chapters);
    const tiles = chapterView(s) === 'grid';
    const shown = s.showAll || q ? list : list.slice(0, tiles ? 600 : LIMIT);
    const saved = keptComics(); // read once, not once per tile
    const filter = h('input', { type: 'search', class: 'mg-ch-filter', placeholder: T('Find a chapter'), value: s.filter, 'aria-label': T('Find a chapter'), inputmode: 'search' });
    filter.addEventListener('input', () => { s.filter = filter.value; const pos = filter.selectionStart; s.render(); const f = s.el.querySelector('.mg-ch-filter'); f?.focus(); f?.setSelectionRange(pos, pos); });
    const ask = s.ask && h('div', { class: 'mg-ask', role: 'status' },
      h('span', {}, T('Also mark the {0} chapters before it as read?', s.ask.ids.length)),
      h('button', { type: 'button', class: 'btn-primary mg-small', onclick: () => { const ids = s.ask.ids; s.ask = null; markRead(s, ids, true); } }, T('Mark them')),
      h('button', { type: 'button', class: 'chip mg-small', onclick: () => { s.ask = null; s.render(); } }, T('No')));
    return h('section', { class: 'mg-chapters' },
      h('div', { class: 'mg-ch-head' },
        h('h3', { class: 'mg-h3' }, T('Chapters'), h('span', { class: 'mg-count' }, String(d.chapters.length))),
        filter,
        h('button', { type: 'button', class: 'icon-btn', title: s.sortNew ? T('Newest first') : T('Oldest first'), 'aria-label': s.sortNew ? T('Newest first') : T('Oldest first'), onclick: () => { s.sortNew = !s.sortNew; s.render(); } }, svg('sort')),
        h('button', { type: 'button', class: 'icon-btn', title: tiles ? T('Show as a list') : T('Show as tiles'), 'aria-label': tiles ? T('Show as a list') : T('Show as tiles'),
          onclick: () => { try { localStorage.setItem(VIEW_KEY, tiles ? 'list' : 'grid'); } catch {} s.render(); } }, svg(tiles ? 'list' : 'grid')),
        d.chapters.length ? h('button', { type: 'button', class: 'icon-btn mg-epub-btn', 'aria-pressed': String(Boolean(s.epub)), title: T('Download for an e-reader (EPUB)'), 'aria-label': T('Download for an e-reader (EPUB)'), onclick: () => { s.epub = s.epub ? null : epubDefaults(s); s.render(); } }, svg('ereader')) : null),
      chapterStrip(s),
      s.epub ? epubPanel(s) : null,
      ask,
      !d.chapters.length ? h('p', { class: 'mg-note' }, T('This source has no chapters for it yet.'))
        : !shown.length ? h('p', { class: 'mg-note', role: 'status' }, T('No chapter matches “{0}”.', s.filter.trim()))
        : tiles ? h('ol', { class: 'mg-tiles' }, shown.map((c) => chapterTile(s, c, saved)))
          : h('ol', { class: 'mg-ch-list' }, shown.map((c) => chapterRow(s, c))),
      !s.showAll && !q && list.length > (tiles ? 600 : LIMIT) ? h('button', { type: 'button', class: 'chip mg-more', onclick: () => { s.showAll = true; s.render(); } }, T('Show all {0} chapters', list.length)) : null);
  }

  // Download for an e-reader: a run of chapters as one EPUB, made by the server while it downloads (src/manga-epub.js).
  const EPUB_MAX = 30;
  function epubDefaults(s) {
    const list = s.data.chapters.slice().reverse();
    const at = Math.max(0, list.findIndex((c) => c.id === (s.data.resume?.chapterId ?? s.data.first?.chapterId)));
    return { from: list[at].id, to: list[Math.min(list.length - 1, at + 9)].id };
  }
  function epubPanel(s) {
    const list = s.data.chapters.slice().reverse();
    const e = s.epub;
    const idx = (id) => Math.max(0, list.findIndex((c) => c.id === id));
    let i = idx(e.from), j = idx(e.to);
    if (j < i) j = i;
    if (j - i >= EPUB_MAX) j = i + EPUB_MAX - 1;
    e.from = list[i].id; e.to = list[j].id;
    const ready = e.ready?.run === `${e.from}-${e.to}` ? e.ready.href : null; // iPhone home-screen app: checked, Safari can have it
    const pick = (value, lo, hi, set) => h('select', { class: 'mg-epub-pick', onchange: (ev) => { set(Number(ev.target.value)); s.render(); } },
      list.slice(lo, hi + 1).map((c) => h('option', { value: String(c.id), selected: c.id === value }, shortName(c.name))));
    const n = j - i + 1;
    return h('div', { class: 'mg-epub', role: 'group', 'aria-label': T('Download for an e-reader (EPUB)') },
      h('span', { class: 'mg-epub-label' }, T('EPUB for an e-reader')),
      h('label', { class: 'mg-epub-range' }, T('From'), pick(e.from, 0, list.length - 1, (v) => { e.from = v; const k = idx(v); if (idx(e.to) < k) e.to = v; else if (idx(e.to) - k >= EPUB_MAX) e.to = list[k + EPUB_MAX - 1].id; })),
      h('label', { class: 'mg-epub-range' }, T('to'), pick(e.to, i, Math.min(list.length - 1, i + EPUB_MAX - 1), (v) => { e.to = v; })),
      ready ? h('a', { class: 'btn-primary mg-small', href: ready }, T('Download in Safari')) : h('button', {
        type: 'button', class: 'btn-primary mg-small', disabled: Boolean(e.busy),
        onclick: async () => {
          const run = `${e.from}-${e.to}`, url = `/api/manga/epub?from=${e.from}&to=${e.to}`;
          e.busy = true; s.render();
          try {
            const checked = await api(`${url}&check=1`);
            // The iPhone home-screen app can't download. iOS only opens Safari for a link you tap, so the button becomes one.
            const href = safariLink(checked.saveUrl);
            if (href) e.ready = { run, href };
            else {
              const a = h('a', { href: url, download: '' });
              document.body.append(a); a.click(); a.remove();
              toast(n === 1 ? T('Making the EPUB. It downloads as it’s made.') : T('Making the EPUB ({0} chapters). It downloads as it’s made, this takes a minute.', n));
            }
          } catch (err) { toast(err.message); }
          e.busy = false; if (sheet === s) s.render();
        },
      }, e.busy ? T('Checking…') : n === 1 ? T('Download') : T('Download {0} chapters', n)));
  }

  // Sources fill the group field with placeholders ("Unknown", "N/A"…); only show real scanlation groups.
  const realGroup = (g) => Boolean(g) && !/^\s*(unknown|n\/?a|none|null|undefined|-+|\?+)\s*$/i.test(g);

  // The group nearly every chapter has ("official" on all 40) is noise on each row: only the odd ones say theirs.
  function usualGroup(list) {
    const n = new Map();
    for (const c of list) if (realGroup(c.scanlator)) n.set(c.scanlator, (n.get(c.scanlator) || 0) + 1);
    const [g, k] = [...n].sort((a, b) => b[1] - a[1])[0] || [];
    return g && k >= list.length * 0.7 ? g : null;
  }

  // Tiles: a grid of numbered squares fits a whole series on one screen. The default for every series; the button
  // next to sort switches to the list (with titles and dates), remembered for every series.
  const VIEW_KEY = 'lilin:manga:chview2';
  function chapterView() {
    let pick = null;
    try { pick = localStorage.getItem(VIEW_KEY); } catch {}
    return pick === 'list' ? 'list' : 'grid';
  }
  function chapterTile(s, c, saved) {
    const r = c.read;
    const here = s.data.resume?.chapterId === c.id;
    const n0 = c.number != null && c.number >= 0 ? String(c.number) : (chapterLabel(c.name).match(/[\d.]+/) || [shortName(c.name)])[0];
    const num = c.vol != null ? `${c.vol}·${n0}` : n0; // a series numbered per volume: "2·1" is volume 2, chapter 1
    const kept = saved[c.id];
    const part = r && !r.done && r.pages ? Math.round(((r.page + 1) / r.pages) * 100) : 0;
    const word = !/^[\d.·]+$/.test(num); // "Oneshot", "Extra": smaller, so it fits the square
    return h('li', { class: `mg-tile${r?.done ? ' done' : r ? ' part' : ''}${here ? ' here' : ''}${kept ? ' kept' : ''}${word ? ' word' : ''}`, 'data-ch': String(c.id) },
      h('button', { type: 'button', title: [c.name, c.date ? when(c.date) : null].filter(Boolean).join(' · '), 'aria-label': c.name, onclick: () => openReader(c.id, s.data.series) },
        num, part ? h('i', { style: `width:${part}%` }) : null));
  }

  function chapterRow(s, c) {
    const r = c.read;
    const state = r?.done ? 'done' : r ? 'part' : '';
    const here = s.data.resume?.chapterId === c.id;
    return h('li', { class: `mg-ch ${state}${here ? ' here' : ''}`, 'data-ch': String(c.id) },
      h('button', { type: 'button', class: 'mg-ch-open', onclick: () => openReader(c.id, s.data.series) },
        h('span', { class: 'mg-ch-name' }, chapterLabel(c.name)),
        h('span', { class: 'mg-ch-meta' },
          c.date ? h('time', {}, when(c.date)) : null,
          realGroup(c.scanlator) && c.scanlator !== s.usualGroup ? h('span', { class: 'mg-ch-grp', title: c.scanlator }, c.scanlator) : null,
          c.downloaded ? h('span', { class: 'mg-dl', title: T('On the server') }, svg('disk')) : null,
          r && !r.done && r.pages ? h('span', { class: 'mg-ch-pg' }, T('page {0} of {1}', r.page + 1, r.pages)) : null)),
      h('button', {
        type: 'button', class: 'mg-ch-mark', 'aria-pressed': String(Boolean(r?.done)),
        title: r?.done ? T('Mark as unread') : T('Mark as read'), 'aria-label': r?.done ? T('Mark as unread') : T('Mark as read'),
        onclick: () => {
          const done = !r?.done;
          s.ask = null;
          if (done) {
            const oldest = s.data.chapters.slice().reverse();
            const i = oldest.findIndex((x) => x.id === c.id);
            const before = oldest.slice(0, i).filter((x) => !x.read?.done).map((x) => x.id);
            if (before.length) s.ask = { ids: before };
          }
          markRead(s, [c.id], done);
        },
      }, svg('check')));
  }

  async function markRead(s, ids, done) {
    const d = s.data;
    const now = Date.now();
    for (const c of d.chapters) if (ids.includes(c.id)) c.read = done ? { ...(c.read || { page: 0, pages: 0 }), done: true, at: now } : null;
    s.render();
    try { await api('/api/manga/mark', jsonPost({ mangaId: d.series.id, chapterIds: ids, done })); loadedAt = 0; await loadSheet(s); }
    catch (e) { toast(e.message); loadSheet(s); }
  }

  // ---------- the reader ----------
  function openReader(chapterId, series) {
    if (reader) { reader.go(chapterId); return; }
    const el = h('div', { class: 'mg-reader', tabindex: '-1', role: 'dialog', 'aria-modal': 'true', 'aria-label': series?.title || T('Reader') });
    document.body.append(el);
    const refocus = takeFocus(el);
    document.documentElement.classList.add('mg-lock');
    const r = createReader({ el, series, newcomer: shelfSize() != null && shelfSize() < 3, onOpen: (id, s) => rememberOpen({ chapterId: id, series: s }), onStyle: () => { if (active && !query) render(); }, onClose: (saving, last) => {
      el.remove(); reader = null; rememberOpen(null); refocus();
      if (!sheet) document.documentElement.classList.remove('mg-lock');
      loadedAt = 0;
      // Continue reading shows where you just left off straight away, then the server's word once the save is in
      // (reloading before it lands would bring back the old place).
      if (last) placeOnShelf(last);
      if (active && !query && !covered()) render(); else stale = true;
      Promise.resolve(saving).catch(() => {}).finally(() => {
        if (sheet) loadSheet(sheet);
        if (active && !query) load(true);
      });
    } });
    reader = r;
    pushOverlay(() => { if (reader === r) r.close(); });
    r.go(chapterId);
  }

  // The chapter open in this tab, so a refresh (or the phone dropping the page) comes back to it.
  const OPEN_KEY = 'lilin:manga:open';
  function rememberOpen(v) { try { if (v) sessionStorage.setItem(OPEN_KEY, JSON.stringify(v)); else sessionStorage.removeItem(OPEN_KEY); } catch {} }
  function reopen() {
    let v = null;
    try { v = JSON.parse(sessionStorage.getItem(OPEN_KEY) || 'null'); } catch {}
    if (v?.chapterId && !reader) openReader(v.chapterId, v.series || null);
  }

  function createReader({ el, series: hint, newcomer = false, onClose, onOpen = () => {}, onStyle = () => {} }) {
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
          : h('p', { class: 'mg-r-caught' }, T('No newer chapters yet.')),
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

  return {
    setActive(on) {
      active = on;
      if (!on) { if (list) { list = null; listIO?.disconnect(); stale = true; } return; }
      if (stale || !root?.firstChild || Date.now() - drawnAt > 600000) render(); // "2 h ago" lines stay roughly right
      load();
      loadDiscover();
      if (pendingImport && !imp) openImport(); // opened by the Send to Lilin bookmark
      else reopen();
    },
    // The app's search box while this tab shows: '' goes back to the front page.
    search(q) {
      q = String(q || '').trim();
      if (!q) { if (query || results) { query = ''; results = null; searching = false; if (active) render(); } return; }
      runSearch(q);
    },
    // Search's Go to / a link from elsewhere: the series sheet for a Suwayomi id.
    openSeries: (id) => openSeries({ id, title: '', cover: `/api/manga/cover/${id}`, recent: [] }),
  };
}
