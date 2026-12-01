// Medialog: connect a Medialog account (github.com/dinkelspiel/medialog) to a Lilin account with Medialog's own
// sign-in (OAuth2 authorization code with PKCE), then keep the two in step:
//
//   - Medialog → Lilin. Connecting reads the whole Medialog library, and again every few hours: films marked
//     completed there count as watched here, and a season's progress ticks off its episodes (so Up next, the show
//     page's ticks, the diary and the profile numbers know about them). These rows have refs starting with x:ml:,
//     so disconnecting takes exactly them out again.
//   - Lilin → Medialog. Playing something here updates it there (pushed from the progress saves the player already
//     sends, so the TV apps count too). A film that isn't on Medialog yet is imported there and set to Watching,
//     with the minutes watched as its progress; closing it in its last 30 minutes, or playing it to the end, marks
//     it Completed. A show's season is set to Watching with the episode being played as its progress; finishing
//     the season's last episode marks it Completed. Either kind of completion leaves a rating prompt due, which the
//     player picks up (/api/medialog/settle) and shows as a popup in Medialog's look; its rating and notes are saved
//     back to Medialog.
//
// Lilin never moves a Medialog entry backwards: a season's progress only grows, and anything already Completed there
// is left alone (watching it again doesn't start a rewatch). Medialog counts seasons the way TMDB does, and so does
// Lilin (anime included, see anime.js), so a season and episode number mean the same on both sides.
//
// Medialog side: /oauth/authorize, /api/oauth/token, /api/oauth/revoke, the /api/v1 API and /embed/user-entry.
import crypto from 'node:crypto';
import { database } from './accounts.js';
import { logWatch } from './social.js';

export const SYNC_EVERY = 3 * 3600 * 1000;
export const FINISH_WINDOW = 30 * 60;     // seconds left at which closing a film counts as having watched it
const STATE_TTL = 15 * 60 * 1000;         // how long a Connect click may take to come back
const BACKOFF = 2 * 60 * 1000;            // after a failed push, how long to leave Medialog alone
const PUSH_MINUTES = 20;                  // a film's minutes go over again once they moved this much (each update is a
                                          // line in their Medialog activity), and always when the player closes
const MAX_EPISODES = 500;
const FILM = -1;                          // the season column of a film

const db = () => database();
const fail = (status, message) => Object.assign(new Error(message), { status });
const int = (v) => (v !== null && v !== '' && Number.isSafeInteger(Number(v)) ? Number(v) : null);
const text = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]+/g, '').slice(0, max);
const TITLE_KEY = /^(movie|tv):\d{1,9}$/;
const STATUSES = ['planning', 'watching', 'dnf', 'paused', 'completed'];

// Settings (read when used, so tests and setup can change them). MEDIALOG_URL defaults to the public Medialog.
export const DEFAULT_URL = 'https://medialog.keii.dev';
export const settings = () => ({
  url: (String(process.env.MEDIALOG_URL || '').trim() || DEFAULT_URL).replace(/\/+$/, ''),
  clientId: String(process.env.MEDIALOG_CLIENT_ID || '').trim(),
  clientSecret: String(process.env.MEDIALOG_CLIENT_SECRET || '').trim(),
});
export const configured = () => { const s = settings(); return /^https?:\/\/[^/\s]+/.test(s.url) && Boolean(s.clientId && s.clientSecret); };
export const origin = () => { try { return new URL(settings().url).origin; } catch { return ''; } };

// Medialog's colour themes (its styles/themes.css): the base-50 … base-950 shades as "r,g,b", so the rating popup
// wears the same colours the person picked there.
const THEMES = {
  slate: '248,250,252 241,245,249 226,232,240 203,213,225 148,163,184 100,116,139 71,85,105 51,65,85 30,41,59 15,23,42 2,6,23',
  gray: '249,250,251 243,244,246 229,231,235 209,213,219 156,163,175 107,114,128 75,85,99 55,65,81 31,41,55 17,24,39 3,7,18',
  zinc: '250,250,250 244,244,245 228,228,231 212,212,216 161,161,170 113,113,122 82,82,91 63,63,70 39,39,42 24,24,27 9,9,11',
  neutral: '250,250,250 245,245,245 229,229,229 212,212,212 163,163,163 115,115,115 82,82,82 64,64,64 38,38,38 23,23,23 10,10,10',
  stone: '250,250,249 245,245,244 231,229,228 214,211,209 168,162,158 120,113,108 87,83,78 68,64,60 41,37,36 28,25,23 12,10,9',
  red: '254,242,242 254,226,226 254,202,202 252,165,165 248,113,113 239,68,68 220,38,38 185,28,28 153,27,27 127,29,29 69,10,10',
  orange: '255,247,237 255,237,213 254,215,170 253,186,116 251,146,60 249,115,22 234,88,12 194,65,12 154,52,18 124,45,18 67,20,7',
  amber: '255,251,235 254,243,199 253,230,138 252,211,77 251,191,36 245,158,11 217,119,6 180,83,9 146,64,14 120,53,15 69,26,3',
  yellow: '254,252,232 254,249,195 254,240,138 253,224,71 250,204,21 234,179,8 202,138,4 161,98,7 133,77,14 113,63,18 66,32,6',
  lime: '247,254,231 236,252,203 217,249,157 190,242,100 163,230,53 132,204,22 101,163,13 77,124,15 63,98,18 54,83,20 26,46,5',
  green: '240,253,244 220,252,231 187,247,208 134,239,172 74,222,128 34,197,94 22,163,74 21,128,61 22,101,52 20,83,45 5,46,22',
  emerald: '236,253,245 209,250,229 167,243,208 110,231,183 52,211,153 16,185,129 5,150,105 4,120,87 6,95,70 6,78,59 2,44,34',
  teal: '240,253,250 204,251,241 153,246,228 94,234,212 45,212,191 20,184,166 13,148,136 15,118,110 17,94,89 19,78,74 4,47,46',
  cyan: '236,254,255 207,250,254 165,243,252 103,232,249 34,211,238 6,182,212 8,145,178 14,116,144 21,94,117 22,78,99 8,51,68',
  sky: '240,249,255 224,242,254 186,230,253 125,211,252 56,189,248 14,165,233 2,132,199 3,105,161 7,89,133 12,74,110 8,47,73',
  blue: '239,246,255 219,234,254 191,219,254 147,197,253 96,165,250 59,130,246 37,99,235 29,78,216 30,64,175 30,58,138 23,37,84',
  indigo: '238,242,255 224,231,255 199,210,254 165,180,252 129,140,248 99,102,241 79,70,229 67,56,202 55,48,163 49,46,129 30,27,75',
  violet: '245,243,255 237,233,254 221,214,254 196,181,253 167,139,250 139,92,246 124,58,237 109,40,217 91,33,182 76,29,149 46,16,101',
  purple: '250,245,255 243,232,255 233,213,255 216,180,254 192,132,252 168,85,247 147,51,234 126,34,206 107,33,168 88,28,135 59,7,100',
  fuchsia: '253,244,255 250,232,255 245,208,254 240,171,252 232,121,249 217,70,239 192,38,211 162,28,175 134,25,143 112,26,117 74,4,78',
  pink: '253,242,248 252,231,243 251,207,232 249,168,212 244,114,182 236,72,153 219,39,119 190,24,93 157,23,77 131,24,67 80,7,36',
  rose: '255,241,242 255,228,230 254,205,211 253,164,175 251,113,133 244,63,94 225,29,72 190,18,60 159,18,57 136,19,55 76,5,25',
};
export const paletteOf = (theme) => THEMES[theme] || THEMES.neutral;

// The fetch Medialog is reached with (tests swap it).
let http = (...args) => globalThis.fetch(...args);
export function useFetch(fn) { http = fn || ((...args) => globalThis.fetch(...args)); }

export function initMedialog() {
  db().exec(`
    CREATE TABLE IF NOT EXISTS medialog_links (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      ml_user_id INTEGER,
      username TEXT NOT NULL,
      profile_url TEXT,
      theme TEXT,
      rating_style TEXT,
      access_token TEXT NOT NULL,
      refresh_token TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      linked_at INTEGER NOT NULL,
      synced_at INTEGER,
      error TEXT
    );
    CREATE TABLE IF NOT EXISTS medialog_entries (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title_key TEXT NOT NULL,
      season INTEGER NOT NULL,
      user_entry_id INTEGER,
      title TEXT NOT NULL DEFAULT '',
      poster TEXT,
      backdrop TEXT,
      status TEXT NOT NULL,
      progress INTEGER NOT NULL DEFAULT 0,
      length INTEGER NOT NULL DEFAULT 0,
      rating INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      watched_at INTEGER,
      updated_at INTEGER,
      pushed_at INTEGER,
      prompt INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, title_key, season)
    );
  `);
}

// ---------- the link ----------
const linkRow = (userId) => db().prepare('SELECT * FROM medialog_links WHERE user_id = ?').get(userId) || null;
export const isLinked = (userId) => userId != null && Boolean(linkRow(userId));

// What Settings and the player need: whether it's set up and linked, as whom, and how syncing goes.
export function status(userId) {
  if (!configured()) return { configured: false, linked: false };
  const l = linkRow(userId);
  if (!l) return { configured: true, linked: false, origin: origin() };
  const count = (sql) => db().prepare(sql).get(userId).n;
  return {
    configured: true, linked: true, origin: origin(), username: l.username, url: l.profile_url, syncedAt: l.synced_at, error: l.error,
    theme: l.theme || 'neutral', palette: paletteOf(l.theme), ratingStyle: l.rating_style || 'stars',
    films: count("SELECT COUNT(*) AS n FROM medialog_entries WHERE user_id = ? AND season = -1"),
    seasons: count("SELECT COUNT(*) AS n FROM medialog_entries WHERE user_id = ? AND season >= 0"),
  };
}

// Their Medialog page (Medialog's /@username), on the address Lilin knows Medialog by.
const profileUrl = (username) => (/^[A-Za-z0-9_]{1,40}$/.test(String(username || '')) ? `${origin()}/@${username}` : null);

// Pending Connect clicks: state → { userId, verifier, redirectUri, at }. Kept in memory: a restart in the middle of
// connecting just means clicking Connect again.
const pending = new Map();
const b64url = (buf) => Buffer.from(buf).toString('base64url');

// Where to send someone to connect: Medialog's consent page. redirectUri: this server's /api/medialog/callback.
export function authorizeUrl(userId, redirectUri, now = Date.now()) {
  if (!configured()) throw fail(404, 'Medialog isn’t set up on this server.');
  for (const [k, v] of pending) if (now - v.at > STATE_TTL) pending.delete(k);
  if (pending.size > 500) pending.delete(pending.keys().next().value);
  const state = b64url(crypto.randomBytes(24));
  const verifier = b64url(crypto.randomBytes(48));
  pending.set(state, { userId, verifier, redirectUri, at: now });
  const s = settings();
  const q = new URLSearchParams({ response_type: 'code', client_id: s.clientId, redirect_uri: redirectUri, state, scope: 'library',
    code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256' });
  return `${s.url}/oauth/authorize?${q}`;
}

async function tokenRequest(form) {
  const s = settings();
  let res;
  try {
    res = await http(`${s.url}/api/oauth/token`, { method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json',
        Authorization: `Basic ${Buffer.from(`${encodeURIComponent(s.clientId)}:${encodeURIComponent(s.clientSecret)}`).toString('base64')}` },
      body: new URLSearchParams(form).toString() });
  } catch { throw fail(502, 'Medialog didn’t answer. Try again in a bit.'); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    const e = fail(res.status === 401 ? 502 : 400, body.error === 'invalid_client' ? 'Medialog doesn’t recognise this server. Check MEDIALOG_CLIENT_ID and MEDIALOG_CLIENT_SECRET.' : 'Medialog didn’t accept the sign-in. Try connecting again.');
    e.oauth = body.error || `http_${res.status}`;
    throw e;
  }
  return body;
}

const saveTokens = (userId, t, now) => db().prepare('UPDATE medialog_links SET access_token = ?, refresh_token = ?, expires_at = ? WHERE user_id = ?')
  .run(t.access_token, t.refresh_token || '', now + Math.max(60, Number(t.expires_at) || Number(t.expires_in) || 3600) * 1000, userId);

// Back from Medialog with ?code&state (or ?error): swaps the code for tokens and links the account. Returns the userId
// the state belonged to. The library is read separately (sync), so this answers quickly.
export async function finishLink({ code, state, error }, { userId, now = Date.now() } = {}) {
  const p = pending.get(String(state || ''));
  if (p) pending.delete(String(state));
  if (!p || now - p.at > STATE_TTL) throw fail(400, 'That Medialog sign-in has expired. Connect again.');
  if (userId != null && p.userId !== userId) throw fail(400, 'That Medialog sign-in was started by someone else on this browser. Connect again.');
  if (error) throw fail(400, error === 'access_denied' ? 'You didn’t allow Lilin on Medialog, so nothing was connected.' : 'Medialog didn’t connect. Try again.');
  if (!code) throw fail(400, 'Medialog didn’t connect. Try again.');
  const t = await tokenRequest({ grant_type: 'authorization_code', code: String(code), redirect_uri: p.redirectUri, code_verifier: p.verifier });
  db().prepare(`INSERT INTO medialog_links (user_id, username, access_token, refresh_token, expires_at, linked_at)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, access_token = excluded.access_token,
      refresh_token = excluded.refresh_token, expires_at = excluded.expires_at, linked_at = excluded.linked_at, error = NULL`)
    .run(p.userId, text(t.user?.username, 60) || 'medialog', t.access_token, t.refresh_token || '', now + Math.max(60, Number(t.expires_in) || 3600) * 1000, now);
  try {
    const me = await api(p.userId, 'GET', '/api/v1/me');
    db().prepare('UPDATE medialog_links SET ml_user_id = ?, username = ?, profile_url = ?, theme = ?, rating_style = ? WHERE user_id = ?')
      .run(int(me.id), text(me.username, 60) || 'medialog', profileUrl(me.username),
        THEMES[me.theme] ? me.theme : 'neutral', me.ratingStyle === 'range' ? 'range' : 'stars', p.userId);
  } catch { /* the next sync fills it in */ }
  return p.userId;
}

// Disconnect: tells Medialog to forget the token, and takes out everything the link brought over (the x:ml: watch rows).
export async function unlink(userId) {
  const l = linkRow(userId);
  if (!l) return;
  db().prepare('DELETE FROM medialog_links WHERE user_id = ?').run(userId);
  db().prepare('DELETE FROM medialog_entries WHERE user_id = ?').run(userId);
  db().prepare("DELETE FROM watch_log WHERE user_id = ? AND ref LIKE 'x:ml:%'").run(userId);
  const s = settings();
  for (const token of [l.refresh_token, l.access_token].filter(Boolean)) {
    try {
      await http(`${s.url}/api/oauth/revoke`, { method: 'POST', signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${Buffer.from(`${encodeURIComponent(s.clientId)}:${encodeURIComponent(s.clientSecret)}`).toString('base64')}` },
        body: new URLSearchParams({ token }).toString() });
    } catch { /* gone from here either way; the token runs out on its own */ }
  }
}

// ---------- talking to Medialog ----------
const down = new Map(); // userId → ms until which pushes wait (Medialog didn't answer)

async function freshToken(userId, now = Date.now()) {
  const l = linkRow(userId);
  if (!l) throw fail(400, 'Connect Medialog first.');
  if (l.expires_at - now > 60_000) return l.access_token;
  return renewToken(userId, l, now);
}

async function renewToken(userId, l, now = Date.now()) {
  if (!l.refresh_token) throw signedOut(userId);
  try {
    const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: l.refresh_token });
    saveTokens(userId, t, now);
    return t.access_token;
  } catch (e) {
    if (e.oauth === 'invalid_grant') throw signedOut(userId);
    throw e;
  }
}

function signedOut(userId) {
  const message = 'Medialog signed Lilin out. Connect again.';
  db().prepare('UPDATE medialog_links SET error = ?, refresh_token = \'\', expires_at = 0 WHERE user_id = ?').run(message, userId);
  return fail(401, message);
}

// One call to Medialog's /api/v1 as this person; a refused token is refreshed once.
export async function api(userId, method, path, body) {
  const s = settings();
  const go = async (token) => {
    try {
      return await http(`${s.url}${path}`, { method, signal: AbortSignal.timeout(method === 'GET' ? 20000 : 60000),
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined });
    } catch { throw fail(502, 'Medialog didn’t answer. Try again in a bit.'); }
  };
  let res = await go(await freshToken(userId));
  if (res.status === 401) {
    const l = linkRow(userId);
    if (!l) throw fail(400, 'Connect Medialog first.');
    res = await go(await renewToken(userId, l));
    if (res.status === 401) throw signedOut(userId);
  }
  const out = await res.json().catch(() => null);
  if (!res.ok) throw fail(res.status === 404 ? 404 : 502, typeof out?.error === 'string' ? `Medialog: ${text(out.error, 200)}` : `Medialog answered ${res.status}.`);
  return out;
}

// ---------- the mirror of their Medialog library ----------
const keyOf = (e) => (e && (e.type === 'movie' || e.type === 'tv') && Number.isSafeInteger(Number(e.tmdbId)) ? `${e.type}:${Number(e.tmdbId)}` : null);
const seasonOf = (e) => (e.type === 'movie' ? FILM : int(e.season));
const ms = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : null; };

// A LibraryEntry from Medialog → the stored row. prompt and pushed_at are Lilin's own and stay.
function store(userId, e, { pushedAt = null } = {}) {
  const key = keyOf(e);
  const season = key ? seasonOf(e) : null;
  if (!key || season == null || !STATUSES.includes(e.status)) return null;
  db().prepare(`INSERT INTO medialog_entries (user_id, title_key, season, user_entry_id, title, poster, backdrop, status, progress, length, rating, notes, watched_at, updated_at, pushed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, title_key, season) DO UPDATE SET user_entry_id = excluded.user_entry_id, title = excluded.title, poster = excluded.poster,
      backdrop = excluded.backdrop, status = excluded.status, progress = excluded.progress, length = excluded.length, rating = excluded.rating,
      notes = excluded.notes, watched_at = excluded.watched_at, updated_at = excluded.updated_at, pushed_at = COALESCE(excluded.pushed_at, pushed_at)`)
    .run(userId, key, season, int(e.userEntryId), text(e.title, 300), image(e.posterPath), image(e.backdropPath), e.status,
      Math.max(0, int(e.progress) || 0), Math.max(0, int(e.length) || 0), e.rating == null ? null : Math.max(0, Math.min(100, int(e.rating) ?? 0)),
      text(e.notes, 10000), ms(e.watchedAt), ms(e.updatedAt), pushedAt);
  return entryOf(userId, key, season);
}
// Only pictures from TMDB's image server go to the browser.
const image = (u) => (/^https:\/\/image\.tmdb\.org\/t\/p\/[^\s"'<>]+$/.test(String(u || '')) && !/\/null$/.test(String(u)) ? String(u) : null);

const view = (r) => (!r ? null : { key: r.title_key, season: r.season === FILM ? null : r.season, userEntryId: r.user_entry_id, title: r.title, poster: r.poster,
  backdrop: r.backdrop, status: r.status, progress: r.progress, length: r.length, rating: r.rating, notes: r.notes, watchedAt: r.watched_at, prompt: r.prompt });
export function entryOf(userId, key, season) {
  return view(db().prepare('SELECT * FROM medialog_entries WHERE user_id = ? AND title_key = ? AND season = ?').get(userId, key, season == null ? FILM : season));
}

// Reads their whole Medialog library and brings it over. titleOf(key, fallback) → the title Lilin uses for it (the
// watch rows want the show's own name, where Medialog has "Show: Season 2"). Returns { films, episodes } added.
export async function sync(userId, { titleOf = async (key, fallback) => fallback, now = Date.now() } = {}) {
  if (!linkRow(userId)) throw fail(400, 'Connect Medialog first.');
  let lib;
  try {
    const me = await api(userId, 'GET', '/api/v1/me').catch(() => null);
    if (me) db().prepare('UPDATE medialog_links SET username = ?, profile_url = COALESCE(?, profile_url), theme = ?, rating_style = ? WHERE user_id = ?')
      .run(text(me.username, 60) || 'medialog', profileUrl(me.username), THEMES[me.theme] ? me.theme : 'neutral', me.ratingStyle === 'range' ? 'range' : 'stars', userId);
    lib = await api(userId, 'GET', '/api/v1/library');
  } catch (e) {
    if (linkRow(userId)) db().prepare('UPDATE medialog_links SET error = ?, synced_at = ? WHERE user_id = ?').run(e.message, now, userId);
    throw e;
  }
  const entries = (Array.isArray(lib?.entries) ? lib.entries : []).filter((e) => keyOf(e) && seasonOf(e) != null);
  const before = new Map(db().prepare('SELECT title_key, season, updated_at, pushed_at FROM medialog_entries WHERE user_id = ?').all(userId).map((r) => [`${r.title_key}|${r.season}`, r]));
  const seen = new Set();
  db().exec('BEGIN');
  try {
    for (const e of entries) { store(userId, e); seen.add(`${keyOf(e)}|${seasonOf(e)}`); }
    for (const id of before.keys()) if (!seen.has(id)) {
      const [key, season] = [id.slice(0, id.lastIndexOf('|')), Number(id.slice(id.lastIndexOf('|') + 1))];
      db().prepare('DELETE FROM medialog_entries WHERE user_id = ? AND title_key = ? AND season = ?').run(userId, key, season);
    }
    db().exec('COMMIT');
  } catch (e) { db().exec('ROLLBACK'); throw e; }

  // Bring over what changed on Medialog since the last time (everything, the first time). A change Lilin made itself
  // (updated at about the time Lilin pushed it) has nothing new in it.
  const changed = entries.filter((e) => {
    const was = before.get(`${keyOf(e)}|${seasonOf(e)}`);
    const at = ms(e.updatedAt);
    if (!was) return true;
    if (at == null || at === was.updated_at) return false;
    return !(was.pushed_at && Math.abs(at - was.pushed_at) < 120_000);
  });
  const added = await bringOver(userId, changed, { titleOf, now });
  db().prepare('UPDATE medialog_links SET synced_at = ?, error = NULL WHERE user_id = ?').run(now, userId);
  return added;
}

// Watched films and ticked-off episodes, as finished zero-time watch rows dated when Medialog says (so Wrapped's
// hours don't change). Only what Lilin doesn't already count as watched.
async function bringOver(userId, entries, { titleOf, now }) {
  const done = new Set(db().prepare(`SELECT DISTINCT title_key, season, episode FROM watch_log WHERE user_id = ? AND finished = 1 AND title_key IS NOT NULL`)
    .all(userId).map((r) => (r.title_key.startsWith('movie:') ? r.title_key : `${r.title_key}|${r.season}|${r.episode}`)));
  const titles = new Map();
  const nameOf = async (key, fallback) => {
    if (!titles.has(key)) titles.set(key, await titleOf(key, fallback).catch(() => fallback));
    return text(titles.get(key) || fallback, 200) || key;
  };
  let films = 0, episodes = 0;
  for (const e of entries) {
    const key = keyOf(e);
    const when = Math.min(now, ms(e.watchedAt) || ms(e.updatedAt) || now);
    if (e.type === 'movie') {
      if (e.status !== 'completed' || done.has(key)) continue;
      logWatch(userId, { ref: `x:ml:${key}`, about: { titleKey: key, title: await nameOf(key, e.title) }, watched: 0, finished: true, now: when });
      done.add(key); films++;
      continue;
    }
    const season = int(e.season);
    const upTo = Math.min(MAX_EPISODES, e.status === 'completed' ? Math.max(int(e.length) || 0, int(e.progress) || 0) : int(e.progress) || 0);
    if (season == null || upTo < 1) continue;
    const show = e.title.replace(/:\s*(Season \d+|Specials)$/i, '');
    for (let ep = 1; ep <= upTo; ep++) {
      if (done.has(`${key}|${season}|${ep}`)) continue;
      // a millisecond apart in episode order, so the last one counts as the last finished (Up next goes by it)
      logWatch(userId, { ref: `x:ml:${key}:${season}:${ep}`, about: { titleKey: key, title: await nameOf(key, show), season, episode: ep }, watched: 0, finished: true, now: when - upTo + ep });
      done.add(`${key}|${season}|${ep}`); episodes++;
    }
  }
  return { films, episodes };
}

export async function syncRound({ titleOf, now = Date.now() } = {}) {
  if (!configured()) return;
  for (const l of db().prepare('SELECT user_id, synced_at, error FROM medialog_links').all()) {
    if (l.synced_at && now - l.synced_at < SYNC_EVERY) continue;
    if (/Connect again/.test(l.error || '') && l.synced_at && now - l.synced_at < 24 * 3600 * 1000) continue; // signed out: once a day
    try { await sync(l.user_id, { titleOf, now }); } catch { /* kept as the link's error; tried again next round */ }
  }
}

// ---------- Lilin → Medialog ----------
// One update per entry at a time, in order, so a late "watching" can't land after "completed".
const queues = new Map();
function queued(id, fn) {
  const prev = queues.get(id) || Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  queues.set(id, tail);
  tail.then(() => { if (queues.get(id) === tail) queues.delete(id); });
  return run;
}

async function push(userId, key, season, body, now = Date.now()) {
  const [type, id] = key.split(':');
  const out = await api(userId, 'POST', '/api/v1/entry', { type, tmdbId: Number(id), ...(type === 'tv' ? { season } : {}), ...body });
  return out?.entry ? store(userId, out.entry, { pushedAt: now }) : entryOf(userId, key, season);
}

// What playing something here means for Medialog. about: the player's { titleKey, season, episode }. time/duration in
// seconds; finished: it was watched to the end (the player sends time null then; an episode autoplay started while
// nobody touched anything doesn't count, the same as for Lilin's own Up next); closing: the last save as the player
// closes. Returns the entry after the update, or null when there's nothing to do (not linked, not a TMDB title,
// Medialog down).
const missing = new Map(); // `${userId}|${key}|${season}` → ms until which a title Medialog couldn't find isn't asked for again
export function track(userId, about, { time = null, duration = null, finished = false, closing = false, now = Date.now() } = {}) {
  if (!configured() || !isLinked(userId) || !about || !TITLE_KEY.test(String(about.titleKey || ''))) return Promise.resolve(null);
  if (time == null && !finished) return Promise.resolve(null);
  const key = String(about.titleKey);
  const film = key.startsWith('movie:');
  const season = film ? FILM : int(about.season);
  const episode = film ? null : int(about.episode);
  if (!film && (season == null || season < 0 || episode == null || episode < 1)) return Promise.resolve(null);
  if (linkRow(userId)?.error && /Connect again/.test(linkRow(userId).error)) return Promise.resolve(null);
  if ((down.get(userId) || 0) > now) return Promise.resolve(null);
  const id = `${userId}|${key}|${season}`;
  if ((missing.get(id) || 0) > now) return Promise.resolve(null);
  const t = Number(time), d = Number(duration);
  return queued(id, async () => {
    try {
      let cur = entryOf(userId, key, film ? null : season);
      if (cur?.status === 'completed') return cur; // never backwards, no automatic rewatches
      if (film) {
        const left = d - t;
        const done = finished || (closing && t > 60 && d > 0 && Number.isFinite(left) && left <= FINISH_WINDOW);
        if (done) {
          // Completed with the progress bar full: Medialog doesn't fill it in for a status change, so the running time
          // goes along (once known; a film new to Medialog learns it from the first answer).
          let next = await push(userId, key, FILM, cur?.length ? { status: 'completed', progress: cur.length } : { status: 'completed' }, now);
          if (next?.length && next.progress < next.length) next = await push(userId, key, FILM, { progress: next.length }, now);
          return completed(userId, next, cur);
        }
        if (!(t >= 60)) return cur; // opened, not watched yet
        if (!cur || cur.status !== 'watching') cur = await push(userId, key, FILM, { status: 'watching' }, now);
        if (!cur || cur.status === 'completed') return completed(userId, cur, null);
        // minutes watched, kept under the running time (Medialog completes a film whose progress reaches it)
        const minutes = Math.max(0, Math.min(Math.floor(t / 60), cur.length ? cur.length - 1 : Infinity));
        if (minutes > cur.progress && (minutes - cur.progress >= PUSH_MINUTES || closing)) cur = await push(userId, key, FILM, { progress: minutes }, now);
        return cur;
      }
      const ended = finished;
      if (!cur || cur.status !== 'watching') {
        const before = cur;
        cur = await push(userId, key, season, { status: 'watching' }, now);
        if (cur?.status === 'completed') return completed(userId, cur, before);
      }
      if (!cur) return null;
      if (ended) {
        // the episode just finished: progress is at least that episode; Medialog completes the season when it reaches
        // the last one (it re-reads the season from TMDB first when the episode is past what it knew)
        const p = Math.max(cur.progress, episode);
        if (p === cur.progress) return cur;
        const before = cur;
        cur = await push(userId, key, season, { progress: p }, now); // Medialog completes the season itself at its length
        return cur?.status === 'completed' ? completed(userId, cur, before) : cur;
      }
      // playing an episode: progress is that episode, but under the season's length until it's finished
      const p = Math.max(cur.progress, cur.length ? Math.min(episode, cur.length - 1) : episode);
      if (p > cur.progress) cur = await push(userId, key, season, { progress: p }, now);
      return cur;
    } catch (e) {
      if (e.status === 404) { missing.set(id, now + 6 * 3600 * 1000); if (missing.size > 2000) missing.delete(missing.keys().next().value); }
      else down.set(userId, now + BACKOFF);
      const l = linkRow(userId);
      if (l && !/Connect again/.test(l.error || '')) db().prepare('UPDATE medialog_links SET error = ? WHERE user_id = ?').run(e.message, userId);
      return null;
    }
  });
}

// Lilin completed it just now: the rating popup is due (once).
function completed(userId, entry, before) {
  if (entry?.status === 'completed' && before?.status !== 'completed') {
    db().prepare('UPDATE medialog_entries SET prompt = 1 WHERE user_id = ? AND title_key = ? AND season = ?').run(userId, entry.key, entry.season == null ? FILM : entry.season);
    return { ...entry, prompt: 1 };
  }
  return entry;
}

// The player, after a video ends or closes: runs the same update as the progress saves (and waits for it), then hands
// over the rating prompt if one is due. Returns { prompt: { … } | null }.
export async function settle(userId, about, opts = {}) {
  await track(userId, about, opts);
  if (!isLinked(userId) || !TITLE_KEY.test(String(about?.titleKey || ''))) return { prompt: null };
  const key = String(about.titleKey);
  const season = key.startsWith('movie:') ? FILM : int(about.season);
  if (season == null) return { prompt: null };
  // wait for anything still queued for this entry (a progress save that came just before)
  await (queues.get(`${userId}|${key}|${season}`) || Promise.resolve());
  const r = db().prepare('SELECT * FROM medialog_entries WHERE user_id = ? AND title_key = ? AND season = ? AND prompt = 1').get(userId, key, season);
  if (!r) return { prompt: null };
  db().prepare('UPDATE medialog_entries SET prompt = 2 WHERE user_id = ? AND title_key = ? AND season = ?').run(userId, key, season);
  return { prompt: promptOf(userId, view(r)) };
}

function promptOf(userId, e) {
  const l = linkRow(userId);
  return { ...e, prompt: undefined, username: l?.username || '', palette: paletteOf(l?.theme), ratingStyle: l?.rating_style || 'stars' };
}

// Rating (0-100, or null to leave it) and notes from the popup → Medialog.
export async function review(userId, { key, season, rating, notes }) {
  if (!TITLE_KEY.test(String(key || ''))) throw fail(400, 'Which film or show?');
  const film = String(key).startsWith('movie:');
  const s = film ? FILM : int(season);
  if (!film && (s == null || s < 0)) throw fail(400, 'Which season?');
  const body = {};
  if (rating != null) {
    const r = Math.round(Number(rating));
    if (!Number.isFinite(r) || r < 0 || r > 100) throw fail(400, 'Pick a rating from 0 to 5.');
    body.rating = r;
  }
  if (notes != null) body.notes = text(notes, 10000);
  return queued(`${userId}|${key}|${s}`, () => push(userId, String(key), s, body));
}

// The Medialog entry editor for one title (its /embed/user-entry page, signed in for a short while) → { url }.
export async function embed(userId, { key, season }) {
  if (!TITLE_KEY.test(String(key || ''))) throw fail(400, 'Which film or show?');
  const film = String(key).startsWith('movie:');
  const s = film ? null : int(season);
  if (!film && (s == null || s < 0)) throw fail(400, 'Which season?');
  const [type, id] = String(key).split(':');
  const out = await api(userId, 'POST', '/api/v1/embed', { type, tmdbId: Number(id), ...(film ? {} : { season: s }) });
  // Medialog builds the address from the request it got, which behind a proxy can be its inside one: the page and its
  // ticket are kept, on the address Lilin knows Medialog by (the one the player's frame checks messages against).
  let page;
  try { page = new URL(String(out?.url || '')); } catch { page = null; }
  if (!page || page.pathname !== '/embed/user-entry' || !page.searchParams.get('ticket')) throw fail(502, 'Medialog sent an unexpected address.');
  return { url: `${origin()}${page.pathname}?${new URLSearchParams({ ticket: page.searchParams.get('ticket') })}` };
}

// After the editor closes: read that entry back, so Lilin's copy matches what was changed there.
export async function reload(userId, { key, season }) {
  if (!TITLE_KEY.test(String(key || ''))) throw fail(400, 'Which film or show?');
  const film = String(key).startsWith('movie:');
  const s = film ? FILM : int(season);
  if (s == null) throw fail(400, 'Which season?');
  const [type, id] = String(key).split(':');
  const out = await api(userId, 'GET', `/api/v1/entry?${new URLSearchParams({ type, tmdbId: id, ...(film ? {} : { season: String(s) }) })}`);
  if (out?.entry) return store(userId, out.entry);
  db().prepare('DELETE FROM medialog_entries WHERE user_id = ? AND title_key = ? AND season = ?').run(userId, String(key), s);
  return null;
}
