// Books: the reader (books.js opens it). One chapter at a time, either turned like pages (tap the sides or swipe;
// two pages side by side on a wide screen) or scrolled. Around the text:
// - Select a word (press and hold on a phone, double-click on a computer): its meaning from Wiktionary (and the
//   Swedish word for an English one when Lilin is in Swedish), Highlight, Note, Who's this? for a name (its first
//   mention, never past where you are), Read aloud from here, Copy.
// - Highlights and notes are saved per person (src/reading.js); a note can be shared with friends who have the book,
//   and theirs show up in the text once you get to the chapter. Friends' places show as dots on the progress line.
// - Minutes left in the chapter (and the book), from how fast *you* read; "Where you left off" after a few days away.
// - Read aloud with the device's own voices, the sentence lit up as it's read, a speed and a sleep timer.
// - Text: size, Literata / Atkinson Hyperlegible / OpenDyslexic (self-hosted, the same on every device), spacing,
//   margins (they cap the line length), justified, indented or spaced paragraphs, dark / black / Lilin / sepia / white
//   paper, warm light (strength, start time), brightness, page-turn animation; for all books or just this one.
// - Your place is the chapter plus a character offset into its text, so it survives other screens, fonts and devices.
//   A book is Finished only when you page through to the end or press Finished, never after a jump; any jump
//   (contents, search, a link, a bookmark) leaves a "Back to where you were" chip for ten seconds.
// - Search in the book, bookmarks (tap the top-right corner, or B), footnotes in a pop-up, keyboard keys
//   (Space, arrows, PageUp/PageDown, T contents, A text, L listen, / search, B bookmark, Esc).
// Time spent reading (and listening) goes to /api/reading/time (streaks and the year in books on the Books tab).
import { T, locale } from './i18n.js';
import { chapterPositions, contentsItems, contentsKinds, firstSection, lastSection } from './book-contents.js';
import { parseDecls, safeStyle, typeset } from './book-style.js';
import { foldText } from './book-text.js';
import { duration, localDay, openingAt, readingAgain } from './reading-time.js';
import { offline } from './books-offline.js';
import { scrollMode } from './motion.js';
export { duration, localDay, readingAgain };

const SVG = {
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>',
  list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.5" cy="6.5" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="17.5" r="1" fill="currentColor"/></svg>',
  type: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 18.5 8 6l4.5 12.5M5.2 14h5.6M14.5 18.5l3-8 3 8M15.4 16h4.2"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  ears: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3.5" y="14" width="4" height="6.5" rx="1.6"/><rect x="16.5" y="14" width="4" height="6.5" rx="1.6"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 5v14l11-7z" fill="currentColor" stroke="none"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" stroke="none"/></svg>',
  rew: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 6 5 12l6 6M19 6l-6 6 6 6"/></svg>',
  fwd: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m13 6 6 6-6 6M5 6l6 6-6 6"/></svg>',
  moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  note: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5h14v11l-4 4H5z"/><path d="M15 19.5v-4h4"/></svg>',
  who: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5c1-3.5 3.8-5 7-5s6 1.5 7 5"/></svg>',
  copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5"/></svg>',
  book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/></svg>',
  mark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5h10v17l-5-4-5 4z"/></svg>',
  flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 21V4.5M5.5 4.5h11l-2.5 4 2.5 4h-11"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="9" r="3"/><circle cx="16.5" cy="9.5" r="2.5"/><path d="M2.5 19c.8-3 3-4.5 5.5-4.5s4.7 1.5 5.5 4.5M14 14.6c.8-.4 1.6-.6 2.5-.6 2.2 0 4 1.3 5 4"/></svg>',
};
const svg = (name, cls = 'bk-ico') => { const s = document.createElement('span'); s.className = cls; s.innerHTML = SVG[name]; return s; };

// ---------- pure helpers (tests/books.test.mjs) ----------

// WCAG contrast of two [r, g, b] colours (1-21).
export function contrastOf(a, b) {
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
// Any CSS colour → [r, g, b] (the browser parses it on a 1-px canvas), null when it can't.
let colorCanvas = null;
function rgbOf(css) {
  if (!css || typeof document === 'undefined') return null;
  try {
    colorCanvas ||= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    colorCanvas.clearRect(0, 0, 1, 1); colorCanvas.fillStyle = '#000'; colorCanvas.fillStyle = css; colorCanvas.fillRect(0, 0, 1, 1);
    const d = colorCanvas.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2]];
  } catch { return null; }
}

export const FONT_MIN = 14, FONT_MAX = 30;
export const THEMES = ['dark', 'black', 'lilin', 'sepia', 'light'];
export const PARAS = ['indent', 'spaced'];
export const TURNS = ['slide', 'fade', 'none'];
export const FOOTS = ['chapter', 'book', 'booktime', 'page'];
export const WARM_FROM = [17, 18, 19, 20, 21, 22, 23];
export const FACES = ['serif', 'sans', 'dyslexic'];
export const MODES = ['pages', 'scroll'];
export const LEADS = ['tight', 'normal', 'loose'];
export const MARGINS = ['narrow', 'normal', 'wide'];
export const WARMS = ['off', 'auto', 'on'];
export const RATES = [0.8, 1, 1.15, 1.3, 1.5, 1.75, 2];
export const SLEEPS = [0, 5, 15, 30, 45, 60, -1]; // minutes; -1 = at the end of the chapter
const one = (list, v, dflt) => (list.includes(v) ? v : dflt);
const step = (v, lo, hi, dflt, by = 0.05) => { const x = Number(v); return Number.isFinite(x) ? Math.round(Math.max(lo, Math.min(hi, x)) / by) * by : dflt; };
export function cleanPrefs(p, { theme = 'dark' } = {}) {
  const o = p && typeof p === 'object' ? p : {};
  return {
    size: Math.max(FONT_MIN, Math.min(FONT_MAX, Math.round(Number(o.size) || 19))),
    face: one(FACES, o.face, 'serif'),
    theme: one(THEMES, o.theme, theme),
    mode: one(MODES, o.mode, 'pages'),
    lead: one(LEADS, o.lead, 'normal'),
    margin: one(MARGINS, o.margin, 'normal'),
    justify: Boolean(o.justify),
    warm: one(WARMS, o.warm, 'auto'),
    rate: one(RATES, Number(o.rate), 1),
    voice: typeof o.voice === 'string' ? o.voice.slice(0, 200) : '',
    para: one(PARAS, o.para, 'indent'),
    turn: one(TURNS, o.turn, 'slide'),
    foot: one(FOOTS, o.foot, 'chapter'),
    warmFrom: one(WARM_FROM, Number(o.warmFrom), 20),
    warmPower: Math.round(step(o.warmPower, 0.1, 1, 0.5) * 100) / 100,
    dim: Math.round(step(o.dim, 0, 0.7, 0) * 100) / 100,
  };
}
// "Microsoft Geo Online (Natural) - English (United Kingdom)" → "Geo"; "Google UK English Female" stays readable.
export const voiceName = (name) => String(name || '').replace(/^(Microsoft|Apple|Google)\s+/i, '').replace(/\s*\(.*$/, '').replace(/\s+-\s+.*$/, '')
  .replace(/\s+Online$/i, '').trim() || String(name || '');
// "1" / "iv" as a contents label → "Chapter 1" / "Chapter IV" (the bare number reads like a page number).
export const chapterLabelOf = (label) => (/^\s*(\d{1,3}|[ivxlcdm]{1,7})\.?\s*$/i.test(String(label || '')) ? T('Chapter {0}', String(label).trim().replace(/\.$/, '').toUpperCase()) : String(label || ''));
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
// Reading speed: a new sample (words a minute) folded into the old one; silly samples (skimming, a nap) are dropped.
export const WPM_DEFAULT = 230;
export function nextWpm(old, sample) {
  const o = Number(old) > 0 ? Number(old) : WPM_DEFAULT;
  if (!(sample >= 60 && sample <= 1000)) return o;
  return Math.round(o * 0.85 + sample * 0.15);
}
// "12 min left": words still to read at this speed, in whole minutes (0 = under a minute).
export function minutesLeft(words, pos, wpm) {
  const w = Math.max(0, Number(words) || 0) * (1 - Math.max(0, Math.min(1, Number(pos) || 0)));
  return Math.floor(w / Math.max(60, Number(wpm) || WPM_DEFAULT));
}
// Warm light in the evening: from 20:00 (or the hour picked) to 06:00.
export const warmHour = (d = new Date(), from = 20) => d.getHours() >= from || d.getHours() < 6;
// A chapter's text → sentences [start, end) (for read aloud). Intl.Segmenter where there is one, else full stops.
export function sentencesOf(text, lang = 'en') {
  const out = [];
  const s = String(text || '');
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    try {
      for (const seg of new Intl.Segmenter(lang, { granularity: 'sentence' }).segment(s)) {
        if (seg.segment.trim()) out.push([seg.index, seg.index + seg.segment.length]);
      }
      return out;
    } catch { /* unknown language: below */ }
  }
  const re = /[^.!?…]+(?:[.!?…]+["'”’)\]]*|$)\s*/g;
  let m;
  while ((m = re.exec(s)) && m[0]) { if (m[0].trim()) out.push([m.index, m.index + m[0].length]); }
  return out;
}
// Search matching, the same folding as the server's (book-text.js).
export { foldText };
// text → [start, end) of the index-th match of q (whitespace runs count as one space, like the server's snippets);
// the last match when there are fewer (the server and the page can split a paragraph differently).
export function findMatch(text, q, index = 0) {
  let flat = '';
  const map = [];
  for (let k = 0; k < text.length; k++) {
    if (/\s/.test(text[k])) { if (flat.endsWith(' ')) continue; flat += ' '; } else flat += text[k];
    map.push(k);
  }
  const folded = foldText(flat), want = foldText(q).trim().replace(/\s+/g, ' ');
  if (!want) return null;
  let at = -1, last = -1, from = 0;
  for (let k = 0; (at = folded.indexOf(want, from)) >= 0; k++) { last = at; if (k === index) break; from = at + want.length; }
  const hit = at >= 0 ? at : last;
  return hit < 0 ? null : [map[hit], map[hit + want.length - 1] + 1];
}
// "lilin" → is this one name (Who's this?): one word, capital first letter, letters only.
export const looksLikeName = (w) => /^\p{Lu}[\p{L}'’-]{1,40}$/u.test(String(w || '').trim());
// 'eng' / 'en-GB' / 'sv' → 'en' / 'sv' (Speech and Intl want two letters).
const ISO3 = { eng: 'en', swe: 'sv', spa: 'es', ger: 'de', deu: 'de', fre: 'fr', fra: 'fr', ita: 'it', por: 'pt', dut: 'nl', nld: 'nl', nor: 'nb', nob: 'nb', dan: 'da', fin: 'fi', pol: 'pl', rus: 'ru', ukr: 'uk', tur: 'tr', ara: 'ar', jpn: 'ja', chi: 'zh', zho: 'zh', kor: 'ko' };
export const lang2 = (l) => { const s = String(l || '').toLowerCase().split(/[-_]/)[0]; return /^[a-z]{2}$/.test(s) ? s : ISO3[s] || 'en'; };

// Chapter HTML → nodes that are safe in the page: only plain book markup survives (no scripts, stylesheets, classes,
// forms or event handlers), ids are prefixed so they can't clash with Lilin's, pictures come from the book's API.
const KEEP = new Set(['p', 'div', 'span', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'em', 'i', 'strong', 'b', 'u', 's', 'sub', 'sup', 'small', 'big',
  'blockquote', 'q', 'cite', 'pre', 'code', 'tt', 'kbd', 'samp', 'var', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'a', 'img', 'figure', 'figcaption',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'col', 'colgroup', 'section', 'article', 'aside', 'header', 'footer', 'abbr',
  'ruby', 'rt', 'rp', 'mark', 'del', 'ins', 'time', 'address', 'center', 'font']);
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'option', 'link', 'meta', 'base',
  'audio', 'video', 'source', 'track', 'canvas', 'template', 'noscript', 'title', 'head', 'frame', 'frameset', 'applet', 'dialog', 'portal']);
const RENAME = { center: 'div', font: 'span', section: 'div', article: 'div', aside: 'div', header: 'div', footer: 'div', big: 'span', tt: 'code', mark: 'span' };
export function sanitizeChapter(doc, html, { base = '', resUrl = (p) => p } = {}) {
  const src = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
  const out = doc.createDocumentFragment();
  const copy = (node, into) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === 3) { into.append(doc.createTextNode(n.nodeValue)); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.localName.toLowerCase().replace(/^.*:/, '');
      if (DROP.has(tag)) continue;
      // (a contents page's page-number list and landmarks, which the book itself keeps out of sight)
      if (n.hasAttribute('hidden') && n.closest('nav')) continue;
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
      // EPUB 3 semantics the reader uses (footnotes, notes): only plain words survive.
      const et = n.getAttribute('epub:type') || n.getAttribute('role');
      if (et) { const words = et.toLowerCase().replace(/doc-/g, '').split(/\s+/).filter((w) => /^(noteref|footnote|endnote|endnotes|footnotes|rearnote|rearnotes|note)$/.test(w)); if (words.length) el.dataset.epubType = words.join(' '); }
      // The book's own look (the server turned its classes into a style): only what book-style.js allows stays.
      // a blank line book-clean.js put between sections (an empty <p> has no height of its own)
      if (n.hasAttribute('data-gap') && tag === 'p') el.dataset.gap = '';
      // a speech in a play and the speaker's name in it, marked by book-clean.js
      if (n.hasAttribute('data-speech') && tag === 'p') el.dataset.speech = '';
      if (n.hasAttribute('data-who') && tag === 'span') el.dataset.who = '';
      const look = n.getAttribute('style');
      if (tag === 'center') el.style.textAlign = 'center';
      if (look && look.length < 2000) { const safe = safeStyle(parseDecls(look)); if (safe) el.setAttribute('style', safe); }
      if (tag === 'img') {
        const r = resolveHref(base, n.getAttribute('src'));
        if (!r) continue;
        el.src = resUrl(r.path);
        el.loading = 'lazy';
        el.decoding = 'async';
        if (!el.hasAttribute('alt')) el.alt = '';
        // Its room on the page until it has loaded (books.css [data-wait]); a size set by the book itself does that already.
        const wh = /^(\d{1,5})x(\d{1,5})$/.exec(n.getAttribute('data-wh') || '');
        if (wh && +wh[1] && +wh[2] && !/(?:^|;)\s*(?:width|height)\s*:/.test(el.getAttribute('style') || '')) { el.dataset.wait = ''; el.style.setProperty('--w', wh[1]); el.style.setProperty('--r', String(wh[1] / wh[2])); }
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
const WPM_KEY = 'lilin:books:wpm';
const TIP_KEY = 'lilin:books:tip'; // told once how pages turn
const SHARE_KEY = 'lilin:books:share-notes';
const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
// Prefers a light screen and never picked a theme: white paper to start with.
const schemeTheme = () => { try { return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; } catch { return 'dark'; } };
const parse = (k) => { try { return JSON.parse(ls.get(k)); } catch { return null; } };
const bookKey = (id) => `${PREFS_KEY}:book:${id}`;
// All books' settings, or this book's own when it has them ("This book only").
export const loadPrefs = (bookId = null) => cleanPrefs((bookId != null && parse(bookKey(bookId))) || parse(PREFS_KEY), { theme: schemeTheme() });
const ownPrefs = (bookId) => bookId != null && Boolean(parse(bookKey(bookId)));
const HL_COLORS = ['yellow', 'green', 'blue', 'pink'];
// a screen reader says which colour (four buttons all called "Highlight" said nothing)
const colorName = (c) => ({ yellow: T('Yellow'), green: T('Green'), blue: T('Blue'), pink: T('Pink') }[c] || c);
const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, dd, dt, figcaption, td, th, pre, caption';
const DAY = 86400000;

// ---------- the reader ----------

// el: the overlay (books.js made it); book: { id, title, authors, format }; at: { chapter, pos, frag } to open at.
export function createReader(el, book, at, { h, api: request, jsonPost, toast, closeTopOverlay, pushOverlay = null, onClose, onPdf = null, keptFirst = false, ahead = null, newcomer = false }) {
  const api = offline().api(request, { keptFirst }); // without a connection: the saved copy, and changes wait their turn
  let bookOnly = ownPrefs(book.id); // "This book only": the settings live under this book
  let prefs = loadPrefs(book.id);
  const savePrefs = (p) => ls.set(bookOnly ? bookKey(book.id) : PREFS_KEY, JSON.stringify(p));
  let d = null;              // /api/books/:id (chapters, contents, progress)
  let chapterMap = null;
  let n = 0;                 // the chapter on screen
  let ch = null;             // its /chapter answer
  let panel = null;          // 'toc' | 'marks' | 'type' | null
  let saveTimer = null, lastSaved = '', closed = false, lastY = 0, pin = null;
  let spread = 0, spreads = 1, stride = 0, perView = 1; // pages: the one showing, how many, how far apart
  let words = 0;             // in this chapter
  let listOnly = false;      // this part of the book is its contents page and nothing else
  let wpm = Number(ls.get(WPM_KEY)) || WPM_DEFAULT;
  let shownAt = Date.now();  // when this page (or scroll spot) came up, for the reading speed
  let marks = { mine: [], shared: [], ahead: 0, readers: [] };
  let back = null, backTimer = null; // a jump's way back: { chapter, offset, label }
  let here = null;           // the character offset at the top of the page (kept up to date)
  // The reader's own place: the first character of the page they turned (or scrolled, or jumped) to. A relayout (the
  // phone turned, Safari's address bar showing or hiding, a font change, a picture loading) shows this same character
  // again and leaves it alone. Taking the new page's first character instead fell back a page on every relayout: a
  // phone turned sideways and back lost a page each time.
  let anchor = null;
  let finishedNow = false;   // marked Finished in this sitting
  let walked = false;        // came into this chapter by turning forward (counts toward Finished)
  let scrolledDown = 0;      // scroll mode: how far the reader scrolled down by hand in this chapter
  let quietUntil = 0;        // scroll mode: scrolls the reader caused itself (a jump, a restore) don't count
  let bookmarksList = [];
  let searchState = { q: '', results: null, more: false, busy: false };
  let recapShown = false;
  let peeking = false;       // opened at a highlight to look at it: your own place stays until you turn a page there
  let lastSend = null;       // the last save of the place on its way (books.js waits for it before it asks for places)
  const cache = new Map();   // chapter answers by number (the next one is fetched ahead)
  const lang = () => lang2(d?.language || book.language || 'en');
  const isPages = () => prefs.mode === 'pages';

  const body = h('div', { class: 'bk-r-body', tabindex: '-1' });
  const frame = h('div', { class: 'bk-r-frame-pages' });
  const page = h('article', { class: 'bk-page', lang: book.language || null });
  const foot = h('div', { class: 'bk-r-foot' });
  const pctBar = h('i');
  const pctEl = h('div', { class: 'bk-r-pct' }, pctBar);
  const status = h('div', { class: 'bk-r-status', 'aria-live': 'off' });
  const titleEl = h('div', { class: 'bk-r-title' }, h('b', {}, book.title || ''), h('span', {}, ''));
  const ttsBtn = h('button', { type: 'button', class: 'bk-r-btn', 'aria-label': T('Read aloud (L)'), title: T('Read aloud (L)'), onclick: () => (tts.on ? ttsStop() : ttsStart()) }, svg('ears'));
  const barEl = h('div', { class: 'bk-r-bar' },
    h('button', { type: 'button', class: 'bk-r-btn', 'aria-label': T('Close'), onclick: () => leaveReader() }, svg('back')),
    titleEl,
    h('button', { type: 'button', class: 'bk-r-btn', 'aria-label': T('Search in the book (/)'), title: T('Search in the book (/)'), onclick: () => togglePanel('search') }, svg('search')),
    ttsBtn,
    h('button', { type: 'button', class: 'bk-r-btn', 'aria-label': T('Contents, bookmarks and highlights (T)'), title: T('Contents, bookmarks and highlights (T)'), onclick: () => togglePanel('toc') }, svg('list')),
    h('button', { type: 'button', class: 'bk-r-btn', 'aria-label': T('Text and theme (A)'), title: T('Text and theme (A)'), onclick: () => togglePanel('type') }, svg('type')));
  const panelEl = h('div', { class: 'bk-r-panel', hidden: true });
  panelEl.setAttribute('role', 'dialog');
  const pop = h('div', { class: 'bk-pop', hidden: true, role: 'dialog', 'aria-label': T('Selection') });
  const ttsEl = h('div', { class: 'bk-tts', hidden: true });
  const backEl = h('div', { class: 'bk-r-return', hidden: true });
  const aheadEl = h('div', { class: 'bk-r-ahead', hidden: true, role: 'status' });
  // Bookmarks: the ribbon on a bookmarked page, and the corner you tap to add or take one away.
  const ribbon = h('button', { type: 'button', class: 'bk-ribbon', 'aria-label': T('Bookmark this page (B)'), 'aria-pressed': 'false', title: T('Bookmark this page (B)'), onclick: () => toggleBookmark() }, svg('mark'));
  const dimEl = h('div', { class: 'bk-dim', 'aria-hidden': 'true' });
  frame.append(page);
  el.append(barEl, body, ribbon, status, backEl, aheadEl, ttsEl, panelEl, pop, pctEl, dimEl);

  // ---------- look ----------
  const apply = () => {
    el.dataset.theme = prefs.theme;
    el.dataset.face = prefs.face;
    el.dataset.mode = prefs.mode;
    el.dataset.lead = prefs.lead;
    el.dataset.margin = prefs.margin;
    el.dataset.para = prefs.para;
    el.classList.toggle('is-justified', prefs.justify);
    el.style.setProperty('--bk-size', `${prefs.size}px`);
    el.style.setProperty('--bk-warm', String(prefs.warmPower));
    dimEl.style.opacity = String(prefs.dim);
    preloadFace();
    warmNow();
    tintBars();
    if (isPages()) { if (page.parentNode !== frame) frame.append(page); if (frame.parentNode !== body) body.replaceChildren(frame); }
    else if (page.parentNode !== body) { body.replaceChildren(page, foot); }
  };
  // Safari tints its bars (and the strip round the notch) with theme-color: the paper's colour while a book is open.
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  const themeWas = themeMeta?.content;
  const tintBars = () => {
    const cs = getComputedStyle(el);
    const bg = cs.getPropertyValue('--bk-bg').trim();
    if (themeMeta && bg) themeMeta.content = bg;
    // Text on the accent (Next chapter, Finished, the selected tab): black or white, whichever reads. The dark papers take
    // the design's own accent, which is a light green in PHASE LOCK: white on it was 1.6:1.
    const acc = rgbOf(cs.getPropertyValue('--bk-accent').trim());
    if (acc) el.style.setProperty('--bk-on-accent', contrastOf(acc, [255, 255, 255]) >= contrastOf(acc, [20, 17, 20]) ? '#fff' : '#141114');
  };
  const warmNow = () => el.classList.toggle('is-warm', prefs.warm === 'on' || (prefs.warm === 'auto' && warmHour(new Date(), prefs.warmFrom)));
  // The font in use, fetched first so the text doesn't jump when it arrives (font-display: swap does the rest).
  const FACE_FILES = { serif: '/fonts/literata-normal-latin.woff2', sans: '/fonts/atkinson-hyperlegible-normal-400-latin.woff2', dyslexic: '/fonts/opendyslexic-400.woff2' };
  const preloadFace = () => {
    const href = FACE_FILES[prefs.face];
    if (!href || document.head.querySelector(`link[rel="preload"][href="${href}"]`)) return;
    document.head.append(Object.assign(document.createElement('link'), { rel: 'preload', as: 'font', type: 'font/woff2', href, crossOrigin: 'anonymous' }));
  };
  const warmTimer = setInterval(warmNow, 5 * 60000);
  apply();

  // ---------- where we are ----------
  const sizes = () => (d?.chapters || []).map((c) => c.size || 1);
  const posNow = () => {
    if (isPages()) return spreads > 1 ? spread / (spreads - 1) : 1;
    const max = body.scrollHeight - body.clientHeight;
    return max > 0 ? Math.max(0, Math.min(1, body.scrollTop / max)) : 1;
  };
  // The book ends before a Gutenberg licence: "The end" and 100 % come there, and paging stops there.
  const isLast = () => n === lastSection(d);
  const canNext = () => !isLast() && n < d.chapters.length - 1;
  const pctNow = () => { const end = lastSection(d); return n > end ? 100 : percentOf(sizes().slice(0, end + 1), n, posNow()); };

  // ---------- the exact spot: characters into the chapter's text ----------
  // Offsets count the same text highlights do (textNodes: the book's words, none of Lilin's own bits), so a spot is
  // the same words on a phone, a laptop and a wide screen, at any font size.
  // Scroll mode: the text starts under the top bar (taller under a notch), or under the notch alone while the bars
  // are hidden. A line whose bottom is within 15 px of that edge counts as already read.
  const safeTop = () => Math.max(0, parseFloat(getComputedStyle(barEl).paddingTop) - 6 || 0);
  const topEdge = () => (el.classList.contains('bars-hidden') ? safeTop() : barEl.offsetHeight || 57);
  const topLine = () => topEdge() + 15;
  const spreadAt = (box, fr) => Math.max(0, Math.min(spreads - 1, Math.floor((box.left - fr.left + spread * stride + 2) / stride)));
  // The box of the character at o, or of the next one that has a box (spaces between paragraphs have none).
  function charBox(nodes, o) {
    let total = 0;
    for (let k = 0; k < nodes.length; k++) {
      const len = nodes[k].nodeValue.length;
      if (o >= total + len) { total += len; continue; }
      const r = document.createRange();
      for (let j = k, c = o - total, tries = 0; j < nodes.length && tries < 400; j++, c = 0) {
        const v = nodes[j].nodeValue;
        for (; c < v.length && tries < 400; c++, tries++) {
          if (/\s/.test(v[c])) continue;
          r.setStart(nodes[j], c); r.setEnd(nodes[j], c + 1);
          const b = r.getClientRects()[0];
          if (b && (b.width || b.height)) return b;
        }
      }
      return null;
    }
    return null;
  }
  // The first character on the page (pages) or under the top bar (scroll).
  function visibleOffset() {
    if (!ch) return 0;
    const nodes = textNodes();
    const total = nodes.reduce((a, t) => a + t.nodeValue.length, 0);
    if (!total) return 0;
    const fr = (isPages() ? frame : body).getBoundingClientRect();
    const before = (o) => { const b = charBox(nodes, o); return !b || (isPages() ? spreadAt(b, fr) < spread : b.bottom <= fr.top + topLine()); };
    let lo = 0, hi = total;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (before(mid)) lo = mid + 1; else hi = mid; }
    return lo >= total ? null : lo; // null: past the text (the end screen): the 0-1 position stands in
  }
  // Turns to (or scrolls to) the page with character o on it. False when the text isn't there.
  function showOffset(o) {
    if (o == null || !ch) return false;
    const b = charBox(textNodes(), o);
    if (!b) return false;
    if (isPages()) { spread = spreadAt(b, frame.getBoundingClientRect()); place(false, false); }
    else { quietUntil = Date.now() + 400; body.scrollTop += b.top - body.getBoundingClientRect().top - topEdge() - 4; } // the line before ends under the edge
    here = o; anchor = o;
    return true;
  }
  let hereTimer = null;
  // moved: the reader went somewhere (a turn, a scroll by hand, a jump), so the place is the page's first character now
  const markHere = (later = false, moved = true) => {
    clearTimeout(hereTimer);
    const mark = () => { here = visibleOffset(); if (moved) anchor = here; drawRibbon(); };
    if (later) hereTimer = setTimeout(mark, 160); else mark();
  };
  // The place to save and come back to: the anchor while it's still on the page in view, else the page's first character.
  function placeNow() {
    const v = visibleOffset();
    if (anchor == null || v == null || anchor < v || !ch) return v;
    const b = charBox(textNodes(), anchor);
    if (!b) return v;
    const fr = (isPages() ? frame : body).getBoundingClientRect();
    return (isPages() ? spreadAt(b, fr) === spread : b.top < fr.bottom - 20) ? anchor : v;
  }

  function save(now = false, { finished = false } = {}) {
    if (!d || !ch) return;
    clearTimeout(saveTimer);
    const go = () => {
      const pos = Math.round(posNow() * 1000) / 1000;
      const offset = placeNow();
      const key = `${n}:${offset}:${finished}`;
      if (key === lastSaved) return;
      lastSaved = key;
      try { sessionStorage.setItem('lilin:books:open', JSON.stringify({ id: book.id, chapter: n, pos, offset })); } catch {}
      if (peeking && !finished) return;
      sendPlace({ chapter: n, pos, offset, percent: pctNow(), ...(finished ? { finished: true } : {}) });
    };
    if (now) go(); else saveTimer = setTimeout(go, 1500);
  }
  // Offline (a train, a tunnel), the place can't be sent: it waits on this device and goes once the connection is
  // back, or the next time the book opens here (unless a newer place came from another device meanwhile).
  // base: the place's `at` as this device last loaded or saved it. A save on an older base (this phone left open on
  // chapter 3 while the laptop read on to chapter 9) is refused by the server, which answers with the newer place: that
  // becomes an offer to go there, never a jump under someone's eyes. Either way its `at` is the next base, so reading on
  // here saves from then on.
  let base = null;
  const sent = []; // the last places this device sent (a refusal naming one of them is our own earlier save racing)
  const placeKey = (q) => `${q?.chapter}:${q?.offset ?? ''}`;
  function sendPlace(p) {
    sent.push(placeKey(p)); if (sent.length > 6) sent.shift();
    // Kept here first, let go once Lilin has it: closing the app before the answer comes (or a connection that only
    // hangs) loses nothing. A newer place kept meanwhile stays (`raw`).
    const raw = offline().keepPlace(book.id, p, base);
    return lastSend = api(`/api/books/${book.id}/progress`, { ...jsonPost({ ...p, ...(base != null ? { base } : {}) }), keepalive: true })
      .then((r) => {
        offline().forgetPlace(book.id, raw);
        if (Number.isFinite(r?.at)) base = Math.max(base ?? 0, r.at);
        if (r?.stale && r.progress) {
          if (sent.includes(placeKey(r.progress))) { if (!closed && ch) { lastSaved = ''; save(true); } } // our own: send this place again
          else if (!closed) offerAhead(r.progress);
        }
        if (r?.shelved && !closed) toast(T('Added to your library'));
      })
      // refused (the book is gone), not unreachable, signed out or a server error: those wait here and go later
      .catch((e) => { if (e?.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status)) offline().forgetPlace(book.id, raw); });
  }
  // "You read further on another device": a chip under the bar for half a minute, Go there or ×.
  let aheadTimer = null;
  function offerAhead(q) {
    if (!d || !Number.isInteger(q.chapter) || q.done) return;
    if (tip) { tip = false; hideAhead(); }
    const num = chapterMap?.bySection[q.chapter];
    const where = `${num != null ? T('Ch {0}', num) : chapterLabelOf(chapterName(q.chapter))} · ${T('{0} % of the book', Math.round(q.percent || 0))}`;
    clearTimeout(aheadTimer);
    aheadEl.replaceChildren(
      h('button', { type: 'button', class: 'chip', onclick: () => { hideAhead(); rememberPlace(); go(q.chapter, { offset: Number.isInteger(q.offset) ? q.offset : null, pos: q.pos || 0, jumped: true }); } },
        T('You read further on another device ({0}). Go there', where)),
      h('button', { type: 'button', class: 'bk-r-btn', 'aria-label': T('Dismiss'), onclick: () => hideAhead() }, svg('x')));
    aheadEl.hidden = false;
    // it stays out of an open panel's way (books.css), so its half minute starts when the panel closes
    const wait = () => { aheadTimer = panel ? setTimeout(wait, 1000) : setTimeout(() => (panel ? wait() : hideAhead()), 30000); };
    wait();
  }
  function hideAhead() { clearTimeout(aheadTimer); aheadEl.hidden = true; aheadEl.classList.remove('is-tip'); aheadEl.replaceChildren(); }
  // The first book on a new account: once the bar slides away nothing on the page says how to get it back. Goes when
  // they bring the bar back, after a few turns, or with its ×, and never comes again.
  let tip = false, tipTurns = 0;
  function showTip() {
    if (!newcomer || !isPages() || ls.get(TIP_KEY) || !aheadEl.hidden) return;
    const mouse = matchMedia('(hover: hover) and (pointer: fine)').matches;
    aheadEl.replaceChildren(
      h('p', { class: 'bk-r-tip' }, mouse ? T('Click the sides or use the arrow keys to turn pages. Click the middle to show or hide the menu.') : T('Tap the sides to turn pages. Tap the middle to show or hide the menu.')),
      h('button', { type: 'button', class: 'bk-r-btn', 'aria-label': T('Dismiss'), onclick: () => dropTip() }, svg('x')));
    aheadEl.hidden = false;
    aheadEl.classList.add('is-tip'); // at the foot: a book's first page has its title at the top
    tip = true;
  }
  function dropTip() { if (!tip) return; tip = false; ls.set(TIP_KEY, '1'); hideAhead(); }
  const unsent = () => offline().placeOf(book.id);
  const plainPlace = ({ t, u, base: _, ...p }) => p;
  const onOnline = () => {
    if (closed) return;
    const u = unsent();
    if (u) sendPlace(plainPlace(u));
    if (retry) retry();
  };
  window.addEventListener('online', onOnline);
  // Finished: only from paging (or scrolling) through the end of the last chapter, or the Finished button.
  function markFinished() {
    if (finishedNow || d?.progress?.done) return;
    finishedNow = true;
    save(true, { finished: true });
    toast(T('Finished. {0} is in your books for {1}.', d?.title || book.title, new Date().getFullYear()));
  }
  const atEnd = () => Boolean(d && ch && isLast() && page.querySelector('.bk-done') && (isPages() ? spread === spreads - 1 : body.scrollTop >= body.scrollHeight - body.clientHeight - 8));

  // The line at the bottom: tap it for minutes left in the chapter, % of the book, time left in the book or the page.
  function footText() {
    const pos = posNow();
    if (isLast() && pos >= 0.999) return T('The end');
    // nobody reads a contents page for minutes: only which page of it this is, when it has more than one
    if (listOnly && !['book', 'page'].includes(prefs.foot)) return isPages() && spreads > 1 ? T('{0} of {1}', spread + 1, spreads) : '';
    const left = minutesLeft(words, pos, wpm);
    const chLeft = left < 1 ? T('Under a minute left in the chapter') : T('{0} min left in the chapter', left);
    const pageOf = isPages() ? T('Page {0} of {1}', spread + 1, spreads) : T('{0} % of the chapter', Math.round(pos * 100));
    if (prefs.foot === 'book') return T('{0} % of the book', Math.round(pctNow()));
    if (prefs.foot === 'booktime') { const m = bookMinutesLeft(); return m == null ? chLeft : m < 1 ? T('Almost done') : T('{0} left in the book', duration(m)); }
    if (prefs.foot === 'page') return pageOf;
    return isPages() ? `${chLeft} · ${T('{0} of {1}', spread + 1, spreads)}` : chLeft;
  }
  let said = null; // the line as it stands
  function drawStatus() {
    if (!ch || !d) { status.replaceChildren(); said = null; return; }
    const text = footText(), label = chapterLabelOf(chapterLabel());
    pctBar.style.width = `${pctNow()}%`;
    if (said === `${label}\n${text}` && status.firstChild) return; // (asked on every scroll step: the same line stays)
    said = `${label}\n${text}`;
    status.style.visibility = text || isPages() ? '' : 'hidden'; // (scrolling, the line is a box of its own: no empty one)
    status.replaceChildren(
      h('span', { class: 'bk-r-st-l' }, label),
      text ? h('button', { type: 'button', class: 'bk-r-st-r', title: T('Tap to switch: chapter, book, time left, page'), 'aria-label': `${text}. ${T('Tap to switch: chapter, book, time left, page')}`,
        onclick: () => { prefs = cleanPrefs({ ...prefs, foot: FOOTS[(FOOTS.indexOf(prefs.foot) + 1) % FOOTS.length] }); savePrefs(prefs); drawStatus(); } }, text) : '');
  }
  // Minutes left in the whole book at your pace (null before the chapter's words are counted).
  function bookMinutesLeft() {
    if (!d || !ch || !words || listOnly) return null; // (a contents page's few words would make a five-hour book last minutes)
    const s = sizes();
    const size = s[n] || 1;
    const after = s.slice(n + 1, lastSection(d) + 1).reduce((a, b) => a + b, 0) + size * (1 - posNow());
    return (after * (words / size)) / wpm;
  }
  // A picture with no words before the first named part: the cover.
  const isCover = () => n === 0 && !words && Boolean(page.querySelector('img'));
  const chapterLabel = () => ch?.title || (isCover() ? T('Cover') : null) || d?.chapters[n]?.title || (d?.contents || []).filter((t) => t.chapter <= n).at(-1)?.label || T('Part {0} of {1}', n + 1, d?.chapters.length || 1);

  // Reading speed and time: a page read at a believable pace teaches the speed; time counts while someone's
  // actually here (a page turn, a scroll or the voice in the last 2 minutes).
  let lastActive = Date.now(), activeSecs = 0;
  const touched = () => { lastActive = Date.now(); };
  function learnSpeed(fraction) {
    const dt = Date.now() - shownAt;
    shownAt = Date.now();
    const w = words * fraction;
    if (w < 25 || dt < 4000 || dt > 10 * 60000 || tts.on) return;
    wpm = nextWpm(wpm, w / (dt / 60000));
    ls.set(WPM_KEY, String(wpm));
  }
  const tick = setInterval(() => {
    if (document.visibilityState === 'visible' && (Date.now() - lastActive < 120000 || (tts.on && !tts.paused))) activeSecs += 5;
    if (activeSecs >= 60) flushTime();
  }, 5000);
  function flushTime(leaving = false) {
    if (!activeSecs) return;
    const secs = activeSecs; activeSecs = 0;
    api('/api/reading/time', { ...jsonPost({ kind: 'book', id: book.id, secs, day: localDay() }), keepalive: leaving }).catch(() => {});
  }

  // Verse, one line per <br> (poems, plays, songs, letters' addresses): each line becomes its own box with a hanging
  // indent, so a line too long for a phone wraps in under itself instead of looking like the next line.
  function markVerse() {
    for (const el of page.querySelectorAll('p, td, div, blockquote, dd')) {
      if (el.closest('[data-ui], pre, [data-toc], [data-toc-box]') || el.dataset.lines != null) continue;
      const kids = [...el.childNodes].filter((x) => !(x.nodeType === 3 && !x.nodeValue.trim()));
      if (kids.length < 3) continue;
      // lines already in their own spans (Standard Ebooks, Gutenberg poems): <span>line</span><br/>…
      const spans = kids.filter((x) => x.nodeType === 1 && x.localName === 'span');
      if (spans.length >= 2 && kids.every((x) => x.nodeType === 1 && /^(span|br|a)$/.test(x.localName))
        && el.querySelectorAll('br').length >= spans.length - 1 && spans.every((x) => x.textContent.length <= 140)) { el.dataset.lines = 'spans'; continue; }
      // lines as plain text between <br>s: each run goes in its own span
      const brs = kids.filter((x) => x.nodeType === 1 && x.localName === 'br').length;
      if (brs < 2 || kids.some((x) => x.nodeType === 1 && /^(p|div|table|ul|ol|blockquote|h\d|img|figure)$/.test(x.localName))) continue;
      const runs = [[]];
      for (const x of [...el.childNodes]) { if (x.nodeType === 1 && x.localName === 'br') runs.push([]); else runs.at(-1).push(x); }
      const texts = runs.map((r) => r.map((x) => x.textContent).join('').trim()).filter(Boolean);
      if (texts.length < 3 || texts.reduce((a, t) => a + t.length, 0) / texts.length > 90) continue;
      lineUp(el);
    }
  }
  // the runs between <br>s → one span each (an empty run between two <br>s is a stanza break: a blank line)
  function lineUp(el, pre = false) {
    const runs = [[]];
    for (const x of [...el.childNodes]) { if (x.nodeType === 1 && x.localName === 'br') runs.push([]); else runs.at(-1).push(x); }
    const has = (r) => r.some((x) => x.textContent.trim() || (x.nodeType === 1 && x.localName === 'img'));
    while (runs.length && !has(runs[0])) runs.shift();
    while (runs.length && !has(runs.at(-1))) runs.pop();
    el.replaceChildren(...runs.map((r) => { const sp = document.createElement('span'); sp.className = 'bk-line'; sp.append(...r); if (!has(r)) sp.dataset.blank = ''; return sp; }));
    el.dataset.lines = pre ? 'pre' : 'text';
  }

  // Empty paragraphs, line breaks and page-break boxes after a chapter's last words (Word exports end on a dozen of them)
  // only push the end screen a screen further down, or onto a blank page: they go. Only trailing ones, so every
  // character before them keeps its offset (places, highlights, bookmarks).
  function trimEnd(box) {
    for (let x = box.lastChild; x;) {
      const prev = x.previousSibling;
      if (x.nodeType === 3) { if (x.nodeValue.trim()) return; x.remove(); }
      else if (x.nodeType === 1) {
        if (x.matches('img, svg, hr, table, video') || x.querySelector('img, svg, hr, table, video')) return;
        if (x.textContent.replace(/[\s\u00a0\u200b]/g, '')) { trimEnd(x); return; } // words inside: trim its own end
        x.remove();
      } else x.remove();
      x = prev;
    }
  }

  // How far right (in the unscrolled page) the last visible thing sits: the last letter, picture or end screen.
  function lastInk() {
    const left = page.getBoundingClientRect().left;
    const done = page.querySelector('.bk-done');
    if (done) return done.getBoundingClientRect().left - left + 1;
    const rg = document.createRange();
    for (let x = page.lastChild; x;) {
      if (x.nodeType === 1 && (x.hasAttribute('data-ui') || x.classList.contains('bk-endmark'))) { x = prevNode(x); continue; }
      if (x.nodeType === 3 && x.nodeValue.trim()) {
        rg.selectNodeContents(x);
        const rs = [...rg.getClientRects()].filter((r) => r.width || r.height);
        if (rs.length) return rs.at(-1).left - left + 1;
      } else if (x.nodeType === 1 && /^(img|svg|hr|video|canvas|iframe)$/.test(x.localName)) {
        const r = x.getBoundingClientRect();
        if (r.width || r.height) return r.left - left + 1;
      }
      x = x.nodeType === 1 && x.lastChild ? x.lastChild : prevNode(x);
    }
    return 0;
  }
  const prevNode = (x) => { while (x && x !== page) { if (x.previousSibling) return x.previousSibling; x = x.parentNode; } return null; };

  // A heading with a word longer than the column ("INTRODUCTION." set huge, on a phone) shrinks until the word fits,
  // instead of breaking mid-word.
  function fitHeadings() {
    for (const hd of page.querySelectorAll('h1, h2, h3, h4')) {
      if (hd.dataset.fs0 != null) hd.style.fontSize = hd.dataset.fs0;
      if (hd.scrollWidth <= hd.clientWidth + 1) continue;
      if (hd.dataset.fs0 == null) hd.dataset.fs0 = hd.style.fontSize;
      const fs = parseFloat(getComputedStyle(hd).fontSize);
      hd.style.fontSize = `${Math.max(fs * 0.55, Math.floor(fs * hd.clientWidth / hd.scrollWidth * 0.97))}px`;
    }
  }

  // A table wider than the column gets smaller type and tighter cells; one that still doesn't fit (a dozen columns of
  // figures) scrolls sideways on its own instead of dragging the page along or running off it.
  function fitTables() {
    // (a contents page set as a table is rows by now: a scroll box can't break across pages, so its last chapters were cut off)
    for (const t of page.querySelectorAll('table:not(.bk-script, [data-toc-box])')) {
      if (t.parentElement.closest('table')) continue;
      t.classList.remove('bk-tight', 'bk-wide');
      const room = () => { const box = t.parentElement, s = getComputedStyle(box); return Math.min(box.clientWidth || Infinity, isPages() && ch ? (frame.clientWidth - (perView - 1) * (parseFloat(page.style.columnGap) || 0)) / perView : page.clientWidth) - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) + 1; };
      if (t.offsetWidth <= room()) continue;
      t.classList.add('bk-tight');
      if (t.offsetWidth > room()) t.classList.add('bk-wide');
    }
  }

  // Line art and formulas drawn in dark ink on a see-through background vanish on a dark page: such a picture gets
  // data-ink="dark" and the dark themes turn it light (books.css). Grey line art printed on white paper (a chapter
  // number in a circle, a heading drawn as a picture, a diagram) would sit on a dark page as a white box: its paper
  // is made see-through (paperToInk) and it's treated the same. Photos (colour, or grey without a white page round
  // them) are left alone.
  function inkOf(img) {
    try {
      const N = 32;
      const c = document.createElement('canvas'); c.width = c.height = N;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, 0, 0, N, N);
      const px = x.getImageData(0, 0, N, N).data;
      let clear = 0, ink = 0, dark = 0, white = 0, grey = 0, edge = 0, edgeWhite = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] < 24) { clear++; continue; }
        ink++;
        const lum = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
        if (lum < 90) dark++;
        if (lum > 232) white++;
        if (Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]) < 28) grey++;
        const p = i / 4, cx = p % N, cy = (p / N) | 0;
        if (cx === 0 || cy === 0 || cx === N - 1 || cy === N - 1) { edge++; if (lum > 232) edgeWhite++; }
      }
      if (clear >= N * N * 0.3 && ink && dark >= ink * 0.6) img.dataset.ink = 'dark';
      else if (!clear && grey >= ink * 0.97 && white >= ink * 0.5 && edgeWhite >= edge * 0.9) paperToInk(img);
    } catch { /* a picture from elsewhere can't be read: leave it */ }
  }
  // grey on white → black ink on nothing (how dark a pixel is becomes how opaque): no white box on sepia or a dark
  // page, and the dark themes turn the ink light like any other line art
  function paperToInk(img) {
    const w = img.naturalWidth, hh = img.naturalHeight;
    if (!w || !hh || w * hh > 4e6) return;
    const c = document.createElement('canvas'); c.width = w; c.height = hh;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, w, hh), px = d.data;
    for (let i = 0; i < px.length; i += 4) {
      const lum = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
      px[i + 3] = Math.max(0, Math.min(255, Math.round((255 - lum) * 1.08)));
      px[i] = px[i + 1] = px[i + 2] = 0;
    }
    x.putImageData(d, 0, 0);
    img.dataset.ink = 'dark';
    img.src = c.toDataURL('image/png');
  }

  // Some files set all their running text at 1.33em or 0.8em (sized for their own base, or a span wrapped round every
  // paragraph): the size picked in Text would be off by that much. The size most of the chapter's words are set in
  // becomes the picked size; headings, notes and epigraphs keep their size relative to it.
  function fitTextSize() {
    const base = parseFloat(getComputedStyle(page).fontSize) || 16;
    const weight = new Map(); let total = 0;
    for (const p of page.querySelectorAll('p')) {
      if (p.closest('[data-ui], table, blockquote, aside, figure')) continue;
      const len = p.textContent.trim().length;
      if (len < 40) continue;
      const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      let t = w.nextNode(); while (t && !t.nodeValue.trim()) t = w.nextNode();
      if (!t) continue;
      const r = Math.round(parseFloat(getComputedStyle(t.parentElement).fontSize) / base * 50) / 50;
      weight.set(r, (weight.get(r) || 0) + len); total += len;
    }
    let mode = 1, most = 0;
    for (const [r, n] of weight) if (n > most) { most = n; mode = r; }
    // Front matter and notes some files set at 0.6em stay readable: never under 0.8 of the picked size.
    // (a letter or a caption of several lines a little more: long small print tires on a phone)
    const least = (p) => ((p.closest('p') || p).textContent.trim().length >= 160 ? 0.88 : 0.8);
    const floor = () => { for (const p of page.querySelectorAll('p[style*="font-size"], p span[style*="font-size"]')) if (!p.closest('sup, sub, [data-ui]') && p.textContent.trim().length >= 12 && parseFloat(getComputedStyle(p).fontSize) < base * (least(p) - 0.01) && !/super|sub/.test(p.style.verticalAlign)) p.style.fontSize = `${Math.round(base * least(p) / (parseFloat(getComputedStyle(p.parentElement).fontSize) || base) * 1000) / 1000}em`; };
    if (!(total >= 400 && most >= total * 0.5 && Math.abs(mode - 1) > 0.06 && mode > 0.4 && mode < 2.5)) { floor(); return; }
    // one wrapper scales it all (headings and margins keep their proportions); the page's own measure is untouched
    const flow = h('div', { class: 'bk-flow' });
    flow.style.fontSize = `${(100 / mode).toFixed(2)}%`;
    flow.append(...[...page.childNodes].filter((x) => !(x.nodeType === 1 && x.hasAttribute('data-ui'))));
    page.prepend(flow);
    floor();
  }

  // ---------- pages ----------
  // The chapter in columns the size of the frame; a spread is perView columns (2 on a wide, landscape screen).
  // Set before a chapter's text goes in, too: put in first, all of it was laid out twice.
  function columns() {
    // Two pages side by side on a wide, landscape screen; each one's line stays within the Margins setting's measure.
    const wide = body.clientWidth >= 900 && body.clientWidth > body.clientHeight * 1.15;
    el.classList.toggle('is-spread', wide);
    const W = frame.clientWidth, H = frame.clientHeight;
    if (!W || !H) return false;
    perView = wide ? 2 : 1;
    const gap = perView === 2 ? Math.round(Math.min(96, W * 0.07)) : Math.round(Math.max(40, W * 0.1));
    page.style.setProperty('--bk-ph', `${H}px`);
    page.style.columnCount = String(perView);
    page.style.columnGap = `${gap}px`;
    page.style.width = `${W}px`;
    page.style.height = `${H}px`;
    stride = W + gap;
    return true;
  }
  function layout(keep = null) {
    if (!isPages() || !ch || !columns()) return;
    fitHeadings();
    fitTables();
    // The last page is the one holding the chapter's last words or picture (or the end screen). Counting from a mark
    // after the text was off by one both ways: a page short when the last lines began a new column (Frankenstein's
    // farewell), a blank page extra when only trailing space spilled over (The Martian).
    const x = lastInk();
    spreads = Math.max(1, Math.floor(Math.max(0, x) / stride) + 1);
    if (keep != null) spread = Math.max(0, Math.min(spreads - 1, Math.round(keep * (spreads - 1))));
    spread = Math.max(0, Math.min(spreads - 1, spread));
    place(false, false);
  }
  const still = () => prefs.turn === 'none' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  function place(animate = true, moved = true) {
    const how = animate && !still() ? prefs.turn : 'none';
    if (how === 'fade') {
      // Fade: the page dims, moves while it's out, and comes back.
      page.style.transition = 'opacity .12s ease-out';
      page.style.opacity = '0';
      clearTimeout(place.t);
      place.t = setTimeout(() => { page.style.transition = 'none'; page.style.transform = `translateX(${-spread * stride}px)`; void page.offsetWidth; page.style.transition = 'opacity .16s ease-in'; page.style.opacity = '1'; }, 120);
    } else {
      page.style.opacity = '1';
      page.style.transition = how === 'slide' ? 'transform .26s cubic-bezier(.2,.7,.2,1)' : 'none';
      page.style.transform = `translateX(${-spread * stride}px)`;
    }
    drawStatus();
    markHere(true, moved);
  }
  function turn(dir) {
    // a chapter that couldn't load (offline): turning still moves on to the chapters either side
    if (!ch && retry && d) { if (dir < 0 && n > 0) go(n - 1, { end: true }); else if (dir > 0 && canNext()) go(n + 1, { walked: true }); return; }
    if (!ch || !d) return; // (a chapter on its way: a second tap waits for it instead of skipping past it)
    if (noteUnsaved()) return;
    hidePop(); touched(); peeking = false;
    if (tip && ++tipTurns >= 3) dropTip();
    if (dir > 0) learnSpeed(1 / spreads);
    else shownAt = Date.now();
    hideRecap();
    if (!isPages()) {
      // Scroll mode turns too: a screen at a time, and past either end into the next or last chapter.
      const max = body.scrollHeight - body.clientHeight;
      if (dir > 0 && body.scrollTop >= max - 4) { if (canNext()) go(n + 1, { walked: true }); else if (atEnd()) markFinished(); return; }
      if (dir < 0 && body.scrollTop <= 4) { if (n > 0) go(n - 1, { end: true }); return; }
      body.scrollBy({ top: dir * (body.clientHeight - 80), behavior: still() ? 'auto' : 'smooth' });
      return;
    }
    const next = spread + dir;
    if (next < 0) { if (n > 0) go(n - 1, { end: true }); return; }
    if (next >= spreads) { if (canNext()) go(n + 1, { walked: true }); else finishBook(); return; }
    spread = next;
    if (!tts.on) el.classList.add('bars-hidden');
    place();
    save();
    // Paged forward onto the end: that's finishing the book.
    if (dir > 0 && atEnd()) finishBook();
  }
  function finishBook() {
    hidePanels();
    if (!atEnd()) return;
    markFinished();
    page.querySelector('.bk-done button')?.focus({ preventScroll: true });
  }
  // Which spread holds a node (for jumps: a footnote, a name, the voice's sentence).
  function spreadOf(node) {
    const r = (node.nodeType === 1 ? node : node.parentElement).getBoundingClientRect();
    const base = frame.getBoundingClientRect().left;
    return Math.max(0, Math.min(spreads - 1, Math.floor((r.left - base + spread * stride + 2) / stride)));
  }
  function showNode(node, { block = 'center' } = {}) {
    if (!node) return;
    if (isPages()) { spread = spreadOf(node); place(false); return; }
    const t = node.nodeType === 1 ? node : node.parentElement;
    const r = t.getBoundingClientRect(), b = body.getBoundingClientRect();
    body.scrollTop += r.top - b.top - (block === 'center' ? body.clientHeight * 0.35 : topLine() - 2);
  }

  // Taps and swipes. Pages: the left quarter goes back, the right quarter forward, the middle shows the bars;
  // a swipe turns (the page follows the finger). Scroll: swipe or scroll, a tap anywhere shows or hides the bars
  // (no edge taps: they jumped a screen when you only meant to tap). A press that selected
  // words, a tap on a link or a highlight, never turns.
  let g = null;
  body.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || e.target.closest('button, a, select, input, textarea, .bk-pop, .bk-wide')) { g = null; return; }
    g = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId, drag: false, touch: e.pointerType !== 'mouse' };
    touched();
  });
  body.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id || !isPages() || !g.touch) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.drag && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.3 && !hasSelection()) g.drag = true;
    if (g.drag) { page.style.transition = 'none'; page.style.transform = `translateX(${-spread * stride + dx}px)`; }
  });
  body.addEventListener('pointercancel', () => { if (g?.drag) place(); g = null; });
  body.addEventListener('pointerup', (e) => {
    const s = g; g = null;
    if (!s || e.pointerId !== s.id) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y, long = Date.now() - s.t > 450;
    // a long drag, or a quick flick of the thumb, turns; anything else springs back
    if (s.drag) { if (Math.abs(dx) > 50 || (Math.abs(dx) > 24 && Date.now() - s.t < 280)) turn(dx < 0 ? 1 : -1); else place(); return; }
    if (long || Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    setTimeout(() => tapAt(e), 0); // after the browser has settled any selection
  });
  // On a book's own contents page the whole row is a link, but the sides still turn the page: there only its words open it.
  const sideTap = (e) => {
    if (!isPages()) return false;
    const a = e.target.closest?.('a[data-href], a[href]'); // (a phone gives a tap in the margin to the nearest link)
    if (a && (!a.closest('[data-toc]') || [...a.getClientRects()].some((q) => e.clientX >= q.left && e.clientX <= q.right))) return false;
    const r = body.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
    return x < 1 / 3 || x > 2 / 3;
  };
  let tapTurned = 0; // when a tap last turned the page: the click that follows it lands on the new page, and must not open a link there
  function tapAt(e) {
    if (hasSelection()) return;
    const t = e.target;
    if (t.closest?.('.bk-hl, .bk-fr, .bk-recap, .bk-done, button') || (t.closest?.('a[data-href], a[href], [data-toc]:not([data-toc="sub"])') && !sideTap(e))) return;
    if (!pop.hidden) { if (!noteUnsaved()) hidePop(); return; } // a note being written closes with Cancel or Save, not a stray tap
    if (panel) { togglePanel(null); return; }
    // Pages: the left third goes back, the right third on, the middle shows or hides the bars. Scroll: every tap
    // shows or hides the bars (keys still move a screen). The top-right corner (under the bar) bookmarks the page.
    const r = body.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    if (e.clientX > r.right - 64 && e.clientY < r.top + 64 + (el.classList.contains('bars-hidden') ? 0 : 60)) { toggleBookmark(); return; }
    if (isPages() && x < 1 / 3) { tapTurned = Date.now(); turn(-1); return; }
    if (isPages() && x > 2 / 3) { tapTurned = Date.now(); turn(1); return; }
    if (!el.classList.toggle('bars-hidden')) dropTip();
  }

  const onScroll = () => {
    if (isPages()) return;
    const y = body.scrollTop;
    const byHand = Date.now() > quietUntil;
    // the bars follow the reader's own scrolling, not the text moving under a relayout (that would also move the top edge)
    if (byHand && y > lastY + 12 && y > 120 && !panel) el.classList.add('bars-hidden');
    else if (byHand ? y < lastY - 12 || y < 60 : y < 60 && lastY < 60) el.classList.remove('bars-hidden');
    // reading speed from steady scrolling, a screen at a time
    const moved = (y - lastY) / Math.max(1, body.scrollHeight - body.clientHeight);
    if (moved > 0) scrollRead += moved;
    if (scrollRead > 0.08) { learnSpeed(scrollRead); scrollRead = 0; }
    // Scrolling down through the end of the last chapter by hand finishes the book (a jump there doesn't).
    if (byHand && y > lastY) scrolledDown += y - lastY;
    lastY = y;
    if (byHand && Math.abs(y - lastY) > 0) peeking = false;
    if (byHand) pin = null; // someone scrolled: stop holding the saved place while pictures load
    touched();
    hideRecap();
    drawStatus();
    markHere(true, byHand);
    save();
    if (byHand && !tts.on && scrolledDown > body.clientHeight * 0.6 && atEnd()) markFinished();
  };
  let scrollRead = 0;
  body.addEventListener('scroll', onScroll, { passive: true });
  // Activity: closing ends the sitting at once ("stopped reading"); a hidden reader is "away" until it shows again.
  const left = (how) => api('/api/reading/left', { ...jsonPost({ kind: 'book', id: book.id, ...how }), keepalive: true }).catch(() => {});
  const leave = (e) => {
    if (document.visibilityState === 'hidden') { save(true); flushTime(true); left(e?.type === 'pagehide' ? { closed: true } : {}); }
    else if (e?.type === 'visibilitychange') left({ back: true });
  };
  document.addEventListener('visibilitychange', leave);
  window.addEventListener('pagehide', leave);
  // Keys: Space / Shift+Space, arrows and PageUp/PageDown turn; T contents, A text, L listen, / search, B bookmark;
  // Esc closes the pop-up or the panel first (then the reader, as before). Tab stays inside an open panel.
  const keys = (e) => {
    if (closed || !el.isConnected) return;
    if (e.key === 'Escape') {
      if (!pop.hidden) { e.preventDefault(); e.stopPropagation(); hidePop(); return; }
      if (panel) { e.preventDefault(); e.stopPropagation(); togglePanel(null); return; }
      return;
    }
    if (e.key === 'Tab' && panel && panelEl.contains(document.activeElement)) {
      const f = [...panelEl.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent);
      if (f.length && e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
      else if (f.length && !e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
      return;
    }
    if (e.target.closest?.('input, select, textarea, [contenteditable="true"]') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (panel && panelEl.contains(e.target) && e.key === ' ') return; // a button in the panel
    // Space on a control reached with the keyboard presses it (a mouse click leaves focus there too: Space reads on)
    if (e.key === ' ' && e.target.closest?.('button, a[href], [role="button"], [role="tab"]') && e.target.matches?.(':focus-visible')) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const act = {
      ArrowRight: () => turn(1), PageDown: () => turn(1), ArrowLeft: () => turn(-1), PageUp: () => turn(-1),
      ' ': () => turn(e.shiftKey ? -1 : 1),
      t: () => togglePanel('toc'), a: () => togglePanel('type'), l: () => (tts.on ? ttsStop() : ttsStart()), '/': () => togglePanel('search'), b: () => toggleBookmark(),
    }[k];
    if (!act) return;
    e.preventDefault();
    act();
  };
  document.addEventListener('keydown', keys, true);
  let resizeTimer = null;
  const onResize = () => {
    quietUntil = Date.now() + 1000; // the text reflowing scrolls it (scroll mode): not the reader's doing
    clearTimeout(resizeTimer); clearTimeout(hereTimer);
    resizeTimer = setTimeout(() => { const keep = anchor ?? here; quietUntil = Date.now() + 600; if (isPages()) layout(); else fitHeadings(); if (!showOffset(keep)) layout(posNow()); drawStatus(); }, 120);
  };
  window.addEventListener('resize', onResize);
  // a font finishing its load re-lays the chapter (the open chapter sets onFonts)
  let onFonts = null;
  const fontsDone = () => onFonts?.();
  document.fonts?.addEventListener('loadingdone', fontsDone);

  // Links in the book: other chapters (and spots in them), footnotes in this one; other sites in a new tab.
  page.addEventListener('click', (e) => {
    if (e.detail && Date.now() - tapTurned < 400) { e.preventDefault(); return; }
    const hl = e.target.closest('.bk-hl, .bk-fr');
    if (hl && !hasSelection()) { e.preventDefault(); openMark(hl); return; }
    // (a contents page: the whole row is the link, and a bare "3" there is a chapter, not a footnote)
    const row = hasSelection() ? null : e.target.closest('[data-toc]');
    if (row && e.detail && sideTap(e)) { e.preventDefault(); return; }
    const a = e.target.closest('a[data-href]') || row?.querySelector('a[data-href]');
    if (!a) return;
    e.preventDefault();
    const r = resolveHref(ch?.base || '', a.dataset.href);
    if (!r || !d) return;
    const i = d.chapters.findIndex((c) => c.path === r.path);
    if (!a.closest('[data-toc]') && looksLikeNoteRef(a)) { showNote(a, i < 0 ? n : i, r.frag); return; }
    rememberPlace();
    if (i < 0 || i === n) { if (r.frag) { jump(r.frag); drawBack(); } return; }
    go(i, { frag: r.frag, jumped: true });
  });
  function jump(frag) {
    const t = page.querySelector(`#${CSS.escape(`bk-${frag}`)}`);
    if (t) showNode(t, { block: 'start' });
  }

  // ---------- footnotes ----------
  // A note marker ("12", "*", a <sup>, epub:type="noteref") opens its note in a pop-up instead of leaving the page.
  const looksLikeNoteRef = (a) => /\bnoteref\b/.test(a.dataset.epubType || '') || Boolean(a.closest('sup'))
    || /^\s*[\[(]?(\d{1,3}|[*†‡§]|[ivxlc]{1,5})[\])]?\s*$/i.test(a.textContent || '');
  async function showNote(a, chapter, frag) {
    if (!frag) return;
    let holder = page;
    if (chapter !== n) {
      try { const c = await fetchChapter(chapter); holder = document.createElement('div'); holder.append(sanitizeChapter(document, c.html, { base: c.base, resUrl: (p) => `/api/books/${book.id}/res?p=${encodeURIComponent(p)}` })); }
      catch { return; }
    }
    const t = holder.querySelector(`#${CSS.escape(`bk-${frag}`)}`);
    if (!t) { rememberPlace(); go(chapter, { frag, jumped: true }); return; }
    // The note itself: the element, or the paragraph / list item an empty anchor sits in.
    let note = t.textContent.trim().length > 1 ? t : t.closest('li, p, aside, div, dd') || t;
    if (note.closest('[data-epub-type~="footnote"], [data-epub-type~="endnote"], aside')) note = note.closest('[data-epub-type~="footnote"], [data-epub-type~="endnote"], aside');
    const copy = note.cloneNode(true);
    copy.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id'));
    copy.removeAttribute('id');
    // the "back to the text" link many notes end (or start) with
    copy.querySelectorAll('a[data-href]').forEach((x) => { if (/^\s*(↩|back|return|\^|\d{1,3}\.?)\s*$/i.test(x.textContent)) x.remove(); });
    hidePop();
    popFor = { kind: 'note' };
    pop.replaceChildren(h('div', { class: 'bk-pop-note' }, ...(copy.childNodes.length ? [...copy.childNodes] : [copy.textContent])),
      h('div', { class: 'bk-pop-row' }, h('button', { type: 'button', class: 'chip', onclick: () => { hidePop(); rememberPlace(); if (chapter === n) { jump(frag); drawBack(); } else go(chapter, { frag, jumped: true }); } }, T('Go to the note'))));
    placePop(a.getBoundingClientRect());
    pop.querySelector('button')?.focus({ preventScroll: true });
  }

  // ---------- jumps leave a way back ----------
  const placeLabel = () => {
    const num = chapterMap?.bySection[n];
    const c = num != null ? T('Ch {0}', num) : chapterLabelOf(chapterLabel());
    return isPages() ? T('{0}, p {1}', c, spread + 1) : T('{0}, {1} %', c, Math.round(posNow() * 100));
  };
  function rememberPlace() { if (ch) back = { chapter: n, offset: placeNow(), pos: posNow(), label: placeLabel() }; }
  // sticky: stays until used (Who's this? → Go there); otherwise it goes after ten seconds, like a browser's back.
  function drawBack(sticky = false) {
    clearTimeout(backTimer);
    backEl.hidden = !back;
    if (!back) { backEl.replaceChildren(); return; }
    backEl.replaceChildren(h('button', { type: 'button', class: 'chip', onclick: () => { const r = back; back = null; backEl.hidden = true; peeking = false; go(r.chapter, { offset: r.offset, pos: r.pos }); } },
      svg('back'), T('Back to where you were ({0})', back.label)));
    if (!sticky) backTimer = setTimeout(() => { back = null; backEl.hidden = true; }, 10000);
  }

  // ---------- panels ----------
  // Back closes an open panel first, then the book: the panel is a step of its own in the browser's history. Closed any
  // other way (Done, a jump, a tap on the page), its step is taken back; that takes a moment (panelLeaving).
  let panelStep = false, panelLeaving = false;
  function syncPanelStep() {
    if (!pushOverlay || closed) return;
    if (panel && !panelStep) {
      panelStep = true;
      pushOverlay(() => {
        const asked = panelLeaving;
        panelStep = panelLeaving = false;
        if (closed) return;
        if (!asked) hidePanels(); else syncPanelStep(); // another panel opened in the meantime gets its own step
      });
    } else if (!panel && panelStep && !panelLeaving) { panelLeaving = true; closeTopOverlay(); }
  }
  // Closes the book, after an open panel's step is gone (Back is asynchronous).
  function leaveReader() {
    if (!panelStep) { closeTopOverlay(); return; }
    panel = null;
    window.addEventListener('popstate', () => setTimeout(closeTopOverlay, 0), { once: true });
    renderPanel();
  }
  function hidePanels() { if (panel) togglePanel(null); }
  function togglePanel(which) {
    const was = panel;
    panel = panel === which || (which === 'toc' && (panel === 'marks' || panel === 'bookmarks')) ? null : which;
    hidePop();
    renderPanel();
    // Focus moves into the panel (and back to the page when it closes), so keys and screen readers follow.
    if (panel && panel !== was) requestAnimationFrame(() => (panelEl.querySelector('.bk-search input') || panelEl.querySelector('[aria-selected="true"], .is-here, button'))?.focus({ preventScroll: true }));
    else if (!panel && was) body.focus({ preventScroll: true });
  }
  const head = (title) => h('div', { class: 'bk-r-panel-head' }, h('b', {}, title), h('button', { type: 'button', class: 'bk-link', onclick: () => togglePanel(null) }, T('Done')));
  // A jump from a panel: the panel closes, the place is remembered for the Back chip.
  const jumpTo = (chapter, opts = {}) => { peeking = false; rememberPlace(); panel = null; renderPanel(); go(chapter, { ...opts, jumped: true }); };
  function contentsRows() {
    // The same list as the book's page (book-contents.js): title pages and repeats out, chapters numbered.
    const items = d?.contents?.length ? contentsItems(d) : (d?.chapters || []).map((c, i) => ({ label: c.title || T('Part {0}', i + 1), chapter: i, frag: null }));
    const kinds = d?.contents?.length ? contentsKinds(items, d.title, { bodyStart: d.bodyStart ?? null }) : items.map((c) => ({ kind: 'extra', n: null, title: c.label }));
    let hereIdx = -1;
    items.forEach((c, i) => { if (c.chapter <= n && !['title', 'dup', 'sub'].includes(kinds[i].kind)) hereIdx = i; });
    const pos = posNow();
    return items.map((c, i) => {
      const { kind, n: num, title } = kinds[i];
      if (['title', 'dup', 'sub'].includes(kind)) return null;
      const label = kind === 'ch' && num != null ? (/^\s*(\d{1,3}|[ivxlcdm]{1,7})\.?\s*$/i.test(title || '') || !title ? T('Chapter {0}', num) : title) : chapterLabelOf(title || c.label);
      const nextStart = items.slice(i + 1).find((x, k) => !['title', 'dup', 'sub'].includes(kinds[i + 1 + k].kind))?.chapter ?? (d?.chapters.length || 1);
      // How far through this entry: done, where you are (a bar), or not yet.
      const isHere = i === hereIdx;
      const span = Math.max(1, nextStart - c.chapter);
      const through = isHere ? Math.max(0, Math.min(1, (n - c.chapter + pos) / span)) : null;
      const read = !isHere && nextStart <= n;
      return h('li', {}, h('button', { type: 'button', class: `bk-toc-row${isHere ? ' is-here' : ''}${read ? ' is-read' : ''}`, 'aria-current': isHere ? 'true' : null, onclick: () => jumpTo(c.chapter, { frag: c.frag }) },
        h('span', { class: 'bk-toc-t' }, label),
        read ? h('span', { class: 'bk-toc-m', 'aria-label': T('Read') }, svg('check')) : isHere ? h('span', { class: 'bk-toc-m' }, `${Math.round(through * 100)} %`) : null,
        isHere ? h('i', { class: 'bk-toc-bar', style: `--w:${Math.round(through * 100)}%`, 'aria-hidden': 'true' }) : null));
    }).filter(Boolean);
  }
  function bookmarksPane() {
    if (!bookmarksList.length) return h('div', { class: 'bk-r-empty' }, h('p', {}, T('No bookmarks yet.')), h('p', { class: 'bk-r-hint' }, T('Tap the top-right corner of a page (or press B) to bookmark it.')));
    return h('ol', { class: 'bk-quotes bk-bookmarks' }, bookmarksList.map((b) => h('li', {},
      h('button', { type: 'button', class: 'bk-q bk-q-mark', onclick: () => jumpTo(b.chapter, { offset: b.offset }) },
        h('span', { class: 'bk-q-where' }, `${chapterLabelOf(chapterName(b.chapter))} · ${Math.round(b.percent)} %`),
        b.snippet ? h('q', {}, b.snippet) : null),
      h('button', { type: 'button', class: 'bk-r-btn bk-q-x', 'aria-label': T('Remove bookmark'), onclick: () => dropBookmark(b.id) }, svg('x')))));
  }
  function searchPane() {
    const input = h('input', { type: 'search', enterkeyhint: 'search', placeholder: T('Search in the book'), 'aria-label': T('Search in the book'), value: searchState.q });
    const form = h('form', { class: 'bk-search', onsubmit: (e) => { e.preventDefault(); runSearch(input.value); } }, svg('search'), input);
    const res = searchState.results;
    let list = null;
    if (searchState.busy) list = h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }));
    else if (res && !res.length) list = h('p', { class: 'bk-r-hint' }, T('Nothing found for “{0}”.', searchState.q));
    else if (res) {
      list = h('div', {},
        h('p', { class: 'bk-r-hint' }, searchState.more ? T('The first {0} matches', res.length) : res.length === 1 ? T('1 match') : T('{0} matches', res.length)),
        h('ol', { class: 'bk-quotes bk-results' }, res.map((r) => h('li', {}, h('button', { type: 'button', class: 'bk-q', onclick: () => jumpTo(r.chapter, { search: { q: searchState.q, index: r.index } }) },
          h('span', { class: 'bk-q-where' }, chapterLabelOf(chapterName(r.chapter))),
          h('span', { class: 'bk-q-snip' }, r.before, h('mark', {}, r.match), r.after))))));
    }
    return [form, list];
  }
  async function runSearch(q) {
    q = String(q || '').trim();
    if (q.length < 2) return;
    searchState = { q, results: null, more: false, busy: true };
    renderPanel();
    try { const r = await api(`/api/books/${book.id}/search?q=${encodeURIComponent(q)}`); searchState = { q, results: r.results || [], more: Boolean(r.more), busy: false }; }
    catch (e) { searchState = { q, results: [], more: false, busy: false }; toast(e.message); }
    if (panel === 'search') renderPanel();
  }
  function reportPane() {
    const text = h('textarea', { rows: 4, maxlength: 600, placeholder: T('What looks wrong? (optional)'), 'aria-label': T('What looks wrong?') });
    const send = async (btn) => {
      btn.disabled = true;
      const where = `${d?.title || book.title} · ${chapterLabelOf(chapterLabel())} (book ${book.id}, part ${n}, character ${visibleOffset()}, ${isPages() ? `page ${spread + 1} of ${spreads}` : `${Math.round(posNow() * 100)} %`})`;
      try {
        await api('/api/ideas', jsonPost({ kind: 'fix', text: `Book formatting: ${where}${text.value.trim() ? `\n${text.value.trim()}` : ''}` }));
        toast(T('Thanks, it’s in Feedback › Bugs.'));
        togglePanel(null);
      } catch (e) { btn.disabled = false; toast(e.message); }
    };
    return [head(T('Report a formatting issue')),
      h('p', { class: 'bk-r-hint' }, T('Sends this book, chapter and spot to Feedback › Bugs, so it can be fixed for everyone.')),
      text,
      h('div', { class: 'bk-row' }, h('button', { type: 'button', class: 'chip primary', onclick: (e) => send(e.currentTarget) }, T('Send')),
        h('button', { type: 'button', class: 'chip', onclick: () => { panel = 'type'; renderPanel(); } }, T('Cancel')))];
  }
  function renderPanel() {
    panelEl.hidden = !panel;
    syncPanelStep();
    el.classList.toggle('panel-open', Boolean(panel));
    if (!panel) { panelEl.replaceChildren(); return; }
    panelEl.setAttribute('aria-label', { toc: T('Contents'), bookmarks: T('Bookmarks'), marks: T('Highlights'), search: T('Search'), type: T('Text and theme'), report: T('Report a formatting issue') }[panel] || '');
    if (panel === 'toc' || panel === 'marks' || panel === 'bookmarks') {
      const tab = (key, label, count) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(panel === key), onclick: () => { panel = key; renderPanel(); } },
        label, count ? h('span', { class: 'bk-count' }, String(count)) : null);
      const seg = h('div', { class: 'bk-seg', role: 'tablist' }, tab('toc', T('Contents')), tab('bookmarks', T('Bookmarks'), bookmarksList.length), tab('marks', T('Highlights'), marks.mine.length));
      if (panel === 'toc') {
        panelEl.replaceChildren(head(T('Contents')), seg, bookLeft(), h('ol', { class: 'bk-toc' }, contentsRows()));
        // The chapter you're in, in the middle of the list (only the list scrolls, never the page behind it).
        const cur = panelEl.querySelector('.is-here');
        if (cur) panelEl.scrollTop += cur.getBoundingClientRect().top - panelEl.getBoundingClientRect().top - panelEl.clientHeight / 2 + cur.offsetHeight / 2;
      } else if (panel === 'bookmarks') panelEl.replaceChildren(head(T('Bookmarks')), seg, bookmarksPane());
      else panelEl.replaceChildren(head(T('Highlights')), seg, marksList());
      return;
    }
    if (panel === 'search') { panelEl.replaceChildren(head(T('Search')), ...searchPane()); return; }
    if (panel === 'report') { panelEl.replaceChildren(...reportPane()); return; }
    // Changes show at once (live preview); the page keeps the same words at the top.
    const set = (patch) => {
      const keep = placeNow(), keepPos = posNow();
      quietUntil = Date.now() + 800; clearTimeout(hereTimer);
      prefs = cleanPrefs({ ...prefs, ...patch }); savePrefs(prefs);
      const modeChanged = 'mode' in patch;
      apply(); renderPanel();
      if (modeChanged) { page.style.cssText = ''; renderMarks(); }
      requestAnimationFrame(() => {
        if (isPages()) layout();
        if (!showOffset(keep)) { if (isPages()) layout(keepPos); else body.scrollTop = keepPos * (body.scrollHeight - body.clientHeight); }
        drawStatus();
      });
    };
    const pick = (label, key, opts) => h('div', { class: 'bk-r-set' }, h('span', {}, label),
      h('div', { class: 'bk-pick' }, opts.map(([v, l, cls]) => h('button', { type: 'button', class: cls || null, 'aria-pressed': String(prefs[key] === v), onclick: () => set({ [key]: v }) }, l))));
    // flip: the setting counts down (dim) while its label counts up (Brightness): full to the right, like any slider.
    const slider = (label, key, min, max, stepBy, show, flip = false) => {
      const turned = (v) => (flip ? Math.round((max - v) * 100) / 100 : v);
      const out = h('output', {}, show(prefs[key]));
      const input = h('input', { type: 'range', min, max, step: stepBy, value: turned(prefs[key]), 'aria-label': label });
      input.addEventListener('input', () => { const v = turned(Number(input.value)); out.textContent = show(v); prefs = cleanPrefs({ ...prefs, [key]: v }); apply(); });
      input.addEventListener('change', () => { savePrefs(prefs); });
      return h('div', { class: 'bk-r-set bk-r-slide' }, h('span', {}, label), input, out);
    };
    const scope = (only) => {
      if (only === bookOnly) return;
      if (only) { bookOnly = true; savePrefs(prefs); }
      else { try { localStorage.removeItem(bookKey(book.id)); } catch {} bookOnly = false; const keep = placeNow(); quietUntil = Date.now() + 800; prefs = loadPrefs(); apply(); requestAnimationFrame(() => { if (isPages()) layout(); showOffset(keep); drawStatus(); }); }
      renderPanel();
    };
    const hourLabel = (hh) => new Date(2026, 0, 1, hh).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
    const fromSel = h('select', { class: 'bk-r-sel', 'data-native': true, 'aria-label': T('Warm light from') }, WARM_FROM.map((hh) => h('option', { value: String(hh), selected: prefs.warmFrom === hh }, hourLabel(hh))));
    fromSel.addEventListener('change', () => set({ warmFrom: Number(fromSel.value) }));
    panelEl.replaceChildren(
      head(T('Text and theme')),
      h('div', { class: 'bk-r-set' }, h('span', {}, T('Settings for')),
        h('div', { class: 'bk-pick' }, h('button', { type: 'button', 'aria-pressed': String(!bookOnly), onclick: () => scope(false) }, T('All books')), h('button', { type: 'button', 'aria-pressed': String(bookOnly), onclick: () => scope(true) }, T('This book only')))),
      pick(T('Reading'), 'mode', [['pages', T('Turn pages')], ['scroll', T('Scroll')]]),
      h('div', { class: 'bk-r-set' }, h('span', {}, T('Size')),
        h('div', { class: 'bk-stepper' },
          h('button', { type: 'button', 'aria-label': T('Smaller text'), disabled: prefs.size <= FONT_MIN, onclick: () => set({ size: prefs.size - 1 }) }, h('span', { class: 'bk-a-sm' }, 'A')),
          h('output', { 'aria-label': T('Text size {0}', prefs.size) }, h('span', { class: 'bk-a-now', style: `font-size:${Math.min(30, prefs.size)}px` }, 'A'), h('small', {}, String(prefs.size))),
          h('button', { type: 'button', 'aria-label': T('Larger text'), disabled: prefs.size >= FONT_MAX, onclick: () => set({ size: prefs.size + 1 }) }, h('span', { class: 'bk-a-lg' }, 'A')))),
      pick(T('Font'), 'face', [['serif', 'Literata', 'bk-face-serif'], ['sans', 'Atkinson', 'bk-face-sans'], ['dyslexic', T('Dyslexic'), 'bk-face-dyslexic']]),
      pick(T('Spacing'), 'lead', [['tight', T('Tight')], ['normal', T('Normal')], ['loose', T('Loose')]]),
      pick(T('Margins'), 'margin', [['narrow', T('Narrow')], ['normal', T('Normal')], ['wide', T('Wide')]]),
      pick(T('Lines'), 'justify', [[false, T('Ragged')], [true, T('Justified')]]),
      pick(T('Paragraphs'), 'para', [['indent', T('Indented')], ['spaced', T('Spaced')]]),
      pick(T('Theme'), 'theme', [['dark', T('Dark'), 'bk-swatch bk-swatch-dark'], ['black', T('Black'), 'bk-swatch bk-swatch-black'], ['lilin', 'Lilin', 'bk-swatch bk-swatch-lilin'], ['sepia', T('Sepia'), 'bk-swatch bk-swatch-sepia'], ['light', T('White'), 'bk-swatch bk-swatch-light']]),
      slider(T('Brightness'), 'dim', 0, 0.7, 0.05, (v) => `${Math.round((1 - v) * 100)} %`, true),
      pick(T('Warm light'), 'warm', [['off', T('Off')], ['auto', T('Evenings')], ['on', T('Always')]]),
      prefs.warm !== 'off' ? slider(T('Warmth'), 'warmPower', 0.1, 1, 0.05, (v) => `${Math.round(v * 100)} %`) : null,
      prefs.warm === 'auto' ? h('div', { class: 'bk-r-set' }, h('span', {}, T('From')), fromSel) : null,
      pick(T('Page turn'), 'turn', [['slide', T('Slide')], ['fade', T('Fade')], ['none', T('None')]]),
      h('p', { class: 'bk-r-hint' }, prefs.warm === 'auto' ? T('Warm light takes the blue out of the page from {0} until 6 in the morning, easier on the eyes before sleep.', hourLabel(prefs.warmFrom)) : T('Warm light takes the blue out of the page, easier on the eyes before sleep.')),
      h('div', { class: 'bk-r-links' },
        h('button', { type: 'button', class: 'bk-link', onclick: () => { const keep = placeNow(); quietUntil = Date.now() + 800; prefs = cleanPrefs({ mode: prefs.mode, voice: prefs.voice, rate: prefs.rate }, { theme: schemeTheme() }); savePrefs(prefs); apply(); renderPanel(); requestAnimationFrame(() => { if (isPages()) layout(); showOffset(keep); drawStatus(); }); } }, T('Reset to defaults')),
        h('button', { type: 'button', class: 'bk-link', onclick: () => { panel = 'report'; renderPanel(); } }, svg('flag'), T('Report a formatting issue'))));
  }
  // "About 3 h 20 min left in the book", from the chapters' sizes and how fast you read.
  function bookLeft() {
    const min = bookMinutesLeft();
    if (min == null) return null;
    return h('p', { class: 'bk-r-left' }, svg('book'), min < 1 ? T('Almost done') : T('About {0} left in the book at your pace', duration(min)),
      marks.ahead ? h('span', {}, ` · ${marks.ahead === 1 ? T('1 note from friends further on') : T('{0} notes from friends further on', marks.ahead)}`) : null);
  }
  function marksList() {
    const mine = marks.mine.slice().sort((a, b) => a.chapter - b.chapter || a.start - b.start);
    const theirs = marks.shared.filter((m) => m.note);
    if (!mine.length && !theirs.length) {
      return h('div', { class: 'bk-r-empty' }, h('p', {}, T('No highlights yet.')),
        h('p', { class: 'bk-r-hint' }, T('Press and hold a word (or double-click it), then pick a colour. Drag the handles to take in more.')));
    }
    const row = (m, friend = false) => h('li', {}, h('button', { type: 'button', class: `bk-q bk-q-${m.color || 'yellow'}`, onclick: () => { togglePanel(null); goToMark(m); } },
      h('span', { class: 'bk-q-where' }, friend ? `${m.by?.name || T('A friend')} · ${chapterName(m.chapter)}` : chapterName(m.chapter)),
      h('q', {}, m.text.length > 280 ? `${m.text.slice(0, 280)}…` : m.text),
      m.note ? h('span', { class: 'bk-q-note' }, m.note) : null));
    return h('div', {},
      mine.length ? h('ol', { class: 'bk-quotes' }, mine.map((m) => row(m))) : null,
      theirs.length ? h('p', { class: 'bk-kick' }, T('From friends')) : null,
      theirs.length ? h('ol', { class: 'bk-quotes' }, theirs.map((m) => row(m, true))) : null);
  }
  const chapterName = (i) => d?.chapters[i]?.title || (d?.contents || []).filter((t) => t.chapter <= i).at(-1)?.label || T('Part {0}', i + 1);
  // Search: the match the results list pointed at, wrapped so it can be shown and flashed.
  function searchHit({ q, index }) {
    const m = findMatch(textNodes().map((t) => t.nodeValue).join(''), q, index);
    return m ? wrap(m[0], m[1], () => h('span', { class: 'bk-found' })) : null;
  }
  function goToMark(m) {
    rememberPlace();
    if (m.chapter === n) { const t = page.querySelector(`[data-mark="${m.id}"], [data-fr="${m.id}"]`); if (t) { showNode(t); flash(t); drawBack(); return; } }
    go(m.chapter, { mark: m.id, jumped: true });
  }

  // ---------- bookmarks ----------
  async function loadBookmarks() {
    try { bookmarksList = (await api(`/api/books/${book.id}/bookmarks`)).bookmarks || []; } catch { return; }
    if (closed) return;
    drawRibbon();
    if (panel === 'bookmarks' || panel === 'toc') renderPanel();
  }
  // The bookmarks on the page in view: from the first character on it up to the first one on the next page.
  function marksHere() {
    if (!ch || here == null) return [];
    const list = bookmarksList.filter((b) => b.chapter === n && b.offset >= here);
    if (!list.length) return [];
    const nodes = textNodes();
    const fr = (isPages() ? frame : body).getBoundingClientRect();
    return list.filter((b) => { const box = charBox(nodes, b.offset); return box && (isPages() ? spreadAt(box, fr) === spread : box.top < fr.bottom - 40); });
  }
  function drawRibbon() {
    const on = marksHere().length > 0;
    ribbon.classList.toggle('on', on);
    ribbon.setAttribute('aria-pressed', String(on));
    ribbon.setAttribute('aria-label', on ? T('Remove the bookmark (B)') : T('Bookmark this page (B)'));
  }
  async function toggleBookmark() {
    if (!ch || !d) return;
    const on = marksHere();
    try {
      if (on.length) {
        for (const b of on) bookmarksList = (await api(`/api/books/${book.id}/bookmarks`, jsonPost({ op: 'delete', id: b.id }))).bookmarks || [];
        toast(T('Bookmark removed'));
      } else {
        const offset = visibleOffset();
        const text = textNodes().map((t) => t.nodeValue).join('');
        const snippet = text.slice(offset, offset + 140).replace(/\s+/g, ' ').trim().replace(/\s\S*$/, '…');
        bookmarksList = (await api(`/api/books/${book.id}/bookmarks`, jsonPost({ op: 'add', chapter: n, offset, percent: pctNow(), snippet }))).bookmarks || [];
        toast(T('Bookmarked · Contents › Bookmarks'));
      }
    } catch (e) { toast(e.message); }
    here = visibleOffset();
    drawRibbon();
    if (panel === 'bookmarks') renderPanel();
  }
  async function dropBookmark(id) {
    try { bookmarksList = (await api(`/api/books/${book.id}/bookmarks`, jsonPost({ op: 'delete', id }))).bookmarks || []; } catch (e) { toast(e.message); return; }
    drawRibbon();
    renderPanel();
  }
  const flash = (t) => { t.classList.remove('bk-flash'); void t.offsetWidth; t.classList.add('bk-flash'); };

  // ---------- highlights ----------
  // Offsets are counted over the chapter's text (what the reader draws, minus Lilin's own bits), so a highlight
  // lands on the same words next time, on any device.
  const textNodes = () => {
    const out = [];
    const w = document.createTreeWalker(page, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement?.closest('[data-ui]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    for (let t = w.nextNode(); t; t = w.nextNode()) out.push(t);
    return out;
  };
  function offsetOf(container, offset) {
    const at = document.createRange();
    at.setStart(container, offset);
    let total = 0;
    for (const t of textNodes()) {
      if (t === container) return total + offset;
      if (at.comparePoint(t, t.nodeValue.length) > 0) return total; // this text comes after the point
      total += t.nodeValue.length;
    }
    return total;
  }
  // [start, end) of the chapter's text → a Range.
  function rangeOf(start, end) {
    let total = 0, r = null;
    for (const t of textNodes()) {
      const len = t.nodeValue.length;
      if (!r && start < total + len) { r = document.createRange(); r.setStart(t, Math.max(0, start - total)); }
      if (r && end <= total + len) { r.setEnd(t, Math.max(0, end - total)); return r; }
      total += len;
    }
    if (r) { const last = textNodes().at(-1); if (last) r.setEnd(last, last.nodeValue.length); }
    return r;
  }
  function wrap(start, end, make) {
    let total = 0;
    const hits = [];
    for (const t of textNodes()) {
      const len = t.nodeValue.length;
      const a = Math.max(start, total), b = Math.min(end, total + len);
      if (a < b && t.nodeValue.slice(a - total, b - total).trim()) hits.push([t, a - total, b - total]);
      total += len;
      if (total >= end) break;
    }
    let first = null;
    for (const [t, a, b] of hits) {
      let node = t;
      if (a > 0) node = node.splitText(a);
      if (b - a < node.nodeValue.length) node.splitText(b - a);
      const m = make();
      node.parentNode.insertBefore(m, node);
      m.append(node);
      first ||= m;
    }
    return first;
  }
  function renderMarks() {
    for (const m of page.querySelectorAll('.bk-hl, .bk-fr')) m.replaceWith(...m.childNodes);
    page.querySelectorAll('[data-ui="note"]').forEach((x) => x.remove());
    page.normalize();
    const here = (list) => list.filter((m) => m.chapter === n).sort((a, b) => a.start - b.start);
    for (const m of here(marks.shared)) {
      const first = wrap(m.start, m.end, () => h('span', { class: 'bk-fr', 'data-fr': String(m.id), title: m.by?.name || '' }));
      if (first && m.note) first.append(h('span', { class: 'bk-fr-dot', 'data-ui': 'note', 'aria-label': T('Note from {0}', m.by?.name || T('a friend')) }, initial(m.by?.name)));
    }
    for (const m of here(marks.mine)) {
      const first = wrap(m.start, m.end, () => h('span', { class: `bk-hl bk-hl-${m.color}${m.note ? ' has-note' : ''}`, 'data-mark': String(m.id) }));
      if (first && m.note) first.append(h('span', { class: 'bk-note-dot', 'data-ui': 'note', 'aria-hidden': 'true' }, svg('note')));
    }
  }
  const initials = (name) => String(name || '?').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const initial = (name) => ([...String(name || '?').trim()][0] || '?').toUpperCase(); // the small dots hold one letter
  async function loadMarks() {
    try { marks = await api(`/api/books/${book.id}/marks`); } catch { return; }
    if (closed) return;
    // (nothing highlighted here, then or now: the page stays as it's laid out)
    if (page.querySelector('.bk-hl, .bk-fr') || [...marks.mine, ...marks.shared].some((m) => m.chapter === n)) {
      const keep = posNow(), at0 = anchor;
      renderMarks();
      if (isPages()) layout(keep);
      if (at0 != null) showOffset(at0);
    }
    drawReaders();
    if (panel === 'marks' || panel === 'toc') renderPanel();
  }
  // Friends' places on the progress line.
  function drawReaders() {
    pctEl.querySelectorAll('.bk-r-dot').forEach((x) => x.remove());
    for (const r of marks.readers || []) {
      const dot = h('span', { class: 'bk-r-dot', style: `left:${Math.max(1, Math.min(99, r.percent))}%`, title: T('{0} is {1}% in', r.name, Math.round(r.percent)) },
        r.avatar ? h('img', { src: r.avatar, alt: '' }) : initial(r.name));
      pctEl.append(dot);
    }
    el.classList.toggle('has-readers', Boolean(marks.readers?.length));
  }

  // ---------- the selection pop-up ----------
  const hasSelection = () => { const s = getSelection(); return Boolean(s && !s.isCollapsed && s.rangeCount && page.contains(s.getRangeAt(0).commonAncestorContainer)); };
  let selTimer = null, popFor = null;
  const onSel = () => {
    clearTimeout(selTimer);
    selTimer = setTimeout(() => {
      if (closed) return;
      if (hasSelection()) showSelectionPop();
      else if (popFor?.kind === 'sel' && !pop.contains(document.activeElement)) hidePop();
    }, 280);
  };
  document.addEventListener('selectionchange', onSel);
  // Touching the pop-up keeps it open even if the phone drops the selection; a mouse keeps the selection too.
  pop.addEventListener('pointerdown', (e) => {
    if (popFor?.kind === 'sel') popFor.kind = 'held';
    if (e.pointerType === 'mouse' && e.target.closest('button')) e.preventDefault();
  });
  function hidePop() { pop.hidden = true; pop.replaceChildren(); popFor = null; }
  function placePop(rect) {
    pop.hidden = false;
    const vw = innerWidth, vh = innerHeight;
    const w = Math.min(380, vw - 16);
    pop.style.width = `${w}px`;
    pop.style.left = `${Math.max(8, Math.min(vw - w - 8, rect.left + rect.width / 2 - w / 2))}px`;
    // Below the words (a phone's own copy menu sits above them), or above when there's no room.
    const ph = pop.offsetHeight || 160;
    const below = rect.bottom + 14;
    pop.style.top = `${below + ph < vh - 12 ? below : Math.max(12, rect.top - ph - 14)}px`;
  }
  function selectionInfo() {
    const s = getSelection();
    const r = s.getRangeAt(0);
    const text = s.toString().replace(/\s+/g, ' ').trim();
    const start = offsetOf(r.startContainer, r.startOffset);
    const end = offsetOf(r.endContainer, r.endOffset);
    return { text, start, end: Math.max(end, start + 1), rect: r.getBoundingClientRect(), range: r.cloneRange() };
  }
  function showSelectionPop() {
    const sel = selectionInfo();
    if (!sel.text) return;
    popFor = { kind: 'sel', sel };
    const single = !/\s/.test(sel.text) && sel.text.length <= 40;
    const word = sel.text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    const defBox = single && word ? h('div', { class: 'bk-def' }, h('span', { class: 'bk-def-wait' }, T('Looking up {0}…', word))) : null;
    const whoBox = h('div', { class: 'bk-who', hidden: true });
    pop.replaceChildren(
      h('div', { class: 'bk-pop-row' },
        HL_COLORS.map((c) => h('button', { type: 'button', class: `bk-dot bk-dot-${c}`, 'aria-label': `${T('Highlight')}: ${colorName(c)}`, title: `${T('Highlight')}: ${colorName(c)}`, onclick: () => addMark(sel, { color: c }) })),
        h('span', { class: 'bk-pop-sep' }),
        h('button', { type: 'button', class: 'bk-pop-btn', title: T('Note'), 'aria-label': T('Note'), onclick: () => noteEditor({ sel }) }, svg('note')),
        single && looksLikeName(word) ? h('button', { type: 'button', class: 'bk-pop-btn', title: T('Who’s this?'), 'aria-label': T('Who’s this?'), onclick: () => who(word, whoBox) }, svg('who')) : null,
        'speechSynthesis' in window ? h('button', { type: 'button', class: 'bk-pop-btn', title: T('Read aloud from here'), 'aria-label': T('Read aloud from here'), onclick: () => { const r = sel.range; getSelection().removeAllRanges(); hidePop(); ttsStart(r); } }, svg('ears')) : null,
        h('button', { type: 'button', class: 'bk-pop-btn', title: T('Copy'), 'aria-label': T('Copy'), onclick: () => { navigator.clipboard?.writeText(sel.text).then(() => toast(T('Copied'))).catch(() => {}); } }, svg('copy'))),
      whoBox, defBox);
    placePop(sel.rect);
    if (defBox) define(word, defBox, sel.rect);
  }
  async function define(word, box, rect) {
    let r;
    try { r = await api(`/api/reading/define?w=${encodeURIComponent(word)}&lang=${lang()}&to=${encodeURIComponent(lang2(locale))}`); }
    catch (e) { if (box.isConnected) box.replaceChildren(h('span', { class: 'bk-def-wait' }, e.message)); return; }
    if (!box.isConnected) return;
    const senses = (list) => list.map((s) => h('div', { class: 'bk-sense' }, s.pos ? h('i', {}, T(s.pos)) : null, h('ol', {}, s.defs.map((x) => h('li', {}, x)))));
    if (!r.senses.length && !r.lemma) { box.replaceChildren(h('span', { class: 'bk-def-wait' }, T('No meaning found for {0}.', word))); placePop(rect); return; }
    box.replaceChildren(
      h('div', { class: 'bk-def-head' }, h('b', {}, r.word),
        r.translations?.length ? h('span', { class: 'bk-def-tr' }, `${new Intl.DisplayNames([locale], { type: 'language' }).of(r.to) || r.to}: ${r.translations.slice(0, 4).join(', ')}`) : null),
      ...senses(r.senses),
      r.lemma ? h('div', { class: 'bk-def-lemma' }, h('b', {}, r.lemma.word), ...senses(r.lemma.senses.slice(0, 2))) : null,
      h('a', { class: 'bk-def-src', href: r.url, target: '_blank', rel: 'noopener noreferrer' }, T('More on Wiktionary')));
    placePop(rect);
  }
  async function who(name, box) {
    box.hidden = false;
    box.replaceChildren(h('span', { class: 'bk-def-wait' }, T('Looking for {0} in what you’ve read…', name)));
    let r;
    try { r = await api(`/api/books/${book.id}/who?name=${encodeURIComponent(name)}&upto=${n}`); }
    catch (e) { box.replaceChildren(h('span', { class: 'bk-def-wait' }, e.message)); return; }
    if (!box.isConnected) return;
    if (!r.first) { box.replaceChildren(h('span', { class: 'bk-def-wait' }, T('{0} hasn’t come up before this chapter.', name))); return; }
    const goThere = (spot) => { rememberPlace(); hidePop(); getSelection().removeAllRanges(); go(spot.chapter, { find: { name: r.name, index: spot.index }, jumped: 'sticky' }); };
    box.replaceChildren(
      h('p', { class: 'bk-who-head' }, h('b', {}, r.name), ' · ', r.count === 1 ? T('mentioned once so far') : T('mentioned {0} times so far', r.count)),
      h('p', { class: 'bk-who-k' }, T('First time, in {0}', chapterName(r.first.chapter))),
      h('blockquote', {}, r.first.snippet),
      h('div', { class: 'bk-who-go' },
        h('button', { type: 'button', class: 'chip', onclick: () => goThere(r.first) }, T('Go to the first time')),
        r.last && r.last.chapter < n ? h('button', { type: 'button', class: 'chip', onclick: () => goThere(r.last) }, T('Go to the last time')) : null),
      h('p', { class: 'bk-r-hint' }, T('Only from the parts you’ve read: nothing ahead is spoiled.')));
    if (popFor) placePop(popFor.sel.rect);
  }
  // A note with words in it that aren't saved yet.
  const noteUnsaved = () => { const t = pop.hidden ? null : pop.querySelector('.bk-note-in'); return Boolean(t && t.value.trim() && t.value !== t.defaultValue); };
  async function addMark(sel, { color = 'yellow', note = '', shared = false } = {}) {
    getSelection().removeAllRanges();
    hidePop();
    try {
      const r = await api(`/api/books/${book.id}/marks`, jsonPost({ op: 'add', chapter: n, start: sel.start, end: sel.end, text: sel.text, color, note, shared }));
      marks.mine.push(r.mark);
      refreshMarks();
      return r.mark;
    } catch (e) { toast(e.message); return null; }
  }
  async function editMark(m, patch) {
    try {
      const r = patch.op === 'delete'
        ? await api(`/api/books/${book.id}/marks`, jsonPost({ op: 'delete', id: m.id }))
        : await api(`/api/books/${book.id}/marks`, jsonPost({ op: 'edit', id: m.id, ...patch }));
      marks.mine = patch.op === 'delete' ? marks.mine.filter((x) => x.id !== m.id) : marks.mine.map((x) => (x.id === m.id ? r.mark : x));
      refreshMarks();
      return true;
    } catch (e) { toast(e.message); return false; }
  }
  function refreshMarks() {
    const keep = spread, at0 = anchor;
    renderMarks();
    if (isPages()) { layout(); spread = Math.min(keep, spreads - 1); place(false, false); if (at0 != null) showOffset(at0); }
    if (panel) renderPanel();
  }
  // A highlight was tapped: its note, colour, sharing; a friend's: what they wrote.
  function openMark(t) {
    const rect = t.getBoundingClientRect();
    if (t.dataset.fr) {
      const m = marks.shared.find((x) => String(x.id) === t.dataset.fr);
      if (!m) return;
      popFor = { kind: 'friend' };
      pop.replaceChildren(h('div', { class: 'bk-fr-note' },
        h('p', { class: 'bk-who-head' }, h('span', { class: 'bk-avatar' }, m.by?.avatar ? h('img', { src: m.by.avatar, alt: '' }) : initials(m.by?.name)), h('b', {}, m.by?.name || T('A friend'))),
        m.note ? h('p', {}, m.note) : h('p', { class: 'bk-r-hint' }, T('Highlighted this.'))));
      placePop(rect);
      return;
    }
    const m = marks.mine.find((x) => String(x.id) === t.dataset.mark);
    if (!m) return;
    popFor = { kind: 'mark', m };
    pop.replaceChildren(
      h('div', { class: 'bk-pop-row' },
        HL_COLORS.map((c) => h('button', { type: 'button', class: `bk-dot bk-dot-${c}`, 'aria-pressed': String(m.color === c), 'aria-label': `${T('Colour')}: ${colorName(c)}`, onclick: () => { hidePop(); editMark(m, { color: c }); } })),
        h('span', { class: 'bk-pop-sep' }),
        h('button', { type: 'button', class: 'bk-pop-btn', title: m.note ? T('Edit note') : T('Note'), 'aria-label': T('Note'), onclick: () => noteEditor({ mark: m }) }, svg('note')),
        h('button', { type: 'button', class: 'bk-pop-btn', title: T('Copy'), 'aria-label': T('Copy'), onclick: () => { navigator.clipboard?.writeText(m.text).then(() => toast(T('Copied'))).catch(() => {}); } }, svg('copy')),
        h('button', { type: 'button', class: 'bk-pop-btn', title: T('Remove highlight'), 'aria-label': T('Remove highlight'), onclick: () => { hidePop(); editMark(m, { op: 'delete' }); } }, svg('trash'))),
      m.note ? h('p', { class: 'bk-pop-note' }, m.note) : null,
      m.shared ? h('p', { class: 'bk-r-hint' }, svg('share'), ' ', T('Friends who read this book see it when they get here.')) : null);
    placePop(rect);
  }
  function noteEditor({ sel = null, mark = null, draft = null }) {
    const ta = h('textarea', { class: 'bk-note-in', rows: '4', maxlength: '2000', placeholder: T('What did you think?') });
    ta.defaultValue = mark?.note || '';
    if (draft != null) ta.value = draft; // it couldn't be saved: the words are still here to try again
    const shareDefault = mark ? mark.shared : ls.get(SHARE_KEY) === '1';
    const share = h('input', { type: 'checkbox' });
    share.checked = shareDefault;
    const rect = (sel?.rect) || page.querySelector(`[data-mark="${mark?.id}"]`)?.getBoundingClientRect() || { left: innerWidth / 2, width: 0, top: 80, bottom: 80 };
    popFor = { kind: 'note', sel: sel || { rect } };
    pop.replaceChildren(
      h('p', { class: 'bk-pop-quote' }, (sel?.text || mark?.text || '').slice(0, 200)),
      ta,
      h('label', { class: 'bk-note-share' }, share, h('span', {}, T('Show my note to friends reading this book'))),
      h('div', { class: 'bk-who-go' },
        h('button', { type: 'button', class: 'chip', onclick: () => hidePop() }, T('Cancel')),
        h('button', { type: 'button', class: 'chip primary', onclick: async () => {
          ls.set(SHARE_KEY, share.checked ? '1' : '0');
          const at0 = n;
          const ok = mark ? (hidePop(), await editMark(mark, { note: ta.value, shared: share.checked })) : sel ? await addMark(sel, { color: 'yellow', note: ta.value, shared: share.checked }) : true;
          if (!ok && !closed && n === at0 && pop.hidden) noteEditor({ sel, mark, draft: ta.value });
        } }, T('Save'))));
    placePop(rect);
    setTimeout(() => ta.focus({ preventScroll: true }), 30);
  }

  // ---------- where you left off ----------
  let recapEl = null;
  function hideRecap() { if (recapEl) { recapEl.remove(); recapEl = null; } }
  // After a few days away, the last lines before your place, so the story comes back before you go on.
  function showRecap(since) {
    if (recapShown) return;
    recapShown = true;
    const blocks = [...page.querySelectorAll(BLOCKS)].filter((b) => !b.querySelector(BLOCKS) && b.textContent.trim().length > 30);
    const top = body.getBoundingClientRect().top + (isPages() ? 0 : topLine());
    const frameLeft = frame.getBoundingClientRect().left;
    const before = blocks.filter((b) => {
      const r = b.getBoundingClientRect();
      return isPages() ? r.right <= frameLeft + 4 : r.bottom <= top + 4;
    });
    const last = before.slice(-2);
    if (!last.length) return;
    let text = last.map((b) => b.textContent.replace(/\s+/g, ' ').trim()).join(' ');
    if (text.length > 420) text = `…${text.slice(-420).replace(/^\S*\s/, '')}`;
    const days = Math.round((Date.now() - since) / DAY);
    recapEl = h('div', { class: 'bk-recap', role: 'note' },
      h('p', { class: 'bk-kick' }, days >= 2 ? T('Where you left off, {0} days ago', days) : T('Where you left off')),
      h('p', { class: 'bk-recap-text' }, text),
      h('button', { type: 'button', class: 'chip', onclick: () => hideRecap() }, T('Carry on')));
    el.append(recapEl);
  }

  // ---------- read aloud ----------
  const tts = { on: false, paused: false, list: [], i: 0, sleepAt: 0, sleep: 0, chapter: -1, timer: null, fails: 0, empty: 0 };
  const synth = () => window.speechSynthesis;
  const voices = () => (synth()?.getVoices() || []).filter((v) => lang2(v.lang) === lang());
  if ('speechSynthesis' in window) synth().addEventListener?.('voiceschanged', () => { if (tts.on) drawTts(); });
  // Sentences from a start point (a Range, or the top of what's on screen) to the chapter's end.
  function sentencesFrom(startRange = null) {
    const blocks = [...page.querySelectorAll(BLOCKS)].filter((b) => !b.querySelector(BLOCKS) && !b.closest('[data-ui]') && b.textContent.trim());
    const out = [];
    let started = !startRange;
    let firstVisible = null;
    if (!startRange) {
      const fr = (isPages() ? frame : body).getBoundingClientRect();
      firstVisible = blocks.find((b) => { const r = b.getBoundingClientRect(); return isPages() ? r.right > fr.left + 4 && r.left < fr.right : r.bottom > fr.top + topLine(); });
      started = false;
    }
    for (const b of blocks) {
      if (!started) {
        if (startRange ? b.contains(startRange.startContainer) || startRange.startContainer.contains?.(b) : b === firstVisible) started = true;
        else continue;
      }
      const text = b.textContent;
      for (const [s, e] of sentencesOf(text, lang())) {
        if (startRange && b.contains(startRange.startContainer) && out.length === 0) {
          // from the sentence that holds the start point
          const off = blockOffset(b, startRange.startContainer, startRange.startOffset);
          if (e <= off) continue;
        }
        out.push({ b, s, e, text: text.slice(s, e).trim() });
      }
    }
    return out.filter((x) => x.text && /[\p{L}\p{N}]/u.test(x.text));
  }
  function blockOffset(b, node, off) {
    let total = 0;
    const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) { if (t === node) return total + off; total += t.nodeValue.length; }
    return 0;
  }
  function blockRange(b, s, e) {
    const r = document.createRange();
    let total = 0, set = false;
    const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      const len = t.nodeValue.length;
      if (!set && s < total + len) { r.setStart(t, s - total); set = true; }
      if (set && e <= total + len) { r.setEnd(t, e - total); return r; }
      total += len;
    }
    return set ? r : null;
  }
  function ttsStart(fromRange = null) {
    if (!ch) return; // the chapter is still on its way
    if (!('speechSynthesis' in window)) { toast(T('This browser can’t read aloud.')); return; }
    hidePanels();
    tts.on = true; tts.paused = false; tts.fails = 0; tts.empty = 0;
    // From the first words on the page (not the top of the paragraph a page break cut through, nor the chapter's start).
    tts.list = sentencesFrom(fromRange || (ch && rangeOf(visibleOffset(), visibleOffset() + 1)) || null);
    tts.i = 0; tts.chapter = n;
    el.classList.add('is-reading');
    ttsBtn.setAttribute('aria-pressed', 'true');
    if (navigator.mediaSession) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({ title: d?.title || book.title, artist: (book.authors || []).join(', '), album: chapterLabel() });
        navigator.mediaSession.setActionHandler('play', () => ttsPause(false));
        navigator.mediaSession.setActionHandler('pause', () => ttsPause(true));
      } catch {}
    }
    drawTts();
    speak();
  }
  function speak() {
    if (!tts.on || tts.paused) return;
    // only when something is still speaking: Safari on iPhone can drop the next sentence after a needless cancel()
    if (synth().speaking || synth().pending) synth().cancel();
    if (tts.sleep && tts.sleep > 0 && Date.now() >= tts.sleepAt) { ttsPause(true); toast(T('Sleep timer: stopped reading.')); return; }
    if (tts.i >= tts.list.length) {
      if (tts.sleep === -1) { ttsStop(); toast(T('Sleep timer: stopped at the end of the chapter.')); return; }
      // Into the next chapter; a run of chapters with nothing to read (pictures, blank pages) stops it.
      if (!tts.list.length && ++tts.empty > 3) { ttsStop(); return; }
      if (tts.list.length) tts.empty = 0;
      if (d && canNext()) { go(n + 1, { tts: true }); return; }
      ttsStop();
      return;
    }
    const s = tts.list[tts.i];
    const u = new SpeechSynthesisUtterance(s.text);
    u.lang = d?.language || lang();
    u.rate = prefs.rate;
    const v = voices().find((x) => x.name === prefs.voice) || voices().find((x) => x.default) || voices()[0];
    if (v) u.voice = v;
    u.onend = () => { if (!tts.on || tts.paused || tts.list[tts.i] !== s) return; tts.fails = 0; tts.i++; speak(); };
    // A voice that can't speak (none installed, an online voice offline) used to skip on a sentence at a time,
    // racing through whole chapters, turning pages and saving the place as it went (ebi 2026-12-16: chapter 1 →
    // chapter 8 → the end). One retry, then it stops where it is.
    u.onerror = (e) => {
      if (e.error === 'interrupted' || e.error === 'canceled' || !tts.on || tts.list[tts.i] !== s) return;
      if (++tts.fails >= 2) { ttsPause(true); toast(T('Read aloud stopped: this voice isn’t working. Try another voice, or check the device’s speech settings.')); return; }
      setTimeout(speak, 400);
    };
    lightUp(s);
    synth().speak(u);
    touched();
  }
  function lightUp(s) {
    const r = s.b.isConnected && blockRange(s.b, s.s, s.e);
    if (window.CSS?.highlights && r) CSS.highlights.set('bk-tts', new Highlight(r));
    // Keep the sentence on screen: the page turns (or the text scrolls) along with the voice.
    if (!r) return;
    if (isPages()) {
      // A sentence that runs across a page break stays on the page you're on (read aloud started at the top of
      // page 2 used to turn back to page 1, where the sentence began).
      const boxes = r.getClientRects(), fr = frame.getBoundingClientRect();
      const from = boxes.length ? spreadAt(boxes[0], fr) : spreadOf(r.startContainer);
      const to = boxes.length ? spreadAt(boxes[boxes.length - 1], fr) : from;
      if (spread < from || spread > to) { spread = from; place(); save(); }
    } else {
      const rr = r.getBoundingClientRect(), b = body.getBoundingClientRect();
      if (rr.bottom > b.bottom - 90 || rr.top < b.top + topLine()) body.scrollTo({ top: body.scrollTop + rr.top - b.top - body.clientHeight * 0.3, behavior: scrollMode() });
    }
  }
  function ttsPause(p) {
    tts.paused = p;
    if (p) synth().cancel(); else speak();
    drawTts();
  }
  function ttsStop() {
    tts.on = false; tts.paused = false;
    try { synth()?.cancel(); } catch {}
    if (window.CSS?.highlights) CSS.highlights.delete('bk-tts');
    clearInterval(tts.timer); tts.timer = null;
    el.classList.remove('is-reading');
    ttsBtn.setAttribute('aria-pressed', 'false');
    ttsEl.hidden = true; ttsEl.replaceChildren();
  }
  function drawTts() {
    if (!tts.on) return;
    ttsEl.hidden = false;
    const vs = voices();
    const vsel = vs.length > 1 ? h('select', { class: 'bk-tts-voice', 'data-native': true, 'aria-label': T('Voice'), title: vs.find((v) => v.name === prefs.voice)?.name || '' },
      vs.map((v) => h('option', { value: v.name, selected: v.name === prefs.voice, title: v.name }, voiceName(v.name)))) : null;
    vsel?.addEventListener('change', () => { prefs = cleanPrefs({ ...prefs, voice: vsel.value }); savePrefs(prefs); tts.fails = 0; if (tts.paused) ttsPause(false); else speak(); drawTts(); });
    const rsel = h('select', { class: 'bk-tts-voice bk-tts-rate', 'data-native': true, 'aria-label': T('Speed') }, RATES.map((r) => h('option', { value: String(r), selected: r === prefs.rate }, `${r.toLocaleString(locale)}×`)));
    rsel.addEventListener('change', () => { prefs = cleanPrefs({ ...prefs, rate: Number(rsel.value) }); savePrefs(prefs); speak(); });
    const sleepLeft = tts.sleep > 0 ? Math.max(0, Math.ceil((tts.sleepAt - Date.now()) / 60000)) : 0;
    ttsEl.replaceChildren(
      h('button', { type: 'button', class: 'bk-r-btn', 'aria-label': T('Back a sentence'), onclick: () => { tts.i = Math.max(0, tts.i - 1); tts.paused = false; tts.fails = 0; speak(); drawTts(); } }, svg('rew')),
      h('button', { type: 'button', class: 'bk-r-btn bk-tts-play', 'aria-label': tts.paused ? T('Play') : T('Pause'), onclick: () => { tts.fails = 0; ttsPause(!tts.paused); } }, svg(tts.paused ? 'play' : 'pause')),
      h('button', { type: 'button', class: 'bk-r-btn', 'aria-label': T('Next sentence'), onclick: () => { tts.i++; tts.paused = false; speak(); drawTts(); } }, svg('fwd')),
      rsel,
      h('button', { type: 'button', class: `bk-tts-chip${tts.sleep ? ' on' : ''}`, 'aria-label': T('Sleep timer'), onclick: () => cycleSleep() }, svg('moon'),
        tts.sleep === -1 ? T('Chapter end') : tts.sleep ? T('{0} min', sleepLeft) : T('Sleep')),
      vsel,
      h('button', { type: 'button', class: 'bk-r-btn', 'aria-label': T('Stop reading aloud'), onclick: () => ttsStop() }, svg('x')));
  }
  function cycleSleep() {
    const i = SLEEPS.indexOf(tts.sleep);
    tts.sleep = SLEEPS[(i + 1) % SLEEPS.length];
    tts.sleepAt = tts.sleep > 0 ? Date.now() + tts.sleep * 60000 : 0;
    clearInterval(tts.timer);
    if (tts.sleep > 0) tts.timer = setInterval(() => { if (tts.on) { drawTts(); if (Date.now() >= tts.sleepAt && !tts.paused) { ttsPause(true); toast(T('Sleep timer: stopped reading.')); clearInterval(tts.timer); } } }, 30000);
    drawTts();
  }

  // ---------- chapters ----------
  async function fetchChapter(i) {
    if (cache.has(i)) return cache.get(i);
    const p = ahead?.(i) || api(`/api/books/${book.id}/chapter/${i}`); // (ahead: the book's page has it on its way already)
    cache.set(i, p);
    p.catch(() => cache.delete(i));
    while (cache.size > 4) cache.delete(cache.keys().next().value);
    return p;
  }
  // the picture a chapter opens with, if it does: there when the page is turned
  function pictureAhead(c, resUrl) {
    const m = /<img\b[^>]*?\bsrc\s*=\s*(["'])(.*?)\1/i.exec(c.html.slice(0, 3000));
    const r = m && resolveHref(c.base, m[2].replace(/&amp;/g, '&'));
    if (r) new Image().src = resUrl(r.path);
  }
  let token = 0;
  // offset: a character in the chapter (the exact spot); pos: 0-1 down it (older saves); search: { q, index } the
  // index-th match; walked: came here by turning forward; jumped: a jump (true: Back chip for 10 s, 'sticky': until used).
  let retry = null; // the chapter that couldn't load: Try again (or the connection coming back) loads it
  async function go(i, opts = {}) {
    const { pos = 0, offset = null, frag = null, end = false, find = null, search = null, mark = null, tts: keepTts = false, walked: byTurning = false, jumped = false } = opts;
    if (!d) return;
    retry = null;
    if (ch) save(true);
    // Until the new chapter is here there's no place in it: closing the book now keeps the one just saved (it used to
    // save the old page's position in the new chapter, often its end).
    ch = null;
    if (tts.on && !keepTts) ttsStop();
    hidePop(); hideRecap();
    if (!jumped) { clearTimeout(backTimer); if (back && !keepTts) { back = null; backEl.hidden = true; } }
    walked = byTurning;
    scrolledDown = 0;
    n = Math.max(0, Math.min(d.chapters.length - 1, i));
    const want = n, mine = ++token;
    if (!cache.has(n) || !page.firstChild) { page.replaceChildren(h('div', { class: 'bk-wait' }, h('span', { class: 'bk-spin' }))); foot.replaceChildren(); }
    let c;
    try { c = await fetchChapter(n); }
    catch (e) {
      if (mine !== token || closed) return;
      // Nothing of this chapter is on screen, so there's no place in it to save (the last save stays as it was).
      ch = null;
      // Try again only helps when the connection or the server failed; a refusal (viewing as someone, a missing book)
      // answers the same every time.
      const again = !(e?.status >= 400 && e.status < 500);
      retry = again ? () => go(want, opts) : null;
      if (jumped && back) drawBack(true); // the jump didn't get anywhere: the way back stays until used
      page.replaceChildren(h('div', { class: 'bk-empty', 'data-ui': '1' }, h('p', {}, e.message), again ? h('button', { type: 'button', class: 'chip', onclick: () => retry?.() }, T('Try again')) : null));
      drawStatus();
      return;
    }
    if (mine !== token || closed) return;
    ch = c;
    lastSaved = '';
    const resUrl = (p) => `/api/books/${book.id}/res?p=${encodeURIComponent(p)}`;
    if (isPages()) columns();
    page.replaceChildren(sanitizeChapter(document, c.html, { base: c.base, resUrl }));
    trimEnd(page);
    // (an empty last part, as some converted files end, is just the end screen: no "empty" note before it)
    if (!page.textContent.trim() && !page.querySelector('img') && n < d.chapters.length - 1) page.append(h('p', { class: 'bk-note', 'data-ui': '1' }, T('This part of the book is empty.')));
    typeset(page); // chapter openers, first lines, drop caps, page margins (book-style.js)
    const letters = (x) => x.textContent.replace(/\s+/g, '').length;
    listOnly = [...page.querySelectorAll('[data-toc], [data-toc-head]')].reduce((k, x) => k + letters(x), 0) >= Math.max(1, letters(page) * 0.7);
    // A play set as a table (Standard Ebooks and others: speaker | speech, a blank speaker for stage directions) reads
    // like a printed script instead: the name above the speech, no grid. Data tables (short cells both sides) stay.
    for (const t of page.querySelectorAll('table:not([data-toc-box])')) {
      const rows = [...t.rows].filter((r) => r.cells.length === 2);
      if (rows.length < 4 || rows.length < t.rows.length * 0.8) continue;
      const who = rows.map((r) => r.cells[0].textContent.trim()), said = rows.map((r) => r.cells[1].textContent.trim());
      const avg = (a) => a.reduce((x, y) => x + y.length, 0) / a.length;
      if (who.filter((x) => x.length <= 40).length >= who.length * 0.97 && avg(who) <= 20 && avg(said) >= 30) t.classList.add('bk-script');
    }
    // A table used to lay out an equation or a figure (many empty cells), a list of one column or a page of links
    // (the contents of older Gutenberg books): no grid lines
    for (const t of page.querySelectorAll('table:not(.bk-script)')) {
      const cells = [...t.querySelectorAll('td, th')];
      if (cells.length >= 4 && cells.filter((c) => !c.textContent.trim() && !c.querySelector('img, svg')).length >= cells.length * 0.25) t.classList.add('bk-plain');
      else if (cells.length && ([...t.rows].every((r) => r.cells.length === 1) || cells.filter((c) => c.querySelector('a[data-href]')).length >= cells.length * 0.5)) t.classList.add('bk-plain');
    }
    // A picture inside a line of text (a formula, a symbol, a decorated letter) stays in the line; a picture on its
    // own is a centred block (books.css).
    for (const img of page.querySelectorAll('img')) {
      const box = img.parentElement?.closest('p, li, td, th, dd, dt, h1, h2, h3, h4, h5, h6, figcaption, blockquote');
      if (!box || !box.textContent.trim()) continue;
      // text right beside it on the same line (a <br> between them means a picture with a caption under it)
      const near = (dir) => { let x = img; while (x && x !== box) { let y = x[dir]; while (y && y.nodeType === 3 && !y.nodeValue.trim()) y = y[dir]; if (y) return y.nodeType === 3 || (y.nodeType === 1 && y.localName !== 'br' && y.textContent.trim()); x = x.parentElement; } return false; };
      if (/ex\b/.test(img.getAttribute('style') || '') || near('previousSibling') || near('nextSibling')) img.dataset.inline = '';
    }
    // A picture the file names but doesn't hold (a broken copy) would show as a broken-image box: it's left out.
    const gone = (img) => { img.dataset.missing = ''; delete img.dataset.wait; };
    const kept = new Set(); // pictures that came in exactly where their room was: nothing to lay out again
    const landed = (img) => {
      if (img.dataset.wait != null) {
        const w = img.offsetWidth, hh = img.offsetHeight;
        delete img.dataset.wait;
        if (Math.abs(img.offsetWidth - w) <= 1 && Math.abs(img.offsetHeight - hh) <= 1) kept.add(img);
      }
      inkOf(img);
    };
    for (const img of page.querySelectorAll('img')) {
      if (img.complete) { if (img.naturalWidth) landed(img); else gone(img); continue; }
      img.addEventListener('load', () => landed(img), { once: true });
      img.addEventListener('error', () => gone(img), { once: true });
    }
    // Verse set in <pre> (older Gutenberg files): the book's typeface and wrapping lines, not a code block.
    // (code has braces, assignments or keywords at the start of a line; verse has semicolons, so those don't count)
    for (const pre of page.querySelectorAll('pre')) {
      if (/[{}<>$]|\s=\s|^\s*(?:def|function|class|import|return|#include|var|let|const|if|for|while)\b/m.test(pre.textContent)) continue;
      pre.dataset.verse = '';
      // each line its own box (hanging indent for a wrap), its leading spaces kept
      const w = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT); const nodes = []; for (let t; (t = w.nextNode());) nodes.push(t);
      for (const t of nodes) if (t.nodeValue.includes('\n')) {
        const parts = t.nodeValue.split('\n');
        t.replaceWith(...parts.flatMap((x, k) => (k ? [document.createElement('br'), x] : [x])));
      }
      lineUp(pre, true);
    }
    markVerse();
    fitTextSize();
    if (!isPages()) { fitHeadings(); fitTables(); } // (pages: layout() does both, in the page's own columns)
    words = (page.textContent.match(/[\p{L}\p{N}]+/gu) || []).length;
    titleEl.lastChild.textContent = chapterLabelOf(chapterLabel());
    const last = isLast();
    const chapterNumber = chapterMap.bySection[n];
    // The end screen: Finished marks the book (if paging there hasn't already) and closes it.
    const doneBtn = () => h('button', { type: 'button', class: 'chip primary', onclick: () => { if (isPages()) spread = spreads - 1; if (!finishedNow && !d?.progress?.done) { finishedNow = true; save(true, { finished: true }); } else save(true); leaveReader(); } }, svg('check'), T('Finished'));
    if (last) page.append(h('div', { class: 'bk-done', 'data-ui': '1' },
      d.cover ? h('img', { class: 'bk-done-cover', src: d.cover, alt: '', onerror: (e) => e.target.remove() }) : null,
      h('p', { class: 'bk-kick' }, T('The end')), h('p', { class: 'bk-done-title' }, d.title),
      d.authors?.[0] ? h('p', { class: 'bk-done-by' }, d.authors.join(', ')) : null, doneBtn()));
    foot.replaceChildren(
      n > 0 ? h('button', { type: 'button', class: 'chip', onclick: () => go(n - 1, { end: true }) }, svg('prev'), T('Previous')) : h('span'),
      h('span', { class: 'bk-r-where' }, chapterNumber == null ? '' : T('{0} of {1}', chapterNumber, chapterMap.total)),
      canNext() ? h('button', { type: 'button', class: 'chip primary', onclick: () => go(n + 1) }, T('Next chapter'), svg('next')) : h('span'));
    renderMarks();
    el.classList.remove('bars-hidden');
    shownAt = Date.now();
    // The saved place, held while pictures above it load and push the text down (until someone turns or scrolls).
    const findNode = () => {
      if (mark != null) return page.querySelector(`[data-mark="${mark}"], [data-fr="${mark}"]`);
      if (search) return searchHit(search);
      if (!find) return null;
      const esc = find.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'gu');
      const text = textNodes().map((t) => t.nodeValue).join('');
      let k = 0;
      for (const m of text.matchAll(re)) {
        if (k++ === find.index) { const r = rangeOf(m.index, m.index + find.name.length); if (r) { const w = h('span', { class: 'bk-found' }); try { r.surroundContents(w); return w; } catch { return r.startContainer; } } }
      }
      return null;
    };
    const target = findNode();
    const settle = (again = false) => {
      quietUntil = Date.now() + 400;
      if (isPages()) layout();
      const exact = offset != null && showOffset(offset);
      if (!exact) {
        if (isPages()) { spread = end ? spreads - 1 : Math.round(Math.max(0, Math.min(1, pos)) * (spreads - 1)); place(false); }
        else body.scrollTop = end ? body.scrollHeight : pos * (body.scrollHeight - body.clientHeight);
      }
      if (frag) jump(frag);
      if (target) { showNode(target); if (!again) flash(target.nodeType === 1 ? target : target.parentElement); }
      lastY = body.scrollTop;
      markHere(false, !exact || Boolean(frag || target)); // opened at a saved character: that character stays the place
      drawStatus();
      // Turned forward onto a one-page last chapter: the end screen is the page you turned to.
      if (walked && !again && atEnd()) finishBook();
    };
    if (!isPages() || body.scrollTop) body.scrollTop = 0;
    requestAnimationFrame(() => {
      settle();
      const pinned = {}; pin = pinned;
      // Pictures that load late push text around: keep the same words on screen.
      // So does the book's typeface when it arrives after the first layout (a fresh visit): the fallback font sets the
      // text shorter, so the page count came out short and the chapter's last page couldn't be reached.
      const reflow = () => { if (pin === pinned && !g) { const keep = anchor ?? here; if (isPages()) layout(); if (!showOffset(keep)) settle(true); } };
      for (const img of page.querySelectorAll('img')) { img.addEventListener('load', () => { if (!kept.has(img)) reflow(); }, { once: true }); img.addEventListener('error', reflow, { once: true }); }
      onFonts = () => { if (pin === pinned) reflow(); else if (!g) { const keep = anchor ?? here; if (isPages()) layout(); showOffset(keep); drawStatus(); } };
      if (document.fonts && document.fonts.status !== 'loaded') { const mine = onFonts; document.fonts.ready.then(() => { if (onFonts === mine) mine(); }); }
      if (keepTts && tts.on) { tts.list = sentencesFrom(null); tts.i = 0; tts.chapter = n; speak(); }
      if (jumped && back) drawBack(jumped === 'sticky');
    });
    save();
    // The next chapter (and the one before) ready, so turning across a chapter's edge is instant.
    // (still this chapter by then: turned back to the start, "the one before" was chapter -1; and not in a closed book)
    const near = (i, ms, ahead = false) => { if (i >= 0 && i < d.chapters.length) setTimeout(() => { if (!closed && n === want) fetchChapter(i).then((c) => { if (ahead && !closed) pictureAhead(c, resUrl); }).catch(() => {}); }, ms); };
    near(want + 1, 800, true);
    near(want - 1, 2500);
    if (panel) renderPanel();
    return true;
  }

  const start = async () => {
    retry = null;
    if (!page.firstChild) page.append(h('div', { class: 'bk-wait is-late', 'data-ui': '1' }, h('span', { class: 'bk-spin' }))); // a slow start isn't a blank page
    const info = api(`/api/books/${book.id}`, { headers: { 'X-Lilin-Reading': '1' } });
    // The chapter it most likely opens at, asked for at the same time instead of after the answer.
    const likely = book.format === 'pdf' ? null : openingAt(book, at, unsent());
    if (likely != null) fetchChapter(likely).catch(() => {}); // (from the start: only its contents say where that is)
    try { d = await info; }
    catch (e) {
      if (closed) return;
      const again = !(e?.status >= 400 && e.status < 500);
      retry = again ? () => { page.replaceChildren(h('div', { class: 'bk-wait', 'data-ui': '1' }, h('span', { class: 'bk-spin' }))); start(); } : null;
      page.replaceChildren(h('div', { class: 'bk-empty', 'data-ui': '1' }, h('p', {}, e.message), again ? h('button', { type: 'button', class: 'chip', onclick: () => retry?.() }, T('Try again')) : null)); // (in the frame apply() gave it: loose in the body it lay under the bar, and Try again opened the book there)
      return;
    }
    if (closed) return;
    // Whoever opened this guessed wrong and it's a PDF: hand over to the PDF viewer, never "couldn't read".
    if (d.format === 'pdf' && onPdf) { closed = true; dispose(); el.className = 'bk-reader'; el.removeAttribute('data-theme'); el.replaceChildren(); onPdf(d); return; }
    titleEl.firstChild.textContent = d.title;
    if (d.language) page.lang = d.language;
    if (!d.chapters.length) { page.replaceChildren(h('div', { class: 'bk-empty' }, h('p', {}, T('Lilin couldn’t read this file. Download it to open it elsewhere.')))); return; }
    chapterMap = chapterPositions(d);
    let p = d.progress;
    base = Number.isFinite(p?.at) ? p.at : null;
    // a place saved here while offline that the server never got (and nothing newer since): that's where to open
    const u = unsent();
    if (u && !at) {
      if (!p || !(p.at > u.t)) { p = { ...plainPlace(u), done: u.finished ? 1 : 0, at: u.t }; sendPlace(plainPlace(u)); }
      else offline().forgetPlace(book.id);
    }
    if (at) {
      // Opened at a highlight or a chapter while you're somewhere else in the book: the way back to your place, as after
      // any jump (a highlight's stays until it's used, and only looking at one doesn't move your place).
      const elsewhere = !at.reopened && p && (!p.done || readingAgain(p)) && p.percent >= 1 && (p.chapter !== at.chapter || at.mark != null || at.frag);
      if (elsewhere) {
        const num = chapterMap?.bySection[p.chapter];
        back = { chapter: p.chapter, offset: Number.isInteger(p.offset) ? p.offset : null, pos: p.pos || 0, label: num != null ? T('Ch {0}', num) : chapterLabelOf(chapterName(p.chapter)) };
      }
      peeking = Boolean(elsewhere && at.mark != null);
      await go(at.chapter ?? 0, { frag: at.frag || null, pos: at.pos || 0, offset: Number.isInteger(at.offset) ? at.offset : null, mark: at.mark ?? null, jumped: elsewhere ? (at.mark != null ? 'sticky' : true) : false });
    } else if (p && (!p.done || readingAgain(p))) {
      await go(p.chapter, { pos: p.pos, offset: Number.isInteger(p.offset) ? p.offset : null });
      if (Date.now() - (p.at || 0) > 2 * DAY && (p.pos > 0.02 || p.chapter > 0)) requestAnimationFrame(() => requestAnimationFrame(() => showRecap(p.at)));
    } else {
      const first = firstSection(d); // past the cover, the licence and the contents
      await go(first.chapter, { frag: first.frag });
    }
    if (!closed) showTip();
    loadMarks();
    loadBookmarks();
  };
  // Keyboard and screen-reader focus goes into the reader (and back to the button that opened it on close).
  const opener = document.activeElement;
  requestAnimationFrame(() => { if (!closed && !el.contains(document.activeElement)) body.focus({ preventScroll: true }); });
  start();

  function dispose() {
    ttsStop();
    clearTimeout(saveTimer); clearTimeout(backTimer); clearTimeout(hereTimer); clearTimeout(aheadTimer);
    clearInterval(tick); clearInterval(warmTimer);
    document.removeEventListener('keydown', keys, true);
    document.removeEventListener('visibilitychange', leave);
    document.removeEventListener('selectionchange', onSel);
    window.removeEventListener('pagehide', leave);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('online', onOnline);
    document.fonts?.removeEventListener('loadingdone', fontsDone);
    if (themeMeta && themeWas) themeMeta.content = themeWas;
  }
  return {
    close() {
      closed = true;
      save(true);
      flushTime(true);
      left({ closed: true });
      dispose();
      try { sessionStorage.removeItem('lilin:books:open'); } catch {}
      onClose(lastSend);
      if (opener?.isConnected && opener !== document.body) opener.focus?.({ preventScroll: true });
    },
  };
}
