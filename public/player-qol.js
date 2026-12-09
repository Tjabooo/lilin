// Player comforts, four of them, kept apart from app.js so the thinking parts can be tested:
// 1. What did they say? (R, or the speech bubble): back 10 s, with subtitles for the next 15 s even when they're off.
// 2. Hold for 2×: press and hold the picture (or hold Space) to play at double speed until you let go.
// 3. The episode's map: the recap, intro, credits and what comes after them drawn on the seek bar, with a legend.
// 4. Ambient glow: a soft glow of the picture's edge colours in the empty space around it (a switch in the cog).
import { T } from './i18n.js';

// Where the picture sits inside the stage: the <video> box is letterboxed, so the picture is the middle of it.
// video / stage: getBoundingClientRect()s; null until the video knows its size. { x, y, w, h } relative to the stage.
export function pictureBox(video, videoWidth, videoHeight, stage) {
  if (!(videoWidth > 0) || !(videoHeight > 0) || !(video?.width > 0) || !(video?.height > 0)) return null;
  const scale = Math.min(video.width / videoWidth, video.height / videoHeight);
  const w = videoWidth * scale, h = videoHeight * scale;
  return { x: video.left - stage.left + (video.width - w) / 2, y: video.top - stage.top + (video.height - h) / 2, w, h };
}

const svg = (h, markup, cls) => {
  const s = h('span', cls ? { class: cls } : {});
  s.innerHTML = markup;
  return s.firstChild;
};

// ---------- 1. What did they say? ----------
export const SAID_BACK = 10; // seconds it jumps back
export const SAID_SHOW = 15; // seconds of the video the subtitles stay for, from where it landed

// The language to show: the account's, then the one this viewer had on last, then this browser's; after that one
// the server already has (the app's language, English, any), and only then one that has to be fetched.
export function saidLanguage(langs, { account = '', last = '', device = '', ui = '' } = {}) {
  const list = (langs || []).filter((l) => l?.code);
  if (!list.length) return null;
  const by = (code, from = list) => (code ? from.find((l) => l.code === code) : null) || null;
  const saved = list.filter((l) => l.saved);
  return by(account) || by(last) || by(device) || by(ui, saved) || by('en', saved) || saved[0] || by(ui) || by('en') || list[0];
}
// Where the subtitles show: from 10 s before `time` for 15 s. Pressed again while they show, the stretch grows.
export function saidWindow(time, showing = null) {
  const from = Math.max(0, (Number(time) || 0) - SAID_BACK);
  return { from: showing ? Math.min(showing.from, from) : from, until: Math.max(showing?.until ?? 0, from + SAID_SHOW) };
}
// Past the stretch, or sought away to before it: the subtitles go again.
export const saidOver = (showing, time) => time >= showing.until || time < showing.from - 1;

const SAID_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5h14A2.5 2.5 0 0 1 21.5 7v8a2.5 2.5 0 0 1-2.5 2.5h-6.2L8 21v-3.5H5A2.5 2.5 0 0 1 2.5 15V7A2.5 2.5 0 0 1 5 4.5z"/><path d="M9.9 9.3a2.1 2.1 0 1 1 3.2 1.8c-.7.4-1.1.8-1.1 1.6"/><path d="M12 14.9v.1"/></svg>';

// deps: before (the control the button goes in front of), session() → what's playing, canRewind(), rewind() (10 s back,
// the room's way in a room), follows() → false for a room guest (the host seeks), active() → the subtitle language
// showing, langs() → the languages on offer, prefer() → saidLanguage's hints, show(lang) / hide() → subtitles on and
// off without remembering the choice, stamp() → a number that changes whenever subtitles are picked or turned off
// (so a choice the viewer makes meanwhile is never undone), wanted(session) → whether this kind of video gets the button.
export function createSaid({ h, video, before, session, canRewind, rewind, follows = () => true, active, langs, prefer = () => ({}),
  show, hide, stamp = () => 0, wanted = () => true, showUi = () => {} }) {
  let peek = null; // { session, code, from, until, loading, stamp }
  const label = T('What did they say? Back 10 seconds with subtitles (R)');
  const btn = h('button', { class: 'pc-btn said-btn', type: 'button', 'aria-label': label, title: label, 'aria-keyshortcuts': 'R', hidden: true });
  btn.append(svg(h, SAID_ICON));
  before.before(btn);

  const drop = () => { peek = null; btn.classList.remove('is-peek'); };
  async function press() {
    const s = session();
    if (!s || !canRewind()) return;
    const at = video.currentTime;
    rewind();
    if (!follows()) return; // a room guest: only the host rewinds the room (rewind() has said so)
    if (peek && peek.session === s) { Object.assign(peek, saidWindow(at, peek)); return; }
    if (active()) return; // subtitles are on already: going back is all it takes
    const l = saidLanguage(langs(), prefer());
    if (!l) return; // nothing to show for this one: it just went back
    const mine = peek = { session: s, code: l.code, ...saidWindow(at), loading: true };
    btn.classList.add('is-peek');
    try { await show(l); } catch { /* shown as not found below */ }
    mine.loading = false;
    mine.stamp = stamp();
    if (peek === mine && (session() !== s || active() !== l.code)) drop(); // couldn't be fetched, or the video changed
  }
  function check() {
    if (!peek || peek.loading) return;
    // A new video, or the viewer chose subtitles themselves meanwhile (even the same language): theirs stay as chosen.
    if (session() !== peek.session || active() !== peek.code || stamp() !== peek.stamp) { drop(); return; }
    if (!saidOver(peek, video.currentTime)) return;
    drop();
    hide();
  }
  function sync() {
    const s = session();
    btn.hidden = !s || !wanted(s);
    if (peek && peek.session !== s) drop();
  }
  btn.addEventListener('click', (e) => { e.stopPropagation(); press(); showUi(); });
  for (const ev of ['timeupdate', 'seeked']) video.addEventListener(ev, check);
  for (const ev of ['loadstart', 'loadedmetadata', 'emptied']) video.addEventListener(ev, sync);
  return { press, sync, showing: () => Boolean(peek), button: btn };
}

// ---------- 2. Hold for 2× ----------
export const HOLD_RATE = 2;
export const HOLD_MS = { touch: 350, mouse: 500, key: 350 }; // how long a press is held before it counts
export const HOLD_SLOP = 12; // px a finger may drift before the press stops counting as a hold

// The speed while a hold comes and goes, as a small machine so nothing is ever left at 2×.
// state: { held, prev } — prev is the speed to go back to. Events: 'start', 'end', 'rate' (the speed changed), 'reset'
// (another video). Returns the new state and `set`: the speed to give the video now, or null to leave it.
// Something else may take the speed over during a hold (Play now stops the picture with speed 0 while it buffers, and
// puts back what it found: our 2×). Then the hold's end leaves it alone and stays owed: when the speed comes back as
// 2× with nobody holding, the real one is put back.
export function holdStep(state, event, rate) {
  const s = state || { held: false, prev: null };
  const idle = { held: false, prev: null };
  if (event === 'start') {
    if (s.held || !(rate > 0)) return { state: s, set: null };
    return { state: { held: true, prev: s.prev != null && rate === HOLD_RATE ? s.prev : rate }, set: HOLD_RATE };
  }
  if (event === 'end') {
    if (!s.held) return { state: s, set: null };
    if (rate === HOLD_RATE) return { state: idle, set: s.prev };
    if (rate > 0) return { state: idle, set: null }; // someone set a speed of their own meanwhile: theirs stays
    return { state: { held: false, prev: s.prev }, set: null }; // stopped at 0 by someone else: owed
  }
  if (event === 'rate') {
    if (s.held || s.prev == null) return { state: s, set: null };
    if (rate === HOLD_RATE) return { state: idle, set: s.prev };
    return { state: rate > 0 ? idle : s, set: null };
  }
  if (event === 'reset') return { state: idle, set: s.held && rate === HOLD_RATE ? s.prev : null };
  return { state: s, set: null };
}

const HOLD_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6l7 6-7 6zM13 6l7 6-7 6z"/></svg>';

// deps: stage (the picture's box), host (the player: gets .is-hold), can() → a hold may start now (playing, not in a
// room…), onTap() → Space was tapped, not held. The app asks swallowClick() / busy() so a hold never also counts as a
// tap, a click or a long-press, and hands Space to spaceDown().
export function createHoldSpeed({ h, video, stage, host, can = () => true, onTap = () => {}, now = () => Date.now(),
  doc = globalThis.document, win = globalThis.window }) {
  let state = { held: false, prev: null };
  let pending = null; // { kind: 'pointer' | 'key', timer, id, x, y }
  let how = null; // what is holding it: 'pointer' or 'key'
  let swallowUntil = 0;
  const pill = h('div', { class: 'hold-pill', 'aria-hidden': 'true' }, h('span', {}, '2×'));
  pill.append(svg(h, HOLD_ICON));
  stage.append(pill);

  const apply = (event) => {
    const r = holdStep(state, event, video.playbackRate);
    state = r.state;
    if (r.set != null && video.playbackRate !== r.set) video.playbackRate = r.set;
  };
  const clearPending = () => { if (pending) { clearTimeout(pending.timer); pending = null; } };
  function begin(kind) {
    pending = null;
    if (!can()) return;
    apply('start');
    if (!state.held) return;
    how = kind;
    // The pill sits just inside the top of the picture (a phone held upright has the picture mid-screen), below the title bar.
    const pic = pictureBox(video.getBoundingClientRect(), video.videoWidth, video.videoHeight, stage.getBoundingClientRect());
    pill.style.top = `${Math.round(Math.max((pic ? pic.y : 0) + 12, 64))}px`;
    host.classList.add('is-hold');
  }
  function end() {
    if (!state.held) return false;
    apply('end');
    how = null;
    host.classList.remove('is-hold');
    return true;
  }
  const wait = (kind, ms, extra = {}) => { pending = { kind, ...extra, timer: setTimeout(() => begin(kind), ms) }; };

  stage.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0 || pending || state.held) return;
    if (e.target.closest?.('button, a, input, select, textarea, [role="button"]') || !can()) return;
    wait('pointer', e.pointerType === 'mouse' ? HOLD_MS.mouse : HOLD_MS.touch, { id: e.pointerId, x: e.clientX, y: e.clientY });
  });
  stage.addEventListener('pointermove', (e) => {
    if (pending?.kind === 'pointer' && e.pointerId === pending.id && Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > HOLD_SLOP) clearPending();
  });
  const release = (e) => {
    if (pending?.kind === 'pointer' && e.pointerId === pending.id) clearPending();
    if (how === 'pointer' && end()) swallowUntil = now() + 450; // the click that follows the release isn't a tap
  };
  for (const ev of ['pointerup', 'pointercancel']) win.addEventListener(ev, release, true);
  // A mouse button let go outside the window never says so: the mouse coming back with no button down ends the hold.
  win.addEventListener('pointermove', (e) => { if (how === 'pointer' && e.pointerType === 'mouse' && e.buttons === 0) end(); }, true);
  // While a finger holds, its small drifts must not turn into the browser's own panning (that would end the hold).
  stage.addEventListener('touchmove', (e) => { if (how === 'pointer' && e.cancelable) e.preventDefault(); }, { passive: false });

  // Space: a tap toggles play as always (on release, while playing); held, it's 2× until it's let go.
  // Returns true when Space is taken care of here.
  function spaceDown(repeat) {
    if (state.held || pending) return true; // holding, or still deciding: the key's repeats are swallowed
    if (repeat) return true; // a held key never toggles play again and again
    if (!can()) return false; // paused, in a room, live TV: Space toggles at once, as always
    wait('key', HOLD_MS.key);
    return true;
  }
  doc.addEventListener('keyup', (e) => {
    if (e.key !== ' ') return;
    if (pending?.kind === 'key') { clearPending(); onTap(); } else if (how === 'key') end();
  });
  const cancel = () => { clearPending(); end(); };
  win.addEventListener('blur', cancel);
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) cancel(); });
  for (const ev of ['pause', 'ended']) video.addEventListener(ev, cancel);
  video.addEventListener('ratechange', () => apply('rate'));
  video.addEventListener('emptied', () => { clearPending(); apply('reset'); how = null; host.classList.remove('is-hold'); });

  return {
    spaceDown, cancel,
    active: () => state.held,
    // A press that is (or is about to be) a hold: the long-press menu and Stats for nerds stay out of its way.
    busy: () => pending?.kind === 'pointer' || how === 'pointer',
    // True once for the click that ends a hold.
    swallowClick() {
      const yes = now() < swallowUntil;
      swallowUntil = 0;
      return yes;
    },
  };
}

// ---------- 3. The episode's map on the seek bar ----------
export const MAP_MIN = 5; // seconds: shorter stretches aren't drawn
const LATE_LOOKS = [1500, 4000, 10000, 25000]; // ms after a video opens that the map looks again by itself
export const AFTER_MIN = 8; // seconds left after the credits' end for it to count as something after them

const pct = (x) => Math.round(x * 100000) / 1000;
const spanOf = (x) => {
  const start = Number(x?.start), end = Number(x?.end);
  return x && Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
};

// What the player knows about this video, as stretches of the seek bar in the order they play:
// [{ kind: 'recap' | 'intro' | 'credits' | 'after', start, end, left, width }] with left/width in percent.
// - recap and intro: { start, end }; where they overlap the later one begins where the earlier ends;
// - credits: from creditsAt (trusted like Up next does: in the second half) to the end, or to creditsEnd when the
//   ending is known to stop before the video does; `scene: true` when the film has a scene during them;
// - after: what follows creditsEnd; or, for a film tagged with a scene after the credits, a mark at the very end
//   (`mark: true`: nobody knows how long the scene is).
export function episodeMap({ duration, intro = null, recap = null, creditsAt = null, creditsEnd = null, stinger = null } = {}) {
  const d = Number(duration);
  if (!Number.isFinite(d) || d <= 0) return [];
  const out = [];
  const add = (kind, start, end, extra = {}) => {
    const a = Math.min(Math.max(start, 0), d), b = Math.min(Math.max(end, a), d);
    if (b - a < MAP_MIN) return false;
    out.push({ kind, start: a, end: b, left: pct(a / d), width: pct((b - a) / d), ...extra });
    return true;
  };
  let reached = 0;
  const opening = [['recap', spanOf(recap)], ['intro', spanOf(intro)]].filter(([, s]) => s).sort((a, b) => a[1].start - b[1].start);
  for (const [kind, s] of opening) if (add(kind, Math.max(s.start, reached), s.end)) reached = out[out.length - 1].end;

  const at = creditsAt == null ? NaN : Number(creditsAt);
  const credits = Number.isFinite(at) && at > d / 2 && at < d;
  const stop = creditsEnd == null ? NaN : Number(creditsEnd);
  const stopKnown = credits && Number.isFinite(stop) && stop - at >= MAP_MIN && d - stop >= AFTER_MIN;
  const sceneAfter = stinger === 'after' || stinger === 'both';
  if (credits) add('credits', Math.max(at, reached), stopKnown ? stop : d, stinger === 'during' || stinger === 'both' ? { scene: true } : {});
  if (stopKnown) add('after', stop, d);
  else if (sceneAfter) out.push({ kind: 'after', start: d, end: d, left: 100, width: 0, mark: true });
  return out;
}
export function mapLabel(seg) {
  if (seg.kind === 'recap') return T('Recap');
  if (seg.kind === 'intro') return T('Intro');
  if (seg.kind === 'credits') return seg.scene ? T('End credits, with a scene') : T('End credits');
  return T('After the credits');
}
// The stretch a time falls in, or null. The mark at the end answers for the last half percent of the bar.
export function segmentAt(map, time, duration) {
  if (!Number.isFinite(time)) return null;
  return map.find((s) => (s.mark ? time >= duration * 0.995 : time >= s.start && time < s.end)) || null;
}
// One of each kind, in the order they play: what the legend lists.
export const legendOf = (map) => map.filter((s, i) => map.findIndex((x) => x.kind === s.kind) === i);
// For screen readers: "Intro: 1:30 to 3:00. End credits: 42:10 to 44:00."
export function mapSummary(map, fmt) {
  return map.map((s) => (s.mark ? T('{0}: at the very end', mapLabel(s)) : T('{0}: {1} to {2}', mapLabel(s), fmt(s.start), fmt(s.end)))).join('. ');
}

// deps: seekEl (the seek bar), data() → { intro, recap, creditsAt, creditsEnd, stinger } of what's playing or null,
// fmtTime. update() redraws when what's known has changed and costs next to nothing otherwise, so it simply runs
// whenever the video says something (the time moving included) and a few times after a video opens: the intro,
// recap and credits answers arrive on their own, a moment after the video. label(t, text) adds the stretch's
// name to the seek tip.
export function createSeekMap({ h, video, seekEl, data, fmtTime }) {
  const layer = h('div', { class: 'seek-map', 'aria-hidden': 'true' });
  const legend = h('div', { class: 'seek-legend', 'aria-hidden': 'true' });
  const note = h('span', { class: 'sr-only', id: 'seek-map-note' });
  (seekEl.querySelector('.seek-track') || seekEl).prepend(layer);
  seekEl.append(legend, note);
  let map = [], drawn = '[]';
  // The legend wraps on a narrow bar (a phone, Swedish): the seek tip is told how tall it is so it sits above it.
  const fit = () => seekEl.style.setProperty('--seek-legend-h', `${legend.offsetHeight || 0}px`);
  if (typeof globalThis.ResizeObserver === 'function') new globalThis.ResizeObserver(fit).observe(legend);

  function update() {
    const about = data();
    const next = about ? episodeMap({ duration: video.duration, ...about }) : [];
    const key = JSON.stringify(next.map((s) => [s.kind, s.left, s.width, Boolean(s.scene), Boolean(s.mark)]));
    map = next;
    if (key === drawn) return;
    drawn = key;
    layer.replaceChildren(...map.map((s) => h('i', { class: `seek-seg is-${s.kind}${s.mark ? ' is-mark' : ''}`, style: `left:${s.left}%;width:${s.width}%` })));
    legend.replaceChildren(...legendOf(map).map((s) => h('span', { class: `is-${s.kind}` }, h('i', {}), mapLabel(s))));
    note.textContent = mapSummary(map, fmtTime);
    seekEl.classList.toggle('has-map', map.length > 0);
    if (map.length) seekEl.setAttribute('aria-describedby', note.id); else seekEl.removeAttribute('aria-describedby');
  }
  function label(time, text) {
    const s = segmentAt(map, time, video.duration);
    return s ? `${text} · ${mapLabel(s)}` : text;
  }
  let late = [];
  const settle = () => {
    for (const t of late) clearTimeout(t);
    late = LATE_LOOKS.map((ms) => setTimeout(update, ms)); // answers that land while the video is still paused
  };
  for (const ev of ['durationchange', 'loadedmetadata', 'emptied', 'play', 'pause', 'seeked', 'timeupdate']) video.addEventListener(ev, update);
  video.addEventListener('loadstart', settle);
  for (const ev of ['pointerenter', 'pointerdown', 'focus']) seekEl.addEventListener(ev, update);
  return { update, label, map: () => map };
}

// ---------- 4. Ambient glow ----------
// Cheap by design: a 16 × 9 copy of the frame twice a second while it plays (never per frame), averaged into twelve
// edge colours, drawn as plain gradients on two stacked layers that cross-fade with a CSS opacity transition (the
// compositor's work: nothing is repainted between samples). Nothing runs while paused, hidden, in iOS's own
// fullscreen player or picture-in-picture, or when the picture fills the screen; a video that can't be read
// (another site's) gets no glow at all.
export const AMBIENT = { w: 16, h: 9, every: 500, fade: 500, calmEvery: 2000, calmFade: 2000, minBar: 8, minChange: 6 };

const AMBIENT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="8.5" width="10" height="7" rx="1.5"/><path d="M12 3.5v1.6M12 18.9v1.6M2.8 12h1.6M19.6 12h1.6M5.4 5.4l1.1 1.1M17.5 17.5l1.1 1.1M5.4 18.6l1.1-1.1M17.5 6.5l1.1-1.1"/></svg>';
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

// The average colour [r, g, b] of a block of an RGBA sample `w` wide: columns x0..x1, rows y0..y1 (ends not included).
export function averageColor(data, w, x0, y0, x1, y1) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4;
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
    }
  }
  return n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : [0, 0, 0];
}
// The picture's edge colours: four along the top and the bottom, two down each side. A film's own black bars
// (inside the frame) are stepped over, so the glow takes the picture's colours and not the bars'.
export function edgeColors(data, w = AMBIENT.w, h = AMBIENT.h) {
  const lit = (count, colorAt) => {
    for (let i = 0; i < Math.max(1, Math.floor(count / 3)); i++) if (luma(colorAt(i)) >= 10) return i;
    return 0;
  };
  const top = lit(h, (i) => averageColor(data, w, 0, i, w, i + 1));
  const bottom = h - 1 - lit(h, (i) => averageColor(data, w, 0, h - 1 - i, w, h - i));
  const left = lit(w, (i) => averageColor(data, w, i, 0, i + 1, h));
  const right = w - 1 - lit(w, (i) => averageColor(data, w, w - 1 - i, 0, w - i, h));
  const xs = [0, 1, 2, 3, 4].map((i) => left + Math.round(((right + 1 - left) * i) / 4));
  const ys = [0, 1, 2].map((i) => top + Math.round(((bottom + 1 - top) * i) / 2));
  const across = (y) => [0, 1, 2, 3].map((i) => averageColor(data, w, xs[i], y, xs[i + 1], y + 1));
  const down = (x) => [0, 1].map((i) => averageColor(data, w, x, ys[i], x + 1, ys[i + 1]));
  return { top: across(top), bottom: across(bottom), left: down(left), right: down(right) };
}
// Whether the colours moved enough to be worth a new glow (a still scene costs nothing).
export function colorsDiffer(a, b, min = AMBIENT.minChange) {
  if (!a || !b) return a !== b;
  for (const side of ['top', 'bottom', 'left', 'right']) {
    for (let i = 0; i < a[side].length; i++) for (let c = 0; c < 3; c++) if (Math.abs(a[side][i][c] - b[side][i][c]) >= min) return true;
  }
  return false;
}
// The empty space around the picture, in px: pic = the picture's box inside the stage { x, y, w, h }, stage = { w, h }.
// A sliver under minBar counts as none.
export function ambientBars(pic, stage, min = AMBIENT.minBar) {
  const bar = (n) => (n >= min ? n : 0);
  return { top: bar(pic.y), bottom: bar(stage.h - pic.y - pic.h), left: bar(pic.x), right: bar(stage.w - pic.x - pic.w) };
}
// The glow as a CSS background: one soft blob per edge colour, centred on the picture's edge and reaching into the
// empty space beside it. The blobs are wide enough to overlap into one even band (no scalloped edge between them).
// '' when the picture fills the stage.
export function ambientBackground(colors, pic, stage) {
  if (!colors || !pic || !stage) return '';
  const bars = ambientBars(pic, stage);
  const px = (n) => `${Math.round(n)}px`;
  const blob = (c, x, y, rx, ry) => {
    const rgb = c.join(' ');
    return `radial-gradient(ellipse ${px(rx)} ${px(ry)} at ${px(x)} ${px(y)}, rgb(${rgb} / .5), rgb(${rgb} / .22) 45%, rgb(${rgb} / 0))`;
  };
  const reach = (bar, most) => Math.max(24, Math.min(bar * 0.92, most));
  const out = [];
  const row = (list, y, bar) => list.forEach((c, i) => out.push(blob(c, pic.x + (pic.w * (i + 0.5)) / list.length, y, pic.w * 0.45, reach(bar, pic.h * 0.6))));
  const column = (list, x, bar) => list.forEach((c, i) => out.push(blob(c, x, pic.y + (pic.h * (i + 0.5)) / list.length, reach(bar, pic.w * 0.4), pic.h * 0.6)));
  if (bars.top) row(colors.top, pic.y, bars.top);
  if (bars.bottom) row(colors.bottom, pic.y + pic.h, bars.bottom);
  if (bars.left) column(colors.left, pic.x, bars.left);
  if (bars.right) column(colors.right, pic.x + pic.w, bars.right);
  return out.join(', ');
}

// deps: stage (the picture's box: the glow goes behind the video in it), host (the player: gets .has-ambient),
// wanted() → the account's switch (looked at whenever a video opens), blocked() → the picture isn't where it
// usually is right now (the credits card), so no glow.
export function createAmbient({ h, video, stage, host, wanted = null, blocked = () => false, doc = globalThis.document, win = globalThis.window }) {
  const root = h('div', { class: 'ambient', 'aria-hidden': 'true' }, h('i', {}), h('i', {}));
  stage.prepend(root);
  const layers = [...root.children];
  const calm = win.matchMedia?.('(prefers-reduced-motion: reduce)') || null;
  const pace = () => (calm?.matches ? { every: AMBIENT.calmEvery, fade: AMBIENT.calmFade } : { every: AMBIENT.every, fade: AMBIENT.fade });
  let on = false, front = 0, colors = null, timer = null, unreadable = false, ctx = null, geo = null, bars = false, wasBlocked = false;

  function measure() {
    if (blocked()) return; // measured again when the picture is back in its place
    geo = null; bars = false;
    const s = stage.getBoundingClientRect();
    const pic = pictureBox(video.getBoundingClientRect(), video.videoWidth, video.videoHeight, s);
    if (pic) {
      geo = { pic, stage: { w: s.width, h: s.height } };
      bars = Object.values(ambientBars(pic, geo.stage)).some(Boolean);
    }
    // The picture moved or changed size: the glow showing now follows it at once.
    if (on) layers[front].style.backgroundImage = (colors && geo && ambientBackground(colors, geo.pic, geo.stage)) || 'none';
  }
  function paint(next) {
    const back = layers[1 - front];
    back.style.backgroundImage = (geo && ambientBackground(next, geo.pic, geo.stage)) || 'none';
    back.classList.add('on');
    layers[front].classList.remove('on');
    front = 1 - front;
    colors = next;
  }
  function clear() {
    for (const l of layers) l.classList.remove('on');
    colors = null;
  }
  // Running at all (the cheap checks events keep true), and able to take a sample right now.
  const alive = () => on && !unreadable && !video.paused && !video.ended && !doc.hidden;
  const ready = () => bars && video.readyState >= 2 && !video.webkitDisplayingFullscreen && doc.pictureInPictureElement !== video
    && video.webkitPresentationMode !== 'picture-in-picture' && !blocked();
  function grab() {
    if (!ctx) {
      const canvas = doc.createElement('canvas');
      canvas.width = AMBIENT.w; canvas.height = AMBIENT.h;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) { unreadable = true; return; }
    }
    try {
      ctx.drawImage(video, 0, 0, AMBIENT.w, AMBIENT.h);
      const next = edgeColors(ctx.getImageData(0, 0, AMBIENT.w, AMBIENT.h).data);
      if (colorsDiffer(colors, next)) paint(next);
    } catch { unreadable = true; clear(); } // a video from another site can't be read: no glow for it
  }
  function tick() {
    timer = null;
    if (!alive()) return;
    const away = blocked();
    if (wasBlocked && !away) measure();
    wasBlocked = away;
    if (ready()) grab();
    if (alive()) timer = setTimeout(tick, pace().every);
  }
  function sync() {
    root.style.setProperty('--amb-fade', `${pace().fade}ms`);
    if (alive()) { if (!timer) timer = setTimeout(tick, 80); } else if (timer) { clearTimeout(timer); timer = null; }
  }
  // One sample outside the loop: the glow matches the frame after a seek while paused, or when it's switched on.
  const once = () => { if (on && !unreadable && !timer && ready()) grab(); };

  function set(want) {
    on = Boolean(want);
    host.classList.toggle('has-ambient', on);
    if (on) { measure(); once(); } else clear();
    sync();
  }
  for (const ev of ['playing', 'pause', 'ended', 'webkitbeginfullscreen', 'webkitendfullscreen', 'enterpictureinpicture', 'leavepictureinpicture']) video.addEventListener(ev, sync);
  for (const ev of ['loadedmetadata', 'resize']) video.addEventListener(ev, () => { if (on) measure(); });
  for (const ev of ['seeked', 'loadeddata']) video.addEventListener(ev, once);
  video.addEventListener('emptied', () => { unreadable = false; clear(); sync(); });
  if (wanted) video.addEventListener('loadstart', () => { if (on !== Boolean(wanted())) set(wanted()); });
  doc.addEventListener('visibilitychange', sync);
  calm?.addEventListener?.('change', sync);
  if (typeof win.ResizeObserver === 'function') new win.ResizeObserver(() => { if (on) measure(); }).observe(stage);
  // The switch for the player's settings menu (the cog), drawn like its Autoplay row.
  function row(label, onChange) {
    const item = h('button', { type: 'button', role: 'menuitemcheckbox', 'aria-checked': String(on), class: 'cc-item settings-item settings-toggle ambient-toggle',
      onclick: (e) => { e.stopPropagation(); onChange(!on); } });
    item.append(svg(h, AMBIENT_ICON), h('span', { class: 'settings-label' }, label), h('span', { class: 'settings-switch', 'aria-hidden': 'true' }));
    return item;
  }
  return { set, sync, measure, row, get on() { return on; } };
}
