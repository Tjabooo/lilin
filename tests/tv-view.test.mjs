import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import sv from '../public/i18n-sv.js';
import { guard } from '../public/tv-view-guard.js';

test('View as TV looks, and changes nothing', () => {
  for (const p of ['/api/status', '/api/library', '/api/me/progress', '/api/discover/home', '/api/play-link', '/tv-rs/lilin_tv.wasm']) assert.equal(guard('GET', p, 'no'), null, p);
  assert.equal(guard(undefined, '/api/status', 'no'), null);
  assert.equal(guard('POST', '/api/subs/fetch', 'no'), null);
  // Said by the app on its own: a yes that goes nowhere. Signing out above all, or it would end this browser's session.
  for (const p of ['/api/me/progress', '/api/activity/exit', '/api/auth/logout']) assert.deepEqual(guard('POST', p, 'no'), { status: 200, body: {} }, p);
  for (const p of ['/api/watchlist', '/api/tv/play', '/api/tv/settings', '/api/downloads/smart', '/api/me/seen', '/api/tv/pair/start', '/api/svt/add', '/api/anything/new']) {
    assert.deepEqual(guard('POST', p, 'no'), { status: 403, body: { error: 'no' } }, p);
  }
});

test('the browser never counts as a TV: it doesn’t check in, take waiting profiles or listen for titles', () => {
  assert.deepEqual(guard('GET', '/api/tv/profiles/inbox', 'no').body, { device: null, profiles: [] });
  assert.equal(guard('GET', '/api/tv/open', 'no').status, 404);
});

test('the page’s own words have Swedish', () => {
  const html = fs.readFileSync(new URL('../public/tv-view.html', import.meta.url), 'utf8').replace(/<(svg|title)[\s\S]*?<\/\1>/g, '');
  const words = [...html.matchAll(/>([^<>]*[a-z][^<>]*)</gi)].map((m) => m[1].trim()).concat([...html.matchAll(/(?:aria-label|title)="([^"]+)"/g)].map((m) => m[1]));
  assert.ok(words.length > 10);
  assert.deepEqual(words.filter((w) => !(w in sv)), []);
});
