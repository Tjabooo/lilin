// Small EPUBs for the Books tests (book-quality, book-split): a stored-or-deflated zip and a book around it.
import zlib from 'node:zlib';

export function makeZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content);
    const deflate = name !== 'mimetype';
    const body = deflate ? zlib.deflateRawSync(data) : data;
    const n = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(deflate ? 8 : 0, 8);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(deflate ? 8 : 0, 10);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, body); centrals.push(ch, n);
    offset += 30 + n.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

export const SENTENCE = 'The harbour was quiet that morning and the boats lay still on the grey water while she walked along the stones. ';
// Every chapter its own words (the same text twice is another problem: repeatedShare).
const NAMES = ['anna', 'bert', 'clara', 'david', 'edith', 'frank', 'greta', 'hugo', 'ines', 'jonas', 'karin', 'lars', 'maja', 'nils', 'olga', 'per', 'rut', 'sven', 'tove', 'ulf', 'vera', 'wilma', 'yngve', 'zelda', 'axel', 'birgit', 'carl', 'dora', 'erik', 'fanny'];
let seed = 0;
export const para = (n = 3) => { seed++; return `<p>${Array.from({ length: n }, (_, i) => `${SENTENCE.trim().replace('she', NAMES[(seed + i) % 30] + ' ' + NAMES[(seed * 7 + i) % 30])} `).join('').trim()}</p>`; };
// A book: chapters = [html…], toc = [[label, href]] (an NCX), extra files = [[name, content]].
export function book({ title = 'The Quiet Harbour', chapters, toc = null, files = [] }) {
  const items = chapters.map((c, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('');
  const refs = chapters.map((c, i) => `<itemref idref="c${i}"/>`).join('');
  const nav = toc ?? chapters.map((c, i) => [`Chapter ${i + 1}`, `c${i}.xhtml`]);
  const ncx = `<ncx><navMap>${nav.map(([l, h], i) => `<navPoint id="n${i}"><navLabel><text>${l}</text></navLabel><content src="${h}"/></navPoint>`).join('')}</navMap></ncx>`;
  return makeZip([
    ['mimetype', 'application/epub+zip'],
    ['META-INF/container.xml', '<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>'],
    ['c.opf', `<package><metadata><dc:title>${title}</dc:title><dc:creator>Ann Writer</dc:creator><dc:language>en</dc:language></metadata>
      <manifest>${items}<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="ncx">${refs}</spine></package>`],
    ['toc.ncx', ncx],
    ...chapters.map((c, i) => [`c${i}.xhtml`, `<html><body>${c}</body></html>`]),
    ...files,
  ]);
}
