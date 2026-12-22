// Another source's copy standing in for one that doesn't answer (ebi 12-22: Orange, MangaFire broken): is it really
// the same series, and which of its chapters is the same chapter. Pure helpers; the fetching is in manga.js.
// Being wrong is worse than failing (four different series are called "Orange"), so the writer has to match.

import { matchKey, volOf, restartsPerVolume } from './manga.js';

// "TAKANO Ichigo", "Ichigo Takano" and "Takano, Ichigo" are one person; long vowels are spelled every which way.
const nameKey = (n) => String(n || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ'’]/g, '').split(/[^a-z0-9]+/).filter(Boolean)
  .map((w) => w.replace(/ou|oo/g, 'o').replace(/uu/g, 'u')).sort().join('');
const people = (m) => new Set([m?.author, m?.artist].flatMap((x) => String(x || '').split(/[,;/&、]|\band\b/)).map(nameKey)
  .filter((k) => k.length > 2 && !['unknown', 'various', 'updating'].includes(k)));

// true: a writer or artist in common; false: both named, nobody in common; null: one of them doesn't say.
export function sameWriter(a, b) {
  const x = people(a), y = people(b);
  if (!x.size || !y.size) return null;
  return [...x].some((k) => y.has(k));
}

// Weeb Central tells same-named series apart by the writer: "Orange (TAKANO Ichigo)" → "Orange". Only when what's in
// the brackets is the writer; "(Official Colored)" is a different edition and stays.
export function bareTitle(m, other = null) {
  const t = String(m?.title || '');
  const cut = t.match(/^(.+?)\s*\(([^()]+)\)\s*$/);
  if (!cut) return t;
  const inside = { author: cut[2] };
  return sameWriter(inside, m) || (other && sameWriter(inside, other)) ? cut[1] : t;
}
export const sameTitle = (a, b) => matchKey(bareTitle(a, b)) === matchKey(bareTitle(b, a));

// Some copies are whole volumes ("Volume 5"; NANA on Weeb Central is 21 of them): never the same thing as chapter 5.
const wholeVolume = (c) => /^\s*vol(?:ume)?\.?\s*\d+(?:\.\d+)?\s*(?:$|[-–:(])/i.test(c?.name || '') && !/\b(?:ch(?:ap(?:ter)?)?|ep(?:isode)?)\b\.?\s*\d/i.test(c.name);

// The chapter in another copy's list that is this chapter: the same number, and the same volume when either copy
// starts its numbering again each volume. null when there's no telling (a Oneshot, an Extra).
export function twinOf(chapter, chapters, perVolume = false) {
  const n = chapter?.chapterNumber;
  if (!Number.isFinite(n) || n < 0) return null;
  const same = chapters.filter((c) => c.chapterNumber === n && wholeVolume(c) === wholeVolume(chapter));
  if (perVolume) {
    const v = volOf(chapter.name);
    const exact = v == null ? [] : same.filter((c) => volOf(c.name) === v);
    return exact.length === 1 ? exact[0] : null;
  }
  return same[0] || null;
}

// Copies best first: the ones with the most of the series, those about level in the house's source order.
export function rankCopies(copies) {
  const most = Math.max(0, ...copies.map((c) => c.n));
  const level = (c) => (c.n >= most * 0.9 ? 0 : 1);
  return copies.slice().sort((a, b) => level(a) - level(b) || (level(a) ? b.n - a.n : 0) || a.order - b.order || b.n - a.n);
}

// The chapters of a working copy that come after everything the series' own source has listed. Nothing when the two
// don't number the same way (its last chapters aren't in the copy, or the copy goes far beyond), when either starts
// again each volume, or when the series has ended.
export function newerIn(own, copy, { ended = false } = {}) {
  const num = (c) => (Number.isFinite(c.chapterNumber) && c.chapterNumber >= 0 ? c.chapterNumber : null);
  const mine = own.map(num).filter((n) => n != null).sort((a, b) => a - b);
  if (ended || !mine.length || restartsPerVolume(own) || restartsPerVolume(copy)) return [];
  const volumes = own.filter(wholeVolume).length > own.length / 2;
  copy = copy.filter((c) => wholeVolume(c) === volumes);
  const has = new Set(copy.map(num));
  const last = mine.filter(Number.isInteger).slice(-10);
  if (last.length && last.filter((n) => has.has(n)).length < last.length * 0.7) return [];
  const newer = copy.filter((c) => num(c) != null && num(c) > mine[mine.length - 1]);
  return newer.length > Math.max(30, mine.length * 0.25) ? [] : newer;
}

// A source's chapter list with the borrowed ones (rows of manga_borrowed) in number order, and the ones the source
// has by now itself: { chapters, settled: [{ row, native }] }. The group says where a borrowed one is from.
export function mergeBorrowed(list, rows) {
  const chapters = list.slice(), settled = [];
  for (const row of rows) {
    const native = list.find((c) => c.chapterNumber === row.number);
    if (native) { settled.push({ row, native: native.id }); continue; }
    let i = chapters.length;
    while (i > 0 && chapters[i - 1].chapterNumber > row.number) i--;
    chapters.splice(i, 0, { id: row.id, name: row.name, chapterNumber: row.number, uploadDate: row.date, scanlator: row.source, sourceOrder: null, isDownloaded: false, mangaId: row.manga_id });
  }
  return { chapters, settled };
}
