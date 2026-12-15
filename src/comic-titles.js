// Comic titles as people read them (ebi 12-15): "My Wife Is from a thousand Years ago" gets its capitals back, and
// an AniList series with no English title shows an English synonym instead of romanized Korean/Japanese
// ("Hugyejaneun Moreugetgo Healing-ina Haryeomnida" → "To Hell with Being Heir, I'm going to Heal").

// Little words that stay lower case inside a title.
const SMALL = new Set(['a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'of', 'on', 'in', 'to', 'at', 'by', 'from', 'with', 'as', 'vs', 'via', 'per', 'into', 'onto', 'upon',
  // romanized Japanese particles stay lower case too ("Majutsu wo Kiwamete Tabi ni Deta")
  'no', 'wo', 'ni', 'wa', 'de', 'ga', 'e', 'ka', 'mo', 'ya']);
const word = /^([("'“‘]*)([a-z])(.*)$/;

// Fixes a title that is mostly in title case but has a few lower-case words. Leaves stylised titles
// ("orange", "fly me to the moon", "WIND BREAKER") alone.
export function niceTitle(t) {
  const s = String(t || '').trim();
  if (!s) return s;
  const words = s.split(/\s+/);
  const big = words.filter((w, i) => i === 0 || !SMALL.has(w.toLowerCase()));
  const lettered = big.filter((w) => /^[("'“‘]*[A-Za-z]/.test(w));
  const caps = lettered.filter((w) => /^[("'“‘]*[A-Z]/.test(w)).length;
  const lows = lettered.length - caps;
  if (!lows || caps < 2 || caps < lettered.length * 0.6) return s;
  return words.map((w, i) => {
    if (i > 0 && SMALL.has(w.toLowerCase())) return w;
    return w.replace(word, (_, pre, c, rest) => pre + c.toUpperCase() + rest);
  }).join(' ');
}

// How English a title reads: how many of its words are common English words. Particles that are also Japanese
// ("no", "to", "ni", "wo", "de", "wa") don't count.
const ENGLISH = new Set(('the a an of in on with and is are was my me i i\'m i\'ll i\'ve you your for from be being been who how when what why '
  + 'this that it it\'s at as by not don\'t can\'t won\'t just going get got his her he she they their we our become became love life world '
  + 'hero king queen prince princess return returns returned level girl boy villain villainess lady knight god kill killer dungeon reborn '
  + 'regressed reincarnated after before back again only one all every never about into out over under his became heir healing focus '
  + 'goodnight night good bad little big new last first best dark black white red blue beast monster witch house home war star moon '
  + 'sun sky blood ghost game player darling dress up down mind relax character webtoon son daughter wife husband man woman days years time story tale school academy demon dragon sword master').split(' '));
const wordsOf = (t) => String(t || '').toLowerCase().replace(/[^a-z' ]+/g, ' ').split(/\s+/).filter(Boolean);
// share of the words that are English (romanized Korean borrows the odd one: "Healing-ina Haryeomnida")
const englishness = (t) => { const w = wordsOf(t); return w.length ? w.filter((x) => ENGLISH.has(x)).length / w.length : 0; };
const latin = (t) => t && /^[\x20-\x7e’‘–—×]+$/.test(t);

// The title to show for an AniList series: English, else an English-reading synonym, else the romanized one.
export function alTitle(m) {
  const en = m.title?.english, ro = m.title?.romaji || '';
  if (en) return niceTitle(en);
  if (englishness(ro) >= 0.34) return niceTitle(ro);
  const syn = (m.synonyms || []).filter(latin).find((s) => englishness(s) >= 0.25);
  return niceTitle(syn || ro);
}
