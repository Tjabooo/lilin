// Owners-only mode: Lilin keeps running, but only the server's owners (ADMIN_EMAILS) get in. Everyone else, signed
// in or not, gets the same "Scheduled maintenance" page as the stand-in in maintenance.js: offline.html with a 503,
// and 503 {"status":"maintenance"} from /api/*, /play/* and /c/*. Sign-in stays open so an owner can still get in.
//
// On while <DATA_DIR>/owners-only.json exists ({ note, until, since }); `node maintenance.js owners` writes it and
// `node maintenance.js off` removes it. Read on every request (one stat), so no restart is needed to switch.
import fs from 'node:fs';
import path from 'node:path';

// The closed page (kind "closed"): closed.html with ONE note, in the visitor's language, exactly as written.
// The server picks by the lilin_lang cookie, then Accept-Language; a tiny script then follows the language
// picked in the app (localStorage lilin:lang) like the rest of Lilin does. The other note stays hidden.
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export function visitorLang(req) {
  const cookie = (String(req?.headers?.cookie || '').match(/(?:^|;\s*)lilin_lang=(\w+)/) || [])[1];
  if (cookie) return cookie === 'sv' ? 'sv' : 'en';
  return /^\s*sv\b/i.test(String(req?.headers?.['accept-language'] || '')) ? 'sv' : 'en';
}
export function closedPage(html, { note = '', note_sv: noteSv = '' } = {}, lang = 'en') {
  const notes = { en: note || noteSv, sv: noteSv || note };
  const pick = lang === 'sv' ? 'sv' : 'en';
  const body = ['en', 'sv'].map((l) => `<p lang="${l}"${l === pick ? '' : ' hidden'}>${esc(notes[l])}</p>`).join('\n    ')
    + `\n    <script>try{var l=localStorage.getItem('lilin:lang');if(l==='sv'||l==='en'){document.documentElement.lang=l;`
    + `document.querySelectorAll('main [lang]').forEach(function(p){p.hidden=p.lang!==l;});}}catch(e){}</script>`;
  const other = pick === 'sv' ? 'en' : 'sv';
  return String(html).replace('<html lang="en">', `<html lang="${pick}">`).replace('<!--NOTES-->', body)
    .split(`<span lang="${other}">`).join(`<span lang="${other}" hidden>`);
}

// What a non-owner may still reach: signing in and out, the sign-in page's own bits, and static files
// (the app shell and the maintenance page's font and icons; no media).
// With { everyone: true } in the flag file (maintenance.js owners --everyone) owners are refused too and sign-in
// is shut: only static files stay reachable, so the closed page can load its font and icons.
// The closed page goes out as a 403, not a 503: service workers from before the closed page (sw.js, every version
// until lilin-offline-v4) swap any 503 page load for their cached maintenance page, which has no Swedish note.
// A 403 passes through every one of them. /api/* keeps its 503 {"status":"maintenance"} (TV apps read it).
export const CLOSED_STATUS = 403;
// A maintenance page already open from such a worker polls /api/health?t=… and reloads on a 403: while Lilin is
// closed it gets one, reloads, and lands on the closed page. (tv-rs/host.js asks without ?t= and keeps its 503.)
export const stalePagePoll = (url) => url.pathname === '/api/health' && url.searchParams.has('t');

// What of /c/ a closed Lilin still serves to everyone (Oliver 2026-12-17): shared clips (clips.js handlePublic) and
// the files their page loads. Notes, lists, moments and invites under /c/ stay shut.
const CLOSED_CLIP_PATH = /^\/c\/(?:[A-Za-z0-9_-]{16}(?:\/(?:video\.mp4|video-1080\.mp4|thumb\.jpg|preview\.json|preview\/\d{1,4}\.jpg))?\/?|style\.css|player\.js|seek-preview\.js|i18n\.js|i18n-sv\.js|pages\.css|favicon\.svg|fonts\/[\w-]+\.woff2|lilin\.jpg|lilin\.png)$/;
export const closedClipPath = (p) => CLOSED_CLIP_PATH.test(String(p || ''));

// A TV's sign-in code (tv pairing), let through while closed with an allow list; the routes keep their own checks.
export const closedTvSignIn = (p) => /^\/api\/tv\/pair\/(start|poll)$/.test(String(p || ''));

export function openPath(p, everyone = false) {
  if (!everyone && (p === '/signin' || p.startsWith('/api/auth/'))) return true;
  if (!everyone && (/^\/c\/(oidc|qr)\//.test(p) || /^\/c\/icons\/[\w-]+\.png$/.test(p) || p === '/c/favicon.svg')) return true;
  if (p.startsWith('/api/') || p.startsWith('/play/') || p === '/c' || p.startsWith('/c/')) return false;
  const ext = path.extname(p).toLowerCase();
  return Boolean(ext) && ext !== '.html';
}

export function createOwnersOnly({ file, publicDir, notify = null }) {
  let mtime = null;
  let state = null;
  const current = () => {
    let st;
    try { st = fs.statSync(file); } catch { mtime = null; state = null; return null; }
    if (st.mtimeMs !== mtime) {
      mtime = st.mtimeMs;
      try { state = { note: '', until: null, since: null, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { state = { note: '', until: null, since: null }; }
    }
    return state;
  };
  const headers = (s) => {
    const until = s.until ? Date.parse(s.until) : NaN;
    const retry = Number.isFinite(until) ? Math.max(30, Math.min(3600, Math.round((until - Date.now()) / 1000))) : 300;
    return { 'Cache-Control': 'no-store', 'Retry-After': String(retry), 'X-Lilin-Maintenance': '1' };
  };
  return {
    active: () => Boolean(current()),
    everyone: () => Boolean(current()?.everyone),
    deleteFinished: () => Boolean(current()?.deleteFinished), // private-mode.js: finished films/episodes leave the disk
    since: () => current()?.since || null,
    privateSince: () => current()?.privateSince || current()?.since || null, // private-mode.js: when the quiet began
    // Account ids still let in while everyone else is shut out (owners --everyone --allow 1,2).
    allow: () => (Array.isArray(current()?.allow) ? current().allow.map(Number).filter(Number.isFinite) : []),
    // true when the request was answered with the maintenance page (the caller stops there).
    refuse(req, res, url) {
      const s = current();
      if (!s) return false;
      // The closed page's "tell me when Lilin is back" box (closed-notify.js).
      if (s.kind === 'closed' && notify && url.pathname === '/api/closed/notify') { notify.handle(req, res); return true; }
      const body = JSON.stringify({ status: 'maintenance', kind: s.kind === 'closed' ? 'closed' : 'maintenance', note: s.note || '', note_sv: s.note_sv || '', until: s.until || null, since: s.since || null });
      const head = headers(s);
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/play/') || url.pathname.startsWith('/c/') || req.method !== 'GET') {
        res.writeHead(s.kind === 'closed' && stalePagePoll(url) ? CLOSED_STATUS : 503, { ...head, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : body);
        return true;
      }
      if (s.kind === 'closed') {
        fs.readFile(path.join(publicDir, 'closed.html'), 'utf8', (err, data) => {
          res.writeHead(CLOSED_STATUS, { ...head, 'X-Lilin-Closed': '1', 'Content-Type': 'text/html; charset=utf-8' });
          const lang = visitorLang(req);
          res.end(err ? String((lang === 'sv' && s.note_sv) || s.note || '') : closedPage(data, s, lang));
        });
        return true;
      }
      fs.readFile(path.join(publicDir, 'offline.html'), (err, data) => {
        res.writeHead(503, { ...head, 'Content-Type': 'text/html; charset=utf-8' });
        res.end(err ? 'Lilin is down for maintenance.' : data);
      });
      return true;
    },
  };
}
