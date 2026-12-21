// "Get it when it's out": someone asked for a film, an episode or a season Lilin can't get right now, and waits for
// it instead of watching a spinner that never ends. Lilin looks again on a polite schedule, downloads it the moment a
// healthy copy turns up (the normal Download command, so the person's quality, size limit and free space all apply)
// and tells them with a notification that opens it ready to play.
//
// Why a wait can be needed (reason):
//   not-out     it hasn't come out yet (a film before its digital or disc date, an episode before it airs); date = when
//   no-seeders  copies of it are out there, but every one is a dead swarm (smart-download.js verdict)
//   not-found   no copy of it has turned up at all (an episode that aired an hour ago)
//   stalled     a download of it went dead part-way and nothing healthier was around (server.js deadSwarm)
//
// A wait goes waiting → coming (a download started; hashes) → here (it landed: the person was told), or gave-up
// after GIVE_UP_DAYS of looking. Cancelling removes it. Everything lives in DATA_DIR/.lilin-waits.json
// (state-file.js), so waits and their schedules survive restarts and reloads.
//
// The schedule (nextCheckAt, tested in tests/waits.test.mjs):
//   not out yet: TMDB only (no torrent search) once a day, and on the day itself (episodes RELEASE_LAG after the air
//   date's midnight, since uploads follow the evening broadcast); dates move, so the daily look keeps it honest.
//   out: the torrent sites at BACKOFF[tries] (30 min, 1, 2, 4, 8, 12 h, then daily), at most every FRESH_CAP while
//   it came out under FRESH_DAYS ago (uploads appear within hours then). ±10 % jitter so waits made together spread out.
// A round searches for at most MAX_SEARCHES targets, and waits for the same thing (two people, one episode) share one
// search: a verdict for one is the verdict for all.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { writeStateFile } from './state-file.js';

const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const BACKOFF = [30 * MIN, HOUR, 2 * HOUR, 4 * HOUR, 8 * HOUR, 12 * HOUR]; // then DAY
export const FRESH_DAYS = 3;
export const FRESH_CAP = 2 * HOUR;
export const RELEASE_LAG = { movie: 0, tv: 6 * HOUR };
export const GIVE_UP_DAYS = 60;           // of looking once it's out
export const HERE_KEEP = 3 * DAY;         // a wait that came true stays on the list this long ("Here · Play")
export const GAVE_UP_KEEP = 14 * DAY;
export const COMING_LOST = 6 * HOUR;      // a download that left qBittorrent without landing: waiting again
export const MAX_SEARCHES = 3;            // torrent searches a round
export const MAX_PER_USER = 50;
export const VERDICT_TTL = 6 * HOUR;      // how long "nobody was sharing it" is worth saying up front
export const REASONS = ['not-out', 'no-seeders', 'not-found', 'stalled'];

const isIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const dayStart = (iso) => Date.parse(`${iso}T00:00:00Z`);

// One key per thing waited for: "movie:603", "tv:1399:3:5" (an episode), "tv:1399:3" (a whole season).
export function targetKey({ type, tmdbId, season = null, episode = null }) {
  if (type === 'movie') return `movie:${Number(tmdbId)}`;
  return ['tv', Number(tmdbId), Number(season), ...(episode != null ? [Number(episode)] : [])].join(':');
}

// A wait's own jitter, the same every time for the same wait: 0.9-1.1.
const jitter = (id) => 0.9 + (parseInt(crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 6), 16) / 0xffffff) * 0.2;

// When a wait is out: the moment uploads can be expected (null: no date known).
export const releaseAt = (w) => (isIso(w.date) ? dayStart(w.date) + (RELEASE_LAG[w.type] || 0) : null);

// When to look again, after a look at `now` that didn't settle it.
export function nextCheckAt(w, now = Date.now()) {
  const at = releaseAt(w);
  if (w.reason === 'not-out') {
    if (at != null && at > now) return Math.min(at, now + DAY);
    if (at == null) return now + DAY; // no date at all: TMDB once a day until it has one
    return now + Math.round(BACKOFF[0] * jitter(w.id)); // its day came: the first search
  }
  let wait = BACKOFF[Math.max(0, (w.tries || 1) - 1)] ?? DAY;
  if (at != null && now - at < FRESH_DAYS * DAY) wait = Math.min(wait, FRESH_CAP);
  return now + Math.round(wait * jitter(w.id));
}

// Plain words for the person (the client words them itself; these go into the server's logs and notifications).
export function reasonText(w) {
  if (w.reason === 'not-out') return isIso(w.date) ? `Not out yet (comes out ${w.date})` : 'Not out yet';
  if (w.reason === 'stalled') return 'Its download went quiet: nobody was sharing it';
  if (w.reason === 'no-seeders') return 'Out, but nobody’s sharing it right now';
  return 'Out, but no copy has turned up yet';
}

const label = (w) => (w.type === 'tv'
  ? `${w.title} ${w.episode != null ? `S${String(w.season).padStart(2, '0')}E${String(w.episode).padStart(2, '0')}` : `season ${w.season}`}` : w.title);

// The link a "here" notification opens: the title, playing (app.js ?title=).
export function playUrl(w) {
  const q = new URLSearchParams({ title: `${w.type}:${w.tmdbId}` });
  if (w.type === 'tv') { q.set('s', String(w.season)); if (w.episode != null) q.set('e', String(w.episode)); }
  q.set('autoplay', '1');
  return `/?${q}`;
}

export class WaitStore {
  // file: the JSON file (null: in memory, for tests).
  constructor(file = null, { now = () => Date.now() } = {}) {
    this.file = file;
    this.now = now;
    this.waits = [];
    this.verdicts = new Map(); // targetKey -> { reason, date, at }: what the last look found, for everyone
    if (file) {
      try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        this.waits = Array.isArray(data?.waits) ? data.waits.filter((w) => w && w.id && w.userId != null && w.tmdbId) : [];
        for (const [k, v] of Object.entries(data?.verdicts || {})) this.verdicts.set(k, v);
      } catch { /* first start */ }
    }
    // A restart in the middle of a look: whatever was being looked at is due again (nothing is lost).
    for (const w of this.waits) if (w.state === 'checking') w.state = 'waiting';
  }

  save() {
    if (!this.file) return;
    const now = this.now();
    for (const [k, v] of this.verdicts) if (!(now - v.at < VERDICT_TTL)) this.verdicts.delete(k);
    try { writeStateFile(this.file, JSON.stringify({ waits: this.waits, verdicts: Object.fromEntries(this.verdicts) })); } catch (e) { console.warn(`[waits] save: ${e.message}`); }
  }

  // Waiting for this already (yours): the open wait, else null.
  find(userId, target) {
    const key = targetKey(target);
    return this.waits.find((w) => w.userId === userId && w.key === key && w.state !== 'here' && w.state !== 'gave-up') || null;
  }
  get(id) { return this.waits.find((w) => w.id === id) || null; }

  // meta: { title, year, poster, backdrop }; why: { reason, date, auto, note }. Waiting for it already: that wait,
  // with the newer reason (the date can move).
  add(userId, target, meta, why = {}) {
    const now = this.now();
    const reason = REASONS.includes(why.reason) ? why.reason : 'not-found';
    const date = isIso(why.date) ? why.date : null;
    const old = this.find(userId, target);
    if (old) {
      Object.assign(old, { reason, date: date ?? old.date, ...(why.auto ? {} : { auto: false }) });
      if (old.state !== 'coming') old.checkAt = Math.min(old.checkAt, nextCheckAt(old, now));
      this.save();
      return old;
    }
    if (this.waits.filter((w) => w.userId === userId && w.state !== 'here').length >= MAX_PER_USER) {
      throw Object.assign(new Error('You’re waiting for a lot already. Cancel one you don’t need first.'), { status: 429 });
    }
    const w = {
      id: crypto.randomBytes(5).toString('hex'), userId, key: targetKey(target), type: target.type === 'tv' ? 'tv' : 'movie',
      tmdbId: Number(target.tmdbId), season: target.type === 'tv' ? Number(target.season) : null,
      episode: target.type === 'tv' && target.episode != null ? Number(target.episode) : null,
      title: String(meta?.title || 'Untitled').slice(0, 200), year: meta?.year ?? null, poster: meta?.poster ?? null, backdrop: meta?.backdrop ?? null,
      reason, date, state: 'waiting', created: now, tries: reason === 'not-out' ? 0 : 1, checkedAt: why.checked ? now : null,
      note: why.note ? String(why.note).slice(0, 300) : null, hashes: [], auto: Boolean(why.auto),
    };
    // Just looked (the Play that found nothing): the next look follows the schedule. Not looked yet: soon.
    w.checkAt = why.checked || reason === 'not-out' ? nextCheckAt(w, now) : now + 2 * MIN;
    this.waits.push(w);
    this.save();
    return w;
  }

  // Only the person's own, or anyone's for an owner. Returns the removed wait or null.
  cancel(id, user) {
    const w = this.get(id);
    if (!w || (w.userId !== user.id && !user.isOwner)) return null;
    this.waits = this.waits.filter((x) => x !== w);
    this.save();
    return w;
  }

  patch(w, fields) { Object.assign(w, fields); this.save(); }

  // The waits due a look, grouped by what they wait for (one search serves a group), the longest overdue first.
  due(now = this.now()) {
    const groups = new Map();
    for (const w of this.waits.filter((x) => x.state === 'waiting' && x.checkAt <= now).sort((a, b) => a.checkAt - b.checkAt)) {
      if (!groups.has(w.key)) groups.set(w.key, []);
      groups.get(w.key).push(w);
    }
    return [...groups.values()];
  }
  coming() { return this.waits.filter((w) => w.state === 'coming'); }

  // A download landed in someone's library: their waits it fulfils (by the download's hash, else by matches(w)) turn
  // "here". Returns those waits (the caller tells the person).
  arrived(userId, hash, matches = () => false) {
    const h = String(hash || '').toLowerCase();
    const hit = this.waits.filter((w) => w.userId === userId && (w.state === 'coming' || w.state === 'waiting')
      && ((h && w.hashes?.includes(h)) || matches(w)));
    for (const w of hit) Object.assign(w, { state: 'here', hereAt: this.now(), note: null });
    if (hit.length) this.save();
    return hit;
  }

  // A download a wait was coming by went dead (server.js deadSwarm): waiting again, as stalled.
  wentDead(hash) {
    const h = String(hash || '').toLowerCase();
    const now = this.now();
    const hit = this.waits.filter((w) => w.state === 'coming' && w.hashes?.includes(h));
    for (const w of hit) {
      Object.assign(w, { state: 'waiting', reason: 'stalled', hashes: [], tries: (w.tries || 0) + 1, checkedAt: now, note: null });
      w.checkAt = nextCheckAt(w, now);
    }
    if (hit.length) this.save();
    return hit;
  }

  noteVerdict(target, verdict) {
    if (!verdict?.reason) return;
    this.verdicts.set(targetKey(target), { reason: verdict.reason, date: verdict.date ?? null, at: this.now() });
    if (this.verdicts.size > 500) this.verdicts.delete(this.verdicts.keys().next().value);
  }
  // A download of it started or it's here: nothing to warn about any more.
  clearVerdict(target) { if (this.verdicts.delete(targetKey(target))) this.save(); }
  verdictFor(key) {
    const v = this.verdicts.get(key);
    return v && this.now() - v.at < VERDICT_TTL ? v : null;
  }

  // Old "here" and given-up waits leave the list.
  prune(now = this.now()) {
    const before = this.waits.length;
    this.waits = this.waits.filter((w) => !(w.state === 'here' && now - (w.hereAt || 0) > HERE_KEEP) && !(w.state === 'gave-up' && now - (w.gaveUpAt || 0) > GAVE_UP_KEEP));
    if (this.waits.length !== before) this.save();
  }

  list(userId) { return this.waits.filter((w) => w.userId === userId).sort((a, b) => b.created - a.created); }
  all() { return [...this.waits].sort((a, b) => b.created - a.created); }
  forTitle(userId, type, tmdbId) { return this.list(userId).filter((w) => w.type === type && w.tmdbId === Number(tmdbId)); }
}

// What the page gets for a wait. who: { id, name } for an owner's view of everyone's.
export function viewOf(w, who = null) {
  return {
    id: w.id, key: w.key, type: w.type, tmdbId: w.tmdbId, season: w.season, episode: w.episode, title: w.title, year: w.year,
    poster: w.poster, backdrop: w.backdrop, reason: w.reason, date: w.date, state: w.state, created: w.created,
    checkedAt: w.checkedAt, nextCheck: w.state === 'waiting' ? w.checkAt : null, tries: w.tries || 0, note: w.note || null,
    hereAt: w.hereAt || null, auto: Boolean(w.auto), ...(who ? { who } : {}),
  };
}

// The download request a wait makes.
export const bodyOf = (w) => (w.type === 'movie' ? { type: 'movie', tmdbId: w.tmdbId }
  : { type: 'tv', tmdbId: w.tmdbId, season: w.season, ...(w.episode != null ? { episodes: [w.episode] } : {}) });

// One round. deps:
//   user(id) → user | null; canDownload(user) → may this person download now
//   release(w) → { out: boolean, date: 'YYYY-MM-DD' | null } (TMDB: digital/disc date, an episode's air date)
//   download(user, body) → the finished smart-download job (server.js finishedSmartJob)
//   present(hashes) → Promise<boolean>: is any of these downloads still in qBittorrent
//   notify(w, { title, body, url }), changed(userId), log(msg), now()
// Returns the number of targets searched for.
export async function runWaits(store, deps) {
  const now = deps.now?.() ?? Date.now();
  store.prune(now);
  // Downloads that left without landing (removed by hand, or dead before the dead-swarm check could say): waiting again.
  for (const w of store.coming()) {
    if (now - (w.comingAt || 0) < COMING_LOST) continue;
    if (w.hashes?.length && await Promise.resolve(deps.present?.(w.hashes)).catch(() => true)) continue;
    store.patch(w, { state: 'waiting', reason: 'stalled', hashes: [], tries: (w.tries || 0) + 1, checkedAt: now, checkAt: now + 2 * MIN });
    deps.changed?.(w.userId);
  }
  let searched = 0;
  for (const group of store.due(now)) {
    const live = group.filter((w) => { const u = deps.user(w.userId); return u && deps.canDownload(u); });
    if (!live.length) { for (const w of group) store.patch(w, { checkAt: now + DAY, note: 'Downloads are off for you right now.' }); continue; }
    const lead = live[0];
    const patchAll = (fields) => { for (const w of live) { store.patch(w, typeof fields === 'function' ? fields(w) : fields); deps.changed?.(w.userId); } };
    // Not out yet (or its date unknown): TMDB says when. No torrent search before then.
    if (lead.reason === 'not-out') {
      let rel = null;
      try { rel = await deps.release(lead); } catch (e) { patchAll({ checkedAt: now, checkAt: now + HOUR }); deps.log?.(`[waits] ${label(lead)}: ${e.message || e}`); continue; }
      if (!rel?.out) {
        patchAll((w) => { const next = { ...w, date: rel?.date ?? w.date }; return { date: next.date, checkedAt: now, checkAt: nextCheckAt(next, now), note: null }; });
        continue;
      }
      // Out now: from here on it's a search on the backoff schedule (a verdict below may say more).
      patchAll((w) => ({ date: rel.date ?? w.date, reason: 'not-found' }));
    }
    if (searched >= MAX_SEARCHES) continue; // the rest next round
    searched++;
    for (const w of live) w.state = 'checking';
    let job = null, error = null;
    try { job = await deps.download(deps.user(lead.userId), bodyOf(lead)); } catch (e) { error = e; }
    if (error || !job || job.state === 'failed') {
      // The sites or TMDB didn't answer: that says nothing about the title. Again in an hour, no try counted.
      patchAll({ state: 'waiting', checkedAt: now, checkAt: now + HOUR, note: (error?.message || job?.error || job?.message || 'The torrent sites didn’t answer.').slice(0, 300) });
      continue;
    }
    if (['started', 'queued', 'partial', 'have'].includes(job.outcome)) {
      store.clearVerdict(lead);
      const hashes = (job.added || []).map((a) => String(a.hash || '').toLowerCase()).filter(Boolean);
      deps.log?.(`[waits] ${label(lead)}: ${job.outcome === 'have' ? 'here already' : 'found a healthy copy'} for ${live.length} waiting`);
      for (const [i, w] of live.entries()) {
        // The others ask for it too (their own claim on the same download: queued, or here already).
        let theirs = job;
        if (i > 0) theirs = await Promise.resolve(deps.download(deps.user(w.userId), bodyOf(w))).catch(() => job) || job;
        if (theirs.outcome === 'have') {
          store.patch(w, { state: 'here', hereAt: now, checkedAt: now, note: null });
          deps.notify?.(w, hereMessage(w));
        } else {
          store.patch(w, { state: 'coming', comingAt: now, checkedAt: now, note: null, hashes: [...new Set([...hashes, ...(theirs.added || []).map((a) => String(a.hash || '').toLowerCase()).filter(Boolean)])] });
        }
        deps.changed?.(w.userId);
      }
      continue;
    }
    // Nothing yet. The job's verdict (smart-download.js) says why; without one something else stood in the way
    // (a size limit, free space), which is said in the note and looked at again on the same schedule.
    const verdict = job.verdict || null;
    if (verdict) store.noteVerdict(lead, verdict);
    patchAll((w) => {
      const next = { ...w, tries: (w.tries || 0) + (verdict?.reason === 'not-out' ? 0 : 1), checkedAt: now, note: (job.message || '').slice(0, 300) || null };
      if (verdict?.reason === 'not-out') { next.reason = 'not-out'; next.date = verdict.date ?? w.date; }
      else if (verdict) next.reason = w.reason === 'stalled' && verdict.reason === 'no-seeders' ? 'stalled' : verdict.reason;
      const out = releaseAt(next);
      const looking = now - Math.max(w.created, out ?? 0);
      if (next.reason !== 'not-out' && looking > GIVE_UP_DAYS * DAY) {
        deps.notify?.(w, { title: `Lilin stopped looking for ${label(w)}`, body: `Nobody has shared a good copy in ${GIVE_UP_DAYS} days. Press Play on it any time to look again.`, url: '/#you/waiting' });
        return { ...next, state: 'gave-up', gaveUpAt: now };
      }
      return { ...next, state: 'waiting', checkAt: nextCheckAt(next, now) };
    });
  }
  return searched;
}

export function hereMessage(w) {
  return { title: `${label(w)} is here`, body: 'The one you were waiting for. Tap to play.', url: playUrl(w) };
}
