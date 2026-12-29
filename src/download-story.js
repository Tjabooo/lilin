// What became of each Download, for Activity: who asked is the log's own line; this remembers every release that was
// tried for it, why one was given up on, and when it was all here. One story per press of Download, so a slow release
// that was swapped twice is still one line in the feed.
// Kept as small appended steps in .lilin-download-stories.jsonl (nothing is rewritten while the server runs).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const KEEP_MS = 365 * 24 * 3600 * 1000;   // as long as the activity log
const LOOKING_MS = 3600 * 1000;           // a search that hasn't added anything or ended by now was cut off by a restart
const short = (s, n = 200) => String(s || '').slice(0, n);
const lower = (h) => String(h || '').toLowerCase();

export function createDownloadStories({ dataDir = null, now = () => Date.now() } = {}) {
  const stories = new Map();              // id -> { id, at, files: Map(hash -> { name, at, here, size, gone }), end }
  const byHash = new Map();               // hash -> Set(story id)
  const file = dataDir ? path.join(dataDir, '.lilin-download-stories.jsonl') : null;

  function apply(e) {
    if (e.t === 'ask') { if (!stories.has(e.s)) stories.set(e.s, { id: e.s, at: e.at, files: new Map(), end: null }); return; }
    const s = stories.get(e.s);
    if (!s) return;
    if (e.t === 'end') { s.end = { outcome: e.outcome, message: e.message || null, at: e.at }; return; }
    if (e.t === 'add') {
      s.end = null;                       // a second try after a dead release: the search goes on
      s.files.set(e.h, { name: e.name, at: e.at, here: e.had ? e.at : null, had: Boolean(e.had), size: null, gone: null }); // had: it was here before anyone asked
      if (!byHash.has(e.h)) byHash.set(e.h, new Set());
      byHash.get(e.h).add(e.s);
      return;
    }
    const f = s.files.get(e.h);
    if (!f) return;
    if (e.t === 'here' && !f.here) { f.here = e.at; f.size = e.size || null; f.gone = null; if (e.name) f.name = e.name; }
    if (e.t === 'gone' && !f.here) f.gone = { why: e.why, at: e.at, speed: e.speed ?? null, need: e.need ?? null };
  }
  function write(e) {
    apply(e);
    if (!file) return;
    try { fs.appendFileSync(file, `${JSON.stringify(e)}\n`, { mode: 0o600 }); } catch { /* best effort */ }
  }
  if (file) {
    let lines = [];
    try { lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch { /* the first run */ }
    const steps = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e?.s && Number.isFinite(e.at));
    const fresh = steps.filter((e) => e.at > now() - KEEP_MS);
    for (const e of fresh) apply(e);
    if (fresh.length < steps.length) try { fs.writeFileSync(file, fresh.map((e) => `${JSON.stringify(e)}\n`).join(''), { mode: 0o600 }); } catch { /* best effort */ }
  }
  const each = (hash, fn) => { for (const id of byHash.get(lower(hash)) || []) { const s = stories.get(id), f = s?.files.get(lower(hash)); if (f) fn(s, f); } };

  return {
    begin() { const s = crypto.randomBytes(6).toString('hex'); write({ t: 'ask', s, at: now() }); return s; },
    has: (id) => stories.has(id),
    // The story a download belongs to (the newest one, when two people asked for the same release).
    of: (hash) => [...(byHash.get(lower(hash)) || [])].at(-1) || null,
    added(id, hash, name, { had = false } = {}) {
      const f = stories.get(id)?.files.get(lower(hash));
      if (!stories.has(id) || !hash || (f && !f.gone)) return;
      write({ t: 'add', s: id, h: lower(hash), name: short(name), at: now(), ...(had ? { had: true } : {}) });
    },
    // why: slow | dead | fake | film | blocked | cancelled. speed / need in MB/s.
    gone(hash, why, { speed = null, need = null } = {}) {
      each(hash, (s, f) => { if (!f.here && !f.gone) write({ t: 'gone', s: s.id, h: lower(hash), why, at: now(), ...(speed != null ? { speed, need } : {}) }); });
    },
    // Another release takes over (cold-start.js). keep: the first one goes on in the background.
    swapped(from, to, name, { why = 'slow', keep = false, speed = null, need = null } = {}) {
      each(from, (s) => { this.added(s.id, to, name); });
      if (!keep) this.gone(from, why, { speed, need });
    },
    // A finished download, as qBittorrent tells it (asked every round; only the first time counts).
    here(hash, { at = null, size = null, name = null } = {}) {
      each(hash, (s, f) => { if (!f.here) write({ t: 'here', s: s.id, h: lower(hash), at: at >= f.at - 1000 && at <= now() ? at : now(), size, ...(name ? { name: short(name) } : {}) }); });
    },
    ended(id, { outcome = null, state = null, message = null } = {}) {
      if (stories.has(id)) write({ t: 'end', s: id, outcome: state === 'failed' ? 'failed' : outcome || 'done', message: short(message) || undefined, at: now() });
    },
    // What the page shows. state: here | part | coming | failed | cancelled | had (nothing to do: it was here already).
    view(id) {
      const s = stories.get(id);
      if (!s) return null;
      const all = [...s.files.values()];
      const live = all.filter((f) => !f.gone), here = live.filter((f) => f.here);
      const tries = all.filter((f) => f.gone && f.gone.why !== 'cancelled').map((f) => ({ name: f.name, ...f.gone }));
      const out = { asked: s.at, files: live.length, done: here.length, tries, names: live.map((f) => f.name).slice(0, 12), size: here.reduce((n, f) => n + (f.size || 0), 0) || null };
      if (live.length) {
        out.state = live.every((f) => f.had) ? 'had' : here.length === live.length ? 'here' : here.length ? 'part' : 'coming';
        if (here.some((f) => !f.had)) out.at = Math.max(...here.filter((f) => !f.had).map((f) => f.here));
      } else if (all.some((f) => f.gone?.why === 'cancelled')) out.state = 'cancelled';
      else if (s.end?.outcome === 'have') out.state = 'had';
      else if (s.end && ['none', 'failed'].includes(s.end.outcome)) { out.state = 'failed'; out.message = s.end.message; }
      else if (!s.end && now() - Math.max(s.at, ...all.map((f) => f.gone.at)) < LOOKING_MS) out.state = 'coming';
      else if (tries.length) out.state = 'failed';
      else return null;                   // it came another way (SVT Play), or the search was cut off: nothing to say
      return out;
    },
  };
}
