// Which saved episode comes after this one, for the player for videos saved on the device (kept.js). All it has is what
// keep.js wrote down when the video was saved: its title, "Show S01 E02" (travel.js travelTitle).

export function titleParts(title) {
  const m = /^(.+?)\s+S(\d+)\s?E(\d+)(?:\s+·\s+(.*))?$/.exec(title || '');
  return m ? { name: m[1], season: Number(m[2]), episode: Number(m[3]), ep: [`S${m[2]}`, `E${m[3]}`, m[4]].filter(Boolean).join(' · ') } : { name: title || '', ep: '' };
}

// A saved episode's two lines: the show, and "S01 E04 · Middle Game" under it. null for a film. TMDB's stand-ins for a name
// it doesn't have yet ("Episode 3") say nothing the number doesn't.
export function episodeLines(title, name = '') {
  const at = titleParts(title), two = (n) => String(n).padStart(2, '0');
  if (at.season == null) return null;
  const real = name && !/^(episode|avsnitt) \d+$/i.test(name.trim()) ? name.trim() : '';
  return { show: at.name, number: `S${two(at.season)} E${two(at.episode)}`, name: real };
}

// list: [key, entry] of every saved video. The very next episode (sure: it may start by itself), else the first of the
// next season when nothing later in this season is saved: whether this was the finale isn't known here, so that one
// waits for a tap. A gap inside a season is never jumped over. Saved in two sizes: the one of the same size.
export function nextKept(list, key) {
  const entry = list.find(([k]) => k === key)?.[1], at = titleParts(entry?.title);
  if (at.season == null) return null;
  const show = list.filter(([, v]) => v.done).map(([k, v]) => ({ key: k, entry: v, ...titleParts(v.title) })).filter((x) => x.season != null && x.name === at.name);
  const pick = (season, episode) => show.filter((x) => x.season === season && x.episode === episode)
    .sort((a, b) => Number(b.entry.quality === entry.quality) - Number(a.entry.quality === entry.quality) || (b.entry.size || 0) - (a.entry.size || 0))[0];
  const next = pick(at.season, at.episode + 1);
  if (next) return { ...next, sure: true };
  if (at.season < 1 || show.some((x) => x.season === at.season && x.episode > at.episode)) return null;
  const first = pick(at.season + 1, 1);
  return first ? { ...first, sure: false } : null;
}
