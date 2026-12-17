// PDF → EPUB (tools/pdf2epub.py), 2026-12-17: a book whose sections have no headings but open with an epigraph
// (Dune: a quote in italics and "-from "Manual of Muad'Dib" by the Princess Irulan") comes out as those sections,
// numbered within each Book, also when the PDF's own outline only lists the Books. Needs Python with PyMuPDF
// (BOOKS_PDF_PYTHON, or Lilin's usual venv); skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseEpub } from '../src/book-files.js';

const PY = [process.env.BOOKS_PDF_PYTHON, path.join(os.homedir(), '.local/share/lilin-pdf/venv/bin/python')].find((p) => {
  if (!p) return false;
  try { execFileSync(p, ['-I', '-c', 'import pymupdf'], { stdio: 'ignore' }); return true; } catch { return false; }
});
const TOOL = new URL('../tools/pdf2epub.py', import.meta.url).pathname;

// books: [{ title, sections }], epigraphs per section; outline: the PDF lists the Books.
const MAKE = String.raw`
import sys, json, pymupdf
spec = json.loads(sys.argv[2])
doc = pymupdf.open()
words = 'the harbour was quiet that morning and the boats lay still on the grey water while she walked along the stones'.split()
toc = []
seed = 0
def body_lines(n):
    global seed
    out = []
    for i in range(n):
        seed += 1
        out.append(' '.join(words[(seed + k) % len(words)] for k in range(14)).capitalize() + ('.' if i % 6 == 5 else ''))
    return out
for b in spec['books']:
    page = doc.new_page()
    toc.append([1, b['title'], doc.page_count])
    page.insert_text((200, 300), b['title'], fontname='tibo', fontsize=24)
    for s in range(b['sections']):
        page = doc.new_page()
        y = 100
        if spec['epigraphs']:
            for line in [f'To begin your study of harbour number {s + 1} in {b["title"]}, take care that you', f'first place it in its time and its place: {" ".join(body_lines(1)[0].split()[:6]).lower()}.']:
                page.insert_text((72, y), line, fontname='tiit', fontsize=13); y += 17
            page.insert_text((72, y), '-from "Manual of the Harbour" by the Princess Anna', fontname='tiit', fontsize=13); y += 40
        for k, line in enumerate(body_lines(130)):
            if y > 740:
                page = doc.new_page(); y = 72
            page.insert_text((92 if k % 6 == 0 else 72, y), line, fontname='tiro', fontsize=11); y += 14
if spec['outline']:
    doc.set_toc(toc)
doc.save(sys.argv[1])
`;

function convert(dir, spec) {
  const pdf = path.join(dir, 'b.pdf'), epub = path.join(dir, 'b.epub');
  execFileSync(PY, ['-I', '-c', MAKE, pdf, JSON.stringify(spec)]);
  execFileSync(PY, ['-I', TOOL, pdf, epub, '--title', 'The Harbour', '--author', 'Ann Writer'], { stdio: 'ignore' });
  return parseEpub(fs.readFileSync(epub));
}

test('epigraph-led sections without headings become numbered chapters', { skip: !PY && 'no Python with PyMuPDF' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-pdf2epub-'));
  const books = [{ title: 'Book One - Harbour', sections: 4 }, { title: 'Book Two - Water', sections: 3 }, { title: 'Book Three - Stones', sections: 3 }];
  for (const outline of [true, false]) {
    const e = convert(dir, { books, epigraphs: true, outline });
    const labels = e.contents.map((c) => c.label);
    const want = [1, 2, 3, 4].map((n) => `Book One - Harbour · ${n}`).concat([1, 2, 3].map((n) => `Book Two - Water · ${n}`), [1, 2, 3].map((n) => `Book Three - Stones · ${n}`));
    assert.deepEqual(labels.filter((l) => / · /.test(l)), want, `${outline ? 'outline' : 'no outline'}: ${labels.join(' | ')}`);
    const first = e.zip.text(e.chapters[e.contents.find((c) => c.label === 'Book One - Harbour · 1').chapter].path);
    assert.match(first, /<h2 class="section">1<\/h2>/);
    assert.match(first, /<p class="epigraph"><i>To begin your study/);
    assert.match(first, /<p class="attribution"><i>-from "Manual of the Harbour"/);
  }
  // no epigraphs: the Books stay whole
  const plain = convert(dir, { books, epigraphs: false, outline: true });
  assert.equal(plain.contents.filter((c) => /·/.test(c.label)).length, 0);
});
