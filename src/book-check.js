// Is a downloaded book file really the book someone asked for? Discover's search listings can be wrong or thin, so
// before a copy goes into the library the file itself is read and weighed on independent signals:
//   - its own title and authors (book-catalogue.js fileIsBook): "On Nineteen Eighty-Four" by three essayists is out;
//   - its ISBNs, looked up on Open Library: the work they belong to is the book, or another book;
//   - its length against the book's usual page count: a "free sample" of three chapters is not the book;
//   - its language against the reading language asked for: a French copy is not the English book.
// A PDF has no reliable title/author fields, so its first pages are read instead (tools/pdf-peek.py), and a PDF with
// no text at all (scanned pages) only does when nothing better turns up (soft).
// checkMeta / checkPdf → { ok, why, soft? }: why is a short plain reason, kept in the log when a copy is refused.
import path from 'node:path';
import * as catalogue from './book-catalogue.js';
import { decodeEntities, joinPath } from './book-files.js';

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
  return languageOf((String(text).toLowerCase().match(/\p{L}+/gu) || []).slice(0, 20000));
}
function languageOf(words) {
  if (words.length < 300) return null;
  const score = Object.fromEntries(Object.keys(STOPSETS).map((k) => [k, 0]));
  for (const w of words) for (const k in STOPSETS) if (STOPSETS[k].has(w)) score[k]++;
  const ranked = Object.entries(score).sort((a, b) => b[1] - a[1]);
  return { lang: ranked[0][0], share: ranked[0][1] / words.length, runnerUp: ranked[1][1] / words.length, score };
}

// The language of each eighth of a book: a bilingual edition ("El Principito / The Little Prince") is English for
// half of it and Spanish for the other half. → [{ lang, share }…], empty for short texts.
export function languageParts(text, parts = 8) {
  const words = String(text).toLowerCase().match(/\p{L}+/gu) || [];
  if (words.length < parts * 400) return [];
  const size = Math.floor(words.length / parts);
  return Array.from({ length: parts }, (_, i) => languageOf(words.slice(i * size, Math.min((i + 1) * size, i * size + 5000)))).filter(Boolean);
}
// The verdict on a text's language for the reading language asked for: null when fine.
function wrongLanguage(text, lang) {
  if (lang === 'any' || !STOPSETS[lang]) return null;
  const parts = languageParts(text);
  const sure = parts.filter((p) => p.share > 0.08); // a part that reads clearly as some language
  if (sure.length < 2) {
    const t = textLanguage(text);
    return t && t.lang !== lang && t.share > 0.12 && t.score[lang] / wordCount(text) < 0.04 ? { why: `it is in another language (${t.lang})` } : null;
  }
  const other = sure.filter((p) => p.lang !== lang);
  if (other.length > sure.length / 2) return { why: `it is in another language (${other[0].lang})` };
  if (other.length >= Math.max(2, sure.length / 4)) return { soft: true, why: `part of it is in another language (${other[0].lang}): a bilingual edition?` };
  return null;
}

// The text of an EPUB's chapters, one string each (enough to judge by: the whole book up to ~3 MB of markup).
export function epubParts(e) {
  const out = [];
  let budget = 3e6;
  for (const c of e.chapters || []) {
    const raw = e.zip?.text(c.path) || '';
    budget -= raw.length;
    const x = raw.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? raw;
    out.push(x.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' '));
    if (budget < 0) break;
  }
  return out;
}
export const epubText = (e) => epubParts(e).join(' ');

// How well made a copy is, apart from which book it is (a parsed EPUB, book-files.js parseEpub, unsplit): the signs of
// a careless conversion that make a book hard to read, each one a short plain problem. LibGen's Hunger Games came
// with its pictures missing and a three-entry contents; its Norwegian Wood broke paragraphs at every page end and
// kept the printed line-end hyphens ("three- story").
//   - pictures the text shows that aren't in the file (3 or more, and a fifth of them);
//   - a chapter of 60 000+ words in a book of three files or fewer (the whole book on one page), unless the book's own
//     contents points into it three times or more (Gutenberg's and Planet eBook's one-file classics: cut there to read);
//   - a contents list of two entries or fewer in a 30 000+ word book (its own list: headings standing in don't count);
//   - paragraphs cut mid-sentence: a long paragraph ending without punctuation and the next starting in lower case,
//     for 4 % of them or more (poems' short lines don't count);
//   - printed line-end hyphens left in ("three- story"), 2 or more per 10 000 words (and 15 or more);
//   - characters lost in conversion (U+FFFD), 10 or more.
// → { problems: [why…], words }: no problems is a good copy.
const BREAK_LONG = 25; // words a paragraph needs before its missing full stop counts
export function copyQuality(e, { budget = 8e6 } = {}) {
  const problems = [];
  if (!e?.zip || !e.chapters?.length) return { problems, words: 0 };
  let refs = 0, missing = 0, paras = 0, cut = 0, hyphens = 0, lost = 0, words = 0, biggest = 0, big = -1;
  for (const [i, c] of e.chapters.entries()) {
    const raw = e.zip.text(c.path) || '';
    budget -= raw.length;
    const dir = path.posix.dirname(c.path) === '.' ? '' : path.posix.dirname(c.path);
    for (const m of raw.matchAll(/<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']|<image\b[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi)) {
      const ref = (m[1] || m[2] || '').split('#')[0];
      if (!ref || /^(?:data|https?):/i.test(ref)) continue;
      refs++;
      const at = joinPath(dir, ref);
      if (at && !e.zip.has(at)) missing++;
    }
    lost += (raw.match(/\uFFFD|(?<=\s)\?(?=\d)/g) || []).length; // (a "?" before a number: a £ or € that didn't survive)
    const body = raw.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? raw;
    const text = body.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');
    const n = wordCount(text);
    words += n;
    if (n > biggest) { biggest = n; big = i; }
    hyphens += (text.match(/\p{Ll}{2,}- (?!(?:and|or|nor|to|und|och|et|y|e|o)\b)\p{Ll}{2,}/gu) || []).length;
    let prev = null;
    for (const p of body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
      const t = decodeEntities(p[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      if (!t) continue;
      if (prev && wordCount(prev) >= BREAK_LONG) {
        paras++;
        if (/[\p{L},-]$/u.test(prev) && /^\p{Ll}/u.test(t)) cut++;
      }
      prev = t;
    }
    if (budget < 0) break;
  }
  if (missing >= 3 && missing >= refs * 0.2) problems.push(`${missing} of its ${refs} pictures are missing`);
  const own = e.ownContents ?? e.contents?.length ?? 0;
  // (one that the book's own contents points into three times or more is cut there for reading: books.js splits it)
  const anchored = own > 1 ? (e.contents || []).filter((t) => t.chapter === big && t.frag).length : 0;
  if (e.chapters.length <= 3 && biggest >= 60000 && anchored < 3) problems.push(`${Math.round(biggest / 1000)}k words on one page`);
  if (words >= 30000 && own <= 2) problems.push(own ? `its contents list has ${own} ${own === 1 ? 'entry' : 'entries'}` : 'it has no contents list');
  if (paras >= 50 && cut / paras >= 0.04) problems.push(`${Math.round((cut / paras) * 100)} % of its paragraphs break off mid-sentence`);
  if (hyphens >= 15 && (hyphens / words) * 10000 >= 2) problems.push(`${hyphens} printed line-end hyphens ("three- story")`);
  if (lost >= 10) problems.push(`${lost} characters lost in conversion`);
  return { problems, words, stats: { refs, missing, paras, cut, hyphens, lost, biggest, own } };
}
// How much of a book is the same text again (a "bilingual" Little Prince that was the English twice): the share of
// words in chapters whose opening already came earlier.
export function repeatedShare(parts) {
  const seen = new Set();
  let all = 0, again = 0;
  for (const p of parts || []) {
    const n = wordCount(p);
    all += n;
    // A stretch from inside the chapter: headings and running heads around it may differ between the two copies.
    const letters = String(p).toLowerCase().replace(/[^\p{L}]+/gu, '');
    if (letters.length < 700) continue;
    const key = letters.slice(200, 600);
    if (seen.has(key)) again += n; else seen.add(key);
  }
  return all ? again / all : 0;
}
export const wordCount = (text) => (String(text).match(/\p{L}[\p{L}'’-]*/gu) || []).length;

const JUNK_EDITION = /\b(thesaurus|webster s|icon (?:group|reference)|vocabulary|study guide|summary|sparknotes|cliffsnotes|workbook)\b/;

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
  // A card naming several works ("White Nights / Bobok"): every one of them has to be in the text.
  const pieces = catalogue.piecesOf(book);
  if (pieces.length > 1 && meta.text != null) {
    const gone = pieces.filter((pc) => !catalogue.textHolds(meta.text, pc));
    if (gone.length) return { ok: false, why: `it doesn't have ${gone.map((g) => `"${g}"`).join(' or ')} in it` };
  }
  // A collection ("White Nights and Other Stories") for a card that names one work, unless its ISBN is this book's.
  if (isbnSays !== 'same' && catalogue.OTHER_PIECES.test(catalogue.norm(meta.title || '')) && !catalogue.OTHER_PIECES.test(catalogue.norm(`${book.title || ''} ${book.workTitle || ''}`))) {
    return { ok: false, why: `it is a collection ("${meta.title}")` };
  }
  if (isbnSays === 'other' && !named) return { ok: false, why: `its ISBN is "${other.title}" by ${other.authors.join(', ') || 'someone else'}` };
  if (!named && isbnSays !== 'same') return { ok: false, why: `it says it is "${meta.title || '?'}" by ${(meta.authors || []).join('; ') || 'nobody'}` };
  // The right name on the file but the ISBN of another book ("1984" by Orwell on a study guide's ISBN): out, unless
  // that other book is by the same writer and carries this one's title (a box set or omnibus containing it).
  if (isbnSays === 'other' && other) {
    const sameWriter = !other.authors.length || catalogue.fileIsBook({ title: null, authors: other.authors.slice(0, 1) }, book) || false;
    const holdsIt = catalogue.norm(other.title).includes(catalogue.coreTitle(book.workTitle || book.title));
    if (!(sameWriter && holdsIt)) return { ok: false, why: `its ISBN is "${other.title}" by ${other.authors.join(', ') || 'someone else'}` };
  }
  // Another edition's title: the text calls itself "Harry Potter and the Sorcerer's Stone" (the US title) page after
  // page and never by the one asked for (or, without a title page, the story calls the stone that). The book, but not
  // the edition asked for: out, like any other wrong book (the card says Philosopher's Stone).
  const alt = meta.text != null ? otherTitle(meta.text, book.title) : null;
  if (alt) return { ok: false, why: `it is the edition called "${alt}"` };
  // A word-list or study edition of the book ("The Republic (Webster's Korean Thesaurus Edition)" by ICON Reference):
  // the text is in there, between word lists; the ISBN matches, but only when nothing cleaner turns up.
  const said = catalogue.norm([meta.title, ...(meta.authors || [])].join(' '));
  const junk = said.match(JUNK_EDITION)?.[0];
  if (junk && !catalogue.norm(book.title || '').includes(junk)) return { ok: false, soft: true, why: `it is a "${junk}" edition` };
  // The same text twice over: the book, in poor shape; only when nothing cleaner turns up.
  const twice = meta.parts ? repeatedShare(meta.parts) : 0;
  if (twice > 0.25) return { ok: false, soft: true, why: `${Math.round(twice * 100)} % of it is the same text again` };
  const words = meta.text != null ? wordCount(meta.text) : null;
  // A sample or an excerpt: far too short for the book. Picture-heavy books (comics, cookbooks) are left alone.
  const pictures = (meta.images || 0) >= 25 && words != null && words < (meta.images || 0) * 400;
  if (words != null && book.pages >= 60 && !pictures && words < book.pages * 70) {
    return { ok: false, why: `only ${words} words for a ${book.pages}-page book (a sample?)` };
  }
  // The wrong language: clearly another language's words, all through it or for a good part of it.
  const wrong = meta.text != null ? wrongLanguage(meta.text, lang) : null;
  if (wrong) return { ok: false, ...wrong };
  // The book, but carelessly made (copyQuality): only when nothing cleaner turns up, the fewest problems first.
  const poor = meta.quality?.problems || [];
  if (poor.length) return { ok: false, soft: true, poor: true, problems: poor, why: `a poor copy: ${poor.join('; ')}` };
  return { ok: true, why: isbnSays === 'same' ? 'ISBN matches' : 'title and author match' };
}

// The title an edition gives itself when it isn't the one asked for: the asked title's first three words followed by
// as many words as the title has, at most two of them different and the last one the same ("harry potter and | the
// sorcerer s stone" for "… | the philosopher s stone"), where that other ending shows three times or more in the text
// (the stone is the Sorcerer's Stone all through the story) and the asked one never does. null when the asked title
// shows, or for titles too short to tell (four words or fewer).
export function otherTitle(text, title) {
  const want = catalogue.coreTitle(title).split(' ').filter(Boolean);
  if (want.length < 5) return null;
  const t = ` ${catalogue.norm(text)} `;
  const count = (p) => t.split(` ${p} `).length - 1;
  const wantTail = want.slice(3).join(' ');
  if (t.includes(` ${want.join(' ')} `) || count(wantTail)) return null;
  const head = want.slice(0, 3).join(' '), n = want.length - 3;
  const tails = new Set();
  for (const m of t.matchAll(new RegExp(` ${head} ((?:\\S+ ){${n}})`, 'g'))) {
    const tail = m[1].trim().split(' ');
    const diff = tail.filter((w, i) => w !== want[3 + i]).length;
    if (diff && diff <= 2 && tail.at(-1) === want.at(-1)) tails.add(tail.join(' '));
  }
  // A copy without a title page never names itself, but the story still does: "the Sorcerer's Stone" sixteen times,
  // "the Philosopher's Stone" never. The asked ending with one word swapped (a real word, capitalised in the text
  // like a name, not "a wallflower" → "the wallflower") counts the same.
  const swaps = new Map();
  if (!tails.size) {
    const STOPS = new Set(['the', 'a', 'an', 'of', 'and', 's', 'in', 'on', 'to', 'at', 'for', 'with']);
    const tailWords = want.slice(3);
    tailWords.forEach((w, i) => {
      if (STOPS.has(w)) return;
      const re = new RegExp(` ${tailWords.map((x, j) => (j === i ? '([\\p{L}]{3,})' : x)).join(' ')}(?= )`, 'gu');
      for (const m of t.matchAll(re)) if (m[1] !== w && !STOPS.has(m[1])) swaps.set(tailWords.map((x, j) => (j === i ? m[1] : x)).join(' '), m[1]);
    });
    const capitalised = (word) => (String(text).match(new RegExp(`(?<![\\p{L}])${word[0].toUpperCase()}${word.slice(1)}(?![\\p{L}])`, 'gu')) || []).length;
    for (const [tail, word] of swaps) if (capitalised(word) >= 3) tails.add(tail);
  }
  const [best, k] = [...tails].map((x) => [x, count(x)]).sort((a, b) => b[1] - a[1])[0] || [];
  return k >= 3 ? `${head} ${best}` : null;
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
  const wrong = wrongLanguage(peek.text || '', lang);
  if (wrong) return { ok: false, ...wrong };
  return { ok: true, why: 'its first pages name the book and the writer' };
}
