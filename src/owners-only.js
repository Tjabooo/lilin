// Owners-only mode: Lilin keeps running, but only the server's owners (ADMIN_EMAILS) get in. Everyone else, signed
// in or not, gets the same "Scheduled maintenance" page as the stand-in in maintenance.js: offline.html with a 503,
// and 503 {"status":"maintenance"} from /api/*, /play/* and /c/*. Sign-in stays open so an owner can still get in.
//
// On while <DATA_DIR>/owners-only.json exists ({ note, until, since }); `node maintenance.js owners` writes it and
// `node maintenance.js off` removes it. Read on every request (one stat), so no restart is needed to switch.
import fs from 'node:fs';
import path from 'node:path';

// The closed page (kind "closed"): closed.html with the note(s) put in, English then Swedish, exactly as written.
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export function closedPage(html, { note = '', note_sv: noteSv = '' } = {}) {
  const notes = [[note, 'en'], [noteSv, 'sv']].filter(([t]) => t).map(([t, l]) => `<p lang="${l}">${esc(t)}</p>`).join('\n    ');
  return String(html).replace('<!--NOTES-->', notes);
}

// What a non-owner may still reach: signing in and out, the sign-in page's own bits, and static files
// (the app shell and the maintenance page's font and icons; no media).
// With { everyone: true } in the flag file (maintenance.js owners --everyone) owners are refused too and sign-in
// is shut: only static files stay reachable, so the closed page can load its font and icons.
export function openPath(p, everyone = false) {
  if (!everyone && (p === '/signin' || p.startsWith('/api/auth/'))) return true;
  if (!everyone && (/^\/c\/(oidc|qr)\//.test(p) || /^\/c\/icons\/[\w-]+\.png$/.test(p) || p === '/c/favicon.svg')) return true;
  if (p.startsWith('/api/') || p.startsWith('/play/') || p === '/c' || p.startsWith('/c/')) return false;
  const ext = path.extname(p).toLowerCase();
  return Boolean(ext) && ext !== '.html';
}

export function createOwnersOnly({ file, publicDir }) {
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
    // true when the request was answered with the maintenance page (the caller stops there).
    refuse(req, res, url) {
      const s = current();
      if (!s) return false;
      const body = JSON.stringify({ status: 'maintenance', kind: s.kind === 'closed' ? 'closed' : 'maintenance', note: s.note || '', note_sv: s.note_sv || '', until: s.until || null, since: s.since || null });
      const head = headers(s);
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/play/') || url.pathname.startsWith('/c/') || req.method !== 'GET') {
        res.writeHead(503, { ...head, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : body);
        return true;
      }
      if (s.kind === 'closed') {
        fs.readFile(path.join(publicDir, 'closed.html'), 'utf8', (err, data) => {
          res.writeHead(503, { ...head, 'X-Lilin-Closed': '1', 'Content-Type': 'text/html; charset=utf-8' });
          res.end(err ? [s.note, s.note_sv].filter(Boolean).join('\n\n') : closedPage(data, s));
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
