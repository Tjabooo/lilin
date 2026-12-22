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

test('typeset books keep their quotes; code is never touched', () => {
  const se = '<section epub:type="chapter"><h2 epub:type="ordinal">I</h2><p>He said "no" -- twice.</p></section>';
  assert.ok(isTypeset(se));
  // its quotes stay as they are; a "--" left in a file that only looks typeset still becomes a dash
  assert.equal(cleanChapter(se), se.replace(' -- ', ' — '));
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

const prose = 'They had to preserve but to expand their unprecedented wealth, and that was the law of the land in those years. ';
test('a sentence cut by an empty paragraph where the printed page turned is joined, no ornament', () => {
  const out = cleanChapter(`<p>${prose}We had no recorded ancestors on either side of the</p><p>&nbsp;</p><p>Battle of Hastings. ${prose}</p><p>${prose}</p><p>${prose} Atticus</p><p>&nbsp;</p><p>had urged them to accept. ${prose}</p><p>${prose} We were far too old to settle an</p><p> </p><p>argument with a fist-fight. ${prose}</p>`);
  assert.ok(out.includes('either side of the Battle of Hastings.'), out);
  assert.ok(out.includes('Atticus had urged them'), out);
  assert.ok(!out.includes('<hr'));
  // one gap before a capitalised line is no page turn: an epigraph and its source stay apart
  const epi = cleanChapter(`<p>${prose}</p><p>It takes great talent and skill to conceal one’s talent and skill</p><p> </p><p>LA ROCHEFOUCAULD, 1613-1680</p><p>${prose}</p><p>${prose}</p>`);
  assert.ok(!epi.includes('skill LA ROCHEFOUCAULD'), epi);
});

test('one paragraph per printed line, empty ones between real paragraphs: lines join, paragraphs stay', () => {
  const lines = ['There is only one way under high heaven to get anybody', 'to do anything. Did you ever stop to think of that? Yes,', 'just one way. And that is by making the other person want to do it.'];
  const para = lines.map((l) => `<p>${l}</p>`).join('');
  const html = Array.from({ length: 4 }, () => para).join('<p> </p>');
  const out = cleanChapter(html);
  assert.equal((out.match(/<p>/g) || []).length, 4, out);
  assert.ok(out.includes('to get anybody to do anything. Did you ever stop to think of that? Yes, just one way.'));
  assert.ok(!out.includes('<hr'));
});

test('text outside a paragraph between two paragraphs is never swallowed by a join', () => {
  const html = `<p>${prose}and then the</p>A loose line of text<p>rest of it.</p><p>${prose}</p>`;
  assert.ok(cleanChapter(html).includes('A loose line of text'));
});

test('a diary entry after a gap gets a blank line, not an ornament', () => {
  const out = cleanChapter(`<p>${prose}</p><p>This looked like some new scheme of villainy....</p><p> </p><p><i>17 June.</i>—This morning, as I was sitting on the edge of my bed.</p><p>${prose}</p><p>${prose}</p>`);
  assert.ok(!out.includes('<hr') && out.includes('data-gap'), out);
});

test('a contraction split by a stray space closes up', () => {
  assert.ok(cleanChapter(`<p>${prose.repeat(3)} It’ s real nice, and the state’&nbsp;s generosity.</p>`).includes('It’s real nice, and the state’s generosity'));
});

test('a year signing off a story is not a page number', () => {
  const html = `<p>${prose}</p><p>${prose}</p><p>${prose}</p><p>${prose}</p><p style="text-align: right"><em>1848</em></p>`;
  assert.ok(cleanChapter(html).includes('1848'));
});

test('prose broken with <br> at every printed line runs on again; verse keeps its lines', () => {
  const prose = '<p>held anybody off. It was just a nest<br/>of those Cunninghams, drunk<br/>and disorderly. “Aw, Aunty, that’s just Dill’s<br/>way,” said Jem.</p>';
  assert.equal(cleanChapter(prose), '<p>held anybody off. It was just a nest of those Cunninghams, drunk and disorderly. “Aw, Aunty, that’s just Dill’s way,” said Jem.</p>');
  const verse = '<p>Awake! for Morning in the Bowl of Night<br/>Has flung the Stone that puts the Stars to Flight:<br/>And Lo! the Hunter of the East has caught<br/>The Sultan’s Turret in a Noose of Light.</p>';
  assert.equal(cleanChapter(verse), verse);
  const enjambed = '<p>El rugir del león, del lobo fiero<br/>el temeroso aullido, el silbo horrendo<br/>de escamosa serpiente, el espantable<br/>baladro de algún monstruo, el agorero</p>';
  assert.equal(cleanChapter(enjambed), enjambed);
});

test('a plain space beside a no-break space becomes one plain space', () => {
  assert.equal(cleanChapter('<p>Tzu himself,\u00a0\u00a0 but&nbsp;&nbsp; no one</p>'), '<p>Tzu himself, but no one</p>');
  assert.equal(cleanChapter('<p>It was just a nest of those &nbsp;Cunninghams, drunk.&nbsp; “Aw.”</p>'), '<p>It was just a nest of those Cunninghams, drunk. “Aw.”</p>');
});

test('plain-text underlined headings become headings, a row of dashes a rule', () => {
  const body = '<p>Long enough paragraph of ordinary running text to sit before the heading line here.</p>';
  assert.equal(cleanChapter(`${body}<p>The Commentators ----------------</p>${body}`), `${body}<h3>The Commentators</h3>${body}`);
  assert.equal(cleanChapter(`${body}<p>Chapter One</p><p>===========</p>${body}`), `${body}<h3>Chapter One</h3>${body}`);
  assert.equal(cleanChapter(`${body}<p>------------------------------</p>${body}`), `${body}<hr/>${body}`);
  // a short line followed by a rule of a very different length is a line and a rule, not a heading
  assert.equal(cleanChapter(`${body}<p>Fin.</p><p>------------------------------</p>`), `${body}<p>Fin.</p><hr/>`);
});

// Harry Potter as LibGen has it: a PDF conversion with every chapter's drop cap cut off, the chapter's name as a plain
// line, verse one paragraph per line and the first quote lost with the drop cap.
const lines = (n) => Array.from({ length: n }, (_, i) => `<p class="b">He walked along the road for a while, thinking about everything that had happened that day ${i}.</p>`).join('');
test('a drop cap cut off its word joins it again; A, I and O only when that makes the word', () => {
  const out = cleanChapter(`<p class="b">M\n    r. and Mrs. Dursley were proud to say that they were perfectly normal.</p>${lines(12)}`
    + '<p class="b">A\n s they entered November, the weather turned cold.</p><p class="b">I\n am not sure.</p><p class="b">B\n OOM. They knocked again.</p>');
  assert.match(out, />Mr\. and Mrs\./);
  assert.match(out, />As they entered/);
  assert.match(out, />I\n am not sure/);
  assert.match(out, />BOOM\. They/);
});
test('the chapter\'s name as a plain line under its heading becomes a second heading line', () => {
  const out = cleanChapter(`<h2>CHAPTER ONE</h2><p class="b"> </p><p class="b">THE BOY WHO LIVED</p><p class="b"> </p>${lines(12)}`);
  assert.match(out, /<\/h2><h3>THE BOY WHO LIVED<\/h3>/);
  // not an ISBN, nor a sentence
  assert.doesNotMatch(cleanChapter(`<h2>Copyright</h2><p>ISBN-13: 9780545229937</p>${lines(12)}`), /<h3>/);
  assert.doesNotMatch(cleanChapter(`<h2>ONE</h2><p class="b">IT WAS LATE.</p>${lines(12)}`), /<h3>/);
});
test('verse set one paragraph per line in prose becomes stanzas with line breaks; dialogue stays', () => {
  const song = ['“Oh, you may not think I’m pretty,', 'But don’t judge on what you see,', 'I’ll eat myself if you can find', 'A smarter hat than me.',
    'You can keep your bowlers black,', 'Your top hats sleek and tall,'].map((l) => `<p class="b">${l}</p>`);
  const out = cleanChapter(`${lines(6)}<p class="b">And the hat began to sing:</p><p class="b"> </p>${song.slice(0, 4).join('')}<p class="b"> </p>${song.slice(4).join('')}<p class="b"> </p>${lines(6)}`);
  assert.match(out, /pretty,<br\/>But don’t judge on what you see,<br\/>I’ll eat myself if you can find<br\/>A smarter hat than me\.<\/p><p data-gap=""><\/p><p class="b">You can keep your bowlers black,<br\/>Your top hats/);
  assert.doesNotMatch(out, /<hr\/>/);
  const talk = ['“Where?”', '“There, by the door.”', '“I don’t see it.”', '“Look again.”', '“Oh. Right.”'].map((l) => `<p class="b">${l}</p>`).join('');
  assert.doesNotMatch(cleanChapter(`${lines(6)}<p class="b"> </p>${talk}<p class="b"> </p>${lines(6)}`), /<br\/>/);
  // a file that styles its verse itself keeps it as it is
  assert.doesNotMatch(cleanChapter(`${lines(12)}<p class="b"> </p>${song.join('').replace(/class="b"/g, 'class="verse"')}<p class="b"> </p>`), /<br\/>/);
});
test('a chapter\'s first paragraph that lost its opening quote gets it back', () => {
  const out = cleanChapter(`<h2>8</h2><p class="b">There, look.” “Where?” said Ron, looking around the hall for him.</p>${lines(12)}`);
  assert.match(out, /<p class="b">“There, look\.”/);
  assert.match(cleanChapter(`<h2>8</h2><p class="b">There, look. Nothing else.</p>${lines(12)}`), /<p class="b">There, look\./);
});
test('a side margin on nearly every paragraph is a page margin and goes; one only some have stays', () => {
  const body = Array.from({ length: 8 }, (_, i) => `<p style="margin-left: 1em; margin-right: 1em; text-align: justify">Line ${i}.</p>`).join('');
  const out = cleanChapter(`${body}<p style="margin-left: 3em">A letter.</p>`);
  assert.match(out, /<p style="text-align: justify">Line 0\.<\/p>/);
  assert.match(out, /<p style="margin-left: 3em">A letter\.<\/p>/);
  assert.match(cleanChapter('<p style="margin-left: 1em">a</p><p>b</p><p>c</p><p>d</p><p>e</p>'), /margin-left: 1em/);
});
test('a gap next to a paragraph all in italics (a letter read out) is a blank line, not a scene break', () => {
  const p = (t) => `<p class="b">${t}</p>`;
  const body = 'He bent down, recognized the handwriting, then tore open the envelope and read it twice over.';
  const out = cleanChapter([p(body), p(body), p(' '), p('<i>Harry — Dad got the tickets — Ireland versus Bulgaria, Monday night</i>.'), p(' '), p(body), p(body), p(' '), p(body), p(body)].join(''));
  assert.equal((out.match(/data-gap/g) || []).length, 2);
  assert.equal((out.match(/<hr\/>/g) || []).length, 1);
});

// A calibre conversion of Harry Potter: "CHAPTER TWO" in words with the chapter's name under it, line breaks before
// it; the next file opens on its name alone ("THE BOY WHO LIVED"), its number on the page before.
test('a chapter number in words and a chapter name in capitals become headings', () => {
  const prose = '<p>Nearly ten years had passed since the Dursleys had woken up to find their nephew on the front step, but Privet Drive had hardly changed at all.</p>'.repeat(16);
  const two = cleanChapter(`<br/><br/><p>CHAPTER TWO</p><p><span>THE VANISHING GLASS</span></p>${prose}`);
  assert.match(two, /^<h2>CHAPTER TWO<\/h2><h3><span>THE VANISHING GLASS<\/span><\/h3><p>Nearly/);
  assert.match(cleanChapter('<p>Chapter Twenty-Three</p><p>Text.</p>'), /^<h2>Chapter Twenty-Three<\/h2>/);
  assert.match(cleanChapter(`<p><span>THE BOY WHO LIVED</span></p>${prose}`), /^<h2>THE BOY WHO LIVED<\/h2><p>Nearly/);
  // a dedication or a short page in capitals stays as it is, and so does a line ending in a stop
  assert.match(cleanChapter(`<p>TO IDA</p>${prose.slice(0, 400)}`), /^<p>TO IDA<\/p>/);
  assert.match(cleanChapter(`<p>STOP THAT AT ONCE!</p>${prose}`), /^<p>STOP THAT AT ONCE!<\/p>/);
  // and a caps line under a title line that isn't a number stays a paragraph
  assert.match(cleanChapter(`<p>PLUME</p><p>TO PROMOTE PRODUCTS OR</p>${prose}`), /<p>TO PROMOTE PRODUCTS OR<\/p>/);
});

// The 48 Laws of Power's "Image:" boxes: prose set centred with a <br> at every printed line, words split over them.
test('a centred column broken at every printed line is joined; a centred poem keeps its lines', () => {
  const box = '<p style="text-align: center">Image: <br/>The Limelight. The <br/>actor who steps into this bril <br/>liant light attains a heightened <br/>presence. All eyes are on him. There <br/>is room for only one actor at a time in <br/>the limelight’s narrow beam; do what <br/>ever it takes to make yourself its focus. <br/>Make your gestures so large, amus <br/>ing, and scandalous that the <br/>light stays on you.</p>';
  const body = '<p>The ruler of the town heard about this and took no precautions to defend himself against the people around him at all.</p>'.repeat(6);
  const out = cleanChapter(body + box);
  assert.match(out, /this brilliant light attains a heightened presence\. All eyes/);
  assert.match(out, /so large, amusing, and scandalous/);
  assert.doesNotMatch(out, /<br/);
  const poem = '<p style="text-align: center">The woods are lovely, dark and deep,<br/>But I have promises to keep,<br/>And miles to go before I sleep,<br/>And miles to go before I sleep.</p>';
  assert.equal(cleanChapter(body + poem).match(/<br\/>/g).length, 3);
});

test('a short title-case line under a bare chapter number is the chapter\'s name', () => {
  const prose = '<p>My dad put down the evening paper and looked at me for a long time before he said anything about it at all.</p>'.repeat(4);
  assert.match(cleanChapter(`<h2>CHAPTER TWO</h2><p>Lesson One: The Rich Don’t Work For Money</p>${prose}`), /<h3>Lesson One: The Rich Don’t Work For Money<\/h3>/);
  assert.match(cleanChapter(`<h2>Chapter 2</h2><p>The Worst Birthday</p>${prose}`), /<h3>The Worst Birthday<\/h3>/);
  // not under a heading that isn't a number, not a sentence, not dialogue
  assert.match(cleanChapter(`<h2>INTRODUCTION</h2><p>There Is a Need</p>${prose}`), /<p>There Is a Need<\/p>/);
  assert.match(cleanChapter(`<h2>Chapter 2</h2><p>“Where Are You Going”</p>${prose}`), /<p>“Where Are You Going”<\/p>/);
  assert.match(cleanChapter(`<h2>Chapter 2</h2><p>It was a cold and windy night in the town</p>${prose}`), /<p>It was a cold/);
});

test('a running head over a page that starts mid-sentence is no chapter title', () => {
  const prose = '<p>sliding into sleep when she felt a touch no heavier than a feather but loaded, nevertheless, with desire on her arm.</p>'.repeat(20);
  assert.match(cleanChapter(`<p>BELOVED</p>${prose}`), /^<p>BELOVED<\/p>/);
  assert.match(cleanChapter(`<p>HALLOWEEN</p>${prose.replace(/<p>s/g, '<p>S')}`), /^<h2>HALLOWEEN<\/h2>/);
});

test('a question mark set off after a dash keeps to its line', () => {
  assert.equal(cleanChapter('<p>“Petunia, you will be — ?”</p>'), '<p>“Petunia, you will be — ?”</p>');
});

test('a part\'s quoted name in capitals under its heading is its second line', () => {
  assert.match(cleanChapter('<h1>PART I</h1><p>“THE TRIBUTES” </p><p>When I wake up, the other side of the bed is cold.</p>'), /^<h1>PART I<\/h1><h3>“THE TRIBUTES”<\/h3>/);
  assert.match(cleanChapter('<h1>PART I</h1><p>“NO, THANKS.”</p><p>When I wake up, the other side of the bed is cold.</p>'), /<p>“NO, THANKS\.”<\/p>/);
});

test('a number and a name on two lines of one heading become two headings; hgroup lines are headings', () => {
  assert.equal(cleanChapter('<h2 id="c1">CHAPTER I.<br/><br/>TO DELIVER YOU FROM THE PRELIMINARY TERRORS.</h2><p>x</p>'), '<h2 id="c1">CHAPTER I.</h2><h2>TO DELIVER YOU FROM THE PRELIMINARY TERRORS.</h2><p>x</p>');
  assert.equal(cleanChapter('<h2>1. <br/>Um Animal Insignificante</h2>'), '<h2>1.</h2><h2>Um Animal Insignificante</h2>');
  // a title on two lines stays one, and so does a heading whose markup spans the break
  assert.equal(cleanChapter('<h1>The Life<br/>and Opinions</h1>'), '<h1>The Life<br/>and Opinions</h1>');
  assert.equal(cleanChapter('<h2><b>CHAPTER I<br/>Down</b></h2>'), '<h2><b>CHAPTER I<br/>Down</b></h2>');
  assert.equal(cleanChapter('<hgroup><h3 epub:type="z3998:roman">I</h3><p epub:type="title">Of the Nature of Flatland</p></hgroup><p>I call our world Flatland.</p>'),
    '<h3 epub:type="z3998:roman">I</h3><h4 epub:type="title">Of the Nature of Flatland</h4><p>I call our world Flatland.</p>');
});

test('the speakers of a play are marked, the words stay', () => {
  const play = '<p>NORA.<br/>[smiling] I do.</p><p>RANK.<br/>And to be obliged to leave it all—</p><p>NORA.<br/>Nonsense.</p><p><b>RANK</b> (rising).<br/>For what?</p><p>HELMER.<br/>Nora!</p>';
  const out = cleanChapter(play);
  assert.equal(out.match(/<p data-speech="">/g).length, 5);
  assert.match(out, /<span data-who=""><b>RANK<\/b> \(rising\)\.<\/span><br\/>For what\?/);
  assert.match(out, /^<p data-speech=""><span data-who="">NORA\.<\/span><br\/>\[smiling\] I do\.<\/p>/);
  const letters = (h) => h.replace(/<[^>]*>/g, '');
  assert.equal(letters(out), letters(play));
  // an address or a list of capitals is no play
  const card = '<p>LONDON<br/>1894</p><p>PARIS<br/>1895</p><p>ROME<br/>1896</p><p>OSLO<br/>1897</p>';
  assert.equal(cleanChapter(card), card);
});

test('CHAPTER TWO as a plain line in the middle of a file is a heading, its name too', () => {
  const prose = '<p>Okonkwo was well known throughout the nine villages and even beyond, and his fame rested on solid achievements.</p>';
  const out = cleanChapter(`<h1>Things Fall Apart</h1>${prose}<p id="c1">CHAPTER ONE</p>${prose}<p>Chapter 2</p><p>The Worst Birthday</p>${prose}`);
  assert.match(out, /<h2>CHAPTER ONE<\/h2>/);
  assert.match(out, /<h2>Chapter 2<\/h2><h3>The Worst Birthday<\/h3>/);
  const list = '<h2>Contents</h2><p>Chapter One</p><p>Chapter Two</p><p>Chapter Three</p><p>Notes</p>';
  assert.equal(cleanChapter(list), list);
  assert.match(cleanChapter(`<h1>T</h1><p>See chapter two</p>${prose}`), /<p>See chapter two<\/p>/);
});

test('a scene break in a box of its own is an ornament; a lone bullet is not', () => {
  assert.equal(cleanChapter('<p>One.</p><div style="text-align: center">•••</div><p>Two.</p>'), '<p>One.</p><hr/><p>Two.</p>');
  assert.equal(cleanChapter('<p>One.</p><div><span>* * *</span></div><p>Two.</p>'), '<p>One.</p><hr/><p>Two.</p>');
  assert.equal(cleanChapter('<div>•</div><div>Milk</div>'), '<div>•</div><div>Milk</div>');
});

test('verse in <pre> gets curly quotes and dashes; code and diagrams keep theirs', () => {
  assert.equal(cleanChapter('<pre>"Be of Good Cheer--the sullen Month will die,\n And a young Moon\'s to come!"</pre>'), '<pre>“Be of Good Cheer—the sullen Month will die,\n And a young Moon’s to come!”</pre>');
  for (const pre of ['<pre>x = "a"</pre>', '<pre>+---+\n| "a" |\n+---+</pre>']) assert.equal(cleanChapter(pre), pre);
});

test('a poem with an empty box between all its lines closes up, stanzas keep one blank line', () => {
  const blank = '<div><br/></div>';
  const lines = ['Nature rarer uses yellow', 'Than another hue;', 'Saves she all of that for sunsets,', 'Prodigal of blue,'];
  const stanza = lines.map((l) => `<div>${l}</div>`).join(blank);
  const out = cleanChapter(`<h2>Poems</h2>${stanza}${blank}${blank}${stanza}`);
  assert.equal(out, `<h2>Poems</h2>${lines.map((l) => `<div>${l}</div>`).join('')}<p data-gap=""></p>${lines.map((l) => `<div>${l}</div>`).join('')}`);
  // a link target between them stays
  assert.match(cleanChapter(`<h2>Poems</h2>${stanza}${blank}<div><a id="x"></a></div>${stanza}`), /<a id="x"><\/a>/);
});

test('prose set in <div>s becomes paragraphs; short rows of a list stay as they are', () => {
  const text = 'The terror, which would not end for another twenty-eight years, began with a boat made from newspaper.';
  const out = cleanChapter(`<h1>1</h1>${`<div style="font-size: 0.774em">${text}\n </div>`.repeat(6)}<div>“No,” he said.</div>`);
  assert.equal((out.match(/<p style="font-size: 0\.774em">/g) || []).length, 6);
  assert.match(out, /<p>“No,” he said\.<\/p>$/);
  // one block quote per paragraph is running text too; a letter quoted in a story stays a quote
  assert.equal((cleanChapter(`<blockquote>${text}</blockquote>`.repeat(9)).match(/<p>/g) || []).length, 9);
  assert.match(cleanChapter(`<p>${text}</p>`.repeat(9) + `<blockquote>${text}</blockquote>`), /<blockquote>The terror/);
  const rows = '<div>One</div><div>Two</div><div>Three</div><div>Four</div><div>Five</div><div>Six</div>';
  assert.equal(cleanChapter(rows), rows);
});

test('sections numbered on lines of their own are headings, printed page numbers are not', () => {
  const verse = '<p>Indeed, the Idols I have loved so long, have done my Credit in Men’s Eye much wrong.</p>';
  assert.equal((cleanChapter(`<p>LXIX.</p>${verse}<p>LXX.</p>${verse}<p>LXXI.</p>${verse}`).match(/<h3>LX/g) || []).length, 3);
  const cut = '<p>and he went on down the street with the paper under his arm until he came to the</p>';
  assert.doesNotMatch(cleanChapter(`${cut}<p>12</p>${cut}<p>13</p>${cut}<p>14</p>${cut}`), /<h3>/);
  assert.doesNotMatch(cleanChapter(`${cut}<p>1</p>${cut}<p>2</p>${cut}<p>3</p>${cut}`), /<h3>/);
  assert.doesNotMatch(cleanChapter('<p>I</p><p>II</p><p>III</p><p>IV</p>'), /<h3>/);
});

test('wrapped Chinese and Japanese lines join without a space; an indented line starts a paragraph', () => {
  const a = '下人は、老婆が屍骸につまづきながら、慌てふためいて逃げようとする行手を塞いで、', b = 'こう罵った。老婆は、それでも下人をつきのけて行こうとする。';
  const out = cleanChapter(`<p>${a}\n${b}\n　${a}\n${b}\n　${a}\n${b}</p>`);
  assert.equal(out, `<p>${a}${b}</p>`.repeat(3));
  assert.match(cleanChapter('<p>one\ntwo</p>'), /one\ntwo/);
});

test('"Chapter 1" over a drawing and the chapter’s name is a heading', () => {
  const prose = '<p>The villagers of Little Hangleton still called it “the Riddle House,” even though it had been years.</p>'.repeat(3);
  assert.match(cleanChapter(`<p style="text-align: center">Chapter 1</p><p><img src="a.jpg"/></p><h1>The Riddle House</h1>${prose}`), /^<h2>Chapter 1<\/h2><p><img/);
});

test('scanning mistakes that can only be mistakes are read as the word they were', () => {
  const p = (t) => cleanChapter(`<p>${t}</p>`).replace(/<[^>]+>/g, '');
  assert.equal(p('being bummed alive all along your nerves.'), 'being burned alive all along your nerves.');
  assert.equal(p('from the comer of my eye, as when Pm in a hot bath'), 'from the corner of my eye, as when I’m in a hot bath');
  assert.equal(p('the Ladies} Day offices and a Ladies) Day waitress'), 'the Ladies’ Day offices and a Ladies’ Day waitress');
  assert.equal(p('He was corning down with aching lirnbs to retum it'), 'He was coming down with aching limbs to return it');
  for (const same of ['She was bummed to hear it.', 'a late comer to the party', 'at 6 Pm we left', 'my tum hurts, tum tum tum', 'two sisters (and the Smiths) Day by day', 'set {a, b} of tests', 'He sold corning ware'])
    assert.equal(p(same), same);
});

const LONG = 'It was a long and quiet evening in the house by the river, and nobody who sat there had anything to say about the';

test('a sentence cut in two is closed; verse and finished paragraphs are not', () => {
  assert.match(cleanChapter(`<p>${LONG}</p><p>letter that had come that morning from the town.</p>`), /about the letter that/);
  // a picture in the middle of it moves up in front of the paragraph
  assert.match(cleanChapter(`<p>${LONG}</p><p><img src="a.jpg"/></p><p>letter that had come that morning from the town.</p>`), /^<p><img src="a.jpg"\/><\/p><p>It was .* about the letter that/);
  const verse = '<p>I wandered lonely as a cloud</p><p>that floats on high o’er vales and hills</p>';
  assert.equal(cleanChapter(verse), verse);
  const done = `<p>${LONG} letter.</p><p>ebay was mentioned once.</p>`;
  assert.equal(cleanChapter(done), done);
});

test('running text left outside any paragraph becomes one', () => {
  const out = cleanChapter('<p>He began by visiting them.</p>The first of them was inhabited by a <i>king</i>, clad in royal purple. <p>“Ah! Here is a subject.”</p>');
  assert.match(out, /<\/p><p>The first of them was inhabited by a <i>king<\/i>, clad in royal purple\.<\/p><p>/);
});

test('a printed page’s mark between two paragraphs goes into the second; runs of line breaks at the end of a box go', () => {
  assert.equal(cleanChapter('<p>One day it rained.</p><span id="page_2"></span><p>The next it did not.</p>'), '<p>One day it rained.</p><p><span id="page_2"></span>The next it did not.</p>');
  assert.doesNotMatch(cleanChapter(`<div><p>One day it rained.</p>${'<br/>'.repeat(20)}</div><p>The next it did not.</p>`), /<br/);
});

test('stray spaces around hyphens, dashes and closing quotes are taken out, in English only', () => {
  const english = `<p>${'It was the best of times and that was the end of it, as they said. '.repeat(8)}</p>`;
  const p = (t) => cleanChapter(`${english}<p>${t}</p>`).split('</p><p>')[1].replace(/<[^>]+>/g, '');
  assert.equal(p('raw mate- rial for a three- story house'), 'raw material for a three-story house');
  assert.equal(p('“No, she —she hugged me round the waist. ”'), '“No, she—she hugged me round the waist.”');
  assert.equal(p('One -third of his cigar had vanished , he said .'), 'One-third of his cigar had vanished, he said.');
  assert.equal(p('He came home - late - and slept'), 'He came home – late – and slept');
  assert.equal(p('the ratio of the 1st : 2nd'), 'the ratio of the 1st : 2nd');
  const plain = (t) => cleanChapter(`<p>${t}</p>`).replace(/<[^>]+>/g, '');
  assert.equal(plain('— Que me place —dijo don Quijote.'), '— Que me place —dijo don Quijote.');
  assert.equal(plain('skrek hon förfärad. ”Kan du förlåta mej?”'), 'skrek hon förfärad. ”Kan du förlåta mej?”');
});

test('Gutenberg’s notes for missing pictures go, their captions stay', () => {
  assert.equal(cleanChapter('<p>One day it rained.</p><p>[Illustration]</p><p>The next it did not.</p>'), '<p>One day it rained.</p><p>The next it did not.</p>');
  assert.match(cleanChapter('<p>One day it rained.</p><p>[Illustration: The old mill]</p><p>The next it did not.</p>'), /<p style="text-align: center; font-style: italic">The old mill<\/p>/);
});

test('running heads and page numbers that cut sentences are taken out, a cry in capitals stays', () => {
  const para = (a, b) => `<p>${a} The house stood quiet that evening and the snow came down over the road ${'and the fields '.repeat(40)}while the</p>`;
  const page = (n) => `<p>THE OLD MILL</p><p>${n}</p><p>dog slept on the floor by the stove. Nobody said a word.</p>`;
  const out = cleanChapter([7, 8, 9, 10].map((n) => para('It began.') + page(n)).join(''));
  assert.doesNotMatch(out, /OLD MILL|>\d+</);
  assert.equal((out.match(/while the dog slept/g) || []).length, 4);
  const cry = `<p>He listened.</p><p>STOP THIEF</p><p>Nobody came.</p>`.repeat(4);
  assert.equal((cleanChapter(cry).match(/STOP THIEF/g) || []).length, 4);
});

test('the second half of a sentence is not a heading', () => {
  const out = cleanChapter('<p>She put down the letter, got up from the table and went over to the</p><h4>window and looked out at the empty street below</h4><p>It was raining.</p>');
  assert.doesNotMatch(out, /<h4/);
});
