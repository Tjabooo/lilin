// iPadOS sends a Mac's user agent; the page's cookie is what tells them apart (src/device.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { osOf, browserOf, nameIpad, IPAD_COOKIE, IPAD_SCRIPT } from '../src/device.js';
import { deviceOf } from '../src/signin-link.js';
import { deviceLabel } from '../public/notifications.js';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const named = (ua, cookie) => { const req = { headers: { 'user-agent': ua, cookie } }; nameIpad(req); return req.headers['user-agent']; };

test('an iPad that says Mac is called an iPad once its cookie says so', () => {
  const ua = named(MAC, 'a=b; lilin_ipad=1; c=d');
  assert.equal(osOf(ua), 'iPad');
  assert.equal(browserOf(ua), 'Safari');
  assert.equal(deviceOf(ua).os, 'iPad');
  assert.equal(deviceLabel(ua), 'iPad');
});

test('a real Mac, and everything else, is left alone', () => {
  assert.equal(named(MAC, 'a=b'), MAC);
  assert.equal(named(MAC, undefined), MAC);
  assert.equal(named(MAC, 'xlilin_ipad=1'), MAC);
  const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/142.0 Safari/537.36';
  assert.equal(named(win, 'lilin_ipad=1'), win);
});

test('the app and the sign-in page both leave the cookie the server reads', () => {
  const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.equal(IPAD_COOKIE, 'lilin_ipad');
  assert.match(read('public/index.html'), /maxTouchPoints > 1\) document\.cookie = 'lilin_ipad=1;/);
  assert.match(IPAD_SCRIPT, /document\.cookie = 'lilin_ipad=1;/);
  assert.match(read('src/auth.js'), /\$\{IPAD_SCRIPT\}/);
});
