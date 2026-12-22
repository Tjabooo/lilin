// Pulse: the rules behind House → Pulse (playback health), with no database and no HTTP in them, so the server
// (pulse.js), the nightly janitor (janitor.js) and the tests all read the same ones.
//
// The web player sends one small record per sitting on one video (public/pulse-beacon.js): how long the first
// frame took, how often and how long it stalled, errors, what kind of file was sent and to what kind of device.
// From that a sitting is smooth, bumpy or rough:
//   smooth  started within 5 s and never stalled (the health score is the share of these)
//   rough   3 or more stalls, 20 s or more spent stalled, more than 30 s to start, or it ended on an error
//   bumpy   anything in between (a slow start, one or two short stalls, a dropped connection that came back)
// A video that is still downloading (Play now) has to get its first pieces from other people first, so its start
// is judged more kindly: smooth within a minute, rough after three.
import { osOf, browserOf } from './device.js';
import { cleanTrail } from './playback-trail.js';

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export const RULES = {
  smoothStartMs: 5 * SEC,
  roughStartMs: 30 * SEC,
  partialSmoothStartMs: MIN,
  partialRoughStartMs: 3 * MIN,
  roughStalls: 3,
  roughStallMs: 20 * SEC,
  leftEarlyMs: 8 * SEC, // closed sooner than this without a picture: they changed their mind, nothing went wrong
};
export const SOURCES = ['direct', 'copy', 'stream', 'partial', 'cast'];
export const DEVICES = ['iphone', 'ipad', 'android', 'computer', 'tv', 'other'];
// What a live stream can be (public/pulse-beacon.js STREAM_TYPES), and the file itself for a sitting that switched.
export const STREAM_TYPES = ['copy', 'hd', '1080', '720', '480', 'original'];
const KINDS = ['lib', 'dl', 'part'];

// ---------- what a beacon may say ----------
const whole = (v, max) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(max, Math.round(n)) : 0; };
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

// Keep only known relative timings and stream types. Never persist free-form
// client data, URLs or player error text alongside the metrics.
function startupOf(raw) {
  const data = raw.startup;
  if (!data || typeof data !== 'object') return null;
  if (raw.kind !== 'part') {
    if (!['stream', 'direct'].includes(raw.src) || !STREAM_TYPES.includes(data.stream)) return null;
    const stalls = {}; // per type: [count, ms], only sent when a sitting stalled on another type than it began on
    for (const type of STREAM_TYPES) {
      const [count, ms] = Array.isArray(data.stalls?.[type]) ? data.stalls[type] : [];
      if (whole(count, 500)) stalls[type] = [whole(count, 500), whole(ms, 6 * HOUR)];
    }
    return { stream: data.stream, ...(Object.keys(stalls).length && { stalls }) };
  }
  const times = {};
  for (const key of ['open', 'bytes', 'probe', 'lead', 'fragment']) {
    if (Number.isFinite(data[key]) && data[key] >= 0) times[key] = whole(data[key], 30 * MIN);
  }
  return Object.keys(times).length ? times : null;
}

// One record from the player, with everything outside what a record can honestly hold cut away. null: not a record.
// `at` is worked out from how long ago the player says the sitting began, so a phone with a wrong clock still lands
// at the right time.
export function cleanBeacon(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (typeof raw.sid !== 'string' || !/^[a-z0-9]{8,24}$/.test(raw.sid)) return null;
  if (!KINDS.includes(raw.kind)) return null;
  const id = typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,700}$/.test(raw.id) ? raw.id : null;
  const a = raw.about && typeof raw.about === 'object' ? raw.about : {};
  const number = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(9999, Math.round(Number(v)))));
  const about = { title: text(a.title, 200), season: number(a.season), episode: number(a.episode) };
  if (!id && !about.title) return null;
  const started = raw.start != null && Number.isFinite(Number(raw.start)) && Number(raw.start) >= 0;
  const stalls = started ? whole(raw.stalls, 500) : 0; // nothing can stall before it has played
  const stallMs = stalls ? whole(raw.stallMs, 6 * HOUR) : 0;
  const errors = whole(raw.errors, 50);
  const cast = raw.src === 'cast';
  return {
    sid: raw.sid,
    seq: whole(raw.seq, 100000),
    at: now - whole(raw.age, 2 * DAY),
    kind: raw.kind, id, about,
    key: typeof a.titleKey === 'string' && /^(movie|tv):\d{1,9}$/.test(a.titleKey) ? a.titleKey : null,
    source: cast ? 'cast' : raw.kind === 'part' ? 'partial' : raw.src === 'stream' ? 'stream' : 'direct',
    served: text(raw.served, 300).replace(/^.*[\\/]/, ''),
    height: whole(raw.h, 4320) || null,
    startup: startupOf(raw),
    startMs: started ? whole(raw.start, 30 * MIN) : null,
    waitedMs: started ? 0 : whole(raw.waited, 30 * MIN),
    stalls, stallMs,
    longestMs: Math.min(stallMs, whole(raw.longest, 6 * HOUR)),
    errors,
    code: [1, 2, 3, 4].includes(Number(raw.code)) ? Number(raw.code) : 0,
    fatal: raw.fatal === true,
    recovered: started ? whole(raw.recovered, 50) : 0,
    played: whole(raw.played, 2 * DAY / SEC),
    fit: raw.fit === true,
    mbps: Number.isFinite(Number(raw.mbps)) && Number(raw.mbps) > 0 ? Math.min(10000, Math.round(Number(raw.mbps) * 10) / 10) : null,
    room: raw.room === true,
    live: raw.live === true,
    touch: raw.touch === true,
    done: raw.done === true,
    trail: cleanTrail(raw.trail),
  };
}

const trailFrom = (text) => { try { return JSON.parse(text || '[]'); } catch { return []; } };
// A playback_health row (pulse.js) as the rules read it.
export const sessionFromRow = (r) => ({
  sid: r.sid, user: r.user, userId: r.user_id, at: r.started, updated: r.updated, title: r.title, key: r.title_key, device: r.device, browser: r.browser,
  away: Boolean(r.away), source: r.source, height: r.height, startMs: r.start_ms, waitedMs: r.waited_ms, stalls: r.stalls, stallMs: r.stall_ms,
  longestMs: r.longest_ms, errors: r.errors, code: r.code, fatal: Boolean(r.fatal), recovered: r.recovered, played: r.played, fit: Boolean(r.fit),
  mbps: r.mbps, room: Boolean(r.room), live: Boolean(r.live), done: Boolean(r.done),
  served: r.served || null, trail: trailFrom(r.trail),
});

// Coarse on purpose: enough to see "it's the iPads". A Mac with a touch screen is an iPad asking for desktop pages.
export function deviceClass(ua = '', touch = false) {
  const os = osOf(ua);
  if (os === 'iPhone') return 'iphone';
  if (os === 'iPad' || (os === 'Mac' && touch)) return 'ipad';
  if (os === 'Android') return 'android';
  if (os === 'Windows' || os === 'Mac' || os === 'Linux') return 'computer';
  return os ? 'tv' : 'other';
}
export const browserName = (ua = '') => browserOf(ua) || null;

// ---------- how a sitting went ----------
const startLimits = (s) => (s.source === 'partial'
  ? { smooth: RULES.partialSmoothStartMs, rough: RULES.partialRoughStartMs }
  : { smooth: RULES.smoothStartMs, rough: RULES.roughStartMs });

// What went wrong, worst first: [{ kind, rough, ... }]. [] = nothing (smooth). null = the sitting doesn't count
// (closed before anything could have started).
//   failed    ended on an error card (code: the browser's MediaError code, 0 when it wasn't the video itself)
//   never     no picture by the time they left (ms waited)
//   slow      the first frame took this long (ms)
//   stalls    n stalls, ms in total
//   dropped   n times the video broke off and came back by itself or on Try again (already counted in stalls)
export function problemsOf(s) {
  const limits = startLimits(s);
  const out = [];
  if (s.fatal) out.push({ kind: 'failed', rough: true, code: s.code || 0 });
  if (s.startMs == null) {
    if (s.fatal) return out;
    if (s.waitedMs < RULES.leftEarlyMs) return null;
    out.push({ kind: 'never', rough: s.waitedMs > limits.rough, ms: s.waitedMs });
    return out;
  }
  // In a Watch Together room the start waits for the room, not for the video.
  if (!s.room && s.startMs >= limits.smooth) out.push({ kind: 'slow', rough: s.startMs > limits.rough, ms: s.startMs });
  if (s.stalls > 0) out.push({ kind: 'stalls', rough: s.stalls >= RULES.roughStalls || s.stallMs >= RULES.roughStallMs, n: s.stalls, ms: s.stallMs });
  if (s.recovered > 0) out.push({ kind: 'dropped', rough: false, n: s.recovered });
  return out.sort((a, b) => Number(b.rough) - Number(a.rough));
}

export function healthOf(s) {
  const problems = problemsOf(s);
  if (!problems) return null;
  return problems.some((p) => p.rough) ? 'rough' : problems.length ? 'bumpy' : 'smooth';
}

// For "the 3 worst": an error beats never starting, which beats time lost to stalls and a slow start.
export function severity(s) {
  const limits = startLimits(s);
  if (s.fatal) return 3e7 + (s.stallMs || 0);
  if (s.startMs == null) return 2e7 + Math.min(s.waitedMs || 0, 9e6);
  return Math.min(1.9e7, (s.stallMs || 0) + (s.stalls || 0) * 5 * SEC + (s.room ? 0 : Math.max(0, s.startMs - limits.smooth)));
}

// ---------- plain words (English: the janitor's summary; the page says the same through T()) ----------
export function spanText(ms) {
  const s = Math.max(1, Math.round(ms / SEC));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 && m < 10 ? `${m} min ${s % 60} s` : `${m} min`;
}
const ERROR_WORDS = { 1: 'stopped loading', 2: 'lost the connection', 3: 'the video couldn’t be decoded', 4: 'this browser can’t play it' };
const SOURCE_WORDS = { direct: 'original file', copy: 'converted copy', stream: 'lighter stream', partial: 'partial stream while downloading', cast: 'cast to a TV' };
const DEVICE_WORDS = { iphone: 'iPhone', ipad: 'iPad', android: 'Android', computer: 'computer', tv: 'TV', other: 'other device' };
export const sourceWords = (source) => SOURCE_WORDS[source] || SOURCE_WORDS.direct;
export const deviceWords = (device) => DEVICE_WORDS[device] || DEVICE_WORDS.other;
function problemWords(p) {
  if (p.kind === 'failed') return `Stopped with an error${ERROR_WORDS[p.code] ? ` (${ERROR_WORDS[p.code]})` : ''}`;
  if (p.kind === 'never') return `Never started (gave up after ${spanText(p.ms)})`;
  if (p.kind === 'slow') return `Took ${spanText(p.ms)} to start`;
  if (p.kind === 'stalls') return `Stalled ${p.n}× (${spanText(p.ms)})`;
  return p.n === 1 ? 'Broke off once and came back' : `Broke off ${p.n}× and came back`;
}
// "Stalled 4× (38 s) · partial stream while downloading"
export function describe(s) {
  const problems = problemsOf(s) || [];
  return [...problems.map(problemWords), sourceWords(s.source)].join(' · ');
}

// ---------- the page's numbers ----------
function tally(list) {
  const n = { sessions: list.length, smooth: 0, bumpy: 0, rough: 0 };
  for (const s of list) n[s.health]++;
  return { ...n, score: n.sessions ? Math.round((100 * n.smooth) / n.sessions) : null };
}
// One row per value of `field` that occurs, in the fixed order of `order` (a colour or a row never moves with rank).
function breakdown(list, field, order) {
  const rows = new Map();
  for (const s of list) {
    const key = s[field];
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key).push(s);
  }
  return [...rows.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((key) => ({ key, ...tally(rows.get(key)) }));
}
// The device and kind of file that go wrong together most ("iPad + partial stream: 6 of 9 rough"): at least two
// rough sittings, and more of them rough than on the whole, or it isn't a pattern.
function worstMix(list) {
  const all = tally(list);
  if (all.rough < 2) return null;
  const mixes = new Map();
  for (const s of list) {
    const key = `${s.device}|${s.source}`;
    const m = mixes.get(key) || { device: s.device, source: s.source, sessions: 0, rough: 0 };
    m.sessions++;
    if (s.health === 'rough') m.rough++;
    mixes.set(key, m);
  }
  const share = (m) => m.rough / m.sessions;
  const picks = [...mixes.values()].filter((m) => m.rough >= 2 && m.sessions < all.sessions && share(m) > all.rough / all.sessions);
  picks.sort((a, b) => b.rough - a.rough || share(b) - share(a));
  return picks[0] || null;
}

// sessions: rows as pulse.js reads them. → what the page draws: the last 24 hours and the last 7 days side by side,
// and every counted sitting of the week (newest first) with its verdict.
export function summarise(sessions, now = Date.now()) {
  const judged = [];
  for (const s of sessions) {
    const problems = problemsOf(s);
    if (!problems) continue;
    judged.push({ ...s, problems, health: problems.some((p) => p.rough) ? 'rough' : problems.length ? 'bumpy' : 'smooth', severity: severity(s) });
  }
  judged.sort((a, b) => b.at - a.at);
  const range = (ms) => {
    const list = judged.filter((s) => s.at >= now - ms);
    return {
      ...tally(list),
      people: new Set(list.filter((s) => s.health === 'rough').map((s) => s.user)).size,
      devices: breakdown(list, 'device', DEVICES),
      sources: breakdown(list, 'source', SOURCES),
      places: breakdown(list.map((s) => ({ ...s, place: s.away ? 'away' : 'home' })), 'place', ['home', 'away']),
      worst: worstMix(list),
    };
  };
  return { now, day: range(DAY), week: range(7 * DAY), sessions: judged.filter((s) => s.at >= now - 7 * DAY) };
}

// ---------- the janitor's "Rough nights" ----------
// sessions since the last night's run → { line, alert }: the line always goes in the report; the alert (counts, who,
// and the three worst) only exists when someone had a rough sitting, and is what gets sent.
export function roughNights(sessions, { since, now = Date.now(), nameOf = (s) => s.name || String(s.user || '').split('@')[0] } = {}) {
  const from = since ?? now - DAY;
  // by when it was last heard from: a film that began before last night's run and went wrong after it still counts
  const { sessions: judged } = summarise(sessions.filter((s) => (s.updated ?? s.at) >= from && s.at <= now), now);
  const rough = judged.filter((s) => s.health === 'rough').sort((a, b) => b.severity - a.severity);
  const smooth = judged.filter((s) => s.health === 'smooth').length;
  const hours = Math.max(1, Math.round((now - from) / HOUR));
  const line = judged.length
    ? `Playback: ${judged.length} ${judged.length === 1 ? 'session' : 'sessions'} in the last ${hours} h, ${smooth} smooth (${Math.round((100 * smooth) / judged.length)} %), ${rough.length} rough`
    : `Playback: no sessions reported in the last ${hours} h`;
  if (!rough.length) return { line, alert: null, rough: 0, sessions: judged.length };
  // The summary is posted to a chat: a name or a Play now title is someone's own words, so no pings, links or code.
  const plain = (v) => String(v || '').replace(/https?:\/\//gi, '').replace(/[`\u0000-\u001f]/g, ' ').replace(/@/g, '@\u200b').replace(/\s+/g, ' ').trim().slice(0, 80) || '?';
  const perPerson = new Map();
  for (const s of rough) perPerson.set(plain(nameOf(s)), (perPerson.get(plain(nameOf(s))) || 0) + 1);
  const who = [...perPerson].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, n]) => `${name} ${n}`);
  const worst = rough.slice(0, 3).map((s) => `• ${plain(nameOf(s))} · ${deviceWords(s.device)} · ${plain(s.title)}: ${describe(s)}`);
  const alert = [`Rough nights: ${rough.length} rough ${rough.length === 1 ? 'session' : 'sessions'} of ${judged.length} (${who.slice(0, 6).join(', ')}${who.length > 6 ? `, …and ${who.length - 6} more` : ''})`,
    ...worst, ...(rough.length > 3 ? [`…and ${rough.length - 3} more in House → Pulse`] : [])].join('\n');
  return { line, alert, rough: rough.length, sessions: judged.length };
}
