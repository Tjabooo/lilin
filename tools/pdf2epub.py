#!/usr/bin/env python3
"""Turn a text PDF into a reflowable EPUB 3.

    python3 tools/pdf2epub.py book.pdf book.epub [--title T] [--author A]

Needs PyMuPDF (pip install pymupdf). Lilin's Books tab runs it on every PDF in the library when BOOKS_PDF_PYTHON
points at a Python that has it (see docs/books.md).

How it reads a page: lines come out of PyMuPDF with their position, size and font. Running heads and page numbers
(the same text at the top or bottom of many pages) are dropped. A new paragraph starts after a bigger gap than the
usual line spacing, at an indented first line, or after a line that stops well short of the right margin with the
sentence done; everything else is joined, with end-of-line hyphens mended. Short lines that stand alone in bigger,
bold or capital type, or that look like "Part Two - ...", "Chapter 3", "IV." are headings, and the strong ones start
a new chapter. Sections without headings that open with an epigraph and its "-from ..." source line (Dune) start
new chapters too, numbered within each part. Italic and bold spans stay italic and bold.

Exit codes: 0 done, 2 bad arguments or unreadable PDF, 3 no text layer worth converting (a scan: needs OCR).
"""
import html
import os
import re
import statistics
import sys
import uuid
import zipfile
from collections import Counter

try:
    import pymupdf
except ImportError:  # older PyMuPDF
    import fitz as pymupdf  # type: ignore

ITALIC, BOLD = 2, 16  # PyMuPDF span flags
END = ('.', '!', '?', '"', '”', "'", '’', ':', ')', '…', ';')
CHAPTER_RE = re.compile(
    r'^(part|chapter|book|section|prologue|epilogue|preface|foreword|introduction|afterword|appendix|contents)\b'
    r'|^\d{1,3}\s*[-–—.:]\s+\S'
    r'|^[IVXLC]{1,7}([.:](\s|$)|$)|^[IVXLC]{2,7}\s', re.I)
NUM_TITLE = re.compile(r'^\d{1,3}\s+["\u201c]?[A-Z]')  # "1 Do This And You'll Be Welcome": a number without the dash


def chapterish(text):
    return bool(CHAPTER_RE.search(text) or (NUM_TITLE.match(text) and title_case(text) and len(text) < 120))


BULLETS = ('\u2022', '\u25cf', '\u25aa', '\u2013 ', '- ')
SEPARATOR = re.compile(r'[\s*~#\-_=\u2013\u2014\u2022\u00b7.\u2042\u2234]{3,}')


def esc(s):
    return html.escape(s, quote=False)


def norm_key(t):
    return re.sub(r'\d+', '#', re.sub(r'\s+', ' ', t.strip().lower()))


def read_lines(doc):
    """Every page's text lines as dicts: text, html (with <i>/<b>), x0, x1, y0, y1, size, bold, page."""
    pages = []
    for pno, page in enumerate(doc):
        out = []
        d = page.get_text('dict')
        for b in d.get('blocks', []):
            for ln in b.get('lines', []):
                spans = [s for s in ln.get('spans', []) if s.get('text')]
                text = ''.join(s['text'] for s in spans)
                if not text.strip():
                    continue
                parts = []
                for s in spans:
                    t = esc(s['text'])
                    if s['flags'] & ITALIC and s['text'].strip():
                        t = f'<i>{t}</i>'
                    if s['flags'] & BOLD and s['text'].strip():
                        t = f'<b>{t}</b>'
                    parts.append(t)
                chars = sum(len(s['text'].strip()) for s in spans) or 1
                size = sum(s['size'] * len(s['text'].strip()) for s in spans) / chars
                bold = sum(len(s['text'].strip()) for s in spans if s['flags'] & BOLD or 'bold' in s['font'].lower()) / chars > 0.6
                italic = sum(len(s['text'].strip()) for s in spans if s['flags'] & ITALIC or re.search(r'italic|oblique', s['font'], re.I)) / chars > 0.6
                x0, y0, x1, y1 = ln['bbox']
                out.append({'text': re.sub(r'\s+', ' ', text).strip(), 'html': re.sub(r'\s+', ' ', ''.join(parts)).strip(),
                            'x0': x0, 'x1': x1, 'y0': y0, 'y1': y1, 'size': size, 'bold': bold, 'italic': italic, 'page': pno,
                            'pw': page.rect.width, 'ph': page.rect.height})
        # Lines that share a baseline (a span split into two blocks) become one line, in reading order.
        out.sort(key=lambda l: (round(l['y1'] / 3), l['x0']))
        merged = []
        for l in out:
            if merged and abs(merged[-1]['y1'] - l['y1']) < 2 and l['x0'] >= merged[-1]['x1'] - 1:
                m = merged[-1]
                m['text'] += ' ' + l['text']
                m['html'] += ' ' + l['html']
                m['x1'] = l['x1']
            else:
                merged.append(l)
        pages.append(merged)
    return pages


def drop_furniture(pages):
    """Removes running heads, footers and page numbers."""
    n = len(pages)
    edge = Counter()
    for lines in pages:
        for l in lines[:2] + lines[-2:]:
            edge[norm_key(l['text'])] += 1
    common = {k for k, c in edge.items() if n >= 4 and c >= max(3, n * 0.25)}
    for i, lines in enumerate(pages):
        keep = []
        for j, l in enumerate(lines):
            at_edge = j < 2 or j >= len(lines) - 2
            t = l['text']
            # A bold numeral at the top of a page is a chapter heading ("II" in The Stranger), not a page number.
            folio = re.fullmatch(r'[-–—\s]*(page\s*)?[\divxlc]{1,6}[-–—\s]*', t, re.I) and not (l['bold'] and j < len(lines) - 2)
            if at_edge and (norm_key(t) in common or folio):
                continue
            keep.append(l)
        pages[i] = keep
    return pages


def build_blocks(pages):
    """Paragraphs and headings in order: [('h1'|'h2'|'p', html, text)], their pages (0-based), the number of lines."""
    lines = [l for p in pages for l in p]
    if not lines:
        return [], 0
    learn_words(lines)
    body = statistics.median(round(l['size'], 1) for l in lines)
    body_lines = [l for l in lines if abs(l['size'] - body) < 0.6]
    left = Counter(round(l['x0']) for l in body_lines).most_common(1)[0][0]
    xs = sorted(l['x1'] for l in body_lines)
    right = xs[int(len(xs) * 0.9)] if xs else max(l['x1'] for l in lines)
    width = max(right - left, 1)
    gaps = [b['y0'] - a['y1'] for a, b in zip(body_lines, body_lines[1:]) if a['page'] == b['page'] and 0 <= b['y0'] - a['y1'] < body * 3]
    gap = statistics.median(gaps) if gaps else body * 0.3
    leading = gap + body

    # Group lines into raw paragraphs.
    paras, cur = [], []
    prev = None
    for l in lines:
        new = prev is None
        if prev is not None:
            short = prev['x1'] < right - width * 0.22  # a short line that isn't a sentence end: a heading or a list line
            broken = SEPARATOR.fullmatch(prev['text']) or SEPARATOR.fullmatch(l['text']) or l['text'].startswith(BULLETS)
            indented = l['x0'] > left + body * 1.2
            # A paragraph's lone first line that reads like "Part Two - ..." or "3 - ..." and doesn't end a sentence.
            broken = broken or (len(cur) == 1 and chapterish(prev['text']) and not prev['text'].rstrip().endswith(END + (',',)))
            # An epigraph's source line ("-from "Manual of Muad'Dib" by …") in italics stands on its own.
            broken = broken or (l.get('italic') and ATTRIBUTION.match(l['text']) and prev.get('italic') and prev['text'].rstrip().endswith(END))
            if l['page'] != prev['page']:
                # A page break ends a paragraph when the last line stopped short, this one starts indented, or the type
                # changes (Dune's epigraphs, set larger, start at the top of a page after the last line of a section).
                new = short or broken or indented or abs(l['size'] - prev['size']) > 1
            else:
                vgap = l['y0'] - prev['y1']
                new = (vgap > gap + leading * 0.6 or short or broken
                       or (indented and abs(l['x0'] - prev['x0']) > body * 0.8)
                       # Two indented lines in a row: the first was a one-line paragraph ("We'll meet again." /
                       # "That's enough," ...); a paragraph's own second line goes back to the margin.
                       or (l['x0'] > left + body * 0.6 and abs(l['x0'] - prev['x0']) < 2 and len(cur) == 1
                           and prev['text'].rstrip().endswith(END) and prev['x1'] < right - body * 0.5)
                       or abs(l['size'] - prev['size']) > 1 or l['bold'] != prev['bold'])
        if new and cur:
            paras.append(cur)
            cur = []
        cur.append(l)
        prev = l
    if cur:
        paras.append(cur)

    epi = epigraphs(paras, body)
    blocks, bpages = [], []
    for k, p in enumerate(paras):
        if k in epi:
            # A section that opens with an epigraph and has no heading of its own (Dune): the quote, its source, and
            # a section start before them (chapters_from cuts there), unless a chapter heading just came.
            kind = epi[k]
            if kind == 'epi-start':
                if not (blocks and blocks[-1][0] == 'h2'):
                    blocks.append(('sec', '', ''))
                    bpages.append(p[0]['page'])
                kind = 'epi'
            markup = fix_ocr(unmojibake(mend_inline(join_text([l['html'] for l in p]))))
            blocks.append((kind, markup, fix_ocr(unmojibake(mend_inline(join_text([l['text'] for l in p]))))))
            bpages.append(p[0]['page'])
            continue
        text = fix_ocr(unmojibake(mend_inline(join_text([l['text'] for l in p]))))
        markup = fix_ocr(unmojibake(mend_inline(join_text([l['html'] for l in p]))))
        if not text:
            continue
        # The printed book's contents page ("Part One ........ 4"): page numbers mean nothing in a reflowed book and the
        # reader has its own contents.
        if re.search(r'(\.\s?){6,}\s*\d{1,4}\b', text) and text.count('.') > len(text) * 0.4:
            continue
        if SEPARATOR.fullmatch(text):
            blocks.append(('sep', '', text))
            bpages.append(p[0]['page'])
            continue
        size = max(l['size'] for l in p)
        short = len(p) <= 3 and len(text) <= 120
        letters = [c for c in text if c.isalpha()]
        caps = letters and sum(c.isupper() for c in letters) / len(letters) > 0.8 and len(letters) > 3
        centred = all(abs((l['x0'] + l['x1']) / 2 - l['pw'] / 2) < body * 2 and l['x0'] > left + body * 2 for l in p)
        titled = short and not text.endswith(('.', ',', ';')) and title_case(text)
        kind = 'p'
        if short and size > body * 1.35:
            kind = 'h1'
        elif short and (size > body * 1.1 or (all(l['bold'] for l in p) and not text.endswith('.'))):
            kind = 'h2'
        elif short and chapterish(text) and (titled or caps or centred or len(text) < 40) and not text.endswith(','):
            kind = 'h2'
        elif short and centred and len(text) < 80 and not text.endswith(('.', ',')):
            kind = 'h3'
        # A heading that names a chapter is a chapter start.
        if kind in ('h2', 'h3') and chapterish(text):
            kind = 'h1' if re.match(r'(?i)^(part|book)\b', text) else 'h2'
        blocks.append((kind, markup, text))
        bpages.append(p[0]['page'])
    # A "Contents" heading whose list was the dot-leader lines dropped above has nothing left under it.
    keep = [not (b[0] != 'p' and re.fullmatch(r'(?i)(table of )?contents', b[2].strip())
                 and (i + 1 == len(blocks) or blocks[i + 1][0] in ('h1', 'h2'))) for i, b in enumerate(blocks)]
    return [b for b, k in zip(blocks, keep) if k], [pg for pg, k in zip(bpages, keep) if k], len(lines)


ATTRIBUTION = re.compile(r'^[-\u2013\u2014]{1,2}\s*\S')


def epigraphs(paras, body):
    """Epigraphs: a quote in italics (or set apart in its own type size) ending in an attribution line ("-from
    "Manual of Muad'Dib" by the Princess Irulan"). {paragraph index: 'epi-start' | 'epi' | 'attr'}."""
    out = {}
    italic = lambda p: sum(1 for l in p if l.get('italic')) >= len(p) * 0.8
    apart = lambda p: italic(p) or all(abs(l['size'] - body) > 1 for l in p)
    for k, p in enumerate(paras):
        text = ' '.join(l['text'] for l in p)
        if not (len(p) <= 3 and len(text) <= 160 and ATTRIBUTION.match(text) and apart(p)):
            continue
        size = statistics.median(l['size'] for l in p)
        j, lines = k, 0
        # the quote: the paragraphs before it in the same type, up to ~40 lines
        while j > 0 and k - j < 12 and lines < 40 and (j - 1) not in out:
            q = paras[j - 1]
            if not (apart(q) and all(abs(l['size'] - size) < 0.6 for l in q)) or ATTRIBUTION.match(' '.join(l['text'] for l in q)):
                break
            if chapterish(' '.join(l['text'] for l in q)) and len(q) == 1:
                break
            j -= 1
            lines += len(q)
        if j == k:
            continue
        out[j] = 'epi-start'
        for i in range(j + 1, k):
            out[i] = 'epi'
        out[k] = 'attr'
    return out


def title_case(text):
    words = [w for w in re.findall(r"[A-Za-z][A-Za-z']*", text) if len(w) > 3]
    return bool(words) and sum(w[0].isupper() for w in words) / len(words) >= 0.7


# The book's own words, so a hyphen at a line end can be told apart: "some-|thing" is one word, "twenty-|five" keeps it.
WORDS = Counter()
HYPHENATED = set()
HYPHENATED_SEEN_TWICE = set()
KEEP_PREFIX = {'self', 'well', 'half', 'ill', 'all', 'ex', 'so', 'twenty', 'thirty', 'forty', 'fifty', 'sixty',
               'seventy', 'eighty', 'ninety'}


def learn_words(lines):
    """Counts whole words (not the halves of a word broken over two lines) and hyphenated pairs seen inside lines."""
    WORDS.clear()
    HYPHENATED.clear()
    HYPHENATED_SEEN_TWICE.clear()
    pairs = Counter()
    broke = False
    for l in lines:
        toks = l['text'].split()
        for i, tok in enumerate(toks):
            if i == len(toks) - 1 and tok.endswith('-'):
                continue
            for pair in re.findall(r'[A-Za-z]+-[A-Za-z]+', tok):
                HYPHENATED.add(pair.lower())
                pairs[pair.lower()] += 1
            if i == 0 and broke:
                continue
            for w in re.findall(r'[A-Za-z]+', tok):
                WORDS[w.lower()] += 1
        broke = bool(toks) and toks[-1].endswith('-')
    HYPHENATED_SEEN_TWICE.update(p for p, n in pairs.items() if n >= 2)


def load_dictionary():
    """An English word list, one word a line, if there is one: $PDF2EPUB_WORDS, else words.txt in the Python's prefix
    (Lilin's PDF venv). Without it the book's own words decide alone."""
    for f in (os.environ.get('PDF2EPUB_WORDS'), os.path.join(sys.prefix, 'words.txt')):
        if f and os.path.isfile(f):
            with open(f, encoding='utf-8', errors='ignore') as fh:
                return {w.strip().lower() for w in fh if w.strip()}
    return set()


DICT = set()


def in_dict(w):
    w = w.lower()
    return bool(w) and (w in DICT or re.sub(r'(?:s|es|ed|d|ing|ly)$', '', w) in DICT)


def known(w):
    return in_dict(w) or WORDS[w.lower()] > 0


def mend_hyphen(a, b):
    """True: drop the line-end hyphen between a and b (one word split); False: keep it (a compound)."""
    a, b = a.lower(), b.lower()
    if not a or not b:
        return True
    if f'{a}-{b}' in HYPHENATED:
        return False
    if WORDS[a + b] or (a + b) in DICT:
        return True
    if a in KEEP_PREFIX:
        return False
    if DICT and len(a) >= 2 and len(b) >= 2 and in_dict(a) and in_dict(b):
        return False  # "blue-" + "eyed": two words, and "blueeyed" is none
    return not (len(a) >= 3 and len(b) >= 3 and WORDS[a] and WORDS[b])


def mend_inline(text):
    """A hyphen left in the middle of a line from an earlier reflow ("inau-dibly", "Ben-nington"): joined when the
    whole is a word (in the dictionary or elsewhere in this book) and one of the halves isn't."""
    def fix(m):
        a, b = m.group(1), m.group(2)
        if f'{a}-{b}'.lower() in HYPHENATED_SEEN_TWICE:
            return m.group(0)
        whole = (a + b).lower()
        if DICT and (whole in DICT or WORDS[whole]) and not (in_dict(a) and in_dict(b)):
            return a + b
        return m.group(0)
    return re.sub(r'(?<![\w-])([A-Za-z]{2,})-([a-z]{2,})(?![\w-])', fix, text)


# Letters a scanner mixes up. A word fixes only when it's in no dictionary, turns up at most twice in the book, and
# exactly one swap of these makes a dictionary word the book itself uses at least three times: "vou" → "you".
OCR_SWAPS = (('l', 'i'), ('i', 'l'), ('v', 'y'), ('u', 'a'), ('a', 'u'), ('rn', 'm'), ('m', 'rn'), ('c', 'e'), ('e', 'c'),
             ('cl', 'd'), ('j', 'f'), ('jc', 'fic'), ('t', 'f'), ('f', 't'), ('b', 'h'), ('h', 'b'), ('ii', 'u'), ('1', 'l'),
             ('0', 'o'), ('o', 'a'), ('n', 'u'), ('u', 'n'), ('s', 'a'))
OCR_FIXED = Counter()


def ocr_fix(word):
    lower = word.lower()
    if not DICT or len(lower) < 4 or in_dict(lower) or WORDS[lower] > 2:
        return word
    found = set()
    for bad, good in OCR_SWAPS:
        at = lower.find(bad)
        while at >= 0:
            cand = lower[:at] + good + lower[at + len(bad):]
            if in_dict(cand) and WORDS[cand] >= 3:
                found.add(cand)
            at = lower.find(bad, at + 1)
    if len(found) != 1:
        return word
    cand = found.pop()
    OCR_FIXED[f'{lower}→{cand}'] += 1
    if word.isupper():
        return cand.upper()
    # A capital I read as l ("lnfluence") or a capital to begin with: the fix starts with a capital too.
    if word[:1].isupper() or (word[:1] == 'l' and cand[:1] == 'i'):
        return cand.capitalize()
    return cand


def fix_ocr(text):
    # Only text, never inside a tag: split on tags and fix the word runs between them.
    return ''.join(part if part.startswith('<') else re.sub(r"(?<![\w'’-])[A-Za-z01]{3,}(?![\w'’-])", lambda m: ocr_fix(m.group(0)), part)
                   for part in re.split(r'(<[^>]+>)', text))


# Text pasted through the wrong code page (Windows-1251 read as Latin-1 bytes): "Bьlow", "fiancйe" → "Bülow", "fiancée".
MOJIBAKE = re.compile(r'(?<=[A-Za-z])[\u0400-\u04ff]|[\u0400-\u04ff](?=[A-Za-z])')


def unmojibake(text):
    def fix(m):
        try:
            return m.group(0).encode('cp1251').decode('latin-1')
        except UnicodeError:
            return m.group(0)
    return MOJIBAKE.sub(fix, text)


def join_text(parts):
    out = ''
    for t in parts:
        t = t.strip()
        if not t:
            continue
        plain_prev = re.sub(r'<[^>]+>', '', out)
        plain_next = re.sub(r'<[^>]+>', '', t)
        if not out:
            out = t
        elif re.search(r'[a-z]-$', plain_prev) and plain_next[:1].islower():
            if mend_hyphen(re.search(r'([A-Za-z]*)-$', plain_prev).group(1), re.match(r'[A-Za-z]*', plain_next).group(0)):
                out = re.sub(r'-(</[ib]>)*$', lambda m: m.group(1) or '', out) + t  # mended hyphen
            else:
                out += t  # a real compound that broke at its hyphen: "twenty-" + "five"
        elif plain_prev.endswith(('—', '–')) or plain_next.startswith(('—',)):
            out += t
        else:
            out += ' ' + t
    out = re.sub(r'</i>(\s*)<i>', r'\1', out)
    return re.sub(r'</b>(\s*)<b>', r'\1', out)


def outline_key(t):
    return re.sub(r'[^a-z0-9]+', ' ', t.lower()).strip()


def chapters_from_outline(blocks, bpages, toc, pages_count):
    """Chapters from the PDF's own outline (bookmarks), when it has a real one: the publisher's chapter list with
    pages is surer than headings guessed from font sizes (The Stranger's "II"-"VI" sat at page tops and were missed).
    Each entry starts at its heading on its page (or that page's first block); entries that start at the same place
    share a chapter ("Part One · I"). None when the outline is missing, junk or too thin to trust."""
    entries = [(lvl, str(t).strip(), int(pg)) for lvl, t, pg, *_ in (toc or []) if str(t).strip() and 1 <= int(pg) <= pages_count]
    if not entries or not blocks:
        return None
    # The book's own contents page is dropped from the text (build_blocks): its entry too.
    entries = [e for e in entries if not re.fullmatch(r'(table of )?contents', outline_key(e[1]))]
    if not entries:
        return None
    # The outline's top levels: a deep outline (sections inside chapters) is split at its first two levels only. A
    # lone top entry wrapping everything (Lolita's "Lolita (Vladimir Nabokov)" over Part One/Two over 1, 2, 3…) doesn't
    # count as a level.
    top = min(l for l, _, _ in entries)
    while sum(1 for l, _, _ in entries if l == top) == 1 and any(l > top for l, _, _ in entries):
        top += 1
    entries = [e for e in entries if top - 1 <= e[0] <= top + 1]
    titles = [outline_key(t) for _, t, _ in entries]
    if len(entries) < 3 or len(entries) > max(8, pages_count * 0.6) or sum(1 for t in titles if re.fullmatch(r'(page )?\d+', t)) > len(entries) * 0.5 and not any(re.fullmatch(r'(part|book|chapter) .+', t) for t in titles):
        return None
    pages = [pg for _, _, pg in entries]
    if any(b < a for a, b in zip(pages, pages[1:])):
        return None  # out of order: not a reading-order outline
    # Where each entry starts: its own heading on its page, else the first block on that page.
    starts, last = [], 0
    for (_, t, pg), key in zip(entries, titles):
        on_page = [i for i in range(last, len(blocks)) if bpages[i] == pg - 1]
        if not on_page:
            later = [i for i in range(last, len(blocks)) if bpages[i] >= pg - 1]
            if not later:
                break
            on_page = later[:1]
        hit = next((i for i in on_page if blocks[i][0] != 'p' and outline_key(blocks[i][2]) == key), None)
        if hit is None:
            hit = next((i for i in on_page if outline_key(blocks[i][2]) == key or outline_key(blocks[i][2]).startswith(key + ' ')), None)
        start = hit if hit is not None else on_page[0]
        starts.append((max(start, last), t))
        last = max(start, last)
    if len(starts) < 3:
        return None
    # A numbered chapter the outline skipped (Lolita's Part Two goes 1, 2, 4): its heading line in the text between.
    def num(t):
        k = outline_key(t)
        if re.fullmatch(r'\d{1,3}', k):
            return int(k)
        if re.fullmatch(r'[ivxlc]{1,7}', k):
            v = {'i': 1, 'v': 5, 'x': 10, 'l': 50, 'c': 100}
            return sum(-v[a] if v[a] < v.get(b, 0) else v[a] for a, b in zip(k, k[1:] + ' '))
        return None
    filled = []
    for (a, t), (b, u) in zip(starts, starts[1:] + [(len(blocks), '')]):
        filled.append((a, t))
        na, nb = num(t), num(u)
        if na is None or nb is None or not (na + 1 < nb <= na + 4):
            continue
        roman = not outline_key(t).isdigit()
        for n in range(na + 1, nb):
            want = str(n) if not roman else next(r for r in ('i ii iii iv v vi vii viii ix x xi xii xiii xiv xv xvi xvii xviii xix xx').split() if num(r) == n) if n <= 20 else None
            hit = next((i for i in range(a + 1, b) if want and outline_key(blocks[i][2]) == want and len(blocks[i][2]) < 12), None)
            if hit is not None:
                filled.append((hit, want.upper() if roman else want))
                a = hit
    starts = sorted(filled, key=lambda x: x[0])
    # Entries that start at one place (a part page that is also its first chapter's): one chapter, both names.
    merged = []
    for start, t in starts:
        if merged and merged[-1][0] == start:
            merged[-1] = (start, f'{merged[-1][1]} · {t}')
        else:
            merged.append((start, t))
    chapters = []
    if merged[0][0] > 0:
        chapters.append(('Opening', blocks[:merged[0][0]]))
    for (a, t), (b, _) in zip(merged, merged[1:] + [(len(blocks), '')]):
        if b > a:
            chapters.append((t[:120], blocks[a:b]))
    # A bare part page ("Part One" alone, its first chapter on the next page) opens that chapter: "Part One · I".
    folded = []
    for name, bl in chapters:
        if folded and folded[-1][2]:
            pname, pbl, _ = folded.pop()
            name, bl = f'{pname} · {name}', pbl + bl
        bare = re.match(r'(?i)^(part|book)\b', name) and ' · ' not in name and sum(len(b[2]) for b in bl) < 200
        folded.append((name, bl, bare))
    chapters = [(n, bl) for n, bl, _ in folded]
    return chapters if len(chapters) >= 3 else None


def chapters_from(blocks, toc, pages_count, title):
    """Splits blocks into chapters at h1/h2 headings and section starts; falls back to ~25-page parts for a book with
    none. Sections that open with an epigraph and have no heading (three or more: Dune's 48) are numbered from 1 in
    each part ("Book 1 - Dune · 1"); one or two epigraphs are just epigraphs."""
    if sum(1 for b in blocks if b[0] == 'sec') < 3:
        blocks = [b for b in blocks if b[0] != 'sec']
    heads = [i for i, b in enumerate(blocks) if b[0] in ('h1', 'h2', 'sec')]
    chapters = []
    # A numbered heading far out of step with the last one ("22 EAST 40th STREET" after chapter 9) is a line in
    # the text (an address, a year), not a chapter.
    last, kept = None, []
    for i in heads:
        if blocks[i][0] == 'sec':
            kept.append(i)
            continue
        num = re.match(r'(\d{1,3})\b', blocks[i][2])
        if num and last is not None and int(num.group(1)) not in (last + 1, 1):
            continue
        if num:
            last = int(num.group(1))
        kept.append(i)
    heads = kept
    if len(heads) >= 2:
        if heads[0] > 0:
            chapters.append(('Opening', blocks[:heads[0]]))
        n, part = 0, ''
        for a, b in zip(heads, heads[1:] + [len(blocks)]):
            if blocks[a][0] == 'h1':
                n, part = 0, blocks[a][2][:120]
            if blocks[a][0] == 'sec':
                n += 1
            chapters.append((f'{part} · {n}' if part else str(n), numbered(blocks[a:b], n)) if blocks[a][0] == 'sec' else (blocks[a][2][:120], blocks[a:b]))
        # The book's own contents list and other tiny front pieces (a heading with next to no text before the first
        # tenth of the book) fold into one opening chapter instead of a dozen empty ones.
        total = sum(len(b[2]) for b in blocks) or 1
        seen, merged = 0, []
        for name, bl in chapters:
            size = sum(len(b[2]) for b in bl)
            front = seen < total * 0.06
            seen += size
            bare_part = len(bl) == 1 and bl[0][0] == 'h1' and re.match(r'(?i)^(part|book)\b', bl[0][2])
            if merged and front and size < 600 and not bare_part:
                merged[-1] = (merged[-1][0], merged[-1][1] + bl, size < 600 or merged[-1][2])
                continue
            # A front piece that's mostly a list of chapter names is the book's contents page, whatever its first line.
            listy = sum(1 for b in bl if b[2].startswith(BULLETS) or chapterish(b[2])) > len(bl) * 0.5
            merged.append(('Contents' if front and listy and not bare_part else name, bl, front and size < 600))
        chapters = [(n, bl) for n, bl, _ in merged]
        # A part page with nothing on it but "Part Two" opens the chapter after it: "Part Two · I", not an empty page.
        folded = []
        for name, bl in chapters:
            if folded and folded[-1][2] and name != 'Contents':
                pname, pbl, _ = folded.pop()
                name, bl = (name if name.startswith(f'{pname} · ') else f'{pname} · {name}'), pbl + bl
            bare = len(bl) == 1 and bl[0][0] == 'h1' and re.match(r'(?i)^(part|book)\b', bl[0][2]) and len(bl[0][2]) < 60
            folded.append((name, bl, bare))
        chapters = [(n, bl) for n, bl, _ in folded]
        # A title page split over two lines ("THE" / "Stranger") is named after the book, not its first line.
        if chapters and chapters[0][0].strip() and chapters[0][0].strip().lower() in title.lower() and chapters[0][0].strip().lower() != title.lower():
            chapters[0] = (title, chapters[0][1])
    else:
        size, chunk, n = 0, [], 1
        for b in blocks:
            chunk.append(b)
            size += len(b[2])
            if size > 60000:
                chapters.append((f'Part {n}', chunk))
                chunk, size, n = [], 0, n + 1
        if chunk:
            chapters.append((f'Part {n}' if n > 1 else title, chunk))
    return chapters


def numbered(bl, n):
    """A section's start marker carries its number: the section opens under a small "n" heading."""
    return [('sec', str(n), str(n)) if b[0] == 'sec' else b for b in bl]


BACK_MATTER = re.compile(r'(?i)^(appendix|glossary|terminology|afterword|epilogue|cartographic notes)\b')


def split_sections(chapters):
    """The PDF's outline chapters cut again where a section opens with an epigraph (Dune's outline has its three Books
    only; each holds a dozen or more sections, each led by a quote from the Princess Irulan): "Book 1 - Dune · 1".
    The appendices after the last one keep their own headings. A Book's opening with a real section in it (an
    epigraph Lilin can't tell from text: Dune's Book Two opens with one set in plain type) is its section 1."""
    if sum(1 for _, bl in chapters for b in bl if b[0] == 'sec') < 3:
        return chapters
    out = []
    for name, bl in chapters:
        cuts = [i for i, b in enumerate(bl) if b[0] == 'sec' or (b[0] in ('h1', 'h2') and i and BACK_MATTER.match(b[2]))]
        if not cuts:
            out.append((name, bl))
            continue
        head, pieces = bl[:cuts[0]], [bl[a:b] for a, b in zip(cuts, cuts[1:] + [len(bl)])]
        n = 0
        size = sum(len(b[2]) for b in head)
        if size < 600 and pieces[0][0][0] == 'sec':  # the Book's heading opens its first section
            pieces[0] = head + pieces[0]
        elif size >= 3000:
            n = 1
            at = 1 if head[0][0] == 'h1' else 0
            out.append((f'{name} · 1', head[:at] + [('sec', '1', '1')] + head[at:]))
        else:
            out.append((name, head))
        for p in pieces:
            if not (p[0][0] in ('h1', 'h2') and BACK_MATTER.match(p[0][2])) and any(b[0] == 'sec' for b in p[:3]):
                n += 1
                out.append((f'{name} · {n}', numbered(p, n)))
            else:
                out.append((p[0][2][:120], p))
    return out


XHTML = '''<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="{lang}" xml:lang="{lang}">
<head><meta charset="utf-8"/><title>{title}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
{body}
</body>
</html>
'''
CSS = '''p { margin: 0; text-indent: 1.4em; line-height: 1.5; }
h1 + p, h2 + p, h3 + p, p.sep + p { text-indent: 0; }
p.sep { text-align: center; text-indent: 0; margin: 1em 0; }
h1, h2, h3 { text-align: center; line-height: 1.3; margin: 1.6em 0 1em; }
h1 { font-size: 1.5em; } h2 { font-size: 1.25em; } h3 { font-size: 1.05em; }
p.epigraph { text-indent: 0; margin: 0 2em; }
p.attribution { text-indent: 0; margin: 0.4em 2em 1.6em; text-align: right; }
p.attribution + p { text-indent: 0; }
img.cover { display: block; max-width: 100%; height: auto; margin: 0 auto; }
'''


def write_epub(dest, title, author, lang, chapters, cover_jpg):
    book_id = f'urn:uuid:{uuid.uuid4()}'
    files, items, spine, nav = [], [], [], []
    if cover_jpg:
        files.append(('OEBPS/cover.jpg', cover_jpg))
        items.append('<item id="cover-image" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>')
        files.append(('OEBPS/cover.xhtml', XHTML.format(lang=lang, title=esc(title), body='<img class="cover" src="cover.jpg" alt="Cover"/>')))
        items.append('<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>')
        spine.append('<itemref idref="cover" linear="no"/>')
    for i, (name, bl) in enumerate(chapters, 1):
        body = []
        for kind, markup, _ in bl:
            if kind == 'sec':
                if markup:
                    body.append(f'<h2 class="section">{markup}</h2>')
                continue
            if kind in ('epi', 'attr'):
                body.append(f'<p class="{"epigraph" if kind == "epi" else "attribution"}">{markup}</p>')
                continue
            body.append('<p class="sep">* * *</p>' if kind == 'sep' else f'<{kind}>{markup}</{kind}>')
        fn = f'ch{i:03d}.xhtml'
        files.append((f'OEBPS/{fn}', XHTML.format(lang=lang, title=esc(name), body='\n'.join(body))))
        items.append(f'<item id="c{i}" href="{fn}" media-type="application/xhtml+xml"/>')
        spine.append(f'<itemref idref="c{i}"/>')
        nav.append(f'<li><a href="{fn}">{esc(name)}</a></li>')
    files.append(('OEBPS/style.css', CSS))
    items.append('<item id="css" href="style.css" media-type="text/css"/>')
    files.append(('OEBPS/nav.xhtml', XHTML.format(lang=lang, title='Contents', body='<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>\n' + '\n'.join(nav) + '\n</ol></nav>')))
    items.append('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>')
    opf = f'''<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">{book_id}</dc:identifier>
<dc:title>{esc(title)}</dc:title>
{f'<dc:creator>{esc(author)}</dc:creator>' if author else ''}
<dc:language>{lang}</dc:language>
<meta property="dcterms:modified">2000-01-01T00:00:00Z</meta>
<meta name="generator" content="Lilin pdf2epub"/>
{'<meta name="cover" content="cover-image"/>' if cover_jpg else ''}
</metadata>
<manifest>
{chr(10).join(items)}
</manifest>
<spine>
{chr(10).join(spine)}
</spine>
</package>
'''
    files.append(('OEBPS/content.opf', opf))
    with zipfile.ZipFile(dest, 'w') as z:
        z.writestr(zipfile.ZipInfo('mimetype'), 'application/epub+zip', compress_type=zipfile.ZIP_STORED)
        z.writestr('META-INF/container.xml', '<?xml version="1.0"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
                   '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
                   compress_type=zipfile.ZIP_DEFLATED)
        for name, data in files:
            z.writestr(name, data, compress_type=zipfile.ZIP_DEFLATED)


def cover_of(doc):
    """The first page as a JPEG when it's mostly a picture (a real cover), else None."""
    page = doc[0]
    area = page.rect.width * page.rect.height
    pics = 0
    for info in page.get_image_info():
        r = pymupdf.Rect(info['bbox']) & page.rect
        pics += r.width * r.height
    if pics < area * 0.5:
        return None
    pix = page.get_pixmap(dpi=150)
    return pix.tobytes('jpeg', jpg_quality=85) if hasattr(pix, 'tobytes') else None


def main(argv):
    args = argv[1:]
    opts = {}
    for key in ('--title', '--author', '--lang'):
        if key in args:
            i = args.index(key)
            opts[key] = args[i + 1] if i + 1 < len(args) else ''
            del args[i:i + 2]
    if len(args) != 2:
        print(__doc__.strip().split('\n\n')[1], file=sys.stderr)
        return 2
    src, dest = args
    try:
        doc = pymupdf.open(src)
    except Exception as e:  # noqa: BLE001
        print(f'Couldn’t open the PDF: {e}', file=sys.stderr)
        return 2
    if doc.needs_pass:
        print('The PDF is password protected.', file=sys.stderr)
        return 2
    pages = drop_furniture(read_lines(doc))
    chars = sum(len(l['text']) for p in pages for l in p)
    if doc.page_count == 0 or chars / doc.page_count < 200:
        print('No text layer to convert (a scanned book needs OCR).', file=sys.stderr)
        return 3
    DICT.update(load_dictionary())
    blocks, bpages, _ = build_blocks(pages)
    meta = doc.metadata or {}
    title = opts.get('--title') or (meta.get('title') or '').strip() or re.sub(r'\.pdf$', '', src.rsplit('/', 1)[-1], flags=re.I)
    author = opts.get('--author') or (meta.get('author') or '').strip()
    lang = opts.get('--lang') or 'en'
    chapters = chapters_from_outline(blocks, bpages, doc.get_toc(), doc.page_count)
    chapters = split_sections(chapters) if chapters else chapters_from(blocks, doc.get_toc(), doc.page_count, title)
    write_epub(dest, title, author, lang, chapters, cover_of(doc))
    # How clean the text came out: the share of lower-case words the dictionary doesn't know (typos, joined words).
    words = [w for _, t in ((k, x) for k, _, x in blocks) for w in re.findall(r"\b[a-z]{3,}\b", t)]
    odd = sum(1 for w in words if not in_dict(w)) / len(words) * 100 if DICT and words else None
    print(f'{len(chapters)} chapters, {sum(len(b) for _, b in chapters)} blocks'
          + (f', {odd:.2f}% unknown words' if odd is not None else ', no dictionary'))
    if os.environ.get('PDF2EPUB_DEBUG'):
        print('ocr fixes: ' + ', '.join(f'{k}×{n}' if n > 1 else k for k, n in OCR_FIXED.items()), file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
