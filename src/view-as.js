// View as: an owner looks at Lilin as someone else, to see what that person sees (their home, Continue watching,
// My list, settings, a show page with their progress) when they say something looks wrong.
//
// It is NOT a sign-in as that person. No session is made for them and no cookie of theirs exists: the owner stays
// signed in as themselves, and their browser carries one extra cookie that only names a record kept here
// (owner, person viewed, when it ends). On every request the record is checked again against who is really signed
// in, and apply() then decides, in one place, what the request may be:
//
//   viewed   a GET on the short list below (READS): served as the person viewed, by swapping the identity the rest
//            of Lilin reads (the same header auth.identify() sets) and marking the request (req.viewAs + VIEWING).
//            accounts.userFor() and activity.js honour the mark: no visit, last-seen, Activity line or
//            Watching now is written for them, and the request never carries owner rights.
//   own      GETs outside /api and /play (the app's files, public /c pages): nothing about an account, served as usual.
//   refuse   everything else: every POST/PUT/PATCH/DELETE, every GET under /api that isn't on the list (anything
//            that plays, casts, downloads, peeks at a room or marks something seen), and every /play link.
//
// So the list is the whole surface: a route added later is refused while viewing until someone reads it and adds it.
// A view ends on Stop, on sign-out, after 30 minutes, when Lilin restarts (records live in memory), or the moment
// the owner stops being an owner or the person stops being viewable. Starts and ends are written to Activity under
// the owner's own name.
import crypto from 'node:crypto';

export const VIEW_AS_COOKIE = 'lilin_view_as';
export const VIEW_AS_MS = 30 * 60 * 1000;
// Set on a request served as the person viewed. Whatever a client sends under this name is thrown away first.
export const VIEWING = 'x-lilin-viewing-as';
// What the page believes (the id it is viewing as). Only ever a cross-check: a page that thinks it is viewing
// someone when the server doesn't gets nothing until it reloads, so a stale page can't act as the owner by mistake.
export const PAGE_CLAIM = 'x-lilin-view-as';
const IDENTITY = 'cf-access-authenticated-user-email';
const HOME = 'home'; // accounts.js: the shared home network account has no email

const httpError = (status, message) => Object.assign(new Error(message), { status });
const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

// ---------- what a view may read ----------
// GETs that only read, each one checked by hand (2026-12-09): nothing in them writes for the person asking.
// What they share with everyone (TMDB answers, pictures, the library scan) may be cached as on any other request.
export const READS = [
  // the person: who they are, their settings, where they stopped, what they've seen
  /^\/api\/status$/, /^\/api\/me$/, /^\/api\/me\/(?:progress|for-you|recent-search|wrapped)$/,
  /^\/api\/whats-new$/, /^\/api\/push$/, /^\/api\/ideas$/, /^\/api\/travel$/, /^\/api\/medialog$/,
  // their library, My list, downloads, what is being made playable
  /^\/api\/library$/, /^\/api\/watchlist$/, /^\/api\/downloads$/, /^\/api\/convert$/,
  // Discover, as it is filtered and ranked for them
  /^\/api\/discover\/(?:home|coming-soon|aired|list|genres|genre|moods)$/, /^\/api\/docs\/(?:home|category)$/,
  /^\/api\/vibes(?:\/[a-z0-9-]{1,40})?$/, /^\/api\/search$/, /^\/api\/lines$/, /^\/api\/svt\/title$/,
  // title pages
  /^\/api\/title\/(?:movie|tv)\/\d+\/(?:trailer|cast|page|details|dub)$/, /^\/api\/tv\/\d+\/(?:seasons|ratings|season\/\d+)$/,
  /^\/api\/filler\/tv\/\d+$/, /^\/api\/card\/(?:movie|tv)\/\d{1,9}$/, /^\/api\/art$/,
  /^\/api\/media\/(?:lib|dl)\/[A-Za-z0-9_-]+\/still$/, // Continue watching: the frame where they stopped
  // people, as this person sees them
  /^\/api\/avatar\/\d{1,9}$/, /^\/api\/social\/(?:title|ratings|popular)$/, /^\/api\/reviews$/, /^\/api\/lists(?:\/[a-z0-9]{10})?$/,
  /^\/api\/friends$/, /^\/api\/moments$/, /^\/api\/profiles\/me$/, /^\/api\/profiles\/me\/hidden$/,
  /^\/api\/profiles\/(?:\d{1,9}|@[A-Za-z0-9._]{1,24})(?:\/(?:diary|reviews|liked|banner|anime\/mal|anime\/anilist))?$/,
  /^\/api\/profiles\/\d{1,9}\/comments$/,
  /^\/api\/watch\/(?:parties|open)$/, /^\/api\/activity$/,
  /^\/api\/events$/, // live updates: topic names only; the stream is closed when the view ends
  // 12-09 sweep: Got some time?, time to finish, Last time, the queue, Shuffle's place and the Finished shelf
  /^\/api\/me\/(?:fits|time-left|previously|queue|shuffle)$/, /^\/api\/wraps\/\d{1,9}$/,
  // 12-15 (ebi): Comics and Books as they see them. Front pages, shelves, series and book pages, covers, the reading
  // cards. What they share (Suwayomi refreshes, chart-card links, a book's part count) is cache like TMDB's.
  // Still refused: chapters, pages, book text and files (the reader: it downloads ahead and is "reading"), EPUBs.
  /^\/api\/manga\/(?:home|browse|search|discover|row|open|art|import)$/, /^\/api\/manga\/(?:series|cover)\/\d{1,9}$/,
  /^\/api\/books\/(?:library|discover|discover\/book|art|catalogue|catalogue\/(?:genre|search|book|copy)|quotes)$/,
  /^\/api\/books\/cover\/\d{1,9}$/, /^\/api\/books\/\d{1,9}(?:\/(?:marks|friends))?$/,
  /^\/api\/reading\/stats$/,
];

const READ_METHODS = new Set(['GET', 'HEAD']);
const cleanPath = (pathname) => String(pathname || '');

// What a request may be while its browser is viewing as someone:
//   'control'  the view's own routes (/api/view-as…), answered here as the owner
//   'ends'     signing out: the view ends and the sign-out carries on as the owner's own
//   'viewed'   a read, served as the person viewed
//   'own'      not about an account at all (static files, public pages), served as usual
//   'refuse'   everything else
export function decide(method, pathname) {
  const m = String(method || '').toUpperCase();
  const p = cleanPath(pathname);
  if (p === '/api/view-as' || p.startsWith('/api/view-as/')) return 'control';
  if (m === 'POST' && p === '/api/auth/logout') return 'ends';
  if (!READ_METHODS.has(m)) return 'refuse';
  // (Any spelling of /api and /play counts, so nothing depends on how the router reads capitals.)
  if (/^\/play(?:\/|$)/i.test(p)) return 'refuse';
  if (/^\/api(?:\/|$)/i.test(p)) return READS.some((r) => r.test(p)) ? 'viewed' : 'refuse';
  return 'own';
}

// ---------- who may view whom ----------
// Only an owner, and never themselves. Another owner only when that owner has switched it on in their own settings
// (Account → Let owners view Lilin as me): owners are equals (ADMIN_EMAILS), and one of them may have Notes or clips
// the other was never given, so it is theirs to allow. Either way a view never carries owner rights.
export function mayView(viewer, target) {
  if (!viewer?.isOwner) return { ok: false, status: 403, error: 'Only the server’s owner can view Lilin as someone else.' };
  if (!target) return { ok: false, status: 404, error: 'No such person.' };
  if (target.id === viewer.id) return { ok: false, status: 400, error: 'That’s you already.' };
  if (target.isOwner && target.settings?.allowViewAs !== true) {
    return { ok: false, status: 403, error: 'They’re an owner too. Owners can be viewed only once they allow it themselves, in You → Account.' };
  }
  return { ok: true };
}

const REFUSED = 'You’re viewing Lilin as someone else, so nothing can be changed or played. Press Stop in the banner to go back to your own account.';
const ENDED = 'Viewing as someone else has ended. Reload Lilin to carry on as yourself.';

// deps: userById(id), userByEmail(email) → the account objects of accounts.js (never created here),
//       record(req, detail, user) → one Activity line under `user`, readJson(req) → the body of a POST.
export function createViewAs({ userById, userByEmail, record = () => {}, readJson, now = () => Date.now(), ms = VIEW_AS_MS, timers = true } = {}) {
  const views = new Map(); // cookie token hash → { key, ownerId, ownerEmail, targetId, name, startedAt, expiresAt, from, streams, timer }
  const viewOf = new WeakMap(); // a request served as someone → its view

  const cookieToken = (req) => {
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === VIEW_AS_COOKIE) return part.slice(i + 1).trim();
    }
    return null;
  };
  const secure = (req) => req.headers['x-forwarded-proto'] === 'https' || /"scheme":"https"/.test(req.headers['cf-visitor'] || '') || Boolean(req.socket?.encrypted);
  const cookie = (req, value, maxAge) => `${VIEW_AS_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure(req) ? '; Secure' : ''}`;
  const setCookie = (req, res, value, maxAge) => {
    const had = res.getHeader?.('Set-Cookie');
    const mine = cookie(req, value, maxAge);
    res.setHeader('Set-Cookie', had ? [].concat(had, mine) : mine);
  };
  // Who is really signed in (auth.identify() has run): never the shared home account.
  const signedInAs = (req) => String(req.headers[IDENTITY] || '').trim().toLowerCase();
  // What Activity needs from a request, kept so a view that runs out by itself can still be logged.
  const traceOf = (req) => ({ headers: Object.fromEntries(['user-agent', 'cf-connecting-ip', 'cf-ray', 'cf-ipcity', 'cf-ipcountry']
    .filter((k) => req.headers[k] !== undefined).map((k) => [k, req.headers[k]])) });

  const publicView = (v) => {
    const target = userById(v.targetId);
    return { id: v.targetId, name: target?.name || v.name, avatar: target?.avatar || null, startedAt: v.startedAt, expiresAt: v.expiresAt, serverNow: now() };
  };

  function end(view, why, req = null) {
    if (!views.delete(view.key)) return;
    clearTimeout(view.timer);
    for (const stream of view.streams) { try { stream.destroy(); } catch { /* already gone */ } }
    view.streams.clear();
    const detail = why === 'stopped' ? `stopped viewing as ${view.name}`
      : why === 'expired' ? `viewing as ${view.name} ended by itself after ${Math.round(ms / 60000)} min`
        : `viewing as ${view.name} ended (${why})`;
    try { record(req || view.from, detail, view.ownerEmail); } catch { /* the log is best effort */ }
  }

  // Why a record no longer holds, or null while it does.
  function broken(view) {
    if (now() >= view.expiresAt) return 'expired';
    const owner = userByEmail(view.ownerEmail);
    const target = userById(view.targetId);
    if (!owner || owner.id !== view.ownerId || !mayView(owner, target).ok) return 'no longer allowed';
    return null;
  }

  // The view this request belongs to, checked afresh; null when there is none (any more). A request only belongs to
  // a view when the owner who started it is the one signed in: the cookie alone opens nothing. Requests that carry
  // no identity at all (the app's icons under the public /c path, a browser between sign-ins) are simply not part
  // of it; someone else signed in on the same browser ends it.
  function current(req) {
    const token = cookieToken(req);
    const view = token ? views.get(hash(token)) : null;
    if (!view) return null;
    const why = broken(view);
    if (why) { end(view, why); return null; }
    const who = signedInAs(req);
    if (who === view.ownerEmail) return view;
    if (who) end(view, 'signed out');
    return null;
  }

  function start(req, res, targetId) {
    const email = signedInAs(req);
    const owner = email ? userByEmail(email) : null;
    const target = Number.isSafeInteger(targetId) && targetId > 0 ? userById(targetId) : null;
    const verdict = mayView(owner, target);
    if (!verdict.ok) throw httpError(verdict.status, verdict.error);
    const old = current(req);
    if (old) end(old, 'stopped', req);
    const token = crypto.randomBytes(32).toString('base64url');
    const t = now();
    const view = { key: hash(token), ownerId: owner.id, ownerEmail: email, targetId: target.id, name: target.name, startedAt: t, expiresAt: t + ms,
      from: traceOf(req), streams: new Set(), timer: null };
    if (timers) {
      view.timer = setTimeout(() => end(view, 'expired'), ms + 1000);
      view.timer.unref?.();
    }
    views.set(view.key, view);
    setCookie(req, res, token, Math.ceil(ms / 1000));
    record(req, `started viewing as ${target.name}`, email);
    return view;
  }

  const sendJson = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  // The view's own routes, always as the person really signed in.
  async function control(req, res, pathname, view) {
    if (pathname === '/api/view-as' && READ_METHODS.has(req.method)) {
      return sendJson(res, 200, { viewing: view ? publicView(view) : null, serverNow: now() });
    }
    if (pathname === '/api/view-as/start' && req.method === 'POST') {
      const body = await readJson(req);
      const started = start(req, res, Number(body?.userId));
      return sendJson(res, 200, { viewing: publicView(started) });
    }
    if (pathname === '/api/view-as/stop' && req.method === 'POST') {
      if (view) end(view, 'stopped', req);
      setCookie(req, res, '', 0);
      return sendJson(res, 200, { ok: true });
    }
    throw httpError(404, 'Not found.');
  }

  // Called for every request once auth.identify() has said who is signed in. Returns true when it answered the
  // request itself; throws for what a view may not do; otherwise the request carries on (as the person viewed when
  // req.viewAs is set, else untouched).
  async function apply(req, res, url) {
    delete req.headers[VIEWING];
    delete req.viewAs;
    const pathname = url.pathname;
    const hadCookie = cookieToken(req) != null;
    const view = current(req);
    const verdict = decide(req.method, pathname);
    if (verdict === 'control') { await control(req, res, pathname, view); return true; }
    const claim = req.headers[PAGE_CLAIM];
    const api = pathname.startsWith('/api/');
    if (!view) {
      // (A cookie whose record is gone is cleared; one whose record lives on belongs to the owner's next request.)
      if (hadCookie && !views.has(hash(cookieToken(req)))) setCookie(req, res, '', 0);
      if (claim !== undefined && api) { res.setHeader('X-Lilin-View-As', 'ended'); throw httpError(409, ENDED); }
      return false;
    }
    if (verdict === 'ends') { end(view, 'signed out', req); return false; }
    if (verdict === 'own') return false;
    res.setHeader('X-Lilin-View-As', String(view.targetId));
    // A house agent's token never rides along with a view.
    if (verdict === 'refuse' || req.headers['x-lilin-as'] !== undefined) throw httpError(403, REFUSED);
    // The page is showing someone else than this view is of (another tab started a new one): it reloads.
    if (claim !== undefined && String(claim) !== String(view.targetId)) { res.setHeader('X-Lilin-View-As', 'ended'); throw httpError(409, ENDED); }
    const target = userById(view.targetId);
    if (target.email === HOME) delete req.headers[IDENTITY];
    else req.headers[IDENTITY] = target.email;
    req.headers[VIEWING] = '1';
    req.viewAs = Object.freeze({ ownerId: view.ownerId, ownerEmail: view.ownerEmail, targetId: view.targetId, startedAt: view.startedAt, expiresAt: view.expiresAt });
    viewOf.set(req, view);
    if (pathname === '/api/events') {
      view.streams.add(res);
      res.once('close', () => view.streams.delete(res));
    }
    return false;
  }

  // For /api/status: what the page needs for its banner (null when this request isn't a view).
  const stateFor = (req) => {
    const view = req.viewAs ? viewOf.get(req) : null;
    return view && views.has(view.key) ? publicView(view) : null;
  };

  // Ends views that ran out (the timer does this too; tests and a clock that jumped use it).
  function sweep() {
    for (const view of [...views.values()]) if (now() >= view.expiresAt) end(view, 'expired');
  }

  return { apply, stateFor, sweep, start, current, end, size: () => views.size };
}
