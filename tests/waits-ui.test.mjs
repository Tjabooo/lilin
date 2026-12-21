// Get it when it's out, on the page (public/waits.js, public/getting-ready.js): the honest words for why something
// can't play now, and the one line each wait shows in You → Waiting for and on the title page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { waitWords, waitLine, nextLook, targetKey, whatOf } from '../public/waits.js';
import { targetKey as serverKey } from '../src/waits.js';
import { readyWords } from '../public/getting-ready.js';

test('"not out yet (comes out …)" and "out, but nobody’s sharing it" are told apart', () => {
  const soon = waitWords('not-out', '2027-01-09');
  assert.match(soon.head, /^Not out yet · comes out .*9/);
  assert.match(soon.sub, /the day it comes out/);
  assert.equal(waitWords('not-out', null).head, 'Not out yet · no release date');
  assert.equal(waitWords('no-seeders').head, 'Out, but nobody’s sharing it right now');
  assert.equal(waitWords('not-found').head, 'Out, but no good copy has turned up yet');
  assert.match(waitWords('stalled').head, /went quiet/);
  for (const r of ['no-seeders', 'not-found', 'stalled']) assert.match(waitWords(r).sub, /keep looking/);
});

test('Getting it ready: unavailable is a calm stop, not a spinner, and says when you are waiting', () => {
  const out = readyWords({ phase: 'unavailable', reason: 'no-seeders', elapsed: 400 });
  assert.equal(out.line, 'Out, but nobody’s sharing it right now');
  assert.equal(out.progress, 0, 'no line that keeps moving');
  assert.doesNotMatch(out.hint, /taking longer/);
  const waiting = readyWords({ phase: 'unavailable', reason: 'not-out', date: '2027-01-09', waiting: true });
  assert.match(waiting.line, /^Not out yet/);
  assert.match(waiting.hint, /^Waiting for it\. You’ll get a notification/);
});

test('each wait’s line: when Lilin looks next, found, here', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  assert.equal(waitLine({ state: 'waiting', reason: 'no-seeders', nextCheck: now + 40 * 60e3 }, now), 'Nobody’s sharing it yet · next look in 40 min');
  assert.equal(waitLine({ state: 'waiting', reason: 'not-found', nextCheck: now + 3 * 3600e3 }, now), 'No good copy yet · next look in 3 h');
  assert.match(waitLine({ state: 'waiting', reason: 'not-out', date: '2027-01-09' }, now), /^Comes out .* · Lilin looks that day$/);
  assert.equal(waitLine({ state: 'coming' }, now), 'Found a good copy · downloading now');
  assert.equal(waitLine({ state: 'here' }, now), 'It’s here. Tap Play.');
  assert.equal(nextLook(now + 30e3, now), 'any minute');
});

test('the page and the server name a wait the same way', () => {
  for (const t of [{ type: 'movie', tmdbId: 603 }, { type: 'tv', tmdbId: 1399, season: 3, episode: 5 }, { type: 'tv', tmdbId: 1399, season: 3 }]) {
    assert.equal(targetKey(t), serverKey(t));
  }
  assert.equal(whatOf({ type: 'tv', season: 1, episode: 7 }), 'S01 E07');
  assert.equal(whatOf({ type: 'movie' }), '');
});
