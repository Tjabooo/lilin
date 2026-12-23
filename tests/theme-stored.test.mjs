// The colours applyTheme stores (lilin:theme) are what the next first paint and the offline pages (kept.html,
// kept-book.html, offline.html) use: phase.js's own version of a preset has to be the one that stays.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const from = app.indexOf('function applyTheme(theme) {');
const source = app.slice(from, app.indexOf('\n}\n', from) + 2);

function run(phThemeMap) {
  const store = {};
  const localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  const root = { style: { setProperty() {} }, dataset: {} };
  const env = { document: { documentElement: root, getElementById: () => null }, localStorage, window: { phThemeMap: phThemeMap && (() => phThemeMap(localStorage)) },
    themeColors: () => ({ bg: '#140a14', surface: '#000000', raised: '#000000', line: '#000000', text: '#ffffff', muted: '#888888', accent: '#fb2c16', alert: '#ff0000' }),
    luminance: () => 0, contrastRatio: () => 5, readableInk: (c) => c, getThemeBg: () => '', setTheme() {}, themeIcon: () => 'icon', current: null };
  new Function(...Object.keys(env), `let pageThemeColor; ${source}; applyTheme();`)(...Object.values(env));
  return JSON.parse(store['lilin:theme']);
}

test('phase.js’s colours are the ones that stay stored', () => {
  const saved = run((ls) => { const t = JSON.parse(ls.getItem('lilin:theme') || 'null'); if (t) { t.vars['--bulb'] = '#a3e635'; ls.setItem('lilin:theme', JSON.stringify(t)); } });
  assert.equal(saved.vars['--bulb'], '#a3e635');
});
test('the other designs store the theme as it is', () => {
  assert.equal(run(null).vars['--bulb'], '#fb2c16');
});
