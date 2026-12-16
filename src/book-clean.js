// Books: tidies a chapter's HTML once, on the server, before the reader sees it (books.js caches the result).
// Files converted by older tools fake their layout: fifteen &nbsp; for an indent, "--" for a dash, an empty <p> for
// a scene break, the chapter number as a plain paragraph. The reader does indents, breaks and chapter openers in CSS,
// so those become plain markup here:
// - leading spaces / &nbsp; / tabs at the start of a paragraph go
// - "--" → "—", "word. )" → "word.)", "( word" → "(word"
// - straight quotes → curly ones (also the strays in a file that mostly curls them)
// - words split by a stray space ("concentra tion") are joined when the whole is an English word and the halves aren't
// - an empty paragraph between two paragraphs (or "* * *", "#", "⁂") → <hr> (the reader draws it as an ornament);
//   empty paragraphs used as spacing everywhere are dropped instead
// - a chapter without headings whose first line is just its number or its contents label → <h2>
// - empty anchors are dropped, ones that are link targets move inside the next paragraph (so "p + p" works in CSS)
// Typeset books (Standard Ebooks and friends, or any file with epub:type markup) are already clean: only the
// whitespace and anchor steps run there, nothing that changes the words.

import fs from 'node:fs';

// SCOWL's English word list (shared with book-catalogue.js), read once on first use.
let english = null;
const englishWords = () => english || (english = new Set(fs.readFileSync(new URL('./english-words.txt', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean)));
// "concentra tion" → "concentration": a word split by a stray space in an import (a line-end hyphen lost on the way),
// joined only in English text (most of its words in the list: "han som" in Swedish is no "hansom"),
// and only when neither half is an English word and the whole is one.
const isEnglish = (text) => {
  const words = String(text).toLowerCase().match(/[a-z]+/g) || [];
  if (words.length < 30) return false;
  const w = englishWords();
  return words.filter((x) => w.has(x)).length / words.length > 0.75; // English books score ~0.85–0.99, Swedish ~0.45
};
// short French/Spanish/Italian/German words quoted inside English books: "de mon" and "tu ne" are no "demon" and "tune"
const FOREIGN = new Set('de du des le la les un une tu ne mon ma mes ton ta se si il el lo al del por con che di da der die das und zu im au aux et en est je me te pas qui que sur ce cette nous vous ils elle'.split(' '));
const joinSplitWords = (t) => t.replace(/(?<![\p{L}\p{N}'’-])([a-z]{2,}) (?=([a-z]{2,})(?![\p{L}\p{N}'’-]))/gu, (m, a, b) => {
  const w = englishWords();
  return !w.has(a) && !w.has(b) && !FOREIGN.has(a) && !FOREIGN.has(b) && w.has(a + b) ? a : m;
});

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
// `next` is the first character after this text (past inline tags; '' at the end of a paragraph).
function curl(text, prev, next = '') {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const before = i ? text[i - 1] : prev;
    // a quote right after a dash that ends the line or meets a space closes: 'as a matter of fact--"' is ”
    const follows = i + 1 < text.length ? text[i + 1] : next;
    const closes = before && /[—–-]/.test(before) && (!follows || /\s/.test(follows));
    if (c === '"') out += (!before || OPENERS.test(before)) && !closes ? '“' : '”';
    else if (c === '\'') {
      const after = text.slice(i + 1, i + 8);
      if (/[\p{L}\p{N}]/u.test(before || '') && /^[\p{L}]/u.test(after)) out += '’';
      else if ((!before || OPENERS.test(before)) && !closes) out += ELISION.test(after) ? '’' : '‘';
      else out += '’';
    } else out += c;
  }
  return out;
}

// The first character of text after parts[i], looking past inline tags; '' when a block ends first.
function nextChar(parts, i) {
  for (let j = i + 1; j < parts.length; j++) {
    if (j % 2) { if (BLOCK_OPEN.test(parts[j]) || /^<br\b/i.test(parts[j]) || /^<\/(p|div|h[1-6]|li|blockquote|dd|dt|td|th)>/i.test(parts[j])) return ''; continue; }
    if (parts[j]) return parts[j].replace(/^&(?:nbsp|#160|#x0*a0);/i, ' ')[0];
  }
  return '';
}

export function cleanChapter(html, { label = '', typeset = null, source = null } = {}) {
  let s = String(html || '');
  const set = typeset ?? isTypeset(s, source);
  const parts = s.split(/(<!--[\s\S]*?-->|<[^>]*>)/);

  // Quotes: any straight quote left in an import gets curled from its context, also the strays in a file that
  // curls most of them (a typeset file is left alone).
  let straight = 0, curly = 0;
  if (!set) {
    for (let i = 0; i < parts.length; i += 2) {
      const t = parts[i].replace(/&quot;|&#0?39;|&apos;/g, '"');
      straight += (t.match(/["']/g) || []).length;
      curly += (t.match(/[‘’“”]/g) || []).length;
    }
  }
  const curlQuotes = !set && straight > 0;
  const english = !set && isEnglish(textOf(s));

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
        .replace(new RegExp(`([(\\[])${SPACE}+`, 'g'), '$1')
        // "weekend— the": a space after a dash but none before it is a leftover from the import
        .replace(/(?<=[\p{L},;])— (?=\p{Ll})/gu, '—')
        // spaced ellipses (". . .") stay in one piece and with the word before them
        .replace(/(?:(?<=[\p{L}\p{N},;:!?’”)]) )?\.(?: \.){2,}/gu, (m) => m.replace(/ /g, '\u00a0'));
      if (english) t = joinSplitWords(t);
      if (curlQuotes) t = curl(t.replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, '\''), prev, nextChar(parts, i));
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
    items.push({ start: m.index, end: m.index + m[0].length, kind, text, tag: m[1], open: m[0].slice(0, m[0].indexOf('>') + 1),
      lead: /^\s*(?:<a\b[^>]*>\s*<\/a>\s*)*(?:<(?:span|a|i|em)\b[^>]*>\s*){0,3}(?:<(?:b|strong)\b|<span\b[^>]*(?:font-weight:\s*(?:bold|[6-9]00)|class="[^"]*\bbold\b))/i.test(inner),
      lines: /<br\b/i.test(inner), anchors: (inner.match(/<a\b(?![^>]*\bhref)[^>]*>\s*<\/a>/gi) || []).join('') });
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
  // A bare number as the chapter's last line is the printed page number a conversion kept ("…of success." / "525").
  const last = items.findLast((x) => x.kind !== 'empty');
  // (Only after running text: in a contents page of bare numbers the last one is a chapter.)
  const beforeLast = last && items.slice(0, items.indexOf(last)).findLast((x) => x.kind !== 'empty');
  if (last && last !== first && last.kind === 'text' && /^\d{1,4}$/.test(last.text) && texts > 3
    && beforeLast?.kind === 'text' && beforeLast.text.length >= 60) edits.push([last.start, last.end, '']);
  let lastBreak = -1;
  items.forEach((x, i) => {
    if (x.kind === 'break') { edits.push([x.start, x.end, '<hr/>']); lastBreak = i; return; }
    if (x.kind !== 'empty') return;
    if (spacing) { edits.push([x.start, x.end, '']); return; }
    let a = i - 1; while (a >= 0 && items[a].kind === 'empty') a--;
    let b = i + 1; while (b < items.length && items[b].kind === 'empty') b++;
    // Only between two lines of running text: a byline, a subtitle or a centred line before the gap is a title block
    // with spacing under it (The Bell Jar's foreword: "by Frances McCullough", then an empty line), not a scene break.
    const body = (x) => x?.kind === 'text' && !/text-align:\s*(center|right)/i.test(x.open) && (x.text.length >= 100 || /[.!?…:;"”’)\]]$/.test(x.text));
    // Non-fiction sets its parts apart with a blank line, not a scene break: a paragraph that opens with a short
    // "Label:" or a run-in head ("The Bargain Demon. …") or an all-caps source line ("FABLES, AESOP …") marks a
    // section, not a pause in a story.
    const labelled = (x) => /^[A-Z][A-Za-z’' ]{0,24}:\s/.test(x.text) || /^(?:[A-Z][a-z’'-]+ ){1,4}[A-Z][a-z’'-]+\.\s/.test(x.text);
    const shouty = (x) => { const l = x.text.replace(/[^A-Za-z]/g, ''); return l.length >= 8 && x.text.length < 240 && (l.match(/[A-Z]/g) || []).length / l.length > 0.7; };
    const between = body(items[a]) && body(items[b]) && lastBreak < a;
    // A gap before a bold lead-in ("Find the Helpless Child. Most weaknesses…"), after a line that introduces
    // something ("keep these principles in mind:") or after lines of verse / an epigraph spaces out sections:
    // a blank line, no ornament.
    if (between && (items[b].lead || items[a].lines || /:$/.test(items[a].text) || labelled(items[a]) || labelled(items[b]) || shouty(items[b]))) { lastBreak = i; edits.push([x.start, x.end, '<p data-gap=""></p>']); }
    else if (between) { lastBreak = i; edits.push([x.start, x.end, '<hr/>']); } else edits.push([x.start, x.end, '']);
  });
  for (const [a, b, r] of edits.sort((x, y) => y[0] - x[0])) s = s.slice(0, a) + r + s.slice(b);
  return s;
}
