// Lilin's service worker: shows notifications (push.js on the server) and opens Lilin when one
// is tapped. It also keeps one page for bad moments: when a page load can't reach Lilin (no internet,
// or Cloudflare answers 502/52x because the server is restarting or down for maintenance), it shows
// offline.html instead of a browser or Cloudflare error. That page works out which of those it is and
// reloads once Lilin answers. Page loads always go to the network first and nothing else is cached,
// so updates still arrive right away.
// Bump OFFLINE_CACHE when offline.html, kept.html, kept-book.html, kept-comic.html or a file they use changes: a changed
// sw.js makes browsers fetch the new copy.
const OFFLINE_CACHE = 'lilin-offline-v30';
const OFFLINE_URL = '/offline.html';
const KEPT_URL = '/kept.html', BOOK_URL = '/kept-book.html', COMIC_URL = '/kept-comic.html';
const FONT_URL = '/fonts/bricolage-grotesque-latin.woff2';
// What kept.html is made of, the app's own files among them: stored together under /kept/, so a plane plays with one
// matching set, while the app itself keeps getting these from the server.
const KEPT_FILES = ['kept.css', 'kept.js', 'kept-next.js', 'player-next.js', 'style.css', 'phase.css', 'player-qol.css',
  'i18n.js', 'i18n-sv.js', 'player-comfort.js', 'player-subs.js', 'player-qol.js', 'player-zoom.js', 'seek-preview.js', 'watch-sync.js'];
// The same for kept-book.html, which opens saved books in Lilin's own reader.
const BOOK_FILES = ['kept.css', 'kept-book.css', 'kept-book.js', 'books-offline.js', 'book-reader.js', 'motion.js', 'book-contents.js', 'book-style.js', 'book-text.js', 'reading-time.js',
  'books.css', 'style.css', 'phase.css', 'touch.css', 'ph-select.css', 'ph-select.js', 'kept-shell.js', 'i18n.js', 'i18n-sv.js'];
// And for kept-comic.html, saved comic chapters in Lilin's own reader.
const COMIC_FILES = ['kept.css', 'kept-book.css', 'kept-comic.js', 'comics-offline.js', 'books-offline.js', 'book-text.js', 'comic-reader.js', 'motion.js', 'manga.css', 'style.css', 'phase.css',
  'touch.css', 'ph-select.css', 'ph-select.js', 'kept-shell.js', 'i18n.js', 'i18n-sv.js'];
const KEPT_PAGE = [...new Set([...KEPT_FILES, ...BOOK_FILES, ...COMIC_FILES])].map((name) => `/kept/${name}`).concat(KEPT_URL, BOOK_URL, COMIC_URL); // the pages last: they're only there once the rest is
const KEPT_PAGES = new Set([KEPT_URL, BOOK_URL, COMIC_URL]);
const OFFLINE_ASSETS = [OFFLINE_URL, FONT_URL, ...KEPT_PAGE];
// What a page load gets when the server is unreachable or stopped: gateway errors and Cloudflare's 52x/530.
const DOWN = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530]);

// A file under its /kept/ name. A response remembers the address it came from, and kept.js's imports would be looked for
// there (/i18n.js, not in the set) instead of beside it: a fresh one has only the address it's asked for by.
const renamed = async (res) => new Response(await res.blob(), { headers: { 'Content-Type': res.headers.get('Content-Type') || '' } });

// Stores the offline page and the player. Never fails the install over it (push must keep working): a page load later
// fills in what's missing. Resolves to whether the player is all there.
async function keepOfflineCopy({ force = false } = {}) {
  try {
    const cache = await caches.open(OFFLINE_CACHE);
    const get = async (url) => {
      const res = await fetch(url, { cache: 'reload', credentials: 'same-origin' });
      return res.ok && !res.redirected ? res : Promise.reject(res); // never a sign-in page
    };
    const single = async (url) => { if (force || !(await cache.match(url))) await cache.put(url, await get(url)); };
    // The player's files all come before any is stored: half of an old set and half of a new one might not fit together.
    const player = async () => {
      if (!force && (await Promise.all(KEPT_PAGE.map((url) => cache.match(url)))).every(Boolean)) return;
      const got = await Promise.all(KEPT_PAGE.map(async (url) => renamed(await get(url.replace('/kept/', '/')))));
      for (const [i, url] of KEPT_PAGE.entries()) await cache.put(url, got[i]);
    };
    const done = await Promise.allSettled([player(), single(OFFLINE_URL), single(FONT_URL)]);
    return done[0].status === 'fulfilled';
  } catch { return false; } // signed out or offline right now: try again on a later page load
}
// keep.js asks after saving a video: it's no use on a plane without the page that plays it.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'lilin:keep-player') event.waitUntil(keepOfflineCopy().then((ok) => event.ports[0]?.postMessage(ok)));
});

self.addEventListener('install', (event) => event.waitUntil(keepOfflineCopy({ force: true }).then(() => self.skipWaiting())));
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  // The connection can drop between this file arriving and the pages it needs: what the last version kept stays usable then.
  const cache = await caches.open(OFFLINE_CACHE);
  for (const name of await caches.keys()) {
    if (!name.startsWith('lilin-offline-') || name === OFFLINE_CACHE) continue;
    const old = await caches.open(name);
    for (const url of OFFLINE_ASSETS) if (!(await cache.match(url))) { const res = await old.match(url); if (res) await cache.put(url, res); }
    await caches.delete(name);
  }
  // Starts the page request while the worker boots, so passing page loads through costs no time.
  await self.registration.navigationPreload?.enable().catch(() => {});
  await self.clients.claim();
})()));

// Reading offline: books and comic chapters someone kept on this device (books-offline.js and manga.js put them in
// READING_CACHE). Those requests still go to the network first (places and new pages stay fresh); with no connection,
// the server down, or a network that says nothing for a few seconds (a plane's Wi-Fi), the kept copy answers.
const READING_CACHE = 'lilin-reading-v1';
const READING = /^\/api\/(?:books\/(?:\d+(?:\/chapter\/\d+|\/res|\/marks|\/bookmarks)?|cover\/\d+)|manga\/(?:chapter\/\d+|page\/\d+\/\d+|cover\/\d+))$/;
// A saved book's details, highlights and chapters are stored again as newer ones pass by (its pictures don't change).
const RENEW = /^\/api\/books\/\d+(?:\/chapter\/\d+|\/marks|\/bookmarks)?$/;
// Pictures of saved books and chapters never change: the pages that open them (kept-*.html) get the kept copy at once, or
// every page of a comic would wait out a plane's Wi-Fi first.
const PICTURE = /^\/api\/(?:books\/(?:\d+\/res|cover\/\d+)|manga\/(?:page|cover)\/)/;
async function fromKeptPage(event) {
  try { return KEPT_PAGES.has(new URL((await self.clients.get(event.clientId)).url).pathname); } catch { return false; }
}
const HANG_MS = 4000;
const keptReading = (req) => caches.match(req, { cacheName: READING_CACHE, ignoreVary: true });
async function readingFetch(event) {
  const req = event.request;
  if (PICTURE.test(new URL(req.url).pathname) && await fromKeptPage(event)) { const kept = await keptReading(req).catch(() => null); if (kept) return kept; }
  let timer;
  const hung = new Promise((resolve) => { timer = setTimeout(async () => { const kept = await keptReading(req).catch(() => null); if (kept) resolve(kept); }, HANG_MS); });
  try {
    const res = await Promise.race([fetch(req).then((r) => ({ r })), hung.then((kept) => ({ kept }))]).finally(() => clearTimeout(timer));
    if (res.kept) return res.kept;
    if (DOWN.has(res.r.status) && !res.r.headers.get('X-Lilin-Closed')) return (await keptReading(req)) || res.r;
    // (seen as someone else, the answers are theirs: never stored over your own)
    if (res.r.ok && !res.r.redirected && RENEW.test(new URL(req.url).pathname) && !req.headers.get('X-Lilin-View-As')) event.waitUntil(renew(req, res.r.clone()));
    return res.r;
  } catch {
    return (await keptReading(req)) || Response.error();
  }
}
async function renew(req, res) {
  try {
    if (!(await keptReading(req))) return;
    const cache = await caches.open(READING_CACHE);
    await cache.put(req.url, new Response(await res.blob(), { headers: { 'Content-Type': res.headers.get('Content-Type') || '' } }));
  } catch { /* no room: the older copy stays */ }
}
// The reader's typefaces, saved with the first book: the network as usual, the saved copy without one.
const FONT_FILE = /^\/fonts\/[\w-]+\.woff2$/;
async function fontFetch(req) {
  const kept = await keptReading(req).catch(() => null);
  if (kept) return kept;
  return fetch(req);
}

// Videos and books kept on this device (kept.html plays the ones keep.js saved, kept-book.html opens the books, kept-comic.html the comics). The page comes from the stored copy first:
// it needs nothing from the server, and on a plane's Wi-Fi a page load can hang instead of failing.
async function keptPage(event, page) {
  const kept = await caches.match(page, { cacheName: OFFLINE_CACHE });
  if (!kept) return pageLoad(event);
  event.waitUntil(Promise.resolve(event.preloadResponse).catch(() => {}));
  return kept;
}
// kept.html's second way to a video, for a browser that won't play the stored file directly: answered here, in ranges.
const KEPT_VIDEO = /^\/kept\/([a-f0-9]{24})\.mp4$/;
async function keptVideo(req, key) {
  try {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('kept-videos');
    const file = await (await dir.getFileHandle(`${key}.mp4`)).getFile();
    const head = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
    const range = req.headers.get('range');
    if (!range) return new Response(file, { status: 200, headers: { ...head, 'Content-Length': String(file.size) } });
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    const start = m?.[1] ? Number(m[1]) : Math.max(0, file.size - Number(m?.[2] || 0));
    const end = m?.[1] && m[2] ? Math.min(Number(m[2]), file.size - 1) : file.size - 1;
    if (!m || start > end) return new Response(null, { status: 416, headers: { ...head, 'Content-Range': `bytes */${file.size}` } });
    return new Response(file.slice(start, end + 1), { status: 206,
      headers: { ...head, 'Content-Range': `bytes ${start}-${end}/${file.size}`, 'Content-Length': String(end - start + 1) } });
  } catch { return new Response(null, { status: 404 }); }
}

async function offlinePage() {
  return caches.match(OFFLINE_URL, { cacheName: OFFLINE_CACHE });
}

// A plane's Wi-Fi without the paid internet doesn't fail, it hangs: the screen would stay blank for a minute. Someone with
// videos, books or comics saved here gets the page that opens them after this long (it goes on to Lilin if it answers).
const SLOW_MS = 10_000;
async function anythingKept() {
  try { if (await caches.has(READING_CACHE)) return true; } catch { /* no */ }
  try {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('kept-videos');
    for await (const name of dir.keys()) if (name.endsWith('.mp4')) return true;
  } catch { /* nothing kept */ }
  return false;
}
async function pageLoad(event) {
  try {
    const load = (async () => (await event.preloadResponse) || fetch(event.request))();
    let timer;
    const slow = new Promise((resolve) => { timer = setTimeout(async () => { if (await anythingKept()) resolve(offlinePage()); }, SLOW_MS); });
    const res = await Promise.race([load, slow]).finally(() => clearTimeout(timer));
    if (!res) return await load;
    if (!DOWN.has(res.status) || res.headers.get('X-Lilin-Closed')) {
      event.waitUntil(keepOfflineCopy());
      return res;
    }
    return (await offlinePage()) || res;
  } catch {
    return (await offlinePage()) || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const video = KEPT_VIDEO.exec(url.pathname);
  if (video) {
    event.respondWith(keptVideo(req, video[1]));
  } else if (req.mode === 'navigate') {
    event.respondWith(KEPT_PAGES.has(url.pathname) ? keptPage(event, url.pathname) : pageLoad(event));
  } else if (READING.test(url.pathname)) {
    if (req.headers?.get('X-Lilin-Save')) return; // books-offline.js saving a book: only the server's own answer will do
    event.respondWith(readingFetch(event));
  } else if (KEPT_PAGE.includes(url.pathname) && !KEPT_PAGES.has(url.pathname)) {
    // The player's own files: the stored set, like its page. Without one yet, from the server.
    event.respondWith(caches.match(url.pathname, { cacheName: OFFLINE_CACHE }).then((kept) => kept || fetch(url.pathname.replace('/kept/', '/')).then((res) => (res.ok ? renamed(res) : res))));
  } else if (url.pathname === FONT_URL) {
    // Lilin's own typeface: the stored copy first. It never changes, and on a plane's Wi-Fi the network only hangs, which left
    // the saved pages in the device's font.
    event.respondWith(caches.match(url.pathname, { cacheName: OFFLINE_CACHE }).catch(() => null).then((kept) => kept || fetch(req)));
  } else if (FONT_FILE.test(url.pathname)) {
    event.respondWith(fontFetch(req));
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data?.text() || '' }; }
  const url = typeof data.url === 'string' && /^\/(?!\/)/.test(data.url) ? data.url : '/';
  // The phone already writes the app's name on it: without a title the text moves up instead of saying Lilin twice.
  event.waitUntil(self.registration.showNotification(data.title || data.body || 'Lilin', {
    body: data.title ? data.body || '' : '',
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    data: { url, kind: data.kind || '' },
  }));
});

// Tapping a notification: bring an open Lilin to the front and let it open the link itself (no
// reload, so a playing video keeps playing until you choose); otherwise open a new window.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const page = open.find((c) => new URL(c.url).origin === self.location.origin);
    if (page) {
      await page.focus().catch(() => {});
      page.postMessage({ type: 'lilin:open', url });
      return;
    }
    await self.clients.openWindow(url);
  })());
});

const keyBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

// The browser renewed this device's subscription: tell the server, so notifications keep arriving.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    const old = event.oldSubscription;
    let sub = event.newSubscription;
    if (!sub) {
      const { publicKey } = await (await fetch('/api/push', { credentials: 'same-origin' })).json();
      sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
    }
    await fetch('/api/push/subscribe', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: sub.toJSON(), replaces: old?.endpoint || '' }) });
  })().catch(() => {}));
});
