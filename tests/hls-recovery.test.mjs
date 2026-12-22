import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
function section(start, end) {
  const i = app.indexOf(start), j = app.indexOf(end, i);
  assert.ok(i >= 0 && j > i);
  return app.slice(i, j);
}

async function player(url) {
  const video = Object.assign(new EventTarget(), { readyState: 2, currentSrc: 'blob:https://test.invalid/1', currentTime: 123 });
  const session = { kind: 'lib', abort: new AbortController() };
  const recover = [];
  class Hls {
    static isSupported() { return true; }
    static Events = { ERROR: 'error' };
    static ErrorTypes = { NETWORK_ERROR: 'network', MEDIA_ERROR: 'media' };
    static ErrorDetails = { MANIFEST_LOAD_ERROR: 'manifestLoadError', MANIFEST_LOAD_TIMEOUT: 'manifestLoadTimeOut',
      MANIFEST_PARSING_ERROR: 'manifestParsingError', MANIFEST_INCOMPATIBLE_CODECS_ERROR: 'manifestIncompatibleCodecsError' };
    on(_, cb) { this.error = cb; }
    loadSource() {}
    attachMedia() {}
    startLoad() { this.retries = (this.retries || 0) + 1; }
  }
  const ctx = vm.createContext({ video, current: session, party: null, playbackPulse: { note() {} }, Event, CustomEvent, URL,
    location: { href: 'https://test.invalid/' }, sourceMetadataHandler: null,
    loadHls: async () => Hls, followCarriedAudio() {}, updateUpNext() {}, plainMedia: () => false,
    startReconnect(s) { assert.equal(s, session); recover.push(video.currentTime); return true; },
    mediaId: () => 'x', silentRetry: null, retryPlayer() { recover.push('retry'); },
    decodeRefused: () => false, pictureFallback: () => false }); // codec-trust (app.js): no picture fallback here
  vm.runInContext([section('function setHlsSource(', 'function capturePlayback('),
    section('async function attachStream(', 'async function swapQualitySource('),
    section('const playLinkExpiresAt =', "$('#player-close').addEventListener")].join('\n'), ctx);
  await ctx.attachStream(session, url);
  video.dispatchEvent(new Event('loadedmetadata'));
  return { ctx, session, video, recover };
}

test('fatal manifest failures reach player recovery even before the first frame', async () => {
  for (const details of ['manifestLoadError', 'manifestLoadTimeOut', 'manifestParsingError', 'manifestIncompatibleCodecsError']) {
    const { session, recover } = await player('/test/index.m3u8');
    session.ready = false;
    const hls = session.hlsPlayer;
    hls.error(null, { fatal: true, type: 'network', details });
    assert.deepEqual(recover, ['retry'], details);
    assert.equal(hls.retries, undefined);
  }
});

test('resume renews an expired hls.js playlist once at the saved second, outside rooms', async () => {
  const { ctx, video, recover } = await player('/play/lib/id/phonehd/1000000000/sig/index.m3u8');
  ctx.party = {};
  video.dispatchEvent(new Event('play'));
  assert.equal(recover.length, 0);
  ctx.party = null;
  video.dispatchEvent(new Event('play'));
  video.dispatchEvent(new Event('play'));
  assert.deepEqual(recover, [123]);
});

test('only the active HLS player reconnects after its local network retries run out', async () => {
  const { session, video, recover } = await player('/play/dl/id/phonecopy/4102444800/sig/index.m3u8');
  video.dispatchEvent(new Event('play'));
  const hls = session.hlsPlayer;
  const fail = () => hls.error(null, { fatal: true, type: 'network' });
  fail(); fail(); fail();
  assert.equal(hls.retries, 3);
  assert.equal(recover.length, 0);
  fail();
  assert.deepEqual(recover, [123]);
  session.hlsPlayer = {};
  fail();
  assert.deepEqual(recover, [123]);
});
