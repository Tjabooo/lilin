// Comic descriptions and titles as people read them. Sources hand over Markdown, HTML, link lists, other names,
// trackers, broken UTF-8 and the odd non-English text; the series sheet and the front page show only the story.
// Pure functions (no DOM): the page and the tests use the same code.

// Headings that start a block of extras, not story: "**Links:**", "Associated Name(s):", "##### Official translations".
const EXTRAS = /^(?:(?:alt(?:ernative|ernate)?|other|associated|english|native|romaji|japanese|korean|chinese)[ \t]+(?:name|title)s?(?:[ \t]*\(s\))?|also known as|aka)[ \t]*:|^(?:alt(?:ernative|ernate)?[ \t]+(?:official[ \t]+)?raws?|links?|tracker\(?s?\)?|trackers?|official(?:[ \t]+[\w.]+){0,3}|original(?:[ \t]+[\w.]+){0,2}|raws?|buy(?:[ \t]+\w+){0,3}|purchase(?:[ \t]+\w+){0,3}|where to (?:read|buy)|read (?:it )?(?:here|on|at)\b[^:\n]{0,20}|(?:also )?(?:available|published) (?:on|at|in)\b[^:\n]{0,20}|(?:artist|author|creator)'?s?[ \t]+(?:pixiv|twitter|x|instagram|tumblr|patreon|website|site|links?|socials?)|(?:pixiv|twitter|instagram|patreon|website)|sources?|status|serialized in|serialization|magazine|publisher|volumes|chapters)\b[^:\n]{0,20}:/i;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', ouml: 'ö', uuml: 'ü', auml: 'ä', times: '×', star: '☆' };
export const decodeEntities = (s) => String(s || '').replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, e) => {
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all; }
  return ENTITIES[e.toLowerCase()] ?? all;
});

// UTF-8 read as Latin-1 ("â€œThree mealsâ€\x9d", "cafÃ©"): turned back into what was written. Text without those
// marks is left exactly as it is.
const MOJIBAKE = /Ã[\x80-\xBF]|â€[\x80-\xBF™œ\x9D˜¦“”‹›•–—]|Â[\xA0-\xBF]/;
const CP1252 = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f };
export function fixMojibake(s) {
  s = String(s || '');
  if (!MOJIBAKE.test(s)) return s;
  // Runs of Latin-1/CP1252 characters that decode as UTF-8 are swapped back; anything else stays.
  return s.replace(/[À-ÿ\u0080-¿€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]{2,}/g, (run) => {
    const bytes = [];
    for (const ch of run) { const c = ch.codePointAt(0); const b = c < 0x100 ? c : CP1252[ch]; if (b == null) return run; bytes.push(b); }
    try { const out = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)); return out; } catch { return run; }
  });
}

// Real HTML (<br>, <i>, <p class="x">) goes; Korean-style title marks stay ("the studio that brought you <Solo Leveling>").
const TAGS = 'a|abbr|b|big|blockquote|br|center|cite|code|del|div|em|font|h[1-6]|hr|i|img|ins|li|mark|ol|p|pre|q|s|small|span|strike|strong|sub|sup|table|tbody|td|th|tr|u|ul';
const stripHtml = (s) => s
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(new RegExp(`</?(?:p|div|li|h[1-6]|blockquote|tr)(?:\\s[^<>]*)?>`, 'gi'), '\n')
  .replace(new RegExp(`</?(?:${TAGS})(?:\\s[^<>]*)?\\/?>`, 'gi'), '');

// One line that is only links, link names or web addresses ("[Official](…), [Tapas](…)", "https://cmoa.jp/…"),
// or a "Name: link" line ("Artist's pixiv: https://…").
const URL = /(?:https?:\/\/|www\.)\S+/gi;
const linkOnly = (l) => {
  const had = /\]\(|https?:\/\/|www\./i.test(l);
  if (!had) return false;
  const rest = l.replace(/!?\[[^\]]*\]\((?:[^()]|\([^)]*\))*\)/g, ' ').replace(URL, ' ').replace(/^[^:\n]{0,40}:/, ' ').replace(/[\s,|/•·–—-]+/g, '');
  return rest.length < 3;
};

// The same paragraph twice (sources paste the blurb, then the blurb again): shown once.
const dedupe = (text) => {
  const seen = new Set();
  return text.split('\n').filter((p) => { const k = p.replace(/\W+/g, '').toLowerCase(); if (k.length < 30) return true; if (seen.has(k)) return false; seen.add(k); return true; }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
};

// Plain story text from a source's description: no Markdown, HTML, link lists, other names or trackers.
export function plainDesc(t) {
  let s = fixMojibake(decodeEntities(stripHtml(String(t || '').replace(/\r\n?/g, '\n'))))
    .replace(/[​-‍⁠﻿­]/g, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/ /g, ' ')
    .replace(/\\([^\w\s])/g, '$1')
    .replace(/!\[[^\]]*\]\((?:[^()]|\([^)]*\))*\)/g, ''); // pictures (often inside a link: "[![](logo) Pixiv](…)")
  // MangaDex puts links, shops and other names under a rule ("___"): that part goes when it's that kind of part.
  s = s.replace(/\n[ \t]*(?:[-*_][ \t]*){3,}\n[\s\S]*$/, (tail) => (/official|raw|buy|links?|alternative|associated|tracker|https?:\/\//i.test(tail) ? '' : tail));
  const out = [];
  let skipping = false;
  for (const raw of s.split('\n')) {
    const l = raw.replace(/^[ \t]*#{1,6}[ \t]+/, '').trim();
    const bare = l.replace(/^[*_]+|[*_]+$/g, '').replace(/^[*_]+([^*_]+?)[*_]+\s*:/, '$1:').replace(/\*\*|__/g, '').trim();
    if (!l) { if (skipping) skipping = false; out.push(''); continue; }
    if (EXTRAS.test(bare)) { skipping = true; continue; } // the heading, and its list under it
    if (skipping && (/^[-*•+][ \t]/.test(l) || linkOnly(l))) continue;
    skipping = false;
    if (/^(?:[-*_][ \t]*){3,}$/.test(l)) continue; // a rule
    if (linkOnly(l)) continue;
    if (/^(?:alt\w*[ \t]+)?(?:official[ \t]+)?raws?\b/i.test(bare) && /\]\(|https?:\/\//i.test(l)) continue; // "Alternative Official Raw - [Twitter](…)"
    if (l.length < 160 && /\b(?:the|these|those|our) links?\b/i.test(l)) continue; // "Please don't mess with the links" (they're gone)
    out.push(raw);
  }
  s = out.join('\n')
    .replace(/!?\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g, (_, label) => (/^(?:https?:\/\/|www\.)/i.test(label.trim()) ? '' : label))
    .replace(URL, '')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])\*([^*\n]+?)\*(?=[\s).,!?:;]|$)/gm, '$1$2')
    .replace(/(^|[\s(])_([^_\n]+?)_(?=[\s).,!?:;]|$)/gm, '$1$2')
    .replace(/\*{2,}|_{2,}/g, '')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/^.*(?:\]\(|\[!).*$/gm, '') // what's left of a link a source wrote wrong ("[!\\[](…) Pixiv\\](…")
    .replace(/^\s*from [^\n:]{1,40}:[ \t]*\n/i, '')
    .replace(/\(\s*\)/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  // "[From the studio of The Archmage Returns…]" / "[By the Studio that brought you <Copying Skills…>" before the story:
  // an advert for other series, not this one's story.
  s = s.replace(/^[ \t]*\[[ \t]*(?:by|from)\b[^\]\n]{0,240}?(?:\]|>(?=[ \t]+\p{Lu}))[ \t]*/gimu, '').trim();
  s = dedupe(s);
  return /\p{L}{2}/u.test(s) ? s : ''; // "..." or "-" alone is no description
}

// Text written mostly in another script (Korean, Japanese, Chinese…), or a common non-English language in Latin
// letters: not shown as the description (the reader can't use it, and it reads as a mistake).
const OTHER = /\b(?:el|los|las|una|que|por|para|con|pero|não|uma|você|ele|ela|mas|com|seu|sua|após|então|muito|em|um|se|les|des|une|est|dans|avec|pour|qui|yang|dan|untuk|dengan|ini|itu|tidak|der|die|das|und|ist|nicht|mit|sie|của|và|là|không|się|nie|jest|że|bir|ve|için|ile)\b/gi;
const EN = /\b(?:the|and|of|to|is|in|a|his|her|he|she|with|that|for|but|was|who|on|their|they|it|as|by|from)\b/gi;
export function isEnglish(text) {
  const t = String(text || '');
  const letters = t.replace(/[^\p{L}]/gu, '');
  const other = letters.replace(/\p{Script=Latin}/gu, '').length;
  if (letters.length && other / letters.length > 0.3) return false;
  if (letters.length < 30) return true;
  const o = (t.match(OTHER) || []).length, e = (t.match(EN) || []).length;
  return !(o >= 4 && o > e * 1.5);
}

// Which language a non-English text is in, as a code for the "Description in …" label: by script first (Hangul is
// Korean, kana Japanese, other Han Chinese…), then by the little words of the common Latin-letter languages.
// null = English (or too short to tell); 'other' = not English, but not one we can name.
const LATIN_LANGS = {
  es: /\b(?:el|los|las|una|que|por|para|con|pero|del|como|está|ella|sus)\b/gi,
  pt: /\b(?:não|uma|você|ele|ela|mas|com|seu|sua|após|então|muito|do|da|em|um)\b/gi,
  fr: /\b(?:les|des|une|est|dans|avec|pour|qui|sur|pas|ses|aux|du|au)\b/gi,
  id: /\b(?:yang|dan|untuk|dengan|ini|itu|tidak|dia|ke|dari|akan|pada)\b/gi,
  de: /\b(?:der|die|das|und|ist|nicht|mit|sie|ein|eine|auf|sich|den)\b/gi,
  vi: /\b(?:của|và|là|không|một|những|người|cô|anh|trong)\b/gi,
  pl: /\b(?:się|nie|jest|że|na|jak|ale|jego|jej|ich)\b/gi,
  tr: /\b(?:bir|ve|için|ile|bu|onu|ama|gibi|olan|çok)\b/gi,
};
export function languageOf(text) {
  const t = String(text || '');
  if (isEnglish(t)) return null;
  const count = (re) => (t.match(re) || []).length;
  const scripts = [['ko', /\p{Script=Hangul}/gu], ['ja', /[\p{Script=Hiragana}\p{Script=Katakana}]/gu], ['zh', /\p{Script=Han}/gu], ['ru', /\p{Script=Cyrillic}/gu],
    ['th', /\p{Script=Thai}/gu], ['ar', /\p{Script=Arabic}/gu]];
  const letters = t.replace(/[^\p{L}]/gu, '').length || 1;
  for (const [code, re] of scripts) if (count(re) / letters > 0.15) return code === 'zh' && count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) ? 'ja' : code;
  const best = Object.entries(LATIN_LANGS).map(([code, re]) => [code, count(re)]).sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 3 ? best[0] : 'other';
}

// Some sources start the description with their own rating and year ("★★★★☆ 8.4 (7)", "2012"): those go
// next to the cover instead, and the description starts with the story. A rating from fewer than three votes is
// dropped (one person's 1 ★ isn't a score).
export function descMeta(raw) {
  const out = { score: null, votes: null, year: null, text: '', foreign: '', lang: null };
  const lines = plainDesc(raw).split('\n');
  while (lines.length) {
    const l = lines[0].trim();
    let m;
    if (!l) lines.shift();
    else if ((m = l.match(/^[★☆✩✭✬\s]*(\d{1,2}(?:[.,]\d{1,2})?)\s*(?:\/\s*10)?\s*(?:\((\d[\d,]*)\))?$/)) && /[★☆✩✭✬]/.test(l)) { out.score = m[1].replace(',', '.'); out.votes = m[2] ? Number(m[2].replace(/,/g, '')) : null; lines.shift(); }
    else if (/^(?:19|20)\d\d$/.test(l)) { out.year = l; lines.shift(); }
    // "Rank: #13 • Rating: 9.67 • Bookmarks: 58.1K" (Asura): the rating and year are kept, the rest goes.
    else if (/^(?:[\w ]{2,20}:\s*[^•|:]{1,24}(?:\s*[•|]\s*|$)){2,}$/.test(l) && /\b(?:rating|score|rank|year|released)\s*:/i.test(l)) {
      for (const [, k, v] of l.matchAll(/([\w ]{2,20}):\s*([^•|]+)/g)) {
        const n = v.trim();
        if (/^(?:rating|score)$/i.test(k.trim()) && /^\d{1,2}(?:[.,]\d+)?$/.test(n)) out.score ??= n.replace(',', '.');
        if (/^(?:year|released|release year)$/i.test(k.trim()) && /^(?:19|20)\d\d$/.test(n)) out.year ??= n;
      }
      lines.shift();
    }
    else break;
  }
  if (out.votes != null && out.votes < 3) out.score = out.votes = null;
  const n = Number(out.score);
  if (!(n > 0 && n <= 10)) out.score = null;
  out.text = lines.join('\n').replace(/^\s*from [^\n:]{1,40}:[ \t]*\n/i, '').trim();
  // Paragraph by paragraph: an English blurb with a Russian copy under it keeps the English part.
  const paras = out.text.split(/\n{2,}/);
  const en = paras.filter((p) => isEnglish(p));
  out.text = en.length && isEnglish(en.join('\n\n')) ? en.join('\n\n') : '';
  // No English at all: the original stays at hand (the page shows it with "Description in Korean" when nothing better
  // is found), as does its language.
  if (!out.text && paras.join('').trim()) { out.foreign = paras.join('\n\n'); out.lang = languageOf(out.foreign) || 'other'; }
  return out;
}

// A score as people read it: one decimal (8.2, 9.0), nothing for missing, zero or off-scale ones. AniList's 0-100
// scores and 5-star scores are turned into tens by whoever reads them; this only guards the last step.
export function scoreText(x) {
  const n = Number(x);
  return x == null || x === '' || !Number.isFinite(n) || n <= 0 || n > 10 ? null : n.toFixed(1);
}
