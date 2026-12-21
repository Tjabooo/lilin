// Something off? after an early close: when the page may ask (public/exit-why.js offerRule), when the server lets it
// ask this person (src/exit-why.js askRule), what each answer offers, and the owners' report.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { offerRule, followUp, likelyReason, REASONS } from '../public/exit-why.js';
import * as xw from '../src/exit-why.js';

const MIN = 60000, H = 3600000, DAY = 24 * H;
// A film closed after 40 s, nothing else special.
const early = (over = {}) => ({ kind: 'lib', id: 'f1', live: false, room: false, cast: false, auto: false, finished: false, loaded: true,
  played: 40, position: 1240, duration: 7200, openMs: 60000, waitedMs: 0, stalls: 0, errors: 0, ...over });

test('the page asks only about a real early exit from a film or episode', () => {
  assert.equal(offerRule(early()).offer, true);
  assert.equal(offerRule(early({ kind: 'part' })).offer, true, 'Play now counts');
  const no = (over) => offerRule(early(over)).why;
  assert.equal(offerRule(null).why, 'none');
  assert.equal(no({ kind: 'clip' }), 'kind');
  assert.equal(no({ kind: 'note' }), 'kind');
  assert.equal(no({ kind: 'moment' }), 'kind');
  assert.equal(no({ live: true }), 'live');
  assert.equal(no({ room: true }), 'room', 'never in Watch Together');
  assert.equal(no({ cast: true }), 'cast');
  assert.equal(no({ auto: true }), 'autoplay', 'an episode the countdown started: done for the night');
  assert.equal(no({ finished: true }), 'finished');
  assert.equal(no({ played: 151 }), 'watched', 'over 2½ minutes played is watching');
  assert.equal(offerRule(early({ played: 150 })).offer, true);
  assert.equal(no({ played: 1 }), 'blink', 'a mis-tap');
  assert.equal(offerRule(early({ played: 1, stalls: 1 })).offer, true, 'a blink that stalled still counts');
  assert.equal(offerRule(early({ played: 0.5, errors: 1 })).offer, true);
  assert.equal(no({ position: 6000 }), 'end', 'jumped to near the end');
  assert.equal(offerRule(early({ position: 5700 })).offer, true);
  assert.equal(no({ duration: 300, position: 30 }), 'short', 'extras and trailers');
  assert.equal(no({ openMs: 21 * MIN }), 'stale', 'left open a long time');
  // resumed half way: the sitting is what counts, not the film's start
  assert.equal(offerRule(early({ position: 3600, played: 60 })).offer, true);
});

test('closing before it loaded: only after a real wait', () => {
  assert.equal(offerRule(early({ loaded: false, played: 0, position: 0, waitedMs: 3000 })).why, 'blink');
  assert.equal(offerRule(early({ loaded: false, played: 0, position: 0, waitedMs: 9000 })).offer, true);
  assert.equal(offerRule(early({ loaded: false, played: 0, position: 0, waitedMs: 2000, errors: 1 })).offer, true);
  assert.equal(offerRule(early({ loaded: false, waitedMs: 30 * MIN, openMs: 30 * MIN })).why, 'stale');
});

test('the likely answer is marked only when the numbers say so', () => {
  assert.equal(likelyReason(early()), null);
  assert.equal(likelyReason(early({ stalls: 1, stallMs: 2000 })), null);
  assert.equal(likelyReason(early({ stalls: 2 })), 'stutter');
  assert.equal(likelyReason(early({ stalls: 1, stallMs: 9000 })), 'stutter');
  assert.equal(likelyReason(early({ fatal: true })), 'stutter');
  assert.equal(likelyReason(early({ loaded: false, waitedMs: 20000 })), 'stutter');
  assert.deepEqual(REASONS().map(([k]) => k), xw.REASONS, 'the page and the server agree on the answers');
});

test('each answer offers something useful where it can', () => {
  const ids = (r, f) => (followUp(r, f)?.actions || []).map((a) => a.id);
  assert.equal(followUp('just', early()), null, 'Just looking: nothing more');
  assert.deepEqual(ids('stutter', early({ lighter: '720' })), ['resume-lighter', 'lighter-here']);
  assert.equal(followUp('stutter', early({ lighter: '720' })).actions[0].primary, true);
  assert.deepEqual(ids('stutter', early({ lighter: '720', canResume: false })), ['lighter-here']);
  assert.deepEqual(ids('stutter', early({ kind: 'part', lighter: '720' })), [], 'still downloading: nothing to switch');
  assert.deepEqual(ids('stutter', early()), [], 'no lighter stream on this browser');
  assert.deepEqual(ids('subs', early({ subName: 'English' })), ['subs-menu']);
  assert.match(followUp('subs', early({ subName: 'English' })).line, /English/);
  assert.match(followUp('subs', early()).line, /off/);
  assert.deepEqual(ids('audio', early({ audioN: 3 })), ['audio-menu']);
  assert.deepEqual(ids('audio', early({ audioN: 1, otherVersion: { id: 'v2' } })), ['other-version']);
  assert.deepEqual(ids('audio', early({ audioN: 1 })), []);
  assert.deepEqual(ids('wrong', early()), []);
  assert.match(followUp('wrong', early()).line, /owners/);
  assert.deepEqual(ids('picture', early({ better: { label: '2160p' }, onLighter: true })), ['better-version'], 'a sharper version first');
  assert.deepEqual(ids('picture', early({ onLighter: true })), ['resume-original', 'original-here']);
  assert.deepEqual(ids('picture', early({ upgradeLabel: 'Get a sharper copy' })), ['upgrade']);
  assert.deepEqual(ids('picture', early()), []);
});

test('the server asks a person at most once a day, never twice per title, and backs off', () => {
  const now = Date.UTC(2026, 11, 21, 20);
  const rec = (agoMs, key, reason = null) => ({ at: now - agoMs, key, reason, answeredAt: reason ? now - agoMs + 5000 : null });
  assert.deepEqual(xw.askRule([], 'movie:1', now), { ask: true, why: null });
  assert.equal(xw.askRule([], null, now).why, 'unknown');
  assert.equal(xw.askRule([rec(2 * H, 'movie:2', 'stutter')], 'movie:1', now).why, 'today');
  assert.equal(xw.askRule([rec(19 * H, 'movie:2')], 'movie:1', now).why, 'today');
  assert.equal(xw.askRule([rec(21 * H, 'movie:2', 'subs')], 'movie:1', now).ask, true, 'a day later is fine');
  assert.equal(xw.askRule([rec(200 * DAY, 'movie:1', 'subs')], 'movie:1', now).why, 'title', 'never twice about one title');
  assert.equal(xw.askRule([rec(2 * DAY, 'tv:9', 'just')], 'tv:9', now).why, 'title');
  // keeps saying Just looking: quiet for a month
  const looking = [rec(2 * DAY, 'movie:2', 'just'), rec(4 * DAY, 'movie:3', 'subs'), rec(6 * DAY, 'movie:4', 'just')];
  assert.equal(xw.askRule(looking, 'movie:1', now).why, 'looking');
  assert.equal(xw.askRule(looking, 'movie:1', now + 27 * DAY).why, 'looking');
  assert.equal(xw.askRule(looking, 'movie:1', now + 31 * DAY).ask, true);
  assert.equal(xw.askRule([rec(2 * DAY, 'movie:2', 'just'), rec(4 * DAY, 'movie:3', 'stutter'), rec(6 * DAY, 'movie:4', 'subs')], 'movie:1', now).ask, true, 'one Just looking is fine');
  // lets three cards in a row go by: quiet for two weeks; an answer in between resets it
  const ignored = [rec(2 * DAY, 'movie:2'), rec(4 * DAY, 'movie:3'), rec(6 * DAY, 'movie:4')];
  assert.equal(xw.askRule(ignored, 'movie:1', now).why, 'ignored');
  assert.equal(xw.askRule(ignored, 'movie:1', now + 11 * DAY).why, 'ignored');
  assert.equal(xw.askRule(ignored, 'movie:1', now + 15 * DAY).ask, true);
  assert.equal(xw.askRule([rec(2 * DAY, 'movie:2'), rec(4 * DAY, 'movie:3', 'audio'), rec(6 * DAY, 'movie:4')], 'movie:1', now).ask, true);
});

test('titles: the film, or the whole show', () => {
  assert.equal(xw.titleKey({ kind: 'lib', id: 'x', about: { titleKey: 'tv:42', season: 2, episode: 3 } }), 'tv:42');
  assert.equal(xw.titleKey({ kind: 'lib', id: 'x', about: { titleKey: 'movie:7' } }), 'movie:7');
  assert.equal(xw.titleKey({ kind: 'lib', id: 'x', about: { title: 'Home Video' } }), 'name:home video');
  assert.equal(xw.titleKey({ kind: 'dl', id: 'abc' }), 'dl:abc');
  assert.equal(xw.titleKey({}), null);
});

test('diagnostics keep known fields at sane sizes', () => {
  const d = xw.cleanDiag({ pos: 31.234, dur: -5, stalls: 3, stallMs: 1e12, src: 'stream', served: 'x'.repeat(500), sub: 'en', fatal: true, touch: 'yes', evil: '<script>', net: '4g\n' });
  assert.equal(d.pos, 31.2);
  assert.equal(d.dur, 0);
  assert.equal(d.stallMs, 36e5);
  assert.equal(d.served.length, 160);
  assert.equal(d.fatal, true);
  assert.equal('touch' in d, false);
  assert.equal('evil' in d, false);
  assert.equal(d.net, '4g');
  assert.deepEqual(xw.cleanDiag(null), {});
});

test('asking, answering, the owners’ report and marking a title fixed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-exitwhy-'));
  try {
    xw.initExitWhy({ dataDir: dir });
    const a = { id: 1, name: 'Ann' }, b = { id: 2, name: 'Bo' };
    let now = Date.UTC(2026, 11, 1, 20);
    const asked = xw.ask(a, { kind: 'lib', id: 'f1', about: { titleKey: 'movie:5', title: 'Film' }, title: 'Film (2020)' }, { now, device: 'iPhone · Safari' });
    assert.equal(asked.ask, true);
    assert.deepEqual(xw.ask(a, { kind: 'lib', id: 'f2', about: { titleKey: 'movie:6' } }, { now: now + MIN }), { ask: false, why: 'today' });
    assert.throws(() => xw.answer(b, { id: asked.id, reason: 'subs' }, { now }), /gone/, 'someone else’s card');
    assert.throws(() => xw.answer(a, { id: asked.id, reason: 'nope' }, { now }), /Unknown answer/);
    const first = xw.answer(a, { id: asked.id, reason: 'stutter', diag: { stalls: 4, src: 'direct' } }, { now: now + 5000 });
    assert.equal(first.first, true);
    assert.equal(first.record.title, 'Film (2020)');
    assert.equal(xw.answer(a, { id: asked.id, reason: 'picture' }, { now: now + 9000 }).first, false, 'a changed answer is not a new one');
    assert.throws(() => xw.answer(a, { id: asked.id, reason: 'subs' }, { now: now + H }), /gone/, 'too late');
    // Bo: wrong file on the same film; then a show answered "just looking" the next day
    const bo = xw.ask(b, { kind: 'lib', id: 'f1', about: { titleKey: 'movie:5' }, title: 'Film (2020)' }, { now });
    xw.answer(b, { id: bo.id, reason: 'wrong' }, { now });
    now += DAY;
    const bo2 = xw.ask(b, { kind: 'lib', id: 'e1', about: { titleKey: 'tv:9', season: 1, episode: 2 }, title: 'Show S01 E02' }, { now });
    xw.answer(b, { id: bo2.id, reason: 'just' }, { now });
    now += DAY;
    const bo3 = xw.ask(b, { kind: 'lib', id: 'f3', about: { titleKey: 'movie:8' }, title: 'Other' }, { now });
    xw.answer(b, { id: bo3.id, reason: null }, { now }); // dismissed
    // kept on disk
    xw.initExitWhy({ dataDir: dir });
    const r = xw.report({ now });
    assert.equal(r.asked, 4);
    assert.equal(r.answered, 3);
    assert.equal(r.ignored, 1);
    assert.equal(r.problems, 2);
    assert.deepEqual(r.byReason, { stutter: 0, subs: 0, audio: 0, wrong: 1, picture: 1, just: 1 });
    assert.equal(r.titles.length, 1, 'Just looking makes no title row');
    assert.deepEqual({ key: r.titles[0].key, count: r.titles[0].count, people: r.titles[0].people }, { key: 'movie:5', count: 2, people: 2 });
    assert.equal(r.recent[0].reason, 'just');
    assert.equal(r.recent.find((x) => x.name === 'Ann').device, 'iPhone · Safari');
    assert.equal(r.recent.find((x) => x.name === 'Ann').diag.stalls, 4);
    assert.equal(xw.handle({ key: 'movie:5' }), 2);
    assert.equal(xw.report({ now }).titles.length, 0, 'fixed titles drop out');
    xw.handle({ key: 'movie:5', undo: true });
    assert.equal(xw.report({ now }).titles.length, 1);
  } finally {
    xw._reset();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
