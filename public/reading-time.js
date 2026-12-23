// Small words about reading time that Comics, Books, the reader and the finish cards share (apart from book-reader.js, so
// the comics page doesn't have to load the whole book reader for them).
import { T } from './i18n.js';

// A finished book being read again: a place well before the end. (Finished stays; opening it carries on from there
// instead of the first page. Just finished, the place is the end, and it opens at the start.)
export const readingAgain = (p) => Boolean(p?.done && p.percent >= 1 && p.percent < 90);
// Which chapter a book most likely opens at, from what's known before its own answer is here. unsent: a place saved on
// this device that the server hasn't had yet. null: from the start (book-contents.js firstSection knows where that is, once the book has answered).
export const openingAt = (book, at = null, unsent = null) => {
  const p = unsent && !(book.progress?.at > unsent.t) ? unsent : book.progress;
  return at ? at.chapter ?? 0 : p && (!p.done || readingAgain(p)) ? p.chapter || 0 : null;
};
// "3 h 20 min" / "45 min"
export function duration(min) {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return T('{0} min', m);
  return m % 60 ? T('{0} h {1} min', Math.floor(m / 60), m % 60) : T('{0} h', m / 60);
}
export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
