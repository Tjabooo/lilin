// Book spines: a shelf of finished books on a profile (profiles.js). Each spine takes its colour from the book's own
// cover, and its title a colour from the same cover, moved towards black or white until it reads on it (4.5:1 or more).

const lum = ([r, g, b]) => {
  const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
export function contrast(a, b) {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
const PALE = [250, 246, 240], INK = [18, 14, 22];
export const READS = 4.5;

// ink, moved towards pale or dark (whichever stands out more on bg) until it reads.
export function readable(bg, ink) {
  const to = contrast(bg, PALE) >= contrast(bg, INK) ? PALE : INK;
  for (let k = 0; k <= 10; k++) {
    const c = ink.map((v, i) => Math.round(v + (to[i] - v) * (k / 10)));
    if (contrast(bg, c) >= READS) return c;
  }
  return contrast(bg, to) >= READS ? to : to === PALE ? [255, 255, 255] : [0, 0, 0];
}

// px: RGBA pixels of a small copy of the cover, w wide. The commonest colour is the cloth (the cover's left edge,
// where the spine is, counts more, and so does real colour over grey); the next one that differs is the lettering.
export function spineColors(px, w) {
  const bins = new Map();
  for (let i = 0; i + 3 < px.length; i += 4) {
    const c = [px[i], px[i + 1], px[i + 2]];
    const max = Math.max(...c), min = Math.min(...c), l = (max + min) / 510;
    const sat = max === min ? 0 : (max - min) / 255 / (1 - Math.abs(2 * l - 1) || 1);
    const weight = ((i / 4) % w < w / 6 ? 3 : 1) * (1 + 1.6 * Math.min(1, sat) * (1 - Math.abs(2 * l - 1)));
    const key = c.map((v) => Math.floor(v / 40)).join();
    const b = bins.get(key) || [0, 0, 0, 0];
    b[0] += weight; for (let j = 0; j < 3; j++) b[j + 1] += c[j] * weight;
    bins.set(key, b);
  }
  const all = [...bins.values()].sort((a, b) => b[0] - a[0]).map(([n, ...c]) => c.map((v) => Math.round(v / n)));
  const bg = all[0] || [58, 48, 84];
  const ink = all.slice(1, 14).find((c) => contrast(bg, c) >= 2.5) || (lum(bg) < 0.18 ? PALE : INK);
  return { bg, ink: readable(bg, ink) };
}

// The name as a spine has room for: without "(A Hunger Games Novel)", a subtitle, or the series it already belongs to.
export function spineTitle(title, series = null) {
  const full = String(title || '').trim();
  let t = full.replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s*[;:]\s.*$/, '').trim() || full;
  if (series && t.length > series.length + 3 && t.toLowerCase().startsWith(series.toLowerCase())) {
    const rest = t.slice(series.length).replace(/^\s*(?:and\s+(?:the\s+)?|[-–—,:]\s*)/i, '').trim();
    if (/^\p{L}.{2,}/u.test(rest)) t = rest;
  }
  return t;
}

const found = new Map(); // cover → its colours
function colorsOf(src) {
  if (!found.has(src)) found.set(src, new Promise((ok) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = 24; c.height = 36;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, 24, 36);
        ok(spineColors(g.getImageData(0, 0, 24, 36).data, 24));
      } catch { ok(null); }
    };
    img.onerror = () => { found.delete(src); ok(null); };
    img.src = src;
  }));
  return found.get(src);
}

const hash = (s) => { let x = 0; for (const c of String(s)) x = (x * 31 + c.codePointAt(0)) >>> 0; return x; };
const rgb = (c) => `rgb(${c.join(' ')})`;

// The whole title shows, always: smaller letters first, then a second line, then a thicker book.
function fit(btn) {
  const b = btn.querySelector('b');
  const over = () => b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1;
  const base = parseFloat(btn.style.getPropertyValue('--sp-w'));
  for (const [size, lines] of [[17, 1], [16, 1], [15, 1], [15, 2], [14, 2], [14, 3]]) {
    b.style.fontSize = `${size}px`;
    b.style.whiteSpace = lines === 1 ? 'nowrap' : 'normal';
    btn.style.setProperty('--sp-w', `${Math.max(base, Math.ceil(lines * size * 1.12) + 14)}px`);
    if (!over()) return;
  }
}

// books: [{ id, title, author, series, cover, parts }], newest first. open(book, button) on a tap.
export function spineShelf(h, books, { open, label }) {
  const list = h('ul', { class: 'sp-row', 'aria-label': label }, books.map((x) => {
    const n = hash(x.title);
    const btn = h('button', { type: 'button', class: 'sp', title: x.title, 'aria-label': [x.title, x.author].filter(Boolean).join(', '),
      style: `--sp-w:${44 + Math.min(20, Math.round((x.parts || 0) / 3))}px;--sp-h:${86 + (n % 8) * 2}%;--sp-bg:hsl(${n % 360} 30% 24%);--sp-ink:#faf6f0` }, // more chapters, thicker book
      h('b', { 'aria-hidden': 'true' }, spineTitle(x.title, x.series)));
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true; btn.setAttribute('aria-busy', 'true'); // pulled out while its page loads
      try { await open(x, btn); } finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
    });
    if (x.cover) colorsOf(x.cover).then((c) => { if (c) { btn.style.setProperty('--sp-bg', rgb(c.bg)); btn.style.setProperty('--sp-ink', rgb(c.ink)); } });
    return h('li', {}, btn);
  }));
  // Fitted once it's on the page, and again when the letters arrive.
  const fitAll = () => { if (list.isConnected) list.querySelectorAll('.sp').forEach(fit); };
  requestAnimationFrame(fitAll);
  document.fonts?.ready?.then(fitAll);
  return list;
}
