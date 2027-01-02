// Accounts: everyone who signs in through Cloudflare Access gets their own Lilin (their library,
// watch progress, colours and preferences) with no extra login. The email Cloudflare adds to each
// request (Cf-Access-Authenticated-User-Email) is the account. Visits through the server's local
// address carry no email and share one "Home network" account.
//
// Stored in SQLite (.lilin.db, Node's built-in node:sqlite, so still no dependencies):
//   users     one row per person, with their settings as JSON
//   library   what's in each person's library: a video (by media key) and when it was added
//             (expires_at, extensions and users.keep are left over from the old countdown; unused)
//   torrents  who started each download, so its files land in their library when it finishes
//   media     videos Lilin tracks; one that nobody has in their library any more is deleted
//   progress  where each person stopped watching, so it resumes on any of their devices
//   meta      server-wide settings (the owner's part of the Settings tab) and migration flags
//   ratings, watch_log, watch_company, watch_parties  thumbs, watch time and planned watch parties
//             (see social.js; watch_log keeps watch time after progress rows are deleted)
//
// Shared libraries (library_shares): people the owner puts in one group see and manage one library
// together. Rows stay per person (who added it); every read merges the group's rows,
// and removing acts on the whole group. Watch progress stays personal.
//
// A video is one file on disk however many people have it: "Add to my library" adds a row, never a
// copy. Its media key is its path inside MEDIA_DIR without the extension, lower case, so the MP4
// copy the converter makes and the original count as the same video.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { newUuid, uuidOf, isAccountId } from './account-ids.js';

// node:sqlite still prints an "experimental" warning on load; that one line is noise in the log.
const emitWarning = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/.test(String(w?.message || w)) ? undefined : emitWarning.call(process, w, ...rest));
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
process.emitWarning = emitWarning;

const HOME = 'home';

// Server-wide rules, changed by the owner in Settings.
const SERVER_DEFAULTS = {
  membersCanDownload: true, // new people may start downloads
  defaultTheme: 'lilin',
};

// Per-person preferences (Settings tab).
// Lilin experiences: same app, another look (public/skins/KEY.css + .js; 'phase' = PHASE LOCK, the default)
export const SKINS = ['phase', 'classic', 'cinema', 'videostore', 'magazine', 'compact'];
const USER_DEFAULTS = { theme: null, language: '', subLang: '', quality: 'all', downloadProfile: '', maxSize: 0, audioLang: '', dubbed: [], startView: 'discover', librarySort: 'watched', seenUpdate: '', skipIntro: 'button', skipFiller: 'play', stillWatching: 3, taste: null, home: null,
  skin: '', skinTip: false, // experiences: the look they picked (public/skins), and whether the banner about it is done
  tvAnime: 'auto', // the TV app's Anime tab: 'auto' (there once they watch anime), 'on', or 'off' (no tab, and no anime in the TV's other rows)
  spoilers: 'off', recap: true, // spoilers: hide later episodes (spoilers.js); previously: the "Last time" card (previously.js)
  pushDownload: true, pushMyList: true, pushEpisode: true, pushWatch: true, pushAgent: true, pushUpdate: true, pushIdea: true,
  shareLiveActivity: true, shareTitleActivity: true, listWatchRooms: true,
  pushFriend: true, pushShare: true, pushComment: true, pushChapter: true }; // which notifications they get (push.js)
USER_DEFAULTS.pushPact = true; // together: watch-along pacts (pacts.js)
// Settings → Downloads. quality is the resolution chosen before profiles existed: it maps to a profile until one is chosen.
const DOWNLOAD_PROFILES = ['save', 'balanced', 'best'];
const MAX_SIZES = [0, 1, 2, 4, 8, 15, 30, 60]; // GB per film or episode; 0 = no limit
const QUALITIES = ['all', '2160p', '1440p', '1080p', '720p'];
const START_VIEWS = ['discover', 'live', 'library', 'downloads', 'you']; // 'downloads' = Library › Downloads (older choice)
const LIBRARY_SORTS = ['watched', 'newest', 'title']; // watched = Recently watched (the default)
const SKIP_INTRO = ['button', 'auto']; // Skip intro: offer a button, or skip on its own
const SKIP_FILLER = ['play', 'skip']; // filler: Up next plays anime filler, or passes over it (filler.js)
const SPOILERS = ['on', 'titles', 'off']; // spoilers: later episodes' pictures and descriptions hidden, their names too, or nothing
const TV_ANIME = ['auto', 'on', 'off'];
const STILL_WATCHING = [2, 3, 4, 0]; // doze: ask "Still watching?" after this many autoplayed episodes nobody touched; 0 = never (doze.js)
const HEX = /^#[0-9a-f]{6}$/i;
const THEME_KEYS = ['bg', 'surface', 'text', 'accent'];

let db = null;
let admins = [];
let notesEmails = []; // NOTES_EMAILS: owners who may use Notes; empty = every owner
let clipsEmails = []; // CLIPS_EMAILS: owners who may see clips; empty = every owner
let mediaDir = null;
const lastTouch = new Map(); // user id -> last time last_seen was written

const httpError = (status, message) => Object.assign(new Error(message), { status });

export function initAccounts({ dataDir, adminEmails, notesEmails: notes = [], clipsEmails: clips = [], mediaDir: dir }) {
  admins = adminEmails.map((e) => e.toLowerCase());
  notesEmails = notes.map((e) => e.toLowerCase());
  clipsEmails = clips.map((e) => e.toLowerCase());
  mediaDir = dir;
  avatarDir = path.join(dataDir, '.lilin-avatars');
  db = new DatabaseSync(path.join(dataDir, '.lilin.db'));
  // Other connections and a draining worker may be committing at the same time. Allow a
  // brief overlap, but keep the wait small because this connection runs on the HTTP thread.
  db.exec(`
    PRAGMA busy_timeout = 150;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT,
      can_download INTEGER NOT NULL DEFAULT 1,
      keep INTEGER NOT NULL DEFAULT 0,
      settings TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      last_seen INTEGER
    );
    CREATE TABLE IF NOT EXISTS library (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      media_key TEXT NOT NULL,
      source TEXT NOT NULL,
      added_at INTEGER NOT NULL,
      expires_at INTEGER,
      extensions INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, media_key)
    );
    CREATE INDEX IF NOT EXISTS library_key ON library(media_key);
    CREATE INDEX IF NOT EXISTS library_expiry ON library(expires_at);
    CREATE TABLE IF NOT EXISTS torrents (
      hash TEXT PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      name TEXT,
      added_at INTEGER NOT NULL,
      claimed_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS torrent_requests (
      hash TEXT NOT NULL REFERENCES torrents(hash) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      claimed_at INTEGER,
      PRIMARY KEY (hash, user_id)
    );
    CREATE TABLE IF NOT EXISTS media (
      key TEXT PRIMARY KEY,
      state TEXT NOT NULL DEFAULT 'tracked',
      first_seen INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS progress (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ref TEXT NOT NULL,
      position REAL NOT NULL,
      duration REAL NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, ref)
    );
    CREATE TABLE IF NOT EXISTS continue_hidden (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (user_id, key)
    );
    CREATE TABLE IF NOT EXISTS recent_searches (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('q', 't')),
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (user_id, kind, key)
    );
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ratings (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title_key TEXT NOT NULL,
      value INTEGER NOT NULL CHECK (value IN (-1, 1)),
      title TEXT,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, title_key)
    );
    CREATE INDEX IF NOT EXISTS ratings_title ON ratings(title_key);
    CREATE TABLE IF NOT EXISTS watch_log (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      ref TEXT NOT NULL,
      title_key TEXT,
      title TEXT NOT NULL,
      season INTEGER,
      episode INTEGER,
      seconds REAL NOT NULL DEFAULT 0,
      together REAL NOT NULL DEFAULT 0,
      finished INTEGER NOT NULL DEFAULT 0,
      first_at INTEGER NOT NULL,
      last_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, day, ref)
    );
    CREATE INDEX IF NOT EXISTS watch_log_title ON watch_log(title_key, day);
    CREATE TABLE IF NOT EXISTS watch_company (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      other_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      seconds REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, other_id, day)
    );
    CREATE TABLE IF NOT EXISTS watch_parties (
      token TEXT PRIMARY KEY,
      creator INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      media TEXT NOT NULL,
      starts_at INTEGER NOT NULL,
      people TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS library_shares (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      group_id INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS library_shares_group ON library_shares(group_id);
  `);
  // Added later: may this person make invite links (the owner switches it on per person).
  if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'can_invite'").get()) {
    db.exec('ALTER TABLE users ADD COLUMN can_invite INTEGER NOT NULL DEFAULT 0');
  }
  // friends: Restrict (owner sets it in People): no social features apart from Watch Together, links only.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'restricted'").get()) {
    db.exec('ALTER TABLE users ADD COLUMN restricted INTEGER NOT NULL DEFAULT 0');
  }
  // Added later: may this person see the Activity tab (read-only; the owner switches it on per person).
  if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'can_see_activity'").get()) {
    db.exec('ALTER TABLE users ADD COLUMN can_see_activity INTEGER NOT NULL DEFAULT 0');
  }
  // Added later: no "ask to invite a friend" for this person, nor for anyone who joins through them (joinedWith below).
  if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'no_invite_asks'").get()) {
    db.exec('ALTER TABLE users ADD COLUMN no_invite_asks INTEGER NOT NULL DEFAULT 0');
  }
  // Which owner made an invite link (a member's link says so itself: `by` in invites.js).
  db.exec('CREATE TABLE IF NOT EXISTS invite_makers (invite_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL)');
  // Added later: every account has a UUID (account-ids.js). Username accounts are known by it, so their
  // username can change without touching sessions or Cloudflare; email accounts get one ready for the switch.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'uuid'").get()) {
    db.exec('ALTER TABLE users ADD COLUMN uuid TEXT');
  }
  for (const r of db.prepare('SELECT id, email FROM users WHERE uuid IS NULL').all()) {
    db.prepare('UPDATE users SET uuid = ? WHERE id = ?').run(uuidOf(r.email) || newUuid(), r.id);
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_uuid ON users(uuid)');
  // Added later: when the episode was finished. last_at keeps moving when you rewatch part of it the same day,
  // so it can't tell "finished" from "started again" (old rows: null, last_at stands in).
  if (!db.prepare("SELECT 1 FROM pragma_table_info('watch_log') WHERE name = 'finished_at'").get()) {
    db.exec('ALTER TABLE watch_log ADD COLUMN finished_at INTEGER');
  }
  // queue: Shuffle. A shuffled episode counts as watched but never moves the show's place back (social.js
  // lastFinished), and one left partway isn't the show's Continue watching card (progress.loose).
  if (!db.prepare("SELECT 1 FROM pragma_table_info('watch_log') WHERE name = 'shuffled'").get()) {
    db.exec('ALTER TABLE watch_log ADD COLUMN shuffled INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare("SELECT 1 FROM pragma_table_info('progress') WHERE name = 'loose'").get()) {
    db.exec('ALTER TABLE progress ADD COLUMN loose INTEGER NOT NULL DEFAULT 0');
  }
}
// The open database, for modules that keep their own tables here (social.js).
export const database = () => db;

// ---------- meta ----------
const metaGet = (key) => db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
const metaSet = (key, value) => db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
export const migrated = () => metaGet('migrated') === '1';
export const setMigrated = () => metaSet('migrated', '1');

export function serverSettings() {
  let saved = {};
  try { saved = JSON.parse(metaGet('settings') || '{}'); } catch { /* defaults */ }
  delete saved.retentionDays; delete saved.extendDays; delete saved.maxExtensions; // the old countdown's
  return { ...SERVER_DEFAULTS, ...saved };
}

export function updateServerSettings(patch) {
  const next = serverSettings();
  if ('membersCanDownload' in patch) next.membersCanDownload = Boolean(patch.membersCanDownload);
  // Live TV's name (empty: LIVE_TV_NAME from .env, else "Lilin TV").
  if ('liveName' in patch) {
    const v = String(patch.liveName ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (v.length > 30) throw httpError(400, 'Keep the name under 30 characters.');
    next.liveName = v;
  }
  if ('defaultTheme' in patch) {
    if (typeof patch.defaultTheme !== 'string' || !/^[a-z-]{1,20}$/.test(patch.defaultTheme)) throw httpError(400, 'Unknown theme.');
    next.defaultTheme = patch.defaultTheme;
  }
  metaSet('settings', JSON.stringify(next));
  return next;
}
export const choices = () => ({});

// ---------- users ----------
const emailOf = (req) => String(req.headers['cf-access-authenticated-user-email'] || '').trim().toLowerCase() || HOME;
// A username account's identity is an id, not a name: its @username stands in until it picks a name.
const handleOfIdentity = (identity) => { try { return db?.prepare('SELECT p.handle FROM profiles p JOIN users u ON u.id = p.user_id WHERE u.email = ?').get(String(identity).toLowerCase())?.handle || null; } catch { return null; } };
const fallbackName = (identity) => (identity === HOME || identity === 'Home network' ? 'Home network'
  : isAccountId(identity) ? handleOfIdentity(identity) || 'Lilin member' : String(identity).split('@')[0]);

// ---------- profile pictures ----------
// One small square image per person (the browser crops and shrinks it to 256 px before upload), kept
// as .lilin-avatars/<id>.<ext>. settings.avatar holds the upload time, which versions the URL, so
// browsers can cache a picture forever and still see a new one at once.
let avatarDir = null;
const AVATAR_MAX = 600 * 1024;
const AVATAR_TYPES = { webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png' };
const avatarUrl = (id, version) => (Number.isSafeInteger(version) && version > 0 ? `/api/avatar/${id}?v=${version.toString(36)}` : null);
export function imageKind(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) return 'png';
  return null;
}
export function avatarFile(id) {
  if (!avatarDir || !Number.isSafeInteger(Number(id))) return null;
  for (const [ext, type] of Object.entries(AVATAR_TYPES)) {
    const file = path.join(avatarDir, `${Number(id)}.${ext}`);
    if (fs.existsSync(file)) return { file, type };
  }
  return null;
}
// image: a Buffer to set, null to remove. Returns the updated person.
export function setAvatar(id, image) {
  const user = userById(id);
  if (!user) throw httpError(404, 'No such person.');
  const kind = image == null ? null : imageKind(image);
  if (image != null && !kind) throw httpError(415, 'Use a JPEG, PNG or WebP picture.');
  if (image != null && image.length > AVATAR_MAX) throw httpError(413, 'That picture is too large.');
  fs.mkdirSync(avatarDir, { recursive: true });
  for (const ext of Object.keys(AVATAR_TYPES)) fs.rmSync(path.join(avatarDir, `${user.id}.${ext}`), { force: true });
  const row = db.prepare('SELECT settings FROM users WHERE id = ?').get(user.id);
  let settings = {};
  try { settings = JSON.parse(row?.settings || '{}'); } catch { /* start over */ }
  if (kind) {
    const file = path.join(avatarDir, `${user.id}.${kind}`);
    fs.writeFileSync(`${file}.tmp`, image);
    fs.renameSync(`${file}.tmp`, file);
    settings.avatar = Math.max(Date.now(), (settings.avatar || 0) + 1);
  } else delete settings.avatar;
  db.prepare('UPDATE users SET settings = ? WHERE id = ?').run(JSON.stringify(settings), user.id);
  return userById(user.id);
}
// The picture for the email an old log entry carries (Activity), without creating an account.
export function avatarForEmail(identity) {
  const raw = String(identity || '').trim();
  const key = raw === 'Home network' ? HOME : raw.toLowerCase();
  const r = db?.prepare('SELECT id, settings FROM users WHERE email = ?').get(key);
  if (!r) return null;
  try { return avatarUrl(r.id, JSON.parse(r.settings || '{}').avatar); } catch { return null; }
}

// One source for person labels. Looking up an old log entry must never create an account.
// The account id behind an activity identity (email, or "Home network"), so Activity can open profiles.
export function idForEmail(identity) {
  const raw = String(identity || '').trim();
  const key = raw === 'Home network' ? HOME : raw.toLowerCase();
  return db?.prepare('SELECT id FROM users WHERE email = ?').get(key)?.id ?? null;
}

export function displayNameFor(identity) {
  const raw = String(identity || '').trim();
  const key = raw === 'Home network' ? HOME : raw.toLowerCase();
  return db?.prepare('SELECT name FROM users WHERE email = ?').get(key)?.name || fallbackName(raw);
}

function rowToUser(r) {
  let settings = {};
  try { settings = JSON.parse(r.settings || '{}'); } catch { /* defaults */ }
  const isOwner = admins.includes(r.email);
  return {
    id: r.id,
    email: r.email,
    name: r.name || fallbackName(r.email),
    avatar: avatarUrl(r.id, settings.avatar),
    isOwner,
    // the owner can always download; others as the owner allows
    canDownload: isOwner || Boolean(r.can_download),
    // the owner can always invite; others only once the owner allows it
    canInvite: isOwner || Boolean(r.can_invite),
    canAskInvite: isOwner || !r.no_invite_asks, // may ask the owners for an invite link (invite-requests.js)
    restricted: !isOwner && Boolean(r.restricted), // friends: the owner is never restricted
    // the owner always sees Activity; others only once the owner allows it
    canSeeActivity: isOwner || Boolean(r.can_see_activity),
    // Notes: owners only, and only those in NOTES_EMAILS when it is set
    canSeeNotes: isOwner && (!notesEmails.length || notesEmails.includes(r.email)),
    // Clips: the same rule with CLIPS_EMAILS
    canSeeClips: isOwner && (!clipsEmails.length || clipsEmails.includes(r.email)),
    settings: { ...USER_DEFAULTS, ...settings },
    createdAt: r.created_at,
    lastSeen: r.last_seen,
  };
}

function ensureUser(email, lastSeen = Date.now()) {
  let row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!row) {
    const canDownload = admins.includes(email) || serverSettings().membersCanDownload;
    db.prepare('INSERT OR IGNORE INTO users (email, uuid, can_download, created_at, last_seen) VALUES (?, ?, ?, ?, ?)')
      .run(email, uuidOf(email) || newUuid(), canDownload ? 1 : 0, Date.now(), lastSeen);
    row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  }
  return rowToUser(row);
}

// The account behind an identity, made now if it doesn't exist yet (a new username account, before its first visit).
export const accountFor = (identity) => ensureUser(String(identity).trim().toLowerCase(), null);
export const uuidForUser = (id) => db.prepare('SELECT uuid FROM users WHERE id = ?').get(id)?.uuid || null;
// Someone switched to a username: owner, Notes and clips rights follow them to their new identity.
export function replaceOwnerIdentity(previous, next) {
  admins = admins.map((e) => (e === previous ? next : e));
  notesEmails = notesEmails.map((e) => (e === previous ? next : e));
  clipsEmails = clipsEmails.map((e) => (e === previous ? next : e));
}

// The person making this request (created on their first visit).
export function userFor(req) {
  // View as (view-as.js): an owner looking at Lilin as this person. Read only: no visit is noted, no account is
  // made, and the request never carries owner rights (the person may be an owner who allowed it).
  if (req.viewAs) {
    const viewed = userById(req.viewAs.targetId);
    if (!viewed) throw httpError(404, 'No such person.');
    return { ...viewed, isOwner: false, canSeeNotes: false, canSeeClips: false };
  }
  const user = ensureUser(emailOf(req));
  if (Date.now() - (lastTouch.get(user.id) || 0) > 60000) {
    lastTouch.set(user.id, Date.now());
    db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(Date.now(), user.id);
  }
  return user;
}

// friends: restricted people have no social features apart from Watch Together, and share by links only.
export const isRestricted = (user) => Boolean(user && !user.isOwner && user.restricted);
// The ids of everyone restricted (one query, for filtering lists of people).
export function restrictedIds() {
  if (!db) return new Set();
  return new Set(db.prepare('SELECT id, email FROM users WHERE restricted = 1').all().filter((r) => !admins.includes(r.email)).map((r) => r.id));
}

// Shared title pages and Popular shelves can show names and faces beside activity. Everyone (true, the default), only
// friends ('friends') or nobody (false): who stays unnamed there for this viewer. friendIds: the viewer's friends.
export function privateTitleActivityIds(viewerId = null, friendIds = []) {
  const seen = new Set([viewerId, ...friendIds]);
  return new Set(db.prepare("SELECT id, json_extract(settings, '$.shareTitleActivity') AS v FROM users WHERE json_extract(settings, '$.shareTitleActivity') IN (0, 'friends')").all()
    .filter((r) => r.v !== 'friends' || !seen.has(r.id)).map((r) => r.id));
}

// The server's owner (first of ADMIN_EMAILS): files added outside Lilin go in their library.
export const ownerUser = () => (admins[0] ? ensureUser(admins[0]) : null);

export function userById(id) {
  const r = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  return r ? rowToUser(r) : null;
}

// The access list may include people who have not visited yet. Reserve their account without
// marking a visit; their email, permissions and settings remain the account identity.
export function renameUser(email, name, previousName) {
  if (typeof email !== 'string' || !email.includes('@')) throw httpError(400, 'Choose a person from the access list.');
  email = email.trim().toLowerCase();
  if (typeof name !== 'string' || /[\u0000-\u001f\u007f]/.test(name)) throw httpError(400, 'Enter a name on one line.');
  name = name.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 40) throw httpError(400, 'Enter a name between 1 and 40 characters.');
  if (typeof previousName !== 'string') throw httpError(400, 'The previous name is required.');
  if (displayNameFor(email) !== previousName) throw httpError(409, 'This name changed elsewhere. Reload the page before renaming it.');
  const user = ensureUser(email, null);
  db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, user.id);
  return userById(user.id);
}

// House tool keys ('house/pulse', 'channels'): known shape only, no repeats, at most 24.
function cleanHouseTools(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map(String).filter((k) => /^(house\/[a-z-]{1,24}|channels)$/.test(k)))].slice(0, 24);
}

export function updateMe(user, patch) {
  const s = { ...user.settings };
  let name = null;
  if ('name' in patch) {
    name = String(patch.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  }
  if ('theme' in patch) s.theme = cleanTheme(patch.theme);
  if ('skin' in patch) s.skin = SKINS.includes(patch.skin) ? patch.skin : '';
  if ('skinTip' in patch) s.skinTip = Boolean(patch.skinTip);
  if ('language' in patch) s.language = ['en', 'sv'].includes(patch.language) ? patch.language : '';
  if ('subLang' in patch) s.subLang = /^[a-z]{2,3}(-[a-z]{2})?$/.test(String(patch.subLang)) ? String(patch.subLang) : '';
  if ('quality' in patch && QUALITIES.includes(patch.quality)) s.quality = patch.quality;
  if ('downloadProfile' in patch && DOWNLOAD_PROFILES.includes(patch.downloadProfile)) {
    s.downloadProfile = patch.downloadProfile;
    if (!('quality' in patch)) s.quality = 'all'; // the chosen profile replaces an older fixed resolution
  }
  if ('maxSize' in patch && MAX_SIZES.includes(Number(patch.maxSize))) s.maxSize = Number(patch.maxSize);
  if ('audioLang' in patch) s.audioLang = /^[a-z]{2,3}$/.test(String(patch.audioLang)) ? String(patch.audioLang) : '';
  // Anime this person asked to hear dubbed ("tv:123"): the player starts on the English track.
  if (Array.isArray(patch.dubbed)) s.dubbed = [...new Set(patch.dubbed.map(String).filter((k) => /^(tv|movie):\d+$/.test(k)))].slice(-500);
  if ('startView' in patch && START_VIEWS.includes(patch.startView)) s.startView = patch.startView;
  if ('librarySort' in patch && LIBRARY_SORTS.includes(patch.librarySort)) s.librarySort = patch.librarySort;
  if ('skipIntro' in patch && SKIP_INTRO.includes(patch.skipIntro)) s.skipIntro = patch.skipIntro;
  if ('skipFiller' in patch && SKIP_FILLER.includes(patch.skipFiller)) s.skipFiller = patch.skipFiller;
  if ('ambient' in patch) { if (patch.ambient === true) s.ambient = true; else delete s.ambient; } // player-qol: the player's Ambient glow (off unless switched on)
  if ('tvAnime' in patch && TV_ANIME.includes(patch.tvAnime)) s.tvAnime = patch.tvAnime;
  if ('spoilers' in patch && SPOILERS.includes(patch.spoilers)) s.spoilers = patch.spoilers; // spoilers
  if ('recap' in patch) s.recap = Boolean(patch.recap); // previously: the "Last time" card before playing
  if ('stillWatching' in patch && STILL_WATCHING.includes(Number(patch.stillWatching))) s.stillWatching = Number(patch.stillWatching); // doze
  if ('taste' in patch) s.taste = cleanTaste(patch.taste); // You → Your taste (public/taste.js): steers For you
  if ('home' in patch) s.home = cleanHome(patch.home); // Customize home (public/home-layout.js): Discover's rows, your way
  // the newest What's new update this person has seen (whats-new.js)
  if ('seenUpdate' in patch && /^[A-Za-z0-9._-]{1,40}$/.test(String(patch.seenUpdate))) s.seenUpdate = String(patch.seenUpdate);
  for (const k of ['pushDownload', 'pushMyList', 'pushEpisode', 'pushWatch', 'pushAgent', 'pushUpdate', 'pushIdea', 'pushFriend', 'pushShare', 'pushComment', 'pushChapter']) if (k in patch) s[k] = Boolean(patch[k]);
  // view as (view-as.js): an owner lets the other owners look at Lilin as them, read-only. Off unless switched on.
  if ('allowViewAs' in patch) { if (patch.allowViewAs === true) s.allowViewAs = true; else delete s.allowViewAs; }
  for (const key of ['shareLiveActivity', 'shareTitleActivity', 'listWatchRooms']) {
    if (typeof patch[key] === 'boolean') s[key] = patch[key];
  }
  if (patch.shareTitleActivity === 'friends') s.shareTitleActivity = 'friends';
  if ('pushPact' in patch) s.pushPact = Boolean(patch.pushPact); // together: watch-along pacts
  // House (owners): their own tool order, the tools they tucked under "More tools", and when they last pressed
  // "Caught up" on the hub's "Since you looked" card. Synced so a phone and a computer agree.
  if ('houseOrder' in patch) s.houseOrder = cleanHouseTools(patch.houseOrder);
  if ('houseHidden' in patch) s.houseHidden = cleanHouseTools(patch.houseHidden);
  if ('houseSeen' in patch) { const t = Math.floor(Number(patch.houseSeen)); if (t > 0 && t <= Date.now() + 60_000) s.houseSeen = t; }
  const stored = Object.fromEntries(Object.entries(s).filter(([k, v]) => v !== USER_DEFAULTS[k]));
  if (name !== null) db.prepare('UPDATE users SET name = ?, settings = ? WHERE id = ?').run(name || null, JSON.stringify(stored), user.id);
  else db.prepare('UPDATE users SET settings = ? WHERE id = ?').run(JSON.stringify(stored), user.id);
  return userById(user.id);
}

// Customize home: per Discover tab, the block ids in the order moved and the ones hidden ('for-you', 'anime-isekai').
// Nothing changed = null (not stored).
const HOME_TABS = ['all', 'movie', 'tv', 'anime', 'drama'];
export function cleanHome(x) {
  if (!x || typeof x !== 'object') return null;
  const ids = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((id) => /^[a-z0-9-]{1,40}$/.test(id)))].slice(0, 60);
  const out = {};
  for (const tab of HOME_TABS) {
    const order = ids(x[tab]?.order), hidden = ids(x[tab]?.hidden);
    if (order.length || hidden.length) out[tab] = { order, hidden };
  }
  return Object.keys(out).length ? out : null;
}

// You → Your taste: genre ids loved and skipped, up to 12 favourite titles. Nothing picked = null (not stored).
const TMDB_POSTER = /^https:\/\/image\.tmdb\.org\/t\/p\/w\d{2,4}\/[A-Za-z0-9_-]{1,64}\.(jpg|jpeg|png|webp)$/;
export function cleanTaste(t) {
  if (!t || typeof t !== 'object') return null;
  const ids = (list, max) => [...new Set((Array.isArray(list) ? list : []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, max);
  const love = ids(t.love, 40);
  const nope = ids(t.nope, 40).filter((n) => !love.includes(n));
  const titles = [], seen = new Set();
  for (const x of Array.isArray(t.titles) ? t.titles : []) {
    const type = x?.type, id = Number(x?.id);
    if (!['movie', 'tv'].includes(type) || !Number.isSafeInteger(id) || id <= 0 || seen.has(`${type}:${id}`)) continue;
    seen.add(`${type}:${id}`);
    const year = Number(x.year);
    titles.push({ type, id, title: String(x.title || '').replace(/\s+/g, ' ').trim().slice(0, 120),
      poster: TMDB_POSTER.test(String(x.poster || '')) ? x.poster : null, year: Number.isSafeInteger(year) && year > 1800 && year < 3000 ? year : null });
    if (titles.length >= 12) break;
  }
  return love.length || nope.length || titles.length ? { love, nope, titles } : null;
}

// { preset: 'forest' } or { preset: 'custom', colors: { bg, surface, text, accent } }; null = server default.
function cleanTheme(t) {
  if (!t || typeof t !== 'object') return null;
  const preset = String(t.preset || '');
  if (!/^[a-z-]{1,20}$/.test(preset)) return null;
  if (preset !== 'custom') return { preset };
  const colors = {};
  for (const k of THEME_KEYS) {
    if (!HEX.test(String(t.colors?.[k] || ''))) throw httpError(400, 'Colours must look like #a1b2c3.');
    colors[k] = t.colors[k].toLowerCase();
  }
  return { preset, colors };
}

// What the browser gets about the person signed in.
export function publicUser(u) {
  return { id: u.id, email: u.email === HOME ? null : u.email, name: u.name, avatar: u.avatar, isOwner: u.isOwner, canDownload: u.canDownload, canInvite: u.canInvite, restricted: Boolean(u.restricted), canSeeActivity: u.canSeeActivity, canSeeNotes: Boolean(u.canSeeNotes), settings: u.settings,
    sharedWith: libraryMates(u.id).filter((id) => id !== u.id).map((id) => userById(id)).filter(Boolean).map((m) => ({ id: m.id, name: m.name, avatar: m.avatar })) };
}

// When each identity last made a request (userFor, to the minute), named the way activity.js names them.
export const lastVisits = () => db.prepare('SELECT email, last_seen FROM users WHERE last_seen IS NOT NULL').all()
  .map((r) => ({ user: r.email === HOME ? 'Home network' : r.email, at: r.last_seen }));

// The owner's list of people: everyone who has opened Lilin, with what's in their library.
export function listUsers() {
  const rows = db.prepare('SELECT * FROM users ORDER BY (last_seen IS NULL), last_seen DESC').all();
  const counts = db.prepare('SELECT user_id, media_key, source FROM library').all();
  return rows.map((r) => {
    const u = rowToUser(r);
    const mates = libraryMates(u.id);
    const mine = counts.filter((c) => mates.includes(c.user_id));
    return { ...publicUser(u), email: r.email === HOME ? null : r.email, lastSeen: u.lastSeen, createdAt: u.createdAt, keys: [...new Set(mine.map((c) => c.media_key))], downloads: mine.filter((c) => c.source === 'download').length };
  });
}

// Every library row, for the owner's Storage page (who downloaded which video, who else has it).
export const storageRows = () => db.prepare('SELECT user_id AS userId, media_key AS key, source, added_at AS addedAt FROM library').all();

// Invite links: who made one, and what its new person takes over from them. Someone without "ask to invite" passes that on.
export function rememberInviteMaker(inviteId, userId) {
  db.prepare('INSERT OR REPLACE INTO invite_makers (invite_id, user_id) VALUES (?, ?)').run(inviteId, userId);
}
export function joinedWith(inv, identity) {
  const maker = inv.by ?? db.prepare('SELECT user_id FROM invite_makers WHERE invite_id = ?').get(inv.id)?.user_id;
  if (maker == null || !db.prepare('SELECT no_invite_asks FROM users WHERE id = ?').get(maker)?.no_invite_asks) return;
  db.prepare('UPDATE users SET no_invite_asks = 1 WHERE id = ?').run(accountFor(identity).id);
}

export function updateUser(id, patch) {
  const u = userById(id);
  if (!u) throw httpError(404, 'No such person.');
  if ('canDownload' in patch) {
    if (u.isOwner && !patch.canDownload) throw httpError(400, 'The owner can always download.');
    db.prepare('UPDATE users SET can_download = ? WHERE id = ?').run(patch.canDownload ? 1 : 0, id);
  }
  if ('canInvite' in patch) {
    if (u.isOwner && !patch.canInvite) throw httpError(400, 'The owner can always invite people.');
    db.prepare('UPDATE users SET can_invite = ? WHERE id = ?').run(patch.canInvite ? 1 : 0, id);
  }
  // friends: Restrict this person (no social features apart from Watch Together; links only)
  if ('restricted' in patch) {
    if (u.isOwner && patch.restricted) throw httpError(400, 'The owner can’t be restricted.');
    db.prepare('UPDATE users SET restricted = ? WHERE id = ?').run(patch.restricted ? 1 : 0, id);
  }
  if ('canSeeActivity' in patch) {
    if (u.isOwner && !patch.canSeeActivity) throw httpError(400, 'The owner can always see activity.');
    db.prepare('UPDATE users SET can_see_activity = ? WHERE id = ?').run(patch.canSeeActivity ? 1 : 0, id);
  }
  // 4K right away (ebi 2026-12-14, Leon's TV): a film they start skips the quick 1080p and fetches the best picture
  // first (smart-download.js runFilm). Kept in their settings; updateMe leaves keys it doesn't know alone.
  if ('bestFirst' in patch) {
    const s = { ...JSON.parse(db.prepare('SELECT settings FROM users WHERE id = ?').get(id)?.settings || '{}') };
    if (patch.bestFirst === true) s.bestFirst = true; else delete s.bestFirst;
    db.prepare('UPDATE users SET settings = ? WHERE id = ?').run(JSON.stringify(s), id);
  }
  if ('libraryWith' in patch) shareLibrary(id, patch.libraryWith == null || patch.libraryWith === '' ? null : Number(patch.libraryWith));
  return userById(id);
}

// ---------- media keys ----------
// "C:\Media\Films\Dune.2021.1080p.mkv" -> "films/dune.2021.1080p"
export function mediaKey(full) {
  if (!mediaDir) return null;
  const rel = path.relative(mediaDir, full);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel.slice(0, rel.length - path.extname(rel).length).split(path.sep).join('/').toLowerCase();
}

// Videos Lilin looks after (in someone's library, or waiting to be deleted).
export const trackedKeys = () => new Set(db.prepare("SELECT key FROM media WHERE state != 'gone'").all().map((r) => r.key));
export const trackMedia = (key) => track(key); // a video Lilin looks after that's in nobody's library (Live TV picks)
function track(key) {
  db.prepare("INSERT INTO media (key, state, first_seen) VALUES (?, 'tracked', ?) ON CONFLICT(key) DO UPDATE SET state = 'tracked'").run(key, Date.now());
}

// ---------- library entries ----------
const rowToEntry = (r) => ({ key: r.media_key, source: r.source, addedAt: r.added_at });

// ---------- shared libraries ----------
// Everyone whose library this person sees (themselves included).
export function libraryMates(userId) {
  const g = db.prepare('SELECT group_id FROM library_shares WHERE user_id = ?').get(userId);
  if (!g) return [userId];
  return db.prepare('SELECT user_id FROM library_shares WHERE group_id = ? ORDER BY user_id').all(g.group_id).map((r) => r.user_id);
}
export const sameLibrary = (a, b) => a === b || (a != null && b != null && libraryMates(a).includes(b));
const matesSql = (ids) => ids.map(() => '?').join(',');

// Puts `userId` in `withId`'s library (null = back to a library of their own). Each keeps the rows they
// added, so leaving takes back what they brought and leaves the rest with the group.
export function shareLibrary(userId, withId) {
  if (!userById(userId)) throw httpError(404, 'No such person.');
  const leave = () => {
    const g = db.prepare('SELECT group_id FROM library_shares WHERE user_id = ?').get(userId);
    db.prepare('DELETE FROM library_shares WHERE user_id = ?').run(userId);
    if (g) {
      const left = db.prepare('SELECT user_id FROM library_shares WHERE group_id = ?').all(g.group_id);
      if (left.length < 2) db.prepare('DELETE FROM library_shares WHERE group_id = ?').run(g.group_id);
    }
  };
  if (withId == null) { leave(); return libraryMates(userId); }
  withId = Number(withId);
  if (withId === userId) throw httpError(400, 'Pick someone else to share with.');
  if (!userById(withId)) throw httpError(404, 'No such person.');
  if (sameLibrary(userId, withId)) return libraryMates(userId);
  leave();
  const target = db.prepare('SELECT group_id FROM library_shares WHERE user_id = ?').get(withId);
  const group = target?.group_id ?? withId;
  if (!target) db.prepare('INSERT INTO library_shares (user_id, group_id) VALUES (?, ?)').run(withId, group);
  db.prepare('INSERT INTO library_shares (user_id, group_id) VALUES (?, ?)').run(userId, group);
  return libraryMates(userId);
}

// One video seen by a whole group: the first time anyone in it added it.
function mergeEntries(rows) {
  const out = new Map();
  for (const r of rows) {
    const e = rowToEntry(r);
    const had = out.get(e.key);
    if (!had) { out.set(e.key, e); continue; }
    out.set(e.key, { ...had, addedAt: Math.min(had.addedAt, e.addedAt), source: had.source === 'existing' ? had.source : e.source });
  }
  return out;
}

export function libraryOf(userId) {
  const ids = libraryMates(userId);
  return mergeEntries(db.prepare(`SELECT * FROM library WHERE user_id IN (${matesSql(ids)})`).all(...ids));
}
export function hasEntry(userId, key) {
  const ids = libraryMates(userId);
  return Boolean(db.prepare(`SELECT 1 FROM library WHERE media_key = ? AND user_id IN (${matesSql(ids)}) LIMIT 1`).get(key, ...ids));
}
// Everyone's library as (user, video) pairs: who has which shows, for new-episode notifications.
// People sharing a library each get the group's videos.
export function libraryRows() {
  const rows = db.prepare('SELECT user_id, media_key FROM library').all();
  const groups = db.prepare('SELECT user_id, group_id FROM library_shares').all();
  if (!groups.length) return rows;
  const groupOf = new Map(groups.map((g) => [g.user_id, g.group_id]));
  const members = new Map();
  for (const g of groups) members.set(g.group_id, [...(members.get(g.group_id) || []), g.user_id]);
  const out = new Map();
  for (const r of rows) {
    for (const id of groupOf.has(r.user_id) ? members.get(groupOf.get(r.user_id)) : [r.user_id]) {
      out.set(`${id}\n${r.media_key}`, { user_id: id, media_key: r.media_key });
    }
  }
  return [...out.values()];
}
// Who has the video in their library: the people with a row, plus everyone sharing a library with them.
export function holders(key) {
  const direct = db.prepare('SELECT user_id FROM library WHERE media_key = ?').all(key).map((r) => r.user_id);
  return [...new Set(direct.flatMap((id) => libraryMates(id)))];
}
// Someone had the video in their library before this time (a file from an earlier download, not a new one).
export const inLibraryBefore = (key, ms) => Boolean(key && db.prepare('SELECT 1 FROM library WHERE media_key = ? AND added_at < ? LIMIT 1').get(key, ms));
// Someone outside this person's (shared) library has the video, so removing it must keep the file.
export const heldOutside = (key, userId) => holders(key).some((id) => !sameLibrary(id, userId));

// source: 'download' (they downloaded it), 'added' (added from the server), 'existing' (on the server
// before accounts, or copied in by hand: the clean-up never deletes those). Adding what's already there does nothing.
export function addEntry(userId, key, source) {
  if (!userId || !key) return false;
  track(key);
  if (hasEntry(userId, key)) return false; // already in their (shared) library
  return db.prepare('INSERT OR IGNORE INTO library (user_id, media_key, source, added_at) VALUES (?, ?, ?, ?)')
    .run(userId, key, source, Date.now()).changes > 0;
}

// Returns true when nobody has the video any more (the caller deletes the file).
// In a shared library it leaves everyone's view, so it goes for the whole group.
export function removeEntry(userId, key) {
  const ids = libraryMates(userId);
  db.prepare(`DELETE FROM library WHERE media_key = ? AND user_id IN (${matesSql(ids)})`).run(key, ...ids);
  return !holders(key).length;
}
export function removeAll(key) {
  db.prepare('DELETE FROM library WHERE media_key = ?').run(key);
}
// A video replaced by a better copy (Upgrade quality): everyone who had the old one has the new one,
// with the same date added and the same place in it. Returns the number of libraries moved.
export function moveMedia(oldKey, newKey) {
  if (!oldKey || !newKey || oldKey === newKey) return 0;
  track(newKey);
  const moved = db.prepare('UPDATE OR IGNORE library SET media_key = ? WHERE media_key = ?').run(newKey, oldKey).changes;
  db.prepare('DELETE FROM library WHERE media_key = ?').run(oldKey); // rows the new key already had
  db.prepare('UPDATE OR IGNORE progress SET ref = ? WHERE ref = ?').run(`m:${newKey}`, `m:${oldKey}`);
  db.prepare('DELETE FROM progress WHERE ref = ?').run(`m:${oldKey}`);
  return moved;
}

// What the clean-up (cleanup.js) needs: every video in a library, when it first arrived and whether it was
// copied in by hand, and when anyone last watched each video (a saved position or a day of watch time).
export function cleanupFacts() {
  const videos = db.prepare(`SELECT l.media_key AS key, MIN(MIN(l.added_at), COALESCE(MIN(m.first_seen), MIN(l.added_at))) AS addedAt,
      MAX(l.source = 'existing') AS existing FROM library l LEFT JOIN media m ON m.key = l.media_key GROUP BY l.media_key`).all()
    .map((r) => ({ key: r.key, addedAt: Number(r.addedAt), existing: Boolean(r.existing) }));
  const watched = new Map();
  const saw = (ref, at) => { const key = ref.slice(2); if (at > (watched.get(key) || 0)) watched.set(key, at); };
  for (const r of db.prepare("SELECT ref, MAX(updated_at) AS at FROM progress WHERE ref LIKE 'm:%' GROUP BY ref").all()) saw(r.ref, Number(r.at));
  for (const r of db.prepare("SELECT ref, MAX(day) AS day FROM watch_log WHERE ref LIKE 'm:%' GROUP BY ref").all()) {
    const end = new Date(`${r.day}T23:59:59`).getTime(); // the end of that (local) day
    if (Number.isFinite(end)) saw(r.ref, end);
  }
  return { videos, watched };
}

// Every episode people watched for real (two minutes, like keep-ahead; not shuffled), with when: [{ userId, key, at }].
export function episodePlaces() {
  return db.prepare(`SELECT user_id AS userId, ref, MAX(at) AS at FROM (
      SELECT user_id, ref, last_at AS at FROM watch_log WHERE ref LIKE 'm:%' AND shuffled = 0 AND (seconds >= 120 OR finished > 0)
      UNION ALL SELECT user_id, ref, updated_at AS at FROM progress WHERE ref LIKE 'm:%' AND position >= 120
    ) GROUP BY user_id, ref`).all().map((r) => ({ userId: r.userId, key: r.ref.slice(2), at: Number(r.at) }));
}

// Videos waiting to be deleted (a delete can fail while the file is playing; it's retried).
export const markDeleting = (key) => db.prepare("INSERT INTO media (key, state, first_seen) VALUES (?, 'deleting', ?) ON CONFLICT(key) DO UPDATE SET state = 'deleting'").run(key, Date.now());
export const markGone = (key) => db.prepare("UPDATE media SET state = 'gone' WHERE key = ?").run(key);
export const pendingDeletes = () => db.prepare("SELECT key FROM media WHERE state = 'deleting'").all().map((r) => r.key);

// ---------- downloads ----------
export const tagFor = (userId) => `lilin-u${userId}`;
export function userFromTags(tags) {
  const m = /(?:^|,)\s*lilin-u(\d+)\s*(?:,|$)/.exec(String(tags || ''));
  return m ? Number(m[1]) : null;
}

// Infohash of a magnet link (hex or base32), lower-case hex.
export function magnetHash(link) {
  const m = /[?&]xt=urn:btih:([a-z0-9]+)/i.exec(String(link || ''));
  if (!m) return null;
  const v = m[1];
  if (/^[a-f0-9]{40}$/i.test(v)) return v.toLowerCase();
  if (!/^[a-z2-7]{32}$/i.test(v)) return null;
  let bits = '';
  for (const c of v.toUpperCase()) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0');
  return bits.match(/.{4}/g).map((b) => parseInt(b, 2).toString(16)).join('');
}

export function recordTorrent(hash, userId, name) {
  if (!hash) return;
  db.prepare('INSERT INTO torrents (hash, user_id, name, added_at) VALUES (?, ?, ?, ?) ON CONFLICT(hash) DO NOTHING')
    .run(hash.toLowerCase(), userId, String(name || '').slice(0, 300), Date.now());
}
// A download the server started for itself (Live TV picks): nobody's, so its files go into no library. A torrent
// someone already has (or asked for) stays theirs.
export function systemTorrent(hash, name) {
  if (!hash) return;
  hash = String(hash).toLowerCase();
  db.prepare(`INSERT INTO torrents (hash, user_id, name, added_at) VALUES (?, NULL, ?, ?)
    ON CONFLICT(hash) DO UPDATE SET user_id = NULL
    WHERE torrents.claimed_at IS NULL AND NOT EXISTS (SELECT 1 FROM torrent_requests r WHERE r.hash = torrents.hash)`)
    .run(hash, String(name || '').slice(0, 300), Date.now());
}
export function torrentRow(hash) {
  return db.prepare('SELECT * FROM torrents WHERE hash = ?').get(String(hash).toLowerCase()) || null;
}
// A second viewer can request an existing torrent without downloading a second copy. Keep that
// request across restarts until the finished files can be added to their own library.
export function requestTorrent(hash, userId, name, { restart = false } = {}) {
  if (!hash || !userId) return;
  hash = String(hash).toLowerCase();
  recordTorrent(hash, userId, name);
  if (restart) {
    db.prepare('DELETE FROM torrent_requests WHERE hash = ?').run(hash);
    db.prepare('UPDATE torrents SET user_id = ?, name = ?, added_at = ?, claimed_at = NULL WHERE hash = ?')
      .run(userId, String(name || '').slice(0, 300), Date.now(), hash);
  }
  db.prepare('INSERT INTO torrent_requests (hash, user_id) VALUES (?, ?) ON CONFLICT(hash, user_id) DO UPDATE SET claimed_at = NULL')
    .run(hash, userId);
}
export const torrentRequesters = (hash) => db.prepare('SELECT user_id FROM torrent_requests WHERE hash = ?').all(String(hash).toLowerCase()).map((r) => r.user_id);
// Everyone who wants this download: whoever started it and whoever asked for it since.
export function torrentWanters(hash) {
  const row = torrentRow(hash);
  return [...new Set([row?.user_id, ...torrentRequesters(hash)].filter((id) => id != null))];
}
// Someone takes themselves off a download, so it stops landing in their library. The next person who
// asked for it takes it over. Returns who still wants it.
export function leaveTorrent(hash, userId) {
  hash = String(hash).toLowerCase();
  db.prepare('DELETE FROM torrent_requests WHERE hash = ? AND user_id = ?').run(hash, userId);
  const row = torrentRow(hash);
  const others = torrentWanters(hash).filter((id) => id !== userId);
  if (row?.user_id === userId) {
    if (others.length) db.prepare('UPDATE torrents SET user_id = ? WHERE hash = ?').run(others[0], hash);
    else db.prepare('UPDATE torrents SET claimed_at = ? WHERE hash = ?').run(Date.now(), hash); // nobody left to hand its files to
  }
  return others;
}
export function torrentClaimants(hash) {
  const row = torrentRow(hash);
  const pending = db.prepare('SELECT user_id FROM torrent_requests WHERE hash = ? AND claimed_at IS NULL').all(String(hash).toLowerCase()).map((r) => r.user_id);
  return [...new Set([...(!row?.claimed_at && row?.user_id ? [row.user_id] : []), ...pending])];
}
export function markClaimed(hash) {
  hash = String(hash).toLowerCase();
  const now = Date.now();
  db.prepare('UPDATE torrents SET claimed_at = ? WHERE hash = ?').run(now, hash);
  db.prepare('UPDATE torrent_requests SET claimed_at = ? WHERE hash = ? AND claimed_at IS NULL').run(now, hash);
}

// ---------- watch progress ----------
const REF = /^[a-z]:[^\u0000-\u001f]{1,400}$/i; // m:<media key>, d:<torrent hash>, l:<library id>
export function progressOf(userId) {
  const out = {};
  for (const r of db.prepare('SELECT * FROM progress WHERE user_id = ? ORDER BY updated_at DESC LIMIT 500').all(userId)) {
    out[r.ref] = { time: r.position, duration: r.duration, at: r.updated_at, ...(r.loose ? { loose: true } : {}) }; // queue: loose = left partway in a shuffle
  }
  return out;
}
// Taken out of Continue watching (the ⋯ menu), on all of this person's devices. Key: a title ("tv:ID",
// "movie:ID") or one video's progress ref when the title is unknown; at: when (server clock, like progress).
// A card stays hidden until something of that title is watched after that.
const HIDE_KEY = /^[a-z]+:[^\u0000-\u001f]{1,400}$/i;
export function continueHiddenOf(userId) {
  const out = {};
  for (const r of db.prepare('SELECT key, at FROM continue_hidden WHERE user_id = ? ORDER BY at DESC LIMIT 500').all(userId)) out[r.key] = r.at;
  return out;
}
export function hideFromContinue(userId, key, at) {
  key = String(key || '');
  if (!HIDE_KEY.test(key)) throw httpError(400, 'Unknown title.');
  const now = Date.now();
  at = at != null && Number.isFinite(Number(at)) ? Math.max(0, Math.min(now, Number(at))) : now;
  db.prepare(`INSERT INTO continue_hidden (user_id, key, at) VALUES (?, ?, ?)
    ON CONFLICT(user_id, key) DO UPDATE SET at = MAX(at, excluded.at)`).run(userId, key, at);
  db.prepare(`DELETE FROM continue_hidden WHERE user_id = ? AND key NOT IN
    (SELECT key FROM continue_hidden WHERE user_id = ? ORDER BY at DESC LIMIT 500)`).run(userId, userId);
  return db.prepare('SELECT at FROM continue_hidden WHERE user_id = ? AND key = ?').get(userId, key).at;
}
// Recent searches (the search sheet with an empty box), on all of this person's devices: what they typed (kind 'q',
// the last 5) and the titles they opened from the results (kind 't', the last 12, kept as the card's plain fields).
const RECENT_KEEP = { q: 5, t: 12 };
const recentTitleKey = (t) => `${t.type}:${t.id ?? String(t.title || '').toLowerCase()}`;
function recentItem(kind, v) {
  if (kind === 'q') {
    const q = String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200);
    return q.length >= 2 ? { key: q.toLowerCase(), value: q } : null;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v) || typeof v.title !== 'string' || typeof v.type !== 'string' || !v.title) return null;
  const keep = Object.fromEntries(Object.entries(v).filter(([k, x]) => k.length <= 40
    && (x != null && ['string', 'number', 'boolean'].includes(typeof x) || (k === 'genres' && Array.isArray(x)))));
  const value = JSON.stringify(keep);
  return value.length <= 4000 ? { key: recentTitleKey(keep).slice(0, 400), value } : null;
}
export function recentSearchesOf(userId) {
  const rows = db.prepare('SELECT kind, value FROM recent_searches WHERE user_id = ? ORDER BY at DESC, rowid DESC').all(userId);
  const queries = rows.filter((r) => r.kind === 'q').map((r) => r.value).slice(0, RECENT_KEEP.q);
  const titles = rows.filter((r) => r.kind === 't').map((r) => { try { return JSON.parse(r.value); } catch { return null; } }).filter(Boolean).slice(0, RECENT_KEEP.t);
  return { queries, titles };
}
// { query } / { title }: newest first. { forget }: a typed search out. { queries, titles }: one device's old local
// list moved over, behind what the server already has (newest first in each list, nothing overwritten).
export function updateRecentSearches(userId, { query, title, forget, queries, titles } = {}) {
  const now = Date.now();
  const put = db.prepare(`INSERT INTO recent_searches (user_id, kind, key, value, at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, kind, key) DO UPDATE SET value = excluded.value, at = excluded.at`);
  const add = db.prepare('INSERT OR IGNORE INTO recent_searches (user_id, kind, key, value, at) VALUES (?, ?, ?, ?, ?)');
  // strictly newer than anything kept, so two picks in the same millisecond still keep their order
  const one = (kind, v) => {
    const it = recentItem(kind, v); if (!it) return;
    const top = db.prepare('SELECT MAX(at) AS at FROM recent_searches WHERE user_id = ? AND kind = ?').get(userId, kind)?.at ?? 0;
    put.run(userId, kind, it.key, it.value, Math.max(now, top + 1));
  };
  if (query != null) one('q', query);
  if (title != null) one('t', title);
  if (forget != null) { const it = recentItem('q', forget); if (it) db.prepare("DELETE FROM recent_searches WHERE user_id = ? AND kind = 'q' AND key = ?").run(userId, it.key); }
  for (const [kind, list] of [['q', queries], ['t', titles]]) {
    if (!Array.isArray(list)) continue;
    const oldest = db.prepare('SELECT MIN(at) AS at FROM recent_searches WHERE user_id = ? AND kind = ?').get(userId, kind)?.at ?? now;
    list.slice(0, RECENT_KEEP[kind]).forEach((v, i) => { const it = recentItem(kind, v); if (it) add.run(userId, kind, it.key, it.value, oldest - 1 - i); });
  }
  for (const kind of ['q', 't']) {
    db.prepare(`DELETE FROM recent_searches WHERE user_id = ? AND kind = ? AND key NOT IN
      (SELECT key FROM recent_searches WHERE user_id = ? AND kind = ? ORDER BY at DESC, rowid DESC LIMIT ?)`).run(userId, kind, userId, kind, RECENT_KEEP[kind]);
  }
  return recentSearchesOf(userId);
}
// Has anyone's player reported a position on this video in the last `ms`? (Players save it every few seconds while playing.)
export function playedWithin(key, ms) {
  if (!key) return false;
  return Boolean(db.prepare('SELECT 1 FROM progress WHERE ref = ? AND updated_at > ? LIMIT 1').get(`m:${key}`, Date.now() - ms));
}
// Resume points that went stale: these refs, saved before `before` (ms, server clock). Returns how many went.
export function dropProgressBefore(userId, refs, before) {
  const del = db.prepare('DELETE FROM progress WHERE user_id = ? AND ref = ? AND updated_at < ?');
  let n = 0;
  for (const ref of refs) n += Number(del.run(userId, String(ref), before).changes || 0);
  return n;
}
// When a resume point on any of these refs was last written (0: none).
export function progressAt(userId, refs) {
  const get = db.prepare('SELECT updated_at AS at FROM progress WHERE user_id = ? AND ref = ?');
  return Math.max(0, ...refs.map((ref) => get.get(userId, String(ref))?.at || 0));
}
export function saveProgress(userId, ref, time, duration, { loose = false, at = Date.now() } = {}) { // queue: loose = a shuffled episode; at: when they stopped there (offline: earlier)
  ref = String(ref || '');
  if (!REF.test(ref)) throw httpError(400, 'Unknown video.');
  if (time == null) { db.prepare('DELETE FROM progress WHERE user_id = ? AND ref = ?').run(userId, ref); return; }
  time = Number(time);
  duration = Number(duration);
  if (!Number.isFinite(time) || !Number.isFinite(duration) || time < 0 || duration <= 0) throw httpError(400, 'Bad position.');
  db.prepare(`INSERT INTO progress (user_id, ref, position, duration, updated_at, loose) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, ref) DO UPDATE SET position = excluded.position, duration = excluded.duration, updated_at = excluded.updated_at, loose = excluded.loose`)
    .run(userId, ref, time, duration, at, loose ? 1 : 0);
}
