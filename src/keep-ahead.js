// Keep ahead: the next few episodes of what someone is watching are fetched before they get there, into the next
// season too. A play (two minutes in: server.js) notes where they are; this module sees to it that the episodes after
// that really come:
//   - a search that finds nothing, or fails, is tried again (RETRY) instead of being forgotten until the next play;
//   - a dub that doesn't exist: the usual copy comes instead of nothing;
//   - an episode that isn't out yet (a weekly show, a new season) is fetched once it airs, for WATCHING_DAYS after they
//     last watched the show, whether they follow it or not.
// What once came is never fetched again on its own (someone cancelled it, or it was cleaned up unwatched); the next
// play asks afresh. Kept on disk, so a reload forgets nothing. No I/O of its own: see deps (tests/keep-ahead-retry.test.mjs).
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const WATCHING_DAYS = 21;
export const RETRY = [5 * MIN, 20 * MIN, HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR];
export const AGAIN_MS = 6 * HOUR;   // the same episode played on: asked again after this long at the earliest
export const AIRING_MS = 3 * HOUR;  // how often a show with nothing more out yet is looked at
const PER_SWEEP = 4;
const tag = (x) => `${x.season}:${x.episode}`;

// Which of the asked episodes a finished download job took care of.
export function covered(job) {
  return new Set([...(job?.added || []).flatMap((a) => (a.episodes?.length ? a.episodes : [a.episode])), ...(job?.have || []), ...(job?.queued || [])]);
}

export class KeepAhead {
  // deps: load() → object, save(object), count (episodes ahead), now?, log?,
  //   next(rec) → { name, episodes: [{ season, episode }] } (known to TMDB, out or not),
  //   packs?(rec, next) (switch on what a pack already here holds), dub(rec) → they watch it dubbed,
  //   aired(rec, season) → Set of episode numbers or null (unknown), have(rec, season, { dub }) → Set (here or on its way),
  //   fetch(rec, season, episodes, { dub }) → the finished job, hiddenAt?(rec) → when they took it off Continue watching
  constructor(deps) {
    this.deps = { now: Date.now, log: () => {}, ...deps };
    this.recs = new Map(Object.entries(deps.load() || {}));
    this.running = new Set();
  }

  save() { this.deps.save(Object.fromEntries(this.recs)); }

  // They're watching this episode. Resolves when the episodes after it have been asked for.
  async note({ userId, key, season, episode, episodeEnd = null, screen, budget }) {
    const id = `${userId}:${key}`, now = this.deps.now(), old = this.recs.get(id);
    const same = old && old.season === season && old.episode === episode;
    // A client still open across an update may send neither field. Keep the last screen for this show only.
    const display = screen === 'hd' || screen === 'uhd' ? screen : old?.screen;
    const viewer = display ? { screen: display, budget: Number.isFinite(budget) ? budget : old?.budget || 0 } : {};
    if (same && display === old.screen && now - (old.askedAt || 0) < AGAIN_MS) { Object.assign(old, viewer, { at: now }); this.save(); return null; }
    const rec = { userId, key, season, episode, ...viewer, end: Number.isInteger(episodeEnd) ? episodeEnd : null, at: now, askedAt: now, tries: 0, due: now + RETRY[1], got: [] };
    this.recs.set(id, rec);
    this.save(); // (due again if Lilin restarts in the middle of this)
    return this.run(id, { packs: true });
  }

  // Shows people were already in the middle of before this list existed: only what airs from now on.
  seed(list) {
    for (const x of list) {
      const id = `${x.userId}:${x.key}`;
      if (!this.recs.has(id)) this.recs.set(id, { end: null, tries: 0, got: [], ...x, askedAt: x.at, due: this.deps.now(), seeded: true });
    }
    this.save();
  }

  async run(id, { packs = false } = {}) {
    const rec = this.recs.get(id), { deps } = this;
    if (!rec || this.running.has(id)) return null;
    this.running.add(id);
    let failed = [], waiting = false;
    try {
      const next = await deps.next(rec);
      waiting = next.episodes.length < deps.count;
      if (packs) await Promise.resolve(deps.packs?.(rec, next)).catch((e) => deps.log(`${next.name}: packs: ${e.message}`));
      const dub = Boolean(await deps.dub(rec));
      const got = new Set(rec.got);
      for (const season of [...new Set(next.episodes.map((x) => x.season))]) {
        const aired = await deps.aired(rec, season);
        const all = next.episodes.filter((x) => x.season === season).map((x) => x.episode);
        const out = all.filter((e) => !aired || aired.has(e));
        if (out.length < all.length) waiting = true;
        if (rec.seeded) { for (const e of out) got.add(`${season}:${e}`); continue; }
        const here = await deps.have(rec, season, { dub });
        // A ready HD episode stays playable. Look for an extra version once per window, after missing
        // episodes, without treating a failed upgrade as a missing episode or retrying it on every sweep.
        const improve = rec.screen === 'uhd' && !dub && deps.improve
          ? out.filter((e) => here.hd?.has(e) && !here.uhd?.has(e) && !here.queued?.has(e) && !got.has(tag({ season, episode: e }))) : [];
        let left = out.filter((e) => !here.has(e) && !got.has(`${season}:${e}`));
        for (const e of out) if (here.has(e)) got.add(`${season}:${e}`);
        for (const wantDub of dub ? [true, false] : [false]) {
          if (!left.length) break;
          if (dub && !wantDub) { // no dub of these: whatever copy there is, unless one is here already
            const usual = await deps.have(rec, season, { dub: false });
            for (const e of left) if (usual.has(e)) got.add(`${season}:${e}`);
            left = left.filter((e) => !usual.has(e));
            if (!left.length) break;
          }
          const job = await deps.fetch(rec, season, left, { dub: wantDub }).catch((e) => ({ error: e.message }));
          const ok = covered(job);
          for (const e of left) if (ok.has(e)) got.add(`${season}:${e}`);
          left = left.filter((e) => !ok.has(e));
          deps.log(`${next.name} S${String(season).padStart(2, '0')} E${[...ok].join(',') || '-'}${wantDub ? ' (dub)' : ''} for ${rec.userId}`
            + (left.length ? `; not E${left.join(',')}: ${job?.error || job?.message || 'nothing found'}` : ''));
        }
        if (improve.length && this.recs.get(id) === rec) {
          try { await deps.improve(rec, season, improve); }
          catch (e) { deps.log(`${next.name}: 4K: ${e.message}`); }
        }
        failed.push(...left.map((episode) => tag({ season, episode })));
      }
      rec.got = [...got];
      delete rec.seeded;
    } catch (e) { failed = ['?']; deps.log(`${rec.key}: ${e.message}`); } finally { this.running.delete(id); }
    // (A newer episode may have been noted meanwhile: that one has its own run.)
    const now = deps.now();
    rec.tries = failed.length ? rec.tries + 1 : 0;
    rec.due = failed.length ? now + RETRY[Math.min(rec.tries, RETRY.length) - 1] : waiting ? now + AIRING_MS : null;
    this.save();
    if (this.recs.has(id) && this.recs.get(id) !== rec) return this.run(id, { packs: true });
    return { failed, waiting };
  }

  // Every few minutes: what's due, a few at a time.
  async sweep() {
    const now = this.deps.now();
    let changed = false;
    for (const [id, rec] of this.recs) {
      if (now - rec.at > WATCHING_DAYS * DAY || (this.deps.hiddenAt?.(rec) ?? -1) >= rec.at) { this.recs.delete(id); changed = true; }
    }
    if (changed) this.save();
    const due = [...this.recs].filter(([, r]) => r.due != null && r.due <= now).sort((a, b) => a[1].due - b[1].due).slice(0, PER_SWEEP);
    for (const [id] of due) await this.run(id);
  }
}
