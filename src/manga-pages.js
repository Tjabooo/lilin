// Page pictures for the comic reader, made lighter and got ready ahead. Sources hand out full PNGs and barely compressed
// JPEGs (1 to 5 MB a page: 10 s each on a phone's 4G), so a heavy page is stored again as WebP at the same width and
// height, a fifth of the weight, and kept in CACHE_DIR/manga-pages for two weeks. Pages that are light already, or
// WebP/AVIF from the source, go through untouched, and so does everything for a browser that can't show WebP.
// Also here: how big each page is (width and height), so the reader keeps room for pages that aren't in yet.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const HEAVY = 300 * 1024;      // lighter pages than this aren't worth it
const KEEP_MS = 14 * 86400000;
const KEEP_BYTES = 6 * 1024 ** 3; // and no more than this in all: the oldest go first
const HOLD_MS = 60000;         // a page got ready ahead waits this long in memory for its reader
const AT_ONCE = 4;
const WEBP_MAX = 16383;        // the tallest picture WebP can hold

let dir = null;
export function initPages(cacheDir) { dir = cacheDir ? path.join(cacheDir, 'manga-pages') : null; }

// Width and height from the first bytes of a PNG, JPEG or WebP; null when it's something else (or cut short).
export function imageSize(b) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.length > 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const kind = b.toString('latin1', 12, 16);
    if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (kind === 'VP8L') { const n = b.readUInt32LE(21); return [(n & 0x3fff) + 1, ((n >>> 14) & 0x3fff) + 1]; }
    if (kind === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
    return null;
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

let busy = 0; const line = [];
async function turn(work) {
  if (busy >= AT_ONCE) await new Promise((ok) => line.push(ok));
  busy++;
  try { return await work(); } finally { busy--; line.shift()?.(); }
}
const toWebp = (buf) => turn(() => new Promise((resolve) => {
  const ff = spawn(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-threads', '1', '-i', 'pipe:0', '-frames:v', '1', '-c:v', 'libwebp', '-quality', '82', '-compression_level', '2', '-f', 'webp', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const out = [];
  const timer = setTimeout(() => ff.kill('SIGKILL'), 15000);
  ff.stdout.on('data', (d) => out.push(d));
  ff.on('error', () => { clearTimeout(timer); resolve(null); });
  ff.on('close', (code) => { clearTimeout(timer); const b = Buffer.concat(out); resolve(code === 0 && b.length ? b : null); });
  ff.stdin.on('error', () => {});
  ff.stdin.end(buf);
}));

let swept = 0;
function sweep() {
  if (Date.now() - swept < 86400000) return;
  swept = Date.now();
  (async () => {
    const files = [];
    for (const n of await fs.promises.readdir(dir)) { const f = path.join(dir, n); const st = await fs.promises.stat(f).catch(() => null); if (st) files.push({ f, at: st.mtimeMs, size: st.size }); }
    let total = 0;
    for (const x of files.sort((a, b) => b.at - a.at)) { total += x.size; if (Date.now() - x.at > KEEP_MS || total > KEEP_BYTES) await fs.promises.unlink(x.f).catch(() => {}); }
  })().catch(() => {});
}

const jobs = new Map(); // "chapter-page" → the page on its way (or just in): { file } | { buf, type }
// The page as the reader gets it. load() → a fetch Response from Suwayomi; seen(size) hears its width and height.
export function lightPage(chapterId, n, load, seen = () => {}) {
  const key = `${chapterId}-${n}`;
  const file = dir && path.join(dir, `${key}.webp`);
  if (file) { try { if (Date.now() - fs.statSync(file).mtimeMs < KEEP_MS) return Promise.resolve({ file, type: 'image/webp' }); } catch { /* not yet */ } }
  let job = jobs.get(key);
  if (!job) {
    job = (async () => {
      const r = await load();
      const type = r.headers.get('content-type') || 'image/jpeg';
      const buf = Buffer.from(await r.arrayBuffer());
      const size = imageSize(buf);
      if (size) seen(size);
      if (!file || buf.length < HEAVY || !/^image\/(?:png|jpe?g)/i.test(type) || !size || Math.max(...size) > WEBP_MAX) return { buf, type };
      const small = await toWebp(buf);
      if (!small || small.length > buf.length * 0.8) return { buf, type };
      try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(`${file}.tmp`, small); fs.renameSync(`${file}.tmp`, file); sweep(); return { file, type: 'image/webp' }; }
      catch { return { buf: small, type: 'image/webp' }; }
    })();
    jobs.set(key, job);
    const drop = () => { if (jobs.get(key) === job) jobs.delete(key); };
    job.then(() => { setTimeout(drop, HOLD_MS).unref(); }, drop);
  }
  return job;
}
