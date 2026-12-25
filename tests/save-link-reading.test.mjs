// Download on the iPhone home-screen app: it can't download, so Safari (not signed in) gets a signed link. Books here;
// comics share the same link (m-<from>-<to>) and mangaEpubDownload.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';
import { makeZip } from './book-epub.mjs';
import { openZip } from '../src/book-files.js';
import { addCover, koboChapter, koboCover } from '../src/book-kobo.js';

test('a book downloads through its signed link without a sign-in, and only that book', { timeout: 60000 }, async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-save-read-'));
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  for (const dir of ['public', 'src']) await fs.cp(path.join(root, dir), path.join(app, dir), { recursive: true });
  const words = (n) => `<p>${`Chapter ${n} had a quiet harbour and boats on grey water. `.repeat(60)}</p>`;
  const epub = makeZip([['mimetype', 'application/epub+zip'],
    ['META-INF/container.xml', '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
    ['c.opf', '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="u">x</dc:identifier><dc:title>Harbour</dc:title><dc:creator>Ann Writer</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>'],
    ...['a', 'b'].map((n) => [`${n}.xhtml`, `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${n}</title></head><body><h1>${n}</h1>${words(n)}</body></html>`])]);
  await fs.mkdir(path.join(app, 'Books')); await fs.writeFile(path.join(app, 'Books', 'Harbour.epub'), epub);
  const env = { PATH: process.env.PATH, PORT: '0', ADMIN_EMAILS: 'owner@books.test', CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', BOOKS_WARM: 'off',
    FFPROBE: path.join(app, 'no-probe'), SERVER_IP: '127.0.0.1' };
  const child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise((r) => child.once('exit', r));
  try {
    const base = await new Promise((resolve, reject) => {
      let logs = '';
      child.stdout.on('data', (c) => { logs += c; const m = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (m) resolve(`http://127.0.0.1:${m[1]}`); });
      child.stderr.on('data', (c) => { logs += c; });
      child.once('exit', () => reject(Error(logs)));
    });
    const library = async () => (await fetch(`${base}/api/books/library`, { headers: { 'cf-access-authenticated-user-email': 'owner@books.test' } })).json();
    let book = null;
    for (let i = 0; i < 60 && !book; i++) { book = (await library()).books?.[0]; if (!book) await new Promise((r) => setTimeout(r, 250)); }
    assert.ok(book, 'the book is in the library');
    assert.match(book.saveUrl, new RegExp(`^/play/save/\\d+/b-${book.id}/`));
    const got = await fetch(base + book.saveUrl); // no sign-in, as in Safari
    assert.equal(got.status, 200);
    assert.equal(got.headers.get('content-type'), 'application/epub+zip');
    assert.match(got.headers.get('content-disposition'), /^attachment; filename="Harbour\.kepub\.epub"/);
    const kobo = openZip(Buffer.from(await got.arrayBuffer()));
    assert.match(kobo.text('a.xhtml'), /id="kobo\.2\.1">Chapter a had a quiet harbour/);
    const plain = await fetch(`${base}/api/books/${book.id}/file`, { headers: { 'cf-access-authenticated-user-email': 'owner@books.test' } });
    assert.deepEqual(Buffer.from(await plain.arrayBuffer()), epub, 'the reader still gets the file itself');
    const other = await fetch(base + book.saveUrl.replace(`/b-${book.id}/`, `/b-${book.id + 1}/`));
    assert.equal(other.status, 403, 'the signature is for one book');
    assert.equal((await fetch(base + book.saveUrl.replace(/\/save\/\d+\//, '/save/999/'))).status, 403, 'and for one person');
  } finally { killTree(child); await exited; await fs.rm(app, { recursive: true, force: true }); }
});

test('Kobo spans: every sentence numbered once, the words and pictures untouched', () => {
  const html = '<html><head><title>One. Two.</title></head><body class="x"><h1>Dr. No &amp; Co</h1>\n<p>He said “Go.” Then <i>ran</i>. <img src="a.jpg" alt="x > y"/></p><svg><text>Leave. Me.</text></svg><p>1 < 2</p></body></html>';
  assert.equal(koboChapter(html), html, 'a chapter that isn’t well formed is left alone');
  const good = html.replace('1 < 2', '1 &lt; 2'), out = koboChapter(good);
  const text = (x) => x.replace(/<head>[\s\S]*<\/head>/, '').replace(/<(?:"[^"]*"|[^">])*>/g, '');
  assert.equal(text(out), text(good));
  const ids = [...out.matchAll(/id="(kobo\.[\d.]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  assert.match(out, /<body class="x"><div id="book-columns"><div id="book-inner"><h1><span class="koboSpan" id="kobo\.1\.1">Dr\. <\/span>/);
  assert.match(out, /<span class="koboSpan" id="kobo\.\d+\.1"><img src="a.jpg" alt="x > y"\/><\/span>/);
  assert.ok(out.includes('<svg><text>Leave. Me.</text></svg>'));
  assert.equal(koboChapter(out), out, 'never twice');
});

test('Kobo cover: named both ways, and Lilin’s own when the book has none', () => {
  const opf = (meta, props) => `<package><metadata>${meta}</metadata><manifest><item id="c" href="c.jpg" media-type="image/jpeg"${props}/></manifest><spine><itemref idref="a"/></spine></package>`;
  assert.match(koboCover(opf('<meta name="cover" content="c"/>', '')), /media-type="image\/jpeg" properties="cover-image"\/>/);
  assert.match(koboCover(opf('', ' properties="cover-image"')), /<meta name="cover" content="c"\/><\/metadata>/);
  assert.match(addCover(opf('', '')), /<spine><itemref idref="lilin-cover-page"\/><itemref idref="a"\/>/);
  assert.equal(addCover(opf('<meta name="cover" content="c"/>', '')), null);
});
