#!/usr/bin/env node
// How the book sheet's Contents list will read for EPUB files, and which ones still look off.
//   node tools/contents-audit.mjs <file.epub|folder>...   one summary line per book, "!" lines for suspicious ones
//   node tools/contents-audit.mjs --full <file.epub>      every entry: its kind, number, depth, role and words
// Suspicious: no numbered chapters, numbered chapters under 100 words, a title over 90 characters, or numbers that
// restart more than twice (a contents list made of section numbers).
import fs from 'node:fs';
import path from 'node:path';
import { parseEpub, contentsWords } from '../src/book-files.js';
import { contentsKinds, contentsItems } from '../public/book-contents.js';

const args = process.argv.slice(2);
const full = args[0] === '--full' && args.shift();
const files = args.flatMap((a) => (fs.statSync(a).isDirectory()
  ? fs.readdirSync(a, { recursive: true }).map((f) => path.join(a, String(f))).filter((f) => f.endsWith('.epub'))
  : [a]));
if (!files.length) { console.error('usage: contents-audit.mjs [--full] <file.epub|folder>...'); process.exit(2); }

let flagged = 0;
for (const file of files) {
  let book;
  try { book = parseEpub(fs.readFileSync(file)); } catch (e) { console.log(`✗ ${path.basename(file)}: ${e.message}`); continue; }
  const words = contentsWords(book.zip, book.chapters, book.contents);
  // (as the sheet reads it: a "Part One · I" entry is the divider and the chapter)
  const items = contentsItems({ contents: book.contents.map((c, i) => ({ ...c, words: words[i] })) });
  const kinds = contentsKinds(items, book.title || '', { bodyStart: book.bodyStart });
  const chs = kinds.map((k, i) => ({ ...k, words: items[i].words })).filter((k) => k.kind === 'ch');
  const shown = kinds.filter((k) => !['title', 'dup', 'sub'].includes(k.kind)).length;
  const issues = [];
  if (!chs.length) issues.push('no numbered chapters');
  const tiny = chs.filter((k) => k.words != null && k.words < 100);
  if (tiny.length) issues.push(`${tiny.length} chapter(s) under 100 words (${tiny.slice(0, 3).map((k) => `“${k.title.slice(0, 30)}”`).join(', ')})`);
  const long = kinds.filter((k) => k.title.length > 90 && k.kind !== 'sub');
  if (long.length) issues.push(`${long.length} title(s) over 90 characters`);
  const restarts = chs.filter((k, i) => i && k.n <= chs[i - 1].n).length;
  if (restarts > 2) issues.push(`numbers restart ${restarts} times`);
  if (issues.length) flagged++;
  console.log(`${issues.length ? '!' : '✓'} ${path.basename(file)}: ${chs.length} chapters, ${shown} rows shown of ${kinds.length}`);
  for (const x of issues) console.log(`    ! ${x}`);
  if (full) kinds.forEach((k, i) => console.log(`    ${k.kind.padEnd(5)} ${String(k.n ?? '').padStart(3)} ${'  '.repeat(items[i].depth)}${k.title}  [d${items[i].depth} ${items[i].role || '-'} ${items[i].words}w]`));
}
if (files.length > 1) console.log(`\n${flagged} of ${files.length} look off`);
