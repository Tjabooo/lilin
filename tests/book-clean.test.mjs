import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanChapter, isTypeset } from '../src/book-clean.js';

test('fake indents, dashes and brackets are tidied', () => {
  const out = cleanChapter('<p>First.</p><p>&nbsp;&nbsp;&nbsp;  Second -- with a dash ( and a gap. )</p>');
  assert.equal(out, '<p>First.</p><p>Second — with a dash (and a gap.)</p>');
});

test('straight quotes curl only when the chapter uses them', () => {
  const out = cleanChapter('<p>"Hello," she said. "It\'s \'94 and I\'m \'fine\'." "Go." "Now."</p>');
  assert.equal(out, '<p>“Hello,” she said. “It’s ’94 and I’m ‘fine’.” “Go.” “Now.”</p>');
  // mostly curly already: the odd straight one stays
  const mixed = '<p>“A” “B” “C” “D” "e" ’</p>';
  assert.equal(cleanChapter(mixed), mixed);
});

test('empty paragraphs between text become scene breaks, around titles they go', () => {
  const html = '<p> </p><p><span style="font-size: 1.3em">8</span></p><p>&nbsp;</p><p>One.</p><p>Two.</p><p><span> </span></p><p></p><p>Three.</p><p>Four.</p><p>Five.</p><p>&nbsp;</p>';
  assert.equal(cleanChapter(html, { label: '8' }), '<h2>8</h2><p>One.</p><p>Two.</p><hr/><p>Three.</p><p>Four.</p><p>Five.</p>');
  assert.equal(cleanChapter('<p>A.</p><p>* * *</p><p>B.</p>'), '<p>A.</p><hr/><p>B.</p>');
});

test('empty paragraphs used as spacing everywhere are dropped', () => {
  const html = Array.from({ length: 8 }, (_, i) => `<p>Line ${i}.</p><p>&nbsp;</p>`).join('');
  assert.ok(!cleanChapter(html).includes('<hr'));
  assert.ok(!cleanChapter(html).includes('&nbsp;'));
});

test('anchors: empty ones go, link targets move into the next paragraph or the title', () => {
  assert.equal(cleanChapter('<div><a class="x"></a><br/><p>1</p><a id="t"></a><p>Text.</p></div>'), '<div><h2>1</h2><p><a id="t"></a>Text.</p></div>');
  assert.equal(cleanChapter('<a id="top"></a><p>IV</p><p>Text.</p>'), '<h2><a id="top"></a>IV</h2><p>Text.</p>');
});

test('typeset books keep their words; code is never touched', () => {
  const se = '<section epub:type="chapter"><h2 epub:type="ordinal">I</h2><p>He said "no" -- twice.</p></section>';
  assert.ok(isTypeset(se));
  assert.equal(cleanChapter(se), se);
  assert.equal(cleanChapter('<p>Text.</p><pre>a -- b "c"</pre>', { typeset: false }), '<p>Text.</p><pre>a -- b "c"</pre>');
  assert.ok(isTypeset('<p>x</p>', 'standardebooks'));
});

test('a chapter with real headings keeps its first paragraph', () => {
  const html = '<h1>Chapter One</h1><p>12</p><p>Text.</p>';
  assert.equal(cleanChapter(html), html);
});
