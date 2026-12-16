// Reading: what the Books and Comics readers share. Highlights and notes in books (and the shared ones friends see
// when they get there), the word lookup (Wiktionary), who's reading the same book, time spent reading (streaks and
// the year in books), and alerts when a followed comic gets a new chapter. public/book-reader.js and public/manga.js
// draw it; docs/books.md and docs/manga.md explain it.
import { database, userById, isRestricted } from './accounts.js';
import { areFriends, friendIds } from './friends.js';

const MIN = 60000;
const DAY = 86400000;
const fail = (status, message) => Object.assign(new Error(message), { status });

let ready = false;
const db = () => {
  const d = database();
  if (!ready) {
    d.exec(`
      CREATE TABLE IF NOT EXISTS read_marks (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL,
        item_id INTEGER NOT NULL, chapter INTEGER NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL, text TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT 'yellow', shared INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS read_marks_item ON read_marks (kind, item_id, chapter);
      CREATE INDEX IF NOT EXISTS read_marks_user ON read_marks (user_id, at);
      CREATE TABLE IF NOT EXISTS read_log (user_id INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, secs INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, day, kind));
      CREATE TABLE IF NOT EXISTS read_done (user_id INTEGER NOT NULL, kind TEXT NOT NULL, item_id INTEGER NOT NULL, title TEXT NOT NULL,
        at INTEGER NOT NULL, PRIMARY KEY (user_id, kind, item_id));
      CREATE TABLE IF NOT EXISTS manga_seen (manga_id INTEGER PRIMARY KEY, n INTEGER NOT NULL, top_id INTEGER NOT NULL, at INTEGER NOT NULL);
      -- the same time per book / comic series (from 2026-12-16), so Clean up history can take one title's time away
      CREATE TABLE IF NOT EXISTS read_item_log (user_id INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, item_id INTEGER NOT NULL,
        secs INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, day, kind, item_id));
      -- days an earlier estimate already took a title's share off (so removing it again doesn't take it twice)
      CREATE TABLE IF NOT EXISTS read_forgot (user_id INTEGER NOT NULL, kind TEXT NOT NULL, item_id INTEGER NOT NULL, day TEXT NOT NULL,
        PRIMARY KEY (user_id, kind, item_id, day));`);
    ready = true;
  }
  return d;
};
export const initReading = () => { db(); };

const person = (id) => { const u = userById(id); return u ? { id: u.id, name: u.name, avatar: u.avatar || null } : null; };
const canSocial = (user) => Boolean(user?.id) && !isRestricted(user);

// ---------- highlights and notes ----------

export const COLORS = ['yellow', 'green', 'blue', 'pink'];
const markOut = (r, mine = true) => ({
  id: r.id, chapter: r.chapter, start: r.start, end: r.end, text: r.text, note: r.note, color: r.color, shared: Boolean(r.shared), at: r.at,
  ...(mine ? {} : { by: person(r.user_id) }),
});

// A clean mark from what the reader sent: offsets into the chapter's text, the words themselves, a note.
export function cleanMark(m) {
  const chapter = Math.floor(Number(m?.chapter));
  const start = Math.floor(Number(m?.start));
  const end = Math.floor(Number(m?.end));
  if (!Number.isInteger(chapter) || chapter < 0 || chapter > 99999) throw fail(400, 'Which chapter?');
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end - start > 4000) throw fail(400, 'Pick some words first.');
  const text = String(m?.text || '').replace(/\s+/g, ' ').trim().slice(0, 4000);
  if (!text) throw fail(400, 'Pick some words first.');
  return { chapter, start, end, text, note: String(m?.note || '').trim().slice(0, 2000), color: COLORS.includes(m?.color) ? m.color : 'yellow', shared: m?.shared ? 1 : 0 };
}

// Your marks in a book, friends' shared ones in the chapters you've reached (later ones are only counted, so nothing
// is spoiled), and the friends who have the book with where they are. upto: the furthest chapter you've opened.
export function marksFor(user, kind, itemId, { upto = 0, readers = [] } = {}) {
  const mine = db().prepare('SELECT * FROM read_marks WHERE user_id = ? AND kind = ? AND item_id = ? ORDER BY chapter, start').all(user.id, kind, itemId).map((r) => markOut(r));
  if (!canSocial(user)) return { mine, shared: [], ahead: 0, readers: [] };
  const friends = new Set(friendIds(user.id));
  const others = db().prepare('SELECT * FROM read_marks WHERE kind = ? AND item_id = ? AND shared = 1 AND user_id != ? ORDER BY chapter, start').all(kind, itemId, user.id)
    .filter((r) => friends.has(r.user_id));
  return {
    mine,
    shared: others.filter((r) => r.chapter <= upto).map((r) => markOut(r, false)),
    ahead: others.filter((r) => r.chapter > upto).length,
    readers: readers.filter((r) => friends.has(r.userId)).map((r) => ({ ...person(r.userId), percent: r.percent, chapter: r.chapter, at: r.at })).filter((r) => r.id),
  };
}

export function saveMark(user, kind, itemId, body) {
  const op = String(body?.op || 'add');
  if (op === 'add') {
    const m = cleanMark(body);
    const count = db().prepare('SELECT COUNT(*) AS n FROM read_marks WHERE user_id = ?').get(user.id).n;
    if (count >= 20000) throw fail(409, 'That’s a lot of highlights. Remove some first.');
    const r = db().prepare('INSERT INTO read_marks (user_id, kind, item_id, chapter, start, end, text, note, color, shared, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(user.id, kind, itemId, m.chapter, m.start, m.end, m.text, m.note, m.color, canSocial(user) ? m.shared : 0, Date.now());
    return { mark: markOut(db().prepare('SELECT * FROM read_marks WHERE id = ?').get(r.lastInsertRowid)) };
  }
  const id = Math.floor(Number(body?.id));
  const row = db().prepare('SELECT * FROM read_marks WHERE id = ? AND user_id = ? AND kind = ? AND item_id = ?').get(id, user.id, kind, itemId);
  if (!row) throw fail(404, 'That highlight isn’t here any more.');
  if (op === 'delete') { db().prepare('DELETE FROM read_marks WHERE id = ?').run(id); return { ok: true }; }
  if (op !== 'edit') throw fail(400, 'Unknown change.');
  const note = body.note == null ? row.note : String(body.note).trim().slice(0, 2000);
  const color = COLORS.includes(body.color) ? body.color : row.color;
  const shared = body.shared == null ? row.shared : (body.shared && canSocial(user) ? 1 : 0);
  db().prepare('UPDATE read_marks SET note = ?, color = ?, shared = ? WHERE id = ?').run(note, color, shared, id);
  return { mark: markOut(db().prepare('SELECT * FROM read_marks WHERE id = ?').get(id)) };
}

// Every highlight this person made, newest first (the Highlights shelf). titleOf(kind, id) → { title, cover } | null.
export function quotes(user, titleOf, { limit = 300 } = {}) {
  return db().prepare('SELECT * FROM read_marks WHERE user_id = ? ORDER BY at DESC LIMIT ?').all(user.id, limit)
    .map((r) => { const t = titleOf(r.kind, r.item_id); return t ? { ...markOut(r), kind: r.kind, itemId: r.item_id, title: t.title, cover: t.cover || null } : null; })
    .filter(Boolean);
}
// Shared highlights for a profile page (only the ones the person shared with friends, and only friends see them).
export function sharedQuotes(viewer, ownerId, titleOf, limit = 6) {
  if (!viewer?.id || (viewer.id !== ownerId && !areFriends(viewer.id, ownerId))) return [];
  return db().prepare('SELECT * FROM read_marks WHERE user_id = ? AND shared = 1 ORDER BY at DESC LIMIT ?').all(ownerId, limit)
    .map((r) => { const t = titleOf(r.kind, r.item_id); return t ? { text: r.text, note: r.note, title: t.title, cover: t.cover || null, kind: r.kind, itemId: r.item_id, at: r.at } : null; })
    .filter(Boolean);
}
export const forgetItem = (kind, itemId) => db().prepare('DELETE FROM read_marks WHERE kind = ? AND item_id = ?').run(kind, itemId);

// ---------- time spent reading ----------

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
// The reader sends its own date (the person's midnight, not the server's); anything more than a day off is the server's.
export function logTime(user, { kind, secs, day, id = null }) {
  const k = kind === 'comic' ? 'comic' : 'book';
  const s = Math.max(0, Math.min(1800, Math.round(Number(secs) || 0)));
  if (!s) return { ok: true };
  let d = DAY_RE.test(String(day || '')) ? String(day) : dayOf(Date.now());
  if (Math.abs(Date.parse(`${d}T12:00:00Z`) - Date.now()) > 1.6 * DAY) d = dayOf(Date.now());
  db().prepare(`INSERT INTO read_log (user_id, day, kind, secs) VALUES (?, ?, ?, ?)
    ON CONFLICT (user_id, day, kind) DO UPDATE SET secs = MIN(86400, secs + excluded.secs)`).run(user.id, d, k, s);
  const item = Number(id);
  if (Number.isInteger(item) && item > 0) {
    db().prepare(`INSERT INTO read_item_log (user_id, day, kind, item_id, secs) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (user_id, day, kind, item_id) DO UPDATE SET secs = MIN(86400, secs + excluded.secs)`).run(user.id, d, k, item, s);
  }
  return { ok: true };
}

// Clean up history: take one book's (or comic series') reading time off their days, so the reading cards and the
// week graph forget it too. Time logged per title (read_item_log) comes off exactly. Older time was only kept per day,
// so the rest of a day is shared out between the titles they touched that day (touches: [{ at, id, ms }] for every
// title of that kind, from Activity's open / stopped-reading lines and the place saves): all of it when this was the
// only one, else by how long each sitting ran, else evenly. Returns the seconds taken off.
const localDay = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: process.env.TZ || 'Europe/Stockholm' });
export function forgetTime(userId, kind, itemId, touches = []) {
  const k = kind === 'comic' ? 'comic' : 'book';
  const d = db();
  const byDay = new Map(); // day → Map(id → ms)
  for (const t of touches) {
    if (!Number.isFinite(t?.at) || t.id == null) continue;
    const day = localDay(t.at);
    if (!byDay.has(day)) byDay.set(day, new Map());
    const m = byDay.get(day);
    m.set(Number(t.id), (m.get(Number(t.id)) || 0) + Math.max(0, Number(t.ms) || 0));
  }
  const exact = new Map(d.prepare('SELECT day, secs FROM read_item_log WHERE user_id = ? AND kind = ? AND item_id = ?').all(userId, k, itemId).map((r) => [r.day, r.secs]));
  const days = new Set([...exact.keys(), ...[...byDay].filter(([, m]) => m.has(itemId)).map(([day]) => day)]);
  let taken = 0;
  d.exec('BEGIN');
  try {
    for (const day of days) {
      const total = d.prepare('SELECT secs FROM read_log WHERE user_id = ? AND day = ? AND kind = ?').get(userId, day, k)?.secs || 0;
      if (!total) continue;
      let off = exact.get(day) || 0;
      const who = byDay.get(day);
      const done = d.prepare('SELECT 1 FROM read_forgot WHERE user_id = ? AND kind = ? AND item_id = ? AND day = ?').get(userId, k, itemId, day);
      if (who?.has(itemId) && !done) {
        const counted = d.prepare('SELECT COALESCE(SUM(secs), 0) AS s FROM read_item_log WHERE user_id = ? AND day = ? AND kind = ?').get(userId, day, k).s;
        const loose = Math.max(0, total - counted); // the day's time no title was logged against
        const timed = [...who.values()].filter((ms) => ms > 0);
        const fill = timed.length ? timed.reduce((a, b) => a + b, 0) / timed.length : 1;
        const weight = (ms) => (timed.length ? ms || fill : 1);
        const all = [...who.values()].reduce((a, ms) => a + weight(ms), 0);
        off += Math.round(loose * (weight(who.get(itemId)) / all));
        d.prepare('INSERT OR IGNORE INTO read_forgot (user_id, kind, item_id, day) VALUES (?, ?, ?, ?)').run(userId, k, itemId, day);
      }
      off = Math.min(total, off);
      if (!off) continue;
      if (total - off > 0) d.prepare('UPDATE read_log SET secs = ? WHERE user_id = ? AND day = ? AND kind = ?').run(total - off, userId, day, k);
      else d.prepare('DELETE FROM read_log WHERE user_id = ? AND day = ? AND kind = ?').run(userId, day, k);
      taken += off;
    }
    d.prepare('DELETE FROM read_item_log WHERE user_id = ? AND kind = ? AND item_id = ?').run(userId, k, itemId);
    d.exec('COMMIT');
  } catch (e) { d.exec('ROLLBACK'); throw e; }
  return taken;
}
export function markDone(user, kind, itemId, title) {
  db().prepare('INSERT OR IGNORE INTO read_done (user_id, kind, item_id, title, at) VALUES (?, ?, ?, ?, ?)').run(user.id, kind, itemId, String(title || '').slice(0, 300), Date.now());
}

// Mark as not finished (books.js unfinish): out of the finished books, and so out of the year in books.
export function unmarkDone(user, kind, itemId) {
  db().prepare('DELETE FROM read_done WHERE user_id = ? AND kind = ? AND item_id = ?').run(user.id, kind, itemId);
}

// Books they've finished, ever (profile numbers, profiles.js).
export const booksFinished = (userId) => db().prepare("SELECT COUNT(*) AS n FROM read_done WHERE user_id = ? AND kind = 'book'").get(userId).n;

// Days in a row with at least a minute of reading, ending today (or yesterday: today isn't over yet).
export function streakOf(days, today) {
  const set = new Set(days);
  const back = (d, n) => dayOf(Date.parse(`${d}T12:00:00Z`) - n * DAY);
  let start = set.has(today) ? today : set.has(back(today, 1)) ? back(today, 1) : null;
  let n = 0;
  while (start && set.has(back(start, n))) n++;
  // Longest run in the list.
  let best = 0, run = 0, prev = null;
  for (const d of [...set].sort()) { run = prev && back(d, 1) === prev ? run + 1 : 1; best = Math.max(best, run); prev = d; }
  return { streak: n, best };
}

// The reading cards: streak, today, this year (time, finished books, comic chapters).
// kind 'book' (Books tab) or 'comic' (Comics tab) counts only that kind's time; none counts both.
export function stats(user, { today = null, year = null, kind = null, bookOf = () => null, chaptersIn = () => ({ n: 0, series: [] }) } = {}) {
  const t = DAY_RE.test(String(today || '')) ? String(today) : dayOf(Date.now());
  const y = Number(year) || Number(t.slice(0, 4));
  const only = kind === 'book' || kind === 'comic' ? kind : null;
  const rows = db().prepare('SELECT day, kind, secs FROM read_log WHERE user_id = ?').all(user.id).filter((r) => !only || r.kind === only);
  const perDay = new Map();
  for (const r of rows) perDay.set(r.day, (perDay.get(r.day) || 0) + r.secs);
  const active = [...perDay].filter(([, s]) => s >= 60).map(([d]) => d);
  const { streak, best } = streakOf(active, t);
  const inYear = rows.filter((r) => r.day.startsWith(`${y}-`));
  const secs = { book: 0, comic: 0 };
  for (const r of inYear) secs[r.kind] = (secs[r.kind] || 0) + r.secs;
  let topDay = null;
  for (const [d, s] of perDay) if (d.startsWith(`${y}-`) && (!topDay || s > topDay.secs)) topDay = { day: d, secs: s };
  const from = Date.parse(`${y}-01-01T00:00:00Z`) - DAY, to = Date.parse(`${y + 1}-01-01T00:00:00Z`) + DAY;
  const finished = only === 'comic' ? [] : db().prepare("SELECT item_id, title, at FROM read_done WHERE user_id = ? AND kind = 'book' AND at >= ? AND at < ? ORDER BY at").all(user.id, from, to)
    .map((r) => ({ id: r.item_id, title: r.title, at: r.at, cover: bookOf(r.item_id)?.cover || null }));
  const comics = only === 'book' ? { n: 0, series: [] } : chaptersIn(user, from, to);
  return {
    today: perDay.get(t) || 0, streak, best, year: y,
    days: active.filter((d) => d.startsWith(`${y}-`)).length,
    secs: secs.book + secs.comic, bookSecs: secs.book, comicSecs: secs.comic,
    books: finished, chapters: comics.n, series: comics.series, topDay,
    week: Array.from({ length: 7 }, (_, i) => { const d = dayOf(Date.parse(`${t}T12:00:00Z`) - (6 - i) * DAY); return { day: d, secs: perDay.get(d) || 0 }; }),
  };
}

// ---------- the word lookup ----------

const ISO3 = { eng: 'en', swe: 'sv', spa: 'es', ger: 'de', deu: 'de', fre: 'fr', fra: 'fr', ita: 'it', por: 'pt', dut: 'nl', nld: 'nl', nor: 'no', nob: 'nb',
  dan: 'da', fin: 'fi', pol: 'pl', rus: 'ru', ukr: 'uk', tur: 'tr', ara: 'ar', jpn: 'ja', chi: 'zh', zho: 'zh', kor: 'ko', lat: 'la', gre: 'el', ell: 'el' };
export function langCode(l) {
  const s = String(l || '').toLowerCase().trim().split(/[-_]/)[0];
  if (/^[a-z]{2}$/.test(s)) return s;
  return ISO3[s] || 'en';
}
const LANG_NAME = (code) => { try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code === 'no' ? 'nb' : code) || ''; } catch { return ''; } };
const NAME_FIX = { 'Norwegian Bokmål': 'Norwegian Bokmål', Chinese: 'Chinese' };

const htmlText = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#0?39;/g, '\'').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/\s+/g, ' ').trim();

// Wiktionary's REST answer → senses for one language, and the word it's a form of ("whispered" → "whisper").
export function sensesFrom(json, code) {
  const name = NAME_FIX[LANG_NAME(code)] || LANG_NAME(code);
  const list = (json?.[code] || []).concat((json?.other || []).filter((e) => e.language === name));
  let lemma = null;
  const senses = [];
  for (const e of list) {
    const defs = [];
    for (const d of e.definitions || []) {
      const raw = String(d.definition || '');
      const formOf = /form-of-definition/.test(raw) && raw.match(/<a [^>]*title="([^"#]+)"/);
      if (formOf && !lemma) lemma = htmlText(formOf[1]);
      const text = htmlText(raw);
      if (text && !defs.includes(text)) defs.push(text);
      if (defs.length >= 3) break;
    }
    if (defs.length) senses.push({ pos: e.partOfSpeech || '', defs });
    if (senses.length >= 3) break;
  }
  return { senses, lemma };
}
// "{{t+|sv|viska}}" lines in an English entry's Translations → the words in that language.
export function translationsFrom(wikitext, code) {
  const out = [];
  for (const m of String(wikitext || '').matchAll(new RegExp(`\\{\\{t\\+?\\|${code}\\|([^}|]+)`, 'g'))) {
    const w = m[1].trim();
    if (w && !out.includes(w)) out.push(w);
    if (out.length >= 6) break;
  }
  return out;
}

const WIKI = 'https://en.wiktionary.org';
const UA = 'Lilin (self-hosted media server; https://github.com/Tjabooo/lilin)';
const lookups = new Map(); // `${code}:${to}:${word}` → { at, value }
const asked = new Map();   // user id → [times]
async function wiki(path) {
  const r = await fetch(`${WIKI}${path}`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (r.status === 404) return null;
  if (!r.ok) throw fail(502, 'Wiktionary isn’t answering right now.');
  return r.json();
}
const definition = (w) => wiki(`/api/rest_v1/page/definition/${encodeURIComponent(w)}?redirect=true`).catch((e) => { if (e.status) throw e; throw fail(502, 'Wiktionary isn’t answering right now.'); });

export async function define(user, { w, lang, to }) {
  const word = String(w || '').normalize('NFC').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').slice(0, 60);
  if (!word || /\s{2,}/.test(word) || word.split(/\s+/).length > 3) throw fail(400, 'Pick one word to look up.');
  const code = langCode(lang), target = langCode(to || 'en');
  const key = `${code}:${target}:${word}`;
  const hit = lookups.get(key);
  if (hit && Date.now() - hit.at < 7 * DAY) return hit.value;
  const times = (asked.get(user.id) || []).filter((t) => Date.now() - t < MIN);
  if (times.length >= 40) throw fail(429, 'Slow down a little: too many lookups in a minute.');
  asked.set(user.id, [...times, Date.now()]);
  let found = null, shown = word;
  for (const cand of [...new Set([word, word.toLowerCase(), word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()])]) {
    const json = await definition(cand);
    const s = json && sensesFrom(json, code);
    if (s?.senses.length) { found = s; shown = cand; break; }
  }
  let lemma = null;
  // Only "past tense of …"? Show the word it comes from too.
  if (found?.lemma && found.lemma.toLowerCase() !== shown.toLowerCase()) {
    const json = await definition(found.lemma).catch(() => null);
    const s = json && sensesFrom(json, code);
    if (s?.senses.length) lemma = { word: found.lemma, senses: s.senses };
  }
  // Translations into the reader's own language, from the English entry (only when the book is in English).
  let translations = [];
  if (code === 'en' && target !== 'en') {
    const page = (lemma?.word || shown).toLowerCase();
    const json = await wiki(`/w/api.php?action=parse&page=${encodeURIComponent(page)}&prop=wikitext&format=json&formatversion=2&redirects=1`).catch(() => null);
    translations = translationsFrom(json?.parse?.wikitext, target);
  }
  const value = {
    word: shown, lang: code, senses: found?.senses || [], lemma, translations, to: target,
    url: `${WIKI}/wiki/${encodeURIComponent(lemma?.word || shown)}#${encodeURIComponent((NAME_FIX[LANG_NAME(code)] || LANG_NAME(code)).replace(/ /g, '_'))}`,
  };
  lookups.set(key, { at: Date.now(), value });
  if (lookups.size > 3000) lookups.delete(lookups.keys().next().value);
  return value;
}

// ---------- who's this? ----------

// A name's first mention in the chapters up to `upto` (never later: no spoilers), how often it comes up, and a line
// around the first time. texts: the chapters' plain text, in order.
export function mentions(texts, name, upto) {
  const n = String(name || '').normalize('NFC').replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').slice(0, 60);
  if (!n || n.length < 2) throw fail(400, 'Pick a name.');
  const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'gu');
  let first = null, count = 0, chapters = 0, last = null;
  for (let c = 0; c <= Math.min(upto, texts.length - 1); c++) {
    const t = texts[c] || '';
    let k = 0, any = false;
    for (const m of t.matchAll(re)) {
      count++; any = true;
      if (!first) first = { chapter: c, index: k, snippet: around(t, m.index, n.length) };
      last = { chapter: c, index: k, snippet: around(t, m.index, n.length) };
      k++;
    }
    if (any) chapters++;
  }
  return { name: n, count, chapters, first, last: last && first && (last.chapter !== first.chapter || last.index !== first.index) ? last : null };
}
function around(t, at, len) {
  let a = Math.max(0, at - 160), b = Math.min(t.length, at + len + 160);
  const before = t.slice(a, at), after = t.slice(at + len, b);
  const s = Math.max(before.lastIndexOf('. '), before.lastIndexOf('! '), before.lastIndexOf('? '), before.lastIndexOf('\n'));
  if (s >= 0) a += s + 2;
  const e = after.search(/[.!?](\s|$)/);
  if (e >= 0) b = at + len + e + 1;
  return `${a > 0 && s < 0 ? '…' : ''}${t.slice(a, b).replace(/\s+/g, ' ').trim()}${b < t.length && e < 0 ? '…' : ''}`;
}

// ---------- new chapters of followed comics ----------

// Remembers each followed series' chapter count and says which grew: [{ mangaId, title, added, latest }].
// First sight of a series only records it.
export function newChapters(series) {
  const out = [];
  const get = db().prepare('SELECT n, top_id FROM manga_seen WHERE manga_id = ?');
  const put = db().prepare('INSERT INTO manga_seen (manga_id, n, top_id, at) VALUES (?, ?, ?, ?) ON CONFLICT (manga_id) DO UPDATE SET n = excluded.n, top_id = excluded.top_id, at = excluded.at');
  for (const s of series) {
    if (!s.chapters?.length) continue;
    const top = s.chapters[s.chapters.length - 1];
    const was = get.get(s.id);
    put.run(s.id, s.chapters.length, top.id, Date.now());
    if (!was || was.top_id === top.id || s.chapters.length <= was.n) continue;
    const from = s.chapters.findIndex((c) => c.id === was.top_id);
    const added = from >= 0 ? s.chapters.length - 1 - from : s.chapters.length - was.n;
    if (added > 0 && added <= 50) out.push({ mangaId: s.id, title: s.title, added, latest: { id: top.id, name: top.name }, followers: s.followers || [] });
  }
  return out;
}
