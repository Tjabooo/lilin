// First-time watches ("cold starts"): someone pressed Download on a film or one episode that isn't on the server
// yet. From that moment the download runs for watching, and Lilin checks that the release it picked can deliver.
//
// - Prewarm: as soon as the file list is there, the download runs the way Play now runs it (in order, start and end
//   first, playhead fetching the start) and the video is probed, so pressing Play finds the start there.
// - Spares: the next best releases are added next to the pick, fetching only their file lists (qBittorrent stops
//   them right after: a few hundred KB each). A pick whose file list doesn't come, that turns out to be a fake, or
//   whose swarm can't keep up with its own picture while a spare's might, is replaced by that spare. The rest go.
//   Someone already watching the pick (playback started) is never switched.
// - Priority: while one is starting, background downloads (Live TV picks, upgrades, later episodes, My list) are held back.
// - Next episodes: a single episode, once it plays smoothly, brings the episodes after it (server.js decides how).
// - One episode from a pack (pack: true): only that episode's file is switched on before anything else happens; a pack
//   that turns out not to hold the episode is stopped and replaced by a spare, or removed so the Download can run again.
// - A film whose Best Quality pick was too heavy to start with (better): that copy follows once this one plays well.
//
// Everything that talks to qBittorrent or Lilin's records comes in as deps (server.js); the decisions are here.

export const META_WAIT = 20_000;       // pick without a file list this long, a spare has one: switch
// No file list and nothing to switch to: the pick goes and the Download runs once more without it (2026-11-17: ER
// S4E10's only single release, 4 seeders per the site, never sent its file list; with no spare the race just waited).
export const META_GIVE_UP = 75_000;
export const META_GIVE_UP_PEERS = 3 * 60_000; // ...a pick connected to peers may still get it: this long
export const RATE_SETTLE = 25_000;     // measure the pick's speed this long after its file list arrived
export const SPARE_TRIAL = 25_000;     // a spare started for comparison runs this long before the verdict
export const RACE_MAX = 4 * 60_000;    // after this the pick stays whatever happens, and the spares go
export const KEEPS_UP = 1;             // speed against the picture's own bitrate that counts as keeping up
export const SETTLED_LEAD = 120;       // seconds of video in a row: no reason to look further
export const COLD_MAX = 10 * 60_000;   // a start that hasn't settled by then stops holding others back
export const LIFETIME = 12 * 60_000;   // after this nothing more is done for it
const FASTER = 1.3;                    // a spare has to be clearly faster to take over
const EARLY = 12_000;                  // a pick far below its picture's bitrate gets a spare beside it this soon
const HOPELESS = 0.3;                  // ...when it brings less than this share of the bitrate
const CLEAR_WIN = 2;                   // a spare this much faster than the pick (and well above the bitrate) wins early
const STUCK_MS = 12_000;               // the in-order edge piece half-fetched this long while later pieces arrive: stuck
const STUCK_AHEAD = 8;                 // ...with at least this many pieces past it already there
const MAX_KICKS = 1;                   // (a restart costs a thin swarm its few peers for a while: once, on a fast one)
const KICK_SPEED = 3;                  // only when the download runs at this many times the picture's bitrate

// The first piece of the file that qBittorrent doesn't have yet (in order), or null.
export function edgePiece(layout, states) {
  if (!layout || !Array.isArray(states)) return null;
  for (let i = layout.first; i <= layout.last; i++) if (states[i] !== 2) return i;
  return null;
}
// One slow peer can hold a block of the piece playback needs next for a minute (libtorrent asks someone else only
// after its request timeout), or none of the connected peers has it, while every later piece arrives. True when it's that.
export function stuckEdge(layout, states, edge, since, now = Date.now()) {
  if (edge == null || !Array.isArray(states) || states[edge] === 2 || now - since < STUCK_MS) return false;
  let ahead = 0;
  for (let i = edge + 1; i <= layout.last && ahead < STUCK_AHEAD; i++) if (states[i] === 2) ahead++;
  return ahead >= STUCK_AHEAD;
}
const RESERVES = 6;                    // more releases to try, two at a time, when the first spares are as slow as the pick
const SMOOTH = 0.3;                    // speed smoothing (new sample's weight)
const FAR_BEHIND = 0.7;                // a sharper-than-1080p pick this far under its bitrate tries a lighter spare first
// Above 1080p (by its release name): a pick that may give way to a lighter copy that plays now.
const aboveHd = (name) => /\b(2160p|1440p|4k|uhd)\b/i.test(String(name || ''));
const keepsUp = (x) => x.need > 0 && x.rate >= x.need * KEEPS_UP;

// A spare added a moment ago may still get its file list.
const listsComing = (c, now) => (c.spares || []).some((s) => s.metaAt == null && !s.fake && now - (s.addedAt ?? c.addedAt) < META_WAIT);

// What to do next. c: { addedAt, metaAt, fake, rate, need, lead, done, watching, spares: [{ hash, metaAt, fake,
// running, startedAt, rate, tried }] }. Returns { swap, why } | { start } | { more } (add spares from the
// reserves: c.reserves releases not tried yet) | { settle } | null (wait).
export function raceStep(c, now = Date.now()) {
  // What counts is how fast the video arrives in order: a fast download with a hole near the start plays nothing.
  const total = c.rate;
  c = { ...c, rate: Math.min(c.rate, c.orderRate ?? c.rate) };
  const clean = (c.spares || []).filter((s) => s.metaAt != null && !s.fake).map((s) => ({ ...s, rate: Math.min(s.rate, s.orderRate ?? s.rate) }));
  const running = clean.find((s) => s.running);
  if (c.fake || c.missing) {
    if (running || clean[0]) return { swap: (running || clean[0]).hash, why: c.fake ? 'fake' : 'the episode isn’t in it' };
    return (c.spares || []).some((s) => s.metaAt == null && !s.fake) && now - c.addedAt < RACE_MAX ? null : { settle: true };
  }
  if (c.metaAt == null) {
    if (now - c.addedAt >= META_WAIT && clean.length) return { swap: clean[0].hash, why: 'its file list never came' };
    // A spare added a moment ago gets its own chance at a file list first.
    const fresh = (c.spares || []).some((s) => s.metaAt == null && !s.fake && now - (s.addedAt ?? c.addedAt) < META_WAIT);
    if (!fresh && now - c.addedAt >= (c.peers > 0 ? META_GIVE_UP_PEERS : META_GIVE_UP)) return { drop: true, why: 'its file list never came' };
    return null;
  }
  if (c.done || c.lead >= SETTLED_LEAD) return { settle: true };
  if (running) {
    const ran = now - running.startedAt;
    const clearly = ran >= EARLY && c.need > 0 && running.rate >= c.need * 1.5 && running.rate > c.rate * CLEAR_WIN;
    if (ran < SPARE_TRIAL && !clearly) return null;
    if (!c.watching && running.rate > Math.max(c.rate * FASTER, c.rate + 0.25 * (c.need || 0))) return { swap: running.hash, why: 'faster' };
    // A lighter copy that keeps up beats a sharper one that can't (12-20: a 4K episode at 1.1 of 1.7 MB/s stayed and
    // buffered; a 1080p that plays now wins, and the 4K keeps coming in the background: server.js swap).
    if (!c.watching && keepsUp(running) && !keepsUp(c)) return { swap: running.hash, why: 'keeps up' };
    // Neither keeps up: the next spare gets its turn while there's time (before, the race ended after one).
    const another = !c.watching && !keepsUp(c) && now - c.addedAt < RACE_MAX && clean.find((s) => !s.tried && !s.running);
    if (another) return { start: another.hash, stop: running.hash };
    // A spare whose file list hasn't come yet, or releases not tried at all (2026-12-22 Deadpool 2: listed with 95 seeders,
    // 6 in truth; the race ended after one spare just as dead, and the picture took six minutes).
    if (!c.watching && !keepsUp(c) && now - c.addedAt < RACE_MAX && (listsComing(c, now) || c.reserves > 0)) return listsComing(c, now) ? null : { more: true };
    return { settle: true };
  }
  // Early only when the download itself crawls. One that runs fine but hasn't finished its first pieces in order yet
  // (big pieces: 16 MB each in a Gilmore Girls pack, 2026-12-21) gets the usual RATE_SETTLE: a spare started beside it
  // at 12 s only took its bandwidth.
  const hopeless = c.need > 0 && now - c.metaAt >= EARLY && c.rate < c.need * HOPELESS && !(total >= c.need * HOPELESS);
  if (now - c.metaAt < RATE_SETTLE && !hopeless) return null;
  if (!(c.need > 0) || c.rate >= c.need * KEEPS_UP || c.watching) return { settle: true };
  const untried = clean.filter((s) => !s.tried);
  // A 4K pick far below its bitrate: the lighter (1080p) spare first, the one most likely to play now.
  const lighter = aboveHd(c.name) && c.rate < c.need * FAR_BEHIND ? untried.find((s) => !aboveHd(s.name)) : null;
  const next = lighter || untried[0];
  if (next) return { start: next.hash };
  if (now - c.addedAt < RACE_MAX && !listsComing(c, now) && c.reserves > 0) return { more: true };
  if (now - c.addedAt >= RACE_MAX || !(c.spares || []).some((s) => s.metaAt == null && !s.fake)) return { settle: true };
  return null; // the spares' file lists may still come
}

// Still holding others back? Until the start has a good lead, the file is done, or COLD_MAX.
export const isCold = (c, now = Date.now()) => !c.ended && !c.done && !(c.lead >= SETTLED_LEAD) && now - c.addedAt < COLD_MAX;

export class ColdStarts {
  // deps: {
  //   info(hashes) -> Map(hash -> qBittorrent torrent info),  files(t) -> file list ([] / null without metadata),
  //   pickFile(c, t, files) -> file index for the film / episode (null: none), fake(files) -> why | null,
  //   partial: PartialStreams (prewarm, entriesOf, drop, readable), addSpare(c, candidate) -> { hash, name, link, ref } | null,
  //   startSpare(hash), stopSpare(hash) (also pauses a pack pick without the episode), kick(hash) (stop + start),
  //   prepareSpare(hash, files, index) (a pack: only that file), swap(c, spare, why) -> bool (the spare is now theirs and the old pick gone),
  //   removeSpare(hash), fakeFound(c, hash, name, why, { primary }), followUp(c), dropPick(c, why) (a pack pick without the
  //   episode, or a pick whose file list never came, and nothing to replace it: removed, the Download runs again), setLimit(hashes, bytesPerSecond),
  //   background() -> hashes to hold back, behind() -> true while someone watching a download is waiting for it,
  //   holdConversions(on) (background conversions pause while a video starts or a watched download is behind), log }
  constructor(deps) {
    this.deps = deps;
    this.starts = new Map();     // id -> cold start
    this.throttled = new Set();  // hashes held back right now
    this.paced = new Map();      // downloads being watched, slowed down for the drive: hash -> bytes/s
    this.paceUntil = 0;
    this.busy = false;
    this.seq = 0;
  }

  // A download someone started to watch. pick: { hash, name }, alternatives: search results for spares (best first).
  // kind 'movie' | 'episode'; runtime in minutes (for the picture's bitrate before the probe has read it).
  // more(): more candidates found a little later (a season pack for one episode), added as a third spare.
  // pack: the pick is a pack, wanted for one episode. better: a film's better copy to fetch once this one plays well.
  register({ userId, hash, name, kind, season = null, episode = null, runtime = null, alternatives = [], more = null, title = null, tmdbId = null, pack = false, better = null, viewer = null }) {
    hash = String(hash || '').toLowerCase();
    if (!hash || [...this.starts.values()].some((c) => c.hash === hash)) return null;
    const c = { id: `c${++this.seq}`, userId, hash, name, kind, season, episode, runtime, title, tmdbId, viewer, addedAt: Date.now(),
      metaAt: null, fake: null, fileIndex: null, rate: 0, need: 0, lead: 0, done: false, watching: false, spares: [], settled: false,
      ended: false, swaps: 0, followed: false, pending: alternatives.slice(0, 2), reserve: alternatives.slice(2, 2 + RESERVES), more, pack: Boolean(pack), prepared: false, missing: false, better };
    this.starts.set(c.id, c);
    this.addSpares(c).catch((e) => this.deps.log?.warn?.(`[cold] ${name}: spares: ${e.message}`));
    return c.id;
  }

  async addSpares(c) {
    const add = async (list) => {
      for (const r of list) {
        if (c.settled || c.ended) return;
        const s = await this.deps.addSpare(c, r).catch(() => null);
        if (s?.hash && s.hash !== c.hash && !c.spares.some((x) => x.hash === s.hash.toLowerCase())) {
          c.spares.push({ ...s, hash: s.hash.toLowerCase(), pack: Boolean(r.pack), addedAt: Date.now(), metaAt: null, fake: null, running: false, startedAt: null, rate: 0, tried: false, fileIndex: null });
        }
      }
    };
    const list = c.pending;
    c.pending = [];
    await add(list);
    if (c.more) {
      const more = await Promise.resolve().then(c.more).catch(() => []);
      c.more = null;
      await add((more || []).slice(0, 1));
    }
  }

  // Hashes this module looks after (picks and spares): the server's own fake check leaves them alone.
  owns(hash) {
    hash = String(hash || '').toLowerCase();
    return [...this.starts.values()].some((c) => !c.ended && (c.hash === hash || c.spares.some((s) => s.hash === hash)));
  }
  isSpare(hash) {
    hash = String(hash || '').toLowerCase();
    return [...this.starts.values()].some((c) => !c.ended && c.spares.some((s) => s.hash === hash));
  }
  active(now = Date.now()) { return [...this.starts.values()].some((c) => isCold(c, now)); }
  list() { return [...this.starts.values()]; }

  async round(now = Date.now()) {
    if (this.busy) return;
    this.busy = true;
    try {
      const starts = [...this.starts.values()];
      const hashes = starts.flatMap((c) => [c.hash, ...c.spares.map((s) => s.hash)]);
      const info = hashes.length ? await this.deps.info(hashes) : new Map();
      for (const c of starts) {
        try { await this.step(c, info, now); } catch (e) { this.deps.log?.warn?.(`[cold] ${c.name}: ${e.message}`); }
      }
      await this.priority(now).catch((e) => this.deps.log?.warn?.(`[cold] priority: ${e.message}`));
    } finally { this.busy = false; }
  }

  // Video file + prewarm for one torrent; returns { entry, meta } (entry null while there's no file list).
  async warm(c, t, holder, until) {
    const files = await this.deps.files(t).catch(() => null);
    if (!files?.length) return { entry: null, meta: false };
    holder.metaAt ??= Date.now();
    holder.fake ??= this.deps.fake(files) || false;
    if (holder.fake) return { entry: null, meta: true };
    holder.fileIndex ??= this.deps.pickFile(c, t, files);
    if (holder.fileIndex == null) return { entry: null, meta: true };
    // One episode from a pack: the rest of it switched off before it starts downloading for watching.
    if (holder.pack && !holder.prepared) { await this.deps.prepareSpare?.(holder.hash, files, holder.fileIndex); holder.prepared = true; }
    const id = `${holder.hash}-${holder.fileIndex}`;
    const entry = await this.deps.partial.prewarm(id, { until, cold: holder === c }).catch((e) => { this.deps.log?.warn?.(`[cold] ${t.name}: ${e.message}`); return null; });
    return { entry, meta: true };
  }

  measure(holder, entry, t) {
    const speed = (Number(entry?.torrent?.dlspeed ?? t?.dlspeed) || 0) + (entry?.assist?.rate || 0);
    holder.rate = holder.samples ? holder.rate * (1 - SMOOTH) + speed * SMOOTH : speed;
    holder.samples = (holder.samples || 0) + 1;
  }

  async step(c, info, now) {
    if (c.ended) { this.starts.delete(c.id); return; }
    const t = info.get(c.hash);
    if (!t) { await this.end(c, 'gone'); return; }
    const until = c.addedAt + LIFETIME;
    c.peers = (Number(t.num_seeds) || 0) + (Number(t.num_leechs) || 0);
    const { entry } = await this.warm(c, t, c, until);
    // A pack without the episode in it (its name promised the season): stopped at once, then replaced or removed.
    if (c.pack && c.metaAt != null && !c.fake && c.fileIndex == null && !c.missing && !c.settled) {
      c.missing = true;
      this.deps.log?.info?.(`[cold] ${c.title || c.name}: episode ${c.episode} isn’t in ${c.name}`);
      await this.deps.stopSpare?.(c.hash);
    }
    if (entry) {
      this.measure(c, entry, t);
      const size = entry.size || 0, duration = entry.info?.duration || 0;
      c.need = entry.info?.bitrate ? entry.info.bitrate / 8 : size && c.runtime ? size / (c.runtime * 60) : 0;
      const inOrder = this.deps.partial.readable(entry, 0);
      c.lead = duration && size ? (inOrder / size) * duration : 0;
      if (c.metaAt != null) c.orderRate = inOrder / Math.max(1, (now - c.metaAt) / 1000);
      c.done = this.deps.partial.status(entry).done;
      c.watching = Boolean(entry.opened && entry.started);
      await this.unstick(c, entry, now);
    }
    // Spares: their file lists, fakes, and the one running for comparison.
    for (const s of [...c.spares]) {
      const st = info.get(s.hash);
      if (!st) { c.spares = c.spares.filter((x) => x !== s); continue; }
      if (s.running) {
        const { entry: se } = await this.warm(c, st, s, until);
        if (se) {
          this.measure(s, se, st);
          s.orderRate = this.deps.partial.readable(se, 0) / Math.max(1, (now - s.startedAt) / 1000);
          s.need = se.info?.bitrate ? se.info.bitrate / 8 : se.size && c.runtime ? se.size / (c.runtime * 60) : 0;
        }
        continue;
      }
      // (qBittorrent stops a spare once its file list is there; one that keeps going is stopped here.)
      if (s.metaAt != null && /^(downloading|stalledDL|forcedDL)$/.test(st.state || '')) await this.deps.stopSpare?.(s.hash);
      const files = s.metaAt == null ? await this.deps.files(st).catch(() => null) : null;
      if (files?.length) {
        s.metaAt = now;
        s.fake = this.deps.fake(files) || false;
        s.fileIndex = s.fake ? null : this.deps.pickFile(c, st, files);
        // A season pack standing in for one episode downloads just that episode.
        if (!s.fake && s.fileIndex != null && s.pack) { await this.deps.prepareSpare?.(s.hash, files, s.fileIndex); s.prepared = true; }
        if (s.fake || s.fileIndex == null) {
          c.spares = c.spares.filter((x) => x !== s);
          if (s.fake) await this.deps.fakeFound(c, s.hash, st.name, s.fake, { primary: false });
          await this.deps.removeSpare(s.hash);
        }
      }
    }
    if (!c.settled) {
      const act = raceStep({ ...c, reserves: c.adding ? 0 : c.reserve.length }, now);
      if (act?.drop) {
        // Nothing to switch to: removed, and its Download runs once more without it (smart-download.js, slowFound).
        this.deps.log?.info?.(`[cold] ${c.title || c.name}: ${c.name}: ${act.why} in ${Math.round((now - c.addedAt) / 1000)} s and no other copy has one; looking again without it`);
        await this.settle(c);
        await this.deps.dropPick?.(c, act.why);
        await this.end(c);
        return;
      }
      if (act?.swap) await this.swapTo(c, c.spares.find((s) => s.hash === act.swap), act.why, t);
      else if (act?.more) {
        const next = c.reserve.splice(0, 2);
        this.deps.log?.info?.(`[cold] ${c.title || c.name}: nothing keeps up yet (${mb(Math.min(c.rate, c.orderRate ?? c.rate))} of ${mb(c.need)} MB/s), trying ${next.map((r) => r.name).join(' and ')} too`);
        c.pending = next;
        await this.addSpares(c);
      } else if (act?.start) {
        const was = act.stop && c.spares.find((x) => x.hash === act.stop);
        if (was) {
          was.running = false;
          await this.deps.stopSpare?.(was.hash);
          this.deps.log?.info?.(`[cold] ${was.name}: couldn’t keep up either (${mb(Math.min(was.rate, was.orderRate ?? was.rate))} of ${mb(was.need)} MB/s)`);
        }
        const s = c.spares.find((x) => x.hash === act.start);
        s.tried = true;
        s.running = true;
        s.startedAt = now;
        await this.deps.startSpare(s.hash);
        this.deps.log?.info?.(`[cold] ${c.name}: ${mb(Math.min(c.rate, c.orderRate ?? c.rate))} of ${mb(c.need)} MB/s in order (${mb(c.rate)} in all), trying ${s.name} next to it`);
      } else if (act?.settle) {
        // Why a spare that ran for comparison didn't take over (12-16 Dave's Shutter Island: the spare was dropped
        // silently and the slow pick stayed; nothing said whether it was slower or the player was already open).
        const ran = c.spares.find((s) => s.running);
        if (ran) {
          const order = (h) => mb(Math.min(h.rate, h.orderRate ?? h.rate));
          this.deps.log?.info?.(`[cold] ${c.title || c.name}: keeping ${c.name} (${order(c)} MB/s in order, need ${mb(c.need)}${c.watching ? ', player open' : ''}) over ${ran.name} (${order(ran)} MB/s)`);
        }
        await this.settle(c);
        // A fake with no spare to take over: the usual way (removed, and its Download runs again).
        if (c.fake) { await this.deps.fakeFound(c, c.hash, t.name, c.fake, { primary: true, retry: true }); await this.end(c); return; }
        if (c.missing) { await this.deps.dropPick?.(c, `no episode ${c.episode} in it`); await this.end(c); return; }
      }
    }
    if (!isCold(c, now) && (c.kind === 'episode' || c.better) && !c.followed && !c.fake && !c.missing) {
      c.followed = true;
      await Promise.resolve(this.deps.followUp?.(c)).catch((e) => this.deps.log?.warn?.(`[cold] ${c.name}: next episodes: ${e.message}`));
    }
    if (now - c.addedAt > LIFETIME && c.settled) { c.ended = true; this.starts.delete(c.id); }
  }

  // Stopping and starting the torrent drops the stuck request (and every connection, which come back in seconds on a
  // lively swarm). Only while it's starting, on a fast download, when playhead isn't there to fetch that piece itself
  // from other peers (playhead 0.2.5+ takes over a piece qBittorrent has been stuck on for 8 s), and once.
  async unstick(c, entry, now) {
    const helping = this.deps.partial.helping ? this.deps.partial.helping(entry) : Boolean(entry.assist);
    if (!isCold(c, now) || (helping && entry.assist.peers >= 1) || !this.deps.kick) return;
    const edge = edgePiece(entry.layout, entry.states);
    if (c.edge?.piece !== edge) { c.edge = { piece: edge, since: now }; return; }
    if ((c.kicks || 0) >= MAX_KICKS || !stuckEdge(entry.layout, entry.states, edge, c.edge.since, now)) return;
    if (!(c.need > 0) || c.rate < c.need * KICK_SPEED) return;
    c.kicks = (c.kicks || 0) + 1;
    this.deps.log?.info?.(`[cold] ${c.name}: piece ${edge} has been stuck for ${Math.round((now - c.edge.since) / 1000)} s; restarting the download to ask other peers`);
    c.edge.since = now;
    await this.deps.kick(c.hash);
  }

  async swapTo(c, spare, why, oldT) {
    if (!spare) return;
    const was = { hash: c.hash, name: c.name, fileIndex: c.fileIndex, fake: c.fake };
    const ok = await this.deps.swap(c, spare, why);
    if (!ok) { c.spares = c.spares.filter((s) => s !== spare); await this.deps.removeSpare(spare.hash).catch(() => {}); return; }
    this.deps.log?.info?.(`[cold] ${c.title || c.name}: ${was.name} → ${spare.name} (${why})`);
    if (was.fake) await this.deps.fakeFound(c, was.hash, oldT?.name || was.name, was.fake, { primary: true });
    if (was.fileIndex != null) await this.deps.partial.drop(`${was.hash}-${was.fileIndex}`);
    c.spares = c.spares.filter((s) => s !== spare);
    // The sharp copy that gave way: the next episodes still come in its quality (server.js followUp), downloaded ahead.
    if (why === 'keeps up' && aboveHd(was.name)) c.sharpName ||= was.name;
    Object.assign(c, { hash: spare.hash, name: spare.name, metaAt: spare.metaAt, fake: false, fileIndex: spare.fileIndex, rate: spare.rate || 0,
      orderRate: spare.orderRate, samples: spare.samples || 0, swaps: c.swaps + 1, watching: false, edge: null, kicks: 0,
      pack: Boolean(spare.pack), prepared: Boolean(spare.prepared), missing: false });
    if (spare.running) c.metaAt = spare.startedAt; // its speed has been measured since then
    if (why === 'faster') await this.settle(c);
  }

  // The pick stays: spares go.
  async settle(c) {
    c.settled = true;
    for (const s of c.spares) {
      if (s.running && s.fileIndex != null) await this.deps.partial.drop(`${s.hash}-${s.fileIndex}`);
      await this.deps.removeSpare(s.hash).catch(() => {});
    }
    c.spares = [];
  }

  async end(c) {
    await this.settle(c);
    c.ended = true;
    this.starts.delete(c.id);
  }

  // The drive is jammed while someone watches (load.js), and the download doing it is itself being watched, so it isn't
  // held back above: it goes on at PACE times its own picture. 2026-12-28: one person's Jujutsu Kaisen came in at
  // 525 Mbit/s, 60 times what it played at, and the other's 11.22.63 stood still for 31 s. For PACE_MS after the last
  // jam, or the drive would fill up again every minute.
  async pace(now = Date.now()) {
    if (this.deps.jammed?.()) this.paceUntil = now + PACE_MS;
    const want = new Map();
    if (now < this.paceUntil) for (const w of this.deps.watching?.() || []) {
      const hash = String(w.hash).toLowerCase();
      if (w.need > 0) want.set(hash, Math.max(want.get(hash) || 0, paceFor(w.need)));
    }
    for (const [hash, limit] of want) {
      if (this.paced.get(hash) === limit) continue;
      await this.deps.setLimit([hash], limit);
      if (!this.paced.has(hash)) this.deps.log?.info?.(`[cold] ${hash.slice(0, 8)}: being watched, down to ${mb(limit)} MB/s while the drive catches up`);
      this.paced.set(hash, limit);
    }
    const off = [...this.paced.keys()].filter((h) => !want.has(h));
    const free = off.filter((h) => !this.throttled.has(h));
    if (free.length) await this.deps.setLimit(free, 0);
    for (const h of off) this.paced.delete(h);
  }

  // Background downloads wait while someone's video is starting.
  async priority(now = Date.now()) {
    const busy = this.active(now) || Boolean(this.deps.behind?.());
    this.deps.holdConversions?.(busy);
    await this.pace(now);
    const hold = busy ? new Set((await this.deps.background()).map((h) => h.toLowerCase())) : new Set();
    for (const c of this.starts.values()) { hold.delete(c.hash); for (const s of c.spares) hold.delete(s.hash); }
    const on = [...hold].filter((h) => !this.throttled.has(h));
    const off = [...this.throttled].filter((h) => !hold.has(h));
    if (on.length) await this.deps.setLimit(on, THROTTLE_BPS);
    const free = off.filter((h) => !this.paced.has(h)); // (one just opened by someone keeps its own limit)
    if (free.length) await this.deps.setLimit(free, 0);
    const before = this.throttled.size;
    for (const h of on) this.throttled.add(h);
    for (const h of off) this.throttled.delete(h);
    if (!before && this.throttled.size) this.deps.log?.info?.(`[cold] holding back ${this.throttled.size} background download(s) while a video starts`);
    if (before && !this.throttled.size) this.deps.log?.info?.('[cold] background downloads back to full speed');
  }
}

// What a held-back download may still use (bytes/s). An odd number, so one left behind by a crash is recognisable.
export const THROTTLE_BPS = 98_304;
const PACE = 4, PACE_MIN = 8 * 1024 ** 2, PACE_MS = 5 * 60_000;
// Ends in 7 bytes, so this one is recognisable too.
export const paceFor = (need) => Math.floor(Math.max(PACE_MIN, need * PACE) / 1024) * 1024 + 7;
export const ourLimit = (limit) => limit === THROTTLE_BPS || (limit > PACE_MIN && limit % 1024 === 7);
const mb = (b) => (b / 1024 ** 2).toFixed(1);
