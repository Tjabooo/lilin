// Keep in Lilin (keep.js): writes a video to this browser's own storage (OPFS), a piece at a time, so watching it
// needs no server at all (kept.html). A worker because that's where every browser, Safari included, can write there.
// A dropped connection, a locked phone or a restarted Lilin only pauses it: the next try goes on from the last byte.
//   { cmd: 'save', key, url, size }   -> { type: 'progress', key, have, size } …, { type: 'waiting' } while it can't
//                                        reach Lilin, then { type: 'done' } or { type: 'error', code }
//   { cmd: 'text', name, text }       a small file beside it (subtitles) -> { type: 'text', name, ok }
//   { cmd: 'stop', key }              keeps what's saved so far -> { type: 'stopped' }
const DIR = 'kept-videos';
const PIECE = 16 << 20; // per request: what a phone has to hold at worst, and what a restart can cost
const running = new Map(); // key -> AbortController

const folder = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true });
const coded = (code, message = code) => Object.assign(new Error(message), { code });

function pause(ms, signal) {
  return new Promise((resolve) => {
    const end = () => { clearTimeout(timer); self.removeEventListener('online', end); signal.removeEventListener('abort', end); resolve(); };
    const timer = setTimeout(end, ms);
    self.addEventListener('online', end);
    signal.addEventListener('abort', end);
  });
}

// One request's worth onto the end of the file. Returns the new length and the size Lilin says the video has.
async function piece(handle, url, have, size, signal, onBytes) {
  const res = await fetch(url, { headers: { Range: `bytes=${have}-${have + PIECE - 1}`, 'X-Lilin-Keep': '1' }, credentials: 'same-origin', cache: 'no-store', signal });
  if (res.status === 404 || res.status === 416) throw coded('gone');
  if (res.redirected || res.status === 401 || res.status === 403) throw coded('signin');
  const total = Number(/\/(\d+)$/.exec(res.headers.get('Content-Range') || '')?.[1]);
  if (res.status !== 206 || !total) throw coded('network', `status ${res.status}`);
  // Made again since the first half was saved: the halves wouldn't fit together.
  if (have > 0 && total !== size) { await res.body?.cancel().catch(() => {}); throw coded('changed'); }
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (signal.aborted) throw coded('stopped');
    let wrote;
    try { wrote = await handle.write(value, { at: have }); } catch (e) { throw coded(e?.name === 'QuotaExceededError' ? 'full' : 'write', e?.message); }
    if (wrote < value.byteLength) throw coded('full');
    have += wrote;
    onBytes(have, total);
  }
  return { have, size: total };
}

async function save({ key, url, size }) {
  if (running.has(key)) return;
  const ctrl = new AbortController();
  running.set(key, ctrl);
  let handle = null, have = 0, told = 0;
  const tell = (now, total) => { if (Date.now() - told > 250) { told = Date.now(); self.postMessage({ type: 'progress', key, have: now, size: total }); } };
  try {
    try { handle = await (await (await folder()).getFileHandle(`${key}.mp4`, { create: true })).createSyncAccessHandle(); }
    catch (e) { throw coded(e?.name === 'NoModificationAllowedError' ? 'busy' : 'unsupported', e?.message); }
    have = await handle.getSize();
    if (have > size) { await handle.truncate(0); have = 0; }
    self.postMessage({ type: 'progress', key, have, size });
    for (let fails = 0; have < size;) {
      if (ctrl.signal.aborted) throw coded('stopped');
      try {
        ({ have, size } = await piece(handle, url, have, size, ctrl.signal, tell));
        await handle.flush();
        fails = 0;
      } catch (e) {
        if (ctrl.signal.aborted) throw coded('stopped');
        if (e.code === 'changed') { await handle.truncate(0); have = 0; continue; }
        if (e.code && e.code !== 'network') throw e;
        have = await handle.getSize(); // whatever did arrive of this piece counts
        self.postMessage({ type: 'waiting', key, have, size });
        await pause(Math.min(15000, 1000 * 2 ** fails++), ctrl.signal);
      }
    }
    await handle.flush();
    await handle.close(); handle = null;
    self.postMessage({ type: 'done', key, have, size });
  } catch (e) {
    if (handle) { try { have = await handle.getSize(); await handle.flush(); } catch { /* the disk is full */ } }
    self.postMessage(e.code === 'stopped' ? { type: 'stopped', key, have, size } : { type: 'error', key, have, size, code: e.code || 'write', message: String(e.message || '') });
  } finally {
    try { await handle?.close(); } catch { /* already closed */ }
    running.delete(key);
  }
}

async function text({ name, text: body }) {
  let ok = false, handle = null;
  try {
    handle = await (await (await folder()).getFileHandle(name, { create: true })).createSyncAccessHandle();
    await handle.truncate(0);
    await handle.write(new TextEncoder().encode(body), { at: 0 });
    await handle.flush();
    ok = true;
  } catch { /* the video plays without it */ } finally { try { await handle?.close(); } catch { /* closed */ } }
  self.postMessage({ type: 'text', name, ok });
}

self.onmessage = ({ data }) => {
  if (data.cmd === 'save') save(data);
  else if (data.cmd === 'text') text(data);
  else if (data.cmd === 'stop') running.get(data.key)?.abort();
};
