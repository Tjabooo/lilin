// The books saved on this device, opened in Lilin's own reader without the server (kept-book.html). The reader is the
// app's (book-reader.js): pages, themes, type, search, highlights and bookmarks all work from the saved copy, and what
// can't be sent (your place, highlights, bookmarks, reading time) goes once there's a connection (books-offline.js).
// A new import here also goes into BOOK_FILES in sw.js, or the page is missing it on a plane (tests/books-offline.test.mjs checks).
import { T, translatePage } from './i18n.js';
import { createReader } from './book-reader.js';
import { offline } from './books-offline.js';
import { $, h, size, toast, api, jsonPost, dropButton, createSteps } from './kept-shell.js';

const shelf = offline();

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
  const drop = dropButton(T('Remove {0}', b.title), T('Remove'), () => shelf.drop(b.id).then(draw));
  return h('li', {}, h('button', { type: 'button', class: 'kv-open kb-open', onclick: () => steps.show(b.id) },
    art, h('span', { class: 'kv-text' }, h('b', {}, b.title || ''), h('small', {}, facts), bar)), drop);
}

// ---------- the reader ----------
let reader = null; // { id, r }
function openBook(hash) {
  const id = Number(hash) || 0, b = id && shelf.isSaved(id) ? shelf.entry(id) : null;
  if (!b) return null;
  const el = h('div', { class: 'bk-reader', role: 'dialog', 'aria-modal': 'true', 'aria-label': b.title || T('Reader') });
  document.body.insertBefore(el, $('toast'));
  document.documentElement.classList.add('kb-reading');
  $('kept').inert = true;
  document.title = b.title || 'Lilin';
  const mine = reader = { id, r: null };
  mine.r = createReader(el, { id, title: b.title, authors: b.authors || [], format: 'epub' }, null, { h, api, jsonPost, toast, keptFirst: true,
    closeTopOverlay: () => steps.back(), pushOverlay: (close) => steps.pushOverlay(close),
    onClose: (sent) => {
      el.remove(); reader = null; document.documentElement.classList.remove('kb-reading'); $('kept').inert = false; draw();
      Promise.resolve(sent).catch(() => {}).then(() => { if (!reader) draw(); }); // the place, once it's settled
    } });
  return () => mine.r.close();
}
const steps = createSteps(openBook);
const send = () => { if (navigator.onLine !== false && !document.hidden) shelf.sync(api, { open: reader?.id }).then((n) => { if (n && !reader) draw(); }); };
addEventListener('online', send);
document.addEventListener('visibilitychange', send);
draw();
steps.start();
send();
