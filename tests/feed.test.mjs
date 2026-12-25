// The Friends tab (src/feed.js): only friends with an open profile show, hidden titles stay out, reviews join their
// watch line, hearts count and only friends can give them, and friends' picks skip what you've already seen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import * as friends from '../src/friends.js';
import * as profiles from '../src/profiles.js';
import * as feed from '../src/feed.js';
import { setHidden } from '../src/profile-hidden.js';
import { initReviews } from '../src/reviews.js';
import { localDay } from '../src/social.js';
import { initLetterboxd } from '../src/letterboxd.js';

test('friends feed: privacy, reviews, hearts and picks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-feed-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  friends.initFriends(); profiles.initProfiles(); initReviews(); initLetterboxd(); feed.initFeed();
  const make = (email, name) => accounts.updateMe(accounts.userFor({ headers: { 'cf-access-authenticated-user-email': email } }), { name });
  const leon = make('leon@f.test', 'Leon'), ebi = make('ebi@f.test', 'ebi'), shy = make('shy@f.test', 'Shy'), stranger = make('x@f.test', 'X');
  for (const u of [ebi, shy]) { friends.request(leon, u.id); friends.accept(u, leon.id); }
  await profiles.save(shy, { visibility: 'private' });
  const db = accounts.database();
  const today = new Date();
  const now = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1, 18).getTime();
  const log = (u, key, title, at, secs = 3000) => db.prepare(`INSERT INTO watch_log (user_id, day, ref, title_key, title, season, episode, seconds, together, finished, first_at, last_at, finished_at)
    VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, 0, 1, ?, ?, ?)`).run(u.id, localDay(at), `m:${key}`, key, title, secs, at - secs * 1000, at, at);
  log(ebi, 'movie:1', 'Dune', now - 3600e3);
  log(ebi, 'movie:2', 'Secret', now - 7200e3);
  log(shy, 'movie:3', 'Private', now - 3600e3);
  log(stranger, 'movie:4', 'Stranger', now - 3600e3);
  setHidden(ebi.id, 'movie:2', true);
  db.prepare("INSERT INTO reviews (user_id, title_key, stars, text, spoiler, title, created_at, updated_at) VALUES (?, 'movie:1', 4.5, 'So good', 0, 'Dune', ?, ?)").run(ebi.id, now - 3000e3, now - 3000e3);
  db.prepare("INSERT INTO ratings (user_id, title_key, value, title, updated_at) VALUES (?, 'movie:9', 1, 'Paprika', ?)").run(ebi.id, now);
  db.prepare("INSERT INTO ratings (user_id, title_key, value, title, updated_at) VALUES (?, 'movie:5', 1, 'Seen it', ?)").run(ebi.id, now);
  log(leon, 'movie:5', 'Seen it', now - 86400e3 * 3);

  const latest = (viewer) => feed.page(viewer, { now }).items;
  const items = latest(leon);
  assert.deepEqual(items.map((i) => i.title), ['Dune'], 'only the open friend, hidden titles out');
  assert.equal(items[0].kind, 'watch');
  assert.equal(items[0].review.text, 'So good', 'the review joins its watch line');
  assert.equal(items[0].at, now - 3000e3, 'a combined line uses the review time');
  assert.equal(items[0].stars, 4.5);

  assert.throws(() => feed.heart(stranger, ebi.id, items[0].id, true), /friends/i);
  assert.throws(() => feed.heart(leon, ebi.id, 'bad', true));
  assert.equal(feed.heart(leon, ebi.id, items[0].id, true).fresh, true);
  assert.deepEqual(feed.ownItem(ebi, items[0].id, now).hearts, { n: 1, mine: false, names: ['Leon'] });
  assert.equal(feed.ownItem(stranger, items[0].id, now), null);
  assert.throws(() => feed.heart(leon, ebi.id, 'r|movie:99', true), /no longer available/);
  assert.equal(feed.heart(leon, ebi.id, items[0].id, true).fresh, false, 'a second heart is the same heart');
  assert.deepEqual(latest(leon)[0].hearts, { n: 1, mine: true, names: [] });
  assert.equal(feed.heart(leon, ebi.id, items[0].id, false).n, 0);

  assert.deepEqual(feed.picks(leon).map((p) => p.title), ['Paprika', 'Dune'], 'liked or reviewed 4+ by a friend, not seen yet');
  const week = feed.week(leon, { now });
  assert.deepEqual(week.map((w) => w.name), ['ebi', 'Leon'], 'Shy keeps her numbers to herself');
  assert.equal(week[0].films, 2);

  const right = feed.now(leon, { nowFor: (email) => (email === 'ebi@f.test' ? { ref: 'm:movie:2', title: 'Secret', paused: false, at: now } : email === 'shy@f.test' ? { ref: 'm:movie:3', title: 'Private', at: now } : null), readingFor: () => null });
  assert.deepEqual(right, [], 'a hidden title stays hidden right now too, and private profiles show nothing');

  // A friend in a Watch Together room the viewer may join: Join on their card, even before their own playback shows.
  const room = { token: 'a'.repeat(24), host: 'ebi', hostId: ebi.id, viewers: 2, full: false, playing: true,
    faces: [{ id: ebi.id, name: 'ebi' }, { id: stranger.id, name: 'X' }], media: { kind: 'lib', id: 'fixture', titleKey: 'movie:1', title: 'Dune' } };
  const inRoom = feed.now(leon, { nowFor: (email) => (email === 'ebi@f.test' ? { ref: 'm:movie:1', title: 'Dune', paused: false, at: now } : null), readingFor: () => null, rooms: [room] });
  assert.equal(inRoom[0].room.token, room.token);
  assert.equal(inRoom[0].room.viewers, 2);
  accounts.updateMe(ebi, { shareLiveActivity: false });
  assert.deepEqual(feed.now(leon, { nowFor: () => ({ title: 'Private session', titleKey: 'movie:1' }), readingFor: () => ({ kind: 'book', title: 'Quiet book' }) }), []);
  assert.equal(feed.now(leon, { rooms: [room], nowFor: () => { throw Error('private live activity'); }, readingFor: () => null })[0].room.token, room.token);
  assert.deepEqual(latest(leon).map((i) => i.title), ['Dune'], 'turning off live activity keeps history shared');
  accounts.updateMe(ebi, { shareLiveActivity: true });

  const roomOnly = feed.now(leon, { nowFor: () => null, readingFor: () => null, rooms: [room] });
  assert.deepEqual(roomOnly.map((x) => [x.title, x.room?.token]), [['Dune', room.token]], 'in a room before their own playback shows');
  const shyRoom = { ...room, token: 'b'.repeat(24), hostId: shy.id, faces: [{ id: shy.id, name: 'Shy' }] };
  assert.deepEqual(feed.now(leon, { nowFor: () => null, readingFor: () => null, rooms: [shyRoom] }), [], 'private profiles still show nothing');
  const playing = (titleKey) => feed.now(leon, { nowFor: () => ({ ref: 'm:new-copy', title: 'Secret', titleKey, at: now }), readingFor: () => null });
  assert.deepEqual(playing(null), [], 'an unresolved playback cannot bypass hidden titles');
  assert.deepEqual(playing('movie:2'), [], 'a playback key protects the title before the first watch log entry');
  const hiddenRoom = { ...room, media: { ...room.media, title: 'Secret', titleKey: 'movie:2' } };
  assert.deepEqual(feed.now(leon, { nowFor: () => null, readingFor: () => null, rooms: [hiddenRoom] }), []);

  const setSections = (ids) => profiles.save(ebi, { sections: profiles.profileOf(ebi).sections.map((s) => ({ ...s, on: !ids.includes(s.id) })) });
  await setSections(['ratings', 'reviews', 'liked']);
  db.prepare("INSERT INTO ratings (user_id, title_key, value, title, updated_at) VALUES (?, 'movie:1', 1, 'Dune', ?)").run(ebi.id, now);
  const [unrated] = latest(leon);
  assert.equal(unrated.stars, null);
  assert.equal(unrated.liked, false);
  assert.equal(unrated.review, undefined);
  assert.deepEqual(feed.picks(leon), []);
  await setSections([]);

  db.exec('CREATE TABLE IF NOT EXISTS read_done (user_id INTEGER, kind TEXT, item_id INTEGER, title TEXT, at INTEGER)');
  db.prepare("INSERT INTO read_done VALUES (?, 'book', 3, 'A quiet book', ?)").run(ebi.id, now - 7 * 86400e3);
  assert.equal(feed.page(leon, { now, filter: 'read' }).items.length, 1);
  await setSections(['recent']);
  assert.equal(feed.page(leon, { now, filter: 'read' }).items.length, 0, 'sharing stats alone does not share individual reading activity');
  const quiet = feed.now(leon, { nowFor: () => ({ ref: 'm:movie:1', title: 'Dune', titleKey: 'movie:1', time: 60, duration: 600, at: now }),
    readingFor: () => ({ kind: 'book', title: 'A quiet book', id: 3, at: now }), rooms: [room] });
  assert.deepEqual(quiet.map((x) => [x.title, x.room?.token, x.time]), [['Dune', room.token, null]], 'Recently watched off still shows their room, without their own playback');
  assert.deepEqual(feed.now(leon, { nowFor: () => ({ ref: 'm:movie:1', title: 'Dune', at: now }), readingFor: () => ({ kind: 'book', title: 'A quiet book', at: now }) }), [], 'and nothing else');
  await setSections([]);
  for (let i = 20; i < 185; i++) log(ebi, `movie:${i}`, `Test ${i}`, now - i * 1000);
  const first = feed.page(leon, { now });
  assert.equal(first.items.length, 24);
  assert.ok(first.next);
  log(ebi, 'movie:186', 'Arrived between pages', now);
  const second = feed.page(leon, { now, before: first.next });
  assert.equal(second.items.length, 24);
  assert.ok(second.items.every((it) => !first.items.some((old) => old.id === it.id)));
  assert.equal(feed.page(leon, { now, filter: 'review' }).items[0].title, 'Dune');
  assert.equal(feed.page(leon, { now, filter: 'read' }).items[0].title, 'A quiet book');
  assert.equal(latest(stranger).length, 0);
});

test('friends feed: chapters from a MAL/AniList import or "mark as read" make no comic line', () => {
  // runs on the first test's database (the feed keeps its own handle)
  const make = (email, name) => accounts.updateMe(accounts.userFor({ headers: { 'cf-access-authenticated-user-email': email } }), { name });
  const leon = make('leon2@f.test', 'Leon'), uwu = make('uwu@f.test', 'uwu');
  friends.request(leon, uwu.id); friends.accept(uwu, leon.id);
  const db = accounts.database();
  db.exec(`CREATE TABLE IF NOT EXISTS manga_read (user_id INTEGER NOT NULL, manga_id INTEGER NOT NULL, chapter_id INTEGER NOT NULL,
    page INTEGER NOT NULL DEFAULT 0, pages INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, pos REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, chapter_id))`);
  const now = new Date().setHours(12, 0, 0, 0); // midday: just after midnight the two chapters fell on two days
  const put = db.prepare('INSERT INTO manga_read (user_id, manga_id, chapter_id, page, pages, done, at) VALUES (?, ?, ?, ?, ?, 1, ?)');
  for (let m = 1; m <= 10; m++) for (let c = 0; c < 50; c++) put.run(uwu.id, m, m * 1000 + c, 0, 0, now - 3600e3 - c); // the import
  put.run(uwu.id, 11, 11001, 19, 20, now - 600e3); // read in the reader
  put.run(uwu.id, 11, 11002, 24, 25, now - 300e3);
  const comics = feed.page(leon, { now }).items.filter((i) => i.kind === 'comic');
  assert.deepEqual(comics.map((i) => [i.mangaId, i.chapters]), [[11, 2]]);
});

test('friends feed: a review stays at its original time when more episodes are watched later', () => {
  const reader = accounts.accountFor('review-reader@f.test'), writer = accounts.accountFor('review-writer@f.test');
  friends.request(reader, writer.id); friends.accept(writer, reader.id);
  const db = accounts.database();
  const reviewAt = new Date(2026, 11, 16, 0, 24).getTime();
  const firstWatch = new Date(2026, 11, 15, 15, 23).getTime();
  const nextWatch = new Date(2026, 11, 16, 17, 35).getTime();
  const laterDay = new Date(2026, 11, 17, 10).getTime();
  const watch = db.prepare(`INSERT INTO watch_log
    (user_id, day, ref, title_key, title, season, episode, seconds, finished, first_at, last_at, finished_at)
    VALUES (?, ?, ?, 'tv:123', 'Test Show', 1, ?, 1200, 1, ?, ?, ?)`);
  watch.run(writer.id, localDay(firstWatch), 'x:test:5', 5, firstWatch - 1200e3, firstWatch, firstWatch);
  db.prepare(`INSERT INTO reviews (user_id, title_key, title, text, created_at, updated_at)
    VALUES (?, 'tv:123', 'Test Show', 'Review text', ?, ?)`).run(writer.id, reviewAt, reviewAt);

  const [before] = feed.page(reader, { filter: 'review', now: reviewAt + 1 }).items;
  assert.equal(before.kind, 'review', 'a review on a different diary day gets its own line');
  assert.equal(before.at, reviewAt);
  watch.run(writer.id, localDay(nextWatch), 'x:test:8', 8, nextWatch - 1200e3, nextWatch, nextWatch);
  watch.run(writer.id, localDay(laterDay), 'x:test:9', 9, laterDay - 1200e3, laterDay, laterDay);
  const now = laterDay + 1;
  const all = feed.page(reader, { now }).items;
  assert.deepEqual(all.map((it) => [it.kind, it.at]), [
    ['watch', laterDay], ['watch', nextWatch], ['review', reviewAt], ['watch', firstWatch],
  ]);
  assert.equal(all[2].id, before.id);
  assert.equal(all[2].review.text, 'Review text');
  assert.ok(all.filter((it) => it.kind === 'watch').every((it) => it.review == null));
  assert.deepEqual(feed.page(reader, { filter: 'review', now }).items, [all[2]]);
});

test('friends feed: private mode keeps what a quiet account watched or read since it began out of the feed, week and profile', () => {
  const viewer = accounts.accountFor('quiet-viewer@f.test'), quiet = accounts.accountFor('quiet-one@f.test');
  friends.request(viewer, quiet.id); friends.accept(quiet, viewer.id);
  const db = accounts.database();
  const now = Date.now();
  const began = now - 3 * 3600e3;
  const watch = db.prepare(`INSERT INTO watch_log (user_id, day, ref, title_key, title, season, episode, seconds, finished, first_at, last_at, finished_at)
    VALUES (?, ?, ?, ?, ?, NULL, NULL, 3000, 1, ?, ?, ?)`);
  const before = began - 86400e3, during = now - 3600e3;
  watch.run(quiet.id, localDay(before), 'm:q1', 'movie:701', 'Before', before - 3000e3, before, before);
  watch.run(quiet.id, localDay(during), 'm:q2', 'movie:702', 'During', during - 3000e3, during, during);
  const titles = () => feed.page(viewer, { now }).items.filter((i) => i.who.id === quiet.id).map((i) => i.title);
  assert.deepEqual(titles(), ['During', 'Before']);
  profiles.setQuietSince((id) => (id === quiet.id ? began : null));
  try {
    assert.deepEqual(titles(), ['Before'], 'nothing from since private mode began');
    const row = feed.week(viewer, { now }).find((w) => w.id === quiet.id);
    assert.ok(!row || row.watched === 3000, 'their week stops at when it began');
    assert.deepEqual(profiles.diary(quiet.id, { quiet: true }).entries.map((e) => e.title), ['Before'], 'others see the old diary only');
    assert.deepEqual(profiles.diary(quiet.id).entries.map((e) => e.title), ['During', 'Before'], 'they still see their own');
    assert.deepEqual(feed.week(quiet, { now }).find((w) => w.me).films >= 1, true, 'their own numbers stay whole');
  } finally { profiles.setQuietSince(null); }
  assert.deepEqual(titles(), ['During', 'Before'], 'back when it ends');
});

test('friends feed: "watched" means seen to the end (or the credits), not just started', () => {
  const reader = accounts.accountFor('ended-reader@f.test'), writer = accounts.accountFor('ended-writer@f.test');
  friends.request(reader, writer.id); friends.accept(writer, reader.id);
  const db = accounts.database();
  const at = new Date(2026, 11, 21, 19, 28).getTime(), now = at + 3 * 86400e3;
  const watch = (key, title, seconds, { when = at, finished = 0, place = null, duration = 8000, ep = null } = {}) => {
    const ref = `m:${key}:${ep ?? ''}`;
    db.prepare(`INSERT INTO watch_log (user_id, day, ref, title_key, title, season, episode, seconds, finished, first_at, last_at, finished_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(writer.id, localDay(when), ref, key, title, ep && 1, ep, seconds, finished, when - seconds * 1000, when, finished ? when : null);
    if (place != null) db.prepare('INSERT OR REPLACE INTO progress (user_id, ref, position, duration, updated_at) VALUES (?, ?, ?, ?, ?)').run(writer.id, ref, place * duration, duration, when);
  };
  const titles = () => feed.page(reader, { now }).items.map((i) => i.title).sort();
  watch('movie:701', 'Stopped at 44 minutes', 2641, { place: 0.31 });
  watch('movie:702', 'Closed in the credits', 7000, { place: 0.95 });
  watch('movie:703', 'Skipped to the end', 2500, { place: 0.95 });
  watch('movie:704', 'Finished', 7900, { finished: 1 });
  watch('tv:705', 'Show', 1300, { finished: 1, ep: 1 });
  watch('tv:705', 'Show', 1000, { place: 0.6, duration: 1500, ep: 2 });
  assert.deepEqual(titles(), ['Closed in the credits', 'Finished', 'Show']);
  assert.deepEqual(feed.page(reader, { now }).items.find((i) => i.key === 'tv:705').episodes, [[1, 1]], 'only the finished episode');
  assert.equal(profiles.diary(writer.id).entries.some((e) => e.key === 'movie:701'), true, 'the diary keeps its own rule');

  // The rest of it the next evening: one line, on the day it was finished, and not a rewatch.
  watch('movie:701', 'Stopped at 44 minutes', 5300, { when: at + 86400e3, finished: 1 });
  const line = feed.page(reader, { now }).items.filter((i) => i.key === 'movie:701');
  assert.deepEqual(line.map((i) => [i.day, i.rewatch]), [[localDay(at + 86400e3), false]]);
});

test('a show’s poster follows the season being watched', () => {
  const show = { seasons: [{ season_number: 0, poster_path: null }, { season_number: 1, poster_path: '/one.jpg' }, { season_number: 4, poster_path: '/four.jpg' }] };
  assert.equal(feed.seasonPosterPath({ episodes: [[1, 5], [1, 6]] }, show), '/one.jpg');
  assert.equal(feed.seasonPosterPath({ episodes: [[1, 8], [4, 1]] }, show), '/four.jpg', 'a line over two seasons takes the last');
  assert.equal(feed.seasonPosterPath({ season: 1 }, show), '/one.jpg', 'something playing now');
  assert.equal(feed.seasonPosterPath({ season: 0 }, show), null, 'no poster of its own: the show’s is used');
  assert.equal(feed.seasonPosterPath({ episodes: [] }, show), null);
  assert.equal(feed.seasonPosterPath({ season: 1 }, null), null);
});
