// Google Books blurbs (Oliver, 2026-12-16). Without a key Google's shared quota is used up most days (429), so this
// only asks when GOOGLE_BOOKS_KEY is set (a free key from Google Cloud with the Books API enabled). book-blurbs.js asks
// it after Apple Books: the publisher's blurb again, for books Apple doesn't sell or only sells as filler reprints.
import { titleForms, byWriter } from './book-art.js';
import { englishBlurb } from './book-catalogue.js';
import { plainParas, fillerBlurb } from './book-blurbs.js';

const API = process.env.GOOGLE_BOOKS_API || 'https://www.googleapis.com/books/v1/volumes';
const NOT_BOOK = /summary|study guide|sparknotes|cliffsnotes|workbook|analysis|coloring book|colouring book|quiz/i;

// Edition talk, not the book: "this second edition of Crime and Punishment has…", "translated by…".
const EDITION = /\b(?:translation|translated by|translator|this (?:[\w-]+ ){0,2}edition|(?:with an? |new )?introduction by)\b/i;

// Store-page shouting before the blurb: "***COMING 9TH DECEMBER… PREORDER NOW*** THE PHENOMENAL INTERNATIONAL BESTSELLER:".
export function cleanGoogleBlurb(text) {
  return String(text || '').replace(/\*{2,}[^*]*\*{2,}/g, ' ').replace(/^\s*(?:[^a-z\s]+\s+){3,}(?=[A-Z][a-z])/, '').replace(/[ \t]{2,}/g, ' ').trim();
}

const lastName = (a) => String(a || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s-]/g, ' ').trim().split(/\s+/).pop() || '';
export const googleBooksOn = () => Boolean(process.env.GOOGLE_BOOKS_KEY);

// The first volume that is this book (same title, same writer, English, not a study guide) with a real blurb.
export function pickGoogleBlurb(items, titles, author) {
  const want = new Set(titles.flatMap(titleForms));
  for (const it of items || []) {
    const v = it?.volumeInfo || {};
    if (v.language && !/^en\b/i.test(v.language)) continue;
    if (!titleForms(v.title || '').some((f) => want.has(f))) continue;
    if (!byWriter((v.authors || []).join(', '), author)) continue;
    if (NOT_BOOK.test(`${v.title} ${v.subtitle || ''}`)) continue;
    const text = cleanGoogleBlurb(plainParas(v.description));
    if (EDITION.test(text.slice(0, 400)) || /\b(?:welcome to the|timeless masterpiece|delves deep into)\b/i.test(text.slice(0, 400))) continue;
    if (!fillerBlurb(text, titles[0]) && englishBlurb(text)) return text;
  }
  return null;
}

export async function fromGoogleBooks(titles, author) {
  const key = process.env.GOOGLE_BOOKS_KEY;
  if (!key) return null;
  const sur = lastName(author);
  const u = new URL(API);
  u.search = new URLSearchParams({
    q: [`intitle:${titles[0]}`, sur && `inauthor:${sur}`].filter(Boolean).join(' ').slice(0, 200),
    langRestrict: 'en', printType: 'books', maxResults: '20',
    fields: 'items(volumeInfo(title,subtitle,authors,description,language))', key,
  }).toString();
  const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
  if (r.status === 429 || r.status >= 500) throw new Error(`Google Books ${r.status}`); // not "no blurb": asked again later
  if (!r.ok) return null;
  return pickGoogleBlurb((await r.json()).items, titles, author);
}
