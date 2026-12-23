// Email sign-ups on the closed page ("tell me when Lilin is back"). Kept in <DATA_DIR>/closed-notify.json, and every
// save also writes a copy to <disk>/lilin-backup/closed-notify.json on each disk in CLOSED_NOTIFY_BACKUPS (comma-separated
// mount points) that is mounted right now, so the list survives a dead disk. A disk that isn't mounted is skipped
// (nothing lands on the empty mount point), and a disk mounted later gets its copy on the next save.
// Reading falls back to the first copy that parses when the main file is gone.
import fs from 'node:fs';
import path from 'node:path';
import { parseOutsideJson } from './json-body.js';

const EMAIL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;
const MAX_EMAILS = 5000;
const PER_HOUR = 10; // sign-ups one address (IP) may send in an hour

export const validEmail = (e) => typeof e === 'string' && e.length <= 254 && EMAIL.test(e);

export function isMountPoint(dir) {
  try { return fs.statSync(dir).dev !== fs.statSync(path.dirname(path.resolve(dir))).dev; } catch { return false; }
}

export function createClosedNotify({ file, backupRoots = [], isMount = isMountPoint, now = () => Date.now() }) {
  const name = path.basename(file);
  const copyPath = (root) => path.join(root, 'lilin-backup', name);
  const hits = new Map();

  function parse(p) { try { const d = JSON.parse(fs.readFileSync(p, 'utf8')); return Array.isArray(d.emails) ? d : null; } catch { return null; } }
  function load() {
    return parse(file) || backupRoots.filter((r) => isMount(r)).map((r) => parse(copyPath(r))).find(Boolean) || { emails: [] };
  }
  function writeAtomic(target, text) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    fs.renameSync(tmp, target);
  }
  function save(data) {
    const text = JSON.stringify(data, null, 2) + '\n';
    writeAtomic(file, text);
    const copies = [];
    for (const root of backupRoots) {
      if (!isMount(root)) continue;
      try { writeAtomic(copyPath(root), text); copies.push(root); } catch (e) { console.error(`[closed-notify] copy on ${root}: ${e.message}`); }
    }
    return copies;
  }

  // 'added' | 'known' | 'invalid' | 'full'
  function add(email, lang) {
    const e = String(email || '').trim().toLowerCase();
    if (!validEmail(e)) return 'invalid';
    const data = load();
    if (data.emails.some((x) => x.email === e)) return 'known';
    if (data.emails.length >= MAX_EMAILS) return 'full';
    data.emails.push({ email: e, lang: lang === 'sv' ? 'sv' : 'en', at: new Date(now()).toISOString() });
    save(data);
    return 'added';
  }

  function limited(ip) {
    const t = now();
    const list = (hits.get(ip) || []).filter((x) => t - x < 3600e3);
    list.push(t);
    hits.set(ip, list);
    if (hits.size > 5000) hits.clear();
    return list.length > PER_HOUR;
  }

  // POST /api/closed/notify { email, lang } from the closed page.
  function handle(req, res) {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'POST') return send(405, { error: 'POST only' });
    const ip = String(req.headers['cf-connecting-ip'] || req.socket?.remoteAddress || '');
    if (limited(ip)) return send(429, { error: 'Too many tries' });
    let size = 0;
    const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 2048) { req.destroy(); return; } chunks.push(c); });
    req.on('end', () => {
      let body = {};
      try { body = parseOutsideJson(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return send(400, { error: 'Bad request' }); }
      let r;
      try { r = add(body.email, body.lang); } catch (e) { console.error(`[closed-notify] save: ${e.message}`); return send(500, { error: 'Could not save' }); }
      if (r === 'invalid') return send(400, { error: 'Not an email address' });
      if (r === 'full') return send(503, { error: 'Full' });
      return send(200, { ok: true });
    });
  }

  return { add, load, handle, save };
}
