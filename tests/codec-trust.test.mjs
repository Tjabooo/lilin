// codec-trust: an HEVC video a browser said it plays and then didn't (no picture, or refused by the decoder) makes
// that browser version get H.264 from then on (a27c62's Mr. Robot S01E01 in Chrome, 2026-12-15: sound, no picture,
// eight tries in five minutes before a live stream played it).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { browserBuild, createCodecTrust, pictureMissing, decodeRefused, isHevcLabel, STORE_KEY, DISTRUST_MS } from '../public/codec-trust.js';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CHROME_NEXT = CHROME.replace('Chrome/131', 'Chrome/132');
const EDGE = `${CHROME} Edg/131.0.2903.70`;
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), raw: m };
};

test('browser builds name the browser and its major version, most specific first', () => {
  assert.equal(browserBuild(CHROME), 'Chrome/131');
  assert.equal(browserBuild(EDGE), 'Edg/131');
  assert.equal(browserBuild(SAFARI), 'Safari/18');
  assert.equal(browserBuild(IPHONE), 'Safari/18');
  assert.equal(browserBuild(''), 'unknown');
});

test('a distrusted codec stays distrusted for this browser version, across page loads', () => {
  const storage = memoryStorage();
  let t = 1_000_000;
  const trust = createCodecTrust({ storage, ua: CHROME, now: () => t });
  assert.equal(trust.distrusted('hevc'), false);
  trust.distrust('hevc', 'no picture');
  assert.equal(trust.distrusted('hevc'), true);
  assert.equal(trust.distrusted('av1'), false);
  // a new page in the same browser
  assert.equal(createCodecTrust({ storage, ua: CHROME, now: () => t }).distrusted('hevc'), true);
  assert.match(storage.raw.get(STORE_KEY), /no picture/);
  // an update gets to try again, and so does the same version after a while
  assert.equal(createCodecTrust({ storage, ua: CHROME_NEXT, now: () => t }).distrusted('hevc'), false);
  t += DISTRUST_MS + 1;
  assert.equal(createCodecTrust({ storage, ua: CHROME, now: () => t }).distrusted('hevc'), false);
});

test('storage that is off, full or holds junk never breaks playback', () => {
  const broken = { getItem: () => { throw new Error('off'); }, setItem: () => { throw new Error('full'); } };
  const trust = createCodecTrust({ storage: broken, ua: CHROME });
  trust.distrust('hevc');
  assert.equal(trust.distrusted('hevc'), true, 'remembered for this page at least');
  const junk = { getItem: () => '[1,2', setItem: () => {} };
  assert.equal(createCodecTrust({ storage: junk, ua: CHROME }).distrusted('hevc'), false);
  assert.equal(createCodecTrust({ ua: CHROME }).distrusted('hevc'), false);
});

test('no picture means: opened, and no size; a decode refusal needs the file to have opened', () => {
  assert.equal(pictureMissing({ readyState: 1, videoWidth: 0, videoHeight: 0 }), true);
  assert.equal(pictureMissing({ readyState: 4, videoWidth: 0, videoHeight: 0 }), true);
  assert.equal(pictureMissing({ readyState: 0, videoWidth: 0, videoHeight: 0 }), false, 'not open yet');
  assert.equal(pictureMissing({ readyState: 2, videoWidth: 1920, videoHeight: 800 }), false);
  assert.equal(decodeRefused(3, false), true);
  assert.equal(decodeRefused(4, true), true);
  assert.equal(decodeRefused(4, false), false, 'a 404 or an expired link before opening is the network, not the codec');
  assert.equal(decodeRefused(2, true), false);
  assert.equal(decodeRefused(undefined, true), false);
  assert.equal(isHevcLabel('HEVC (hvc1)'), true);
  assert.equal(isHevcLabel('HEVC (H.265)'), true);
  assert.equal(isHevcLabel('H.264'), false);
  assert.equal(isHevcLabel(null), false);
});

test('the player asks codec-trust before claiming HEVC, and falls back on a missing picture or a decode error', async () => {
  const source = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(source, /const playsHevc = \(\) => [^\n]*!codecTrust\.distrusted\('hevc'\)/);
  // the codec comes from the server's audio check, which also re-checks the picture
  assert.match(source, /session\.videoCodec = a\.videoCodec \|\| null;[^\n]*\n\s*if \(checkPicture\(session\)\) return;/);
  assert.match(source, /video\.addEventListener\('loadedmetadata', \(\) => checkPicture\(\)\);/);
  // a missing picture has to last a moment before it counts
  assert.match(source, /now - s\.noPictureSince >= NO_PICTURE_MS && pictureFallback\(s, 'no picture'\)/);
  // the error path tries the H.264 fallback before its silent retry and "Can't play here"
  const onError = source.slice(source.indexOf("video.addEventListener('error', (event) => {"));
  const fallback = onError.indexOf('!(current.loadedAt && current.sawPicture) && decodeRefused(video.error?.code, current.ready) && pictureFallback(');
  assert.ok(fallback > 0 && fallback < onError.indexOf('silentRetry = { key'));
  // the fallback: HEVC (by label, or by name while the label is unknown) is distrusted and reloaded; anything else, or
  // HEVC that still shows nothing, goes to the live H.264 stream; each step once per video, never in a room or a stream
  const fn = source.slice(source.indexOf('function playingOriginal(s)'), source.indexOf('function checkPicture('));
  assert.match(fn, /!party/);
  assert.match(fn, /\(s\.quality \|\| 'original'\) === 'original'/);
  assert.match(fn, /s\.videoCodec \? isHevcLabel\(s\.videoCodec\) : HEVC_NAME\.test/);
  assert.match(fn, /if \(!taken\.has\('hevc'\) && playsHevc\(\) && looksHevc\(s\)\) step = 'hevc';\s*else if \(!taken\.has\('stream'\) && streamCapable\(\)\) step = 'stream';/);
  assert.match(fn, /codecTrust\.distrust\('hevc', why\)/);
  // the live stream that carries the HEVC picture along can be refused too, but only while no picture was ever seen
  assert.match(fn, /s\.quality === 'copy' && !s\.sawPicture/);
  assert.match(fn, /if \(!\(playingOriginal\(s\) \|\| playingCopyStream\(s\)\) \|\| s\.pictureFellBack\) return false;/);
  // the fallback keeps their resume point when the file showed nothing before reaching it
  assert.match(fn, /s\.resumeTarget && !s\.resumeSettled \? Math\.max\(video\.currentTime \|\| 0, s\.resumeTarget\)/);
  assert.match(fn, /loadPlayerMedia\(step === 'stream' \? \{ \.\.\.origin, speedStream: '1080', manual: false \} : origin, at > 0 \? \{ startAt: at \} : \{\}\)/);
});
