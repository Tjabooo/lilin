// The comic chapters saved on this device, opened in Lilin's own reader without the server (kept-comic.html). The reader is
// the app's (comic-reader.js): scrolling or flipping, panel by panel, zoom, width and direction all work, with the same
// settings. Your place and reading time wait here and go once there's a connection (comics-offline.js).
// A new import here also goes into COMIC_FILES in sw.js, or the page is missing it on a plane (tests/comics-offline.test.mjs checks).
import { T, translatePage } from './i18n.js';
import { createReader, chapterLabel } from './comic-reader.js';
import { comicsOffline } from './comics-offline.js';
import { $, h, size, toast, api, jsonPost, dropButton, createSteps } from './kept-shell.js';

const shelf = comicsOffline(), read = shelf.api(api, { keptOnly: true });
const icon = (d) => { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`; return t.content.firstChild; };
const BOOK = 'M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13';
translatePage(); // sets the page's language too

// ---------- the list: a series per row, opening where you are in it; its chapters under it ----------
const opened = new Set(); // series whose chapters show
const chapters = (n) => (n === 1 ? T('1 chapter') : T('{0} chapters', n));
// Where to go on: the chapter you're in, the one after the last you finished, else the first.
function goOn(list) {
  const last = list.filter((c) => c.read).sort((a, b) => b.read.at - a.read.at)[0];
  if (!last) return list[0];
  return last.read.done ? list[list.indexOf(last) + 1] || last : last;
}
let drawing = 0;
async function draw() {
  const mine = ++drawing, list = shelf.list();
  for (const s of list) await Promise.all(s.chapters.map(async (c) => { c.read = await shelf.readOf(c.id); }));
  if (mine !== drawing) return;
  const when = (s) => Math.max(s.at, ...s.chapters.map((c) => c.read?.at || 0));
  list.sort((a, b) => when(b) - when(a)); // the one you're reading first
  if (!reader) document.title = `Lilin · ${T('Comics on this device')}`;
  $('title').textContent = T('Comics on this device');
  const n = list.reduce((a, s) => a + s.chapters.length, 0), bytes = list.reduce((a, s) => a + s.bytes, 0);
  $('sum').textContent = [n && chapters(n), bytes && size(bytes)].filter(Boolean).join(' · ');
  if (list.length === 1) opened.add(list[0].id);
  $('comics').replaceChildren(...(list.length ? list.map(row)
    : [h('li', { class: 'kv-none' }, h('p', { class: 'kv-empty' }, T('No comics are saved here yet. Open a series in Lilin and press Offline.')))]));
}
function row(s) {
  const next = goOn(s.chapters), r = next.read;
  const art = h('span', { class: 'kb-cover' }, icon(BOOK));
  if (s.cover) art.append(h('img', { src: s.cover, alt: '', onerror: (e) => e.target.remove() }));
  const facts = [chapterLabel(next.name), r?.done ? T('Finished') : r && next.pages ? T('Page {0} of {1}', Math.min(r.page + 1, next.pages), next.pages) : null].filter(Boolean).join(' · ');
  const bar = r && !r.done && r.page > 0 && next.pages ? h('span', { class: 'kv-bar' }, h('i', { style: `width:${Math.min(100, ((r.page + 1) / next.pages) * 100)}%` })) : null;
  const parts = h('ul', { class: 'kc-parts', id: `kc-${s.id}`, hidden: !opened.has(s.id) }, s.chapters.map((c) => part(c, c === next)));
  const all = dropButton(T('Remove {0}', s.title), T('Remove all'), () => shelf.drop(s.chapters.map((c) => String(c.id))).then(draw));
  if (s.chapters.length > 1) parts.append(h('li', { class: 'kc-all' }, all));
  const more = h('button', { type: 'button', class: 'kc-more', 'aria-expanded': String(opened.has(s.id)), 'aria-controls': `kc-${s.id}`, 'aria-label': `${s.title}: ${chapters(s.chapters.length)}`, onclick: () => {
    if (!opened.delete(s.id)) opened.add(s.id);
    parts.hidden = !opened.has(s.id); more.setAttribute('aria-expanded', String(opened.has(s.id)));
  } }, icon('M5 9l7 7 7-7'));
  return h('li', { class: 'kc-series' },
    h('div', { class: 'kc-head' }, h('button', { type: 'button', class: 'kv-open kb-open', onclick: () => steps.show(next.id) },
      art, h('span', { class: 'kv-text' }, h('b', {}, s.title || ''), h('small', {}, facts), h('small', {}, [chapters(s.chapters.length), s.bytes ? size(s.bytes) : null].filter(Boolean).join(' · ')), bar)), more),
    parts);
}
function part(c, next) {
  const sub = c.read?.done ? T('Finished') : c.read && c.read.page > 0 && c.pages ? T('Page {0} of {1}', Math.min(c.read.page + 1, c.pages), c.pages) : c.pages ? T('{0} pages', c.pages) : '';
  return h('li', { class: c.read?.done ? 'seen' : '' },
    h('button', { type: 'button', class: `kv-open${next ? ' is-next' : ''}`, onclick: () => steps.show(c.id) }, h('span', { class: 'kv-text' }, h('b', {}, chapterLabel(c.name)), sub && h('small', {}, sub))),
    dropButton(T('Remove {0}', chapterLabel(c.name)), T('Remove'), () => shelf.drop([String(c.id)]).then(draw)));
}

// ---------- the reader ----------
let reader = null;
function openChapter(hash) {
  const id = Number(hash) || 0, s = id && shelf.isSaved(id) ? shelf.seriesOf(id) : null;
  if (!s) return null;
  const el = h('div', { class: 'mg-reader', tabindex: '-1', role: 'dialog', 'aria-modal': 'true', 'aria-label': s.title || T('Reader') });
  document.body.insertBefore(el, $('toast'));
  document.documentElement.classList.add('kb-reading');
  $('kept').inert = true;
  document.title = s.title || 'Lilin';
  el.focus({ preventScroll: true });
  const mine = reader = createReader({ h, api: read, jsonPost, toast, closeTopOverlay: () => steps.back(), el, series: { id: s.id, title: s.title, kind: s.kind },
    onOpen: (ch) => { if (reader === mine) steps.at(ch); },
    onClose: () => { el.remove(); reader = null; document.documentElement.classList.remove('kb-reading'); $('kept').inert = false; draw(); send(); } });
  mine.go(id);
  return () => mine.close();
}
const steps = createSteps(openChapter);
const send = () => { if (navigator.onLine !== false && !document.hidden) shelf.sync(api); };
addEventListener('online', send);
document.addEventListener('visibilitychange', send);
draw();
steps.start();
send();
