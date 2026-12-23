// Which proxy headers Lilin believes. Accounts come from Cloudflare Access: the email in
// Cf-Access-Authenticated-User-Email is the account, and Cf-Connecting-IP / Cf-Ray tell a visit
// over the internet from one at home. Any client can send those headers, so before a request is
// handled, sanitize() removes them unless they are trustworthy:
//
//   * The connection comes from a trusted proxy (TRUSTED_PROXIES; default: this machine only,
//     which is where cloudflared or a local reverse proxy connects from), or
//   * CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD are set and the request carries a valid Access JWT
//     (Cf-Access-Jwt-Assertion, signed by the team's Access keys). The email then comes from the
//     verified token, wherever the connection came from. Recommended when cloudflared runs on
//     another machine or container.
//   * Without those two, when Lilin is Access's own sign-in (OIDC_REDIRECT_URIS points at
//     <team>.cloudflareaccess.com, oidc.js), the team is known from there and the same proof is asked for: the
//     header counts only next to the token Access itself puts on the request. A path (or a whole site) that
//     Access bypasses gets no token, and there the header is only something the visitor typed.
//
// A request whose identity headers are removed is an ordinary visit from the home network: it gets
// the shared "Home network" account, never someone's own account or the owner's rights.
import crypto from 'node:crypto';
import net from 'node:net';
import { parseOutsideJson } from './json-body.js';

const IDENTITY = 'cf-access-authenticated-user-email';
const JWT = 'cf-access-jwt-assertion';
const PROXY_HEADERS = ['cf-connecting-ip', 'cf-ray', 'cf-ipcountry', 'cf-ipcity', 'cf-visitor', 'x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host', 'x-real-ip'];

const clean = (ip) => String(ip || '').replace(/^::ffff:/i, '').replace(/%.*$/, '').trim();

// "127.0.0.1", "10.0.0.0/8", "fd00::/8" -> matcher. Unparseable entries are reported and ignored.
export function parseProxies(list) {
  const rules = [];
  const invalid = [];
  for (const raw of String(list ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const [addr, bitsText] = raw.split('/');
    const ip = clean(addr);
    const family = net.isIP(ip);
    const max = family === 4 ? 32 : 128;
    const bits = bitsText === undefined ? max : Number(bitsText);
    if (!family || !Number.isInteger(bits) || bits < 0 || bits > max) { invalid.push(raw); continue; }
    rules.push({ family, bits, bytes: toBytes(ip, family) });
  }
  return { rules, invalid };
}

function toBytes(ip, family) {
  if (family === 4) return Uint8Array.from(ip.split('.').map(Number));
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  const out = new Uint8Array(16);
  groups.forEach((g, i) => { const n = parseInt(g || '0', 16); out[i * 2] = n >> 8; out[i * 2 + 1] = n & 255; });
  return out;
}

export function matches(rules, address) {
  const ip = clean(address);
  const family = net.isIP(ip);
  if (!family) return false;
  const bytes = toBytes(ip, family);
  return rules.some((r) => {
    if (r.family !== family) return false;
    for (let bit = 0; bit < r.bits; bit++) {
      const mask = 0x80 >> (bit % 8);
      if ((bytes[bit >> 3] & mask) !== (r.bytes[bit >> 3] & mask)) return false;
    }
    return true;
  });
}

// ---------- Cloudflare Access JWT ----------
const b64url = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

// anyAudience: accept any of the team's applications (the team is known, this application's tag isn't).
export function createAccessVerifier({ teamDomain, audience, anyAudience = false, fetchImpl = fetch, now = () => Date.now() }) {
  const team = String(teamDomain || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const aud = String(audience || '').trim();
  if (!team || (!aud && !anyAudience)) return null;
  const issuer = `https://${team}`;
  let keys = new Map();
  let fetchedAt = 0;
  let pending = null;

  async function loadKeys(force = false) {
    // Access rotates its signing keys every few weeks; refresh hourly, or at once for an unknown key
    // (at most once a minute, so forged tokens can't make Lilin hammer the certs endpoint).
    if (!force && now() - fetchedAt < 3600_000 && keys.size) return keys;
    if (force && now() - fetchedAt < 60_000) return keys;
    pending ??= (async () => {
      try {
        const r = await fetchImpl(`${issuer}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(5000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const body = await r.json();
        const next = new Map();
        for (const jwk of body.keys || []) {
          try { next.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' })); } catch { /* skip odd keys */ }
        }
        if (next.size) keys = next;
      } catch (e) {
        console.warn(`Cloudflare Access: couldn't load signing keys from ${issuer} (${e.message})`);
      } finally {
        fetchedAt = now();
        pending = null;
      }
      return keys;
    })();
    return pending;
  }

  // Resolves to the verified email, or null.
  return async function verify(token) {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    let header, payload;
    try { header = parseOutsideJson(b64url(parts[0])); payload = parseOutsideJson(b64url(parts[1])); } catch { return null; }
    if (header.alg !== 'RS256' || !header.kid) return null;
    let key = (await loadKeys()).get(header.kid);
    if (!key) key = (await loadKeys(true)).get(header.kid);
    if (!key) return null;
    const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, b64url(parts[2]));
    if (!ok) return null;
    const seconds = now() / 1000;
    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if ((aud && !audiences.includes(aud)) || payload.iss !== issuer) return null;
    if (typeof payload.exp !== 'number' || payload.exp < seconds - 30) return null;
    if (typeof payload.nbf === 'number' && payload.nbf > seconds + 30) return null;
    const email = String(payload.email || '').trim().toLowerCase();
    return email || null;
  };
}

// "https://team.cloudflareaccess.com/cdn-cgi/access/callback" → "team.cloudflareaccess.com", or ''.
export function accessTeamOf(redirectUris) {
  for (const uri of String(redirectUris || '').split(',')) {
    try { const u = new URL(uri.trim()); if (u.protocol === 'https:' && u.hostname.endsWith('.cloudflareaccess.com')) return u.hostname; } catch { /* not an address */ }
  }
  return '';
}

// ---------- request sanitizing ----------
// An address with dot segments or backslashes, as it was sent: "/c/../api/me" is under /c (which the proxy lets through
// without signing anyone in, docs/remote-access.md) to a proxy that doesn't resolve it, and /api/me here. So it carries
// no identity from the proxy. Browsers and apps resolve those themselves: nobody signed in ever sends one.
export function unresolved(target) {
  const p = String(target || '').split(/[?#]/)[0];
  return p.includes('\\') || /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(p);
}

export function createTrust({
  trustedProxies = process.env.TRUSTED_PROXIES ?? '127.0.0.1,::1',
  teamDomain = process.env.CF_ACCESS_TEAM_DOMAIN,
  audience = process.env.CF_ACCESS_AUD,
  oidcRedirectUris = process.env.OIDC_REDIRECT_URIS,
  fetchImpl,
} = {}) {
  const { rules, invalid } = parseProxies(trustedProxies);
  if (invalid.length) console.warn(`TRUSTED_PROXIES: ignoring ${invalid.join(', ')} (not an IP address or CIDR range)`);
  const configured = createAccessVerifier({ teamDomain, audience, ...(fetchImpl ? { fetchImpl } : {}) });
  const verify = configured || createAccessVerifier({ teamDomain: accessTeamOf(oidcRedirectUris), anyAudience: true, ...(fetchImpl ? { fetchImpl } : {}) });

  // `open`: the request is for a path the proxy lets through without signing anyone in (the TV gateway and,
  // through Cloudflare, everything else under /c, which Access bypasses). Access adds no identity there, and Cloudflare passes a header the
  // client typed itself on to the origin, so an identity header on such a request is the visitor's own claim:
  // "I'm the owner", from anyone who knows the owner's email. Only a verified token counts there.
  async function sanitize(req, { open = false } = {}) {
    const fromProxy = matches(rules, req.socket?.remoteAddress);
    if (!fromProxy) for (const h of PROXY_HEADERS) delete req.headers[h];
    if (verify) {
      // The browser's own copy of the token (its cookie) outlives a sign-out at Cloudflare, so with only the team
      // known it isn't enough: Access puts the token on the request itself wherever it signs someone in.
      const token = req.headers[JWT] || (configured && cookie(req.headers.cookie, 'CF_Authorization'));
      const email = token ? await verify(token) : null;
      if (email) req.headers[IDENTITY] = email;
      else delete req.headers[IDENTITY];
    } else if (!fromProxy || open) {
      delete req.headers[IDENTITY];
    }
    return req;
  }
  return { sanitize, mode: verify ? 'access-jwt' : 'trusted-proxy', proxies: rules.length };
}

function cookie(header, name) {
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}
