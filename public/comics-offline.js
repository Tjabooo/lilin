// Comics without a connection. Used by the Comics tab (manga.js) and by kept-comic.html, the page that opens saved chapters
// when Lilin can't be reached:
//
// - What's saved: manga.js puts a chapter's answer and its pages in the browser's cache (sw.js answers from it when the
//   network doesn't); localStorage 'lilin:offline:comics' lists them:
//   { chapterId: { series, seriesId, kind, name, num, pages, bytes, cover, at } }.
// - Reading: api() wraps Lilin's own request function. Your place in a chapter is kept on this device before it's sent
//   ('lilin:comics:places') and, for a saved chapter, stays after: the saved copy only knows the place from the day it was
//   saved. Reading time that can't be sent waits too ('lilin:comics:time'). sync() sends what waited, with when it was
//   read: a chapter read further on another device since keeps that place (src/manga.js progress).
import { CACHE, isAway } from './books-offline.js';

const KEY = 'lilin:offline:comics', PLACES = 'lilin:comics:places', TIME = 'lilin:comics:time', WHO = 'lilin:offline:who';
const CHAPTER = /^\/api\/manga\/chapter\/(\d+)$/, SERIES = /^\/api\/manga\/series\/(\d+)$/;
// Refused for good (the chapter is gone), not unreachable, signed out or a server that's having a moment.
const refused = (e) => e?.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status);
// A chapter's number: the source's own, else the one in its name ("Chapter 12.5").
const numOf = (c) => (Number.isFinite(c.num) ? c.num : Number((String(c.name || '').match(/(\d+(?:\.\d+)?)/) || [])[1]));

// Where to go on in a series' chapters (each with its `read`): the one you're in, the one after the last you finished, else
// the first.
export function goOn(list) {
  const last = list.filter((c) => c.read).sort((a, b) => b.read.at - a.read.at)[0];
  if (!last) return list[0];
  return last.read.done ? list[list.indexOf(last) + 1] || last : last;
}

export function createComicsOffline(env = globalThis) {
  const ls = env.localStorage;
  const read = (k) => { try { const v = JSON.parse(ls.getItem(k)); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
  const write = (k, v) => { try { ls.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
  const store = () => env.caches.open(CACHE);
  const cachedJson = async (url) => { try { return (await (await (await store()).match(url, { ignoreVary: true }))?.json()) || null; } catch { return null; } };

  // ---------- what's saved ----------
  const all = () => read(KEY);
  const isSaved = (id) => Boolean(all()[id]);
  // The saved chapters as series, each with its chapters in reading order.
  function series() {
    const out = new Map();
    for (const [id, c] of Object.entries(all())) {
      if (!c) continue;
      const key = c.seriesId ?? c.series;
      const s = out.get(key) || { id: c.seriesId ?? null, title: c.series, kind: c.kind || null, cover: c.cover, at: 0, bytes: 0, chapters: [] };
      s.chapters.push({ id: Number(id), name: c.name, num: numOf(c), pages: c.pages || 0, bytes: c.bytes || 0, at: c.at || 0 });
      s.at = Math.max(s.at, c.at || 0); s.bytes += c.bytes || 0;
      out.set(key, s);
    }
    for (const s of out.values()) s.chapters.sort((a, b) => (Number.isFinite(a.num) && Number.isFinite(b.num) ? a.num - b.num : 0) || a.at - b.at);
    return [...out.values()];
  }
  const seriesOf = (id) => series().find((s) => s.chapters.some((c) => c.id === Number(id))) || null;
  // Takes chapters off this device: pages, answer and listing, and the cover with the series' last one.
  async function uncache(ids) {
    try {
      const c = await store(), pages = new Set();
      // A chapter that came from another copy has that copy's page addresses: the saved chapter lists them.
      for (const id of ids) for (const u of (await cachedJson(`/api/manga/chapter/${id}`))?.pages || []) pages.add(u);
      for (const req of await c.keys()) {
        const p = new URL(req.url).pathname;
        if (pages.has(p) || ids.some((id) => p === `/api/manga/chapter/${id}` || p.startsWith(`/api/manga/page/${id}/`))) await c.delete(req);
      }
    } catch { /* nothing cached */ }
  }
  async function drop(ids) {
    await uncache(ids);
    const list = all(), covers = new Set(ids.map((id) => list[id]?.cover));
    for (const id of ids) delete list[id];
    write(KEY, list);
    for (const c of Object.values(list)) covers.delete(c.cover);
    try { const c = await store(); for (const url of covers) if (url) await c.delete(url); } catch { /* nothing cached */ }
    const places = read(PLACES);
    for (const k of Object.keys(places)) if (places[k].sent && ids.some((id) => k.endsWith(`:${id}`))) delete places[k];
    write(PLACES, places);
  }

  // ---------- your place ----------
  let user = null; // the page that knows who's signed in says so (sync); saved chapters are opened by whoever that last was
  const who = () => { if (user != null) return user; try { return JSON.parse(ls.getItem(WHO)); } catch { return null; } };
  const keyOf = (id) => `${who() ?? ''}:${id}`;
  function placeOf(id) {
    const all = read(PLACES), a = all[keyOf(id)], b = who() == null ? null : all[`:${id}`]; // (kept before anyone was known here)
    return a && b ? (a.at >= b.at ? a : b) : a || b || null;
  }
  // Where you are in a saved chapter, for a list of them: this device's word, or the one that was saved with it.
  const readOf = async (id) => { const r = withPlace(id, { read: (await cachedJson(`/api/manga/chapter/${id}`))?.read || null }).read; return r?.at || r?.done ? { at: 0, page: 0, ...r } : null; };
  const resume = async (s) => goOn(await Promise.all(s.chapters.map(async (c) => ({ ...c, read: await readOf(c.id) }))));
  function keep(id, place) { const o = read(PLACES); o[keyOf(id)] = place; write(PLACES, o); }
  // Lilin has it: a saved chapter's place stays (marked sent), any other is let go. A newer one kept meanwhile isn't touched.
  function settle(key, at) {
    const o = read(PLACES);
    if (o[key]?.at !== at) return;
    if (isSaved(key.split(':')[1])) o[key].sent = true; else delete o[key];
    write(PLACES, o);
  }
  // The answer's place, or the one on this device when that's newer.
  function withPlace(id, c) {
    const p = placeOf(id);
    if (!p || (c.read?.at || 0) >= p.at) return c;
    return { ...c, read: { ...(c.read || {}), page: p.page, pos: p.pos || 0, done: p.done || Boolean(c.read?.done), at: p.at } };
  }
  function addTime({ id, day, secs }) {
    const o = read(TIME), k = `${who() ?? ''}|${id ?? ''}|${day}`;
    o[k] = (o[k] || 0) + secs; write(TIME, o);
  }

  // A saved chapter as the reader opens it on a plane: the chapters either side are the ones that are here. `missing`: the
  // one that follows but isn't, and `skipTo`: the next that is.
  async function keptChapter(id) {
    const c = await cachedJson(`/api/manga/chapter/${id}`);
    if (!c?.pages) return null;
    const list = seriesOf(id)?.chapters || [], i = list.findIndex((x) => x.id === Number(id));
    const side = (x) => (x ? { id: x.id, name: x.name } : null);
    const has = (x) => Boolean(x) && list.some((y) => y.id === x.id);
    const after = side(list[i + 1]);
    const next = has(c.next) ? c.next : c.next ? null : after; // the newest one when it was saved: a later save may follow it
    const prev = has(c.prev) ? c.prev : null;
    return withPlace(id, { ...c, chapter: { ...c.chapter, id: Number(id) }, prev, next, ...(next ? {} : c.next ? { missing: c.next, skipTo: after } : { last: true }) });
  }
  // The saved chapters as the reader's chapter picker (newest first, as the server sends them).
  const keptSeries = (id) => {
    const s = series().find((x) => x.id === id);
    return s ? { series: { id, title: s.title, kind: s.kind }, chapters: s.chapters.slice().reverse().map((c) => ({ id: c.id, name: c.name })) } : null;
  };

  // request: Lilin's own api(). keptOnly: the saved copy answers and nothing is asked of the network while reading
  // (kept-comic.html: on a plane's Wi-Fi every request hangs before it fails); what's kept goes with sync().
  function api(request, { keptOnly = false } = {}) {
    return async (path, opts = {}) => {
      const ch = CHAPTER.exec(path)?.[1], se = SERIES.exec(path)?.[1];
      if (ch) {
        if (keptOnly) { const c = await keptChapter(ch); if (c) return c; }
        try {
          const c = await request(path, opts);
          const p = placeOf(ch);
          if (isSaved(ch) && c.read?.at > (p?.at || 0)) keep(ch, { page: c.read.page, pages: c.pages.length, pos: c.read.pos || 0, done: Boolean(c.read.done), at: c.read.at, sent: true }); // read on elsewhere since
          return withPlace(ch, c);
        } catch (e) {
          const c = isAway(e) && !keptOnly ? await keptChapter(ch) : null;
          if (c) return c;
          throw e;
        }
      }
      if (se) {
        const kept = keptSeries(Number(se));
        if (keptOnly && kept) return kept;
        return request(path, opts).catch((e) => { if (isAway(e) && kept) return kept; throw e; });
      }
      if (path === '/api/manga/progress') {
        const b = JSON.parse(opts.body), id = b.chapterId, was = placeOf(id), at = Date.now(), key = keyOf(id);
        // Kept here first: closing the app before the answer comes (or a connection that only hangs) loses nothing.
        keep(id, { page: b.page, pages: b.pages, pos: b.pos || 0, done: b.page >= b.pages - 1 || Boolean(was?.done), at });
        if (keptOnly) return { ok: true, kept: true };
        try { const r = await request(path, opts); settle(key, at); return r; }
        catch (e) {
          if (isAway(e)) return { ok: true, kept: true };
          if (refused(e)) { const o = read(PLACES); if (o[key]?.at === at) { if (was) o[key] = was; else delete o[key]; write(PLACES, o); } }
          throw e;
        }
      }
      if (path === '/api/manga/mark') { // marked read or unread by hand: that's the word on it now
        const r = await request(path, opts), o = read(PLACES);
        for (const id of JSON.parse(opts.body).chapterIds || []) { delete o[keyOf(id)]; delete o[`:${id}`]; }
        write(PLACES, o);
        return r;
      }
      if (path === '/api/reading/time') {
        const b = JSON.parse(opts.body);
        if (keptOnly) { addTime(b); return { ok: true }; }
        return request(path, opts).catch((e) => { if (!isAway(e)) throw e; addTime(b); return { ok: true }; });
      }
      if (path === '/api/reading/left' && keptOnly) return {};
      return request(path, opts);
    };
  }

  // ---------- back online ----------
  let syncing = null;
  function sync(request, { me = null } = {}) {
    if (me != null) { user = me; write(WHO, me); }
    const mine = (u) => u === '' || who() == null || u === String(who()); // someone else signed in here since: theirs waits for them
    const post = (path, body) => request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const go = async () => {
      let sent = 0;
      const waiting = Object.entries(read(PLACES)).filter(([k, p]) => !p.sent && mine(k.split(':')[0])).sort((a, b) => a[1].at - b[1].at);
      for (const [k, p] of waiting) {
        try { await post('/api/manga/progress', { chapterId: Number(k.split(':')[1]), page: p.page, pages: p.pages, pos: p.pos, at: p.at }); sent++; }
        catch (e) { if (!refused(e)) return sent; } // refused: let go of it
        settle(k, p.at);
      }
      for (const k of Object.keys(read(TIME))) {
        const [u, id, day] = k.split('|');
        if (!mine(u)) continue;
        for (;;) {
          const left = Math.round(read(TIME)[k] || 0), secs = Math.min(1800, left);
          if (secs > 0) try { await post('/api/reading/time', { kind: 'comic', id: Number(id) || null, day, secs, late: true }); sent++; } catch (e) { if (!refused(e)) return sent; }
          const o = read(TIME); o[k] = (o[k] || 0) - secs; // (what was read while it was on its way stays)
          const more = o[k] > 0; if (!more) delete o[k];
          write(TIME, o);
          if (!more || secs <= 0) break;
        }
      }
      return sent;
    };
    syncing ||= Promise.resolve(env.navigator?.locks ? env.navigator.locks.request('lilin-comics-sync', { ifAvailable: true }, (lock) => (lock ? go() : 0)) : go())
      .catch(() => 0).finally(() => { syncing = null; });
    return syncing;
  }

  return { all, list: series, seriesOf, isSaved, placeOf, readOf, resume, uncache, drop, api, sync };
}

let shared = null;
export const comicsOffline = () => (shared ||= createComicsOffline());
