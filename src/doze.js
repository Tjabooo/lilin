// "You dozed off" (sleep-aware autoplay). People fall asleep with Next episode autoplay on and wake up episodes
// later. This keeps, per person and show, where they last pressed anything and which episodes the countdown started
// after that with nobody touching the player (the chain), so they can go back: the chained episodes are un-watched
// again (resume points, watch log, so the diary too) and the show resumes just before their last input. Or they say
// "I watched them" and the chained episodes count as finished after all.
//
// The players say what they know with each progress save (POST /api/me/progress):
//   auto   the countdown started this episode and nobody has pressed, tapped or moved anything since (server.js
//          doesn't count such an episode as finished; that rule is older than this module and stays)
//   touch  { pos, ago }: the video position at the last input in this episode, and how many seconds ago that was
//          (the web player; the TV apps don't say, so a chain made on a TV goes back to its first chained episode)
//   rest   'asked': nobody answered "Still watching?" · 'timer': the sleep timer paused it
//
// One row per person and show (table doze), a small JSON state:
//   touch   where they last pressed something: { ref, season, episode, pos, duration, at, tail: { day: seconds } }
//           (tail: seconds logged for that episode since, per local day: slept through if they dozed off there)
//   anchor  the touch a chain started from (kept as it was then), exact: false when the position isn't known
//   chain   the episodes autoplay started after it: [{ ref, season, episode, from, to, time, duration, done,
//           touched, logged: { day: seconds } }] (done: played through; touched: someone pressed something in it later)
//   closed  how the chain ended: { by: 'touch' | 'asked' | 'timer', at } (none: the player just went quiet)
//   seen    when the last save of any kind came · back: they have come back to the show since the chain (a later sitting)
//   undone  { at, refs }: resume points Go back removed, so other devices drop their own local copies
// step / offerOf / undoPlan / keepPlan are pure; the rest reads and writes the table.
import { database } from './accounts.js';
import { logWatch, localDay } from './social.js';

export const ASK_AFTER = [2, 3, 4, 0];       // "Ask if I'm still watching after": episodes; 0 = never
export const ASK_DEFAULT = 3;
export const LEAD_IN = 15;                   // Go back resumes this many seconds before the last input
const FINISHED_SHARE = 0.9;                  // server.js: this far in = played through
const OFFER_MS = 14 * 86400000;              // an unanswered offer goes away by itself
const LIVE_MS = 3 * 60000;                   // saves this recent: still playing somewhere, no offer yet
const TOUCH_FRESH_MS = 6 * 3600000;          // an input older than this isn't where a new chain started
const SAME_SPOT_MIN = 600;                   // a timer pause this soon after the last input is nothing to go back from
const AWAY_MS = 10 * 60000;                  // no saves for this long, then someone presses play: they came back later
const CHAIN_MAX = 40;
const TITLE_KEY = /^tv:\d{1,9}$/;
const REF = /^[a-z]:[^\u0000-\u001f]{1,400}$/i;

const same = (a, b) => Boolean(a && b) && a.season === b.season && a.episode === b.episode;
const order = (a, b) => (a.season - b.season) || (a.episode - b.episode);
const round1 = (n) => Math.round(n * 10) / 10;
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
export const blank = () => ({ touch: null, anchor: null, chain: [], closed: null, undone: null });
const clearChain = (st) => { st.anchor = null; st.chain = []; st.closed = null; st.back = false; };
const addLogged = (to, day, credit) => { if (credit > 0 && day) to[day] = round1((to[day] || 0) + credit); };

// One progress save. s: { ref, season, episode, auto, time (null = finished), duration, credit (seconds the watch log
// took), day, touch: { pos, ago } | null, rest, manual (ticked by hand, nothing played), title, now }. Returns the new state.
export function step(before, s) {
  const st = structuredClone(before || blank());
  st.chain ||= [];
  const last = st.chain[st.chain.length - 1] || null;
  const duration = Number(s.duration) > 0 ? Number(s.duration) : null;
  const done = s.time == null || Boolean(duration && s.time / duration >= FINISHED_SHARE);
  if (s.title) st.title = s.title;
  const quiet = s.now - (st.seen || 0);
  st.seen = s.now;

  if (s.auto) {
    let cur = same(last, s) ? last : null;
    if (!cur) {
      if (!last || st.closed) {
        // A chain starts: from where they last pressed something, when that is known and wasn't the credits.
        const t = st.touch;
        const exact = Boolean(t && t.pos != null && s.now - t.at <= TOUCH_FRESH_MS && !(t.duration && t.pos / t.duration >= FINISHED_SHARE));
        st.anchor = exact ? { ...t, tail: { ...t.tail }, exact: true }
          : { ref: s.ref, season: s.season, episode: s.episode, pos: 0, duration, at: s.now, tail: {}, exact: false };
        st.chain = [];
        st.closed = null;
        st.back = false;
      }
      if (st.chain.length >= CHAIN_MAX) return st;
      cur = { ref: s.ref, season: s.season, episode: s.episode, from: s.now, to: s.now, time: null, duration, done: false, logged: {} };
      // The episode they were in themselves (the sleep timer paused it, or a TV app's last save of it came after
      // its countdown): part of the chain, but not "a whole episode nobody touched".
      if (same(st.touch, s)) cur.touched = true;
      st.chain.push(cur);
    }
    cur.ref = s.ref;
    cur.to = s.now;
    if (duration) cur.duration = duration;
    if (s.time != null) cur.time = s.time;
    if (done) cur.done = true;
    addLogged(cur.logged, s.day, s.credit);
    if (s.rest === 'asked' || s.rest === 'timer') st.closed = { by: s.rest, at: s.now };
    return st;
  }

  // Ticked watched by hand (nothing played): they're sorting the show out themselves.
  if (s.manual) {
    if (last && st.anchor && order(s, st.anchor) >= 0) clearChain(st);
    return st;
  }

  // Someone is there (or was when they started this episode).
  if (last) {
    if (quiet >= AWAY_MS) st.back = true; // a later sitting
    const within = st.anchor && order(s, st.anchor) >= 0 && order(s, last) <= 0;
    // By hand to an episode outside the chain, or (once back) an episode of it watched through: that answers it.
    if (!within || (st.back && done)) clearChain(st);
    else {
      if (!st.closed) st.closed = { by: 'touch', at: s.now };
      if (same(last, s)) {
        last.touched = true;
        last.ref = s.ref;
        last.to = s.now;
        if (s.time != null) last.time = s.time;
        if (done) last.done = true;
        addLogged(last.logged, s.day, s.credit); // Go back takes this episode back whole
      }
    }
  }
  const pos = finite(s.touch?.pos) && s.touch.pos >= 0 ? s.touch.pos : null;
  const ago = finite(s.touch?.ago) && s.touch.ago > 0 ? Math.min(s.touch.ago, 48 * 3600) : 0;
  const at = s.now - ago * 1000;
  const t = st.touch;
  const fresh = !t || !same(t, s) || pos == null || t.pos == null || Math.abs(pos - t.pos) > 1 || at - t.at > 5000;
  if (fresh) st.touch = { ref: s.ref, season: s.season, episode: s.episode, pos, duration, at, tail: {} };
  else {
    t.ref = s.ref;
    if (duration) t.duration = duration;
    addLogged(t.tail, s.day, s.credit); // played on since that input, nothing pressed
  }
  return st;
}

// What to offer: { season, episode, time (seconds, null when unknown), episodes: [[season, episode]], by, at } or
// null. Only when it really looks like sleep: nobody answered "Still watching?", the sleep timer paused it, or at
// least one whole episode played with nobody touching anything. Not while it's still playing somewhere.
export function offerOf(st, now = Date.now()) {
  const last = st?.chain?.[st.chain.length - 1];
  const a = st?.anchor;
  if (!last || !a) return null;
  if (now - last.to > OFFER_MS) return null;
  const by = st.closed?.by || (now - last.to > LIVE_MS ? 'gone' : null);
  if (!by) return null;
  const slept = st.chain.some((c) => c.done && !c.touched);
  if (by !== 'asked' && by !== 'timer' && !slept) return null;
  // Stopped in the episode they last pressed something in, soon after: nothing to go back to.
  const end = last.done ? last.duration ?? last.time ?? 0 : last.time ?? 0;
  if (st.chain.length === 1 && same(a, last) && end - (a.exact ? a.pos : 0) < SAME_SPOT_MIN) return null;
  return { season: a.season, episode: a.episode, time: a.exact ? Math.max(0, Math.round(a.pos)) : null,
    episodes: st.chain.map((c) => [c.season, c.episode]), by, at: last.to };
}

// Go back: what has to change. resume: where the show picks up (time 0 = from the top); reset: resume points to
// drop; unlog: watch time to take back; unfinish: finishes since then that weren't really watched.
export function undoPlan(st) {
  const a = st?.anchor;
  if (!a || !st.chain?.length) return null;
  const time = a.exact ? Math.max(0, a.pos - LEAD_IN) : 0;
  const unlog = [];
  const take = (ref, logged) => { for (const [day, seconds] of Object.entries(logged || {})) if (seconds > 0) unlog.push({ ref, day, seconds }); };
  for (const c of st.chain) take(c.ref, c.logged);
  if (a.exact) take(a.ref, a.tail);
  const unfinish = st.chain.map((c) => ({ season: c.season, episode: c.episode, since: a.exact && same(c, a) ? Math.min(c.from, a.at) : c.from }));
  if (a.exact && !st.chain.some((c) => same(c, a))) unfinish.push({ season: a.season, episode: a.episode, since: a.at });
  return {
    resume: { ref: a.ref, season: a.season, episode: a.episode, time: time >= 30 && a.duration ? round1(time) : 0, duration: a.duration || null },
    reset: [...new Set(st.chain.map((c) => c.ref))],
    unlog, unfinish,
    episodes: st.chain.map((c) => [c.season, c.episode]),
  };
}

// "I watched them": the chained episodes that played through count as finished, when they ended.
export function keepPlan(st) {
  if (!st?.chain?.length) return null;
  return { finish: st.chain.filter((c) => c.done).map((c) => ({ ref: c.ref, season: c.season, episode: c.episode, at: c.to })),
    episodes: st.chain.map((c) => [c.season, c.episode]) };
}

// ---------- the table ----------
const ready = new WeakSet(); // databases that already have the table (tests open fresh ones)
const cache = new Map();     // `${userId}|${key}` → { db, json }: the row as last read or written
let writes = 0;
function db() {
  const d = database();
  if (!ready.has(d)) {
    d.exec(`CREATE TABLE IF NOT EXISTS doze (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title_key TEXT NOT NULL,
      state TEXT NOT NULL,
      pending INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, title_key)
    )`);
    ready.add(d);
  }
  return d;
}
function read(userId, key) {
  const d = db(), k = `${userId}|${key}`;
  const hit = cache.get(k);
  if (hit?.db === d) return hit.json;
  const json = d.prepare('SELECT state FROM doze WHERE user_id = ? AND title_key = ?').get(userId, key)?.state || null;
  cache.set(k, { db: d, json });
  if (cache.size > 4000) cache.delete(cache.keys().next().value);
  return json;
}
const parse = (json) => { try { return json ? JSON.parse(json) : blank(); } catch { return blank(); } };
function write(userId, key, st, now) {
  const d = db(), json = JSON.stringify(st);
  if (json === read(userId, key)) return;
  const pending = st.chain?.length || st.undone ? 1 : 0;
  d.prepare(`INSERT INTO doze (user_id, title_key, state, pending, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, title_key) DO UPDATE SET state = excluded.state, pending = excluded.pending, updated_at = excluded.updated_at`)
    .run(userId, key, json, pending, now);
  cache.set(`${userId}|${key}`, { db: d, json });
  // Now and then: rows with nothing pending that nobody has touched for two days (a touch only matters for the
  // chain that follows it), and offers and undo notes past their time.
  if (++writes % 500 === 0) {
    d.prepare('DELETE FROM doze WHERE (pending = 0 AND updated_at < ?) OR updated_at < ?').run(now - 2 * 86400000, now - OFFER_MS);
    cache.clear();
  }
}

const int = (v) => (v !== null && v !== '' && Number.isSafeInteger(Number(v)) ? Number(v) : null);
const cleanTitle = (s) => String(s ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);

// A progress save from POST /api/me/progress. about: { titleKey, title, season, episode } as the player sent it;
// save: { ref, auto, time (null = finished, after the server's own 90 % rule), duration, credit, watched, touch, rest }.
export function noteSave(userId, about, save, now = Date.now()) {
  const key = String(about?.titleKey || '');
  const season = int(about?.season), episode = int(about?.episode);
  const ref = String(save?.ref || '');
  if (userId == null || !TITLE_KEY.test(key) || season == null || episode == null || season < 0 || episode < 0 || !REF.test(ref)) return null;
  const time = save.time == null ? null : Number(save.time);
  if (time != null && !(Number.isFinite(time) && time >= 0)) return null;
  const touch = save.touch && typeof save.touch === 'object' ? { pos: save.touch.pos == null ? NaN : Number(save.touch.pos), ago: Number(save.touch.ago) } : null;
  const before = parse(read(userId, key));
  const after = step(before, {
    ref, season, episode, title: cleanTitle(about.title), now, day: localDay(now),
    auto: Boolean(save.auto), time, duration: Number(save.duration), credit: Number(save.credit) > 0 ? Number(save.credit) : 0,
    touch, rest: save.rest === 'asked' || save.rest === 'timer' ? save.rest : null,
    manual: !save.auto && time == null && !(Number(save.watched) > 0) && !touch,
  });
  if (after.undone && now - after.undone.at > OFFER_MS) after.undone = null; // every device has heard by now
  write(userId, key, after, now);
  return after;
}

// Episodes ticked watched or not watched by hand (POST /api/me/seen): an offer about them is answered.
export function marked(userId, key, season, episodes, now = Date.now()) {
  key = String(key || '');
  if (userId == null || !TITLE_KEY.test(key)) return;
  const json = read(userId, key);
  if (!json) return;
  const st = parse(json);
  if (!st.chain?.length) return;
  const s = int(season);
  const hit = (episodes || []).map(int).some((e) => e != null && (st.chain.some((c) => c.season === s && c.episode === e) || (st.anchor?.season === s && st.anchor.episode === e)));
  if (!hit) return;
  clearChain(st);
  write(userId, key, st, now);
}

// For the apps (GET /api/me/progress, GET /api/me/doze): { offers: { "tv:1399": offer }, undone: [ref] }.
export function offersOf(userId, now = Date.now()) {
  const out = { offers: {}, undone: [] };
  if (userId == null) return out;
  for (const r of db().prepare('SELECT title_key, state FROM doze WHERE user_id = ? AND pending = 1 AND updated_at > ?').all(userId, now - OFFER_MS)) {
    const st = parse(r.state);
    const offer = offerOf(st, now);
    if (offer) out.offers[r.title_key] = offer;
    if (st.undone?.refs?.length && now - st.undone.at < OFFER_MS) out.undone.push(...st.undone.refs);
  }
  return out;
}

// The answer to an offer (POST /api/me/doze). 'back': Go back; 'keep': I watched them. saveProgress(userId, ref, time,
// duration) is the server's (it knows a video's other versions). Returns { answer, title, episodes, resume | finished }
// or null when there is nothing to answer (already answered on another device).
export function answer(userId, key, what, { saveProgress }, now = Date.now()) {
  key = String(key || '');
  if (userId == null || !TITLE_KEY.test(key) || !['back', 'keep'].includes(what)) throw Object.assign(new Error('Which show?'), { status: 400 });
  const st = parse(read(userId, key));
  if (!st.chain?.length || !st.anchor) return null;
  const d = db();
  const title = st.title || key;
  if (what === 'keep') {
    const plan = keepPlan(st);
    for (const f of plan.finish) logWatch(userId, { ref: f.ref, about: { title, titleKey: key, season: f.season, episode: f.episode }, watched: 0, finished: true, now: f.at });
    clearChain(st);
    write(userId, key, st, now);
    return { answer: 'keep', title, episodes: plan.episodes, finished: plan.finish.map((f) => [f.season, f.episode]) };
  }
  const plan = undoPlan(st);
  d.exec('BEGIN');
  try {
    const less = d.prepare('UPDATE watch_log SET seconds = MAX(0, seconds - ?) WHERE user_id = ? AND day = ? AND ref = ?');
    const drop = d.prepare('DELETE FROM watch_log WHERE user_id = ? AND day = ? AND ref = ? AND seconds < 1 AND finished = 0');
    const unfinish = d.prepare(`UPDATE watch_log SET finished = 0 WHERE user_id = ? AND title_key = ? AND season = ? AND episode = ?
      AND finished = 1 AND COALESCE(finished_at, last_at) >= ?`);
    for (const u of plan.unfinish) unfinish.run(userId, key, u.season, u.episode, u.since - 1000);
    for (const u of plan.unlog) { less.run(u.seconds, userId, u.day, u.ref); drop.run(userId, u.day, u.ref); }
    d.exec('COMMIT');
  } catch (err) { d.exec('ROLLBACK'); throw err; }
  for (const ref of plan.reset) { try { saveProgress(userId, ref, null, 0); } catch { /* not a resume point */ } }
  const r = plan.resume;
  try { saveProgress(userId, r.ref, r.time > 0 ? r.time : null, r.duration || 0); } catch { /* the file's position can't be saved: starts from the top */ }
  const a = st.anchor;
  st.undone = { at: now, refs: [...new Set([...plan.reset, ...(r.time > 0 ? [] : [r.ref])])].slice(0, CHAIN_MAX + 1) };
  // They are here now, at that spot: the next chain starts from it.
  st.touch = { ref: a.ref, season: a.season, episode: a.episode, pos: r.time, duration: a.duration || null, at: now, tail: {} };
  clearChain(st);
  write(userId, key, st, now);
  return { answer: 'back', title, episodes: plan.episodes, resume: { season: r.season, episode: r.episode, time: r.time, ref: r.ref } };
}
