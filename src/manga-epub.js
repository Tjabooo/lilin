// Comics → EPUB for an e-reader: a run of chapters of one series as one fixed-layout EPUB, made while it downloads.
//
// Every page goes through ffmpeg: WebP/PNG become JPEG (most e-readers only show JPEG and PNG well) no bigger than
// an e-reader screen (1264 × 1680). Manhwa and manhua are one long strip cut into tall slices by the source, which
// an e-reader would shrink to a sliver, so for those the strip is cut again into screen-shaped pages, at a blank
// gap between panels where there is one. A manga page that is a strip on its own gets the same treatment.
//
// Made for a Kobo first (kobolabs/epub-spec): every page is exactly one screen, 3:4, with the picture as large as it
// fits on white or black, whichever the page itself ends in; a double page becomes two, in reading order; the styles are
// a file of their own; and the name ends in .fxl.kepub.epub, which is how Kobo picks its own full-screen engine for
// fixed pages instead of Adobe's (small, with margins). Other readers see an ordinary .epub.
//
// The zip is written straight to the response (stored, not compressed: JPEGs don't shrink), so a long run never
// sits in memory and the download starts at once.
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';

export const MAX_CHAPTERS = 30;
const W = 1264, H = 1680;       // Kobo Libra / Clara 2E, Kindle Paperwhite class screens
const TALL = 2.2;               // a page this many times taller than wide is a strip
const AHEAD = 4;                // page images fetched at the same time

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const even = (n) => Math.max(2, Math.floor(n / 2) * 2);

function run(cmd, args, input) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'ignore'] });
    const out = [];
    p.stdout.on('data', (b) => out.push(b));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`${cmd} exited ${code}`))));
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
}
const ffmpeg = (args, input) => run(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', ...args], input);
const ffprobe = (input) => run(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', '-i', 'pipe:0'], input)
  .then((b) => { const [w, h] = String(b).trim().split(',').map(Number); return w > 0 && h > 0 ? { w, h } : null; });

// White or black around a picture that doesn't fill the screen: what its own edges are.
export function edgeColour(raw, w, h) {
  let sum = 0, n = 0;
  const at = (x, y) => { const i = (y * w + x) * 3; sum += raw[i] * 0.3 + raw[i + 1] * 0.59 + raw[i + 2] * 0.11; n++; };
  for (let x = 0; x < w; x += 4) { at(x, 0); at(x, h - 1); }
  for (let y = 0; y < h; y += 4) { at(0, y); at(w - 1, y); }
  return sum / n < 64 ? 'black' : 'white';
}
// One screen: the picture as large as it fits, in the middle.
const pageJpeg = (rgb, w, h) => ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-i', 'pipe:0',
  '-vf', `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:${edgeColour(rgb, w, h)}`, '-q:v', '4', '-f', 'mjpeg', 'pipe:1'], rgb);
// A page as it is, no bigger than it's shown: { raw, w, h }. A double page comes back as its two halves.
async function plainPage(buf, size, rtl) {
  const double = size.w > size.h * 1.15;
  const k = Math.min(1, (double ? 2 * W : W) / size.w, H / size.h);
  const w = even(size.w * k), h = even(size.h * k);
  const cut = async (vf, cw) => ({ raw: await ffmpeg(['-i', 'pipe:0', '-frames:v', '1', '-vf', `scale=${w}:${h}:flags=lanczos${vf}`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], buf), w: cw, h });
  if (!double) return [await cut('', w)];
  const half = even(w / 2);
  const two = [await cut(`,crop=${half}:${h}:0:0`, half), await cut(`,crop=${half}:${h}:${w - half}:0`, half)];
  return rtl ? two.reverse() : two;
}
async function rgbAt(buf, srcW) {
  const w = even(Math.min(W, srcW));
  const raw = await ffmpeg(['-i', 'pipe:0', '-frames:v', '1', '-vf', `scale=${w}:-1:flags=lanczos`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], buf);
  return { w, h: Math.floor(raw.length / (w * 3)), raw };
}

// How busy a row of pixels is (spread of brightness): 0 on a blank gutter between panels.
function rowBusy(raw, w, y) {
  const o = y * w * 3;
  let sum = 0, sq = 0, n = 0;
  for (let x = 0; x < w; x += 4) {
    const i = o + x * 3;
    const l = raw[i] * 0.3 + raw[i + 1] * 0.59 + raw[i + 2] * 0.11;
    sum += l; sq += l * l; n++;
  }
  const mean = sum / n;
  return sq / n - mean * mean;
}
// Where to cut a strip that has `h` rows starting at `y`: at the lowest blank row on this screen; else at the first one a
// little further down (that page is shown a bit narrower, whole: better than a speech bubble cut in two); else, in a
// drawing longer than that, at the quietest row near the bottom.
const LONGER = 1.35;
export function cutAt(raw, w, h, y, slice) {
  const end = Math.min(h, y + slice);
  let best = end, bestBusy = Infinity;
  for (let r = end - 1; r > y + slice * 0.4; r--) {
    const b = rowBusy(raw, w, r);
    if (b < 4) return r + 1;
    if (r > y + slice * 0.6 && b < bestBusy) { bestBusy = b; best = r + 1; }
  }
  for (let r = end; r < Math.min(h, y + slice * LONGER); r++) if (rowBusy(raw, w, r) < 4) return r + 1;
  return best;
}

// Cuts a strip (rows of RGB at width w) into screen-shaped JPEGs. `last` = nothing follows it, so the rest is a
// page too; otherwise the leftover rows come back to be joined to the next image.
async function slices(strip, last) {
  const { raw, w, h } = strip;
  const slice = even(Math.round(w * H / W));
  const out = [];
  let y = 0;
  const skipBlank = () => { while (y < h && rowBusy(raw, w, y) < 4) y++; }; // gutters between panels: no page of white
  skipBlank();
  while (h - y > (last ? slice * 1.15 : slice * LONGER)) {
    const c = even(cutAt(raw, w, h, y, slice) - y);
    let shown = c;
    while (shown > 48 && rowBusy(raw, w, y + shown - 1) < 4) shown--; // no gutter under it: the panel sits in the middle
    shown = even(shown);
    out.push(await pageJpeg(raw.subarray(y * w * 3, (y + shown) * w * 3), w, shown));
    y += c;
    skipBlank();
  }
  const rest = { raw: raw.subarray(y * w * 3, h * w * 3), w, h: h - y };
  if (last && rest.h >= 48) { const c = even(rest.h); out.push(await pageJpeg(rest.raw.subarray(0, c * w * 3), w, c)); return { out, rest: null }; }
  return { out, rest: last ? null : rest };
}
function join(a, b) {
  if (!a || !a.h) return b;
  if (a.w !== b.w) return b; // a different width can't be joined: the leftover is dropped into its own page below
  return { raw: Buffer.concat([a.raw, b.raw]), w: a.w, h: a.h + b.h };
}

// A chapter's pages as e-reader pages: JPEGs of exactly one screen each.
async function chapterPages(images, strip, rtl) {
  const pages = [];
  let carry = null;
  for (let i = 0; i < images.length; i++) {
    const buf = images[i];
    if (!buf) continue;
    let size;
    try { size = await ffprobe(buf); } catch { size = null; }
    if (!size) continue;
    try {
      if (strip || size.h / size.w > TALL) {
        const part = await rgbAt(buf, size.w);
        if (carry && carry.w !== part.w) { pages.push(...(await slices(carry, true)).out); carry = null; }
        const r = await slices(join(carry, part), !strip || i === images.length - 1);
        pages.push(...r.out);
        carry = r.rest;
      } else {
        if (carry) { pages.push(...(await slices(carry, true)).out); carry = null; }
        for (const p of await plainPage(buf, size, rtl)) pages.push(await pageJpeg(p.raw, p.w, p.h));
      }
    } catch { /* a page ffmpeg can't read: left out */ }
  }
  if (carry) pages.push(...(await slices(carry, true)).out);
  return pages;
}

// ---------- the zip, written as it goes ----------
const DOS_TIME = 0, DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
export function zipWriter(write) {
  const entries = [];
  let offset = 0;
  return {
    async add(name, data, packed = null) { // packed: the same data deflated (else it's stored)
      const how = packed ? 8 : 0;
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
      const nameBuf = Buffer.from(name, 'utf8');
      const crc = zlib.crc32(buf) >>> 0, body = packed || buf;
      const head = Buffer.alloc(30);
      head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(how, 8);
      head.writeUInt16LE(DOS_TIME, 10); head.writeUInt16LE(DOS_DATE, 12); head.writeUInt32LE(crc, 14);
      head.writeUInt32LE(body.length, 18); head.writeUInt32LE(buf.length, 22); head.writeUInt16LE(nameBuf.length, 26); head.writeUInt16LE(0, 28);
      entries.push({ nameBuf, crc, how, comp: body.length, size: buf.length, offset });
      await write(Buffer.concat([head, nameBuf]));
      await write(body);
      offset += 30 + nameBuf.length + body.length;
    },
    async finish() {
      const parts = [];
      let size = 0;
      for (const e of entries) {
        const c = Buffer.alloc(46);
        c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(e.how, 10);
        c.writeUInt16LE(DOS_TIME, 12); c.writeUInt16LE(DOS_DATE, 14); c.writeUInt32LE(e.crc, 16); c.writeUInt32LE(e.comp, 20); c.writeUInt32LE(e.size, 24);
        c.writeUInt16LE(e.nameBuf.length, 28); c.writeUInt32LE(e.offset, 42);
        parts.push(c, e.nameBuf); size += 46 + e.nameBuf.length;
      }
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
      end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
      await write(Buffer.concat([...parts, end]));
    },
  };
}

// ---------- the EPUB ----------
export function fileName(series, chapters) {
  const short = (n) => String(n || '').replace(/^chapter\s*/i, 'Ch ').trim();
  const span = chapters.length === 1 ? short(chapters[0].name) : `${short(chapters[0].name)} – ${short(chapters.at(-1).name)}`;
  return `${series.title} - ${span}`.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) + '.fxl.kepub.epub';
}
const PAGE_CSS = `@page { margin: 0; }
html, body { margin: 0; padding: 0; width: ${W}px; height: ${H}px; }
img { display: block; margin: 0; padding: 0; border: 0; width: ${W}px; height: ${H}px; }
`;
const pageXhtml = (title, img) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><meta charset="UTF-8"/><title>${esc(title)}</title><meta name="viewport" content="width=${W}, height=${H}"/>
<link rel="stylesheet" type="text/css" href="../page.css"/></head>
<body><img src="${img}" width="${W}" height="${H}" alt=""/></body></html>`;

// Writes the EPUB through `write` (awaited, so backpressure holds). `images(chapterId)` → the chapter's page images
// in order (Buffers, null for a page that failed). `stopped()` → the person went away.
export async function writeEpub({ series, chapters, images, write, stopped = () => false, now = new Date() }) {
  const zip = zipWriter(write);
  await zip.add('mimetype', 'application/epub+zip');
  await zip.add('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  await zip.add('OEBPS/page.css', PAGE_CSS);
  const strip = series.kind === 'Manhwa' || series.kind === 'Manhua';
  const rtl = series.kind === 'Manga';
  const manifest = [], spine = [], toc = [];
  let n = 0, first = null;
  for (const c of chapters) {
    if (stopped()) return false;
    const pages = await chapterPages(await images(c.id), strip, rtl);
    for (let i = 0; i < pages.length; i++) {
      if (stopped()) return false;
      const p = pages[i];
      n++;
      const id = String(n).padStart(5, '0');
      await zip.add(`OEBPS/img/${id}.jpg`, p);
      await zip.add(`OEBPS/p/${id}.xhtml`, pageXhtml(c.name, `../img/${id}.jpg`));
      manifest.push(`<item id="i${id}" href="img/${id}.jpg" media-type="image/jpeg"${n === 1 ? ' properties="cover-image"' : ''}/>`, `<item id="p${id}" href="p/${id}.xhtml" media-type="application/xhtml+xml"/>`);
      spine.push(`<itemref idref="p${id}"/>`);
      if (i === 0) toc.push({ name: c.name, href: `p/${id}.xhtml` });
      if (!first) first = id;
    }
  }
  if (!n) return false;
  await zip.add('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><meta charset="UTF-8"/><title>${esc(series.title)}</title></head>
<body><nav epub:type="toc" id="toc"><ol>${toc.map((t) => `<li><a href="${t.href}">${esc(t.name)}</a></li>`).join('')}</ol></nav></body></html>`);
  await zip.add('OEBPS/toc.ncx', `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="lilin-manga-${series.id}-${chapters[0].id}-${chapters.at(-1).id}"/></head>
<docTitle><text>${esc(series.title)}</text></docTitle><navMap>${toc.map((t, i) => `<navPoint id="n${i + 1}" playOrder="${i + 1}"><navLabel><text>${esc(t.name)}</text></navLabel><content src="${t.href}"/></navPoint>`).join('')}</navMap></ncx>`);
  const title = chapters.length === 1 ? `${series.title}: ${chapters[0].name}` : `${series.title}: ${chapters[0].name} – ${chapters.at(-1).name}`;
  await zip.add('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" prefix="rendition: http://www.idpf.org/vocab/rendition/#">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">lilin-manga-${series.id}-${chapters[0].id}-${chapters.at(-1).id}</dc:identifier>
<dc:title>${esc(title)}</dc:title>
${series.author ? `<dc:creator>${esc(series.author)}</dc:creator>` : ''}
<dc:language>en</dc:language>
<meta property="belongs-to-collection" id="c1">${esc(series.title)}</meta>
<meta property="dcterms:modified">${now.toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
<meta property="rendition:layout">pre-paginated</meta>
<meta property="rendition:orientation">portrait</meta>
<meta property="rendition:spread">none</meta>
<meta name="original-resolution" content="${W}x${H}"/>
<meta name="cover" content="i${first}"/>
<meta name="fixed-layout" content="true"/>
<meta name="book-type" content="comic"/>
${rtl ? '<meta name="primary-writing-mode" content="horizontal-rl"/>' : ''}
</metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="css" href="page.css" media-type="text/css"/>
${manifest.join('\n')}
</manifest>
<spine toc="ncx"${rtl ? ' page-progression-direction="rtl"' : ''}>
${spine.join('\n')}
</spine></package>`);
  await zip.finish();
  return true;
}

// Page images of a chapter, a few fetched at a time, in order. A page that won't load is null.
export async function fetchAll(count, get) {
  const out = new Array(count).fill(null);
  let next = 0;
  const worker = async () => { while (next < count) { const i = next++; try { out[i] = await get(i); } catch { out[i] = null; } } };
  await Promise.all(Array.from({ length: Math.min(AHEAD, count) }, worker));
  return out;
}
