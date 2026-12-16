import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanChapter, isTypeset } from '../src/book-clean.js';

test('fake indents, dashes and brackets are tidied', () => {
  const out = cleanChapter('<p>First.</p><p>&nbsp;&nbsp;&nbsp;  Second -- with a dash ( and a gap. )</p>');
  assert.equal(out, '<p>First.</p><p>Second — with a dash (and a gap.)</p>');
});

test('straight quotes curl, the strays in a mostly curly chapter too', () => {
  const out = cleanChapter('<p>"Hello," she said. "It\'s \'94 and I\'m \'fine\'." "Go." "Now."</p>');
  assert.equal(out, '<p>“Hello,” she said. “It’s ’94 and I’m ‘fine’.” “Go.” “Now.”</p>');
  assert.equal(cleanChapter('<p>“A” “B” “C” “D” said: "Be off." ’</p>'), '<p>“A” “B” “C” “D” said: “Be off.” ’</p>');
  // a typeset file is left alone
  const set = '<p epub:type="z3998:verse">"e"</p>';
  assert.equal(cleanChapter(set), set);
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

test('a gap under a byline or a centred line is spacing, not a scene break', () => {
  const html = '<p>Foreword</p><p style="text-align: center"><i>by Someone Else</i></p><p>&nbsp;</p><p>Text that starts the foreword.</p><p>More.</p>';
  assert.ok(!cleanChapter(html).includes('<hr'));
  assert.ok(!cleanChapter('<p>A line without an end</p><p> </p><p>Text.</p><p>More.</p><p>Again.</p>').includes('<hr'));
});

test('a gap before a bold lead-in or after a colon is a blank line, not an ornament', () => {
  const html = '<p>Keep these in mind:</p><p>&nbsp;</p><p><b>First.</b> Text.</p><p>Body text here.</p><p>&nbsp;</p><p><span style="font-weight: bold">Second.</span> Text.</p><p>More.</p><p>Again.</p>';
  const out = cleanChapter(html);
  assert.ok(!out.includes('<hr'));
  assert.equal(out.match(/<p data-gap=""><\/p>/g).length, 2);
});


test('a gap before a "Label:", a run-in head or an all-caps source line is a blank line', () => {
  for (const next of ['Authority: Be convinced of it.', 'The Bargain Demon. Powerful people judge everything.', 'FABLES, AESOP. SIXTH CENTURY B.C.']) {
    const out = cleanChapter(`<p>He hunts accordingly.</p><p>&nbsp;</p><p>${next}</p><p>More.</p><p>Again.</p>`);
    assert.ok(!out.includes('<hr'), next);
  }
  assert.ok(cleanChapter('<p>She left the room.</p><p>&nbsp;</p><p>Mrs. Greenwood came in.</p><p>More.</p><p>Again.</p>').includes('<hr'));
});

test('spaced ellipses do not break across lines', () => {
  assert.equal(cleanChapter('<p>Out of this tub. . . . And “. . . anyway.”</p>'), '<p>Out of this tub.\u00a0.\u00a0.\u00a0. And “.\u00a0.\u00a0. anyway.”</p>');
});

test('words split by a stray space are joined in English text only', () => {
  const en = 'They had to preserve but to expand their unprecedented wealth, and that was the law of concentra tion. ';
  assert.ok(cleanChapter(`<p>${en.repeat(3)}</p>`).includes('law of concentration.'));
  assert.ok(cleanChapter(`<p>${en.repeat(3)} The sailor was dif ferent.</p>`).includes('was different.'));
  // two real words stay apart, and Swedish "han som" is no "hansom"
  assert.ok(cleanChapter(`<p>${en.repeat(3)} He went in to the room.</p>`).includes('went in to the room'));
  const sv = 'Det var han som kom hem, och hon satte sig ner vid bordet med dem ur familjen som alltid var där. ';
  assert.ok(cleanChapter(`<p>${sv.repeat(4)}</p>`).includes('han som'));
  assert.ok(cleanChapter(`<p>${en.repeat(3)} He said “tu ne sais pas” and de mon côté.</p>`).includes('tu ne sais pas” and de mon'));
});

test('a quote after a dash at the end of a line closes; a one-sided spaced dash closes up', () => {
  assert.equal(cleanChapter('<p>"Very interesting. As a matter of fact--"</p><p>"Be quiet," she said--"now."</p>'),
    '<p>“Very interesting. As a matter of fact—”</p><p>“Be quiet,” she said—“now.”</p>');
  assert.equal(cleanChapter('<p>"Go," he said. It was the weekend— the weekend of the game. Then — a pause.</p>'),
    '<p>“Go,” he said. It was the weekend—the weekend of the game. Then — a pause.</p>');
});

test('a page number left at the end of a chapter goes', () => {
  assert.equal(cleanChapter('<h2>XV</h2><p>One.</p><p>Two.</p><p>Three.</p><p>Sacrifices demanded of them may not be justified by the possibilities of success.</p><p>525</p>'), '<h2>XV</h2><p>One.</p><p>Two.</p><p>Three.</p><p>Sacrifices demanded of them may not be justified by the possibilities of success.</p>');
  const toc = '<p>Contents</p><p>Foreword</p><p>1</p><p>2</p><p>3</p><p>4</p>';
  assert.equal(cleanChapter(toc), toc);
});
