// Books: tries a file that came from outside in a process of its own before the server reads it. Reading a book (its
// outline, every chapter tidied for the reader) runs on the server's one main thread, so a file made or damaged in a
// way that takes minutes to read (a chapter of nothing but spaces, a small zip that unpacks to gigabytes) would stop
// the whole site for everybody. Here the same work is done once with a limit on time and memory; a file that goes over
// it is refused, and everything else (also a file that can't be read at all) goes on as before.
// (A process, not a worker thread: stopping a thread in the middle of its work can bring all of Node down with it.)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);

// CPU: working time of the process itself (a busy computer doesn't count): a 3 MB novel takes about a second in all.
// The others go by the clock, for a step that never ends. A step is one chapter, or the book's outline.
export const LIMITS = { stepCpuMs: 5000, totalCpuMs: 15000, stepMs: 20000, totalMs: 90000 };
const MEMORY_MB = 1024;
const AT_ONCE = 2;

let running = 0;
const waiting = [];
const turn = () => new Promise((resolve) => { if (running < AT_ONCE) { running++; resolve(); } else waiting.push(resolve); });
const done = () => { const next = waiting.shift(); if (next) next(); else running--; };

// kind: 'epub' | 'txt' | 'pdf'; buf: the file's bytes. → true when the server can read it in reasonable time.
export async function readsInTime(kind, buf) {
  const { stepCpuMs, totalCpuMs, stepMs, totalMs } = LIMITS;
  await turn();
  try {
    return await new Promise((resolve) => {
      const child = spawn(process.execPath, [`--max-old-space-size=${MEMORY_MB}`, SELF, 'read', kind], { stdio: ['pipe', 'pipe', 'ignore'], env: {} });
      let step, used = null, said = '';
      const end = (ok) => { clearTimeout(step); clearTimeout(total); resolve(ok); child.kill('SIGKILL'); };
      const total = setTimeout(end, totalMs, false);
      const next = () => { clearTimeout(step); step = setTimeout(end, stepMs, false); };
      next();
      // One line per step: the milliseconds worked so far, "done" after the last one.
      child.stdout.setEncoding('utf8').on('data', (d) => {
        const lines = (said + d).split('\n');
        said = lines.pop();
        for (const line of lines) {
          if (line === 'done') return end(true);
          const cpu = Number(line);
          // (the first line only says it has started)
          if (used && (cpu - used.last > stepCpuMs || cpu - used.first > totalCpuMs)) return end(false);
          used = { first: used?.first ?? cpu, last: cpu };
        }
        next();
      });
      child.stdin.on('error', () => {}); // (it stopped before it had read everything)
      child.on('error', () => end(true)); // couldn't be started: as before there was a check
      child.on('close', (code, signal) => end(!code && !signal)); // out of memory
      child.stdin.end(buf);
    });
  } finally { done(); }
}

// Everything books.js does with a file on the main thread: outline, language, copy check, contents, every chapter.
async function readAll(kind, buf, tick) {
  const f = await import('./book-files.js');
  if (kind === 'pdf') { f.parsePdf(buf); return; }
  if (kind === 'txt') { for (const c of f.parseText(buf).chapters) { f.textChapterHtml(c.text); tick(); } return; }
  const { cleanChapter, isTypeset } = await import('./book-clean.js');
  const { scanRepairOf } = await import('./book-scan.js');
  const { copyQuality, epubText } = await import('./book-check.js');
  const whole = f.parseEpub(buf);
  // (a damaged part stops only its own step, here as there)
  const step = (work) => { let out = null; try { out = work(); } catch { /* unreadable */ } tick(); return out; };
  step(() => epubText(whole));
  step(() => copyQuality(whole));
  const book = step(() => f.splitEpub(whole)) || whole; // (a new book always opens cut into its chapters)
  step(() => f.contentsWords(book.zip, book.chapters, book.contents));
  const scan = step(() => (isTypeset(book.zip.text(book.chapters[0]?.path) || '') ? null : scanRepairOf([...new Set(book.chapters.map((c) => c.path))].map((p) => book.zip.text(p)))));
  const styles = new Map();
  for (const c of book.chapters) step(() => {
    const xhtml = book.zip.text(c.path) || '';
    const html = cleanChapter(f.inlineClassStyles(f.chapterHtml(xhtml), f.chapterStyles(book.zip, c.file || c.path, xhtml, styles)), { label: c.title || '', scan });
    if (book.relink) book.relink(html, c.file || c.path);
  });
}

if (process.argv[1] === SELF && process.argv[2] === 'read') {
  const say = (line) => fs.writeSync(1, `${line}\n`);
  const tick = () => { const c = process.cpuUsage(); say(Math.round((c.user + c.system) / 1000)); };
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  tick();
  await readAll(process.argv[3], Buffer.concat(chunks), tick).catch(() => {});
  tick();
  say('done');
  process.exit(0);
}
