// Another source's copy standing in for one that doesn't answer (ebi 12-22: Orange, MangaFire broken): is it really
// the same series, and which of its chapters is the same chapter. Pure helpers; the fetching is in manga.js.
// Being wrong is worse than failing (four different series are called "Orange"), so the writer has to match.

import { matchKey, volOf } from './manga.js';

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

// The chapter in another copy's list that is this chapter: the same number, and the same volume when either copy
// starts its numbering again each volume. null when there's no telling (a Oneshot, an Extra).
export function twinOf(chapter, chapters, perVolume = false) {
  const n = chapter?.chapterNumber;
  if (!Number.isFinite(n) || n < 0) return null;
  const same = chapters.filter((c) => c.chapterNumber === n);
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
