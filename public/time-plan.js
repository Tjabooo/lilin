// Lilin understands your time: the sums behind "Got 40 minutes?" on Discover (what fits in the time you have),
// "6 episodes left · 4 h 12 min" on a show's page (and when you'd finish at your pace) and the Up next card's
// "Next one ends at 00:47" late at night. No screen and no clock of its own: the server (src/time-plan.js) and the
// web app (time-plan-ui.js) both use it, and every "now" and time zone is passed in.
// tz is JavaScript's getTimezoneOffset(): minutes to add to local time to get UTC (-60 in Stockholm in winter).

const DAY_MIN = 1440;
const DAY_MS = 86400000;
// A night runs to 05:00: an episode finished at 00:30 belongs to the evening before.
const NIGHT_ENDS = 5 * 60;

// ---------- how long have you got ----------
// The lengths on the chooser, in minutes. The last one is "2½ h+": nothing is too long for it.
export const LENGTHS = [20, 45, 90, 150];
export const OPEN_LENGTH = 150;
export const DEFAULT_LENGTH = 45;
export const MIN_BED = 20; // "until bedtime" with less than this left isn't worth offering

// People round their time: "45 minutes" takes a 50-minute episode and "20" a 24-minute one.
export const slack = (budget) => Math.max(5, Math.round(budget * 0.12));
export const fitsIn = (minutes, budget, open = false) => minutes > 0 && (open || minutes <= budget + slack(budget));

// How many of the next episodes fit, in a row: { count, minutes } (0 when even the first is too long).
export function episodesThatFit(runtimes, budget, { max = 6 } = {}) {
  let count = 0, minutes = 0;
  for (const r of runtimes || []) {
    if (!(r > 0) || count >= max || minutes + r > budget + slack(budget)) break;
    count++; minutes += r;
  }
  return { count, minutes };
}

// The row without what Continue watching already shows right above it (keys like `tv:1399`). When that would leave
// nothing, everything stays: the question still deserves an answer.
export function withoutRepeats(items, shown) {
  const rest = (items || []).filter((i) => !shown?.has(i.key));
  return rest.length ? rest : items || [];
}

// What's worth your time, in order. Candidates: { kind: 'finish' | 'next' | 'list' | 'pick', key, instant,
// minutes (one sitting: the rest of a film, a whole film) or runtimes ([24, 24, 25]: the next episodes in a row),
// at (when you last watched it), score (how sure the suggestion is) }.
// What you're already in comes first (finish, then next episodes), then My list, then For you. Inside each: what
// plays at once first; for new things, what fills the time best. One card per title.
const KIND_ORDER = ['finish', 'next', 'list', 'pick', 'here']; // here: plays on the server (fills the row for light accounts)
const KIND_MAX = { finish: 6, next: 6, list: 6, pick: 6, here: 6 };
export function rankFits(candidates, { minutes, open = false, limit = 16, here = 0 } = {}) {
  // here: that many of what's on the server on top of the limit, so a full evening of one's own never squeezes them out.
  const budget = open ? OPEN_LENGTH : minutes;
  const fill = (m) => { // 0 = uses the time well, 2 = barely dents it
    if (open) return m >= 90 ? 0 : m >= 45 ? 1 : 2;
    const share = m / budget;
    return share >= 0.6 ? 0 : share >= 0.35 ? 1 : 2;
  };
  const sized = [];
  for (const c of candidates || []) {
    if (!KIND_ORDER.includes(c?.kind)) continue;
    if (Array.isArray(c.runtimes)) {
      // New things start with one episode; a show you're in can take as many as fit.
      const { count, minutes: m } = episodesThatFit(c.runtimes, budget, { max: c.kind === 'next' ? 6 : 1 });
      if (count) sized.push({ ...c, minutes: m, episodes: count });
    } else if (fitsIn(c.minutes, budget, open)) sized.push({ ...c, episodes: null });
  }
  const order = (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
    || Number(Boolean(b.instant)) - Number(Boolean(a.instant))
    || (a.kind === 'list' || a.kind === 'pick' || a.kind === 'here' ? fill(a.minutes) - fill(b.minutes) || (b.score || 0) - (a.score || 0) || b.minutes - a.minutes : 0)
    || (b.at || 0) - (a.at || 0);
  const out = [], seen = new Set(), per = {}, max = here ? { ...KIND_MAX, here } : KIND_MAX;
  let counted = 0;
  for (const c of sized.sort(order)) {
    const extra = here > 0 && c.kind === 'here';
    if (!extra && counted >= limit) continue;
    if ((c.key && seen.has(c.key)) || (per[c.kind] || 0) >= max[c.kind]) continue;
    if (c.key) seen.add(c.key);
    per[c.kind] = (per[c.kind] || 0) + 1;
    if (!extra) counted++;
    out.push(c);
  }
  return out;
}

// ---------- the clock ----------
const mod = (n, m) => ((n % m) + m) % m;
// Minutes past local midnight (0–1439) at a moment.
export const localMinute = (ms, tz = 0) => mod(Math.floor(ms / 60000) - tz, DAY_MIN);
// Minutes since 05:00, so one evening and its small hours count upwards: 22:00 = 1020, 00:30 = 1170.
const nightMinute = (minute) => mod(minute - NIGHT_ENDS, DAY_MIN);
// Which night a moment belongs to (a day number; 00:30 is still the day before).
export const nightKey = (ms, tz = 0) => Math.floor((ms - (tz + NIGHT_ENDS) * 60000) / DAY_MS);
// Late: 22:00 up to 04:00.
export const isLate = (minute) => nightMinute(minute) >= 17 * 60 && nightMinute(minute) < 23 * 60;

// When this person usually stops for the night, as minutes past local midnight, or null without enough to go on.
// stamps: when they were last watching something (ms). Per night, the last one at 21:00 or later counts; the
// middle one of the last `days` nights (three at least) is the answer. Tonight isn't over, so it doesn't count.
export function usualBedtime(stamps, { tz = 0, now = Date.now(), days = 30, minNights = 3 } = {}) {
  const tonight = nightKey(now, tz);
  const last = new Map();
  for (const ms of stamps || []) {
    if (!Number.isFinite(ms)) continue;
    const night = nightKey(ms, tz);
    if (night >= tonight || tonight - night > days) continue;
    const at = nightMinute(localMinute(ms, tz));
    if (at < 16 * 60) continue; // before 21:00: daytime watching says nothing about bedtime
    if (at > (last.get(night) ?? -1)) last.set(night, at);
  }
  if (last.size < minNights) return null;
  const sorted = [...last.values()].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  return mod(median + NIGHT_ENDS, DAY_MIN);
}
// Minutes from now until bedtime, both as minutes past local midnight, within one night (negative: it's past).
export const minutesUntil = (bedtime, minute) => nightMinute(bedtime) - nightMinute(minute);

// The time to plan for. asked: 20 | 45 | 90 | 150, 'bed' (until bedtime) or 'auto' (until bedtime when it's late
// and a bedtime is known, else `or`). → { choice: '45' | 'bed', minutes, open, bedMinutes }: bedMinutes is how long
// "until bedtime" would be right now (null when it isn't on offer: daytime, no bedtime known, or too close to it).
export function budgetFor({ asked, or = DEFAULT_LENGTH, bedtime = null, minute = 0 } = {}) {
  const length = (v) => (LENGTHS.includes(Number(v)) ? Number(v) : null);
  const until = bedtime != null && isLate(minute) ? minutesUntil(bedtime, minute) : null;
  const bedMinutes = until != null && until >= MIN_BED ? until : null;
  if ((asked === 'bed' || asked === 'auto') && bedMinutes != null) return { choice: 'bed', minutes: bedMinutes, open: false, bedMinutes };
  const minutes = length(asked) ?? length(or) ?? DEFAULT_LENGTH;
  return { choice: String(minutes), minutes, open: minutes === OPEN_LENGTH, bedMinutes };
}

// What this device asks for: the length picked here last (stored: { v: 45 | 'bed', at }), except late at night,
// when "until bedtime" is the default unless something else was picked this very night (after 22:00).
export function lengthToAsk(stored, { now = Date.now(), tz = 0 } = {}) {
  const picked = LENGTHS.includes(Number(stored?.v)) ? Number(stored.v) : null;
  const or = picked ?? DEFAULT_LENGTH;
  if (!isLate(localMinute(now, tz))) return { asked: String(or), or };
  const tonight = Number.isFinite(stored?.at) && nightKey(stored.at, tz) === nightKey(now, tz) && isLate(localMinute(stored.at, tz));
  if (tonight && picked) return { asked: String(picked), or };
  return { asked: stored?.v === 'bed' && tonight ? 'bed' : 'auto', or };
}

// ---------- time to finish a show ----------
// Your pace through a show: stamps = when you finished each episode (ms). Over the last `days` days: how many
// episodes, on how many days, since the first of them. Null without two episodes, or when the last one was more
// than `fresh` days ago (a pace you no longer keep).
export function paceOf(stamps, { now = Date.now(), tz = 0, days = 21, fresh = 10 } = {}) {
  const today = nightKey(now, tz);
  const perDay = new Map();
  for (const ms of stamps || []) {
    if (!Number.isFinite(ms)) continue;
    const day = nightKey(ms, tz);
    if (day > today || today - day >= days) continue;
    perDay.set(day, (perDay.get(day) || 0) + 1);
  }
  const episodes = [...perDay.values()].reduce((a, b) => a + b, 0);
  if (episodes < 2) return null;
  const first = Math.min(...perDay.keys()), last = Math.max(...perDay.keys());
  if (today - last > fresh) return null;
  const span = today - first + 1;
  return { episodes, activeDays: perDay.size, span, perActiveDay: episodes / perDay.size, perDay: episodes / span, today: perDay.has(today) };
}
// Days from today until the last of `left` episodes at that pace (0 = today), or null (no pace, nothing left, or
// more than a year off: not a pace worth a promise).
export function finishInDays(left, pace) {
  if (!pace || !(left > 0) || !(pace.perDay > 0)) return null;
  const days = Math.max(0, Math.ceil(left / pace.perDay) - (pace.today ? 0 : 1));
  return days > 365 ? null : days;
}
// How to say that day: today, tomorrow, a weekday (within a week), a date (within ~10 weeks), else a month.
export const finishKind = (days) => (days <= 0 ? 'today' : days === 1 ? 'tomorrow' : days < 7 ? 'weekday' : days <= 70 ? 'date' : 'month');
// The day itself, as a moment inside it for the viewer's own calendar (counted from the night `now` belongs to).
export const finishDay = (days, now = Date.now()) => now - NIGHT_ENDS * 60000 + days * DAY_MS;

// ---------- binge budget ----------
// When the next episode would end if it started now (ms): its running time at this playback speed.
export function nextEndsAt({ now = Date.now(), minutes, rate = 1 } = {}) {
  if (!(minutes > 0)) return null;
  return now + (minutes * 60000) / (rate > 0 ? rate : 1);
}
// The Up next card only says it late: from 23:00 until 05:00 (the hour is the viewer's own clock).
export const bingeHour = (hour) => hour >= 23 || hour < 5;
