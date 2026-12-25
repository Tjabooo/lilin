// Dev server for the Rust TV app: serves public/ and the TV shell, and passes API GETs through to a real
// Lilin (LILIN_URL). Anything that would change data (POST, PUT, DELETE) is refused (but subtitles and tuning in to a
// Live TV channel), so browsing a live
// library from a desktop browser is safe.   LILIN_URL=http://host:8080 node tv/rust/dev/server.mjs [port]
// TV_DEV_PAIR=1: start signed out on the sign-in screen (asking for a code is let through).
// TV_DEV_PLAYNOW=SECONDS: a pretend Play now stream that finishes downloading after SECONDS (see below).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(new URL('../../..', import.meta.url).pathname);
const upstream = String(process.env.LILIN_URL || '').replace(/\/+$/, '');
const port = Number(process.argv[2] || 8099);
const pairing = process.env.TV_DEV_PAIR === '1';
// TV_DEV_CREDITS=SECONDS: every video's closing credits start there (to try the credits card on any title).
const fakeCredits = Number(process.env.TV_DEV_CREDITS) || 0;
// TV_DEV_THEME=PRESET: /api/status says the person picked that theme (bone, dusk, paper… to try light themes).
const fakeTheme = process.env.TV_DEV_THEME || '';
// TV_DEV_SEEN="tv:84773=1:1,1:2": /api/me/progress lists those episodes as finished (the episode row's ticks).
const fakeSeen = Object.fromEntries(String(process.env.TV_DEV_SEEN || '').split(';').filter(Boolean).map((x) => { const [k, v] = x.split('='); return [k, v.split(',')]; }));
// TV_DEV_PLAYNOW=SECONDS (with ?mock): Play on anything not in the library starts a pretend Play now stream whose
// download finishes SECONDS later, and the finished file then turns up in the library: the player's hand-over to it.
const playNow = Number(process.env.TV_DEV_PLAYNOW) || 0;
let playNowAt = 0;
async function fakePlayNow(req, url, headers) {
  const done = playNowAt > 0 && Date.now() - playNowAt > playNow * 1000;
  const lib = { id: 'devlib1', mediaKey: 'dev/playnow', title: 'Play now test', show: 'tv-1396', season: 1, episode: 1, episodeName: 'Pilot', file: 'playnow.mkv' };
  const p = url.pathname;
  if (p === '/api/tv/play' && req.method === 'POST') {
    playNowAt = Date.now();
    return { play: { kind: 'part', id: 'devpart', url: '/play/part/dev/index.m3u8', adaptiveUrl: '/play/part/dev-abr/master.m3u8', mediaKey: lib.mediaKey,
      show: lib.show, season: 1, episode: 1, title: lib.title } };
  }
  if (p === '/api/part/status') return { done, progress: done ? 1 : 0.4, inOrder: done ? 1 : 0.4, duration: 2652, assisted: false, libraryId: done ? lib.id : null };
  if (p === '/api/part/open') return { ready: true, url: '/play/part/dev-fresh/index.m3u8', adaptiveUrl: '/play/part/dev-fresh-abr/master.m3u8' };
  if (p === '/api/play-link' && url.searchParams.get('id') === lib.id) return { url: '/play/lib/devlib1/browser/1/x/playnow.mkv' };
  if (p === '/api/me/progress' && req.method === 'POST') return {};
  if (p === '/api/library' && done) {
    const j = await (await fetch(upstream + p, { headers })).json();
    j.items = [...(j.items || []), lib];
    return j;
  }
  return null;
}
// TV_DEV_FILE=video.mkv: every video plays that file (range requests, like the real server), so a player problem can
// be tried on a TV or an emulator without touching the library. TV_DEV_MBPS=N: sent no faster than N Mbit/s.
// TV_DEV_HANG=REGEX: requests whose path matches never get an answer (a connection that died without saying so);
// TV_DEV_HANG_N=N: only the first N of them. TV_DEV_HANG_MS=N: they are answered, but N ms late.
// TV_DEV_REPORTS=1: the app sends its playback reports (health.rs); they're printed here.
const devReports = process.env.TV_DEV_REPORTS === '1';
const devFile = process.env.TV_DEV_FILE || '';
const devMbps = Number(process.env.TV_DEV_MBPS) || 0;
const devHang = process.env.TV_DEV_HANG ? new RegExp(process.env.TV_DEV_HANG) : null;
const devLate = Number(process.env.TV_DEV_HANG_MS) || 0;
let hangsLeft = Number(process.env.TV_DEV_HANG_N) || Infinity;
function sendFile(req, res) {
  const size = fs.statSync(devFile).size;
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const from = m ? Number(m[1]) : 0, to = m && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  if (from >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
  res.writeHead(m ? 206 : 200, { 'Content-Type': 'video/x-matroska', 'Accept-Ranges': 'bytes', 'Content-Length': to - from + 1,
    ...(m && { 'Content-Range': `bytes ${from}-${to}/${size}` }) });
  const file = fs.createReadStream(devFile, { start: from, end: to, highWaterMark: 64 * 1024 });
  const t0 = Date.now();
  let sent = 0;
  file.on('data', (d) => {
    sent += d.length;
    const early = devMbps ? sent * 8 / (devMbps * 1000) - (Date.now() - t0) : 0; // ms ahead of the line's speed
    const full = !res.write(d);
    if (early > 5) { file.pause(); setTimeout(() => file.resume(), early); } else if (full) { file.pause(); res.once('drain', () => file.resume()); }
  });
  file.on('end', () => res.end());
  res.on('close', () => file.destroy());
}
// TV_DEV_WRITES=pretend: writes go on to LILIN_URL. Only for a made-up server there, never a real one.
// TV_DEV_LIBRARY=file.json: /api/library answers with that file ({ items, shows }), and /api/me/progress takes its
// `progress` too (to see the library screens, Continue watching and Play on a film you have from an empty account).
const fakeLib = process.env.TV_DEV_LIBRARY ? JSON.parse(fs.readFileSync(process.env.TV_DEV_LIBRARY, 'utf8')) : null;
if (!upstream) { console.error('Set LILIN_URL'); process.exit(2); }
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm',
  '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (devHang && hangsLeft > 0 && devHang.test(url.pathname)) { hangsLeft--; console.log('[hang]', req.method, url.pathname); if (!devLate) return; await new Promise((ok) => setTimeout(ok, devLate)); }
  // Messages can't be marked as seen here (that's a write), so with a made-up library they'd pop up again and again.
  if (fakeLib && url.pathname === '/api/notices/pending') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"next":null}'); }
  if (devFile && url.pathname === '/play/dev-file.mkv') { console.log('[file]', req.headers.range || 'all'); return sendFile(req, res); }
  if (devFile && url.pathname === '/api/play-link') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"url":"/play/dev-file.mkv","audioTracks":[{"language":"en","channels":2,"title":""},{"language":"en","channels":6,"title":""},{"language":"it","channels":6,"title":""}]}'); }
  if (url.pathname === '/api/client/report' || url.pathname === '/api/pulse/beacon') { // what the app would tell the server: printed
    let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { console.log('[report]', url.pathname, b); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}'); });
    return;
  }
  if (url.pathname === '/' || url.pathname === '/tv.html') {
    // The Tizen shell, pointed at this server.
    let html = fs.readFileSync(path.join(root, 'tv/tizen/index.html'), 'utf8')
      .replace('<script src="$WEBAPIS/webapis/webapis.js"></script>', '')
      .replace('<script src="config.js"></script>', `<script>window.LILIN_SERVER=location.origin;${pairing ? "try{localStorage.removeItem('lilin:tv-session')}catch(e){}" : "try{localStorage.setItem('lilin:tv-session', localStorage.getItem('lilin:tv-session')||'home')}catch(e){}"}</script>`)
      .replace('<script src="shell.js"></script>', (url.searchParams.has('mock') ? '<script src="/dev-avplay.js"></script>' : '')
        // ?android: start the app the way the Android TV shell does (English, android: true, the H.264 variant).
        + (url.searchParams.has('android') ? `<script>(function(){var h;Object.defineProperty(window,'LilinTvHost',{configurable:true,get:function(){return h},set:function(v){h={start:function(o){o.lang='en';o.android=true;o.play='browser&quality=auto';return v.start(o)}}}})})()</script>` : '')
        + '<script src="/shell.js"></script>');
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(html);
  }
  if (url.pathname === '/dev-avplay.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    return res.end(fs.readFileSync(new URL('./avplay-mock.js', import.meta.url)));
  }
  if (url.pathname === '/shell.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    return res.end(fs.readFileSync(path.join(root, 'tv/tizen/shell.js')));
  }
  // A profile waiting for a real TV is handed over once: never fetch it from here.
  if (url.pathname === '/api/tv/profiles/inbox') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"device":null,"profiles":[]}'); }
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/c/')) {
    // Subtitles: the TV asks the server to fetch them on every play; that only fills its cache.
    // Allowed writes: subtitles, and watching a Live TV channel (tune in, heartbeats, leave: room membership only).
    const allowed = req.method === 'POST' && (url.pathname === '/api/subs/fetch' || /^\/api\/live\/[\w-]+\/tune$/.test(url.pathname)
      || /^\/api\/watch\/L[\w-]+\/(heartbeat|leave)$/.test(url.pathname) || (pairing && url.pathname === '/api/tv/pair/start'));
    if (playNow) {
      const headers = {};
      for (const h of ['x-lilin-tv', 'x-lilin-lang', 'x-lilin-session', 'x-lilin-tv-device']) if (req.headers[h]) headers[h] = req.headers[h];
      const fake = await fakePlayNow(req, url, headers);
      if (fake) { console.log('[playnow]', req.method, url.pathname + url.search); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(fake)); }
    }
    if (req.method !== 'GET' && !allowed && process.env.TV_DEV_WRITES !== 'pretend') {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'The dev server only reads (blocked ' + req.method + ').' }));
    }
    const headers = {};
    for (const h of ['x-lilin-tv', 'x-lilin-lang', 'x-lilin-session', 'x-lilin-tv-device']) if (req.headers[h]) headers[h] = req.headers[h];
    if (fakeLib && url.pathname === '/api/library') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ items: fakeLib.items || [], server: [], shows: fakeLib.shows || [] }));
    }
    if (fakeCredits && /^\/api\/media\/lib\/[^/]+\/credits$/.test(url.pathname)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ creditsAt: fakeCredits }));
    }
    try {
      let body;
      if (req.method !== 'GET') { headers['content-type'] = 'application/json'; body = await new Promise((ok) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => ok(b)); }); }
      const r = await fetch(upstream + url.pathname + url.search, { method: req.method, headers, body });
      if ((Object.keys(fakeSeen).length || fakeLib?.progress) && url.pathname === '/api/me/progress' && r.ok) {
        const j = await r.json();
        j.seen = { ...(j.seen || {}), ...fakeSeen };
        j.progress = { ...(j.progress || {}), ...(fakeLib?.progress || {}) };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(j));
      }
      if ((fakeTheme || devReports) && url.pathname === '/api/status' && r.ok) {
        const j = await r.json();
        if (devReports) j.tvReports = true;
        if (fakeTheme && j.me) j.me.settings = { ...(j.me.settings || {}), theme: { preset: fakeTheme } };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(j));
      }
      res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') || 'application/octet-stream' });
      return res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) { res.writeHead(502); return res.end(String(e)); }
  }
  const file = path.join(root, 'public', path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(path.join(root, 'public')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(port, () => console.log('TV dev server on http://localhost:' + port + ' → ' + upstream));
