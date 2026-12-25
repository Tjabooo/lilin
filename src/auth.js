// Who may use Lilin, and which requests it accepts at all. Three layers, run on every request
// after trust.sanitize() has removed proxy headers nobody vouches for:
//
// 1. guard(): refuses requests a web page could send without the visitor meaning to.
//    * Host check (DNS rebinding): a site the visitor opens can point its own domain at the
//      server's LAN address and then talk to Lilin "same-origin". Lilin only answers to IP
//      addresses, localhost, single-label and home-network names (geofront, *.local, *.lan,
//      *.home.arpa, *.internal, *.ts.net), PUBLIC_URL and ALLOWED_HOSTS.
//    * Origin check (CSRF): a POST must come from Lilin's own pages. Browsers always send Origin
//      (or Sec-Fetch-Site) on cross-site requests, so one from another site is refused; tools
//      without a browser (curl, the House and Screen Time agents) send neither and are unaffected.
//    * Security headers on every response (no framing, no MIME sniffing, no referrers to other sites).
//
// 2. identify(): who is asking. In order:
//    * a verified proxy identity (Cloudflare Access or a trusted reverse proxy; see trust.js),
//    * Lilin's own sign-in: a session cookie from /signin (passwords made with
//      `node setup.js user add`), stored hashed in .lilin.db,
//    * the shared "Home network" account, only for visitors directly on the home network
//      (private, loopback or Tailscale addresses) and only while HOME_NETWORK_ACCESS=shared.
//    A visitor from the internet never gets the shared account, so a port forwarded on the router
//    by mistake shows a sign-in page instead of the library.
//
// 3. gate(): anything but the public paths needs one of those identities.
import { currentLanguage, tr, translate } from './i18n.js';
import { scannedNote, signInQrPanel, SIGN_IN_QR_SCRIPT } from './signin-link.js';
import { IPAD_SCRIPT, APP_SCRIPT } from './device.js';
import { pagesCssHref } from './asset-versions.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

export const COOKIE = 'lilin_session';
export const TV_HEADER = 'x-lilin-tv';
export const SESSION_HEADER = 'x-lilin-session';
const IDENTITY = 'cf-access-authenticated-user-email';
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
const MIN_PASSWORD = 10;

const httpError = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

// ---------- addresses ----------
const cleanIp = (ip) => String(ip || '').replace(/^::ffff:/i, '').replace(/%.*$/, '').replace(/^\[|\]$/g, '').trim();

// Loopback, RFC 1918, CGNAT (Tailscale), link-local, IPv6 ULA/link-local: "at home".
export function isPrivateAddress(address) {
  const ip = cleanIp(address);
  const family = net.isIP(ip);
  if (family === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (family === 6) {
    const v = ip.toLowerCase();
    return v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v);
  }
  return false;
}

// The visitor's own address: the forwarded one when a trusted proxy sent the request (sanitize()
// strips forwarding headers from anyone else), else the connection's.
export function clientAddress(req) {
  const h = req.headers;
  const forwarded = h['cf-connecting-ip'] || h['x-real-ip'] || String(h['x-forwarded-for'] || '').split(',').pop();
  return cleanIp(forwarded || req.socket?.remoteAddress);
}

// What a rate limit counts as one visitor: an IPv4 address, or an IPv6 /64 (one home or phone has a whole /64 to
// pick addresses from, so counting single addresses there would count nothing).
export function addressBucket(address) {
  const ip = cleanIp(address).toLowerCase();
  if (net.isIP(ip) !== 6) return ip;
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${groups.slice(0, 4).map((g) => parseInt(g || '0', 16).toString(16)).join(':')}::/64`;
}

// Through Cloudflare, or from an address outside the home network.
export const isRemote = (req) => Boolean(req.headers['cf-ray']) || !isPrivateAddress(clientAddress(req));

// ---------- hosts and origins ----------
const HOME_SUFFIXES = ['.local', '.lan', '.home', '.home.arpa', '.internal', '.localdomain', '.ts.net'];

export function parseHosts(list) {
  return String(list || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    .map((s) => s.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, ''));
}

const hostOnly = (value) => {
  const v = String(value || '').trim().toLowerCase();
  if (v.startsWith('[')) return v.slice(1, v.indexOf(']'));
  return v.replace(/:\d+$/, '');
};

export function hostAllowed(hostHeader, allowed = []) {
  const host = hostOnly(hostHeader).replace(/\.$/, '');
  if (!host) return false;
  if (net.isIP(host) || host === 'localhost' || host.endsWith('.localhost')) return true;
  if (!host.includes('.')) return /^[a-z0-9-]+$/.test(host);
  if (HOME_SUFFIXES.some((s) => host.endsWith(s))) return true;
  return allowed.some((a) => (a.startsWith('*.') ? host.endsWith(a.slice(1)) : host === a));
}

// ---------- passwords ----------
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(password), salt);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password, stored) {
  const [kind, N, r, p, salt, hash] = String(stored || '').split('$');
  if (kind !== 'scrypt') return false;
  const want = Buffer.from(hash || '', 'base64url');
  if (want.length !== 64) return false;
  const got = await scrypt(String(password), Buffer.from(salt, 'base64url'), { N: Number(N), r: Number(r), p: Number(p) });
  return crypto.timingSafeEqual(got, want);
}

function scrypt(password, salt, opts = {}) {
  const o = { ...SCRYPT, ...opts };
  return new Promise((resolve, reject) => crypto.scrypt(password.normalize('NFC'), salt, 64, o, (err, key) => (err ? reject(err) : resolve(key))));
}

export function passwordProblem(password, email = '') {
  const p = String(password || '');
  if (p.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (p.length > 256) return 'That password is too long (256 characters at most).';
  if (email && p.toLowerCase().includes(String(email).split('@')[0].toLowerCase()) && String(email).split('@')[0].length >= 4) return 'Don’t put your username or email name in the password.';
  return null;
}

const normalEmail = (e) => String(e || '').trim().toLowerCase();
export const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalEmail(e)) && normalEmail(e).length <= 254;
const tokenHash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

// ---------- the store (.lilin.db) ----------
export function openAuthStore(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, '.lilin.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS logins (
      email TEXT PRIMARY KEY,
      password TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      changed_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL REFERENCES logins(email) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      address TEXT,
      agent TEXT
    );
    CREATE INDEX IF NOT EXISTS sessions_email ON sessions(email);
    -- TVs signed in from a phone (tv.js). Not tied to a password: people who sign in through
    -- Cloudflare Access or a proxy have none, and their TVs need a session all the same.
    CREATE TABLE IF NOT EXISTS tv_sessions (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      address TEXT,
      agent TEXT
    );
    CREATE INDEX IF NOT EXISTS tv_sessions_email ON tv_sessions(email);
    -- Browsers signed out one at a time from Account. Behind Cloudflare a browser keeps Cloudflare's own
    -- sign-in after its Lilin session is gone, so its old cookie is remembered here until it would have
    -- expired, and that browser has to sign in to Lilin again (auth.identify).
    CREATE TABLE IF NOT EXISTS ended_sessions (
      id TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );
  `);
  const dropTvs = (e) => db.prepare('DELETE FROM tv_sessions WHERE email = ?').run(e).changes;
  return {
    db,
    login: (email) => db.prepare('SELECT * FROM logins WHERE email = ?').get(normalEmail(email)) || null,
    async setPassword(email, password) {
      const e = normalEmail(email);
      if (!validEmail(e)) throw httpError(400, 'That doesn’t look like an email address.');
      const problem = passwordProblem(password, e);
      if (problem) throw httpError(400, problem);
      const hash = await hashPassword(password);
      const now = Date.now();
      db.prepare(`INSERT INTO logins (email, password, created_at, changed_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(email) DO UPDATE SET password = excluded.password, changed_at = excluded.changed_at`).run(e, hash, now, now);
      db.prepare('DELETE FROM sessions WHERE email = ?').run(e); // a new password signs everyone out
      dropTvs(e);
    },
    remove(email) {
      const e = normalEmail(email);
      db.prepare('DELETE FROM sessions WHERE email = ?').run(e);
      dropTvs(e);
      return db.prepare('DELETE FROM logins WHERE email = ?').run(e).changes > 0;
    },
    list: () => db.prepare(`SELECT l.email, l.created_at AS createdAt, l.changed_at AS changedAt,
      (SELECT COUNT(*) FROM sessions s WHERE s.email = l.email AND s.expires_at > ?) AS sessions,
      (SELECT MAX(last_seen) FROM sessions s WHERE s.email = l.email) AS lastSeen FROM logins l ORDER BY l.email`).all(Date.now()),
    revokeSessions: (email) => db.prepare('DELETE FROM sessions WHERE email = ?').run(normalEmail(email)).changes + dropTvs(normalEmail(email)),
    count: () => db.prepare('SELECT COUNT(*) AS n FROM logins').get().n,
    emails: () => db.prepare('SELECT email FROM logins').all().map((r) => r.email),
    close: () => db.close(),
  };
}

// ---------- failed sign-ins ----------
// Per account: after 5 misses, each further try waits 30 s, doubling up to 15 min. Per address:
// 30 misses in 15 minutes locks that address out for 15 minutes.
export function createLimiter({ now = () => Date.now() } = {}) {
  const accounts = new Map();
  const addresses = new Map();
  const prune = () => {
    if (accounts.size + addresses.size < 5000) return;
    const t = now();
    for (const m of [accounts, addresses]) for (const [k, v] of m) if (t - v.last > 3600_000) m.delete(k);
  };
  return {
    // Milliseconds to wait before another try, or 0.
    wait(email, address) {
      const t = now();
      const a = accounts.get(email);
      const ip = addresses.get(address);
      let ms = 0;
      if (a && a.fails >= 5) ms = Math.max(ms, a.last + Math.min(30_000 * 2 ** (a.fails - 5), 900_000) - t);
      if (ip && ip.fails >= 30 && t - ip.first < 900_000) ms = Math.max(ms, ip.first + 900_000 - t);
      return Math.max(0, ms);
    },
    fail(email, address) {
      const t = now();
      prune();
      const a = accounts.get(email) || { fails: 0, last: 0 };
      accounts.set(email, { fails: a.fails + 1, last: t });
      let ip = addresses.get(address);
      if (!ip || t - ip.first > 900_000) ip = { fails: 0, first: t, last: t };
      addresses.set(address, { ...ip, fails: ip.fails + 1, last: t });
    },
    // The right password: the account starts over, and the try counted for it up front is taken back.
    success(email, address) {
      accounts.delete(email);
      const ip = addresses.get(address);
      if (ip && ip.fails > 0) ip.fails -= 1;
    },
  };
}

// ---------- the request side ----------
export function createAuth({
  dataDir,
  homeNetworkAccess = process.env.HOME_NETWORK_ACCESS || 'shared',
  sessionDays = Number(process.env.SESSION_DAYS) || 30,
  publicUrl = process.env.PUBLIC_URL || '',
  allowedHosts = process.env.ALLOWED_HOSTS || '',
  // A username typed at sign-in → the identity it signs in as (usernames.js), or null. Emails skip it.
  resolveLogin = () => null,
  // Is Lilin Cloudflare's only sign-in (OIDC)? Then an identity unknown here is a stale one (see identify).
  lilinSignsIn = () => false,
  now = () => Date.now(),
} = {}) {
  const store = openAuthStore(dataDir);
  const limiter = createLimiter({ now });
  const mode = String(homeNetworkAccess).toLowerCase() === 'signin' ? 'signin' : 'shared';
  const days = Math.min(Math.max(sessionDays, 1), 365);
  const hosts = parseHosts(allowedHosts);
  let publicHost = '', publicHttps = false;
  try { if (publicUrl) { const u = new URL(publicUrl); publicHost = u.hostname.toLowerCase(); publicHttps = u.protocol === 'https:'; hosts.push(publicHost); } } catch { /* config-check reports it */ }
  // Spent on unknown emails so a miss takes as long as a wrong password (no account probing by timing).
  const decoy = hashPassword(crypto.randomBytes(16).toString('hex'));

  // Public share links (/c/) stay embeddable: their clip cards offer an embedded player.
  function setSecurityHeaders(req, res, embeddable) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!embeddable) res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Content-Security-Policy', `${embeddable ? '' : "frame-ancestors 'self'; "}base-uri 'self'; object-src 'none'`);
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    // Lilin asks for none of these; a script that got onto a page can't either.
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), midi=()');
    // Once someone reached PUBLIC_URL over HTTPS, their browser goes straight there for the next 30 days: no first plain-HTTP
    // request a café's Wi-Fi could answer. Only for that one name (no subdomains, no preload), never at home by IP address.
    if (publicHttps && secure(req) && ownHosts(req).some((h) => hostOnly(h) === publicHost)) res.setHeader('Strict-Transport-Security', 'max-age=2592000');
  }

  const ownHosts = (req) => [req.headers.host, req.headers['x-forwarded-host']].filter(Boolean).map((s) => String(s).split(',')[0].trim().toLowerCase());

  // Throws for requests Lilin won't handle at all.
  function guard(req, res) {
    setSecurityHeaders(req, res, /^\/c(\/|$)/.test(String(req.url || '')));
    const throughCloudflare = Boolean(req.headers['cf-ray']); // Cloudflare only routes your own hostnames
    if (!throughCloudflare && !hostAllowed(req.headers.host, hosts)) {
      throw httpError(421, `Lilin doesn’t answer to “${hostOnly(req.headers.host)}”. Add it to ALLOWED_HOSTS in .env if it’s yours.`);
    }
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
    // The TV app (tv/tizen) runs from the TV's own files, so its Origin is "null" or file://. It marks its
    // requests with X-Lilin-TV: a web page can't send a custom header to another site without a CORS
    // preflight, and Lilin approves none, so no other site can make a browser send one here.
    if (req.headers[TV_HEADER]) return;
    const origin = req.headers.origin;
    const fetchSite = req.headers['sec-fetch-site'];
    // Pages with Referrer-Policy: no-referrer make browsers send `Origin: null` even for their own forms;
    // Sec-Fetch-Site still tells the truth there (and pages can't set it).
    if (origin === 'null' && fetchSite === 'same-origin') return;
    if (origin !== undefined) {
      let host = '';
      try { host = origin === 'null' ? '' : new URL(origin).host.toLowerCase(); } catch { /* refused below */ }
      const own = ownHosts(req);
      const ok = host && (own.includes(host) || (publicHost && hostOnly(host) === publicHost) || hosts.includes(hostOnly(host)));
      if (!ok) throw httpError(403, 'This request came from another website, so Lilin refused it.');
    } else if (fetchSite === 'cross-site') {
      throw httpError(403, 'This request came from another website, so Lilin refused it.');
    }
  }

  // The session cookie, or the X-Lilin-Session header the TV app sends (it has no cookie jar for Lilin).
  function sessionCookie(req) {
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
    }
    const header = req.headers[SESSION_HEADER];
    return header && /^[A-Za-z0-9_-]{20,100}$/.test(String(header)) ? String(header) : null;
  }

  // A session for a person without a password prompt: a TV that person approved from their phone.
  function createSession(req, email, agent) {
    const e = normalEmail(email);
    if (!validEmail(e)) throw httpError(400, 'Only people with an email address can sign in a TV.');
    const token = crypto.randomBytes(32).toString('base64url');
    const t = now();
    store.db.prepare('INSERT INTO tv_sessions (id, email, created_at, expires_at, last_seen, address, agent) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(tokenHash(token), e, t, t + days * 86400_000, t, clientAddress(req), String(agent || '').slice(0, 200));
    store.db.prepare('DELETE FROM tv_sessions WHERE expires_at <= ?').run(t);
    return token;
  }

  function sessionFor(token) {
    if (!token || token.length > 100) return null;
    const id = tokenHash(token);
    for (const table of ['sessions', 'tv_sessions']) {
      const row = store.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
      if (!row) continue;
      const t = now();
      if (row.expires_at <= t) { store.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(row.id); return null; }
      if (t - row.last_seen > 3600_000) {
        // Sliding expiry, capped at a year from sign-in.
        const expires = Math.min(t + days * 86400_000, row.created_at + 365 * 86400_000);
        store.db.prepare(`UPDATE ${table} SET last_seen = ?, expires_at = ? WHERE id = ?`).run(t, expires, row.id);
      }
      return row;
    }
    return null;
  }

  // When Lilin is Cloudflare's only sign-in (oidc.js), every identity Cloudflare sends was signed in by Lilin, so
  // one with neither a password nor an account here is an email someone switched away from (usernames.js) or a
  // removed account, still riding Cloudflare's sign-in until it expires. It must not come back as a new, empty
  // account: the browser's Lilin session says who it is, and without one it is signed out (Lilin's sign-in page).
  // (Cloudflare's sign-ins for the old email are left alone: revoking them made Cloudflare loop, 2026-11-23.)
  const unknownToLilin = (email) => {
    if (!lilinSignsIn() || store.login(email)) return false;
    try { return !store.db.prepare('SELECT 1 FROM users WHERE email = ?').get(email); } catch { return false; }
  };

  // This browser was signed out from another device (endDevice): Cloudflare still lets it through, Lilin doesn't.
  const endedHere = (req) => {
    const token = sessionCookie(req);
    if (!token || token.length > 100) return false;
    return Boolean(store.db.prepare('SELECT 1 FROM ended_sessions WHERE id = ? AND expires_at > ?').get(tokenHash(token), now()));
  };

  // Counts a password try before the password is checked: checking takes a moment, and tries sent side by side would
  // otherwise all get in before the first miss is counted. Returns what takes it back once the password was right.
  // An address this account is signed in from counts on its own, so strangers' misses can't lock its owner out there.
  function beginTry(req, key, email) {
    const address = addressBucket(clientAddress(req));
    const known = email && store.db.prepare(`SELECT address FROM sessions WHERE email = ? AND expires_at > ?
      UNION SELECT address FROM tv_sessions WHERE email = ? AND expires_at > ?`).all(email, now(), email, now())
      .some((r) => r.address && addressBucket(r.address) === address);
    const account = known ? `${key}|${address}` : key;
    const wait = limiter.wait(account, address);
    if (wait) throw httpError(429, `Too many tries. Wait ${Math.ceil(wait / 60_000)} min and try again.`, { retryAfter: Math.ceil(wait / 1000) });
    limiter.fail(account, address);
    return () => limiter.success(account, address);
  }

  // Sets req.auth = { via: 'proxy' | 'session' | 'home' | null, remote, email }.
  function identify(req) {
    const remote = isRemote(req);
    // "home" is what the shared Home network account is called inside (accounts.js): never someone a proxy signed in.
    if (['home', 'home network'].includes(normalEmail(req.headers[IDENTITY]))) delete req.headers[IDENTITY];
    const proxied = normalEmail(req.headers[IDENTITY]);
    if (proxied && unknownToLilin(proxied)) {
      const moved = sessionFor(sessionCookie(req));
      if (!moved) return (req.auth = { via: null, remote, email: null });
      req.headers[IDENTITY] = moved.email;
      return (req.auth = { via: 'session', remote, email: moved.email, session: moved.id });
    }
    if (proxied && endedHere(req)) return (req.auth = { via: null, remote, email: null });
    if (proxied) return (req.auth = { via: 'proxy', remote, email: proxied });
    const session = sessionFor(sessionCookie(req));
    if (session) {
      req.headers[IDENTITY] = session.email; // the rest of Lilin reads identity from here
      return (req.auth = { via: 'session', remote, email: session.email, session: session.id });
    }
    if (!remote && mode === 'shared') return (req.auth = { via: 'home', remote, email: null });
    return (req.auth = { via: null, remote, email: null });
  }

  const secure = (req) => req.headers['x-forwarded-proto'] === 'https' || /"scheme":"https"/.test(req.headers['cf-visitor'] || '') || Boolean(req.socket?.encrypted);
  const cookie = (req, value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure(req) ? '; Secure' : ''}`;

  // `identifier`: a username (with or without @) or an email.
  async function signIn(req, identifier, password) {
    const typed = normalEmail(identifier).replace(/^@+/, '');
    const byEmail = typed.includes('@');
    let e = byEmail ? typed : '';
    if (!byEmail && typed) { try { e = normalEmail(resolveLogin(typed) || ''); } catch { e = ''; } }
    const key = e || typed;
    const passed = beginTry(req, key, e);
    const login = validEmail(e) ? store.login(e) : null;
    const ok = login ? await verifyPassword(password, login.password) : (await verifyPassword(password, await decoy), false);
    if (!ok) throw httpError(401, byEmail ? 'That email didn’t work. Lilin uses usernames now: sign in with your username and the same password.' : 'That username and password don’t match.');
    passed();
    return startSession(req, e);
  }

  // A browser session for someone who has just proved who they are (password, or a fresh invite).
  function startSession(req, email) {
    const e = normalEmail(email);
    if (!store.login(e)) throw httpError(400, 'That account has no password yet.');
    const token = crypto.randomBytes(32).toString('base64url');
    const t = now();
    store.db.prepare('INSERT INTO sessions (id, email, created_at, expires_at, last_seen, address, agent) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(tokenHash(token), e, t, t + days * 86400_000, t, clientAddress(req), String(req.headers['user-agent'] || '').slice(0, 200));
    store.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(t);
    return { email: e, setCookie: cookie(req, token, days * 86400) };
  }

  // Someone signed in through Cloudflare Access (or a proxy) who has no Lilin password yet picks
  // one. Only for their own account and only while it has none: changing one needs the old one.
  async function setFirstPassword(req, password) {
    const e = req.auth?.via === 'proxy' ? normalEmail(req.auth.email) : '';
    if (!e) throw httpError(400, 'Only people signed in with an email can set a password here.');
    if (store.login(e)) throw httpError(409, 'You already have a password. Change it in Settings.');
    await store.setPassword(e, password);
    return startSession(req, e);
  }

  function signOut(req) {
    const token = sessionCookie(req);
    if (token) for (const table of ['sessions', 'tv_sessions']) store.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(tokenHash(token));
    return cookie(req, '', 0);
  }

  // Your signed-in browsers and TVs (Account): newest use first, this one marked. Ids are token hashes:
  // they name a session, but can't be turned back into the cookie that opens it.
  function devices(req) {
    const e = normalEmail(req.auth?.email);
    if (!e) return [];
    const token = sessionCookie(req);
    const here = token ? tokenHash(token) : null;
    const t = now();
    const rows = (table, kind) => store.db.prepare(`SELECT id, created_at, last_seen, agent FROM ${table} WHERE email = ? AND expires_at > ?`).all(e, t)
      .map((r) => ({ id: r.id, kind, agent: r.agent || '', createdAt: r.created_at, lastSeen: r.last_seen, current: r.id === here }));
    return [...rows('sessions', 'browser'), ...rows('tv_sessions', 'tv')]
      .sort((a, b) => b.current - a.current || b.lastSeen - a.lastSeen);
  }

  // Signs one of your own devices out. This browser signs out with Sign out (it needs its cookie cleared).
  // A browser's cookie is remembered as ended so Cloudflare's sign-in can't carry it back in.
  function endDevice(req, id) {
    const e = normalEmail(req.auth?.email);
    const token = sessionCookie(req);
    if (!e || typeof id !== 'string' || !id) throw httpError(400, 'Choose a device.');
    if (token && tokenHash(token) === id) throw httpError(400, 'Use Sign out for this device.');
    const browser = store.db.prepare('SELECT expires_at FROM sessions WHERE id = ? AND email = ?').get(id, e);
    let n = 0;
    for (const table of ['sessions', 'tv_sessions']) n += store.db.prepare(`DELETE FROM ${table} WHERE id = ? AND email = ?`).run(id, e).changes;
    if (!n) throw httpError(404, 'That device is already signed out.');
    if (browser) {
      store.db.prepare('DELETE FROM ended_sessions WHERE expires_at <= ?').run(now());
      store.db.prepare('INSERT OR REPLACE INTO ended_sessions (id, expires_at) VALUES (?, ?)').run(id, browser.expires_at);
    }
  }

  // Every other browser and TV of yours signs out; this one stays. Someone who came in through Cloudflare
  // without a Lilin session on this browser gets one first (they're already in), so once their Cloudflare
  // sign-ins are revoked this browser walks straight back in through Lilin's own login and the others can't.
  function endOtherDevices(req) {
    const e = normalEmail(req.auth?.email);
    if (!e) throw httpError(400, 'Only people signed in with an email have devices to sign out.');
    const token = sessionCookie(req);
    let here = token && sessionFor(token) ? tokenHash(token) : null;
    let setCookie = null;
    if (!here && store.login(e)) {
      const started = startSession(req, e);
      setCookie = started.setCookie;
      here = tokenHash(setCookie.slice(COOKIE.length + 1).split(';')[0]);
    }
    let n = 0;
    for (const table of ['sessions', 'tv_sessions']) n += store.db.prepare(`DELETE FROM ${table} WHERE email = ? AND id != ?`).run(e, here || '').changes;
    return { ended: n, setCookie, kept: Boolean(here) };
  }

  async function changePassword(req, current, next) {
    const login = req.auth?.email ? store.login(req.auth.email) : null;
    if (!login && req.auth?.via !== 'session') throw httpError(400, 'Your password is managed where you sign in (Cloudflare or your proxy).');
    if (!login) throw httpError(403, 'Your current password isn’t right.');
    const passed = beginTry(req, normalEmail(req.auth.email), normalEmail(req.auth.email));
    if (!(await verifyPassword(current, login.password))) throw httpError(403, 'Your current password isn’t right.');
    passed();
    await store.setPassword(req.auth.email, next); // signs out every session
    return startSession(req, req.auth.email);
  }

  return {
    mode,
    store,
    guard,
    identify,
    signIn,
    startSession,
    setFirstPassword,
    signOut,
    createSession,
    changePassword,
    devices,
    endDevice,
    endOtherDevices,
    hasLogins: () => store.count() > 0,
    hasPassword: (email) => Boolean(email && store.login(email)),
  };
}

// ---------- the sign-in page ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function safeNext(next) {
  const n = String(next || '/');
  // Control characters: browsers drop tabs and line breaks from an address, so "/<tab>/evil.example" is "//evil.example".
  return n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/\\') && !/[\u0000-\u001f\u007f]/.test(n) ? n : '/';
}

// Lilin's wordmark (public/wordmark.svg, drawn LiLiN caps in bone), inlined at the top of the sign-in
// and invite pages. The heading keeps the word "Lilin" for screen readers.
let wordmarkSvg = '';
try {
  wordmarkSvg = fs.readFileSync(new URL('../public/wordmark.svg', import.meta.url), 'utf8')
    .replace(/<title>[^<]*<\/title>/, '').replace(/\s(width|height)="[^"]*"/g, '')
    .replace('<svg ', '<svg class="wm" height="46" aria-hidden="true" focusable="false" ').trim();
} catch { /* no file: the plain word stands in */ }
export function brandMark() {
  return wordmarkSvg ? `<span class="brand-wm">${wordmarkSvg}<span class="sr">Lilin</span></span>` : 'Lilin';
}

// A small eye button inside every password box (.pw-wrap) that shows or hides what was typed.
// Plain inline script, no dependencies; the page works the same without it.
export function passwordPeek() {
  const show = esc(tr('Show password'));
  const hide = esc(tr('Hide password'));
  return `<script>(function () {
  document.querySelectorAll('.pw-wrap').forEach(function (wrap) {
    var input = wrap.querySelector('input'); if (!input) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'peek'; b.setAttribute('aria-label', '${show}'); b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', function () {
      var on = input.type === 'password';
      input.type = on ? 'text' : 'password';
      b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? '${hide}' : '${show}');
      input.focus({ preventScroll: true });
    });
    wrap.appendChild(b); wrap.classList.add('has-peek');
  });
})();</script>`;
}

// One sine wave for the sign-in page's sync readout: three periods of 150 across a 600-wide box, starting a period early
// so sliding it left by one period loops without a seam.
const SYNC_WAVE = (() => {
  const pts = [];
  for (let x = -150; x <= 750; x += 5) pts.push(`${x} ${(60 - 34 * Math.sin((x / 150) * Math.PI * 2)).toFixed(1)}`);
  return `M${pts.join(' L')}`;
})();

// Moves the sign-in page's two signals like a sync-test monitor: while the fields are empty they are two smooth traces
// at different wavelengths (Lilin's shorter, smaller and slowly wandering), so they cross but never match. Once both
// fields are filled Lilin's eases to your wavelength, height and phase and they run as one line (and part again if a
// field is emptied). Plain inline script; without it the waves stand still. Reduced motion draws either state, still.
const SYNC_SCRIPT = `<script>(function () {
  var svg = document.querySelector('.si-waves'); if (!svg) return;
  var a = svg.querySelector('.si-w-a'), b = svg.querySelector('.si-w-b');
  var user = document.getElementById('email'), pass = document.getElementById('password');
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var K = Math.PI * 2 / 150, PI = Math.PI;
  // a smooth trace stretched about the middle, so a change of wavelength breathes from the centre
  function trace(f, shift, amp) {
    var d = '';
    for (var x = 0; x <= 600; x += 5) d += (x ? ' L' : 'M') + x + ' ' + (60 - amp * Math.sin((x - 300) * K * f - shift)).toFixed(1);
    return d;
  }
  function locked() { return !!(user && pass && user.value !== '' && pass.value !== ''); }
  var on0 = locked(), f = on0 ? 1 : 1.55, amp = on0 ? 34 : 24, lag = on0 ? 0 : PI * .7, flow = 0, start = 0, last = 0;
  function draw() { a.setAttribute('d', trace(1, flow, 34)); b.setAttribute('d', trace(f, flow * f + lag, amp)); }
  if (still) {
    var settle = function () { var on = locked(); f = on ? 1 : 1.55; amp = on ? 34 : 24; lag = on ? 0 : PI * .7; draw(); };
    document.addEventListener('input', settle); settle(); return;
  }
  function frame(now) {
    if (!start) start = last = now;
    var t = (now - start) / 1000, dt = Math.min(.05, (now - last) / 1000); last = now;
    var on = locked(), k = 1 - Math.exp(-dt * (on ? 2.2 : 1));
    flow += dt * 1.1;
    f += ((on ? 1 : 1.55 + .2 * Math.sin(t * .23)) - f) * k;
    amp += ((on ? 34 : 24 + 4 * Math.sin(t * .41)) - amp) * k;
    lag += ((on ? 0 : PI * .7 + PI * .3 * Math.sin(t * .19)) - lag) * k;
    draw();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();</script>`;

// `action`: where the form posts (the OIDC sign-in under /c/ posts to its own path).
// `email`: what they typed last time, kept after a wrong password so only the password needs retyping.
// `qr`: also offer scan-to-sign-in (signin-link.js), shown on wide screens only.
export function signInPage({ next = '/', error = '', hasLogins = true, remote = false, action = '/api/auth/login', email = '', qr = false } = {}) {
  const typed = String(email || '').trim().slice(0, 254);
  const message = error ? `<p class="err" role="alert">${esc(translate(error))}</p>` : '';
  const help = hasLogins
    ? tr('Forgot your password, or don’t have one? Ask the server’s owner.')
    : tr('No one can sign in yet. On the server, run <code>node setup.js user add you@example.com</code> to create an account.');
  const langLink = (code, name) => (currentLanguage() === code ? `<b>${name}</b>` : `<a href="/signin?lang=${code}&amp;next=${encodeURIComponent(safeNext(next))}">${name}</a>`);
  // The page is a synchronisation test: the stage (an episode title card and two signals, you and Lilin, that
  // lock into one line once both fields are filled) and the form beside it, with the phone QR below on computers.
  // pages.css draws it; the inline style is only a fallback.
  return `<!doctype html><html lang="${currentLanguage()}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="robots" content="noindex"><meta name="theme-color" content="#050305">
<title>${tr('Sign in · Lilin')}</title><link rel="icon" href="/c/favicon.svg" type="image/svg+xml"><style>
:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#0d0d10;color:#ecebf0;font:16px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
.si{max-width:400px;margin:0 auto;padding:24px}.si-stage{text-align:center}.si-stage .wm{height:46px}.si-sync,.si-card{display:none}
label{display:block;font-size:13px;color:#9a99a6;margin:14px 0 6px}input{width:100%;padding:12px 14px;border-radius:10px;border:1px solid #2a2a33;background:#0f0f13;color:inherit;font:inherit}
button{margin-top:20px;width:100%;padding:12px;border:0;border-radius:10px;background:#f0a83a;color:#1a1205;font:600 15px system-ui,sans-serif;cursor:pointer}
.err{color:#ff8a80;background:#2a1414;border-radius:8px;padding:10px 12px}.foot,.user-hint,.si-desk>p{color:#9a99a6;font-size:13px}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
</style><link rel="stylesheet" href="${pagesCssHref()}"></head><body class="signin si-eva si-p-purple"><div class="si">
<header class="si-stage">
<div class="si-top"><h1>${brandMark()}</h1></div>
<div class="si-card"><p class="si-ep">${tr('Episode')}:18</p><p class="si-title"><span>${tr('Welcome')}</span> <span>${tr('back.')}</span></p></div>
<div class="si-sync" aria-hidden="true"><div class="si-sync-head"><span class="si-key-a">${tr('You')}</span><span class="si-key-b">Lilin</span></div>
<svg class="si-waves" viewBox="0 0 600 120" preserveAspectRatio="none"><path class="si-w si-w-a" d="${SYNC_WAVE}"/><path class="si-w si-w-b" d="${SYNC_WAVE}"/></svg>
<p class="si-sync-read"><span><span class="si-off">${tr('Out of phase')}</span><span class="si-on">${tr('Phase locked')}</span></span><span class="si-ratio">${tr('Sync ratio')} <b class="si-off">41.3%</b><b class="si-on">400%</b></span></p></div>
</header>
<main class="si-desk"><div class="si-box">
<h2>${tr('Sign in')}</h2>${scannedNote(next)}${message}
<form method="post" action="${esc(action)}">
<input type="hidden" name="next" value="${esc(safeNext(next))}">
<div class="field field-user"><label for="email">${tr('Username')}</label><input id="email" name="email" type="text" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" aria-describedby="user-hint" required${typed ? ` value="${esc(typed)}"` : ' autofocus'}><p class="user-hint" id="user-hint">${tr('Used to sign in with an email? Lilin uses usernames now. Your password hasn’t changed.')}</p></div>
<div class="field field-password"><label for="password">${tr('Password')}</label><div class="pw-wrap"><input id="password" name="password" type="password" autocomplete="current-password" required${typed ? ' autofocus' : ''}></div></div>
<button type="submit" class="go">${tr('Sign in')}</button></form>
${qr ? signInQrPanel() : ''}
<p class="foot">${help}</p><nav class="lang" aria-label="${tr('Language')}">${langLink('en', 'English')}${langLink('sv', 'Svenska')}</nav></div></main></div>${qr ? SIGN_IN_QR_SCRIPT : ''}${passwordPeek()}${IPAD_SCRIPT}${APP_SCRIPT}${SYNC_SCRIPT}</body></html>`;
}
