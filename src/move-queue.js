// Finished downloads waiting in qBittorrent's move queue (server.js queueJumpRound).
// qBittorrent moves finished torrents off the scratch drive one at a time, in the order they finished. A small film
// that finishes just after a huge one waits for the whole huge move: 2026-12-10 Vanilla Sky (2.5 GB) sat at "Almost
// ready" for over an hour behind a 239 GiB Blu-ray remux. Lilin copies a small one that's stuck in line itself,
// then takes it out of qBittorrent (its scratch copy goes, and qBittorrent's queued move has nothing left to move).
import path from 'node:path';

const GiB = 1024 ** 3;
export const JUMP_MAX_BYTES = 40 * GiB; // bigger ones wait their turn: a copy this size is minutes on a busy disk
export const JUMP_AFTER_MS = 60_000;    // in line this long before Lilin steps in (most moves finish well before)

const inside = (p, dir) => {
  if (!p || !dir) return false;
  const a = path.resolve(p), b = path.resolve(dir);
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
};

// A finished download qBittorrent still has to move from its download path (on the scratch drive) to its save path.
export function waitingMove(t, scratchDir) {
  return Boolean(t?.hash) && t.state === 'moving' && Number(t.progress) >= 1 && !t.auto_tmm
    && Boolean(t.download_path) && inside(t.download_path, scratchDir) && inside(t.content_path, t.download_path)
    && Boolean(t.save_path) && !inside(t.save_path, scratchDir);
}

// Remembers when each torrent was first seen moving; forgets the ones that aren't any more.
export function noteMoving(since, torrents, now = Date.now()) {
  const moving = new Set();
  for (const t of torrents) if (t?.state === 'moving') { moving.add(t.hash); if (!since.has(t.hash)) since.set(t.hash, now); }
  for (const hash of [...since.keys()]) if (!moving.has(hash)) since.delete(hash);
  return since;
}

// Which download to copy now, or null. started: hashes with files already at their save path, i.e. the move
// qBittorrent is working on (never touched; another torrent must be that one, so ours is really in line).
// skip: hashes Lilin mustn't take out of qBittorrent (an upgrade still swapping episodes, a copy that failed).
export function queueJumpCandidate({ torrents = [], scratchDir, since = new Map(), started = new Set(), skip = new Set(),
  now = Date.now(), maxBytes = JUMP_MAX_BYTES, afterMs = JUMP_AFTER_MS }) {
  if (!scratchDir) return null;
  const moving = torrents.filter((t) => t?.state === 'moving');
  if (moving.length < 2) return null; // nothing ahead of it: qBittorrent is already on it
  const picks = moving.filter((t) => waitingMove(t, scratchDir) && !started.has(t.hash) && !skip.has(t.hash)
    && (Number(t.size) || 0) > 0 && Number(t.size) <= maxBytes
    && since.has(t.hash) && now - since.get(t.hash) >= afterMs
    && moving.some((o) => o.hash !== t.hash && started.has(o.hash)));
  return picks.sort((a, b) => Number(a.size) - Number(b.size) || since.get(a.hash) - since.get(b.hash))[0] || null;
}

// What each finished download in qBittorrent's move queue is doing, for the Downloads list.
// moving: torrents in state "moving"; started: the ones with files at their save path (being copied now);
// moved: hash -> bytes already at the save path; rate: bytes/s the copy runs at (0 = unknown);
// jumping: hash -> { done, total } for copies Lilin is making ahead of the queue; title(t): a readable name.
// -> hash -> { phase: 'copying' | 'waiting' | 'jumping', progress, ahead, behind, eta (s until in the library) }
export function moveStatus({ moving = [], started = new Set(), moved = new Map(), rate = 0, jumping = new Map(), title = (t) => t.name }) {
  const out = new Map();
  for (const [hash, j] of jumping) {
    if (moving.some((t) => t.hash === hash)) out.set(hash, { phase: 'jumping', progress: j.total > 0 ? Math.min(1, j.done / j.total) : null });
  }
  const rest = moving.filter((t) => !out.has(t.hash));
  const byFinish = (a, b) => (Number(a.completion_on) || 0) - (Number(b.completion_on) || 0);
  let active = rest.filter((t) => started.has(t.hash)).sort(byFinish);
  const line = rest.filter((t) => !started.has(t.hash)).sort(byFinish);
  if (!active.length && line.length) active = [line.shift()]; // its first file isn't there yet
  const eta = (bytes) => (rate > 0 ? Math.round(bytes / rate) : null);
  let ahead = 0; // bytes qBittorrent still has to copy before the next one in line
  for (const t of active) {
    const size = Number(t.size) || 0, done = Math.min(size, moved.get(t.hash) || 0);
    ahead += size - done;
    out.set(t.hash, { phase: 'copying', progress: size > 0 ? done / size : null, eta: eta(size - done) });
  }
  const behind = active[0] ? title(active[0]) : null;
  line.forEach((t, i) => {
    ahead += Number(t.size) || 0;
    out.set(t.hash, { phase: 'waiting', ahead: active.length + i, behind, eta: eta(ahead) });
  });
  return out;
}
