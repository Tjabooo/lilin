// Where the keyframes of an MP4's video track are, read from the file's own index (its moov box) without reading the
// video itself. The live browser stream that copies the picture (phone-stream.js, quality "copy") can only cut pieces
// at keyframes, so its playlist is laid out from this list.
//
// Why not ffprobe: listing packets reads the whole file. Measured on the server, a 23 GB 4K WEB-DL took 43 s with
// `ffprobe -show_entries packet=pts_time,flags` and 67 s with `ffmpeg -discard nokey`; the index is a few MB and
// is read in well under a second.
//
// Only plain MP4/MOV (one moov with sample tables). Fragmented MP4 (moof boxes, no sample tables) and anything
// unexpected answer null: the caller then makes the picture live too instead of copying it.
import fs from 'node:fs';

const MAX_MOOV = 256 * 1024 * 1024;
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts']);

function boxes(buf, start, end) {
  const out = [];
  let at = start;
  while (at + 8 <= end) {
    let size = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    let header = 8;
    if (size === 1) {
      if (at + 16 > end) break;
      size = Number(buf.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) size = end - at;
    if (size < header || at + size > end) break;
    out.push({ type, start: at + header, end: at + size });
    at += size;
  }
  return out;
}
const child = (buf, box, type) => boxes(buf, box.start, box.end).find((b) => b.type === type) || null;
const path_ = (buf, box, ...types) => types.reduce((b, t) => b && child(buf, b, t), box);

// The moov box of a file, as a buffer (null when there is none or it's implausibly large).
async function readMoov(file) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const head = Buffer.alloc(16);
    let at = 0;
    while (at + 8 <= size) {
      const { bytesRead } = await fh.read(head, 0, 16, at);
      if (bytesRead < 8) return null;
      let len = head.readUInt32BE(0);
      const type = head.toString('latin1', 4, 8);
      let header = 8;
      if (len === 1) { if (bytesRead < 16) return null; len = Number(head.readBigUInt64BE(8)); header = 16; } else if (len === 0) len = size - at;
      if (len < header) return null;
      if (type === 'moov') {
        if (len > MAX_MOOV) return null;
        const buf = Buffer.alloc(len);
        if ((await fh.read(buf, 0, len, at)).bytesRead !== len) return null;
        return { buf, box: { type, start: header, end: len }, offset: at };
      }
      at += len;
    }
    return null;
  } finally { await fh.close(); }
}

// Only the sample entry's four-character code may be relabelled for Tizen. Never search for
// "hev1" in the video bytes, compatible brands, captions or other tracks. Require one plain
// video description with decoder configuration, otherwise use the H.264 fallback.
async function hev1Offset(file) {
  const moov = await readMoov(file);
  if (!moov) return null;
  const { buf, box, offset } = moov;
  if (child(buf, box, 'mvex')) return null;
  const video = boxes(buf, box.start, box.end).filter(trak => {
    if (trak.type !== 'trak') return false;
    const h = path_(buf, trak, 'mdia', 'hdlr');
    return h && h.start + 12 <= h.end && buf.toString('latin1', h.start + 8, h.start + 12) === 'vide';
  });
  if (video.length !== 1) return null;
  const stsd = path_(buf, video[0], 'mdia', 'minf', 'stbl', 'stsd');
  if (!stsd || stsd.start + 8 > stsd.end || buf.readUInt32BE(stsd.start + 4) !== 1) return null;
  const [entry] = boxes(buf, stsd.start + 8, stsd.end);
  if (entry?.type !== 'hev1' || entry.end !== stsd.end) return null;
  const config = boxes(buf, entry.start + 78, entry.end).find(b => b.type === 'hvcC');
  if (!config || config.end - config.start < 23 || buf[config.start] !== 1) return null;
  return offset + stsd.start + 12;
}

// Keep only the byte position, keyed to this version of the file. Range requests share the read.
const tags = new Map();
export async function tizenHevcTag(file) {
  if (!/\.(mp4|m4v|mov)$/i.test(file)) return null;
  const stat = await fs.promises.stat(file).catch(() => null);
  if (!stat) return null;
  const key = `${file}|${stat.ino}|${stat.size}|${stat.mtimeMs}`;
  if (!tags.has(key)) {
    if (tags.size >= 128) tags.delete(tags.keys().next().value);
    tags.set(key, hev1Offset(file).catch(() => null));
  }
  return tags.get(key);
}

// The track's sample tables -> presentation times (seconds) of its keyframes, in file order.
function trackKeyframes(buf, trak, movieScale) {
  const mdhd = path_(buf, trak, 'mdia', 'mdhd');
  const stbl = path_(buf, trak, 'mdia', 'minf', 'stbl');
  if (!mdhd || !stbl) return null;
  const v = buf[mdhd.start];
  const scale = buf.readUInt32BE(mdhd.start + (v === 1 ? 20 : 12));
  if (!scale) return null;
  const stts = child(buf, stbl, 'stts');
  if (!stts) return null;
  // Decode times: runs of (count, delta).
  const runs = [];
  let samples = 0;
  for (let i = 0, n = buf.readUInt32BE(stts.start + 4); i < n; i++) {
    const at = stts.start + 8 + i * 8;
    if (at + 8 > stts.end) return null;
    const count = buf.readUInt32BE(at), delta = buf.readUInt32BE(at + 4);
    runs.push([count, delta]);
    samples += count;
  }
  if (!samples) return null;
  // Composition offsets (B-frames): runs of (count, offset). Version 1 offsets are signed.
  const ctts = child(buf, stbl, 'ctts');
  const offsets = [];
  if (ctts) {
    const signed = buf[ctts.start] === 1;
    for (let i = 0, n = buf.readUInt32BE(ctts.start + 4); i < n; i++) {
      const at = ctts.start + 8 + i * 8;
      if (at + 8 > ctts.end) return null;
      offsets.push([buf.readUInt32BE(at), signed ? buf.readInt32BE(at + 4) : buf.readUInt32BE(at + 4)]);
    }
  }
  // Keyframe sample numbers (1-based). No stss: every sample is a keyframe (intra-only video).
  const stss = child(buf, stbl, 'stss');
  let sync = null;
  if (stss) {
    const n = buf.readUInt32BE(stss.start + 4);
    if (stss.start + 8 + n * 4 > stss.end) return null;
    sync = new Set();
    for (let i = 0; i < n; i++) sync.add(buf.readUInt32BE(stss.start + 8 + i * 4));
  }
  // The edit list: an empty edit delays the track, the first real edit says where in the media it starts.
  let shift = 0, delay = 0;
  const elst = path_(buf, trak, 'edts', 'elst');
  if (elst) {
    const ev = buf[elst.start];
    const size = ev === 1 ? 20 : 12;
    for (let i = 0, n = buf.readUInt32BE(elst.start + 4); i < n; i++) {
      const at = elst.start + 8 + i * size;
      if (at + size > elst.end) break;
      const duration = ev === 1 ? Number(buf.readBigUInt64BE(at)) : buf.readUInt32BE(at);
      const mediaTime = ev === 1 ? Number(buf.readBigInt64BE(at + 8)) : buf.readInt32BE(at + 4);
      if (mediaTime === -1) { delay += movieScale ? duration / movieScale : 0; continue; }
      shift = mediaTime;
      break;
    }
  }
  const times = [];
  let dts = 0, sample = 1, oi = 0, oLeft = offsets[0]?.[0] ?? 0;
  for (const [count, delta] of runs) {
    for (let k = 0; k < count; k++, sample++) {
      let off = 0;
      if (offsets.length) {
        while (oLeft === 0 && oi < offsets.length - 1) oLeft = offsets[++oi][0];
        off = offsets[oi]?.[1] ?? 0;
        oLeft--;
      }
      if (!sync || sync.has(sample)) times.push((dts + off - shift) / scale + delay);
      dts += delta;
    }
  }
  return { times, samples, duration: dts / scale };
}

// { times, samples } for the track that ffmpeg calls stream `index` (tracks are numbered in file order), or null.
export async function mp4Keyframes(file, index) {
  let moov;
  try { moov = await readMoov(file); } catch { return null; }
  if (!moov) return null;
  const { buf, box } = moov;
  try {
    if (child(buf, box, 'mvex')) return null; // fragmented: the samples are in moof boxes
    const mvhd = child(buf, box, 'mvhd');
    const movieScale = mvhd ? buf.readUInt32BE(mvhd.start + (buf[mvhd.start] === 1 ? 20 : 12)) : 0;
    const traks = boxes(buf, box.start, box.end).filter((b) => b.type === 'trak');
    const trak = traks[index];
    const hdlr = trak && path_(buf, trak, 'mdia', 'hdlr');
    if (!hdlr || buf.toString('latin1', hdlr.start + 8, hdlr.start + 12) !== 'vide') return null;
    const out = trackKeyframes(buf, trak, movieScale);
    return out?.times.length ? out : null;
  } catch { return null; }
}

// Piece boundaries for a stream of `duration` seconds that copies the picture: pieces start on keyframes and run at
// least `target` seconds (a keyframe less than that after the last start joins the piece). Piece 0 starts at 0.
// -> [{ start, gop }]: the piece's start time and the index of its first keyframe (ffmpeg names its parts by it).
export function copyPieces(keyframes, duration, target = 4) {
  const pieces = [{ start: 0, gop: 0 }];
  let last = keyframes[0] ?? 0;
  for (let i = 1; i < keyframes.length; i++) {
    const t = keyframes[i];
    if (t - last < target - 0.05 || t >= duration - 0.4) continue;
    pieces.push({ start: t, gop: i });
    last = t;
  }
  return pieces;
}
