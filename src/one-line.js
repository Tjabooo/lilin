// One line (the TV app): pick a film by one sentence from it, no poster and no title. The lines come from the quote
// index (quote-search.js). A bad line would kill it, so most of a film's lines are turned down: only the first third
// (nothing later is given away), a whole sentence or two by one person, and no names, numbers, songs, signs or swearing.
export const LEAST_WORDS = 6;
export const MOST_WORDS = 18;
const OPENING_MS = 2 * 60_000; // logos, narration over titles, "Previously on"
const PER_FILM = 24; // a film's best lines; one of them is picked at random
const ENDS = /[.!?]["”’»]?$/;
const RUDE = /\b(?:f+u+c+k\w*|motherf\w*|s+h+i+t+\w*|bullshit|bitch\w*|cunt\w*|cock\w*|dick\w*|puss(?:y|ies)|ass(?:es|hole\w*)?|arse\w*|bastard\w*|whore\w*|slut\w*|fag\w*|nigg\w*|retard\w*|rap(?:e|ed|ist|ing)|sex\w*|porn\w*|tits?|boobs?|piss\w*|jerk(?:ed|ing)? off|suicide|fan|fitta\w*|kuk\w*|hora\w*|jävl\w*|jävel\w*|skit\w*|knull\w*|bög\w*|våldt\w*)\b/iu;
const CREDIT = /\b(?:subtitl\w*|caption\w*|sync(?:ed)?|translat\w*|undertext\w*|översätt\w*|www|http|com|opensubtitles|previously on)\b/iu;
// Words that say nothing about a film: a line of only these is dull ("I don't know what you want me to do").
const PLAIN = new Set(('about after again always anything because been before being could does doing done dont down even ever every from gonna going gotta have hasnt havent here hers himself just know knew like little look looking made make maybe more much need never nothing okay only other over people please really right said same shall should some something somebody someone still sure take talk tell than thank thanks that thats their them then there theres these they thing things think this those told very wait want wanted wasnt well were what whats when where which while whos will wont with without work would wouldnt yeah your youre yours '
  + 'alla allt andra behöver bara bort borde dessa detta dig din ditt efter eller finns från förut göra gjorde hade hans henne honom inget ingenting inte igen kanske kommer kunde känner litet mycket måste mina mitt nej några något någon någonting också okej redan sedan själv ska skulle säga säger tack till tror vara varför varit veta vill ville vilja verkligen').split(' '));

const wordsOf = (s) => String(s).match(/[\p{L}\p{M}]+(?:[’'][\p{L}]+)*/gu) || [];
const lower = (s) => s.toLowerCase().replace(/[’']/g, '');
const starts = (s) => String(s).split(/(?<=[.!?…]["”’»]?)\s+/u); // sentences

// What a film's lines say about its words: the ones written with a small letter somewhere (so they aren't names), and
// the ones with a capital in the middle of a sentence (so they are).
export function vocabulary(cues) {
  const small = new Set(), names = new Set();
  for (const c of cues) {
    for (const part of String(c.text).split('\n')) {
      for (const sentence of starts(part.replace(/^[\s\-–—"“]+/, ''))) {
        wordsOf(sentence).forEach((w, i) => {
          if (/^\p{Ll}/u.test(w)) small.add(lower(w));
          else if (i > 0 && !/^I(?:[’']|$)/.test(w)) names.add(lower(w));
        });
      }
    }
  }
  return { small, names };
}

// How good a line is on its own: 0 = not that one.
export function lineScore(cue, { before = null, after = null, small, names, title = [] }) {
  const raw = String(cue.text);
  if (/[[\](){}♪♫#*_<>/\\|:;&@\d"“”«»]|\.\.|…|--|–|—/u.test(raw) || /^\s*[-‐]/m.test(raw)) return 0;
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!/^\p{Lu}/u.test(text) || !ENDS.test(text) || RUDE.test(text) || CREDIT.test(text)) return 0;
  // A sentence begun in the line before, or gone on with in the next one, is half a sentence.
  if (before && cue.start - before.end < 1500 && !/[.!?\])♪]["”’»]?\s*$/u.test(before.text)) return 0;
  if (after && after.start - cue.end < 1500 && /^[\s"“]*(?:\p{Ll}|…|\.\.)/u.test(after.text)) return 0;
  const said = wordsOf(text);
  if (said.length < LEAST_WORDS || said.length > MOST_WORDS) return 0;
  const sentences = starts(text).map(wordsOf).filter((w) => w.length);
  if (sentences.length > 2 || sentences.some((w) => w.length < 3)) return 0;
  const own = new Set(title.map(lower).filter((w) => w.length > 3));
  for (const s of sentences) {
    for (const [i, w] of s.entries()) {
      const l = lower(w), capital = /^\p{Lu}/u.test(w), me = /^I(?:[’']|$)/.test(w);
      if (own.has(l) || (names.has(l) && !small.has(l))) return 0;
      if (capital && !me && (i > 0 || !small.has(l))) return 0; // a name, or a word seen nowhere else with a small letter
      if (w.length > 1 && w === w.toUpperCase()) return 0; // shouted, or a sign
    }
  }
  const telling = new Set(said.map(lower).filter((w) => w.length >= 5 && !PLAIN.has(w)));
  if (telling.size < 2) return 0;
  return telling.size + Math.min(said.length, 12) / 6 + (/\b(?:I|you|jag|du|we|vi|my|your|min|din)\b/iu.test(text) ? 1 : 0) + (text.endsWith('?') ? -0.5 : 0);
}

// A film's best lines, best first. cues: [{ start, end (ms), text }], sorted.
export function goodLines(cues, title = '') {
  if (!cues?.length) return [];
  const until = cues[cues.length - 1].end / 3, vocab = vocabulary(cues), own = wordsOf(title), out = [];
  for (let i = 0; i < cues.length && cues[i].start <= until; i++) {
    if (cues[i].start < OPENING_MS) continue;
    const score = lineScore(cues[i], { before: cues[i - 1], after: cues[i + 1], ...vocab, title: own });
    if (score) out.push({ text: cues[i].text.replace(/\s+/g, ' ').trim(), at: cues[i].start / 1000, score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, PER_FILM);
}

// lines(key, langs): { lang, id, cues } of one video in the first of those languages it has, or null.
export function createOneLine({ lines, rand = Math.random, keep = 400 }) {
  const known = new Map(); // `${key}|${lang}|${id}` -> its good lines
  const pick = (list) => list[Math.floor(rand() * list.length)];
  function of(film, langs) {
    for (const key of film.keys) {
      const src = lines.source(key, langs);
      if (!src) continue;
      const k = `${key}|${src.lang}|${src.id}`;
      let good = known.get(k);
      if (!good) {
        good = goodLines(lines.cues(src), film.title);
        if (known.size >= keep) known.delete(known.keys().next().value);
        known.set(k, good);
      }
      if (good.length) return { lang: src.lang, good };
    }
    return null;
  }
  // films: [{ id, keys, title, … }], the ones this person may be shown. not: ids that came up already.
  return function next(films, { langs = ['en'], not = new Set() } = {}) {
    return from(films.filter((f) => !not.has(f.id)), langs) || from([...films], langs); // been through all of them: round again
  };
  function from(pool, langs) {
    // Most films may have no subtitles saved beside them: looked through to the end, that's only a lookup each.
    while (pool.length) {
      const film = pick(pool);
      pool = pool.filter((f) => f !== film);
      const found = of(film, langs);
      if (found) return { film, lang: found.lang, line: pick(found.good).text };
    }
    return null;
  }
}

const SEEN_SECONDS = 1200; // twenty minutes counts as having seen it, as in Pick together
// The films in a library view this person hasn't seen, one entry per film with every copy's key.
export function unseenFilms(view, db, userId, { skip = new Set(), keep = () => true } = {}) {
  const gone = new Set(skip);
  for (const r of db.prepare('SELECT title_key AS key, SUM(seconds) AS seconds, MAX(finished) AS finished FROM watch_log WHERE user_id = ? AND title_key IS NOT NULL GROUP BY title_key').all(userId)) {
    if (r.finished || r.seconds >= SEEN_SECONDS) gone.add(r.key);
  }
  for (const r of db.prepare('SELECT title_key AS key FROM ratings WHERE user_id = ?').all(userId)) gone.add(r.key);
  const films = new Map();
  for (const it of [...(view?.items || []), ...(view?.server || [])]) {
    const id = Number(it.tmdbId);
    if (it.season != null || it.show || !it.mediaKey || !Number.isSafeInteger(id) || id <= 0 || gone.has(`movie:${id}`) || !keep(it)) continue;
    const f = films.get(id) || { id, keys: [], title: it.filmTitle || it.title || '', year: it.year || null, poster: it.poster || null, backdrop: it.backdrop || null };
    f.keys.push(it.mediaKey);
    films.set(id, f);
  }
  return [...films.values()];
}
