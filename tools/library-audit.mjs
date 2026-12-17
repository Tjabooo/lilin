#!/usr/bin/env node
// The text of every library book as the reader gets it (book-clean.js after book-files.js), checked for leftovers of
// the import: page numbers, running heads, split or hyphen-broken words, cut drop caps, stub chapters, mojibake,
// literal tags. One block per book; every check prints its count and a few examples.
//   node tools/library-audit.mjs [--db <.lilin.db>] [--books <BOOKS_DIR>] [--only <title regex>] [--ex N]
//   node tools/library-audit.mjs <file.epub|folder>...      (no database: source unknown, every file counts as an import)
// With --db the books table gives each file's source (Standard Ebooks files count as typeset) and its card: title,
// writers, language and blurb are checked too.
import fs from 'node:fs';
import path from 'node:path';
import { parseEpub, chapterHtml, chapterStyles, inlineClassStyles } from '../src/book-files.js';
import { cleanChapter } from '../src/book-clean.js';

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i < 0 ? null : args.splice(i, 2)[1]; };
const dbPath = opt('--db'), booksDir = opt('--books') || '/srv/dogma/Books', only = opt('--only'), ex = Number(opt('--ex') || 3);
const english = new Set(fs.readFileSync(new URL('../src/english-words.txt', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean));

let rows = [];
if (dbPath) {
  const { DatabaseSync } = await import('node:sqlite');
  const d = new DatabaseSync(dbPath, { readOnly: true });
  rows = d.prepare('SELECT * FROM books WHERE format = \'epub\' ORDER BY id').all().map((r) => ({ ...r, file: path.join(booksDir, r.path) }));
} else {
  rows = args.flatMap((a) => (fs.statSync(a).isDirectory()
    ? fs.readdirSync(a, { recursive: true }).map((f) => path.join(a, String(f))).filter((f) => f.endsWith('.epub'))
    : [a])).map((file) => ({ file, title: path.basename(file, '.epub'), source: null }));
}
if (only) rows = rows.filter((r) => new RegExp(only, 'i').test(r.title));

// (block tags and line breaks part words, inline ones don't: "<span>Y</span>ou" is "You")
const textOf = (h) => String(h).replace(/<\/?(?:p|div|h[1-6]|li|br|hr|td|th|tr|blockquote|section|figure|figcaption|dd|dt)\b[^>]*>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#?\w+;/g, ' ').replace(/\s+/g, ' ').trim();
const LANG = /^(?:[a-z]{2})(?:-[A-Za-z]{2,4})?$/;

for (const row of rows) {
  let book;
  try { book = parseEpub(fs.readFileSync(row.file)); } catch (e) { console.log(`\n✗ ${row.title}: ${e.message}`); continue; }
  const hits = new Map(); // check → [examples]
  const hit = (k, where, s) => { if (!hits.has(k)) hits.set(k, []); hits.get(k).push(`${where}: ${String(s).slice(0, 90)}`); };
  const paras = new Map(); // short paragraph text → chapters it is in (running heads)
  let words = 0, unknown = 0;
  const unknownCount = new Map();
  const labels = new Map(book.contents.map((c) => [c.chapter, c.label]));
  book.chapters.forEach((c, i) => {
    const xh = book.zip.text(c.path) || '';
    const html = cleanChapter(inlineClassStyles(chapterHtml(xh), chapterStyles(book.zip, c.path, xh, new Map())), { label: labels.get(i) || c.title || '', source: row.source });
    const all = textOf(html);
    const w = `c${i}`;
    if (all.length < 40 && !/<img|<svg|<image/i.test(html)) hit('stub chapter', w, all || '(empty)');
    if (/<\/?[a-z]+[^>]*>|&lt;\/?[a-z]/i.test(all)) hit('literal tag', w, all.match(/&lt;.{0,30}|<\/?[a-z].{0,30}/i)?.[0]);
    if (/Ã.|â€|Ð[^\s]|Ñ[^\s]|�|ь[a-z]|й[a-z]/.test(all)) hit('mojibake', w, all.match(/.{0,20}(?:Ã.|â€|Ð[^\s]|Ñ[^\s]|�|ь[a-z]|й[a-z]).{0,20}/)?.[0]);
    for (const m of html.matchAll(/<(p|h[1-6]|li|div)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
      const t = textOf(m[2]);
      if (!t) continue;
      if (m[1].toLowerCase() === 'p' && /^(?:\d{1,4}|[ivxlc]{1,6})$/i.test(t)) hit('page number', w, t);
      if (t.length <= 70 && m[1].toLowerCase() === 'p') { if (!paras.has(t)) paras.set(t, new Set()); paras.get(t).add(i); }
      // a drop cap cut off its word ("M r. Dursley", "I t was", "N early ten years")
      const dc = t.match(/^["“‘]?([A-Z]) ([a-z]{1,12})\b/);
      if (dc && !(/[AI]/.test(dc[1]) && english.has(dc[2])) && english.has((dc[1] + dc[2]).toLowerCase())) hit('cut drop cap', w, t);
      if (/^["“‘]?[A-Z] [A-Z]{2,}\b/.test(t) && english.has(t.replace(/^["“‘]?([A-Z]) ([A-Z]+).*/, '$1$2').toLowerCase())) hit('cut drop cap', w, t);
    }
    const plainText = all;
    for (const m of plainText.matchAll(/(?<![\p{L}-])(\p{Ll}{2,})- (\p{Ll}{2,})(?!\p{L})/gu)) {
      if (!['and', 'or', 'to', 'nor', 'but'].includes(m[2])) hit('hyphen+space', w, m[0]);
    }
    for (const m of plainText.matchAll(/(?<![\p{L}'’-])(\p{Ll}{2,})-(\p{Ll}{2,})(?![\p{L}-])/gu)) {
      if (!english.has(m[1]) && !english.has(m[2]) && english.has(m[1] + m[2])) hit('broken hyphen', w, m[0]);
    }
    for (const m of plainText.matchAll(/(?<![\p{L}'’-])(\p{Ll}{2,}) (\p{Ll}{2,})(?![\p{L}'’-])/gu)) {
      if (!english.has(m[1]) && !english.has(m[2]) && english.has(m[1] + m[2])) hit('split word', w, m[0]);
    }
    if (/ [,.;:!?](?!\.)/.test(plainText.replace(/\. \. \./g, ''))) { const m = plainText.match(/\S+ [,;:!?](?!\.)\S*/); if (m) hit('space before punct', w, m[0]); }
    if (/\s"|"\s/.test(plainText) && /[“”]/.test(plainText)) hit('straight quote', w, plainText.match(/.{0,20}"(?:.{0,20})/)?.[0]);
    for (const m of plainText.matchAll(/\b[a-z]+[A-Z][a-z]+\b/g)) if (!/^(?:i[A-Z]|e[A-Z]|mc|mac)/.test(m[0])) hit('camel join', w, m[0]);
    for (const x of plainText.toLowerCase().match(/[a-z]{3,}/g) || []) {
      words++;
      if (!english.has(x) && !english.has(x.replace(/(?:s|es|ed|ing|ly|er|est)$/, '')) && !english.has(x.replace(/(?:ed|ing)$/, 'e'))) { unknown++; unknownCount.set(x, (unknownCount.get(x) || 0) + 1); }
    }
  });
  for (const [t, chs] of paras) if (chs.size >= 4 && !/^[*•·⁂#~\s]+$/.test(t) && !/^(?:chapter|part|book|law|principle|step|rule)\b/i.test(t)) hit('running head?', `×${chs.size}`, t);

  const card = [];
  if (row.id) {
    const authors = JSON.parse(row.authors || '[]');
    if (!LANG.test(row.language || '')) card.push(`language "${row.language}" is no language code`);
    if (!authors.length) card.push('no writer');
    if (authors.some((a) => /[^\p{Script=Latin}\s.'’-]/u.test(a))) card.push(`writer not in Latin letters: ${authors.join(', ')}`);
    if ((row.description || '').length < 80) card.push(`blurb only ${(row.description || '').length} chars`);
    if (/<|&lt;|amazon\.com|publishers weekly|copyright \d{4}|review/i.test(row.description || '')) card.push('blurb has review/markup junk');
    if (!row.has_cover) card.push('no cover');
    if (book.title && row.title.toLowerCase() !== book.title.toLowerCase()) card.push(`file title "${book.title}" ≠ card "${row.title}"`);
  }
  const top = [...unknownCount].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([x, n]) => `${x}${n > 1 ? `×${n}` : ''}`).join(' ');
  console.log(`\n■ ${row.id ? `#${row.id} ` : ''}${row.title} (${row.source || 'file'}, ${book.chapters.length} parts, ${book.contents.length} contents, lang ${row.language || book.language})`);
  console.log(`  unknown words ${words ? (unknown / words * 100).toFixed(1) : 0}%: ${top}`);
  for (const c of card) console.log(`  card: ${c}`);
  for (const [k, list] of hits) console.log(`  ${k} ×${list.length}: ${list.slice(0, ex).join(' | ')}`);
}
