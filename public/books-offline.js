// Books without a connection. Two halves, used by the app (books.js, book-reader.js) and by kept-book.html, the page
// that opens saved books when Lilin can't be reached:
//
// - Saving: a book's chapters, pictures, cover, highlights and bookmarks go in the browser's cache (sw.js answers from
//   it when the network doesn't), a few at a time, each tried again when the connection wobbles. A save that's cut off
//   goes on where it was. localStorage 'lilin:offline:books' lists them:
//   { id: { title, authors, cover, at, bytes, have, of, sig, done } } (saves from before 12-22 have no `done`: they are).
// - Reading: api() wraps Lilin's own request function. What can't be sent waits on this device and goes later: your place
//   ('lilin:books:unsent:<id>'), highlights, notes, bookmarks and reading time ('lilin:books:outbox'). Search and Who's
//   this? look through the saved copy.
import { searchTexts, mentions } from './book-text.js';

export const CACHE = 'lilin-reading-v1';
const KEY = 'lilin:offline:books', OUTBOX = 'lilin:books:outbox', UNSENT = 'lilin:books:unsent:', WHO = 'lilin:offline:who';
const AT_ONCE = 4, RETRY = [600, 2000, 5000];
// The reader's typefaces, kept once for all saved books (the page set in sw.js is only code and styles).
export const FONTS = ['literata-normal-latin', 'literata-normal-latin-ext', 'literata-italic-latin', 'literata-italic-latin-ext',
  ...['normal-400', 'normal-700', 'italic-400', 'italic-700'].flatMap((x) => [`atkinson-hyperlegible-${x}-latin`, `atkinson-hyperlegible-${x}-latin-ext`]),
  'opendyslexic-400', 'opendyslexic-700'].map((x) => `/fonts/${x}.woff2`);
// The server is unreachable or restarting (Cloudflare's own errors included), not refusing.
const DOWN = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530]);
export const isAway = (e) => Boolean(e?.offline) || DOWN.has(e?.status);
const BOOK_PATH = /^\/api\/books\/(\d+)(?:\/([a-z]+)(?:\/(\d+))?)?(?:\?(.*))?$/;
const BLOCK_END = /<\/(?:p|div|h[1-6]|li|blockquote|dd|dt|td|th|tr|pre|figcaption|caption)>|<br\s*\/?>|<hr\s*\/?>/gi;

export function createOffline(env = globalThis) {
  const ls = env.localStorage;
  const read = (k, dflt) => { try { return JSON.parse(ls.getItem(k)) ?? dflt; } catch { return dflt; } };
  const write = (k, v) => { try { ls.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
  const wait = (ms) => new Promise((r) => { env.setTimeout(r, ms); });
  const listeners = new Set();
  const changed = (id) => { for (const fn of listeners) fn(id); };
  const jobs = new Map(); // book id → { have, of, stop }: saves under way

  // ---------- what's saved ----------
  const supported = () => { try { return Boolean(env.caches && env.navigator?.serviceWorker); } catch { return false; } };
  const all = () => { const o = read(KEY, {}); return o && typeof o === 'object' ? o : {}; };
  const entry = (id) => all()[id] || null;
  const isSaved = (id) => { const e = entry(id); return Boolean(e) && e.done !== false; };
  const patch = (id, more) => { const o = all(); o[id] = { ...o[id], ...more }; return write(KEY, o); };
  const list = () => Object.entries(all()).filter(([, e]) => e).map(([id, e]) => ({ id: Number(id), ...e, done: e.done !== false })).sort((a, b) => (b.at || 0) - (a.at || 0));
  const store = () => env.caches.open(CACHE);
  const cached = async (url) => { try { return (await (await store()).match(url, { ignoreVary: true })) || null; } catch { return null; } };
  const cachedJson = async (url) => { const r = await cached(url); try { return r ? await r.json() : null; } catch { return null; } };

  // ---------- saving ----------
  const sigOf = (info) => `${info.size}:${info.chapters.length}`;
  const stopped = () => Object.assign(new Error('stopped'), { stopped: true });
  // One file, tried again when the connection drops; a refusal (404, signed out) isn't. The header tells sw.js to stay
  // out of it: its answer could be the old copy.
  async function grab(url, job) {
    for (let t = 0; ; t++) {
      if (job?.stop) throw stopped();
      let r = null;
      try { r = await env.fetch(url, { credentials: 'same-origin', headers: { 'X-Lilin-Save': '1' } }); } catch { /* no connection: again */ }
      if (r?.ok && !r.redirected) return r;
      if (r && !DOWN.has(r.status) && r.status !== 429 && r.status !== 500) throw Object.assign(new Error(`${r.status}`), { status: r.status });
      if (t >= RETRY.length) throw Object.assign(new Error('offline'), { offline: true });
      await wait(RETRY[t]);
    }
  }
  // Stored as a fresh response: just the bytes and their type, no headers that could keep it from being found again.
  async function put(c, url, job) {
    const r = await grab(url, job);
    const blob = await r.blob();
    await c.put(url, new env.Response(blob, { headers: { 'Content-Type': r.headers.get('Content-Type') || '' } }));
    return blob;
  }
  // The pictures a chapter shows, as the reader will ask for them (books' own files only).
  function pictures(id, ch) {
    const out = new Set();
    for (const m of String(ch.html || '').matchAll(/<(?:img|image)\b[^>]*?\s(?:src|xlink:href|href)=["']([^"']+)["']/gi)) {
      const raw = m[1].replace(/&amp;/g, '&').trim();
      if (!raw || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) continue;
      try {
        const u = new URL(raw, `http://book.invalid/${String(ch.base || '').split('/').map(encodeURIComponent).join('/')}`);
        if (u.host === 'book.invalid') out.add(`/api/books/${id}/res?p=${encodeURIComponent(decodeURIComponent(u.pathname.slice(1)))}`);
      } catch { /* not an address */ }
    }
    return [...out];
  }
  // sw.js keeps the page saved books open in without a connection. True when it's all there.
  async function pageReady() {
    try {
      const sw = env.navigator.serviceWorker;
      sw.register?.('/sw.js', { scope: '/' }).catch(() => {}); // on a first visit it may not be there yet
      const reg = await Promise.race([sw.ready, wait(8000).then(() => null)]);
      if (!reg) return false;
      if (await env.caches.match('/kept-book.html') && await env.caches.match('/offline.html')) return true;
      const talk = new env.MessageChannel();
      return await new Promise((resolve) => {
        const timer = env.setTimeout(() => resolve(false), 20000);
        talk.port1.onmessage = (e) => { env.clearTimeout(timer); resolve(Boolean(e.data)); };
        (sw.controller || reg.active).postMessage({ type: 'lilin:keep-player' }, [talk.port2]);
      });
    } catch { return false; }
  }
  // Saves a book, or goes on with one that was cut off. Resolves to { ok } or { ok: false, stopped | full | offline | page }.
  // refresh: the copy is there but the book changed on the server; the old copy stays usable meanwhile.
  function save(book, { refresh = false } = {}) {
    const running = jobs.get(book.id);
    if (running) return running.promise;
    const job = { have: 0, of: book.parts || 0, stop: false };
    jobs.set(book.id, job);
    job.promise = run(book, job, refresh).then(
      () => ({ ok: true }),
      (e) => ({ ok: false, stopped: Boolean(e?.stopped), full: e?.name === 'QuotaExceededError', offline: Boolean(e?.offline), page: Boolean(e?.page) }),
    ).then((r) => { jobs.delete(book.id); changed(book.id); return r; });
    changed(book.id);
    return job.promise;
  }
  async function run(book, job, refresh) {
    const id = book.id, url = `/api/books/${id}`;
    env.navigator.storage?.persist?.()?.catch?.(() => {}); // asks the browser not to clear it when room runs low
    const c = await store();
    const infoBlob = await put(c, url, job);
    const info = JSON.parse(await infoBlob.text());
    const sig = sigOf(info), was = entry(id);
    const goOn = !refresh && was?.sig === sig; // the same file as last time: chapters already here stay
    const keepDone = refresh && was && was.done !== false;
    let bytes = infoBlob.size;
    job.of = info.chapters.length;
    if (!patch(id, { title: info.title || book.title, authors: info.authors || book.authors || [], cover: info.cover || null, at: was?.at || Date.now(), of: job.of, have: 0, sig, done: Boolean(keepDone) })) {
      throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    }
    for (const extra of [info.cover, `${url}/marks`, `${url}/bookmarks`]) {
      if (extra) await put(c, extra, job).then((b) => { bytes += b.size; }).catch((e) => { if (e.stopped || e.offline || e.name === 'QuotaExceededError') throw e; });
    }
    let next = 0, failed = null;
    const worker = async () => {
      while (next < job.of && !failed) {
        const i = next++;
        try {
          const chUrl = `${url}/chapter/${i}`;
          let blob = goOn ? await cached(chUrl).then((r) => r?.blob()) : null;
          blob ||= await put(c, chUrl, job);
          bytes += blob.size;
          for (const pic of pictures(id, JSON.parse(await blob.text()))) {
            const have = goOn ? await cached(pic) : null;
            // a picture the book lists but doesn't have is hidden by the reader; a lost connection is worth another go
            const b = have ? await have.blob() : await put(c, pic, job).catch((e) => { if (e.stopped || e.offline || e.name === 'QuotaExceededError') throw e; return null; });
            bytes += b?.size || 0;
          }
          if (job.stop) throw stopped();
          job.have++;
          changed(id);
        } catch (e) { failed ||= e; }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    if (failed) { if (!keepDone) patch(id, { have: job.have, bytes }); throw failed; }
    for (const f of FONTS) if (!(await cached(f))) await put(c, f, job).catch((e) => { if (e.name === 'QuotaExceededError') throw e; }); // no font: the device's own serif
    if (!(await pageReady())) throw Object.assign(new Error('page'), { page: true });
    patch(id, { have: job.of, bytes, done: true, at: Date.now() });
  }
  const stop = (id) => { const j = jobs.get(id); if (j) { j.stop = true; changed(id); } };
  async function drop(id) {
    const j = jobs.get(id);
    if (j) { j.stop = true; await j.promise; }
    const e = entry(id);
    const o = all(); delete o[id]; write(KEY, o);
    try {
      const c = await store();
      const mine = new RegExp(`^/api/books/(?:${Number(id)}(?:/|$)|cover/${Number(id)}$)`);
      const last = !Object.keys(o).length;
      for (const req of await c.keys()) { const p = new URL(req.url).pathname; if (mine.test(p) || (last && FONTS.includes(p))) await c.delete(req); }
      if (e?.cover) await c.delete(e.cover);
    } catch { /* nothing cached */ }
    changed(id);
  }
  // Opened with a connection: the saved copy follows a book whose file was replaced on the server.
  function follow(info) {
    const e = info && entry(info.id);
    if (!e || jobs.has(info.id) || info.missing || info.broken || !info.chapters?.length) return;
    if (e.done === false || e.sig !== sigOf(info)) save(info, { refresh: e.done !== false });
  }

  // ---------- reading without a connection ----------
  const seen = new Map(); // 'marks:7' → the last answer, for changes made on top of it
  const who = () => { const v = read(WHO, null); return v == null ? null : v; };
  const outbox = () => { const o = read(OUTBOX, []); return Array.isArray(o) ? o : []; };
  const ids = new Map(); // a highlight or bookmark made offline (a negative id) → the server's id once it's sent
  let nextTmp = -1, sending = null;
  const newTmp = () => { nextTmp = Math.min(nextTmp, ...outbox().map((x) => x.tmp || 0)) - 1; return nextTmp; };
  const queue = (item) => { const o = outbox(); o.push({ uid: `${Date.now()}-${Math.round(Math.random() * 1e9)}`, u: who(), t: Date.now(), ...item }); return write(OUTBOX, o); };
  const order = (a, b) => a.chapter - b.chapter || (a.start ?? a.offset) - (b.start ?? b.offset);

  // The server's list with this device's unsent changes on it.
  function withMine(kind, id, items) {
    let out = [...(items || [])];
    for (const x of outbox()) {
      if (x.kind !== kind || x.book !== id) continue;
      const b = x.body;
      if (b.op === 'add') out.push(kind === 'marks' ? { id: x.tmp, chapter: b.chapter, start: b.start, end: b.end, text: b.text, note: b.note || '', color: b.color || 'yellow', shared: Boolean(b.shared), at: x.t }
        : { id: x.tmp, chapter: b.chapter, offset: b.offset, percent: b.percent || 0, snippet: b.snippet || '', at: x.t });
      else if (b.op === 'delete') out = out.filter((m) => m.id !== b.id);
      else if (b.op === 'edit') { const { op, id: mid, ...more } = b; out = out.map((m) => (m.id === mid ? { ...m, ...more } : m)); }
    }
    return out.sort(order);
  }
  const listOf = (kind, data) => (kind === 'marks' ? data?.mine : data?.bookmarks) || [];
  const dressed = (kind, id, data) => (kind === 'marks' ? { shared: [], ahead: 0, readers: [], ...data, mine: withMine(kind, id, data?.mine) } : { ...data, bookmarks: withMine(kind, id, data?.bookmarks) });
  async function baseOf(kind, id) { return seen.get(`${kind}:${id}`) || (await cachedJson(`/api/books/${id}/${kind}`)) || {}; }
  // A highlight or bookmark changed here: kept in the outbox, answered the way the server would.
  async function changeHere(kind, id, body) {
    const o = outbox();
    const made = body.id < 0 ? o.find((x) => x.kind === kind && x.tmp === body.id && x.uid !== sending) : null;
    if (made) { // never left this device: change (or forget) it before it does
      if (body.op === 'delete') o.splice(o.indexOf(made), 1);
      else { const { op, id: _, ...more } = body; Object.assign(made.body, more); }
      write(OUTBOX, o);
    } else if (!queue({ kind, book: id, body, ...(body.op === 'add' || !body.op ? { tmp: newTmp(), body: { ...body, op: 'add' } } : {}) })) throw new Error('There’s no room on this device.');
    const now = withMine(kind, id, listOf(kind, await baseOf(kind, id)));
    if (kind === 'bookmarks') return { ok: true, bookmarks: now };
    if (body.op === 'delete') return { ok: true };
    return { mark: now.find((m) => m.id === (body.id ?? nextTmp)) };
  }
  // Reading time: one line a day per book until it can be sent.
  function keepTime(body) {
    const o = outbox();
    const same = o.find((x) => x.kind === 'time' && x.body.id === body.id && x.body.day === body.day && x.uid !== sending);
    if (same) { same.body.secs += body.secs; write(OUTBOX, o); } else queue({ kind: 'time', book: body.id, body: { ...body } });
    return { ok: true };
  }
  const textCache = { id: null, texts: null };
  const plain = (html) => new env.DOMParser().parseFromString(`<!doctype html><body>${String(html || '').replace(BLOCK_END, '$&\n')}`, 'text/html').body.textContent;
  async function textsOf(id) {
    if (textCache.id === id) return textCache.texts;
    const info = await cachedJson(`/api/books/${id}`);
    if (!info) return null;
    const texts = [];
    for (let i = 0; i < info.chapters.length; i++) texts.push(plain((await cachedJson(`/api/books/${id}/chapter/${i}`))?.html));
    Object.assign(textCache, { id, texts });
    return texts;
  }
  // Your place, for when it can't be sent. base: the server's place as this device last knew it.
  // A Finished that hasn't been sent yet stays with it when you page back afterwards.
  const keepPlace = (id, p, base = null) => { write(UNSENT + id, { ...p, ...(placeOf(id)?.finished ? { finished: true } : {}), t: Date.now(), base, u: who() }); try { return ls.getItem(UNSENT + id); } catch { return null; } };
  const placeOf = (id) => { const p = read(UNSENT + id, null); return p && Number.isInteger(p.chapter) ? p : null; };
  const forgetPlace = (id, raw = null) => { try { if (raw == null || ls.getItem(UNSENT + id) === raw) ls.removeItem(UNSENT + id); } catch { /* storage blocked */ } };

  // Lilin has this place now, and the waiting copy is let go: the saved book's own details get it too, or the next opening
  // without a connection would start from the place on the day the book was saved.
  async function placeSent(id, p, r) {
    if (!isSaved(id)) return;
    const url = `/api/books/${id}`, info = await cachedJson(url), now = r?.stale ? r.progress : p;
    if (!info || !now || (info.progress?.at || 0) > (r?.at || 0)) return;
    const { base, finished, ...place } = now;
    const progress = r?.stale ? place : { ...info.progress, ...place, done: r?.done || finished || info.progress?.done ? 1 : 0, at: r?.at || Date.now() };
    try { await (await store()).put(url, new env.Response(JSON.stringify({ ...info, progress }), { headers: { 'Content-Type': 'application/json' } })); } catch { /* no room: the older copy stays */ }
  }

  // request: Lilin's own api(). keptFirst: read the saved copy without asking the network (kept-book.html: on a plane's
  // Wi-Fi every request hangs before it fails).
  function api(request, { keptFirst = false } = {}) {
    return async (path, opts = {}) => {
      const m = BOOK_PATH.exec(path);
      const extra = /^\/api\/reading\/(time|left)$/.exec(path)?.[1];
      if (!m && !extra) return request(path, opts);
      const id = m ? Number(m[1]) : 0, what = m?.[2] || '', post = opts.method === 'POST';
      const two = what === 'marks' || what === 'bookmarks';
      const body = post ? JSON.parse(opts.body || '{}') : null;
      if (two && body?.id < 0 && ids.has(body.id)) body.id = ids.get(body.id);
      const madeHere = two && body?.id < 0; // the server doesn't know it yet
      try {
        if (madeHere || (keptFirst && !post && isSaved(id))) throw Object.assign(new Error('kept'), { offline: true });
        const r = await request(path, post ? { ...opts, body: JSON.stringify(body) } : opts);
        if (post && what === 'progress') await placeSent(id, body, r);
        if (!two) return r;
        if (!post) seen.set(`${what}:${id}`, r);
        else if (what === 'bookmarks' && r.bookmarks) seen.set(`${what}:${id}`, r);
        else if (what === 'marks') { // the list as it is now, so a change made after the connection drops starts from it
          const old = seen.get(`marks:${id}`);
          if (old) seen.set(`marks:${id}`, { ...old, mine: [...old.mine.filter((x) => x.id !== body.id), ...(r.mark ? [r.mark] : [])] });
        }
        return what === 'marks' && post ? r : dressed(what, id, r);
      } catch (e) {
        if (!isAway(e)) throw e;
        if (extra === 'time') return keepTime(body);
        if (extra === 'left') return {};
        if (post) {
          if (two) return changeHere(what, id, body);
          e.offline = true; // progress: the reader keeps the place itself (keepPlace)
          throw e;
        }
        if (what === 'search' || what === 'who') {
          const texts = isSaved(id) ? await textsOf(id) : null;
          if (!texts) throw e;
          const q = new URLSearchParams(m[4] || '');
          return what === 'search' ? searchTexts(texts, q.get('q')) : mentions(texts, q.get('name'), Number(q.get('upto')) || 0);
        }
        const kept = await cachedJson(path);
        if (kept) return two ? dressed(what, id, kept) : kept;
        if (two) return dressed(what, id, {});
        throw e;
      }
    };
  }

  // ---------- back online ----------
  // Sends what waited, in the order it happened. open: the book on screen (its reader sends its own place).
  let syncing = null;
  function sync(request, { open = null, me = null } = {}) {
    if (me != null) write(WHO, me);
    const mine = (x) => x.u == null || me == null || x.u === me; // someone else signed in here since: theirs waits for them
    const go = async () => {
      const post = (path, body) => request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      let sent = 0;
      const keys = [];
      for (let i = 0; i < ls.length; i++) if (ls.key(i)?.startsWith(UNSENT)) keys.push(ls.key(i));
      for (const k of keys) {
        const id = Number(k.slice(UNSENT.length)), raw = ls.getItem(k), p = placeOf(id);
        if (!p || !mine(p)) { if (!p) forgetPlace(id); continue; }
        if (id === open) continue;
        const { t, base, u, ...place } = p;
        try {
          let r = await post(`/api/books/${id}/progress`, { ...place, ...(base != null ? { base } : {}) });
          // read on another device since: whichever was read last wins
          if (r?.stale && r.progress?.at < t) r = await post(`/api/books/${id}/progress`, { ...place, base: r.progress.at });
          await placeSent(id, place, r);
          sent++;
        } catch (e) { if (isAway(e) || e?.status === 401 || !e?.status) return sent; }
        if (ls.getItem(k) === raw) forgetPlace(id);
      }
      for (const item of outbox()) {
        if (!mine(item)) continue;
        const now = outbox().find((x) => x.uid === item.uid);
        if (!now) continue;
        sending = now.uid;
        const body = { ...now.body };
        if (body.id < 0) { if (!ids.has(body.id)) { finish(now.uid); continue; } body.id = ids.get(body.id); }
        try {
          if (now.kind === 'time') {
            for (let left = Math.round(body.secs); left > 0; left -= 1800) await post('/api/reading/time', { ...body, secs: Math.min(1800, left), late: true });
          } else {
            const r = await post(`/api/books/${now.book}/${now.kind}`, body);
            const made = !now.tmp ? null : r?.mark || (r?.bookmarks || []).filter((b) => b.chapter === body.chapter && b.offset === body.offset).sort((a, b) => b.id - a.id)[0];
            if (made) ids.set(now.tmp, made.id);
            seen.delete(`${now.kind}:${now.book}`);
          }
          sent++;
        } catch (e) { if (isAway(e) || e?.status === 401 || !e?.status) { sending = null; return sent; } } // refused (the book is gone): let go of it
        finish(now.uid);
      }
      return sent;
    };
    const finish = (uid) => { write(OUTBOX, outbox().filter((x) => x.uid !== uid)); sending = null; };
    syncing ||= (env.navigator?.locks ? env.navigator.locks.request('lilin-books-sync', { ifAvailable: true }, (lock) => (lock ? go() : 0)) : go())
      .catch(() => 0).finally(() => { syncing = null; sending = null; });
    return syncing;
  }
  // Newer highlights, bookmarks and place in the saved copy (sw.js stores the answers as they pass).
  function freshen(id, request) {
    if (!isSaved(id)) return;
    for (const x of ['', '/marks', '/bookmarks']) Promise.resolve(request(`/api/books/${id}${x}`)).catch(() => {});
  }

  return { supported, all, list, entry, isSaved, job: (id) => jobs.get(id) || null, save, stop, drop, follow, freshen, api, sync,
    keepPlace, placeOf, forgetPlace, pageReady, onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } };
}

let shared = null;
export const offline = () => (shared ||= createOffline());
