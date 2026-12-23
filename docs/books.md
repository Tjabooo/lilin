# Books

The **Books** tab is an ebook library and reader. It's on by default; `BOOKS=off` hides it.

- **Library**: every EPUB, PDF and TXT file in the watched Books folder, with covers, authors, blurbs and ratings.
  Books of one series (two or more) fold into one stack that opens to the series in order.
- **Drop files**: files dropped on the Books tab are added too (for whoever `BOOKS_UPLOAD` allows).
- **Discover**: browse Open Library's catalogue (trending this week, Top 10 of all time, genres sorted by most
  popular, trending or top rated, search with well-known books first), with real covers, ratings and series, in a
  reading language of your choice. Opening a book asks the book source (Project Gutenberg by default) for a copy;
  Read now or Add to library saves it.
- **Reader**: EPUB and TXT books open in Lilin's reader, one chapter at a time, with contents, font size,
  serif or sans-serif, and dark, sepia or light paper. Your place is saved on the server, so you can carry on
  from any device. PDFs open in the browser's own PDF viewer.

## The watched folder

`BOOKS_DIR` (default `./Books` next to Lilin's data) is the library. Lilin reads every `.epub`, `.pdf` and
`.txt` in it, at any depth, and keeps up with it:

- it scans when it starts, whenever something in the folder changes, and every 15 minutes;
- a file that's still being copied in waits for the next scan;
- a moved or renamed file keeps its place in the library (and everyone's reading position);
- a deleted file leaves the library.

If a scan finds no files at all while the library has books (a disk that didn't mount, a network share that
dropped), Lilin keeps the library as it is and says so, instead of forgetting every book and everyone's place in
them; it carries on when the files are back. Books found before the first owner has signed in go on the owners'
shelves at the next scan. Half-written files from a stop in the middle of an upload or conversion are cleared at start.

Hidden files and folders (starting with `.`) are skipped. Uploads land in `BOOKS_DIR/Uploads`, books added
from Discover in `BOOKS_DIR/<source name>` (e.g. `Project Gutenberg`).

Titles, authors, blurbs and covers come from the file itself (EPUB metadata, a PDF's Info dictionary, a
Gutenberg text's header, else the file name: `Author - Title.epub` works). Files without a cover or blurb get
one from [Open Library](https://openlibrary.org) once (`BOOKS_LOOKUP=off` turns that off). Covers are shrunk to
360 px JPEGs in `CACHE_DIR/book-covers`.

Covers come from the Apple Books store first (the free iTunes Search API, no key): the publisher's artwork,
matched by title and author's surname, summaries and study guides skipped, from the store for the reading
language (`sv` → Sweden). Lookups run one every 3.2 s and are remembered in the database (misses for 30 days);
Books Apple doesn't sell get the publisher's cover for their ISBN instead (the edition in the reading language,
from Open Library, then Amazon's image server, as calibre does; `BOOK_ART_ISBN=off` skips it). Discover shows Open Library's cover until a card's lookup is done. `BOOK_ART=off` (or `BOOKS_LOOKUP=off`) turns
it off; `BOOK_ART_API` points it at another iTunes-compatible address.

Stores often swap a book's cover for the film's. With Tesseract installed, Lilin reads each cover once, and when it
advertises a film or series ("Now a major motion picture", a Netflix sticker) it goes through the book's paper editions
in the reading language, oldest first, and takes the first cover without that. One that still looks like the film's
poster is only used when there is no other, and with no clean edition at all the store's cover stays. Covers found
before this are checked when they are next shown. `BOOK_ART_OCR=off` turns it off.

### PDFs become EPUBs

PDFs read badly on a phone, so with `BOOKS_PDF_PYTHON` set to a Python that has
[PyMuPDF](https://pymupdf.readthedocs.io) (`python3 -m venv v && v/bin/pip install pymupdf`), Lilin turns every text
PDF in the library into an EPUB with `tools/pdf2epub.py`, one at a time, after each scan. It drops running heads
and page numbers, rebuilds paragraphs (mending end-of-line hyphens), keeps italics and bold, and splits chapters at
headings ("Part Two - ...", "Chapter 3", bigger or bold type). The book keeps its id, so shelves, covers and Discover's
link stay; the PDF moves to `BOOKS_DIR/.pdf-originals`. Scanned PDFs (no text layer) stay PDFs. You can run the
converter by hand too: `python tools/pdf2epub.py book.pdf book.epub [--title T] [--author A]`.

Put an English word list (one word a line, e.g. [words_alpha.txt](https://github.com/dwyl/english-words)) at
`words.txt` in that Python's prefix (the venv folder) or point `PDF2EPUB_WORDS` at one, and the converter cleans up
more: a hyphen at a line end stays in real compounds ("blue-eyed", "twenty-five") and goes in split words, hyphens
left mid-line by an earlier reflow ("inau-dibly") are joined, Windows-1251 mojibake ("Bьlow") is repaired, and
common scanner misreads ("lnfluence", "greutest") are fixed when exactly one fix is a word the book itself uses.
It prints the share of words the dictionary doesn't know (`PDF2EPUB_DEBUG=1` lists the misread fixes).

A book whose sections have no headings but each open with an epigraph (a quote in italics or its own type size, then
a source line starting with a dash: Dune's "-from "Manual of Muad'Dib" by the Princess Irulan") is cut at every one of
them, three or more, also inside the chapters of the PDF's own outline: "Book 1 - Dune · 1" … "· 22", each opening
under a small number heading with the quote set apart (`p.epigraph`, `p.attribution`). Appendices after the last
section keep their own headings.

### Scanned books

Some EPUBs are paper books put through a scanner that nobody read afterwards: "coffn", "hurtyou", "the. judge", "When !
get a raise". `src/book-scan.js` puts those right when a chapter is opened; the file itself isn't changed. A word is only
corrected when it's a mistake scanners make and the result is words that stand together in normal English
(`src/english-pairs.gz`, counts from 113 public-domain books, made by `tools/english-pairs.mjs`). A book has to show a few
mistakes that can be nothing else before the less certain ones are touched, so clean books, dialect and invented words stay
as they are. English only; Standard Ebooks and Project Gutenberg texts are proofread and count as clean.

## Book sources

Discover talks to one **book source** at a time, picked with `BOOK_PROVIDER`. Every source implements the same
interface (`IBookSourceAdapter` in `src/book-sources.js`) and returns the same record, so the rest of Lilin
never knows which one it is:

```js
class IBookSourceAdapter {
  search(query, { page })        // → { results: BookRecord[], next: number | null }  (empty query: front page)
  getBookDetails(id)             // → BookRecord
  downloadBook(id, { maxBytes }) // → { book, format, filename, body }  (format checked from the bytes)
}
```

```json
{ "id": "1342", "title": "Pride and Prejudice", "authors": ["Jane Austen"], "description": "…",
  "cover_url": "https://…/cover.jpg", "download_url": "https://…/1342.epub", "format": "epub" }
```

`format` is `epub`, `pdf` or `txt`. A record without both `download_url` and a known `format` is shown as
"Details only".

| `BOOK_PROVIDER` | What it is |
| --- | --- |
| `gutendex` (default) | [Project Gutenberg](https://www.gutenberg.org) through [Gutendex](https://gutendex.com): over 70 000 public-domain books as EPUB (or plain text). Only books Gutenberg marks out of copyright are offered for download. |
| `openlibrary` | [Open Library](https://openlibrary.org): metadata and covers for millions of books. Downloads only for public-domain scans the Internet Archive gives to everyone (never lending-library copies or encrypted files). |
| `custom` | Your own catalogue, see below. |

Gutendex can be slow (up to a minute for a search). Lilin keeps results for an hour, has the front page ready
shortly after it starts, and the page says "still asking" instead of giving up.

### A custom catalogue

Point `CUSTOM_PROVIDER_BASE_URL` at any service that answers in the standard record. It's meant for catalogues
you have the rights to: your own collection, a school or library catalogue, a publisher's free titles.

| Request | Answer |
| --- | --- |
| `GET {base}/search?q=…&page=N` | `[record, …]` or `{ "results": [record, …], "next": true }` |
| `GET {base}/books/{id}` | `record` |
| `GET {record.download_url}` | the file (EPUB, PDF or TXT) |

Relative `cover_url` and `download_url` are read from `{base}/`. With `CUSTOM_PROVIDER_API_KEY` set, Lilin
sends `Authorization: Bearer <key>`, but only to `{base}`'s own origin, never to other hosts a record links to.

### Discover and the book source

Discover browses Open Library (`OPENLIBRARY_URL`), cached for hours on the server.

Open Library turns away an address that asks too much, so Lilin asks gently: at most 4 requests at a time and 80
a minute, with background work (writers' English names, ratings for the library) limited to 30 a minute and always
behind what someone is waiting for. A refused connection or a "429 Too Many Requests" makes Lilin leave it alone for
a while (2 minutes, doubling up to 30, or what its Retry-After says) instead of knocking again. Meanwhile Discover
shows what it last had: the front page, genres, searches, book pages and writers are kept in the database for three
weeks, so even a restart during an outage shows them. A search Lilin has never seen goes to Google Books instead when
`GOOGLE_BOOKS_KEY` is set (those books open and are added the same way). `BOOKS_WARM=off` stops Lilin from fetching
Discover's front page at start (useful for test servers that start often). When someone opens a book,
Lilin searches the book source for its title and author (in the reading language first, then the original title)
and picks the best match: same title (subtitles aside), an author in common, EPUB before PDF before TXT. A custom
catalogue gets the reading language as `?lang=sv` on `/search`; it may ignore it. Copies of a series and ratings
for files in the folder come from the EPUB's own series metadata (calibre or EPUB 3), a "(Series, #2)" title, or
Open Library (`BOOKS_LOOKUP`).

Every downloaded copy is read before it goes into the library (`src/book-check.js`): it has to be the book (title,
writer, ISBN, length, language), and it should be well made. A copy that is the book but carelessly converted (3 or
more of its pictures missing, a 60 000-word page in a book of three files or fewer, a contents list of two entries
or fewer in a 30 000-word book, paragraphs cut off mid-sentence at page ends, printed line-end hyphens like
"three- story", characters lost in conversion) or far shorter than a copy already seen (one volume, an excerpt) is
set aside while the next copy, and the next source, is tried. When nothing better turns up, the one with the fewest
problems is kept anyway: the log says `kept … as a last resort: …` and the library card carries `poorCopy` (the
reason). Refusals are remembered in `book_rejects` (by source id and by the file's SHA-1, for that book and reading
language), so a copy that was another book isn't fetched again and a poor one is tried last.

## Settings

| Variable | Default | What it does |
| --- | --- | --- |
| `BOOKS` | `on` | `off` hides the Books tab for everyone. |
| `BOOKS_EMAILS` | | Limits the Books tab to these people, comma-separated. Blank = everyone signed in. |
| `BOOKS_DIR` | `./Books` | The watched folder (relative paths are from `DATA_DIR`). |
| `BOOKS_UPLOAD` | `everyone` | Who may upload and add from Discover: `everyone` (not restricted people), `owners` or `off`. |
| `BOOKS_MAX_MB` | `100` | Largest upload or download, in MB. Cloudflare Tunnel allows 100 MB per request. |
| `BOOKS_LOOKUP` | `on` | Look up missing covers and blurbs on Open Library. |
| `BOOKS_WARM` | `on` | `off`: don't fetch Discover's front page from Open Library when Lilin starts (test servers). |
| `BOOKS_LANGS` | `en` | Languages Discover asks Gutendex for, comma-separated (`en,sv`). |
| `BOOK_PROVIDER` | `gutendex` | `gutendex`, `openlibrary` or `custom`. With only `CUSTOM_PROVIDER_BASE_URL` set, `custom`. |
| `GUTENDEX_URL` | `https://gutendex.com` | A Gutendex mirror or your own (it's open source). |
| `BOOKS_CLASSICS` | `on` | Discover takes books first published before 1930 from Project Gutenberg's own search first (proofread EPUBs), whatever `BOOK_PROVIDER` is. `off` skips it. |
| `GUTENBERG_URL` | `https://www.gutenberg.org` | Where that search and its EPUBs come from. |
| `OPENLIBRARY_URL` | `https://openlibrary.org` | |
| `OPENLIBRARY_COVERS_URL` | `https://covers.openlibrary.org` | |
| `ARCHIVE_URL` | `https://archive.org` | Where Open Library's public-domain scans download from. |
| `CUSTOM_PROVIDER_BASE_URL` | | Your catalogue (also read as `CUSTOM_BOOK_PROVIDER_URL`). |
| `CUSTOM_PROVIDER_API_KEY` | | Optional Bearer token for it. |

## Who can do what

Each person has their own library and their own reading places. A book is in your library when you added it
(upload or Discover); a file someone else already has is stored once and simply goes on your shelf too. Files
dropped straight into the folder go in the owners' libraries. Uploading and adding from Discover follow
`BOOKS_UPLOAD`. Remove takes a book out of your library (and drops your place in it); the file is deleted from the
server once nobody has it any more.

## Safety

Book chapters are HTML from files anyone may have made. Lilin strips scripts, styles, frames, forms and event
handlers on the server, and the page then rebuilds each chapter from an allowlist of plain book tags (no
classes, styles or inline handlers; ids are prefixed). Pictures inside an EPUB are served only as images, SVGs
with a sandboxing Content-Security-Policy. Uploads are streamed to disk, capped at `BOOKS_MAX_MB`, and checked by
their first bytes. EPUB parts unpack to at most 40 MB each.

## API

All under `/api/books/` (signed in, Books tab allowed):

| Method | Path | |
| --- | --- | --- |
| GET | `library` | every book, your Continue reading, whether you may upload, the active source |
| GET | `{id}` | details, chapters, contents, your place |
| GET | `{id}/chapter/{n}` | one chapter's HTML |
| GET | `{id}/res?p=` | a picture inside an EPUB |
| GET | `{id}/file` | the file (`?download=1` as an attachment; ranges supported) |
| GET | `cover/{id}` | the cover |
| POST | `{id}/progress` | `{ chapter, pos, percent }` |
| POST | `{id}/delete` | whoever has it in their library (the file goes when nobody does) |
| POST | `upload?name=` | the raw file as the body |
| GET | `catalogue?lang=` | Discover's front page: hero, genres, Top 10, trending, genre rows |
| GET | `catalogue/genre?id=&sort=&page=&lang=` | a genre (`sort`: `popular`, `trending`, `rated`) |
| GET | `catalogue/search?q=&page=&lang=` | search |
| GET | `catalogue/book?id=&lang=` | one book: blurb, genres, its series |
| GET | `catalogue/copy?id=&lang=&wait=` | the book source's copy of it, or `copy: null` |
| POST | `catalogue/add` | `{ id, lang, wait }`: download that copy into the library |
| GET | `discover?q=&page=` | the source's own results (`pending: true` while a slow source is still answering) |
| GET | `discover/book?id=` | one result in full |
| POST | `discover/add` | `{ id }`: download it into the library |
| POST | `scan` | owners: scan the folder now |

Finding a copy and downloading it can take minutes (a slow mirror), longer than a proxy waits for an answer
(Cloudflare gives up after 100 seconds). With `wait` (seconds, up to 90) `catalogue/copy` and `catalogue/add` answer
`202 { "pending": true }` once that time is up while the work carries on; asking again with the same book joins it
and gets the result (or the error) when it's done. Without `wait` they answer when they're done.

`{id}/progress` also takes `base`: the place's `at` as this device last loaded it (`progress.at` from `/api/books/{id}`,
then the `at` of each save's answer). When the stored place is newer (another device read on), the save is refused
with `200 { "ok": false, "stale": true, "at", "progress" }` (the stored place; a `finished: true` still counts) and
the page can offer to jump there. Without `base` a save always wins, as before. Each answer carries `at` for the next
save, and `shelved: true` when reading past the opening (another chapter, or 2 %) put the book on the reader's shelf
(a book opened from Activity or a friend's shelf).

## Reading (book-reader.js, src/reading.js)

A file holding many chapters (Planet eBook's 1984: all 26 contents entries in one 100 000-word file) is read as
those chapters: files of 40 000 words or more are cut where the book's own contents points into them, else at their
chapter headings ("Chapter 3", "III", "Part Two"; three or more), pieces under 600 words joining the next
(`splitEpub` in `src/book-files.js`). Piece 0 keeps the file's path, the others are `<path>~<n>`; links into the
file are pointed at the piece holding their target, and chapter answers keep the real file as `base` for pictures.
Places, bookmarks and highlights count chapters, so a book is cut only if nobody has any of them in it when it first
opens (`books.split`: 1 cut, 0 kept whole); that decision then stays. The copy checks always weigh the file as it came.

The reader turns pages by default (CSS columns, a spread of two on a wide landscape screen; tap the sides or swipe)
and can scroll instead (Aa → Reading). Around the text:

- **Selecting words** (press and hold, or double-click) opens a pop-up: highlight in four colours, a note, *Who's this?*
  for a capitalised name, read aloud from here, copy, and the word's meaning. Meanings come from Wiktionary
  (`/api/reading/define`, cached a week, 40 lookups a minute a person); an English book read with Lilin in Swedish
  also gets the Swedish words from the entry's translations.
- **Who's this?** (`/api/books/:id/who`) searches the book's text only up to the furthest chapter the person has
  opened (`book_progress.furthest`), so it never spoils anything.
- **Highlights and notes** are stored per person in `read_marks` as offsets into the chapter's text. A note can be
  shared: friends who have the book see it in the text once they've opened that chapter (later ones are only counted).
  Friends' places show as dots on the progress line. *Read with…* puts the book on a friend's shelf and notifies them.
  Shared notes also show in the **Quotes** section of the person's profile (friends only).
- **Minutes left** come from the person's own reading speed (learned from page turns, kept in the browser).
- **Where you left off**: after two days away, the last lines before the saved place are shown first.
- **Read aloud** uses the device's speech voices (Web Speech API), lights the sentence up (CSS Custom Highlight API)
  and turns pages along; speed, voice and a sleep timer (minutes or the end of the chapter).
- **Text**: size, serif / sans / OpenDyslexic (`public/fonts`, SIL OFL), spacing, margins, justified, three papers and
  a warm light (from 20:00, or always).
- **Time spent reading** goes to `/api/reading/time` (`read_log`, per day). The Books tab shows the streak and the
  week; *Your year in reading* (`/api/reading/stats`) adds finished books (`read_done`), comic chapters and the
  biggest day.
- **Keep offline** (`public/books-offline.js`) stores the book's chapters, pictures, cover and the reader's fonts in the
  browser's `lilin-reading-v1` cache. A save that's cut off goes on where it stopped. `sw.js` answers from the cache when
  the network or the server is gone (or silent for 4 s), and renews a kept copy when Lilin has a newer one.
  - Without a connection, `offline.html` lists what's kept and `kept-book.html` opens it in the same reader as always
    (`book-reader.js`): search, *Who's this?*, contents, highlights, notes and bookmarks work there too.
  - The place is written to the device before it's sent, and removed once the server has it. Highlights, bookmarks and
    reading time made offline wait in an outbox (`lilin:books:outbox`) and go in order once Lilin answers. If another
    device read on meanwhile, whichever was read last wins.
  - Changing a file in `BOOK_FILES` or `KEPT_FILES` (`sw.js`) needs a new `OFFLINE_CACHE` number, or devices keep the old
    offline reader.

## Searching the catalogue

- Brackets, wildcards and capital AND/OR/NOT are left out of what Open Library is asked, and a search of only small
  words ("the", on the way to a title) finds nothing instead of showing its error.
- A writer's name typed on its own lists what they wrote before books about them, whatever alphabet Open Library files
  them under (`writtenBy`, `missedWriter` in `src/book-catalogue.js`).
- When hardly anyone reads anything a search found, a misspelt word is put right from the titles and writers Discover
  has on its shelves (`respell`), and the page says "Showing results for …". What the typed words found stays below.

Corrections come from `src/book-titles.txt`, the books most people read with their writers and Open Library ids
(`node tools/book-titles.mjs` refreshes it), so they cost no extra request until one is tried. `book-titles.js` turns a
search into what it most likely means: slips that are real words ("war and piece"), sound-alikes ("jane air"), words run
together, short names ("lotr"), a title stopped halfway, "dune book 2". It's only asked when hardly anyone reads what
fits the words typed, and only wins when it finds something much better read; `exact=1` searches as typed.

Ranking (`rankHits`): books that have every word come before those that don't, however popular; study guides and
summaries come after the book; the same work listed twice is one (`mergeSame`, by the work's own name, never by an
edition's).

## Places and Back

- A book opened at a highlight keeps your place until you turn a page there, with "Back to where you were".
- While a chapter is on its way there's no place in it to save, and more taps wait for it.
- Menus and questions in the Books tab are overlays: Back closes them first.

An open panel in the reader (contents, search, text) is a step of its own in the browser's history: Back closes it, then
the book. Close with a panel open waits for that step to be taken back first (`leaveReader`).
