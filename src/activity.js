// Activity log: who did what, and who's been around lately.
// People are identified by the email Cloudflare Access adds to each request
// (Cf-Access-Authenticated-User-Email). Requests that skip Cloudflare, like opening the server's
// local address at home, show up as "Home network".
import fs from 'node:fs';
import path from 'node:path';
import { osOf, deviceName } from './device.js';
import { videoKey } from './activity-sittings.js';

let ADMINS = (process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
// Everything from the last year stays readable: the page used to get only the newest 300 entries (two busy days),
// so what quieter people did a few days ago looked like it had vanished.
const KEEP_MS = 365 * 24 * 3600 * 1000;
const KEEP_MAX = 200000;             // hard cap on entries kept in memory and in the file
const MAX_FILE = 64 * 1024 * 1024;   // the file is rewritten with only the kept entries past this size
const PAGE = 300;                    // entries per page of the feed
const PAGE_MAX = 5000;               // the most one request may ask for
const kept = (list) => { const cut = Date.now() - KEEP_MS; let i = 0; while (i < list.length && list[i].at < cut) i++; return list.slice(Math.max(i, list.length - KEEP_MAX)); };

let file = null;
let nowFile = null;                  // nowPlaying survives restarts here, so a video left open over one still gets its end line
let readFile = null;                 // nowReading, the same way: a book left open over a reload still gets its "stopped reading"
let events = [];
const lastSeen = new Map();          // user -> { at, device }
const recentKeys = new Map();        // dedup key -> time
const nowPlaying = new Map();        // user -> what they're watching right now (see playing())
const nowReading = new Map();        // user -> the book or comic open in front of them (see reading())
let resolveName = null;
let resolveAvatar = null;
let resolveId = null;
let resolveStory = null;             // download-story.js view: what became of a Download (meta.job on its line)
let resolveWatches = null;           // pulse.watchesFor: how the watch each line belongs to went (see report)
const leftPlaying = new Map();       // `user\nref` -> a video someone moved on from without its player saying it closed
const EXIT_TWIN_MS = 15000;          // a second exit for the same video this soon is the same leaving (player sent two)

export function initActivity({ dataDir, nameForUser = null, avatarForUser = null, idForUser = null, watchesFor = null, storyFor = null }) {
  resolveName = nameForUser;
  resolveAvatar = avatarForUser;
  resolveId = idForUser;
  resolveWatches = watchesFor;
  resolveStory = storyFor;
  file = path.join(dataDir, '.lilin-activity.jsonl');
  try {
    events = kept(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter((e) => e && Number.isFinite(e.at)));
  } catch { events = []; }
  events.sort((a, b) => a.at - b.at); // ends logged late (lostPlayers) are stamped with the last save, a little in the past
  nowFile = path.join(dataDir, '.lilin-now-playing.json');
  nowPlaying.clear(); leftPlaying.clear();
  try {
    for (const [user, n] of Object.entries(JSON.parse(fs.readFileSync(nowFile, 'utf8')))) if (n && Number.isFinite(n.at)) (user.includes('\n') ? leftPlaying : nowPlaying).set(user, n);
  } catch { /* none saved */ }
  readFile = path.join(dataDir, '.lilin-now-reading.json');
  nowReading.clear();
  try {
    for (const [user, n] of Object.entries(JSON.parse(fs.readFileSync(readFile, 'utf8')))) if (n && Number.isFinite(n.at)) nowReading.set(user, n);
  } catch { /* none saved */ }
  clearInterval(sweeper);
  sweeper = setInterval(() => { lostPlayers(); putDownReaders(); saveNow(); }, 30000);
  sweeper.unref?.();
  for (const e of events) if (!byLilin(e)) lastSeen.set(e.user, { at: e.at, device: e.device, location: e.location || null });
}
// The log only has what people did, so after a restart or reload someone who was just browsing fell back to their last
// logged action (2026-12-23: here at 10:25, "seen 8 h ago" after the 10:31 update). accounts.js keeps every visit's
// time: `visits` = [{ user, at }] moves the people already listed forward, never back. Private mode stays untraced.
export function restoreSeen(visits = []) {
  for (const { user, at } of visits) {
    const known = lastSeen.get(user);
    if (known && Number.isFinite(at) && at > known.at && !quietFor(user)) lastSeen.set(user, { ...known, at });
  }
}
// A line Lilin wrote by itself under someone's name (a blocked or slow download from their list): not them being
// there. Older lines have no mark; Lilin's own lines read "Unknown device" (2026-12-14: uwu "seen 60 min ago" after
// a reload, from a list download blocked while they'd been away for nine days).
export const byLilin = (e) => Boolean(e?.auto) || ((e?.action === 'blocked' || e?.action === 'slow') && e?.device === 'Unknown device');

export const adminsConfigured = () => ADMINS.length > 0;

function userOf(req) {
  const email = String(req.headers['cf-access-authenticated-user-email'] || '').trim().toLowerCase();
  return email || 'Home network';
}

// View as (view-as.js): a request an owner makes while looking at Lilin as someone else carries that person's
// identity, marked. It leaves no trace under their name (last seen, Watching now, the log) and is never an owner's.
// The mark is also a header, so it survives where only a request's headers are kept (server.js noteSearch).
const viewing = (req) => Boolean(req?.viewAs || req?.headers?.['x-lilin-viewing-as']);
// Private mode (private-mode.js): those accounts leave no trace either, but stay owners.
let quietFor = () => false;
export function setQuiet(fn) { quietFor = typeof fn === 'function' ? fn : () => false; }
const untraced = (req) => viewing(req) || Boolean(quietFor(userOf(req)));

export const isAdmin = (req) => !viewing(req) && ADMINS.includes(userOf(req));
export const adminEmails = () => [...ADMINS];

// Someone switched from their email to a username account (usernames.js): every entry of theirs moves to
// the new identity and the email is gone from the log, in memory and in the file.
export function renameIdentity(previous, next) {
  const from = String(previous || '').toLowerCase();
  if (!from || !next) return;
  events = events.map((e) => (JSON.stringify(e).toLowerCase().includes(from) ? JSON.parse(replaceAllCi(JSON.stringify(e), from, next)) : e));
  for (const [user, seen] of [...lastSeen]) if (String(user).toLowerCase() === from) { lastSeen.delete(user); lastSeen.set(next, seen); }
  for (const [user, now] of [...nowPlaying]) if (String(user).toLowerCase() === from) { nowPlaying.delete(user); nowPlaying.set(next, now); }
  for (const [key, n] of [...leftPlaying]) {
    const [user, ref] = key.split('\n');
    if (user.toLowerCase() === from) { leftPlaying.delete(key); leftPlaying.set(`${next}\n${ref}`, n); }
  }
  for (const [user, now] of [...nowReading]) if (String(user).toLowerCase() === from) { nowReading.delete(user); nowReading.set(next, now); }
  ADMINS = ADMINS.map((e) => (e === from ? next : e));
  if (file) fs.writeFileSync(file, events.map((e) => `${JSON.stringify(e)}\n`).join(''), { mode: 0o600 });
}
// Every match of `find`, any case, replaced (no regex, so dots and pluses in an email mean themselves).
export function replaceAllCi(text, find, replacement) {
  const lower = text.toLowerCase();
  const f = find.toLowerCase();
  if (!f) return text;
  let out = '';
  let from = 0;
  for (let i = lower.indexOf(f); i !== -1; i = lower.indexOf(f, from)) { out += text.slice(from, i) + replacement; from = i + f.length; }
  return out + text.slice(from);
}

// "iPhone · Safari", "iPhone · Lilin app" (opened from the Home Screen), "Windows · Firefox", ...
const deviceOf = (req) => [!osOf(req.headers['user-agent']) && 'Unknown device', deviceName(req)].filter(Boolean).join(' · ');

// Approximate IP location supplied by Cloudflare. Never send visitor IPs to a lookup service.
export function locationOf(req) {
  if (!req.headers['cf-connecting-ip'] || !req.headers['cf-ray']) return null;
  const raw = String(req.headers['cf-ipcity'] || '');
  let city = Buffer.from(raw, 'latin1').toString('utf8');
  if (city.includes('\uFFFD')) city = raw;
  try { city = decodeURIComponent(city); } catch { /* already decoded */ }
  city = city.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100);
  const country = String(req.headers['cf-ipcountry'] || '').toUpperCase();
  const validCountry = /^[A-Z]{2}$/.test(country) && country !== 'XX' ? country : null;
  return city || validCountry ? { city: city || null, country: validCountry } : null;
}

// Called for every API request.
export function seen(req) {
  if (untraced(req)) return;
  lastSeen.set(userOf(req), { at: Date.now(), device: deviceOf(req), location: locationOf(req) });
}

// action: download | delete | play | exit | finished | search | cast | stop | subtitles. Repeats of the same thing by
// the same person within `quietMs` are logged once (a film played twice in a row, a page reloaded).
// `user` overrides who it's logged as (an invite is accepted before its new user has signed in).
// `meta`: a few small extra facts the page shows as tags (where someone left a video, how a search went), see cleanMeta.
// Who's watching what right now (Activity's "Watching now"): the player saves progress every 15 s while playing and
// once on pause, so the newest save says where they are. Kept in memory only; closing the player (exit) or finishing
// drops it, and an old one stops counting by itself (TV apps never say they closed).
const PLAYING_FOR = 20 * 60000;      // playing, but no save for this long: gone (closed the app, phone locked)
const PAUSED_FOR = 2 * 3600 * 1000;  // paused this long: gone
const CLOSED_FOR = 60000;            // the player said it was closing; its own exit line normally lands within a second
const TV_WAYS = new Set(['airplay', 'cast']);
let sweeper = null;
let nowDirty = false;
const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.round(Number(v) * 10) / 10 : null);
export function playing(req, { ref = '', title, titleKey = null, time, duration, paused = false, live = false, rate = 1, tv = null }) {
  if (!title || untraced(req)) return;
  const user = userOf(req);
  const at = Date.now();
  const was = nowOf(user, at);
  const same = was && was.ref === ref;
  const isPaused = Boolean(paused);
  // Another video while the last one never said it closed: someone's second screen, or a player that vanished. It waits
  // here for its next save or its end (lostPlayers); it used to be forgotten, and the feed never said it stopped.
  const back = leftPlaying.get(`${user}\n${ref}`);
  if (was && !same && videoKey(was.title) !== videoKey(title)) leftPlaying.set(`${user}\n${was.ref}`, was);
  leftPlaying.delete(`${user}\n${ref}`);
  // On a TV from their phone or browser (the player's own AirPlay / Chromecast button): marked on the card, and one line in
  // the feed as it starts. Safari says off and on again for every new source, hence the quiet time.
  const onTv = TV_WAYS.has(tv) ? tv : null;
  if (onTv && !(same && was.tv)) record(req, 'cast', title, { quietMs: 3 * 3600 * 1000, meta: { via: onTv } });
  nowPlaying.set(user, {
    ref: String(ref).slice(0, 300), title: String(title).slice(0, 300), titleKey: titleKey || (same ? was.titleKey : null), time: num(time) ?? 0, duration: num(duration),
    paused: isPaused, live: Boolean(live), rate: num(rate) > 0 && num(rate) <= 16 ? num(rate) : 1, at,
    since: same ? was.since : back ? back.since : at, pausedAt: isPaused ? (same && was.paused ? was.pausedAt : at) : null,
    device: deviceOf(req), location: locationOf(req), ...(onTv ? { tv: onTv } : {}),
  });
  nowDirty = true;
}
// Someone's player is playing right now: a fresh playhead save (every ~15 s while playing), not paused, not closing.
// The playback guard counts this too, since after a live update the video itself may still come from the old worker.
export function anyonePlaying(at = Date.now(), freshMs = 90000) {
  for (const n of nowPlaying.values()) if (!n.paused && !n.closedAt && at - n.at < freshMs) return true;
  return false;
}
// ref: the video that was closed; another one started since (Next episode) keeps its line.
export function stoppedPlaying(req, ref = null) {
  if (untraced(req)) return;
  const user = userOf(req);
  if (ref == null || nowPlaying.get(user)?.ref === ref) { nowPlaying.delete(user); nowDirty = true; }
  if (ref != null && leftPlaying.delete(`${user}\n${ref}`)) nowDirty = true;
}
// The player's last save said it was closing. Its exit line (/api/activity/exit, which calls stoppedPlaying) usually
// follows at once; if that request never arrives (tab killed, laptop shut), lostPlayers logs the end from this save.
export function closingPlayer(req, ref, { time, duration } = {}) {
  if (untraced(req)) return;
  const user = userOf(req);
  const now = nowPlaying.get(user);
  const n = now?.ref === String(ref || '') ? now : leftPlaying.get(`${user}\n${ref || ''}`);
  if (!n) return;
  if (num(time) != null) n.time = num(time);
  if (num(duration) != null) n.duration = num(duration);
  n.closedAt = Date.now();
  nowDirty = true;
}
// Videos whose player went quiet without saying where it stopped (closed tab, dead battery, lost connection, a TV app
// switched off): the Activity feed still gets "stopped watching" with the last known spot, stamped when it was saved.
export function lostPlayers(at = Date.now()) {
  for (const [key, n] of [...nowPlaying, ...leftPlaying]) {
    const user = key.split('\n')[0];
    const gone = n.closedAt ? at - n.closedAt > CLOSED_FOR : at - n.at > (n.paused ? PAUSED_FOR : PLAYING_FOR);
    if (!gone) continue;
    (key === user ? nowPlaying : leftPlaying).delete(key);
    nowDirty = true;
    if (n.live) continue; // live TV has no spot to report
    // Its own exit or finish line already landed (a save still in flight as the player closed put it back on
    // "Watching now"): one end per leaving.
    if (endedSince(user, n.title, (n.since ?? n.at) - EXIT_TWIN_MS, n.time ?? 0)) continue;
    // A tab that slept and woke sends one more save from where it already stopped: nothing new was watched, so no second
    // "stopped watching" at the same spot (Bleach E45 got two lost ends 52 min apart, 2026-12-15).
    if (sameSpotEnded(user, n.title, n.time ?? 0, (n.closedAt || n.at) - 12 * 3600000)) continue;
    addEntry({ at: n.closedAt || n.at, user, device: n.device, location: n.location || null, action: 'exit', detail: n.title,
      meta: cleanMeta({ time: n.time ?? 0, duration: n.duration ?? undefined, lost: true }) });
  }
}
export function saveNow() {
  if (readDirty && readFile) {
    readDirty = false;
    try { fs.writeFileSync(readFile, JSON.stringify(Object.fromEntries(nowReading)), { mode: 0o600 }); } catch { /* best effort */ }
  }
  if (!nowDirty || !nowFile) return;
  nowDirty = false;
  try { fs.writeFileSync(nowFile, JSON.stringify(Object.fromEntries([...nowPlaying, ...leftPlaying])), { mode: 0o600 }); } catch { /* best effort */ }
}
// The title already worked out for this video (saves come every 15 s; no need to look the file up each time).
export function playingTitle(req, ref) {
  const n = nowPlaying.get(userOf(req));
  return n && ref && n.ref === ref ? n.title : null;
}
function nowOf(user, at = Date.now()) {
  const n = nowPlaying.get(user);
  if (!n) return null;
  if (n.closedAt || at - n.at > (n.paused ? PAUSED_FOR : PLAYING_FOR)) { lostPlayers(at); return null; }
  return n;
}

// Activity's "Reading now": the comic or book someone has open. The readers save the place on every page turn or
// scroll and send reading time about once a minute while someone keeps turning (/api/reading/time, which calls
// stillReading), so the newest of those is when they last read. Kept in .lilin-now-reading.json across reloads.
// kind: comic | book; comics: part (the chapter's name) and page/pages; books: chapter/chapters and percent.
// When it goes quiet, or they open something else, the feed gets "stopped reading" (readstop, ebi 2026-12-15),
// stamped at the last page turn, with where they were and how long the sitting ran.
// Closing the reader puts it down at once; switching app or tab ("away") gives it AWAY_FOR to come back (ebi 2026-12-16:
// "if you click off then it should say stopped reading"). READING_FOR stays for a reader left open and untouched.
const READING_FOR = 10 * 60000; // nothing turned for this long: put down
const AWAY_FOR = 2 * 60000;     // the reader was hidden this long and nothing came back: put down
const LEAVE_SAVES = 10000;      // the place saves that ride along with closing/hiding arrive within this window
const justClosed = new Map();   // user -> { kind, id, at }: the leave save mustn't reopen the sitting it just ended
let readDirty = false;
export function reading(req, { kind, title, id = null, part = null, page = null, pages = null, chapter = null, chapters = null, percent = null }) {
  if (!title || untraced(req)) return;
  const user = userOf(req);
  const at = Date.now();
  const k = kind === 'book' ? 'book' : 'comic';
  const shut = justClosed.get(user);
  if (shut && at - shut.at < LEAVE_SAVES && shut.kind === k && (shut.id == null || Number(id) === shut.id)) return;
  const was = readingOf(user, at);
  const same = was && was.kind === k && was.title === String(title).slice(0, 300);
  if (was && !same) putDown(user, was);
  // a save that left with the hiding keeps the sitting "away"; a later one means they're back
  const away = same && was.away && at - was.away < LEAVE_SAVES ? was.away : null;
  nowReading.set(user, {
    kind: k, title: String(title).slice(0, 300), id: Number.isFinite(Number(id)) && id !== null ? Number(id) : null,
    part: part ? String(part).slice(0, 120) : null,
    page: num(page), pages: num(pages), chapter: num(chapter), chapters: num(chapters), percent: num(percent), at, since: same ? was.since : at,
    // where this sitting began, so its end line stands on its own (its "started reading" may be hours older or never logged)
    fromPart: same ? (was.fromPart ?? was.part ?? null) : (part ? String(part).slice(0, 120) : null),
    fromChapter: same ? (was.fromChapter ?? was.chapter ?? null) : num(chapter),
    device: deviceOf(req), location: locationOf(req), away,
  });
  readDirty = true;
}
// Reading time came in: they're still at it (only moves the clock; the place comes with the next save).
export function stillReading(req, kind) {
  if (untraced(req)) return;
  const n = readingOf(userOf(req));
  if (n && n.kind === (kind === 'comic' ? 'comic' : 'book')) { n.at = Date.now(); readDirty = true; }
}
// The reader says it was closed (closed: true), hidden (app or tab switched) or shown again (back: true).
export function leftReader(req, { kind, id = null, closed = false, back = false } = {}) {
  if (untraced(req)) return;
  const user = userOf(req);
  const at = Date.now();
  const k = kind === 'book' ? 'book' : 'comic';
  const n = readingOf(user, at);
  const mine = n && n.kind === k && (id == null || n.id == null || Number(id) === n.id);
  if (closed) {
    justClosed.set(user, { kind: k, id: id == null || !Number.isFinite(Number(id)) ? null : Number(id), at });
    if (mine) { nowReading.delete(user); readDirty = true; putDown(user, n); }
    return;
  }
  if (!mine) return;
  n.away = back ? null : at;
  readDirty = true;
}
function readingOf(user, at = Date.now()) {
  const n = nowReading.get(user);
  if (n && (at - n.at > READING_FOR || (n.away && at - n.away > AWAY_FOR))) { nowReading.delete(user); readDirty = true; putDown(user, n); return null; }
  return n || null;
}
// The Friends tab (feed.js): what one person is playing or reading right now, by their sign-in email. Live TV stays out.
export function nowFor(email) {
  const n = nowOf(String(email || '').toLowerCase());
  return n && !n.live ? { ref: n.ref, title: n.title, titleKey: n.titleKey ?? null, time: n.time ?? null, duration: n.duration ?? null, paused: Boolean(n.paused), at: n.at, since: n.since ?? n.at } : null;
}
export function readingFor(email) {
  const n = readingOf(String(email || '').toLowerCase());
  return n ? { kind: n.kind, title: n.title, id: n.id, part: n.part, percent: n.percent, page: n.page, pages: n.pages, at: n.at, away: Boolean(n.away) } : null;
}
export function putDownReaders(at = Date.now()) {
  for (const user of [...nowReading.keys()]) readingOf(user, at);
}
// Clean up history (reading.forgetTime): when someone opened or put down each book / comic series, and how long the
// sittings ran, so a removed title's share of older reading time can be worked out. [{ at, id, ms }]
export function readTouches(email, kind) {
  const who = String(email || '').toLowerCase();
  const field = kind === 'comic' ? 'comic' : 'book';
  const out = [];
  for (const e of events) {
    if (e.user !== who || e.meta?.[field] == null || !['read', 'readstop'].includes(e.action)) continue;
    out.push({ at: e.at, id: Number(e.meta[field]), ms: e.action === 'readstop' ? Number(e.meta.readMs) || 0 : 0 });
  }
  const n = nowReading.get(who); // a sitting still going
  if (n && n.kind === field && n.id != null) out.push({ at: n.at, id: n.id, ms: Math.max(0, n.at - (n.since ?? n.at)) });
  return out;
}
// The line for a sitting that ended: comics "Series · Chapter" (like their read lines), books the bare title.
function putDown(user, n) {
  const comic = n.kind === 'comic';
  const meta = comic
    ? { comic: n.id ?? undefined, page: n.page ?? undefined, pages: n.pages ?? undefined, from: n.fromPart && n.fromPart !== n.part ? n.fromPart : undefined }
    : { book: n.id ?? undefined, chapter: n.chapter ?? undefined, chapters: n.chapters ?? undefined, percent: n.percent ?? undefined,
      fromChapter: n.fromChapter != null && n.fromChapter !== n.chapter ? n.fromChapter : undefined };
  meta.readMs = Math.max(0, n.at - (n.since ?? n.at));
  for (const k of Object.keys(meta)) if (meta[k] === undefined) delete meta[k];
  addEntry({ at: n.at, user, device: n.device, location: n.location || null, action: 'readstop',
    detail: comic && n.part ? `${n.title} · ${n.part}` : n.title, meta: cleanMeta(meta) });
}

const kindOf = (meta) => `${meta?.mode || ''}|${meta?.done ?? ''}`;
// recentKeys lives in memory, so a restart forgets it: the log itself says when the same line was last written
// (a film's credits saving "finished" every 15 s logged it again after each restart).
function loggedAt(user, action, meta, detail, quietMs) {
  const since = Date.now() - quietMs;
  const text = String(detail || '').slice(0, 300);
  for (let i = events.length - 1; i >= 0 && events[i].at >= since; i--) {
    const e = events[i];
    if (e.user === user && e.action === action && e.detail.toLowerCase() === text.toLowerCase() && kindOf(e.meta) === kindOf(meta)) return e.at;
  }
  return 0;
}
// The newest end line (exit or finished) for this person and video since `since` already says they stopped at `time`.
function sameSpotEnded(user, detail, time, since) {
  const text = String(detail || '').slice(0, 300);
  for (let i = events.length - 1; i >= 0 && events[i].at >= since; i--) {
    const e = events[i];
    if (e.user !== user || e.detail !== text) continue;
    if (e.action === 'play' || e.action === 'finished') return false; // started again or finished since: a new sitting
    if (e.action === 'exit') return Math.abs((e.meta?.time ?? 0) - time) < 60;
  }
  return false;
}
// An exit or finish line for this person and video at or after `since`. time: where they are now; an exit line from
// somewhere else in the video is an earlier leaving (Play now handing over to the finished file, closed and reopened).
function endedSince(user, detail, since, time = null) {
  const text = String(detail || '').slice(0, 300);
  for (let i = events.length - 1; i >= 0 && events[i].at >= since; i--) {
    const e = events[i];
    if (e.user !== user || e.detail !== text) continue;
    if (e.action === 'finished' || (e.action === 'exit' && (time == null || Math.abs((e.meta?.time ?? 0) - time) < 60))) return true;
  }
  return false;
}
export function record(req, action, detail, { quietMs = 0, user: who = null, meta = null, at = null } = {}) { // at: it happened earlier (watched offline)
  if (untraced(req)) return;
  const user = who || userOf(req);
  if (action === 'exit' && endedSince(user, detail, Date.now() - EXIT_TWIN_MS)) return;
  const key = `${user}|${action}|${kindOf(meta)}|${String(detail || '').toLowerCase()}`; // a MAGIc search isn't a repeat of the same words typed, nor a save's end of its start
  if (quietMs && Date.now() - (recentKeys.get(key) ?? loggedAt(user, action, meta, detail, quietMs)) < quietMs) return;
  recentKeys.set(key, Date.now());
  if (recentKeys.size > 500) recentKeys.delete(recentKeys.keys().next().value);
  const entry = { at: at || Date.now(), user, device: deviceOf(req), location: locationOf(req), action, detail: String(detail || '').slice(0, 300) };
  if (!req?.socket) entry.auto = 1; // made by Lilin itself (server.js SYSTEM), not a request
  const extra = cleanMeta(meta);
  if (extra) entry.meta = extra;
  addEntry(entry);
}
function addEntry(entry) {
  // Private mode: nothing about an allowed account, also not what Lilin logs for them itself (a slow download).
  if (quietFor(entry.user)) return;
  if (!entry.meta) delete entry.meta;
  // Kept in time order (the feed reads from the end): a late end line stamped in the past goes in its place.
  let i = events.length;
  while (i > 0 && events[i - 1].at > entry.at) i--;
  events.splice(i, 0, entry);
  if (events.length > KEEP_MAX * 1.1) events = kept(events);
  console.log(`[activity] ${entry.user} (${entry.device}): ${entry.action} ${entry.detail}`);
  if (!file) return;
  try {
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    if (fs.statSync(file).size > MAX_FILE) fs.writeFileSync(file, (events = kept(events)).map((e) => JSON.stringify(e)).join('\n') + '\n');
  } catch { /* best effort */ }
}

// Only short strings, finite numbers and booleans under a few known-short keys, so a client can't bloat the log.
export function cleanMeta(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(meta).slice(0, 12)) {
    if (!/^[a-z][a-zA-Z]{0,15}$/.test(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.round(v * 10) / 10;
    else if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string' && v) out[k] = v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, k === 'title' ? 200 : 40);
  }
  return Object.keys(out).length ? out : null;
}

// Same folding as the page's filter box: no accents, no case, letters and digits only.
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');

// Words someone would type for an action, next to what the log calls it: searching "stopped", "slow" or "raderade" finds
// the lines the page words that way.
const ACTION_WORDS = {
  play: 'started watching tittade', exit: 'stopped watching left closed slutade', finished: 'finished watching klar', read: 'started reading läste', readstop: 'was reading läste',
  search: 'searched sökte', download: 'downloaded downloading laddade ner', upgrade: 'better copy bättre kopia', slow: 'slow swapped gave up långsam', blocked: 'blocked fake blockerad',
  delete: 'deleted raderade', remove: 'removed tog bort', cleanup: 'cleaned up deleted städade', expire: 'auto-deleted cleaned up städade', add: 'added library lade till',
  list: 'added my list lade till lista', unlist: 'removed my list tog bort lista', wait: 'waiting väntar', unwait: 'stopped waiting slutade vänta', settings: 'changed setting rules inställning', permission: 'permission behörighet',
  signin: 'signed in loggade in', offline: 'saved offline phone', travel: 'phone copy mobil', viewas: 'viewed as', invite: 'invited bjöd in', subtitles: 'undertexter',
  holdall: 'paused all downloads pausade', startall: 'resumed all downloads', popup: 'sent message meddelande', identify: 'changed film identity', channel: 'live tv channel kanal', tvupdate: 'updated tv app uppdaterade',
};

// The play / exit / finished lines in `lines`, read next to how the videos went (pulse.watchesFor). Every such line since
// the oldest one counts, also those a filter hides: a stop is only a stop when nothing went on after it.
const ASKED = new Set(['download', 'upgrade']); // the lines a download's story is told on
const WATCH_LINES = new Set(['play', 'exit', 'finished']);
function watchesOf(lines) {
  const from = lines.findLast((e) => WATCH_LINES.has(e.action))?.at;
  if (from == null || !resolveWatches) return new Map();
  const all = [];
  for (let i = events.length - 1; i >= 0 && events[i].at >= from - 60000; i--) if (WATCH_LINES.has(events[i].action)) all.push(events[i]);
  const on = new Set([...nowPlaying, ...leftPlaying].filter(([, n]) => !n.closedAt).map(([k, n]) => `${k.split('\n')[0]}\n${videoKey(n.title)}`));
  try { return resolveWatches(all, { stillOn: (user, title) => on.has(`${user}\n${videoKey(title)}`) }); } catch (e) { console.warn(`[activity] watches: ${e.message}`); return new Map(); }
}

// The feed, newest first. `user` keeps one person's entries, `q` the ones that have every word somewhere (person, title,
// device, place, what was done, a download's release); `actions` / `not` (comma lists) keep or leave out kinds of lines;
// `limit` is how many to send (Show earlier asks for more); `since` makes sure everything after it is included
// (the page passes local midnight so today's numbers are whole). `more` says older matches exist.
export function report(opts = {}) {
  const { limit: want = PAGE, user: only = null, q = '', since = 0, actions = '', not = '' } = typeof opts === 'number' ? { limit: opts } : opts;
  const limit = Math.min(PAGE_MAX, Math.max(1, Math.floor(Number(want)) || PAGE));
  // Resolve at read time so a renamed profile also updates historical events, without rewriting
  // the stable email identity stored in the log or grouping different people with the same name.
  const names = new Map();
  const nameOf = (user) => {
    if (!names.has(user)) names.set(user, resolveName?.(user) || String(user).split('@')[0]);
    return names.get(user);
  };
  const avatars = new Map();
  const avatarOf = (user) => {
    if (!avatars.has(user)) avatars.set(user, resolveAvatar?.(user) || null);
    return avatars.get(user);
  };
  const ids = new Map();
  const idOf = (user) => {
    if (!ids.has(user)) ids.set(user, resolveId?.(user) ?? null);
    return ids.get(user);
  };
  return {
    people: [...lastSeen.entries()].map(([user, s]) => {
      const now = nowOf(user);
      const read = readingOf(user);
      return { user, id: idOf(user), name: nameOf(user), avatar: avatarOf(user), ...s, ...(now ? { now: { ...now, ref: undefined } } : {}),
        ...(read ? { reading: read } : {}) };
    }).sort((a, b) => b.at - a.at),
    serverNow: Date.now(), // the page ticks "Watching now" on its own clock, corrected by this
    ...feed(only, String(q || '').split(/\s+/).map(fold).filter(Boolean).slice(0, 12), limit, Number(since) || 0, nameOf),
  };
  function feed(person, words, n, from, nameFor) {
    const out = [];
    const set = (v) => { const l = String(v || '').split(',').filter(Boolean); return l.length ? new Set(l) : null; };
    const only = set(actions), skip = set(not);
    // A Download and everything that happened to it is one line: the swaps and dead ends are told on it.
    const stories = new Map();
    if (resolveStory) for (const e of events) if (e.meta?.job && ASKED.has(e.action) && !stories.has(e.meta.job)) stories.set(e.meta.job, null);
    const storyOf = (e) => {
      const id = ASKED.has(e.action) ? e.meta?.job : null;
      if (!id || !resolveStory) return null;
      if (!stories.get(id)) stories.set(id, resolveStory(id));
      return stories.get(id);
    };
    let more = false;
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if (person && e.user !== person) continue;
      if (only && !only.has(e.action)) continue;
      if (skip?.has(e.action)) continue;
      if (e.meta?.job && !ASKED.has(e.action) && stories.has(e.meta.job)) continue;
      if (words.length) {
        const story = storyOf(e);
        const hay = fold(`${e.user} ${nameFor(e.user)} ${e.action === 'revoke' ? nameFor(e.detail) : ''} ${e.detail} ${e.action} ${ACTION_WORDS[e.action] || ''} ${e.device || ''} ${e.location?.city || ''} ${e.location?.country || ''} ${e.meta?.list || ''} ${e.meta?.title || ''} ${story ? [...story.names, ...story.tries.map((t) => t.name)].join(' ') : ''}`);
        if (!words.every((w) => hay.includes(w))) continue;
      }
      if (out.length >= n && !(from && e.at >= from && out.length < PAGE_MAX)) { more = true; break; }
      out.push(e);
    }
    const read = watchesOf(out);
    // A start whose stop never got a line of its own (the player vanished between two files) gets one from the playback records.
    const lost = out.filter((e) => read.get(e)?.end).map((e) => {
      const { at, meta, watch, lag } = read.get(e).end;
      const end = { ...e, action: 'exit', at, meta };
      read.set(end, { watch, lag });
      return end;
    });
    const shown = [...out, ...lost].filter((e) => !read.get(e)?.drop).map((e) => {
      const { watch, lag, at, meta } = read.get(e) || {};
      return { ...e, ...(at ? { at } : {}), ...(meta ? { meta } : {}), id: idOf(e.user), name: nameOf(e.user), avatar: avatarOf(e.user),
        ...(storyOf(e) ? { story: storyOf(e) } : {}),
        ...(watch ? { watch } : {}), ...(lag && e.action === 'exit' ? { lag } : {}),
        ...(e.action === 'revoke' ? { subjectName: nameOf(e.detail) } : {}) };
    });
    return { more, events: shown.sort((a, b) => b.at - a.at) };
  }
}
