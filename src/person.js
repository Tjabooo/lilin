// An actor's page in the TV app (/api/person/:id): a short description and what else they've been in, from one TMDB
// answer (/person/ID with combined_credits and translations). The TV puts the titles you have first.
const TMDB_IMG = 'https://image.tmdb.org/t/p/';
const MAX_BIO = 270; // about four lines on the TV
const MAX_CREDITS = 40;
// Talk shows, news and award nights: they were a guest there, not in it.
const GUEST_GENRES = new Set([10763, 10767]);
const AS_THEMSELVES = /^\s*(self|himself|herself|themselves|themself|host|guest|presenter)\b/i;
const SHORT_WORDS = /(?:^|[\s(“"])(?:[A-Z]|[A-Z](?:\.[A-Z])+|Jr|Sr|Dr|Mr|Mrs|Ms|St|Mt|No|vs|Lt|Col|Gen|Prof|Inc|Ltd|bl\.a|t\.ex|f)$/;

// Whole sentences. A full stop after an initial or a short word ("K.C. Undercover", "Robert Downey Jr.") ends nothing.
export function sentences(text) {
  const out = [];
  let from = 0;
  for (const m of text.matchAll(/[.!?]["”’)]?\s+(?=["“‘(]?[\p{Lu}\d])/gu)) {
    if (text[m.index] === '.' && SHORT_WORDS.test(text.slice(from, m.index))) continue;
    out.push(text.slice(from, m.index + m[0].length).trim());
    from = m.index + m[0].length;
  }
  if (text.slice(from).trim()) out.push(text.slice(from).trim());
  return out;
}

// TMDB's biography is often a whole Wikipedia article: its first sentences, without "(born September 1, 1996)" (the age
// stands above it) and other asides with dates or pronunciations.
export function shortBio(biography, max = MAX_BIO) {
  const text = String(biography || '')
    .replace(/^\s*(?:Description above )?from Wikipedia,? the free encyclopedia\.?\s*/i, '')
    .replace(/\s*Description above from the Wikipedia article[\s\S]*$/i, '')
    .split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ')
    .replace(/\s*\((?=[^()]*(?:\bborn\b|\bfödd\b|\d{4}|\/|\bpronounced\b))[^()]*\)/gi, '')
    .replace(/\s+([,.;])/g, '$1');
  let out = '';
  for (const s of sentences(text)) {
    if (out.length >= 110 && out.length + 1 + s.length > max) break; // a very short start takes one more, cut by the TV
    out += (out ? ' ' : '') + s;
    if (out.length > max) break; // too long: the TV cuts it where its lines end
  }
  return out;
}

// "30", or "1928–2007" for someone who has died. '' when TMDB doesn't know.
export function ageText(birthday, deathday, now = new Date()) {
  const b = /^(\d{4})-(\d\d)-(\d\d)$/.exec(birthday || '');
  if (deathday) return b ? `${b[1]}–${String(deathday).slice(0, 4)}` : '';
  if (!b) return '';
  const [y, m, d] = b.slice(1).map(Number);
  const before = now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d);
  const age = now.getFullYear() - y - (before ? 1 : 0);
  return age >= 0 && age < 120 ? String(age) : '';
}

const roleName = (c) => String(c.character || '').replace(/\s*\((?:voice|uncredited|archive footage|singing voice|credit only)[^)]*\)/gi, '').trim();

// What they're known for first: how many people have rated a title, less for a bit part or a couple of episodes.
function weight(c) {
  let w = Number(c.vote_count) || 0;
  if (c.media_type === 'tv' && (Number(c.episode_count) || 0) < 4) w *= 0.1;
  if (c.media_type === 'movie' && (Number(c.order) || 0) > 14) w *= 0.3;
  if (/uncredited|archive footage/i.test(c.character || '')) w *= 0.05;
  return w;
}
export function actingCredits(cast, mapTitle) {
  const best = new Map();
  for (const c of cast || []) {
    if (!c?.id || !c.poster_path || c.adult || !['movie', 'tv'].includes(c.media_type)) continue;
    if (AS_THEMSELVES.test(c.character || '') || (c.genre_ids || []).some((g) => GUEST_GENRES.has(g))) continue;
    const key = `${c.media_type}:${c.id}`;
    const had = best.get(key);
    if (!had || weight(c) > weight(had)) best.set(key, c); // two parts in one title: the bigger one
  }
  const order = (list, w) => list.sort((a, b) => w(b) - w(a) || (b.popularity || 0) - (a.popularity || 0));
  // The same part again and again (eight Harry Potter films): two of them up front, the others further along.
  const times = new Map();
  const again = new Set();
  const list = order([...best.values()], weight);
  for (const c of list) {
    const part = roleName(c).split(' / ')[0].toLowerCase();
    if (!part) continue;
    times.set(part, (times.get(part) || 0) + 1);
    if (times.get(part) > 2) again.add(c);
  }
  return order(list, (c) => weight(c) * (again.has(c) ? 0.15 : 1))
    .slice(0, MAX_CREDITS).map((c) => ({ ...mapTitle(c, c.media_type), role: roleName(c) }));
}

export function personPage(d, mapTitle, now = new Date()) {
  // Few biographies are translated: English beats an empty page.
  const english = (d.translations?.translations || []).find((t) => t.iso_639_1 === 'en' && t.data?.biography)?.data.biography;
  return {
    id: d.id,
    name: d.name || '',
    photo: d.profile_path ? `${TMDB_IMG}h632${d.profile_path}` : null,
    work: d.known_for_department || '',
    age: ageText(d.birthday, d.deathday, now),
    from: String(d.place_of_birth || '').replace(/\s+/g, ' ').trim(),
    bio: shortBio(d.biography || english),
    credits: actingCredits(d.combined_credits?.cast, mapTitle),
  };
}
