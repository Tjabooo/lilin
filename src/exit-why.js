// Something off? (the player's side: public/exit-why.js). About one play in four ends within a few minutes and nobody
// knew why: stalls, the wrong subtitles or sound track, the wrong episode, a soft picture, or just browsing. When
// someone closes the player early the page may ask, once, with one tap per answer; the player sends what it knew
// along (device, where they were, stalls, the stream, subtitle and sound track, the network) and owners read it under
// House → Feedback → Early exits, grouped by title so a bad file stands out.
//
// The page decides whether a close is the kind worth asking about (public/exit-why.js offerRule); this file decides
// whether this person may be asked now (askRule), so it never nags:
//   - at most once a day per person, never twice about the same title (a show counts as one title),
//   - not after two "Just looking" among their last three answers (for a month),
//   - not after three cards in a row they let go by (for two weeks),
//   - never for the shared home network account or anyone in private mode (server.js).
// Every card shown is kept (asked); an answer fills it in. One JSON file, newest first.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const REASONS = ['stutter', 'subs', 'audio', 'wrong', 'picture', 'just'];
export const PROBLEMS = REASONS.filter((r) => r !== 'just');
const DAY = 24 * 3600 * 1000;
export const RULES = {
  gapMs: 20 * 3600 * 1000,     // "once a day": a little under, so the same evening tomorrow still counts
  titleMs: 365 * DAY,          // never twice about one title (as long as the record is kept)
  lookingPauseMs: 30 * DAY,    // two "Just looking" in the last three answers: quiet this long
  ignoredRun: 3,               // this many cards in a row let go by...
  ignoredPauseMs: 14 * DAY,    // ...quiet this long
  answerMs: 30 * 60 * 1000,    // an answer (or a changed answer) counts this long after the card came up
  keepMs: 365 * DAY,
  maxKept: 5000,
};

let file = null;
let records = [];   // { id, userId, name, at, key, title, kind, mediaId, reason, answeredAt, dismissed, diag, device, handled }

export function initExitWhy({ dataDir }) {
  file = path.join(dataDir, '.lilin-exitwhy.json');
  try { records = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { records = []; }
  if (!Array.isArray(records)) records = [];
}
function save() {
  if (!file) return;
  try {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(records), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (e) { console.warn('[exitwhy] save:', e.message); }
}
const httpError = (status, message) => Object.assign(new Error(message), { status });
const short = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
const num = (v, min, max) => { const n = Number(v); return v == null || v === '' || !Number.isFinite(n) ? null : Math.min(max, Math.max(min, Math.round(n * 10) / 10)); };

// Which title a card is about: the film, or the whole show (one question per show, not per episode).
export function titleKey({ kind, id, about } = {}) {
  const k = /^(movie|tv):(\d{1,9})$/.exec(String(about?.titleKey || ''));
  if (k) return `${k[1]}:${k[2]}`;
  const title = short(about?.title, 120).toLowerCase();
  if (title) return `name:${title}`;
  return id ? `${short(kind, 8)}:${short(id, 120)}` : null;
}

// May this person be asked about `key` now? Pure: their own records (any order) → { ask, why }.
export function askRule(mine, key, now = Date.now(), rules = RULES) {
  const list = [...mine].sort((a, b) => b.at - a.at);
  if (!key) return { ask: false, why: 'unknown' };
  if (list.some((r) => r.key === key && now - r.at < rules.titleMs)) return { ask: false, why: 'title' };
  if (list[0] && now - list[0].at < rules.gapMs) return { ask: false, why: 'today' };
  const answered = list.filter((r) => r.reason);
  const looking = answered.slice(0, 3).filter((r) => r.reason === 'just');
  if (looking.length >= 2 && now - looking[0].answeredAt < rules.lookingPauseMs) return { ask: false, why: 'looking' };
  const run = [];
  for (const r of list) { if (r.reason) break; run.push(r); }
  if (run.length >= rules.ignoredRun && now - run[0].at < rules.ignoredPauseMs) return { ask: false, why: 'ignored' };
  return { ask: true, why: null };
}

// The player's facts about the sitting, kept to known fields and sane sizes.
const STRINGS = { src: 16, served: 160, quality: 12, pref: 12, version: 80, sub: 16, subName: 40, subSync: 20, audio: 60, net: 12, netType: 16, screen: 24 };
const NUMBERS = { pos: [0, 48 * 3600], dur: [0, 48 * 3600], played: [0, 48 * 3600], start: [0, 48 * 3600], stalls: [0, 9999], stallMs: [0, 36e5],
  longest: [0, 36e5], errors: [0, 999], code: [0, 9], startMs: [0, 36e5], waitedMs: [0, 36e5], h: [0, 8640], srcH: [0, 8640], audioN: [0, 99],
  mbps: [0, 10000], downlink: [0, 10000], rtt: [0, 60000], openMs: [0, 7 * DAY] };
const FLAGS = ['fatal', 'fit', 'touch', 'pwa', 'loaded', 'auto'];
export function cleanDiag(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const [k, max] of Object.entries(STRINGS)) if (d[k] != null && d[k] !== '') { const s = short(d[k], max); if (s) out[k] = s; }
  for (const [k, [min, max]] of Object.entries(NUMBERS)) { const n = num(d[k], min, max); if (n != null) out[k] = n; }
  for (const k of FLAGS) if (d[k] === true) out[k] = true;
  return out;
}

const mineOf = (userId) => records.filter((r) => r.userId === userId);
function prune(now) {
  const before = records.length;
  records = records.filter((r) => now - r.at < RULES.keepMs).slice(0, RULES.maxKept);
  return records.length !== before;
}

// The page asks before it shows the card. { kind, id, about, title } → { ask: true, id } (the card is now counted as
// shown) or { ask: false, why }.
export function ask(user, body, { now = Date.now(), device = '' } = {}) {
  const key = titleKey(body || {});
  const rule = askRule(mineOf(user.id), key, now);
  if (!rule.ask) return rule;
  const r = { id: crypto.randomBytes(5).toString('hex'), userId: user.id, name: short(user.name, 40), at: now, key,
    title: short(body?.title || body?.about?.title, 200) || key, kind: short(body?.kind, 8), mediaId: short(body?.id, 160),
    season: num(body?.about?.season, 0, 9999) ?? undefined, episode: num(body?.about?.episode, 0, 99999) ?? undefined,
    reason: null, answeredAt: null, device: short(device, 60) };
  records.unshift(r);
  prune(now);
  save();
  return { ask: true, id: r.id };
}

// One tap: { id, reason, diag } (reason null with dismissed: true = closed without answering). Changing the answer
// within half an hour is fine (a wrong tap); someone else's card or an old one is not.
export function answer(user, body, { now = Date.now() } = {}) {
  const r = records.find((x) => x.id === String(body?.id || ''));
  if (!r || r.userId !== user.id) throw httpError(404, 'That question has gone.');
  if (now - r.at > RULES.answerMs) throw httpError(410, 'That question has gone.');
  const reason = body?.reason == null ? null : String(body.reason);
  if (reason != null && !REASONS.includes(reason)) throw httpError(400, 'Unknown answer.');
  const first = !r.reason && reason != null;
  if (reason == null) { if (!r.reason) r.dismissed = true; }
  else { r.reason = reason; r.answeredAt = now; delete r.dismissed; }
  if (body?.diag) r.diag = cleanDiag(body.diag);
  save();
  return { record: view(r), first };
}

// Owners: the answer has been dealt with (the file replaced, the subtitles fixed), for one title or one entry.
export function handle({ key = null, id = null, undo = false } = {}) {
  let n = 0;
  for (const r of records) {
    if ((id && r.id === id) || (key && !id && r.key === key && r.reason)) { if (undo) delete r.handled; else r.handled = Date.now(); n++; }
  }
  if (n) save();
  return n;
}

const view = (r) => ({ id: r.id, userId: r.userId, name: r.name, at: r.at, key: r.key, title: r.title, kind: r.kind, mediaId: r.mediaId,
  season: r.season ?? null, episode: r.episode ?? null, reason: r.reason, answeredAt: r.answeredAt, dismissed: Boolean(r.dismissed),
  device: r.device || '', diag: r.diag || {}, handled: r.handled || null });

// House → Feedback → Early exits. Over `days`: how many cards were shown, answered and let go by, the answers by
// reason, the titles with problem answers (most first; handled ones drop out) with their entries, and the latest answers.
export function report({ now = Date.now(), days = 30, recent = 30 } = {}) {
  const since = now - days * DAY;
  const list = records.filter((r) => r.at >= since);
  const answered = list.filter((r) => r.reason);
  const byReason = Object.fromEntries(REASONS.map((k) => [k, 0]));
  for (const r of answered) byReason[r.reason]++;
  const titles = new Map();
  for (const r of answered) {
    if (r.reason === 'just' || r.handled) continue;
    const t = titles.get(r.key) || { key: r.key, title: r.title, count: 0, reasons: {}, people: new Set(), last: 0, entries: [] };
    t.count++; t.reasons[r.reason] = (t.reasons[r.reason] || 0) + 1; t.people.add(r.userId); t.last = Math.max(t.last, r.at);
    t.entries.push(view(r));
    titles.set(r.key, t);
  }
  const week = now - 7 * DAY;
  return {
    days, asked: list.length, answered: answered.length, ignored: list.length - answered.length,
    problems: answered.filter((r) => r.reason !== 'just').length,
    fresh: answered.filter((r) => r.reason !== 'just' && !r.handled && r.answeredAt >= week).length,
    byReason,
    titles: [...titles.values()].map((t) => ({ ...t, people: t.people.size }))
      .sort((a, b) => b.count - a.count || b.people - a.people || b.last - a.last).slice(0, 40),
    recent: answered.slice(0, recent).map(view),
  };
}

// For tests.
export function _reset(list = []) { records = list; }
