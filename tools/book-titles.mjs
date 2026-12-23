// Writes src/book-titles.txt: the books most people read (Open Library's reading logs), which the Books tab corrects
// misspelt searches against (src/book-titles.js). Run it now and then:  node tools/book-titles.mjs
// Slow on purpose (two pages a minute): Open Library allows a home only so many requests.
import fs from 'node:fs';
import { AIDS } from '../src/book-titles.js';
const base = (process.env.OPENLIBRARY_URL || 'https://openlibrary.org').replace(/\/$/, '');
const pause = Number(process.env.PAUSE_MS ?? 30000);
const rows = new Map();
for (let page = 1; page <= 40; page++) {
  const u = new URL(`${base}/search.json`);
  u.search = new URLSearchParams({ q: 'readinglog_count:[250 TO *]', sort: 'readinglog', limit: '100', page: String(page), lang: 'en',
    fields: 'key,title,author_name,readinglog_count,series_name,editions,editions.title,editions.language' }).toString();
  const r = await fetch(u, { headers: { 'User-Agent': 'Lilin (self-hosted media server; books)' } });
  if (!r.ok) throw new Error(`Open Library answered ${r.status}`);
  const { docs = [] } = await r.json();
  if (!docs.length) break;
  for (const d of docs) {
    const clean = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
    const writer = clean(d.author_name?.[0]);
    for (const t of new Set([clean(d.title), clean(d.editions?.docs?.[0]?.title)])) {
      if (!t || AIDS.test(t) || !/^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u.test(t)) continue;
      const k = `${t}\t${writer}`.toLowerCase();
      if (!rows.has(k)) rows.set(k, `${t}\t${writer}\t${d.readinglog_count}\t${String(d.key).split('/').pop()}`);
    }
  }
  if (pause) await new Promise((ok) => setTimeout(ok, pause));
}
if (rows.size < 1000) throw new Error(`only ${rows.size} books: keeping the old list`);
fs.writeFileSync(new URL('../src/book-titles.txt', import.meta.url), [...rows.values()].join('\n') + '\n');
console.log(`${rows.size} titles`);
