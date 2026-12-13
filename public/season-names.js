// A season's own name from TMDB ("Fourth Stage", "Murder House"), when it says more than its number.
// TMDB numbers Initial D's Fourth Stage as season 3 (Third Stage is a film), so "S03" alone misleads;
// labels then read "Fourth Stage E08". Names that only repeat the number ("Season 3", "Series 3",
// "Part 2", "13") or are too long for a label give null, and the label stays "S03 E08".
const ONLY_NUMBER = /^(?:season|series|part|book|volume|vol\.?|chapter|cour|saison|staffel|säsong)?\s*0*\d+$/i;

export function seasonTitle(name) {
  const s = String(name || '').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 28 || ONLY_NUMBER.test(s) || /^specials?$/i.test(s)) return null;
  return s;
}
