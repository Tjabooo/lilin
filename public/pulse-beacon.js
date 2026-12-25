// Pulse: how each sitting on a video went, told to the server so the owners see a bad night before anyone has to
// complain (House → Pulse; the server side is src/pulse.js, the verdicts src/pulse-rules.js).
//
// One small record per sitting on one film or episode: how long the first frame took, how often and how long it
// stalled, errors, what was sent (the file, a lighter stream, a video still downloading, a TV) and at what size.
// Everything is counted from the video element's own events: no timer runs while a video plays. A record is sent
// when something worth knowing changed and the video pauses, ends, the page is hidden or closed, and once more
// when the player closes (navigator.sendBeacon; fetch when the browser has none or refuses). Each record carries the
// sitting's trail (playback-trail.js): every freeze and choppy stretch with its time, buffer and what came of it.
import { knownMbps } from './connection.js';
import { createTrail } from './playback-trail.js';

const URL = '/api/pulse/beacon';
const TRACKED = ['lib', 'dl', 'part'];   // films and episodes; clips, notes and moments are not what Pulse is about
const MIN_STALL_MS = 250;                // shorter than this nobody sees
const MAX_GAP_MS = 2 * 60 * 1000;        // one interruption counts at most this long (someone walked off at the error)
const SEEK_GRACE_MS = 1000;              // buffering right after a jump is the jump, not a stall

// The live streams a sitting can be on: a file made playable for this browser (copy, hd) or a lighter picture
// (a slow line, a phone, the Quality menu). Anything else is the file itself.
export const STREAM_TYPES = ['copy', 'hd', '1080', '720', '480'];
const streamType = (quality) => (STREAM_TYPES.includes(quality) ? quality : 'original');

// What was sent: the server turns 'direct' into a converted copy when the file isn't the original.
export function sourceKind({ kind, quality, cast } = {}) {
  if (cast) return 'cast';
  if (kind === 'part') return 'partial';
  return quality && quality !== 'original' ? 'stream' : 'direct';
}

// ---- pure: what the video's events add up to (tests/pulse.test.mjs). Times are milliseconds on one clock. ----
// The start clock runs from the press on Play to the first frame, but not while the video is loaded and simply
// waits for a tap (autoplay refused): that wait is the person's, not the server's.
export function createTracker(opened) {
  const s = {
    clock: opened, startAcc: 0, startMs: null, metadata: false, resume: false,
    stalls: 0, stallMs: 0, longest: 0, waitingSince: null, seekAt: -Infinity,
    errors: 0, code: 0, card: false, brokeAt: null, recovered: 0, swapping: false,
    played: 0, playingSince: null, away: false,
    firstType: null, type: null, byType: {}, // what the picture came from, and the stalls each kind had: { hd: [count, ms] }
  };
  const countStall = (into, d) => { if (s.type) into[s.type] = [(into[s.type]?.[0] || 0) + 1, (into[s.type]?.[1] || 0) + d]; };
  const stopClock = (t) => { if (s.clock != null) { s.startAcc += Math.max(0, t - s.clock); s.clock = null; } };
  const addStall = (ms) => {
    if (ms < MIN_STALL_MS) return;
    const d = Math.min(ms, MAX_GAP_MS);
    s.stalls++; s.stallMs += d; s.longest = Math.max(s.longest, d);
    countStall(s.byType, d);
  };
  const endStall = (t) => { if (s.waitingSince != null) { addStall(t - s.waitingSince); s.waitingSince = null; } };
  const endRun = (t) => { if (s.playingSince != null) { s.played += Math.max(0, t - s.playingSince); s.playingSince = null; } };
  return {
    state: s,
    // a new source on the same video: after an error it's the same interruption; otherwise the person switched something
    loadstart() { if (s.startMs != null && s.brokeAt == null) s.swapping = true; },
    metadata(t, paused) { s.metadata = true; if (s.startMs == null && paused) stopClock(t); },
    play(t) { if (s.startMs == null && s.clock == null) { if (s.away) s.resume = true; else s.clock = t; } },
    pause(t) { if (s.startMs == null && s.metadata) stopClock(t); endStall(t); endRun(t); },
    playing(t) {
      if (s.startMs == null) { stopClock(t); s.startMs = Math.round(s.startAcc); }
      else if (s.brokeAt != null) { addStall(t - s.brokeAt); s.recovered++; } // it broke off and is back
      endStall(t);
      s.brokeAt = null; s.card = false; s.swapping = false; s.resume = false;
      s.playingSince ??= t;
    },
    // What plays from here on. Called after playing(), so a stall that a switch ended counts for what stalled.
    showing(type) { s.firstType ??= type; s.type = type; },
    waiting(t, { seeking = false, paused = false } = {}) {
      if (s.startMs == null || seeking || paused || s.swapping || s.brokeAt != null || s.waitingSince != null || t - s.seekAt < SEEK_GRACE_MS) return;
      s.waitingSince = t;
      endRun(t);
    },
    seek(t) { s.seekAt = t; endStall(t); },
    canplay(t, paused) { if (paused) endStall(t); },
    ended(t) { endStall(t); endRun(t); },
    // the video element gave up on its source (code: MediaError 1-4)
    error(t, code = 0) {
      s.errors++; s.code = code || s.code;
      endStall(t); endRun(t);
      if (s.startMs != null) s.brokeAt ??= t;
    },
    // the player put up a message: "Reconnecting…" (busy) or an error card the person has to answer
    failed(t, busy = false) {
      endStall(t); endRun(t);
      if (s.startMs != null) s.brokeAt ??= t;
      if (!busy) s.card = true;
    },
    // the same video loads again (Try again, a reconnect, another quality or sound track)
    carryOn(t) {
      endStall(t); endRun(t);
      if (s.brokeAt == null && !s.card) s.swapping = s.startMs != null;
      s.card = false;
      if (s.startMs == null) { if (s.away) s.resume = true; else s.clock ??= t; }
    },
    // Behind another tab nobody is waiting at the screen, and browsers hold a video back until the tab is looked at again
    // (2026-12-22: Deadpool 2 got ready behind a tab, seen 28 minutes later, and that counted as a 28-minute start).
    hidden(t) { s.away = true; endStall(t); if (s.startMs == null && s.clock != null) { stopClock(t); s.resume = true; } },
    shown(t) { s.away = false; if (s.resume && s.startMs == null) s.clock ??= t; s.resume = false; },
    left(t) { endStall(t); endRun(t); if (s.startMs == null) stopClock(t); },
    // the numbers as they stand at t (a stall or a broken connection still going on counts up to now)
    snapshot(t) {
      let { stalls, stallMs, longest } = s;
      const byType = { ...s.byType };
      const open = s.waitingSince != null ? t - s.waitingSince : s.brokeAt != null && !s.card ? t - s.brokeAt : 0;
      if (open >= MIN_STALL_MS) { const d = Math.min(open, MAX_GAP_MS); stalls++; stallMs += d; longest = Math.max(longest, d); countStall(byType, d); }
      return {
        start: s.startMs,
        waited: s.startMs == null ? Math.round(s.startAcc + (s.clock != null ? Math.max(0, t - s.clock) : 0)) : 0,
        stalls, stallMs: Math.round(stallMs), longest: Math.round(longest),
        errors: s.errors, code: s.code, fatal: s.card, recovered: s.recovered,
        played: Math.round((s.played + (s.playingSince != null ? Math.max(0, t - s.playingSince) : 0)) / 1000),
        byType,
      };
    },
  };
}

// What makes a record worth another beacon: a first frame, a stall, an error, a recovery. Not seconds ticking by.
export const signature = (snap) => `${snap.start == null ? 'x' : 's'}|${snap.stalls}|${snap.errors}|${snap.recovered}|${snap.fatal ? 1 : 0}`;
// Opened and closed again before anything could have gone wrong: not worth a request.
export const worthSending = (snap) => snap.start != null || snap.errors > 0 || snap.fatal || snap.waited >= 3000;

const randomId = () => {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => (b % 36).toString(36)).join('');
};

function send(body) {
  const text = JSON.stringify(body);
  try { if (navigator.sendBeacon?.(URL, text)) return; } catch { /* refused: fetch below */ }
  try { fetch(URL, { method: 'POST', body: text, keepalive: true, credentials: 'same-origin' }).catch(() => {}); } catch { /* nothing to be done */ }
}

// ---- the recorder on the player's video element ----
// facts(session) → { kind, id, about, quality, served, fit, live, room, cast, pressedAt } (app.js knows these;
// pressedAt: when Play was pressed, when that was earlier than this load, i.e. after the Getting it ready screen).
// app.js calls opening() when Play is pressed, begin(session, opts) when a video is loaded into the player,
// leave(session) when it is taken out, and failed(busy) when the player shows an error card.
export function createPlaybackPulse({ video, facts, post = send, clock = () => performance.now(), wall = () => Date.now() }) {
  let rec = null;       // the sitting in the player
  let pressed = null;   // when Play was last pressed
  const outbox = [];    // closed sittings waiting to go out

  const read = (session) => { try { return facts(session) || {}; } catch { return {}; } };
  function capture(r) {
    const f = read(r.session);
    if (f.kind) r.facts = f;
    if (f.cast) r.cast = true;
    if (video.videoHeight > r.height) r.height = video.videoHeight;
  }
  function payload(r, done) {
    const { byType, ...snap } = r.snap || r.t.snapshot(clock());
    const f = r.facts;
    const src = sourceKind({ kind: f.kind, quality: f.quality, cast: r.cast });
    return {
      sid: r.sid, seq: ++r.seq, age: Math.max(0, Math.round(wall() - r.openedWall)),
      kind: f.kind, id: f.id, about: f.about, src, served: f.served || undefined,
      startup: f.kind === 'part' ? r.startup : streamsOf(r.t.state.firstType, byType, src),
      h: r.height || undefined, ...snap, fit: Boolean(f.fit) || undefined, mbps: knownMbps() ?? undefined,
      room: Boolean(f.room) || undefined, live: Boolean(f.live) || undefined,
      touch: navigator.maxTouchPoints > 1 || undefined, done: done || undefined,
      trail: r.lastTrail || r.trail.list(),
    };
  }
  // Which stream the first frame came from ("original": the sitting began on the file and moved to a stream), and the
  // stalls per type once any happened on another one. undefined for a sitting on the file all along.
  function streamsOf(first, byType, src) {
    const stalled = Object.keys(byType);
    if (!first || (first === 'original' && src !== 'stream' && stalled.every((type) => type === 'original'))) return undefined;
    return { stream: first, ...(stalled.some((type) => type !== first) && { stalls: byType }) };
  }
  // Everything waiting, plus the open sitting when something worth knowing changed since it last went out.
  function flush(force = false) {
    const list = outbox.splice(0);
    if (rec && !rec.left) {
      const snap = rec.t.snapshot(clock());
      const sig = signature(snap);
      if (worthSending(snap) && (sig !== rec.sent || rec.trail.version !== rec.sentTrail || (force && snap.played - rec.sentPlayed >= 60))) {
        capture(rec);
        rec.sent = sig; rec.sentPlayed = snap.played; rec.sentTrail = rec.trail.version;
        list.push(payload(rec, false));
      }
    }
    if (list.length) post({ sessions: list.slice(-8) });
  }
  function finish() {
    if (!rec) return;
    const r = rec;
    rec = null;
    clearTimeout(r.timer);
    r.snap = r.snap || r.t.snapshot(clock());
    if (worthSending(r.snap)) outbox.push(payload(r, true));
    flush();
  }

  function opening() { pressed = clock(); }
  function begin(session, opts = {}) {
    const f = read(session);
    const t = clock();
    if (!TRACKED.includes(f.kind) || !f.id) { finish(); pressed = null; return; }
    const key = `${f.kind}:${f.id}`;
    const s = rec?.t.state;
    // The same video again (Try again, a reconnect, another quality or sound track): the sitting carries on.
    if (rec && rec.key === key && (opts.startAt > 0 || opts.prepared || s.brokeAt != null || s.card || (s.errors > 0 && s.startMs == null))) {
      clearTimeout(rec.timer);
      rec.session = session; rec.left = false; rec.snap = null;
      rec.trail.endStall('switch'); rec.trail.settle();
      rec.lastTrail = null;
      rec.t.carryOn(t);
      pressed = null;
      return;
    }
    finish();
    let opened = pressed != null && t - pressed < 15000 ? pressed : t; // the press, when this load came from one
    const waited = f.pressedAt > 0 ? wall() - f.pressedAt : 0;          // Getting it ready: the press was a while ago
    if (waited > 0 && waited < 30 * 60 * 1000) opened = Math.min(opened, t - waited);
    pressed = null;
    rec = { sid: randomId(), seq: 0, key, session, facts: f, t: createTracker(opened), openedWall: wall() - (t - opened),
      height: 0, cast: Boolean(f.cast), left: false, snap: null, sent: null, sentPlayed: 0, timer: null, lastTrail: null, sentTrail: 0 };
    const mine = rec;
    rec.trail = createTrail({ video, now: wall, opened: rec.openedWall, type: () => streamType(mine.facts.quality) });
  }
  // Elapsed foreground time at each first observation. These are milestones, not
  // additive durations. Probing and downloading overlap and can start before Play.
  function milestone(session, key) {
    if (!rec || rec.left || rec.session !== session || rec.facts.kind !== 'part' || rec.t.state.startMs != null) return;
    rec.startup ??= {};
    rec.startup[key] ??= rec.t.snapshot(clock()).waited;
  }
  function leave(session) {
    if (!rec || rec.session !== session || rec.left) return;
    const t = clock();
    capture(rec); // while the video is still in the player
    rec.trail.endStall('left'); rec.trail.settle();
    rec.lastTrail = rec.trail.list();
    rec.t.left(t);
    rec.left = true;
    rec.snap = rec.t.snapshot(t);
    // A moment's grace: a reload of the same video (begin) picks the sitting up again instead of closing it.
    rec.timer = setTimeout(finish, 1200);
  }
  function failed(busy = false) {
    if (!rec || rec.left) return;
    rec.trail.endStall(busy ? 'reconnect' : 'error');
    if (busy) rec.trail.note('reconnect', {}, []);
    rec.t.failed(clock(), busy);
  }
  // What the player did about it, for the trail: 'switch' ({ why: slow|pause|fast|picked, to }) or 'hls' ({ what, code }).
  // Before the switch itself, so the freeze that led to it is written down first.
  function note(k, data = {}) {
    if (!rec || rec.left) return;
    if (k === 'switch') rec.trail.endStall('switch');
    rec.trail.note(k, data, k === 'hls' ? ['what', 'code'] : null);
  }
  // exitwhy: the open sitting's numbers as they stand (Something off?'s quiet diagnostics), before leave(); else null
  function peek(session) {
    if (!rec || rec.session !== session) return null;
    capture(rec);
    return { ...rec.t.snapshot(clock()), src: sourceKind({ kind: rec.facts.kind, quality: rec.facts.quality, cast: rec.cast }),
      served: rec.facts.served || '', h: rec.height || 0 };
  }

  // Events only count while a sitting is in the player (not between a video being taken out and the next one).
  const live = () => (rec && !rec.left ? rec.t : null);
  const on = (name, fn) => video.addEventListener(name, () => { const t = live(); if (t) fn(t, clock()); });
  on('loadstart', (t) => t.loadstart());
  on('loadedmetadata', (t, at) => t.metadata(at, video.paused));
  on('play', (t, at) => { rec.trail.played(); t.play(at); });
  // A stall just ended: tell the server now (not at the next pause), so background work makes room for this video.
  const sentStalls = () => Number(String(rec?.sent || '').split('|')[1]) || 0;
  on('playing', (t, at) => {
    const first = t.state.startMs == null;
    rec.trail.endStall('playing');
    t.playing(at);
    capture(rec);
    if (first) rec.trail.started(t.state.startMs);
    t.showing(streamType(rec.facts.quality));
    if (t.snapshot(at).stalls > sentStalls()) flush();
  });
  on('waiting', (t, at) => {
    t.waiting(at, { seeking: video.seeking, paused: video.paused });
    if (t.state.waitingSince != null) rec.trail.waiting();
  });
  // Choppy for a while: tell the server when the stretch is over, while it still remembers what it was doing.
  let lookedAt = 0;
  on('timeupdate', (t, at) => {
    if (t.state.startMs == null) return;
    rec.trail.look();
    if (rec.trail.version !== rec.sentTrail && at - lookedAt > 30_000) { lookedAt = at; flush(); }
  });
  on('ratechange', () => rec.trail.rated(video.dataset?.hold));
  on('seeking', (t, at) => { rec.trail.seeked(); t.seek(at); });
  on('seeked', (t, at) => t.seek(at));
  on('canplay', (t, at) => { if (video.paused) rec.trail.endStall('pause'); t.canplay(at, video.paused); });
  on('resize', () => capture(rec));
  on('error', (t, at) => { rec.trail.endStall('error'); rec.trail.note('error', { code: video.error?.code || 0 }, ['code']); t.error(at, video.error?.code || 0); });
  on('pause', (t, at) => { rec.trail.paused(); t.pause(at); if (!video.ended) flush(); });
  on('ended', (t, at) => { t.ended(at); flush(true); });
  // The page is hidden or going: whatever is known now goes out (an open sitting stays open: the page may come back).
  const goingAway = () => { if (rec?.left) finish(); else flush(true); };
  document.addEventListener('visibilitychange', () => {
    const t = live();
    if (t) { if (document.hidden) rec.trail.endStall('hidden'); rec.trail.settle(); }
    if (document.hidden) { t?.hidden(clock()); goingAway(); } else t?.shown(clock());
  });
  window.addEventListener('pagehide', goingAway);
  // The connection itself: gone, back, or another kind (Wi-Fi to mobile data).
  const wire = (what) => { if (live() && rec.t.state.startMs != null) rec.trail.note('net', { what, ...(navigator.connection?.type && { type: navigator.connection.type }) }, ['what', 'type']); };
  window.addEventListener('offline', () => wire('offline'));
  window.addEventListener('online', () => wire('online'));
  let netType = navigator.connection?.type;
  navigator.connection?.addEventListener?.('change', () => { if (navigator.connection.type !== netType) { netType = navigator.connection.type; wire('changed'); } });

  return { opening, begin, leave, failed, milestone, peek, note };
}
