import { T as englishT } from '../public/i18n.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const source = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const between = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((r, j) => { resolve = r; reject = j; });
  return { promise, resolve, reject };
};

function subtitles() {
  const requests = [], tracks = [], messages = [];
  const context = vm.createContext({ T: englishT, current: {}, subtitleGeneration: 0, ccActive: null, ccSync: null, ccSyncTimer: null,
    localStorage: { setItem() {} }, mediaId: () => 'example', jsonPost: value => value,
    state: {}, prefs: () => ({}), // signed out: no saved subtitle language to update
    closeCcMenu() {}, applySubModes() {}, renderCcMenu() {}, watchSubSync() {}, clearTimeout() {}, followSubsOnTv() {},
    toast: message => messages.push(message), api: () => { const request = deferred(); requests.push(request); return request.promise; },
    video: { append: track => tracks.push(track), querySelectorAll: () => [...tracks] },
    h: (tag, attrs) => ({ tag, ...attrs, addEventListener() {}, getAttribute(k) { return this[k]; }, remove() { tracks.splice(tracks.indexOf(this), 1); } }),
  });
  vm.runInContext(between('function clearSubTracks(', 'function closeCcMenu('), context);
  vm.runInContext(between('async function pickPlayerSub(', '// ---- audio compatibility ----'), context);
  return { context, requests, tracks, messages,
    pick: code => { context.choice = { code, name: code || 'Off' }; return vm.runInContext("pickPlayerSub({kind:'lib'},current,choice)", context); },
  };
}

test('selecting subtitle Off invalidates an in-flight language fetch', async () => {
  const h = subtitles();
  const pending = h.pick('en'); await h.pick(null);
  h.requests[0].resolve({ url: '/example.en.vtt' }); await pending;
  assert.equal(h.context.ccActive, null);
  assert.equal(h.tracks.length, 0);
});

test('the newest subtitle language wins regardless of response order', async () => {
  const h = subtitles();
  const english = h.pick('en'), swedish = h.pick('sv');
  h.requests[1].resolve({ url: '/example.sv.vtt' }); await swedish;
  h.requests[0].resolve({ url: '/example.en.vtt' }); await english;
  assert.equal(h.context.ccActive, 'sv');
  assert.deepEqual(h.tracks.map(track => track.srclang), ['sv']);
});

// One language at a time: the second-language option was removed, and a track of ours left behind (an old page's
// second language, a copy from a reload) must never stay next to the newly picked one, or lines show twice.
test('picking a language or Off leaves no other subtitle track of ours behind', async () => {
  const h = subtitles();
  const stray = (srclang) => ({ srclang, getAttribute(k) { return this[k]; }, remove() { h.tracks.splice(h.tracks.indexOf(this), 1); } });
  const english = h.pick('en'); h.requests[0].resolve({ url: '/example.en.vtt' }); await english;
  h.tracks.push(stray('sv'), stray('en'));
  const swedish = h.pick('sv'); h.requests[1].resolve({ url: '/example.sv.vtt' }); await swedish;
  assert.equal(h.context.ccActive, 'sv');
  assert.deepEqual(h.tracks.map(track => track.srclang), ['sv']);
  h.tracks.push(stray('en'), stray('en-x-forced'));
  await h.pick(null);
  assert.equal(h.context.ccActive, null);
  assert.deepEqual(h.tracks.map(track => track.srclang), ['en-x-forced'], 'only the forced track (foreign lines while subtitles are off) stays');
});

test('a superseded subtitle failure does not replace the new selection with an error', async () => {
  const h = subtitles();
  const pending = h.pick('en'); await h.pick(null);
  const count = h.messages.length;
  h.requests[0].reject(Error('temporary failure')); await pending;
  assert.equal(h.messages.length, count);
});

test('a timing response from an earlier selection cannot overwrite a reselected language', async () => {
  const h = subtitles();
  vm.runInContext(between('async function watchSubSync(', '// Swaps the track'), h.context);
  h.context.ccActive = 'en';
  const pending = vm.runInContext("watchSubSync({kind:'lib'},current,{code:'en'})", h.context);
  await h.pick(null);
  const selected = h.pick('en'); h.requests[1].resolve({ url: '/example.en.vtt' }); await selected;
  // pickPlayerSub starts a new timing request, which is still pending.
  h.requests[0].resolve({ state: 'failed', error: 'old result' }); await pending;
  assert.equal(h.context.ccSync, null);
});

// Play now, watched again once the download had finished: the track loaded the partial read (9 lines) while the server
// read the full track from the finished video, and nothing loaded it again.
test('a track read again since it was fetched is loaded again', async () => {
  const h = subtitles();
  vm.runInContext(between('async function watchSubSync(', '// Swaps the track'), h.context);
  const reloads = [];
  h.context.reloadSubTrack = (l) => reloads.push(l.code);
  h.context.subSyncBusy = () => false;
  const tick = () => new Promise((r) => setImmediate(r));
  // pickPlayerSub hands the fetch's stamp to the (real) watchSubSync, whose request is the next one.
  const selected = h.pick('en');
  h.requests[0].resolve({ url: '/example.en.vtt', stamp: '120:1' }); await selected;
  h.requests[1].resolve({ state: 'trusted', growing: false, stamp: '48000:2' }); await tick();
  assert.deepEqual(reloads, ['en']);
  const again = h.pick('en');
  h.requests[2].resolve({ url: '/example.en.vtt', stamp: '48000:2' }); await again;
  h.requests[3].resolve({ state: 'trusted', growing: false, stamp: '48000:2' }); await tick();
  assert.deepEqual(reloads, ['en'], 'unchanged: no reload');
});

// The saved subtitles are shown while the server reads the video's own track; the player asks until that's done.
test('subtitles replaced while the server was busy with them are loaded again', async () => {
  const h = subtitles();
  vm.runInContext(between('async function watchSubSync(', '// Swaps the track'), h.context);
  const reloads = [], timers = [];
  h.context.reloadSubTrack = (l) => reloads.push(l.code);
  h.context.subSyncBusy = (s) => s?.state === 'syncing';
  h.context.setTimeout = (fn) => timers.push(fn);
  const tick = () => new Promise((r) => setImmediate(r));
  const selected = h.pick('en');
  h.requests[0].resolve({ url: '/example.en.vtt', stamp: '300:1' }); await selected;
  h.requests[1].resolve({ state: 'syncing', stamp: '300:1' }); await tick();
  assert.deepEqual(reloads, []);
  timers.shift()();
  h.requests[2].resolve({ state: 'trusted', growing: false, stamp: '400:2' }); await tick();
  assert.deepEqual(reloads, ['en']);
});

// "Switch now" from Play now to the finished file (ebi 2026-12-24): the subtitles that were on stay on.
function switching(session, prefs = {}) {
  const h = subtitles();
  Object.assign(h.context, { current: session, ccLangs: [], ccBtn: {}, encodeURIComponent, prefs: () => prefs });
  h.context.localStorage.getItem = () => null;
  vm.runInContext(between('async function setupPlayerSubs(', '// remember: a choice made'), h.context);
  h.start = () => vm.runInContext("setupPlayerSubs({kind:'lib'},current)", h.context);
  return h;
}
test('subtitles that were on are asked for at once when the video carries on in another file', async () => {
  const h = switching({ carrySub: { code: 'en', name: 'English' } }); // no saved subtitle language on the account
  const done = h.start();
  assert.equal(h.requests.length, 2, 'the subtitles don’t wait for the list of languages');
  h.requests[0].resolve({ url: '/example.en.vtt' });
  await new Promise((r) => setImmediate(r));
  assert.equal(h.context.ccActive, 'en', 'on before the list has arrived');
  h.requests[1].resolve({ languages: [{ code: 'en', name: 'English', saved: true }, { code: 'sv', name: 'Swedish' }], configured: true });
  await done;
  assert.equal(h.context.ccActive, 'en');
  assert.equal(h.requests.length, 2, 'and not asked for twice');
  assert.deepEqual(h.tracks.map((x) => x.srclang), ['en']);
});
test('Off picked while the carried subtitles load stays Off', async () => {
  const h = switching({ carrySub: { code: 'en', name: 'English' } }, { subLang: 'en' });
  const done = h.start();
  await h.pick(null);
  h.requests[0].resolve({ url: '/example.en.vtt' });
  h.requests[1].resolve({ languages: [{ code: 'en', name: 'English', saved: true }], configured: true });
  await done;
  assert.equal(h.context.ccActive, null);
  assert.equal(h.tracks.length, 0);
});

function casting({ subs = null } = {}) {
  const requests = [], swaps = [];
  const button = { hidden: false, classList: { remove() {} } };
  const clock = { now: 1e6, tick: null };
  const context = vm.createContext({ T: englishT, current: { kind: 'lib', browserName: 'browser.mp4' }, party: null,
    castGeneration: 0, onTvVersion: false, hasAirPlay: true, hasRemotePlayback: false,
    video: { webkitCurrentPlaybackTargetIsWireless: false },
    // A clock the waits move themselves: six seconds of "still off?" take no time here.
    Date: { now: () => clock.now }, setTimeout: (fn, ms) => { clock.now += ms; clock.tick?.(clock.now); setImmediate(fn); },
    cancelAudioIntent() {}, renderAudioControls() {}, renderQualityMenu() {}, refreshAudioMetadata() {}, mediaId: () => 'example',
    $: () => ({ textContent: '', hidden: false }), airplayBtn: button,
    api: () => { const request = deferred(); requests.push(request); return request.promise; },
    swapSource: url => swaps.push(url),
    refitAfterCast: async () => false, browserVariant: () => 'browser', playbackPulse: { note() {} },
    // Subtitles on the TV (burned in): off unless the test turns them on.
    burnedOnTv: null, TV_FILES: ['mp4', 'm4v', 'mov'], toast() {}, renderCues() {}, leaveBurned() {},
    castBurnLang: () => subs, canBurnForTv: () => true, canBurnSubs: () => true,
    slowLine: () => null, phoneQuality: () => null, liveStream: () => null,
    watchTvStart() {},
    tvLink: () => { const request = deferred(); requests.push(request); return request.promise; },
    playBurned(session, link, lang) { swaps.push(link.url); context.burnedOnTv = { lang }; },
  });
  vm.runInContext(between('function resetCasting(', '// Only the current source'), context);
  vm.runInContext(between('const OFF_TV_MS', '\nconst ccBtn ='), context);
  return { context, requests, swaps, clock, wireless: on => vm.runInContext(`onWireless(${on})`, context) };
}
const tvLink = { ext: 'mp4', name: 'original.mp4', url: '/original.mp4' };

test('disconnecting AirPlay invalidates a pending connect response before an early return', async () => {
  const h = casting();
  const pending = h.wireless(true); await h.wireless(false);
  h.requests[0].resolve(tvLink); await pending;
  assert.deepEqual(h.swaps, []);
  assert.equal(h.context.onTvVersion, false);
});

test('resetting casting invalidates a response from the previous playback state', async () => {
  const h = casting();
  const pending = h.wireless(true);
  vm.runInContext('resetCasting()', h.context);
  h.requests[0].resolve(tvLink); await pending;
  assert.deepEqual(h.swaps, []);
});

test('a current AirPlay connection still installs its TV source', async () => {
  const h = casting();
  const pending = h.wireless(true);
  h.requests[0].resolve(tvLink); await pending;
  assert.deepEqual(h.swaps, [tvLink.url]);
  assert.equal(h.context.onTvVersion, true);
});

test('AirPlay with subtitles on sends the stream with them burned in', async () => {
  const h = casting({ subs: 'en' });
  const pending = h.wireless(true);
  h.requests[0].resolve({ ext: 'm3u8', url: '/burned/index.m3u8' }); await pending;
  assert.deepEqual(h.swaps, ['/burned/index.m3u8']);
  assert.equal(h.context.onTvVersion, true);
  assert.deepEqual(h.context.burnedOnTv, { lang: 'en' });
});

// ebi 12-24: every new source makes Safari report AirPlay again, and each report swapped the source once more.
test('AirPlay reported again after our own swap does not swap again', async () => {
  const h = casting({ subs: 'en' });
  const pending = h.wireless(true);
  h.requests[0].resolve({ ext: 'm3u8', url: '/burned/index.m3u8' }); await pending;
  // Off and on again while the new source loads, then on once more.
  h.context.current.sourceSnapshot = { time: 1613 };
  const off = h.wireless(false);
  h.context.video.webkitCurrentPlaybackTargetIsWireless = true;
  await h.wireless(true); await off;
  h.context.current.sourceSnapshot = null;
  await h.wireless(true);
  assert.equal(h.requests.length, 1);
  assert.deepEqual(h.swaps, ['/burned/index.m3u8']);
});

// The real order on her iPhone: the new source is ready first, and "on" comes a second or two later.
test('AirPlay coming back seconds after the new source is ready is not a disconnect', async () => {
  const h = casting({ subs: 'en' });
  const pending = h.wireless(true);
  h.requests[0].resolve({ ext: 'm3u8', url: '/burned/index.m3u8' }); await pending;
  const start = h.clock.now;
  h.clock.tick = (now) => { if (now - start >= 3000) h.context.video.webkitCurrentPlaybackTargetIsWireless = true; };
  await h.wireless(false);
  await h.wireless(true);
  assert.equal(h.requests.length, 1);
  assert.deepEqual(h.swaps, ['/burned/index.m3u8']);
});

test('without subtitles too, a video is sent to the TV once however often AirPlay is reported', async () => {
  const h = casting();
  for (let i = 0; i < 6; i++) {
    h.context.onTvVersion = false;
    const n = h.requests.length, pending = h.wireless(true);
    h.requests[n]?.resolve(tvLink); await pending;
  }
  assert.equal(h.swaps.length, 2);
});

test('on a slow connection the TV keeps the lighter version that plays', async () => {
  const h = casting();
  h.context.slowLine = () => '720';
  await h.wireless(true);
  assert.equal(h.requests.length, 0);
});

test('a real disconnect brings the phone version back', async () => {
  const h = casting({ subs: 'en' });
  const pending = h.wireless(true);
  h.requests[0].resolve({ ext: 'm3u8', url: '/burned/index.m3u8' }); await pending;
  const off = h.wireless(false);
  for (let i = 0; i < 200 && h.requests.length < 2; i++) await new Promise((r) => setImmediate(r));
  assert.equal(h.requests.length, 2);
  h.requests[1].resolve({ ext: 'mp4', name: 'browser.mp4', url: '/browser.mp4' }); await off;
  assert.deepEqual(h.swaps, ['/burned/index.m3u8', '/browser.mp4']);
  assert.equal(h.context.burnedOnTv, null);
});

test('however often AirPlay is reported, a video goes to the TV at most twice a minute', async () => {
  const h = casting({ subs: 'en' });
  for (let i = 0; i < 6; i++) {
    h.context.burnedOnTv = null; h.context.onTvVersion = false;
    const n = h.requests.length, pending = h.wireless(true);
    h.requests[n]?.resolve({ ext: 'm3u8', url: `/burned/${i}` }); await pending;
  }
  assert.deepEqual(h.swaps, ['/burned/0', '/burned/1']);
});

test('a TV that starts a new source from 0:00 is sent back to the spot, and the start is never taken for it', () => {
  const listeners = new Map();
  let now = 0;
  const video = { currentTime: 1613, webkitCurrentPlaybackTargetIsWireless: true, seeking: false, paused: false,
    addEventListener(e, f) { listeners.set(e, f); }, removeEventListener(e) { listeners.delete(e); } };
  const context = vm.createContext({ video, burnedOnTv: null, onTvVersion: false, current: { ready: true, sourceUrl: 'a' }, Date: { now: () => now }, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(between('const TV_SPOT_MS', 'function restorePlayback('), context);
  vm.runInContext('holdTvSpot(current, 1613)', context);
  video.currentTime = 0.9; now = 1500;
  assert.equal(vm.runInContext('capturePlayback().time', context), 1613);
  listeners.get('timeupdate')();
  assert.equal(video.currentTime, 1613);
  video.currentTime = 1615; listeners.get('timeupdate')();
  assert.equal(context.current.tvSpot, null);
  assert.equal(listeners.size, 0);
});

// ebi 2026-12-25: AirPlay dropped when Play now swapped to the finished file, and the button was gone in the next video.
test('AirPlay: the button is back for every new video, not only when Safari reports a change', () => {
  const button = { hidden: true, classList: { remove() {} } };
  let asked = 0;
  const context = vm.createContext({
    hasAirPlay: true, hasRemotePlayback: false, current: { id: 'second' }, party: null, airPlayNearby: true, castingNow: () => false,
    airplayBtn: button, castWatch: null, video: { addEventListener() { asked++; }, removeEventListener() {} },
  });
  vm.runInContext(between('function watchCastTargets(', 'function resetCasting('), context);
  vm.runInContext('watchCastTargets()', context);
  assert.equal(button.hidden, false);
  assert.equal(asked, 1, 'Safari is asked again');
  vm.runInContext('airPlayNearby = false; watchCastTargets()', context);
  assert.equal(button.hidden, true, 'no TV, no button');
  vm.runInContext('airPlayNearby = true; party = {}; watchCastTargets()', context);
  assert.equal(button.hidden, true, 'not in a room');
});

test('Play now on a TV stays on its stream when the download finishes', async () => {
  const partial = await fs.readFile(new URL('../public/player-partial.js', import.meta.url), 'utf8');
  assert.match(partial, /if \(fullReady && !ctx\.casting\?\.\(\)/);
  assert.match(partial, /!fullOffered && !ctx\.casting\?\.\(\)/);
});

// ebi 12-25: opened while the TV was already connected, the TV ignored the jump and the swap took 0:00 along.
test('a resume point not reached yet on the TV goes along to the TV’s stream', () => {
  const video = { currentTime: 0, duration: 3600, webkitCurrentPlaybackTargetIsWireless: true, addEventListener() {}, removeEventListener() {} };
  const context = vm.createContext({ video, burnedOnTv: null, onTvVersion: false, current: { ready: true, sourceUrl: 'a', resumeTarget: 1897 }, Date, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(between('const TV_SPOT_MS', 'function restorePlayback('), context);
  const time = () => vm.runInContext('capturePlayback().time', context);
  assert.equal(time(), 1897);
  video.webkitCurrentPlaybackTargetIsWireless = false;
  assert.equal(time(), 0, 'only on a TV');
  video.webkitCurrentPlaybackTargetIsWireless = true; context.current.resumeSettled = true;
  assert.equal(time(), 0, 'back to the start on purpose stays there');
  assert.match(source, /\|\| unreachedOnTv\(current\)\) return;/, 'and the start is not saved over it');
});

test('Play now on a TV gets its subtitles drawn into the stream, and loses them again back on the phone', async () => {
  const h = casting({ subs: 'en' }), asked = [];
  Object.assign(h.context, { canBurnForTv: () => false, canBurnSubs: () => true, tvLink: async () => { asked.push('en'); return { url: '/part-sen/index.m3u8' }; } });
  h.context.current = { kind: 'part' };
  await h.wireless(true);
  assert.deepEqual(h.swaps, ['/part-sen/index.m3u8']);
  h.context.tvLink = async (session, lang = null) => { asked.push(lang); return { url: '/part/index.m3u8' }; };
  await h.wireless(false);
  assert.deepEqual(h.swaps, ['/part-sen/index.m3u8', '/part/index.m3u8']);
  assert.deepEqual(asked, ['en', null]);
  assert.equal(h.requests.length, 0, 'never the finished-file link');
});

test('the TV connected before the video had opened: the resume point is set on the source that opens', () => {
  const listeners = new Map();
  const fire = (event) => { for (const f of [...(listeners.get(event) || [])]) f({ type: event }); };
  const video = { currentTime: 0, duration: 3600, readyState: 0, paused: false, webkitCurrentPlaybackTargetIsWireless: true, play: async () => {}, pause() {},
    addEventListener(e, f) { if (!listeners.has(e)) listeners.set(e, new Set()); listeners.get(e).add(f); }, removeEventListener(e, f) { listeners.get(e)?.delete(f); },
    set src(u) { this.currentSrc = new URL(u, 'https://x.test/').href; this.currentTime = 0; this.readyState = 0; } };
  const context = vm.createContext({ video, URL, location: { href: 'https://x.test/' }, current: { kind: 'lib' }, party: null, burnedOnTv: null, onTvVersion: false, canSetVolume: false,
    applySubModes() {}, followCarriedAudio() {}, updateUpNext() {}, dropBridge() {}, setTimeout: () => 1, clearTimeout() {}, Date });
  vm.runInContext(between('function resumeAt(', 'const watchAbout'), context);
  vm.runInContext(between('let sourceMetadataHandler', '// A stream played through hls.js'), context);
  vm.runInContext(between('const TV_SPOT_MS', '// ---- live audio bridge'), context);
  vm.runInContext("setPlayerSource('/phone.mp4', current, () => resumeAt(current, 1897)); swapSource('/tv.mp4'); swapSource('/burned.m3u8')", context);
  video.readyState = 1; fire('loadedmetadata');
  assert.equal(video.currentTime, 1897);
  assert.equal(context.current.unopened, null, 'once');
});

function tvWatch() {
  let now = 1e6, tick = null; const rescued = [];
  const video = { currentTime: 100, paused: false, ended: false, seeking: false };
  const context = vm.createContext({ video, current: { sourceUrl: '/file.mp4', ready: true }, Date: { now: () => now }, setInterval: (fn) => { tick = fn; return 1; }, clearInterval: () => { tick = null; },
    tvPlanB: (session, why) => rescued.push(why) });
  vm.runInContext(between('const TV_STUCK_MS', 'async function followSubsOnTv('), context);
  vm.runInContext('watchTvStart(current)', context);
  return { video, context, rescued, run(seconds, speed = 1, step = 1000) { for (let i = 0; i < seconds && tick; i++) { now += step; video.currentTime += speed; tick(); } } };
}
test('a file that crawls or never opens on the TV is replaced by the stream; one that plays is left alone', () => {
  let h = tvWatch(); h.run(60, 0.09); assert.deepEqual(h.rescued, ['slow']);
  h = tvWatch(); h.context.current.ready = false; h.run(60, 0); assert.deepEqual(h.rescued, ['stuck']);
  h = tvWatch(); h.run(10, 0); h.run(300, 1); assert.deepEqual(h.rescued, [], 'ten seconds of loading is normal');
  h = tvWatch(); h.video.paused = true; h.run(300, 0); assert.deepEqual(h.rescued, [], 'paused');
  h = tvWatch(); h.run(5, 1); h.run(3, 0, 30_000); h.run(30, 1); assert.deepEqual(h.rescued, [], 'the phone slept');
  h = tvWatch(); h.context.current.sourceUrl = '/other.mp4'; h.run(60, 0); assert.deepEqual(h.rescued, [], 'something else plays');
});

test('subtitles off on AirPlay: the foreign lines go along; Chrome is unchanged, and nothing plays by itself after a pause', () => {
  const run = (context) => { const c = vm.createContext(context); vm.runInContext(`${between('const castBurnLang =', '\n')}\nvar lang = castBurnLang();`, c); return c.lang; };
  assert.equal(run({ ccActive: null, ccForced: 'en-x-forced', hasAirPlay: true }), 'en-x-forced');
  assert.equal(run({ ccActive: 'sv', ccForced: 'en-x-forced', hasAirPlay: true }), 'sv');
  assert.equal(run({ ccActive: null, ccForced: 'en-x-forced', hasAirPlay: false }), null);
  assert.match(source, /startAt: at, paused \}\);/);
  assert.match(source, /else if \(!opts\.paused\) video\.play\(\)/);
});
