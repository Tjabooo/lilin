// The field on You → Waiting for (waits.js): an AT Field with you as the core in the middle. Every few seconds a pulse
// runs out through it: Lilin looking again. The titles you wait for float in it, nearer the sooner Lilin looks for them;
// a pulse that reaches one bounces off that title's own field, because it isn't out yet. Once a copy is found its field
// is down and a line runs from it to the core; when it's here the field breaks. Touch the field and it pushes back.
//
// Decoration only (aria-hidden): the list under it says the same in words. It draws only while it's on screen, and with
// "reduce motion" it's one still picture. The geometry and the clock are pure (tests/wait-field.test.mjs).
import { T } from './i18n.js';

const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
const OCT = Math.PI / 8;                       // a flat-topped octagon starts here
const SPEED = 92, EVERY = 3.5, GAP = 15;      // the pulse: px a second, seconds between two, px between rings
export const MOST = 6;                         // more titles than this crowd the field; the list has them all

// How far a point is from the middle, measured in octagons (the ring that runs through it).
export const octagonal = (x, y) => { const a = Math.abs(x), b = Math.abs(y); return Math.max(a, b, (a + b) * Math.SQRT1_2); };

// 0 (any minute) … 1 (two months or more, or nobody knows), on a log scale: an hour and a day look different.
export function farness(ms) {
  if (ms == null || !Number.isFinite(ms)) return 1;
  return Math.min(1, Math.max(0, Math.log(Math.max(ms, 1) / (30 * MIN)) / Math.log((60 * DAY) / (30 * MIN))));
}

// The clock's groups: [digits, unit]. Days only when there are any; then no hundredths.
export function clockParts(ms) {
  const left = Math.max(0, ms);
  const d = Math.floor(left / DAY), hh = Math.floor(left / HOUR) % 24, m = Math.floor(left / MIN) % 60, s = Math.floor(left / 1000) % 60;
  const two = (n) => String(n).padStart(2, '0');
  return d ? [[two(Math.min(d, 999)), 'd'], [two(hh), 'h'], [two(m), 'm'], [two(s), 's']]
    : [[two(hh), 'h'], [two(m), 'm'], [two(s), 's'], [two(Math.floor(left / 10) % 100), 'c']];
}
// The tag under a title: T−12D, T−3H, T−40M.
export function tMinus(ms) {
  if (ms == null) return 'T−?';
  if (ms >= DAY) return `T−${Math.round(ms / DAY)}D`;
  return ms >= HOUR ? `T−${Math.round(ms / HOUR)}H` : `T−${Math.max(0, Math.round(ms / MIN))}M`;
}

// Which titles float in the field: what's here or coming first, then the soonest look.
export function onField(waits) {
  const rank = { here: 0, coming: 1, waiting: 2 };
  return (waits || []).filter((w) => w.state in rank)
    .sort((a, b) => rank[a.state] - rank[b.state] || (a.nextCheck || Infinity) - (b.nextCheck || Infinity)).slice(0, MOST);
}

// Where each one floats, from the middle of a w × h field.
export function places(list, w, h, now = Date.now()) {
  const outer = Math.max(70, h / 2 - 40), inner = Math.min(outer, list.length > 4 ? 82 : 66);
  const wide = Math.min(2.3, Math.max(1, (w / 2 - 38) / outer));
  return list.map((it, i) => {
    const r = it.state === 'waiting' ? inner + (outer - inner) * farness(it.nextCheck ? it.nextCheck - now : null) : inner;
    const a = -0.9 + (i / list.length) * Math.PI * 2;
    return { x: Math.cos(a) * r * wide, y: Math.sin(a) * r };
  });
}

// Seven-segment digits, like the clock on an EVA's battery: unlit segments stay faintly visible.
const SEGMENTS = ['4,1 16,1 13.5,4 6.5,4', '17,2 17,15.5 14,13.5 14,5', '17,17.5 17,31 14,28 14,19.5', '4,32 16,32 13.5,29 6.5,29', '3,17.5 3,31 6,28 6,19.5', '3,2 3,15.5 6,13.5 6,5', '6.5,15 13.5,15 15,16.5 13.5,18 6.5,18 5,16.5'];
const LIT = ['1111110', '0110000', '1101101', '1111001', '0110011', '1011011', '1011111', '1110000', '1111111', '1111011'];
const NS = 'http://www.w3.org/2000/svg';
function digit() {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 33'); svg.setAttribute('class', 'wf-digit');
  const segs = SEGMENTS.map((points) => { const p = document.createElementNS(NS, 'polygon'); p.setAttribute('points', points); svg.append(p); return p; });
  let shown = null;
  return { svg, show(n) { if (n === shown) return; shown = n; segs.forEach((p, i) => p.setAttribute('class', LIT[n][i] === '1' ? 'on' : '')); } };
}

// h: app.js's element maker; onPick(wait): someone tapped a title in the field.
export function createField({ h, onPick = () => {} }) {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = h('canvas', { class: 'wf-canvas' });
  const probes = ['you', 'far', 'ok', 'ink'].map((k) => h('i', { class: `wf-probe is-${k}` })); // the theme's colours, read back for the canvas
  const count = h('span', { class: 'wf-count' }), status = h('span', { class: 'wf-status' });
  const stage = h('div', { class: 'wf-stage' }, canvas, ...probes, count, status);
  const clockFor = h('span', { class: 'wf-for' }), face = h('div', { class: 'wf-face' });
  const clock = h('div', { class: 'wf-clock', hidden: true }, h('div', { class: 'wf-label' }, h('b', {}, T('Next look')), clockFor), face);
  const root = h('div', { class: 'wt-field', 'aria-hidden': 'true' }, stage, clock);
  const ctx = canvas.getContext('2d');

  let W = 0, H = 0, ink = {}, sigs = [], waves = [], shards = [], next = null;
  let frame = 0, ticker = 0, onScreen = false, t = 0, last = 0, lastPulse = -Infinity, loaded = false;
  const before = new Map(); // wait id -> state, so the field breaks the moment something arrives

  // ---------- the clock ----------
  let layout = '', groups = [];
  function drawClock() {
    clock.hidden = !next;
    if (!next) return;
    const left = next.nextCheck - Date.now();
    const parts = clockParts(left).filter(([, unit]) => unit !== 'c' || !still.matches);
    const shape = parts.map(([s, u]) => s.length + u).join();
    if (shape !== layout) {
      layout = shape;
      groups = parts.map(([s]) => [...s].map(digit));
      face.replaceChildren(...parts.map(([, unit], i) => h('span', { class: `wf-group is-${unit}` }, ...groups[i].map((d) => d.svg))));
    }
    parts.forEach(([s], i) => [...s].forEach((c, k) => groups[i][k].show(Number(c))));
    clock.classList.toggle('is-near', left < 5 * MIN);
  }

  // ---------- the field ----------
  const measure = () => {
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ink = Object.fromEntries(['you', 'far', 'ok', 'ink'].map((k, i) => [k, getComputedStyle(probes[i]).color]));
    place();
  };
  function place() {
    if (!W) return;
    places(sigs.map((s) => s.wait), W, H).forEach((p, i) => Object.assign(sigs[i], p));
    for (const s of sigs) s.el.style.translate = `${(W / 2 + s.x).toFixed(1)}px ${(H / 2 + s.y).toFixed(1)}px`;
  }
  // An octagon whose flat sides are `a` from its middle.
  const corner = (cx, cy, a, k, turn = 0) => { const r = a / Math.cos(OCT), v = OCT + k * 2 * OCT + turn; return [cx + Math.cos(v) * r, cy + Math.sin(v) * r]; };
  function ring(cx, cy, a) {
    ctx.beginPath();
    for (let k = 0; k < 8; k++) ctx.lineTo(...corner(cx, cy, a, k));
    ctx.closePath();
  }
  // How bright a pulse makes the ring at `a`: a sharp front, a long tail.
  const glow = (front, a) => (a > front ? Math.exp(-(((a - front) / 7) ** 2)) : Math.exp((a - front) / 50));
  // One lit ring with the pane inside it: eight facets that don't catch the light equally.
  function pane(cx, cy, a, gap, power, colour) {
    if (power < 0.02) return;
    ctx.fillStyle = colour; ctx.strokeStyle = colour;
    for (let k = 0; k < 8; k++) {
      ctx.globalAlpha = Math.min(1, power * (0.22 + 0.15 * Math.sin(k * 2.4 + a * 0.09 + t * 2.2)));
      ctx.beginPath();
      ctx.moveTo(...corner(cx, cy, a, k)); ctx.lineTo(...corner(cx, cy, a, k + 1));
      ctx.lineTo(...corner(cx, cy, a - gap, k + 1)); ctx.lineTo(...corner(cx, cy, a - gap, k));
      ctx.fill();
    }
    ring(cx, cy, a);
    if (power > 0.3) { ctx.globalAlpha = power * 0.16; ctx.lineWidth = 8; ctx.stroke(); } // the bloom round the bright ones
    ctx.globalAlpha = Math.min(1, power * 0.95); ctx.lineWidth = 0.7 + power * 1.5; ctx.stroke();
  }

  function draw() {
    if (!W) return;
    const cx = W / 2, cy = H / 2, edge = octagonal(cx, cy);
    ctx.clearRect(0, 0, W, H);

    // the field at rest: rings, and the seams that run out through their corners
    ctx.strokeStyle = ink.ink; ctx.lineWidth = 1;
    for (let a = 30; a < edge + GAP; a += GAP) { ctx.globalAlpha = 0.11 * (1 - (a / (edge + GAP)) * 0.6); ring(cx, cy, a); ctx.stroke(); }
    ctx.globalAlpha = 0.07;
    ctx.beginPath();
    for (let k = 0; k < 8; k++) { ctx.moveTo(...corner(cx, cy, 30, k)); ctx.lineTo(...corner(cx, cy, edge + GAP, k)); }
    ctx.stroke();

    // where each title comes from, and the line in once a copy is found
    for (const s of sigs) {
      const x = cx + s.x, y = cy + s.y, d = Math.hypot(s.x, s.y) || 1, ux = s.x / d, uy = s.y / d;
      const close = s.wait.state !== 'waiting';
      ctx.strokeStyle = close ? ink.ok : ink.far; ctx.lineWidth = close ? 1.6 : 1;
      ctx.globalAlpha = close ? 0.85 : 0.4;
      ctx.setLineDash(s.wait.state === 'here' ? [] : close ? [7, 5] : [2, 5]);
      ctx.lineDashOffset = close ? t * 34 : t * 6;
      ctx.beginPath();
      if (close) { ctx.moveTo(x - ux * 27, y - uy * 27); ctx.lineTo(cx + ux * 17, cy + uy * 17); } else { ctx.moveTo(x + ux * 90, y + uy * 90); ctx.lineTo(x + ux * 30, y + uy * 30); }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // the pulses
    for (const w of waves) {
      const age = t - w.at, front = 14 + age * w.speed, fade = Math.max(0, 1 - front / w.reach) ** (w.touch ? 1.1 : 0.55);
      for (let a = w.touch ? 10 : 30; a < Math.min(front + 16, w.reach); a += w.touch ? 11 : GAP) pane(w.x, w.y, a, w.touch ? 11 : GAP, glow(front, a) * fade, w.touch ? ink.far : ink.you);
      for (const s of sigs) {
        if (w.hit.has(s) || front < octagonal(cx + s.x - w.x, cy + s.y - w.y) - 24) continue;
        w.hit.add(s); s.hitAt = t; s.from = Math.atan2(w.y - cy - s.y, w.x - cx - s.x);
      }
    }
    waves = waves.filter((w) => 14 + (t - w.at) * w.speed < w.reach + 90);

    // a title's own field, up where the pulse meets it
    for (const s of sigs) {
      const since = t - s.hitAt, power = since < 1.3 ? (1 - since / 1.3) ** 1.6 : 0;
      s.el.style.setProperty('--lit', power.toFixed(2));
      if (!power || s.wait.state !== 'waiting') continue;
      const x = cx + s.x + Math.cos(s.from) * 5, y = cy + s.y + Math.sin(s.from) * 5;
      for (let i = 0; i < 4; i++) pane(x, y, 26 + i * 6.5 + since * 7, 6.5, power * (1 - i * 0.2) * (0.75 + 0.25 * Math.sin(t * 30 + i)), ink.far);
    }

    // the field breaking: something is here
    for (const p of shards) {
      const age = t - p.at, k = 1 - age / p.life;
      if (k <= 0 || age < 0) continue;
      const go = p.speed * (1 - (1 - Math.min(1, age / p.life)) ** 2.4);
      ctx.save();
      ctx.translate(cx + Math.cos(p.dir) * (p.a + go), cy + Math.sin(p.dir) * (p.a + go)); ctx.rotate(p.dir + p.spin * age);
      ctx.globalAlpha = k ** 1.5; ctx.fillStyle = ink.ok; ctx.strokeStyle = ink.ok; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(-6, -p.size); ctx.lineTo(7, -p.size * 0.4); ctx.lineTo(3, p.size); ctx.closePath();
      ctx.stroke(); ctx.globalAlpha *= 0.3; ctx.fill();
      ctx.restore();
    }
    shards = shards.filter((p) => t - p.at < p.life);

    // you: the core
    const beat = still.matches ? 0.5 : 0.5 + 0.5 * Math.sin(t * 1.9), kick = Math.max(0, 1 - (t - lastPulse) / 0.7);
    ctx.fillStyle = ink.you; ctx.strokeStyle = ink.you;
    for (const [r, alpha] of [[30 + beat * 3 + kick * 6, 0.07], [21 + kick * 5, 0.13], [13, 0.3]]) { ctx.globalAlpha = alpha; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(cx, cy, 8.5 + beat * 0.7 + kick * 1.5, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.globalAlpha = 0.75; ctx.beginPath(); ctx.ellipse(cx - 2.8, cy - 3.2, 2.6, 1.7, -0.7, 0, 7); ctx.fill();
    ctx.globalAlpha = 1;
  }

  const pulse = (x, y, touch) => {
    waves.push({ x, y, touch, at: t, hit: new Set(), speed: touch ? 135 : SPEED, reach: touch ? 125 : octagonal(W / 2, H / 2) + 30 });
    if (waves.length > 7) waves.shift();
    if (!touch) lastPulse = t;
  };
  function shatter() {
    if (still.matches) return;
    for (let i = 0; i < 54; i++) {
      const row = i % 3;
      shards.push({ at: t + 0.35, life: 1.2 + Math.random() * 0.9, a: 34 + row * GAP * 1.6, dir: (i / 54) * Math.PI * 2, speed: 40 + Math.random() * 130, spin: (Math.random() - 0.5) * 7, size: 5 + Math.random() * 9 });
    }
  }

  // ---------- running, only while seen ----------
  function step(now) {
    frame = 0;
    if (!root.isConnected || !onScreen || document.hidden || still.matches) return;
    t += Math.min(0.05, (now - last) / 1000); last = now;
    if (t - lastPulse > EVERY) pulse(W / 2, H / 2, false);
    draw(); drawClock();
    frame = requestAnimationFrame(step);
  }
  function run() {
    clearInterval(ticker); ticker = 0;
    if (!root.isConnected || !onScreen || document.hidden) return;
    if (!still.matches) { if (!frame) { last = performance.now(); frame = requestAnimationFrame(step); } return; }
    // reduce motion: one picture, a pulse caught halfway, and a clock that only counts seconds
    waves = []; t = 1.05; waves.push({ x: W / 2, y: H / 2, at: 0, hit: new Set(sigs), speed: SPEED, reach: octagonal(W / 2, H / 2) + 30 });
    draw(); drawClock();
    ticker = setInterval(() => { if (root.isConnected && onScreen) drawClock(); else clearInterval(ticker); }, 1000);
  }
  new ResizeObserver(() => { measure(); if (still.matches) run(); }).observe(stage);
  new IntersectionObserver((seen) => { onScreen = seen.at(-1).isIntersecting; if (onScreen) measure(); run(); }).observe(stage);
  const woke = () => { if (root.isConnected) run(); else if (loaded) document.removeEventListener('visibilitychange', woke); };
  document.addEventListener('visibilitychange', woke);
  stage.addEventListener('pointerdown', (e) => {
    if (still.matches || !W) return;
    const r = stage.getBoundingClientRect();
    pulse(e.clientX - r.left, e.clientY - r.top, true);
  });

  // The waits changed (null: not loaded yet, or it couldn't be).
  function set(waits, failed = false) {
    if (!waits) { status.textContent = failed ? T('No signal') : T('Loading…'); return; }
    const list = onField(waits), now = Date.now();
    const open = waits.filter((w) => w.state === 'waiting' || w.state === 'coming').length, here = waits.some((w) => w.state === 'here');
    if (list.some((w) => w.state === 'here' && before.get(w.id) !== 'here')) shatter();
    before.clear(); for (const w of waits) before.set(w.id, w.state);
    for (const s of sigs) s.el.remove();
    sigs = list.map((wait) => {
      const el = h('span', { class: `wf-sig is-${wait.state}`, onclick: () => onPick(wait) },
        h('span', { class: 'wf-frame' }, wait.poster ? h('img', { src: wait.poster, alt: '', decoding: 'async' }) : null),
        h('small', {}, wait.state === 'here' ? T('Here') : wait.state === 'coming' ? T('Coming') : tMinus(wait.nextCheck ? wait.nextCheck - now : null)));
      return { wait, el, x: 0, y: 0, hitAt: -9, from: 0 };
    });
    stage.append(...sigs.map((s) => s.el));
    count.textContent = `${T('Signals')} ${String(open + waits.filter((w) => w.state === 'here').length).padStart(2, '0')}`;
    status.textContent = here ? T('Field open') : list.some((w) => w.state === 'coming') ? T('Locked on') : open ? T('Scanning') : T('No signal');
    root.classList.toggle('is-open', here);
    next = waits.filter((w) => w.state === 'waiting' && w.nextCheck).sort((a, b) => a.nextCheck - b.nextCheck)[0] || null;
    clockFor.textContent = next?.title || '';
    loaded = true;
    measure(); drawClock(); run();
  }
  return { root, set };
}
