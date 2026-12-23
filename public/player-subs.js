// How Lilin draws subtitles over the picture, shared by the player (app.js) and the one for videos saved on the device
// (kept.js), so a film looks the same with and without internet: which lines sit where, how big, and the rows that change it.
import { T } from './i18n.js';
import { SUB_SIZES, SUB_BACKGROUNDS, SUB_POSITIONS, subRaise } from './player-comfort.js';

// Signs (on-screen text the server marked: cue id "sign", srtToVtt) show at the top, dialogue at the bottom, always.
// Nothing else can move a line up: a file's own `line:0`, an old cached copy (2026-12-08: misread fonts sent dialogue
// to the top). Oliver 2026-12-16: signs and dialogue stacked at the bottom were hard to read.
export const cueAtTop = (c) => c?.id === 'sign';

// A cue broken into three or more short lines stacks up tall and narrow. Its line breaks become
// spaces (a dialogue line starting with "-" keeps its own line) and the text wraps across the width.
export function widenCue(node) {
  const texts = [];
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) texts.push(walker.currentNode);
  const all = texts.map((t) => t.data).join('');
  if (all.trim().split('\n').length < 3) return;
  let at = 0;
  for (const t of texts) {
    const start = at;
    at += t.data.length;
    t.data = t.data.replace(/\n/g, (m, i) => (/^\s*[-\u2010-\u2014]/.test(all.slice(start + i + 1)) ? m : ' '));
  }
}

// A list that scrolls fades at its bottom edge while more of it waits below (the languages): it often ended on a whole row.
export function moreBelow(el) {
  const look = () => el.classList.toggle('more-below', el.scrollHeight - el.scrollTop - el.clientHeight > 6);
  el.addEventListener('scroll', look, { passive: true });
  new ResizeObserver(look).observe(el); // also the moment the menu opens
  return el;
}

// layer: .player-subs with its .subs-top and .subs-bottom.
export function drawCues(h, layer, cues) {
  const [top, bottom] = layer.children;
  const draw = (list) => list.map((c) => {
    const text = h('span');
    if (typeof c.getCueAsHTML === 'function') text.append(c.getCueAsHTML()); // <i>, <b> and friends; never parsed as page HTML
    else text.textContent = c.text;
    widenCue(text);
    return h('div', { class: 'sub-cue' }, text);
  });
  top.replaceChildren(...draw(cues.filter(cueAtTop)));
  bottom.replaceChildren(...draw(cues.filter((c) => !cueAtTop(c))));
}

export function applyLook(layer, look) {
  for (const [v] of SUB_BACKGROUNDS) layer.classList.toggle(`look-${v}`, look.background === v);
}

// The subtitle layer covers the picture itself, not the black bars around it, and its text is sized to the picture.
// box / video: getBoundingClientRect()s of the stage and the <video>; limit: the lowest y a line may reach while the
// controls show (null = nothing to clear); ceiling: the bottom of the title bar's buttons (null = not showing);
// floor: where the controls start, showing or not. All in page pixels; the answer is relative to the stage.
export function placeSubs({ box, video, videoWidth, videoHeight, zoomed = false, look, floor, limit = null, ceiling = null }) {
  let { left, top, width, height } = video;
  if (videoWidth && videoHeight) {
    const scale = Math.min(video.width / videoWidth, video.height / videoHeight);
    width = videoWidth * scale;
    height = videoHeight * scale;
    left += (video.width - width) / 2;
    top += (video.height - height) / 2;
  }
  if (zoomed) { // player-zoom: the picture runs past the stage; subtitles stay on the part you see
    const r = Math.min(left + width, box.right), b = Math.min(top + height, box.bottom);
    left = Math.max(left, box.left); top = Math.max(top, box.top); width = r - left; height = b - top;
  }
  // A phone held upright shows a short strip of picture with empty black above and below: when
  // three lines fit between the picture and the controls, the dialogue goes there instead of over
  // the picture. (The controls take up their space even while faded, so this doesn't jump around.)
  const below = floor - (top + height);
  const sizeOver = Math.min(Math.max(height * 0.05, 15), 52) * look.size; // ~1/20 of the picture's height
  const sizeUnder = Math.min(Math.max(width * 0.045, 15), 26) * look.size;
  const outside = below >= sizeUnder * 1.45 * 3 + sizeUnder; // three lines and a gap
  // Under the picture there's nothing to clear, so the position choice applies over it only.
  const raise = outside ? 0 : height * subRaise(look.position), gap = height * 0.05;
  return { left: left - box.left, top: top - box.top, width, height, outside, fontSize: outside ? sizeUnder : sizeOver, raise,
    lift: limit == null ? 0 : Math.max(0, top + height - gap - raise - limit),
    drop: ceiling == null ? 0 : Math.max(0, ceiling + 10 - (top + gap)) };
}
export function putSubs(layer, p) {
  layer.classList.toggle('subs-below', p.outside);
  Object.assign(layer.style, { left: `${p.left}px`, top: `${p.top}px`, width: `${p.width}px`, height: `${p.height}px`, fontSize: `${p.fontSize}px` });
  for (const k of ['raise', 'lift', 'drop']) layer.style.setProperty(`--${k}`, `${p[k]}px`);
}

// Size, style and height, kept on this device (a phone and a TV usually want different ones).
// One line each: a label, then the choices side by side.
export const LOOK_KEYS = { size: 'subs:size', background: 'subs:look', position: 'subs:position' };
export function lookRows(h, look, onPick) {
  const row = (key, label, options) => h('div', { class: 'cc-row', role: 'group', 'aria-label': T('Subtitle {0}', label.toLowerCase()), 'data-look': key },
    h('span', { class: 'cc-nudge-label' }, label),
    h('div', { class: 'cc-choices' }, options.map(([text, v, name]) => h('button', {
      type: 'button', 'data-value': String(v), 'aria-label': name || text, 'aria-pressed': String(String(look[key]) === String(v)),
      onclick: () => onPick(key, v),
    }, text))));
  return [
    row('size', T('Size'), SUB_SIZES.map(([text, v, name]) => [text, v, T('{0} subtitles', name)])),
    row('background', T('Style'), SUB_BACKGROUNDS.map(([v, text]) => [text, v, T('{0} behind subtitles', text)])),
    row('position', T('Height'), SUB_POSITIONS.map(([v, text]) => [text, v, T('Subtitles {0} on the picture', text.toLowerCase())])),
  ];
}

// Manual offset: − shows lines earlier (they come after the speech), + later (they come too soon).
const NUDGES = [-1, -0.25, 0.25, 1];
export function offsetRow(h, manual, onNudge) {
  return h('div', { class: 'cc-nudge' },
    h('span', { class: 'cc-nudge-label' }, T('Subtitle offset'),
      h('b', {}, manual ? ` ${manual > 0 ? '+' : '−'}${Math.round(Math.abs(manual) * 100) / 100} s` : ' 0 s')),
    h('div', { class: 'cc-nudge-buttons' }, NUDGES.map((n) => h('button', {
      type: 'button', 'aria-label': T('Show subtitles {0} seconds {1}', Math.abs(n), n < 0 ? T('earlier') : T('later')), onclick: () => onNudge(n),
    }, `${n < 0 ? '−' : '+'}${Math.abs(n) === 0.25 ? '¼' : Math.abs(n)} s`))),
    h('span', { class: 'cc-nudge-hint' }, T('− earlier · + later')),
    manual ? h('button', { type: 'button', class: 'cc-nudge-reset', onclick: () => onNudge(-manual) }, T('Reset offset')) : null);
}
