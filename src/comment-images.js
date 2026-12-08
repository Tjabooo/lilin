// Pictures in profile comments (profile-comments.js): one picture per comment or reply, posted with it. Checked the
// same way as uploaded banners (profile-banner.js: JPEG, PNG or WebP by its first bytes, size read from the header
// before anything decodes it), then re-encoded by ffmpeg to one WebP that fits in BOX x BOX (JPEG if this ffmpeg has
// no WebP encoder). Re-encoding drops everything but the pixels: EXIF, GPS, colour profiles, anything hidden after
// the image data. Kept as .lilin-comment-images/<comment id>.<ext>; a picture never changes, so its URL is cached
// forever. Who may see one is the comment's business: the route in server.js checks the profile's Comments section.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { imageKind } from './accounts.js';
import { imageSize, encodeArgs, run, MAX_SIDE, MAX_PIXELS } from './profile-banner.js';

export const IMAGE_MAX = 8 * 1024 * 1024;
export const BOX = 1600;
export const IMAGES_PER_HOUR = 30;
const TYPES = { webp: 'image/webp', jpg: 'image/jpeg' };

let dir = null;
export function initCommentImages({ dataDir }) { dir = path.join(dataDir, '.lilin-comment-images'); }

const fail = (status, message) => Object.assign(new Error(message), { status });

// Throws a clear message for anything that isn't a picture we take; returns the header's facts.
export function checkPicture(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw fail(400, 'Pick a picture first.');
  if (buf.length > IMAGE_MAX) throw fail(413, 'That picture is too large. Keep it under 8 MB.');
  if (!imageKind(buf)) throw fail(415, 'Use a JPEG, PNG or WebP picture.');
  const size = imageSize(buf);
  if (!size || !size.width || !size.height) throw fail(415, 'That picture couldn’t be read. Try another one.');
  if (size.width > MAX_SIDE || size.height > MAX_SIDE || size.width * size.height > MAX_PIXELS) throw fail(413, 'That picture has too many pixels. Use a smaller one.');
  if (size.width < 8 || size.height < 8) throw fail(400, 'That picture is too small.');
  return size;
}

// Per person: when their last pictures were. allowPicture() says whether one more is fine now (and counts it).
const recent = new Map();
export function allowPicture(userId, now = Date.now()) {
  const list = (recent.get(userId) || []).filter((t) => now - t < 3600_000);
  if (list.length >= IMAGES_PER_HOUR) { recent.set(userId, list); return false; }
  list.push(now);
  recent.set(userId, list);
  return true;
}
export const resetPictureLimits = () => recent.clear(); // tests

// The size the picture comes out at (fits in BOX x BOX, never grows), for the page to keep its space while it loads.
export function fitted(width, height) {
  const f = Math.min(1, BOX / width, BOX / height);
  return { width: Math.max(2, Math.round(width * f)), height: Math.max(2, Math.round(height * f)) };
}

// Re-encodes a picture to a file waiting for its comment: { file, ext, width, height }. keepPicture() files it under
// the comment's id; dropPicture() throws it away if the comment didn't happen.
export async function preparePicture(buf) {
  if (!dir) throw fail(500, 'Comment pictures aren’t set up.');
  const size = checkPicture(buf);
  fs.mkdirSync(dir, { recursive: true });
  const tag = crypto.randomBytes(8).toString('hex');
  const input = path.join(dir, `pending-${tag}.upload.${size.kind}`);
  fs.writeFileSync(input, buf);
  try {
    for (const ext of ['webp', 'jpg']) {
      const out = path.join(dir, `pending-${tag}.${ext}`);
      try { await run(encodeArgs(input, out, ext, BOX)); } catch (e) { fs.rmSync(out, { force: true }); console.log(`[comment picture] ${ext}: ${e.message}`); continue; }
      if (fs.existsSync(out) && fs.statSync(out).size > 0) return { file: out, ext, ...fitted(size.width, size.height) };
      fs.rmSync(out, { force: true });
    }
  } finally { fs.rmSync(input, { force: true }); }
  throw fail(415, 'That picture couldn’t be read. Try another one.');
}
export function keepPicture(pic, commentId) {
  fs.renameSync(pic.file, path.join(dir, `${Number(commentId)}.${pic.ext}`));
}
export function dropPicture(pic) { if (pic?.file) fs.rmSync(pic.file, { force: true }); }

export function removePictures(commentIds) {
  if (!dir) return;
  for (const id of commentIds) for (const ext of Object.keys(TYPES)) fs.rmSync(path.join(dir, `${Number(id)}.${ext}`), { force: true });
}

export function pictureFile(commentId) {
  if (!dir || !Number.isSafeInteger(Number(commentId))) return null;
  for (const [ext, type] of Object.entries(TYPES)) {
    const file = path.join(dir, `${Number(commentId)}.${ext}`);
    if (fs.existsSync(file)) return { file, type };
  }
  return null;
}

// Files whose comment is gone (deleted with its account, a crash between encode and post): keep(id) says which stay.
export function sweepPictures(keep, now = Date.now()) {
  if (!dir || !fs.existsSync(dir)) return 0;
  let gone = 0;
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    const m = name.match(/^(\d+)\.(webp|jpg)$/);
    const stale = m ? !keep(Number(m[1])) : name.startsWith('pending-') && now - fs.statSync(file).mtimeMs > 3600_000;
    if (stale) { fs.rmSync(file, { force: true }); gone++; }
  }
  return gone;
}
