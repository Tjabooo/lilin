// The look a book's own stylesheet gives its text, cut down to what's safe and fits the reader: centred and
// right-aligned lines, italics, bold, small caps, underlines, indents and hanging lists, quote margins, smaller or
// bigger type, picture widths, grey text. Colours (other than grey, which becomes the reader's dim colour), fonts,
// line spacing, vertical margins, positions and everything else are left to the reader and its themes.
// Used twice: src/book-files.js turns an EPUB's classes into inline styles with it, and the reader (book-reader.js)
// keeps a chapter's style attributes only after running them through it again.

// "margin: 0 0 0 3em" → the four sides.
function sides(v) {
  const p = v.trim().split(/\s+/);
  if (p.length === 1) return [p[0], p[0], p[0], p[0]];
  if (p.length === 2) return [p[0], p[1], p[0], p[1]];
  if (p.length === 3) return [p[0], p[1], p[2], p[1]];
  return p.slice(0, 4);
}

// A length → em (px at 16, pt at 12), or null for anything else (vw, calc(), …). % stays % (kind 'pct').
function length(v) {
  const m = /^(-?\d*\.?\d+)(em|rem|px|pt|%)?$/i.exec(String(v).trim());
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] || (n === 0 ? 'em' : '')).toLowerCase();
  if (unit === 'em' || unit === 'rem') return { n, unit: 'em' };
  if (unit === 'px') return { n: n / 16, unit: 'em' };
  if (unit === 'pt') return { n: n / 12, unit: 'em' };
  if (unit === '%') return { n, unit: '%' };
  return null;
}
const round = (n) => Math.round(n * 1000) / 1000;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const em = (v, lo, hi) => { const l = length(v); return l && l.unit === 'em' ? `${round(clamp(l.n, lo, hi))}em` : null; };

// "#bcbdc0" / "gray" / "rgb(120,120,120)" → true when it's a mid grey (the colour books use for less important text).
function isGrey(v) {
  const s = String(v).trim().toLowerCase();
  if (/^(gray|grey|darkgray|darkgrey|dimgray|dimgrey|silver|lightgray|lightgrey)$/.test(s)) return true;
  let r, g, b;
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (m) {
    const x = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
    [r, g, b] = [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16));
  } else if ((m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(s))) {
    [r, g, b] = [m[1], m[2], m[3]].map(Number);
  } else return false;
  return Math.max(r, g, b) - Math.min(r, g, b) < 24 && r >= 0x50 && r <= 0xd8;
}

// One declaration → [prop, value] pairs the reader allows (none when it isn't one of them).
function allow(prop, value) {
  const p = prop.trim().toLowerCase();
  const v = value.replace(/!important/i, '').trim().toLowerCase();
  if (!v || /[;{}<>\\]|url\(|expression|var\(/.test(v)) return [];
  switch (p) {
    case 'text-align': return /^(center|right)$/.test(v) ? [[p, v]] : [];
    case 'font-style': return /^(italic|oblique|normal)$/.test(v) ? [[p, v === 'oblique' ? 'italic' : v]] : [];
    case 'font-weight': return /^(bold|bolder|normal|[1-9]00)$/.test(v) ? [[p, v]] : [];
    case 'font-variant': case 'font-variant-caps': return /^(small-caps|all-small-caps|normal)$/.test(v) ? [['font-variant-caps', v]] : [];
    case 'text-transform': return /^(uppercase|lowercase|capitalize|none)$/.test(v) ? [[p, v]] : [];
    case 'text-decoration': case 'text-decoration-line': {
      const words = v.split(/\s+/).filter((w) => /^(underline|line-through|overline|none)$/.test(w));
      return words.length ? [['text-decoration-line', words.join(' ')]] : [];
    }
    case 'vertical-align': {
      if (/^(super|sub|baseline|middle)$/.test(v)) return [[p, v]];
      const m = /^(-?\d*\.?\d+)(ex|em)$/.exec(v); // a formula sitting on the baseline: a small offset in ex or em
      return m && Math.abs(+m[1]) <= 3 ? [[p, `${round(+m[1])}${m[2]}`]] : [];
    }
    // A size in ex is a formula picture sized to the text it sits in (MathJax in Project Gutenberg's maths books):
    // without it a one-line equation filled the column. Only ex: other sizes stay the reader's call.
    case 'height': { const m = /^(\d*\.?\d+)ex$/.exec(v); return m && +m[1] >= 0.3 && +m[1] <= 60 ? [[p, `${round(+m[1])}ex`]] : []; }
    case 'font-family': {
      const generic = v.split(',').map((f) => f.trim().replace(/["']/g, '')).find((f) => f === 'monospace' || f === 'sans-serif');
      return generic === 'monospace' ? [[p, 'monospace']] : generic === 'sans-serif' ? [[p, 'var(--body, sans-serif)']] : [];
    }
    case 'font-size': {
      const named = { 'xx-small': 0.6, 'x-small': 0.7, small: 0.85, smaller: 0.85, medium: 1, large: 1.15, larger: 1.15, 'x-large': 1.4, 'xx-large': 1.7 };
      if (named[v]) return [[p, `${named[v]}em`]];
      const l = length(v);
      if (!l) return [];
      const n = l.unit === '%' ? l.n / 100 : l.n;
      return [[p, `${round(clamp(n, 0.6, 2))}em`]];
    }
    // Only hanging indents (lists, notes): first-line indents and paragraph spacing are the reader's call.
    // Side margins and hanging indents are capped at 12% of the column, so a quote set in by 6em still reads on a
    // phone ("min(6em, 12%)"; already capped values pass the reader's re-check as they are).
    case 'text-indent': {
      const capped = /^max\(\s*(-[\d.]+em)\s*,\s*-12%\s*\)$/.exec(v);
      const x = em(capped ? capped[1] : v, -4, 0);
      return x && x !== '0em' ? [[p, parseFloat(x) < -1.5 ? `max(${x}, -12%)` : x]] : [];
    }
    case 'margin-left': case 'margin-right': case 'padding-left': case 'padding-right': {
      if (v === 'auto' && p.startsWith('margin')) return [[p, 'auto']];
      const capped = /^min\(\s*([\d.]+em)\s*,\s*12%\s*\)$/.exec(v);
      const x = em(capped ? capped[1] : v, 0, 6);
      return x && x !== '0em' ? [[p, parseFloat(x) > 1.5 ? `min(${x}, 12%)` : x]] : [];
    }
    case 'margin': case 'padding': {
      const s = sides(v);
      return [...allow(`${p}-right`, s[1]), ...allow(`${p}-left`, s[3])];
    }
    case 'width': {
      const x = /^(\d*\.?\d+)ex$/.exec(v);
      if (x) return +x[1] >= 0.3 && +x[1] <= 120 ? [[p, `${round(+x[1])}ex`]] : [];
      const l = length(v); return l && l.unit === '%' && l.n >= 15 && l.n < 100 ? [[p, `${round(l.n)}%`]] : []; }
    case 'color': return isGrey(v) ? [[p, 'var(--bk-dim)']] : [];
    default: return [];
  }
}

// "a: b; c: d" → [[a, b], [c, d]] (as written: allow() checks them).
export function parseDecls(text) {
  return String(text || '').split(';').map((d) => {
    const i = d.indexOf(':');
    return i > 0 ? [d.slice(0, i).trim(), d.slice(i + 1).trim()] : null;
  }).filter(Boolean);
}

// Declarations → the safe inline style (later ones win), '' when nothing is left. The values that come out are
// accepted again as they are (the reader re-checks what the server made): var(--bk-dim) and var(--body) only.
export function safeStyle(decls) {
  const out = new Map();
  for (const [prop, value] of decls) {
    const p = String(prop).trim().toLowerCase();
    const v = String(value).trim();
    if (p === 'color' && v === 'var(--bk-dim)') { out.set(p, v); continue; }
    if (p === 'font-family' && v === 'var(--body, sans-serif)') { out.set(p, v); continue; }
    for (const [k, x] of allow(p, v)) out.set(k, x);
  }
  // A width only means something for a block that's centred by its margins (a picture's box).
  if (out.has('width') && !/ex$/.test(out.get('width')) && !(out.get('margin-left') === 'auto' && out.get('margin-right') === 'auto')) out.delete('width');
  return [...out].map(([k, v]) => `${k}: ${v}`).join('; ');
}

// ---------- the page, once a chapter is in it (book-reader.js calls typeset before it measures anything) ----------

// A heading that is only a number: "8", "IV.", "[ 3 ]", "— I —", "Chapter 12", "CHAPTER TWENTY-ONE", "Part Two".
const NUMBER_WORDS = '(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:the\\s+)?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last))';
const LABELS = '(?:chapter|part|book|volume|canto|kapitel|del|teil|buch|chapitre|partie|livre|cap[ií]tulo|parte|libro|capitolo|hoofdstuk)';
const NUMBER_HEAD = new RegExp(`^[\\s[(—–\\-•·*]*(?:(${LABELS})\\s+)?(?:(\\d{1,3})|([ivxlcdm]{1,7})|(${NUMBER_WORDS}))[\\s.:\\])—–\\-•·*]*$`, 'i');
// → null, or how it's set: kind '' (figures or words: the display face) or 'roman' (the book's serif: a lone "I" in a
// heavy sans is only a bar), and whether a word goes with it ("Chapter").
export function numberHead(text) {
  const m = NUMBER_HEAD.exec(String(text || '').replace(/\s+/g, ' '));
  if (!m || (m[4] && !m[1])) return null; // ("Seven" alone is a title)
  return { kind: m[3] ? 'roman' : '', label: Boolean(m[1]) };
}

// "CHAPTER 1. Loomings.", "Chapter I: An Unexpected Party", "BOOK I. INSCRIPTIONS": how many characters the number
// takes at the start of a heading that goes on with the name; 0 when it isn't one.
const NUMBER_START = new RegExp(`^\\s*${LABELS}\\s+(?:\\d{1,3}|[ivxlcdm]{1,7}|${NUMBER_WORDS})\\s*(?:[.:—–]|\\s-\\s)[\\s.:—–-]*(?=[“"‘'(]?[\\p{L}\\d])`, 'iu');
export const numberStart = (text) => NUMBER_START.exec(String(text || ''))?.[0].length || 0;

// (at the top of a chapter also without the word: "1. Nabokov's Puppet Show", "IV. Laying Plans")
const BARE_START = /^\s*(?:\d{1,3}|[IVX]{1,6})\.\s+(?=[“"‘'(]?\p{L}{2})/u;
export const bareStart = (text) => BARE_START.exec(String(text || ''))?.[0].length || 0;

const HEADS = 'h1, h2, h3, h4';
const isHead = (x) => /^h[1-4]$/.test(x.localName);
const words = (x) => x.textContent.replace(/[\s\u00a0\u200b]+/g, ' ').trim();
const styleOf = (x) => x.getAttribute('style') || '';
// The next block after x in reading order, stepping out of and into boxes; null at the end. Empty ones are passed over.
function nextBlock(x, page) {
  for (;;) {
    while (x && x !== page && !x.nextElementSibling) x = x.parentElement;
    if (!x || x === page) return null;
    x = x.nextElementSibling;
    if (x.hasAttribute('data-ui')) return null;
    while (x.localName === 'div' && x.firstElementChild && ![...x.childNodes].some((c) => c.nodeType === 3 && c.nodeValue.trim())) x = x.firstElementChild;
    if (words(x) || x.matches('img, hr, table') || x.querySelector('img, hr')) return x;
  }
}

// The size of an element's text when every word in it sits in spans of one size ("<p><span style="font-size: .6em">…"):
// it moves up to the element itself. Left on the spans, the lines keep the height of the bigger size around them.
function liftSize(p) {
  for (let k = 0; k < 4; k++) {
    const kids = [...p.childNodes].filter((x) => x.nodeType === 1 ? words(x) || x.querySelector('img') : x.nodeValue.trim());
    if (!kids.length || kids.some((x) => x.nodeType !== 1 || !x.matches('span, b, strong, i, em, a, font'))) return;
    const sizes = new Set(kids.map((x) => x.style.fontSize));
    if (sizes.size === 1 && kids[0].style.fontSize.endsWith('em')) {
      p.style.fontSize = `${Math.round((parseFloat(p.style.fontSize) || 1) * parseFloat(kids[0].style.fontSize) * 1000) / 1000}em`;
      for (const x of kids) x.style.removeProperty('font-size');
    } else if (kids.length > 1 || kids[0].style.fontSize) return;
    else { // one wrapper without a size of its own: look inside it
      const inner = [...kids[0].childNodes].filter((x) => x.nodeType === 1 ? words(x) : x.nodeValue.trim());
      if (inner.length !== 1 || inner[0].nodeType !== 1 || !inner[0].style.fontSize.endsWith('em')) return;
      kids[0].style.fontSize = inner[0].style.fontSize; inner[0].style.removeProperty('font-size');
    }
  }
}
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;

// ---------- a book's own contents page ----------
// Every file dresses it differently (underlined links in three sizes, a table with a grid, one link per <br>, centred
// lines): here each entry becomes a row of its own, wide enough to tap, and a run of bare chapter numbers a set of
// tiles (books.css [data-toc]). Lists of illustrations and cantos are the same thing. Not a letter changes.
export const TOC_HEAD = /^\W*(?:(?:table of )?contents|contents page|(?:list of )?(?:illustrations|cantos|figures|maps|plates|tables|chapters)|table des mati[eè]res|sommaire|[ií]ndice|sum[aá]rio|inneh[åa]ll(?:sf[öo]rteckning)?|inhalt(?:sverzeichnis)?|indhold(?:sfortegnelse)?|innhold(?:sfortegnelse)?|inhoud(?:sopgave)?|sis[äa]llys(?:luettelo)?|spis tre[śs]ci)\W*$/iu;
export const TOC_NUM = /^[\s[(]*(?:\d{1,4}|[ivxlc]{1,7})[\s.:\])]*$/i;
export const TOC_PART = new RegExp(`^(?:part|book|volume|act|del|bok|akt|teil|buch|band|partie|livre|tome|acte|parte|libro|tomo|atto|deel|boek)\\s+(?:\\d{1,3}|[ivxlc]{1,7}|${NUMBER_WORDS})(?![\\p{L}\\d])`, 'iu');
const TOC_PARTS = '[data-toc], [data-toc] *, [data-toc-head]';
const TOC_BLOCK = 'p, li, dd, dt, h1, h2, h3, h4, h5, h6, td, th, div, blockquote';
const emOf = (v) => Number(/(-?\d*\.?\d+)em/.exec(v || '')?.[1] || 0);

function contentsPage(page) {
  const doc = page.ownerDocument;
  const links = [...page.querySelectorAll('a[data-href]')].filter((a) => words(a) && !a.closest('sup') && !/noteref/.test(a.dataset.epubType || ''));
  if (links.length < 4) return;
  // one paragraph with an entry per <br>: each line gets a box
  for (const el of new Set(links.map((a) => a.closest(TOC_BLOCK)))) {
    if (!el || el === page || !page.contains(el)) continue;
    const kids = [...el.childNodes];
    if (kids.filter((x) => x.localName === 'br').length < 2 || kids.filter((x) => x.nodeType === 1 && (x.matches('a[data-href]') || x.querySelector('a[data-href]'))).length < 3) continue;
    if (kids.some((x) => x.nodeType === 1 && x.matches(TOC_BLOCK))) continue;
    let run = [];
    const wrap = (end) => { if (run.some((x) => x.textContent.trim())) { const box = doc.createElement('div'); end ? el.insertBefore(box, end) : el.append(box); box.append(...run); } run = []; };
    for (const x of kids) { if (x.localName === 'br') { wrap(x); x.dataset.tocGap = ''; } else run.push(x); }
    wrap(null);
  }
  // the row each link is in: its table row when that's one entry, else the nearest block
  const rowOf = new Map(), rows = new Map();
  const place = (a, row) => { rowOf.set(a, row); if (!rows.has(row)) rows.set(row, []); rows.get(row).push(a); };
  for (const a of links) {
    const tr = a.closest('tr');
    const one = tr && page.contains(tr) && new Set([...tr.querySelectorAll('a[data-href]')].map((x) => x.dataset.href)).size === 1;
    const row = one ? tr : a.closest(TOC_BLOCK);
    if (row && row !== page && page.contains(row)) place(a, row);
  }
  // "Part One" with its chapters in a list inside the same item: the part's own words get a box of their own
  for (const [row, own] of [...rows]) {
    const inner = [...row.children].find((x) => (rows.has(x) && x !== row) || [...x.querySelectorAll('a[data-href]')].some((a) => rowOf.has(a) && rowOf.get(a) !== row));
    if (!inner) continue;
    rows.delete(row);
    const before = [...row.childNodes].slice(0, [...row.childNodes].indexOf(inner));
    if (!own.every((a) => before.some((x) => x.contains(a)))) continue;
    const box = doc.createElement('div');
    row.insertBefore(box, inner); box.append(...before);
    rows.set(box, own);
  }
  // where everything stands, in letters from the top
  const at = new Map(); let total = 0;
  const walk = doc.createTreeWalker(page, 4);
  for (let t; (t = walk.nextNode());) { const len = t.nodeValue.replace(/\s+/g, '').length; if (len) { at.set(t, total); total += len; } }
  const span = (el) => { let from = -1, to = -1; const w = doc.createTreeWalker(el, 4); for (let t; (t = w.nextNode());) if (at.has(t)) { if (from < 0) from = at.get(t); to = at.get(t) + t.nodeValue.replace(/\s+/g, '').length; } return { from, to }; };
  const heads = [...page.querySelectorAll('p, div, h1, h2, h3, h4, h5, h6, th, td, caption')].filter((x) => x.textContent.length < 200 && TOC_HEAD.test(words(x)) && !x.querySelector('p, div, h1, h2, h3, h4, h5, h6'));
  const entries = [...rows].map(([el, own]) => ({ el, own, text: words(el), href: own[0].dataset.href, ...span(el) })).filter((r) => {
    const linked = r.own.reduce((k, a) => k + words(a).length, 0);
    return r.text.length <= (linked >= r.text.length * 0.9 ? 1200 : 400) && (linked >= r.text.length * 0.5 || (heads.length && r.text.length <= 120));
  }).sort((a, b) => a.from - b.from);
  // entries that follow each other with next to nothing between them; four make a contents list
  const runs = [];
  for (const r of entries) { const run = runs.at(-1); if (run && r.from - run.at(-1).to <= 80) run.push(r); else runs.push([r]); }
  for (const run of runs) {
    const from = run[0].from, to = run.at(-1).to;
    if (run.length < 4 || run.reduce((k, r) => k + r.to - r.from, 0) < (to - from) * 0.6) continue;
    const head = heads.findLast((x) => { const p = span(x); return p.to <= from && from - p.to <= 120; });
    // how deep each entry sits, from the book's own indents
    const deep = (el) => { let k = Math.max(0, emOf(el.style.marginLeft) + emOf(el.style.paddingLeft) + emOf(el.style.textIndent)); for (let x = el.parentElement; x && x !== page; x = x.parentElement) k += emOf(x.style.marginLeft) + emOf(x.style.paddingLeft) + (/^[ou]l$/.test(x.localName) ? 1.5 : 0); return k; };
    const depth = run.map((r) => deep(r.el));
    const steps = [...new Set(depth)].sort((a, b) => a - b).filter((x, k, all) => !k || x - all[k - 1] > 0.3);
    const parts = run.filter((r) => TOC_PART.test(r.text)).length;
    // the boxes round the list and nothing else: their margins, sizes and grids go
    for (const r of run) for (let x = r.el.parentElement; x && x !== page && !('tocBox' in x.dataset); x = x.parentElement) {
      const p = span(x);
      if (p.from < from - 120 || p.to > to + 120) break;
      x.dataset.tocBox = ''; x.removeAttribute('style');
    }
    // lines between the entries that link nowhere ("ACT I"), and empty ones that only made room
    const end = run.at(-1).el, start = head || run[0].el;
    for (const x of page.querySelectorAll('p, li, tr, h1, h2, h3, h4, h5, h6, dt, div, hr')) {
      if (!(start.compareDocumentPosition(x) & 4) || start.contains(x) || !(end.compareDocumentPosition(x) & 2) || run.some((r) => r.el.contains(x) || x.contains(r.el))) continue;
      if (x.querySelector('img') || x.parentElement.closest('[data-toc]')) continue;
      if (!/[\p{L}\p{N}]/u.test(words(x)) || /^(?:page|sida|seite|side|pagina|p[aá]gina|pág|pag)\W*$/i.test(words(x))) x.dataset.tocGap = ''; else if (!x.querySelector('a[data-href]')) { x.dataset.toc = 'sub'; x.removeAttribute('style'); }
    }
    run.forEach((r, i) => {
      const { el, text } = r, next = run[i + 1];
      const many = new Set(r.own.map((a) => a.dataset.href)).size;
      el.dataset.toc = many > 2 ? 'flow' : TOC_PART.test(text) && parts <= run.length / 2 ? 'part' : TOC_NUM.test(text) ? 'num' : '';
      // the number on one line and the name on the next, both going to the same place: one entry
      if (next && next.href === r.href && next.text !== text && text.length <= 24 && (TOC_NUM.test(text) || numberHead(text.replace(/\W+$/, '')) || TOC_PART.test(text) || new RegExp(`^${NUMBER_WORDS}$`, 'i').test(text))) el.dataset.toc = 'over';
      const level = Math.min(2, steps.findLastIndex((x) => depth[i] >= x));
      if (level > 0) el.dataset.level = level;
      for (const x of [el, ...el.querySelectorAll('[style]')]) { // the book's sizes and colours; a title in italics inside a line stays
        const slant = x !== el && x.style.fontStyle === 'italic' && words(x) !== text;
        x.removeAttribute('style');
        if (slant) x.style.fontStyle = 'italic';
      }
      for (const x of el.querySelectorAll('i, em')) if (words(x) === text) x.style.fontStyle = 'normal';
      // a page number in a column of its own stands at the right edge
      const cells = el.localName === 'tr' ? [...el.cells].filter((c) => words(c)) : [];
      if (cells.length > 1 && /^\d{1,4}$/.test(words(cells.at(-1)))) cells.at(-1).dataset.tocPage = '';
      const last = r.own.at(-1);
      if (r.own.length > 1 && /^(?:\d{1,4}|[ivxlc]{1,7})$/.test(words(last)) && text.endsWith(words(last)) && !last.closest('td')) last.dataset.tocPage = '';
      if (cells.length > 1 && TOC_NUM.test(words(cells[0]))) cells[0].dataset.tocNo = '';
    });
    // Tiles take five bare numbers or more, at least three of them side by side in one box; a lone "7" stays a row.
    const few = run.filter((r) => r.el.dataset.toc === 'num').length < 5;
    for (let i = 0; i < run.length;) {
      let k = i;
      while (k < run.length && run[k].el.dataset.toc === 'num' && run[k].el.parentElement === run[i].el.parentElement) k++;
      if (!few && k - i >= 3) {
        const box = doc.createElement('div'), all = [...run[i].el.parentElement.childNodes];
        run[i].el.before(box);
        box.append(...all.slice(all.indexOf(run[i].el), all.indexOf(run[k - 1].el) + 1));
        box.dataset.tocTiles = '';
        if (run[k]) run[k].el.dataset.tocAfter = '';
      }
      else for (let j = i; j < Math.max(k, i + 1); j++) if (run[j].el.dataset.toc === 'num') run[j].el.dataset.toc = '';
      i = Math.max(k, i + 1);
    }
    if (head) { for (const x of [head, ...head.querySelectorAll('[style]')]) x.removeAttribute('style'); head.dataset.tocHead = ''; }
  }
}

export function typeset(page) {
  contentsPage(page);
  // A file's page margins and body font on the boxes round (nearly) all of its text: the reader has its own. (On the
  // paragraphs themselves, book-clean.js takes them off.)
  const total = words(page).length || 1;
  const boxes = new Map();
  for (const d of page.querySelectorAll('div[style], blockquote[style]')) {
    const key = styleOf(d).split(';').map((x) => x.trim()).filter((x) => /^(?:(?:margin|padding)-(?:left|right)|font-family)\s*:/.test(x) && !/:\s*auto/.test(x)).join(';');
    if (!key || d.parentElement.closest('[data-box]')) continue;
    d.dataset.box = '';
    if (!boxes.has(key)) boxes.set(key, []);
    boxes.get(key).push(d);
  }
  for (const list of boxes.values()) {
    if (list.reduce((n, d) => n + words(d).length, 0) < total * 0.6) continue;
    for (const d of list) for (const p of ['margin-left', 'margin-right', 'padding-left', 'padding-right', 'font-family']) if (d.style.getPropertyValue(p) !== 'auto') d.style.removeProperty(p);
  }
  for (const d of page.querySelectorAll('[data-box]')) d.removeAttribute('data-box');
  // A chapter told almost wholly in block quotes (Dracula's journals and letters) is running text, not one long quote.
  const quotes = [...page.querySelectorAll('blockquote')].filter((q) => !q.parentElement.closest('blockquote'));
  const quoted = quotes.reduce((n, q) => n + words(q).length, 0);
  if (quoted >= total * 0.6) for (const q of page.querySelectorAll('blockquote')) if (words(q).length >= (quotes.includes(q) ? Math.min(1200, total * 0.3) : total * 0.5)) q.dataset.bulk = '';

  for (const p of page.querySelectorAll('p, li, h1, h2, h3, h4')) if (p.querySelector('[style*="font-size"]')) liftSize(p);
  // English paragraphs in a Hebrew or Arabic book (a licence, a title) run left to right.
  if (RTL.test(page.textContent.slice(0, 200000))) for (const p of page.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, td, dd, dt')) if (!RTL.test(p.textContent) && /[A-Za-z]/.test(p.textContent)) p.dataset.ltr = '';
  // A list whose lines bring their own bullets or numbers ("• You provide…") gets no second ones.
  for (const l of page.querySelectorAll('ul:not([data-toc-box]), ol:not([data-toc-box])')) {
    const items = [...l.children].filter((x) => words(x));
    if (items.length && items.filter((x) => (l.localName === 'ul' ? /^(?:[•·▪◦‣*–—-]\s|\(?(?:\d{1,3}|[a-z]|[ivxlc]{1,6})[.)]\s)/i : /^\(?\d{1,3}[.)]\s/).test(words(x))).length >= items.length * 0.8) l.dataset.marked = '';
  }

  // A first letter blown up to stand as a drop cap ("<span style="font-size: 2em">T</span>he") only opens a hole
  // between the first two lines here: it goes back into its word.
  const letterCase = new Set();
  for (const p of page.querySelectorAll('p')) {
    if (p.matches(TOC_PARTS)) continue;
    const first = [...p.childNodes].find((x) => x.nodeType !== 3 || x.nodeValue.trim());
    if (first?.nodeType !== 1 || !first.matches('span, b, strong, small') || !/^["“‘'«„]?\p{Lu}$/u.test(words(first))) continue;
    const look = styleOf(first) + (first.firstElementChild ? styleOf(first.firstElementChild) : ''), after = first.nextSibling?.textContent || '';
    if (!(/font-size/.test(look) && /^[\s\u00a0]?\p{L}/u.test(after)) && !(/^\p{L}/u.test(after) && (first.matches('b, strong') || /font-(?:weight|family)/.test(look)))) continue;
    for (const x of [first, ...first.querySelectorAll('*')]) x.removeAttribute('style');
    first.dataset.cap = '';
    letterCase.add(p);
  }

  // Hanging lines (a glossary, notes, "a) … b) …") need room to hang in: without a margin of their own the first letters
  // stood outside the page and were cut off. Long ones also get a little air between them.
  const hung = (x) => parseFloat(/text-indent:\s*(?:max\()?\s*(-[\d.]+)em/.exec(styleOf(x))?.[1]) || 0;
  const side = (x) => ['margin-left', 'padding-left'].reduce((n, k) => n + (parseFloat(new RegExp(`${k}:\\s*(?:min\\()?\\s*([\\d.]+)em`).exec(styleOf(x))?.[1]) || 0), 0);
  let row = [];
  const airy = () => { if (row.length >= 2 && row.reduce((n, x) => n + words(x).length, 0) / row.length >= 70) for (const x of row.slice(1)) x.dataset.apart = ''; row = []; };
  for (const x of page.querySelectorAll('p, li, div, dd, dt')) {
    const by = hung(x);
    if (!by || !words(x)) { if (x.localName === 'p') airy(); continue; }
    if (side(x) + 0.05 < Math.min(1.6, -by)) { const room = Math.min(1.6, -by); x.style.paddingLeft = `${room}em`; x.style.textIndent = `-${room}em`; }
    if (x.localName === 'p') { if (row.length && row.at(-1) !== x.previousElementSibling) airy(); row.push(x); }
  }
  airy();

  // The printed line numbers of a poem ("5", "10" between its lines) stand small at the edge, on the next line's row;
  // notes from the printed margin between them are set apart from the verse.
  const loose = [...page.querySelectorAll('span')].filter((x) => x.previousElementSibling?.localName === 'div' && x.nextElementSibling?.localName === 'div' && words(x));
  const count = loose.filter((x) => /^\d{1,4}$/.test(words(x)));
  if (count.length >= 4 && count.filter((x, i) => !i || +words(x) > +words(count[i - 1])).length >= count.length * 0.8) for (const x of loose) x.dataset[count.includes(x) ? 'lineno' : 'gloss'] = '';

  // Prose in a table cell that was centred for the picture in it (an illustrated Alice) is still prose.
  for (const cell of page.querySelectorAll('td')) if (/center/.test(cell.closest('[style*="text-align"]')?.style.textAlign || '') && [...cell.querySelectorAll('p')].filter((p) => words(p).length >= 200).length >= 2) cell.style.textAlign = 'start';

  // A formula or a picture in a centred span inside a paragraph is a line of its own.
  for (const x of page.querySelectorAll('p > span[style*="text-align: center"]')) if (!words(x) && x.querySelector('img')) { x.style.display = 'block'; x.style.textIndent = '0'; }

  // A long caption under a picture reads from the left; only short ones stand centred.
  for (const p of page.querySelectorAll('p, div')) {
    if (words(p).length < 170 || p.querySelector('p, div, table, li, img') || p.closest('[data-ui], blockquote, td') || !/center/.test(p.style.textAlign || p.parentElement.closest('[style*="text-align"]')?.style.textAlign || '')) continue;
    let before = p.previousElementSibling || p.parentElement.previousElementSibling;
    if (before?.matches('img, figure') || (before && !words(before) && before.querySelector('img')) || /^(?:fig(?:ure|ura|\.)?|abb(?:ildung|\.)?|plate|tabl?e?)\s*\d/i.test(words(p))) p.dataset.caption = '';
  }

  // Chapter numbers as headings open the chapter in Lilin's display face, Roman ones in the book's serif
  // (books.css [data-num]); the heading right after one is the chapter's name, and the number over it turns small.
  const heads = [...page.querySelectorAll(HEADS)].filter((x) => words(x) && !x.matches(TOC_PARTS));
  const firstText = [...page.querySelectorAll(`${HEADS}, p, li, td, blockquote`)].find((x) => words(x) && !/^\s*$/.test(words(x)));
  const openers = [];
  for (const hd of heads) {
    let num = numberHead(hd.textContent);
    if (num && hd.localName === 'h4' && !num.label) num = null;
    if (!num) {
      if (hd === firstText) openers.push(hd);
      // number and name in one line: the number becomes a small line over the name (the same text underneath)
      const t = hd.ownerDocument.createTreeWalker(hd, 4).nextNode(), worded = t && t.nodeValue.trim() ? numberStart(t.nodeValue) : 0, at = worded || (hd === firstText && t ? bareStart(t.nodeValue) : 0);
      if (at && words(hd).length > at) {
        t.splitText(at);
        const span = hd.ownerDocument.createElement('span');
        span.className = worded ? 'bk-over' : 'bk-over is-num';
        t.replaceWith(span); span.append(t);
        hd.dataset.title = '';
        hd.style.removeProperty('font-size');
        if (hd !== firstText) openers.push(hd);
      }
      // ("<h2><span>1</span> “If You Want to Gather Honey”</h2>": the same, the number has a box of its own already)
      const lead = [...hd.childNodes].find((x) => (x.nodeType === 1 ? words(x) : x.nodeValue.trim()));
      const said = lead?.nodeType === 1 && numberHead(words(lead))?.label;
      if (!at && lead?.nodeType === 1 && (said || /^(?:\d{1,3}|[IVXL]{1,7})[.:]?$/.test(words(lead))) && words(hd).length > words(lead).length + 3 && /^\s/.test(hd.textContent.trimStart().slice(words(lead).length))) {
        lead.removeAttribute('style'); lead.classList.add('bk-over', ...(said ? [] : ['is-num'])); hd.dataset.title = '';
      }
      continue;
    }
    hd.dataset.num = num.kind;
    if (num.label) hd.dataset.label = '';
    // the number has a look of its own: the book's size, slant or weight for it would fight that
    for (const x of [hd, ...hd.querySelectorAll('[style]')]) x.removeAttribute('style');
    let next = nextBlock(hd, page);
    if (next && !words(next) && next.localName !== 'hr' && !next.querySelector('hr')) next = nextBlock(next, page); // (a drawing between them)
    if (next && isHead(next) && !numberHead(next.textContent) && words(next).length <= 160) { next.dataset.title = ''; hd.dataset.kicker = ''; next.style.removeProperty('font-size'); for (const x of next.querySelectorAll('[style*="font-size"]')) x.style.removeProperty('font-size'); }
    else if (num.label && next && isHead(next) && numberHead(next.textContent)) hd.dataset.kicker = ''; // ("Part One" / "I")
    openers.push(hd);
  }
  // Many short numbered pieces (quatrains, sonnets, a chapter's scenes): small numbers close to their text, not a page
  // opening each time. Only the first at the top of the chapter keeps the big one, when it is that chapter's own number.
  const nums = heads.filter((x) => 'num' in x.dataset);
  if (nums.length >= 3 && total / nums.length < 6000) for (const hd of nums) if (hd !== firstText || total / nums.length < 1500) hd.dataset.small = '';
  // What stands first on the page needs no room above it; a page with nothing but its headings (a part's divider) is
  // set a third of the way down.
  if (firstText && isHead(firstText)) firstText.dataset.top = '';
  if (heads.length && heads.length <= 4 && total <= 200 && !page.querySelector('img, table, hr') && heads.reduce((n, x) => n + words(x).length + 1, 0) >= total) heads[0].dataset.solo = '';

  // The chapter's first paragraph of running text: a small-caps first line (books.css [data-first]). Lines between it
  // and the heading (a dateline, an epigraph, a picture) are passed over; verse, lists and plays get none.
  const firsts = new Set();
  for (const hd of openers) {
    let x = hd;
    for (let k = 0; k < 10 && (x = nextBlock(x, page)); k++) {
      if (isHead(x)) { if (k < 3 && !('num' in x.dataset)) continue; break; }
      let set = x.localName === 'p' && (/text-align|margin-|padding-|text-indent/.test(styleOf(x)) || /^[[(]/.test(words(x))
        || (words(x).length < 60 && !/[.!?…:;,"”’»)—–-]$/.test(words(x)))); // (a line without a full stop: "As narrated by…")
      // The size: the same as the paragraph after it is the book's text size; a first paragraph set a little smaller
      // or bigger than the text it opens (The Hobbit) takes the text's size; anything else is a line of its own kind.
      if (x.localName === 'p' && !set) {
        const next = nextBlock(x, page), size = next?.localName === 'p' ? next.style.fontSize : x.style.fontSize;
        if ((x.style.fontSize || '1em') !== (size || '1em')) { if (words(x).length >= 100 && !/font-style|small-caps/.test(styleOf(x))) x.style.fontSize = size; else set = true; }
      }
      if (set || x.localName === 'hr' || x.localName === 'blockquote' || (!words(x) && x.localName !== 'table')) continue;
      if (x.localName === 'p' && !x.matches(TOC_PARTS) && !x.querySelector('br') && !/^\d+[.)]/.test(words(x)) && !('speech' in x.dataset) && !x.closest('blockquote:not([data-bulk]), li, td, [id^="bk-pg-"]')) { x.dataset.first = ''; firsts.add(x); }
      break;
    }
  }
  // An opening in the book's own dress (italics, small caps) keeps it. An opening word printed in capitals ("MOTHER
  // died today.") reads as small caps with its first capital kept, so it matches the small-caps line instead of
  // standing a size taller. The same letters underneath, so search, highlights and read aloud see the book's text.
  for (const p of new Set([...firsts, ...letterCase, ...page.querySelectorAll(':is(h1, h2, h3) + p')])) {
    if (p.matches(TOC_PARTS)) continue;
    const kids = [...p.childNodes].filter((x) => x.nodeType !== 3 || x.nodeValue.trim());
    const cap = kids[0]?.nodeType === 1 && 'cap' in kids[0].dataset;
    const first = cap ? kids[1] : kids[0];
    if (!cap && first?.nodeType === 1 && (first.matches('em, i, b, strong, small') || /font-(style|variant|weight)/.test(styleOf(first)))) { p.dataset.ownOpen = ''; continue; }
    const m = first?.nodeType === 3 && (cap ? /^()(\p{Lu}[\p{Lu}’'-]*(?:\s+\p{Lu}{2,}[\p{Lu}’'-]*)*)(?=[\s,.;:!?—–)”’]|$)/u : /^(\s*[“"‘'(]?\p{Lu})(\p{Lu}[\p{Lu}’'-]*(?:\s+\p{Lu}{2,}[\p{Lu}’'-]*)*)(?=[\s,.;:!?—–)”’]|$)/u).exec(first.nodeValue);
    if (!m || !/\p{Ll}/u.test(p.textContent.slice(m[0].length, m[0].length + 200))) continue;
    const rest = m[1] ? first.splitText(m[1].length) : first;
    rest.splitText(m[2].length);
    const span = page.ownerDocument.createElement('span');
    span.className = 'bk-capsopen';
    rest.replaceWith(span);
    span.append(rest);
  }
  // A line under the chapter's name that is only a link back to the contents ("THE DAY OF") isn't shown as a link.
  for (const hd of openers) { const x = nextBlock(hd, page), a = x?.localName === 'p' && x.querySelector('a[data-href]'); if (a && !x.matches(TOC_PARTS) && words(a) === words(x) && words(x).length < 80 && !/^\W*\d*\W*$/.test(words(x))) x.dataset.backlink = ''; }
  // The book's own "THE END" (or "END OF BOOK ONE") as its last line stands in the middle, with room above.
  const lastText = [...page.querySelectorAll('p')].findLast((x) => words(x) && !x.closest('[data-ui]'));
  if (lastText && /^(?:the end|end of (?:the )?(?:book|part|volume)\b.{0,20}|fin|finis|ende|slut|fine)[.!]?$/i.test(words(lastText))) { lastText.dataset.end = ''; }
  // A paragraph that only holds a picture: the text after it starts flush, like after a heading.
  for (const p of page.querySelectorAll('p')) if (!words(p) && p.querySelector('img')) p.dataset.pic = '';
}
