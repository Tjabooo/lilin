// Books: everything the Books tab can be told from the environment (lilin.env), read fresh on every call so a
// changed .env only needs the usual restart and tests can set process.env freely. docs/books.md has the long version.
//
//   BOOKS                     on | off              off hides the Books tab for everyone
//   BOOKS_EMAILS              a@x,b@y               only these people get it (blank: everyone signed in)
//   BOOKS_DIR                 ./Books               the watched folder: EPUB, PDF and TXT files in it are the library
//   BOOKS_UPLOAD              everyone | owners | off   who may upload from the page
//   BOOKS_MAX_MB              100                   largest upload or download, in MB
//   BOOKS_LANGS               en                    languages Discover asks the provider for (Gutendex), comma-separated
//   BOOKS_PDF_PYTHON          /path/to/python       a Python with PyMuPDF: every text PDF in the library becomes an EPUB
//                                                   (tools/pdf2epub.py; the PDF moves to BOOKS_DIR/.pdf-originals). Blank: off
//   BOOKS_LOOKUP              on | off              look up covers and blurbs for files that have none (Open Library)
//   BOOK_PROVIDER             gutendex | openlibrary | custom   where Discover searches (default gutendex)
//   GUTENDEX_URL              https://gutendex.com
//   BOOKS_CLASSICS            on | off              Discover takes books from before 1930 from Project Gutenberg first
//   GUTENBERG_URL             https://www.gutenberg.org
//   PLANETEBOOK_URL           https://www.planetebook.com
//   STANDARDEBOOKS_URL        https://standardebooks.org
//   GLOBALGREY_URL            https://www.globalgreyebooks.com
//   OPENLIBRARY_URL           https://openlibrary.org
//   OPENLIBRARY_COVERS_URL    https://covers.openlibrary.org
//   ARCHIVE_URL               https://archive.org    where Open Library's public-domain scans download from
//   CUSTOM_PROVIDER_BASE_URL  your own catalogue that speaks the standard book JSON (also CUSTOM_BOOK_PROVIDER_URL)
//   CUSTOM_PROVIDER_API_KEY   sent as "Authorization: Bearer …", only to that catalogue's own address
import path from 'node:path';
import { DATA_DIR } from './paths.js';

export const PROVIDERS = ['gutendex', 'openlibrary', 'custom'];
const env = (name) => String(process.env[name] ?? '').trim();
const off = (v) => /^(off|0|false|no)$/i.test(v);
const list = (v) => v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

// "https://gutendex.com/" → "https://gutendex.com"; anything that isn't http(s) → null.
export function baseUrl(value, fallback = null) {
  const raw = String(value ?? '').trim() || fallback;
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.href.replace(/\/+$/, '');
  } catch { return null; }
}

export function booksConfig() {
  const custom = baseUrl(env('CUSTOM_PROVIDER_BASE_URL') || env('CUSTOM_BOOK_PROVIDER_URL'));
  let provider = env('BOOK_PROVIDER').toLowerCase() || (custom ? 'custom' : 'gutendex');
  if (!PROVIDERS.includes(provider)) provider = 'gutendex';
  if (provider === 'custom' && !custom) provider = 'gutendex'; // asked for a custom one without saying where
  const upload = env('BOOKS_UPLOAD').toLowerCase();
  return {
    enabled: !off(env('BOOKS')),
    emails: list(env('BOOKS_EMAILS')),
    dir: path.resolve(DATA_DIR, env('BOOKS_DIR') || 'Books'),
    upload: off(upload) ? 'off' : upload === 'owners' ? 'owners' : 'everyone',
    maxBytes: Math.max(1, Math.min(2048, Number(env('BOOKS_MAX_MB')) || 100)) * 1024 * 1024,
    langs: list(env('BOOKS_LANGS') || 'en'),
    lookup: !off(env('BOOKS_LOOKUP')),
    pdfPython: env('BOOKS_PDF_PYTHON') || null,
    classics: !off(env('BOOKS_CLASSICS')),
    provider,
    urls: {
      gutendex: baseUrl(env('GUTENDEX_URL'), 'https://gutendex.com'),
      gutenberg: baseUrl(env('GUTENBERG_URL'), 'https://www.gutenberg.org'),
      planetebook: baseUrl(env('PLANETEBOOK_URL'), 'https://www.planetebook.com'),
      standardebooks: baseUrl(env('STANDARDEBOOKS_URL'), 'https://standardebooks.org'),
      globalgrey: baseUrl(env('GLOBALGREY_URL'), 'https://www.globalgreyebooks.com'),
      openlibrary: baseUrl(env('OPENLIBRARY_URL'), 'https://openlibrary.org'),
      covers: baseUrl(env('OPENLIBRARY_COVERS_URL'), 'https://covers.openlibrary.org'),
      archive: baseUrl(env('ARCHIVE_URL'), 'https://archive.org'),
      custom,
    },
    customKey: env('CUSTOM_PROVIDER_API_KEY') || null,
  };
}
