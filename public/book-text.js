// Looking things up in a book's plain text: every match of a search, and a name's first mention (Who's this?). The
// server uses these (src/books.js, src/reading.js) and so does the reader without a connection, on a saved copy
// (books-offline.js), so both find the same things.

// Quotes, dashes and spaces match their plain versions.
export const foldText = (t) => String(t || '').replace(/[\u2018\u2019\u201b\u2032]/g, '\'').replace(/[\u201c\u201d\u201e\u2033]/g, '"')
  .replace(/[\u2013\u2014]/g, '-').replace(/[\s\u00a0]/g, ' ').toLowerCase();

// Every match (up to 200) with the words around it. texts: the chapters' plain text, in order. index = which match in
// its chapter, so the reader finds the same one in the text it draws.
export function searchTexts(texts, q) {
  const want = foldText(String(q || '').trim()).replace(/\s+/g, ' ');
  if (want.length < 2) return { q: want, results: [], more: false };
  const results = [];
  for (const [chapter, raw] of texts.entries()) {
    const text = String(raw || '').replace(/\s+/g, ' ');
    const folded = foldText(text);
    for (let at = folded.indexOf(want), index = 0; at >= 0; at = folded.indexOf(want, at + want.length), index++) {
      if (results.length >= 200) return { q: want, results, more: true };
      // sixty characters before and eighty after, let out to whole words ("…behind the face of", not "…ehind")
      let a = Math.max(0, at - 60), b = Math.min(text.length, at + want.length + 80);
      const from = a ? text.indexOf(' ', a) : -1, to = b < text.length ? text.lastIndexOf(' ', b) : -1;
      if (from >= 0 && from < at) a = from + 1;
      if (to >= at + want.length) b = to;
      results.push({ chapter, index, before: (a ? '…' : '') + text.slice(a, at).trimStart(), match: text.slice(at, at + want.length), after: text.slice(at + want.length, b).trimEnd() + (b < text.length ? '…' : '') });
    }
  }
  return { q: want, results, more: false };
}

// A name's first mention in the chapters up to `upto` (never later: no spoilers), how often it comes up, and a line
// around the first time. texts: the chapters' plain text, in order.
export function mentions(texts, name, upto) {
  const n = String(name || '').normalize('NFC').replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').slice(0, 60);
  if (!n || n.length < 2) throw Object.assign(new Error('Pick a name.'), { status: 400 });
  const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'gu');
  let first = null, count = 0, chapters = 0, last = null;
  for (let c = 0; c <= Math.min(upto, texts.length - 1); c++) {
    const t = texts[c] || '';
    let k = 0, any = false;
    for (const m of t.matchAll(re)) {
      count++; any = true;
      if (!first) first = { chapter: c, index: k, snippet: around(t, m.index, n.length) };
      last = { chapter: c, index: k, snippet: around(t, m.index, n.length) };
      k++;
    }
    if (any) chapters++;
  }
  return { name: n, count, chapters, first, last: last && first && (last.chapter !== first.chapter || last.index !== first.index) ? last : null };
}
function around(t, at, len) {
  let a = Math.max(0, at - 160), b = Math.min(t.length, at + len + 160);
  const before = t.slice(a, at), after = t.slice(at + len, b);
  const s = Math.max(before.lastIndexOf('. '), before.lastIndexOf('! '), before.lastIndexOf('? '), before.lastIndexOf('\n'));
  if (s >= 0) a += s + 2;
  const e = after.search(/[.!?](\s|$)/);
  if (e >= 0) b = at + len + e + 1;
  return `${a > 0 && s < 0 ? '…' : ''}${t.slice(a, b).replace(/\s+/g, ' ').trim()}${b < t.length && e < 0 ? '…' : ''}`;
}
