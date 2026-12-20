// The desktop app (Tjabooo/lilin-desktop): how it shows up in device labels, and the header's download button
// (DESKTOP_APP_URL) only where there's an installer for the visitor's system.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { osOf, browserOf } from '../src/device.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('the desktop app is labelled as the Lilin app, on the computer it runs on', () => {
  const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 LilinDesktop/0.1.0';
  const linux = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 LilinDesktop/0.1.0';
  assert.equal(osOf(win), 'Windows');
  assert.equal(browserOf(win), 'Lilin app');
  assert.equal(osOf(linux), 'Linux');
  assert.equal(browserOf(linux), 'Lilin app');
  assert.equal(browserOf(win.replace(' LilinDesktop/0.1.0', '')), 'Chrome');
});

test('the download button: in the header left of the search, hidden by default, told by /api/status', () => {
  const html = read('public/index.html');
  const btn = html.indexOf('id="get-app-btn"');
  assert.ok(btn > 0 && btn < html.indexOf('id="search-form"'), 'left of the search box');
  assert.match(html.slice(html.lastIndexOf("<button", btn), html.indexOf(">", btn) + 1), /\shidden>/);
  assert.match(read('src/server.js'), /desktopApp: DESKTOP_APP_URL/);
  const app = read('public/app.js');
  // never inside the app itself, and the installers' names match the app's releases
  assert.match(app, /inDesktopApp = \/\\bLilinDesktop\\\/\//);
  assert.match(app, /'Lilin-Setup\.exe'/);
  assert.match(app, /'Lilin\.AppImage'/);
});
