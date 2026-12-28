import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceName, kindOf, roundRobin, titleKey, matchKey, cleanChapters, resumeOf, unreadAfter, enabled, allowed, slugBase, importEntries, readChapters } from '../src/manga.js';
import { when, asuraScript, offlineSaveError } from '../public/manga.js';
import { shortName, chapterLabel, defaultView, pageMargins } from '../public/comic-reader.js';

test('offline saves distinguish source failures from storage and unknown errors', () => {
  const d = { series: { source: 'MangaFire' }, alts: [{ source: 'MangaDex' }] };
  assert.match(offlineSaveError({ status: 502 }, d), /MangaFire.*another copy/);
  assert.match(offlineSaveError({ status: 404 }, { series: d.series }), /MangaFire.*later/);
  assert.match(offlineSaveError({ name: 'QuotaExceededError' }, d, '2 chapters'), /out of room.*2 chapters/);
  assert.doesNotMatch(offlineSaveError(new TypeError('fetch failed'), d), /connection|MangaFire/);
});

test('source names lose their language tag', () => {
  assert.equal(sourceName('Asura Scans (EN)'), 'Asura Scans');
  assert.equal(sourceName('MangaDex (PT-BR)'), 'MangaDex');
  assert.equal(sourceName('Weeb Central'), 'Weeb Central');
});

test('manhwa, manhua or manga from the genres, then the source', () => {
  assert.equal(kindOf(['Manhwa', 'Action']), 'Manhwa');
  assert.equal(kindOf(['Webtoon']), 'Manhwa');
  assert.equal(kindOf(['Manhua', 'Cultivation']), 'Manhua');
  assert.equal(kindOf(['Shounen', 'Manga']), 'Manga');
  assert.equal(kindOf(['Action'], 'Asura Scans'), 'Manhwa');
  assert.equal(kindOf(['Action'], 'MangaDex'), null);
  assert.equal(kindOf(null), null);
});

test('sources are mixed one at a time, without repeats', () => {
  const a = [{ id: 1 }, { id: 2 }, { id: 3 }], b = [{ id: 10 }, { id: 2 }];
  assert.deepEqual(roundRobin([a, b]).map((x) => x.id), [1, 10, 2, 3]);
  assert.deepEqual(roundRobin([a, b], 2).map((x) => x.id), [1, 10]);
  assert.deepEqual(roundRobin([]), []);
});

test('the same series from two sources shows once, from the first source', () => {
  assert.equal(titleKey('Solo Leveling: Ragnarok!'), titleKey('solo leveling ragnarok'));
  assert.equal(titleKey('A Sip of Poison'), titleKey('Sip of Poison'));
  const flame = [{ id: 1, title: "Omniscient Reader's Viewpoint" }, { id: 2, title: 'Blue Lock' }];
  const fire = [{ id: 7, title: 'Omniscient Readers Viewpoint' }, { id: 8, title: 'Vagabond' }];
  assert.deepEqual(roundRobin([flame, fire]).map((x) => x.id), [1, 2, 8]);
});

test('the place: a half-read chapter at its page, a finished one moves on', () => {
  const chapters = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.equal(resumeOf(chapters, {}), null);
  assert.deepEqual(resumeOf(chapters, { 2: { page: 7, pages: 20, done: false, at: 5 } }), { chapterId: 2, page: 7, fresh: false });
  assert.deepEqual(resumeOf(chapters, { 1: { page: 9, pages: 10, done: true, at: 5 } }), { chapterId: 2, page: 0, fresh: true });
  // the most recently read one counts, not the furthest
  assert.deepEqual(resumeOf(chapters, { 3: { done: true, at: 1 }, 1: { page: 2, done: false, at: 9 } }), { chapterId: 1, page: 2, fresh: false });
  // read to the end: nothing to carry on with
  assert.equal(resumeOf(chapters, { 3: { done: true, at: 1 } }), null);
});

test('unread counts start after the furthest finished chapter', () => {
  const chapters = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
  assert.equal(unreadAfter(chapters, {}), 0); // never started: no badge
  assert.equal(unreadAfter(chapters, { 2: { done: true } }), 2);
  assert.equal(unreadAfter(chapters, { 4: { done: true } }), 0);
});

test('on with MANGA_URL, off with MANGA=off; MANGA_EMAILS limits who', () => {
  const keep = { ...process.env };
  try {
    delete process.env.MANGA_URL; delete process.env.MANGA; delete process.env.MANGA_EMAILS;
    assert.equal(enabled(), false);
    process.env.MANGA_URL = 'http://127.0.0.1:4567/';
    assert.equal(enabled(), true);
    process.env.MANGA = 'off';
    assert.equal(enabled(), false);
    assert.equal(allowed({ id: 1, email: 'a@x' }), true);
    assert.equal(allowed(null), false);
    process.env.MANGA_EMAILS = 'b@x';
    assert.equal(allowed({ id: 1, email: 'a@x' }), false);
    assert.equal(allowed({ id: 2, email: 'B@x' }), true);
  } finally { process.env = keep; }
});

test('reader: short chapter names, the default layout per type, ages', () => {
  assert.equal(shortName('Chapter 319 - Demon King of Salvation (Part 1)'), 'Chapter 319');
  assert.equal(shortName('Chapter 12'), 'Chapter 12');
  assert.equal(defaultView('Manga').mode, 'pages');
  assert.equal(defaultView('Manga').dir, 'rtl');
  assert.equal(defaultView('Manhwa').mode, 'strip');
  assert.equal(defaultView(null).mode, 'strip');
  // the reading style setting wins for manga (and unknown types); manhwa and manhua always scroll
  assert.equal(defaultView('Manhwa', 'pages').mode, 'strip');
  assert.equal(defaultView('Manhua', 'pages').mode, 'strip');
  assert.equal(defaultView(null, 'pages').mode, 'pages');
  assert.equal(defaultView(null, 'pages').dir, 'ltr');
  assert.equal(defaultView('Manga', 'strip').mode, 'strip');
  const now = Date.UTC(2026, 11, 13, 12);
  assert.equal(when(now - 3 * 3600000, now), '3 h ago');
  assert.equal(when(0, now), '');
});

test('Asura import: slugs, bookmarks and history become one list', () => {
  assert.equal(slugBase('damn-reincarnation-c3ec229b'), 'damn-reincarnation');
  assert.equal(slugBase('/series/damn-reincarnation'), 'damn-reincarnation');
  assert.equal(slugBase('https://asurascans.com/comics/damn-reincarnation-c3ec229b/'), 'damn-reincarnation');
  const list = importEntries({
    bookmarks: [{ title: 'Damn Reincarnation', slug: 'damn-reincarnation-c3ec229b', last: 50, status: 'reading' },
      { title: 'Old One', slug: 'old-one-1a2b3c4d', last: '12', status: 'dropped' }],
    read: { 'damn-reincarnation-c3ec229b': 61, 'only-history-aaaa1111': [1, 2, 3], junk: 'x' },
    unfinished: ['only-history-aaaa1111'],
  });
  const by = Object.fromEntries(list.map((e) => [e.slug, e]));
  assert.equal(list.length, 3);
  assert.equal(by['damn-reincarnation'].last, 61); // history further than the bookmark
  assert.equal(by['damn-reincarnation'].follow, true);
  assert.equal(by['old-one'].follow, false); // dropped: not followed
  assert.equal(by['only-history'].title, 'only history');
  assert.deepEqual(by['only-history'].read, [1, 2, 3]);
  assert.equal(by['only-history'].bookmarked, false);
  assert.deepEqual(importEntries({}), []);
});

test('Asura import: which chapters count as read', () => {
  const ch = [0, 1, 2, 3, 4].map((n) => ({ id: 100 + n, chapterNumber: n }));
  assert.deepEqual(readChapters(ch, { last: 2, partial: false, read: null }), { done: [100, 101, 102], place: null });
  assert.deepEqual(readChapters(ch, { last: 2, partial: true, read: null }), { done: [100, 101], place: 102 });
  assert.deepEqual(readChapters(ch, { last: 3, partial: false, read: [1, 3] }), { done: [101, 103], place: null });
  assert.deepEqual(readChapters(ch, { last: null }), { done: [], place: null });
});

test('the Send to Lilin bookmark is valid JavaScript with the server in it', () => {
  const src = asuraScript('https://lilin.example');
  assert.doesNotThrow(() => new Function(src));
  assert.match(src, /https:\/\/lilin\.example/);
  assert.match(src, /api\/me\/bookmarks/);
  assert.match(src, /#mangaimport=/);
});

test('Read front page: row ids, genre rows per type, and chart cards from Asura and AniList', async () => {
  const d = await import('../src/manga-discover.js');
  assert.deepEqual(d.parseRow('asura:popular'), { src: 'asura', sort: 'popular' });
  assert.equal(d.parseRow('asura:genre:murim').genre.asura, 'murim');
  assert.equal(d.parseRow('asura:genre:villainess'), null); // Asura has no such genre
  assert.equal(d.parseRow('al:trending:JP:isekai').country, 'JP');
  assert.equal(d.parseRow('al:trending:any').country, null);
  for (const bad of ['al:trending:FR', 'al:hot:JP', 'al:trending:JP:nope', 'asura:genre', 'x', '']) assert.equal(d.parseRow(bad), null, bad);
  assert.equal(d.rowTitle(d.parseRow('al:trending:KR')), 'Trending manhwa');
  assert.equal(d.rowTitle(d.parseRow('asura:genre:murim')), 'Murim & cultivation');
  assert.equal(d.genreRow('Manhwa', 'murim'), 'asura:genre:murim');
  assert.equal(d.genreRow('Manhwa', 'villainess'), 'al:popular:KR:villainess');
  assert.equal(d.genreRow('Manga', 'isekai', 'trending'), 'al:trending:JP:isekai');
  assert.equal(d.genreRow('', 'romance', 'rated'), 'al:rated:any:romance');
  assert.equal(d.genreRow('Manga', 'nope'), null);
  const a = d.asuraCard({ slug: 'damn-reincarnation', title: 'Damn Reincarnation', type: 'manhwa', rating: 9.5801, popularity_rank: 1, bookmark_count: 97069,
    cover: 'https://cdn.asurascans.com/c.webp', genres: [{ name: 'Action' }], alt_titles: ['빌어먹을 환생', 'Cursed Reincarnation'], description: '<p>A &amp; B</p>',
    latest_chapters: [{ number: 104, published_at: '2026-12-12T14:47:25Z' }] });
  assert.equal(a.key, 'asura:damn-reincarnation');
  assert.equal(a.score, 9.6);
  assert.equal(a.kind, 'Manhwa');
  assert.equal(a.desc, 'A & B');
  assert.deepEqual(a.titles, ['Damn Reincarnation', 'Cursed Reincarnation']);
  assert.match(a.cover, /^\/api\/manga\/art\?u=https%3A%2F%2Fcdn\.asurascans\.com/);
  const m = d.alCard({ id: 30013, title: { english: null, romaji: 'One Piece' }, synonyms: ['ワンピース', 'OP'], countryOfOrigin: 'JP', averageScore: 92, status: 'RELEASING', genres: ['Action'] });
  assert.equal(m.key, 'al:30013');
  assert.equal(m.title, 'One Piece');
  assert.equal(m.kind, 'Manga');
  assert.equal(m.score, 9.2);
  assert.equal(m.status, 'ongoing');
  assert.deepEqual(m.titles, ['One Piece', 'OP']);
  assert.equal(d.alCard({ id: 1, title: { english: 'X' }, countryOfOrigin: 'TW' }).kind, 'Manhua');
});

test('the same series under slightly different titles is one series', () => {
  assert.equal(matchKey('Flower of Allure'), matchKey('Flowers of Allure'));
  assert.equal(matchKey('The Boxer'), matchKey('Boxer'));
  assert.equal(matchKey("Omniscient Reader's Viewpoint"), matchKey('Omniscient Readers Viewpoint'));
  assert.notEqual(matchKey('Flowers of Fog'), matchKey('Flowers of Allure'));
  assert.equal(matchKey('Boss'), 'boss');
  assert.deepEqual(roundRobin([[{ id: 1, title: 'Flowers of Allure' }], [{ id: 2, title: 'Flower of Allure' }]]).map((x) => x.id), [1]);
});

test('chapter lists: each number once, from the group that carries the series, and no strays', () => {
  const ch = (id, n, scanlator, sourceOrder = id) => ({ id, chapterNumber: n, scanlator, sourceOrder });
  const list = [];
  let id = 1;
  for (let n = 1; n <= 56; n++) { list.push(ch(id++, n, 'unofficial')); if (n > 40) list.push(ch(id++, n, 'official')); }
  list.push(ch(id++, 435, 'unofficial'), ch(id++, 475, 'unofficial'));
  const clean = cleanChapters(list);
  assert.equal(clean.length, 56);
  assert.ok(clean.every((c) => c.scanlator === 'unofficial'));
  assert.equal(Math.max(...clean.map((c) => c.chapterNumber)), 56);
  // someone's place stays, even on a duplicate or a stray
  const official41 = list.find((c) => c.chapterNumber === 41 && c.scanlator === 'official');
  const kept = cleanChapters(list, new Set([official41.id, list.at(-1).id]));
  assert.ok(kept.includes(official41) && kept.includes(list.at(-1)));
  // a real big jump with lots after it is not a stray; no numbers at all is left alone
  const jump = [...Array.from({ length: 10 }, (_, i) => ch(i + 1, i + 1)), ...Array.from({ length: 20 }, (_, i) => ch(100 + i, 200 + i))];
  assert.equal(cleanChapters(jump).length, 30);
  assert.equal(cleanChapters([{ id: 1, chapterNumber: -1 }, { id: 2, chapterNumber: -1 }]).length, 2);
});

test('book pages: the print margin on each side is found, art to the edge is not', () => {
  const w = 100, h = 140;
  const page = (left, right, bg) => {
    const lum = new Uint8Array(w * h).fill(bg);
    for (let y = 0; y < h; y++) for (let x = left; x < w - right; x++) lum[y * w + x] = (x * 7 + y * 13) % 256;
    return lum;
  };
  // one column of the margin is always kept, so the art's outline is never shaved
  assert.deepEqual(pageMargins(page(6, 0, 0), w, h), { left: 0.05, right: 0 });
  assert.deepEqual(pageMargins(page(0, 5, 255), w, h), { left: 0, right: 0.04 });
  assert.deepEqual(pageMargins(page(0, 0, 0), w, h), { left: 0, right: 0 });
  assert.deepEqual(pageMargins(page(1, 1, 255), w, h), { left: 0, right: 0 }); // under 1.5 %: left alone
  assert.deepEqual(pageMargins(page(40, 0, 255), w, h).left, 0.11); // never more than 12 %
  // A speech bubble hanging past the panel into the margin: its outline (two rows) ends the margin there.
  const bubble = page(8, 0, 255);
  for (const y of [60, 80]) for (let x = 3; x < 8; x++) bubble[y * w + x] = 0;
  assert.deepEqual(pageMargins(bubble, w, h).left, 0.02);
});

test('series descriptions keep the story and drop notes, sources and links', async () => {
  const { cleanBlurb, goodBlurb } = await import('../src/manga-blurb.js');
  assert.equal(cleanBlurb('Two boys and a fujoshi.\n\n**Note**: Won the Silver Award in [the 14th award](https://x.jp).'), 'Two boys and a fujoshi.');
  assert.equal(cleanBlurb('A hunter rises.<br><br>(Source: Yen Press)'), 'A hunter rises.');
  assert.equal(cleanBlurb('An &quot;arrogant&quot; director.<br>\n<br>\n<i>Notes: Includes one-shots.</i>'), 'An "arrogant" director.');
  assert.equal(cleanBlurb('A comedy.\n___\n**Alt Official Raw:** [AC.QQ](https://ac.qq.com/x)'), 'A comedy.');
  assert.equal(cleanBlurb('Story *here*.\n\n[Original Manhua](https://manga.bilibili.com/detail/mc1)\n\n**Official Translations:**\n[English](https://x)'), 'Story here.');
  assert.equal(cleanBlurb('[Original Webtoon](https://ac.qq.com/x)'), '');
  assert.equal(goodBlurb('A comedy about two ordinary high school boys.'), null);
});

test('escaped Markdown rules and lists are cut too (MangaFire)', async () => {
  const { cleanBlurb } = await import('../src/manga-blurb.js');
  assert.equal(cleanBlurb('Two Nanas meet.\n\n\\---\n\\- **Won the Shogakukan Manga Award**\n\n**Links:**\n- [AniList](https://anilist.co/manga/30028)'), 'Two Nanas meet.');
});

test('a series or chapter that is gone is a 404 "isn’t here any more", not "couldn’t be reached"', async () => {
  const http = await import('node:http');
  // Suwayomi answers a missing id with a "non-null field returned null" error; anything else stays a 502.
  const nonNull = (field) => ({ message: `The field at path '/${field}' was declared as a non null type, but the code involved in retrieving data has wrongly returned a null value.`, path: [field] });
  let answer = null;
  const srv = http.createServer((req, res) => { req.resume(); req.on('end', () => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(answer)); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const before = process.env.MANGA_URL;
  process.env.MANGA_URL = `http://127.0.0.1:${srv.address().port}`;
  try {
    const { chapter } = await import('../src/manga.js');
    answer = { errors: [nonNull('chapter')] };
    await assert.rejects(chapter({ id: 1 }, 999999), (e) => e.status === 404 && /isn’t here any more/.test(e.message));
    answer = { errors: [{ message: 'java.net.SocketTimeoutException', path: ['chapter'] }] };
    await assert.rejects(chapter({ id: 1 }, 999999), (e) => e.status === 502);
  } finally {
    if (before === undefined) delete process.env.MANGA_URL; else process.env.MANGA_URL = before;
    srv.close();
  }
});

test('chapters listed out of order by the source go in number order; Oneshots keep their place', () => {
  const ch = (id, n, name = `Ch. ${n}`, order = id) => ({ id, chapterNumber: n, name, sourceOrder: order, scanlator: 'g' });
  const list = [ch(1, 5), ch(2, 6), ch(3, 7.1), ch(4, 7), ch(5, -1, 'Oneshot'), ch(6, 1), ch(7, 2)];
  assert.deepEqual(cleanChapters(list).map((c) => c.chapterNumber), [1, 2, 5, 6, -1, 7, 7.1]);
});

test('numbering that starts again each volume keeps every volume, in the source order', () => {
  const list = [];
  for (const v of [1, 2, 3]) for (let n = 1; n <= 4; n++) list.push({ id: v * 10 + n, chapterNumber: n, name: `Vol.${v} Ch.${n}`, sourceOrder: list.length, scanlator: 'g' });
  const out = cleanChapters(list);
  assert.equal(out.length, 12);
  assert.deepEqual(out.map((c) => c.name).slice(3, 6), ['Vol.1 Ch.4', 'Vol.2 Ch.1', 'Vol.2 Ch.2']);
  // another group's copy without a volume is still the same chapter as Vol.1's
  list.push({ id: 99, chapterNumber: 1, name: 'Ch. 1', sourceOrder: 99, scanlator: 'other' });
  assert.equal(cleanChapters(list).length, 12);
});

test("an extras volume numbered from 1 doesn't push out the real first chapters (Hanma Baki)", () => {
  const list = [];
  for (let n = 1; n <= 20; n++) list.push({ id: n, chapterNumber: n, name: `Vol.${Math.ceil(n / 8)} Ch.${n} - Story`, sourceOrder: n, scanlator: 'Wild Fang' });
  for (let n = 1; n <= 5; n++) list.push({ id: 100 + n, chapterNumber: n, name: `Vol.10.5 Ch.${n}`, sourceOrder: 100 + n, scanlator: 'Wild Fang' });
  const out = cleanChapters(list);
  assert.equal(out.length, 25);
  assert.equal(out[0].name, 'Vol.1 Ch.1 - Story');
});

test('genres: no languages, content ratings or formats; one spelling each', async () => {
  const { niceGenres } = await import('../src/manga.js');
  assert.deepEqual(niceGenres(['Action', 'Manhwa', 'Japanese', 'Content rating: Suggestive', 'Long Strip', 'Full Color', "Boy's Love", 'Boys Love', 'Sci-fi', 'Chinese (Hong Kong SAR China)', ' Drama ', 'drama', '', null]),
    ['Action', 'Boys Love', 'Sci-Fi', 'Drama']);
  assert.deepEqual(niceGenres(undefined), []);
});

test('search keeps titles that answer the query (typos too) and drops loose matches', async () => {
  const { relevant } = await import('../src/manga.js');
  const yes = [['solo leveling', 'Solo Leveling'], ['solo levling', 'Solo Leveling: Ragnarok'], ['one peice', 'One Piece'], ['solo lev', 'Solo Leveling'],
    ['punpun', 'Oyasumi Punpun'], ['kaiju no 8', 'Kaiju No. 8'], ['omniscent reader', 'Omniscient Reader'], ['onepiece', 'One Piece'],
    ['chainsawman', 'Chainsaw Man'], ['나 혼자만 레벨업', 'Solo Leveling'], ['the', 'Anything']];
  for (const [q, t] of yes) assert.ok(relevant(q, [t]), `${q} → ${t}`);
  const no = [['zzqxv nothing here', 'There Is Nothing, Nothing to Worry About'], ['zzqxv nothing here', 'Nothing'], ['blue lock', 'Blue Box'], ['tower god', 'The God of High School']];
  for (const [q, t] of no) assert.ok(!relevant(q, [t]), `${q} ↛ ${t}`);
  assert.ok(relevant('ore dake level up na ken', ['Solo Leveling', 'Ore dake Level Up na Ken']), 'another name the source lists counts');
});

test('chapterLabel says a repeated number once and keeps real titles', () => {
  assert.equal(chapterLabel('Ch. 33 - Letter 33'), 'Ch. 33');
  assert.equal(chapterLabel('Vol.2 Ch.13 - Ch. 13'), 'Vol.2 Ch.13');
  assert.equal(chapterLabel('Vol.6 Ch.39 - Cn. 39'), 'Vol.6 Ch.39');
  assert.equal(chapterLabel('Vol.2 Ch.13 - Ch. 14'), 'Vol.2 Ch.13 - Ch. 14');
  assert.equal(chapterLabel('Vol.2 Ch.12 - The Festival'), 'Vol.2 Ch.12 - The Festival');
  assert.equal(chapterLabel('Oneshot'), 'Oneshot');
});

test('background series lookups go one at a time per source, and wait for someone opening a chapter', async () => {
  const { nextWarm } = await import('../src/manga.js');
  const from = (id) => (id < 10 ? 'weeb' : 'mangadex');
  assert.equal(nextWarm([1, 2, 11], new Set(), from), 1);
  assert.equal(nextWarm([2, 3, 11], new Set(['weeb']), from), 11, 'the other source needn’t wait');
  assert.equal(nextWarm([2, 3], new Set(['weeb']), from), null);
});
