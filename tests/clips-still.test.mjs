// The Clips page only redraws when something on it changed, and keeps your place when it does (Oliver 2026-12-27).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const source = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const code = source.slice(source.indexOf("let clipsDrawn = ''"), source.indexOf('function drawClips('));

function page(clips) {
  const label = { textContent: '' };
  const card = { dataset: { key: 'b' }, top: -40, getBoundingClientRect() { return { top: this.top, bottom: this.top + 300 }; } };
  const body = { firstElementChild: {}, querySelectorAll: () => [card], querySelector: () => null };
  const ctx = vm.createContext({ clipsShelf: null, pageFilters: { clips: '' }, state: { clips: { clips } }, draws: 0, moved: [], card,
    $: () => body, T: (s, n) => s.replace('{0}', n), document: { querySelectorAll: () => [label] },
    window: { scrollY: 900, scrollTo: (o) => ctx.moved.push(o.top) }, drawClips: () => { ctx.draws++; ctx.onDraw?.(); } });
  vm.runInContext(code, ctx);
  return { ctx, label, run: () => vm.runInContext('renderClipsIfChanged()', ctx) };
}

test('the same list again leaves the page alone', () => {
  const p = page([{ id: 'b', editing: null }]);
  p.run(); p.ctx.state.clips = { clips: [{ id: 'b', editing: null }] }; p.run(); p.run();
  assert.equal(p.ctx.draws, 1);
});

test('a camera edit counts up in place', () => {
  const p = page([{ id: 'b', editing: { progress: 0.1 } }]);
  p.run(); p.ctx.state.clips = { clips: [{ id: 'b', editing: { progress: 0.42 } }] }; p.run();
  assert.equal(p.ctx.draws, 1);
  assert.match(p.label.textContent, /42%/);
});

test('a new clip above moves the page along, so what you were looking at stays put', () => {
  const p = page([{ id: 'b' }]);
  p.run();
  p.ctx.onDraw = () => { p.ctx.card.top += 320; };
  p.ctx.state.clips = { clips: [{ id: 'a' }, { id: 'b' }] }; p.run();
  assert.equal(p.ctx.draws, 2);
  assert.deepEqual(p.ctx.moved, [1220]);
});

test('only a copy that is really being made keeps the page polling', () => {
  assert.match(source, /clipsBusy = .*c\.share\?\.working \|\| c\.editing/);
});
