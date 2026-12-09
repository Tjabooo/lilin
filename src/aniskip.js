// AniSkip (api.aniskip.com): the community's opening, ending and recap times for anime episodes, by MyAnimeList id
// and episode. Times are submitted per release, and releases differ (Frieren E01: the opening at 0:03 on one, 1:57
// on another), so a time only counts when it was submitted for a file as long as ours (LENGTH_SLACK). Lilin's own
// findings (chapters, matched audio) come first; these fill in where it found nothing.
import fs from 'node:fs';
import path from 'node:path';

const API = process.env.ANISKIP_URL || 'https://api.aniskip.com/v2';
export const LENGTH_SLACK = 2; // seconds between their file's length and ours
const FOUND_TTL = 14 * 24 * 3600e3;
const MISSING_TTL = 3 * 24 * 3600e3; // nothing submitted yet: asked again in a few days
const TYPES = ['op', 'ed', 'recap', 'mixed-op', 'mixed-ed'];

// AniSkip results -> { intro, credits, creditsEnd, recap } for an episode `duration` seconds long; each null unless the
// result was submitted for a file within LENGTH_SLACK of that length. creditsEnd is where the ending stops (the
// player's seek bar shows what comes after it).
export function pickTimes(results, duration) {
  const out = { intro: null, credits: null, creditsEnd: null, recap: null };
  if (!Array.isArray(results) || !(duration > 0)) return out;
  const fits = (r) => Number.isFinite(r?.episodeLength) && Math.abs(r.episodeLength - duration) <= LENGTH_SLACK
    && Number.isFinite(r.interval?.startTime) && Number.isFinite(r.interval?.endTime) && r.interval.endTime > r.interval.startTime
    && r.interval.startTime >= 0 && r.interval.startTime < duration;
  const span = (r) => ({ start: Math.round(r.interval.startTime * 10) / 10, end: Math.round(Math.min(r.interval.endTime, duration) * 10) / 10 });
  const first = (...types) => types.map((t) => results.find((r) => r.skipType === t && fits(r))).find(Boolean) || null;
  const op = first('op', 'mixed-op'), ed = first('ed', 'mixed-ed'), recap = first('recap');
  if (op && op.interval.startTime < duration / 2) out.intro = span(op);
  if (ed && ed.interval.startTime > duration / 2) { out.credits = Math.floor(ed.interval.startTime); out.creditsEnd = span(ed).end; }
  if (recap && recap.interval.startTime < duration / 2) out.recap = span(recap);
  return out;
}

export function createAniSkip({ dataDir = null, fetch: fetchImpl = globalThis.fetch, malIdOf } = {}) {
  const file = dataDir ? path.join(dataDir, '.lilin-aniskip.json') : null;
  let state = { mal: {}, times: {} };
  try { if (file) state = { mal: {}, times: {}, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* first run */ }
  let timer = null;
  const save = () => {
    if (!file || timer) return;
    timer = setTimeout(() => {
      timer = null;
      try { fs.writeFileSync(`${file}.tmp`, JSON.stringify(state)); fs.renameSync(`${file}.tmp`, file); } catch { /* next time */ }
    }, 1000);
    timer.unref?.();
  };
  const pending = new Map();
  const once = (key, task) => {
    if (!pending.has(key)) pending.set(key, task().finally(() => pending.delete(key)));
    return pending.get(key);
  };

  async function mal(anilistId) {
    if (anilistId in state.mal) return state.mal[anilistId];
    return once(`mal|${anilistId}`, async () => {
      const id = await malIdOf(anilistId); // throws on a failed request: asked again next time
      state.mal[anilistId] = Number.isInteger(id) ? id : null;
      save();
      return state.mal[anilistId];
    });
  }

  async function results(malId, episode, duration) {
    const key = `${malId}|${episode}|${Math.round(duration)}`;
    const hit = state.times[key];
    if (hit && Date.now() - hit.at < (hit.results.length ? FOUND_TTL : MISSING_TTL)) return hit.results;
    return once(key, async () => {
      const q = TYPES.map((t) => `types=${t}`).join('&');
      const r = await fetchImpl(`${API}/skip-times/${malId}/${episode}?${q}&episodeLength=${duration.toFixed(3)}`,
        { headers: { accept: 'application/json', 'user-agent': 'Lilin media server' }, signal: AbortSignal.timeout(6000) });
      if (r.status !== 200 && r.status !== 404) throw new Error(`AniSkip answered ${r.status}`);
      const data = await r.json().catch(() => ({}));
      const list = data?.found && Array.isArray(data.results) ? data.results : [];
      state.times[key] = { at: Date.now(), results: list };
      // Keeps the cache to the newest few thousand answers.
      const keys = Object.keys(state.times);
      if (keys.length > 5000) keys.sort((a, b) => state.times[a].at - state.times[b].at).slice(0, keys.length - 5000).forEach((k) => delete state.times[k]);
      save();
      return list;
    });
  }

  // where: { anilistId, episode } (anime.entryEpisode); duration in seconds. { intro, credits, creditsEnd, recap } or null.
  async function timesFor(where, duration) {
    if (!where?.anilistId || !(duration > 0)) return null;
    try {
      const id = await mal(where.anilistId);
      return id ? pickTimes(await results(id, where.episode, duration), duration) : null;
    } catch { return null; }
  }
  return { timesFor };
}
