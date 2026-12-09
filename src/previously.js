// previously: "Last time", the recap card for a show or film someone comes back to after a while
// (public/previously.js draws it, GET /api/me/previously answers it).
//
// What it says: the last episode this person watched (its name and TMDB's description) and the last few lines they
// heard before they stopped, read from the subtitle file saved beside the video. The promise it keeps: never a
// line from after the point they stopped at.
//
// Where they stopped:
//   - partway through: the resume point (the `progress` row).
//   - finished: the resume point is deleted when an episode ends, so the place they were at that moment is kept
//     here (`watch_stops`, one row per person and video, written by noteStop from the progress save that ends it).
//   - finished before this existed (no row): the smaller of 90 % of the subtitles' length (what "finished" means)
//     and the time they really spent watching it, so nothing past what they sat through is quoted.
//   - marked as watched by hand and never played here: no lines at all, just the description.
// Lines that are a song, a sign in the picture or only a sound aren't dialogue and are left out.
import fs from 'node:fs';
import { database } from './accounts.js';
import { decodeSubtitle, normalizeSrt } from './subtitle-text.js';
import { tidySigns } from './subsigns.js';
import { unrollCaptions } from './subcaptions.js';

export const STALE_DAYS = 10;      // away from a title this long: the card shows (public/previously.js agrees)
export const LINES = 4;            // lines quoted
export const STRETCH = 120;        // seconds: an older line further than this from the next one isn't the same scene
export const MIN_WATCHED = 60;     // seconds into an episode before it counts as "the one you were watching"
const FINISHED_SHARE = 0.9;        // server.js: stopped this far in counts as finished
const MAX_LINE = 180;
const DAY = 86400000;

// ---------- subtitles → cues (pure) ----------
const STAMP = /(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[,.](\d{1,3}))?/;
const secs = (m) => (Number(m[1] || 0) * 60 + Number(m[2])) * 60 + Number(m[3]) + Number(String(m[4] || '0').padEnd(3, '0')) / 1000;
// SRT or WebVTT → [{ start, end (seconds), raw }], in order. Headers, NOTE and STYLE blocks have no timing and go.
export function parseCues(text) {
  const out = [];
  for (const block of String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)) {
    const rows = block.split('\n');
    const at = rows.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = rows[at].split('-->');
    const ma = STAMP.exec(a), mb = STAMP.exec(b || '');
    if (!ma || !mb) continue;
    const start = secs(ma), end = secs(mb);
    const raw = rows.slice(at + 1).join('\n').trim();
    if (!raw || end < start) continue;
    out.push({ start, end, raw });
  }
  return out.sort((x, y) => x.start - y.start);
}

// A sign in the picture (tidySigns marks them {\an8}; fansubs place them with \pos or \move) or a drawing.
const SIGN = /\{[^}]*\\(?:an[4-9]|pos|move)\b[^}]*\}/i;
const NOTE = /[♪♫♬♩]/;
// A lyric written between marks ("# Yesterday #", "* la la *", "~ la la ~").
const SUNG = /^\s*([#*~]).*\1\s*$|^\s*#\s/;
const CREDIT = /\b(?:subtitles?|captions?|subs|sync(?:ed)?|transl(?:ated|ation)|corrected|encoded|ripped)\s+(?:by|:)|opensubtitles|www\.|https?:\/\/|\.(?:com|org|net)\b/i;
// What a line says, the way someone would repeat it: no tags, no [sounds], no SPEAKER: names. '' when it isn't
// dialogue (a song, a sign, a sound, a subtitle maker's credit).
export function spoken(raw) {
  const text = String(raw || '');
  if (SIGN.test(text) || NOTE.test(text)) return '';
  const lines = text.replace(/\{[^}]*\}/g, '').replace(/<[^>]*>/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&apos;/gi, "'")
    .replace(/&#(\d{1,6});/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/gi, '&')
    .split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length || lines.some((l) => SUNG.test(l))) return '';
  const said = lines.map((l) => l
    .replace(/\[[^\]]*\]/g, ' ')                               // [door slams]
    .replace(/^([-–—]\s*)?\([^)]*\)\s*/, '$1').replace(/\s*\([^)]*\)$/, '') // (sighs) at either end
    .replace(/^([-–—]\s*)?[A-Z][A-Z0-9 .'’-]{1,24}:\s+/, '$1')  // JOHN: …
    .replace(/\s+/g, ' ').trim()).filter((l) => /[\p{L}\p{N}]/u.test(l));
  const line = said.join(' ').trim();
  if (!line || !/\p{L}/u.test(line) || CREDIT.test(line)) return '';
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1).replace(/\s+\S*$/, '')}…` : line;
}

// The last `count` dialogue lines that had come up before `stop` (seconds), oldest first: [{ at, text }].
// Only cues that started before the stop count, so nothing from after it can show. Going back from the stop, a line
// more than `stretch` seconds before the one after it belongs to an earlier scene and ends the quote.
export function pickLines(cues, stop, { count = LINES, stretch = STRETCH } = {}) {
  if (!Number.isFinite(stop) || stop <= 0 || !Array.isArray(cues)) return [];
  const out = [];
  let next = null;
  for (let i = cues.length - 1; i >= 0 && out.length < count; i--) {
    const c = cues[i];
    if (!(c.start < stop)) continue;
    const text = spoken(c.raw);
    if (!text) continue;
    if (next && next.start - c.end > stretch) break;
    if (next && next.text === text) { next.start = c.start; out[out.length - 1].at = c.start; continue; } // a line shown twice
    next = { start: c.start, text };
    out.push({ at: c.start, text });
  }
  return out.reverse().map((l) => ({ at: Math.round(l.at * 10) / 10, text: l.text }));
}

// A saved subtitle (SRT as ffmpeg or OpenSubtitles wrote it, or WebVTT) → cues, with fansub signs marked and
// roll-up captions put back together the way the player shows them.
export function cuesOf(text) {
  let srt = String(text || '');
  if (!/^﻿?WEBVTT/.test(srt)) { try { srt = unrollCaptions(tidySigns(normalizeSrt(srt))); } catch { /* read as it is */ } }
  return parseCues(srt);
}

// ---------- which episode, and where in it (pure) ----------
// rows: this person's watch_log rows for one show ({ ref, season, episode, seconds, finished, last_at }).
// progress: their resume points ({ ref: { time, duration, at } }). stops: where they were when a video ended
// ({ ref: { position, duration, at } }).
// → { season, episode, at (when they last touched the show at all), finished, played, stop (seconds or null),
//     duration, seconds (time spent on that episode), sure (the stop is a place they really were) } or null.
export function lastWatched(rows = [], progress = {}, stops = {}) {
  const eps = new Map();
  let touched = 0;
  for (const r of rows) {
    if (r.season == null || r.episode == null) continue;
    const k = `${r.season}:${r.episode}`;
    const e = eps.get(k) || { season: r.season, episode: r.episode, seconds: 0, finished: false, at: 0, refs: new Set() };
    e.seconds += Number(r.seconds) || 0;
    e.finished ||= Boolean(r.finished);
    e.at = Math.max(e.at, Number(r.last_at) || 0);
    e.refs.add(r.ref);
    eps.set(k, e);
  }
  for (const e of eps.values()) {
    for (const ref of e.refs) if (progress[ref]) e.at = Math.max(e.at, Number(progress[ref].at) || 0);
    touched = Math.max(touched, e.at);
  }
  for (const e of [...eps.values()].sort((a, b) => b.at - a.at)) {
    // Partway through (a resume point, newest first): that's where they are, whatever was finished before.
    const point = [...e.refs].map((ref) => progress[ref]).filter((p) => p && Number(p.time) >= MIN_WATCHED)
      .sort((a, b) => (b.at || 0) - (a.at || 0))[0];
    if (point) {
      return { season: e.season, episode: e.episode, at: touched, finished: false, played: true, stop: Number(point.time),
        duration: Number(point.duration) || null, seconds: e.seconds, sure: true };
    }
    if (!e.finished) continue; // a few seconds of trying it out: not "the one you watched"
    const stop = [...e.refs].map((ref) => stops[ref]).filter((s) => s && Number(s.position) > 0).sort((a, b) => (b.at || 0) - (a.at || 0))[0];
    return { season: e.season, episode: e.episode, at: touched, finished: true, played: e.seconds > 0,
      stop: stop ? Number(stop.position) : null, duration: stop ? Number(stop.duration) || null : null, seconds: e.seconds, sure: Boolean(stop) };
  }
  return null;
}

// Where the quote may reach to. A place they really were (a resume point, or where they were when it ended): that
// place. Finished long ago with no place kept: 90 % of the subtitles' length, and never past the time they spent
// watching. Never played here: nowhere (no lines).
export function quoteLimit(last, cues) {
  if (!last?.played) return null;
  if (last.sure && last.stop > 0) return last.stop;
  if (!last.finished || !cues?.length) return null;
  const length = cues[cues.length - 1].end;
  return Math.min(FINISHED_SHARE * length, last.seconds);
}

export const daysSince = (at, now = Date.now()) => Math.max(0, Math.floor((now - at) / DAY));

// ---------- the store and the answer ----------
export function initPreviously(db = database()) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS watch_stops (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ref TEXT NOT NULL,
      position REAL NOT NULL,
      duration REAL NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (user_id, ref)
    );
  `);
}

// A progress save that ends a video (time null: finished, or marked as watched) is about to delete its resume
// point: keep where they were. sentTime: the position the save itself carried (a "90 % in" save), else the resume
// point as it stands. Later "finished" saves of the same video (the credits keep sending them) find nothing and
// leave the row alone.
export function noteStop(userId, ref, sentTime, duration, { db = database(), now = Date.now() } = {}) {
  ref = String(ref || '');
  if (userId == null || !/^[a-z]:[^\u0000-\u001f]{1,400}$/i.test(ref)) return false;
  const row = db.prepare('SELECT position, duration FROM progress WHERE user_id = ? AND ref = ?').get(userId, ref);
  const sent = sentTime == null ? NaN : Number(sentTime);
  const position = Number.isFinite(sent) && sent > 0 ? sent : Number(row?.position);
  const length = Number(duration) > 0 ? Number(duration) : Number(row?.duration);
  if (!(position > 0) || !(length > 0)) return false;
  db.prepare(`INSERT INTO watch_stops (user_id, ref, position, duration, at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, ref) DO UPDATE SET position = excluded.position, duration = excluded.duration, at = excluded.at`)
    .run(userId, ref, Math.min(position, length), length, now);
  return true;
}

// deps:
//   items(): everything on the server ([{ key (media key), id, kind, titleKey, season, episode, title, showTitle, art }])
//   progressOf(userId): { ref: { time, duration, at } }
//   subtitle(id, langs): { lang, file } for a library video's saved subtitles in the first language it has, or null
//   tidy(srt): the same clean-up the player's subtitles get (subtitle makers' credits out), optional
//   episode(tmdbId, season, episode): { name, overview, still } from TMDB, or null
export function createPreviously({ items, progressOf, subtitle, episode, tidy = (x) => x, db = () => database(), now = () => Date.now() }) {
  const stopsOf = (userId) => Object.fromEntries(db().prepare('SELECT ref, position, duration, at FROM watch_stops WHERE user_id = ?').all(userId)
    .map((r) => [r.ref, { position: r.position, duration: r.duration, at: r.at }]));

  async function cuesFor(id, langs) {
    try {
      const found = id && await subtitle(id, langs);
      if (!found?.file) return null;
      const text = normalizeSrt(decodeSubtitle(await fs.promises.readFile(found.file), found.lang));
      return { lang: found.lang, cues: cuesOf(tidy(text) ?? text) };
    } catch { return null; }
  }

  // A show ("tv:1399"): the episode they watched last, what it was about and the last lines they heard.
  async function forShow(user, key, langs) {
    const rows = db().prepare(`SELECT ref, season, episode, seconds, finished, last_at FROM watch_log
      WHERE user_id = ? AND title_key = ? AND season IS NOT NULL AND episode IS NOT NULL ORDER BY last_at DESC LIMIT 2000`).all(user.id, key);
    const last = lastWatched(rows, progressOf(user.id), stopsOf(user.id));
    if (!last) return null;
    const list = (await items()) || [];
    const item = list.find((i) => i.titleKey === key && i.season === last.season && i.episode === last.episode) || null;
    const [info, subs] = await Promise.all([
      Promise.resolve(episode?.(Number(key.slice(3)), last.season, last.episode)).catch(() => null),
      item && last.played ? cuesFor(item.id, langs) : null,
    ]);
    const limit = subs ? quoteLimit(last, subs.cues) : null;
    const lines = limit ? pickLines(subs.cues, limit) : [];
    return { type: 'tv', key, at: last.at, days: daysSince(last.at, now()), season: last.season, episode: last.episode,
      name: info?.name || item?.episodeName || null, overview: info?.overview || '', still: info?.still || item?.art || null,
      finished: last.finished, stoppedAt: last.sure && !last.finished ? last.stop : null, duration: last.duration,
      lines, lang: lines.length ? subs.lang : null };
  }

  // A film (or any single video) by its resume point ("m:<media key>"): the last lines before it.
  async function forVideo(user, ref, langs) {
    const point = progressOf(user.id)[ref];
    if (!point || !(Number(point.time) >= MIN_WATCHED)) return null;
    const mediaKey = /^m:(.+)$/.exec(ref)?.[1];
    const item = mediaKey ? ((await items()) || []).find((i) => i.key === mediaKey) : null;
    const subs = item ? await cuesFor(item.id, langs) : null;
    const lines = subs ? pickLines(subs.cues, Number(point.time)) : [];
    return { type: item?.kind === 'episode' ? 'tv' : 'movie', ref, at: point.at, days: daysSince(point.at, now()),
      stoppedAt: Number(point.time), duration: Number(point.duration) || null, finished: false,
      lines, lang: lines.length ? subs.lang : null };
  }

  return {
    // key: "tv:ID" for a show; ref: a video's resume point for a film. langs: the viewer's languages, most wanted first.
    async lookup(user, { key, ref }, langs = ['en']) {
      if (/^tv:\d{1,9}$/.test(String(key || ''))) return forShow(user, String(key), langs);
      if (/^m:[^\u0000-\u001f]{1,400}$/.test(String(ref || ''))) return forVideo(user, String(ref), langs);
      return null;
    },
  };
}
