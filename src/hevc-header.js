// HEVC videos whose codec header (hvcC: what a decoder reads before the first picture) is damaged. Players cope, because
// the same settings are in the picture itself, but an MP4 made from one with "-c:v copy" can't be opened at all, and the
// converter then encoded the whole video again: 15 to 20 minutes for a 4K episode, over a few hundred bytes (Horimiya
// 2026-12-16, The Queen's Gambit 12-24; recreated 12-28 with a header cut short, one without its parts and one with the
// version number old programs wrote). Here the header is built again and written into the copy.
import fs from 'node:fs';

const VPS = 32, SPS = 33, PPS = 34;
const FIRST_PICTURE_MAX = 32 * 1024 * 1024;

// The boxes in buf[from, to): [{ type, at, size, body }] (body = where its contents start). Null when they don't add up.
function boxes(buf, from, to) {
  const out = [];
  for (let at = from; at < to;) {
    if (at + 8 > to) return null;
    let size = buf.readUInt32BE(at), body = at + 8;
    if (size === 1) { if (at + 16 > to) return null; size = Number(buf.readBigUInt64BE(at + 8)); body = at + 16; }
    if (size < body - at || at + size > to) return null;
    out.push({ type: buf.toString('latin1', at + 4, at + 8), at, size, body });
    at += size;
  }
  return out;
}

// Parameter sets out of a header, as far as it can be read: [nal, ...].
export function setsInHeader(h) {
  const nals = [];
  if (!h || h.length < 23) return nals;
  let at = 23;
  for (let a = 0; a < h[22] && at + 3 <= h.length; a++) {
    const count = h.readUInt16BE(at + 1);
    at += 3;
    for (let i = 0; i < count; i++) {
      if (at + 2 > h.length) return nals;
      const size = h.readUInt16BE(at);
      if (at + 2 + size > h.length) return nals; // cut short in the middle of this one
      nals.push(h.subarray(at + 2, at + 2 + size));
      at += 2 + size;
    }
  }
  return nals;
}

// The pieces of one picture as MP4 and MKV keep them (4 bytes of length before each).
function piecesOf(sample) {
  const nals = [];
  for (let at = 0; at + 4 <= sample.length;) {
    const size = sample.readUInt32BE(at);
    if (size < 2 || at + 4 + size > sample.length) break;
    nals.push(sample.subarray(at + 4, at + 4 + size));
    at += 4 + size;
  }
  return nals;
}

const kind = (nal) => (nal[0] >> 1) & 63;

// A whole header from parameter sets, or null when one is missing. depth/chroma: the picture's (8 or 10 bits; 1 = 4:2:0).
export function buildHeader(nals, { depth = 8, chroma = 1 } = {}) {
  const sets = [VPS, SPS, PPS].map((type) => {
    const list = [];
    for (const n of nals) if (n.length > 2 && kind(n) === type && !list.some((x) => x.equals(n))) list.push(n);
    return { type, list };
  });
  if (sets.some((s) => !s.list.length)) return null;
  // The SPS starts with the profile, tier and level the header repeats (without the 03 bytes that keep start codes out).
  const sps = [];
  const raw = sets[1].list[0];
  for (let i = 2, zeros = 0; i < raw.length && sps.length < 13; i++) {
    if (zeros >= 2 && raw[i] === 3) { zeros = 0; continue; }
    zeros = raw[i] === 0 ? zeros + 1 : 0;
    sps.push(raw[i]);
  }
  if (sps.length < 13) return null;
  const layers = ((sps[0] >> 1) & 7) + 1, nested = sps[0] & 1;
  const head = Buffer.from([1, ...sps.slice(1, 13), 0xf0, 0, 0xfc, 0xfc | (chroma & 3), 0xf8 | ((depth - 8) & 7), 0xf8 | ((depth - 8) & 7), 0, 0,
    (layers << 3) | (nested << 2) | 3, sets.length]);
  const parts = [head];
  for (const { type, list } of sets) {
    parts.push(Buffer.from([0x80 | type, list.length >> 8, list.length & 255]));
    for (const n of list) parts.push(Buffer.from([n.length >> 8, n.length & 255]), n);
  }
  return Buffer.concat(parts);
}

const readAt = (fd, at, size) => {
  const buf = Buffer.alloc(size);
  if (fs.readSync(fd, buf, 0, size, at) !== size) throw new Error('short read');
  return buf;
};

// Puts a new header in an MP4 ffmpeg made with room kept for its index (-moov_size: the index, a "free" box, the
// pictures). header: the source's own (Buffer), for parts the picture doesn't repeat. True when it was written; the file
// is left as it was otherwise. Whether it plays now is for the caller to check.
export function repairHeader(file, { header = null, depth = 8, chroma = 1 } = {}) {
  const fd = fs.openSync(file, 'r+');
  try {
    const end = fs.fstatSync(fd).size;
    let moov = null, free = null;
    for (let at = 0; at + 16 <= end;) {
      const h = readAt(fd, at, 16);
      let size = h.readUInt32BE(0);
      const type = h.toString('latin1', 4, 8);
      if (size === 1) size = Number(h.readBigUInt64BE(8));
      if (size < 8) break;
      if (type === 'moov') moov = { at, size };
      else if (moov) { if (type === 'free' && at === moov.at + moov.size) free = { at, size }; break; }
      at += size;
    }
    if (!moov || !free || moov.size > 256 * 1024 * 1024) return false;
    const m = readAt(fd, moov.at, moov.size);
    const into = (parent, type) => boxes(m, parent.body, parent.at + parent.size)?.find((b) => b.type === type);
    const root = { at: 0, size: m.length, body: 8 };
    for (const trak of boxes(m, 8, m.length)?.filter((b) => b.type === 'trak') || []) {
      const mdia = into(trak, 'mdia'), minf = mdia && into(mdia, 'minf'), stbl = minf && into(minf, 'stbl'), stsd = stbl && into(stbl, 'stsd');
      if (!stsd) continue;
      const entry = { at: stsd.body + 8, size: m.readUInt32BE(stsd.body + 8) };
      if (!/^h(vc|ev)1$/.test(m.toString('latin1', entry.at + 4, entry.at + 8))) continue;
      const inEntry = boxes(m, entry.at + 86, entry.at + entry.size);
      const old = inEntry?.find((b) => b.type === 'hvcC');
      const stsz = into(stbl, 'stsz'), stco = into(stbl, 'stco'), co64 = into(stbl, 'co64');
      if (!inEntry || !stsz || !(stco || co64)) return false;
      const size = m.readUInt32BE(stsz.body + 4) || m.readUInt32BE(stsz.body + 12);
      const from = stco ? m.readUInt32BE(stco.body + 8) : Number(m.readBigUInt64BE(co64.body + 8));
      if (!(size > 0) || size > FIRST_PICTURE_MAX || from + size > end) return false;
      const fresh = buildHeader([...piecesOf(readAt(fd, from, size)), ...setsInHeader(header), ...(old ? setsInHeader(m.subarray(old.body, old.at + old.size)) : [])], { depth, chroma });
      if (!fresh) return false;
      const box = Buffer.concat([Buffer.alloc(8), fresh]);
      box.writeUInt32BE(box.length, 0);
      box.write('hvcC', 4, 'latin1');
      const cut = old ? [old.at, old.at + old.size] : [entry.at + 86, entry.at + 86];
      const more = box.length - (cut[1] - cut[0]);
      if (free.size - more < 8) return false; // (a "free" box is 8 bytes at least)
      for (const b of [root, trak, mdia, minf, stbl, stsd, entry]) {
        if (m.readUInt32BE(b.at) === 1) return false;
        m.writeUInt32BE(b.size + more, b.at);
      }
      const room = Buffer.alloc(8);
      room.writeUInt32BE(free.size - more, 0);
      room.write('free', 4, 'latin1');
      const out = Buffer.concat([m.subarray(0, cut[0]), box, m.subarray(cut[1]), room]);
      fs.writeSync(fd, out, 0, out.length, moov.at);
      return true;
    }
    return false;
  } finally { fs.closeSync(fd); }
}
