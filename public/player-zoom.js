// Picture size: Fit (the whole frame, bars and all), Zoom (halfway) or Fill (the picture covers the screen, its
// sides cropped). A film's own black bars, baked into the frame (a 2.76:1 film in a 1920×1080 file), are found
// by sampling frames, so Fill fills with picture and not with bars. Remembered per show / film (a new title opens at Fit), a row in the player's cog and Z.
import { T } from './i18n.js';

export const ZOOM_MODES = ['fit', 'zoom', 'fill'];
export const ZOOM_KEY = 'lilin:pictureZoom'; // old per-device setting (ebi 12-13: it followed her into the next film); cleared
export const ZOOM_TITLES = 'lilin:pictureZoom:titles'; // { titleKey: 'zoom' | 'fill' }: per show / film, Fit isn't stored
// Per title: a show's zoom carries to its next episodes, a film keeps its own; anything else opens at Fit.
export function zoomFor(map, key) { return key && map && typeof map === 'object' ? validZoom(map[key]) : 'fit'; }
export function rememberZoom(map, key, mode, max = 200) {
  const out = {};
  if (key && mode !== 'fit') out[key] = mode;
  for (const [k, v] of Object.entries(map && typeof map === 'object' ? map : {})) if (k !== key && Object.keys(out).length < max) out[k] = v;
  return out;
}
export const ZOOM_MAX = 3; // never blown up past this, whatever the shapes
export const BARS = { w: 64, h: 144, lit: 28, every: 2500, samples: 12 };
export const zoomLabel = (mode) => (mode === 'fill' ? T('Fill') : mode === 'zoom' ? T('Zoom') : T('Fit'));
export const nextZoom = (mode) => ZOOM_MODES[(ZOOM_MODES.indexOf(mode) + 1) % ZOOM_MODES.length];
export const validZoom = (mode) => (ZOOM_MODES.includes(mode) ? mode : 'fit');

const luma = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

// The lit part of one sampled frame (RGBA, w × h), as fractions of the frame { x0, y0, x1, y1 }, or null when
// the whole frame is dark (a black frame says nothing about the bars). A row or column counts as picture when
// its brightest pixel is above `lit`: dark scenes still have a few lit pixels, bars have none.
export function litBox(data, w, h, lit = BARS.lit) {
  const rowLit = (y) => { for (let x = 0; x < w; x++) if (luma(data, (y * w + x) * 4) > lit) return true; return false; };
  const colLit = (x, y0, y1) => { for (let y = y0; y <= y1; y++) if (luma(data, (y * w + x) * 4) > lit) return true; return false; };
  let y0 = 0; while (y0 < h && !rowLit(y0)) y0++;
  if (y0 === h) return null;
  let y1 = h - 1; while (y1 > y0 && !rowLit(y1)) y1--;
  let x0 = 0; while (x0 < w - 1 && !colLit(x0, y0, y1)) x0++;
  let x1 = w - 1; while (x1 > x0 && !colLit(x1, y0, y1)) x1--;
  return { x0: x0 / w, y0: y0 / h, x1: (x1 + 1) / w, y1: (y1 + 1) / h };
}
// Bars never move within a film, but a dark frame shows less than the picture: the picture is the widest box
// seen so far. A box that would make the picture a sliver (a fade, a title on black) is not believed.
export function mergeBox(seen, box) {
  if (!box || box.x1 - box.x0 < 0.5 || box.y1 - box.y0 < 0.25) return seen;
  if (!seen) return box;
  return { x0: Math.min(seen.x0, box.x0), y0: Math.min(seen.y0, box.y0), x1: Math.max(seen.x1, box.x1), y1: Math.max(seen.y1, box.y1) };
}

// The transform that shows the picture at this size. vw/vh: the video's own size; stage: { w, h } of the box the
// <video> fills (object-fit: contain); box: the picture inside the frame as fractions (null = the whole frame).
// { scale, x, y } with x/y in px before scaling, so `scale(s) translate(x, y)` centres the picture.
export function zoomTransform(mode, vw, vh, stage, box = null) {
  const none = { scale: 1, x: 0, y: 0 };
  if (mode === 'fit' || !(vw > 0) || !(vh > 0) || !(stage?.w > 0) || !(stage?.h > 0)) return none;
  const b = box || { x0: 0, y0: 0, x1: 1, y1: 1 };
  const c = Math.min(stage.w / vw, stage.h / vh); // contain
  const pw = (b.x1 - b.x0) * vw * c, ph = (b.y1 - b.y0) * vh * c; // the picture as Fit shows it
  const fit = Math.max(1, Math.min(stage.w / pw, stage.h / ph)); // the picture as big as it goes whole
  const fill = Math.max(stage.w / pw, stage.h / ph); // the picture covering the stage
  let scale = mode === 'fill' ? fill : Math.sqrt(fit * fill);
  scale = Math.min(ZOOM_MAX, Math.max(1, scale));
  if (scale < 1.01) return none;
  const cx = ((b.x0 + b.x1) / 2 - 0.5) * vw * c, cy = ((b.y0 + b.y1) / 2 - 0.5) * vh * c; // picture centre off the frame's
  return { scale: Math.round(scale * 1000) / 1000, x: -Math.round(cx) || 0, y: -Math.round(cy) || 0 };
}

const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="18" height="10" rx="1.5"/><path d="M7 4H4v3M17 4h3v3M7 20H4v-3M17 20h3v-3"/></svg>';

// deps: stage (the <video>'s box; clips the zoomed picture), host (the player: gets .is-zoomed), blocked() → the
// picture is somewhere else right now (the credits card), onChange() → the picture moved (subtitles follow it).
export function createPictureZoom({ h, video, stage, host, blocked = () => false, onChange = () => {}, doc = globalThis.document,
  win = globalThis.window, store = globalThis.localStorage }) {
  let mode = 'fit', title = null;
  try { store?.removeItem(ZOOM_KEY); } catch { /* private mode */ }
  const titles = () => { try { return JSON.parse(store?.getItem(ZOOM_TITLES)) || {}; } catch { return {}; } };
  let box = null, ctx = null, unreadable = false, samples = 0, timer = null;

  function apply() {
    if (blocked()) return; // the credits card moves the picture with its own transform; set again when it lets go
    const s = stage.getBoundingClientRect();
    const t = zoomTransform(mode, video.videoWidth, video.videoHeight, { w: s.width, h: s.height }, box);
    const css = t.scale === 1 ? '' : `scale(${t.scale}) translate(${t.x}px, ${t.y}px)`;
    if (video.style.transform !== css) { video.style.transform = css; onChange(); }
    host.classList.toggle('is-zoomed', t.scale !== 1);
  }
  function sample() {
    if (unreadable || video.readyState < 2 || !(video.videoWidth > 0)) return;
    if (!ctx) {
      const canvas = doc.createElement('canvas');
      canvas.width = BARS.w; canvas.height = BARS.h;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) { unreadable = true; return; }
    }
    try {
      ctx.drawImage(video, 0, 0, BARS.w, BARS.h);
      const next = mergeBox(box, litBox(ctx.getImageData(0, 0, BARS.w, BARS.h).data, BARS.w, BARS.h));
      samples++;
      if (next !== box) { box = next; apply(); }
    } catch { unreadable = true; } // another site's video: zoom by the frame's own shape
  }
  // A few samples spread over the first minutes of play, only while someone wants it bigger.
  function tick() {
    timer = null;
    if (mode === 'fit' || samples >= BARS.samples) return;
    if (!video.paused && !doc.hidden) sample();
    timer = setTimeout(tick, BARS.every);
  }
  function wake() { if (!timer && mode !== 'fit' && samples < BARS.samples) timer = setTimeout(tick, 300); }

  function set(next, save = true) {
    mode = validZoom(next);
    if (save && title) { try { store?.setItem(ZOOM_TITLES, JSON.stringify(rememberZoom(titles(), title, mode))); } catch { /* private mode */ } }
    if (mode !== 'fit') sample();
    apply();
    wake();
  }
  video.addEventListener('loadedmetadata', apply);
  video.addEventListener('resize', apply);
  for (const ev of ['playing', 'seeked']) video.addEventListener(ev, () => { if (mode !== 'fit') { sample(); wake(); } });
  video.addEventListener('emptied', () => { box = null; samples = 0; unreadable = false; apply(); });
  if (typeof win?.ResizeObserver === 'function') new win.ResizeObserver(apply).observe(stage);
  if (typeof win?.MutationObserver === 'function') {
    let was = blocked();
    new win.MutationObserver(() => { const now = blocked(); if (was && !now) apply(); was = now; }).observe(host, { attributes: true, attributeFilter: ['class'] });
  }

  // The cog's row: shows the size and steps to the next one.
  function row(onPick) {
    const item = h('button', { type: 'button', role: 'menuitem', class: 'cc-item settings-item zoom-row',
      'aria-label': T('Picture size: {0}', zoomLabel(mode)), onclick: (e) => { e.stopPropagation(); onPick(nextZoom(mode)); } });
    const s = h('span', {}); s.innerHTML = ICON;
    item.append(s.firstChild, h('span', { class: 'settings-label' }, T('Picture size')), h('span', { class: 'settings-value' }, zoomLabel(mode)));
    return item;
  }
  // A new title in the player: its own size (Fit unless picked for this show / film before).
  function forTitle(key) { title = key || null; set(zoomFor(titles(), title), false); }

  return { set, forTitle, apply, row, cycle: () => { set(nextZoom(mode)); return mode; }, get mode() { return mode; }, get box() { return box; } };
}
