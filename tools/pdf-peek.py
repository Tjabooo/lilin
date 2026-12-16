#!/usr/bin/env python3
"""Reads a PDF's text for Lilin's book check (src/book-check.js): is this file really the book?

    pdf-peek.py BOOK.pdf

Prints one JSON object: pages, the PDF's own title/author fields, the text of the first pages (where the title page and
any "Study Guide" banner are) and the words of the whole book (up to ~400 pages), for length and language checks.
Needs PyMuPDF (the same venv as pdf2epub.py).
"""
import json
import sys

import pymupdf


def main(argv):
    if len(argv) != 2:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    try:
        doc = pymupdf.open(argv[1])
    except Exception as e:  # noqa: BLE001
        print(f'Couldn’t open the PDF: {e}', file=sys.stderr)
        return 2
    if doc.needs_pass:
        print('The PDF is password protected.', file=sys.stderr)
        return 2
    pages = doc.page_count
    head, body = [], []
    for i, page in enumerate(doc):
        if i >= 400:
            break
        text = page.get_text('text') or ''
        if i < 8:
            head.append(text)
        body.append(text)
    meta = doc.metadata or {}
    out = {
        'pages': pages,
        'title': (meta.get('title') or '').strip(),
        'author': (meta.get('author') or '').strip(),
        'head': '\n'.join(head)[:20000],
        'text': '\n'.join(body)[:3000000],
        'read': min(pages, 400),
    }
    sys.stdout.write(json.dumps(out, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
