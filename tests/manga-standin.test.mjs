import test from 'node:test';
import assert from 'node:assert/strict';
import { sameWriter, sameTitle, bareTitle, twinOf, rankCopies, newerIn } from '../src/manga-standin.js';
import { altTitles, pageCount, pageBytes } from '../src/manga.js';

test('the writer decides whether a same-named series is the same one', () => {
  const orange = { title: 'orange', author: 'TAKANO Ichigo' };
  assert.equal(sameWriter(orange, { author: 'Ichigo Takano' }), true);
  assert.equal(sameWriter({ author: 'Miura Kouji' }, { author: 'Koji Miura' }), true);
  assert.equal(sameWriter({ author: 'Spice&Kitty' }, { author: 'Kitty, Spice' }), true);
  assert.equal(sameWriter(orange, { author: 'Someone Else' }), false);
  assert.equal(sameWriter(orange, { author: null }), null);
  assert.equal(sameWriter({ author: 'Unknown' }, { author: 'Unknown' }), null);
});

test('a writer in brackets is not part of the title, an edition is', () => {
  const weeb = { title: 'Orange (TAKANO Ichigo)', author: 'TAKANO Ichigo' };
  assert.equal(bareTitle(weeb), 'Orange');
  assert.ok(sameTitle(weeb, { title: 'orange', author: 'Takano Ichigo' }));
  assert.ok(sameTitle({ title: weeb.title }, { title: 'orange', author: 'Takano Ichigo' }));
  assert.ok(!sameTitle({ title: 'Bleach (Official Colored)', author: 'Kubo Tite' }, { title: 'Bleach', author: 'Kubo Tite' }));
});

test('the same chapter by number, and by volume when the numbering starts again', () => {
  const list = [{ id: 1, name: 'Vol.1 Ch.2', chapterNumber: 2 }, { id: 2, name: 'Vol.2 Ch.2', chapterNumber: 2 }, { id: 3, name: 'Letter 4.5', chapterNumber: 4.5 }];
  assert.equal(twinOf({ name: 'Ch. 4.5', chapterNumber: 4.5 }, list).id, 3);
  assert.equal(twinOf({ name: 'Vol.2 Ch.2', chapterNumber: 2 }, list, true).id, 2);
  assert.equal(twinOf({ name: 'Ch.2', chapterNumber: 2 }, list, true), null);
  assert.equal(twinOf({ name: 'Oneshot', chapterNumber: -1 }, list), null);
});

test('a whole volume is never the chapter with the same number (NANA on Weeb Central)', () => {
  assert.equal(twinOf({ name: 'Ch. 5', chapterNumber: 5 }, [{ id: 1, name: 'Volume 5', chapterNumber: 5 }]), null);
  assert.equal(twinOf({ name: 'Volume 5', chapterNumber: 5 }, [{ id: 1, name: 'Vol. 5', chapterNumber: 5 }]).id, 1);
  assert.equal(twinOf({ name: 'Ch. 5', chapterNumber: 5 }, [{ id: 1, name: 'Vol.1 Ch.5', chapterNumber: 5 }]).id, 1);
  const own = [1, 2, 3].map((n) => ({ name: `Ch. ${n}`, chapterNumber: n }));
  assert.deepEqual(newerIn(own, [1, 2, 3, 4].map((n) => ({ name: `Volume ${n}`, chapterNumber: n }))), []);
});

test('best copy: the most chapters, level ones in the house order', () => {
  assert.deepEqual(rankCopies([{ id: 'dex', n: 16, order: 0 }, { id: 'weeb', n: 39, order: 1 }]).map((c) => c.id), ['weeb', 'dex']);
  assert.deepEqual(rankCopies([{ id: 'b', n: 100, order: 1 }, { id: 'a', n: 97, order: 0 }]).map((c) => c.id), ['a', 'b']);
});

// A tiny Suwayomi: series 1 on the broken source 10; series 2 (another writer) and 3 (the same one) on source 20.
function suwayomi(t, { writer = 'Takano Ichigo' } = {}) {
  const src = [{ id: '10', displayName: 'Broken (EN)', lang: 'en' }, { id: '20', displayName: 'Works (EN)', lang: 'en' }];
  const manga = {
    1: { id: 1, title: 'orange', author: 'TAKANO Ichigo', sourceId: '10', initialized: true },
    2: { id: 2, title: 'Orange', author: 'Someone Else', sourceId: '20', initialized: true },
    3: { id: 3, title: 'Orange (TAKANO Ichigo)', author: writer, sourceId: '20', initialized: true },
  };
  const ch = (id, mangaId, n) => ({ id, mangaId, name: `Ch. ${n}`, chapterNumber: n, sourceOrder: n, scanlator: null, isDownloaded: false });
  const chapters = [ch(101, 1, 1), ch(102, 1, 2), ch(201, 2, 1), ch(202, 2, 2), ch(301, 3, 1), ch(302, 3, 2)];
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!String(url).endsWith('graphql')) { asked.push(String(url)); return new Response(Uint8Array.of(7), { headers: { 'Content-Type': 'image/jpeg' } }); }
    const { query: q, variables: v } = JSON.parse(init.body);
    if (q.includes('fetchChapterPages')) {
      const c = chapters.find((x) => x.id === v.id);
      return c.mangaId === 1 ? Response.json({ errors: [{ message: 'java.lang.NoClassDefFoundError: java/util/Object' }] })
        : Response.json({ data: { fetchChapterPages: { pages: [`/p/${v.id}/0`, `/p/${v.id}/1`] } } });
    }
    if (q.includes('fetchSourceManga')) return Response.json({ data: { fetchSourceManga: { hasNextPage: false, mangas: [] } } });
    if (q.includes('sources {')) return Response.json({ data: { sources: { nodes: src } } });
    if (q.includes('chapter(id')) { const c = chapters.find((x) => x.id === v.id); return Response.json({ data: { chapter: { ...c, manga: manga[c.mangaId] } } }); }
    if (q.includes('mangas(')) return Response.json({ data: { mangas: { nodes: Object.values(manga).map((m) => ({ ...m, chapters: { nodes: chapters.filter((c) => c.mangaId === m.id) } })) } } });
    if (q.includes('chapters(condition')) return Response.json({ data: { chapters: { nodes: chapters.filter((c) => c.mangaId === v.id) } } });
    if (q.includes('manga(id')) return Response.json({ data: { manga: manga[v.id] } });
    return Response.json({ errors: [{ message: 'not in this test' }] });
  });
  return asked;
}

test('a chapter its source can’t give comes from the copy by the same writer', async (t) => {
  const asked = suwayomi(t);
  assert.equal(await pageCount(102), 2);
  assert.deepEqual(await pageBytes(102, 1), Buffer.from([7]));
  assert.ok(asked.length && asked.every((u) => u.includes('/p/302/')), asked.join(' '));
});

test('other names are read from Weeb Central’s and MangaDex’s descriptions', () => {
  assert.deepEqual(altTitles('Story.\n\nAssociated Name(s):\n- Magi - The Labyrinth of Magic\n\nTracker(s):\n- [AniList](x)'), ['Magi - The Labyrinth of Magic']);
  assert.deepEqual(altTitles('Story.\n\n**Alternative titles:**\n- Magi\n- Magi: The Labyrinth of Magic\n'), ['Magi', 'Magi: The Labyrinth of Magic']);
});
