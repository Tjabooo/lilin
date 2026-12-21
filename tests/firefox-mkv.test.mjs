// Firefox before 145 can't open MKV: the player asks for nomkv (the server streams it live), like Safari does.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const start = app.indexOf('const noMkv = ');
const end = app.indexOf('\nconst touchScreen', start);
assert.ok(start >= 0 && end > start);

const noMkv = (userAgent, mkv) => vm.runInNewContext(`${app.slice(start, end)}; noMkv()`, {
  navigator: { userAgent }, video: { canPlayType: (type) => (type === 'video/x-matroska' ? mkv : '') },
});

const UA = {
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0',
  firefoxAndroid: 'Mozilla/5.0 (Android 14; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0',
  chrome: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  safari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  firefoxIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/140.0 Mobile/15E148 Safari/605.1.15',
};

test('Firefox without MKV support asks for the live stream', () => {
  assert.equal(noMkv(UA.firefox, ''), true);
  assert.equal(noMkv(UA.firefoxAndroid, ''), true);
});
test('Firefox that plays MKV (145+) gets the file', () => {
  assert.equal(noMkv(UA.firefox, 'maybe'), false);
});
test('Chrome keeps getting MKV even though canPlayType says ""', () => {
  assert.equal(noMkv(UA.chrome, ''), false);
});
test('Safari and Firefox on iOS (WebKit) still ask for nomkv', () => {
  assert.equal(noMkv(UA.safari, ''), true);
  assert.equal(noMkv(UA.firefoxIos, ''), true);
});

test('Quality → Original asks for nomkv too (an MKV the browser can\'t open streams live, not as a broken file)', () => {
  const i = app.indexOf('async function setQuality(');
  const body = app.slice(i, app.indexOf('\n}\n', i));
  assert.match(body, /\/api\/play-link\?[^`]*\$\{noMkv\(\) \? '&nomkv=1' : ''\}/);
});
