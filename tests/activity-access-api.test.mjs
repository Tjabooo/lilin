import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from './kill-tree.mjs';
import { zipWriter } from '../src/manga-epub.js';

const OWNER = 'owner@act.test';
async function activityServer(t, prepare = async () => {}) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const app = await fs.mkdtemp(path.join(os.tmpdir(), 'lilin-activity-access-'));
  let child;
  let exited;
  t.after(async () => {
    if (child) {
      killTree(child);
      await exited;
    }
    await fs.rm(app, { recursive: true, force: true, maxRetries: 3 });
  });
  for (const name of await fs.readdir(root)) if (name.endsWith('.js') || name === 'package.json') await fs.copyFile(path.join(root, name), path.join(app, name));
  await fs.cp(path.join(root, 'public'), path.join(app, 'public'), { recursive: true });
  await fs.cp(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
  await prepare(app);
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PORT: '0', ADMIN_EMAILS: OWNER, CONVERT: 'off', SUBSYNC: 'off', CAST_APPLETV: 'off', NOTES_OCR: 'off', SERVER_IP: '127.0.0.1', BOOKS_LOOKUP: 'off',
    CF_API_TOKEN: 'x', CF_ACCOUNT_ID: 'x', CF_ACCESS_LIST_ID: 'x', CF_API_BASE: 'http://127.0.0.1:9' };
  child = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  exited = new Promise((resolve) => child.once('close', resolve));
  const port = await new Promise((resolve, reject) => {
    let logs = ''; const timer = setTimeout(() => reject(Error('Startup timeout: ' + logs)), 15000);
    child.stdout.on('data', (c) => { logs += c; const ready = /Lilin is running: http:\/\/localhost:(\d+)/.exec(logs); if (ready) { clearTimeout(timer); resolve(Number(ready[1])); } });
    child.stderr.on('data', (c) => { logs += c; });
    child.once('close', () => { clearTimeout(timer); reject(Error(logs)); });
    child.once('error', (err) => { clearTimeout(timer); reject(err); });
  });
  return async (route, body, email = OWNER, status = 200) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { headers: { 'cf-access-authenticated-user-email': email, 'content-type': 'application/json' },
      method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json(); assert.equal(response.status, status, JSON.stringify(data)); return data;
  };
}

// The owner can let someone see the Activity tab (read-only): the log yes, the access list and owner tabs no.
test('people the owner allows can see activity, and only activity', { timeout: 20000 }, async (t) => {
  const request = await activityServer(t);
  const member = (await request('/api/me', undefined, 'member@act.test')).me;
  assert.equal(member.canSeeActivity, false, 'off until the owner allows it');
  await request('/api/activity', undefined, 'member@act.test', 403);
  const owner = (await request('/api/me')).me;
  assert.equal(owner.canSeeActivity, true);
  await request(`/api/admin/users/${owner.id}`, { canSeeActivity: false }, undefined, 400);
  await request(`/api/admin/users/${member.id}`, { canSeeActivity: true }, 'member@act.test', 403);

  await request(`/api/admin/users/${member.id}`, { canSeeActivity: true });
  assert.equal((await request('/api/me', undefined, 'member@act.test')).me.canSeeActivity, true);
  const feed = await request('/api/activity', undefined, 'member@act.test');
  assert.ok(feed.events.some((e) => e.action === 'permission' && /can see activity/.test(e.detail)), 'the switch itself is logged');
  const status = await request('/api/status', undefined, 'member@act.test');
  assert.equal(status.admin, false, 'still not an owner');
  await request('/api/access', undefined, 'member@act.test', 403);
  await request('/api/house', undefined, 'member@act.test', 403);

  await request(`/api/admin/users/${member.id}`, { canSeeActivity: false });
  await request('/api/activity', undefined, 'member@act.test', 403);
});

const TITLE = 'Chapter Count Fixture';
async function seedChapterFixture(app) {
  // Match the reported edition's layout: six front-matter files, twenty chapters, then four extras.
  const files = Array.from({ length: 30 }, (_, i) => `section-${i}.xhtml`);
  const chapters = new Map(Array.from({ length: 20 }, (_, i) => [i + 6, String(i + 1)]));
  const manifest = files.map((name, i) => `<item id="s${i}" href="${name}" media-type="application/xhtml+xml"/>`).join('');
  const spine = files.map((_, i) => `<itemref idref="s${i}"/>`).join('');
  const toc = [...chapters].map(([i, label]) => `<li><a href="${files[i]}">${label}</a></li>`).join('');
  const buffers = [];
  const zip = zipWriter((chunk) => buffers.push(chunk));
  await zip.add('mimetype', 'application/epub+zip');
  await zip.add('META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
  await zip.add('book.opf', `<package><metadata><dc:title>${TITLE}</dc:title></metadata>
    <manifest>${manifest}<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest>
    <spine>${spine}</spine></package>`);
  await zip.add('nav.xhtml', `<html><body><nav epub:type="toc"><ol><li><a href="${files[4]}">Foreword</a></li>${toc}</ol></nav></body></html>`);
  for (const [i, file] of files.entries()) {
    const heading = chapters.get(i) ?? (i === 4 ? 'Foreword' : 'Extra material');
    await zip.add(file, `<html><body><h1>${heading}</h1><p>${'Fixture prose. '.repeat(200)}</p></body></html>`);
  }
  await zip.finish();
  await fs.mkdir(path.join(app, 'Books'));
  const bookFile = path.join(app, 'Books', 'chapter-fixture.epub');
  await fs.writeFile(bookFile, Buffer.concat(buffers));
  const earlier = new Date(Date.now() - 600000);
  await fs.utimes(bookFile, earlier, earlier);
  const saved = { at: earlier.getTime(), user: OWNER, device: 'iPhone · Safari', action: 'readstop', detail: TITLE,
    meta: { book: 1, chapter: 7, chapters: 30, fromChapter: 1, percent: 4.8, readMs: 250000 } };
  await fs.writeFile(path.join(app, '.lilin-activity.jsonl'), `${JSON.stringify(saved)}\n`);
}

test('Activity reports chapter 1 of 20 for saved and new sittings in a 30-file EPUB', { timeout: 20000 }, async (t) => {
  const request = await activityServer(t, seedChapterFixture);
  await request('/api/me');
  await request('/api/books/scan', {});
  const [book] = (await request('/api/books/library')).books;
  assert.ok(book, 'the fixture EPUB is in the owner’s library');
  assert.equal(book.title, TITLE);
  assert.equal(book.id, 1, 'the older sitting belongs to the only book in the fixture');
  assert.equal(book.parts, 30, 'the underlying EPUB still has 30 files');
  const activity = () => request('/api/activity');
  const readingNow = async () => (await activity()).people.find((person) => person.user === OWNER)?.reading;
  const sittings = async () => (await activity()).events.filter((event) => event.action === 'readstop' && event.meta?.book === book.id);
  const expected = { chapter: 1, chapters: 20, fromChapter: null, percent: 4.8 };
  const place = ({ chapter, chapters, fromChapter, percent }) => ({ chapter, chapters, fromChapter, percent });
  assert.deepEqual((await sittings()).map((event) => place(event.meta)), [expected]);

  await request(`/api/books/${book.id}/progress`, { chapter: 0, pos: 0, percent: 0 });
  const frontMatter = await readingNow();
  assert.equal(frontMatter.chapter, null);
  assert.equal(frontMatter.chapters, null);
  await request(`/api/books/${book.id}/progress`, { chapter: 6, pos: 0.049, percent: 4.8 });
  assert.deepEqual(place(await readingNow()), expected);
  const { progress } = await request(`/api/books/${book.id}`);
  assert.equal(progress.chapter, 6);
  assert.equal(progress.pos, 0.049);

  await request('/api/reading/left', { kind: 'book', id: book.id, closed: true });
  assert.deepEqual((await sittings()).map((event) => place(event.meta)), [expected, expected]);
});
