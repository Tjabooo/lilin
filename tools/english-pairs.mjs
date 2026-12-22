// Makes src/english-pairs.gz: how often words, and pairs of words, occur in normal English prose. book-scan.js uses it to
// put right what a scanner misread. Only counts are kept (a word 5 times or more, a pair 6), no text.
//   node tools/english-pairs.mjs <folder of plain-text books in the public domain> [out.gz]
// The file in the repo is made from 113 books from Project Gutenberg, 1719 to 1928 (Defoe to Christie).
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { fileURLToPath } from 'node:url';
const [,, dir, out = fileURLToPath(new URL('../src/english-pairs.gz', import.meta.url))] = process.argv; const W = new Set(fs.readFileSync(new URL('../src/english-words.txt', import.meta.url),'utf8').split(/\r?\n/)); for (const x of ['a','i']) W.add(x);
const uni = new Map(), bi = new Map(); let n = 0;
for (const f of fs.readdirSync(dir)) { if (!f.endsWith('.txt')) continue;
  let t = fs.readFileSync(path.join(dir, f), 'utf8'); t = t.replace(/^[\s\S]*?\*\*\* ?START OF[^\n]*\n/, '').replace(/\*\*\* ?END OF[\s\S]*$/, '').replace(/_/g, '').replace(/[’]/g, "'").toLowerCase();
  let prev = ''; for (const m of t.matchAll(/[\p{L}]+(?:'\p{L}+)?|[^\s\p{L}]/gu)) { const w = m[0]; if (!W.has(w)) { prev = ''; continue; } n++; uni.set(w, (uni.get(w) || 0) + 1); if (prev) { const k = prev + ' ' + w; bi.set(k, (bi.get(k) || 0) + 1); } prev = w; } }
const words = [...uni].filter(([, c]) => c >= 5).sort((a, b) => b[1] - a[1]); const id = new Map(words.map(([w], i) => [w, i]));
const MIN = Number(process.env.MIN || 6), rows = new Map(); let kept = 0;
for (const [k, c] of bi) { if (c < MIN) continue; const [a, b] = k.split(' '); if (!id.has(a) || !id.has(b)) continue; kept++; const r = rows.get(a) || []; r.push([id.get(b), c]); rows.set(a, r); }
const lg = (c) => Math.min(35, Math.round(Math.log2(c) * 2)).toString(36);
const text = words.map(([w, c]) => { const r = (rows.get(w) || []).sort((x, y) => x[0] - y[0]); let p = 0; return `${w} ${c}${r.length ? ' ' + r.map(([i, c]) => { const d = i - p; p = i; return d.toString(36) + '.' + lg(c); }).join(' ') : ''}`; }).join('\n');
fs.writeFileSync(out, zlib.gzipSync(text, { level: 9 })); console.log({ n, words: words.length, bigrams: bi.size, kept, bytes: fs.statSync(out).size });
