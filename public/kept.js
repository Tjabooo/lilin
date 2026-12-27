// The videos saved on this device and Lilin's player for them, without the server (kept.html). The picture, controls,
// menus and subtitles are the app's own: its stylesheets, player-subs.js (subtitles), player-qol.js (hold for 2×) and
// player-zoom.js (picture size). What needs the server stays out: quality, casting, Watch Together.
// A new import here also goes into KEPT_FILES in sw.js, or the page is missing it on a plane (tests/keep.test.mjs checks).
import { T, lang, locale, translatePage } from './i18n.js';
import { subLook } from './player-comfort.js';
import { drawCues, applyLook, placeSubs, putSubs, lookRows, offsetRow, moreBelow, LOOK_KEYS } from './player-subs.js';
import { offsetCues } from './watch-sync.js';
import { createHoldSpeed, createSeekMap, createTouchGuard } from './player-qol.js';
import { createSeekPreview } from './seek-preview.js';
import { createPictureZoom, zoomLabel } from './player-zoom.js';
import { isNextEpisodeTime, AUTOPLAY_SECONDS, AUTOPLAY_CHAIN } from './player-next.js';
import { titleParts, episodeLines, nextKept } from './kept-next.js';

const STORE = 'lilin:offline:videos', PLACES = 'lilin:offline:places', NO_HEVC = 'lilin:offline:nohevc', PREFS = 'lilin:offline:prefs', AUTOPLAY = 'lilin:autoplayNext', DIR = 'kept-videos';
const ART = 'lilin-kept-art-v1', PICS = 'lilin-kept-previews-v1', picUrl = (key, name) => `/kept/previews/${key}/${name}`; // pictures keep.js saved: covers, and the ones over the seek bar
const ICONS = {
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6v12l7-6zM13 6v12l7-6z"/></svg>',
  nextEp: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5v14l10-7z"/><path d="M19 5v14"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l13-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"/></svg>',
  volume: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6"/></svg>',
  volumeHigh: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
  muted: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>',
  back10: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M6.5 3v3.9h3.9"/><text x="12.2" y="15.2" text-anchor="middle">10</text></svg>',
  fwd10: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M17.5 3v3.9h-3.9"/><text x="11.8" y="15.2" text-anchor="middle">10</text></svg>',
  fullscreen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  fullscreenExit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
  subs: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M10.5 10.2a2 2 0 1 0 0 3.6M17 10.2a2 2 0 1 0 0 3.6"/></svg>',
  audio: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/></svg>',
};
const $ = (id) => document.getElementById(id);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false && x !== ''));
  return el;
}
const icon = (name) => { const t = document.createElement('template'); t.innerHTML = ICONS[name]; return t.content.firstChild; };
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } };
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };
const patch = (key, more) => { const all = read(STORE); if (all[key]) { Object.assign(all[key], more); write(STORE, all); } };
const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
const size = (b) => (b >= 2 ** 30 ? `${nf.format(b / 2 ** 30)} GB` : `${Math.max(1, Math.round(b / 2 ** 20))} MB`); // counted as the app does, so a video weighs the same in both
function clock(s) {
  s = Math.max(0, Math.floor(s || 0));
  const hr = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, two = (n) => String(n).padStart(2, '0');
  return hr ? `${hr}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
const folder = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(DIR);

translatePage(); // sets the page's language too

// ---------- the list ----------
const files = new Map(); // key -> File, looked up before a tap: Safari only lets play() through right inside one
const entries = () => Object.entries(read(STORE)).filter(([, v]) => v.done)
  .sort((a, b) => String(a[1].title).localeCompare(String(b[1].title), lang, { numeric: true }));

async function draw() {
  const list = entries(), places = read(PLACES);
  document.title = `Lilin · ${T('Kept on this device')}`;
  $('title').textContent = T('Kept on this device');
  $('sum').textContent = list.length ? `${list.length === 1 ? T('1 video') : T('{0} videos', list.length)} · ${size(list.reduce((n, [, v]) => n + (v.size || 0), 0))}` : '';
  const watched = list.filter(([key]) => isSeen(places[key]));
  $('watched').replaceChildren(...(watched.length ? [sureButton('kv-watched', T('Remove watched ({0}) · {1}', watched.length, size(watched.reduce((n, [, v]) => n + (v.size || 0), 0))), null,
    async () => { for (const [key, v] of watched) await discard(key, v); draw(); })] : []));
  $('videos').replaceChildren(...(list.length ? list.map(([key, v]) => row(key, v, places[key]))
    : [h('li', { class: 'kv-none' }, h('p', { class: 'kv-empty' }, T('Nothing is kept here yet. Open a film or an episode in Lilin, choose To phone, then Save in Lilin.')))]));
  try {
    const dir = await folder();
    for (const [key] of list) if (!files.has(key)) { try { files.set(key, await (await dir.getFileHandle(`${key}.mp4`)).getFile()); } catch { /* cleared away: said when it's opened */ } }
  } catch { /* nothing kept, or a browser that can't */ }
}
const isSeen = (place) => Boolean(place?.seen) && !(place.t > 0); // watched to the end, and not begun again
// Asks once more in the same spot, so the tap right after the first (a double tap) never counts as the answer.
function sureButton(cls, text, label, run) {
  let at = 0;
  const b = h('button', { type: 'button', class: cls, 'aria-label': label, onclick: () => {
    if (at) { if (Date.now() - at > 700) run(); return; }
    at = Date.now();
    b.style.minWidth = `${b.offsetWidth}px`; // what's beside it stays put
    b.classList.add('sure'); b.textContent = T('Sure?'); b.removeAttribute('aria-label');
    setTimeout(() => { at = 0; b.classList.remove('sure'); b.textContent = text; if (label) b.setAttribute('aria-label', label); }, 5000);
  } }, text);
  return b;
}
// The cover keep.js saved, under the play symbol; just the symbol without one.
const covers = new Map(); // path -> its picture's address on this page
function cover(path) {
  const box = h('span', { class: 'kv-go' }, icon('play'));
  const put = (url) => { box.prepend(h('img', { src: url, alt: '' })); box.classList.add('pic'); };
  if (covers.has(path)) put(covers.get(path));
  else if (path) caches.match(`/api/art?path=${encodeURIComponent(path)}`, { cacheName: ART }).then(async (hit) => { if (hit) { covers.set(path, URL.createObjectURL(await hit.blob())); put(covers.get(path)); } }).catch(() => {});
  return box;
}
function row(key, v, place) {
  const at = place?.t || 0, total = v.duration || place?.d || 0, mins = (s) => Math.max(1, Math.round(s / 60));
  const bar = at > 0 && total > 0 && h('div', { class: 'kv-bar' }, h('i'));
  if (bar) bar.firstChild.style.width = `${Math.min(100, at / total * 100)}%`;
  const drop = sureButton('kv-drop', T('Remove'), T('Remove {0}', v.title), async () => { await discard(key, v); draw(); });
  const ep = episodeLines(v.title, v.name);
  const facts = [isSeen(place) && T('Watched'), total && (at > 0 ? T('{0} min left', mins(total - at)) : T('{0} min', mins(total))), size(v.size || 0), v.codec].filter(Boolean).join(' · ');
  return h('li', { class: isSeen(place) && 'seen' }, h('button', { type: 'button', class: 'kv-open', onclick: () => { history.pushState({ kept: true }, '', `#${key}`); open(key); } },
    cover(v.art?.poster), h('span', { class: 'kv-text' }, h('b', {}, ep ? ep.show : v.title || ''), ep && h('span', { class: 'kv-ep' }, [ep.number, ep.name].filter(Boolean).join(' · ')), h('small', {}, facts), bar)), drop);
}
async function discard(key, v) {
  const all = read(STORE), places = read(PLACES);
  delete all[key];
  const p = places[key]; // watched and removed on the plane: Lilin still hears about it (keep.js)
  if (p?.at > (p?.sent || 0)) p.of = { kind: v.kind, id: v.id, ref: v.ref, about: v.about, who: v.who }; else delete places[key];
  write(STORE, all); write(PLACES, places); files.delete(key);
  try { const dir = await folder(); for (const n of [`${key}.mp4`, ...(v.subs || []).map((s) => `${key}.${s.lang}.vtt`)]) await dir.removeEntry(n).catch(() => {}); } catch { /* gone already */ }
  try { const cache = await caches.open(PICS); for (const n of ['index.json', ...Array(v.pics || 0).keys()]) await cache.delete(picUrl(key, n === 'index.json' ? n : `${n}.jpg`)); } catch { /* none */ }
}

// ---------- opening and closing ----------
const player = $('player'), stage = $('player-stage'), video = $('video'), subsEl = $('player-subs'), controls = $('player-controls');
const seekEl = $('seek'), seekTip = $('seek-tip'), menu = $('settings-menu'), cog = $('settings-btn'), errorEl = $('player-error');
let cur = null; // { key, entry, way: 'file' | 'worker', urls: [], tracks: Map(lang -> <track>), sub, shift, timer }
const live = (c) => cur === c;
const upNext = $('up-next'), upPlay = $('up-next-play'), skipBtn = $('skip-intro');

// titleParts gives the app's title block: S01 · E02 over the show.
function open(key) {
  const entry = read(STORE)[key];
  close(true);
  if (!entry?.done) return;
  const c = cur = { key, entry, way: null, urls: [], tracks: new Map(), sub: entry.sub || '', shift: entry.shift || 0, timer: 0,
    next: nextKept(entries(), key), ready: false, dismissed: false, finished: false, introDone: false, left: null };
  const { name, ep: number } = titleParts(entry.title), ep = [number, episodeLines(entry.title, entry.name)?.name].filter(Boolean).join(' · ');
  $('player-name').textContent = name; $('player-ep').textContent = ep; $('player-ep').hidden = !ep;
  document.title = entry.title || 'Lilin';
  errorEl.hidden = true; player.hidden = false; $('kept').hidden = true; document.body.classList.add('in-player'); unzoom();
  updateTime(); updatePlay(); drawCues(h, subsEl, []); showUi(); setSpinner(true);
  zoom.forTitle(ep ? `kept:${name}` : `kept:${key}`); // a show's size carries over to its next episodes
  const f = files.get(key);
  if (f) start(c, f); else lookUp(c);
  addSubs(c); addPictures(c);
  nextBtn.hidden = !c.next; if (c.next) nextBtn.title = c.next.ep;
  if ('mediaSession' in navigator) try { navigator.mediaSession.metadata = new MediaMetadata({ title: ep || name || 'Lilin', artist: ep ? name : 'Lilin' }); } catch { /* fine */ }
}
async function addPictures(c) {
  if (!c.entry.pics) return;
  try {
    const cache = await caches.open(PICS), index = await (await cache.match(picUrl(c.key, 'index.json'))).json();
    const sheets = await Promise.all(Array.from({ length: index.sheets }, async (_, n) => (await cache.match(picUrl(c.key, `${n}.jpg`))).blob()));
    if (!live(c)) return;
    const urls = sheets.map((b) => URL.createObjectURL(b));
    c.urls.push(...urls); seekPreview.load({ index, sheetUrl: (n) => urls[n] });
  } catch { /* cleared away: only the time shows */ }
}
async function lookUp(c) {
  try { const f = await (await (await folder()).getFileHandle(`${c.key}.mp4`)).getFile(); files.set(c.key, f); if (live(c)) start(c, f); }
  catch { if (live(c)) oops(T('This video isn’t on this device any more. The browser may have cleared it to make room.')); }
}
// The stored file straight into the player. A browser that won't have that gets it from sw.js in ranges instead.
function start(c, f) {
  c.way = 'file';
  const url = URL.createObjectURL(f.slice(0, f.size, 'video/mp4')); // the type, which some browsers leave out
  c.urls.push(url);
  load(c, url);
}
function load(c, url) {
  clearTimeout(c.timer);
  c.timer = setTimeout(() => { if (live(c) && video.readyState < 1) nextWay(c, 'timeout'); }, 12000);
  video.src = url;
  video.play().catch(() => { updatePlay(); showUi(); }); // no tap behind it (opened by a link): the Play button waits
}
function nextWay(c, why) {
  if (c.way === 'file' && navigator.serviceWorker?.controller) { c.way = 'worker'; load(c, `/kept/${c.key}.mp4`); return; }
  clearTimeout(c.timer);
  if (c.entry.codec === 'HEVC') { set(NO_HEVC, '1'); oops(T('This device couldn’t play the HEVC copy. Next time Lilin makes an H.264 one here instead: remove this copy and save it again.')); }
  else oops(T('This browser couldn’t play the saved copy ({0}).', why));
}
function oops(text) {
  setSpinner(false); closeMenu();
  errorEl.replaceChildren(h('p', { class: 'player-error-title' }, T('It won’t play')), h('p', { class: 'player-error-text' }, text),
    h('div', { class: 'player-error-actions' }, h('button', { type: 'button', class: 'btn-glass', onclick: leave }, T('Back to the list'))));
  errorEl.hidden = false; showUi();
}
function close(quiet = false) {
  if (!cur) return;
  const c = cur;
  savePlace(); stopCountdown(c); cur = null; clearTimeout(c.timer); updateUpNext(); updateSkip(); setSpinner(false); closeMenu(); hold.cancel();
  subTrack = null; seekPreview.load(null);
  video.pause(); video.removeAttribute('src'); video.replaceChildren(); video.load();
  c.urls.forEach((u) => URL.revokeObjectURL(u));
  if (quiet) return;
  if (fsElement()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  player.hidden = true; $('kept').hidden = false; document.body.classList.remove('in-player'); draw();
}
// Opened from the list: back to that same step, so swiping back afterwards leaves the page instead of going through every video.
const leave = () => { close(); if (history.state?.kept) history.back(); else if (location.hash) history.replaceState(null, '', location.pathname); };

// Your place, on this device. Within the last bit of it counts as seen: next time it starts over.
let savedAt = 0, played = 0, lastTime = null; // played: seconds since the last save, skips not counted
function savePlace() {
  if (!cur || !(video.duration > 0) || video.readyState < 1) return;
  const places = read(PLACES), t = video.currentTime, d = video.duration, seen = cur.finished || t > d - Math.min(120, d * .05);
  const was = places[cur.key] || {}, now = Date.now();
  // done: when it was last watched to the end; watched: seconds played that Lilin hasn't heard about; sent: up to when it has (keep.js).
  places[cur.key] = { t: seen || t < 5 ? 0 : t, d, seen: seen || Boolean(was.seen), at: now, done: seen ? (was.t || !was.done ? now : was.done) : was.done ?? (was.seen && !was.t ? was.at : undefined),
    watched: Math.round(((was.watched || 0) + played) * 10) / 10, sent: was.sent };
  played = 0;
  write(PLACES, places); savedAt = Date.now();
}

// ---------- subtitles: the page draws them, as in the app ----------
let subTrack = null, nativeSubs = false; // nativeSubs: the phone's own fullscreen player is up and draws them itself
let look = subLook({ size: get(LOOK_KEYS.size), background: get(LOOK_KEYS.background), position: get(LOOK_KEYS.position) });
applyLook(subsEl, look);
const renderCues = () => drawCues(h, subsEl, subTrack?.activeCues ? [...subTrack.activeCues] : []);

async function addSubs(c) {
  let dir; try { dir = await folder(); } catch { return; }
  for (const s of c.entry.subs || []) {
    try {
      const url = URL.createObjectURL(new Blob([await (await dir.getFileHandle(`${c.key}.${s.lang}.vtt`)).getFile()], { type: 'text/vtt' }));
      if (!live(c)) { URL.revokeObjectURL(url); return; }
      c.urls.push(url);
      const t = h('track', { kind: 'subtitles', label: s.label || s.lang, srclang: s.lang, src: url });
      t.addEventListener('load', () => { if (live(c)) applySubs(); });
      video.append(t); c.tracks.set(s.lang, t);
    } catch { /* that one wasn't saved */ }
  }
  if (live(c)) applySubs();
}
function applySubs() {
  const own = cur?.tracks.get(cur.sub)?.track || null;
  // the copy's own tracks (Safari lists them too) stay off: ours are the same ones
  for (const t of video.textTracks) { const mode = t !== own ? 'disabled' : nativeSubs ? 'showing' : 'hidden'; if (t.mode !== mode) t.mode = mode; }
  if (subTrack && subTrack !== own) subTrack.oncuechange = null;
  if (own) offsetCues(own, cur.shift);
  subTrack = nativeSubs ? null : own;
  if (subTrack) subTrack.oncuechange = renderCues;
  renderCues();
}
// Safari can switch a track on by itself after the page hid it: every line twice.
video.textTracks.addEventListener?.('change', () => {
  if (cur && !nativeSubs && !video.webkitDisplayingFullscreen && [...video.textTracks].some((t) => t.mode === 'showing')) applySubs();
});
video.addEventListener('webkitbeginfullscreen', () => { nativeSubs = true; applySubs(); setTimeout(applySubs, 500); });
video.addEventListener('webkitendfullscreen', () => { nativeSubs = false; applySubs(); });
function pickSub(code) { cur.sub = cur.entry.sub = code; patch(cur.key, { sub: code }); applySubs(); }
let lastSub = '';
function toggleSubs() {
  if (!cur?.tracks.size) return;
  const next = cur.sub ? '' : cur.tracks.has(lastSub) ? lastSub : [...cur.tracks.keys()][0];
  if (cur.sub) lastSub = cur.sub;
  pickSub(next);
  osd(next ? T('Subtitles: {0}', labelOf(next)) : T('Subtitles off'));
}
const labelOf = (code) => (cur?.entry.subs || []).find((s) => s.lang === code)?.label || code;

function layoutSubs() {
  if (player.hidden) return;
  const showing = player.classList.contains('ui-visible'), seekTop = player.querySelector('.seek-row').getBoundingClientRect().top;
  const card = !upNext.hidden ? upNext : !skipBtn.hidden ? skipBtn : null; // sits right above the seek bar; the lines clear it too
  if (card) player.style.setProperty('--up-next-bottom', `${Math.max(16, player.getBoundingClientRect().bottom - seekTop + 12)}px`);
  const limit = (card ? Math.min(seekTop, card.getBoundingClientRect().top) : seekTop) - 10;
  putSubs(subsEl, placeSubs({ box: stage.getBoundingClientRect(), video: video.getBoundingClientRect(), videoWidth: video.videoWidth, videoHeight: video.videoHeight,
    zoomed: player.classList.contains('is-zoomed'), look, floor: limit, limit: showing || !upNext.hidden ? limit : null,
    ceiling: showing ? $('player-close').getBoundingClientRect().bottom : null }));
}
const resized = new ResizeObserver(layoutSubs); resized.observe(stage); resized.observe(controls);

// ---------- the controls ----------
let uiTimer = 0, over = false, pointer = 'mouse', seeking = null;
function setUi(on) { if (player.classList.contains('ui-visible') !== on) { player.classList.toggle('ui-visible', on); layoutSubs(); } }
function showUi() { setUi(true); clearTimeout(uiTimer); if (!video.paused) uiTimer = setTimeout(hideUi, 3000); }
function hideUi() { if (video.paused || !cur) return; if (!menu.hidden || over || seeking != null || !errorEl.hidden) showUi(); else setUi(false); }

let osdTimer = 0;
function osd(content) {
  const el = $('player-osd');
  el.replaceChildren(h('span', {}, content));
  el.classList.toggle('is-icon', typeof content !== 'string');
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show'); // restarts the animation
  clearTimeout(osdTimer); osdTimer = setTimeout(() => el.classList.remove('show'), 700);
}
let spinTimer = 0;
function setSpinner(on) {
  clearTimeout(spinTimer);
  if (on) spinTimer = setTimeout(() => { $('player-spinner').hidden = false; }, 300); else $('player-spinner').hidden = true;
}
video.addEventListener('waiting', () => { if (cur) setSpinner(true); });
for (const ev of ['playing', 'canplay', 'seeked', 'loadeddata', 'emptied']) video.addEventListener(ev, () => setSpinner(false));

function toggle(feedback = false) {
  const play = video.paused || video.ended;
  if (play) video.play().catch(() => {}); else video.pause();
  if (feedback) osd(icon(play ? 'play' : 'pause'));
}
const playBtns = player.querySelectorAll('.pc-play, .pc-big-play');
function updatePlay() {
  const on = !video.paused && !video.ended;
  for (const b of playBtns) { b.replaceChildren(icon(on ? 'pause' : 'play')); b.setAttribute('aria-label', on ? T('Pause (Space)') : T('Play (Space)')); }
  player.classList.toggle('is-paused', !on);
}
for (const ev of ['play', 'pause', 'ended', 'emptied']) video.addEventListener(ev, updatePlay);
for (const b of playBtns) b.addEventListener('click', () => toggle());
for (const ev of ['play', 'pause']) video.addEventListener(ev, () => { if (cur) showUi(); });

let skipTotal = 0, skipAt = 0; // skips in the same direction add up: "+30 s"
function skip(seconds) {
  if (!(video.duration > 0)) return;
  const now = Date.now();
  skipTotal = now - skipAt < 1000 && Math.sign(skipTotal) === Math.sign(seconds) ? skipTotal + seconds : seconds;
  skipAt = now;
  video.currentTime = Math.min(Math.max(video.currentTime + seconds, 0), video.duration - .5);
  osd(`${skipTotal < 0 ? '−' : '+'}${Math.abs(skipTotal)} s`);
  updateTime();
}
for (const b of player.querySelectorAll('.pc-skip')) {
  const by = Number(b.dataset.skip);
  b.append(icon(by < 0 ? 'back10' : 'fwd10')); b.setAttribute('aria-label', by < 0 ? T('Back 10 seconds (J)') : T('Forward 10 seconds (L)'));
  b.addEventListener('click', () => { skip(by); showUi(); });
}

let remaining = get('player:remaining') === '1';
function updateTime() {
  const d = isFinite(video.duration) ? video.duration : 0, t = seeking ?? video.currentTime;
  seekEl.style.setProperty('--pos', `${d ? t / d * 100 : 0}%`);
  $('pc-time').textContent = clock(t);
  $('pc-duration').textContent = !d ? '–:––' : remaining ? `−${clock(d - t)}` : clock(d);
  seekEl.setAttribute('aria-valuemax', String(Math.floor(d))); seekEl.setAttribute('aria-valuenow', String(Math.floor(t)));
  seekEl.setAttribute('aria-valuetext', clock(t));
}
for (const ev of ['timeupdate', 'durationchange', 'emptied', 'seeking']) video.addEventListener(ev, updateTime);
$('pc-duration').addEventListener('click', () => { remaining = !remaining; set('player:remaining', remaining ? '1' : ''); updateTime(); });

const timeAt = (x) => { const r = seekEl.getBoundingClientRect(); return Math.min(Math.max((x - r.left) / r.width, 0), 1) * (video.duration || 0); };
let tipX = 0;
const seekPreview = createSeekPreview(seekTip, () => { if (!seekTip.hidden) showTip(tipX); });
function showTip(x) {
  const r = seekEl.getBoundingClientRect(), t = timeAt(x);
  tipX = x; seekTip.hidden = false;
  seekPreview.show(t, seekMap.label(t, clock(t)));
  seekPreview.place(Math.min(Math.max(x - r.left, 0), r.width), r.width);
}
seekEl.addEventListener('pointerdown', (e) => {
  if (!(video.duration > 0) || !e.isPrimary) return; // a second finger doesn't move it
  seekEl.setPointerCapture(e.pointerId); seeking = timeAt(e.clientX); seekEl.classList.add('is-dragging'); showTip(e.clientX); updateTime();
});
seekEl.addEventListener('pointermove', (e) => {
  if (!e.isPrimary) return;
  if (seeking != null) { seeking = timeAt(e.clientX); updateTime(); }
  if (seeking != null || e.pointerType === 'mouse') showTip(e.clientX);
});
function endSeek(apply) {
  if (seeking == null) return;
  if (apply) video.currentTime = seeking;
  seeking = null; seekEl.classList.remove('is-dragging'); seekTip.hidden = true; updateTime(); showUi();
}
seekEl.addEventListener('pointerup', (e) => { if (e.isPrimary) { endSeek(true); savePlace(); } });
seekEl.addEventListener('pointercancel', (e) => { if (e.isPrimary) endSeek(false); });
seekEl.addEventListener('pointerleave', () => { if (seeking == null) seekTip.hidden = true; });

// iOS ignores volume set by a page (the side buttons are the volume), so it only gets mute.
const vol = $('pc-vol'), mute = $('pc-mute');
vol.hidden = (() => { const v = document.createElement('video'); v.volume = .5; return v.volume !== .5; })();
if (!vol.hidden && get('player:volume') !== null) { const v = Number(get('player:volume')); if (v >= 0 && v <= 1) video.volume = v; }
video.muted = get('player:muted') === '1';
function updateVolume() {
  const level = video.muted ? 0 : video.volume;
  mute.replaceChildren(icon(level === 0 ? 'muted' : level < .5 ? 'volume' : 'volumeHigh')); mute.setAttribute('aria-label', video.muted ? T('Unmute (M)') : T('Mute (M)'));
  if (document.activeElement !== vol) vol.value = String(level);
  vol.style.setProperty('--val', `${level * 100}%`);
  set('player:volume', String(video.volume)); set('player:muted', video.muted ? '1' : '');
}
const setVolume = (v) => { video.volume = Math.round(Math.min(Math.max(v, 0), 1) * 100) / 100; video.muted = video.volume === 0; };
function toggleMute() {
  if (video.muted && video.volume === 0) video.volume = .5;
  video.muted = !video.muted;
  osd(video.muted ? T('Muted') : T('Volume {0}%', Math.round(video.volume * 100)));
}
video.addEventListener('volumechange', updateVolume); updateVolume();
mute.addEventListener('click', toggleMute);
vol.addEventListener('input', () => setVolume(Number(vol.value)));

// As in the app: the whole player goes fullscreen. An iPhone can only do that with its own player, so Lilin on the Home
// Screen has no button (turned sideways it fills the screen), and in Safari the button opens the phone's.
const fsBtn = $('pc-fs'), fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
const wide = (player.requestFullscreen || player.webkitRequestFullscreen) && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled ?? true);
const isIPad = /iPad/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
fsBtn.hidden = !wide && (typeof video.webkitEnterFullscreen !== 'function' || (standalone && !isIPad));
function toggleFullscreen() {
  if (fsElement()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
  if (!wide) { try { video.webkitEnterFullscreen?.(); } catch { /* not ready yet */ } return; }
  if (!player.requestFullscreen) { player.webkitRequestFullscreen(); return; }
  player.requestFullscreen({ navigationUI: 'hide' }).then(() => {
    if (pointer !== 'mouse' && video.videoWidth > video.videoHeight) screen.orientation?.lock?.('landscape').catch(() => {});
  }, () => {});
}
function updateFullscreen() { const on = Boolean(fsElement()); fsBtn.replaceChildren(icon(on ? 'fullscreenExit' : 'fullscreen')); fsBtn.setAttribute('aria-label', on ? T('Exit fullscreen (F)') : T('Fullscreen (F)')); layoutSubs(); }
for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, updateFullscreen);
updateFullscreen(); fsBtn.addEventListener('click', toggleFullscreen);

const hold = createHoldSpeed({ h, video, stage, host: player, onTap: () => { toggle(true); showUi(); },
  can: () => Boolean(cur) && !video.paused && !video.ended && video.playbackRate > 0 && seeking == null && menu.hidden });
// A page that got zoomed in leaves no way out in the player (its touches are Lilin's): naming the size again resets it.
const viewport = document.querySelector('meta[name=viewport]'), ownSize = viewport.content;
function unzoom() {
  if (!(visualViewport?.scale > 1.01)) return;
  viewport.content = `${ownSize}, minimum-scale=1, user-scalable=no`;
  setTimeout(() => { viewport.content = ownSize; }, 300);
}
createTouchGuard({ host: player, unzoom });
const zoom = createPictureZoom({ h, video, stage, host: player, onChange: layoutSubs });

// ---------- Skip intro, Skip recap and the next episode ----------
// The times come from the server while there was one: keep.js saves them with the video (entry.cues).
const cues = () => cur?.entry.cues || {}, prefs = () => read(PREFS);
const seekMap = createSeekMap({ h, video, seekEl, fmtTime: clock, data: () => (cur ? cues() : null) });
function skipKind() {
  if (!cur?.ready || seeking != null || video.ended) return null;
  const t = video.currentTime, on = (x) => x && t >= x.start - .25 && t < x.end - 1;
  return on(cues().recap) ? 'recap' : on(cues().intro) ? 'intro' : null;
}
function updateSkip() {
  const kind = skipKind();
  if (kind === 'intro' && prefs().skipIntro === 'auto' && !cur.introDone && !video.paused && !video.seeking) { doSkip(); return; }
  if (kind) { const label = kind === 'recap' ? T('Skip recap') : T('Skip intro'); if (skipBtn.firstChild.nodeValue !== label) skipBtn.firstChild.nodeValue = label; }
  if (skipBtn.hidden === !kind) return;
  skipBtn.hidden = !kind; layoutSubs();
}
function doSkip() {
  const kind = skipKind();
  if (!kind) return;
  if (kind === 'intro') cur.introDone = true;
  video.currentTime = cues()[kind].end; updateTime(); updateSkip();
}
skipBtn.addEventListener('click', doSkip);

let chain = 0; // episodes the countdown started since the last tap or key
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { chain = 0; }, true);
const autoplay = () => get(AUTOPLAY) !== '0';
const atCredits = () => isNextEpisodeTime({ ended: video.ended, time: video.currentTime, duration: video.duration, creditsAt: cues().creditsAt });
const mayCount = () => { const most = Number(prefs().stillWatching ?? AUTOPLAY_CHAIN); return autoplay() && cur.next.sure && !(most && chain >= most); };
function updateUpNext() {
  const c = cur, show = Boolean(c?.ready && c.next && !c.dismissed && !nativeSubs && seeking == null && !video.seeking && errorEl.hidden
    && atCredits());
  if (c && show && c.left == null && mayCount()) startCountdown(c);
  else if (c && c.left != null && !(show && autoplay())) stopCountdown(c);
  if (show) {
    const left = c.left == null ? null : Math.max(1, Math.ceil(c.left)), label = left ? T('Next episode in {0}', left) : T('Next episode');
    if (upPlay.textContent !== label) upPlay.textContent = label;
    upPlay.classList.toggle('counting', left != null);
    upPlay.style.setProperty('--auto-progress', left == null ? '0' : String(1 - c.left / AUTOPLAY_SECONDS));
    $('up-next-dismiss').textContent = video.ended ? T('Dismiss') : T('Keep watching');
  }
  if (upNext.hidden === !show) return;
  if (show) {
    $('up-next-title').textContent = c.next.ep;
    $('up-next-status').textContent = c.left == null ? T('Up next: {0}.', c.next.ep) : T('Up next: {0}. Plays in {1} seconds unless you choose Keep watching.', c.next.ep, AUTOPLAY_SECONDS);
  }
  upNext.hidden = !show; player.classList.toggle('has-up-next', show); layoutSubs();
}
// Counts real seconds while the credits play (or after the end); a pause during the credits pauses it.
function startCountdown(c) {
  c.left = AUTOPLAY_SECONDS;
  let last = Date.now();
  c.tick = setInterval(() => {
    const now = Date.now();
    if (!video.paused || video.ended) c.left -= (now - last) / 1000;
    last = now;
    if (c.left > 0) { updateUpNext(); return; }
    chain++; playNext();
  }, 250);
}
function stopCountdown(c) { clearInterval(c.tick); c.left = null; }
function playNext(finished = true) {
  const c = cur, next = c?.next;
  if (!next) return;
  c.finished = finished; // watched now: it starts over next time instead of at the credits
  if (next.entry.sub !== c.sub && (!c.sub || (next.entry.subs || []).some((s) => s.lang === c.sub))) patch(next.key, { sub: c.sub }); // subtitles stay as they are
  history.replaceState(history.state, '', `#${next.key}`);
  open(next.key);
}
upPlay.addEventListener('click', () => playNext());
// In the middle of an episode the button only moves on: this one keeps its place.
const nextBtn = $('pc-next'), goNext = () => { if (cur?.next) playNext(Boolean(cur.ready) && atCredits()); };
nextBtn.append(icon('nextEp')); nextBtn.setAttribute('aria-label', T('Next episode')); nextBtn.addEventListener('click', goNext);
$('up-next-dismiss').addEventListener('click', () => { if (cur) { cur.dismissed = true; updateUpNext(); } });
for (const ev of ['timeupdate', 'seeking', 'seeked', 'play', 'pause', 'ended', 'emptied']) video.addEventListener(ev, () => { updateSkip(); updateUpNext(); });
function autoplayRow() {
  const row = h('button', { type: 'button', role: 'menuitemcheckbox', 'aria-checked': String(autoplay()), class: 'cc-item settings-item settings-toggle',
    onclick: () => { set(AUTOPLAY, autoplay() ? '0' : '1'); updateUpNext(); mainMenu(); } },
  icon('next'), h('span', { class: 'settings-label' }, T('Autoplay next episode')), h('span', { class: 'settings-switch', 'aria-hidden': 'true' }));
  return row;
}

// ---------- the cog: Subtitles, Audio, Picture size ----------
function closeMenu() { menu.hidden = true; cog.setAttribute('aria-expanded', 'false'); }
function showMenu(cls, ...kids) { menu.className = `cc-menu ${cls}`; menu.replaceChildren(...kids.filter(Boolean)); menu.hidden = false; cog.setAttribute('aria-expanded', 'true'); showUi(); }
const backRow = () => h('button', { type: 'button', role: 'menuitem', class: 'cc-item settings-back', onclick: mainMenu }, h('span', { 'aria-hidden': 'true' }, '‹'), T('Settings'));
const sounds = () => [...(video.audioTracks || [])];
function soundName(a, i) {
  try { return a.label || (a.language && a.language !== 'und' && new Intl.DisplayNames([lang], { type: 'language' }).of(a.language)) || T('Track {0}', i + 1); } catch { return T('Track {0}', i + 1); }
}
function mainMenu() {
  const item = (art, label, value, onclick) => h('button', { type: 'button', role: 'menuitem', class: 'cc-item settings-item', onclick }, icon(art),
    h('span', { class: 'settings-label' }, label), h('span', { class: 'settings-value' }, value), h('span', { class: 'settings-chev', 'aria-hidden': 'true' }, '›'));
  const all = sounds(), on = all.findIndex((a) => a.enabled);
  showMenu('settings-menu', h('p', { class: 'audio-title' }, T('Settings')),
    item('subs', T('Subtitles'), cur.tracks.size ? (cur.sub ? labelOf(cur.sub) : T('Off')) : T('None saved'), subsMenu),
    all.length > 1 && item('audio', T('Audio'), on >= 0 ? soundName(all[on], on) : '', soundMenu),
    titleParts(cur.entry.title).ep && autoplayRow(),
    zoom.row((m) => { zoom.set(m); mainMenu(); }));
}
function subsMenu() {
  const c = cur, pick = (code, name) => h('button', { type: 'button', role: 'menuitemradio', class: 'cc-item', 'aria-checked': String(c.sub === code), onclick: () => { pickSub(code); subsMenu(); } }, name);
  const note = (text) => h('p', { class: 'cc-message' }, text);
  showMenu('cc-split', backRow(), h('div', { class: 'cc-cols' },
    moreBelow(h('div', { class: 'cc-langs' }, h('p', { class: 'cc-col-title' }, T('Language')), pick('', T('Off')),
      (c.entry.subs || []).filter((s) => c.tracks.has(s.lang)).map((s) => pick(s.lang, s.label || s.lang)),
      !c.tracks.size && note(T('No subtitles were saved with this copy.')))),
    h('div', { class: 'cc-settings' }, h('p', { class: 'cc-col-title' }, T('Subtitle settings')),
      c.sub ? [...lookRows(h, look, setLook), h('div', { class: 'cc-divider', role: 'separator' }), offsetRow(h, c.shift, nudge)]
        : note(T('Pick a language to change the size, style and timing.')))));
}
function setLook(key, v) { look = subLook({ ...look, [key]: v }); set(LOOK_KEYS[key], String(v)); applyLook(subsEl, look); layoutSubs(); subsMenu(); }
function nudge(s) { cur.shift = Math.round((cur.shift + s) * 100) / 100; patch(cur.key, { shift: cur.shift }); applySubs(); subsMenu(); }
function soundMenu() {
  const all = sounds();
  showMenu('audio-menu', backRow(), h('p', { class: 'audio-title' }, T('Audio')), ...all.map((a, i) => h('button', { type: 'button', role: 'menuitemradio', class: 'cc-item',
    'aria-checked': String(a.enabled), onclick: () => { all.forEach((x) => { x.enabled = x === a; }); soundMenu(); } }, h('span', {}, soundName(a, i)))));
}
cog.setAttribute('aria-label', T('Settings'));
cog.addEventListener('click', () => { if (menu.hidden) mainMenu(); else closeMenu(); });

// ---------- taps, mouse, keys ----------
player.addEventListener('pointerdown', (e) => { pointer = e.pointerType; }, true);
player.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') showUi(); });
controls.addEventListener('pointerenter', (e) => { over = e.pointerType === 'mouse'; });
controls.addEventListener('pointerleave', () => { over = false; });
// Mouse: click to play or pause, double-click for fullscreen. Touch: a tap shows or hides the
// controls, and a double tap on the left or right third skips 10 s (more taps keep skipping).
let lastTap = { at: 0, side: 0 };
stage.addEventListener('click', (e) => {
  if (hold.swallowClick() || !cur) return;
  if (!menu.hidden) { closeMenu(); showUi(); return; }
  if (pointer === 'mouse') { toggle(true); showUi(); return; }
  const r = stage.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, side = x < 1 / 3 ? -1 : x > 2 / 3 ? 1 : 0, now = Date.now();
  if (side && side === lastTap.side && now - lastTap.at < 350) {
    if (!lastTap.skipped) { if (lastTap.was) showUi(); else setUi(false); } // undo what the first tap did to the controls
    lastTap = { ...lastTap, at: now, skipped: true }; skip(10 * side); return;
  }
  lastTap = { at: now, side, was: player.classList.contains('ui-visible'), skipped: false };
  if (lastTap.was && !video.paused) { clearTimeout(uiTimer); setUi(false); } else showUi();
});
stage.addEventListener('dblclick', () => { if (pointer === 'mouse') toggleFullscreen(); });
$('player-close').setAttribute('aria-label', T('Back to the list'));
$('player-close').addEventListener('click', leave);
seekEl.setAttribute('aria-label', T('Seek')); vol.setAttribute('aria-label', T('Volume'));

const KEYS = { k: () => toggle(true), j: () => skip(-10), l: () => skip(10), ArrowLeft: () => skip(-10), ArrowRight: () => skip(10), ArrowUp: () => setVolume(video.volume + .05), ArrowDown: () => setVolume(video.volume - .05),
  m: toggleMute, n: goNext, f: toggleFullscreen, c: toggleSubs, s: doSkip, z: () => { zoom.cycle(); osd(T('Picture size: {0}', zoomLabel(zoom.mode))); }, Escape: () => { if (menu.hidden) leave(); else { closeMenu(); cog.focus(); } } };
addEventListener('keydown', (e) => {
  if (!cur || e.ctrlKey || e.metaKey || e.altKey) return;
  const onControl = e.target.closest?.('button, input');
  if (e.key === ' ') { if (onControl) return; e.preventDefault(); if (!hold.spaceDown(e.repeat)) { toggle(true); showUi(); } return; }
  const act = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!act || (onControl && e.key.startsWith('Arrow') && (e.target === vol || !menu.hidden))) return;
  e.preventDefault(); act(); showUi();
});

// ---------- the video ----------
video.addEventListener('loadedmetadata', () => {
  const c = cur; if (!c) return;
  clearTimeout(c.timer);
  const t = read(PLACES)[c.key]?.t || 0;
  if (t > 0 && t < video.duration - 5) video.currentTime = t;
  c.ready = true; applySubs(); layoutSubs(); updateTime();
});
video.addEventListener('resize', layoutSubs);
video.addEventListener('error', () => { if (cur && video.getAttribute('src')) nextWay(cur, `error ${video.error?.code || '?'}`); });
video.addEventListener('timeupdate', () => {
  const step = video.currentTime - (lastTime ?? video.currentTime);
  if (cur && !video.paused && step > 0 && step < 3) played += step;
  lastTime = video.currentTime;
});
video.addEventListener('timeupdate', () => { if (cur && !video.paused && Date.now() - savedAt > 5000) savePlace(); });
for (const ev of ['pause', 'ended']) video.addEventListener(ev, savePlace);
document.addEventListener('visibilitychange', () => { if (document.hidden) savePlace(); });
addEventListener('pagehide', savePlace);
addEventListener('popstate', () => { const key = location.hash.slice(1); if (key) open(key); else close(); });
if ('mediaSession' in navigator) for (const [name, fn] of [['play', () => video.play()], ['pause', () => video.pause()], ['seekbackward', () => skip(-10)], ['seekforward', () => skip(10)], ['seekto', (d) => { video.currentTime = d.seekTime; }]]) {
  try { navigator.mediaSession.setActionHandler(name, fn); } catch { /* not in this browser */ }
}

draw();
if (location.hash) open(location.hash.slice(1));
