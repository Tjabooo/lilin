// What the pages for books and comics saved on this device share (kept-book.html, kept-comic.html): the app's small
// helpers, a request function that never hangs, and Back, which closes what's on top first, as in Lilin.
import { T, lang, locale } from './i18n.js';

// As app.js: the browser writes null and false out as words, and the readers leave parts out that way.
for (const proto of [Element.prototype, DocumentFragment.prototype]) {
  for (const name of ['append', 'prepend', 'replaceChildren', 'before', 'after', 'replaceWith']) {
    const native = proto[name];
    if (typeof native !== 'function') continue;
    proto[name] = function (...nodes) { return native.apply(this, nodes.filter((n) => n != null && n !== false)); };
  }
}

export const $ = (id) => document.getElementById(id);
export function h(tag, props = {}, ...kids) {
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
export const size = (n) => {
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${u[i]}`;
};
let toastTimer = null;
export function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}
const away = (cause) => Object.assign(new Error(T('This needs a connection to Lilin.')), { offline: true, cause });
// Lilin's request function, for the little that still goes to the server from here. A plane's Wi-Fi hangs: a few seconds, no more.
export async function api(path, opts = {}) {
  if (navigator.onLine === false) throw away();
  let r;
  try { r = await fetch(path, { ...opts, credentials: 'same-origin', redirect: 'manual', signal: AbortSignal.timeout(6000), headers: { ...opts.headers, 'X-Lilin-Lang': lang } }); } catch (e) { throw away(e); }
  if (r.type === 'opaqueredirect' || r.status === 401) throw away(); // signed out: it waits until you're back in Lilin
  let data = {};
  try { data = await r.json(); } catch { /* not JSON */ }
  if (!r.ok) throw Object.assign(new Error(data.error || T('The server responded with {0}.', r.status)), { status: r.status });
  return data;
}
export const jsonPost = (body) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

// A button that asks once more before it takes something off the device. The yes has to come a moment later: a double tap isn't one.
export function dropButton(label, words, run) {
  let asked = 0;
  const b = h('button', { type: 'button', class: 'kv-drop', 'aria-label': label, onclick: () => {
    if (asked) { if (Date.now() - asked > 500) run(); return; }
    asked = Date.now();
    b.classList.add('sure'); b.textContent = T('Sure?'); b.removeAttribute('aria-label');
    setTimeout(() => { asked = 0; b.classList.remove('sure'); b.textContent = words; b.setAttribute('aria-label', label); }, 5000);
  } }, words);
  return b;
}

// Back (the phone's, the browser's, the reader's own arrow): every overlay is a step in the history, as in app.js. The
// reader is the first, at #<id>; its panels come on top. Opened straight at a #<id> (the offline page's links, a refresh),
// the list goes underneath, so Back always lands there.
//   openAt(hash): opens the reader for that hash, or false when it isn't saved. Returns what closes it.
export function createSteps(openAt) {
  const stack = [];
  let pending = 0;
  const push = (close, url = '') => { stack.push(close); history.pushState({ kept: stack.length }, '', url || undefined); };
  const back = () => {
    if (stack.length <= pending) return;
    pending++;
    history.back();
    setTimeout(() => { pending = Math.max(0, pending - 1); }, 1500); // a lost popstate never locks the button
  };
  const open = (hash) => { const close = openAt(hash); if (close) stack.push(close); return Boolean(close); };
  addEventListener('popstate', () => {
    if (pending) pending--;
    const depth = history.state?.kept || 0, hash = location.hash.slice(1);
    while (stack.length > depth) stack.pop()();
    if (depth && !stack.length && hash) open(hash); // Forward again
  });
  addEventListener('hashchange', () => { // an address typed or a link followed while the page is open
    const hash = location.hash.slice(1);
    if (!history.state?.kept && hash && !stack.length) start();
  });
  function start() {
    const hash = location.hash.slice(1);
    if (!hash) return;
    const there = history.state?.kept; // a refresh: its step is in the history already
    if (!there) history.replaceState(null, '', location.pathname);
    if (open(hash)) { if (!there) history.pushState({ kept: 1 }, '', `#${hash}`); else history.replaceState({ kept: 1 }, '', `#${hash}`); }
    else history.replaceState(null, '', location.pathname);
  }
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && stack.length && !e.defaultPrevented) { e.preventDefault(); back(); } });
  return {
    start, back, pushOverlay: (close) => push(close),
    show(hash) { if (open(hash)) history.pushState({ kept: stack.length }, '', `#${hash}`); },
    at(hash) { history.replaceState(history.state, '', `#${hash}`); }, // the reader went on to another chapter
  };
}
