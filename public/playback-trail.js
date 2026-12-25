// The trail of a sitting: what went wrong while a video played, moment by moment, so a complaint ("it stutters") can be
// looked into afterwards without asking anyone (pulse-beacon.js sends it along; src/playback-trail.js adds what the
// server was doing at each moment and works out the likely cause; tools/why-lag.mjs prints it).
//
// Only trouble and what surrounds it is written down, never the person's normal use of the player:
//   start   the first picture (and what the device is)      stall   the picture stopped to load
//   chop    the device dropped frames (choppy picture)      crawl   it played slower than it should, without stopping
//   resume  back from a pause of a minute or more           switch  another quality or a fresh connection, and why
//   net     the connection went away, came back or changed  hls     the live stream had trouble loading a piece
//   speed   the picture stood still as the speed changed (hold for 2×; iOS does this by itself, WebKit bug 163433)
//   error   the video element gave up                       reconnect  "Reconnecting…" came up
// No timer: the picture is looked at when the video reports its own time (timeupdate).
export const TRAIL_MAX = 40;
const KEEP_FIRST = 8;            // the start of a sitting stays, then the latest events
const WINDOW_MS = 5000;          // dropped frames and speed are judged over this long
const SETTLE_MS = 5000;          // right after a start, a jump or a freeze some dropped frames are normal
const CHOP_SHARE = 0.1;
const CHOP_FRAMES = 12;
const CRAWL_SHARE = 0.8;
const CHOP_SPLIT_MS = 60_000;    // choppy for minutes: an event a minute, so each one meets the server's own log
const LONG_PAUSE_MS = 60_000;
const RATE_WATCH_MS = 1200;      // after a change of speed the frames are watched this long
const RATE_GAP_MS = 100;         // no new frame for this long counts as standing still (24 fps: one every 42 ms)
const RATE_STEP = 0.25;          // a room's tiny corrections of the speed aren't changes anyone sees
const SAME_MS = 10_000;          // the same trouble again within this counts up instead of filling the list
const round = (v, by = 1) => Math.round(v * by) / by;

export function bufferAhead(video) {
  try {
    const b = video.buffered, t = video.currentTime;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.5 && b.end(i) >= t) return b.end(i) - t;
  } catch { /* no source */ }
  return 0;
}
function frames(video) {
  try {
    const q = video.getVideoPlaybackQuality?.();
    if (q) return { total: q.totalVideoFrames, dropped: q.droppedVideoFrames };
  } catch { /* not here */ }
  return null;
}

// now(): milliseconds on the wall clock (it keeps counting while a laptop sleeps). type(): what plays ("original", "1080"…).
export function createTrail({ video, now, opened = now(), type = () => 'original', nav = globalThis.navigator, hidden = () => document.hidden }) {
  let list = [], n = 0, version = 0;
  let stall = null, pausedAt = 0, resumedAt = 0, pauseMs = 0, seekAt = 0, win = null, run = null, quietUntil = 0, rateWas = video.playbackRate || 1, rateRun = 0;

  function around() {
    const at = now(), c = nav?.connection;
    const e = { pos: round(video.currentTime || 0, 10), buf: round(bufferAhead(video), 10), q: type() };
    if (video.playbackRate && video.playbackRate !== 1) e.rate = video.playbackRate;
    if (resumedAt && at - resumedAt < 30_000) { e.ap = round(pauseMs / 1000); e.since = round((at - resumedAt) / 1000, 10); }
    if (seekAt && at - seekAt < 30_000) e.sk = round((at - seekAt) / 1000, 10);
    if (hidden()) e.hid = 1;
    if (nav?.onLine === false) e.off = 1;
    if (c?.downlink > 0) e.dl = c.downlink;
    if (c?.rtt > 0) e.rtt = c.rtt;
    return e;
  }
  function add(k, data = {}, { at = now(), same = null } = {}) {
    const last = list[list.length - 1];
    if (same && last?.k === k && same.every((key) => last[key] === data[key]) && at - opened - last.t < SAME_MS) {
      last.x = (last.x || 1) + 1; version++;
      return last;
    }
    const e = { n: n++, k, t: Math.max(0, Math.round(at - opened)), ...data };
    list.push(e);
    if (list.length > TRAIL_MAX) list.splice(KEEP_FIRST, 1);
    version++;
    return e;
  }
  function endStall(by) {
    if (!stall) return;
    const { at, ...rest } = stall;
    stall = null;
    const ms = Math.round(now() - at);
    if (ms >= 250) add('stall', { ms, by, ...rest }, { at });
    settle();
  }
  const settle = () => { endRun(); win = null; quietUntil = now() + SETTLE_MS; };
  function endRun() {
    if (!run) return;
    const { k, at, until, ...rest } = run;
    run = null;
    add(k, { ms: Math.round(until - at), ...rest }, { at });
  }

  return {
    get version() { return version; },
    // The list as it stands; a freeze or choppy stretch still going on is in it, marked open.
    list() {
      const out = list.map((e) => ({ ...e }));
      if (stall && now() - stall.at >= 250) { const { at, ...rest } = stall; out.push({ n, k: 'stall', t: Math.round(at - opened), ms: Math.round(now() - at), open: 1, ...rest }); }
      return out.slice(-TRAIL_MAX);
    },
    started(ms) {
      const s = globalThis.screen;
      add('start', { ms: Math.round(ms), ...around(), ...(nav?.hardwareConcurrency && { cores: nav.hardwareConcurrency }), ...(nav?.deviceMemory && { mem: nav.deviceMemory }),
        ...(s?.width && { sw: Math.round(s.width * (globalThis.devicePixelRatio || 1)), sh: Math.round(s.height * (globalThis.devicePixelRatio || 1)) }) });
      settle();
    },
    waiting() { if (!stall) { endRun(); stall = { at: now(), ...around(), rs: video.readyState, ns: video.networkState }; } },
    endStall,
    paused() { endStall('pause'); settle(); pausedAt = now(); },
    played() {
      if (!pausedAt) return;
      pauseMs = now() - pausedAt; pausedAt = 0;
      if (pauseMs < LONG_PAUSE_MS) { pauseMs = 0; return; }
      resumedAt = now();
      add('resume', { ms: Math.round(pauseMs), ...around() });
    },
    seeked() { endStall('seek'); seekAt = now(); settle(); },
    settle,
    // The speed changed: the longest time without a new frame right after it. A window with two speeds in it says
    // nothing about slow playback (a hold for 2× read as "played at 50%"), so that one starts over.
    // what: how a hold for 2× treated the sound (player-qol.js try-out); then smooth changes are written down too.
    rated(what = null) {
      const rate = video.playbackRate, big = Math.abs(rate - rateWas) >= RATE_STEP;
      rateWas = rate; win = null;
      if (!big || !(rate > 0) || video.paused || !video.requestVideoFrameCallback) return;
      const mine = ++rateRun, from = now(), data = { ...around(), rate, ...(what && { what }) };
      let last = from, gap = 0;
      const frame = () => {
        if (mine !== rateRun || video.paused || video.seeking || hidden()) return;
        const at = now();
        gap = Math.max(gap, at - last); last = at;
        if (at - from < RATE_WATCH_MS) video.requestVideoFrameCallback(frame);
        else if (what || gap >= RATE_GAP_MS) add('speed', { ms: Math.round(gap), ...data }, { at: from });
      };
      video.requestVideoFrameCallback(frame);
    },
    note(k, data = {}, same = null) { return add(k, { ...data, ...around() }, { same }); },
    // The picture itself: frames dropped and seconds played against the clock, over windows of five seconds.
    look() {
      const at = now();
      if (video.paused || video.seeking || stall || hidden() || at < quietUntil) { if (!stall) endRun(); win = null; return; }
      const f = frames(video);
      if (!win) { win = { at, pos: video.currentTime, f }; return; }
      const wall = at - win.at;
      if (wall < WINDOW_MS) return;
      const from = win;
      win = { at, pos: video.currentTime, f };
      if (wall > WINDOW_MS * 3) { endRun(); return; } // the page slept: that says nothing about the picture
      const total = f && from.f ? f.total - from.f.total : 0, drop = f && from.f ? f.dropped - from.f.dropped : 0;
      const speed = ((video.currentTime - from.pos) * 1000) / (wall * (video.playbackRate || 1));
      const k = drop >= CHOP_FRAMES && total > 0 && drop / total >= CHOP_SHARE ? 'chop' : speed >= 0 && speed < CRAWL_SHARE ? 'crawl' : null;
      if (run && (run.k !== k || at - run.at > CHOP_SPLIT_MS)) endRun();
      if (!k) return;
      run ??= { k, at: from.at, until: at, ...around(), drop: 0, total: 0, ...(k === 'crawl' && { speed: 1 }) };
      run.until = at; run.drop += Math.max(0, drop); run.total += Math.max(0, total);
      if (k === 'crawl') run.speed = Math.min(run.speed, round(speed, 100));
    },
  };
}
