// Books: tidies a chapter's HTML once, on the server, before the reader sees it (books.js caches the result).
// Files converted by older tools fake their layout: fifteen &nbsp; for an indent, "--" for a dash, an empty <p> for
// a scene break, the chapter number as a plain paragraph. The reader does indents, breaks and chapter openers in CSS,
// so those become plain markup here:
// - leading spaces / &nbsp; / tabs at the start of a paragraph go
// - "--" → "—", "word. )" → "word.)", "( word" → "(word"
// - straight quotes → curly ones (only in chapters that use straight quotes for most of their quotes)
// - an empty paragraph between two paragraphs (or "* * *", "#", "⁂") → <hr> (the reader draws it as an ornament);
//   empty paragraphs used as spacing everywhere are dropped instead
// - a chapter without headings whose first line is just its number or its contents label → <h2>
// - empty anchors are dropped, ones that are link targets move inside the next paragraph (so "p + p" works in CSS)
// Typeset books (Standard Ebooks and friends, or any file with epub:type markup) are already clean: only the
// whitespace and anchor steps run there, nothing that changes the words.

const SPACE = String.raw`(?:[\s  -​　]|&nbsp;|&#160;|&#x0*a0;|&ensp;|&emsp;|&thinsp;)`;
const LEAD = new RegExp(`^${SPACE}+`, 'i');
const BLOCK_OPEN = /^<(p|div|h[1-6]|li|blockquote|dd|dt|td|th|figcaption|section|article|header|footer|aside|center)\b/i;
const SKIP = /^(pre|code|script|style|kbd|samp|tt)$/i;
const TYPESET_SOURCES = new Set(['standardebooks', 'planetebook', 'globalgrey']);

const textOf = (html) => String(html).replace(/<[^>]+>/g, '').replace(/&nbsp;|&#160;|&#x0*a0;/gi, ' ').replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, '\'').replace(/[\s  -​　]+/g, ' ').trim();

export const isTypeset = (html, source = null) => TYPESET_SOURCES.has(String(source || '')) || /\bepub:type\s*=/.test(String(html || ''));

// Straight quote → curly, from the character before it and the text after it.
const OPENERS = /[\s([{—–\-/‘“]/;
const ELISION = /^(?:tis|twas|em|cause|n|round|til|bout|ere|neath|twixt|\d0s|\d\ds?)\b/i;
function curl(text, prev) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const before = i ? text[i - 1] : prev;
    if (c === '"') out += !before || OPENERS.test(before) ? '“' : '”';
    else if (c === '\'') {
      const after = text.slice(i + 1, i + 8);
      if (/[\p{L}\p{N}]/u.test(before || '') && /^[\p{L}]/u.test(after)) out += '’';
      else if (!before || OPENERS.test(before)) out += ELISION.test(after) ? '’' : '‘';
      else out += '’';
    } else out += c;
  }
  return out;
}

export function cleanChapter(html, { label = '', typeset = null, source = null } = {}) {
  let s = String(html || '');
  const set = typeset ?? isTypeset(s, source);
  const parts = s.split(/(<!--[\s\S]*?-->|<[^>]*>)/);

  // Quotes: only where straight ones outnumber curly ones (a file that already curls them is left alone).
  let straight = 0, curly = 0;
  if (!set) {
    for (let i = 0; i < parts.length; i += 2) {
      const t = parts[i].replace(/&quot;|&#0?39;|&apos;/g, '"');
      straight += (t.match(/["']/g) || []).length;
      curly += (t.match(/[‘’“”]/g) || []).length;
    }
  }
  const curlQuotes = !set && straight > 4 && straight > curly;

  let atStart = true, skip = 0, prev = ' ';
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (i % 2) { // a tag
      const name = p.match(/^<\/?([a-zA-Z][\w:-]*)/)?.[1] || '';
      if (SKIP.test(name)) skip = Math.max(0, skip + (p[1] === '/' ? -1 : p.endsWith('/>') ? 0 : 1));
      if (BLOCK_OPEN.test(p) || /^<br\b/i.test(p) || /^<\/(p|div|h[1-6]|li|blockquote)>/i.test(p)) { atStart = true; prev = ' '; }
      continue;
    }
    if (!p || skip) continue;
    let t = p;
    if (atStart) { t = t.replace(LEAD, ''); if (t) atStart = false; }
    if (!t) { parts[i] = t; continue; }
    if (!set) {
      t = t.replace(/(?<!-)-{2,3}(?!-)/g, '—')
        .replace(new RegExp(`${SPACE}+([)\\]])`, 'g'), '$1')
        .replace(new RegExp(`([(\\[])${SPACE}+`, 'g'), '$1');
      if (curlQuotes) t = curl(t.replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, '\''), prev);
    }
    parts[i] = t;
    const last = t.replace(/&[#\w]+;$/, ' ').slice(-1);
    if (last) prev = last;
  }
  s = parts.join('');

  // Anchors: empty ones without an id go; empty link targets move inside the paragraph after them.
  s = s.replace(/<a\b(?![^>]*\b(?:id|name|href)\s*=)[^>]*>\s*<\/a>/gi, '');
  for (let k = 0; k < 3; k++) {
    s = s.replace(/(<a\b(?![^>]*\bhref)[^>]*>\s*<\/a>)\s*(<(?:p|h[1-6]|li|blockquote)\b[^>]*>)/gi, '$2$1');
  }
  // A <br> between two blocks only adds a gap the reader doesn't want.
  s = s.replace(/(<\/?(?:div|p|h[1-6]|blockquote|section)\b[^>]*>)\s*(?:<br\b[^>]*>\s*)+(?=<(?:p|div|h[1-6]|blockquote)\b)/gi, '$1');

  // Paragraphs and headings in order, to decide what empty ones and the first line are.
  const items = [];
  for (const m of s.matchAll(/<(p|h[1-6])\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
    const inner = m[2];
    const text = textOf(inner);
    const pic = /<(img|svg|image)\b/i.test(inner);
    const kind = /^h/i.test(m[1]) ? 'head' : pic ? 'pic' : !text ? 'empty'
      : /^(?:[*∗•·~#§⁂✻❦◆◇○]\s*){1,7}$/.test(text) ? 'break' : 'text';
    items.push({ start: m.index, end: m.index + m[0].length, kind, text, tag: m[1], anchors: (inner.match(/<a\b(?![^>]*\bhref)[^>]*>\s*<\/a>/gi) || []).join('') });
  }
  const texts = items.filter((x) => x.kind === 'text').length;
  // Runs of empty paragraphs between two lines of text (the ones around a title or at the ends don't count).
  let gaps = 0;
  items.forEach((x, i) => { if (x.kind === 'empty' && items[i - 1]?.kind === 'text' && items.slice(i).find((y) => y.kind !== 'empty')?.kind === 'text') gaps++; });
  const spacing = gaps > Math.max(3, texts * 0.25); // empty paragraphs between everything: spacing, not breaks
  const edits = []; // [start, end, replacement]
  const hasHeading = items.some((x) => x.kind === 'head');
  // The chapter's first line as its title.
  const first = items.find((x) => x.kind !== 'empty');
  const norm = (x) => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!hasHeading && first?.kind === 'text' && first.text.length <= 60
    && ((label && norm(first.text) === norm(label)) || /^(?:(?:chapter|part|book|kapitel|chapitre)\s+)?(?:\d{1,3}|[ivxlcdm]{1,7})\.?$/i.test(first.text))) {
    first.kind = 'title';
    edits.push([first.start, first.end, `<h2>${first.anchors}${first.text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</h2>`]);
  }
  let lastBreak = -1;
  items.forEach((x, i) => {
    if (x.kind === 'break') { edits.push([x.start, x.end, '<hr/>']); lastBreak = i; return; }
    if (x.kind !== 'empty') return;
    if (spacing) { edits.push([x.start, x.end, '']); return; }
    let a = i - 1; while (a >= 0 && items[a].kind === 'empty') a--;
    let b = i + 1; while (b < items.length && items[b].kind === 'empty') b++;
    const between = items[a]?.kind === 'text' && items[b]?.kind === 'text' && lastBreak < a;
    if (between) { lastBreak = i; edits.push([x.start, x.end, '<hr/>']); } else edits.push([x.start, x.end, '']);
  });
  for (const [a, b, r] of edits.sort((x, y) => y[0] - x[0])) s = s.slice(0, a) + r + s.slice(b);
  return s;
}
