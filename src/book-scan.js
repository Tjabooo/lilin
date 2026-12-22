// Books: puts right what a scanner misread, on the server, as part of the clean-up in book-clean.js. A book scanned from
// paper and never proofread has "nonnal" for normal, "coffn" for coffin, "hurtyou", "the. judge", "When! get a raise".
//
// Nothing is guessed from one word alone. A correction has to be a mistake scanners make (letters that look alike, a lost
// space, a speck read as a full stop) AND give words that stand next to each other in normal English: the counts in
// english-pairs.gz, made from about a hundred public-domain books by tools/english-pairs.mjs. A word the book itself
// uses again and again is the author's own, and dialect, invented words and old spelling stay as they are.
//
// A book is read once as a whole first. Only when it shows a few mistakes that can be nothing else is it treated as a
// scan, and only then are the less certain ones put right too. Clean books come through untouched.

import fs from 'node:fs';
import zlib from 'node:zlib';

let model = null;
// Words → how often they occur; "a b" → how often b follows a (rounded, at least 6 times).
function english() {
  if (model) return model;
  const words = [], count = new Map(), pairs = new Map(), rows = [];
  for (const line of zlib.gunzipSync(fs.readFileSync(new URL('./english-pairs.gz', import.meta.url))).toString('utf8').split('\n')) {
    const [w, c, ...next] = line.split(' ');
    words.push(w); count.set(w, Number(c)); rows.push(next);
  }
  rows.forEach((next, i) => {
    let at = 0;
    for (const x of next) { const dot = x.indexOf('.'); at += parseInt(x.slice(0, dot), 36); pairs.set(`${words[i]} ${words[at]}`, Math.round(2 ** (parseInt(x.slice(dot + 1), 36) / 2))); }
  });
  const list = new Set(fs.readFileSync(new URL('./english-words.txt', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean));
  list.add('a').add('i');
  // the letter groups English words are made of: "crazv" and "llne" have one that no word has
  const groups = new Map();
  for (const w of list) for (let i = 0, x = `^${w}$`; i + 3 <= x.length; i++) { const g = x.slice(i, i + 3); groups.set(g, (groups.get(g) || 0) + 1); }
  model = { list, count: (w) => count.get(w) || 0, pair: (a, b) => (a && b ? pairs.get(`${a} ${b}`) || 0 : 0), odd: (w) => { const x = `^${w}$`; for (let i = 0; i + 3 <= x.length; i++) if ((groups.get(x.slice(i, i + 3)) || 0) < 3) return true; return false; } };
  return model;
}

// What a scanner reads → what was printed.
const LOOKS = 'rn:m m:rn cl:d d:cl li:h h:li ii:u nn:rm nn:m m:nn in:m m:in ni:m m:ni ri:n n:ri vv:w tl:d tl:th ti:h tli:th q:g g:q y:g g:y e:c c:e h:b b:h l:i i:l l:t t:l f:t t:f c:o o:c e:o o:e u:n n:u i:t t:i j:i v:y y:v h:n n:h ff:ffi ff:ffl fi:ffi fl:ffl f:fi f:fl f:ff ll:u u:ll n:r r:n il:d ii:ll ie:le 0:o 1:l 1:i 5:s 6:b 9:g iv:w tn:m ln:in rl:d lh:th ih:th tb:th nt:m pt:pl i:n j:fi j:f ti:u tt:ut uu:ou b:n r:t t:r'.split(' ').map((x) => x.split(':'));
const LOST = /^(?:ff|fi|fl|f)$/; // a joined-up letter pair (ﬁ, ﬄ) the font had as one sign and the conversion dropped part of
const WEAK = /^(?:e:o|o:e|c:e|e:c|i:n|r:t|t:r)$/; // also ordinary misspellings and dialect: need words on both sides
function readings(w) {
  const out = new Map();
  for (const [a, b] of LOOKS) for (let i = w.indexOf(a); i >= 0; i = w.indexOf(a, i + 1)) {
    const v = w.slice(0, i) + b + w.slice(i + a.length);
    if (v !== w && !(out.has(v) && !out.get(v).weak)) out.set(v, { weak: WEAK.test(`${a}:${b}`), sign: a === 'nn' && b === 'rm', wide: a.length === 2 && b.length === 1, lost: LOST.test(a) && b.startsWith('f') && b.length > a.length });
  }
  return out;
}

// Small words that get stuck to their neighbour, and solid spellings that are meant.
const SMALL = new Set('the and you your his her him their them they that this these those with which was were have had has from because but not for are she we who what when where would could should of been than then there my it its is as at by or if all so in to be did do does had just only how across about until upon very much probably tonight i'.split(' '));
const MEANT = new Set('aswell assoon allready alright alot anymore damnit goddamnit dammit whereso whoso whatso allright oneself noway forevermore whileas withal albeit inso atall dyou gimme lemme gotta isnt wasnt wouldnt couldnt shouldnt hasnt hadnt havent arent werent itis aswarm aswim allover hisself theirself theirselves belike whatall whichway thataway thisaway areaway inexistence nother lookit wherefrom wherefor allus inclose inclosed inclosing injust thered sortof kindof wouldbe socalled dono doat goto goby pater fanners fait liberry libe roont'.split(' '));

// Real words a scanner makes of commoner ones. They change only where the common word fits on both sides and this one
// was never seen next to either.
const FALSE_WORDS = new Map(Object.entries({ die: 'the', tier: 'her', lo: 'to', loo: 'too', ii: 'it', ail: 'all', net: 'not', tor: 'for', modem: 'modern', conies: 'comes', oases: 'cases', docs: 'does', cither: 'either', comer: 'corner', comers: 'corners', dien: 'then', diem: 'them', diis: 'this', diere: 'there', dian: 'than', diat: 'that', tum: 'turn' }));
const AFTER = { die: /^(?:of|in|on|at|to|with|from|by|for|and|into|upon|through|over|under)$/, tier: /^(?:with|of|to|for|from|on|in|at|by|and|upon|told|asked)$/, net: /^(?:do|did|does|was|is|are|were|had|has|have|could|would|should|will|can|may|must|might|or|but|if)$/ };

const ABBREVIATION = /^(?:cent|percent|lbs?|oz|vol|vols|chap|ch|post|prop|viz|etc|inst|ult|no|nos|tsp|tbsp|mins?|secs?|figs?|ed|eds|cit|op|gr|mme|mrs?|dr|st|jr|sr|messrs|gen|col|capt|sgt|lt|rev|hon|prof|pp?|ff|al|ca|cf|ibid|approx|dept|est|max|ms|mss|phys|so|co|inc|ltd|corp|sq|ft|yds?|hrs?|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)$/;
// what a clause opens with (a comma before it), and what never follows one
const CLAUSE = /^(?:however|but|and|or|nor|yet|which|who|whom|whose|where|when|while|though|although|for|because|since|until|before|after|if|as|he|she|they|we|it|there|that|those|then|so|what|according|possibly|perhaps|indeed|showing|saying|seeing|knowing|making|giving|having|being|with|without|not|even)$/;
const NEVER_LAST = /^(?:the|an?|of|some|and|or|my|his|their|your|our|its|every|into|from|with|very|than)$/;
const GLUE = /^(?:of|into|than|to)$/, THE = /^(?:the|an?|his|her|their|my|your|our|its)$/;
// a transcriber's own list of misprints ("“throuyh” in original, obvious error") keeps them
const NOTE = /\bin (?:the )?original\b|\bcorrected (?:to|from)\b|\btypographical\b/i;
const PART = /[\p{L}\p{N}]+(?:[’'][\p{L}]+)*/gu;
const plainWord = (x) => /^[a-z]+$/.test(x);

// What to put for word w between left and right, or null. sure = only what can be nothing else.
function better(w, left, right, mine, sure, capital) {
  const { list, count, pair, odd } = english();
  if (w.length < 3 || list.has(w) || MEANT.has(w)) return null;
  if (mine > (sure ? 2 : 40)) return null;
  // two words with the space lost
  let two = null, most = 0;
  if (mine <= 5 && plainWord(w) && w.length >= 4) for (let i = 1; i < w.length; i++) {
    const a = w.slice(0, i), b = w.slice(i);
    if (!(SMALL.has(a) || SMALL.has(b)) || a === 'a' || b === 'a' || !list.has(a) || !list.has(b) || (Math.min(a.length, b.length) === 1 && w.length < 5)) continue;
    const n = pair(a, b);
    if (capital && w[0] !== 'i' && !(w.length >= 5 && SMALL.has(a) && SMALL.has(b))) continue; // a name (Herman, Justin)
    if ((a === 'i' && !capital) || (b === 'i' && !SMALL.has(a))) continue;
    if ((b === 'in' && list.has(`${w}g`)) || (b === 'all' && !SMALL.has(a))) continue; // walkin’, y’all
    // a short half is easily found in any word: it has to be a very common pair, or fit what stands beside it
    if (Math.min(a.length, b.length) <= 2 && a !== 'i' && b !== 'i' && n < 400 && !pair(left, a) && !pair(b, right)) continue;
    if (sure && ((!pair(left, a) && !pair(b, right)) || (Math.min(a.length, b.length) <= 2 && !/^(?:of|to)$/.test(a) && b !== 'of' && b !== 'be'))) continue;
    if (n > most) { most = n; two = `${a === 'i' ? 'I' : a} ${b === 'i' ? 'I' : b}`; }
  }
  const split = most >= (sure || Math.min(...(two || '').split(' ').map((x) => x.length)) <= 2 ? 60 : 8) ? two : null;
  if ((capital || sure) && split) return split;
  if (capital && !/^ln/.test(w)) return null;
  // letters that look alike
  const strange = odd(w), found = [];
  for (const [v, how] of readings(w)) {
    if (!list.has(v) || count(v) < 10 || (mine > 5 && count(v) < mine * 1000)) continue;
    const l = pair(left, v), r = pair(v, right);
    found.push({ v, how, fits: l + r, both: l > 0 && r > 0, n: count(v), wide: how.wide });
  }
  found.sort((a, b) => b.fits - a.fits || b.n - a.n);
  const top = found[0];
  if (split && !(top?.both && top.fits > most)) return split; // ("the orher is": other, not "or her")
  if (!top) return null;
  const clear = !found[1] || top.fits >= 4 * found[1].fits + 4 || (!found[1].fits && !top.fits && top.n >= 10 * found[1].n);
  if (!clear) return null;
  if (mine > 5) return top.both && top.fits >= 60 ? top.v : null; // "vou", all through a book
  if (w.length < 4 && !top.both) return null;
  if (top.how.sign && top.n >= 100) return top.v; // "nonnal"
  if (strange || top.how.lost) return top.fits >= 6 || (!sure && w.length >= 5 && !top.how.weak) ? top.v : null;
  if (sure || top.how.weak) return !sure && top.both && top.fits >= 40 ? top.v : null;
  if (w.length < 4) return top.both && top.fits >= 500 && !/^(?:ain|mah|ine|vor|mit|ter)$/.test(w) ? top.v : null; // "what vou want"
  if (w.length >= 5 && top.how.wide && top.n >= 1500) return top.v; // "nioney"
  // ("and …", "the …" fit nearly any word)
  return (w.length >= 5 && top.fits >= (SMALL.has(left) || left === 'a' ? 30 : 8)) || (top.both && top.fits >= 16) || top.fits >= 60 ? top.v : null;
}

// In a scan only: one letter dropped inside a long word ("mortage", "knoledge"), or one vowel read as another
// ("greutest", "umong"), when only one common word can be meant.
function slip(w, left, right, mine) {
  const { list, count, pair } = english();
  if (w.length < 5 || mine > 2 || !plainWord(w) || list.has(w) || MEANT.has(w)) return null;
  const found = new Set();
  for (let i = 1; i < w.length; i++) for (const c of 'abcdefghijklmnopqrstuvwxyz') { const v = w.slice(0, i) + c + w.slice(i); if (w.length >= 6 && list.has(v) && count(v) >= 20) found.add(v); }
  for (let i = w[0] === 'u' ? 0 : 1; i < w.length - 1; i++) if (/[aeou]/.test(w[i])) for (const c of 'aeou') { const v = w.slice(0, i) + c + w.slice(i + 1); if (v !== w && list.has(v) && count(v) >= 60) found.add(v); }
  if (found.size !== 1) return null;
  const [v] = found;
  return pair(left, v) || pair(v, right) ? v : null;
}

const likeIt = (from, to) => (/^ln/.test(from) && /^in/.test(to) ? `I${to.slice(1)}` : /^\p{Lu}/u.test(from) ? to[0].toUpperCase() + to.slice(1) : to);

// texts: the book's chapters as plain text. Gives back { scanned, fix(text, before, after) }; before and after are what
// stands right next to this piece of text on the page ('' at a paragraph's edge).
export function scanRepair(texts) {
  const { list, pair, count, odd } = english();
  const mine = new Map();
  let all = 0, poor = false;
  for (const t of texts) for (const m of t.matchAll(PART)) { const w = m[0].toLowerCase(); all++; mine.set(w, (mine.get(w) || 0) + 1); }

  function words(text, before, after, sure, each) {
    const at = [...text.matchAll(PART)];
    const next = (i) => (i + 1 < at.length && /^\s+$/.test(text.slice(at[i].index + at[i][0].length, at[i + 1].index)) ? at[i + 1][0].toLowerCase() : '');
    let out = '', last = 0;
    for (let i = 0; i < at.length; i++) {
      const raw = at[i][0], start = at[i].index, end = start + raw.length, w = raw.toLowerCase();
      const c0 = start ? text[start - 1] : before, c1 = end < text.length ? text[end] : after;
      // part of something longer ("<b>T</b>he", "x-ray", "o’clock"), or a name
      if (/[\p{L}\p{N}’'\-–@/_.]/u.test(c0 || ' ') || (/[\p{L}\p{N}’'\-–@/_]/u.test(c1 || ' ')) || (c1 === '.' && /[\p{L}\p{N}]/u.test(text[end + 1] || ' ')) || !/^\p{L}?[a-z0-9]*[a-z][a-z0-9]*$/u.test(raw)) continue;
      const left = i && /^\s+$/.test(text.slice(at[i - 1].index + at[i - 1][0].length, start)) ? at[i - 1][0].toLowerCase() : '', right = next(i);
      if (/^\p{Lu}/u.test(raw) && left) continue; // a name
      let to = null;
      if (w.length > 1) to = better(w, left, right, mine.get(w) || 0, sure, /^\p{Lu}/u.test(raw));
      if (!to && !sure && (poor || odd(w)) && !/^\p{Lu}/u.test(raw)) to = slip(w, left, right, mine.get(w) || 0);
      if (!to && !sure && left && right && FALSE_WORDS.has(w)) {
        const v = FALSE_WORDS.get(w);
        if ((!AFTER[w] || AFTER[w].test(left)) && !pair(left, w) && !pair(w, right) && Math.min(pair(left, v), pair(v, right)) >= 6) to = v;
      }
      // "e verything"
      if (/^[b-hj-z]$/.test(raw) && right && plainWord(at[i + 1][0]) && !list.has(right) && list.has(w + right) && count(w + right) >= 20) {
        each?.(`${w} ${right}`, w + right); out += text.slice(last, end); last = at[i + 1].index; i++; continue;
      }
      // "hallucin ations", "fa miliar": a stray space inside a word
      if (!to && !sure && right && plainWord(w) && plainWord(at[i + 1][0]) && w.length > 1 && right.length > 1 && (!list.has(w) || !list.has(right)) && list.has(w + right) && count(w + right) >= 20
        && (mine.get(list.has(w) ? right : w) || 0) <= 2 && !/[’'\-–]/.test(text[at[i + 1].index + right.length] || '') && (pair(left, w + right) || pair(w + right, next(i + 1)))) {
        out += text.slice(last, start) + raw + text.slice(end, at[i + 1].index).replace(/\s+/, '') + at[i + 1][0]; last = at[i + 1].index + right.length; each?.(`${w} ${right}`, w + right); i++; continue;
      }
      if (!to) continue;
      if (left && /[’']/.test(left) && !pair(left, to) && !pair(to, right)) continue;
      each?.(w, to, left, right);
      out += text.slice(last, start) + likeIt(raw, to); last = end;
    }
    return out + text.slice(last);
  }

  // A comma or a speck read as a full stop: "In spite. however, of", "the. judge announced", "made no at. tempt". The
  // sentence has to have begun with a capital (text set all in small letters means its full stops).
  // (sure: only after a word no sentence ends on, "in some. private")
  const specks = (text, each, sure = false) => text
    .replace(/(?<![\p{L}\p{N}.’'-])([a-z]{2,}) ?\. ([a-z]{2,})(?![\p{L}.’'])/gu, (m, a, b, at) => {
      const start = /(?:^|[.!?…]["”’)]*\s)["“‘(\s]*(\p{L})[^.!?…]*$/u.exec(text.slice(0, at + a.length));
      if (ABBREVIATION.test(a) || (sure && !NEVER_LAST.test(a)) || !start || start[1] === start[1].toLowerCase()) return m;
      if ((!list.has(a) || !list.has(b)) && count(a + b) >= 20) { each?.(m, a + b); return a + b; }
      if (!list.has(a) || !list.has(b)) return m;
      const to = pair(a, b) >= 6 && (GLUE.test(b) || SMALL.has(a) || (pair(a, b) >= 12 && !CLAUSE.test(b) && !THE.test(b))) ? ' ' : CLAUSE.test(b) || THE.test(b) ? ', ' : '';
      if (!to) return m;
      each?.(m, a + to + b);
      return a + to + b;
    });
  // "When! get a raise", "and 1 was", "Sir, l had thought": the word I
  const ones = (text, each) => text
    .replace(/(?<![\p{L}\p{N}.’'/-])l([fnts])(?= \p{Ll})/gu, (m, a) => (each?.(m, `I${a}`), `I${a}`)) // "lf you"
    .replace(/(?<=\p{Ll} )bv(?= \p{L})/gu, (m) => (each?.(m, 'by'), 'by'))
    .replace(/\b(when|if|as|that|but|and|so|because|before|after|where|than|how|while|until|till|though) ?[!|] (?=(?:am|was|had|have|get|got|would|could|can|think|thought|know|knew|do|did|saw|said|went|want|will|should|must|feel|felt)\b)/gi, (m, a) => (each?.(m, 'I'), `${a} I `))
    .replace(/(^|[\s“‘(])([1|l])(?= (?:am|was|had|have|would|could|can|think|thought|know|knew|do|did|will|shall|don’t|didn’t|can’t|couldn’t|saw|went|want|feel|felt)\b)/g, (m, a, c, at) => (c === '1' && /(?:\d.{0,60}|[\p{N}.:$£€#]|\b(?:number|no|chapter|page|part|type|system|step|day|week|grade|class|phase|room|only|than|just|least|about|figure|table|french|level|group|player|team))\s*$/iu.test(text.slice(0, at + a.length)) ? m : (each?.(m, 'I'), `${a}I`)));

  // Is this a scan? A few mistakes that can be nothing else say so. (Project Gutenberg and Standard Ebooks read theirs
  // through: an odd word there is the author's, Joyce's most of all.)
  const kinds = new Set(), dots = new Set();
  const read = texts.some((t) => /Project Gutenberg|Standard Ebooks/i.test(t.length > 20000 ? t.slice(0, 5000) + t.slice(-20000) : t));
  if (!read) for (const t of texts) for (const p of t.split('\n')) { words(p, '', '', true, (w) => kinds.add(w)); specks(p, (m) => dots.add(m)); }
  const scanned = kinds.size >= 3 || dots.size >= 5;
  poor = scanned && (kinds.size + dots.size) / all >= 5e-5; // a mistake every few pages: slips of one letter are the scanner's too

  return { scanned, kinds, dots, fix: (text, before = '', after = '', each = null) => (NOTE.test(text) ? text : scanned ? words(ones(specks(text, each), each), before, after, false, each) : words(specks(text, each, true), before, after, true, each)) };
}

// The same from the book's chapter files. null when there is nothing to do: not English, or not a single odd word.
export function scanRepairOf(files) {
  const texts = files.map((x) => String(x || '').replace(/^[\s\S]*?<body\b[^>]*>/i, '').replace(/<(script|style|pre|code)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/\s+/g, ' ').replace(/<\/?(?:p|div|h[1-6]|li|td|th|br|hr|blockquote|dd|dt|section)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, ' ').replace(/&#8217;|&rsquo;|&#x2019;/gi, '’').replace(/&#?\w+;/g, ' '));
  const { list } = english();
  let all = 0, known = 0;
  for (const t of texts) for (const m of t.slice(0, 40000).matchAll(/[a-z]+/g)) { all++; if (list.has(m[0])) known++; }
  if (all < 2000 || known < all * 0.8) return null;
  return scanRepair(texts);
}
