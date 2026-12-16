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
  const now = Date.now();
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

  const items = feed.items(leon, { now });
  assert.deepEqual(items.map((i) => i.title), ['Dune'], 'only the open friend, hidden titles out');
  assert.equal(items[0].kind, 'watch');
  assert.equal(items[0].review.text, 'So good', 'the review joins its watch line');
  assert.equal(items[0].stars, 4.5);

  assert.throws(() => feed.heart(stranger, ebi.id, items[0].id, true), /friends/i);
  assert.throws(() => feed.heart(leon, ebi.id, 'bad', true));
  assert.equal(feed.heart(leon, ebi.id, items[0].id, true).fresh, true);
  assert.equal(feed.heart(leon, ebi.id, items[0].id, true).fresh, false, 'a second heart is the same heart');
  assert.deepEqual(feed.items(leon, { now })[0].hearts, { n: 1, mine: true, names: [] });
  assert.equal(feed.heart(leon, ebi.id, items[0].id, false).n, 0);

  assert.deepEqual(feed.picks(leon).map((p) => p.title), ['Paprika', 'Dune'], 'liked or reviewed 4+ by a friend, not seen yet');
  const week = feed.week(leon, { now });
  assert.deepEqual(week.map((w) => w.name), ['ebi', 'Leon'], 'Shy keeps her numbers to herself');
  assert.equal(week[0].films, 2);

  const right = feed.now(leon, { nowFor: (email) => (email === 'ebi@f.test' ? { ref: 'm:movie:2', title: 'Secret', paused: false, at: now } : email === 'shy@f.test' ? { ref: 'm:movie:3', title: 'Private', at: now } : null), readingFor: () => null });
  assert.deepEqual(right, [], 'a hidden title stays hidden right now too, and private profiles show nothing');

  // A friend in a Watch Together room the viewer may join: Join on their card, even before their own playback shows.
  const room = { token: 'a'.repeat(24), host: 'ebi', hostId: ebi.id, viewers: 2, full: false, playing: true,
    faces: [{ id: ebi.id, name: 'ebi' }, { id: stranger.id, name: 'X' }], media: { kind: 'movie', id: 1, title: 'Dune' } };
  const inRoom = feed.now(leon, { nowFor: (email) => (email === 'ebi@f.test' ? { ref: 'm:movie:1', title: 'Dune', paused: false, at: now } : null), readingFor: () => null, rooms: [room] });
  assert.equal(inRoom[0].room.token, room.token);
  assert.equal(inRoom[0].room.viewers, 2);
  const roomOnly = feed.now(leon, { nowFor: () => null, readingFor: () => null, rooms: [room] });
  assert.deepEqual(roomOnly.map((x) => [x.title, x.room?.token]), [['Dune', room.token]], 'in a room before their own playback shows');
  const shyRoom = { ...room, token: 'b'.repeat(24), hostId: shy.id, faces: [{ id: shy.id, name: 'Shy' }] };
  assert.deepEqual(feed.now(leon, { nowFor: () => null, readingFor: () => null, rooms: [shyRoom] }), [], 'private profiles still show nothing');
  assert.equal(feed.items(stranger, { now }).length, 0);
});
