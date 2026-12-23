import { AIDS, AID_MAKERS, ENGLISH_NAMES, isListed, knownBook, knownWords, lettersApart, meant, OTHER_NAMES, plainly, seriesPlace, spelledOut, wordsOf } from './book-titles.js';
import fs from 'node:fs';
// Books → Discover's catalogue: what people read, by genre, and search, from Open Library (OPENLIBRARY_URL). Every
// book here is an Open Library work ("OL27513W") with a real cover, its rating and how many people have it on their
// shelves. Discover only browses here; the file itself comes from the book source (book-sources.js, BOOK_PROVIDER),
// which books.js asks for a copy when someone opens a book (findCopy).
//
// Open Library is free and asks for gentle use: everything is cached (lists for hours, a book for a day) and the
// front page is fetched once in the background, not per visitor.
import { booksConfig } from './books-config.js';
import { database } from './accounts.js';

export { lettersApart };
const UA = 'Lilin (self-hosted media server; books)';
const MIN = 60000;
const HOUR = 60 * MIN;
const PAGE = 24;
const FIELDS = 'key,title,author_name,author_key,cover_i,first_publish_year,ratings_average,ratings_count,readinglog_count,series_name,series_position,series_key,number_of_pages_median';
const fail = (status, message) => Object.assign(new Error(message), { status });

// The genre chips, Open Library subject keys. The first few are rows on the front page.
export const GENRES = [
  ['fantasy', 'Fantasy'], ['science_fiction', 'Science fiction'], ['thrillers', 'Thrillers'], ['romance', 'Romance'],
  ['mystery', 'Mystery'], ['horror', 'Horror'], ['historical_fiction', 'Historical fiction'], ['young_adult_fiction', 'Young adult'],
  ['classic_literature', 'Classics'], ['humor', 'Humour'], ['biography', 'Biography'], ['history', 'World history'],
  ['true_crime', 'True crime'], ['self-help', 'Self-help'], ['psychology', 'Psychology'], ['business', 'Business'],
  ['science', 'Science'], ['philosophy', 'Philosophy'], ['poetry', 'Poetry'],
].map(([id, name]) => ({ id, name }));
// Reading languages: Open Library's codes → the two-letter code its titles (and book sources) use. 'any' = all.
export const LANGS = { eng: 'en', swe: 'sv', spa: 'es', ger: 'de', fre: 'fr', ita: 'it', por: 'pt', dut: 'nl', nor: 'no', dan: 'da',
  fin: 'fi', pol: 'pl', rus: 'ru', ukr: 'uk', tur: 'tr', ara: 'ar', jpn: 'ja', chi: 'zh', kor: 'ko' };
export const cleanLang = (v) => (v === 'any' ? 'any' : LANGS[v] ? v : 'eng');
const HOME_ROWS = ['fantasy', 'science_fiction', 'thrillers', 'romance', 'mystery'];
export const SORTS = { popular: 'readinglog', trending: 'trending', rated: 'rating' };

const urls = () => { const { urls: u } = booksConfig(); return { base: u.openlibrary, covers: u.covers }; };

// ---------- Open Library, gently ----------
// Open Library refuses an address that asks too much (12-17: connection refused for hours after a few fresh starts
// looked up a front page's hundred writers at once), and then Discover is gone for everyone. So every request to it
// goes through one gate: at most OL_CONCURRENT at a time and OL_PER_MIN a minute, background work (writers' names,
// the library's ratings) only a share of that and always after what someone is waiting for. A refusal or a 429
// closes the gate for a while (2 minutes, doubling up to 30; a 429's Retry-After), and while it's closed requests
// fail at once (the page serves what it had; search asks Google Books) instead of knocking again. After the wait one
// request tries; when it gets through the gate opens.
const OL_CONCURRENT = 4, OL_PER_MIN = 80, OL_LOW_PER_MIN = 30;
const gate = { active: 0, queue: [], times: [], low: [], timer: null };
const olDown = { until: 0, wait: 0, why: null, probing: false };
export const olStatus = () => ({ down: Date.now() < olDown.until, until: olDown.until || null, why: olDown.why, active: gate.active, queued: gate.queue.length, lastMinute: gate.times.length });
export function resetOpenLibraryGate() { Object.assign(olDown, { until: 0, wait: 0, why: null, probing: false }); gate.times = []; gate.low = []; }
function drain() {
  clearTimeout(gate.timer); gate.timer = null;
  const now = Date.now();
  gate.times = gate.times.filter((t) => now - t < 60000);
  gate.low = gate.low.filter((t) => now - t < 60000);
  while (gate.active < OL_CONCURRENT && gate.queue.length) {
    const hi = gate.queue.findIndex((q) => !q.low);
    const at = hi >= 0 ? hi : 0;
    const q = gate.queue[at];
    // background work leaves room (a fifth of the minute) for people
    const lowFull = q.low && (gate.low.length >= OL_LOW_PER_MIN || gate.times.length >= OL_PER_MIN * 0.8);
    if (gate.times.length >= OL_PER_MIN || lowFull) {
      const oldest = lowFull && gate.low.length >= OL_LOW_PER_MIN ? gate.low[0] : gate.times[0];
      gate.timer = setTimeout(drain, Math.max(50, 60000 - (now - oldest) + 20));
      gate.timer.unref?.();
      return;
    }
    gate.queue.splice(at, 1);
    gate.active++;
    gate.times.push(now);
    if (q.low) gate.low.push(now);
    q.go(true);
  }
}
const enter = (low) => new Promise((go) => { gate.queue.push({ go, low }); drain(); });
const leave = () => { gate.active--; drain(); };
const DOWN_MSG = 'Open Library isn’t answering right now. Try again in a few minutes.';
function trip(why, ms = null) {
  olDown.wait = ms ?? Math.min(30 * MIN, olDown.wait ? olDown.wait * 2 : 2 * MIN);
  olDown.until = Date.now() + olDown.wait;
  olDown.why = why;
  // Release even the low-priority requests waiting on the minute budget. They
  // haven't taken an active slot and can fall back to their last good data.
  clearTimeout(gate.timer); gate.timer = null;
  for (const q of gate.queue.splice(0)) q.go(false);
  console.warn(`[books] Open Library: ${why}; leaving it alone for ${Math.round(olDown.wait / 1000)} s`);
}
const isOpenLibrary = (url) => { try { return new URL(url).host === new URL(urls().base).host; } catch { return false; } };

// low: background work (it waits behind people's requests). Requests elsewhere (Wikidata) skip the gate.
async function getJson(url, timeout = 30000, { low = false } = {}) {
  if (!isOpenLibrary(url)) return getJsonOnce(url, timeout);
  const t0 = Date.now();
  try { return await olRequest(url, timeout, low); } catch (e) {
    // Its search often answers 500/502/504 once and fine the next time: a quick failure is asked again once. Not a
    // refusal, a 429 or a timeout (those close the gate or would double the wait).
    if (!e.retry || Date.now() - t0 > Math.min(timeout / 2, 15000)) throw e;
    await new Promise((ok) => setTimeout(ok, 800));
    return olRequest(url, timeout, low);
  }
}
async function olRequest(url, timeout, low) {
  if (Date.now() < olDown.until || olDown.probing) throw fail(503, DOWN_MSG);
  const probe = olDown.until > 0;
  if (probe) olDown.probing = true;
  if (!await enter(low && !probe)) {
    if (probe) olDown.probing = false;
    throw fail(503, DOWN_MSG);
  }
  try {
    if (Date.now() < olDown.until) throw fail(503, DOWN_MSG);
    let r;
    try { r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeout) }); }
    catch (e) {
      const code = e?.cause?.code || e?.code || '';
      if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|ENOTFOUND/.test(code)) { trip(`connection ${code}`); throw fail(503, DOWN_MSG); }
      if (probe) trip('still not answering');
      throw fail(502, 'Open Library isn’t answering. Try again in a bit.');
    }
    if (r.status === 429) {
      const after = Number(r.headers.get('retry-after'));
      trip('429 Too Many Requests', after > 0 ? Math.min(60 * MIN, after * 1000) : Math.min(60 * MIN, olDown.wait ? olDown.wait * 2 : 5 * MIN));
      throw fail(503, DOWN_MSG);
    }
    if (probe && r.status >= 500) { trip(`still ${r.status}`); throw fail(502, `Open Library answered ${r.status}.`); }
    if (probe && Date.now() >= olDown.until) Object.assign(olDown, { until: 0, wait: 0, why: null });
    if (r.status === 404) throw fail(404, 'Open Library doesn’t have that book.');
    if (r.status === 422) throw fail(422, 'Open Library can’t search for that.'); // only small words ("the"), or stray search signs
    if (!r.ok) throw Object.assign(fail(502, r.status >= 500 ? 'Open Library isn’t answering. Try again in a bit.' : `Open Library answered ${r.status}.`), { retry: r.status >= 500 && r.status !== 503 });
    try { return await r.json(); } catch { throw fail(502, 'Open Library sent something that isn’t a book list.'); }
  } finally {
    if (probe) olDown.probing = false;
    leave();
  }
}
async function getJsonOnce(url, timeout) {
  let r;
  try { r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeout) }); }
  catch { throw fail(502, 'Open Library isn’t answering. Try again in a bit.'); }
  if (r.status === 404) throw fail(404, 'Open Library doesn’t have that book.');
  if (!r.ok) throw fail(502, `Open Library answered ${r.status}.`);
  try { return await r.json(); } catch { throw fail(502, 'Open Library sent something that isn’t a book list.'); }
}

// ---------- cards ----------

export const workId = (key) => { const m = String(key || '').match(/(OL\d{1,12}W)$/); return m ? m[1] : null; };
const posNum = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null; };
// An Open Library search hit (or trending entry) → what the page shows. null without an id, title or cover.
// With a reading language picked, the hit carries its best edition in that language: its title and cover win.
export function toCard(d, coversBase = 'https://covers.openlibrary.org') {
  const id = workId(d?.key);
  const ed = d?.editions?.docs?.[0] || null;
  // NFC: some records come decomposed ("Ro\u0308da rummet"): it looks the same but searches and matches differently.
  const workTitle = String(d?.title || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 300);
  // An edition typed in lower case ("The Laws of human nature") takes the work's capitals when the words are the same.
  const edTitle = String(ed?.title || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 300);
  // An edition named after its series ("The Hunger Games" for Catching Fire, the matched edition of a box-set style
  // printing) isn't this book's name: the work's own title is.
  const bare = (x) => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^the /, '');
  const seriesName = Array.isArray(d?.series_name) ? d.series_name[0] : null;
  const namedForSeries = seriesName && bare(edTitle) === bare(seriesName) && bare(workTitle) !== bare(seriesName);
  // Both titles English: the work's own (the book's first title) over an edition's regional or decorated one, so
  // it's "Harry Potter and the Philosopher's Stone", not the US "Sorcerer's Stone" or "… (Harry Potter, #1)". A work
  // titled in another language ("L'étranger") still shows its English edition's title ("The Stranger").
  const bothEnglish = edTitle && workTitle && bare(edTitle) !== bare(workTitle) && (ed?.language || []).includes('eng') && englishTitle(workTitle) && englishTitle(edTitle);
  const picked = (edTitle && edTitle.toLowerCase() === workTitle.toLowerCase()) || namedForSeries || bothEnglish ? workTitle : edTitle || workTitle;
  // Reading in English: never a title in another script while there's one in ours ("ノルウェイの森" for Norwegian Wood).
  const readable = [picked, edTitle, workTitle].find((t) => t && !/[^\p{Script=Latin}\p{N}\p{P}\p{S}\s]/u.test(t));
  const inEnglish = !ed || (ed.language || []).includes('eng');
  const title = titleCase((inEnglish && (ENGLISH_NAMES[id] || (ed && (englishTitle(picked) ? null : [edTitle, workTitle].find((t) => t && englishTitle(t)) || readable)))) || picked);
  const coverI = ed?.cover_i > 0 ? ed.cover_i : d?.cover_i;
  if (!id || !title) return null;
  const rating = Number(d.ratings_average);
  // A series only counts with a place in it ("1", "2.5"): "1-3" is the box set, not a book in the series.
  const pos = Array.isArray(d.series_position) ? d.series_position[0] : null;
  const seriesPos = /^\d+(?:\.\d+)?$/.test(String(pos ?? '').trim()) ? posNum(pos) : null;
  return {
    id, title, workTitle: workTitle !== title ? workTitle : null,
    authors: (Array.isArray(d.author_name) ? d.author_name : []).map((a) => String(a).normalize('NFC')).filter(Boolean).slice(0, 4).map(uninvert),
    // Lined up with authors (Open Library keeps both lists in one order): named() swaps in each writer's English name.
    authorKeys: (Array.isArray(d.author_key) ? d.author_key : Array.isArray(d.authors) ? d.authors.map((a) => String(a?.author?.key || a?.key || '').split('/').pop()) : [])
      .map(String).slice(0, 4).map((k) => (/^OL\d{1,12}A$/.test(k) ? k : null)),
    year: Number(d.first_publish_year) || null,
    cover_url: coverI > 0 ? `${coversBase}/b/id/${coverI}-L.jpg` : null,
    rating: Number.isFinite(rating) && rating > 0 ? Math.round(rating * 10) / 10 : null,
    ratings: Number(d.ratings_count) || 0,
    readers: Number(d.readinglog_count) || 0,
    pages: Number(d.number_of_pages_median) || null,
    // Without a place it's a reading list, not a series (Crime and Punishment is in "Haycraft-Queen Cornerstones").
    series: seriesPos != null && Array.isArray(d.series_name) && d.series_name[0] ? String(d.series_name[0]).slice(0, 200) : null,
    seriesKey: Array.isArray(d.series_key) && /^OL\d+L$/.test(d.series_key[0]) ? d.series_key[0] : null,
    seriesPos,
    ...(d.also ? { also: d.also } : {}),
  };
}

// A library catalogue's sentence case for an English title ("One hundred years of solitude", 12-17) in the capitals a
// cover has. Only a title with no capital after its first letter, three words or more, in English words.
const SMALL = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor', 'of', 'on', 'or', 'the', 'to', 'with']);
export function titleCase(t) {
  const words = String(t || '').split(' ');
  if (words.length < 3 || /\p{Lu}/u.test(t.slice(1)) || !englishTitle(t)) return t; // "rich dad poor dad" too
  return words.map((w, i) => (i && SMALL.has(w) && !/[:.!?]$/.test(words[i - 1]) ? w : w.replace(/^(\P{L}*)(\p{Ll})/u, (_, pre, c) => pre + c.toUpperCase()))).join(' ');
}

// Words for matching: lower case, no accents or punctuation.
export const norm = (s) => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Is this hit by the writer typed ("jk rowling" is "J. K. Rowling", "dostoevsky" is "Фёдор Достоевский" too)?
export function writtenBy(d, q) {
  const whole = norm(q), flat = whole.replace(/ /g, '');
  if (flat.length < 4) return false;
  const words = whole.split(' ');
  return [...(d.author_name || []), ...(d.author_alternative_name || [])].some((a) => {
    const name = norm(a), has = ` ${name} `;
    return words.every((w) => has.includes(` ${w} `)) || name.replace(/ /g, '') === flat;
  });
}

// Every word typed is in its title (the work's, the edition's the search matched, its series), its writer's name, or both.
const matchText = (d) => ({ titles: [d.title, d.editions?.docs?.[0]?.title, ENGLISH_NAMES[workId(d.key)], OTHER_NAMES[workId(d.key)]].filter(Boolean).map((t) => wordsOf(t).join(' ')), who: [...(d.author_name || []), ...(d.author_alternative_name || [])].map((a) => wordsOf(a).join(' ')).join(' ') });
const readersOf = (d) => (Number(d.readinglog_count) || 0) + 2 * (Number(d.ratings_count) || 0);
const isAid = (d) => AIDS.test(d.title || '') || AIDS.test(d.editions?.docs?.[0]?.title || '') || AID_MAKERS.test((d.author_name || []).join(' '));
const bareTitle = (t) => t.replace(/^(?:the|an?) /, '');
const writerKey = (d) => d.author_key?.[0] || (d.author_name || [])[0] || '';

// Search hits in the order people expect: the books they mean (title or author has every word), the ones people
// actually read before obscure ones, books with a cover before books without, study guides and summaries after the
// book itself. Open Library's own order still counts.
export function rankHits(docs, q) {
  let words = wordsOf(q), whole = bareTitle(words.join(' '));
  const wantsAid = AIDS.test(q) || AID_MAKERS.test(q);
  const texts = new Map(docs.map((d) => [d, matchText(d)]));
  // "frankenstein by mary shelley": the book of that name by that writer, not a guide called all of it.
  const by = String(q).match(/^(.+?)\s+by\s+(.+)$/i);
  if (by && docs.some((d) => { const w = ` ${texts.get(d).who} `; return wordsOf(by[2]).every((x) => w.includes(` ${x} `)); })) { words = [...wordsOf(by[1]), ...wordsOf(by[2])]; whole = bareTitle(wordsOf(by[1]).join(' ')); }
  // Named like the search: its own title (or the part before "; or, The Modern Prometheus"), or its edition's
  // ("L'étranger" is "The Stranger", Northern Lights "The Golden Compass").
  const isWhole = (t) => bareTitle(wordsOf(t).join(' ')) === whole;
  const named = (d) => texts.get(d).titles.some((t) => bareTitle(t) === whole) || [d.title, d.editions?.docs?.[0]?.title].some((t) => t && isWhole(t.replace(/\s*[:;(].*$/, '')));
  const holds = (d) => texts.get(d).titles.some((t) => words.every((w) => ` ${t} `.includes(` ${w} `)));
  const theirs = new Set(docs.filter((d) => (d.author_name || []).length <= 4 && writtenBy(d, q))); // not an anthology they're in
  // A writer's name typed on its own ("jk rowling", "dostoevsky"): the books they wrote, then the ones about them
  // (three biographies called "J.K. Rowling" came before Harry Potter). Not when a book of that name is read more: an
  // author called "Alchemist" isn't who "the alchemist" means.
  const most = (list) => Math.max(0, ...list.map(readersOf));
  const byThem = theirs.size >= 3 && most([...theirs]) >= most(docs.filter((d) => !theirs.has(d) && holds(d)));
  // A series' name, on several of one writer's books ("The Great Hunt (The Wheel of Time Book 2)"): their others found
  // with it are in it too, most likely ("The Eye of the World").
  const inName = new Map();
  if (words.length >= 2) for (const d of docs) if (!byThem && holds(d) && texts.get(d).titles.some((t) => t.includes(whole) && bareTitle(t) !== whole)) inName.set(writerKey(d), (inName.get(writerKey(d)) || 0) + 1);
  const top = most(docs.filter(named));
  // A book that lacks a word typed comes after those that have them all, however many read it ("master of the game"
  // isn't The 48 Laws of Power): further down the more it lacks.
  const main = words.some((w) => !UNSEARCHABLE.has(w)) ? words.filter((w) => !UNSEARCHABLE.has(w)) : words;
  const missing = (text) => main.filter((w) => !text.includes(` ${w} `)).length / main.length;
  return docs.map((d, i) => {
    // The work's own title and the edition the search matched: Camus's work is "L'étranger", its English edition
    // "The Stranger" (ebi 12-16: it came 11th under four obscure "The Stranger"s).
    const { titles, who } = texts.get(d);
    const own = byThem && theirs.has(d);
    const inTitle = holds(d) || inName.get(writerKey(d)) >= 3;
    const loose = titles.some((t) => words.every((w) => t.includes(w)));
    // Only one edition's name has it ("48 Laws of Power Mastering the Game of Influence"): worth less.
    const byEdition = englishTitle(d.title) && !words.every((w) => (titles[0] || '').includes(w)) && titles.length > 1 ? 1 : 0;
    const all = `${titles.join(' ')} ${who}`;
    const tier = own ? (named(d) ? 0.5 : 0.6) : named(d) && !byThem && !(inName.get(writerKey(d)) >= 3 && bareTitle(titles[0] || '') !== whole) ? (readersOf(d) < 30 && top >= 300 ? 0.9 : byEdition && !titles[0].startsWith(whole) ? 0.2 : 0) : byThem ? 2.5 : inTitle ? 0.9 + 0.4 * byEdition : loose ? 1.1 + 1.6 * byEdition : words.every((w) => all.includes(w)) ? 1.1 : 2 + 2.5 * missing(` ${all} `);
    const pop = Math.log10(1 + readersOf(d));
    return { d, s: pop - tier * 1.6 - i * (own ? 0.02 : 0.04) + (d.cover_i > 0 ? 0.6 : -1.5) - (isAid(d) && !wantsAid ? 2.5 : 0) };
  }).sort((a, b) => b.s - a.s).map((x) => x.d);
}
// The same book listed more than once (Open Library has The Great Gatsby by Fitzgerald as five works): the one most
// people read, where the first of them came; the others' ids ride along (also), for "in your library".
export function mergeSame(docs) {
  const groups = new Map(), out = [];
  const names = (d) => new Set([...(d.author_key || []), ...[...(d.author_name || []), ...(d.author_alternative_name || [])].map((a) => { const w = wordsOf(uninvert(a)).filter((x) => x.length > 1); return w.length ? `${w.at(-1)}` : ''; }).filter(Boolean)]);
  for (const d of docs) {
    const shown = ENGLISH_NAMES[workId(d.key)] || d.editions?.docs?.[0]?.title || d.title;
    // "Emma [1/2]" and "Emma, volume 2" are parts, not the same book again: figures count, and so do words in brackets.
    // "Frankenstein; or, The Modern Prometheus" is Frankenstein.
    const key = bareTitle(wordsOf(shown.replace(/[;,:]\s*or[,:]?\s.*$/i, '')).join(' ')) || String(shown);
    const mine = names(d), list = groups.get(key) || groups.set(key, []).get(key);
    // The same only by the work's own name. An edition's name isn't enough: The Moonstone has one called "The Woman in
    // White", every Artemis Fowl one called "Artemis Fowl". Except a translation's work ("Veronika decide morrer") next
    // to one under the English name, or hardly read.
    const own = bareTitle(wordsOf(String(d.title || '').replace(/[;,:]\s*or[,:]?\s.*$/i, '')).join(' '));
    const apart = (g) => {
      if (own === g.own) return false;
      const [less, more] = readersOf(d) > readersOf(g.d) ? [g, { d, own }] : [{ d, own }, g];
      return !((less.own === key && !englishTitle(more.d.title)) || (!englishTitle(less.d.title) && readersOf(less.d) < 100 && (more.own === key || !englishTitle(more.d.title))));
    };
    const same = list.find((g) => !apart(g) && ((!mine.size && readersOf(d) < 15) || (!g.names.size && readersOf(g.d) < 15) || [...mine].some((n) => g.names.has(n))));
    if (!same) { const g = { d, own, names: mine, ids: [d.key] }; list.push(g); out.push(g); continue; }
    same.ids.push(d.key);
    for (const n of mine) same.names.add(n);
    const better = (x, y) => (x.cover_i > 0) - (y.cover_i > 0) || readersOf(x) - readersOf(y);
    if (better(d, same.d) > 0) Object.assign(same, { d, own });
  }
  return out.map((g) => (g.ids.length > 1 ? { ...g.d, also: g.ids.filter((k) => k !== g.d.key).map(workId).filter(Boolean) } : g.d));
}
// How many people read the best-read book that fits every word typed (its title or writer): how much a search found.
export function fitOf(docs, q) {
  const words = wordsOf(q);
  return Math.max(0, ...docs.filter((d) => {
    if (isAid(d)) return false;
    const { titles, who } = matchText(d), all = ` ${titles.join(' ')} ${who} `;
    return writtenBy(d, q) || words.every((w) => all.includes(` ${w} `));
  }).map((d) => Number(d.readinglog_count) || 0));
}

// ---------- the cache ----------

const cache = new Map(); // key → { at, data, pending }
// What people see (the front page, genres, searches, book pages, writers) is also kept in the database, so that when
// Open Library is down, even right after a restart, Discover shows what it last had rather than an error.
const KEEP = /^(?:home|genre|trending|most-read|search|details|work|author|editions)\|/;
const KEEP_DAYS = 21;
let keptReady = false;
function kept() {
  const d = database();
  if (!keptReady) {
    d.exec('CREATE TABLE IF NOT EXISTS book_catalogue (key TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)');
    d.prepare('DELETE FROM book_catalogue WHERE at < ?').run(Date.now() - KEEP_DAYS * 24 * HOUR);
    keptReady = true;
  }
  return d;
}
function keep(key, data) {
  if (!KEEP.test(key)) return;
  try { kept().prepare('INSERT INTO book_catalogue (key, data, at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET data = excluded.data, at = excluded.at').run(key, JSON.stringify(data), Date.now()); } catch { /* memory only */ }
}
function keptCopy(key) {
  if (!KEEP.test(key)) return null;
  try { const r = kept().prepare('SELECT data, at FROM book_catalogue WHERE key = ?').get(key); return r ? { data: JSON.parse(r.data), at: r.at } : null; } catch { return null; }
}
function cached(key, ttl, make) {
  const hit = cache.get(key);
  if (hit?.data && (hit.retryAt ? Date.now() < hit.retryAt : Date.now() - hit.at < ttl)) return Promise.resolve(hit.data);
  if (hit?.pending) return hit.pending;
  const pending = make().then(
    (data) => { cache.set(key, { at: Date.now(), data }); keep(key, data); return data; },
    (e) => {
      // Stale beats nothing: what was shown last (in memory, else the database), asked for again in 5 minutes.
      const old = hit?.data ? hit : keptCopy(key);
      if (old?.data) { cache.set(key, { at: old.at, retryAt: Date.now() + 5 * MIN, data: old.data }); return old.data; }
      cache.delete(key); throw e;
    });
  cache.set(key, { ...hit, pending });
  while (cache.size > 400) cache.delete(cache.keys().next().value);
  return pending;
}

// lang: a reading language (only books with an edition in it, and that edition's title), or 'any'.
async function searchDocs(params, lang = 'any', opts = {}) {
  const { base } = urls();
  const u = new URL(`${base}/search.json`);
  const l = LANGS[lang] ? lang : null;
  const all = { fields: l ? `${FIELDS},editions,editions.title,editions.language,editions.cover_i` : FIELDS, lang: l ? LANGS[l] : booksConfig().langs[0] || 'en', ...params };
  if (l) all.q = `${all.q} language:${l}`;
  for (const [k, v] of Object.entries(all)) if (v != null) u.searchParams.set(k, String(v));
  return getJson(u.href, 45000, opts);
}
const cards = (docs) => { const { covers } = urls(); return (docs || []).map((d) => toCard(d, covers)).filter(Boolean); };
// A shelf to browse: every book once, and none that are about another book (study guides, workbooks).
const browse = (docs) => cards(mergeSame((docs || []).filter((d) => !isAid(d))));
const withCovers = (list) => list.filter((c) => c.cover_url);

// ---------- lists ----------

// Trending this week. Open Library's trending list has no ratings: one more search fills them in.
// In a reading language: only books with an edition in it, under that edition's title.
export function trending(lang = 'any') {
  return cached(`trending|${lang}`, 3 * HOUR, async () => {
    const { base } = urls();
    const t = await getJson(`${base}/trending/weekly.json?limit=60`);
    const works = (t.works || []).filter((w) => lang === 'any' || (Array.isArray(w.language) && w.language.includes(lang)));
    const list = withCovers(browse(works)).slice(0, 40);
    if (!list.length) return list;
    const more = await searchDocs({ q: `key:(${list.map((c) => `/works/${c.id}`).join(' OR ')})`, limit: list.length }, lang).catch(() => null);
    const byId = new Map(cards(more?.docs).map((c) => [c.id, c]));
    return list.map((c) => { const m = byId.get(c.id); return m ? { ...c, ...m, authors: c.authors.length ? c.authors : m.authors } : c; });
  });
}
// The most read of all time (everyone's "want to read", "reading" and "read" shelves together).
// Only books with thousands of readers are asked for: sorting the whole catalogue by readers took Open Library 8-10 s
// and often ended in a 503 (12-15: the Top 10 was missing). A language with few such books asks again lower down.
export const mostRead = (lang = 'any') => cached(`most-read|${lang}`, 24 * HOUR, async () => {
  let list = [];
  for (const floor of [5000, 500]) {
    list = withCovers(browse((await searchDocs({ q: `readinglog_count:[${floor} TO *]`, sort: 'readinglog', limit: 30 }, lang)).docs));
    if (list.length >= 10) break;
  }
  return list;
});

// A genre, by popularity, trending or rating (rating only counts books at least 25 people rated).
export function genre(id, sort = 'popular', page = 1, lang = 'any') {
  const g = GENRES.find((x) => x.id === id);
  if (!g) throw fail(404, 'No such genre.');
  const s = SORTS[sort] ? sort : 'popular';
  const pg = Math.max(1, Math.min(40, Number(page) || 1));
  return cached(`genre|${g.id}|${s}|${pg}|${lang}`, 12 * HOUR, async () => {
    const d = await searchDocs({ q: `subject_key:${g.id}${s === 'rated' ? ' ratings_count:[25 TO *]' : ''}`, sort: SORTS[s], limit: PAGE, page: pg }, lang);
    return { id: g.id, title: g.name, sort: s, page: pg, items: withCovers(browse(d.docs)), more: (d.numFound || 0) > pg * PAGE };
  });
}

// The front page: a hero of this week's top books (with their blurbs), the genres, Top 10 of all time, trending,
// and a row per main genre. Parts that fail are left out; the page never waits on all of them failing.
function frontPage(lang, trend, top, rows, hero = trend.slice(0, 6).map(c => ({ ...c, description: '' }))) {
  return { hero, genres: GENRES, lang, top: top.slice(0, 10), trending: trend.slice(0, 24),
    rows: rows.filter(r => r?.items.length).map(({ id, title, items }) => ({ id, title, items })) };
}

// Only the complete request populates the home cache. A single slow row has
// up to 45 seconds to answer upstream. While that runs the reader can already
// use the previous page or any rows that arrived within the initial budget.
export async function home(lang = 'any') {
  const full = completeHome(lang);
  const key = `home|${lang}`;
  if (!cache.get(key)?.pending) return full;
  const previous = cache.get(key)?.data || keptCopy(key)?.data;
  if (previous) { full.catch(() => {}); return previous; }
  let timer;
  try {
    return await Promise.race([full, new Promise(resolve => {
      timer = setTimeout(() => {
        const keys = [`trending|${lang}`, `most-read|${lang}`, ...HOME_ROWS.map(id => `genre|${id}|popular|1|${lang}`)];
        const ready = () => {
          const [trend, top, ...rows] = keys.map(k => cache.get(k)?.data);
          const page = frontPage(lang, trend || [], top || [], rows);
          if (!page.trending.length && !page.top.length && !page.rows.length) return false;
          resolve(page);
          return true;
        };
        // If every row was slow, the first useful answer after the budget
        // still wins. The full promise handles empty results and total failure.
        if (!ready()) for (const k of keys) cache.get(k)?.pending?.then(ready, () => {});
      }, 750);
    })]);
  } finally { clearTimeout(timer); }
}

function completeHome(lang) {
  return cached(`home|${lang}`, 3 * HOUR, async () => {
    const [tr, top, ...rows] = await Promise.allSettled([trending(lang), mostRead(lang), ...HOME_ROWS.map((g) => genre(g, 'popular', 1, lang))]);
    // A part Open Library didn't answer comes back sooner than the page's 3 hours (the Top 10 was gone for hours).
    if ([tr, top, ...rows].some((r) => r.status === 'rejected')) setTimeout(() => { if (cache.get(`home|${lang}`)?.data) cache.delete(`home|${lang}`); }, 10 * 60000).unref?.();
    const trend = tr.status === 'fulfilled' ? tr.value : [];
    // Give optional descriptions one shared budget. Keep already available ones
    // and let a slow response improve the cached page on the next visit.
    const hero = trend.slice(0, 6).map((c) => ({ ...c, description: '' }));
    const filled = Promise.all(hero.map(async (c, i) => {
      hero[i] = { ...c, description: await blurb(c.id).catch(() => '') };
    }));
    let timer;
    try { await Promise.race([filled, new Promise((ok) => { timer = setTimeout(ok, 350); })]); }
    finally { clearTimeout(timer); }
    const out = frontPage(lang, trend, top.value || [], rows.map(r => r.value), hero.slice());
    filled.then(() => {
      const key = `home|${lang}`;
      const entry = cache.get(key);
      if (entry?.data !== out || entry.pending || hero.every((c, i) => c === out.hero[i])) return;
      entry.data = { ...out, hero };
      keep(key, entry.data);
    });
    if (!out.hero.length && !out.top.length && !out.rows.length && [tr, top, ...rows].every((r) => r.status === 'rejected')) throw fail(502, 'Open Library isn’t answering. Try again in a bit.');
    return out;
  });
}

// A search for a series by its name ("harry potter", "lord of the rings") lists the series' books in reading order,
// together, where the best-ranked of them came; everything else keeps its place around them. Only a series whose name
// holds every word searched, with two books or more in the results.
export function seriesInOrder(items, q) {
  const words = norm(q).split(' ').filter((w) => w && w !== 'the');
  if (!words.length) return items;
  const groups = new Map();
  for (const c of items) {
    if (!c.series || c.seriesPos == null) continue;
    const name = ` ${norm(c.series)} `;
    if (words.every((w) => name.includes(` ${w} `))) { const k = norm(c.series); groups.set(k, [...(groups.get(k) || []), c]); }
  }
  let out = items;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const inSeries = new Set(list);
    const at = out.findIndex((c) => inSeries.has(c));
    // one book per place (the best-ranked hit for it), the rest after the run
    const seen = new Set(), run = [], extra = [];
    for (const c of [...list].sort((a, b) => a.seriesPos - b.seriesPos)) (seen.has(c.seriesPos) ? extra : run).push(c), seen.add(c.seriesPos);
    const rest = out.filter((c) => !inSeries.has(c));
    out = [...rest.slice(0, at), ...run, ...rest.slice(at), ...extra];
  }
  return out;
}

// Words Open Library's search leaves out: with nothing else in it, it answers an error. People get there by pausing
// after "The" on the way to a title.
const UNSEARCHABLE = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
// What Open Library is asked for: no brackets or wildcards (one half of a pair finds nothing), no AND/OR/NOT in
// capitals (they're commands there). '' when there's nothing to search for.
export function askable(q) {
  // An ISBN with its dashes, as printed on the book: only the figures find it.
  const isbn = String(q || '').replace(/^\s*isbn[:\s]*/i, '').replace(/[\s\u2010-\u2015-]/g, '');
  if (/^(?:97[89]\d{10}|\d{9}[\dXx])$/.test(isbn)) return isbn;
  const s = String(q || '').replace(/[()[\]{}^~*\\]+/g, ' ').replace(/\b(?:AND|OR|NOT)\b/g, (w) => w.toLowerCase()).replace(/\s+/g, ' ').trim();
  const words = norm(s).split(' ').filter(Boolean);
  return words.length && words.some((w) => !UNSEARCHABLE.has(w)) ? s : '';
}
const SEARCH_FIELDS = `${FIELDS},author_alternative_name`;
const EDITION_FIELDS = 'editions,editions.title,editions.language,editions.cover_i';
// A writer whose name was typed, but whose best known books Open Library left out of the answer (searching
// "dostoevsky" finds books about him; Crime and Punishment is filed under "Фёдор Достоевский"): their key.
function missedWriter(docs, q) {
  const n = new Map();
  for (const d of docs) if (writtenBy(d, q)) {
    if ((Number(d.readinglog_count) || 0) >= 500) return null;
    const k = d.author_key?.[0];
    if (/^OL\d{1,12}A$/.test(k || '')) n.set(k, (n.get(k) || 0) + 1);
  }
  const best = [...n].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 2 ? best[0] : null;
}

// Search: Open Library's matches, then ranked so the well-known books come first.
export function search(q, page = 1, lang = 'any') {
  const query = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const nothing = { query, page: 1, items: [], more: false };
  const ask = askable(query);
  if (!ask) return Promise.resolve(nothing);
  const pg = Math.max(1, Math.min(20, Number(page) || 1));
  return cached(`search|${query.toLowerCase()}|${pg}|${lang}`, HOUR, async () => {
    // Any language: still ask for the matched edition, so a translated classic matches (and shows) the title searched.
    const fields = { fields: `${SEARCH_FIELDS},${EDITION_FIELDS}` };
    const d = await searchDocs({ q: ask, limit: 40, page: pg, ...fields }, lang);
    let docs = d.docs || [];
    const writer = pg === 1 ? missedWriter(docs, query) : null;
    if (writer) {
      const own = await searchDocs({ q: `author_key:${writer}`, sort: 'readinglog', limit: 20, ...fields }, lang).catch(() => null);
      const seen = new Set((own?.docs || []).map((x) => x.key));
      docs = [...(own?.docs || []), ...docs.filter((x) => !seen.has(x.key))];
    }
    // A well-read book of exactly this name that the answer left out.
    const missing = pg === 1 ? knownBook(query) : null;
    if (missing && !docs.some((x) => workId(x.key) === missing)) docs = [...((await searchDocs({ q: `key:/works/${missing}`, limit: 1, ...fields }, lang).catch(() => null))?.docs || []), ...docs];
    return { query, page: pg, fit: fitOf(docs, query), own: docs.filter((x) => (x.author_name || []).some((a) => wordsOf(a).join(' ') === wordsOf(query).join(' '))).length, items: seriesInOrder(cards(mergeSame(rankHits(docs, query))), query), more: (d.numFound || 0) > pg * 40 };
  }).catch(async (e) => {
    if (e?.status === 422) return nothing;
    // Open Library down and nothing kept for this search: Google Books' catalogue stands in (with GOOGLE_BOOKS_KEY).
    const g = await googleSearch(query, pg, lang).catch(() => null);
    if (g) return g;
    throw e;
  });
}

// A misspelt word ("frankenstien", "predjudice") put right from the titles and writers people read: the ones Discover
// has on its shelves, and a short list of names that are hard to spell. Open Library finds something for most typos
// (self-published books carry the same ones), so a search is only second-guessed when hardly anyone reads what it found.
const HARD_NAMES = ('frankenstein prejudice sherlock holmes dostoevsky tolstoy nietzsche hemingway fitzgerald shakespeare shakespearean steinbeck salinger '
  + 'vonnegut bradbury kafka camus proust nabokov bulgakov chekhov pushkin solzhenitsyn murakami ishiguro garcia marquez borges bronte austen dickens '
  + 'thoreau hawthorne melville faulkner tolkien rowling riordan sanderson rothfuss martin gaiman pratchett asimov heinlein lovecraft orwell huxley '
  + 'atwood morrison angelou plath woolf christie highsmith larsson backman lindgren strindberg lagerlof mankell nesbo knausgaard hosseini coelho '
  + 'alchemist mockingbird catcher wuthering gatsby karenina karamazov odyssey iliad aeneid metamorphosis persuasion sensibility silmarillion hobbit '
  + 'azkaban philosopher sorcerer deathly hallows hunger mockingjay divergent twilight neuromancer dracula leviathan slaughterhouse handmaid '
  + 'cthulhu siddhartha meditations machiavelli aurelius').split(' ');
let spellAt = 0, spell = null;
function spellingWords() {
  if (spell && Date.now() - spellAt < 30 * MIN) return spell;
  spellAt = Date.now();
  const out = new Set([...HARD_NAMES, ...knownWords()]);
  for (const [k, v] of cache) {
    if (!/^(?:home|genre|most-read|trending)\|/.test(k) || !v.data) continue;
    const walk = (x) => {
      if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === 'object') { if (x.title && Array.isArray(x.authors)) for (const w of norm(`${x.title} ${x.authors.join(' ')}`).split(' ')) { if (w.length >= 5) out.add(w); } else Object.values(x).forEach(walk); }
    };
    walk(v.data);
  }
  return spell = out;
}
// "frankenstien" → "frankenstein"; null when every word is fine or nothing is close. Real words stay as they are.
export function respell(q, words = spellingWords()) {
  let changed = false;
  const out = norm(q).split(' ').map((w) => {
    if (w.length < 5 || words.has(w) || /\d/.test(w) || englishWord(w)) return w;
    const max = w.length >= 7 ? 2 : 1;
    let best = null, d = max + 1;
    for (const x of words) { if (x[0] !== w[0]) continue; const k = lettersApart(w, x, max); if (k < d) { d = k; best = x; } }
    if (!best) return w;
    changed = true;
    return best;
  }).join(' ');
  return changed ? out : null;
}
// Hardly anyone reads anything it found.
export const thinResults = (items) => Math.max(0, ...(items || []).slice(0, 10).map((c) => c.readers || 0)) < 150;

// Search, forgiving how people type: when hardly anyone reads the books that fit what was typed (or nothing does),
// the search it most likely means (book-titles.js, else a misspelt word put right, else rules: search-forgive.js) is
// tried too, and wins when that finds something people do read (much more so when there is a writer of the name typed). What was typed and fits stays below it, and the page
// offers the search as typed (exact). rules: other spellings of a search that found nothing.
export async function searchForgiving(q, page = 1, lang = 'any', { exact = false, rules = null } = {}) {
  // "dune (book)", "stephen king books": exactly a known title or writer once the extra word is gone.
  const bareQ = !exact && !(Number(page) > 1) && !isListed(q) ? plainly(q) : null;
  if (bareQ && isListed(bareQ)) {
    const it = await search(bareQ, 1, lang).catch(() => null);
    if (it?.fit >= 150) return { ...it, corrected: { query: bareQ, from: String(q).replace(/\s+/g, ' ').trim() } };
  }
  const typed = await search(q, page, lang);
  if (exact || Number(page) > 1 || typed.via === 'google' || (typed.fit || 0) >= 150) return typed;
  // "dune book 2": the second of the Dune books first, the rest of the search for "dune" after it.
  const place = !knownBook(q) && seriesPlace(spelledOut(q));
  if (place) {
    const all = await search(place.base, 1, lang).catch(() => null), words = wordsOf(place.base).filter((w) => !UNSEARCHABLE.has(w));
    const it = all?.items.find((c) => c.seriesPos === place.n && c.readers >= 40 && words.every((w) => ` ${wordsOf(c.series).join(' ')} `.includes(` ${w} `)));
    if (it) return { ...all, items: [it, ...all.items.filter((c) => c !== it)], corrected: { query: place.base, from: typed.query } };
  }
  const none = !typed.items.length, tried = new Set([norm(q)]);
  let failed = null;
  const said = plainly(q) || (place?.said && !meant(q) ? place.base : null);
  for (const make of [() => said && (meant(said) || said), () => meant(q), () => ((typed.fit || 0) < 15 || thinResults(typed.items) ? respell(q) : null), () => (none && rules ? rules(q) : null)]) {
    const fix = make();
    if (!fix || tried.has(norm(fix))) continue;
    tried.add(norm(fix));
    const again = await search(fix, 1, lang).catch((e) => { failed = e; return null; });
    if (!again?.items.length || !((none && again.fit > 0) || ((again.fit || 0) >= ((typed.fit || 0) < 5 ? 40 : 150) && again.fit >= (typed.own >= 3 ? 100 : 10) * (typed.fit || 0)))) continue;
    const seen = new Set(again.items.flatMap((c) => [c.id, ...(c.also || [])])), words = wordsOf(q);
    const fits = typed.items.filter((c) => { const all = ` ${wordsOf(`${c.title} ${c.workTitle || ''} ${c.authors.join(' ')}`).join(' ')} `; return !seen.has(c.id) && words.every((w) => all.includes(` ${w} `)); });
    return { ...again, items: [...again.items, ...fits], corrected: { query: fix, from: typed.query } };
  }
  // "Try again", not "Nothing found": what it means wasn't answered.
  if (none && failed) throw failed;
  return typed;
}

// ---------- Google Books, when Open Library is down ----------
// Its books carry ids "gb-<volume id>": details() and the copy search (books.js) take them like a work id.
const GOOGLE = () => process.env.GOOGLE_BOOKS_API || 'https://www.googleapis.com/books/v1/volumes';
export const isGoogleId = (id) => /^gb-[\w-]{6,24}$/.test(String(id || ''));
export function googleCard(v) {
  const i = v?.volumeInfo || {};
  if (!v?.id || !i.title) return null;
  const img = i.imageLinks?.thumbnail || i.imageLinks?.smallThumbnail || null;
  const rating = Number(i.averageRating);
  return {
    id: `gb-${v.id}`, title: titleCase(String(i.title).replace(/\s+/g, ' ').trim().slice(0, 300)), workTitle: null,
    authors: (Array.isArray(i.authors) ? i.authors : []).map(String).filter(Boolean).slice(0, 4).map(uninvert), authorKeys: [],
    year: Number(String(i.publishedDate || '').slice(0, 4)) || null,
    cover_url: img ? img.replace(/^http:/, 'https:').replace(/&edge=curl/, '') : null,
    rating: Number.isFinite(rating) && rating > 0 ? Math.round(rating * 10) / 10 : null, ratings: Number(i.ratingsCount) || 0,
    readers: 0, pages: Number(i.pageCount) || null, series: null, seriesKey: null, seriesPos: null,
  };
}
async function googleJson(u) {
  const key = process.env.GOOGLE_BOOKS_KEY;
  if (!key) return null;
  u.searchParams.set('key', key);
  const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw fail(502, `Google Books answered ${r.status}.`);
  return r.json();
}
export async function googleSearch(query, page = 1, lang = 'any') {
  const u = new URL(GOOGLE());
  u.search = new URLSearchParams({ q: query, printType: 'books', orderBy: 'relevance', maxResults: '40', startIndex: String((page - 1) * 40) }).toString();
  if (LANGS[lang]) u.searchParams.set('langRestrict', LANGS[lang]);
  const d = await googleJson(u);
  if (!d) return null;
  const items = withCovers((d.items || []).map(googleCard).filter(Boolean)).filter((c) => !/\b(summary|study guide|sparknotes|cliffsnotes|workbook)\b/i.test(c.title));
  return { query, page, items, more: (d.totalItems || 0) > page * 40, via: 'google' };
}
async function googleDetails(id) {
  const d = await googleJson(new URL(`${GOOGLE()}/${encodeURIComponent(id.slice(3))}`));
  const card = d && googleCard(d);
  if (!card) throw fail(404, 'That book isn’t in the catalogue.');
  const i = d.volumeInfo || {};
  const about = String(i.description || '').replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
  const subjects = [...new Set((i.categories || []).flatMap((c) => String(c).split(/\s*\/\s*/)).filter((x) => x && x.length < 40 && !/^general$/i.test(x)))].slice(0, 8);
  return { ...card, pieces: titlePieces(card.title), description: about, subjects, seriesBooks: [] };
}

// ---------- one book ----------

// Open Library blurbs are Markdown, some quoted from Wikipedia: "From [wikipedia](https://…):", "[1](https://…)" and
// "\[2\]" footnote marks, "(Russian: Преступлéние…; IPA: \[…\])". Plain text, without those.
export const cleanBlurb = (s) => String(s || '').replace(/\(\[source\]\[\d+\]\)|\[\d+\]: \S+/g, '').replace(/-{5,}[\s\S]*$/, '').replace(/\r\n?/g, '\n')
  .replace(/^\s*from \[?wikipedia\]?(?:\([^)]*\))?\s*:?\s*/i, '')
  .replace(/\[\d+\]\([^)]*\)|\\\[\d+\\\]|\[\d+\]/g, '')
  .replace(/\s*\([^()]*\bIPA:[^()]*\)/g, '')
  .replace(/\[([^\]]+)\]\((?:https?:)?[^)\s]*\)/g, '$1')
  .replace(/\\([[\]*_])/g, '$1')
  // Library-catalogue summaries: '"From the #1 … self-defense"--' twice, the second a cut of the first.
  .split(/\n\s*\n/).map((p) => p.trim().replace(/^"([\s\S]+)"\s*--\s*$/, '$1').replace(/ {2,}/g, '\n\n').trim())
  .filter(function (p) { const k = p.slice(0, 80); return p && ![...this].some((q) => q.includes(k)) && this.add(p); }, new Set())
  .join('\n\n').trim().slice(0, 6000);
async function work(id) {
  if (!/^OL\d{1,12}W$/.test(String(id))) throw fail(400, 'That isn’t an Open Library book.');
  return cached(`work|${id}`, 24 * HOUR, () => getJson(`${urls().base}/works/${id}.json`));
}
// The writer of a work as book sources spell them: Open Library lists every spelling it has met (Dostoevsky has 170:
// "Фёдор Достоевский", "Fiódor Dostoievski", "Fyodor Dostoyevsky"…) and the year they died. A copy search needs the
// common Latin one (Project Gutenberg says "Dostoyevsky, Fyodor"), and a reprint's work ("White Nights / Bobock",
// 2016) is still a classic when its writer died in 1881.
export async function writer(id) {
  if (isGoogleId(id)) return null;
  const w = await work(id);
  const key = String(w.authors?.[0]?.author?.key || '').match(/OL\d{1,12}A$/)?.[0];
  return key ? spellings(key) : null;
}
// A library catalogue's "Dahl, Roald." → "Roald Dahl": surname-first names counted the given name as the surname, and
// the card showed the inverted one (12-17). "King, Jr." and "Smith, 1902-" style tails are left as they are.
export function uninvert(n) {
  const m = String(n || '').match(/^([^,]{2,40}),\s*([^,]{2,40})$/);
  if (!m || /\d/.test(m[2]) || /^(?:jr|sr|ii|iii|iv|phd|md|esq|ed|eds|editor|trans|translator)\b/i.test(m[2])) return n;
  const given = m[2].trim().replace(/(\p{L}{2,})\.$/u, '$1'); // "Roald." loses the catalogue's full stop, "J. R. R." keeps its initials
  return `${given} ${m[1].trim()}`;
}
// What Wikidata calls a writer ("Russian novelist and short story writer (1821–1881)").
const WRITER = /\b(?:writer|novelist|author|poet|playwright|dramatist|essayist|philosopher|journalist|historian|screenwriter|scholar)\b/i;
const latin = (n) => /^[\p{Script=Latin}\s.,'’-]+$/u.test(n) && /\p{L}{3}/u.test(n);
// One Open Library writer: the name English readers know, every Latin spelling of it, and the year they died.
// The name is Wikidata's English label ("Fyodor Dostoyevsky": Open Library's commonest spelling can be Spanish,
// "Fiodor Dostoievski"), as long as it shares the surname of Open Library's spellings; else Open Library's own name
// when it's Latin ("Plato", where the list mostly says "Platon"); else the commonest Latin spelling.
function spellings(key, { low = false } = {}) {
  return cached(`writer|${key}`, 24 * HOUR, async () => {
    const a = await cached(`author|${key}`, 24 * HOUR, () => getJson(`${urls().base}/authors/${key}.json`, 30000, { low }));
    const all = [a.name, a.personal_name, ...(Array.isArray(a.alternate_names) ? a.alternate_names : [])].filter((n) => typeof n === 'string')
      .map((n) => uninvert(n.replace(/\s+/g, ' ').trim())).filter((n) => n.length < 80);
    const lastOf = (n) => norm(n).split(' ').pop() || '';
    const count = (keyOf) => { const c = new Map(); for (const n of all.filter(latin)) { const k = keyOf(n); if (k.length > 2) c.set(k, (c.get(k) || 0) + 1); } return c; };
    const surname = [...count(lastOf)].sort((x, y) => y[1] - x[1])[0]?.[0] || '';
    const sameSurname = (n) => !surname || lastOf(n).slice(0, 4) === surname.slice(0, 4);
    // Only spellings of that surname (the list also holds relatives and stray merges, kept out unless they share it).
    const names = [...new Set(all.filter((n) => latin(n) && sameSurname(n)))].slice(0, 60);
    const common = [...count((n) => (lastOf(n) === surname ? norm(n) : ''))].filter(([n]) => n.split(' ').length > 1).sort((x, y) => y[1] - x[1])[0]?.[0];
    const died = Number(String(a.death_date || '').match(/\b(\d{3,4})\b/)?.[1]) || null;
    const own = a.name && latin(a.name) && sameSurname(a.name) ? a.name.replace(/\s+/g, ' ').trim() : null;
    const qid = String(a.remote_ids?.wikidata || '').match(/^Q\d{1,12}$/)?.[0];
    // Wikidata not answering (it rate-limits: 429) fails the lookup, so it's asked again later rather than the
    // fallback spelling kept for a month ("Fiodor Dostoievski", ebi 12-16).
    const en = qid ? await englishLabel(qid) : '';
    let english = en && latin(en) && en.length < 80 && sameSurname(en) ? en : null;
    // No Wikidata link (Open Library has duplicate records: Dostoyevsky is also "Fiodor Dostoievski" and "Fyodor
    // Dostoevsky", ebi 12-16): Wikidata's search for the name, its first writer sharing the surname.
    const ask = own || (common ? all.find((n) => norm(n) === common) || common : '');
    if (!english && ask) {
      const hits = await getJson(`https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(ask)}&language=en&uselang=en&type=item&limit=7&format=json`, 15000)
        .then((d) => d?.search || []);
      const hit = hits.find((h) => WRITER.test(String(h.description || '')) && typeof h.label === 'string' && latin(h.label) && h.label.length < 80 && sameSurname(h.label));
      if (hit) english = hit.label.replace(/\s+/g, ' ').trim();
    }
    return { name: english || own || (common ? all.find((n) => norm(n) === common) || common : a.name || null), names: english ? [...new Set([english, ...names])] : names, died };
  });
}

// Wikidata English labels, up to 50 to a request: one request per writer got Lilin rate-limited at a front page's worth.
const labelWait = new Map(); // qid → [{ ok, no }]
let labelTimer = null;
function englishLabel(qid) {
  return new Promise((ok, no) => {
    if (!labelWait.has(qid)) labelWait.set(qid, []);
    labelWait.get(qid).push({ ok, no });
    if (labelWait.size >= 50) flushLabels(); else labelTimer ||= setTimeout(flushLabels, 200);
  });
}
async function flushLabels() {
  clearTimeout(labelTimer); labelTimer = null;
  const batch = [...labelWait].slice(0, 50);
  for (const [q] of batch) labelWait.delete(q);
  if (labelWait.size) labelTimer = setTimeout(flushLabels, 200);
  try {
    const d = await getJson(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${batch.map(([q]) => q).join('|')}&props=labels&languages=en&format=json`, 20000);
    if (!d?.entities) throw new Error('no entities');
    for (const [q, ws] of batch) { const v = String(d.entities[q]?.labels?.en?.value || '').replace(/\s+/g, ' ').trim(); ws.forEach((w) => w.ok(v)); }
  } catch (e) { for (const [, ws] of batch) ws.forEach((w) => w.no(e)); }
}

// Writers' English names by Open Library author key, kept in the database (30 days; a miss for a day): a search hit
// says whatever its edition said ("Fiódor Dostoievski", "Фёдор Достоевский"), the card says "Fyodor Dostoyevsky".
// Keys carry the lookup's version ("v4|OL22242A"): a better lookup asks every writer again.
const NAME_TTL = 30 * 24 * HOUR;
let namesReady = false;
function namesDb() {
  const d = database();
  if (!namesReady) { d.exec('CREATE TABLE IF NOT EXISTS book_writers (key TEXT PRIMARY KEY, name TEXT, at INTEGER NOT NULL)'); namesReady = true; }
  return d;
}
const known = new Map(); // key → { name, at }
const asking = new Map(); // key → promise
const queue = [];
let running = 0;
function knownName(key) {
  let hit = known.get(key);
  if (!hit) {
    try { const r = namesDb().prepare('SELECT name, at FROM book_writers WHERE key = ?').get(`v4|${key}`); if (r) known.set(key, hit = { name: r.name, at: r.at }); } catch { /* no database: Open Library's spelling */ }
  }
  return hit && Date.now() - hit.at < (hit.name ? NAME_TTL : 24 * HOUR) ? hit : null;
}
function lookUp(key) {
  if (asking.has(key)) return asking.get(key);
  const p = new Promise((done) => { queue.push({ key, done }); pump(); });
  asking.set(key, p);
  return p;
}
function pump() {
  // A few at a time: a front page has a hundred writers, and Open Library asks for gentle use.
  while (running < 8 && queue.length) {
    const { key, done } = queue.shift();
    running++;
    spellings(key, { low: true }).then((w) => w?.name || null, () => undefined).then((name) => {
      if (name !== undefined) {
        known.set(key, { name, at: Date.now() });
        try { namesDb().prepare('INSERT INTO book_writers (key, name, at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET name = excluded.name, at = excluded.at')
          .run(`v4|${key}`, name, Date.now()); } catch { /* kept in memory */ }
      }
      asking.delete(key); running--; done(); pump();
    });
  }
}
// Every card in a page (lists, rows, a book and its series) with its writers' English names. Names not looked up yet
// are asked for, and the page waits for them up to waitMs; the rest show as Open Library spelled them until next time.
export async function named(data, waitMs = 2500) {
  const cardsIn = [];
  const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { if (Array.isArray(v.authorKeys)) cardsIn.push(v); Object.values(v).forEach(walk); } };
  walk(data);
  const keys = [...new Set(cardsIn.flatMap((c) => c.authorKeys.filter(Boolean)))];
  const missing = keys.filter((k) => !knownName(k));
  if (missing.length) {
    let timer;
    await Promise.race([Promise.all(missing.map(lookUp)), new Promise((r) => { timer = setTimeout(r, waitMs); })]);
    clearTimeout(timer);
  }
  const swap = (v) => {
    if (Array.isArray(v)) return v.map(swap);
    if (!v || typeof v !== 'object') return v;
    const out = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)]));
    if (Array.isArray(v.authorKeys) && Array.isArray(v.authors)) {
      out.authors = [...new Set(v.authors.map((a, i) => (v.authorKeys[i] && knownName(v.authorKeys[i])?.name) || a))];
    }
    return out;
  };
  return swap(data);
}
// A catalogue book to hunt copies for, with its writer's usual spelling first and every other spelling to match, and
// no reprint year past the writer's death.
export function withWriter(book, wr) {
  if (!wr) return book;
  const authors = [...new Set([wr.name, ...(book.authors || []), ...wr.names].filter(Boolean))];
  const year = wr.died && book.year && book.year > wr.died + 1 ? wr.died : book.year;
  return { ...book, authors, year };
}
const blurb = async (id) => { const w = await work(id); return englishBlurb(cleanBlurb(typeof w.description === 'string' ? w.description : w.description?.value)); };
// Open Library keeps one blurb per work, in whatever language its editor wrote: The Stranger's is French. Reading in
// English (or any language), a blurb stays only when most of its words are English; else none, which the book sheet
// handles (and a file's own blurb wins in the library).
export function englishBlurb(s) {
  const words = String(s || '').replace(/\*|_/g, '').split(/[^\p{L}']+/u).map((w) => w.replace(/^'+|'+$/g, '')).filter((w) => w.length > 1);
  if (words.length < 6) return s || '';
  const known = words.filter((w) => !/[^\x00-\x7F]/.test(w) && englishWord(w.replace(/'s$/i, ''))).length;
  return known / words.length >= 0.6 ? s : '';
}

// Open Library piles every library's subjects onto a work: Rich Dad Poor Dad carries "Finanzas personales",
// "Huishoudingen" and "Investissements" next to "Personal Finance"; How to Win Friends has "Succe  s." (an accent that
// fell off), "Ren ji guan xi" (pinyin) and "Bf637.s8 c37 1998" (a shelf mark). Reading in English (or any language),
// a tag stays only when its words are English: every word checked against SCOWL's English word list
// (src/english-words.txt), except capitalised names after the first word ("Middle Earth", "Trinidad and Tobago").
let english = null;
const englishWords = () => english || (english = new Set(fs.readFileSync(new URL('./english-words.txt', import.meta.url), 'utf8').split(/\r?\n/)
  .filter(Boolean).concat(['lgbt', 'lgbtq', 'ebook', 'ebooks', 'worldbuilding', 'webcomic', 'webcomics', 'romcom', 'manhwa', 'manhua',
    'nonfiction', 'bestseller', 'bestsellers', 'thoughtcrime', 'ya', 'sci', 'fi', 'scifi'])));
// In the list, but in a subject they're Spanish, French or pinyin.
// Little words that make a title German, Dutch, Spanish, Italian, Portuguese, Swedish, wherever they stand in it.
const FOREIGN = /(?:^|\s)(?:der|das|und|zur|zum|een|het|los|las|une|och|della|dei|uma|que|som|heter|yang|dan|de la|de los|en el)(?=\s|$)/;
const NOT_ENGLISH = new Set(['y', 'la', 'el', 'al', 'mil', 'fa', 'xi', 'gong', 'tong', 'le', 'les', 'et', 'du', 'des']);
function englishWord(w) {
  const l = w.toLowerCase(), dict = englishWords();
  if (NOT_ENGLISH.has(l) || (l.length < 2 && l !== 'a')) return false;
  // "English fiction": proper adjectives are in the list capitalised.
  return dict.has(l) || dict.has(w) || [l.replace(/ies$/, 'y'), l.replace(/(s|x|z|ch|sh)es$/, '$1'), l.replace(/s$/, '')].some((x) => x !== l && dict.has(x));
}
export function englishSubject(s) {
  if (/[^\x00-\x7F]/.test(s) || /\blanguage(?: materials)?$/i.test(s)) return false;
  const words = s.replace(/'s\b/g, '').split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (!words.some((w) => /[a-z]{2}/i.test(w))) return false;
  const cap = (w) => /^[A-Z][a-z]/.test(w);
  return words.every((w, i) => {
    if (/\d/.test(w)) return /^\d+$/.test(w); // years yes, shelf marks no
    if (i > 0 && (cap(w) || /^[A-Z]$/.test(w))) return true; // a name, "Plan B"
    if (i === 0 && cap(w) && cap(words[1] || '')) return true; // "Frodo Baggins"
    return englishWord(w);
  });
}

// Open Library tags some translations English: Never Let Me Go's "English" edition was "Nunca me abandones", The
// Alchemist's "Alchemik" (and its work title is "O Alquimista"). A copy search for those finds nothing English. In
// English, a title must read as English: else the work's title, else the commonest English title among its editions.
export function englishTitle(t) {
  const parts = String(t || '').split(/\s+\/\s+|\s*=\s*/).filter(Boolean);
  return parts.length > 0 && !FOREIGN.test(String(t)) && !/[^\p{Script=Latin}\P{L}]/u.test(String(t)) && parts.every((p) => {
    const words = p.replace(/'s\b/g, '').split(/[^A-Za-z0-9\u00C0-\u024F]+/).filter((x) => /\p{L}/u.test(x));
    if (!words.length) return /^[\d\s.,:-]+$/.test(p) && /\d/.test(p); // "1984"
    if (words.some((x) => /[^\x00-\x7F]/.test(x))) return false;
    const english = words.filter((x) => englishWord(x)).length; // names count, but one real English word is needed
    if (words[0] === 'Die' && words[1] && !englishWord(words[1])) return false; // "Die Verwandlung", not "Die Trying"
    const ok = words.filter((x, i) => englishWord(x) || (i > 0 && /^[A-Z][a-z]/.test(x))).length;
    return english > 0 && ok / words.length >= 0.5 && !NOT_ENGLISH.has(words[0].toLowerCase());
  });
}
async function englishTitles(id, card) {
  if (englishTitle(card.title)) return {};
  const tidy = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (card.workTitle && englishTitle(card.workTitle)) return { title: card.workTitle, workTitle: null };
  const eds = await cached(`editions|${id}`, 24 * HOUR, () => getJson(`${urls().base}/works/${id}/editions.json?limit=100`)).catch(() => null);
  const count = new Map();
  for (const e of eds?.entries || []) {
    const langs = (e.languages || []).map((l) => String(l?.key || ''));
    const t = tidy(e.title);
    if (langs.includes('/languages/eng') && englishTitle(t)) count.set(t, (count.get(t) || 0) + 1);
  }
  const [best, times] = [...count].sort((x, y) => y[1] - x[1])[0] || [];
  // A made-up word that most English editions carry is the title ("Outlander", not its first name "Cross Stitch").
  const bare = (t) => bareTitle(wordsOf(t.replace(/\s*[:(].*$/, '')).join(' ')), mine = bare(card.title);
  const own = (eds?.entries || []).filter((e) => (e.languages || []).some((l) => l?.key === '/languages/eng') && bare(tidy(e.title)) === mine).length;
  if (own >= (times || 0)) return {};
  return best ? { title: best, workTitle: card.workTitle || card.title } : {};
}

// A book in full: blurb, genres, and the rest of its series in order.
// In a reading language: that edition's title and cover (the work's own when it has none in that language).
export function details(id, lang = 'any') {
  if (isGoogleId(id)) return cached(`details|${id}`, 24 * HOUR, () => googleDetails(String(id)));
  return cached(`details|${id}|${lang}`, 24 * HOUR, async () => {
    const [w, hit] = await Promise.all([work(id), searchDocs({ q: `key:/works/${id}`, limit: 1 }, lang).then((d) => cards(d.docs)[0] || null)
      .then((c) => c || (lang !== 'any' ? searchDocs({ q: `key:/works/${id}`, limit: 1 }).then((d) => cards(d.docs)[0] || null) : null))]);
    const { covers } = urls();
    const card = hit || toCard({ key: id, title: w.title, cover_i: (w.covers || []).find((c) => c > 0) }, covers);
    if (!card) throw fail(404, 'Open Library doesn’t have that book.');
    if (lang === 'eng' || lang === 'any') Object.assign(card, await englishTitles(id, card));
    card.title = titleCase(card.title); // (an English edition's title can be as lower-case as the work's)
    // Open Library files some writers under their own script ("Фёдор Достоевский"): in English, the usual Latin spelling.
    if ((lang === 'eng' || lang === 'any') && card.authors[0] && !/\p{Script=Latin}/u.test(card.authors[0])) {
      const wr = await writer(id).catch(() => null);
      if (wr?.name) card.authors = [wr.name, ...card.authors.slice(1)];
    }
    const subjects = (Array.isArray(w.subjects) ? w.subjects : []).filter((s) => typeof s === 'string' && s.length < 40 && !/[:=]|^(?:nyt|new york times|fiction, general|open library|reader recommended|translations into|juvenile audience|accessible book|protected daisy|in library|large type|specimens)|staff picks?$|darstellung|books for young adults/i.test(s))
      .filter((s) => (lang !== 'any' && lang !== 'eng') || englishSubject(s))
      // "Finance, personal" is "Personal Finance" again: one of each set of words.
      .filter(function (s) { const k = s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).sort().join(' '); return !this.has(k) && this.add(k); }, new Set()).slice(0, 8);
    let series = [];
    if (card.seriesKey) {
      const d = await searchDocs({ q: `series_key:${card.seriesKey}`, limit: 40 }, lang).catch(() => null);
      series = withCovers(cards(d?.docs)).filter((c) => c.seriesPos != null).sort((a, b) => a.seriesPos - b.seriesPos);
      if (series.length < 2 && lang !== 'any') {
        const e = await searchDocs({ q: `series_key:${card.seriesKey}`, limit: 40 }).catch(() => null);
        series = withCovers(cards(e?.docs)).filter((c) => c.seriesPos != null).sort((a, b) => a.seriesPos - b.seriesPos);
      }
    }
    const about = cleanBlurb(typeof w.description === 'string' ? w.description : w.description?.value);
    // The works it holds, from the work's own title too (in English the card can say only "White Nights").
    // …or from the edition the work first came out as ("White Nights / Bobock", Penguin 2016; the work says "White Nights").
    const first = card.year ? await cached(`editions|${id}`, 24 * HOUR, () => getJson(`${urls().base}/works/${id}/editions.json?limit=100`))
      .then((d) => (d?.entries || []).filter((e) => Number(String(e.publish_date || '').match(/\b\d{4}\b/)?.[0]) === card.year)
        // …in the language read: a Spanish "Eso / It" isn't It holding two works (12-17: every copy of It was refused for
        // not having "Eso" in it).
        .filter((e) => !(e.languages || []).length || (e.languages || []).some((l) => String(l?.key || '') === `/languages/${lang === 'any' ? 'eng' : lang}`))
        .map((e) => e.title)).catch(() => []) : [];
    const pieces = [w.title, card.title, card.workTitle, ...first].map(titlePieces).find((x) => x.length) || [];
    return { ...card, pieces, description: lang === 'any' || lang === 'eng' ? englishBlurb(about) : about, subjects, seriesBooks: series };
  });
}

// The works these ISBNs belong to (a downloaded file's own ISBNs): [{ id, title, authors }]. [] when unknown.
export function worksOfIsbns(isbns) {
  const list = [...new Set((isbns || []).filter((i) => /^(97[89]\d{10}|\d{9}[\dX])$/.test(i)))].slice(0, 6);
  if (!list.length) return Promise.resolve([]);
  return cached(`isbn|${list.join(',')}`, 24 * HOUR, async () => {
    const d = await searchDocs({ q: list.map((i) => `isbn:${i}`).join(' OR '), limit: 5 });
    return (d.docs || []).map((x) => ({ id: workId(x.key), title: String(x.title || ''), authors: (x.author_name || []).map(String) })).filter((w) => w.id);
  });
}

// For a file in the library: the Open Library work it most likely is (cover, rating, series). null when unsure.
export async function lookup(title, author = '') {
  const t = String(title || '').replace(/[():"[\]]/g, ' ').trim();
  if (!t) return null;
  const a = String(author || '').replace(/[():"[\]]/g, ' ').trim();
  const d = await searchDocs({ q: [`title:(${t})`, a && `author:(${a})`].filter(Boolean).join(' '), limit: 5 }, 'any', { low: true }); // the library's ratings: background
  const list = cards(rankHits(d.docs || [], t));
  return list.find((c) => norm(c.title) === norm(t)) || list.find((c) => norm(c.title).startsWith(norm(t)) || norm(t).startsWith(norm(c.title))) || null;
}

// Every edition Open Library knows of a book, oldest first, for its original cover (book-art.js): [{ title, at, isbns,
// langs, format }]. Background work; throws while Open Library is down.
export async function editionsOf(title, author = '') {
  const q = [`title:"${title.replace(/"/g, ' ')}"`, author && `author:"${author.replace(/"/g, ' ')}"`].filter(Boolean).join(' ');
  const found = await searchDocs({ q, limit: 5 }, 'any', { low: true });
  const card = cards(rankHits(found.docs || [], title)).find((c) => coreTitle(c.title) === coreTitle(title)) || await lookup(title, author);
  if (!card) return [];
  const d = await getJson(`${urls().base}/works/${card.id}/editions.json?limit=300`, 30000, { low: true });
  // A bare year sorts after that year's full dates: those are the ones known to be first.
  const when = (v) => { const y = String(v || '').match(/\b(1[5-9]|20)\d\d\b/)?.[0]; return y ? (/^\s*\d{4}\s*$/.test(v) ? 0 : Date.parse(v)) || Date.UTC(y, 11, 31) : Infinity; };
  return (d?.entries || []).map((e) => ({ title: String(e.title || ''), at: when(e.publish_date), isbns: [...(e.isbn_10 || []), ...(e.isbn_13 || [])].map(String),
    langs: (e.languages || []).map((l) => String(l?.key || '').split('/').pop()), format: String(e.physical_format || '') })).sort((a, b) => (a.at === b.at ? 0 : a.at - b.at));
}

// ---------- matching a copy from the book source ----------

// "The Fellowship of the Ring: Being the First Part…" → "fellowship of the ring"
export const coreTitle = (s) => norm(String(s || '').split(/[:([\]]|\s[-–—]\s/)[0]).replace(/^(the|a|an) /, '');
// The works a title names, when it names several: "White Nights / Bobok" (Penguin's two-story edition), "White nights ;
// A gentle creature ; The dream of a ridiculous man". [] for one work ("Either/Or" has no spaces round its slash).
export const piecesOf = (book) => (book?.pieces?.length ? book.pieces : titlePieces(book?.title));
export function titlePieces(title) {
  // ("Frankenstein; or, The Modern Prometheus" is one book with a second name, not two)
  const parts = String(title || '').replace(/[;,:]\s*or\b[,:]?\s.*$/i, '').split(/\s+\/\s+|\s*;\s*/).map((t) => coreTitle(t)).filter((t) => t.length > 1);
  return parts.length > 1 ? [...new Set(parts)] : [];
}
// "… and Other Stories": a collection around the book. Only for a card that says so itself (ebi 12-16: the White
// Nights cards all got Garnett's White Nights and Other Stories, Bobok's too).
export const OTHER_PIECES = /\bother (?:stories|tales|writings|works|essays|poems|novellas|short stories|pieces)\b/;
// Whether text holds a title: its words in a row, or a one-word title spelt one letter off ("Bobock" on Open
// Library, "Bobok" in the book).
export function textHolds(text, piece) {
  const t = ` ${norm(text)} `;
  if (t.includes(` ${piece} `)) return true;
  if (piece.includes(' ') || piece.length < 5) return false;
  const near = (a, b) => {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0; while (i < a.length && a[i] === b[i]) i++;
    return a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1);
  };
  return new Set(t.split(' ')).has(piece) || [...new Set(t.split(' '))].some((w) => w.length >= 4 && near(w, piece));
}
// Words in a copy's title (beyond the book's own) that mark something other than the book itself.
const BUNDLE = /\b(complete|collected|collection|omnibus|novels|works|trilogy|quartet|box ?set|boxed|bundle|books? \d+ ?(?:-|–|to|and) ?\d+)\b/;
const ADAPTED_SERIES = /\b(illustrated classics|graphic|manga|comics?|bookworms|readers|graded|level \d|easy|young|junior|kids|children s|abridged|adapted|retold|study|notes|guides?|summary)\b/;
const NOT_THE_BOOK = /\b(thesaurus|vocabulary|webster s|issues? \d+|comics?|graphic novel|sample|excerpts?|extract|preview|teaser|free chapters?|summary|study|guide|analysis|sparknotes|cliffsnotes|workbook|teaching|unit|puzzle|abridged|adapted|retold|graphic|parody|annotated|companion|critical|essays?|notes|reader|journal|plays?|remade|remake|sequel|review|lessons?|quiz|unofficial)\b/;
const ROLE_WORDS = new Set(['author', 'ed', 'eds', 'editor', 'by', 'mrs', 'mr', 'ms', 'dr', 'sir', 'trans', 'translator', 'review', 'illustrator']);
// How well a copy's author list names one of the book's authors: 0 same person (surname plus a matching given name
// or initial), 1 surname only ("Mrs. Shelley"), 2 nothing listed, -1 someone else ("Marly Shelley" for Mary Shelley).
function authorFit(copyAuthors, bookAuthors) {
  const people = (bookAuthors || []).map((a) => norm(a).split(' ').filter(Boolean)).filter((t) => t.length && t[t.length - 1].length > 1)
    .map((t) => ({ surname: t[t.length - 1], given: t.slice(0, -1) }));
  const pieces = (copyAuthors || []).flatMap((a) => String(a || '').split(/;|&|\band\b/)).map((p) => norm(p).split(' ').filter(Boolean)).filter((t) => t.length);
  if (!people.length || !pieces.length) return 2;
  let best = -1;
  for (const toks of pieces) {
    for (const { surname, given } of people) {
      if (!toks.includes(surname)) continue;
      const other = toks.filter((t) => t !== surname && !ROLE_WORDS.has(t));
      if (!other.length || !given.length) { best = Math.max(best, 1); continue; }
      const same = other.some((t) => given.some((g) => g === t || (t.length === 1 && g[0] === t) || (g.length === 1 && t[0] === g)));
      if (same) return 0;
    }
  }
  return best;
}
// A book source's search results for a catalogue book, best first: same title (subtitles aside), the same author
// (not just a shared surname), not a study guide or spin-off, EPUB before PDF before text. k: lower is better;
// under 10 is a clean EPUB of the book itself.
// isbnSays: copy id → 'same' | 'other' (isbnVerdicts: what the copy's listed ISBNs say). An ISBN of this very book
// outranks every guess from names (Wells's Penguin copies list his pen name "Reginald Bliss" first); one of another
// book rules the copy out.
export function rankCopies(results, book, isbnSays = null) {
  const wants = [book.title, book.workTitle].map(coreTitle).filter(Boolean);
  if (!wants.length) return [];
  const own = new Set(norm(`${book.title || ''} ${book.workTitle || ''}`).split(' '));
  const rank = { epub: 0, pdf: 1, txt: 2 };
  const out = [];
  (results || []).forEach((r, i) => {
    if (!r?.download_url) return;
    const said = isbnSays?.get(r.id);
    if (said === 'other') return;
    if (said === 'same') {
      // The book for sure; a plain edition still beats an annotated one or a bundle ("The Annotated Lolita").
      const words = norm(r.title).split(' ').filter((t) => !own.has(t)).join(' ');
      // …and one led by its writer beats one led by a reference publisher ("ICON Reference; Plato").
      const people = (r.authors || []).flatMap((a) => String(a || '').split(/;|&|\band\b/)).filter((p) => norm(p).trim());
      const led = people.length < 2 || authorFit([people[0]], book.authors) >= 0;
      const extraK = (NOT_THE_BOOK.test(words) ? 300 : 0) + (/^(?:and|with|plus)\b/.test(words) || BUNDLE.test(words) ? 500 : 0) + (led ? 0 : 300);
      out.push({ r, k: (rank[r.format] ?? 3) * 200 + extraK + Math.min(i, 9) / 10 - 1, isbn: true });
      return;
    }
    const got = coreTitle(r.title);
    if (!got) return;
    const exact = wants.includes(got);
    if (!exact && !wants.some((want) => want.length >= 5 && (got.startsWith(`${want} `) || got === `${want}s`))) return;
    const by = authorFit(r.authors, book.authors);
    if (by < 0) return; // a different writer with the same surname
    if (by === 2 && (book.authors || []).length && !exact) return; // no author to check: only the exact title will do
    if (!exact && by !== 0) return; // a longer title ("Frankenstein Remade") needs the right author for sure
    const extra = norm(r.title).split(' ').filter((t) => !own.has(t)).join(' ');
    if (OTHER_PIECES.test(norm(r.title)) && !OTHER_PIECES.test(norm(`${book.title || ''} ${book.workTitle || ''}`))) return;
    // Other people named before the writer ("Nussbaum; Gleason; Goldsmith; Orwell" on "Nineteen Eighty-Four: Orwell
    // and Our Future") make it a book about the book: never with a subtitle, last resort without one.
    const people = (r.authors || []).flatMap((a) => String(a || '').split(/;|&|\band\b/)).filter((p) => norm(p).trim());
    const led = people.length < 2 || authorFit([people[0]], book.authors) >= 0;
    if (!led && extra) return;
    // The series a copy belongs to can give an adaptation away: "Saddleback Illustrated Classics", "Oxford Bookworms".
    // A subtitle that names the book again is a book around it ("Dune: Tales of Dune", "X: The Story Behind X").
    const sub = norm(String(r.title || '').split(/[:([\]]|\s[-–—]\s/).slice(1).join(' '));
    const around = wants.some((w) => (` ${sub} `).includes(` ${w} `));
    const off = NOT_THE_BOOK.test(extra) || !led || around || ADAPTED_SERIES.test(norm(r.series || '')) ? 1 : 0;
    // Several books in one ("Animal Farm and 1984", "The Complete Novels"): it has the book, but only when nothing
    // else does.
    const bundle = /^(?:and|with|plus)\b/.test(extra) || BUNDLE.test(extra) ? 1 : 0;
    // EPUB first even over a tidier title: "The Stranger Vintage International (1989)" as an EPUB beats a "The
    // Stranger" PDF, which has to be converted and loses its chapters doing it.
    // A card naming several works: a copy naming them all first (the file check still wants every one inside).
    const pieces = piecesOf(book);
    const allNamed = pieces.length > 1 && pieces.every((pc) => textHolds(r.title, pc));
    out.push({ r, k: off * 10000 + (by === 1 ? 1000 : by === 2 ? 2000 : 0) + (allNamed ? 0 : bundle * 500) + (rank[r.format] ?? 3) * 200 + (exact || allNamed ? 0 : 100) + (pieces.length > 1 && !allNamed ? 50 : 0) + Math.min(i, 9) / 10 });
  });
  return out.sort((a, b) => a.k - b.k);
}
export const pickCopy = (results, book, isbnSays = null) => rankCopies(results, book, isbnSays)[0]?.r || null;
// What the listed ISBNs of a search's copies say about each: Map(copy id → 'same' | 'other'). Only copies whose title
// has something to do with the book are looked up (a handful of Open Library searches, cached for a day).
export async function isbnVerdicts(results, book, { lookup = worksOfIsbns, max = 10 } = {}) {
  const wants = [book.title, book.workTitle].map(coreTitle).filter(Boolean);
  const out = new Map();
  const todo = (results || []).filter((r) => r?.isbns?.length && r.download_url && wants.some((w) => { const g = coreTitle(r.title); return g && (g.includes(w) || w.includes(g)); })).slice(0, max);
  await Promise.all(todo.map(async (r) => {
    const works = await lookup(r.isbns).catch(() => []);
    if (!works.length) return;
    // Open Library keeps duplicate works of one book: the same title (not a longer one: "Animal Farm and 1984" is a
    // bundle) by the same writer counts as this book.
    const same = works.some((w) => w.id === book.id || (wants.includes(coreTitle(w.title)) && fileIsBook({ title: w.title, authors: w.authors }, book)));
    out.set(r.id, same ? 'same' : 'other');
  }));
  return out;
}
// The second look, at the downloaded file itself: its own title and authors (EPUB OPF, PDF info) must be this book.
// A search listing can lie or be thin ("Nineteen eighty-four: Orwell and our future" listed Orwell among the essayists;
// the file said "On Nineteen Eighty-Four" by Nussbaum, Gleason, Goldsmith). The file must name the writer when it
// names anyone, and either carry the title or have the writer first; a study guide or companion title never passes.
// Nothing inside the file to go on: the listing's checks stand.
export function fileIsBook(meta, book) {
  const authors = (meta?.authors || []).map((a) => String(a || '').trim()).filter(Boolean);
  const title = String(meta?.title || '').trim();
  if (!title && !authors.length) return true;
  const wants = [book.title, book.workTitle].map(coreTitle).filter(Boolean);
  const got = coreTitle(title);
  const titleOk = Boolean(got) && wants.some((w) => got === w || (w.length >= 5 && got.startsWith(`${w} `)));
  const own = new Set(norm(`${book.title || ''} ${book.workTitle || ''}`).split(' '));
  const writers = (book.authors || []).flatMap((a) => [a, ...norm(a).split(' ').filter((t) => t.length > 1)]);
  const extra = norm(title).split(' ').filter((t) => t && !own.has(t) && !writers.includes(t)).join(' ');
  if (title && NOT_THE_BOOK.test(extra.replace(/\bannotated\b/g, ''))) return false;
  if (!(book.authors || []).length) return titleOk || !title;
  if (!authors.length) return titleOk;
  // Someone else: out, unless the title is right and the names are written in another script (Роулинг for Rowling).
  if (authorFit(authors, book.authors) < 0) return titleOk && !authors.some((a) => /[a-z]/i.test(a));
  const people = authors.flatMap((a) => String(a).split(/;|&|\band\b/)).filter((x) => norm(x));
  return titleOk || authorFit([people[0]], book.authors) >= 0;
}

// Discover can use the spelling on the card while the writer queue finishes.
export const namedHome = data => named(data, 150);
// The front page and its writers' names, ready before the first visitor.
export function warm() { completeHome('eng').then((d) => named(d, 120000)).catch(() => {}); }
export function clearCache() { cache.clear(); }
