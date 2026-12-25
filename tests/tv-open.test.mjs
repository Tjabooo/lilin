import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createTvOpen, cleanTitle } from '../src/tv-open.js';
import { createTvProfiles } from '../src/tv-profiles.js';

const film = cleanTitle({ type: 'movie', id: 603, title: 'The Matrix', year: 1999, poster: 'https://image.tmdb.org/t/p/w500/a.jpg' });

test('only what a title page needs goes to the TV', () => {
  assert.deepEqual(cleanTitle({ type: 'tv', id: '1399', title: 'A\nB', poster: 'javascript:x', backdrop: 'http://evil/x.jpg', year: 'x', token: 1 }),
    { type: 'tv', id: 1399, title: 'A B', overview: '', poster: null, backdrop: null, year: null });
  for (const bad of [null, {}, { type: 'svt', id: 1 }, { type: 'movie', id: 0 }, { type: 'movie', id: '1/2' }]) assert.equal(cleanTitle(bad), null);
});

test('a title reaches the TV that waits, and the sender hears when it’s open', async () => {
  const open = createTvOpen({ waitMs: 1000, answerMs: 200 });
  const ask = open.listen('tv1', { userId: 1, name: 'LG TV' });
  assert.deepEqual(open.reachable({ userId: 1 }).map((x) => x.name), ['LG TV']);
  assert.deepEqual(open.reachable({ userId: 2, atHome: true }), []);
  const sent = open.send('tv1', film);
  const { open: got } = await ask;
  assert.equal(got.id, 603);
  const next = open.listen('tv1', { userId: 1 }, { got: got.id_sent });
  assert.equal(await sent, true);
  open.close();
  assert.equal((await next).open, null);
});

test('a TV that doesn’t open it, hangs up or changes profile says no', async () => {
  const open = createTvOpen({ waitMs: 1000, answerMs: 40 });
  const ask = open.listen('tv1', { userId: 1 });
  assert.equal(await open.send('tv1', film), false); // taken, never confirmed (a video started meanwhile)
  await ask;
  let hangUp;
  const gone = open.listen('tv1', { userId: 1 }, { onGone: (fn) => { hangUp = fn; } });
  hangUp();
  await gone;
  assert.deepEqual(open.reachable({ userId: 1 }), []);
  const late = open.send('tv1', film);
  const other = open.listen('tv1', { userId: 2 }); // someone else picked their profile: it isn't theirs to see
  assert.equal(await late, false);
  open.close();
  assert.equal((await other).open, null);
  assert.equal(await open.send('nope', film), false);
});

test('the shared home TV can be reached from home', async () => {
  const open = createTvOpen({ waitMs: 1000 });
  open.listen('tv1', { userId: 5, home: true, name: 'Samsung TV' });
  assert.equal(open.reachable({ userId: 1, atHome: true }).length, 1);
  assert.equal(open.reachable({ userId: 1, atHome: false }).length, 0);
  open.close();
});

test('House lists the TVs, not the browsers someone tried the app in', () => {
  const db = new DatabaseSync(':memory:');
  let t = 1e12;
  const tvs = createTvProfiles(db, { now: () => t });
  const kind = (ua) => (/Web0S/.test(ua) ? 'LG TV' : null);
  const lg = tvs.inbox(null, { who: 'a@x', agent: 'Web0S' }).device;
  tvs.inbox(null, { who: 'home', agent: 'Linux Chrome' });
  tvs.inbox(null, { who: 'home' });
  tvs.inbox(null, { who: 'b@x' });
  tvs.beat(lg, { app: '0123456789abcdef', video: true, who: 'c@x', agent: 'Web0S' });
  tvs.beat('x'.repeat(43), { app: '0123456789abcdef' }); // a key nobody gave out
  const list = tvs.list(kind);
  assert.deepEqual(list.map((x) => [x.kind, x.who, x.on, x.playing, x.app]), [['LG TV', 'c@x', true, true, '0123456789abcdef'], [null, 'b@x', false, false, null]]);
  assert.equal(tvs.uses('c@x', kind), true);
  assert.equal(tvs.uses('home', kind), false);
  t += 200_000;
  assert.equal(tvs.list(kind)[0].on, false);
  t += 31 * 86400_000;
  assert.deepEqual(tvs.list(kind), []);
});
