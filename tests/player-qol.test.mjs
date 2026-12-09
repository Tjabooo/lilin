import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as accounts from '../src/accounts.js';
import sv from '../public/i18n-sv.js';
import {
  SAID_BACK, SAID_SHOW, saidLanguage, saidWindow, saidOver, createSaid,
  HOLD_RATE, HOLD_MS, holdStep, createHoldSpeed,
  episodeMap, mapLabel, segmentAt, legendOf, mapSummary, createSeekMap, MAP_MIN, AFTER_MIN,
  pictureBox, AMBIENT, averageColor, edgeColors, colorsDiffer, ambientBars, ambientBackground, createAmbient,
} from '../public/player-qol.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// ---- a page small enough to hold in a test: elements with listeners, classes and children ----
function el(tag = 'div', attrs = {}, ...kids) {
  const listeners = {};
  const classes = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
  const node = {
    tag, id: attrs.id, attrs: { ...attrs }, children: [], style: { setProperty(k, v) { this[k] = v; } }, hidden: Boolean(attrs.hidden), textContent: '',
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
      toggle: (c, on = !classes.has(c)) => { if (on) classes.add(c); else classes.delete(c); return on; } },
    get className() { return [...classes].join(' '); },
    append(...xs) { for (const x of xs) if (x != null) node.children.push(x); },
    prepend(...xs) { node.children.unshift(...xs.filter((x) => x != null)); },
    before(x) { node.placedAfter = x; },
    replaceChildren(...xs) { node.children = xs.filter((x) => x != null); },
    get firstChild() { return node.children[0] || null; },
    querySelector: () => null,
    setAttribute(k, v) { node.attrs[k] = String(v); }, removeAttribute(k) { delete node.attrs[k]; }, getAttribute: (k) => node.attrs[k] ?? null,
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    emit(type, event = {}) { for (const fn of listeners[type] || []) fn({ type, target: node, preventDefault() {}, stopPropagation() {}, ...event }); },
    getBoundingClientRect: () => node.rect || { left: 0, top: 0, width: 0, height: 0 },
    set innerHTML(markup) { node.children = [el('svg', { markup })]; },
  };
  if (typeof attrs.onclick === 'function') node.addEventListener('click', attrs.onclick);
  for (const k of kids.flat()) if (k != null) node.children.push(k);
  return node;
}
const h = (tag, attrs = {}, ...kids) => el(tag, attrs, ...kids);
const fakeVideo = (over = {}) => Object.assign(el('video'), { currentTime: 0, duration: 1500, playbackRate: 1, paused: false, ended: false, readyState: 4,
  videoWidth: 1920, videoHeight: 1080, ...over });
const tick = () => new Promise((resolve) => { setImmediate(resolve); });

test('the picture’s box inside the stage: letterboxed top and bottom, or at the sides', () => {
  const stage = { left: 0, top: 40, width: 390, height: 760 };
  assert.deepEqual(pictureBox({ left: 0, top: 40, width: 390, height: 760 }, 1920, 1080, stage), { x: 0, y: 270.3125, w: 390, h: 219.375 });
  assert.deepEqual(pictureBox({ left: 0, top: 0, width: 1920, height: 1080 }, 1440, 1080, { left: 0, top: 0 }), { x: 240, y: 0, w: 1440, h: 1080 });
  assert.equal(pictureBox({ left: 0, top: 0, width: 1920, height: 1080 }, 0, 0, { left: 0, top: 0 }), null, 'before the video knows its size');
  assert.equal(pictureBox({ left: 0, top: 0, width: 0, height: 0 }, 1920, 1080, { left: 0, top: 0 }), null);
});

// ---------- 1. What did they say? ----------
test('What did they say?: the account’s language first, then one the server already has, then one to fetch', () => {
  const langs = [{ code: 'de', name: 'German' }, { code: 'en', name: 'English', saved: true }, { code: 'sv', name: 'Swedish' }, { code: 'fr', name: 'French', saved: true }];
  assert.equal(saidLanguage(langs, { account: 'sv', last: 'fr', device: 'de', ui: 'en' }).code, 'sv');
  assert.equal(saidLanguage(langs, { account: '', last: 'fr', device: 'de' }).code, 'fr');
  assert.equal(saidLanguage(langs, { account: 'ja', device: 'de' }).code, 'de', 'a language this video doesn’t have is passed over');
  assert.equal(saidLanguage(langs, { ui: 'sv' }).code, 'en', 'saved English beats Swedish that would have to be fetched');
  assert.equal(saidLanguage(langs, { ui: 'fr' }).code, 'fr');
  assert.equal(saidLanguage([{ code: 'de' }, { code: 'sv' }], { ui: 'sv' }).code, 'sv');
  assert.equal(saidLanguage([{ code: 'de' }, { code: 'nl' }], { ui: 'sv' }).code, 'de');
  assert.equal(saidLanguage([], { account: 'en' }), null);
  assert.equal(saidLanguage(null), null);
  assert.equal(saidLanguage([{ code: '' }, { name: 'broken' }]), null);
});

test('What did they say?: subtitles cover the 10 s gone back and 5 s more, and a second press grows the stretch', () => {
  assert.deepEqual(saidWindow(100), { from: 90, until: 105 });
  assert.equal(SAID_SHOW - SAID_BACK, 5);
  assert.deepEqual(saidWindow(4), { from: 0, until: 15 }, 'near the start it goes back to 0');
  assert.deepEqual(saidWindow(93, { from: 90, until: 105 }), { from: 83, until: 105 });
  const w = saidWindow(100);
  assert.equal(saidOver(w, 90), false);
  assert.equal(saidOver(w, 104.9), false);
  assert.equal(saidOver(w, 105), true);
  assert.equal(saidOver(w, 88), true, 'sought away to before the stretch');
});

function saidRig({ langs = [{ code: 'en', name: 'English', saved: true }], on = null, guest = false, fails = false } = {}) {
  const video = fakeVideo({ currentTime: 100 });
  const calls = [];
  const state = { active: on, session: { kind: 'lib' }, stamp: 0 };
  const ui = createSaid({ h, video, before: el('div'), session: () => state.session, canRewind: () => true,
    rewind: () => { calls.push('rewind'); if (!guest) video.currentTime = Math.max(0, video.currentTime - SAID_BACK); },
    follows: () => !guest, active: () => state.active, langs: () => langs, prefer: () => ({ ui: 'en' }), stamp: () => state.stamp,
    show: async (l) => { calls.push(`show ${l.code}`); state.stamp++; if (!fails) state.active = l.code; },
    hide: () => { calls.push('hide'); state.active = null; },
    wanted: (s) => s.kind === 'lib' });
  return { video, calls, state, ui };
}

test('What did they say?: goes back, borrows subtitles, and puts them away again 15 s later', async () => {
  const { video, calls, state, ui } = saidRig();
  video.emit('loadstart');
  assert.equal(ui.button.hidden, false);
  assert.match(ui.button.attrs['aria-label'], /What did they say\?/);
  await ui.press();
  assert.deepEqual(calls, ['rewind', 'show en']);
  assert.equal(video.currentTime, 90);
  assert.equal(ui.showing(), true);
  assert.equal(ui.button.classList.contains('is-peek'), true);
  video.currentTime = 104; video.emit('timeupdate');
  assert.equal(state.active, 'en');
  video.currentTime = 105.2; video.emit('timeupdate');
  assert.deepEqual(calls, ['rewind', 'show en', 'hide']);
  assert.equal(ui.showing(), false);
  assert.equal(ui.button.classList.contains('is-peek'), false);
});

test('What did they say?: with subtitles on it only goes back; without any it only goes back', async () => {
  const on = saidRig({ on: 'sv' });
  await on.ui.press();
  assert.deepEqual(on.calls, ['rewind']);
  on.video.currentTime = 400; on.video.emit('timeupdate');
  assert.equal(on.state.active, 'sv', 'the viewer’s own subtitles are never turned off');

  const none = saidRig({ langs: [] });
  await none.ui.press();
  assert.deepEqual(none.calls, ['rewind']);
  assert.equal(none.ui.showing(), false);

  const failed = saidRig({ fails: true });
  await failed.ui.press();
  assert.equal(failed.ui.showing(), false, 'subtitles that couldn’t be fetched leave nothing behind');
});

test('What did they say?: a choice made meanwhile stays, a room guest gets no subtitles, clips get no button', async () => {
  const picked = saidRig();
  await picked.ui.press();
  picked.state.active = 'sv'; // the viewer picked Swedish from the menu during the 15 s
  picked.video.currentTime = 200; picked.video.emit('timeupdate');
  assert.deepEqual(picked.calls, ['rewind', 'show en'], 'no hide: their choice is theirs');
  assert.equal(picked.state.active, 'sv');

  const same = saidRig();
  await same.ui.press();
  same.state.stamp++; // the viewer picked the very language that was showing: now it's their choice
  same.video.currentTime = 200; same.video.emit('timeupdate');
  assert.deepEqual(same.calls, ['rewind', 'show en']);
  assert.equal(same.state.active, 'en', 'and it stays on');

  const guest = saidRig({ guest: true });
  await guest.ui.press();
  assert.deepEqual(guest.calls, ['rewind'], 'rewind() tells them the host controls it; nothing else happens');

  const clip = saidRig();
  clip.state.session = { kind: 'clip' };
  clip.video.emit('loadstart');
  assert.equal(clip.ui.button.hidden, true);
});

test('What did they say?: a new video drops the borrowed subtitles without touching the new one', async () => {
  const { video, calls, state, ui } = saidRig();
  await ui.press();
  state.session = { kind: 'lib' }; state.active = null; // Next episode: the player cleared the tracks itself
  video.emit('emptied');
  assert.equal(ui.showing(), false);
  video.currentTime = 500; video.emit('timeupdate');
  assert.deepEqual(calls, ['rewind', 'show en']);
});

// ---------- 2. Hold for 2× ----------
test('hold for 2×: the speed goes to 2 and back to what it was', () => {
  let r = holdStep(null, 'start', 1);
  assert.deepEqual(r, { state: { held: true, prev: 1 }, set: HOLD_RATE });
  r = holdStep(r.state, 'end', 2);
  assert.deepEqual(r, { state: { held: false, prev: null }, set: 1 });
  r = holdStep(null, 'start', 1.25);
  assert.equal(holdStep(r.state, 'end', 2).set, 1.25, 'back to the previous speed, whatever it was');
  assert.deepEqual(holdStep(null, 'start', 0), { state: { held: false, prev: null }, set: null }, 'a picture stopped at speed 0 isn’t sped up');
  assert.deepEqual(holdStep({ held: true, prev: 1 }, 'start', 2).set, null, 'a second start changes nothing');
  assert.deepEqual(holdStep(null, 'end', 2), { state: { held: false, prev: null }, set: null }, 'an end without a hold changes nothing');
});

test('hold for 2×: never left at 2× when something else takes the speed over meanwhile', () => {
  const held = holdStep(null, 'start', 1).state;
  // Play now stops the picture (speed 0) during the hold and remembers our 2× to put back.
  let r = holdStep(held, 'end', 0);
  assert.deepEqual(r, { state: { held: false, prev: 1 }, set: null }, 'left alone, but owed');
  r = holdStep(r.state, 'rate', 0);
  assert.equal(r.set, null);
  r = holdStep(r.state, 'rate', 2); // the buffering ends: it puts 2× back
  assert.deepEqual(r, { state: { held: false, prev: null }, set: 1 });
  // A room's sync set its own speed during the hold: that one stays.
  assert.deepEqual(holdStep(held, 'end', 1.05), { state: { held: false, prev: null }, set: null });
  // Owed, then someone sets a real speed: nothing is owed any more.
  assert.deepEqual(holdStep({ held: false, prev: 1 }, 'rate', 1), { state: { held: false, prev: null }, set: null });
  // The speed changing during a hold (our own 2× landing) is ignored.
  assert.deepEqual(holdStep(held, 'rate', 2), { state: held, set: null });
  // Another video while holding: back to normal.
  assert.deepEqual(holdStep(held, 'reset', 2), { state: { held: false, prev: null }, set: 1 });
  assert.deepEqual(holdStep(held, 'reset', 1), { state: { held: false, prev: null }, set: null });
  // Holding again while still owed keeps the real speed to go back to.
  assert.deepEqual(holdStep({ held: false, prev: 1 }, 'start', 2).state, { held: true, prev: 1 });
});

function holdRig(t, { can = () => true } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const video = fakeVideo(), stage = el('div'), host = el('div'), doc = el('document'), win = el('window');
  const taps = [];
  let clock = 1000;
  const hold = createHoldSpeed({ h, video, stage, host, can, onTap: () => taps.push('tap'), now: () => clock, doc, win });
  return { video, stage, host, doc, win, taps, hold, later: (ms) => { clock += ms; t.mock.timers.tick(ms); } };
}
const press = (over = {}) => ({ isPrimary: true, button: 0, pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 100, target: { closest: () => null }, ...over });

test('hold for 2×: a long press speeds up, shows the pill, and its release is not a tap', (t) => {
  const { video, stage, host, win, hold, later } = holdRig(t);
  stage.emit('pointerdown', press());
  assert.equal(hold.busy(), true, 'the long-press menu stays away from the first moment');
  later(HOLD_MS.touch - 10);
  assert.equal(video.playbackRate, 1);
  later(20);
  assert.equal(video.playbackRate, 2);
  assert.equal(host.classList.contains('is-hold'), true);
  assert.equal(hold.active(), true);
  assert.equal(stage.children.at(-1).style.top, '64px', 'the pill: under the title bar when the picture starts at the top');
  win.emit('pointerup', press());
  assert.equal(video.playbackRate, 1);
  assert.equal(host.classList.contains('is-hold'), false);
  assert.equal(hold.swallowClick(), true, 'the click after the release is swallowed');
  assert.equal(hold.swallowClick(), false, 'once');
  assert.equal(hold.busy(), false);
});

test('hold for 2×: a tap, a drift, a button or a paused video never start it', (t) => {
  const { video, stage, win, hold, later } = holdRig(t);
  stage.emit('pointerdown', press());
  later(120);
  win.emit('pointerup', press());
  later(1000);
  assert.equal(video.playbackRate, 1);
  assert.equal(hold.swallowClick(), false, 'a tap stays a tap');

  stage.emit('pointerdown', press());
  stage.emit('pointermove', press({ clientX: 130 }));
  later(1000);
  assert.equal(video.playbackRate, 1, 'a finger that moved is a swipe');

  stage.emit('pointerdown', press({ target: { closest: () => ({}) } }));
  later(1000);
  assert.equal(video.playbackRate, 1, 'a press on a button is the button’s');

  stage.emit('pointerdown', press({ button: 2, pointerType: 'mouse' }));
  later(1000);
  assert.equal(video.playbackRate, 1, 'the right mouse button is Stats for nerds');
  assert.equal(hold.busy(), false);
});

test('hold for 2×: a mouse needs a longer press, and pausing ends a hold', (t) => {
  const { video, stage, later } = holdRig(t);
  stage.emit('pointerdown', press({ pointerType: 'mouse' }));
  later(HOLD_MS.touch + 20);
  assert.equal(video.playbackRate, 1);
  later(HOLD_MS.mouse);
  assert.equal(video.playbackRate, 2);
  video.paused = true; video.emit('pause');
  assert.equal(video.playbackRate, 1);
});

test('hold for 2×: a mouse button let go outside the window ends the hold when the mouse comes back', (t) => {
  const { video, stage, win, later } = holdRig(t);
  stage.emit('pointerdown', press({ pointerType: 'mouse' }));
  later(HOLD_MS.mouse + 10);
  win.emit('pointermove', press({ pointerType: 'mouse', buttons: 1 }));
  assert.equal(video.playbackRate, 2, 'still held');
  win.emit('pointermove', press({ pointerType: 'mouse', buttons: 0 }));
  assert.equal(video.playbackRate, 1);
});

test('hold for 2×: not while it may not (a room, live TV, paused)', (t) => {
  let ok = false;
  const { video, stage, hold, later } = holdRig(t, { can: () => ok });
  stage.emit('pointerdown', press());
  later(1000);
  assert.equal(video.playbackRate, 1);
  assert.equal(hold.spaceDown(false), false, 'Space is left to toggle play at once');
  ok = true;
  stage.emit('pointerdown', press());
  ok = false; // joined a room before the press counted
  later(1000);
  assert.equal(video.playbackRate, 1);
});

test('hold for 2×: Space tapped toggles play on release; Space held is 2× and never a tap', (t) => {
  const { video, doc, taps, hold, later } = holdRig(t);
  assert.equal(hold.spaceDown(false), true);
  later(100);
  doc.emit('keyup', { key: ' ' });
  assert.deepEqual(taps, ['tap']);
  assert.equal(video.playbackRate, 1);

  assert.equal(hold.spaceDown(false), true);
  assert.equal(hold.spaceDown(true), true, 'the key’s repeats are swallowed');
  later(HOLD_MS.key + 10);
  assert.equal(video.playbackRate, 2);
  assert.equal(hold.spaceDown(true), true);
  doc.emit('keyup', { key: ' ' });
  assert.equal(video.playbackRate, 1);
  assert.deepEqual(taps, ['tap'], 'letting go of a hold doesn’t pause');
  doc.emit('keyup', { key: 'k' });
  assert.deepEqual(taps, ['tap']);
});

test('hold for 2×: leaving the window or another video ends it', (t) => {
  const { video, stage, win, host, later } = holdRig(t);
  stage.emit('pointerdown', press());
  later(HOLD_MS.touch + 10);
  win.emit('blur');
  assert.equal(video.playbackRate, 1);
  stage.emit('pointerdown', press());
  later(HOLD_MS.touch + 10);
  assert.equal(video.playbackRate, 2);
  video.emit('emptied');
  assert.equal(video.playbackRate, 1);
  assert.equal(host.classList.contains('is-hold'), false);
});

// ---------- 3. The episode's map ----------
test('seek bar map: stretches become percentages of the bar', () => {
  const map = episodeMap({ duration: 1500, recap: { start: 0, end: 60 }, intro: { start: 60, end: 150 }, creditsAt: 1410 });
  assert.deepEqual(map.map((s) => [s.kind, s.left, s.width]), [['recap', 0, 4], ['intro', 4, 6], ['credits', 94, 6]]);
  assert.deepEqual(map.map((s) => [s.start, s.end]), [[0, 60], [60, 150], [1410, 1500]]);
  const third = episodeMap({ duration: 3, intro: { start: 0, end: 1 } });
  assert.deepEqual(third, [], 'too short to draw');
  assert.equal(episodeMap({ duration: 2700, intro: { start: 100, end: 190 } })[0].left, 3.704, 'three decimals');
});

test('seek bar map: nothing without a length, and nothing it doesn’t know', () => {
  assert.deepEqual(episodeMap(), []);
  assert.deepEqual(episodeMap({ duration: NaN, intro: { start: 0, end: 60 } }), []);
  assert.deepEqual(episodeMap({ duration: Infinity, intro: { start: 0, end: 60 } }), []);
  assert.deepEqual(episodeMap({ duration: 1500 }), []);
  assert.deepEqual(episodeMap({ duration: 1500, intro: { start: 'x', end: 60 }, recap: { start: 50, end: 20 }, creditsAt: null, creditsEnd: null }), []);
});

test('seek bar map: an overlapping intro starts where the recap ends, and both stay inside the video', () => {
  const map = episodeMap({ duration: 1000, intro: { start: 50, end: 140 }, recap: { start: 0, end: 70 } });
  assert.deepEqual(map.map((s) => [s.kind, s.start, s.end]), [['recap', 0, 70], ['intro', 70, 140]]);
  const swapped = episodeMap({ duration: 1000, intro: { start: 0, end: 90 }, recap: { start: 90, end: 150 } });
  assert.deepEqual(swapped.map((s) => s.kind), ['intro', 'recap'], 'in the order they play');
  assert.deepEqual(episodeMap({ duration: 100, intro: { start: -5, end: 30 } }).map((s) => [s.start, s.end]), [[0, 30]]);
  assert.deepEqual(episodeMap({ duration: 100, intro: { start: 60, end: 400 } }).map((s) => [s.start, s.end]), [[60, 100]]);
  assert.deepEqual(episodeMap({ duration: 1000, recap: { start: 0, end: 60 }, intro: { start: 58, end: 62 } }).map((s) => s.kind), ['recap'],
    `what is left of the intro is under ${MAP_MIN} s`);
});

test('seek bar map: credits are trusted like Up next does, and run to the end unless their end is known', () => {
  assert.deepEqual(episodeMap({ duration: 1000, creditsAt: 400 }), [], 'a start in the first half isn’t the credits');
  assert.deepEqual(episodeMap({ duration: 1000, creditsAt: 1000 }), []);
  assert.deepEqual(episodeMap({ duration: 1000, creditsAt: 900 }).map((s) => [s.kind, s.start, s.end]), [['credits', 900, 1000]]);
  const anime = episodeMap({ duration: 1440, creditsAt: 1290, creditsEnd: 1380 });
  assert.deepEqual(anime.map((s) => [s.kind, s.start, s.end]), [['credits', 1290, 1380], ['after', 1380, 1440]]);
  assert.deepEqual(episodeMap({ duration: 1440, creditsAt: 1290, creditsEnd: 1440 - AFTER_MIN + 1 }).map((s) => [s.kind, s.end]), [['credits', 1440]],
    'a few seconds after the ending are not a scene');
  assert.deepEqual(episodeMap({ duration: 1440, creditsEnd: 1380 }), [], 'an end without a start says nothing');
});

test('seek bar map: a film’s scene after the credits is a mark at the very end; one during them is said on the credits', () => {
  const after = episodeMap({ duration: 7200, creditsAt: 6800, stinger: 'after' });
  assert.deepEqual(after.map((s) => [s.kind, Boolean(s.mark)]), [['credits', false], ['after', true]]);
  assert.deepEqual([after[1].left, after[1].width], [100, 0]);
  const during = episodeMap({ duration: 7200, creditsAt: 6800, stinger: 'during' });
  assert.deepEqual(during.map((s) => [s.kind, Boolean(s.scene)]), [['credits', true]]);
  assert.equal(mapLabel(during[0]), 'End credits, with a scene');
  const both = episodeMap({ duration: 7200, creditsAt: 6800, stinger: 'both' });
  assert.deepEqual(both.map((s) => [s.kind, Boolean(s.scene), Boolean(s.mark)]), [['credits', true, false], ['after', false, true]]);
  assert.deepEqual(episodeMap({ duration: 7200, stinger: 'after' }).map((s) => [s.kind, s.mark]), [['after', true]], 'known even before the credits are found');
  assert.deepEqual(episodeMap({ duration: 7200, creditsAt: 6800, stinger: null }).map((s) => s.kind), ['credits']);
});

test('seek bar map: names, the stretch under the pointer, the legend and the spoken summary', () => {
  const map = episodeMap({ duration: 1500, recap: { start: 0, end: 60 }, intro: { start: 60, end: 150 }, creditsAt: 1410, stinger: 'after' });
  assert.deepEqual(map.map(mapLabel), ['Recap', 'Intro', 'End credits', 'After the credits']);
  assert.equal(segmentAt(map, 30, 1500).kind, 'recap');
  assert.equal(segmentAt(map, 60, 1500).kind, 'intro');
  assert.equal(segmentAt(map, 700, 1500), null);
  assert.equal(segmentAt(map, 1450, 1500).kind, 'credits');
  assert.equal(segmentAt(map, 1499, 1500).kind, 'credits', 'the first stretch that fits wins');
  assert.equal(segmentAt([map[3]], 1499, 1500).kind, 'after', 'the mark answers for the very end');
  assert.equal(segmentAt(map, NaN, 1500), null);
  assert.deepEqual(legendOf([...map, map[1]]).map((s) => s.kind), ['recap', 'intro', 'credits', 'after'], 'one of each');
  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  assert.equal(mapSummary(map, fmt), 'Recap: 0:00 to 1:00. Intro: 1:00 to 2:30. End credits: 23:30 to 25:00. After the credits: at the very end');
});

test('seek bar map: drawn on the bar, redrawn only when what is known changes, named in the seek tip', () => {
  const video = fakeVideo({ duration: 1500 }), track = el('div'), seekEl = el('div');
  seekEl.querySelector = () => track;
  let about = { intro: { start: 60, end: 150 } };
  const ui = createSeekMap({ h, video, seekEl, data: () => about, fmtTime: (s) => `${s}s` });
  const layer = track.children[0], legend = seekEl.children[0];
  ui.update();
  assert.deepEqual(layer.children.map((c) => [c.className, c.attrs.style]), [['seek-seg is-intro', 'left:4%;width:6%']]);
  assert.deepEqual(legend.children.map((c) => c.className), ['is-intro']);
  assert.equal(seekEl.classList.contains('has-map'), true);
  assert.equal(seekEl.attrs['aria-describedby'], 'seek-map-note');
  const first = layer.children[0];
  ui.update();
  assert.equal(layer.children[0], first, 'nothing new: the same elements stay');
  about = { intro: { start: 60, end: 150 }, creditsAt: 1410, stinger: 'after' }; // the credits answer arrived
  video.emit('timeupdate');
  assert.deepEqual(layer.children.map((c) => c.className), ['seek-seg is-intro', 'seek-seg is-credits', 'seek-seg is-after is-mark']);
  assert.equal(ui.label(100, '1:40'), '1:40 · Intro');
  assert.equal(ui.label(700, '11:40'), '11:40');
  about = null; // live TV, or nothing playing
  ui.update();
  assert.equal(layer.children.length, 0);
  assert.equal(seekEl.classList.contains('has-map'), false);
  assert.equal('aria-describedby' in seekEl.attrs, false);
});

// ---------- 4. Ambient glow ----------
// A 16 × 9 sample painted by a function of (x, y).
function sample(colorAt, w = AMBIENT.w, hh = AMBIENT.h) {
  const data = new Uint8ClampedArray(w * hh * 4);
  for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) data.set([...colorAt(x, y), 255], (y * w + x) * 4);
  return data;
}

test('ambient glow: a block’s average colour', () => {
  const data = sample((x) => (x < 8 ? [200, 0, 0] : [0, 0, 100]));
  assert.deepEqual(averageColor(data, 16, 0, 0, 8, 9), [200, 0, 0]);
  assert.deepEqual(averageColor(data, 16, 8, 0, 16, 9), [0, 0, 100]);
  assert.deepEqual(averageColor(data, 16, 0, 0, 16, 9), [100, 0, 50]);
  assert.deepEqual(averageColor(data, 16, 7, 3, 9, 4), [100, 0, 50]);
  assert.deepEqual(averageColor(data, 16, 4, 4, 4, 4), [0, 0, 0], 'an empty block is black, not NaN');
});

test('ambient glow: four colours along the top and bottom, two down each side', () => {
  // top row red → green → blue, the rest grey; the left column white
  const data = sample((x, y) => (x === 0 ? [255, 255, 255] : y === 0 ? (x < 4 ? [250, 0, 0] : x < 12 ? [0, 250, 0] : [0, 0, 250]) : [90, 90, 90]));
  const c = edgeColors(data);
  assert.deepEqual(c.top[1], [0, 250, 0]);
  assert.deepEqual(c.top[2], [0, 250, 0]);
  assert.deepEqual(c.top[3], [0, 0, 250]);
  assert.deepEqual(c.bottom[1], [90, 90, 90]);
  assert.deepEqual(c.left, [[255, 255, 255], [255, 255, 255]]);
  assert.deepEqual(c.right, [[72, 72, 122], [90, 90, 90]], 'the upper half of the right edge has the blue corner mixed in, the lower half is plain grey');
  assert.equal(c.top.length, 4);
  assert.equal(c.left.length, 2);
});

test('ambient glow: a film’s own black bars are stepped over', () => {
  // a 2.39:1 film inside 16:9: the top and bottom rows are black, the picture is teal
  const boxed = edgeColors(sample((x, y) => (y === 0 || y === 8 ? [0, 0, 0] : [20, 160, 150])));
  assert.deepEqual(boxed.top, [[20, 160, 150], [20, 160, 150], [20, 160, 150], [20, 160, 150]]);
  assert.deepEqual(boxed.bottom[0], [20, 160, 150]);
  assert.deepEqual(boxed.left, [[20, 160, 150], [20, 160, 150]], 'the sides are measured between the bars');
  // pillarboxed 4:3 inside 16:9: two black columns each side
  const pillars = edgeColors(sample((x) => (x < 2 || x > 13 ? [0, 0, 0] : [180, 120, 40])));
  assert.deepEqual(pillars.left, [[180, 120, 40], [180, 120, 40]]);
  assert.deepEqual(pillars.right[1], [180, 120, 40]);
  // a night scene is simply dark: nothing to step over, nothing invented
  const night = edgeColors(sample(() => [3, 3, 4]));
  assert.deepEqual(night.top[0], [3, 3, 4]);
});

test('ambient glow: only a real change of colour is worth a new glow', () => {
  const a = edgeColors(sample(() => [100, 100, 100]));
  assert.equal(colorsDiffer(null, a), true);
  assert.equal(colorsDiffer(a, null), true);
  assert.equal(colorsDiffer(null, null), false);
  assert.equal(colorsDiffer(a, edgeColors(sample(() => [103, 100, 98]))), false, 'film grain and a slow fade are ignored');
  assert.equal(colorsDiffer(a, edgeColors(sample(() => [100, 100, 100 + AMBIENT.minChange]))), true);
  assert.equal(colorsDiffer(a, edgeColors(sample((x, y) => (x === 15 && y > 4 ? [160, 100, 100] : [100, 100, 100])))), true, 'one corner changing counts');
});

test('ambient glow: drawn only where there is empty space around the picture', () => {
  const colors = edgeColors(sample(() => [200, 120, 40]));
  const stage = { w: 390, h: 760 };
  const phone = { x: 0, y: 270, w: 390, h: 220 }; // a phone held upright: space above and below
  assert.deepEqual(ambientBars(phone, stage), { top: 270, bottom: 270, left: 0, right: 0 });
  const bg = ambientBackground(colors, phone, stage);
  assert.equal(bg.split('radial-gradient(').length - 1, 8, 'four blobs above, four below');
  assert.match(bg, /^radial-gradient\(ellipse 176px 132px at 49px 270px, rgb\(200 120 40 \/ \.5\), rgb\(200 120 40 \/ \.22\) 45%, rgb\(200 120 40 \/ 0\)\)/);
  assert.match(bg, /at 341px 490px/);
  const wide = { w: 1920, h: 1080 };
  assert.equal(ambientBackground(colors, { x: 0, y: 0, w: 1920, h: 1080 }, wide), '', 'the picture fills the screen: nothing to draw');
  assert.equal(ambientBackground(colors, { x: 0, y: 3, w: 1920, h: 1074 }, wide), '', 'a sliver isn’t worth a glow');
  const old = ambientBackground(colors, { x: 240, y: 0, w: 1440, h: 1080 }, wide); // 4:3 on a wide screen
  assert.equal(old.split('radial-gradient(').length - 1, 4, 'two blobs each side');
  assert.match(old, /at 240px 270px/);
  assert.match(old, /at 1680px 810px/);
  assert.equal(ambientBackground(null, phone, stage), '');
  assert.deepEqual(ambientBars({ x: 0, y: 5, w: 100, h: 90 }, { w: 100, h: 100 }), { top: 0, bottom: 0, left: 0, right: 0 });
});

function ambientRig(t, { taint = false, reduced = false, colorAt = () => [200, 120, 40] } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const video = fakeVideo({ paused: true });
  const stage = el('div'), host = el('div');
  stage.rect = { left: 0, top: 0, width: 390, height: 760 };
  video.rect = { left: 0, top: 0, width: 390, height: 760 };
  const draws = [];
  const state = { colorAt, blocked: false };
  const doc = Object.assign(el('document'), { hidden: false, pictureInPictureElement: null,
    createElement: () => ({ getContext: () => ({
      drawImage: (...a) => draws.push(a),
      getImageData: () => { if (taint) throw new Error('SecurityError'); return { data: sample(state.colorAt) }; },
    }) }) });
  const win = Object.assign(el('window'), { matchMedia: () => ({ matches: reduced, addEventListener() {} }) });
  const glow = createAmbient({ h, video, stage, host, blocked: () => state.blocked, doc, win });
  const [a, b] = stage.children[0].children;
  return { video, stage, host, doc, draws, state, glow, layers: [a, b], root: stage.children[0],
    run: (ms) => { for (let left = ms; left > 0; left -= 20) t.mock.timers.tick(Math.min(20, left)); } }; // in steps: each sample sets the next timer
}

test('ambient glow: off by default; on, it samples twice a second while playing and stops when paused', (t) => {
  const { video, host, draws, glow, layers, root, run } = ambientRig(t);
  video.paused = false; video.emit('playing');
  run(5000);
  assert.equal(draws.length, 0, 'switched off: nothing runs');
  assert.equal(host.classList.contains('has-ambient'), false);

  video.paused = true;
  glow.set(true);
  assert.equal(host.classList.contains('has-ambient'), true);
  assert.equal(draws.length, 1, 'one sample for the paused frame');
  assert.deepEqual(draws[0].slice(1), [0, 0, AMBIENT.w, AMBIENT.h], 'a 16 × 9 copy, nothing bigger');
  run(5000);
  assert.equal(draws.length, 1, 'paused: no timer');

  video.paused = false; video.emit('playing');
  run(80 + AMBIENT.every * 4);
  assert.equal(draws.length, 6);
  assert.equal(root.style['--amb-fade'], `${AMBIENT.fade}ms`);
  assert.equal(layers.filter((l) => l.classList.contains('on')).length, 1, 'one layer shows');
  assert.match(layers.find((l) => l.classList.contains('on')).style.backgroundImage, /radial-gradient/);

  video.paused = true; video.emit('pause');
  run(5000);
  assert.equal(draws.length, 6);
  glow.set(false);
  assert.equal(layers.some((l) => l.classList.contains('on')), false);
});

test('ambient glow: the layers swap only when the colours change', (t) => {
  const { video, state, glow, layers, run } = ambientRig(t);
  glow.set(true);
  const shown = () => layers.findIndex((l) => l.classList.contains('on'));
  const first = shown();
  video.paused = false; video.emit('playing');
  run(80 + AMBIENT.every * 3);
  assert.equal(shown(), first, 'a still scene: no swap, no repaint');
  state.colorAt = () => [20, 60, 200];
  run(AMBIENT.every);
  assert.equal(shown(), 1 - first);
  assert.match(layers[1 - first].style.backgroundImage, /rgb\(20 60 200/);
});

test('ambient glow: a video that can’t be read gets no glow and is left alone', (t) => {
  const { video, draws, glow, layers, run } = ambientRig(t, { taint: true });
  glow.set(true);
  video.paused = false; video.emit('playing');
  run(5000);
  assert.equal(draws.length, 1, 'tried once, then never again for this video');
  assert.equal(layers.some((l) => l.classList.contains('on')), false);
});

test('ambient glow: nothing while hidden, in iOS’s own player, during the credits card, or with a full-screen picture', (t) => {
  const { video, stage, doc, draws, state, glow, run } = ambientRig(t);
  glow.set(true);
  const base = draws.length;
  video.paused = false;
  doc.hidden = true; video.emit('playing');
  run(3000);
  assert.equal(draws.length, base, 'a hidden tab');
  doc.hidden = false; doc.emit('visibilitychange');
  run(80);
  assert.equal(draws.length, base + 1);
  video.webkitDisplayingFullscreen = true;
  run(3000);
  assert.equal(draws.length, base + 1, 'iOS’s own fullscreen player');
  video.webkitDisplayingFullscreen = false;
  state.blocked = true;
  run(3000);
  assert.equal(draws.length, base + 1, 'the credits card');
  state.blocked = false;
  run(AMBIENT.every);
  assert.ok(draws.length > base + 1, 'back when the picture is back');
  // the picture fills the stage: no empty space, no samples
  stage.rect = { left: 0, top: 0, width: 1920, height: 1080 };
  video.rect = { left: 0, top: 0, width: 1920, height: 1080 };
  glow.measure();
  const filled = draws.length;
  run(3000);
  assert.equal(draws.length, filled);
});

test('ambient glow: with reduced motion it samples and fades four times slower', (t) => {
  const { video, draws, glow, root, run } = ambientRig(t, { reduced: true });
  glow.set(true);
  video.paused = false; video.emit('playing');
  run(80 + AMBIENT.calmEvery * 2);
  assert.equal(draws.length, 4);
  assert.equal(root.style['--amb-fade'], `${AMBIENT.calmFade}ms`);
  assert.ok(AMBIENT.calmFade >= AMBIENT.fade * 4);
});

test('ambient glow: follows the account’s switch whenever a video opens', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const video = fakeVideo({ paused: true }), stage = el('div'), host = el('div');
  const doc = Object.assign(el('document'), { hidden: false, createElement: () => ({ getContext: () => null }) });
  let account = false;
  const glow = createAmbient({ h, video, stage, host, wanted: () => account, doc, win: el('window') });
  video.emit('loadstart');
  assert.equal(glow.on, false);
  account = true; // switched on in Settings, or on another device
  video.emit('loadstart');
  assert.equal(glow.on, true);
  assert.equal(host.classList.contains('has-ambient'), true);
  account = false;
  video.emit('loadstart');
  assert.equal(glow.on, false);
});

test('ambient glow: the cog’s row is a switch', (t) => {
  const { glow } = ambientRig(t);
  const flips = [];
  const row = glow.row('Ambient glow', (on) => flips.push(on));
  assert.equal(row.attrs.role, 'menuitemcheckbox');
  assert.equal(row.attrs['aria-checked'], 'false');
  row.emit('click');
  assert.deepEqual(flips, [true]);
  glow.set(true);
  assert.equal(glow.row('Ambient glow', () => {}).attrs['aria-checked'], 'true');
});

// ---------- wiring ----------
test('the account keeps the Ambient glow switch, off unless switched on', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilin-qol-'));
  accounts.initAccounts({ dataDir: dir, adminEmails: [], mediaDir: null });
  const anna = accounts.userFor({ headers: { 'cf-access-authenticated-user-email': 'anna@example.test' } });
  assert.equal(Boolean(anna.settings.ambient), false);
  const on = accounts.updateMe(anna, { ambient: true });
  assert.equal(on.settings.ambient, true);
  assert.equal(accounts.updateMe(on, { skipIntro: 'auto' }).settings.ambient, true, 'other saves keep it');
  assert.equal(Boolean(accounts.updateMe(on, { ambient: false }).settings.ambient), false);
  assert.equal(Boolean(accounts.updateMe(anna, { ambient: 'yes' }).settings.ambient), false, 'only a real true switches it on');
});

test('the player is wired to all four, with Swedish', () => {
  const app = read('public/app.js');
  assert.match(app, /import \{ createSaid, createHoldSpeed, createSeekMap, createAmbient, SAID_BACK \} from '\.\/player-qol\.js'/);
  assert.match(app, /r: \(\) => saidUI\.press\(\)/);
  assert.match(app, /if \(store\) try \{ localStorage\.setItem\('subs:lang'/, 'borrowed subtitles are never remembered');
  assert.match(app, /show: \(l\) => pickPlayerSub\(current, current, l, \{ quiet: true, store: false \}\)/);
  assert.match(app, /if \(holdSpeed\.swallowClick\(\)\) return;/);
  assert.match(app, /if \(!holdSpeed\.busy\(\)\) toggleStats\(\)/);
  assert.match(app, /key === ' ' && holdSpeed\.spaceDown\(e\.repeat\)/);
  assert.match(app, /current\.kind !== 'part' && !party && !video\.paused/, 'no hold for 2× in a room or on a Play now stream');
  assert.match(app, /seekPreview\.show\(t, seekMap\.label\(t, fmtTime\(t\)\)\)/);
  assert.match(app, /session\.creditsEnd = /);
  assert.match(app, /createAmbient\(\{ h, video, stage, host: playerEl, wanted: \(\) => Boolean\(prefs\(\)\.ambient\)/, 'the account’s switch, read when a video opens');
  assert.match(app, /extra\.push\(ambient\.row\(T\('Ambient glow'\)/);
  assert.match(app, /settingsRow\(T\('Ambient glow'\)/, 'on the Watching page, so the settings search finds it');
  assert.match(read('public/index.html'), /href="\/player-qol\.css"/);
  assert.match(read('src/server.js'), /creditsGuess: guess, creditsEnd \}/);
  for (const line of ['What did they say? Back 10 seconds with subtitles (R)', 'Hold Space', 'Play at 2× while held', 'Recap', 'Intro',
    'End credits', 'End credits, with a scene', 'After the credits', 'Ambient glow']) assert.ok(sv[line], line);
});
