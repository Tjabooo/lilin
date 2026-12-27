// New chapters while a series' source is down: borrowed from another copy, then handed over when the source is back.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import * as manga from '../src/manga.js';
import { newChapters, initReading } from '../src/reading.js';
import { newerIn, mergeBorrowed } from '../src/manga-standin.js';

const list = (from, to, extra = {}) => Array.from({ length: to - from + 1 }, (_, i) => ({ id: 1000 + from + i, name: `Ch. ${from + i}`, chapterNumber: from + i, sourceOrder: from + i, ...extra }));
const nums = (l) => l.map((c) => c.chapterNumber);

test('newer chapters only from a copy that numbers the same way', () => {
  assert.deepEqual(nums(newerIn(list(1, 40), list(1, 42))), [41, 42]);
  assert.deepEqual(newerIn(list(1, 40), list(1, 42), { ended: true }), []);
  assert.deepEqual(newerIn(list(1, 40), list(1, 80)), [], 'chapters split in two');
  assert.deepEqual(newerIn(list(30, 40), list(41, 44)), [], 'its last chapters aren’t in the copy');
  assert.deepEqual(newerIn([], list(1, 3)), []);
});

test('borrowed chapters sit in number order; one the source lists itself is settled', () => {
  const rows = [{ id: 800000001, manga_id: 1, number: 3, name: 'Chapter 3', source: 'Works' }, { id: 800000002, manga_id: 1, number: 4, name: 'Chapter 4', source: 'Works' }];
  const { chapters, settled } = mergeBorrowed(list(1, 3), rows);
  assert.deepEqual(nums(chapters), [1, 2, 3, 4]);
  assert.deepEqual(settled.map((s) => [s.row.id, s.native]), [[800000001, 1003]]);
});

test('a followed series on a dead source gets new chapters, an alert, and keeps the place when it’s back', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-borrow-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  initReading();
  const src = [{ id: '10', displayName: 'Broken (EN)', lang: 'en' }, { id: '20', displayName: 'Works (EN)', lang: 'en' }];
  const old = String(Math.floor(Date.now() / 1000) - 5 * 86400);
  const row = (id, sourceId, displayName) => ({ id, title: 'Long Road', author: 'Aoki Rin', artist: null, status: 'ONGOING', genre: ['Manga'], description: '', initialized: true, sourceId, source: { id: sourceId, displayName }, lastFetchedAt: old, chaptersLastFetchedAt: old });
  const series = { 1: row(1, '10', 'Broken (EN)'), 2: row(2, '20', 'Works (EN)') };
  let broken = list(1, 5, { mangaId: 1, isDownloaded: false });
  const works = list(1, 7, { mangaId: 2, isDownloaded: false }).map((c) => ({ ...c, id: c.id + 1000 }));
  const of = (id) => (id === 1 ? broken : works);
  const by = (id) => [...broken, ...works].find((c) => c.id === id);
  const dead = () => Response.json({ errors: [{ message: 'NoClassDefFoundError: java/util/Object' }] });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!String(url).endsWith('graphql')) return new Response(Uint8Array.of(7), { headers: { 'Content-Type': 'image/jpeg' } });
    const { query: q, variables: v } = JSON.parse(init.body);
    const data = (d) => Response.json({ data: d });
    if (q.includes('fetchMangaAndChapters')) return v.id === 1 ? dead() : data({ fetchMangaAndChapters: { manga: series[2], chapters: works } });
    if (q.includes('fetchChapterPages')) return by(v.id)?.mangaId === 2 ? data({ fetchChapterPages: { pages: [`/p/${v.id}/0`, `/p/${v.id}/1`] } }) : dead();
    if (q.includes('fetchSourceManga')) return data({ fetchSourceManga: { hasNextPage: false, mangas: [] } });
    if (q.includes('sources {')) return data({ sources: { nodes: src } });
    if (q.includes('updateManga') || q.includes('enqueue')) return data({});
    if (q.includes('chapter(id')) { const c = by(v.id); return data({ chapter: c ? { ...c, manga: series[c.mangaId] } : null }); }
    if (q.includes('mangas(')) return data({ mangas: { nodes: Object.values(series).filter((m) => !v.ids || v.ids.includes(m.id)).map((m) => ({ ...m, chapters: { nodes: of(m.id) } })) } });
    if (q.includes('chapters(condition')) return data({ chapters: { nodes: of(v.id) } });
    if (q.includes('manga(id')) return data({ manga: series[v.id] });
    return Response.json({ data: {} });
  });
  const user = { id: 1 };
  accounts.database().prepare('CREATE TABLE IF NOT EXISTS x (a)').run();
  await manga.follow(user, { mangaId: 1, on: true });
  accounts.database().prepare('INSERT OR REPLACE INTO manga_seen (manga_id, n, top_id, at) VALUES (1, 5, 1005, 0)').run();

  const [alert] = newChapters(await manga.followedSeries());
  assert.deepEqual([alert.mangaId, alert.added, alert.latest.name, alert.followers], [1, 2, 'Ch. 7', [1]]);

  const page = await manga.series(user, 1);
  assert.deepEqual(page.chapters.map((c) => c.number), [7, 6, 5, 4, 3, 2, 1]);
  const six = page.chapters[1];
  assert.ok(six.id > 800000000);
  assert.equal(six.scanlator, 'Works');

  const c = await manga.chapter(user, six.id);
  assert.equal(c.series.id, 1);
  assert.equal(c.standIn, 'Works');
  assert.deepEqual(c.pages, ['/api/manga/page/2006/0', '/api/manga/page/2006/1']);
  assert.equal(c.prev.id, 1005);
  assert.equal(c.next.id, page.chapters[0].id);
  await manga.progress(user, { chapterId: six.id, page: 1, pages: 2 });
  assert.equal((await manga.series(user, 1)).resume.chapterId, page.chapters[0].id);

  // The source is back and lists chapter 6 itself: same place, no second alert, and the old id still opens it.
  broken = list(1, 6, { mangaId: 1, isDownloaded: false });
  assert.deepEqual(newChapters(await manga.followedSeries()), []);
  const later = await manga.series(user, 1);
  assert.deepEqual(later.chapters.map((x) => x.number), [7, 6, 5, 4, 3, 2, 1]);
  assert.equal(later.chapters[1].id, 1006);
  assert.equal(later.chapters[1].read.done, true);
  assert.equal((await manga.progress(user, { chapterId: six.id, page: 1, pages: 2 })).mangaId, 1);
  assert.equal(accounts.database().prepare('SELECT COUNT(*) AS n FROM manga_read').get().n, 1);

  // read without a connection and sent afterwards: with when it was read, and never over a newer place
  const place = () => accounts.database().prepare('SELECT page, done, at FROM manga_read WHERE user_id = ? AND chapter_id = 1002').get(user.id);
  const flight = Date.now() - 3 * 3600000;
  assert.equal((await manga.progress(user, { chapterId: 1002, page: 3, pages: 9, at: flight })).now, null, 'nobody is reading it now');
  assert.deepEqual({ ...place() }, { page: 3, done: 0, at: flight });
  await manga.progress(user, { chapterId: 1002, page: 5, pages: 9 });
  const now = place();
  assert.equal((await manga.progress(user, { chapterId: 1002, page: 1, pages: 9, at: flight + 60000 })).stale, true);
  assert.deepEqual({ ...place() }, { ...now }, 'read further since: that place stays');
  await manga.progress(user, { chapterId: 1002, page: 8, pages: 9, at: flight + 60000 });
  assert.deepEqual({ ...place() }, { ...now, done: 1 }, 'finished on the plane still counts');
});
