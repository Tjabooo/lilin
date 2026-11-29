// The TV apps' library screensaver: the deck (src/screensaver.js) and the TV app's rules around it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import * as social from '../src/social.js';
import { setHidden } from '../src/profile-hidden.js';
import { titlesOf, picksFor, lineFor, buildDeck, deckFor, RECENT_DAYS } from '../src/screensaver.js';
import { gatewayAllows } from '../src/tv-gateway.js';

const DAY = 86400000;
const NOW = Date.UTC(2026, 10, 29, 12);
const img = (n) => `https://image.tmdb.org/t/p/w780/b${n}.jpg`;

// A library view the way /api/library sends it: yours (items, with addedAt), the rest of the server, and the shows.
function view() {
  return {
    items: [
      { id: 'f1', tmdbId: 603, filmTitle: 'The Matrix', year: 1999, backdrop: img(1), addedAt: NOW - 2 * DAY },
      { id: 'f2', tmdbId: 604, filmTitle: 'The Matrix Reloaded', year: 2003, backdrop: img(2), addedAt: NOW - 40 * DAY },
      { id: 'e1', show: 'tv-1399', season: 1, episode: 1, addedAt: NOW - 90 * DAY },
      { id: 'e2', show: 'tv-1399', season: 1, episode: 2, addedAt: NOW - 1 * DAY },
      { id: 'f3', tmdbId: null, title: 'home video', addedAt: NOW - DAY }, // TMDB doesn't know it: no slide
    ],
    server: [
      { id: 's1', tmdbId: 27205, filmTitle: 'Inception', year: 2010, backdrop: img(3) },
      { id: 's2', show: 'tv-66732', season: 2, episode: 1 },
      { id: 's3', tmdbId: 11, filmTitle: 'Star Wars', year: 1977, backdrop: null }, // no picture to fall back on
    ],
    shows: [
      { id: 'tv-1399', tmdbId: 1399, title: 'Game of Thrones', year: 2011, backdrop: img(4), poster: 'p' },
      { id: 'tv-66732', tmdbId: 66732, title: 'Stranger Things', year: 2016, backdrop: img(5) },
    ],
  };
}

test('titles: one per film or show, yours marked with when they came in, the server’s without whose', () => {
  const t = titlesOf(view());
  assert.deepEqual([...t.keys()].toSorted(), ['movie:11', 'movie:27205', 'movie:603', 'movie:604', 'tv:1399', 'tv:66732']);
  const got = t.get('tv:1399');
  assert.equal(got.mine, true);
  assert.equal(got.firstAdded, NOW - 90 * DAY);
  assert.equal(got.lastAdded, NOW - DAY);
  assert.equal(got.backdrop, img(4));
  assert.equal(t.get('movie:27205').mine, false);
  assert.equal(t.get('movie:27205').firstAdded, null);
  assert.equal(t.get('tv:66732').title, 'Stranger Things');
});

test('the line: someone’s pick first, then added this week, then a new episode; nothing for old titles', () => {
  const t = titlesOf(view());
  assert.deepEqual(lineFor(t.get('movie:603'), 'ebi', NOW), { kind: 'pick', name: 'ebi' });
  assert.deepEqual(lineFor(t.get('movie:603'), '', NOW), { kind: 'added', at: NOW - 2 * DAY });
  assert.deepEqual(lineFor(t.get('tv:1399'), '', NOW), { kind: 'episode', at: NOW - DAY }, 'an old show with a new episode');
  assert.equal(lineFor(t.get('movie:604'), '', NOW), null);
  assert.equal(lineFor(t.get('movie:27205'), '', NOW), null, 'not yours: no "added"');
  const edge = { ...t.get('movie:603'), firstAdded: NOW - RECENT_DAYS * DAY - 1 };
  assert.equal(lineFor(edge, '', NOW), null, 'older than the last few days');
});

test('the deck: lines and plain slides take turns, newest first; disliked and pictureless titles stay out', () => {
  const t = titlesOf(view());
  const picks = new Map([['movie:27205', 7]]);
  let seed = 1;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const deck = buildDeck(t, picks, { now: NOW, rand, nameOf: (id) => (id === 7 ? 'ebi' : ''), disliked: new Set(['movie:604']) });
  const keys = deck.map((s) => s.key);
  assert.ok(!keys.includes('movie:604'), 'you gave it a thumbs down');
  assert.ok(!keys.includes('movie:11'), 'no backdrop');
  assert.equal(keys.length, 4);
  // Lined slides: the newest arrival first (Game of Thrones' new episode yesterday), then a plain one, and so on.
  assert.deepEqual(deck[0], { key: 'tv:1399', type: 'tv', tmdbId: 1399, title: 'Game of Thrones', year: 2011, backdrop: img(4), poster: 'p', line: { kind: 'episode', at: NOW - DAY } });
  assert.equal(deck[1].line, undefined);
  assert.deepEqual(deck[2].line, { kind: 'added', at: NOW - 2 * DAY });
  assert.deepEqual(deck.find((s) => s.key === 'movie:27205').line, { kind: 'pick', name: 'ebi' });
  assert.equal(buildDeck(t, picks, { now: NOW, rand, limit: 2 }).length, 2);
});

test('picks follow Liked by: most recent liker, never restricted people or someone hiding the title', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-screensaver-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: ['owner@example.test'], mediaDir: null });
  const make = (email, name) => accounts.updateMe(accounts.userFor({ headers: { 'cf-access-authenticated-user-email': email } }), { name });
  const owner = make('owner@example.test', 'Oliver');
  const ebi = make('ebi@example.test', 'ebi');
  const mum = make('mum@example.test', 'Mum');
  const kid = make('kid@example.test', 'Kid');
  const nameOf = (id) => accounts.userById(id)?.name || '';
  social.rate(ebi.id, 'movie:603', 1, 'The Matrix');
  social.rate(mum.id, 'tv:1399', 1, 'Game of Thrones');
  social.rate(kid.id, 'movie:27205', 1, 'Inception');
  social.rate(owner.id, 'movie:604', 1, 'The Matrix Reloaded'); // your own like isn't a pick for you
  const keys = ['movie:603', 'tv:1399', 'movie:27205', 'movie:604', 'junk'];
  const forOwner = () => Object.fromEntries([...picksFor(accounts.userById(owner.id), keys)].map(([k, id]) => [k, nameOf(id)]));
  assert.deepEqual(forOwner(), { 'movie:603': 'ebi', 'tv:1399': 'Mum', 'movie:27205': 'Kid' });

  accounts.updateUser(mum.id, { restricted: true });
  setHidden(kid.id, 'movie:27205', true);
  assert.deepEqual(forOwner(), { 'movie:603': 'ebi' }, 'Mum is restricted; Kid hides Inception from their profile');
  assert.equal(picksFor(accounts.userById(mum.id), keys).size, 0, 'a restricted person sees nobody’s picks');

  const deck = deckFor(accounts.userById(owner.id), view(), { nameOf, disliked: new Set(), now: NOW, rand: () => 0.5 });
  assert.deepEqual(deck.slides.find((s) => s.key === 'movie:603').line, { kind: 'pick', name: 'ebi' }, 'a pick beats "added"');
  assert.equal(deck.at, NOW);
});

test('TV app: the deck route passes the gateway, and only menus let the screensaver in', () => {
  assert.ok(gatewayAllows('/api/tv/screensaver'));
  const src = (f) => fs.readFileSync(new URL(`../tv/rust/src/screens/${f}`, import.meta.url), 'utf8');
  for (const f of ['discover.rs', 'grid.rs', 'search.rs', 'show.rs', 'svt.rs', 'title.rs', 'live.rs']) assert.match(src(f), /fn idle_ok\(&self\) -> bool \{\s*true/, f);
  for (const f of ['player.rs', 'ready.rs', 'pair.rs', 'profiles.rs']) assert.doesNotMatch(src(f), /fn idle_ok/, `${f}: never over playback, the pause screen or sign-in`);
  const live = src('live.rs');
  assert.ok(live.indexOf('fn idle_ok') < live.indexOf('impl Screen for LivePlayer'), 'the Live TV guide, not the channel player');
  const saver = src('screensaver.rs');
  assert.match(saver, /fn passive\(&self\) -> bool \{\s*true/, 'closing it leaves the screen below as it was');
  assert.match(saver, /Some\("off"\) => 0,\s*Some\("15"\) => 15,\s*_ => 5,/, 'Off, 5 or 15 minutes; five by default');
  const lib = fs.readFileSync(new URL('../tv/rust/src/lib.rs', import.meta.url), 'utf8');
  assert.match(lib, /a\.cx\.idle\.from = a\.cx\.now;/, 'every key starts the wait over');
});
