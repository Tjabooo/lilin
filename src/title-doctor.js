// Title doctor: everything Lilin knows about one title's files, on one sheet, for the owner (public/title-doctor.js).
// "Her subtitles are off on episode 4", "it won't play on the TV": instead of guessing, the owner opens the title's ⋯
// and sees each copy on the server: where it is, what each screen is sent (the file, its MP4 copy, the copy with
// stereo sound, the H.264 copy), what the converter is doing with it and what went wrong last time, the subtitle
// files beside it with their timing checks and the subtitle doctor's notes, the intro / recap / credits marks and
// where each came from, and who has it in their library.
//
// It only gathers what other parts already keep: the library scan, the converter's queue and failures, subsync's
// registry, the subtitle doctor's state, credits.js's cache. Nothing is changed and nothing is decoded. The two
// things that cost something (one ffprobe per file, an AniSkip lookup) wait for a copy to be opened on the sheet
// (details()).
import fs from 'node:fs';
import path from 'node:path';

const statOf = (file) => { try { return fs.statSync(file); } catch { return null; } };

// The copies a title has on the server, from the owner's library view ({ items, server, shows }). `query`:
//   { type: 'movie', tmdbId }   every version of the film
//   { type: 'tv', tmdbId }      every episode of the show
//   { show }                    a show by its library id (no TMDB match)
//   { file }                    one video by its library id, with its other versions
// Returns [{ item, mine }] (mine: in the owner's own library), films best version first, episodes in order.
export function pickCopies({ items = [], server = [], shows = [] } = {}, query = {}) {
  const all = [
    ...items.flatMap((i) => (i.versions?.length ? i.versions : [i])).map((item) => ({ item, mine: true })),
    ...server.map((item) => ({ item, mine: false })),
  ];
  const tmdbId = Number(query.tmdbId);
  const versionsOf = (id) => {
    const one = all.find(({ item }) => item.id === id);
    return !one ? [] : one.item.versionKey ? all.filter(({ item }) => item.versionKey === one.item.versionKey) : [one];
  };
  let picked = [];
  // By TMDB id first; the library's own ids (a show's, a file's) when TMDB doesn't know the title or nothing matched.
  if (query.type === 'movie' && tmdbId > 0) picked = all.filter(({ item }) => item.season == null && !item.movieAmbiguous && Number(item.tmdbId) === tmdbId);
  if (query.type === 'tv' && tmdbId > 0) {
    const ids = new Set(shows.filter((s) => Number(s.tmdbId) === tmdbId).map((s) => s.id));
    picked = all.filter(({ item }) => item.show && ids.has(item.show));
  }
  if (!picked.length && query.show) picked = all.filter(({ item }) => item.show === query.show);
  if (!picked.length && query.file) picked = versionsOf(query.file);
  const seen = new Set();
  picked = picked.filter(({ item }) => !seen.has(item.id) && seen.add(item.id));
  return picked.sort((a, b) => (a.item.season ?? -1) - (b.item.season ?? -1) || (a.item.episode ?? -1) - (b.item.episode ?? -1)
    || (b.item.size || 0) - (a.item.size || 0) || String(a.item.id).localeCompare(String(b.item.id)));
}

// Subtitle files saved beside a video ("Film.en.srt", "Film.sv.ai.srt", "Film.en.forced.srt", "Film.en.sdh.srt").
// Looks only: unlike subtitles.localLanguages() nothing is adopted or renamed on the way.
export function sidecarsOf(video) {
  const dir = path.dirname(video);
  const stem = path.basename(video, path.extname(video)).toLowerCase();
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const out = [];
  for (const name of names) {
    const lower = name.toLowerCase();
    if (!lower.startsWith(`${stem}.`) || !lower.endsWith('.srt') || lower.includes('.lilin-tmp.')) continue;
    const parts = lower.slice(stem.length + 1, -4).split('.');
    if (!/^[a-z]{2,3}(?:-[a-z]{2})?$/.test(parts[0])) continue;
    const st = statOf(path.join(dir, name));
    out.push({ name, path: path.join(dir, name), lang: parts[0], main: parts.length === 1, forced: parts.includes('forced'), ai: parts.includes('ai'),
      sdh: parts.includes('sdh'), size: st?.size ?? 0, modified: st?.mtimeMs ?? null });
  }
  return out.sort((a, b) => a.lang.localeCompare(b.lang) || Number(b.main) - Number(a.main) || a.name.localeCompare(b.name));
}

// deps (all read-only):
//   library(user) → that owner's library view { items, server, shows }  source(id) → the listed file's full path
//   converter: originalFor, needsConversion, fixPath, h264Path, preferConverted, jobFiles, failureOf, converterStatus, probeDetails
//   timing(srt) → subsync.stateOf(srt)          subDoctor(file) → the subtitle doctor's note for a file, or null
//   markers(file) → credits.storedMarkers(file) aniskip(file) → { intro, credits, recap } from AniSkip, or null
//   holders(file) → names of the people who have it        subtitlesOn() → OpenSubtitles is set up
export function createTitleDoctor(deps) {
  const { converter } = deps;

  function describe({ item, mine }, jobs) {
    const listed = deps.source(item.id);
    // The release an MP4 copy was made from while it's still there; the file itself when it isn't converted yet.
    const original = converter.originalFor(listed);
    const waiting = converter.needsConversion(listed);
    const files = [];
    const add = (role, file) => { const st = file && statOf(file); if (st) files.push({ role, name: path.basename(file), size: st.size, modified: st.mtimeMs }); };
    const converted = Boolean(original && original !== listed);
    if (converted) add('original', original);
    add(waiting ? 'original' : converted ? 'mp4' : 'file', listed);
    const sound = converter.fixPath(listed), h264 = converter.h264Path(listed);
    add('sound', sound);
    add('h264', h264);
    // What each kind of screen is sent (convert.js preferConverted).
    const roleOf = (file) => (file === listed ? files.find((f) => f.name === path.basename(listed))?.role || 'file' : file === sound ? 'sound' : file === h264 ? 'h264' : 'file');
    const plays = {
      tv: roleOf(converter.preferConverted(listed)),
      browser: roleOf(converter.preferConverted(listed, { browser: true, hevc: true })),
      noHevc: roleOf(converter.preferConverted(listed, { browser: true, hevc: false })),
    };
    const job = (j) => j.file === listed || (original && j.file === original);
    const active = jobs.active.find(job), queued = jobs.queued.find(job);
    const failure = (original && converter.failureOf(original)) || converter.failureOf(listed);
    const subtitles = sidecarsOf(listed).map(({ path: srt, ...s }) => {
      const t = deps.timing(srt);
      return { ...s, timing: { state: t.state, offset: t.offset, manual: t.manual || 0, parts: t.parts || 1, error: t.error, at: t.at, growing: Boolean(t.growing), canSync: Boolean(t.canSync), canUndo: Boolean(t.canUndo) } };
    });
    const note = deps.subDoctor(listed);
    return {
      id: item.id, name: path.basename(listed), path: listed, size: item.size ?? statOf(listed)?.size ?? 0, added: item.added || null,
      season: item.season ?? null, episode: item.episode ?? null, episodeName: item.episodeName || null,
      label: item.versionLabel || null, quality: item.versionQuality || null, dubbed: Boolean(item.versionDubbed || item.hasDub),
      mine, holders: deps.holders(listed),
      files, plays,
      conversion: { waiting, state: active ? 'converting' : queued ? 'queued' : null, kind: (active || queued)?.kind || null,
        percent: active?.slot?.percent ?? null, error: failure?.error || null, failedAt: failure?.at || null, retryAt: failure?.retryAt || null },
      subtitles,
      subDoctor: note ? { status: note.status, note: note.note || null, at: note.at || null } : null,
      markers: deps.markers(original || listed),
    };
  }

  // The sheet: every copy of the title, with what is already known.
  async function report(query, user) {
    const view = await deps.library(user);
    const copies = pickCopies(view, query);
    const jobs = converter.jobFiles();
    const status = converter.converterStatus();
    const show = query.type === 'tv' || query.show ? view.shows?.find((s) => (query.show ? s.id === query.show : Number(s.tmdbId) === Number(query.tmdbId))) : null;
    return {
      kind: copies.some(({ item }) => item.season != null) ? 'tv' : 'movie',
      title: show?.title || copies[0]?.item.filmTitle || copies[0]?.item.title || null,
      copies: copies.map((c) => describe(c, jobs)),
      converter: { enabled: Boolean(status.enabled), reason: status.reason || null, queued: status.queued || 0 },
      subtitlesOn: Boolean(deps.subtitlesOn()),
    };
  }

  // One copy, opened: its streams (one ffprobe, cached by the converter), the release's when it differs, and the
  // marks AniSkip has when Lilin found none itself.
  async function details(id) {
    const listed = deps.source(id);
    if (!statOf(listed)) throw Object.assign(new Error('That file is no longer on the server.'), { status: 404 });
    const original = converter.originalFor(listed);
    const probe = async (file) => {
      try { const p = await converter.probeDetails(file); return p && { name: path.basename(file), ...p }; } catch { return null; }
    };
    const [file, release] = await Promise.all([probe(listed), original && original !== listed && statOf(original) ? probe(original) : null]);
    const stored = deps.markers(original || listed);
    let aniskip = null;
    if (!stored?.intro || !stored?.credits) { try { aniskip = await deps.aniskip(original || listed); } catch { aniskip = null; } }
    return { id, file, release, markers: stored, aniskip: aniskip && (aniskip.intro || aniskip.credits || aniskip.recap) ? aniskip : null };
  }

  return { report, details };
}
