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
