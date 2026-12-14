// Manga lists: the manga half of a linked MyAnimeList / AniList account (anime-lists.js reads it), brought into Comics.
// Every entry they've read some of (or scored, or favourited) is looked up among Comics' sources, one at a time in the
// background; a series found there gets:
//   - their place: chapters up to the one the list says they're at are marked read (only when that's further than
//     where they are on Lilin, so reading here always wins), so Continue reading picks up after it;
//   - Follow, for what they're reading now (once: unfollowing here sticks);
//   - a thumb from their score, the way Letterboxd's stars give one (10/10 or a favourite = up, 4 or less = down).
//     A thumb they gave here themselves is never touched; ours follows the score and goes with the entry or the link.
// Entries are looked at again only when they change on the list (chapters, status, score, favourite); one that
// isn't on any source is tried again after a week. The profile's reading numbers add what the lists count beyond
// what's read here (importedReading).
import { database, userById } from './accounts.js';
import * as manga from './manga.js';

const RETRY = 7 * 24 * 3600 * 1000; // a series no source had: look again after this long
const PAUSE = 2000;                  // between entries that needed a search (the sources are other people's sites)
const KINDS = ['manga', 'manhwa', 'manhua'];

const made = new WeakSet();
const db = () => { const d = database(); if (!made.has(d)) { made.add(d); init(d); } return d; };
function init(d) {
  // one row per list entry: what the list said (sig) when it was last brought over (done_sig), the series it is in
  // Comics (manga_id, null = not found), the thumb we gave (thumb), and whether we followed it once (followed)
  d.exec(`CREATE TABLE IF NOT EXISTS manga_list_import (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    service TEXT NOT NULL,
    site TEXT NOT NULL,
    title TEXT NOT NULL,
    titles TEXT NOT NULL DEFAULT '[]',
    kind TEXT,
    progress INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    score REAL NOT NULL DEFAULT 0,
    fav INTEGER NOT NULL DEFAULT 0,
    updated INTEGER NOT NULL DEFAULT 0,
    sig TEXT NOT NULL,
    done_sig TEXT,
    manga_id INTEGER,
    comic_title TEXT,
    tried_at INTEGER,
    thumb INTEGER NOT NULL DEFAULT 0,
    followed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, service, site)
  )`);
}

const num = (n) => (Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : 0);
const sigOf = (e) => `${num(e.progress)}|${e.status}|${num(e.score)}|${e.fav ? 1 : 0}`;
// What an entry asks for in Comics: worth looking up at all (planning entries only when scored or favourited), and
// the thumb it stands for.
const wanted = (e) => e.kind !== 'novel' && (e.status !== 'planning' ? num(e.progress) > 0 || num(e.score) > 0 || e.fav : num(e.score) > 0 || e.fav);
export const thumbOf = (e) => (e.fav || num(e.score) >= 10 ? 1 : num(e.score) && num(e.score) <= 4 ? -1 : 0);

// A freshly read list (anime-lists.js mangaItems: { url, title, titles, kind, progress, score, status, updated, fav })
// replaces what was kept for that link, and the changed entries are queued for Comics.
export function takeMangaList(userId, service, items, { now = Date.now(), run = true } = {}) {
  const d = db();
  const keep = new Set();
  const put = d.prepare(`INSERT INTO manga_list_import (user_id, service, site, title, titles, kind, progress, status, score, fav, updated, sig)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, service, site) DO UPDATE SET title = excluded.title, titles = excluded.titles, kind = excluded.kind, progress = excluded.progress,
      status = excluded.status, score = excluded.score, fav = excluded.fav, updated = excluded.updated, sig = excluded.sig`);
  d.exec('BEGIN');
  try {
    for (const e of items) {
      if (!e?.url || !e.title || keep.has(e.url)) continue;
      keep.add(e.url);
      put.run(userId, service, e.url, e.title, JSON.stringify(e.titles || []), e.kind || null, num(e.progress), e.status, num(e.score), e.fav ? 1 : 0, num(e.updated), sigOf(e));
    }
    d.exec('COMMIT');
  } catch (err) { d.exec('ROLLBACK'); throw err; }
  // entries no longer on their list: take back the thumb we gave (their place and follows stay, that's reading)
  for (const r of d.prepare('SELECT site, manga_id, thumb FROM manga_list_import WHERE user_id = ? AND service = ?').all(userId, service)) {
    if (keep.has(r.site)) continue;
    takeBackThumb(userId, r);
    d.prepare('DELETE FROM manga_list_import WHERE user_id = ? AND service = ? AND site = ?').run(userId, service, r.site);
  }
  if (run) queue(userId, now);
}

// Unlinked: the thumbs we gave go (unless they changed them), and so does what was kept.
export function dropMangaList(userId, service) {
  const d = db();
  for (const r of d.prepare('SELECT site, manga_id, thumb FROM manga_list_import WHERE user_id = ? AND service = ?').all(userId, service)) takeBackThumb(userId, r);
  d.prepare('DELETE FROM manga_list_import WHERE user_id = ? AND service = ?').run(userId, service);
}

function takeBackThumb(userId, r) {
  if (!r.manga_id || !r.thumb) return;
  // another linked list still stands for the same thumb on this series: leave it
  const other = db().prepare('SELECT 1 FROM manga_list_import WHERE user_id = ? AND manga_id = ? AND thumb = ? AND site != ?').get(userId, r.manga_id, r.thumb, r.site);
  if (!other) db().prepare('DELETE FROM manga_rating WHERE user_id = ? AND manga_id = ? AND value = ?').run(userId, r.manga_id, r.thumb);
}

// ---------- bringing entries into Comics ----------
const waiting = new Set(); // user ids with entries to look at
let running = null;
function queue(userId) {
  if (!manga.enabled()) return;
  waiting.add(userId);
  running ||= work().catch((e) => console.log(`[manga-lists] ${e.message || e}`)).finally(() => { running = null; if (waiting.size) queue([...waiting][0]); });
}
async function work() {
  while (waiting.size) {
    const userId = [...waiting][0];
    waiting.delete(userId);
    try { await bring(userId); } catch (e) { console.log(`[manga-lists] user ${userId}: ${e.message || e}`); }
  }
}

// The entries of one person that need a look, oldest change first.
export function todo(userId, now = Date.now()) {
  return db().prepare('SELECT * FROM manga_list_import WHERE user_id = ? ORDER BY updated DESC').all(userId)
    .filter((r) => wanted({ ...r, fav: Boolean(r.fav) }) && (r.done_sig !== r.sig || (!r.manga_id && (!r.tried_at || now - r.tried_at > RETRY))));
}

// find: (row) → a Comics series { id, title } or null; chapters: (id) → its chapters in reading order.
export async function bring(userId, { find = findSeries, chapters = (id) => manga.refreshSeries(id, { details: true, chapters: true }),
  follow = (user, id) => manga.follow(user, { mangaId: id, on: true }), pause = PAUSE, now = Date.now() } = {}) {
  const user = userById(userId);
  if (!user || !manga.allowed(user)) return 0;
  manga.readTotals(userId); // makes sure Comics' tables are there
  const d = db();
  let n = 0;
  for (const r of todo(userId, now)) {
    const e = { ...r, fav: Boolean(r.fav), titles: parse(r.titles) };
    let id = r.manga_id;
    if (!id) {
      const hit = await find(e).catch(() => null);
      d.prepare('UPDATE manga_list_import SET tried_at = ?, manga_id = ?, comic_title = ? WHERE user_id = ? AND service = ? AND site = ?')
        .run(now, hit?.id || null, hit?.title || null, userId, r.service, r.site);
      if (pause) await new Promise((ok) => setTimeout(ok, pause));
      if (!hit) { d.prepare('UPDATE manga_list_import SET done_sig = ? WHERE user_id = ? AND service = ? AND site = ?').run(r.sig, userId, r.service, r.site); continue; }
      id = hit.id;
      r.comic_title = hit.title;
    }
    try {
      if (e.status !== 'planning' && num(e.progress)) await place(userId, id, e, await chapters(id), now);
      let followed = r.followed;
      if (e.status === 'watching' && !followed) { await follow(user, id); followed = 1; }
      const thumb = setThumb(userId, id, r, thumbOf(e), r.comic_title || e.title, Math.min(now, (e.updated * 1000) || now));
      d.prepare('UPDATE manga_list_import SET done_sig = ?, thumb = ?, followed = ? WHERE user_id = ? AND service = ? AND site = ?').run(r.sig, thumb, followed, userId, r.service, r.site);
      n++;
    } catch (err) { console.log(`[manga-lists] ${e.title}: ${err.message || err}`); }
  }
  return n;
}

const parse = (s) => { try { return JSON.parse(s) || []; } catch { return []; } };

// Their place from the list: chapters up to the one they're at, marked read and dated when the list last changed
// (a little apart, so the newest one is the place), unless they're already that far here.
function place(userId, mangaId, e, list, now) {
  const { done } = manga.readChapters(list, { last: num(e.progress), read: null, partial: false });
  if (!done.length) return;
  const reads = new Set(db().prepare('SELECT chapter_id FROM manga_read WHERE user_id = ? AND manga_id = ?').all(userId, mangaId).map((r) => r.chapter_id));
  const here = Math.max(-1, ...list.map((c, i) => (reads.has(c.id) ? i : -1)));
  const there = Math.max(-1, ...list.map((c, i) => (done.includes(c.id) ? i : -1)));
  if (here >= there) return;
  const at = Math.min(now, (num(e.updated) * 1000) || now);
  const put = db().prepare(`INSERT INTO manga_read (user_id, manga_id, chapter_id, page, pages, done, at) VALUES (?, ?, ?, 0, 0, 1, ?)
    ON CONFLICT (user_id, chapter_id) DO UPDATE SET done = 1`);
  done.forEach((id, k) => { if (!reads.has(id)) put.run(userId, mangaId, id, at - (done.length - k)); });
}

// The thumb a list entry stands for, unless they've put their own: returns the thumb that is ours now.
function setThumb(userId, mangaId, r, want, title, at) {
  const d = db();
  const now = d.prepare('SELECT value FROM manga_rating WHERE user_id = ? AND manga_id = ?').get(userId, mangaId);
  const ours = now && r.thumb && now.value === r.thumb;
  if (now && !ours) return 0;
  if (!want) { if (ours) d.prepare('DELETE FROM manga_rating WHERE user_id = ? AND manga_id = ?').run(userId, mangaId); return 0; }
  d.prepare(`INSERT INTO manga_rating (user_id, manga_id, value, title, at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, manga_id) DO UPDATE SET value = excluded.value, title = COALESCE(excluded.title, title)`).run(userId, mangaId, want, String(title || '').slice(0, 200) || null, at);
  return want;
}

// The series in Comics: a search of every source by each name the list knows it by (English first: that's what most
// sources go by), taking a result whose title matches one of those names (manga.matchKey: small words, plurals).
export async function findSeries(e) {
  const names = [...new Set([...(e.titles || []), e.title].filter(Boolean))];
  const keys = new Set(names.map(manga.matchKey).filter(Boolean));
  for (const q of names.slice(0, 2)) {
    const got = await manga.search(q);
    const hit = got.items.find((m) => keys.has(manga.matchKey(m.title)));
    if (hit) return hit;
  }
  return null;
}

// The Comics series each of their list entries turned out to be (site url → series id): the profile's manga posters
// open those here instead of on the anime site.
export function comicIdsOf(userId) {
  return new Map(db().prepare('SELECT site, manga_id FROM manga_list_import WHERE user_id = ? AND manga_id IS NOT NULL').all(userId).map((r) => [r.site, r.manga_id]));
}

// ---------- the profile's reading numbers ----------
// What their lists count beyond Comics here: chapters (a series found in Comics adds only past what's read here; the
// same series on both lists counts once, the higher count), and manga, manhwa and manhua they've read from that
// Comics doesn't count yet (not found here, or nothing read here). Adds onto manga.readTotals().
export function importedReading(userId, totals = { chapters: 0, manga: 0, manhwa: 0, manhua: 0 }) {
  const out = { ...totals };
  const per = new Map(); // series → { n, kind, here }
  for (const r of db().prepare("SELECT * FROM manga_list_import WHERE user_id = ? AND status != 'planning' AND progress > 0 AND (kind IS NULL OR kind != 'novel')").all(userId)) {
    const k = r.manga_id ? `m${r.manga_id}` : `t${manga.matchKey(r.title)}`;
    const p = per.get(k) || { n: 0, kind: r.kind, id: r.manga_id };
    p.n = Math.max(p.n, r.progress);
    per.set(k, p);
  }
  if (!per.size) return out;
  let hereOf = () => 0;
  try {
    const q = database().prepare('SELECT COUNT(*) AS n FROM manga_read WHERE user_id = ? AND manga_id = ? AND done = 1');
    hereOf = (id) => q.get(userId, id).n;
  } catch { /* Comics never set up */ }
  for (const p of per.values()) {
    const here = p.id ? hereOf(p.id) : 0;
    out.chapters += Math.max(0, p.n - here);
    if (!here && KINDS.includes(p.kind)) out[p.kind]++;
  }
  return out;
}
