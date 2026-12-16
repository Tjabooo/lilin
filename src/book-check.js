// Is a downloaded book file really the book someone asked for? Discover's search listings can be wrong or thin, so
// before a copy goes into the library the file itself is read and weighed on independent signals:
//   - its own title and authors (book-catalogue.js fileIsBook): "On Nineteen Eighty-Four" by three essayists is out;
//   - its ISBNs, looked up on Open Library: the work they belong to is the book, or another book;
//   - its length against the book's usual page count: a "free sample" of three chapters is not the book;
//   - its language against the reading language asked for: a French copy is not the English book.
// A PDF has no reliable title/author fields, so its first pages are read instead (tools/pdf-peek.py), and a PDF with
// no text at all (scanned pages) only does when nothing better turns up (soft).
// checkMeta / checkPdf → { ok, why, soft? }: why is a short plain reason, kept in the log when a copy is refused.
import * as catalogue from './book-catalogue.js';

// Common short words per language: the text's language is the one whose words it uses most.
const STOP = {
  eng: 'the and of to a in that it was he i you his her she with for as on had but not at be is they my have this',
  swe: 'och att det som en på är av för med till den har de inte om ett var jag han hon sig men vi så',
  ger: 'der die und in den von zu das mit sich des auf für ist im dem nicht ein eine als auch es an er hat',
  fre: 'le la les de des et un une du en que qui est pas il elle dans pour au sur ne se ce avec mais',
  spa: 'el la de que y en los se del las un por con no una su para es al lo como más pero sus le',
  ita: 'il di che e la per un in non una sono del della le si con da mi ma lo io gli era',
  por: 'de que e o a do da em um para é com não uma os no se na por mais as dos como mas',
  dut: 'de en het van een in is dat op te zijn met voor niet aan er die maar ook als bij hij ze',
};
const STOPSETS = Object.fromEntries(Object.entries(STOP).map(([k, v]) => [k, new Set(v.split(' '))]));
export function textLanguage(text) {
  const words = (String(text).toLowerCase().match(/\p{L}+/gu) || []).slice(0, 20000);
  if (words.length < 300) return null;
  const score = Object.fromEntries(Object.keys(STOPSETS).map((k) => [k, 0]));
  for (const w of words) for (const k in STOPSETS) if (STOPSETS[k].has(w)) score[k]++;
  const ranked = Object.entries(score).sort((a, b) => b[1] - a[1]);
  return { lang: ranked[0][0], share: ranked[0][1] / words.length, runnerUp: ranked[1][1] / words.length, score };
}

// The words of an EPUB's chapters (enough to judge by: the whole book up to ~3 MB of markup).
export function epubText(e) {
  let out = '', budget = 3e6;
  for (const c of e.chapters || []) {
    const x = e.zip?.text(c.path) || '';
    budget -= x.length;
    out += ' ' + x.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');
    if (budget < 0) break;
  }
  return out;
}
export const wordCount = (text) => (String(text).match(/\p{L}[\p{L}'’-]*/gu) || []).length;

// meta: { title, authors, isbns, images, text } (from parseEpub + epubText); book: a catalogue book (details());
// lang: the reading language asked for (book-catalogue.js LANGS key, or 'any'). lookup: ISBNs → works (for tests).
export async function checkMeta(meta, book, lang = 'eng', { lookup = catalogue.worksOfIsbns } = {}) {
  // The ISBN says which book this is, when Open Library knows it.
  let isbnSays = null; // 'same' | 'other' | null
  let other = null;
  if (meta.isbns?.length) {
    const works = await lookup(meta.isbns).catch(() => []);
    if (works.some((w) => w.id === book.id)) isbnSays = 'same';
    // Open Library has duplicate works for one book: another work with the same title and writer is the same book.
    else if (works.some((w) => catalogue.fileIsBook({ title: w.title, authors: w.authors }, book))) isbnSays = 'same';
    else if (works.length) { isbnSays = 'other'; other = works[0]; }
  }
  const named = catalogue.fileIsBook(meta, book);
  if (isbnSays === 'other' && !named) return { ok: false, why: `its ISBN is "${other.title}" by ${other.authors.join(', ') || 'someone else'}` };
  if (!named && isbnSays !== 'same') return { ok: false, why: `it says it is "${meta.title || '?'}" by ${(meta.authors || []).join('; ') || 'nobody'}` };
  // The right name on the file but the ISBN of another book ("1984" by Orwell on a study guide's ISBN): out, unless
  // that other book is by the same writer and carries this one's title (a box set or omnibus containing it).
  if (isbnSays === 'other' && other) {
    const sameWriter = !other.authors.length || catalogue.fileIsBook({ title: null, authors: other.authors.slice(0, 1) }, book) || false;
    const holdsIt = catalogue.norm(other.title).includes(catalogue.coreTitle(book.workTitle || book.title));
    if (!(sameWriter && holdsIt)) return { ok: false, why: `its ISBN is "${other.title}" by ${other.authors.join(', ') || 'someone else'}` };
  }
  const words = meta.text != null ? wordCount(meta.text) : null;
  // A sample or an excerpt: far too short for the book. Picture-heavy books (comics, cookbooks) are left alone.
  const pictures = (meta.images || 0) >= 25 && words != null && words < (meta.images || 0) * 400;
  if (words != null && book.pages >= 60 && !pictures && words < book.pages * 70) {
    return { ok: false, why: `only ${words} words for a ${book.pages}-page book (a sample?)` };
  }
  // The wrong language: clearly another language's words, hardly any of the one asked for.
  if (meta.text != null && lang !== 'any' && STOPSETS[lang]) {
    const t = textLanguage(meta.text);
    if (t && t.lang !== lang && t.share > 0.12 && t.score[lang] / wordCount(meta.text) < 0.04) {
      return { ok: false, why: `it is in another language (${t.lang})` };
    }
  }
  return { ok: true, why: isbnSays === 'same' ? 'ISBN matches' : 'title and author match' };
}

// Study guides and summaries say so on their first pages.
const GUIDE = /\b(study guide|sparknotes|cliffs ?notes|shmoop|gradesaver|litcharts|summary and analysis|chapter summaries|book summary|summary of|quick ?read|literature guide|reader'?s guide|lesson plans?|teacher'?s guide|discussion questions|book analysis|instaread|bookrags|course hero)\b/i;

// peek: tools/pdf-peek.py's { pages, title, author, head, text, read }.
export async function checkPdf(peek, book, lang = 'eng') {
  const head = catalogue.norm(peek.head || '');
  if (GUIDE.test(head.slice(0, 6000))) return { ok: false, why: `its first pages say it is a guide or summary ("${head.slice(0, 6000).match(GUIDE)[0]}")` };
  const wants = [book.title, book.workTitle].map(catalogue.coreTitle).filter(Boolean);
  const titleIn = wants.some((w) => (` ${head} `).includes(` ${w} `));
  const surnames = (book.authors || []).map((a) => catalogue.norm(a).split(' ').filter((t) => t.length > 1).pop()).filter(Boolean);
  const writerIn = !surnames.length || surnames.some((n) => (` ${head} `).includes(` ${n} `));
  const info = peek.title && !/^(untitled|unknown|microsoft word|document\d*|layout \d+|\d+)\b|\.(docx?|pdf|indd|tex)$/i.test(peek.title)
    ? catalogue.fileIsBook({ title: peek.title, authors: peek.author ? [peek.author] : [] }, book) : false;
  const words = wordCount(peek.text || '');
  const perPage = words / Math.max(1, peek.read || peek.pages || 1);
  if (perPage < 15) return { ok: false, soft: true, why: `no text in it (scanned pages, ${Math.round(perPage)} words a page)` };
  if (!(titleIn && writerIn) && !info) return { ok: false, why: `its first pages don't name ${titleIn ? 'the writer' : 'the book'}` };
  const total = peek.read && peek.pages > peek.read ? Math.round(perPage * peek.pages) : words;
  if (book.pages >= 60 && total < book.pages * 70) return { ok: false, why: `only ${total} words for a ${book.pages}-page book (a sample?)` };
  if (lang !== 'any' && STOPSETS[lang]) {
    const t = textLanguage(peek.text);
    if (t && t.lang !== lang && t.share > 0.12 && t.score[lang] / wordCount(peek.text) < 0.04) return { ok: false, why: `it is in another language (${t.lang})` };
  }
  return { ok: true, why: 'its first pages name the book and the writer' };
}
