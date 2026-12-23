// What a misspelt book search means: "war and piece", "jane air", "the great gatsbee", "steven king", "lotr".
// Looked up among the books most people read (book-titles.txt, from Open Library's reading logs; tools/book-titles.mjs
// makes it), so a typo made of real words is caught too, and without asking Open Library anything. book-catalogue.js
// only asks here when what was typed finds nothing people read, and keeps the correction only when that finds more.
import fs from 'node:fs';

// Not the book but something about it: study guides, summaries, quizzes. They carry the book's whole title, and some
// have its readers too.
export const AIDS = /\b(?:study guide|summary (?:of|and|&|the)|summary[:,]|supersummary|spark ?notes|cliff'?s? ?notes|classic ?notes|gradesaver|literature unit|novel unit|literature kit|lesson plans?|teacher'?s? (?:guide|pack)|reading guide|discussion guide|analysis of|(?:companion |personal )?workbook|quiz(?:zes)?|trivia|colou?ring book|address book|instaread|bookrags|cheat'?s guide|conversation starters)\b/i;
// The same by who made it.
export const AID_MAKERS = /\b(?:supersummary|spark ?notes|cliffs? ?notes|gradesaver|instaread|bookrags|bookhabits|quick ?read|summary station|everest media|readtrepreneur|shortcut edition|brightsummaries|book ?caps|trivia-on-books|dailybooks|must read summaries)\b/i;

const NUM = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', fifty: '50', hundred: '100', u: 'you' };
// Words for matching: lower case, no accents, apostrophes gone ("handmaid's" = "handmaids"), numbers as figures.
// Initials are one word however they're written: "J. K.", "J.K.", "jk"; "a.m." = "am".
export const wordsOf = (s) => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’‘`]/g, '').replace(/&/g, ' and ')
  .replace(/(?<!\p{L})(?:\p{L}\.\s?){2,}/gu, (m) => `${m.replace(/[.\s]/g, '')} `).replace(/(?<!\p{L})[b-hj-z](?: [a-z](?!\p{L}))+/gu, (m) => m.replace(/ /g, ''))
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean).map((w) => NUM[w] || w);
const LEAD = new Set(['the', 'a', 'an']);
const bare = (w) => (w.length > 1 && LEAD.has(w[0]) ? w.slice(1) : w);
const SMALL = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with', 'is', 'it', 'i', 'my', 'you', 'me']);

// Books read in English whose Open Library page carries another language's name: the English one, by work.
export const ENGLISH_NAMES = {
  OL796465W: 'The Alchemist', OL10263W: 'The Little Prince', OL36287W: 'The Count of Monte Cristo', OL166952W: 'White Nights',
  OL2577482W: 'The Last Wish', OL1230601W: 'The Myth of Sisyphus', OL93082W: 'The Divine Comedy', OL872773W: 'Steppenwolf', OL2271626W: 'Momo',
  OL14872925W: 'Pippi Longstocking', OL941669W: 'Inkheart', OL872724W: 'The Glass Bead Game', OL86701W: 'Wind, Sand and Stars',
  OL19935072W: 'Heaven', OL1064277W: 'Arsène Lupin, Gentleman Burglar', OL741877W: 'The Truce', OL16247898W: 'Politics', OL617847W: 'The Tunnel',
  OL81625W: 'The Waste Lands', OL14911626W: 'Anathem', OL503666W: 'Don Quixote', OL498556W: 'The Metamorphosis', OL16793865W: 'A Man Called Ove', OL629052W: 'The Communist Manifesto', OL631007W: 'The Immoralist',
};

// Short names people type, and what they mean.
const SHORT = {
  lotr: 'the lord of the rings', acotar: 'a court of thorns and roses', acomaf: 'a court of mist and fury', acowar: 'a court of wings and ruin',
  acosf: 'a court of silver flames', tog: 'throne of glass', got: 'a game of thrones', asoiaf: 'a game of thrones', tfios: 'the fault in our stars',
  hp: 'harry potter', tkam: 'to kill a mockingbird', hhgttg: 'the hitchhiker’s guide to the galaxy', wot: 'the eye of the world', iewu: 'it ends with us',
  tsoa: 'the song of achilles', phm: 'project hail mary', gwtdt: 'the girl with the dragon tattoo', hdm: 'his dark materials', tbosas: 'the ballad of songbirds and snakes',
};
const POTTER = ['philosopher’s stone', 'chamber of secrets', 'prisoner of azkaban', 'goblet of fire', 'order of the phoenix', 'half-blood prince', 'deathly hallows'];

// Series whose places Open Library doesn't know, for "twilight book 2".
const IN_ORDER = {
  twilight: ['twilight', 'new moon', 'eclipse', 'breaking dawn'], mistborn: ['the final empire', 'the well of ascension', 'the hero of ages'],
  'stormlight archive': ['the way of kings', 'words of radiance', 'oathbringer', 'rhythm of war', 'wind and truth'],
  'wheel of time': ['the eye of the world', 'the great hunt', 'the dragon reborn', 'the shadow rising', 'the fires of heaven'],
};

// How many letters apart: added, missing, wrong or two swapped (more than max: max + 1).
export function lettersApart(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let two = [], one = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(one[j] + 1, row[j - 1] + 1, one[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], two[j - 2] + 1);
    }
    two = one; one = row;
  }
  return Math.min(one[b.length], max + 1);
}
// How a word sounds, roughly: its consonants, alike ones as one ("steven" = "stephen", "flys" = "flies", "air" = "eyre").
const sounds = new Map();
function sound(w) {
  let s = sounds.get(w);
  if (s === undefined) {
    s = w.replace(/ph/g, 'f').replace(/v/g, 'f').replace(/gh(?=t|$)/g, '').replace(/ck|q|c(?=[aourlk]|$)|x/g, 'k').replace(/c(?=[eiy])|z/g, 's').replace(/^kn/, 'n').replace(/^wr/, 'r')
      .replace(/^[aeiouy]+/, '0').replace(/(.)h/g, '$1').slice(0);
    s = s[0] + s.slice(1).replace(/[aeiouyhw]/g, '');
    s = s.replace(/(.)\1+/g, '$1');
    if (sounds.size > 40000) sounds.clear();
    sounds.set(w, s);
  }
  return s;
}
// What one typed word costs as another: 0 the same, 1 a slip or a sound-alike, 2 a rougher one; Infinity: not that word.
const SPELT = Object.fromEntries(Object.entries(NUM).map(([word, n]) => [n, word]));
function slip(a, b, alone = false) {
  if (a === b) return 0;
  if (SPELT[b] && a.length >= 4) return lettersApart(a, SPELT[b], 1) <= 1 ? 1 : Infinity; // "fitfy shades"
  if (/\d/.test(a + b)) return Infinity;
  const short = Math.min(a.length, b.length);
  if (short < 3) return Infinity;
  const max = short >= (alone ? 7 : 6) ? 2 : 1, d = lettersApart(a, b, max);
  if (d <= max && (short > 3 || a[0] === b[0])) return d;
  return short >= 3 && Math.abs(a.length - b.length) <= 2 && sound(a) === sound(b) && lettersApart(a, b, 3) <= 3 ? 1.5 : Infinity;
}

let known = null;
// Every title, writer and run of words out of a title, by how many words it has.
function list() {
  if (known) return known;
  const byCount = new Map(), exact = new Map(), words = new Set(), writers = new Map();
  const add = (w, n, text, part, id = null) => {
    if (!w.length || w.length > 12) return;
    const key = w.join(' '), was = exact.get(key);
    if (was) { if (was.part && !part) Object.assign(was, { part, text }); if (id && (!was.id || n > was.idn)) Object.assign(was, { id, idn: n }); was.n = Math.max(was.n, n); return; }
    const e = { w, key, n, text, part, id, idn: n };
    exact.set(key, e);
    if (!byCount.has(w.length)) byCount.set(w.length, []);
    byCount.get(w.length).push(e);
  };
  let raw = '';
  try { raw = fs.readFileSync(new URL('./book-titles.txt', import.meta.url), 'utf8'); } catch { /* no list: no corrections from it */ }
  for (const line of raw.split(/\r?\n/)) {
    const [listed, writer, readers, key] = line.split('\t'), title = ENGLISH_NAMES[key] || listed;
    if (!title) continue;
    const n = Number(readers) || 0, main = title.replace(/\s*[([].*$/, '').replace(/\s*[:;/].*$/, '') || title;
    const tidy = (t) => t.replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
    for (const t of new Set([title, main])) add(bare(wordsOf(t)), n, tidy(t), false, key);
    const w = bare(wordsOf(main));
    for (let i = 0; i < w.length; i++) for (let j = i + 2; j <= w.length; j++) {
      const run = w.slice(i, j);
      if ((i || j < w.length) && !SMALL.has(run.at(-1)) && run.filter((x) => !SMALL.has(x) && x.length > 2).length >= 2) add(bare(run), n, run.join(' '), true);
    }
    if (writer) { const a = wordsOf(writer); writers.set(a.join(' '), Math.max(n, writers.get(a.join(' ')) || 0)); add(a, n, a.join(' '), false); if (a.length > 1 && a.at(-1).length >= 4) add(a.slice(-1), n, a.at(-1), true); }
    for (const x of [...wordsOf(title), ...wordsOf(writer)]) if (x.length >= 5) words.add(x);
  }
  return known = { byCount, exact, words, writers };
}
export const knownWords = () => list().words;

// The closest known phrase of these words: { text, cost, n }, cost 0 when it is one.
function closest(typed) {
  const w = bare(typed), { byCount, exact, writers } = list();
  const same = exact.get(w.join(' '));
  if (same) return { text: same.text, cost: 0, n: same.n };
  const letters = w.join('').length, budget = letters < 6 ? 1 : letters < 14 ? 2 : 3;
  let best = null;
  const offer = (e, cost) => { const c = cost + (e.part ? 0.4 : 0) - Math.min(0.3, Math.log10(1 + e.n) / 16); if (!best || c < best.c) best = { text: e.text, cost, n: e.n, c }; };
  for (const e of byCount.get(w.length) || []) {
    let cost = 0, off = 0;
    for (let i = 0; i < w.length && cost <= budget; i++) { const c = slip(w[i], e.w[i], w.length === 1); cost += c; if (c) off++; }
    if (off > 1 && writers.has(e.key)) continue; // first and last name both off is somebody else ("Karin Boye", "Karen Boyne")
    if (cost <= budget) offer(e, cost);
  }
  // Words run together or split: "mocking bird", "davinci code", "house maid".
  const flat = w.join('');
  if (flat.length >= 6) for (const k of [w.length - 1, w.length + 1]) for (const e of byCount.get(k) || []) {
    const f = e.w.join('');
    if (Math.abs(f.length - flat.length) <= 1 && f[0] === flat[0]) { const d = lettersApart(f, flat, 1); if (d <= 1) offer(e, d + 0.5); }
  }
  return best;
}

// Books known by two English names: the other one, by work.
export const OTHER_NAMES = { OL82563W: "Harry Potter and the Sorcerer's Stone" };

// "acotar book 3", "hp 4": the short name written out.
export function spelledOut(q) {
  const w = wordsOf(q), full = SHORT[w[0]];
  return full ? [full.replace(/’/g, "'"), ...w.slice(1)].join(' ') : q;
}
// "dune book 2", "hunger games 2", "dune: part two" → the series and the place in it.
export function seriesPlace(q) {
  const m = wordsOf(q).join(' ').match(/^(.*?\p{L}.*?)(?: (book|part|vol|volume|number|nr|bok|del))? (\d{1,2})$/u);
  return m && Number(m[3]) > 0 ? { base: m[1], n: Number(m[3]), said: !!m[2] } : null;
}
// Without what people say around a title: "harry potter pdf", "books by stephen king", "who wrote dune". null: nothing to leave out.
export function plainly(q) {
  const typed = wordsOf(q).join(' ');
  const s = typed.replace(/^(?:who wrote|(?:the )?(?:books?|novels?|ebooks?) (?:by|of|called|about)|(?:free|read|download|find) )\s*/, '')
    .replace(/(?: (?:in order|pdf|epub|mobi|kindle|ebook|audiobook|audio book|free|download|online|read online|full book|the book|books?|novels?|series|hardcover|paperback))+$/, '').trim();
  return s && s !== typed && s.length > 1 ? s : null;
}

// Is this a title or a writer in the list, as it is?
export const isListed = (q) => list().exact.get(bare(wordsOf(q)).join(' '))?.part === false;

// The best-read book of exactly this title: its Open Library id (search asks for it when the answer left it out).
export const knownBook = (q) => list().exact.get(bare(wordsOf(q)).join(' '))?.id || null;

// A search → what it most likely means, or null (it's a known book or writer as it is, or nothing is close).
export function meant(q) {
  let w = wordsOf(q);
  if (!w.length || w.length > 12) return null;
  const hp = w.join(' ').match(/^(?:hp|harry potter)(?: and the)?(?: (?:book|part|vol|volume))? ([1-7])$/);
  if (hp) return `harry potter and the ${POTTER[hp[1] - 1]}`;
  if (SHORT[w[0]] && w.length === 1) return SHORT[w[0]];
  const place = seriesPlace(q), inOrder = place && IN_ORDER[bare(wordsOf(place.base)).join(' ')]?.[place.n - 1];
  if (inOrder) return `${inOrder}${/^(?:eclipse|twilight)$/.test(inOrder) ? ' stephenie meyer' : ''}`;
  if (w[0] === 'hp') { // "hp goblet of fire", not H. P. Lovecraft
    const hit = closest(['harry', 'potter', 'and', 'the', ...bare(w.slice(1))]) || closest(['harry', 'potter', ...w.slice(1)]);
    if (hit) return hit.text;
  }
  const typed = w.join(' ');
  const whole = closest(w);
  if (whole) return whole.cost ? whole.text : null;
  // A title and its writer, either way round ("steven king it", "the hobit by tolkein").
  if (w.length >= 2) {
    let best = null;
    const { writers } = list();
    const surname = (x) => { let s = null; for (const [name, n] of writers) { const c = slip(x, name.split(' ').at(-1)); if (c <= 1 && (!s || c < s.cost || (c === s.cost && n > s.n))) s = { text: name.split(' ').at(-1), cost: c, n }; } return s; };
    for (let i = 1; i < w.length; i++) {
      const a = w.slice(0, i), b = w.slice(i), by = a.at(-1) === 'by' && a.length > 1;
      const left = closest(by ? a.slice(0, -1) : a), right = closest(b);
      const isWriter = (x) => x && writers.has(x.text);
      const pair = (x, y) => { if (!x || !y || (w.length === 2 && x.cost && y.cost) || (x.cost && x.text.length < 4) || (y.cost && y.text.length < 4)) return; const c = x.cost + y.cost; if (c <= 3 && (!best || c < best.c)) best = { c, text: `${x.text} ${y.text}` }; };
      if (isWriter(left) || isWriter(right)) pair(left, right);
      if (b.length === 1) pair(left, surname(b[0]));
      if (a.length === 1) pair(surname(a[0]), right);
    }
    if (best) return best.c ? best.text : null;
  }
  // The start of a title or a name, stopped halfway ("sherlock hol", "the hunger ga"): the word finished, else the title.
  const start = bare(w).join(' ');
  if (start.length >= 6) {
    let best = null, long = 0;
    for (const e of list().exact.values()) if (e.key.startsWith(start)) {
      const more = e.w.length - bare(w).length;
      if (!best || more < long || (more === long && e.n > best.n)) { best = e; long = more; }
    }
    if (best) return best.text;
  }
  return null;
}
