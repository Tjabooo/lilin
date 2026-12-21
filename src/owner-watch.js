// Watch never accepts a command, unit or file name from the browser. The agent
// outside Lilin consumes exclusive, empty flags and checks its own cooldowns.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export async function ownerWatch(req, res, url, { accounts, readJson, sendJson }) {
  const deny = (status, error) => sendJson(res, status, { error });
  if (req.auth?.via !== 'session' || !req.auth.session || req.viewAs || req.tvGateway ||
      req.headers['x-lilin-as'] || /(?:^|;\s*)lilin_view_as=/.test(req.headers.cookie || '')) return deny(403, 'Use your own owner session.');
  const user = accounts.userFor(req);
  if (!user?.isOwner || user.id !== accounts.ownerUser()?.id) return deny(403, 'Primary owner only.');
  const root = process.env.LILIN_WATCH_DIR || path.join(os.homedir(), '.local/state/watch');
  if (url.pathname === '/watch') {
    const html = await fs.readFile(new URL('./owner-watch.html', import.meta.url));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' });
    return res.end(html);
  }
  let status;
  try { status = JSON.parse(await fs.readFile(path.join(root, 'status.json'), 'utf8')); }
  catch { return deny(503, 'Watch has no report. Check watch.timer on the server.'); }
  if (req.method === 'GET') return sendJson(res, 200, status);
  if (req.method !== 'POST') return deny(405, 'Method not allowed.');
  if (req.headers['x-watch-action'] !== '1' || req.headers['sec-fetch-site'] !== 'same-origin' ||
      !/^application\/json\b/i.test(req.headers['content-type'] || '')) return deny(403, 'Use Watch to request an action.');
  const { action } = await readJson(req, 256) || {};
  if (!['copy', 'drill', 'recheck'].includes(action)) return deny(400, 'Unknown action.');
  if (!status.actions?.includes(action) || !Number.isFinite(status.at) || Math.abs(Date.now()/1000-status.at)>900)
    return deny(409, 'Wait for a fresh report or for the cooldown to end.');
  try { await fs.writeFile(path.join(root, 'request-'+action), '', { flag: 'wx', mode: 0o600 }); }
  catch (e) { return e.code === 'EEXIST' ? deny(409, 'Already queued.') : deny(503, 'Could not queue the request.'); }
  return sendJson(res, 202, { queued: true });
}
