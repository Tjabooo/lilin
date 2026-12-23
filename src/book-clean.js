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
// - a heading holding a number and a name on two lines ("CHAPTER I.<br>Down the Rabbit-Hole") → two headings; the
//   lines of an EPUB 3 <hgroup> → headings; a "CHAPTER TWO" paragraph in the middle of a file → <h2>
// - the speaker in a play ("<p>NORA.<br>…") is marked (data-speech / data-who), so the reader sets it as a script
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
// "mate- rial" → "material", "three- story" → "three-story": a line-end hyphen the import kept, with a space after it.
// ("first- and third-class" is meant, and so is a dash typed as one: "the man- he was")
const AFTER_HYPHEN = new Set('and or to nor but as is in the of through than then that this they them there their when where which while who with was were not have had his her him she you your from into after before because what will would could should'.split(' '));
// A file that types all its dashes that way ("the subject- everything from newspaper columns") gets dashes.
const HYPHEN_DASH = new RegExp(`\\p{L}- (?:${[...AFTER_HYPHEN].filter((x) => !/^(?:and|or|to|nor|but|through)$/.test(x)).join('|')})\\b`, 'gu');
const joinHyphens = (t, dashes) => t.replace(/(?<![\p{L}’'-])(\p{L}{2,})- (\p{Ll}{2,})(?![\p{L}’'])/gu, (m, a, b) => {
  const w = englishWords(), x = a.toLowerCase();
  if (dashes) return w.has(x + b) && !(w.has(x) && w.has(b)) ? a + b : /^(?:and|or|to)$/.test(b) ? m : `${a}—${b}`;
  if (AFTER_HYPHEN.has(b)) return m;
  return w.has(x + b) ? a + b : w.has(x) && w.has(b) ? `${a}-${b}` : m;
});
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

// Words no paragraph ends on (English, and the commonest Swedish, German, French and Spanish ones).
const HANGS = /(?:^|[\s“‘(])(?:the|an?|of|to|by|and|or|but|nor|which|that|with|in|into|for|from|their|his|her|my|your|our|its|as|at|who|whose|how|was|were|is|are|has|had|have|been|be|than|if|because|when|while|very|each|every|he|she|it|they|we|i|not|no|so|this|these|those|would|could|should|will|can|may|might|must|did|do|does|och|att|som|en|ett|den|på|av|med|till|för|der|die|das|und|de|la|le|les|et|que|el|los|las|una?)$/iu;

// A chapter number in words or figures, on its own: "12", "XIV.", "CHAPTER ONE", "Part the Second", "Kapitel 3".
const NUM_WORD = String.raw`(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:the\s+)?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last))`;
const CHAPTER_WORDS = String.raw`(?:chapter|part|book|kapitel|chapitre|cap[ií]tulo|capitolo|hoofdstuk)`;
const NUMBER_LINE = new RegExp(String.raw`^(?:(?:${CHAPTER_WORDS}\s+)?(?:\d{1,3}|[ivxlcdm]{1,7})\.?|(?:chapter|part|book)\s+${NUM_WORD}\.?)$`, 'i');
const CHAPTER_LINE = new RegExp(String.raw`^(?:chapter|kapitel|chapitre|cap[ií]tulo|capitolo|hoofdstuk)\s+(?:\d{1,3}|[ivxlcdm]{1,7}|${NUM_WORD})\.?$`, 'i');
const balanced = (x) => { const open = []; for (const m of x.matchAll(/<(\/?)([a-z][\w:-]*)\b[^>]*?(\/?)>/gi)) { const t = m[2].toLowerCase(); if (m[3] || /^(?:br|img|hr|wbr)$/.test(t)) continue; if (!m[1]) open.push(t); else if (open.pop() !== t) return false; } return !open.length; };

// "<h2>CHAPTER I.<br/><br/>TO DELIVER YOU FROM…</h2>" → the number and the name as two headings, and the lines under
// a heading in an <hgroup> ("I" / "Of the Nature of Flatland") → headings of their own. No words change.
function splitHeadings(s) {
  return s.replace(/<(h[1-4])\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi, (all, tag, attrs, inner) => {
    const br = /(?:\s*<br\b[^>]*>\s*)+/i.exec(inner);
    if (!br) return all;
    const head = inner.slice(0, br.index), rest = inner.slice(br.index + br[0].length);
    if (!NUMBER_LINE.test(textOf(head)) || !/\p{L}{2}/u.test(textOf(rest)) || !balanced(head) || !balanced(rest)) return all;
    return `<${tag}${attrs}>${head}</${tag}><${tag}${attrs.replace(/\sid\s*=\s*(?:"[^"]*"|'[^']*')/i, '')}>${rest}</${tag}>`;
  }).replace(/<hgroup\b[^>]*>([\s\S]*?)<\/hgroup\s*>/gi, (all, inner) => {
    const level = Number(/<h([1-6])\b/i.exec(inner)?.[1]) || 0;
    if (!level) return all;
    const tag = `h${Math.min(6, level + 1)}`;
    return inner.replace(/<p\b([^>]*)>([\s\S]*?)<\/p\s*>/gi, `<${tag}$1>$2</${tag}>`);
  });
}

// A play set as "<p>NORA.<br/>[smiling] I believe you do…</p>": the name goes in a marked span and its paragraph is
// marked, when the chapter has at least four such speeches and a name comes back. The words stay as they are.
const SPEAKER = /^((?:\s|<a\b[^>]*>\s*<\/a>|<(?:b|strong|i|em|span|small)\b[^>]*>)*)([^<>]{2,60}?)((?:<\/?(?:b|strong|i|em|span|small)\b[^>]*>|\s|[([][^<>()[\]]{1,60}[)\]]|[.,:])*)<br\b[^>]*>/i;
function markSpeakers(s) {
  const found = [];
  for (const m of s.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p\s*>/gi)) {
    if (/text-align/i.test(m[1])) continue;
    const at = SPEAKER.exec(m[2]);
    if (!at || !textOf(m[2].slice(at[0].length))) continue;
    // the name in capitals, a direction after it in brackets allowed: "MEPHISTOPHELES (zu Faust)."
    const name = textOf(at[2]).replace(/\s*[([][^)\]]*[)\]]?/g, '').replace(/[.:,—\s]+$/, '');
    const letters = name.replace(/[^\p{L}]/gu, '');
    if (letters.length < 2 || letters !== letters.toUpperCase() || letters === letters.toLowerCase() || name.length > 40 || !balanced(at[0])) continue;
    found.push({ m, at, name });
  }
  const times = new Map();
  for (const f of found) times.set(f.name, (times.get(f.name) || 0) + 1);
  if (found.length < 4 || Math.max(...times.values()) < 2 || times.size > found.length * 0.75) return s;
  const out = []; let last = 0;
  for (const { m, at } of found) {
    const body = m.index + m[0].indexOf('>') + 1, name = at[0].slice(0, at[0].search(/<br\b[^>]*>$/i));
    out.push(s.slice(last, m.index), `<p${m[1]} data-speech="">`, `<span data-who="">${name}</span><br/>`);
    last = body + at[0].length;
  }
  return out.join('') + s.slice(last);
}

// Text set in <div>s instead of paragraphs. Two shapes:
// - every line of a poem in its own, with an empty one between all lines and two or more between stanzas (Emily
//   Dickinson at Gutenberg): the single empty ones go, the longer runs become one blank line
// - prose, one per paragraph (It): they become real paragraphs, so indents, breaks and text size work on them
const LEAF_DIV = /<div\b([^>]*)>((?:(?!<\/?(?:div|p|h[1-6]|ul|ol|li|dl|table|tr|td|blockquote|figure|section|article|aside|hr|pre|img|svg|image)\b)[\s\S])*?)<\/div\s*>/gi;
const BLANK_RUN = /(?:<div\b[^>]*>(?:\s|&nbsp;|&#160;|<br\b[^>]*>|<a\b(?![^>]*\bhref)[^>]*>\s*<\/a>)*<\/div\s*>\s*)+/gi;
const ANCHORS = /<a\b(?![^>]*\bhref)[^>]*\b(?:id|name)\s*=[^>]*>\s*<\/a>/gi;
// (or one <blockquote> per paragraph, a converter's idea of an indent: One Hundred Years of Solitude)
const LEAF_QUOTE = new RegExp(LEAF_DIV.source.replace('<div\\b(', '<blockquote\\b(').replace('<\\/div\\s*>', '<\\/blockquote\\s*>'), 'gi');
function divText(s) {
  const quotes = [...s.matchAll(LEAF_QUOTE)].map((m) => textOf(m[2]).length).filter(Boolean);
  if (quotes.length >= 8 && quotes.reduce((a, b) => a + b, 0) >= textOf(s).length * 0.4) s = s.replace(LEAF_QUOTE, (all, attrs, inner) => `<p${attrs}>${inner.trim()}</p>`);
  const lens = [...s.matchAll(LEAF_DIV)].map((m) => textOf(m[2]).length).filter(Boolean).sort((a, b) => a - b);
  if (lens.length < 5) return s;
  const blanks = [...s.matchAll(BLANK_RUN)].map((m) => (m[0].match(/<div\b/gi) || []).length);
  const single = blanks.filter((n) => n === 1).length;
  if (single >= 5 && single >= lens.length / 3) {
    s = s.replace(BLANK_RUN, (run, at) => {
      const keep = (run.match(ANCHORS) || []).join('');
      const edge = /(?:<hr\b[^>]*>|<\/h[1-6]>|<\/p>|<div\b[^>]*>|^)\s*$/i.test(s.slice(Math.max(0, at - 200), at)) || /^\s*(?:<hr\b|<h[1-6]\b|<p\b|<\/div>|$)/i.test(s.slice(at + run.length, at + run.length + 20));
      return `${keep ? `<div>${keep}</div>` : ''}${(run.match(/<div\b/gi) || []).length > 1 && !edge ? '<p data-gap=""></p>' : ''}`;
    });
  }
  if (lens[lens.length >> 1] < 50 || lens.reduce((a, b) => a + b, 0) < textOf(s).length * 0.5) return s;
  return s.replace(LEAF_DIV, (all, attrs, inner) => (textOf(inner) || !/<a\b/i.test(inner) ? `<p${attrs}>${textOf(inner) ? inner.trim() : ''}</p>` : all));
}

// Sections numbered on lines of their own ("XXXI." over a poem, "2" between two scenes) → <h3>, when at least three
// of them count on by one. Printed page numbers count on too, but they cut sentences in two: the text before a section
// ends a sentence (or a line of verse).
const romanValue = (r) => { const v = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }; const a = [...r.toLowerCase()].map((c) => v[c]); return a.reduce((n, x, i) => n + (a[i + 1] > x ? -x : x), 0); };
function sectionNumbers(s) {
  const found = [...s.matchAll(/<(p|div)\b([^>]*)>((?:\s|&nbsp;|<(?:b|strong|i|em|span|a)\b[^>]*>|<\/a>)*)(\d{1,3}|[IVXLC]{1,8})(\.?)((?:\s|&nbsp;|<\/(?:b|strong|i|em|span|a)>)*)<\/\1\s*>/g)]
    .filter((m) => !/\bhref/i.test(m[3]) && balanced(m[3] + m[6]))
    .map((m) => ({ m, n: /\d/.test(m[4]) ? Number(m[4]) : romanValue(m[4]), roman: !/\d/.test(m[4]), before: textOf(s.slice(Math.max(0, m.index - 400), m.index).replace(/^[^<>]*>/, '')) }));
  const good = new Set();
  for (let i = 0; i < found.length;) {
    let j = i; while (j + 1 < found.length && found[j + 1].n === found[j].n + 1 && found[j + 1].roman === found[i].roman) j++;
    const run = found.slice(i, j + 1);
    // something stands between them (not a list of bare numbers), and the sections begin at one or are Roman
    const apart = run.every((f, k) => !k || textOf(s.slice(run[k - 1].m.index + run[k - 1].m[0].length, f.m.index)).length >= 20);
    const ended = run.filter((f) => !f.before || /[.!?…"”’)\]:;—–*-]$/.test(f.before)).length;
    // (or they go on from the file before, 20, 21, 22, each a chapter's length from the next and none cutting a sentence)
    const long = run.length >= 3 && ended === run.length && run.every((f, k) => !k || f.m.index - run[k - 1].m.index >= 3000);
    if (run.length >= 3 && apart && (long || run[0].roman || (run[0].n <= 2 && ended >= run.length * 0.9))) for (const f of run) good.add(f.m.index);
    i = j + 1;
  }
  if (!good.size) return s;
  return s.replace(/<(p|div)\b([^>]*)>((?:(?!<\/?(?:p|div)\b)[\s\S])*?)<\/\1\s*>/g, (all, tag, attrs, inner, at) => (good.has(at) ? `<h3${attrs}>${inner.trim()}</h3>` : all));
}

// Chinese and Japanese text wrapped in the file: a line break between two characters is no space ("屍 骸"), and a line
// opening with an ideographic space inside one long paragraph starts a new one.
const CJK = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々、。，！？：；「」『』（）《》…—“”`;
const CJK_LINE = new RegExp(`(?<=[${CJK}])[ \\t]*\\r?\\n[ \\t]*(?=[${CJK}])`, 'gu');
function cjkLines(s) {
  if ((s.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu) || []).length < 60) return s;
  return s.replace(/<p\b([^>]*)>((?:(?!<\/?p\b)[\s\S])*?)<\/p\s*>/gi, (all, attrs, inner) => {
    const parts = inner.split(/\r?\n(?=[ \t]*\u3000)/);
    if (parts.length < 2 || !parts.every(balanced)) return all;
    return parts.map((x, i) => `<p${i ? attrs.replace(/\sid\s*=\s*(?:"[^"]*"|'[^']*')/i, '') : attrs}>${x}</p>`).join('');
  }).replace(/>[^<]*</g, (t) => t.replace(CJK_LINE, ''));
}

// Verse kept in <pre> (older Gutenberg files) gets real quotes and dashes too; code, tables and diagrams don't.
const curlVerse = (s) => s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (all, inner) => {
  const t = textOf(inner);
  if (!/["']|--|&quot;|&#0?39;/.test(inner) || /[{}$|+_\\]|\s=\s|[-=]{4,}|&[lg]t;/.test(inner.replace(/<[^>]*>/g, '')) || !/\p{L}{2}/u.test(t)
    || inner.split('\n').filter((l) => /\S {3,}\S/.test(l.replace(/<[^>]*>/g, ''))).length > 1) return all;
  const open = all.slice(0, all.indexOf('>') + 1);
  let prev = ' ';
  const parts = inner.split(/(<[^>]*>)/);
  return `${open}${parts.map((x, i) => {
    if (i % 2 || !x) return x;
    const y = curl(x.replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, '\'').replace(/(?<!-)-{2,3}(?!-)/g, '—'), prev, nextChar(parts, i));
    prev = y.slice(-1) || prev;
    return y;
  }).join('')}</pre>`;
});

// What a scanner misreads in an otherwise good copy: "rn" for "m" and the other way round, "I’" as "P", an apostrophe
// as a bracket nothing opened. Only words that can't be meant as they stand; everything else stays as printed.
const MISREAD = [
  [/(?<=\b(?:the|this|that|one|each|every|street|far|near) )comer(?=s? (?:of|and|where|by|to|table|shop|store|seat|room)\b)/g, 'corner'],
  [/\bbummed(?= (?:alive|down|to (?:the ground|death|ashes)|at the stake)\b)/g, 'burned'],
  [/\bcorning(?= (?:back|down|from|home|in|into|on|out|over|to|up)\b)/g, 'coming'], [/\blirnb(?=s?\b)/g, 'limb'],
  [/\bretum(?=(?:s|ed|ing)?\b)/g, 'return'], [/\btum(?=(?:ed|ing)\b)/g, 'turn'],
  [/(?<![\d.:]\s?)\b[PF](?=(?:m|ve|ll) [a-z])/g, 'I’'], [/\bt(?:ii|li)e\b/g, 'the'],
];
function misread(html) {
  return html.replace(/<p\b[^>]*>[\s\S]*?<\/p>/gi, (para) => {
    const opens = (c) => para.includes(c);
    return para.replace(/(<[^>]*>)|([^<]+)/g, (m, tag, t) => {
      if (tag) return tag;
      for (const [re, to] of MISREAD) t = t.replace(re, to);
      if (!opens('{')) t = t.replace(/(?<=\p{L})\}(?= \p{L}|\p{Ll})/gu, '’');
      if (!opens('(')) t = t.replace(/(?<=\p{Ll}s)\)(?= \p{Lu}\p{Ll})/gu, '’'); // "the Ladies) Day staff"
      return t;
    });
  });
}

// The text blocks of a chapter in order, for the passes below.
const BLOCKS = /<(p|h[1-6]|div)\b([^>]*)>((?:(?!<\/?(?:p|div|h[1-6]|table|ul|ol|li|blockquote|figure|img|svg|image)\b)[\s\S])*?)<\/\1\s*>/gi;
const blocksOf = (s) => [...s.matchAll(BLOCKS)].map((m) => ({ at: m.index, end: m.index + m[0].length, tag: m[1].toLowerCase(), attrs: m[2], inner: m[3], text: textOf(m[3]) })).filter((x) => x.text);
const midEnd = (t) => /[\p{L},;]$/u.test(t);

// Running text a converter took for headings: a line of a Chinese story in <h5> ("“列傳”麼，"), or the second half of a
// sentence ("…had gone to the" / <h4>"window and looked out"</h4>). They are paragraphs again (and join up below).
function falseHeads(s) {
  const heads = [...s.matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]\s*>/gi)];
  if (!heads.length) return s;
  const many = heads.length >= 8;
  return s.replace(/<(h[1-6])\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi, (all, tag, attrs, inner, at) => {
    const t = textOf(inner);
    let text = false;
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2}/u.test(t)) text = (t.length >= 18 && /[，。；！？]/.test(t.slice(0, -1))) || (many && (t.length >= 22 || /[，、；]$/.test(t)));
    else if (/^\p{Ll}/u.test(t) && t.length >= 25 && !/<\/h[1-6]\s*>\s*$/i.test(s.slice(Math.max(0, at - 60), at))) { const before = textOf(s.slice(Math.max(0, at - 600), at).replace(/^[^<>]*>/, '')); text = before.length >= 60 && midEnd(before); }
    return text ? `<p${attrs}>${inner}</p>` : all;
  });
}

// What stood at the top or foot of every printed page and came along in a conversion: the book's name ("BELOVED") again
// and again in the middle of the story, and the page numbers (7, 15, 21 …). Told from real lines by what they do: they
// cut sentences in two. They go, and the sentence closes again.
function pageFurniture(s) {
  const all = blocksOf(s);
  if (all.length < 8) return s;
  // (a page can have both, "THE OLD MILL" and "7": look past the other one)
  const loose = (x) => Boolean(x) && (/^\d{1,4}$/.test(x.text) || (x.text.length <= 60 && /\p{L}{3}/u.test(x.text) && x.text === x.text.toUpperCase() && x.text !== x.text.toLowerCase()));
  const cuts = (i) => { let p = i - 1, n = i + 1; while (loose(all[p])) p--; while (loose(all[n])) n++; const a = all[p], b = all[n]; return Boolean(a && b && a.text.length >= 40 && midEnd(a.text) && /^\p{Ll}/u.test(b.text)); };
  const drop = new Set();
  const lines = new Map();
  all.forEach((x, i) => { if (x.text.length <= 60 && /\p{L}{3}/u.test(x.text) && x.text === x.text.toUpperCase() && x.text !== x.text.toLowerCase()) { const k = x.text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); lines.set(k, [...(lines.get(k) || []), i]); } });
  for (const at of lines.values()) if (at.length >= 3 && at.filter(cuts).length >= Math.max(1, at.length * 0.15)) for (const i of at) if (i) drop.add(i);
  // bare numbers that count up, about as far apart as pages are
  const nums = all.map((x, i) => ({ i, n: /^\d{1,4}$/.test(x.text) ? Number(x.text) : 0 })).filter((x) => x.n);
  const steps = nums.slice(1).map((x, k) => ({ by: x.n - nums[k].n, chars: all.slice(nums[k].i + 1, x.i).reduce((t, y) => t + y.text.length, 0) }));
  const paged = steps.filter((x) => x.by > 0 && x.chars / x.by >= 500 && x.chars / x.by <= 5000).length;
  const cutting = nums.filter((x) => cuts(x.i)).length;
  if (nums.length >= 3 && paged >= steps.length * 0.7 && (cutting >= Math.max(1, nums.length * 0.15) || (drop.size && steps.some((x) => x.by > 1)))) for (const x of nums) drop.add(x.i);
  if (!drop.size) return s;
  const out = []; let last = 0;
  for (let i = 0; i < all.length; i++) {
    if (!drop.has(i)) continue;
    let j = i; while (drop.has(j + 1)) j++;
    const a = all[i - 1], b = all[j + 1], keep = (x) => (x.match(ANCHORS) || []).join('');
    const anchors = all.slice(i, j + 1).map((x) => keep(x.inner)).join('');
    // only empty markup between them: the two halves become one paragraph
    if (a && b && a.tag === 'p' && b.tag === 'p' && a.at >= last && a.text.length >= 40 && midEnd(a.text) && /^\p{Ll}/u.test(b.text) && a.attrs.replace(/\sid="[^"]*"/, '') === b.attrs.replace(/\sid="[^"]*"/, '')
      && !/<(?!\/?(?:p|span|b|strong|i|em|a|h[1-6])\b)/i.test(s.slice(a.end, b.at))) {
      const w = englishWords(), x = a.text.match(/(\p{L}+)$/u)?.[1], y = b.text.match(/^(\p{L}+)/u)?.[1];
      const word = x && y && !w.has(x.toLowerCase()) && w.has((x + y).toLowerCase());
      out.push(s.slice(last, a.end - (s.slice(a.at, a.end).match(/<\/p\s*>$/i)?.[0].length || 0)), word ? '' : ' ', anchors);
      last = b.at + s.slice(b.at).indexOf('>') + 1;
    } else { out.push(s.slice(last, all[i].at), anchors && `<p>${anchors}</p>`); for (let k = i; k < j; k++) out.push(s.slice(all[k].end, all[k + 1].at)); last = all[j].end; }
    i = j;
  }
  return out.join('') + s.slice(last);
}

// Running text left outside any paragraph, between two of them, becomes one: it had no indent and no text size of its own.
const looseText = (s) => s.replace(/(<\/p>)\s*((?:[^<>]|<\/?(?:a|b|i|em|strong|span|small|sup|sub|cite|q|u)\b[^>]*>)+)(?=<p\b)/gi, (all, end, inner) => (
  textOf(inner).length >= 40 && balanced(inner) ? `${end}<p>${inner.trim()}</p>` : all));

// Project Gutenberg's stand-ins for pictures the file leaves out: "[Illustration]" says nothing here; "[Illustration:
// Fig. 1.]" keeps its caption, set like one.
const pictureNotes = (s) => (!/\[Illustration/i.test(s) ? s : s.replace(/<(p|div)\b([^>]*)>((?:(?!<\/?(?:p|div|table|img|svg)\b)[\s\S])*?)<\/\1\s*>/gi, (all, tag, attrs, inner) => {
  const m = /^((?:\s|<[^>]*>)*)\[Illustration(?::\s*([\s\S]*?))?\]((?:\s|<[^>]*>)*)$/i.exec(inner);
  if (!m || (m[2] || '').includes('[')) return all;
  if (!m[2] || !textOf(m[2])) return (inner.match(ANCHORS) || []).join('');
  return `<p style="text-align: center; font-style: italic">${m[1]}${m[2].trim()}${m[3]}</p>`;
}));

export function cleanChapter(html, { label = '', typeset = null, source = null, scan = null } = {}) {
  // Hundreds of spaces in a row say no more than a few do, and the patterns below look at each run many times over
  // (8 000 of them held the server for ten seconds). Ordinary files have no run this long, <pre> included.
  let s = String(html || '').replace(/\s{200,}/g, (run) => (run.includes('\n') ? '\n' : ' '));
  const set = typeset ?? isTypeset(s, source);
  // Plain-text headings ("The Commentators" with a row of dashes or equals under it, in the same paragraph or the
  // next one) become headings; a paragraph that is only a row of dashes is a rule.
  // (only real words: not a line of an ASCII diagram, "Job----->|Income |")
  const words = (t) => /\p{L}{2}/u.test(t) && !/[|+]|[-=_]{2}|&[lg]t;/.test(t);
  const UNDER = String.raw`(?:\s|&nbsp;|&#160;|<br\s*\/?>)*`;
  s = s
    .replace(new RegExp(`<p\\b([^>]*)>${UNDER}([^<>]{1,80}?)${UNDER}([-=])\\3{3,}${UNDER}</p>`, 'gi'),
      (m, at, text) => (words(text) ? `<h3${at}>${text.trim()}</h3>` : m))
    .replace(new RegExp(`<p\\b([^>]*)>${UNDER}([^<>]{1,80}?)${UNDER}</p>(\\s*(?:<br\\s*/?>\\s*)*)<p\\b[^>]*>${UNDER}([-=])\\4{3,}${UNDER}</p>`, 'gi'),
      (m, at, text) => {
        const len = m.match(/([-=])\1{3,}/)[0].length, t = text.trim();
        return words(t) && Math.abs(len - t.length) <= Math.max(3, t.length * 0.3) ? `<h3${at}>${t}</h3>` : m;
      })
    .replace(new RegExp(`<p\\b[^>]*>${UNDER}(?:([-=_*])\\1{7,}|[_—–]{4,})${UNDER}</p>`, 'gi'), '<hr/>');
  s = splitHeadings(s);
  if (!set) s = misread(s);
  if (!set) s = pictureNotes(pageFurniture(falseHeads(s)));
  if (!set) s = looseText(s);
  if (!set) s = curlVerse(markSpeakers(sectionNumbers(divText(cjkLines(s)))));
  // a box of nothing but line breaks (Gutenberg's space between two chapters): headings bring their own room
  if (!set) s = s.replace(/<div\b[^>]*>\s*(?:<br\b[^>]*>\s*){2,}<\/div\s*>/gi, '');
  // A scene break in a box of its own ("<div>* * *</div>", "<div>•••</div>") is one like the paragraph below.
  s = s.replace(/<div\b[^>]*>(?:\s|<(?:span|b|strong|i|em)\b[^>]*>)*((?:[*∗•·⁂✻❦]\s*){1,9})(?:\s|<\/(?:span|b|strong|i|em)>)*<\/div\s*>/gi,
    (all, marks) => (/[⁂✻❦]/.test(marks) || marks.replace(/\s/g, '').length >= 3 ? '<hr/>' : all));
  // A side margin on (nearly) every paragraph is the file's page margin, not an indent ("margin-left: 1em;
  // margin-right: 1em" on all of Harry Potter): the reader has margins of its own, so on a phone it only narrowed the
  // text. A typeface on (nearly) every paragraph is the file's body font (a Word conversion's Calibri, now "sans"):
  // it would override the font picked in Text. Either goes from those paragraphs; one only some paragraphs have (a
  // quotation's margin, a letter in a sans face) stays.
  for (const prop of [/margin-(?:left|right)/, /font-family/]) {
    // (paragraphs with something in them: Word's "<p></p>" leftovers don't count)
    const ps = [...s.matchAll(/<p\b[^>]*>(?!\s*<\/p>)/gi)].map((m) => m[0]);
    const decl = new RegExp(`(?:^|;)\\s*(${prop.source})\\s*:\\s*[^;]+`, 'gi');
    const key = (tag) => (tag.match(/\bstyle="([^"]*)"/i)?.[1].match(decl) || []).map((d) => d.replace(/^;/, '').replace(/\s+/g, '')).sort().join(';');
    const count = new Map();
    for (const t of ps) { const k = key(t); if (k) count.set(k, (count.get(k) || 0) + 1); }
    const [top, n] = [...count].sort((a, b) => b[1] - a[1])[0] || [];
    if (!top || n < 5 || n < ps.length * 0.6 || /margin-(?:left|right):-/.test(top)) continue;
    s = s.replace(/<p\b[^>]*>/gi, (t) => (key(t) === top ? t.replace(/\s*\bstyle="([^"]*)"/i, (m, st) => {
      const rest = st.split(';').map((d) => d.trim()).filter((d) => d && !new RegExp(`^(?:${prop.source})\\s*:`, 'i').test(d)).join('; ');
      return rest ? ` style="${rest}"` : '';
    }) : t));
  }
  const english = !set && isEnglish(textOf(s));
  // A drop cap a PDF conversion cut off its word: "M⏎    r. and Mrs. Dursley", "H⏎ arry". The letter is joined back
  // when a line break sits between it and the rest at the start of a paragraph; A, I and O are words of their own,
  // so "A⏎ s" / "I⏎ t" join only when the halves make a word and the rest isn't one (or is one letter); a capital
  // rest ("B⏎ OOM") joins when the whole is a word.
  if (english) {
    const w = englishWords();
    s = s.replace(/(<p\b[^>]*>(?:\s|&nbsp;|&#160;)*(?:<(?:span|b|strong|big|font)\b[^>]*>)?)([A-Z])((?:<\/(?:span|b|strong|big|font)>)?)[ \t\u00a0]*\r?\n\s*(?=([A-Za-z]+))/g,
      (m, open, cap, close, rest) => {
        const whole = w.has((cap + rest).toLowerCase());
        const ok = /^[A-Z]+$/.test(rest) ? whole && rest.length > 1 : /^[a-z]+$/.test(rest) && (!/[AIO]/.test(cap) || (whole && (rest.length === 1 || !w.has(rest))));
        return ok ? `${open}${cap}${close}` : m;
      });
  }
  const dashed = english ? (s.match(HYPHEN_DASH) || []).length : 0, hyphenDashes = dashed > 0 && dashed >= (s.match(/\p{L}- \p{Ll}/gu) || []).length * 0.25;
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
    // "--" is never right in running text, typeset file or not (a typeset one just doesn't have any)
    t = t.replace(/(?<!-)-{2,3}(?!-)/g, '—');
    if (!set) {
      t = t
        .replace(new RegExp(`${SPACE}+([)\\]])`, 'g'), '$1')
        .replace(new RegExp(`([(\\[])${SPACE}+`, 'g'), '$1')
        // a plain space next to a no-break one ("those &nbsp;Cunninghams"): one plain space (the pair started the
        // next line with a stray indent)
        .replace(/(?:[ \t\r\n]+(?:&nbsp;|&#160;|\u00a0)|(?:&nbsp;|&#160;|\u00a0)+[ \t\r\n])(?:[ \t\r\n]|&nbsp;|&#160;|\u00a0)*/g, ' ')
        // "weekend— the": a space after a dash but none before it is a leftover from the import
        .replace(/(?<=[\p{L},;])— (?=\p{Ll})/gu, '—')
        .replace(/^— (?=\p{Ll})/u, /\p{L}/u.test(prev) ? '—' : '— ')
        // spaced ellipses (". . .") stay in one piece and with the word before them
        .replace(/(?:(?<=[\p{L}\p{N},;:!?’”)]) )?\.(?: \.){2,}/gu, (m) => m.replace(/ /g, '\u00a0'))
        // and so does a spaced "…" ("into the Orb … take your time"): it never starts a line
        .replace(/(?<=[\p{L}\p{N},;:!?’”)]) (?=…)/gu, '\u00a0')
        // a "?" or "!" set off after a dash or an ellipsis ("you will be — ?”") never starts a line either
        .replace(/(?<=[—…]) (?=[?!])/g, '\u00a0');
      // " - " between words is a dash; _so_ is how plain text wrote italics
      t = t.replace(/(?<=[\p{L},.!?’”)]) - (?=[\p{L}“‘(])/gu, ' – ')
        .replace(/(?<![\p{L}\p{N}_])_(\p{L}[^_<>\n]{0,80}?)\s?_(?![\p{L}\p{N}_])/gu, '<i>$1</i>');
      // "she —she hugged me": a dash is spaced on both sides or on none; "waist. ”": a closing quote stands by its word
      // (in English: Spanish sets " —dijo" and Swedish opens with ”)
      if (english) t = t.replace(/(?<=[\p{L},]) —(?=\p{L})/gu, '—').replace(/(?<=\p{L}[.,!?…]?)(?: |\u00a0|&nbsp;|&#160;)+(?=”(?:\s|&nbsp;|—|$))/gu, '').replace(/(?<=”—) (?=\p{L})/gu, '');
      if (english) t = joinHyphens(joinSplitWords(t), hyphenDashes)
        // "One -third"
        .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|half|self|well|ill|non|ex) -(?=\p{Ll}{3})/giu, '$1-')
        // "homeowners : they" lost its place: no space before a comma, a colon or a full stop (an ellipsis keeps its own)
        // (not a speck of dust read as a dot, "To . see", and not a ratio, "1st : 2nd")
        .replace(/(?<=(?<!\d)\p{L}{2}) (?=[,;:](?:\s(?!\d)|$)|[.!?](?:\s+[“‘"']?\p{Lu}|[”’]?\s*$))/gu, '')
        // "state’ s generosity", "It’ s real nice": a contraction split by a stray space
        .replace(/(?<=\p{L}[’'])(?:\s|&nbsp;|&#160;)+(?=(?:s|t|re|ll|ve|d|m)(?![\p{L}\p{N}]))/gu, '');
      // what a scanner misread (book-scan.js; scan knows the whole book)
      if (english && scan) t = scan.fix(t, prev, nextChar(parts, i));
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
    s = s.replace(/(<a\b(?![^>]*\bhref)[^>]*>\s*<\/a>)\s*(<(?:p|h[1-6]|li|blockquote)\b[^>]*>)/gi, '$2$1')
      // (a printed page's mark too: "</p><span id="page_2"></span><p>" kept the next paragraph from being one that follows another)
      .replace(/(<\/p>\s*)(<span\b[^>]*>\s*<\/span>)\s*(<p\b[^>]*>)/gi, '$1$3$2');
  }
  // A <br> between two blocks only adds a gap the reader doesn't want.
  s = s.replace(/(<\/?(?:div|p|h[1-6]|blockquote|section)\b[^>]*>)\s*(?:<br\b[^>]*>\s*)+(?=<(?:p|div|h[1-6]|blockquote)\b)/gi, '$1')
    // and so do line breaks before the chapter's first block (a converter's "<br/><br/><p>CHAPTER ONE</p>")
    .replace(/^(\s*)(?:<br\b[^>]*>\s*)+(?=<(?:p|div|h[1-6]|blockquote)\b)/i, '$1')
    // and a run of them after the last one (twenty, to push a picture down a printed page)
    .replace(/(<\/(?:p|div|h[1-6]|blockquote|table|ul|ol)>)\s*(?:<br\b[^>]*>\s*){2,}(?=<\/(?:div|td|section|blockquote)>|$)/gi, '$1');

  // A paragraph broken with <br> at every printed line ("held anybody off. It was just a nest<br>of those
  // Cunninghams…"): when most of its breaks fall mid-sentence it's prose, and the breaks become spaces. Verse keeps them.
  if (!set) s = s.replace(/<p\b([^>]*)>((?:(?!<\/p>)[\s\S])*?<br\b(?:(?!<\/p>)[\s\S])*?)<\/p>/gi, (all, attrs, inner) => {
    const segs = inner.split(/<br\b[^>]*>/i).map(textOf);
    if (segs.length < 3) return all;
    const breaks = segs.length - 1;
    let on = 0;
    for (let k = 0; k < breaks; k++) if (segs[k] && segs[k + 1] && !/[.!?…"”’)\]:;,*]$/.test(segs[k]) && /^\p{Ll}/u.test(segs[k + 1])) on++;
    const avg = segs.reduce((a, t) => a + t.length, 0) / segs.length;
    // prose set line by line has sentences ending mid-line ("…off. It was just a nest"); verse almost never does
    const inside = segs.filter((t) => /[.!?]["”’)]?\s+["“‘]?\p{Lu}/u.test(t)).length;
    // A centred one is a poem or a title block, unless it is a printed column set centred (The 48 Laws of Power's
    // "Image:" and "Authority:" boxes): a word cut across two of its lines ("this bril" / "liant light"), or five
    // lines or more that nearly all run on, with two sentences ending mid-line.
    const cutWord = (k) => { const a = segs[k].match(/(\p{Ll}{2,})$/u)?.[1], b = segs[k + 1].match(/^(\p{Ll}{2,})/u)?.[1]; const w = englishWords(); return a && b && !w.has(a) && !w.has(b) && w.has(a + b); };
    const cut = english && segs.slice(0, -1).some((x, k) => cutWord(k));
    if (/text-align:\s*(center|right)/i.test(attrs) && !cut && !(english && segs.length >= 5 && on >= breaks * 0.7 && inside >= 2)) return all;
    // (a narrow column has short lines, but nearly all of them run on, or a word runs over: "grati" / "tude is threadbare")
    if (on < breaks * 0.5 || avg < (cut ? 10 : on >= breaks * 0.7 ? 18 : 30) || inside < Math.max(1, segs.length * 0.15)) return all;
    const joined = inner.replace(new RegExp(`(?:${SPACE})*<br\\b[^>]*>(?:${SPACE})*`, 'gi'), ' ');
    // the words a line end split ("amus ing") join up, as in running text
    return `<p${attrs}>${english ? joined.split(/(<[^>]*>)/).map((x, k) => (k % 2 ? x : joinSplitWords(x))).join('') : joined}</p>`;
  });

  // Paragraphs and headings in order, to decide what empty ones and the first line are.
  const items = [];
  for (const m of s.matchAll(/<(p|h[1-6])\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
    const inner = m[2];
    const text = textOf(inner);
    const pic = /<(img|svg|image)\b/i.test(inner);
    const kind = /^h/i.test(m[1]) ? 'head' : /\bdata-gap\b/.test(m[0].slice(0, 60)) ? 'gap' : pic ? 'pic' : !text ? 'empty'
      : /^(?:[*∗•·~#§⁂✻❦◆◇○]\s*){1,7}$/.test(text) ? 'break' : 'text';
    items.push({ start: m.index, end: m.index + m[0].length, kind, text, tag: m[1], open: m[0].slice(0, m[0].indexOf('>') + 1),
      innerEnd: m.index + m[0].lastIndexOf('</'),
      // an italic lead-in: a diary date ("<i>17 June.</i>—This morning…"), a speaker, a term being defined
      italLead: /^\s*(?:<a\b[^>]*>\s*<\/a>\s*)*<(i|em)\b[^>]*>[^<]{1,40}<\/\1>\s*[—–.:,]/i.test(inner),
      lead: /^\s*(?:<a\b[^>]*>\s*<\/a>\s*)*(?:<(?:span|a|i|em)\b[^>]*>\s*){0,3}(?:<(?:b|strong)\b|<span\b[^>]*(?:font-weight:\s*(?:bold|[6-9]00)|class="[^"]*\bbold\b))/i.test(inner),
      // the whole paragraph in italics (a letter, a note, a song): bits outside the italics are only punctuation
      italic: /font-style:\s*italic/i.test(m[0].slice(0, m[0].indexOf('>'))) || (/<(?:i|em)\b|font-style:\s*italic/i.test(inner) && /^[\s\p{P}]*$/u.test(textOf(inner
        .replace(/<(i|em)\b[^>]*>[\s\S]*?<\/\1>/gi, '').replace(/<span\b[^>]*font-style:\s*italic[^>]*>[^<]*<\/span>/gi, '')))),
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
  const shoutyLine = (t) => { const l = t.replace(/[^A-Za-z]/g, ''); return l.length >= 3 && l === l.toUpperCase(); };
  // (also a number in words: "CHAPTER ONE", "Chapter Twenty-Three", "Part the Second")
  const numberLine = NUMBER_LINE;
  // A file without heading markup that opens on a short line in capitals ("THE BOY WHO LIVED", the chapter's name when
  // its number sat alone on the page before) and then runs on in prose: that line is the chapter's title too. (Not
  // when the prose under it starts mid-sentence: that's a page's running head, "BELOVED" / "sliding into sleep…".)
  const capsTitle = (x) => { const l = x.text.replace(/[^\p{L}]/gu, ''); return l.length >= 4 && l === l.toUpperCase() && l !== l.toLowerCase() && !/[.,;:!?…"”’—-]$/.test(x.text) && !/\d{4}|isbn|copyright|©/i.test(x.text); };
  const afterFirst = first && items.slice(items.indexOf(first) + 1).filter((x) => x.kind !== 'empty');
  if (!hasHeading && first?.kind === 'text' && first.text.length <= 60
    && ((label && norm(first.text) === norm(label)) || numberLine.test(first.text)
      || (!set && capsTitle(first) && afterFirst.length >= 3 && afterFirst[0].kind === 'text' && !/^\p{Ll}/u.test(afterFirst[0].text)
        && afterFirst.reduce((t, x) => t + x.text.length, 0) >= 2000))) {
    first.kind = 'title';
    edits.push([first.start, first.end, `<h2>${first.anchors}${first.text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</h2>`]);
  }
  // A chapter's name set as a plain line under its heading ("CHAPTER ONE" / "THE BOY WHO LIVED"): a short line with no
  // sentence end, in capitals or matching the contents label, right after a heading that opens the chapter → <h3>,
  // so it reads as the heading's second line instead of a stray first paragraph.
  const opener = items.find((x) => x.kind !== 'empty');
  // (or, under a bare chapter number, a short line in title case: "CHAPTER TWO" / "Lesson One: The Rich Don’t Work For
  // Money"; a question mark may end it, a quote may not open it)
  const titleLine = (t) => {
    const ws = t.split(/\s+/), big = ws.filter((w) => /^\p{L}{4,}/u.test(w));
    return ws.length >= 2 && ws.length <= 10 && !/^["“‘'(]/.test(t) && !/[.,;:!…"”’]$/.test(t) && big.length && big.filter((w) => /^\p{Lu}/u.test(w)).length >= big.length * 0.75;
  };
  // (a title line found above counts as the heading when it's a number: "CHAPTER TWO" / "THE VANISHING GLASS")
  const sub = (opener?.kind === 'head' || (opener?.kind === 'title' && numberLine.test(opener.text))) && items.slice(items.indexOf(opener) + 1).find((x) => x.kind !== 'empty');
  if (!set && sub?.kind === 'text' && sub.tag.toLowerCase() === 'p' && sub.text.length <= 80 && (!/[.,;:!?…"”’]$/.test(sub.text) || /^[“"][^.,;:!?…“”"]+[”"]$/.test(sub.text))
    && !textOf(s.slice(opener.end, sub.start)) && !/<(?:table|tr|td|th|ul|ol|li|blockquote|figure)\b/i.test(s.slice(opener.end, sub.start)) && !/\d{5}|isbn|copyright|©/i.test(sub.text) && (shoutyLine(sub.text) || (label && norm(sub.text) === norm(label) && norm(label) !== norm(opener.text)) || (numberLine.test(opener.text) && titleLine(sub.text)))) {
    sub.kind = 'head';
    edits.push([sub.start, sub.end, `<h3>${s.slice(sub.start + sub.open.length, sub.innerEnd).trim()}</h3>`]);
  }
  // A chapter that starts in the middle of a file as a plain line ("CHAPTER TWO", nothing else in the paragraph), with
  // the story right under it (or its name and then the story): a heading like the first one, its name too. Not in a
  // list of chapters, and not a link.
  if (!set) {
    const solid = items.filter((x) => x.kind !== 'empty');
    solid.forEach((x, k) => {
      const next = solid[k + 1], after = solid[k + 2];
      if (x.kind !== 'text' || !CHAPTER_LINE.test(x.text) || /<a\b[^>]*\bhref/i.test(s.slice(x.start, x.end)) || !next) return;
      const story = (y) => y?.kind === 'text' && !CHAPTER_LINE.test(y.text) && (y.text.length >= 60 || (/[.!?…"”’]$/.test(y.text) && !NUMBER_LINE.test(y.text)));
      // the chapter's very first line may have a picture or a heading under it too ("Chapter 1", a drawing, its name)
      const top = !k && solid.length > 3, goesOnTo = (y) => story(y) || (top && (y?.kind === 'head' || y?.kind === 'pic'));
      const named = next.kind === 'text' && next.text.length <= 80 && !/[.,;:…"”’]$/.test(next.text) && (shoutyLine(next.text) || titleLine(next.text)) && goesOnTo(after);
      if (!named && !goesOnTo(next)) return;
      x.kind = 'title';
      edits.push([x.start, x.end, `<h2>${x.anchors}${x.text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</h2>`]);
      if (named) { next.kind = 'head'; edits.push([next.start, next.end, `<h3>${s.slice(next.start + next.open.length, next.innerEnd).trim()}</h3>`]); }
    });
  }
  // A chapter whose first paragraph lost its opening quote with the drop cap ("There, look.” / “Where?”): the
  // first quote in it closes with none opened before → an opening one goes back in front.
  const firstText = items.find((x) => x.kind === 'text');
  // (English only: Swedish opens and closes with ” alike; the closing one comes after the speech's last mark)
  if (english && (curlQuotes || curly)) {
    const ft = firstText && firstText === items.filter((x) => x.kind !== 'empty' && x.kind !== 'head' && x.kind !== 'title')[0] && s.slice(firstText.start, firstText.end);
    const inner = ft && ft.slice(firstText.open.length, ft.lastIndexOf('</'));
    const q = inner && textOf(inner).match(/[“”]/)?.[0];
    if (q === '”' && /^[\p{Lu}]/u.test(textOf(inner)) && textOf(inner).indexOf('”') < 200 && /[.,!?…—–-]\s?”/.test(textOf(inner).slice(0, textOf(inner).indexOf('”') + 1))) {
      const at = firstText.start + firstText.open.length + (inner.match(/^(?:\s|<[^>]*>)*/)?.[0].length || 0);
      edits.push([at, at, '“']);
    }
  }
  // A bare number as the chapter's last line is the printed page number a conversion kept ("…of success." / "525").
  const last = items.findLast((x) => x.kind !== 'empty');
  // (Only after running text: in a contents page of bare numbers the last one is a chapter.)
  const beforeLast = last && items.slice(0, items.indexOf(last)).findLast((x) => x.kind !== 'empty');
  // (Not a year signing off a story or essay: "1848", set right.)
  if (last && last !== first && last.kind === 'text' && /^\d{1,3}$/.test(last.text) && texts > 3 && !/text-align/i.test(last.open)
    && beforeLast?.kind === 'text' && beforeLast.text.length >= 60) { last.kind = 'pagenum'; edits.push([last.start, last.end, '']); }
  const labelled = (x) => /^[A-Z][A-Za-z’' ]{0,24}:\s/.test(x.text) || /^(?:[A-Z][a-z’'-]+ ){1,4}[A-Z][a-z’'-]+\.\s/.test(x.text);
  const shouty = (x) => { const l = x.text.replace(/[^A-Za-z]/g, ''); return l.length >= 8 && x.text.length < 240 && (l.match(/[A-Z]/g) || []).length / l.length > 0.7; };
  // Files made from print or PDF split text where the page did. Two shapes, told apart by how often a paragraph
  // stops mid-sentence ("…on either side of the" / "Battle of Hastings."): a line ending without a full stop and the
  // next one going on in lower case.
  //  - one paragraph per printed line, real paragraphs marked by empty ones (How to Win Friends): the lines between
  //    two empty paragraphs are joined into one, the empty ones go;
  //  - empty paragraphs where the printed page turned (often mid-sentence): they go, and a sentence they cut is joined.
  const plain = (x) => x?.kind === 'text' && !x.verse && !/text-align:\s*(center|right)/i.test(x.open) && !x.lines && x.tag.toLowerCase() === 'p';
  // (never after a number, an index entry's page "218–19", or before a web address or an ISBN: lists, not sentences)
  // (nor before "b)" in a lettered list, nor for prose written without full stops on purpose: Molly Bloom's
  // paragraphs run on for pages and each one is meant)
  // (Chinese and Japanese lines have no lower case: a line of 25 characters or more that ends on a character or a comma,
  // and one starting with a character under it)
  const cjkOn = (a, b) => a.text.length >= 25 && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，、]$/u.test(a.text) && /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(b.text);
  const goesOn = (a, b) => cjkOn(a, b) || !/[.!?…"”’)\]:;*\d]$/.test(a.text) && /^[\p{Ll}]/u.test(b.text) && !/^(?:www\.|https?:|e-?isbn|[a-z][).]\s)/i.test(b.text)
    && !(a.text.length > 300 && !/[.!?]/.test(a.text.slice(-600)));
  const between = (i, j) => s.slice(items[i].end, items[j].start);
  // nothing but empty paragraphs between them: no box edge, no picture or verse, no loose text outside a <p>
  const sameBox = (i, j) => { const g = between(i, j); return !/<\/?(?:div|section|blockquote|table|ul|ol|li|figure|aside|article|pre|img|svg|hr|h[1-6])\b/i.test(g) && !textOf(g); };
  // Verse set one line per paragraph inside prose (the Sorting Hat's song, an inscription over a door, in a converted
  // file): four or more short lines in capitals at the start, most of them ending without a full stop (dialogue
  // always ends in one). Each stanza becomes one paragraph with a <br> per line, which the reader sets as verse; the
  // empty paragraphs between stanzas and around the poem become blank lines, not scene breaks.
  const lensAll = items.filter((x) => x.kind === 'text').map((x) => x.text.length).sort((x, y) => x - y);
  if (!set && lensAll.length >= 10 && lensAll[lensAll.length >> 1] >= 45) {
    // (a line inside a stanza may start in lower case, a slip of the conversion: "Or yet in wise old Ravenclaw, /
    // if you've a ready mind"; a stanza after a blank line needs two lines, so a short line of narration under the
    // poem stays prose)
    // (only lines set like the body text: a file that gives its verse a style of its own has set it already; never a
    // line of dialogue opened by a dash or «, and a lower-case line only after one that runs on)
    const opens = new Map();
    for (const x of items) if (x.kind === 'text') opens.set(x.open, (opens.get(x.open) || 0) + 1);
    const bodyOpen = [...opens].sort((a, b) => b[1] - a[1])[0]?.[0];
    const short = (x) => plain(x) && x.text.length <= 72 && x.open === bodyOpen && !/^[—–\-«»„]/.test(x.text);
    const capital = (x) => /^["“‘']?\p{Lu}/u.test(x.text);
    const runsOn = (x) => /[\p{L},;]$/u.test(x.text);
    const stanzaAt = (k) => {
      if (!short(items[k]) || !capital(items[k])) return [];
      const st = [k];
      for (let n = k + 1; short(items[n]) && sameBox(n - 1, n) && (capital(items[n]) || runsOn(items[n - 1])); n++) st.push(n);
      return st;
    };
    for (let i = 0; i < items.length;) {
      let lines = stanzaAt(i);
      if (!lines.length) { i++; continue; }
      for (;;) {
        let k = lines.at(-1) + 1; while (items[k]?.kind === 'empty') k++;
        if (k >= items.length || k === lines.at(-1) + 1 || !sameBox(lines.at(-1), k)) break;
        const next = stanzaAt(k);
        if (next.length < 2) break;
        lines = lines.concat(next);
      }
      const open = lines.filter((k) => runsOn(items[k])).length;
      const caps = lines.filter((k) => capital(items[k])).length;
      // (prose cut into lines has sentences ending mid-line: "…of the Ch`i State. His ART OF")
      const midEnds = lines.filter((k) => /[.!?]["”’)]?\s+["“‘(]?\p{Lu}/u.test(items[k].text)).length;
      // set off from the prose: a blank line or a line ending in a colon before it ("…words engraved upon them:"),
      // a blank line or the chapter's end after it (Plato's "True." / "Then we shall approve…" runs straight on)
      const before = lines[0] - 1, after = lines.at(-1) + 1;
      const setOff = (before < 0 || items[before].kind === 'empty' || items[before].kind === 'head' || /:$/.test(items[before].text))
        && (after >= items.length || items[after].kind === 'empty' || items[after].kind === 'head');
      if (lines.length < 4 || open < lines.length * 0.6 || caps < lines.length * 0.7 || midEnds > 1 || !setOff) { i++; continue; }
      for (const k of lines) items[k].verse = true;
      for (let n = 0; n + 1 < lines.length; n++) {
        const a = items[lines[n]], b = items[lines[n + 1]];
        if (lines[n + 1] === lines[n] + 1) edits.push([a.innerEnd, b.start + b.open.length, '<br/>']);
      }
      i = lines.at(-1) + 1;
    }
  }
  let pairs = 0, cut = 0, gapRuns = 0, gapCuts = 0;
  for (let i = 0; i + 1 < items.length; i++) {
    if (plain(items[i]) && plain(items[i + 1]) && sameBox(i, i + 1)) { pairs++; if (goesOn(items[i], items[i + 1])) cut++; }
    if (items[i].kind === 'empty' && items[i - 1]?.kind === 'text') {
      let b = i; while (b < items.length && items[b].kind === 'empty') b++;
      if (plain(items[i - 1]) && plain(items[b])) { gapRuns++; if (items[i - 1].text.length >= 50 && goesOn(items[i - 1], items[b])) gapCuts++; }
    }
  }
  // an index or a list of page numbers is many short lines by design: never joined
  const lens = items.filter((x) => x.kind === 'text').map((x) => x.text.length).sort((x, y) => x - y);
  const numbered = items.filter((x) => x.kind === 'text' && /\d$/.test(x.text)).length >= texts * 0.3
    || (lens.length >= 10 && lens[lens.length >> 1] < (/[\p{Script=Han}\p{Script=Hiragana}]{20}/u.test(textOf(s.slice(0, 20000))) ? 15 : 40)); // (or mostly short lines: an index, a list, a poem)
  const perLine = !numbered && cut >= 5 && cut >= pairs * 0.25;
  const pageGaps = !perLine && !numbered && gapCuts >= 2 && gapCuts >= gapRuns * 0.3;
  // a paragraph cut in two with nothing between happens all through a converted file, not once: a lone pair of lines
  // (a memo, a verse epigraph, a copyright page) stays as it is
  const cutsHere = !numbered && cut >= 3 && cut >= pairs * 0.04;
  // A single cut counts too when it can be nothing else: a long paragraph that stops on a word no sentence ends with ("We
  // had selected a" / "site next to her washing machine"), or a very long one that stops in the middle.
  const cutAlone = (a, b) => !numbered && !set && goesOn(a, b) && !cjkOn(a, b) && b.text.length >= 12 && ((a.text.length >= (/\s(?:an?|the|of)$/.test(a.text) ? 56 : 72) && HANGS.test(a.text)) || (a.text.length >= 100 && /\p{L}$/u.test(a.text) && b.text.length >= 30));
  const joined = new Set(); // empty items swallowed by a join
  const tied = new Set(); // paragraphs joined over a picture
  const join = (i, j) => {
    const a = items[i], b = items[j];
    const hyph = /\p{L}-$/u.test(a.text) && /^\p{Ll}/u.test(b.text);
    edits.push([a.innerEnd, b.start + b.open.length, hyph || cjkOn(a, b) ? '' : ' ']);
    for (let k = i + 1; k < j; k++) joined.add(k);
  };
  // A picture dropped into the middle of a sentence ("…swallowed up so much of" [picture] "the land"): it moves up in
  // front of the paragraph, and the sentence closes.
  for (let i = 0; i + 2 < items.length; i++) {
    const a = items[i], pic = items[i + 1], b = items[i + 2];
    if (pic.kind !== 'pic' || pic.text || !plain(a) || !plain(b) || tied.has(i) || a.open.replace(/\sid="[^"]*"/, '') !== b.open.replace(/\sid="[^"]*"/, '') || !cutAlone(a, b) || !sameBox(i, i + 1) || !sameBox(i + 1, i + 2)) continue;
    edits.push([a.start, a.start, s.slice(pic.start, pic.end)]);
    join(i, i + 2); joined.delete(i + 1);
    tied.add(i).add(i + 2);
  }
  if (perLine && gapRuns >= 3) {
    // within each run of lines: join every line onto the one before (empty paragraphs and headings end a run)
    for (let i = 0; i + 1 < items.length; i++) if (plain(items[i]) && plain(items[i + 1]) && sameBox(i, i + 1)) join(i, i + 1);
  } else {
    for (let i = 0; i + 1 < items.length; i++) {
      const a = items[i], b = items[i + 1];
      if (tied.has(i) || tied.has(i + 1)) continue;
      if (plain(a) && plain(b) && a.open.replace(/\sid="[^"]*"/, '') === b.open.replace(/\sid="[^"]*"/, '') && sameBox(i, i + 1) && (cutsHere ? goesOn(a, b) && (a.text.length >= 50 || cjkOn(a, b)) : cutAlone(a, b))) join(i, i + 1);
    }
  }
  let lastBreak = -1;
  items.forEach((x, i) => {
    if (x.kind === 'break') { edits.push([x.start, x.end, '<hr/>']); lastBreak = i; return; }
    if (x.kind !== 'empty' || joined.has(i)) return;
    let a = i - 1; while (a >= 0 && items[a].kind === 'empty') a--;
    let b = i + 1; while (b < items.length && items[b].kind === 'empty') b++;
    if (i !== a + 1) return; // the first empty paragraph of a run decides for the run
    // a gap in the middle of a sentence is where a printed page turned: the sentence is joined up again
    // (not under the chapter's first line when it's short: that's a title without heading markup)
    const midSentence = a >= 0 && b < items.length && plain(items[a]) && plain(items[b]) && sameBox(a, b) && !(items[a] === first && first.text.length <= 80)
      && !numbered && items[a].open === items[b].open && items[a].text.length >= 50 && !shouty(items[a]) && !shouty(items[b]) && !labelled(items[b])
      && (goesOn(items[a], items[b]) || (pageGaps && items[a].text.length >= 40 && !/[.!?…"”’)\]:;—*\d]$/.test(items[a].text) && /^[\p{L}"“‘']/u.test(items[b].text)));
    if (midSentence && (!(perLine && gapRuns >= 3) || goesOn(items[a], items[b]))) { join(a, b); return; }
    if (spacing || (perLine && gapRuns >= 3) || pageGaps) { for (let k = i; k < b; k++) edits.push([items[k].start, items[k].end, '']); return; }
    const gapEdit = (r) => { for (let k = i; k < b; k++) edits.push([items[k].start, items[k].end, k === i ? r : '']); };
    // Only between two lines of running text: a byline, a subtitle or a centred line before the gap is a title block
    // with spacing under it (The Bell Jar's foreword: "by Frances McCullough", then an empty line), not a scene break.
    const body = (x) => x?.kind === 'text' && !/text-align:\s*(center|right)/i.test(x.open) && (x.text.length >= 100 || /[.!?…:;"”’)\]]$/.test(x.text));
    // Non-fiction sets its parts apart with a blank line, not a scene break: a paragraph that opens with a short
    // "Label:" or a run-in head ("The Bargain Demon. …") or an all-caps source line ("FABLES, AESOP …") marks a
    // section, not a pause in a story.
    const dated = (x) => /^(?:\d{1,2}(?:st|nd|rd|th)?\s+[A-Z][a-z]+|[A-Z][a-z]+\.?\s+\d{1,2}(?:st|nd|rd|th)?)\b[^.]{0,30}[.,]/.test(x.text) || /^(?:Same|The same)\s+(?:day|night|evening|morning)\b/i.test(x.text);
    const story = body(items[a]) && body(items[b]) && lastBreak < a;
    // A gap before a bold or italic lead-in ("Find the Helpless Child. Most weaknesses…", a diary entry's
    // "17 June.—"), next to a paragraph all in italics (a letter or a note read out), after a line that introduces something ("keep these principles in mind:"), after lines of verse
    // / an epigraph, or one that steps in or out of a box (a centred theorem block) spaces out sections: a blank line,
    // no ornament.
    if ((items[a]?.verse || items[b]?.verse) && items[a]?.kind === 'text' && items[b]?.kind === 'text') { lastBreak = i; gapEdit('<p data-gap=""></p>'); }
    else if (story && (items[b].lead || items[b].italLead || items[a].italic || items[b].italic || dated(items[b]) || items[a].lines || /:$/.test(items[a].text) || labelled(items[a]) || labelled(items[b]) || shouty(items[b]) || !sameBox(a, b))) { lastBreak = i; gapEdit('<p data-gap=""></p>'); }
    else if (story) { lastBreak = i; gapEdit('<hr/>'); } else gapEdit('');
  });
  // one pass, front to back (a chapter can have thousands of edits)
  const out = []; let at = 0;
  for (const [a, b, r] of edits.sort((x, y) => x[0] - y[0])) { if (a < at) continue; out.push(s.slice(at, a), r); at = b; }
  out.push(s.slice(at));
  return out.join('');
}
