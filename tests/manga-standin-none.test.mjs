import test from 'node:test';
import assert from 'node:assert/strict';
import { pageCount } from '../src/manga.js';

test('no copy by the same writer: an honest error, never another series’ chapter', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { query: q, variables: v } = JSON.parse(init.body);
    const m = { 1: { id: 1, title: 'Orange', author: 'TAKANO Ichigo', sourceId: '10', initialized: true }, 2: { id: 2, title: 'Orange', author: 'Someone Else', sourceId: '20', initialized: true } };
    const c = { id: 11, mangaId: 1, name: 'Ch. 1', chapterNumber: 1, sourceOrder: 1 };
    if (q.includes('fetchChapterPages')) return Response.json({ errors: [{ message: 'NoClassDefFoundError: java/util/Object' }] });
    if (q.includes('fetchSourceManga')) return Response.json({ data: { fetchSourceManga: { hasNextPage: false, mangas: [] } } });
    if (q.includes('sources {')) return Response.json({ data: { sources: { nodes: [{ id: '10', displayName: 'A (EN)', lang: 'en' }, { id: '20', displayName: 'B (EN)', lang: 'en' }] } } });
    if (q.includes('chapter(id')) return Response.json({ data: { chapter: { ...c, manga: m[1] } } });
    if (q.includes('mangas(')) return Response.json({ data: { mangas: { nodes: [m[1], m[2]].map((x) => ({ ...x, chapters: { nodes: [{ ...c, id: x.id * 11, mangaId: x.id }] } })) } } });
    if (q.includes('chapters(condition')) return Response.json({ data: { chapters: { nodes: [{ ...c, id: v.id * 11, mangaId: v.id }] } } });
    return Response.json({ data: { manga: m[v.id] } });
  });
  await assert.rejects(pageCount(11), { status: 502, message: /none of the others has this chapter/ });
});
