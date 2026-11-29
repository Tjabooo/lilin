// Library screensaver for the TV apps (tv/rust/src/screens/screensaver.rs): when a TV sits on a menu for a while it
// shows a slow slideshow of backdrops from titles on the server. This builds the deck: one slide per film or show,
// from this person's library and what else is on the server (never whose copy it is), with a short line when there
// is something to say:
//   { kind: 'pick', name }      someone else gave it a thumbs up ("ebi’s pick"), the most recent one;
//   { kind: 'added', at }       it came into your library in the last few days;
//   { kind: 'episode', at }     a show you already had got a new episode in the last few days.
// Picks follow the title page's "Liked by" rules: restricted people see nobody's (friends: Restrict), nobody sees a
// restricted person's, and someone who hides the title from their profile isn't named. Titles you gave a thumbs down
// are left out. The TV asks each slide's logo and textless backdrop from /api/title/<type>/<id>/page as it goes.
import { database, isRestricted, restrictedIds } from './accounts.js';
import { hiddenBy } from './profile-hidden.js';

export const DECK_SIZE = 40;
export const RECENT_DAYS = 6;
const DAY = 86400000;

const int = (v) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
const yearOf = (v) => (/^\d{4}$/.test(String(v ?? '')) ? Number(v) : null);

// One entry per film (TMDB id) or show, from a library view ({ items, server, shows } as /api/library sends it).
// mine: it's in this person's library; firstAdded / lastAdded: when its videos came into it.
export function titlesOf(view) {
  const out = new Map();
  const showById = new Map((view?.shows || []).map((s) => [s.id, s]));
  const take = (it, mine) => {
    if (it.season != null || it.show) {
      const sh = showById.get(it.show);
      const tmdbId = int(sh?.tmdbId);
      if (!tmdbId) return;
      const key = `tv:${tmdbId}`;
      const t = out.get(key) || { key, type: 'tv', tmdbId, title: sh.title || '', year: yearOf(sh.year),
        backdrop: sh.backdrop || null, poster: sh.poster || null, mine: false, firstAdded: null, lastAdded: null };
      add(t, it, mine);
      out.set(key, t);
      return;
    }
    const tmdbId = int(it.tmdbId);
    if (!tmdbId) return;
    const key = `movie:${tmdbId}`;
    const t = out.get(key) || { key, type: 'movie', tmdbId, title: it.filmTitle || it.title || '', year: yearOf(it.year),
      backdrop: it.backdrop || null, poster: it.poster || null, mine: false, firstAdded: null, lastAdded: null };
    if (!t.backdrop && it.backdrop) t.backdrop = it.backdrop;
    add(t, it, mine);
    out.set(key, t);
  };
  const add = (t, it, mine) => {
    if (!mine) return;
    t.mine = true;
    const at = Number(it.addedAt) || null;
    if (!at) return;
    t.firstAdded = t.firstAdded == null ? at : Math.min(t.firstAdded, at);
    t.lastAdded = t.lastAdded == null ? at : Math.max(t.lastAdded, at);
  };
  for (const it of view?.items || []) take(it, true);
  for (const it of view?.server || []) take(it, false);
  return out;
}

// Who else liked each of these titles, as { key: userId } (the most recent like), under the "Liked by" rules above.
export function picksFor(viewer, keys) {
  const out = new Map();
  if (!viewer || isRestricted(viewer)) return out;
  const wanted = [...new Set(keys)].filter((k) => /^(movie|tv):\d{1,9}$/.test(k)).slice(0, 2000);
  if (!wanted.length) return out;
  const hide = restrictedIds();
  const rows = [];
  for (let i = 0; i < wanted.length; i += 400) {
    const part = wanted.slice(i, i + 400);
    rows.push(...database().prepare(`SELECT title_key, user_id, updated_at FROM ratings WHERE value = 1 AND user_id != ?
      AND title_key IN (${part.map(() => '?').join(',')})`).all(viewer.id, ...part));
  }
  rows.sort((a, b) => b.updated_at - a.updated_at);
  const hidden = new Map();
  for (const r of rows) {
    if (out.has(r.title_key) || hide.has(r.user_id)) continue;
    if (!hidden.has(r.title_key)) hidden.set(r.title_key, hiddenBy(r.title_key));
    if (hidden.get(r.title_key).has(r.user_id)) continue;
    out.set(r.title_key, r.user_id);
  }
  return out;
}

function shuffle(list, rand) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// The line under a slide's logo, or null.
export function lineFor(t, pickName, now) {
  if (pickName) return { kind: 'pick', name: pickName };
  const since = now - RECENT_DAYS * DAY;
  if (t.mine && t.firstAdded && t.firstAdded >= since && t.firstAdded <= now) return { kind: 'added', at: t.firstAdded };
  if (t.mine && t.type === 'tv' && t.lastAdded && t.lastAdded >= since && t.lastAdded <= now) return { kind: 'episode', at: t.lastAdded };
  return null;
}

// The slides, best first: titles with a line and plain ones take turns (so the lines don't all come at once), new
// arrivals and picks before the rest, the rest shuffled. Only titles TMDB knows (an id and a backdrop to fall back on).
export function buildDeck(titles, picks, { now = Date.now(), rand = Math.random, limit = DECK_SIZE, nameOf = () => '', disliked = new Set() } = {}) {
  const pool = [...titles.values()].filter((t) => t.tmdbId && t.backdrop && !disliked.has(t.key));
  const slides = pool.map((t) => {
    const who = picks.get(t.key);
    const name = who != null ? String(nameOf(who) || '').trim() : '';
    return { t, line: lineFor(t, name, now) };
  });
  const fresh = (s) => (s.line?.at ? s.line.at : 0);
  const lined = shuffle(slides.filter((s) => s.line), rand).sort((a, b) => fresh(b) - fresh(a));
  // Yours a little more often than other people's: two of yours for each one only on the server.
  const plainMine = shuffle(slides.filter((s) => !s.line && s.t.mine), rand);
  const plainServer = shuffle(slides.filter((s) => !s.line && !s.t.mine), rand);
  const plain = [];
  while (plainMine.length || plainServer.length) {
    if (plainMine.length) plain.push(plainMine.shift());
    if (plainMine.length) plain.push(plainMine.shift());
    if (plainServer.length) plain.push(plainServer.shift());
  }
  const order = [];
  while (order.length < limit && (lined.length || plain.length)) {
    if (lined.length) order.push(lined.shift());
    if (order.length < limit && plain.length) order.push(plain.shift());
  }
  return order.map(({ t, line }) => ({
    key: t.key, type: t.type, tmdbId: t.tmdbId, title: t.title, year: t.year, backdrop: t.backdrop, poster: t.poster,
    ...(line ? { line } : {}),
  }));
}

// GET /api/tv/screensaver: { slides, at } for the person signed in on the TV.
export function deckFor(user, view, { nameOf, disliked, now = Date.now(), rand = Math.random, limit = DECK_SIZE } = {}) {
  const titles = titlesOf(view);
  const picks = picksFor(user, [...titles.keys()]);
  return { slides: buildDeck(titles, picks, { now, rand, limit, nameOf, disliked }), at: now };
}
