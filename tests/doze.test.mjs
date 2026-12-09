// "You dozed off" (src/doze.js): which episodes autoplay chained with nobody touching anything, where the last
// real input was, and what Go back / I watched them change.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import * as social from '../src/social.js';
import * as reviews from '../src/reviews.js';
import * as friends from '../src/friends.js';
import * as profiles from '../src/profiles.js';
import * as lb from '../src/letterboxd.js';
import * as lists from '../src/lists.js';
import * as doze from '../src/doze.js';

const MIN = 60_000;
const T0 = new Date('2026-12-01T22:00:00').getTime();
const LEN = 2700; // 45-minute episodes

// A small player: feeds step() the saves a real one sends (one every 15 s of play, then the finishing one).
function player(start = T0) {
  let st = doze.blank(), now = start;
  const save = (ep, extra) => { st = doze.step(st, { ref: `m:e${ep}`, season: 1, episode: ep, duration: LEN, day: social.localDay(now), credit: 0, title: 'Show', now, ...extra }); };
  return {
    get st() { return st; },
    get now() { return now; },
    wait(ms) { now += ms; },
    // Plays episode `ep` from `from` to `to` seconds. touchAt: the position of the last input (person-started or
    // touched episodes); auto: the countdown started it and nobody has touched anything. end: it played through.
    play(ep, { from = 0, to = LEN, auto = false, touchAt = from, end = to >= LEN, rest = null } = {}) {
      let touchWall = now + (touchAt - from) * 1000;
      for (let t = from + 15; t < to; t += 15) {
        now += 15_000;
        const touched = !auto && now >= touchWall;
        save(ep, { auto, time: t, credit: 15, touch: auto ? null : { pos: touched ? touchAt : from, ago: Math.max(0, (now - (touched ? touchWall : start)) / 1000) } });
      }
      if (end) { now += 15_000; save(ep, { auto, time: null, credit: 15, touch: auto ? null : { pos: touchAt, ago: Math.max(0, (now - touchWall) / 1000) }, rest }); }
      else if (rest) save(ep, { auto, time: to, credit: 0, rest });
    },
    save,
  };
}

test('an untouched autoplay chain: anchor at the last input, the chained episodes, and the offer', () => {
  const p = player();
  p.play(5, { touchAt: 1420 });                    // last pressed something at 23:40, then it played on to the end
  p.play(6, { auto: true });
  p.play(7, { auto: true });
  p.play(8, { auto: true, rest: 'asked' });        // nobody answered "Still watching?"
  const { st } = p;
  assert.equal(st.anchor.exact, true);
  assert.deepEqual([st.anchor.season, st.anchor.episode, st.anchor.pos], [1, 5, 1420]);
  assert.deepEqual(st.chain.map((c) => [c.episode, c.done]), [[6, true], [7, true], [8, true]]);
  assert.equal(st.closed.by, 'asked');
  const offer = doze.offerOf(st, p.now + 1000);
  assert.deepEqual({ ...offer, at: 0 }, { season: 1, episode: 5, time: 1420, episodes: [[1, 6], [1, 7], [1, 8]], by: 'asked', at: 0 });
  // the watch time slept through: each chained episode's, and the rest of E5 after the last input
  assert.ok(st.chain.every((c) => Object.values(c.logged).reduce((a, b) => a + b, 0) > 2600));
  const tail = Object.values(st.anchor.tail).reduce((a, b) => a + b, 0);
  assert.ok(tail > 1200 && tail < 1300, `tail ${tail}`);
  // two weeks on nobody has answered: it goes away
  assert.equal(doze.offerOf(st, p.now + 15 * 86400_000), null);
});

test('no offer while it still plays, one once the player has gone quiet after a whole untouched episode', () => {
  const p = player();
  p.play(1, { touchAt: 300 });
  p.play(2, { auto: true });
  p.play(3, { auto: true, to: 600 });
  assert.equal(doze.offerOf(p.st, p.now + 30_000), null, 'still playing');
  const offer = doze.offerOf(p.st, p.now + 10 * MIN);
  assert.equal(offer.by, 'gone');
  assert.deepEqual(offer.episodes, [[1, 2], [1, 3]]);
  // only part of one episode played on its own before the laptop was shut: that is just watching
  const q = player();
  q.play(1, { touchAt: 300 });
  q.play(2, { auto: true, to: 900 });
  assert.equal(doze.offerOf(q.st, q.now + 10 * MIN), null);
});

test('a touch ends the chain: offered when a whole episode went by untouched, gone once they move on by hand', () => {
  const p = player();
  p.play(1, { touchAt: 2000 });
  p.play(2, { auto: true });
  p.play(3, { auto: true, to: 900 });
  p.play(3, { from: 900, to: 960, touchAt: 900, end: false });   // woke up, pressed pause
  assert.equal(p.st.closed.by, 'touch');
  assert.equal(p.st.chain[1].touched, true);
  assert.deepEqual(doze.offerOf(p.st, p.now).episodes, [[1, 2], [1, 3]]);
  // the next day they press play on the first episode they slept through: still the question (the player asks it)...
  p.wait(20 * 3600_000);
  p.play(2, { to: 600, touchAt: 0, end: false });
  assert.equal(doze.offerOf(p.st, p.now)?.episode, 1);
  assert.equal(p.st.back, true);
  // ...until they have watched an episode through by hand
  p.play(2, { from: 600, touchAt: 600 });
  assert.equal(doze.offerOf(p.st, p.now), null);
  assert.equal(p.st.chain.length, 0);

  // playing an episode after the chain by hand answers it too, and so does one before the anchor
  for (const other of [4, 0]) {
    const r = player();
    r.play(1, { touchAt: 2000 });
    r.play(2, { auto: true });
    r.play(3, { auto: true, to: 900 });
    r.wait(3600_000);
    r.play(other, { to: 120, end: false });
    assert.equal(r.st.chain.length, 0, `episode ${other}`);
  }

  // woke up, pressed something, fell asleep again and the season ended there: still offered
  const w = player();
  w.play(1, { touchAt: 2000 });
  w.play(2, { auto: true });
  w.play(3, { auto: true, to: 600 });
  w.play(3, { from: 600, touchAt: 600 });
  assert.deepEqual(doze.offerOf(w.st, w.now + 60 * MIN)?.episodes, [[1, 2], [1, 3]]);

  // touched in the very episode autoplay started: nothing whole was slept through
  const q = player();
  q.play(1, { touchAt: 100 });
  q.play(2, { auto: true, to: 1200 });
  q.play(2, { from: 1200, to: 1260, touchAt: 1200, end: false });
  assert.equal(doze.offerOf(q.st, q.now), null);
});

test('a new chain after a touch starts from that touch and replaces the old offer', () => {
  const p = player();
  p.play(1, { touchAt: 2000 });
  p.play(2, { auto: true });
  p.play(3, { auto: true, to: 600 });
  p.play(3, { from: 600, touchAt: 600 });        // touched at 10:00, played to the end, the countdown went on
  p.play(4, { auto: true });
  p.play(5, { auto: true, to: 300 });
  assert.deepEqual([p.st.anchor.episode, p.st.anchor.pos], [3, 600]);
  assert.deepEqual(p.st.chain.map((c) => c.episode), [4, 5]);
  assert.equal(p.st.closed, null);
});

test('TV apps (no touch position): going back lands on the first chained episode', () => {
  const p = player();
  const tv = (ep, extra) => p.save(ep, { credit: 15, ...extra });
  tv(5, { auto: false, time: 600 });
  // the TV's own last save of E5 comes after its countdown fired (flagged auto): E5 is in the chain, but touched
  tv(5, { auto: true, time: null });
  tv(6, { auto: true, time: 600 });
  assert.equal(p.st.anchor.exact, false);
  assert.deepEqual(p.st.chain.map((c) => [c.episode, Boolean(c.touched)]), [[5, true], [6, false]]);
  assert.equal(doze.offerOf(p.st, p.now + 10 * MIN), null, 'no whole untouched episode yet');
  tv(6, { auto: true, time: null });
  tv(7, { auto: true, time: 300 });
  const offer = doze.offerOf(p.st, p.now + 10 * MIN);
  assert.deepEqual([offer.season, offer.episode, offer.time], [1, 5, null]);
  const plan = doze.undoPlan(p.st);
  assert.deepEqual(plan.resume, { ref: 'm:e5', season: 1, episode: 5, time: 0, duration: LEN });
  assert.deepEqual(plan.reset, ['m:e5', 'm:e6', 'm:e7']);
});

test('the sleep timer: the same episode is the chain, offered only when the pause came long after the last input', () => {
  const p = player();
  p.play(5, { to: 1500, touchAt: 600, end: false });
  p.play(5, { from: 1500, to: 1500, auto: true, rest: 'timer' });   // the timer paused it at 25:00
  assert.deepEqual(p.st.chain.map((c) => [c.episode, c.touched, c.done]), [[5, true, false]]);
  const offer = doze.offerOf(p.st, p.now);
  assert.deepEqual([offer.by, offer.episode, offer.time], ['timer', 5, 600]);
  const q = player();
  q.play(5, { to: 1500, touchAt: 1300, end: false });
  q.play(5, { from: 1500, to: 1500, auto: true, rest: 'timer' });
  assert.equal(doze.offerOf(q.st, q.now), null, 'paused 3 minutes after they pressed something');
});

test('a last input during the credits is not somewhere to go back to: the first chained episode from the top', () => {
  const p = player();
  p.play(5, { touchAt: 2650 });
  p.play(6, { auto: true });
  p.play(7, { auto: true, to: 300 });
  assert.equal(p.st.anchor.exact, false);
  assert.deepEqual([p.st.anchor.episode, p.st.anchor.pos], [6, 0]);
  // an input from yesterday isn't where this chain started either
  const q = player();
  q.play(5, { to: 600, touchAt: 300, end: false });
  q.wait(8 * 3600_000);
  q.save(6, { auto: true, time: 100, credit: 15 });
  assert.equal(q.st.anchor.exact, false);
});

test('ticking episodes by hand answers the offer; a tick before the anchor leaves it', () => {
  const p = player();
  p.play(5, { touchAt: 1420 });
  p.play(6, { auto: true });
  p.play(7, { auto: true, to: 300 });
  p.save(2, { auto: false, time: null, manual: true });
  assert.equal(p.st.chain.length, 2);
  p.save(7, { auto: false, time: null, manual: true });
  assert.equal(p.st.chain.length, 0);
});

test('undoPlan and keepPlan', () => {
  const p = player();
  p.play(5, { touchAt: 1420 });
  p.play(6, { auto: true });
  p.play(7, { auto: true, to: 900 });
  const undo = doze.undoPlan(p.st);
  assert.deepEqual(undo.resume, { ref: 'm:e5', season: 1, episode: 5, time: 1420 - doze.LEAD_IN, duration: LEN });
  assert.deepEqual(undo.reset, ['m:e6', 'm:e7']);
  assert.deepEqual(undo.unfinish.map((u) => u.episode), [6, 7, 5]);
  assert.deepEqual(undo.unlog.map((u) => u.ref), ['m:e6', 'm:e7', 'm:e5']);
  const keep = doze.keepPlan(p.st);
  assert.deepEqual(keep.finish.map((f) => f.episode), [6], 'only the one that played through');
  assert.equal(doze.undoPlan(doze.blank()), null);
  assert.equal(doze.keepPlan(doze.blank()), null);
  // an input in the first half minute: from the top
  const q = player();
  q.play(5, { touchAt: 20 });
  q.play(6, { auto: true });
  q.play(7, { auto: true, to: 60 });
  assert.equal(doze.undoPlan(q.st).resume.time, 0);
});

// ---------- with the database: progress, the watch log, the diary ----------
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-doze-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  reviews.initReviews(); friends.initFriends(); profiles.initProfiles(); lb.initLetterboxd(); lists.initLists();
  return accounts.updateMe(accounts.userFor({ headers: { 'cf-access-authenticated-user-email': 'anna@example.test' } }), { name: 'Anna' });
}
const KEY = 'tv:1399';
// What POST /api/me/progress does with a save (server.js), for one episode played from `from` to `to`.
function watch(user, clock, ep, { from = 0, to = LEN, auto = false, touchAt = from, end = to >= LEN, rest = null } = {}) {
  const about = { titleKey: KEY, title: 'Show', season: 1, episode: ep };
  const ref = `m:e${ep}`;
  const touchWall = clock.now + (touchAt - from) * 1000;
  const send = (time, watched, extra = {}) => {
    const touched = clock.now >= touchWall;
    const touch = auto ? undefined : { pos: touched ? touchAt : from, ago: Math.max(0, (clock.now - (touched ? touchWall : clock.now)) / 1000) };
    accounts.saveProgress(user.id, ref, time, LEN);
    const finished = !auto && time == null;
    const credit = social.logWatch(user.id, { ref, about, watched, finished, now: clock.now });
    doze.noteSave(user.id, about, { ref, auto, time, duration: LEN, credit, watched, touch, ...extra }, clock.now);
  };
  for (let t = from + 15; t < to; t += 15) { clock.now += 15_000; send(t, 15); }
  if (end) { clock.now += 15_000; send(null, 15, { rest }); } else if (rest) send(to, 0, { rest });
}
const logOf = (user) => Object.fromEntries(accounts.database().prepare('SELECT episode, SUM(seconds) AS s, MAX(finished) AS f FROM watch_log WHERE user_id = ? GROUP BY episode').all(user.id)
  .map((r) => [r.episode, [Math.round(r.s), r.f]]));
const save = (userId, ref, time, duration) => accounts.saveProgress(userId, ref, time, duration);

test('Go back: chained episodes are un-watched everywhere and the show resumes before the last input', () => {
  const anna = setup();
  const clock = { now: T0 - 5 * 3600_000 }; // early enough that the whole evening is one diary day
  watch(anna, clock, 4);
  watch(anna, clock, 5, { touchAt: 1420 });
  watch(anna, clock, 6, { auto: true });
  watch(anna, clock, 7, { auto: true });
  watch(anna, clock, 8, { auto: true, to: 1200, rest: 'asked' });
  const morning = clock.now + 8 * 3600_000;

  // as it stands: E5 finished (a person started it), the chained ones not, and all of them in the diary
  assert.deepEqual(social.lastFinished(anna.id)[KEY].episode, 5);
  assert.deepEqual(profiles.diary(anna.id).entries[0].episodes, [[1, 4], [1, 5], [1, 6], [1, 7], [1, 8]]);
  assert.equal(accounts.progressOf(anna.id)['m:e8'].time, 1200);
  const { offers } = doze.offersOf(anna.id, morning);
  assert.deepEqual([offers[KEY].episode, offers[KEY].time, offers[KEY].by], [5, 1420, 'asked']);

  const done = doze.answer(anna.id, KEY, 'back', { saveProgress: save }, morning);
  assert.deepEqual(done.resume, { season: 1, episode: 5, time: 1405, ref: 'm:e5' });
  assert.deepEqual(done.episodes, [[1, 6], [1, 7], [1, 8]]);
  // resume points: only E5, just before the last input
  const progress = accounts.progressOf(anna.id);
  assert.deepEqual(Object.keys(progress), ['m:e5']);
  assert.equal(progress['m:e5'].time, 1405);
  // watch log: the chained episodes are gone, E5 keeps what was watched up to the last input and isn't finished
  const log = logOf(anna);
  assert.deepEqual(Object.keys(log).map(Number), [4, 5]);
  assert.equal(log[5][1], 0);
  assert.ok(log[5][0] > 1380 && log[5][0] < 1460, `E5 seconds ${log[5][0]}`);
  assert.equal(social.lastFinished(anna.id)[KEY].episode, 4, 'Up next is E5 again');
  assert.deepEqual(social.finishedEpisodes(anna.id)[KEY], ['1:4']);
  // the diary doesn't keep them
  assert.deepEqual(profiles.diary(anna.id).entries[0].episodes, [[1, 4], [1, 5]]);
  // answered: no offer, and other devices are told which local resume points to drop
  const after = doze.offersOf(anna.id, morning + 1000);
  assert.deepEqual(after.offers, {});
  assert.deepEqual(after.undone.sort(), ['m:e6', 'm:e7', 'm:e8']);
  assert.equal(doze.answer(anna.id, KEY, 'back', { saveProgress: save }, morning + 2000), null, 'answering twice changes nothing');
  // two weeks later the note for other devices is gone (checked on a copy of the clock, the evening goes on below)
  assert.deepEqual(doze.offersOf(anna.id, morning + 15 * 86400_000), { offers: {}, undone: [] });

  // watching on from there: E5 finishes for real, and a new chain starts from the new spot
  clock.now = morning + 3000;
  watch(anna, clock, 5, { from: 1405, touchAt: 1405 });
  assert.equal(social.lastFinished(anna.id)[KEY].episode, 5);
  watch(anna, clock, 6, { auto: true, to: 300 });
  assert.equal(doze.offersOf(anna.id, clock.now + 10 * MIN).offers[KEY], undefined, 'part of one episode is not sleep');
});

test('I watched them: the chained episodes that played through count as finished, the open one keeps its place', () => {
  const anna = setup();
  const clock = { now: T0 };
  watch(anna, clock, 5, { touchAt: 1420 });
  watch(anna, clock, 6, { auto: true });
  watch(anna, clock, 7, { auto: true });
  watch(anna, clock, 8, { auto: true, to: 1200, rest: 'asked' });
  assert.deepEqual(social.finishedEpisodes(anna.id)[KEY], ['1:5']);
  const done = doze.answer(anna.id, KEY, 'keep', { saveProgress: save }, clock.now + 3600_000);
  assert.deepEqual(done.finished, [[1, 6], [1, 7]]);
  assert.deepEqual(social.finishedEpisodes(anna.id)[KEY].sort(), ['1:5', '1:6', '1:7']);
  assert.equal(social.lastFinished(anna.id)[KEY].episode, 7);
  assert.equal(accounts.progressOf(anna.id)['m:e8'].time, 1200);
  assert.deepEqual(doze.offersOf(anna.id, clock.now + 3600_000 + 1), { offers: {}, undone: [] });
  // watch time is untouched
  assert.ok(logOf(anna)[6][0] > 2600);
});

test('ticked by hand, bad input, other people', () => {
  const anna = setup();
  const ben = accounts.updateMe(accounts.userFor({ headers: { 'cf-access-authenticated-user-email': 'ben@example.test' } }), { name: 'Ben' });
  const clock = { now: T0 };
  watch(anna, clock, 5, { touchAt: 1420 });
  watch(anna, clock, 6, { auto: true });
  watch(anna, clock, 7, { auto: true, to: 600 });
  const later = clock.now + 10 * MIN;
  assert.ok(doze.offersOf(anna.id, later).offers[KEY]);
  assert.deepEqual(doze.offersOf(ben.id, later), { offers: {}, undone: [] }, 'offers are per person');
  assert.equal(doze.answer(ben.id, KEY, 'back', { saveProgress: save }, later), null);
  assert.throws(() => doze.answer(anna.id, 'movie:1', 'back', { saveProgress: save }), /Which show/);
  assert.throws(() => doze.answer(anna.id, KEY, 'maybe', { saveProgress: save }), /Which show/);
  assert.equal(doze.noteSave(anna.id, { titleKey: 'movie:5', season: null, episode: null }, { ref: 'm:x', time: 5, duration: 100 }), null, 'films have no chains');
  assert.equal(doze.noteSave(anna.id, { titleKey: KEY, season: 1, episode: 2 }, { ref: 'nope', time: 5, duration: 100 }), null);
  doze.marked(anna.id, KEY, 1, [1, 2], later);
  assert.ok(doze.offersOf(anna.id, later).offers[KEY], 'earlier episodes ticked: still offered');
  doze.marked(anna.id, KEY, 1, [6], later);
  assert.deepEqual(doze.offersOf(anna.id, later).offers, {});
});

test('the setting: Ask if I am still watching after 2 / 3 / 4 episodes or never', () => {
  const anna = setup();
  assert.equal(anna.settings.stillWatching, 3);
  assert.equal(accounts.updateMe(anna, { stillWatching: 2 }).settings.stillWatching, 2);
  assert.equal(accounts.updateMe(accounts.userById(anna.id), { stillWatching: '0' }).settings.stillWatching, 0);
  assert.equal(accounts.updateMe(accounts.userById(anna.id), { stillWatching: 7 }).settings.stillWatching, 0, 'unknown values are ignored');
  assert.equal(accounts.updateMe(accounts.userById(anna.id), { stillWatching: 3 }).settings.stillWatching, 3);
  assert.deepEqual(doze.ASK_AFTER, [2, 3, 4, 0]);
});
