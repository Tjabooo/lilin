import { T } from './i18n.js';

// A book's table of contents, sorted for the Contents list: each label → { kind, n, title }.
//   kind 'ch' (a numbered row), 'named' (prologue, epilogue, conclusion…: a dash instead of a number), 'extra' (cover,
//   copyright, acknowledgements…: small, unnumbered) 'part' (a "Part One" / section divider with chapters under it) or 'title' (the book's own title page: left out).
// Numbers are the book's own when most chapters carry one ("1", "12: Title", "Chapter IV"); then the unnumbered
// entries between them are section headings ("The 1st Law: Make It Obvious") and the ones after the last are back
// matter. Otherwise chapters are counted. A part with no chapters under it (a book listing only Part 1–4) is a row.
const EXTRA_RE = /^(?:cover|front ?cover|title(?: page)?|half[- ]title|copyright(?: page)?|(?:table of )?contents|dedication|epigraph|also by.*|other (?:books|titles) by.*|books by.*|by the same author|about the (?:author|authors|publisher|book)|acknowledge?ments?|praise(?: for.*)?|(?:critical |advance )?acclaim(?: for.*)?|reviews|about the type|a note on the type|permissions|(?:selected |select )?bibliography|further reading|maps?|notes|endnotes|footnotes|newsletter.*|sign up.*|landmarks|front ?matter|back ?matter|colophon|imprint|index|credits|.*\bteaser\b.*|.*project gutenberg.*|.*\bsneak peek\b.*|excerpts?.*|preview.*|reading group guide|discussion questions|start reading|publication (?:info|information|details|data)|version info|omslag|titelsida|innehåll(?:sförteckning)?|upphovsrätt|tillägnan|tack|om författaren|av samma författare)$/i;
const NAMED_RE = /^(?:prologue|epilogue|foreword|preface|introduction|conclusion|afterword|postscript|interlude|appendix|author['’]?s note|translator['’]?s (?:introduction|note|preface)|editor['’]?s (?:introduction|note|preface)|a note .*|coda|prolog|epilog|förord|efterord|inledning|slutord)\b/i;
const PART_RE = /^(?:part|book|volume|act|del|bok)\s+(?:[ivxlc]+|\d+|one|two|three|four|five|six|seven|eight|nine|ten|first|second|third|fourth|fifth|ett|två|tre|fyra|fem)\b/i;
const roman = (r) => { const v = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }; let t = 0; const s = r.toLowerCase(); for (let i = 0; i < s.length; i++) { const a = v[s[i]], b = v[s[i + 1]] || 0; t += a < b ? -a : a; } return t; };
const ONES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50 };
const wordNumber = (w) => { const [a, b] = w.toLowerCase().split(/[- ]/); return TENS[a] ? TENS[a] + (b ? ONES.indexOf(b) + 1 : 0) : ONES.indexOf(a) + 1; };
// "Chapter 7: The Long Night" / "CHAPTER IV" / "12. Title" / "3" / "Law 1: Never Outshine the Master" → { n, rest }
function ownNumber(label) {
  const m = label.match(/^(?:chapter|kapitel|ch\.?|law|rule|lesson|principle)\s+(\d{1,4}|[ivxlc]{1,8})\b\s*[:.\-–—]?\s*(.*)$/i) || label.match(/^(\d{1,4})(?:\s*[:.\-–—)]\s*(.+)|\s*)$/);
  // "1 Do This And You'll Be Welcome Anywhere": a number and a space. Loose: only kept when it follows on (1, or one
  // more than the last), so an address like "22 East 40th Street" stays a title.
  const loose = !m && label.match(/^(\d{1,3})\s+(["“'‘A-ZÅÄÖ].+)$/);
  // A bare Roman numeral ("IV"): The Stranger's chapters are only that.
  const bare = !m && !loose && /^(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})\.?$/i.test(label) && label.match(/^([ivxlc]{1,8})\.?$/i);
  // "CHAPTER ONE", "Chapter Twenty-Three: Title": the number in words
  const worded = !m && !loose && !bare && label.match(/^(?:chapter|law|lesson|principle)\s+((?:twenty|thirty|forty|fifty)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b\s*[:.\-–—]?\s*(.*)$/i);
  const x = m || loose || bare || worded;
  if (!x) return null;
  const n = worded ? wordNumber(x[1]) : /^\d+$/.test(x[1]) ? Number(x[1]) : roman(x[1]);
  return n > 0 ? { n, rest: (x[2] || '').trim(), loose: Boolean(loose) } : null;
}
// Each entry is a label, or { label, depth, role, words, chapter, frag, split } from the server: how deep the book
// nests it, what its own markup calls it (title / front / back / named / part / chapter), how many words it holds and
// where it points. Structure goes first; the label rules below only decide what the structure leaves open.
// Extra kinds that aren't drawn: 'title' (the book's own title page), 'dup' (a second entry for the same spot) and
// 'sub' (a section inside a chapter; its words count towards the chapter).
const SHORT = 150; // words: under this, an entry is a title page, a dedication or a divider, never a chapter
export function contentsKinds(labels, bookTitle = '', { bodyStart = null } = {}) {
  const flat = (x) => String(x || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const ft = flat(bookTitle);
  const es = labels.map((e) => (e && typeof e === 'object' ? e : { label: e }));
  const seen = new Set();
  const rows = es.map((e, i) => {
    const raw = String(e.label || '').trim();
    const label = raw === raw.toLowerCase() ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw; // "epilogue" → "Epilogue"
    const fl = flat(label);
    // the book's own title as an entry ("Frankenstein;", "or, the Modern Prometheus") is front matter too
    // (also "Frankenstein; or, The Modern Prometheus" when the library only calls it "Frankenstein").
    const words = Number.isFinite(e.words) ? e.words : null;
    // A piece of the title ("Franny" of Franny and Zooey) only counts when it's tiny or reads as a cut-off piece
    // ("Frankenstein;"): with no word counts, "FRANNY" is a story.
    const piece = (words != null && words < SHORT * 2) || /[;:,]$/.test(label) || /^(?:or|eller)\b/i.test(label);
    const isTitle = ft && fl.length >= 4 && (ft === fl || (piece && (ft.startsWith(`${fl} `) || ft.endsWith(` ${fl}`))) || (/^[^;:]+[;:]/.test(label) && fl.startsWith(`${ft} `)));
    const spot = e.chapter != null ? `${e.chapter}#${e.frag || ''}` : null;
    const dup = spot != null && !e.split && !es[i - 1]?.split && seen.has(spot); // (a folded "Part One · I" is two on purpose)
    if (spot != null) seen.add(spot);
    const kind = dup ? 'dup'
      : e.role === 'title' || (isTitle && !(words >= SHORT * 2)) ? 'title' // ("Franny" in Franny and Zooey is a story)
      : PART_RE.test(label) && label.length < 60 ? 'part'
      : e.role === 'front' || e.role === 'back' || EXTRA_RE.test(label) ? 'extra'
      : e.role === 'named' || NAMED_RE.test(label) ? 'named'
      : e.role === 'part' && (words == null || words < SHORT * 3) ? 'part' : 'ch';
    return { kind, n: null, title: label, depth: e.depth || 0, words, chapter: e.chapter, frag: e.frag || null, own: kind === 'ch' ? ownNumber(label) : null };
  });
  // A title page split in two: "Frankenstein;" then "or, the Modern Prometheus".
  rows.forEach((r, i) => { if (i && rows[i - 1].kind === 'title' && r.kind !== 'part' && /^(?:or|eller)\b[,:]?\s/i.test(r.title)) r.kind = 'title'; });
  // A heading a bad conversion split over several entries ("“IF YOU WANT TO GATHER" / "HONEY, DON’T KICK OVER THE" /
  // "BEEHIVE”"): each piece holds nothing but itself, so they join into the first and the rest fold into it.
  const caps = (t) => /\p{Lu}/u.test(t) && t === t.toUpperCase();
  for (let i = 0; i < rows.length - 1; i++) {
    const r = rows[i];
    if (r.kind !== 'ch' || r.own || r.words == null || r.words > r.title.split(/\s+/).length + 2) continue;
    let j = i + 1;
    while (j < rows.length && rows[j].kind === 'ch' && !rows[j].own && rows[j].depth === r.depth && rows[j].title.length >= 3 && (caps(rows[j - 1].title) && caps(rows[j].title) || /^\p{Ll}/u.test(rows[j].title))) {
      const done = rows[j].words == null || rows[j].words > rows[j].title.split(/\s+/).length + 2;
      j++;
      if (done) break;
    }
    if (j - i < 2) continue;
    r.title = rows.slice(i, j).map((x) => x.title).join(' ');
    for (let k = i + 1; k < j; k++) rows[k].kind = 'sub';
    r.words = rows.slice(i, j).reduce((t, x) => t + (x.words || 0), 0);
    i = j - 1;
  }
  // The book's nesting: an entry with entries under it is a part when they're chapters of their own (own files, or
  // numbered), and a chapter with sections when they sit inside its file (those fold into it).
  rows.forEach((r, i) => {
    if (r.kind === 'dup' || r.kind === 'sub') return;
    const kids = [];
    for (let j = i + 1; j < rows.length && rows[j].depth > r.depth; j++) if (rows[j].depth === r.depth + 1 && rows[j].kind !== 'dup') kids.push(rows[j]);
    if (!kids.length || r.kind === 'title' || r.kind === 'extra') return;
    const ownFiles = kids.filter((k) => k.chapter != null && k.chapter !== r.chapter && (k.frag == null || kids.every((o) => o === k || o.chapter !== k.chapter))).length;
    const chaptersUnder = kids.some((k) => k.kind === 'part') || ownFiles >= kids.length * 0.6 || kids.filter((k) => ownNumber(k.title)).length >= kids.length * 0.6;
    if (chaptersUnder && (r.kind === 'ch' || r.kind === 'part') && (r.words == null || r.words < SHORT * 3)) { r.kind = 'part'; r.own = null; return; }
    if (chaptersUnder) return;
    for (let j = i + 1; j < rows.length && rows[j].depth > r.depth; j++) if (rows[j].kind !== 'dup') rows[j].kind = 'sub';
    // A bare "Chapter 2" holding one named section and nothing of its own (It: "Chapter 2" / "Richard Tozier Takes a
    // Powder"): that name is the chapter's.
    if (r.kind === 'ch' && kids.length === 1 && r.words != null && r.words < 20 && (!r.own || !r.own.rest) && kids[0].words >= SHORT) r.named = kids[0].title;
  });
  // Where the book proper starts. Its own landmark when it has one (and most of the words come after it), else the
  // first entry with real text: the tiny unnumbered entries before it are title pages, dedications, epigraphs.
  const total = rows.reduce((t, r) => t + (r.words || 0), 0);
  const after = (ch) => rows.reduce((t, r) => t + (r.chapter != null && r.chapter >= ch ? r.words || 0 : 0), 0);
  const trustBody = bodyStart != null && total && after(bodyStart) >= total * 0.6;
  rows.forEach((r) => {
    if (trustBody && r.kind === 'ch' && !r.own && r.chapter != null && r.chapter < bodyStart) r.kind = 'extra';
  });
  const known = rows.some((r) => r.words != null);
  if (known) {
    const real = (r) => (r.kind === 'ch' || r.kind === 'named' || r.kind === 'part') && (r.words >= SHORT * 2 || r.kind === 'part');
    const first = rows.findIndex(real);
    for (let i = 0; i < first; i++) if (rows[i].kind === 'ch' && !rows[i].own && rows[i].words != null && rows[i].words < SHORT) rows[i].kind = 'extra';
    // and the tiny unnumbered ones after the last real one: newsletter sign-ups, "also by", a bare "The End"
    const last = rows.findLastIndex(real);
    for (let i = last + 1; i < rows.length; i++) if (last >= 0 && rows[i].kind === 'ch' && !rows[i].own && rows[i].words != null && rows[i].words < SHORT) rows[i].kind = 'extra';
  }
  let prev = 0;
  for (const r of rows) {
    if (!r.own) continue;
    if (r.own.loose && r.own.n !== 1 && r.own.n !== prev + 1) { r.own = null; continue; }
    prev = r.own.n;
  }
  const chs = rows.filter((r) => r.kind === 'ch');
  const owned = chs.filter((r) => r.own).length;
  const byOwn = owned >= 3 && owned >= chs.length * 0.5;
  if (byOwn) {
    const firstOwn = rows.findIndex((r) => r.own), lastOwn = rows.findLastIndex((r) => r.own);
    let headings = false;
    rows.forEach((r, i) => {
      if (r.kind !== 'ch' || r.own) return;
      r.kind = i > firstOwn && i < lastOwn ? 'part' : 'named';
      if (r.kind === 'part') headings = true;
    });
    // Books with section headings between chapters have one before the first chapter too ("The Fundamentals").
    if (headings) {
      let j = firstOwn - 1;
      while (j >= 0 && ['extra', 'title', 'dup', 'sub'].includes(rows[j].kind)) j--;
      if (j >= 0 && rows[j].kind === 'named' && !NAMED_RE.test(rows[j].title)) rows[j].kind = 'part';
    }
  }
  // Dividers need chapters under them (before the next divider).
  rows.forEach((r, i) => {
    if (r.kind !== 'part') return;
    let j = i + 1;
    while (j < rows.length && rows[j].kind !== 'part' && rows[j].kind !== 'ch') j++;
    if (j >= rows.length || rows[j].kind === 'part') r.kind = byOwn ? 'named' : 'ch';
  });
  let count = 0;
  for (const r of rows) {
    if (r.kind !== 'ch') continue;
    if (byOwn && r.own) { r.n = r.own.n; r.title = r.own.rest || r.named || T('Chapter {0}', r.own.n); continue; }
    r.n = ++count;
    if (r.own && r.own.n === r.n) r.title = r.own.rest || r.named || T('Chapter {0}', r.n);
    else if (r.named) r.title = r.named;
  }
  return rows.map(({ kind, n, title }) => ({ kind, n, title }));
}

// "Part One · I" (a part page folded into its first chapter): the divider, then the chapter, both opening there.
export const contentsItems = (d) => (d.contents || []).flatMap((c) => {
  const m = String(c.label || '').match(/^((?:part|book|volume|del|bok)\s+\S+)\s+[·:–—-]\s+(.+)$/i);
  return m && PART_RE.test(m[1]) ? [{ ...c, label: m[1], split: true }, { ...c, label: m[2] }] : [c];
});

// The EPUB spine also contains title pages, extra material and sometimes several chapters in one file.
// Count chapters in reading order, including when a new part restarts the printed chapter numbers.
export function chapterPositions(book) {
  const items = contentsItems(book);
  const kinds = contentsKinds(items, book.title, { bodyStart: book.bodyStart });
  const bySection = Array(book.chapters.length).fill(null);
  const starts = new Map();
  let total = 0;
  for (const [i, { chapter, split }] of items.entries()) {
    const { kind } = kinds[i];
    if (split || kind === 'dup' || kind === 'sub') continue;
    const number = kind === 'ch' ? ++total : null;
    if (!Number.isInteger(chapter) || chapter < 0 || chapter >= bySection.length) continue;
    // A stored spine index alone cannot distinguish multiple chapter anchors within that file.
    starts.set(chapter, starts.has(chapter) ? null : number);
  }
  const ordered = [...starts.keys()].sort((a, b) => a - b);
  for (const [i, section] of ordered.entries()) {
    const number = starts.get(section);
    if (number == null) continue;
    // A chapter can continue in later files before the next heading. Beyond the last heading the
    // remaining files may be unlisted extras, so only label the file with the heading itself.
    bySection.fill(number, section, ordered[i + 1] ?? section + 1);
  }
  return { total, bySection };
}

// Where the book itself ends: its last section, or the one before Project Gutenberg's licence (about 2,950 words in a
// section of its own at the back; still in Contents). A licence sharing its section with the ending stays in the book.
export function lastSection(book) {
  const last = (book?.chapters?.length || 0) - 1;
  const at = (book?.contents || []).find((c) => /\bproject gutenberg\b.*\blicen[sc]e\b/i.test(c.label || ''))?.chapter;
  const words = book?.chapters?.[at]?.words;
  return at > 0 && at <= last && words > 2500 && words < 3300 ? at - 1 : last;
}

// Where a book you haven't opened before begins: its foreword, prologue, first part or first chapter, past the cover,
// title page, copyright, licence and contents (all still a page turn back). { chapter, frag }; the very start when the
// contents don't say, or when that would jump over a real piece of the book.
export function firstSection(book) {
  const start = { chapter: 0, frag: null };
  const items = contentsItems(book || {});
  const kinds = contentsKinds(items, book?.title, { bodyStart: book?.bodyStart ?? null });
  const i = kinds.findIndex((k) => k.kind === 'ch' || k.kind === 'named' || k.kind === 'part');
  const at = items[i]?.chapter;
  if (i < 0 || !Number.isInteger(at) || at < 0 || at >= book.chapters.length) return start;
  const words = (list) => list.reduce((t, c) => t + (c.words || 0), 0);
  if (words(book.chapters.slice(0, at)) > Math.min(6000, words(book.chapters) * 0.1)) return start;
  // Only a file that holds front matter as well needs the exact spot in it.
  const shared = items.slice(0, i).some((c) => c.chapter === at);
  return { chapter: at, frag: shared ? items[i].frag || null : null };
}
