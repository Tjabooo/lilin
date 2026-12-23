// The books saved on this device, opened in Lilin's own reader without the server (kept-book.html). The reader is the
// app's (book-reader.js): pages, themes, type, search, highlights and bookmarks all work from the saved copy, and what
// can't be sent (your place, highlights, bookmarks, reading time) goes once there's a connection (books-offline.js).
// A new import here also goes into BOOK_FILES in sw.js, or the page is missing it on a plane (tests/books-offline.test.mjs checks).
import { T, lang, locale, translatePage } from './i18n.js';
import { createReader } from './book-reader.js';
import { offline } from './books-offline.js';

const $ = (id) => document.getElementById(id);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
// Counted and written the way books.js does it (1 MB = 1024 KB), so a book has the same size on both pages.
const size = (n) => {
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${u[i]}`;
};
const shelf = offline();
let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}
const away = (cause) => Object.assign(new Error(T('This needs a connection to Lilin.')), { offline: true, cause });
// Lilin's request function, for the little that still goes to the server from here. A plane's Wi-Fi hangs: a few seconds, no more.
async function api(path, opts = {}) {
  if (navigator.onLine === false) throw away();
  let r;
  try { r = await fetch(path, { ...opts, credentials: 'same-origin', redirect: 'manual', signal: AbortSignal.timeout(6000), headers: { ...opts.headers, 'X-Lilin-Lang': lang } }); } catch (e) { throw away(e); }
  if (r.type === 'opaqueredirect' || r.status === 401) throw away(); // signed out: it waits until you're back in Lilin
  let data = {};
  try { data = await r.json(); } catch { /* not JSON */ }
  if (!r.ok) throw Object.assign(new Error(data.error || T('The server responded with {0}.', r.status)), { status: r.status });
  return data;
}
const jsonPost = (body) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

translatePage(); // sets the page's language too

// ---------- the shelf ----------
const BOOK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13"/></svg>';
const read = shelf.api(api, { keptFirst: true });
async function placeIn(id) {
  const here = shelf.placeOf(id);
  const kept = (await read(`/api/books/${id}`).catch(() => null))?.progress || null;
  return here && !(kept?.at > here.t) ? { ...here, at: here.t, done: Boolean(here.finished) } : kept;
}
async function draw() {
  const list = shelf.list().filter((b) => b.done);
  const places = new Map(await Promise.all(list.map(async (b) => [b.id, await placeIn(b.id)])));
  list.sort((a, b) => (places.get(b.id)?.at || 0) - (places.get(a.id)?.at || 0) || b.at - a.at); // the one you're reading first
  if (!reader) document.title = `Lilin · ${T('Books on this device')}`;
  $('title').textContent = T('Books on this device');
  const bytes = list.reduce((n, b) => n + (b.bytes || 0), 0);
  $('sum').textContent = [list.length === 1 ? T('1 book') : list.length ? T('{0} books', list.length) : '', bytes ? size(bytes) : ''].filter(Boolean).join(' · ');
  $('books').replaceChildren(...(list.length ? list.map((b) => row(b, places.get(b.id)))
    : [h('li', { class: 'kv-none' }, h('p', { class: 'kv-empty' }, T('No books are saved here yet. Open a book in Lilin and choose Keep offline.')))]));
}
function row(b, p) {
  const pct = Math.round(p?.percent || 0);
  const art = h('span', { class: 'kb-cover' });
  art.innerHTML = BOOK;
  if (b.cover) art.append(h('img', { src: b.cover, alt: '', onerror: (e) => e.target.remove() }));
  const bar = pct >= 1 && !p.done ? h('span', { class: 'kv-bar' }, h('i', { style: `width:${pct}%` })) : null;
  const facts = [(b.authors || [])[0], p?.done ? T('Finished') : pct >= 1 ? T('{0} % read', pct) : null].filter(Boolean).join(' · ');
  const drop = h('button', { type: 'button', class: 'kv-drop', 'aria-label': T('Remove {0}', b.title), onclick: async () => {
    if (drop.classList.contains('sure')) { await shelf.drop(b.id); draw(); return; }
    drop.classList.add('sure'); drop.textContent = T('Sure?');
    setTimeout(() => { drop.classList.remove('sure'); drop.textContent = T('Remove'); }, 4000);
  } }, T('Remove'));
  return h('li', {}, h('button', { type: 'button', class: 'kv-open kb-open', onclick: () => { history.pushState({ kept: true }, '', `#${b.id}`); show(); } },
    art, h('span', { class: 'kv-text' }, h('b', {}, b.title || ''), h('small', {}, facts), bar)), drop);
}

// ---------- the reader ----------
let reader = null; // { id, r }
function show() {
  const id = Number(location.hash.slice(1)) || 0, b = id && shelf.isSaved(id) ? shelf.entry(id) : null;
  if (reader?.id === id) return;
  if (reader) reader.r.close();
  if (!b) { if (id) history.replaceState(null, '', location.pathname); draw(); return; }
  const el = h('div', { class: 'bk-reader', role: 'dialog', 'aria-modal': 'true', 'aria-label': b.title || T('Reader') });
  document.body.insertBefore(el, $('toast'));
  document.documentElement.classList.add('kb-reading');
  $('kept').inert = true;
  document.title = b.title || 'Lilin';
  reader = { id, r: null };
  reader.r = createReader(el, { id, title: b.title, authors: b.authors || [], format: 'epub' }, null, { h, api, jsonPost, toast, keptFirst: true,
    closeTopOverlay: () => { if (history.state?.kept) history.back(); else { history.replaceState(null, '', location.pathname); show(); } },
    onClose: () => { el.remove(); reader = null; document.documentElement.classList.remove('kb-reading'); $('kept').inert = false; draw(); } });
}
addEventListener('popstate', show);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && reader && !e.defaultPrevented) { e.preventDefault(); if (history.state?.kept) history.back(); else { history.replaceState(null, '', location.pathname); show(); } } });
const send = () => { if (navigator.onLine !== false && !document.hidden) shelf.sync(api, { open: reader?.id }).then((n) => { if (n && !reader) draw(); }); };
addEventListener('online', send);
document.addEventListener('visibilitychange', send);
draw();
show();
send();
