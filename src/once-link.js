// One-time sign-in links (Oliver 2026-12-17): while Lilin is closed, signing in works from the home network only,
// so someone on the allow list who is away from home gets a link instead (`node once-link.js <user id>`).
// The link opens a small page with a Sign in button; only pressing it spends the link, so a chat app's link
// preview can't use it up. One use, 24 hours by default, only the token's hash is stored (DATA_DIR/once-links.json).
import crypto from 'node:crypto';
import fs from 'node:fs';

export const ONCE_TTL_MS = 24 * 3600_000;
export const ONCE_PATH = /^\/c\/once\/([A-Za-z0-9_-]{32,64})$/;
const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

export function createOnceLinks(file) {
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  const write = (all) => {
    const now = Date.now();
    for (const [k, v] of Object.entries(all)) if (!v || v.expires < now - ONCE_TTL_MS) delete all[k]; // spent/expired kept a day
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  };
  return {
    create(userId, ttl = ONCE_TTL_MS) {
      const token = crypto.randomBytes(32).toString('base64url');
      const all = read();
      all[hash(token)] = { userId: Number(userId), created: Date.now(), expires: Date.now() + ttl, used: null };
      write(all);
      return token;
    },
    // { ok: true, userId } or { ok: false, why: 'used' | 'expired' | 'unknown' }. spend: true marks it used.
    check(token, { spend = false } = {}) {
      const all = read();
      const entry = all[hash(token)];
      if (!entry) return { ok: false, why: 'unknown' };
      if (entry.used) return { ok: false, why: 'used' };
      if (entry.expires < Date.now()) return { ok: false, why: 'expired' };
      if (spend) { entry.used = Date.now(); write(all); }
      return { ok: true, userId: entry.userId };
    },
  };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export function oncePage({ title, body, button = null }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Lilin</title><link rel="icon" href="/favicon.svg">
<style>html{background:#0b0a10;color:#e9e6f2;font:16px/1.5 system-ui,sans-serif}body{min-height:100vh;margin:0;display:grid;place-items:center}
main{max-width:360px;padding:32px;text-align:center}h1{font-size:22px;margin:0 0 8px}p{color:#a9a3ba;margin:0 0 24px}
button{font:inherit;font-weight:600;border:0;border-radius:12px;padding:12px 28px;background:#8b6cff;color:#fff;cursor:pointer}</style></head>
<body><main><h1>${esc(title)}</h1><p>${esc(body)}</p>${button ? `<form method="post"><button type="submit">${esc(button)}</button></form>` : ''}</main></body></html>`;
}
