// The idea box (Settings → Ideas): anyone can suggest something they'd like in Lilin, the owner sees
// every idea in their own Settings, marks it (planned, added, not now) and can answer. People see
// their own ideas with the owner's answer. One JSON file, newest first.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// 'subs' is a subtitle report from the player's subtitle menu: an issue, optional words and what was
// playing (about). 'play' is a Play that ended on "Couldn't find a good copy" (the Getting it ready screen's
// Report): what was asked for and why it failed (about). The owner sees reports (and 'fix' ideas) under Bugs in
// House → Ideas.
export const KINDS = ['feature', 'fix', 'other', 'subs', 'play'];
export const SUB_ISSUES = ['sync', 'wrong', 'missing', 'language', 'other'];
export const STATUSES = ['new', 'planned', 'added', 'notnow'];
const MAX_TEXT = 1000;
const MAX_REPLY = 500;
const PER_DAY = 8;       // ideas one person can send in 24 hours
const MAX_KEPT = 500;    // the oldest closed ideas go first past this

let file = null;
let ideas = [];          // { id, userId, name, kind, text, status, reply, created, updated, answered }

export function initIdeas({ dataDir }) {
  file = path.join(dataDir, '.lilin-ideas.json');
  try { ideas = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { ideas = []; }
  if (!Array.isArray(ideas)) ideas = [];
}
function save() {
  if (!file) return;
  try {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(ideas, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (e) { console.warn('[ideas] save:', e.message); }
}
const httpError = (status, message) => Object.assign(new Error(message), { status });
const clean = (s, max) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const view = (i) => ({ id: i.id, userId: i.userId, name: i.name, kind: i.kind, text: i.text, status: i.status,
  reply: i.reply || '', created: i.created, updated: i.updated, answered: i.answered || null,
  ...(i.kind === 'subs' ? { issue: i.issue || 'other', about: i.about || null } : {}),
  ...(i.kind === 'play' ? { about: i.about || null } : {}) });
const short = (s, max) => clean(s, max).replace(/\s+/g, ' ');
// What was playing when someone reported a subtitle problem.
function subsAbout(a) {
  if (!a || typeof a !== 'object') return null;
  const at = Number(a.at);
  return { title: short(a.title, 160), kind: short(a.kind, 12), id: short(a.id, 160), lang: short(a.lang, 16), langName: short(a.langName, 40),
    at: Number.isFinite(at) && at >= 0 ? Math.round(at) : null, sync: short(a.sync, 240) };
}

// What someone pressed Play on when it couldn't be found: the title as shown, its id (movie:123 / tv:123:s2e45)
// and the server's reason.
function playAbout(a) {
  if (!a || typeof a !== 'object') return null;
  return { title: short(a.title, 160), id: short(a.id, 80), why: short(a.why, 400) };
}

export const mine = (userId) => ideas.filter((i) => i.userId === userId).map(view);
export const all = () => ideas.map(view);
export const openCount = () => ideas.filter((i) => i.status === 'new').length;
export const byId = (id) => ideas.find((i) => i.id === id) || null;

export function add(user, body) {
  const text = clean(body?.text, MAX_TEXT);
  const kind = KINDS.includes(body?.kind) ? body.kind : 'feature';
  const subs = kind === 'subs', play = kind === 'play';
  if (!subs && !play && text.length < 3) throw httpError(400, 'Write a few words about your idea first.');
  const now = Date.now();
  if (ideas.filter((i) => i.userId === user.id && now - i.created < 86400000).length >= PER_DAY) {
    throw httpError(429, 'That’s a lot of ideas for one day. Send the rest tomorrow.');
  }
  const issue = subs ? (SUB_ISSUES.includes(body?.issue) ? body.issue : 'other') : undefined;
  const about = subs ? subsAbout(body?.about) : play ? playAbout(body?.about) : undefined;
  if (play && !about?.title) throw httpError(400, 'Nothing to report.');
  if (play) {
    if (ideas.some((i) => i.userId === user.id && i.kind === 'play' && i.status === 'new' && (i.about?.id || i.about?.title) === (about.id || about.title))) {
      throw httpError(400, 'You’ve already reported that.');
    }
  } else if (subs) {
    if (ideas.some((i) => i.userId === user.id && i.kind === 'subs' && i.status === 'new' && i.issue === issue && i.text === text
      && (i.about?.id || '') === (about?.id || '') && (i.about?.lang || '') === (about?.lang || ''))) throw httpError(400, 'You’ve already reported that.');
  } else if (ideas.some((i) => i.userId === user.id && i.text === text)) throw httpError(400, 'You’ve already sent that one.');
  const idea = { id: crypto.randomBytes(4).toString('hex'), userId: user.id, name: String(user.name || '').slice(0, 40),
    kind, text, status: 'new', reply: '', created: now, updated: now, answered: null, ...(subs ? { issue, about } : {}), ...(play ? { about } : {}) };
  ideas.unshift(idea);
  if (ideas.length > MAX_KEPT) {
    const closed = ideas.map((i, n) => [i, n]).filter(([i]) => i.status !== 'new').map(([, n]) => n);
    const drop = new Set(closed.slice(-(ideas.length - MAX_KEPT)));
    ideas = ideas.filter((_, n) => !drop.has(n)).slice(0, MAX_KEPT);
  }
  save();
  return view(idea);
}

// The owner's answer: a new status and/or a reply. Returns { idea, changed } so the caller can
// tell the person who sent it.
export function answer(id, body) {
  const idea = byId(id);
  if (!idea) throw httpError(404, 'That idea is gone.');
  let changed = false;
  if (body?.status != null) {
    if (!STATUSES.includes(body.status)) throw httpError(400, 'Unknown status.');
    if (idea.status !== body.status) { idea.status = body.status; changed = true; }
  }
  if (body?.reply != null) {
    const reply = clean(body.reply, MAX_REPLY);
    if (reply !== (idea.reply || '')) { idea.reply = reply; changed = true; }
  }
  if (changed) { idea.updated = Date.now(); idea.answered = idea.updated; save(); }
  return { idea: view(idea), changed };
}

// The sender can take back an idea nobody has answered yet; the owner can remove any.
export function remove(id, user) {
  const idea = byId(id);
  if (!idea) return false;
  if (!user.isOwner && (idea.userId !== user.id || idea.status !== 'new' || idea.reply)) {
    throw httpError(403, 'Only ideas nobody has answered yet can be taken back.');
  }
  ideas = ideas.filter((i) => i !== idea);
  save();
  return true;
}
