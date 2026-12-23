// A book file made to take minutes to read must not hold up the server (src/book-preflight.js, src/book-clean.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LIMITS, readsInTime } from '../src/book-preflight.js';
import { cleanChapter } from '../src/book-clean.js';
import { book, para } from './book-epub.mjs';

test('a long run of spaces in a chapter is tidied at once, the words kept', () => {
  const at = performance.now();
  const html = cleanChapter(`<p>One${' '.repeat(20000)}two</p><p>${' \n'.repeat(10000)}three</p>`);
  assert.ok(performance.now() - at < 5000);
  assert.match(html, /<p>One\s+two<\/p>\s*<p>three<\/p>/);
  const pre = '<pre>a          b\n\n\n    c</pre>';
  assert.match(cleanChapter(pre), /a {10}b\n\n\n {4}c/);
});

test('ordinary, unreadable and other files pass; one that takes too long does not', async () => {
  assert.equal(await readsInTime('epub', book({ chapters: [para(), para()] })), true);
  assert.equal(await readsInTime('epub', Buffer.from('not a zip')), true, 'unreadable is the import’s to say');
  assert.equal(await readsInTime('txt', Buffer.from('Chapter 1\n\nOnce upon a time.')), true);
  assert.equal(await readsInTime('pdf', Buffer.from('%PDF-1.4\n<< /Title (Scanned) >>')), true);
  const keep = { ...LIMITS };
  try {
    const slow = book({ chapters: [`<p>${'&nbsp;'.repeat(30000)}x</p>`] });
    Object.assign(LIMITS, { stepMs: 1500 });
    const at = performance.now();
    assert.equal(await readsInTime('epub', slow), false, 'stopped by the clock');
    assert.ok(performance.now() - at < 10000);
    // a damaged chapter (one the contents don't list) before the slow one hides nothing
    const damaged = book({ chapters: [para().repeat(20), `<p>${'&nbsp;'.repeat(30000)}x</p>`, para()], toc: [['One', 'c1.xhtml'], ['Two', 'c2.xhtml']] });
    const local = damaged.indexOf('c0.xhtml');
    damaged.fill(0xff, local + 8, local + 20);
    assert.equal(await readsInTime('epub', damaged), false, 'every chapter is tried');
    Object.assign(LIMITS, keep, { totalCpuMs: 20 });
    assert.equal(await readsInTime('epub', book({ chapters: Array.from({ length: 40 }, () => para().repeat(60)) })), false, 'more work in all than allowed');
  } finally { Object.assign(LIMITS, keep); }
});

test('an upload that takes too long to read is refused, while the server goes on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-preflight-'));
  const keepEnv = process.env, keep = { ...LIMITS };
  process.env = { ...keepEnv, DATA_DIR: dir, DB_PATH: path.join(dir, 'lilin.db'), BOOKS_DIR: path.join(dir, 'Books'), BOOKS_UPLOAD: 'everyone', BOOKS_LOOKUP: 'off' };
  try {
    const accounts = await import('../src/accounts.js');
    accounts.initAccounts({ dataDir: dir, adminEmails: ['owner@example.test'], mediaDir: null });
    const books = await import('../src/books.js');
    fs.mkdirSync(path.join(dir, 'Books'), { recursive: true });
    const user = { id: accounts.accountFor('reader@example.test').id, email: 'reader@example.test' };
    const send = (body, name) => books.upload({ headers: { 'content-length': String(body.length) }, async *[Symbol.asyncIterator]() { yield body; } }, user, name);
    LIMITS.stepMs = 1500;
    let longest = 0, last = performance.now();
    const beat = setInterval(() => { const n = performance.now(); longest = Math.max(longest, n - last); last = n; }, 20);
    await assert.rejects(send(book({ chapters: [`<p>${'&nbsp;'.repeat(30000)}x</p>`] }), 'spaces.epub'), (e) => e.status === 422);
    clearInterval(beat);
    assert.ok(longest < 1400, `the server answered all the while (longest pause ${Math.round(longest)} ms)`);
    assert.equal(books.library(user).books.length, 0);
    Object.assign(LIMITS, keep);
    assert.equal((await send(book({ chapters: [para(), para()] }), 'fine.epub')).title, 'The Quiet Harbour');
  } finally { process.env = keepEnv; Object.assign(LIMITS, keep); fs.rmSync(dir, { recursive: true, force: true }); }
});
