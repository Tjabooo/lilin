// The screen of View as TV (tv-view.html): starts the TV app (public/tv-rs/host.js) the way a TV's shell does (tv/webos/shell.js),
// with three differences:
//   * it's signed in as this browser is (the app itself knows only a TV's session, and leaves the cookie out),
//   * what it remembers lives in this page only, so the website's own storage is never touched,
//   * it can look but not change anything (tv-view-guard.js).
import { T, lang } from './i18n.js';
import { guard } from './tv-view-guard.js';

// ---------- what the app remembers ----------
// "home" is the TV app's word for "no session of its own": the server goes by the cookie then.
const kept = new Map([['lilin:tv-session', 'home']]);
const memory = { getItem: (k) => kept.get(String(k)) ?? null, setItem: (k, v) => { kept.set(String(k), String(v)); }, removeItem: (k) => { kept.delete(String(k)); },
  clear: () => kept.clear(), key: (n) => [...kept.keys()][n] ?? null, get length() { return kept.size; } };
Object.defineProperty(window, 'localStorage', { value: memory, configurable: true });

// ---------- the server ----------
const ask = window.fetch.bind(window);
window.fetch = (what, opts = {}) => {
  const url = new URL(typeof what === 'string' ? what : what.url, location.href);
  if (url.origin !== location.origin) return ask(what, opts);
  const said = guard(opts.method, url.pathname, T('This is only a look at the TV app, so nothing is changed.'));
  if (said) return Promise.resolve(new Response(JSON.stringify(said.body), { status: said.status, headers: { 'Content-Type': 'application/json' } }));
  return ask(what, { ...opts, credentials: 'same-origin' });
};

// ---------- the remote ----------
window.tizen = {
  application: { getCurrentApplication: () => ({ exit: () => parent.tvViewClose?.() }) },
  tvinputdevice: { registerKey() {}, unregisterKey() {} },
};
let video = null;
// A click on the screen counts as a press too (host.js passes it on).
addEventListener('mousedown', () => { if (video?.muted) video.muted = false; });
// From tv-view.js: a key as the TV sends it. True when the app took it.
window.tvKey = (type, code, key = '', repeat = false) => {
  if (video?.muted && type === 'keydown') video.muted = false; // it had to start silent (below)
  const e = new Event(type, { bubbles: true, cancelable: true });
  for (const [k, v] of Object.entries({ keyCode: code, which: code, key, repeat, ctrlKey: false, altKey: false, metaKey: false })) Object.defineProperty(e, k, { value: v });
  return !document.dispatchEvent(e);
};

// ---------- the TV's player (Samsung's AVPlay) on a <video> ----------
let url = '', listener = {}, state = 'NONE', buffering = false, tick = 0, box = [0, 0, 1920, 1080];
const call = (name, arg) => listener[name]?.(arg);
const place = () => { if (video) video.style.cssText = `position:absolute;left:${box[0]}px;top:${box[1]}px;width:${box[2]}px;height:${box[3]}px;z-index:0;background:#000;object-fit:contain`; };
const setBuffering = (on) => { if (on !== buffering) { buffering = on; call(on ? 'onbufferingstart' : 'onbufferingcomplete'); } };
const errText = (el) => (el?.error ? `PLAYER_ERROR_${el.error.code || 0} ${el.error.message || ''}` : 'PLAYER_ERROR');
const ms = () => (video ? Math.round((video.currentTime || 0) * 1000) : 0);
function drop() {
  clearInterval(tick);
  tick = 0;
  if (!video) return;
  const old = video;
  video = null;
  old.pause();
  old.removeAttribute('src');
  old.load();
  old.remove();
}
function once(el, event, ok, bad) {
  const done = (f, arg) => { el.removeEventListener(event, yes); el.removeEventListener('error', no); if (el === video) f?.(arg); };
  const yes = () => done(ok), no = () => done(bad, errText(el));
  el.addEventListener(event, yes);
  el.addEventListener('error', no);
}
window.webapis = { avplay: {
  open(u) {
    drop();
    url = String(u); listener = {}; state = 'IDLE'; buffering = false; box = [0, 0, 1920, 1080];
    const el = video = document.createElement('video');
    el.preload = 'auto';
    el.playsInline = true;
    place();
    document.body.prepend(el);
    const on = (event, f) => el.addEventListener(event, () => { if (el === video) f(); });
    on('waiting', () => setBuffering(true));
    on('playing', () => setBuffering(false));
    on('canplay', () => setBuffering(false));
    on('ended', () => { state = 'IDLE'; call('onstreamcompleted'); });
    on('error', () => { if (state !== 'IDLE') call('onerror', errText(el)); }); // before that, prepareAsync reports it
  },
  close() { drop(); state = 'NONE'; },
  stop() { video?.pause(); state = 'IDLE'; },
  setListener(l) { listener = l || {}; },
  setDisplayRect(x, y, w, h) { box = [+x || 0, +y || 0, +w || 1920, +h || 1080]; place(); },
  setDisplayMethod() {},
  prepareAsync(ok, bad) {
    if (!video) { bad?.('PLAYER_ERROR_INVALID_STATE'); return; }
    once(video, 'loadedmetadata', () => { state = 'READY'; ok?.(); }, bad);
    video.src = url;
    video.load();
  },
  play() {
    const el = video;
    if (!el) return;
    state = 'PLAYING';
    el.play().catch((err) => {
      if (el !== video || err.name === 'AbortError') return;
      if (err.name !== 'NotAllowedError' || el.muted) { call('onerror', String(err.message || err)); return; }
      el.muted = true; // a browser may want a press right before sound: silent until the next one
      el.play().catch((e) => { if (el === video) call('onerror', String(e.message || e)); });
    });
    tick ||= setInterval(() => { if (video && !video.paused) call('oncurrentplaytime', ms()); }, 500);
  },
  pause() { video?.pause(); state = 'PAUSED'; },
  seekTo(to, ok, bad) {
    if (!video) { bad?.('PLAYER_ERROR_INVALID_STATE'); return; }
    once(video, 'seeked', ok, bad);
    video.currentTime = Math.max(0, to) / 1000;
  },
  getCurrentTime: ms,
  getDuration: () => (video && Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0),
  getState: () => state,
  getTotalTrackInfo: () => [],
  getCurrentStreamInfo: () => [],
  setSelectTrack() {},
  setSilentSubtitle() {},
} };

// ---------- the TV app ----------
const probe = document.createElement('video');
const hevc = ['hvc1.2.4.L153.B0', 'hev1.2.4.L153.B0'].some((c) => probe.canPlayType(`video/mp4; codecs="${c}"`));
const script = document.createElement('script');
script.src = `/tv-rs/host.js?v=${Date.now()}`;
script.onload = () => window.LilinTvHost.start({ server: location.origin, lang, play: hevc ? 'browser-hevc' : 'browser&quality=auto', onFail: () => location.reload() });
script.onerror = () => setTimeout(() => location.reload(), 5000);
document.head.append(script);
