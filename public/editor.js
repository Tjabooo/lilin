// Editor: House › Editor (whoever sees Clips; the server checks). An edit is game clips back to back on
// one video track plus music lanes; src/editor.js keeps the projects, fetches songs and renders.
// The preview plays the real clips: two <video>s take turns so the next part is ready at each cut,
// songs and separately recorded tracks are <audio>s kept in step with the picture, and every volume
// goes through Web Audio (so 200 % works). Framing (Fill with zoom and position, or Fit on a blurred
// or black background) is drawn with the same maths the server crops with (fillCrop in editor.js).
// Also here: the video uploader the Clips tab's Uploads shelf and the editor both use.
import { T, locale } from './i18n.js';
import { scrollMode } from './motion.js';

const RATIO = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5, '4:3': 4 / 3, '21:9': 21 / 9 };
const RES = [[720, '720p'], [1080, '1080p'], [1440, '1440p'], [2160, '4K']];
const MIN_LEN = 0.1;
const EVENT_LEAD = 1;
const even = (n) => Math.max(2, 2 * Math.round(n / 2));
export function outputSize(aspect, res) {
  const r = RATIO[aspect] || RATIO['16:9'];
  return r >= 1 ? { w: even(res * r), h: even(res) } : { w: even(res), h: even(res / r) };
}
// The part of the clip a Fill frame shows, in clip pixels (src/editor.js fillCrop, without rounding)
export function cropOf(sw, sh, ratio, f) {
  let w = sw / sh > ratio ? sh * ratio : sw, hh = sw / sh > ratio ? sh : sw / ratio;
  w /= f.zoom || 1; hh /= f.zoom || 1;
  return { w, h: hh, x: (sw - w) * (f.x ?? 0.5), y: (sh - hh) * (f.y ?? 0.5) };
}
// A cut can be turned in quarter turns (v.rotate, clockwise). Framing works on the turned picture.
const sideways = (v) => (v?.rotate || 0) % 180 === 90;
export const turned = (v, w, h) => (sideways(v) ? { w: h, h: w } : { w, h });
// One more quarter turn; the spot a Fill frame is centred on turns along.
export function turnCut(v) {
  const r = ((v.rotate || 0) + 90) % 360, { x = 0.5, y = 0.5 } = v.framing;
  if (r) v.rotate = r; else delete v.rotate;
  v.framing.x = 1 - y; v.framing.y = x;
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// Stacked layout (src/editor.js STACK): the camera's band takes `split` of the height, the game the rest
const STACK = { split: 0.4, top: 'cam', zoom: 1, x: 0.5, y: 0.5 };
const fmtT = (t) => { const d = Math.round(Math.max(0, t || 0) * 10); return `${Math.floor(d / 600)}:${((d % 600) / 10).toFixed(1).padStart(4, '0')}`; };
const fmtLen = (t) => { const s = Math.round(Math.max(0, t || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const pct = (v) => `${Math.round(v * 100)}%`;
const newId = () => Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const copy = (o) => JSON.parse(JSON.stringify(o));

const ICON = {
  split: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.6 7.5 20 18M8.6 16.5 20 6"/>',
  start: '<path d="M5 4v16M19 12H9M13 8l-4 4 4 4"/>',
  end: '<path d="M19 4v16M5 12h10M11 8l4 4-4 4"/>',
  trash: '<path d="M4.5 7h15M10 4h4M6.5 7l.9 12.1a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4L17.5 7M10 11v6M14 11v6"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  film: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M7 5v14M17 5v14M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4"/>',
  speaker: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  muted: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
  magnet: '<path d="M6 4v7a6 6 0 0 0 12 0V4h-4v7a2 2 0 0 1-4 0V4z"/><path d="M6 8h4M14 8h4"/>',
  zoomIn: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.6-4.6M10.5 7.5v6M7.5 10.5h6"/>',
  zoomOut: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.6-4.6M7.5 10.5h6"/>',
  fit: '<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>',
  render: '<path d="M12 15V3M7 8l5-5 5 5"/><path d="M4 14v6h16v-6"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 15v5h16v-5"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  camera: '<rect x="3" y="7" width="13" height="10" rx="2"/><path d="m16 11 5-3v8l-5-3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  select: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/><path d="m5.5 7 1.3 1.3L9 6M15.5 17l1.3 1.3L19 16M13.5 7h7M3.5 17h7"/>',
  merge: '<path d="M3 6h5l4 6-4 6H3M21 6h-5l-4 6 4 6h5"/>',
  unmerge: '<path d="M3 6h4l3 6-3 6H3M21 6h-4l-3 6 3 6h4"/><path d="M12 4v3M12 17v3"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  pip: '<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12.5" y="7.5" width="6" height="4.5" rx="1"/>',
  stack: '<rect x="6" y="3" width="12" height="18" rx="2"/><path d="M6 10h12"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  eyeOff: '<path d="M4 4l16 16M9.9 5.8A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.6 3.4M6.4 7.2A15.7 15.7 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.1-1"/>',
  rotate: '<path d="M19.5 12a7.5 7.5 0 1 1-2.3-5.4L20 9"/><path d="M20 4v5h-5"/>',
  separate: '<rect x="3" y="3.5" width="18" height="7" rx="1.5"/><path d="M8 3.5v7M16 3.5v7M4 17.5v1M8 15v6M12 16.5v3M16 14.5v7M20 17v2"/>',
  swap: '<path d="M4 9h15M15 5l4 4-4 4M20 16H5M9 12l-4 4 4 4"/>',
  center: '<circle cx="12" cy="12" r="2.5"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4"/>',
};
const ico = (name, cls = '') => { const s = document.createElement('span'); s.className = `ed-ico ${cls}`; s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`; return s; };

// pointer drag on window listeners (the element may be redrawn meanwhile); threshold in px before it counts
function drag(e, { move, up, threshold = 0 }) {
  const x0 = e.clientX, y0 = e.clientY;
  let started = threshold === 0;
  const onMove = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    const dx = ev.clientX - x0, dy = ev.clientY - y0;
    if (!started && Math.hypot(dx, dy) < threshold) return;
    started = true;
    ev.preventDefault();
    move?.(dx, dy, ev);
  };
  const onUp = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    up?.(started, ev);
  };
  window.addEventListener('pointermove', onMove, { passive: false });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// ---------- uploads (Clips › Uploads) ----------
// Phone videos go up in 16 MB pieces (one request may only be so big behind Cloudflare); a piece that
// fails is sent again from where the server says it got to. The screen is kept awake while sending.
export function createUploads({ h, api, toast, onDone }) {
  const jobs = [];
  let running = false, lock = null;
  const input = h('input', { type: 'file', accept: 'video/*,.mov,.mp4,.m4v,.webm,.mkv', multiple: true, hidden: true });
  const tray = h('div', { class: 'ed-uploads', hidden: true, 'aria-live': 'polite' });
  input.addEventListener('change', () => { add(input.files); input.value = ''; });
  const json = (body) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  function draw() {
    tray.hidden = !jobs.length;
    tray.replaceChildren(...jobs.map((j) => h('div', { class: `ed-upload${j.error ? ' is-error' : ''}${j.done ? ' is-done' : ''}` },
      h('span', { class: 'ed-upload-name' }, j.file.name),
      h('span', { class: 'ed-upload-state' }, j.error ? j.error : j.done ? T('Uploaded') : j.started ? `${Math.floor(j.progress * 100)}%` : T('Waiting…')),
      h('span', { class: 'ed-upload-bar', style: `--p:${j.done ? 1 : j.progress}` }),
      !j.done && h('button', { type: 'button', class: 'ed-upload-x', 'aria-label': T('Cancel {0}', j.file.name), onclick: () => cancel(j) }, ico('x')))));
  }
  function cancel(j) {
    j.cancelled = true; j.ctl?.abort();
    if (j.id) api(`/api/editor/uploads/${j.id}/cancel`, json({})).catch(() => {});
    jobs.splice(jobs.indexOf(j), 1); draw();
  }
  async function send(j) {
    j.ctl = new AbortController();
    const opts = { signal: j.ctl.signal };
    const s = await api('/api/editor/uploads', { ...json({ name: j.file.name, size: j.file.size, type: j.file.type }), ...opts });
    j.id = s.id; j.started = true;
    let offset = s.offset, tries = 0;
    while (offset < j.file.size) {
      try {
        offset = (await api(`/api/editor/uploads/${s.id}?offset=${offset}`, { method: 'POST', body: j.file.slice(offset, offset + s.chunkSize), headers: { 'content-type': 'application/octet-stream' }, ...opts })).offset;
        tries = 0;
      } catch (e) {
        if (j.cancelled || ++tries > 6) throw e;
        await sleep(tries * 1000);
        offset = (await api(`/api/editor/uploads/${s.id}`, opts)).offset;
      }
      j.progress = offset / j.file.size; draw();
    }
    return api(`/api/editor/uploads/${s.id}/finish`, { ...json({}), ...opts });
  }
  async function pump() {
    if (running) return;
    running = true;
    try { lock = await navigator.wakeLock?.request('screen'); } catch { lock = null; }
    for (let j; (j = jobs.find((x) => !x.done && !x.error && !x.cancelled));) {
      try { const r = await send(j); j.done = true; j.clip = r.clip; draw(); onDone?.(r); }
      catch (e) { if (!j.cancelled) { j.error = e.message; draw(); } }
    }
    lock?.release?.().catch(() => {}); lock = null;
    running = false;
    if (jobs.length && jobs.every((j) => j.done)) { toast(jobs.length === 1 ? T('Video uploaded to Clips › Uploads') : T('{0} videos uploaded to Clips › Uploads', jobs.length)); setTimeout(() => { if (!running) { jobs.splice(0); draw(); } }, 4000); }
  }
  function add(files) {
    for (const file of files || []) jobs.push({ file, progress: 0 });
    draw(); pump();
  }
  return { pick: () => input.click(), add, tray, input, busy: () => running };
}

// ---------- the editor ----------
export function createEditor({ h, icon, api, jsonPost, toast, pushOverlay, closeTopOverlay, uploads, openClips }) {
  const home = { projects: null, error: null, body: null };
  let open = null; // the open workspace's hooks
  const datef = (ms) => new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short' });

  async function load() {
    try { home.projects = (await api('/api/editor/projects')).projects; home.error = null; } catch (e) { home.error = e.message; }
    render();
  }
  async function newProject(clipsToAdd = []) {
    let cam = null, look = null;
    try { cam = JSON.parse(localStorage.getItem('clip:cam:place')); } catch { /* default */ }
    try { look = JSON.parse(localStorage.getItem('editor:layout')); } catch { /* default */ }
    try {
      const p = await api('/api/editor/projects', jsonPost({ name: T('Edit from {0}', datef(Date.now())), ...(cam && { cam }), ...(look?.layout && { layout: look.layout, stack: look.stack }) }));
      openProject(p.id, null, clipsToAdd);
    } catch (e) { toast(e.message); }
  }
  function statusLine(p) {
    const r = p.render;
    if (!r) return '';
    if (r.state === 'queued') return T('Waiting to render');
    if (r.state === 'working') return T('Rendering {0}', pct(r.progress || 0));
    if (r.state === 'done') return T('Rendered');
    if (r.state === 'failed') return T('Render failed');
    return '';
  }
  function card(p) {
    const r = RATIO[p.aspect] || 16 / 9;
    const art = h('span', { class: 'ed-proj-art' }, h('span', { class: 'ed-proj-shape', style: `aspect-ratio:${r}` }, p.cover ? h('img', { src: `/api/clips/${p.cover}/thumb.jpg`, alt: '', loading: 'lazy', onerror: (e) => e.target.replaceWith(ico('film')) }) : ico('film')));
    let armed = null;
    const del = h('button', { type: 'button', class: 'ed-proj-del', 'aria-label': T('Delete {0}', p.name), title: T('Delete') }, ico('trash'));
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!armed) { del.classList.add('is-armed'); del.append(h('span', {}, T('Delete?'))); armed = setTimeout(() => { armed = null; del.classList.remove('is-armed'); del.lastChild?.remove(); }, 3000); return; }
      clearTimeout(armed);
      try { await api(`/api/editor/projects/${p.id}/delete`, jsonPost({})); home.projects = home.projects.filter((x) => x.id !== p.id); render(); } catch (err) { toast(err.message); }
    });
    const status = statusLine(p);
    return h('li', { class: 'ed-proj' },
      h('button', { type: 'button', class: 'ed-proj-open', onclick: (e) => openProject(p.id, e.currentTarget) }, art,
        h('span', { class: 'ed-proj-name' }, p.name),
        h('span', { class: 'ed-proj-meta' }, [p.aspect, fmtLen(p.duration), p.clips === 1 ? T('1 clip') : T('{0} clips', p.clips), p.songs ? (p.songs === 1 ? T('1 song') : T('{0} songs', p.songs)) : null].filter(Boolean).join(' · ')),
        h('span', { class: 'ed-proj-meta' }, T('Changed {0}', datef(p.updated)), status && h('b', { class: `ed-proj-status is-${p.render.state}` }, status))),
      del);
  }
  function render(body = home.body) {
    if (body) home.body = body;
    const b = home.body;
    if (!b) return;
    if (home.error) { b.replaceChildren(h('p', { class: 'ed-home-empty' }, T('Couldn’t load your edits: {0}', home.error))); return; }
    if (!home.projects) { b.replaceChildren(h('p', { class: 'ed-home-empty muted' }, T('Loading…'))); return; }
    const head = h('div', { class: 'ed-home-head' },
      h('p', { class: 'ed-home-line muted' }, T('Put clips back to back, frame them for any screen, add music and render a copy into Clips.')),
      h('div', { class: 'ed-home-actions' },
        h('button', { type: 'button', class: 'retry', onclick: () => uploads.pick() }, ico('upload'), T('Upload videos')),
        h('button', { type: 'button', class: 'play-btn ed-new', onclick: () => newProject() }, ico('plus'), T('New edit'))));
    b.replaceChildren(head, uploads.tray, uploads.input,
      home.projects.length ? h('ul', { class: 'ed-projects' }, home.projects.map(card))
        : h('div', { class: 'ed-home-empty' }, h('p', {}, T('No edits yet.')), h('p', { class: 'muted' }, T('Start one, then add clips to it.'))));
  }

  // ======================================================================
  async function openProject(id, opener, clipsToAdd = []) {
    let P;
    try { P = await api(`/api/editor/projects/${id}`); } catch (e) { toast(e.message); return; }
    P.layout = P.layout === 'stack' ? 'stack' : 'overlay';
    P.stack = { ...STACK, ...(P.stack || {}) };
    const info = new Map();     // clip id -> /api/editor/clips/<id>/info (or a Promise while it loads)
    const strips = new Map();   // clip id -> timeline preview index
    const peakData = new Map(); // key -> { rate, peaks } (or a Promise)
    const songs = new Map();    // song id -> song
    let library = null;         // /api/clips
    let sel = null;             // { kind: 'video' | 'music', uid }: the one the inspector shows
    let many = new Set();       // video uids picked together (Ctrl/Shift-click, Select mode, or a merged block)
    let pickMode = false;       // Select button: taps add and remove cuts (phones have no Ctrl)
    let playhead = 0, playing = false, cur = -1, live = 0;
    let pps = 40, snapOn = true, mediaTab = 'clips', mediaQuery = '';
    const undo = [], redo = [];
    let swapUid = null;         // the cut whose picture is being replaced: the next clip picked in the panel goes there
    let saveTimer = null, saving = false, dirty = false, again = false, closed = false;

    // ---- model ----
    const total = () => P.video.reduce((t, v) => t + (v.out - v.in), 0);
    const starts = () => { let t = 0; return P.video.map((v) => { const s = t; t += v.out - v.in; return s; }); };
    const videoAt = (t) => {
      let s = 0;
      for (let i = 0; i < P.video.length; i++) {
        const v = P.video[i], len = v.out - v.in;
        if (t < s + len - 1e-6 || i === P.video.length - 1) return { v, i, start: s };
        s += len;
      }
      return null;
    };
    const selected = () => {
      if (!sel) return null;
      if (sel.kind === 'video') { const i = P.video.findIndex((v) => v.uid === sel.uid); return i < 0 ? null : { kind: 'video', item: P.video[i], i }; }
      for (const lane of P.lanes) { const it = lane.items.find((x) => x.uid === sel.uid); if (it) return { kind: 'music', item: it, lane }; }
      return null;
    };
    // Merged cuts: neighbours sharing v.group sit together and move as one block.
    const groupRun = (i) => {
      const g = P.video[i]?.group;
      let a = i, b = i;
      if (g) { while (a > 0 && P.video[a - 1].group === g) a--; while (b < P.video.length - 1 && P.video[b + 1].group === g) b++; }
      return [a, b];
    };
    function normGroups() { // a group is one unbroken run of two or more
      const seen = new Set();
      for (let i = 0; i < P.video.length;) {
        const g = P.video[i].group;
        let j = i;
        if (g) {
          while (j + 1 < P.video.length && P.video[j + 1].group === g) j++;
          if (j === i) delete P.video[i].group;
          else if (seen.has(g)) { const n = newId(); for (let x = i; x <= j; x++) P.video[x].group = n; }
          seen.add(g);
        }
        i = j + 1;
      }
    }
    const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    // b carries on exactly where a stopped, with the same settings: one clip again
    const seamless = (a, b) => a.clip === b.clip && Math.abs(a.out - b.in) < 0.002 && a.volume === b.volume && Boolean(a.silent) === Boolean(b.silent) && a.cam === b.cam && same(a.framing, b.framing) && same(a.tracks, b.tracks);
    const isSel = (uid) => sel?.uid === uid || many.has(uid);
    const snapshot = () => JSON.stringify({ ...P, render: undefined });
    const remember = () => { undo.push(snapshot()); if (undo.length > 200) undo.shift(); redo.length = 0; };
    function restore(from, to) {
      if (!from.length) return;
      to.push(snapshot());
      const render = P.render;
      P = { ...JSON.parse(from.pop()), render };
      if (!selected()) sel = null;
      playhead = clamp(playhead, 0, total());
      changed();
    }
    // a change made with remember() before it; nothing changed = no undo step
    function act(fn) {
      const before = snapshot();
      remember();
      const msg = fn();
      normGroups();
      if (snapshot() === before) { undo.pop(); if (typeof msg === 'string') toast(msg); return; }
      changed();
    }
    function changed({ inspector = true } = {}) {
      playhead = clamp(playhead, 0, total());
      const ids = new Set(P.video.map((v) => v.uid));
      for (const u of many) if (!ids.has(u)) many.delete(u);
      if (swapUid && !ids.has(swapUid)) stopSwap();
      drawTimeline();
      if (inspector) drawInspector();
      if (!playing) showFrame(playhead);
      scheduleSave();
      drawTop();
    }

    // ---- saving ----
    const saveState = h('span', { class: 'ed-save', role: 'status' });
    const drawSave = () => { saveState.textContent = saving || dirty ? T('Saving…') : T('Saved'); };
    function scheduleSave() { dirty = true; drawSave(); clearTimeout(saveTimer); saveTimer = setTimeout(save, 700); }
    async function save() {
      clearTimeout(saveTimer);
      if (!dirty) return;
      if (saving) { again = true; return; }
      saving = true; dirty = false; drawSave();
      try { const r = await api(`/api/editor/projects/${P.id}`, jsonPost({ ...P, render: undefined })); P.render = r.render; }
      catch (e) { dirty = true; if (!closed) toast(T('Couldn’t save: {0}', e.message)); }
      saving = false; drawSave();
      if (again) { again = false; await save(); }
    }

    // ---- clip details, picture strips, waveforms ----
    const NO_CLIP = { duration: 86400, tracks: [], events: [], cam: null }; // what a gap is made of
    function clipInfo(cid) {
      if (!cid) return NO_CLIP;
      const v = info.get(cid);
      if (v && !(v instanceof Promise)) return v;
      if (!v) {
        info.set(cid, api(`/api/editor/clips/${cid}/info`).then((k) => {
          info.set(cid, k);
          if (k.proxy) for (const el of vids) if (el.dataset.clip === cid) el.dataset.clip = ''; // loaded before we knew: load what it can play
          if (k.proxy && !k.proxyReady) watchProxy(cid); if (!closed) { drawTimeline(); drawInspector(); if (!playing) showFrame(playhead); if (peek.cid === cid) peekLoad(); } return k; })
          .catch((e) => { info.set(cid, { missing: true, error: e.message }); if (!closed) drawTimeline(); }));
      }
      return null;
    }
    const clipInfoReady = async (cid) => { clipInfo(cid); const v = info.get(cid); return v instanceof Promise ? v : v; };
    async function watchProxy(cid) {
      for (let i = 0; i < 400 && !closed; i++) {
        await sleep(3000);
        let k;
        try { k = await api(`/api/editor/clips/${cid}/info`); } catch { continue; }
        info.set(cid, k);
        if (k.proxyReady || k.proxyError) {
          for (const el of vids) if (el.dataset.clip === cid) { el.dataset.clip = ''; }
          if (!closed) { drawTimeline(); if (!playing) showFrame(playhead); if (peek.cid === cid) peekLoad(); }
          return;
        }
        drawStageNote();
        if (peek.cid === cid) peekLoad();
      }
    }
    function strip(cid) {
      if (!cid) return null;
      if (strips.has(cid)) return strips.get(cid);
      strips.set(cid, null);
      (async () => {
        for (let i = 0; i < 12 && !closed; i++) {
          try { const x = await api(`/api/clips/${cid}/preview`); strips.set(cid, x); drawTimeline(); if (x.done || x.none) return; } catch { return; }
          await sleep(4000);
        }
      })();
      return null;
    }
    function peaksFor(key, url) {
      const v = peakData.get(key);
      if (v && !(v instanceof Promise)) return v;
      if (!v) peakData.set(key, api(url).then((d) => { peakData.set(key, d); if (!closed) drawTimeline(); }).catch(() => peakData.set(key, { rate: 40, peaks: [] })));
      return null;
    }
    function drawWave(cv, d, from, to, width, height) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.max(1, Math.min(16000, Math.round(width * dpr))), H = Math.max(1, Math.round(height * dpr));
      cv.width = W; cv.height = H;
      const c = cv.getContext('2d');
      c.fillStyle = getComputedStyle(cv).color;
      const n = d.peaks.length, per = (to - from) / W;
      for (let x = 0; x < W; x++) {
        const a = Math.floor((from + x * per) * d.rate), b = Math.max(a + 1, Math.floor((from + (x + 1) * per) * d.rate));
        let m = 0;
        for (let j = Math.max(0, a); j < b && j < n; j++) if (d.peaks[j] > m) m = d.peaks[j];
        const hh = Math.max(1, (m / 100) * H);
        c.fillRect(x, (H - hh) / 2, 1, hh);
      }
    }
    const clipAudioTrack = (k) => (k?.tracks || []).find((t) => t.mix) || k?.tracks?.[0] || null;

    // ---- DOM: top bar ----
    const root = h('div', { class: 'ed', role: 'dialog', 'aria-modal': 'true', 'aria-label': T('Editor') });
    const nameInput = h('input', { class: 'ed-name', value: P.name, maxlength: 100, 'aria-label': T('Name of the edit'), spellcheck: 'false' });
    nameInput.addEventListener('change', () => { const v = nameInput.value.trim(); if (!v) { nameInput.value = P.name; return; } remember(); P.name = v; scheduleSave(); });
    nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') nameInput.blur(); });
    const btn = (name, label, onclick, cls = '') => h('button', { type: 'button', class: `ed-btn ${cls}`, title: label, 'aria-label': label, onclick }, ico(name));
    const undoBtn = btn('undo', T('Undo (Ctrl+Z)'), () => restore(undo, redo));
    const redoBtn = btn('redo', T('Redo (Ctrl+Shift+Z)'), () => restore(redo, undo));
    const renderBtn = h('button', { type: 'button', class: 'play-btn ed-render', 'aria-haspopup': 'dialog', onclick: () => renderClicked() });
    const top = h('header', { class: 'ed-top' },
      h('button', { type: 'button', class: 'ed-back', onclick: () => closeTopOverlay(), 'aria-label': T('Back to your edits') }, ico('back'), h('span', {}, T('Edits'))),
      nameInput, saveState, h('span', { class: 'ed-top-gap' }), undoBtn, redoBtn, renderBtn);
    function drawTop() {
      undoBtn.disabled = !undo.length; redoBtn.disabled = !redo.length;
      const r = P.render, busy = r && (r.state === 'working' || r.state === 'queued');
      renderBtn.replaceChildren(ico('render'), h('span', {}, busy ? (r.state === 'queued' ? T('Waiting…') : T('Rendering {0}', pct(r.progress || 0))) : T('Render')));
      renderBtn.classList.toggle('is-busy', Boolean(busy));
      renderBtn.style.setProperty('--p', busy ? String(r.progress || 0) : '0');
      renderBtn.disabled = !P.video.length && !busy;
    }

    // ---- DOM: preview ----
    const mkVideo = () => { const v = h('video', { class: 'ed-v', playsinline: true, preload: 'auto' }); v.dataset.clip = ''; return v; };
    const vids = [mkVideo(), mkVideo()];
    const blur = h('canvas', { class: 'ed-blur', width: 96, height: 54, hidden: true });
    const camVideo = h('video', { class: 'ed-cam-video', muted: true, playsinline: true, preload: 'auto' });
    const camSize = h('span', { class: 'ed-cam-size', title: T('Drag to resize the camera') });
    const camBox = h('div', { class: 'ed-cam', hidden: true, title: T('Drag to move the camera (the same spot for every clip)') }, h('div', { class: 'ed-cam-view' }, camVideo), camSize);
    const stageNote = h('p', { class: 'ed-stage-note', hidden: true });
    const gameBox = h('div', { class: 'ed-game' }, blur, ...vids);
    const splitBar = h('div', { class: 'ed-split', hidden: true, title: T('Drag to give the camera more or less room') }, h('i', {}));
    const stage = h('div', { class: 'ed-stage' }, gameBox, camBox, splitBar, stageNote);
    const stageWrap = h('div', { class: 'ed-stage-wrap' }, stage);
    const playBtn = h('button', { type: 'button', class: 'ed-play', 'aria-label': T('Play (Space)'), onclick: () => (playing ? pause() : play()) });
    const clock = h('span', { class: 'ed-clock' });
    const shape = h('span', { class: 'ed-shape muted' });
    const view = h('section', { class: 'ed-view' }, stageWrap, h('div', { class: 'ed-transport' }, playBtn, clock, shape));
    let stageW = 320, stageH = 180;
    function sizeStage() {
      const r = RATIO[P.aspect] || 16 / 9;
      const pad = getComputedStyle(stageWrap); // the room inside its padding: with it, the picture ran off a phone's right edge
      const bw = Math.max(80, stageWrap.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight)), bh = Math.max(60, stageWrap.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom));
      stageW = Math.min(bw, bh * r); stageH = stageW / r;
      Object.assign(stage.style, { width: `${stageW}px`, height: `${stageH}px` });
      const { w, h: hh } = outputSize(P.aspect, P.res);
      blur.width = 96; blur.height = Math.max(8, Math.round(96 / r));
      shape.textContent = `${P.aspect} · ${w} × ${hh} · ${P.fps} fps`;
      layoutPreview();
    }
    new ResizeObserver(() => sizeStage()).observe(stageWrap);
    // Stacked layout: the cut's bands as fractions of the picture's height (null = the game fills it:
    // overlay layout, or a cut without camera)
    const camCovers = (v, k) => Math.min(k.cam.duration, v.out - k.cam.offset) - Math.max(0, v.in - k.cam.offset) > 0.05;
    function bandsFor(v) {
      const k = v && clipInfo(v.clip);
      if (P.layout !== 'stack' || !v?.cam || !k?.cam || !camCovers(v, k)) return null;
      const st = P.stack, c = st.split;
      return st.top === 'game' ? { camY: 1 - c, camH: c, gameY: 0, gameH: 1 - c } : { camY: 0, camH: c, gameY: c, gameH: 1 - c };
    }
    const gameSize = (v) => { const b = bandsFor(v); return { gw: stageW, gh: stageH * (b ? b.gameH : 1) }; };
    // the preview shows the render's colour: edit saturation × the cut's own (same sum as clipSaturation on the server)
    function tint(el, v) {
      const s = (P.saturation ?? 1) * (v?.saturation ?? 1);
      el.style.filter = Math.abs(s - 1) > 0.005 ? `saturate(${Math.min(3, s).toFixed(3)})` : '';
    }
    function layoutEl(el, v) {
      if (!v || v.gap) return;
      const k = clipInfo(v.clip);
      const { w: sw, h: sh } = turned(v, k?.width || el.videoWidth || 16, k?.height || el.videoHeight || 9);
      const { gw, gh } = gameSize(v);
      let w, hh, x, y;
      if (v.framing.mode === 'fill') {
        const c = cropOf(sw, sh, gw / gh, v.framing), s = gw / c.w;
        w = sw * s; hh = sh * s; x = -c.x * s; y = -c.y * s;
      } else {
        const s = Math.min(gw / sw, gh / sh);
        w = sw * s; hh = sh * s; x = (gw - w) / 2; y = (gh - hh) / 2;
      }
      // turned: the element keeps the video's own shape and turns around the middle of that box
      const e = turned(v, w, hh);
      Object.assign(el.style, { width: `${e.w}px`, height: `${e.h}px`, left: `${x + (w - e.w) / 2}px`, top: `${y + (hh - e.h) / 2}px`, transform: v.rotate ? `rotate(${v.rotate}deg)` : '' });
    }
    function layoutPreview() {
      const v = P.video[cur];
      const bands = bandsFor(v);
      Object.assign(gameBox.style, bands ? { top: `${bands.gameY * 100}%`, height: `${bands.gameH * 100}%` } : { top: '0', height: '100%' });
      stage.classList.toggle('is-stack', Boolean(bands));
      splitBar.hidden = !bands;
      if (bands) splitBar.style.top = `${(P.stack.top === 'game' ? bands.camY : bands.camH) * 100}%`;
      const gr = Math.max(0.2, stageW / Math.max(1, gameSize(v).gh));
      const bh = Math.max(8, Math.round(96 / gr));
      if (blur.height !== bh) blur.height = bh;
      vids[live].classList.toggle('is-on', !v?.gap); vids[1 - live].classList.remove('is-on');
      tint(vids[live], v); tint(vids[1 - live], P.video[cur + 1]); tint(blur, v);
      layoutEl(vids[live], v);
      layoutEl(vids[1 - live], P.video[cur + 1]);
      blur.hidden = !(v && v.framing.mode === 'fit' && P.bg === 'blur');
      stage.classList.toggle('is-fill', Boolean(v && v.framing.mode === 'fill'));
      layoutCam();
      drawBlur();
    }
    function drawBlur() {
      if (blur.hidden) return;
      const el = vids[live];
      if (el.readyState < 2 || !el.videoWidth) return;
      const v = P.video[cur], vw = el.videoWidth, vh = el.videoHeight, t = turned(v, vw, vh);
      const c = blur.getContext('2d'), cw = blur.width, ch = blur.height, s = Math.max(cw / t.w, ch / t.h);
      c.save();
      c.translate(cw / 2, ch / 2); c.rotate(((v?.rotate || 0) * Math.PI) / 180);
      try { c.drawImage(el, (-vw * s) / 2, (-vh * s) / 2, vw * s, vh * s); } catch { /* not decodable yet */ }
      c.restore();
    }
    function drawStageNote() {
      const v = P.video[cur], k = v && clipInfo(v.clip);
      let note = '';
      if (!P.video.length) note = T('Add clips from the panel to start.');
      else if (k?.missing) note = T('This clip isn’t in Clips any more.');
      else if (k?.proxy && !k.proxyReady && !k.proxyError) note = T('Making a preview copy this browser can play… {0}', pct(k.proxyProgress || 0));
      else if (k?.proxyError && cur >= 0 && vids[live].error) note = T('This video can’t play here, but it renders fine: {0}', k.proxyError);
      stageNote.hidden = !note; stageNote.textContent = note;
    }
    // a <video> showing clip `cid` at `t` (a new src waits for its metadata)
    function cue(el, cid, t) {
      if (!cid) { if (!el.paused) el.pause(); return; } // a gap shows nothing
      const k = clipInfo(cid);
      const want = k?.proxy && !k.proxyReady && !k.proxyError ? '' : cid;
      if (el.dataset.clip !== want) {
        el.dataset.clip = want; el._want = t;
        if (!want) { el.removeAttribute('src'); el.load(); return; }
        el.src = `/api/editor/clips/${cid}/video${k?.proxyReady ? '?p=1' : ''}`;
        el.addEventListener('loadedmetadata', () => { if (el._want != null) { el.currentTime = el._want; el._want = null; } layoutPreview(); }, { once: true });
      } else if (el.readyState >= 1) { if (Math.abs(el.currentTime - t) > 0.0005) el.currentTime = t; } else el._want = t;
    }
    function showFrame(t) {
      const at = videoAt(t);
      if (!at) { cur = -1; for (const el of vids) { el.pause(); el.classList.remove('is-on'); } drawStageNote(); layoutCam(); drawClock(); return; }
      cur = at.i;
      cue(vids[live], at.v.clip, at.v.in + (t - at.start));
      const next = P.video[cur + 1];
      if (next) cue(vids[1 - live], next.clip, next.in);
      layoutPreview(); drawStageNote(); drawClock();
    }
    // the picture at a source time of one item (while trimming its edges), without moving the playhead
    function peekFrame(v, srcT) {
      pause();
      const i = P.video.indexOf(v);
      if (i < 0) return;
      cur = i; cue(vids[live], v.clip, srcT); layoutPreview();
    }
    for (const el of vids) {
      el.addEventListener('seeked', () => { if (el === vids[live]) { drawBlur(); syncCam(); } });
      el.addEventListener('loadeddata', () => { if (el === vids[live]) drawBlur(); });
    }

    // ---- camera overlay (clips recorded with the OBS camera) ----
    const camOf = () => { const v = P.video[cur], k = v && clipInfo(v.clip); return v && v.cam && k?.cam ? { v, k } : null; };
    const camSrcW = (k) => k.cam.width * (1 - P.cam.crop.l - P.cam.crop.r);
    const camSrcH = (k) => k.cam.height * (1 - P.cam.crop.t - P.cam.crop.b);
    // the box's width/height: stretched to the recorder's shape (OBS Stretch), else the kept part's own
    const camAspect = (k) => (P.cam.shape >= 0.2 && P.cam.shape <= 5 ? P.cam.shape : camSrcW(k) / camSrcH(k));
    function layoutCam() {
      const c = camOf();
      camBox.hidden = !c;
      if (!c) { if (!camVideo.paused) camVideo.pause(); return; }
      const { k, v } = c;
      if (camVideo.dataset.clip !== v.clip) { camVideo.dataset.clip = v.clip; camVideo.src = `/api/clips/${v.clip}/cam`; }
      const bands = bandsFor(v);
      camBox.classList.toggle('is-band', Boolean(bands));
      if (bands) {
        // the band shows the kept part of the camera, filled like a Fill clip (zoom + position)
        const bw = stageW, bh = stageH * bands.camH, f = stackView(k, bw / bh), s = bw / f.w;
        Object.assign(camBox.style, { left: '0', top: `${bands.camY * 100}%`, width: '100%', height: `${bands.camH * 100}%` });
        Object.assign(camVideo.style, { width: `${k.cam.width * s}px`, height: `${k.cam.height * s}px`, left: `${-f.x * s}px`, top: `${-f.y * s}px` });
        syncCam();
        return;
      }
      const hFrac = (P.cam.w * stageW) / camAspect(k) / stageH;
      const w = clamp(P.cam.w, 0.05, 1), x = clamp(P.cam.x, 0, 1 - w), y = clamp(P.cam.y, 0, Math.max(0, 1 - hFrac));
      Object.assign(camBox.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${hFrac * 100}%` });
      const { l, t, r, b } = P.cam.crop, sx = 1 - l - r, sy = 1 - t - b;
      Object.assign(camVideo.style, { width: `${100 / sx}%`, height: `${100 / sy}%`, left: `${(-l / sx) * 100}%`, top: `${(-t / sy) * 100}%` });
      syncCam();
    }
    // the part of the camera a band shows, in camera pixels: the crop first, then Fill with zoom and position
    function stackView(k, ratio) {
      const { l, t, r, b } = P.cam.crop, pw = k.cam.width * (1 - l - r), ph = k.cam.height * (1 - t - b);
      const f = cropOf(pw, ph, ratio, P.stack);
      return { w: f.w, h: f.h, x: l * k.cam.width + f.x, y: t * k.cam.height + f.y, pw, ph };
    }
    function syncCam() {
      const c = camOf();
      if (!c || !camVideo.src) return;
      const el = vids[live], stacked = Boolean(bandsFor(c.v));
      let want = el.currentTime - c.k.cam.offset;
      const inside = want >= 0 && want < c.k.cam.duration - 0.05;
      if (stacked && !inside) {
        // the render holds the camera's first/last frame there, so the preview does too
        want = clamp(want, 0, Math.max(0, c.k.cam.duration - 0.05));
        camBox.classList.remove('is-empty');
        if (!camVideo.paused) camVideo.pause();
        if (camVideo.readyState >= 1 && Math.abs(camVideo.currentTime - want) > 0.02) camVideo.currentTime = want;
        return;
      }
      camBox.classList.toggle('is-empty', !inside);
      if (!inside) { if (!camVideo.paused) camVideo.pause(); return; }
      if (camVideo.readyState >= 1 && Math.abs(camVideo.currentTime - want) > (playing ? 0.15 : 0.02)) camVideo.currentTime = want;
      if (!playing && !camVideo.paused) camVideo.pause();
      if (playing && camVideo.paused) camVideo.play().catch(() => {});
    }
    camBox.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      const c = camOf(); if (!c) return;
      const bands = bandsFor(c.v);
      if (bands) {
        // stacked: drag moves the camera inside its band
        const bw = stageW, bh = stageH * bands.camH, f = stackView(c.k, bw / bh), s = bw / f.w;
        const rangeX = (f.pw - f.w) * s, rangeY = (f.ph - f.h) * s, x0 = P.stack.x, y0 = P.stack.y;
        let first = true;
        drag(e, {
          threshold: 2,
          move: (dx, dy) => {
            if (first) { remember(); first = false; }
            if (rangeX > 0.5) P.stack.x = clamp(x0 - dx / rangeX, 0, 1);
            if (rangeY > 0.5) P.stack.y = clamp(y0 - dy / rangeY, 0, 1);
            layoutCam();
          },
          up: (moved) => { if (moved) { rememberLayout(); scheduleSave(); drawTop(); } },
        });
        return;
      }
      const start = { ...P.cam }, resizing = e.target === camSize;
      let first = true;
      drag(e, {
        threshold: 2,
        move: (dx, dy) => {
          if (first) { remember(); first = false; }
          if (resizing) P.cam.w = clamp(start.w + Math.max(dx / stageW, (dy * camAspect(c.k)) / stageW), 0.05, 1);
          else { P.cam.x = clamp(start.x + dx / stageW, 0, 1 - P.cam.w); P.cam.y = clamp(start.y + dy / stageH, 0, 1); }
          layoutCam();
        },
        up: (moved) => { if (moved) { try { localStorage.setItem('clip:cam:place', JSON.stringify(P.cam)); } catch { /* private */ } scheduleSave(); drawTop(); } },
      });
    });
    let camWheelUndo = 0;
    camBox.addEventListener('wheel', (e) => {
      const c = camOf();
      if (!c || !bandsFor(c.v)) return;
      e.preventDefault(); e.stopPropagation();
      if (Date.now() - camWheelUndo > 800) remember();
      camWheelUndo = Date.now();
      P.stack.zoom = clamp(P.stack.zoom * Math.exp(-e.deltaY * 0.0015), 1, 4);
      layoutCam(); rememberLayout(); scheduleSave(); drawInspector();
    }, { passive: false });
    // the line between the bands: drag it to give the camera more or less of the height
    splitBar.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      const s0 = P.stack.split, dir = P.stack.top === 'game' ? -1 : 1;
      let first = true;
      drag(e, {
        threshold: 1,
        move: (dx, dy) => {
          if (first) { remember(); first = false; }
          P.stack.split = clamp(s0 + (dir * dy) / stageH, 0.2, 0.8);
          layoutPreview();
        },
        up: (moved) => { if (moved) { rememberLayout(); scheduleSave(); drawInspector(); drawTop(); } },
      });
    });
    function rememberLayout() { try { localStorage.setItem('editor:layout', JSON.stringify({ layout: P.layout, stack: P.stack })); } catch { /* private */ } }
    // drag the picture (Fill) to choose what's shown; the wheel zooms
    stage.addEventListener('pointerdown', (e) => {
      const v = P.video[cur];
      if (!v || v.framing.mode !== 'fill' || e.button !== 0) return;
      const k = clipInfo(v.clip); if (!k?.width) return;
      e.preventDefault();
      const { gw, gh } = gameSize(v);
      const src = turned(v, k.width, k.height);
      const c = cropOf(src.w, src.h, gw / gh, v.framing), s = gw / c.w;
      const rangeX = (src.w - c.w) * s, rangeY = (src.h - c.h) * s, x0 = v.framing.x, y0 = v.framing.y;
      let first = true;
      stage.classList.add('is-panning');
      drag(e, {
        threshold: 2,
        move: (dx, dy) => {
          if (first) { remember(); first = false; }
          if (rangeX > 0.5) v.framing.x = clamp(x0 - dx / rangeX, 0, 1);
          if (rangeY > 0.5) v.framing.y = clamp(y0 - dy / rangeY, 0, 1);
          layoutPreview();
        },
        up: (moved) => { stage.classList.remove('is-panning'); if (moved) { scheduleSave(); drawInspector(); drawTop(); } },
      });
    });
    let wheelUndo = 0;
    stage.addEventListener('wheel', (e) => {
      const v = P.video[cur];
      if (!v || v.framing.mode !== 'fill') return;
      e.preventDefault();
      if (Date.now() - wheelUndo > 800) remember();
      wheelUndo = Date.now();
      v.framing.zoom = clamp(v.framing.zoom * Math.exp(-e.deltaY * 0.0015), 1, 6);
      layoutPreview(); scheduleSave(); drawInspector();
    }, { passive: false });

    // ---- sound: Web Audio, so volumes can go past 100 % ----
    let ctx = null;
    const trackEls = new Map(), songEls = new Map();
    function ensureAudio() {
      if (ctx) { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return; }
      try { ctx = new AudioContext(); } catch { ctx = null; }
      for (const el of vids) routeAudio(el);
      for (const el of [...trackEls.values(), ...songEls.values()]) routeAudio(el);
    }
    function routeAudio(el) {
      if (!ctx || el._gain) return;
      try { const g = ctx.createGain(); ctx.createMediaElementSource(el).connect(g).connect(ctx.destination); el._gain = g; } catch { /* not routable: plain volume */ }
    }
    const setGain = (el, g) => { if (el._gain) el._gain.gain.value = g; else el.volume = clamp(g, 0, 1); };
    const audioEl = (src) => { const a = new Audio(src); a.preload = 'auto'; routeAudio(a); return a; };
    // what plays for a clip's separated sound: its mix, or each recorded track at its own volume (clipSound on the server)
    function clipVoices(it) {
      const tracks = clipInfo(it.clip)?.tracks || [];
      const own = tracks.filter((t) => !t.mix), mix = tracks.find((t) => t.mix), volOf = (t) => (t.mix ? 1 : it.tracks?.[t.index] ?? 1);
      const custom = own.some((t) => volOf(t) !== 1);
      const list = custom && own.length > 1 ? own : [mix && !custom ? mix : own[0] || tracks[0]].filter(Boolean);
      return list.map((t) => ({ key: `${it.uid}:${t.index}`, src: `/api/editor/clips/${it.clip}/track/${t.index}`, vol: volOf(t) }));
    }
    // the server cuts a track out of its clip the first time it's asked for: ask early, so the first play isn't late
    const warmed = new Set();
    function warmVoices(it) {
      for (const { src } of clipVoices(it)) if (!warmed.has(src)) { warmed.add(src); fetch(src, { headers: { Range: 'bytes=0-0' } }).then((r) => r.arrayBuffer()).catch(() => warmed.delete(src)); }
    }
    const laneVoices = (it) => (it.clip ? clipVoices(it) : songs.get(it.audio)?.state === 'ready' ? [{ key: it.uid, src: `/api/editor/audio/${it.audio}/file`, vol: 1 }] : []);
    function syncAudio() {
      const v = P.video[cur], k = v && clipInfo(v.clip), el = vids[live];
      const base = P.clipMuted || v?.silent ? 0 : P.clipVolume * (v?.volume ?? 1);
      const tracks = k?.tracks || [];
      const own = tracks.filter((t) => !t.mix), mix = tracks.find((t) => t.mix);
      const custom = own.length > 1 && (!mix || own.some((t) => (v.tracks[t.index] ?? 1) !== 1));
      const single = !custom && !mix && own[0] ? v.tracks[own[0].index] ?? 1 : 1;
      if (v) setGain(el, custom ? 0 : base * single);
      setGain(vids[1 - live], 0);
      const liveKeys = new Set();
      if (v && custom && playing) {
        for (const t of own) {
          const vol = v.tracks[t.index] ?? 1;
          if (!vol) continue;
          const key = `${v.clip}:${t.index}`;
          liveKeys.add(key);
          let a = trackEls.get(key);
          if (!a) { a = audioEl(`/api/editor/clips/${v.clip}/track/${t.index}`); trackEls.set(key, a); }
          setGain(a, base * vol);
          if (a.readyState >= 1) {
            if (Math.abs(a.currentTime - el.currentTime) > 0.12) a.currentTime = el.currentTime;
            if (a.paused && !el.paused) a.play().catch(() => {});
          }
        }
      }
      for (const [key, a] of trackEls) if (!liveKeys.has(key) && !a.paused) a.pause();
      // songs and separated clip sound
      const alive = new Set();
      for (const lane of P.lanes) {
        for (const it of lane.items) {
          const local = playhead - it.at, len = it.out - it.in;
          for (const { key, src, vol } of laneVoices(it)) {
            alive.add(key);
            let a = songEls.get(key);
            if (!playing || local < -2 || local >= len) { if (a && !a.paused) a.pause(); continue; }
            if (!a || a._from !== src) { a?.pause(); a = audioEl(src); a._from = src; songEls.set(key, a); }
            if (local < 0) { if (!a.paused) a.pause(); if (a.readyState >= 1 && Math.abs(a.currentTime - it.in) > 0.05) a.currentTime = it.in; continue; } // ready for its start
            const fade = Math.min(1, it.fadeIn > 0 ? local / it.fadeIn : 1, it.fadeOut > 0 ? (len - local) / it.fadeOut : 1);
            setGain(a, lane.muted ? 0 : lane.volume * it.volume * vol * clamp(fade, 0, 1));
            const want = it.in + local;
            if (a.readyState >= 1) {
              if (a.paused) { a.currentTime = want; a.play().catch(() => {}); } else if (Math.abs(a.currentTime - want) > 0.15) a.currentTime = want;
            }
          }
        }
      }
      for (const [key, a] of songEls) if (!alive.has(key)) { a.pause(); a.removeAttribute('src'); songEls.delete(key); }
    }
    const silence = () => { for (const a of [...trackEls.values(), ...songEls.values()]) a.pause(); };

    // ---- playback ----
    let gapClock = null; // a gap has no video to keep time: the clock does
    function play() {
      if (!P.video.length) return;
      if (playhead >= total() - 0.05) playhead = 0;
      ensureAudio();
      peekStop();
      playing = true;
      gapClock = null;
      showFrame(playhead);
      if (!P.video[cur]?.gap) vids[live].play().catch(() => {});
      drawPlay();
      requestAnimationFrame(tick);
    }
    function pause() {
      if (!playing) return;
      playing = false;
      for (const el of vids) el.pause();
      camVideo.pause();
      silence(); drawPlay();
    }
    function tick() {
      if (!playing || closed) return;
      const el = vids[live], v = P.video[cur];
      if (!v) { pause(); return; }
      const s = starts()[cur];
      if (v.gap) {
        const now = performance.now();
        if (gapClock != null) playhead = Math.max(s, playhead + (now - gapClock) / 1000);
        gapClock = now;
        if (playhead >= s + v.out - v.in) {
          const next = P.video[cur + 1];
          playhead = s + v.out - v.in;
          if (!next) { pause(); drawHead(); return; }
          cur++;
          if (!next.gap) {
            gapClock = null; live = 1 - live;
            cue(vids[live], next.clip, next.in);
            vids[live].play().catch(() => {});
          }
          const after = P.video[cur + 1];
          if (after) cue(vids[1 - live], after.clip, after.in);
          layoutPreview(); drawStageNote();
        }
      } else if (el._want == null && !el.seeking && el.readyState >= 2) {
        if (el.currentTime >= v.out - 0.012 || el.ended) {
          const next = P.video[cur + 1];
          if (!next) { playhead = total(); pause(); drawHead(); return; }
          playhead = s + (v.out - v.in);
          if (next.gap) {
            el.pause(); cur++; gapClock = performance.now();
            const after = P.video[cur + 1];
            if (after) cue(vids[1 - live], after.clip, after.in);
          } else if (next.clip === v.clip && Math.abs(next.in - v.out) < 0.03) cur++; // the same clip carries on
          else {
            el.pause(); live = 1 - live; cur++;
            cue(vids[live], next.clip, next.in);
            vids[live].play().catch(() => {});
            const after = P.video[cur + 1];
            if (after) cue(vids[1 - live], after.clip, after.in);
          }
          layoutPreview(); drawStageNote();
        } else playhead = Math.max(s, s + (el.currentTime - v.in));
      } else if (el.paused && el.readyState >= 2 && el._want == null) el.play().catch(() => {});
      drawHead(true); syncAudio(); syncCam(); drawBlur();
      requestAnimationFrame(tick);
    }
    function seek(t) {
      playhead = clamp(t, 0, total());
      showFrame(playhead);
      gapClock = null;
      if (playing) { if (!P.video[cur]?.gap) vids[live].play().catch(() => {}); silence(); }
      drawHead();
    }
    const drawPlay = () => {
      playBtn.replaceChildren(icon(playing ? 'pause' : 'play'));
      playBtn.setAttribute('aria-label', playing ? T('Pause (Space)') : T('Play (Space)'));
    };
    const drawClock = () => { clock.textContent = `${fmtT(playhead)} / ${fmtT(total())}`; };

    // ---- timeline ----
    const tlScroll = h('div', { class: 'ed-tl-scroll' });
    const tlInner = h('div', { class: 'ed-tl-inner' });
    const ruler = h('div', { class: 'ed-ruler' });
    const lanesEl = h('div', { class: 'ed-lanes' });
    const headLine = h('div', { class: 'ed-playhead' });
    const dropMark = h('div', { class: 'ed-drop', hidden: true });
    tlInner.append(ruler, lanesEl, headLine, dropMark);
    tlScroll.append(tlInner);
    const heads = h('div', { class: 'ed-tl-heads' });
    const tlBody = h('div', { class: 'ed-tl-body' }, heads, tlScroll);
    const zoomRange = h('input', { type: 'range', class: 'ed-zoom', min: Math.log(2), max: Math.log(600), step: 0.01, 'aria-label': T('Timeline zoom') });
    const snapBtn = btn('magnet', T('Snap to edges and the playhead'), () => { snapOn = !snapOn; snapBtn.classList.toggle('is-on', snapOn); snapBtn.setAttribute('aria-pressed', String(snapOn)); }, 'is-on');
    snapBtn.setAttribute('aria-pressed', 'true');
    const toolBtn = (name, label, hint, fn) => h('button', { type: 'button', class: 'ed-tool', title: hint, onclick: fn }, ico(name), h('span', {}, label));
    const pickBtn = toolBtn('select', T('Select'), T('Tap cuts to pick several (or Ctrl- and Shift-click them)'), () => { pickMode = !pickMode; drawPick(); });
    const mergeBtn = toolBtn('merge', T('Merge'), T('Merge the picked cuts into one block that moves as one (Ctrl+G)'), () => mergeSel());
    function drawPick() {
      pickBtn.classList.toggle('is-on', pickMode); pickBtn.setAttribute('aria-pressed', String(pickMode));
      lanesEl.classList.toggle('is-picking', pickMode);
      const n = pickedUnits().size, merged = n > 1 && picked().every((v) => v.group) && new Set(picked().map((v) => v.group)).size === 1;
      mergeBtn.hidden = n < 2 || merged;
      mergeBtn.querySelector('span:not(.ed-ico)').textContent = n > 1 ? T('Merge {0}', n) : T('Merge');
    }
    const toolbar = h('div', { class: 'ed-toolbar' },
      toolBtn('split', T('Split'), T('Split at the playhead (S)'), () => splitHere()),
      toolBtn('start', T('Start here'), T('Cut the part before the playhead ([)'), () => trimHere('start')),
      toolBtn('end', T('End here'), T('Cut the part after the playhead (])'), () => trimHere('end')),
      toolBtn('trash', T('Delete'), T('Delete the selected part (Del)'), () => deleteHere()),
      pickBtn, mergeBtn,
      h('span', { class: 'ed-top-gap' }),
      snapBtn,
      btn('zoomOut', T('Zoom out (−)'), () => zoomBy(1 / 1.4)), zoomRange, btn('zoomIn', T('Zoom in (+)'), () => zoomBy(1.4)),
      btn('fit', T('Fit the whole edit'), () => fitZoom()));
    const keysHint = h('p', { class: 'ed-keys muted' }, T('Space play · S split · Del delete · [ ] start or end here · R rotate · Ctrl/Shift-click pick several · Ctrl+G merge · ← → 1 s · , . one frame · N P game events · Ctrl+Z undo · + − zoom'));
    const tl = h('section', { class: 'ed-tl' }, toolbar, tlBody, keysHint);
    zoomRange.addEventListener('input', () => setZoom(Math.exp(Number(zoomRange.value))));

    const x2t = (clientX) => (clientX - tlInner.getBoundingClientRect().left) / pps;
    const contentEnd = () => Math.max(total(), ...P.lanes.flatMap((l) => l.items.map((it) => it.at + it.out - it.in)), 1);
    function setZoom(next, anchorX) {
      const old = pps;
      pps = clamp(next, 2, 600);
      zoomRange.value = String(Math.log(pps));
      const rect = tlScroll.getBoundingClientRect();
      const ax = anchorX ?? rect.left + Math.min(rect.width / 2, Math.max(0, playhead * old - tlScroll.scrollLeft));
      const tAt = (ax - rect.left + tlScroll.scrollLeft) / old;
      drawTimeline();
      tlScroll.scrollLeft = tAt * pps - (ax - rect.left);
    }
    const zoomBy = (f) => setZoom(pps * f);
    const fitZoom = () => setZoom((Math.max(200, tlScroll.clientWidth) - 30) / contentEnd(), tlScroll.getBoundingClientRect().left);
    tlScroll.addEventListener('wheel', (e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); setZoom(pps * Math.exp(-e.deltaY * 0.002), e.clientX); }, { passive: false });

    function drawRuler(width) {
      const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
      const step = steps.find((s) => s * pps >= 64) || 600;
      const minor = step / (step >= 1 && step % 5 === 0 ? 5 : 2);
      const ticks = [];
      for (let t = 0; t * pps <= width; t += minor) {
        const major = Math.abs(t / step - Math.round(t / step)) < 1e-6;
        ticks.push(h('i', { class: major ? 'is-major' : '', style: `left:${t * pps}px` }));
        if (major) ticks.push(h('b', { style: `left:${t * pps}px` }, step < 1 ? fmtT(t) : fmtLen(t)));
      }
      ruler.replaceChildren(...ticks);
    }
    function drawHead(follow = false) {
      headLine.style.transform = `translateX(${playhead * pps}px)`;
      drawClock();
      if (follow) {
        const x = playhead * pps;
        if (x > tlScroll.scrollLeft + tlScroll.clientWidth - 40 || x < tlScroll.scrollLeft) tlScroll.scrollLeft = Math.max(0, x - 80);
      }
    }
    function laneHead(label, iconName, vol, muted, onVol, onMute, extra) {
      const r = h('input', { type: 'range', min: 0, max: 2, step: 0.01, value: vol, 'aria-label': T('{0} volume', label), title: pct(vol) });
      let began = false;
      r.addEventListener('input', () => { if (!began) { remember(); began = true; } onVol(Number(r.value)); r.title = pct(Number(r.value)); });
      r.addEventListener('change', () => { began = false; scheduleSave(); drawTop(); });
      const m = h('button', { type: 'button', class: `ed-lane-mute${muted ? ' is-on' : ''}`, 'aria-pressed': String(muted), title: muted ? T('Turn {0} back on', label) : T('Mute {0}', label), onclick: () => act(() => { onMute(); }) }, ico(muted ? 'muted' : 'speaker'));
      return h('div', { class: 'ed-head' }, h('span', { class: 'ed-head-name' }, ico(iconName), h('span', {}, label)), h('span', { class: 'ed-head-row' }, m, r), extra);
    }
    function drawHeads() {
      heads.replaceChildren(h('div', { class: 'ed-head ed-head-ruler' }),
        laneHead(T('Clips'), 'film', P.clipVolume, P.clipMuted, (v) => { P.clipVolume = v; }, () => { P.clipMuted = !P.clipMuted; }),
        ...(anyCam() ? [h('div', { class: 'ed-head ed-head-cam' }, h('span', { class: 'ed-head-name' }, ico('camera'), h('span', {}, T('Camera'))),
          h('span', { class: 'ed-head-row' }, [['overlay', 'pip', T('Camera over the game')], ['stack', 'stack', T('Camera stacked above the game')]].map(([l, i, t]) =>
            h('button', { type: 'button', class: `ed-lane-mute ed-layout-btn${P.layout === l ? ' is-sel' : ''}`, title: t, 'aria-label': t, 'aria-pressed': String(P.layout === l),
              onclick: () => { if (P.layout !== l) act(() => { P.layout = l; rememberLayout(); }); } }, ico(i)))))] : []),
        ...P.lanes.map((lane) => laneHead(lane.name, 'music', lane.volume, lane.muted, (v) => { lane.volume = v; }, () => { lane.muted = !lane.muted; },
          h('button', { type: 'button', class: 'ed-lane-x', title: T('Remove this lane and its songs'), 'aria-label': T('Remove {0}', lane.name), onclick: () => act(() => { P.lanes.splice(P.lanes.indexOf(lane), 1); }) }, ico('x')))),
        h('div', { class: 'ed-head ed-head-add' }, h('button', { type: 'button', class: 'ed-add-lane', onclick: () => act(() => { P.lanes.push(newLane()); }) }, ico('plus'), T('Music lane'))));
    }
    const newLane = () => ({ uid: newId(), name: T('Music {0}', P.lanes.length + 1), volume: 1, muted: false, items: [] });

    function gapBlock(v, s) {
      const len = v.out - v.in, i = P.video.indexOf(v), [ga, gb] = groupRun(i);
      const b = h('div', { class: `ed-block ed-vblock is-gap${isSel(v.uid) ? ' is-sel' : ''}${gb > ga ? ` in-group${i === ga ? ' g-start' : ''}${i === gb ? ' g-end' : ''}` : ''}`, style: `left:${s * pps}px;width:${len * pps}px`, 'data-uid': v.uid },
        h('span', { class: 'ed-block-label' }, h('span', {}, T('Gap')), h('small', {}, fmtLen(len))),
        h('span', { class: 'ed-handle is-l', title: T('Drag to trim the start') }), h('span', { class: 'ed-handle is-r', title: T('Drag to trim the end') }));
      b.addEventListener('pointerdown', (e) => onVideoDown(e, v, b));
      return b;
    }
    function videoBlock(v, s) {
      if (v.gap) return gapBlock(v, s);
      const k = clipInfo(v.clip), len = v.out - v.in, width = len * pps;
      const i = P.video.indexOf(v), [ga, gb] = groupRun(i), grouped = gb > ga;
      const b = h('div', { class: `ed-block ed-vblock${isSel(v.uid) ? ' is-sel' : ''}${k?.missing ? ' is-missing' : ''}${grouped ? ` in-group${i === ga ? ' g-start' : ''}${i === gb ? ' g-end' : ''}` : ''}`, style: `left:${s * pps}px;width:${width}px`, 'data-uid': v.uid });
      const tiles = h('div', { class: 'ed-tiles' });
      const idx = strip(v.clip), ar = k?.width && k?.height ? k.width / k.height : 16 / 9;
      // a turned cut shows turned tiles: `pic` is the frame itself, `tw` the room it takes on the timeline
      const th = 46, side = sideways(v), pic = side ? { w: th, h: th / ar } : { w: Math.max(24, th * ar), h: th };
      const tw = side ? Math.max(24, pic.h) : pic.w, n = Math.min(400, Math.max(1, Math.ceil(width / tw)));
      for (let i = 0; i < n; i++) {
        const t = clamp(v.in + ((i * tw + tw / 2) / Math.max(1, width)) * len, v.in, v.out);
        const tile = h('i', { style: `left:${i * tw + (tw - pic.w) / 2}px;top:${(th - pic.h) / 2}px;width:${pic.w}px;height:${pic.h}px${v.rotate ? `;transform:rotate(${v.rotate}deg)` : ''}` });
        const per = idx ? idx.cols * idx.rows : 0;
        if (idx?.times?.length && idx.sheets) {
          let lo = 0, hi = idx.times.length - 1;
          while (lo < hi) { const m = (lo + hi) >> 1; if (idx.times[m] < t) lo = m + 1; else hi = m; }
          const j = lo > 0 && Math.abs(idx.times[lo - 1] - t) < Math.abs(idx.times[lo] - t) ? lo - 1 : lo;
          const sheet = Math.floor(j / per), cell = j % per;
          if (sheet < idx.sheets) {
            tile.style.backgroundImage = `url(/api/clips/${v.clip}/preview/${sheet}.jpg)`;
            tile.style.backgroundSize = `${idx.cols * pic.w}px ${idx.rows * pic.h}px`;
            tile.style.backgroundPosition = `${-(cell % idx.cols) * pic.w}px ${-Math.floor(cell / idx.cols) * pic.h}px`;
          }
        }
        if (!tile.style.backgroundImage) tile.style.backgroundImage = `url(/api/clips/${v.clip}/thumb.jpg)`;
        tiles.append(tile);
      }
      const wave = h('canvas', { class: 'ed-wave' });
      const tr = clipAudioTrack(k);
      const pk = tr && !v.silent && peaksFor(`c:${v.clip}:${tr.index}`, `/api/editor/clips/${v.clip}/peaks?track=${tr.index}`);
      if (pk) requestAnimationFrame(() => drawWave(wave, pk, v.in, v.out, width, 16));
      const marks = (k?.events || []).filter((e) => e.t >= v.in && e.t <= v.out).map((e) => h('i', { class: `ed-ev is-${e.type === 'kill' ? 'kill' : e.type === 'death' ? 'death' : 'other'}`, style: `left:${(e.t - v.in) * pps}px`, title: `${e.label} · ${fmtT(e.t)}` }));
      b.append(tiles, wave, ...marks,
        h('span', { class: 'ed-block-label' }, grouped && i === ga ? ico('link', 'ed-link') : null, v.cam && k?.cam ? ico('camera') : null, v.silent ? ico('muted') : null, h('span', {}, v.title || T('Clip')), h('small', {}, fmtLen(len))),
        h('span', { class: 'ed-handle is-l', title: T('Drag to trim the start') }), h('span', { class: 'ed-handle is-r', title: T('Drag to trim the end') }));
      b.addEventListener('pointerdown', (e) => onVideoDown(e, v, b));
      return b;
    }
    // the camera under its cut: tied to it, so it moves, trims and splits with it and stays in sync
    function camBlock(v, s) {
      const k = clipInfo(v.clip), len = v.out - v.in, width = len * pps;
      const b = h('div', { class: `ed-block ed-cblock${isSel(v.uid) ? ' is-sel' : ''}${v.cam ? '' : ' is-off'}`, style: `left:${s * pps}px;width:${width}px`, 'data-uid': v.uid });
      if (!k?.cam) { b.classList.add('is-none'); b.append(h('span', { class: 'ed-block-label' }, h('small', {}, T('No camera')))); return b; }
      const a = clamp(k.cam.offset, v.in, v.out), z = clamp(k.cam.offset + k.cam.duration, v.in, v.out);
      const toggle = h('button', { type: 'button', class: 'ed-cam-toggle', title: v.cam ? T('Hide the camera in this cut') : T('Show the camera in this cut'), 'aria-pressed': String(v.cam),
        onclick: (e) => { e.stopPropagation(); act(() => { v.cam = !v.cam; }); } }, ico(v.cam ? 'eye' : 'eyeOff'));
      toggle.addEventListener('pointerdown', (e) => e.stopPropagation());
      b.append(z - a > 0.05 ? h('i', { class: 'ed-cam-span', style: `left:${(a - v.in) * pps}px;width:${(z - a) * pps}px` }) : null,
        h('span', { class: 'ed-block-label' }, toggle, h('span', {}, v.cam ? T('Camera') : T('Camera hidden'))));
      b.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; selectVideo(v, e.ctrlKey || e.metaKey ? 'toggle' : e.shiftKey ? 'range' : 'one'); });
      return b;
    }
    const anyCam = () => P.video.some((v) => clipInfo(v.clip)?.cam);
    function musicBlock(it, lane) {
      const song = songs.get(it.audio), len = it.out - it.in, width = len * pps;
      const k = it.clip ? clipInfo(it.clip) : null, tr = clipAudioTrack(k);
      const known = it.clip ? !k?.missing : song, ready = it.clip ? Boolean(k && !k.missing) : song?.state === 'ready';
      const b = h('div', { class: `ed-block ed-mblock${it.clip ? ' is-clip' : ''}${sel?.uid === it.uid ? ' is-sel' : ''}${!known ? ' is-missing' : ready ? '' : ' is-loading'}`, style: `left:${it.at * pps}px;width:${width}px`, 'data-uid': it.uid });
      if (it.clip && ready) warmVoices(it);
      const wave = h('canvas', { class: 'ed-wave' });
      const pk = ready && (!it.clip ? peaksFor(`a:${it.audio}`, `/api/editor/audio/${it.audio}/peaks`)
        : tr && peaksFor(`c:${it.clip}:${tr.index}`, `/api/editor/clips/${it.clip}/peaks?track=${tr.index}`));
      if (pk) requestAnimationFrame(() => drawWave(wave, pk, it.in, it.out, width, 34));
      b.append(wave,
        it.fadeIn > 0 && h('i', { class: 'ed-fade is-in', style: `width:${Math.min(len, it.fadeIn) * pps}px` }),
        it.fadeOut > 0 && h('i', { class: 'ed-fade is-out', style: `width:${Math.min(len, it.fadeOut) * pps}px` }),
        h('span', { class: 'ed-block-label' }, it.clip ? ico('speaker') : null, h('span', {}, it.clip ? it.title || T('Clip') : song?.title || (song ? T('Song') : T('Song removed'))), song?.artist && h('small', {}, song.artist)),
        h('span', { class: 'ed-handle is-l', title: T('Drag to trim the start') }), h('span', { class: 'ed-handle is-r', title: T('Drag to trim the end') }));
      b.addEventListener('pointerdown', (e) => onMusicDown(e, it, lane, b));
      return b;
    }
    function drawTimeline() {
      const width = Math.max(tlScroll.clientWidth, (contentEnd() + 8) * pps);
      tlInner.style.width = `${width}px`;
      drawRuler(width);
      const st = starts();
      const lanes = [h('div', { class: 'ed-lane ed-lane-video' }, P.video.length ? P.video.map((v, i) => videoBlock(v, st[i])) : h('span', { class: 'ed-lane-hint' }, T('Clips you add go here, back to back.')))];
      if (anyCam()) lanes.push(h('div', { class: 'ed-lane ed-lane-cam' }, P.video.map((v, i) => camBlock(v, st[i]))));
      for (const lane of P.lanes) lanes.push(h('div', { class: `ed-lane ed-lane-music${lane.muted ? ' is-muted' : ''}`, 'data-lane': lane.uid }, lane.items.map((it) => musicBlock(it, lane))));
      lanes.push(h('div', { class: 'ed-lane ed-lane-add' }));
      lanesEl.replaceChildren(...lanes);
      drawHeads();
      drawHead();
    }
    const markSelected = () => {
      for (const b of lanesEl.querySelectorAll('.ed-block')) b.classList.toggle('is-sel', b.classList.contains('ed-vblock') || b.classList.contains('ed-cblock') ? isSel(b.dataset.uid) : b.dataset.uid === sel?.uid);
      lanesEl.classList.toggle('is-piece', many.size === 1);
    };
    function select(kind, uid) {
      if (sel?.uid === uid && many.size <= 1) return;
      sel = uid ? { kind, uid } : null;
      many = new Set(kind === 'video' && uid ? [uid] : []);
      markSelected(); drawInspector(); drawPick();
    }
    const unitUids = (i) => { const [a, b] = groupRun(i); return P.video.slice(a, b + 1).map((x) => x.uid); };
    // how: 'one' = this cut (its whole merged block) · 'toggle' = add or remove it · 'range' = everything from the last pick · 'piece' = just this cut inside a block
    function selectVideo(v, how = 'one') {
      const i = P.video.indexOf(v);
      if (i < 0) return;
      if (how === 'toggle') {
        const unit = unitUids(i);
        if (many.has(v.uid)) { for (const u of unit) many.delete(u); if (sel?.uid && !many.has(sel.uid)) sel = many.size ? { kind: 'video', uid: [...many].at(-1) } : null; }
        else { if (sel?.kind !== 'video') many.clear(); else if (sel && !many.size) many.add(sel.uid); for (const u of unit) many.add(u); sel = { kind: 'video', uid: v.uid }; }
      } else if (how === 'range' && sel?.kind === 'video' && P.video.some((x) => x.uid === sel.uid)) {
        const j = P.video.findIndex((x) => x.uid === sel.uid);
        const a = groupRun(Math.min(i, j))[0], b = groupRun(Math.max(i, j))[1];
        many = new Set(P.video.slice(a, b + 1).map((x) => x.uid));
      } else if (how === 'piece') { many = new Set([v.uid]); sel = { kind: 'video', uid: v.uid }; }
      else { many = new Set(unitUids(i)); sel = { kind: 'video', uid: v.uid }; }
      markSelected(); drawInspector(); drawPick();
    }
    const picked = () => P.video.filter((v) => many.has(v.uid));
    // everything picked, whole merged blocks included, in timeline order
    function pickedUnits() {
      const pick = new Set();
      P.video.forEach((v, i) => { if (many.has(v.uid)) for (const u of unitUids(i)) pick.add(u); });
      return pick;
    }
    function mergeSel() {
      let note = '';
      act(() => {
        const pick = pickedUnits();
        if (pick.size < 2) return T('Pick two or more cuts first: Ctrl- or Shift-click them, or tap Select.');
        const at = P.video.findIndex((v) => pick.has(v.uid));
        const unit = P.video.filter((v) => pick.has(v.uid)), rest = P.video.filter((v) => !pick.has(v.uid));
        const g = newId(), joined = [];
        for (const v of unit) {
          const prev = joined.at(-1);
          if (prev && seamless(prev, v)) { prev.out = v.out; continue; }
          joined.push({ ...v, group: g });
        }
        if (joined.length === 1) delete joined[0].group;
        const moved = unit.some((v, n) => P.video.indexOf(v) !== at + n);
        P.video.splice(0, P.video.length, ...rest.slice(0, at), ...joined, ...rest.slice(at));
        many = new Set(joined.map((v) => v.uid)); sel = { kind: 'video', uid: joined[0].uid };
        playhead = starts()[at];
        note = joined.length === 1 ? T('Joined back into one clip')
          : moved ? T('Merged {0} cuts into one block, moved up to where the first one was', joined.length) : T('Merged {0} cuts into one block', joined.length);
      });
      if (note) toast(note);
      drawPick();
    }
    function unmergeSel() {
      act(() => {
        let n = 0;
        for (const v of P.video) if (many.has(v.uid) && v.group) { delete v.group; n++; }
        if (!n) return T('Nothing merged in what’s picked.');
      });
    }
    function selectAllVideo() {
      if (!P.video.length) return;
      many = new Set(P.video.map((v) => v.uid));
      sel = { kind: 'video', uid: P.video[0].uid };
      markSelected(); drawInspector(); drawPick();
    }
    // scrub on the ruler or an empty bit of a lane
    function scrub(e) {
      if (e.button !== 0) return;
      e.preventDefault();
      if (e.currentTarget === lanesEl) select(null, null);
      const wasPlaying = playing;
      pause();
      const go = (ev) => seek(snapScrub(x2t(ev.clientX)));
      go(e);
      drag(e, { move: (dx, dy, ev) => go(ev), up: () => { if (wasPlaying) play(); } });
    }
    ruler.addEventListener('pointerdown', scrub);
    lanesEl.addEventListener('pointerdown', (e) => { if (!e.target.closest('.ed-block')) scrub(e); });
    // (scrub reads currentTarget: the lanes deselect, the ruler keeps the selection)
    // snapping: clip joins, song edges, the playhead, the start
    let snapPts = [];
    function snapPoints(skip) {
      const pts = [0, playhead, total(), ...starts()];
      for (const l of P.lanes) for (const it of l.items) if (it.uid !== skip) pts.push(it.at, it.at + it.out - it.in);
      snapPts = pts;
    }
    function snapT(t, on = snapOn) {
      if (!on) return t;
      const tol = 8 / pps;
      let best = t, bd = tol;
      for (const p of snapPts) { const d = Math.abs(p - t); if (d < bd) { bd = d; best = p; } }
      return best;
    }
    function snapScrub(t) {
      if (!snapOn) return t;
      snapPts = [0, total(), ...starts()];
      for (const l of P.lanes) for (const it of l.items) snapPts.push(it.at, it.at + it.out - it.in);
      return snapT(t);
    }
    function relayoutVideo() {
      const st = starts();
      P.video.forEach((v, i) => { for (const b of lanesEl.querySelectorAll(`.ed-vblock[data-uid="${v.uid}"], .ed-cblock[data-uid="${v.uid}"]`)) { b.style.left = `${st[i] * pps}px`; b.style.width = `${(v.out - v.in) * pps}px`; } });
      drawHead();
    }
    function onVideoDown(e, v, b) {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const edge = e.target.classList.contains('is-l') ? 'l' : e.target.classList.contains('is-r') ? 'r' : null;
      if (!edge && e.shiftKey) { selectVideo(v, 'range'); return; }
      if (!edge && (e.ctrlKey || e.metaKey || pickMode)) { selectVideo(v, 'toggle'); return; }
      if (!edge && e.detail >= 2 && v.group) { selectVideo(v, 'piece'); return; } // double-click: just this cut of a merged block
      const keep = !edge && many.size > 1 && many.has(v.uid); // drag the whole pick; a plain click narrows it on release
      if (edge) { if (!(many.size === 1 && many.has(v.uid))) selectVideo(v, 'piece'); } else if (!keep) selectVideo(v, 'one');
      const k = clipInfo(v.clip), dur = k?.duration || v.out;
      if (edge) {
        const in0 = v.in, out0 = v.out, s0 = starts()[P.video.indexOf(v)];
        let first = true;
        snapPoints(null);
        drag(e, {
          threshold: 1,
          move: (dx) => {
            if (first) { remember(); first = false; }
            const dt = dx / pps;
            if (edge === 'l') { v.in = clamp(in0 + dt, 0, v.out - MIN_LEN); peekFrame(v, v.in); }
            else {
              const endT = snapT(s0 + (out0 + dt - in0));
              v.out = clamp(in0 + (endT - s0), v.in + MIN_LEN, dur);
              peekFrame(v, Math.max(v.in, v.out - 1 / 60));
            }
            relayoutVideo();
          },
          up: (moved) => { if (moved) changed(); else showFrame(playhead); },
        });
        return;
      }
      const i0 = P.video.indexOf(v), st = starts();
      // what moves: this cut's merged block, or a picked run of cuts next to each other
      let [a, z] = groupRun(i0);
      if (keep) {
        const idx = P.video.map((x, i) => (many.has(x.uid) ? i : -1)).filter((i) => i >= 0);
        if (idx.at(-1) - idx[0] + 1 === idx.length) { a = Math.min(a, groupRun(idx[0])[0]); z = Math.max(z, groupRun(idx.at(-1))[1]); }
      }
      const unit = P.video.slice(a, z + 1);
      const els = unit.map((x) => lanesEl.querySelector(`.ed-vblock[data-uid="${x.uid}"]`)).filter(Boolean);
      // the rest, as whole blocks: a drop never lands inside merged cuts
      const rest = P.video.map((x, i) => ({ x, i })).filter(({ i }) => i < a || i > z);
      const runs = [];
      for (let r = 0; r < rest.length; r++) {
        const x = rest[r].x, last = runs.at(-1);
        if (last && x.group && rest[r - 1].x.group === x.group) { last.n++; last.end = st[rest[r].i] + x.out - x.in; } else runs.push({ from: r, n: 1, start: st[rest[r].i], end: st[rest[r].i] + x.out - x.in });
      }
      let target = a;
      drag(e, {
        threshold: 6,
        move: (dx, dy, ev) => {
          for (const el of els) { el.classList.add('is-dragging'); el.style.transform = `translateX(${dx}px)`; }
          const t = x2t(ev.clientX);
          const before = runs.filter((r) => (r.start + r.end) / 2 < t);
          target = before.reduce((n, r) => n + r.n, 0);
          const at = rest.slice(0, target).reduce((n, { x }) => n + x.out - x.in, 0);
          dropMark.hidden = false; dropMark.style.left = `${at * pps}px`;
        },
        up: (moved) => {
          dropMark.hidden = true;
          for (const el of els) { el.classList.remove('is-dragging'); el.style.transform = ''; }
          if (!moved) { if (keep) selectVideo(v, 'one'); return; }
          if (target !== a) act(() => {
            const r = rest.map(({ x }) => x);
            P.video.splice(0, P.video.length, ...r.slice(0, target), ...unit, ...r.slice(target));
            playhead = starts()[target];
          });
        },
      });
    }
    function onMusicDown(e, it, lane, b) {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      select('music', it.uid);
      const edge = e.target.classList.contains('is-l') ? 'l' : e.target.classList.contains('is-r') ? 'r' : null;
      const dur = (it.clip ? clipInfo(it.clip) : songs.get(it.audio))?.duration || it.out + 600;
      const at0 = it.at, in0 = it.in, out0 = it.out;
      let first = true, owner = lane;
      snapPoints(it.uid);
      drag(e, {
        threshold: edge ? 1 : 3,
        move: (dx, dy, ev) => {
          if (first) { remember(); first = false; }
          const dt = dx / pps;
          if (edge === 'l') {
            let at = snapT(at0 + dt);
            at = clamp(at, Math.max(0, at0 - in0), at0 + (out0 - in0) - MIN_LEN);
            it.in = in0 + (at - at0); it.at = at;
          } else if (edge === 'r') {
            const endT = snapT(at0 + (out0 + dt - in0));
            it.out = clamp(in0 + (endT - at0), it.in + MIN_LEN, dur);
          } else {
            let at = Math.max(0, at0 + dt);
            const len = it.out - it.in;
            const a = snapT(at);
            if (a !== at) at = a; else { const z = snapT(at + len); if (z !== at + len) at = z - len; }
            it.at = Math.max(0, at);
            const over = document.elementsFromPoint(ev.clientX, ev.clientY).find((el) => el.dataset?.lane);
            if (over && over.dataset.lane !== owner.uid) {
              const next = P.lanes.find((l) => l.uid === over.dataset.lane);
              if (next) { owner.items.splice(owner.items.indexOf(it), 1); next.items.push(it); owner = next; over.append(b); }
            }
          }
          b.style.left = `${it.at * pps}px`; b.style.width = `${(it.out - it.in) * pps}px`;
        },
        up: (moved) => { if (moved) changed(); },
      });
    }

    // ---- edits at the playhead ----
    function splitHere() {
      act(() => {
        const s = selected();
        if (s?.kind === 'music') {
          const it = s.item, local = playhead - it.at, len = it.out - it.in;
          if (local < MIN_LEN || len - local < MIN_LEN) return T('Move the playhead inside the song to split it.');
          s.lane.items.push({ ...copy(it), uid: newId(), at: playhead, in: it.in + local, fadeIn: 0 });
          it.out = it.in + local; it.fadeOut = 0;
          return;
        }
        const at = videoAt(playhead);
        if (!at) return T('Add a clip first.');
        const local = playhead - at.start;
        if (local < MIN_LEN || at.v.out - at.v.in - local < MIN_LEN) return T('Too close to a cut already');
        const b = { ...copy(at.v), uid: newId(), in: at.v.in + local };
        at.v.out = at.v.in + local;
        P.video.splice(at.i + 1, 0, b);
      });
    }
    // the picked cuts a quarter turn clockwise; nothing picked = the one under the playhead
    function rotateHere() {
      act(() => {
        const s = selected();
        if (s?.kind === 'music') return T('Pick a clip to rotate it.');
        const list = many.size > 1 ? picked() : [s?.item || videoAt(playhead)?.v].filter(Boolean);
        if (!list.length) return T('Add a clip first.');
        for (const v of list) turnCut(v);
      });
    }
    // ---- picture and sound apart ----
    // Lift a cut's sound onto a lane, right under it. The cut goes silent and the sound is an item like a song.
    // Returns why it couldn't, or nothing.
    function liftSound(v) {
      const k = clipInfo(v.clip);
      if (!k) return T('Still reading that clip. Try again in a moment.');
      if (k.missing) return T('This clip isn’t in Clips any more.');
      if (!k.tracks?.length) return T('This clip has no sound.');
      const at = starts()[P.video.indexOf(v)], end = at + v.out - v.in;
      const free = (l) => l.items.length && l.volume === 1 && l.muted === P.clipMuted && l.items.every((x) => x.clip && (x.at >= end - 0.001 || x.at + x.out - x.in <= at + 0.001));
      let lane = P.lanes.find(free);
      if (!lane) {
        if (P.lanes.length >= 12) return T('There are 12 lanes already. Remove one first.');
        lane = { ...newLane(), name: T('Clip sound'), muted: P.clipMuted };
        P.lanes.push(lane);
      }
      lane.items.push({ uid: newId(), clip: v.clip, title: v.title, at, in: v.in, out: v.out, volume: clamp(v.volume * P.clipVolume, 0, 2), tracks: copy(v.tracks || {}), fadeIn: 0, fadeOut: 0 });
      v.silent = true;
    }
    function separateHere() {
      let n = 0;
      act(() => {
        const s = selected();
        const list = (many.size > 1 ? picked() : [s?.kind === 'video' ? s.item : null].filter(Boolean)).filter((v) => !v.silent);
        let why = '';
        for (const v of list) { const no = liftSound(v); if (no) why ||= no; else n++; }
        return why || T('The sound is already separate.');
      });
      if (n) toast(n === 1 ? T('The sound has its own lane now') : T('{0} sounds have their own lane now', n));
    }
    // the separated sound still sitting exactly where this cut had it (null = moved, trimmed, or the picture is another clip)
    function liftedFrom(v) {
      const at = starts()[P.video.indexOf(v)], near = (a, b) => Math.abs(a - b) < 0.002;
      for (const lane of P.lanes) { const it = lane.items.find((x) => x.clip === v.clip && near(x.at, at) && near(x.in, v.in) && near(x.out, v.out)); if (it) return { lane, it }; }
      return null;
    }
    function soundBack(v) {
      act(() => {
        const l = liftedFrom(v);
        delete v.silent;
        if (!l) return;
        v.volume = P.clipVolume > 0 ? clamp(l.it.volume / P.clipVolume, 0, 2) : v.volume;
        v.tracks = copy(l.it.tracks || {});
        l.lane.items.splice(l.lane.items.indexOf(l.it), 1);
        if (!l.lane.items.length) P.lanes.splice(P.lanes.indexOf(l.lane), 1);
      });
    }
    // Replace video: the next clip picked in the panel takes this cut's place on screen
    function startSwap(v) { swapUid = v.uid; mediaTab = 'clips'; pause(); drawMedia(); drawInspector(); media.scrollIntoView?.({ block: 'nearest', behavior: scrollMode() }); }
    function stopSwap() { if (!swapUid) return; swapUid = null; drawMedia(); drawInspector(); }
    async function swapPicture(uid, c, from = 0) {
      let k;
      try { k = await clipInfoReady(c.id); } catch { k = null; }
      if (closed || swapUid !== uid) return;
      if (!k || k.missing || !(k.duration > MIN_LEN)) { toast(T('Couldn’t read that clip.')); return; }
      let done = false, short = false;
      act(() => {
        const i = P.video.findIndex((v) => v.uid === uid), v = P.video[i];
        if (!v) return;
        const old = clipInfo(v.clip), len = v.out - v.in;
        // its own sound stays: on a lane, unless there was none to keep
        if (!v.silent) { if (old && (old.missing || !old.tracks?.length)) v.silent = true; else { const no = liftSound(v); if (no) return no; } }
        short = len - k.duration > MIN_LEN;
        // too short: the old picture carries on after it, so nothing later on the timeline moves
        if (short) P.video.splice(i + 1, 0, { ...copy(v), uid: newId(), in: v.in + k.duration });
        const start = short ? 0 : clamp(from, 0, Math.max(0, k.duration - len));
        Object.assign(v, { clip: c.id, title: c.title, game: c.game, in: start, out: start + (short ? k.duration : len), tracks: {}, volume: 1, saturation: 1,
          framing: { mode: v.framing.mode, zoom: 1, x: 0.5, y: 0.5 } });
        delete v.rotate;
        if (v.gap) { delete v.gap; try { v.cam = localStorage.getItem('clip:cam:on') !== '0'; } catch { v.cam = true; } }
        sel = { kind: 'video', uid }; many = new Set([uid]);
        playhead = starts()[i];
        swapUid = null; done = true;
      });
      if (!done) return;
      drawMedia(); drawPick();
      toast(short ? T('That clip is shorter, so the old picture carries on after it. The sound is unchanged.') : T('Picture replaced. The sound is unchanged.'));
    }
    function trimHere(edge) {
      act(() => {
        const s = selected();
        if (s?.kind === 'music') {
          const it = s.item, local = playhead - it.at, len = it.out - it.in;
          if (local < MIN_LEN || len - local < MIN_LEN) return T('Move the playhead inside the song first.');
          if (edge === 'start') { it.in += local; it.at = playhead; } else it.out = it.in + local;
          return;
        }
        let at = videoAt(playhead);
        if (s?.kind === 'video') { const st = starts()[s.i]; if (playhead >= st && playhead <= st + s.item.out - s.item.in) at = { v: s.item, i: s.i, start: st }; }
        if (!at) return T('Add a clip first.');
        const local = playhead - at.start;
        if (local < MIN_LEN || at.v.out - at.v.in - local < MIN_LEN) return T('Move the playhead inside the clip first.');
        if (edge === 'start') { at.v.in += local; playhead = at.start; } else at.v.out = at.v.in + local;
      });
    }
    // Deleting a cut closes the hole, unless its separated sound is still playing there: then a black gap
    // keeps its place and nothing after it moves. Deleting a gap closes it.
    function removeCuts(gone) {
      const st = starts();
      const heard = (a, b) => P.lanes.some((l) => l.items.some((x) => x.clip && x.at < b - 0.01 && x.at + x.out - x.in > a + 0.01));
      let gaps = 0;
      const left = P.video.flatMap((v, i) => {
        if (!gone.has(v.uid)) return [v];
        const len = v.out - v.in;
        if (v.gap || !v.silent || !P.canGap || !heard(st[i], st[i] + len)) return [];
        gaps++;
        return [{ uid: newId(), gap: true, clip: '', title: '', game: '', in: 0, out: len, framing: { mode: 'fill', zoom: 1, x: 0.5, y: 0.5 }, volume: 1, tracks: {}, cam: false, saturation: 1, silent: true, ...(v.group && { group: v.group }) }];
      });
      P.video.splice(0, P.video.length, ...left);
      return gaps;
    }
    function deleteHere() {
      let gaps = 0;
      act(() => {
        const s = selected();
        if (s?.kind === 'music') s.lane.items.splice(s.lane.items.indexOf(s.item), 1);
        else if (many.size > 1) gaps = removeCuts(new Set(many));
        else if (s?.kind === 'video') gaps = removeCuts(new Set([s.item.uid]));
        else { const at = videoAt(playhead); if (!at) return; gaps = removeCuts(new Set([at.v.uid])); }
        sel = null; many = new Set();
      });
      if (gaps) toast(T('The sound plays on over black. Delete the gap to close it.'));
    }
    function jumpEvent(dir) {
      const st = starts(), list = [];
      P.video.forEach((v, i) => { for (const e of clipInfo(v.clip)?.events || []) if (e.t >= v.in && e.t <= v.out) list.push(st[i] + e.t - v.in); });
      list.sort((a, b) => a - b);
      const t = dir > 0 ? list.find((x) => x - EVENT_LEAD > playhead + 0.05) : list.findLast((x) => x - EVENT_LEAD < playhead - 0.3);
      if (t != null) seek(Math.max(0, t - EVENT_LEAD));
    }

    // ---- adding things ----
    async function addClip(c, from = 0) {
      if (swapUid) { await swapPicture(swapUid, c, from); return; }
      let k;
      try { k = await clipInfoReady(c.id); } catch { k = null; }
      if (!k || k.missing || !(k.duration > 0)) { toast(T('Couldn’t read that clip.')); return; }
      let camOn = true;
      try { camOn = localStorage.getItem('clip:cam:on') !== '0'; } catch { /* default */ }
      const v = { uid: newId(), clip: c.id, title: c.title, game: c.game, in: 0, out: k.duration, framing: { mode: 'fill', zoom: 1, x: 0.5, y: 0.5 }, volume: 1, tracks: {}, cam: camOn };
      act(() => {
        const s = selected();
        const at = s?.kind === 'video' ? s.i + 1 : P.video.length;
        P.video.splice(at, 0, v);
        // an uncropped camera takes the framing the clip's camera was recorded with
        if (k.cam?.crop && !['l', 't', 'r', 'b'].some((x) => P.cam.crop[x] > 0.0005)) { P.cam.crop = { ...k.cam.crop }; if (k.cam.shape) P.cam.shape = k.cam.shape; else delete P.cam.shape; }
        sel = { kind: 'video', uid: v.uid }; many = new Set([v.uid]);
        playhead = starts()[at];
      });
      if (P.video.length === 1) requestAnimationFrame(fitZoom);
      markPeekCard();
    }
    function addSong(song) {
      const vt = total();
      const at = playhead >= vt - 0.5 ? 0 : playhead;
      let out = song.duration || 30, fadeOut = 0;
      // past the end of the video it wouldn't be in the render anyway: end there, gently
      if (vt > 1 && at + out > vt) { out = Math.max(MIN_LEN * 5, vt - at); fadeOut = Math.min(1.5, out / 4); }
      const it = { uid: newId(), audio: song.id, at, in: 0, out, volume: 1, fadeIn: 0, fadeOut };
      act(() => {
        let lane = P.lanes.find((l) => l.items.every((x) => !x.clip && (x.at >= at + out || x.at + x.out - x.in <= at)));
        if (!lane) { lane = newLane(); P.lanes.push(lane); }
        lane.items.push(it);
        sel = { kind: 'music', uid: it.uid };
      });
    }
    // songs are audio files from this device; each lands at the playhead once it's up
    const songInput = h('input', { type: 'file', accept: 'audio/*,.mp3,.m4a,.aac,.wav,.flac,.ogg,.opus', multiple: true, hidden: true });
    let songsSending = 0;
    songInput.addEventListener('change', async () => {
      const files = [...songInput.files];
      songInput.value = '';
      for (const f of files) {
        if (f.size > 95 * 1024 * 1024) { toast(T('“{0}” is too big for a song (95 MB at most).', f.name)); continue; }
        songsSending++; musicRedraw();
        try {
          const s = await api(`/api/editor/audio?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f, headers: { 'content-type': 'application/octet-stream' } });
          songs.set(s.id, s);
          if (!closed) addSong(s);
        } catch (e) { toast(T('Couldn’t add {0}: {1}', f.name, e.message)); }
        songsSending--; musicRedraw();
      }
    });

    // ---- clip peek: watch a clip in the media panel before it goes on the timeline ----
    // One element for the editor's life, so redrawing the list never stops it mid-play.
    const peek = { cid: null, clip: null, loaded: '', touched: false }; // touched: last click was in the preview, so Space drives it
    const peekVid = h('video', { class: 'ed-peek-vid', playsinline: true, preload: 'metadata' });
    const peekPlay = h('button', { type: 'button', class: 'ed-play ed-peek-play', 'aria-label': T('Play preview'), onclick: () => peekToggle() });
    const peekFill = h('span', { class: 'ed-peek-fill' });
    const peekKnob = h('span', { class: 'ed-peek-knob' });
    const peekMarks = h('span', { class: 'ed-peek-marks' });
    const peekBar = h('div', { class: 'ed-peek-bar', role: 'slider', tabindex: '0', 'aria-label': T('Preview position'), 'aria-valuemin': '0' }, h('span', { class: 'ed-peek-track' }, peekFill, peekMarks), peekKnob);
    const peekTime = h('span', { class: 'ed-peek-time' }, '0:00.0');
    const peekNote = h('p', { class: 'ed-peek-note', hidden: true });
    const peekTitle = h('b', {});
    const peekSub = h('small', {});
    const peekAdd = h('button', { type: 'button', class: 'play-btn ed-peek-add', onclick: () => addPeek() });
    // while replacing, the picture starts where the preview stands
    const addPeek = () => { if (peek.clip) { peekStop(); addClip(peek.clip, peek.loaded ? peekVid.currentTime || 0 : 0); } };
    const peekEl = h('div', { class: 'ed-peek', hidden: true },
      h('div', { class: 'ed-peek-screen', onclick: () => peekToggle() }, peekVid, peekNote,
        h('button', { type: 'button', class: 'ed-peek-close', title: T('Close preview'), 'aria-label': T('Close preview'), onclick: (e) => { e.stopPropagation(); closePeek(); } }, ico('x'))),
      h('div', { class: 'ed-peek-ctl' }, peekPlay, peekBar, peekTime),
      h('div', { class: 'ed-peek-foot' }, h('span', { class: 'ed-peek-text' }, peekTitle, peekSub), peekAdd));
    const peekDur = () => (peekVid.duration > 0 && Number.isFinite(peekVid.duration) ? peekVid.duration : clipInfo(peek.cid)?.duration || 0);
    function drawPeekTime() {
      const d = peekDur(), t = peekVid.currentTime || 0, f = d ? Math.min(1, t / d) : 0;
      peekFill.style.width = `${f * 100}%`;
      peekKnob.style.left = `${f * 100}%`;
      peekTime.textContent = `${fmtT(t)} / ${fmtLen(d)}`;
      peekBar.setAttribute('aria-valuemax', String(Math.round(d)));
      peekBar.setAttribute('aria-valuenow', String(Math.round(t)));
      peekPlay.replaceChildren(icon(peekVid.paused ? 'play' : 'pause'));
      peekPlay.setAttribute('aria-label', peekVid.paused ? T('Play preview') : T('Pause preview'));
    }
    function drawPeekMarks() {
      const k = clipInfo(peek.cid), d = peekDur();
      peekMarks.replaceChildren(...(d ? (k?.events || []).filter((e) => e.t <= d).map((e) => h('i', { class: `ed-ev is-${e.type === 'kill' ? 'kill' : e.type === 'death' ? 'death' : 'other'}`, style: `left:${(e.t / d) * 100}%`, title: `${e.label} · ${fmtT(e.t)}` })) : []));
    }
    // Load the video once we know the browser can play what the server sends (HDR/HEVC phone videos get a copy first).
    function peekLoad() {
      if (!peek.cid) return;
      const k = clipInfo(peek.cid);
      const note = (text) => { peekNote.hidden = !text; peekNote.textContent = text || ''; };
      if (!k) { note(T('Loading…')); return; }
      if (k.missing) { note(T('Couldn’t read that clip.')); return; }
      if (k.proxy && !k.proxyReady && !k.proxyError) {
        note(k.proxyProgress ? T('Making a copy this browser can play… {0} %', Math.round(k.proxyProgress * 100)) : T('Making a copy this browser can play…'));
        return;
      }
      if (peek.loaded !== peek.cid) note('');
      drawPeekMarks(); drawPeekTime();
      if (peek.loaded === peek.cid) return;
      peek.loaded = peek.cid;
      peekVid.src = `/api/clips/${peek.cid}/video`;
    }
    function openPeek(c) {
      if (peek.cid === c.id) { peekToggle(); return; }
      peekVid.pause();
      peek.cid = c.id; peek.clip = c; peek.loaded = '';
      peekVid.removeAttribute('src'); try { peekVid.load(); } catch { /* fine */ }
      peekTitle.textContent = c.title;
      peekSub.textContent = c.game === 'Uploads' ? T('Uploads') : library?.games?.[c.game]?.name || c.game || '';
      peekMarks.replaceChildren();
      peekEl.hidden = false;
      drawPeekTime(); peekLoad(); markPeekCard();
      peekEl.scrollIntoView?.({ block: 'nearest', behavior: scrollMode() });
    }
    function closePeek() {
      peek.touched = false;
      peekVid.pause();
      peekVid.removeAttribute('src'); try { peekVid.load(); } catch { /* fine */ }
      peek.cid = null; peek.clip = null; peek.loaded = '';
      peekEl.hidden = true;
      markPeekCard();
    }
    function peekToggle() {
      if (!peek.cid || !peek.loaded) return;
      if (peekVid.paused) { pause(); if (peekVid.ended) peekVid.currentTime = 0; peekVid.play().catch(() => {}); } else peekVid.pause();
    }
    const peekStop = () => { if (!peekVid.paused) peekVid.pause(); };
    const markPeekCard = () => {
      const used = new Set(P.video.map((v) => v.clip));
      for (const b of media.querySelectorAll('.ed-clip')) { b.classList.toggle('is-peek', b.dataset.clip === peek.cid); b.classList.toggle('is-used', used.has(b.dataset.clip)); }
    };
    for (const ev of ['timeupdate', 'play', 'pause', 'loadedmetadata', 'durationchange', 'seeked', 'ended']) peekVid.addEventListener(ev, drawPeekTime);
    peekVid.addEventListener('loadedmetadata', drawPeekMarks);
    peekVid.addEventListener('error', () => { if (!peek.loaded || !peekVid.getAttribute('src')) return; peekNote.hidden = false; peekNote.textContent = T('This browser can’t play that clip.'); });
    // smooth position while playing (timeupdate only fires about 4 times a second)
    peekVid.addEventListener('play', () => { const step = () => { if (peekVid.paused || closed) return; drawPeekTime(); requestAnimationFrame(step); }; requestAnimationFrame(step); });
    peekBar.addEventListener('pointerdown', (e) => {
      const d = peekDur();
      if (!d || !peek.loaded) return;
      e.preventDefault();
      peekBar.setPointerCapture(e.pointerId);
      const wasPlaying = !peekVid.paused;
      peekVid.pause();
      const to = (ev) => { const r = peekBar.getBoundingClientRect(); peekVid.currentTime = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * d; drawPeekTime(); };
      to(e);
      const up = () => { peekBar.removeEventListener('pointermove', to); peekBar.removeEventListener('pointerup', up); peekBar.removeEventListener('pointercancel', up); if (wasPlaying) peekVid.play().catch(() => {}); };
      peekBar.addEventListener('pointermove', to);
      peekBar.addEventListener('pointerup', up);
      peekBar.addEventListener('pointercancel', up);
    });

    // ---- media panel: clips and songs ----
    const media = h('aside', { class: 'ed-media' });
    const musicRedraw = () => { if (mediaTab === 'music') drawMedia(); };
    open = { refresh: () => loadMedia() };
    async function loadMedia() {
      try {
        const [lib, au] = await Promise.all([api('/api/clips'), api('/api/editor/audio')]);
        library = lib;
        for (const s of au.audio) songs.set(s.id, s);
      } catch (e) { library = { error: e.message, clips: [] }; }
      drawMedia(); drawTimeline();
    }
    function drawMedia() {
      const tab = (key, label, name) => h('button', { type: 'button', role: 'tab', class: `ed-tab${mediaTab === key ? ' is-on' : ''}`, 'aria-selected': String(mediaTab === key), onclick: () => { mediaTab = key; drawMedia(); } }, ico(name), label);
      const tabs = h('div', { class: 'ed-tabs', role: 'tablist' }, tab('clips', T('Clips'), 'film'), tab('music', T('Music'), 'music'));
      let body;
      const swapping = swapUid && P.video.find((v) => v.uid === swapUid);
      peekAdd.replaceChildren(ico(swapping ? 'swap' : 'plus'), swapping ? T('Use from here') : T('Add to timeline'));
      const addLabel = (c) => (swapping ? T('Use “{0}” as the picture', c.title) : T('Add “{0}” to the timeline', c.title));
      if (mediaTab === 'clips') {
        const filter = h('input', { type: 'search', class: 'ed-filter', placeholder: T('Filter by game or name'), value: mediaQuery, 'aria-label': T('Filter clips') });
        const listEl = h('div', { class: 'ed-clip-list' });
        const used = new Set(P.video.map((v) => v.clip));
        const fill = () => {
          const q = mediaQuery.trim().toLowerCase();
          if (!library) { listEl.replaceChildren(h('p', { class: 'muted' }, T('Loading…'))); return; }
          if (library.error) { listEl.replaceChildren(h('p', { class: 'muted' }, library.error)); return; }
          const games = new Map();
          for (const c of [...library.clips].sort((a, b) => b.mtime - a.mtime)) {
            if (q && !`${c.title} ${c.game} ${library.games?.[c.game]?.name || ''}`.toLowerCase().includes(q)) continue;
            if (!games.has(c.game)) games.set(c.game, []);
            games.get(c.game).push(c);
          }
          // Uploads first: phone videos are what you'd add to a game montage last minute
          const order = [...games.keys()].sort((a, b) => (b === 'Uploads') - (a === 'Uploads'));
          listEl.replaceChildren(...(order.length ? order.map((g) => h('section', { class: 'ed-clip-group' },
            h('h4', {}, g === 'Uploads' ? T('Uploads') : library.games?.[g]?.name || g, h('span', {}, String(games.get(g).length))),
            h('ul', {}, games.get(g).map((c) => h('li', { class: 'ed-clip-item' },
              h('button', { type: 'button', class: `ed-clip${used.has(c.id) ? ' is-used' : ''}${peek.cid === c.id ? ' is-peek' : ''}`, 'data-clip': c.id, title: T('Preview “{0}”', c.title), onclick: () => openPeek(c) },
                h('img', { src: `/api/clips/${c.id}/thumb.jpg`, alt: '', loading: 'lazy' }),
                h('span', { class: 'ed-clip-name' }, c.title)),
              h('button', { type: 'button', class: 'ed-clip-add', title: addLabel(c), 'aria-label': addLabel(c), onclick: () => addClip(c) }, ico(swapping ? 'swap' : 'plus'))))))) : [h('p', { class: 'muted' }, q ? T('Nothing matches.') : T('No clips yet.'))]));
        };
        filter.addEventListener('input', () => { mediaQuery = filter.value; fill(); });
        fill();
        const swapNote = swapping && h('div', { class: 'ed-swap', role: 'status' },
          h('p', {}, h('b', {}, swapping.gap ? T('A clip for the gap') : T('New picture for “{0}”', swapping.title || T('Clip'))), h('small', {}, T('Pick a clip. To start partway in, open it, find the spot and press Use from here. The sound stays as it is.'))),
          h('button', { type: 'button', class: 'retry ed-small-btn', onclick: () => stopSwap() }, T('Cancel')));
        body = [swapNote, h('div', { class: 'ed-media-row' }, filter, h('button', { type: 'button', class: 'ed-btn', title: T('Upload videos from this device'), 'aria-label': T('Upload videos'), onclick: () => uploads.pick() }, ico('upload'))), uploads.tray, peekEl, listEl];
      } else {
        peekStop();
        const list = [...songs.values()].filter((s) => s.state === 'ready').sort((a, b) => b.at - a.at);
        const add = h('button', { type: 'button', class: 'play-btn ed-song-add', disabled: songsSending > 0, onclick: () => songInput.click() }, ico('upload'), songsSending ? T('Uploading…') : T('Upload songs'));
        body = [h('div', { class: 'ed-media-row' }, add), songInput, h('p', { class: 'ed-media-hint muted' }, T('MP3, M4A, WAV, FLAC or OGG from this device. A song lands at the playhead; drag its edges to cut it.')),
          h('ul', { class: 'ed-songs' }, list.length ? list.map((s) => h('li', { class: `ed-song is-${s.state}` },
            h('button', { type: 'button', class: 'ed-song-main', disabled: s.state !== 'ready', title: T('Add at the playhead'), onclick: () => addSong(s) },
              ico('music'), h('span', { class: 'ed-song-text' }, h('b', {}, s.title || T('Song')), h('small', {}, [s.artist, fmtLen(s.duration)].filter(Boolean).join(' · ')))),
            h('button', { type: 'button', class: 'ed-btn', title: T('Remove from your songs'), 'aria-label': T('Remove {0}', s.title || T('Song')), onclick: async () => {
              if (P.lanes.some((l) => l.items.some((it) => it.audio === s.id)) && !confirm(T('This song is on the timeline. Remove it anyway?'))) return;
              try { await api(`/api/editor/audio/${s.id}/delete`, jsonPost({})); songs.delete(s.id); drawMedia(); drawTimeline(); } catch (e) { toast(e.message); }
            } }, ico('x')))) : h('li', { class: 'muted ed-media-hint' }, T('No songs yet.')))];
      }
      media.replaceChildren(...[tabs, ...body].filter(Boolean));
    }

    // ---- inspector ----
    const insp = h('aside', { class: 'ed-insp' });
    function slider(label, value, { min = 0, max = 2, step = 0.01, fmt = pct, reset = 1, onInput, onDone }) {
      const out = h('output', {}, fmt(value));
      const r = h('input', { type: 'range', min, max, step, value, 'aria-label': label, 'data-reset': reset });
      let began = false;
      r.addEventListener('input', () => { if (!began) { remember(); began = true; } const v = Number(r.value); onInput(v); out.textContent = fmt(v); });
      r.addEventListener('change', () => { began = false; onDone?.(); scheduleSave(); drawTop(); });
      r.addEventListener('dblclick', () => { remember(); const d = Number(r.dataset.reset); r.value = String(d); onInput(d); out.textContent = fmt(d); onDone?.(); scheduleSave(); });
      return h('label', { class: 'ed-slider' }, h('span', { class: 'ed-slider-top' }, h('span', {}, label), out), r);
    }
    function seg(label, options, value, onPick, cls = '') {
      return h('div', { class: `ed-field ${cls}` }, h('span', { class: 'ed-field-label' }, label),
        h('div', { class: 'ed-seg', role: 'radiogroup', 'aria-label': label }, options.map(([v, text, extra]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === value), class: v === value ? 'is-on' : '',
          onclick: () => { if (v !== value) act(() => { onPick(v); }); } }, extra || null, text))));
    }
    // Camera layout: floating over the game, or stacked in its own band (phones: 9:16, camera on top)
    function layoutControls() {
      const st = P.stack;
      return [
        seg(T('Layout'), [['overlay', T('Over the game'), ico('pip')], ['stack', T('Stacked'), ico('stack')]], P.layout, (x) => { P.layout = x; rememberLayout(); }, 'ed-layouts'),
        P.layout === 'stack' && seg(T('Camera goes'), [['cam', T('On top')], ['game', T('Underneath')]], st.top, (x) => { st.top = x; rememberLayout(); }),
        P.layout === 'stack' && slider(T('Camera height'), st.split, { min: 0.2, max: 0.8, step: 0.01, fmt: pct, reset: STACK.split, onInput: (x) => { st.split = x; layoutPreview(); }, onDone: rememberLayout }),
        P.layout === 'stack' && slider(T('Camera zoom'), st.zoom, { min: 1, max: 4, step: 0.01, fmt: pct, reset: 1, onInput: (x) => { st.zoom = x; layoutCam(); }, onDone: rememberLayout }),
        P.layout === 'stack' && h('p', { class: 'muted ed-small' }, T('The camera gets its own band and the game fills the rest. Drag the camera to move it in its band, scroll on it to zoom, drag the line between them to change the split. Cuts with the camera hidden show the game on the whole picture.')),
      ].filter(Boolean);
    }
    const section = (title, ...kids) => h('section', { class: 'ed-sec' }, title && h('h3', {}, title), ...kids);
    const rotateBtn = (deg) => h('div', { class: 'ed-sec-tools' },
      h('button', { type: 'button', class: 'ed-tool', title: T('Turn the picture a quarter turn clockwise (R)'), onclick: () => rotateHere() }, ico('rotate'), h('span', {}, T('Rotate 90°'))),
      deg ? h('span', { class: 'muted ed-small' }, T('Turned {0}°', deg)) : null);
    const tools = () => h('div', { class: 'ed-sec-tools' },
      toolBtn('start', T('Start here'), T('Cut the part before the playhead ([)'), () => trimHere('start')),
      toolBtn('end', T('End here'), T('Cut the part after the playhead (])'), () => trimHere('end')),
      toolBtn('split', T('Split'), T('Split at the playhead (S)'), () => splitHere()),
      toolBtn('trash', T('Delete'), T('Delete (Del)'), () => deleteHere()));
    const renderBox = h('div', { class: 'ed-render-box' });
    function drawRenderBox() {
      const r = P.render;
      const out = [];
      if (r?.state === 'working' || r?.state === 'queued') {
        out.push(h('p', {}, r.state === 'queued' ? T('Waiting for another render to finish…') : T('Rendering… {0}', pct(r.progress || 0))),
          h('div', { class: 'ed-bar' }, h('i', { style: `width:${(r.progress || 0) * 100}%` })),
          h('button', { type: 'button', class: 'retry', onclick: async () => { try { await api(`/api/editor/projects/${P.id}/render/cancel`, jsonPost({})); } catch (e) { toast(e.message); } } }, T('Stop rendering')));
      } else if (r?.state === 'done') {
        out.push(h('p', {}, T('Saved “{0}” in Clips › Edits.', r.title)),
          h('div', { class: 'ed-sec-tools' },
            r.clip && h('a', { class: 'retry', href: `/api/clips/${r.clip}/download`, download: '' }, ico('download'), T('Download')),
            openClips && h('button', { type: 'button', class: 'retry', onclick: () => { closeTopOverlay(); setTimeout(() => openClips('Edits'), 50); } }, T('Open in Clips'))));
      } else if (r?.state === 'failed') out.push(h('p', { class: 'ed-error' }, T('The last render failed: {0}', r.error || '')));
      else if (r?.state === 'cancelled') out.push(h('p', { class: 'muted' }, T('The last render was stopped.')));
      const { w, h: hh } = outputSize(P.aspect, P.res);
      out.push(h('p', { class: 'muted ed-small' }, T('{0} × {1}, {2} fps, H.264 with AAC sound. Renders land in Clips › Edits, so you can share or download them there.', w, hh, P.fps)));
      renderBox.replaceChildren(...out);
    }
    function drawInspector() {
      const s = selected();
      const out = [];
      if (!s) {
        const shapeIcon = (a) => h('i', { class: 'ed-aspect', style: `aspect-ratio:${RATIO[a]}` });
        out.push(section(T('Edit'),
          seg(T('Shape'), Object.keys(RATIO).map((a) => [a, a, shapeIcon(a)]), P.aspect, (v) => { P.aspect = v; requestAnimationFrame(sizeStage); }, 'ed-shapes'),
          seg(T('Size'), RES.map(([v, l]) => [v, l]), P.res, (v) => { P.res = v; sizeStage(); }),
          seg(T('Frame rate'), [[24, '24'], [30, '30'], [60, '60']], P.fps, (v) => { P.fps = v; sizeStage(); }),
          seg(T('Quality'), [['best', T('Best')], ['high', T('High')], ['small', T('Smaller')]], P.quality, (v) => { P.quality = v; }),
          h('p', { class: 'muted ed-small' }, { best: T('Looks like the original clips. Big files.'), high: T('Hard to tell apart from Best, about half the size.'), small: T('For sending: a much smaller file, a little softer.') }[P.quality]),
          seg(T('Behind Fit clips'), [['blur', T('Blurred picture')], ['black', T('Black')]], P.bg, (v) => { P.bg = v; })),
        section(T('Colour'),
          slider(T('Saturation'), P.saturation ?? 1, { onInput: (x) => { P.saturation = x; layoutPreview(); } }),
          h('p', { class: 'muted ed-small' }, T('For every clip. 100% is as recorded; drag right for more colour. Each clip can add its own on top. Double-click to reset.'))),
        ...(anyCam() ? [section(T('Camera'), ...layoutControls())] : []),
        section(T('Render'), renderBox));
        drawRenderBox();
      } else if (s.kind === 'video' && many.size > 1) {
        const list = picked(), st = starts();
        const len = list.reduce((n, v) => n + v.out - v.in, 0);
        const groups = new Set(list.map((v) => v.group));
        const merged = groups.size === 1 && list[0].group && pickedUnits().size === list.length;
        const anyMerged = list.some((v) => v.group);
        const together = list.every((v, n) => n === 0 || P.video.indexOf(v) === P.video.indexOf(list[n - 1]) + 1);
        out.push(section(null,
          h('p', { class: 'ed-insp-title' }, merged ? T('Merged block · {0} cuts', list.length) : T('{0} cuts picked', list.length)),
          h('p', { class: 'muted ed-small' }, merged ? T('{0} long. Drag any part and the whole block moves. Double-click a cut to change just that one.', fmtLen(len))
            : together ? T('{0} long. Drag them together, or merge them so they stay together.', fmtLen(len))
              : T('{0} long. Merging gathers them where the first one is.', fmtLen(len))),
          h('div', { class: 'ed-multi-btns' },
            !merged && h('button', { type: 'button', class: 'play-btn ed-merge', onclick: () => mergeSel() }, ico('merge'), T('Merge into one block')),
            P.canSeparate && list.some((v) => !v.silent) && h('button', { type: 'button', class: 'retry ed-small-btn', onclick: () => separateHere() }, ico('separate'), T('Separate sound')),
            anyMerged && h('button', { type: 'button', class: 'retry ed-small-btn', onclick: () => unmergeSel() }, ico('unmerge'), merged ? T('Unmerge') : T('Unmerge the merged ones')),
            h('button', { type: 'button', class: 'retry ed-small-btn', onclick: () => deleteHere() }, ico('trash'), T('Delete these')))));
        out.push(section(T('Cuts'), h('ol', { class: 'ed-cut-list' }, list.map((v) => {
          const i = P.video.indexOf(v);
          return h('li', {}, h('button', { type: 'button', class: 'ed-cut', title: T('Change just this cut'), onclick: () => { selectVideo(v, 'piece'); seek(st[i] + 0.001); } },
            h('i', { class: 'ed-cut-thumb', style: v.gap ? '' : `background-image:url(/api/clips/${v.clip}/thumb.jpg)` }),
            h('span', { class: 'ed-cut-text' }, h('b', {}, v.gap ? T('Gap') : v.title || T('Clip')), h('small', {}, v.gap ? fmtLen(v.out - v.in) : T('{0}–{1} of the clip · {2}', fmtT(v.in), fmtT(v.out), fmtLen(v.out - v.in))))));
        }))));
        const first = list[0];
        out.push(section(T('All of these'),
          seg(T('Picture'), [['fill', T('Fill')], ['fit', T('Fit')]], list.every((v) => v.framing.mode === first.framing.mode) ? first.framing.mode : null, (m) => { for (const v of list) v.framing.mode = m; }),
          rotateBtn(),
          slider(T('Clip volume'), first.volume, { onInput: (x) => { for (const v of list) v.volume = x; } }),
          slider(T('Saturation'), first.saturation ?? 1, { onInput: (x) => { for (const v of list) v.saturation = x; layoutPreview(); } })));
      } else if (s.kind === 'video' && s.item.gap) {
        const v = s.item;
        out.push(section(null, h('p', { class: 'ed-insp-title' }, T('Gap')),
          v.group && h('button', { type: 'button', class: 'ed-in-block', onclick: () => selectVideo(v, 'one') }, ico('link'), T('Part of a merged block · pick the whole block')),
          h('p', { class: 'muted ed-small' }, T('{0} of black at {1} in the edit. Sound on the lanes plays on. Deleting the gap moves what comes after it up.', fmtT(v.out - v.in), fmtT(starts()[s.i]))),
          h('div', { class: 'ed-sec-tools' },
            h('button', { type: 'button', class: `ed-tool${swapUid === v.uid ? ' is-on' : ''}`, 'aria-pressed': String(swapUid === v.uid), title: T('Show a clip here instead of black'), onclick: () => (swapUid === v.uid ? stopSwap() : startSwap(v)) }, ico('film'), h('span', {}, T('Fill with a clip'))),
            toolBtn('trash', T('Close the gap'), T('Delete (Del)'), () => deleteHere()))));
      } else if (s.kind === 'video') {
        const v = s.item, k = clipInfo(v.clip);
        const st = starts()[s.i];
        out.push(section(null, h('p', { class: 'ed-insp-title' }, v.title || T('Clip')),
          v.group && h('button', { type: 'button', class: 'ed-in-block', onclick: () => selectVideo(v, 'one') }, ico('link'), T('Part of a merged block · pick the whole block')),
          h('p', { class: 'muted ed-small' }, k?.missing ? T('This clip isn’t in Clips any more.') : T('Uses {0}–{1} of {2} · at {3} in the edit', fmtT(v.in), fmtT(v.out), fmtT(k?.duration || v.out), fmtT(st))), tools(),
          P.canSeparate && h('div', { class: 'ed-sec-tools' },
            !v.silent && k?.tracks?.length > 0 && h('button', { type: 'button', class: 'ed-tool', title: T('Put this clip’s sound on its own lane'), onclick: () => separateHere() }, ico('separate'), h('span', {}, T('Separate sound'))),
            h('button', { type: 'button', class: `ed-tool${swapUid === v.uid ? ' is-on' : ''}`, 'aria-pressed': String(swapUid === v.uid), title: T('Show another clip here and keep the sound'), onclick: () => (swapUid === v.uid ? stopSwap() : startSwap(v)) }, ico('swap'), h('span', {}, T('Replace video'))))));
        // slide which part of the clip shows, without moving anything on the timeline
        const spare = (k?.duration || 0) - (v.out - v.in);
        if (v.silent && spare > MIN_LEN) out.push(section(T('Part shown'),
          slider(T('Starts at'), Math.min(v.in, spare), { min: 0, max: spare, step: 0.01, fmt: fmtT, reset: 0, onInput: (x) => { const len = v.out - v.in; v.in = x; v.out = x + len; peekFrame(v, x); }, onDone: () => { drawTimeline(); showFrame(playhead); } }),
          h('p', { class: 'muted ed-small' }, T('Slides the picture under the sound. The length stays the same.'))));
        const fr = v.framing;
        out.push(section(T('Framing'),
          seg(T('Picture'), [['fill', T('Fill')], ['fit', T('Fit')]], fr.mode, (m) => { fr.mode = m; }),
          rotateBtn(v.rotate),
          fr.mode === 'fill' && slider(T('Zoom'), fr.zoom, { min: 1, max: 6, step: 0.01, fmt: pct, onInput: (z) => { fr.zoom = z; layoutPreview(); } }),
          slider(T('Saturation'), v.saturation ?? 1, { onInput: (x) => { v.saturation = x; layoutPreview(); } }),
          fr.mode === 'fill' && h('div', { class: 'ed-sec-tools' }, h('p', { class: 'muted ed-small' }, T('Drag the picture to move it; scroll on it to zoom.')),
            h('button', { type: 'button', class: 'ed-tool', onclick: () => act(() => { fr.x = 0.5; fr.y = 0.5; fr.zoom = 1; }) }, ico('center'), h('span', {}, T('Reset')))),
          P.video.length > 1 && h('button', { type: 'button', class: 'retry ed-small-btn', onclick: () => act(() => { for (const x of P.video) x.framing = { ...fr }; }) }, T('Use this framing for every clip'))));
        const own = (k?.tracks || []).filter((t) => !t.mix);
        const trackSliders = own.length > 1 ? own.map((t) => slider(t.mic ? T('{0} (mic)', t.label) : t.label, v.tracks[t.index] ?? 1, { onInput: (x) => { v.tracks[t.index] = x; } })) : [];
        if (v.silent) out.push(section(T('Sound'),
          h('p', { class: 'muted ed-small' }, liftedFrom(v) ? T('The sound is on its own lane. Trimming or moving clips doesn’t move it.') : T('This clip’s own sound is off.')),
          k?.tracks?.length > 0 && h('button', { type: 'button', class: 'retry ed-small-btn', onclick: () => soundBack(v) }, ico('speaker'), liftedFrom(v) ? T('Put the sound back') : T('Turn on its own sound'))));
        else out.push(section(T('Sound'),
          slider(T('Clip volume'), v.volume, { onInput: (x) => { v.volume = x; } }),
          ...trackSliders,
          own.length > 1 && h('p', { class: 'muted ed-small' }, T('Each recorded track on its own. Double-click a slider to reset it.')),
          !k?.tracks?.length && k && h('p', { class: 'muted ed-small' }, T('This clip has no sound.'))));
        if (k?.cam) {
          const c = P.cam.crop;
          const cropSlider = (label, key) => slider(label, c[key], { min: 0, max: 0.45, step: 0.005, fmt: pct, reset: 0, onInput: (x) => { c[key] = x; delete P.cam.shape; layoutCam(); } });
          const crops = [cropSlider(T('Crop left'), 'l'), cropSlider(T('Crop right'), 'r'), cropSlider(T('Crop top'), 't'), cropSlider(T('Crop bottom'), 'b')];
          out.push(section(T('Camera'),
            seg(T('Camera in this clip'), [[true, T('Show')], [false, T('Hide')]], v.cam, (x) => { v.cam = x; try { localStorage.setItem('clip:cam:on', x ? '1' : '0'); } catch { /* private */ } }),
            ...(v.cam ? layoutControls() : []),
            v.cam && P.layout === 'overlay' && h('p', { class: 'muted ed-small' }, T('Drag the camera on the picture to move it, its corner to resize it. Place and crop are the same for every clip.')),
            ...(v.cam ? crops : [])));
        }
        const evs = (k?.events || []).filter((e) => e.t >= v.in && e.t <= v.out);
        if (evs.length) out.push(section(T('Game events'), h('div', { class: 'ed-events' }, evs.map((e) => h('button', { type: 'button', class: `ed-event-chip is-${e.type === 'kill' ? 'kill' : e.type === 'death' ? 'death' : 'other'}`, onclick: () => seek(Math.max(0, st + e.t - v.in - EVENT_LEAD)) }, `${e.label} · ${fmtT(e.t - v.in)}`)))));
      } else {
        const it = s.item, song = songs.get(it.audio), len = it.out - it.in, k = it.clip ? clipInfo(it.clip) : null;
        const own = (k?.tracks || []).filter((t) => !t.mix);
        out.push(section(null, h('p', { class: 'ed-insp-title' }, it.clip ? it.title || T('Clip') : song?.title || T('Song')),
          song?.artist && h('p', { class: 'muted' }, song.artist),
          h('p', { class: 'muted ed-small' }, k?.missing ? T('This clip isn’t in Clips any more.') : it.clip ? T('Sound from {0}–{1} of the clip · at {2} in the edit', fmtT(it.in), fmtT(it.out), fmtT(it.at)) : T('Plays {0}–{1} of the song · from {2} in the edit', fmtT(it.in), fmtT(it.out), fmtT(it.at))),
          tools()));
        out.push(section(T('Sound'),
          slider(it.clip ? T('Volume') : T('Song volume'), it.volume, { onInput: (x) => { it.volume = x; } }),
          ...(own.length > 1 ? own.map((t) => slider(t.mic ? T('{0} (mic)', t.label) : t.label, it.tracks[t.index] ?? 1, { onInput: (x) => { it.tracks[t.index] = x; } })) : []),
          slider(T('Fade in'), it.fadeIn, { min: 0, max: Math.min(10, len), step: 0.1, fmt: (x) => `${x.toFixed(1)} s`, reset: 0, onInput: (x) => { it.fadeIn = x; }, onDone: drawTimeline }),
          slider(T('Fade out'), it.fadeOut, { min: 0, max: Math.min(10, len), step: 0.1, fmt: (x) => `${x.toFixed(1)} s`, reset: 0, onInput: (x) => { it.fadeOut = x; }, onDone: drawTimeline }),
          h('p', { class: 'muted ed-small' }, T('{0} sets the volume of the whole lane.', s.lane.name))));
      }
      insp.replaceChildren(...out);
    }

    // ---- render ----
    // Render asks first: a settings window (shape, size, frame rate, quality, name), then Start render.
    let rdOpen = null; // the window while it's up
    const RATE_1080P60 = { best: 45, high: 22, small: 8 }; // rough Mbit/s for gameplay at 1080p60, for the size guess only
    function sizeGuess() {
      const o = outputSize(P.aspect, P.res);
      const mbit = RATE_1080P60[P.quality] * ((o.w * o.h) / (1920 * 1080)) ** 0.75 * (P.fps / 60) ** 0.6;
      const mb = (mbit * total()) / 8 + (320 / 8 / 1000) * total();
      return mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.max(1, Math.round(mb / 5) * 5)} MB`;
    }
    function renderClicked() {
      const r = P.render;
      if (r && (r.state === 'working' || r.state === 'queued')) { select(null, null); return; }
      if (!P.video.length) return;
      openRenderDialog();
    }
    function openRenderDialog() {
      if (rdOpen) return;
      pause(); peekStop();
      const card = h('div', { class: 'ed-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ed-rd-title' });
      const modal = h('div', { class: 'ed-modal', onpointerdown: (e) => { if (e.target === modal) closeTopOverlay(); } }, card);
      const shapeIcon = (a) => h('i', { class: 'ed-aspect', style: `aspect-ratio:${RATIO[a]}` });
      const pick = (fn) => (v) => { fn(v); queueMicrotask(draw); };
      const startBtn = h('button', { type: 'button', class: 'play-btn ed-rd-go', onclick: () => go() });
      async function go() {
        const v = nameIn?.value.trim();
        if (v && v !== P.name) { P.name = v; nameInput.value = v; }
        closeTopOverlay();
        await startRender();
      }
      let nameIn = null;
      function draw() {
        const o = outputSize(P.aspect, P.res), cpu = o.w > 4096 || o.h > 4096;
        const fits = P.video.some((v) => v.framing.mode === 'fit');
        const was = document.activeElement?.closest?.('.ed-seg') ? [...card.querySelectorAll('.ed-seg')].indexOf(document.activeElement.closest('.ed-seg')) : -1;
        nameIn = h('input', { class: 'ed-rd-name', value: P.name, maxlength: 100, spellcheck: 'false', 'aria-label': T('File name') });
        nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
        startBtn.replaceChildren(ico('render'), h('span', {}, T('Start render')));
        card.replaceChildren(
          h('header', { class: 'ed-rd-head' },
            h('h2', { id: 'ed-rd-title' }, T('Render settings')),
            h('button', { type: 'button', class: 'ed-btn', title: T('Cancel'), 'aria-label': T('Cancel'), onclick: () => closeTopOverlay() }, ico('x'))),
          h('div', { class: 'ed-rd-body' },
            h('label', { class: 'ed-field' }, h('span', { class: 'ed-field-label' }, T('File name')), nameIn),
            seg(T('Shape'), Object.keys(RATIO).map((a) => [a, a, shapeIcon(a)]), P.aspect, pick((v) => { P.aspect = v; requestAnimationFrame(sizeStage); }), 'ed-shapes'),
            seg(T('Size'), RES.map(([v, l]) => [v, l]), P.res, pick((v) => { P.res = v; sizeStage(); })),
            seg(T('Frame rate'), [[24, '24'], [30, '30'], [60, '60']], P.fps, pick((v) => { P.fps = v; sizeStage(); })),
            seg(T('Quality'), [['best', T('Best')], ['high', T('High')], ['small', T('Smaller')]], P.quality, pick((v) => { P.quality = v; })),
            h('p', { class: 'muted ed-small' }, { best: T('Looks like the original clips. Big files.'), high: T('Hard to tell apart from Best, about half the size.'), small: T('For sending: a much smaller file, a little softer.') }[P.quality]),
            fits && seg(T('Behind Fit clips'), [['blur', T('Blurred picture')], ['black', T('Black')]], P.bg, pick((v) => { P.bg = v; }))),
          h('div', { class: 'ed-rd-sum' },
            h('i', { class: 'ed-rd-shape', style: `aspect-ratio:${o.w}/${o.h}` }),
            h('span', { class: 'ed-rd-facts' },
              h('b', {}, `${o.w} × ${o.h} · ${P.fps} fps`),
              h('small', {}, T('{0} long · {1} clips · about {2}', fmtLen(total()), P.video.filter((v) => !v.gap).length, sizeGuess()))),
            cpu && h('p', { class: 'ed-rd-warn' }, T('Wider than 4096 pixels: this one renders on the processor, so it takes longer.'))),
          h('footer', { class: 'ed-rd-foot' },
            h('button', { type: 'button', class: 'retry', onclick: () => closeTopOverlay() }, T('Cancel')),
            startBtn));
        if (was >= 0) card.querySelectorAll('.ed-seg')[was]?.querySelector('.is-on')?.focus();
      }
      draw();
      rdOpen = { modal, draw };
      root.append(modal);
      requestAnimationFrame(() => startBtn.focus());
      pushOverlay(() => { modal.remove(); rdOpen = null; renderBtn.focus?.({ preventScroll: true }); });
    }
    async function startRender() {
      const r = P.render;
      if (r && (r.state === 'working' || r.state === 'queued')) { select(null, null); return; }
      if (!P.video.length) return;
      dirty = true; await save();
      try { P.render = await api(`/api/editor/projects/${P.id}/render`, jsonPost({})); } catch (e) { toast(e.message); return; }
      select(null, null); drawInspector(); drawTop();
      followRender();
    }
    let following = false;
    async function followRender() {
      if (following) return;
      following = true;
      while (!closed && P.render && (P.render.state === 'working' || P.render.state === 'queued')) {
        await sleep(1500);
        try {
          const r = (await api(`/api/editor/projects/${P.id}`)).render;
          const was = P.render?.state;
          P.render = r;
          if (r?.state === 'done' && was !== 'done') toast(T('Rendered: “{0}” is in Clips › Edits', r.title), 5000);
          if (r?.state === 'failed') toast(T('The render failed: {0}', r.error || ''), 6000);
        } catch { /* try again */ }
        drawTop(); if (!sel) drawRenderBox();
      }
      following = false;
    }

    // ---- keys ----
    const onKey = (e) => {
      if (closed || !root.isConnected) return;
      if (rdOpen) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeTopOverlay(); }
        return;
      }
      if (e.target.matches?.('input:not([type=range]), textarea, select, [contenteditable]')) return;
      const k = e.key;
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) restore(redo, undo); else restore(undo, redo); return; }
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'y') { e.preventDefault(); restore(redo, undo); return; }
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 's') { e.preventDefault(); save(); return; }
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'g') { e.preventDefault(); if (e.shiftKey) unmergeSel(); else mergeSel(); return; }
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'a') { e.preventDefault(); selectAllVideo(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (!peekEl.hidden && (peekEl.contains(e.target) || peek.touched || !peekVid.paused)) {
        const pk = { ' ': () => peekToggle(), k: () => peekToggle(), Escape: closePeek,
          ArrowLeft: () => { peekVid.currentTime = Math.max(0, peekVid.currentTime - (e.shiftKey ? 5 : 1)); },
          ArrowRight: () => { peekVid.currentTime = Math.min(peekDur(), peekVid.currentTime + (e.shiftKey ? 5 : 1)); },
          ',': () => { peekVid.pause(); peekVid.currentTime = Math.max(0, peekVid.currentTime - 1 / 60); },
          '.': () => { peekVid.pause(); peekVid.currentTime = Math.min(peekDur(), peekVid.currentTime + 1 / 60); },
          Enter: e.target === peekBar ? addPeek : null,
        }[k.length === 1 ? k.toLowerCase() : k];
        if (pk) { e.preventDefault(); e.stopPropagation(); pk(); return; }
      }
      if (k === 'Escape' && swapUid) { e.preventDefault(); e.stopImmediatePropagation(); stopSwap(); return; }
      if (k === 'Escape' && pickMode) { e.preventDefault(); e.stopImmediatePropagation(); pickMode = false; drawPick(); return; }
      if (k === 'Escape' && (sel || many.size)) { e.preventDefault(); e.stopImmediatePropagation(); select(null, null); return; }
      if (e.target.matches?.('input[type=range]') && k.startsWith('Arrow')) return;
      const fd = P.video[cur] && clipInfo(P.video[cur].clip)?.frame;
      const frame = fd > 0 && fd < 1 ? fd : 1 / P.fps;
      const step = (d) => { pause(); seek(playhead + d); };
      const run = {
        ' ': () => (playing ? pause() : play()), k: () => (playing ? pause() : play()),
        s: splitHere, Delete: deleteHere, Backspace: deleteHere, x: deleteHere,
        r: rotateHere, '[': () => trimHere('start'), ']': () => trimHere('end'),
        ArrowLeft: () => step(e.shiftKey ? -5 : -1), ArrowRight: () => step(e.shiftKey ? 5 : 1),
        ',': () => step(-frame), '.': () => step(frame), Home: () => seek(0), End: () => seek(total()),
        n: () => jumpEvent(1), p: () => jumpEvent(-1), '+': () => zoomBy(1.4), '=': () => zoomBy(1.4), '-': () => zoomBy(1 / 1.4),
      }[k.length === 1 ? k.toLowerCase() : k];
      if (!run) return;
      if (k === ' ' && e.target.matches?.('button')) e.target.blur();
      e.preventDefault(); e.stopPropagation();
      run();
    };
    document.addEventListener('keydown', onKey, true);

    // ---- assemble ----
    root.append(top, media, view, insp, tl);
    root.addEventListener('pointerdown', (e) => { peek.touched = peekEl.contains(e.target) || Boolean(e.target.closest?.('.ed-clip')); }, true);
    document.body.append(root);
    document.body.classList.add('ed-open');
    pushOverlay(() => {
      rdOpen?.modal.remove(); rdOpen = null;
      closed = true;
      open = null;
      pause();
      document.removeEventListener('keydown', onKey, true);
      for (const el of [...vids, camVideo, peekVid, ...trackEls.values(), ...songEls.values()]) { el.pause(); el.removeAttribute('src'); try { el.load(); } catch { /* gone */ } }
      ctx?.close().catch(() => {});
      root.remove();
      document.body.classList.remove('ed-open');
      if (dirty || saving) save().finally(load); else load();
      opener?.focus?.({ preventScroll: true });
    });
    drawPlay(); drawTop(); drawSave(); drawMedia(); drawInspector(); drawPick();
    requestAnimationFrame(() => { sizeStage(); drawTimeline(); fitZoom(); showFrame(0); });
    for (const v of P.video) clipInfo(v.clip);
    await loadMedia();
    for (const c of clipsToAdd) await addClip(c);
    if (P.render?.state === 'working' || P.render?.state === 'queued') followRender();
  }

  // an upload finished: the open editor lists it straight away
  const uploaded = () => { open?.refresh(); };
  return { load, render, open: openProject, newProject, uploaded };
}
