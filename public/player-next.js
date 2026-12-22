// Playback order comes from the signed-in person's completed library, never torrent progress.
// An episode whose browser copy is still being made counts too: the player streams it live meanwhile
// (bridgeVideo), so Up next doesn't vanish just because the next episode is still converting.
const positiveInteger = (n) => Number.isSafeInteger(n) && n > 0;
const usableEpisode = (f) => Boolean(f?.id && f.show && positiveInteger(f.season) && positiveInteger(f.episode)
  && f.done !== false);

// The library file that's playing. A video being watched can be converted meanwhile: the library then lists the MP4 copy
// instead of the MKV, under another id (ebi 12-22: no Next episode after an episode begun with Play now). Its mediaKey,
// the path without the extension, stays the same; an id is that path in base64url, so it can be read from one too.
function keyFromId(id) {
  try {
    const bytes = Uint8Array.from(atob(String(id).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\\/g, '/').replace(/\.[^./]+$/, '').toLowerCase();
  } catch { return null; }
}
export function playingFile(playing, library) {
  const id = playing?.id || playing?.key;
  if (!id) return null;
  const same = (library || []).find((f) => f.id === id);
  if (same) return same;
  const key = playing.mediaKey || keyFromId(id);
  return (key && (library || []).find((f) => f.mediaKey === key)) || null;
}

// server: episodes on the server that aren't in this person's library yet (someone else downloaded them).
// Your own copy wins; a server one is marked fromServer so the player adds it to your library first.
// skip (filler.js, Skip filler): (season, episode) => true for episodes to pass over, here or not. The first one it
// doesn't name is next and has to be here; the answer then says how many were passed over (`skipped`).
export function nextLibraryEpisode(playing, library, shows, server = [], { skip = null } = {}) {
  if (playing?.kind !== 'lib') return null;
  // Group IDs can change when a delayed TMDB lookup resolves. Resolve the current file afresh.
  const current = playingFile(playing, library);
  if (!usableEpisode(current)) return null;
  const sameShow = (list) => (list || []).filter((f) => usableEpisode(f) && f.show === current.show);
  const episodes = sameShow(library);
  const others = sameShow(server);
  const pick = (list, season, episode) => list.filter((f) => f.season === season && f.episode === episode)
    .sort((a, b) => Number(Boolean(a.converting)) - Number(Boolean(b.converting))
      || String(a.file || '').localeCompare(String(b.file || '')) || String(a.id).localeCompare(String(b.id)))[0] || null;
  const choose = (season, episode) => {
    const own = pick(episodes, season, episode);
    if (own) return own;
    const other = pick(others, season, episode);
    return other ? { ...other, fromServer: true } : null;
  };
  // A file with two episodes ("S01E01-E02", episodeEnd 2): on from the last one it holds.
  const last = Math.max(current.episode, positiveInteger(current.episodeEnd) ? current.episodeEnd : 0);
  const next = choose(current.season, last + 1);
  if (next && !skip?.(current.season, last + 1)) return next;
  const seasons = shows.find((s) => s.id === current.show)?.seasons || [];
  // Where TMDB says a season ends and the next begins, in its own numbering: One Piece's season 21 ends at 1088 and
  // season 22 starts at 1089.
  const firstOf = (n) => seasons.find((s) => s.number === n)?.first || 1;
  const lastOf = (n) => {
    const se = seasons.find((s) => s.number === n);
    return positiveInteger(se?.total) ? (se.first || 1) + se.total - 1 : null;
  };
  if (!skip) {
    // The last downloaded episode is not evidence of a season finale. Never skip a missing episode.
    return last === lastOf(current.season) ? choose(current.season + 1, firstOf(current.season + 1)) : null;
  }
  // Skip filler: step on one episode at a time, into the next season only where TMDB says this one ends.
  let season = current.season, episode = last, skipped = 0;
  for (let steps = 0; steps < 1000; steps++) {
    if (episode === lastOf(season) && !choose(season, episode + 1)) { season += 1; episode = firstOf(season); }
    else episode += 1;
    if (skip(season, episode)) { skipped++; continue; }
    const found = choose(season, episode);
    return found && skipped ? { ...found, skipped } : found;
  }
  return null;
}

// The prompt (and its countdown) starts exactly where the closing credits start: an ending chapter, or
// the closing-credits music found by comparing episodes (server credits.js). No guessed end window:
// when the credits start is unknown, the prompt waits for the real end of the file.
export const AUTOPLAY_SECONDS = 10;
export const AUTOPLAY_CHAIN = 3; // auto-played episodes in a row before it waits for a person again (the web player asks each person's own number: doze.js)

export function nextEpisodePromptAt(duration, creditsAt) {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  return Number.isFinite(creditsAt) && creditsAt > duration / 2 && creditsAt < duration ? creditsAt : null;
}

export function isNextEpisodeTime({ ended, time, duration, creditsAt }) {
  if (ended) return true;
  const promptAt = nextEpisodePromptAt(duration, creditsAt);
  return promptAt !== null && Number.isFinite(time) && time >= promptAt;
}

// Up next also shows at a guessed credits start (where the dialogue ends, see credits.js) when the real one
// is unknown, but only the real start or the end of the file starts the autoplay countdown.
export function upNextShowing({ ended, time, duration, creditsAt, creditsGuess }) {
  if (isNextEpisodeTime({ ended, time, duration, creditsAt })) return true;
  if (nextEpisodePromptAt(duration, creditsAt) != null) return false;
  const guess = nextEpisodePromptAt(duration, creditsGuess);
  return guess != null && Number.isFinite(time) && time >= guess;
}

// ---- Play on TV ----
// The TV can't show Lilin's buttons, so the phone's remote shows them instead. All it knows is what the
// TV reports every poll (state, position, duration), so the cues come from that position: Skip intro
// while the opening titles play, Up next from the credits start, or once the TV finished the episode.
export const TV_END_SLACK = 10; // seconds: a TV that stops this close to the end has played the episode to its end

export function tvIntroShowing({ state, position, intro }) {
  if (!intro || !Number.isFinite(position) || !['playing', 'paused', 'loading'].includes(state)) return false;
  return position >= intro.start - 0.5 && position < intro.end - 1.5; // polled position: stop offering it just before the end
}

// lastPosition is the last position the TV reported while it was still playing.
export function tvFinished({ state, lastPosition, duration }) {
  return state === 'stopped' && Number.isFinite(duration) && duration > 0
    && Number.isFinite(lastPosition) && lastPosition >= duration - TV_END_SLACK;
}

export function tvNextShowing({ state, position, duration, creditsAt, lastPosition }) {
  if (tvFinished({ state, lastPosition, duration })) return true;
  if (!['playing', 'paused'].includes(state)) return false;
  return isNextEpisodeTime({ ended: false, time: position, duration, creditsAt });
}
