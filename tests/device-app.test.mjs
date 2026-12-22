// Lilin opened from the Home Screen icon is called the Lilin app in Activity (src/device.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { deviceName, APP_SCRIPT } from '../src/device.js';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const TIZEN = 'Mozilla/5.0 (SMART-TV; Linux; Tizen 7.0) AppleWebKit/537.36 Chrome/94.0 Safari/537.36';
const name = (ua, headers = {}) => deviceName({ headers: { 'user-agent': ua, ...headers } });

test('the header says app or browser, on phones and tablets', () => {
  assert.equal(name(IPHONE, { 'x-lilin-app': '1' }), 'iPhone · Lilin app');
  assert.equal(name(ANDROID, { 'x-lilin-app': '1' }), 'Android · Lilin app');
  assert.equal(name(IPHONE, { 'x-lilin-app': '0' }), 'iPhone · Safari');
});

test('requests without the header go by the cookie, and the header wins over it', () => {
  assert.equal(name(IPHONE, { cookie: 'a=b; lilin_app=1' }), 'iPhone · Lilin app');
  assert.equal(name(IPHONE, { cookie: 'lilin_app=0' }), 'iPhone · Safari');
  assert.equal(name(ANDROID, { cookie: 'lilin_app=1', 'x-lilin-app': '0' }), 'Android · Chrome');
  assert.equal(name(IPHONE), 'iPhone · Safari');
});

test('computers and TVs keep their own names', () => {
  assert.equal(name(WINDOWS, { 'x-lilin-app': '1' }), 'Windows · Chrome');
  assert.match(name(TIZEN, { cookie: 'lilin_app=1' }), /^Samsung TV/);
  assert.equal(name(undefined), '');
});

test('the app, the page head and the sign-in page all say it', () => {
  const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('public/app.js'), /'X-Lilin-App': IN_APP/);
  assert.match(read('public/index.html'), /document\.cookie = 'lilin_app='/);
  assert.match(APP_SCRIPT, /document\.cookie = 'lilin_app='/);
  assert.match(read('src/auth.js'), /\$\{APP_SCRIPT\}/);
});
