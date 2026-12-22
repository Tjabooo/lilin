import test from 'node:test';
import assert from 'node:assert/strict';
import { safeStyle, parseDecls, numberHead, numberStart, bareStart, TOC_HEAD, TOC_NUM, TOC_PART } from '../public/book-style.js';
import { cssClassMap, inlineClassStyles, cleanLabel } from '../src/book-files.js';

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

test('rules that depend on what an element sits in, and the plain look of a few small elements', () => {
  const map = cssClassMap('@namespace h "http://www.w3.org/1999/xhtml"; .first { text-align: center } .poem p > span { padding-left: 1em; text-indent: -1em } p span.i1 { padding-left: 2em }'
    + ' blockquote cite { text-align: right; font-size: 3em } i > i { font-style: normal } header { text-align: center; margin: 0 3em } h2 { text-align: center } .box h2 { font-size: 3em; font-style: italic } a { font-weight: bold } p + p { text-align: right } #x b { font-style: italic }');
  // the rule after an @namespace line counts (it was swallowed: Harry Potter 4's centred front matter ran on as prose)
  assert.equal(inlineClassStyles('<p class="first">x</p>', map), '<p style="text-align: center">x</p>');
  assert.equal(inlineClassStyles('<div class="poem"><p><span>a</span><b><span>b</span></b></p></div><p><span>c</span></p>', map),
    '<div><p><span style="padding-left: 1em; text-indent: -1em">a</span><b><span>b</span></b></p></div><p><span>c</span></p>');
  assert.equal(inlineClassStyles('<p><span class="i1">a</span></p><h3><span class="i1">b</span></h3>', map), '<p><span style="padding-left: min(2em, 12%)">a</span></p><h3><span>b</span></h3>');
  assert.equal(inlineClassStyles('<blockquote><p>q</p><cite>who</cite></blockquote><cite>w</cite><i>a <i>b</i></i>', map),
    '<blockquote><p>q</p><cite style="text-align: right">who</cite></blockquote><cite>w</cite><i>a <i style="font-style: normal">b</i></i>');
  // an element's own look: alignment only, never for headings, links or paragraphs; ids and siblings are skipped
  assert.equal(inlineClassStyles('<header><h2>T</h2></header><p>a</p><p>b</p><b id="x">c</b>', map), '<header style="text-align: center"><h2>T</h2></header><p>a</p><p>b</p><b id="x">c</b>');
  assert.equal(inlineClassStyles('<div class="box"><br><h2>T</h2></div><h2>U</h2>', map), '<div><br><h2 style="font-style: italic">T</h2></div><h2>U</h2>');
});

test('the old align attribute counts, a class can still overrule it', () => {
  const map = cssClassMap('.r { text-align: right }');
  assert.equal(inlineClassStyles('<p align="center">x</p><p align="right">y</p><p align="center" class="r">z</p><p align="justify">w</p><td align="center">t</td>', map),
    '<p align="center" style="text-align: center">x</p><p align="right" style="text-align: right">y</p><p align="center" style="text-align: right">z</p><p align="justify">w</p><td align="center">t</td>');
});

test('contents labels lose a converter’s page rule and characters lost in a bad encoding', () => {
  assert.equal(cleanLabel('@page { margin-bottom: 5.000000pt; margin-top: 5.000000pt; } The priest'), 'The priest');
  assert.equal(cleanLabel('\uFFFD\uFFFD'), '');
  assert.equal(cleanLabel(' Chapter  1 '), 'Chapter 1');
});

test('headings that are only a chapter number', () => {
  for (const t of ['8', 'Chapter 12', '[ 3 ]', 'CHAPTER TWENTY-ONE', 'Part Two', 'Kapitel 3.']) assert.equal(numberHead(t)?.kind, '', t);
  for (const t of ['IV.', '— I —', 'VOLUME III', 'Chapitre II']) assert.equal(numberHead(t)?.kind, 'roman', t);
  for (const t of ['Seven', 'Chapter Nine: The Midnight Duel', '1984 and after', 'ACT I', '']) assert.equal(numberHead(t), null, t);
  assert.equal(numberHead('Chapter 12').label, true);
  assert.equal(numberHead('12').label, false);
});

test('a chapter number at the start of a longer heading', () => {
  assert.equal('CHAPTER 1. Loomings.'.slice(numberStart('CHAPTER 1. Loomings.')), 'Loomings.');
  assert.equal('Chapter I: An Unexpected Party'.slice(numberStart('Chapter I: An Unexpected Party')), 'An Unexpected Party');
  assert.equal('BOOK I. INSCRIPTIONS'.slice(numberStart('BOOK I. INSCRIPTIONS')), 'INSCRIPTIONS');
  for (const t of ['Chapter 1', 'CHAPTER I.', 'Part of the World', 'Partisan: a life', '1984', 'Chapter 3 of the story']) assert.equal(numberStart(t), 0, t);
});

test('a bare number at the start of a chapter\'s heading is told from its name', () => {
  assert.equal("1. Nabokov's Puppet Show".slice(bareStart("1. Nabokov's Puppet Show")), "Nabokov's Puppet Show");
  assert.equal('IV. Laying Plans'.slice(bareStart('IV. Laying Plans')), 'Laying Plans');
  for (const t of ['1984', '1.', 'I. ', 'I am Legend', '3.5 metres', 'Dr. No']) assert.equal(bareStart(t), 0, t);
});

test('a contents page: its heading, bare chapter numbers and parts are told from ordinary lines', () => {
  for (const x of ['TABLE OF CONTENTS', 'Contents', 'CONTENTS:', 'Innehåll', 'Índice', 'List of Illustrations', 'Table des matières']) assert.ok(TOC_HEAD.test(x), x);
  for (const x of ['The contents of the box', 'Discontents', 'Chapter 1']) assert.ok(!TOC_HEAD.test(x), x);
  for (const x of ['1', '20', 'XIV.', '[7]', '3.']) assert.ok(TOC_NUM.test(x), x);
  for (const x of ['Foreword', 'Chapter 1', '1. Loomings']) assert.ok(!TOC_NUM.test(x), x);
  for (const x of ['Part One', 'PART I. OF MAN', 'Part Two: Boy Meets Girl', 'BOOK ONE', 'Parte II A Revolução', 'Del 2']) assert.ok(TOC_PART.test(x), x);
  for (const x of ['Party', 'Part of the furniture', 'Book list', 'Chapter 1']) assert.ok(!TOC_PART.test(x), x);
});
