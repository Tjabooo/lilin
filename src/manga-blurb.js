// One kind of description for every comics series, whatever source it's read from (ebi 12-16): AniList's first
// (src/manga.js asks it already for the year and score), then MangaUpdates, then MangaDex for obscure titles.
// The scan source's own text is only the last resort (the browser falls back to it).

const UA = 'Lilin (self-hosted media server)';
const MIN_LEN = 80; // shorter than this is a stub ("A comedy about two ordinary high school boys."), not a description

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

// HTML (AniList) or Markdown (MangaUpdates, MangaDex) → plain paragraphs: the story only. Notes, sources, links,
// official translations, other names and shop lists after it are cut.
export function cleanBlurb(raw) {
  // Some sources escape their Markdown ("\\---", "\\- item", MangaFire): unescaped first so rules and lists are seen.
  let t = String(raw || '').replace(/\r/g, '').replace(/\\([-*_#>`[\]()!+.])/g, '$1')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*/gi, '\n\n').replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&([a-z]+);/gi, (all, n) => ENTITIES[n.toLowerCase()] ?? all)
    .replace(/\s*\(\s*source\s*:[^)\n]*\)/gi, '')          // AniList: "(Source: Yen Press)"
    .replace(/\[\s*written by [^\]\n]*\]/gi, '');           // "[Written by MAL Rewrite]"
  // A rule (---, ___, ***) and everything under it: MangaDex keeps links and shops there.
  t = t.replace(/\n[ \t]*(?:[-*_][ \t]*){3,}(?:\n[\s\S]*)?$/, '');
  const out = [];
  for (const line of t.split('\n')) {
    const l = line.replace(/\*\*|__/g, '').trim().replace(/^[*_]+|[*_]+$/g, '').trim();
    // The bookkeeping after the story starts with a label: stop there.
    if (out.some(Boolean) && /^(?:notes?|source|links?|official\b[^:]{0,30}|original\b[^:]{0,30}|alt(?:ernative|ernate)?\b[^:]{0,20}|associated\b[^:]{0,20}|other (?:names?|titles?)|raws?|buy\b[^:]{0,20}|where to read|read (?:it )?(?:here|on)\b[^:]{0,20}|also known as|disclaimer|warning|content warning)\s*:/i.test(l)) break;
    if (/^(?:source|from [^:]{1,40})\s*:?\s*$/i.test(l)) continue;
    // A line of only links ("[Original Manhua](https://…)", "AC.QQ | Bilibili")
    if (l && !l.replace(/!?\[[^\]]*\]\((?:[^()]|\([^)]*\))*\)|https?:\/\/\S+|[,|•·\-*\s/]/g, '').length) continue;
    if (/^\[?(?:original|official)\s+(?:webtoon|webcomic|manhua|manhwa|manga|novel|work|series)\]?(?:\(.*\))?:?$/i.test(l)) continue;
    out.push(line
      .replace(/!?\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g, '$1')   // [text](url) → text
      .replace(/(\*\*|__)(.*?)\1/g, '$2').replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,!?]|$)/g, '$1$2')
      .replace(/https?:\/\/\S+/g, '').replace(/[ \t]+$/, ''));
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
export const goodBlurb = (t) => (t && t.replace(/\s+/g, ' ').length >= MIN_LEN ? t : null);

async function getJson(url, init = {}) {
  const r = await fetch(url, { ...init, headers: { accept: 'application/json', 'user-agent': UA, ...init.headers }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r.json();
}

// MangaUpdates: a search answers with the title that matched (hit_title) and the series' description.
// key(title) is the caller's title key; want is the set of keys that count as the same series.
export async function mangaUpdatesBlurb(names, key, want) {
  for (const q of names) {
    const d = await getJson('https://api.mangaupdates.com/v1/series/search', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ search: q.slice(0, 100), perpage: 10 }),
    });
    for (const r of d.results || []) {
      if (![r.hit_title, r.record?.title].some((t) => t && want.has(key(t)))) continue;
      const text = goodBlurb(cleanBlurb(r.record?.description));
      if (text) return text;
    }
  }
  return null;
}

// Kitsu (ebi 12-17: one more place for an English description before a sheet shows another language): title search,
// only a series whose own names match; its synopsis is English.
export async function kitsuBlurb(names, key, want) {
  for (const q of names) {
    const u = new URL('https://kitsu.io/api/edge/manga');
    u.searchParams.set('filter[text]', q.slice(0, 100));
    u.searchParams.set('page[limit]', '10');
    const d = await getJson(u, { headers: { accept: 'application/vnd.api+json' } });
    for (const r of d.data || []) {
      const a = r.attributes || {};
      const titles = [a.canonicalTitle, ...Object.values(a.titles || {}), ...(a.abbreviatedTitles || [])].filter(Boolean);
      if (!titles.some((t) => want.has(key(t)))) continue;
      const text = goodBlurb(cleanBlurb(a.synopsis || a.description));
      if (text) return text;
    }
  }
  return null;
}

// MangaDex: title search; the English description (no English one = nothing, not another language), and the
// series' other names in Latin letters: AniList and MangaUpdates know "Nanhao And Shangfeng" as "Nan Hao & Shang Feng".
const latin = (t) => /^[\x20-\x7e’‘–—×]+$/.test(t);
export async function mangaDex(names, key, want) {
  for (const q of names) {
    const u = new URL('https://api.mangadex.org/manga');
    u.searchParams.set('title', q.slice(0, 100));
    u.searchParams.set('limit', '10');
    for (const r of ['safe', 'suggestive', 'erotica']) u.searchParams.append('contentRating[]', r);
    const d = await getJson(u);
    for (const m of d.data || []) {
      const a = m.attributes || {};
      const titles = [...Object.values(a.title || {}), ...(a.altTitles || []).flatMap((x) => Object.values(x))].filter(Boolean);
      if (!titles.some((t) => want.has(key(t)))) continue;
      const nfkd = (t) => t.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim();
      return { blurb: goodBlurb(cleanBlurb(a.description?.en)), titles: [...new Set(titles.map(nfkd).filter(latin))] };
    }
  }
  return null;
}
