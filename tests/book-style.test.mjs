import test from 'node:test';
import assert from 'node:assert/strict';
import { safeStyle, parseDecls } from '../public/book-style.js';
import { cssClassMap, inlineClassStyles } from '../src/book-files.js';

test('safeStyle keeps the book look the reader allows', () => {
  assert.equal(safeStyle(parseDecls('text-align: center; font-style: italic; color: red; position: fixed')), 'text-align: center; font-style: italic');
  assert.equal(safeStyle(parseDecls('text-align: justify; line-height: 3; margin: 0 0 0 3em; text-indent: -1em')), 'margin-left: min(3em, 12%); text-indent: -1em');
  assert.equal(safeStyle(parseDecls('text-indent: 1.2em; margin: 0')), ''); // first-line indents and zero margins: the reader's
  assert.equal(safeStyle(parseDecls('font-size: 0.75em; font-variant: small-caps')), 'font-size: 0.75em; font-variant-caps: small-caps');
  assert.equal(safeStyle(parseDecls('font-size: 400%')), 'font-size: 2em');
  assert.equal(safeStyle(parseDecls('margin-left: 32px')), 'margin-left: min(2em, 12%)');
  assert.equal(safeStyle(parseDecls('color: #bcbdc0')), 'color: var(--bk-dim)');
  assert.equal(safeStyle(parseDecls('color: var(--bk-dim)')), 'color: var(--bk-dim)');
  assert.equal(safeStyle(parseDecls('color: var(--evil)')), '');
  assert.equal(safeStyle(parseDecls('background: url(x)')), '');
  assert.equal(safeStyle(parseDecls('width: 50%; margin: 1.5em auto')), 'width: 50%; margin-right: auto; margin-left: auto');
  assert.equal(safeStyle(parseDecls('width: 50%')), '');
  assert.equal(safeStyle(parseDecls('font-family: "Gill Sans", sans-serif')), 'font-family: var(--body, sans-serif)');
});

test('a stylesheet class becomes an inline style, cascade order kept', () => {
  const map = cssClassMap('.li { margin: 0 0 0 2em; text-indent: -1em } p.c { text-align: center } .a .b { font-weight: bold } .x:hover { color: gray } .c { text-align: right }');
  assert.deepEqual([...map.keys()].sort(), ['c', 'li']);
  const html = inlineClassStyles('<p class="c">x</p><p class="li" style="font-style: italic">y</p><span>z</span><br class="li"/>', map);
  assert.equal(html, '<p style="text-align: right">x</p><p style="margin-left: min(2em, 12%); text-indent: -1em; font-style: italic">y</p><span>z</span><br style="margin-left: min(2em, 12%); text-indent: -1em"/>');
  assert.equal(inlineClassStyles('<p class="nope" id="a">x</p>', map), '<p id="a">x</p>');
});

test('wide side margins and hanging indents are capped to the column, and the capped form passes again', () => {
  const once = safeStyle(parseDecls('margin-left: 6em; text-indent: -3.5em'));
  assert.equal(once, 'margin-left: min(6em, 12%); text-indent: max(-3.5em, -12%)');
  assert.equal(safeStyle(parseDecls(once)), once);
});

test('a formula picture keeps its size in ex and its baseline offset', () => {
  assert.equal(safeStyle(parseDecls('vertical-align: -0.188ex; width: 6.027ex; height: 2.075ex;')), 'vertical-align: -0.188ex; width: 6.027ex; height: 2.075ex');
  assert.equal(safeStyle(parseDecls('height: 300px; width: 40em')), '');
});
